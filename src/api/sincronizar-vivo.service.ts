import { ConflictException, HttpException, Injectable } from '@nestjs/common';
import type { EjecutorDb } from '../db/db.service';
import { ColaEventosEnVivoService } from '../eventos/cola-eventos-vivo.service';
import type { EquipoOrigen, TipoEvento } from '../eventos/evento.tipos';
import { EventosService } from '../eventos/eventos.service';
import { type CambioConHora, chocaElCambio } from '../partidos/alineacion';
import { AlineacionService } from '../partidos/alineacion.service';
import type { Partido } from '../partidos/partido.mapper';
import { PartidosService } from '../partidos/partidos.service';
import { TiemposService } from '../partidos/tiempos.service';

/** Con más demora que esto, no estaba viendo lo que anotaban los demás. */
const TARDE_MS = 20_000;

export interface EventoDePaso {
  id: string;
  tipo: TipoEvento;
  equipoOrigen: EquipoOrigen;
  jugadorId?: string | null;
  jugadorEntraId?: string | null;
  /** Lo de otras personas que ya veía al tocar este. */
  vistos?: string[];
}

/** Algo que se tocó en el celular, en orden, con hace cuánto. */
export type PasoVivo = { haceMs: number } & (
  | { paso: 'titulares'; jugadorIds: string[] }
  | { paso: 'iniciar' }
  | { paso: 'empezar_tiempo' | 'fin_tiempo'; numero: number }
  | { paso: 'evento'; evento: EventoDePaso }
  | { paso: 'borrar'; eventoId: string }
  | {
      paso: 'cerrar';
      marcador: { propio: number; rival: number; vistoPropio: number; vistoRival: number };
    }
);

/**
 * `unido`: otra persona ya lo había anotado. `duda`: un gol que pudo ser el mismo
 * y espera respuesta. `rechazado` no va a entrar aunque se mande otra vez.
 */
export interface ResultadoPaso {
  resultado: 'listo' | 'unido' | 'duda' | 'rechazado';
  error?: string;
}

/** Lo que solo sabe quien revisa el equipo y los permisos. */
export interface RevisionPaso {
  delEquipo: (ids: readonly string[]) => Promise<string[]>;
  exigirQueSeaElDia: (partido: Partido) => Promise<void>;
  jugadores: (
    partido: Partido,
    evento: EventoDePaso,
    enVivo: boolean,
  ) => Promise<{ jugadorId: string | null; jugadorEntraId: string | null }>;
  /** En un equipo de familias cada una escoge a los suyos, y nadie lleva la banca. */
  familia?: {
    titulares: (ids: readonly string[]) => Promise<string[]>;
    alIniciar: () => Promise<string[]>;
    exigirQueSeaSuyo: (eventoId: string) => Promise<void>;
  };
}

const LISTO: ResultadoPaso = { resultado: 'listo' };

/**
 * Un partido registrado sin internet llega completo después: titulares, tiempos,
 * eventos y cierre, cada uno con la hora en que se tocó. Todo se puede volver a
 * mandar sin repetirse, y lo de una segunda persona se suma a lo que ya había,
 * aunque el partido ya esté cerrado.
 */
@Injectable()
export class SincronizarVivoService {
  constructor(
    private readonly partidos: PartidosService,
    private readonly tiempos: TiemposService,
    private readonly alineacion: AlineacionService,
    private readonly eventos: EventosService,
    private readonly cola: ColaEventosEnVivoService,
  ) {}

  async aplicar(
    partidoId: string,
    usuarioId: string,
    pasos: readonly PasoVivo[],
    revision: RevisionPaso,
    ahora: Date,
  ): Promise<ResultadoPaso[]> {
    const resultados: ResultadoPaso[] = [];
    let cambioCerrado = false;
    try {
      for (const paso of pasos) {
        try {
          const r = await this.uno(partidoId, usuarioId, paso, revision, ahora);
          resultados.push(r.resultado);
          cambioCerrado ||= r.cambioCerrado ?? false;
        } catch (error) {
          // Uno que no se puede no frena a los que siguen.
          if (!(error instanceof HttpException)) throw error;
          resultados.push({ resultado: 'rechazado', error: error.message });
        }
      }
    } finally {
      if (cambioCerrado) await this.partidos.recontarCerrado(partidoId);
    }

    return resultados;
  }

  private async uno(
    partidoId: string,
    usuarioId: string,
    paso: PasoVivo,
    revision: RevisionPaso,
    ahora: Date,
  ): Promise<{ resultado: ResultadoPaso; cambioCerrado?: boolean }> {
    const en = new Date(ahora.getTime() - paso.haceMs);
    switch (paso.paso) {
      case 'titulares': {
        // Uno que ya salió del equipo no puede dejar el partido sin empezar.
        const ids = await revision.delEquipo([...new Set(paso.jugadorIds)]);
        if (ids.length === 0) throw new ConflictException('Primero escoge los titulares');
        const como = await this.alineacion.guardarTitularesAntesDeEmpezar(
          partidoId,
          usuarioId,
          revision.familia ? await revision.familia.titulares(ids) : ids,
        );
        // Otra familia lo empezó mientras este celular estaba sin señal.
        if (revision.familia && como === 'ya_empezo') {
          for (const id of ids) {
            await this.alineacion.agregarSiHaceFalta(partidoId, id, usuarioId);
          }
        }
        return { resultado: LISTO };
      }
      case 'iniciar': {
        const partido = await this.partidos.obtener(partidoId);
        if (!partido || partido.modoCarga) return { resultado: LISTO };
        await revision.exigirQueSeaElDia(partido);
        const { tipo } = await this.tiempos.iniciarEnVivo(
          partidoId,
          usuarioId,
          (await revision.familia?.alIniciar()) ?? [],
          en,
        );
        if (tipo === 'sin_titulares') throw new ConflictException('Primero escoge los titulares');
        return { resultado: LISTO };
      }
      case 'fin_tiempo':
        return {
          resultado: LISTO,
          ...(await this.tiempos.terminarEn(partidoId, usuarioId, paso.numero, en)),
        };
      case 'empezar_tiempo':
        return {
          resultado: LISTO,
          ...(await this.tiempos.empezarEn(partidoId, usuarioId, paso.numero, en)),
        };
      case 'evento':
        return this.evento(partidoId, usuarioId, paso.evento, en, paso.haceMs, revision);
      case 'borrar': {
        await revision.familia?.exigirQueSeaSuyo(paso.eventoId);
        const { tipo } = await this.eventos.borrar(
          partidoId,
          paso.eventoId,
          usuarioId,
          async (tx, { jugadorId, tiempo }, queda) => {
            if (queda?.jugadorId) {
              const { jugadorId: otro, reportadoPor, id } = queda;
              await this.alineacion.agregarSiHaceFalta(partidoId, otro, reportadoPor, tx, id);
            }
            if (tiempo === null && jugadorId) {
              await this.alineacion.quitarSiSobra(partidoId, jugadorId, tx);
            }
          },
          revision.familia !== undefined,
        );
        if (tipo === 'partido_cerrado') throw new ConflictException('El partido ya se cerró');
        this.cola.limpiarRecientesDePartido(partidoId);
        return { resultado: LISTO };
      }
      case 'cerrar': {
        const { propio, rival, vistoPropio, vistoRival } = paso.marcador;
        await this.partidos.cerrar(
          partidoId,
          usuarioId,
          (hoy) => {
            if (!hoy.modoCarga) throw new ConflictException('El partido no ha empezado');
            // Lo que puso a mano vale; si no tocó nada, valen los goles de todos.
            return {
              propio: propio === vistoPropio ? hoy.marcadorPropio : propio,
              rival: rival === vistoRival ? hoy.marcadorRival : rival,
            };
          },
          en,
        );
        return { resultado: LISTO };
      }
    }
  }

  private async evento(
    partidoId: string,
    usuarioId: string,
    evento: EventoDePaso,
    en: Date,
    haceMs: number,
    revision: RevisionPaso,
  ): Promise<{ resultado: ResultadoPaso; cambioCerrado: boolean }> {
    const partido = await this.partidos.obtener(partidoId);
    if (!partido?.modoCarga) throw new ConflictException('El partido no ha empezado');
    const quienes = await revision.jugadores(partido, evento, partido.modoCarga === 'en_vivo');
    const tardio = haceMs > TARDE_MS;
    const {
      como,
      evento: guardado,
      cambioCerrado,
    } = await this.eventos.anotarDelCelular({
      id: evento.id,
      partidoId,
      tipo: evento.tipo,
      equipoOrigen: evento.equipoOrigen,
      ...quienes,
      reportadoPor: usuarioId,
      en,
      tardio,
      vistos: evento.vistos,
      revisar: (tx, bloqueado, momento) =>
        this.revisar(tx, bloqueado, quienes, usuarioId, momento, tardio, Boolean(revision.familia)),
    });
    if (guardado && !tardio) this.cola.anotarReciente(partidoId, guardado);

    return { resultado: { resultado: como }, cambioCerrado };
  }

  /** Las reglas de quién podía hacerlo; devuelve el cambio que ya lo decía, si lo hay. */
  private async revisar(
    tx: EjecutorDb,
    partido: Partido,
    { jugadorId, jugadorEntraId }: { jugadorId: string | null; jugadorEntraId: string | null },
    usuarioId: string,
    en: Date,
    tardio: boolean,
    sinBanca: boolean,
  ): Promise<string | null> {
    if (!jugadorId) return null;
    if (partido.modoCarga === 'post_partido' || sinBanca) {
      await this.alineacion.agregarSiHaceFalta(partido.id, jugadorId, usuarioId, tx);
      return null;
    }
    if (jugadorEntraId) {
      const { titulares, cambios } = await this.alineacion.conCambios(partido.id, tx);
      if (titulares.length === 0) return null;
      const nuevo: CambioConHora = {
        id: '',
        sale: jugadorId,
        entra: jugadorEntraId,
        creadoEn: en,
        de: usuarioId,
      };
      const choque = chocaElCambio(titulares, cambios, nuevo);
      if (!choque) return null;
      if (cambios.some((c) => c.id === choque.mismo && c.de === usuarioId)) {
        throw new ConflictException('Ese cambio ya lo habías anotado');
      }
      if (choque.mismo) return choque.mismo;
      throw new ConflictException('Ese cambio ya no se puede: revisa quién está en la cancha');
    }
    // Lo que se anotó sin señal pasó de verdad, aunque el cambio que lo explica no haya quedado.
    if (tardio || (await this.alineacion.estabaEnCancha(partido.id, jugadorId, en, tx))) {
      return null;
    }
    if (partido.tiempoEstado !== 'en_curso') {
      if ((await this.alineacion.participantesDe(partido.id, tx)).includes(jugadorId)) return null;
      throw new ConflictException('Ese jugador no jugó este partido');
    }
    throw new ConflictException('Ese jugador está en la banca. Anota primero el cambio.');
  }
}
