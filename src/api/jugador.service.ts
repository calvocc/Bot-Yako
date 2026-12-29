import { Injectable, UnauthorizedException } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { type ObjetoR2, urlFotoParaJugador } from '../almacenamiento';
import { ComunidadFotosService } from '../comunidad/comunidad-fotos.service';
import { DbService } from '../db/db.service';
import { equipos, sedes } from '../db/schema';
import { EntrenamientosService } from '../entrenamientos/entrenamientos.service';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import { InsigniasService } from '../insignias/insignias.service';
import { hoyLocal } from '../partidos/fechas';
import { SIGLA_POSICION } from '../resumen/carta-mvp';
import type { JugadorActivo } from './accesos-jugador.service';
import { FamiliaService, type NinoConFichas } from './familia.service';
import {
  asistenciaPorMes,
  entrenosDelJugador,
  minutosPorPartido,
  promediosDestacados,
  rachaActual,
  resumenDeTemporada,
  resumirAsistencia,
} from './jugador';
import { lineaDeJugador, type LineaJugador, type PartidoPanel } from './partidos-panel';
import { PartidosPanelService } from './partidos-panel.service';
import { hashToken } from './sesion';

/** Hasta dónde mira "Próximos entrenos". */
export const DIAS_ENTRENOS_JUGADOR = 14;

export interface EntrenoProximo {
  fecha: string;
  equipoNombre: string;
  /** La sede del equipo; `null` si no tiene. */
  sede: string | null;
}

/** Un partido con lo que hizo el niño; `null` si todavía no se juega. */
export type PartidoJugador = PartidoPanel & { yo: LineaJugador | null };

/**
 * Lo que ve el niño en su vista: su ficha, sus partidos, sus entrenos y su
 * nivel. Usa los mismos cálculos que la academia y la familia. Nunca lleva
 * pagos, datos de sus papás ni nombres o ids de otros niños (Ley 1581).
 */
@Injectable()
export class JugadorService {
  constructor(
    private readonly db: DbService,
    private readonly familia: FamiliaService,
    private readonly ambitos: AmbitoService,
    private readonly entrenamientos: EntrenamientosService,
    private readonly partidosPanel: PartidosPanelService,
    private readonly insigniasSvc: InsigniasService,
    private readonly fotosComunidad: ComunidadFotosService,
  ) {}

  /** Quién es: para el encabezado de todas las pantallas. */
  async yo({ personaId, venceEn }: JugadorActivo) {
    const nino = await this.nino(personaId);

    return {
      // Para distinguirlo en un celular compartido, sin sacar su identificador.
      huella: hashToken(personaId).slice(0, 16),
      nombre: nino.nombre,
      academiaNombre: nino.academiaNombre,
      equipos: nino.equipos,
      fotoUrl: urlFotoParaJugador(nino.fotoUrl),
      venceEn: venceEn.toISOString(),
    };
  }

  /** Su ficha con promedios, lo que viene y su último partido. */
  async inicio(personaId: string, hoy: string = hoyLocal()) {
    const temporada = Number(hoy.slice(0, 4));
    const nino = await this.nino(personaId);
    const [suyos, lista, entrenos] = await Promise.all([
      this.temporadaDe(nino, temporada, hoy),
      this.partidosPanel.deHijo(idsDeEquipos(nino), temporada, hoy),
      this.proximosEntrenos(nino, hoy),
    ]);
    const jugados = lista.jugados.map((p) => ({ ...p, yo: suyos.lineas.get(p.id) ?? null }));

    return {
      temporada,
      // El equipo con el que más ha jugado, primero.
      equipos: suyos.equipos
        .map(({ ficha, fila, entrenos: asistencia }) => ({
          equipoId: ficha.equipoId,
          equipoNombre: ficha.equipoNombre,
          dorsal: ficha.dorsal,
          posicion: ficha.posicion ? SIGLA_POSICION[ficha.posicion] : null,
          partidos: fila?.partidos ?? 0,
          minutosPorPartido: fila ? minutosPorPartido(fila) : null,
          promedio: fila?.promedio ?? null,
          asistencia: resumirAsistencia(asistencia),
          destacadas: fila ? promediosDestacados(fila) : [],
        }))
        .sort((a, b) => b.partidos - a.partidos),
      proximoPartido: lista.proximo,
      proximoEntreno: entrenos[0] ?? null,
      ultimoPartido: jugados.find((p) => p.yo?.jugo) ?? null,
    };
  }

  /** Los partidos de sus equipos en la temporada, con lo que hizo en cada uno. */
  async partidos(
    personaId: string,
    temporada: number = temporadaActual(),
    hoy: string = hoyLocal(),
  ) {
    const nino = await this.nino(personaId);
    const [suyos, lista] = await Promise.all([
      this.temporadaDe(nino, temporada, hoy),
      this.partidosPanel.deHijo(idsDeEquipos(nino), temporada, hoy),
    ]);

    const jugados = await this.fotosComunidad.conCantidadDeFotos(lista.jugados, {
      cara: 'jugador',
      personaId,
    });

    return {
      temporada,
      temporadasDisponibles: lista.temporadasDisponibles,
      resumen: resumenDeTemporada(suyos.equipos.flatMap((e) => e.fila ?? [])),
      // Un partido viejo que nadie cerró no es un próximo partido.
      proximos: lista.pendientes.filter(
        (p) => p.estado === 'en_progreso' || p.torneo?.sinFecha || p.fecha >= hoy,
      ),
      jugados: jugados.map((p): PartidoJugador & { fotos: number } => ({
        ...p,
        yo: suyos.lineas.get(p.id) ?? null,
      })),
    };
  }

  async partido(personaId: string, partidoId: string) {
    const nino = await this.nino(personaId);

    return this.partidosPanel.fichaDeJugador(
      idsDeEquipos(nino),
      new Set(nino.fichas.map((f) => f.jugadorId)),
      partidoId,
    );
  }

  /** Los próximos 14 días y su asistencia de la temporada. */
  async entrenos(personaId: string, hoy: string = hoyLocal()) {
    const temporada = Number(hoy.slice(0, 4));
    const nino = await this.nino(personaId);
    const [proximos, suyos] = await Promise.all([
      this.proximosEntrenos(nino, hoy),
      this.temporadaDe(nino, temporada, hoy),
    ]);
    const todos = suyos.equipos.flatMap((e) => e.entrenos);

    return {
      temporada,
      proximos,
      asistencia: resumirAsistencia(todos),
      racha: rachaActual(todos),
      porMes: asistenciaPorMes(todos),
    };
  }

  async insignias(personaId: string) {
    const nino = await this.nino(personaId);

    return this.insigniasSvc.deNino(nino.academiaId, personaId);
  }

  async foto(personaId: string): Promise<ObjetoR2> {
    return this.familia.leerFoto((await this.nino(personaId)).fotoUrl);
  }

  private async nino(personaId: string): Promise<NinoConFichas> {
    const nino = await this.familia.ninoActivo(personaId);
    // El guard ya lo comprobó; solo pasa si lo retiraron en este instante.
    if (!nino) throw new UnauthorizedException('El acceso venció o ya no existe');

    return nino;
  }

  /** Su temporada en cada equipo y su línea en cada partido ya cerrado. */
  private async temporadaDe(nino: NinoConFichas, temporada: number, hoy: string) {
    const lineas = new Map<string, LineaJugador>();
    const porEquipo = [];

    for (const ficha of nino.fichas) {
      const [datos, listas] = await Promise.all([
        this.ambitos.datosDe(ficha.equipoId, temporada, { tipo: 'temporada' }),
        this.entrenamientos.asistenciaPorFecha(ficha.equipoId, temporada, hoy),
      ]);
      const suyo = new Set([ficha.jugadorId]);
      for (const rendimiento of datos.porPartido) {
        lineas.set(rendimiento.partidoId, lineaDeJugador(rendimiento, suyo));
      }
      const primerPartido =
        datos.partidos
          .filter((p) => lineas.get(p.id)?.jugo)
          .map((p) => p.fecha)
          .sort()[0] ?? null;

      porEquipo.push({
        ficha,
        fila: datos.filas.find((f) => f.jugadorId === ficha.jugadorId) ?? null,
        entrenos: entrenosDelJugador(listas, ficha.jugadorId, primerPartido),
      });
    }

    return { equipos: porEquipo, lineas };
  }

  private async proximosEntrenos(nino: NinoConFichas, hoy: string): Promise<EntrenoProximo[]> {
    const ids = idsDeEquipos(nino);
    if (ids.length === 0) return [];

    const conSede = await this.db.db
      .select({ id: equipos.id, nombre: equipos.nombre, sede: sedes.nombre })
      .from(equipos)
      .leftJoin(sedes, eq(sedes.id, equipos.sedeId))
      .where(inArray(equipos.id, ids));
    const porEquipo = await Promise.all(
      conSede.map(async (e) =>
        (await this.entrenamientos.proximasFechas(e.id, DIAS_ENTRENOS_JUGADOR, hoy)).map(
          (fecha) => ({ fecha, equipoNombre: e.nombre, sede: e.sede }),
        ),
      ),
    );

    return porEquipo.flat().sort((a, b) => a.fecha.localeCompare(b.fecha));
  }
}

function idsDeEquipos(nino: NinoConFichas): string[] {
  return nino.equipos.map((e) => e.id);
}
