import { Injectable, Optional } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { claveEnCancha } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import { eventos, partidos, partidoTitulares } from '../db/schema';
import {
  calcularMinutosJugados,
  type CambioConHora,
  type CambioJugado,
  derivarEnCancha,
} from './alineacion';

/** Entre dos celulares, un cambio y lo que pasó en esa jugada pueden llegar en desorden. */
const MARGEN_CAMBIO_MS = 60_000;

@Injectable()
export class AlineacionService {
  constructor(
    private readonly db: DbService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  async titularesDe(partidoId: string, tx?: EjecutorDb): Promise<string[]> {
    const filas = await (tx ?? this.db.db)
      .select({ jugadorId: partidoTitulares.jugadorId })
      .from(partidoTitulares)
      .where(eq(partidoTitulares.partidoId, partidoId));

    return filas.map((f) => f.jugadorId);
  }

  /**
   * Si ya se eligió titular para este partido, sin importar el modo de
   * carga ni si ya arrancó.
   *
   * Es el gate de `cargar.flujo.ts` para ofrecer "En vivo"/"Post partido":
   * elegir titular ya no arranca el partido por sí sola, así que hace falta
   * poder preguntar "¿ya hay titular?" por separado de "¿ya arrancó?".
   */
  async hayTitulares(partidoId: string, tx?: EjecutorDb): Promise<boolean> {
    const [fila] = await (tx ?? this.db.db)
      .select({ jugadorId: partidoTitulares.jugadorId })
      .from(partidoTitulares)
      .where(eq(partidoTitulares.partidoId, partidoId))
      .limit(1);

    return fila !== undefined;
  }

  /**
   * Guarda la titular sin arrancar el partido, reemplazando lo que hubiera.
   *
   * A propósito separado de `TiemposService.iniciarEnVivo`: elegir titular
   * tiene que poder hacerse en cualquier momento —incluso antes de decidir
   * si se carga en vivo o post partido—, sin que eso dispare el arranque.
   * Reemplaza en vez de sumar (borra lo guardado antes y vuelve a insertar)
   * porque, a diferencia de cuando esto vivía en la misma transacción que
   * `iniciarEnVivo` bajo el lock de la fila del partido, ya no hay nada que
   * serialice dos confirmaciones para el mismo partido: con un `insert`
   * aditivo, dos papás confirmando titulares distintas (o alguien
   * corrigiendo su propia elección) terminarían mezclando ambas listas en
   * `partido_titulares` en vez de que la última reemplace a la anterior.
   */
  async guardarTitulares(
    partidoId: string,
    usuarioId: string,
    titularesIds: readonly string[],
    tx?: EjecutorDb,
  ): Promise<void> {
    if (titularesIds.length === 0) return;

    const valores = titularesIds.map((jugadorId) => ({
      partidoId,
      jugadorId,
      creadoPor: usuarioId,
    }));

    if (tx) {
      await tx.delete(partidoTitulares).where(eq(partidoTitulares.partidoId, partidoId));
      await tx.insert(partidoTitulares).values(valores);

      return;
    }

    await this.db.db.transaction(async (t) => {
      await t.delete(partidoTitulares).where(eq(partidoTitulares.partidoId, partidoId));
      await t.insert(partidoTitulares).values(valores);
    });
    await this.cache?.invalidar(claveEnCancha(partidoId));
  }

  /** Como `guardarTitulares`, pero solo si nadie lo inició mientras se escogían. */
  async guardarTitularesAntesDeEmpezar(
    partidoId: string,
    usuarioId: string,
    titularesIds: readonly string[],
  ): Promise<'guardados' | 'ya_empezo' | 'partido_cerrado'> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const [partido] = await tx
        .select({
          estado: partidos.estado,
          modo: partidos.modoCarga,
          tiempo: partidos.tiempoEstado,
        })
        .from(partidos)
        .where(eq(partidos.id, partidoId))
        .for('update');

      if (partido?.estado === 'cerrado') return 'partido_cerrado' as const;
      if (partido?.modo || partido?.tiempo !== 'no_iniciado') return 'ya_empezo' as const;
      await this.guardarTitulares(partidoId, usuarioId, titularesIds, tx);

      return 'guardados' as const;
    });

    if (resultado === 'guardados') await this.cache?.invalidar(claveEnCancha(partidoId));

    return resultado;
  }

  /**
   * Borra la titular guardada, si la hay.
   *
   * La usa `TiemposService.iniciarPostPartido`: post partido no mide minutos
   * jugados, así que no tiene sentido dejar colgada una titular que alguien
   * eligió con "👥 Elegir titular" y después no terminó usando -- quedaría
   * contaminando `datosDeParticipacion` y, con eso, las notas del resumen
   * con jugadores que quizás nunca tuvieron un evento en esa carga.
   */
  async borrarTitulares(partidoId: string, tx?: EjecutorDb): Promise<void> {
    await (tx ?? this.db.db)
      .delete(partidoTitulares)
      .where(eq(partidoTitulares.partidoId, partidoId));
    if (!tx) await this.cache?.invalidar(claveEnCancha(partidoId));
  }

  /**
   * Quién sigue en cancha ahora mismo.
   *
   * Vacío significa dos cosas distintas según quien llama: "todavía no se
   * eligió titular" (un partido nuevo, antes del gate) o "este partido
   * arrancó antes de que la titular existiera" (uno legado). En los dos
   * casos, quien filtra jugadores con esto tiene que caer de vuelta a la
   * plantilla completa en vez de no ofrecer a nadie — ver `cargar.flujo.ts`.
   */
  async enCanchaDe(partidoId: string, tx?: EjecutorDb): Promise<Set<string>> {
    const [titulares, cambios] = await Promise.all([
      this.titularesDe(partidoId, tx),
      this.cambiosDe(partidoId, tx),
    ]);

    return derivarEnCancha(titulares, cambios);
  }

  /** Si jugaba en ese momento. Sin titulares no se sabe, y no se le niega a nadie. */
  async estabaEnCancha(
    partidoId: string,
    jugadorId: string,
    momento: Date,
    tx?: EjecutorDb,
  ): Promise<boolean> {
    const [titulares, cambios] = await Promise.all([
      this.titularesDe(partidoId, tx),
      this.cambiosDe(partidoId, tx),
    ]);
    if (titulares.length === 0) return true;
    const desde = momento.getTime() - MARGEN_CAMBIO_MS;
    const hasta = momento.getTime() + MARGEN_CAMBIO_MS;
    const antes = cambios.filter((c) => c.creadoEn.getTime() <= desde);

    return (
      derivarEnCancha(titulares, antes).has(jugadorId) ||
      cambios.some(
        (c) =>
          c.entra === jugadorId && c.creadoEn.getTime() > desde && c.creadoEn.getTime() <= hasta,
      )
    );
  }

  /**
   * Todos los que jugaron en algún momento del partido: titulares más quien
   * entró por cambio. A diferencia de `enCanchaDe` (quién sigue en cancha
   * ahora mismo), esto no descuenta a quien ya salió -- es la base para
   * mostrar la nota de todos en el resumen, no solo de quien terminó el
   * partido.
   */
  async participantesDe(partidoId: string, tx?: EjecutorDb): Promise<string[]> {
    const [titulares, cambios] = await Promise.all([
      this.titularesDe(partidoId, tx),
      this.cambiosDe(partidoId, tx),
    ]);

    return [...new Set([...titulares, ...cambios.map((c) => c.entra)])];
  }

  /**
   * Minutos jugados por cada jugador, para el bono de cierre (valla invicta
   * / goles recibidos) de `puntaje.ts`.
   *
   * Devuelve un `Map` vacío -- no hay forma honesta de saber minutos, y por
   * lo tanto tampoco se disparan los bonos de cierre para ese partido, pero
   * sí puede seguir habiendo notas de quien tuvo algún evento -- en dos
   * casos: sin `minutoFinal` (nunca corrió un reloj; un partido cargado
   * post partido siempre cae acá, aunque desde `pasoParticipantesPost`
   * tenga titulares registrados) o sin titulares (partido legado, de antes
   * de que ese paso existiera).
   */
  async minutosJugadosDe(
    partidoId: string,
    minutoFinal: number,
    tx?: EjecutorDb,
  ): Promise<Map<string, number>> {
    if (minutoFinal <= 0) return new Map();

    const [titulares, cambios] = await Promise.all([
      this.titularesDe(partidoId, tx),
      this.cambiosDe(partidoId, tx),
    ]);

    if (titulares.length === 0) return new Map();

    return calcularMinutosJugados(minutoFinal, titulares, cambios);
  }

  /**
   * `participantesDe` + `minutosJugadosDe` en una sola consulta de titulares
   * y cambios -- `ResumenService.generar` necesita las dos cosas, y sin esto
   * eran dos SELECT de titulares y dos de cambios por cada /resumen.
   *
   * `minutos` sigue el mismo criterio que `minutosJugadosDe` (ver su
   * comentario): vacío sin `minutoFinal` o sin titulares. `titulares` y
   * `cambios` se devuelven también, tal como se leyeron, para quien necesite
   * saber quién estaba en cancha en un minuto dado (goles recibidos por
   * arquero en el rendimiento de `/tabla`) sin volver a pedirlos.
   */
  async datosDeParticipacion(
    partidoId: string,
    minutoFinal: number,
    tx?: EjecutorDb,
  ): Promise<{
    participantes: string[];
    minutos: Map<string, number>;
    titulares: string[];
    cambios: CambioJugado[];
  }> {
    const [titulares, cambios] = await Promise.all([
      this.titularesDe(partidoId, tx),
      this.cambiosDe(partidoId, tx),
    ]);

    return {
      participantes: [...new Set([...titulares, ...cambios.map((c) => c.entra)])],
      minutos:
        minutoFinal <= 0 || titulares.length === 0
          ? new Map<string, number>()
          : calcularMinutosJugados(minutoFinal, titulares, cambios),
      titulares,
      cambios,
    };
  }

  /**
   * Corrige quiénes jugaron en un partido ya cargado ("✏️ Corregir" de
   * `/cargar`): saca de `partido_titulares` a quien no jugó y suma a quien
   * faltó, en una sola transacción. Quien entró por cambio no está en esa
   * tabla: para sacarlo hay que borrar el evento del cambio.
   *
   * Toma el mismo `for update` sobre el partido que `EventosService.borrar`
   * y revalida que siga abierto: sin eso, un cierre que se confirma entre
   * que se mostró la lista y se tocó "Guardar" dejaría cambiando quién jugó
   * en un partido ya cerrado.
   */
  async ajustarParticipantes(
    partidoId: string,
    usuarioId: string,
    cambios: { agregar: readonly string[]; quitar: readonly string[] },
  ): Promise<'ajustado' | 'partido_cerrado' | 'no_existe'> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const [partido] = await tx
        .select({ estado: partidos.estado })
        .from(partidos)
        .where(eq(partidos.id, partidoId))
        .for('update')
        .limit(1);

      if (!partido) return 'no_existe' as const;
      if (partido.estado === 'cerrado') return 'partido_cerrado' as const;

      if (cambios.quitar.length > 0) {
        await tx
          .delete(partidoTitulares)
          .where(
            and(
              eq(partidoTitulares.partidoId, partidoId),
              inArray(partidoTitulares.jugadorId, [...cambios.quitar]),
            ),
          );
      }

      if (cambios.agregar.length > 0) {
        await tx
          .insert(partidoTitulares)
          .values(
            cambios.agregar.map((jugadorId) => ({ partidoId, jugadorId, creadoPor: usuarioId })),
          )
          .onConflictDoNothing();
      }

      return 'ajustado' as const;
    });

    if (resultado === 'ajustado') {
      await this.cache?.invalidar(claveEnCancha(partidoId));
    }

    return resultado;
  }

  /**
   * Suma un jugador a la cancha si todavía no estaba. Si lo suma un evento
   * (`eventoId`, o uno que se guarda en la misma transacción), queda con la hora
   * exacta de ese evento: así `quitarSiSobra` lo distingue de quien alguien marcó.
   *
   * Para cuando alguien que nadie había titularizado ni hecho entrar por
   * cambio aparece de golpe —un chico que se sumó tarde y anota un gol,
   * cargado escribiendo su nombre—: si puede anotar, tiene que poder
   * aparecer en los eventos que siguen también. `onConflictDoNothing` cubre
   * el caso normal de alguien que ya estaba.
   */
  async agregarSiHaceFalta(
    partidoId: string,
    jugadorId: string,
    usuarioId: string,
    tx?: EjecutorDb,
    eventoId?: string,
  ): Promise<void> {
    const creadoEn = eventoId
      ? sql`(select e.creado_en from eventos e where e.id = ${eventoId})`
      : undefined;
    await (tx ?? this.db.db)
      .insert(partidoTitulares)
      .values({ partidoId, jugadorId, creadoPor: usuarioId, creadoEn })
      .onConflictDoNothing();
    if (!tx) await this.cache?.invalidar(claveEnCancha(partidoId));
  }

  /**
   * Quita a quien solo contaba como que jugó por un evento que se borró o que era
   * de otro. A quien marcaron en «¿Quiénes jugaron?», o tiene más eventos, no.
   */
  async quitarSiSobra(partidoId: string, jugadorId: string, tx: EjecutorDb): Promise<void> {
    await tx.execute(sql`
      delete from partido_titulares t
      where t.partido_id = ${partidoId} and t.jugador_id = ${jugadorId}
        and exists (select 1 from eventos e
          where e.partido_id = t.partido_id and e.creado_en = t.creado_en)
        and not exists (select 1 from eventos e
          where e.partido_id = t.partido_id and e.eliminado_en is null
            and t.jugador_id in (e.jugador_id, e.jugador_entra_id))`);
  }

  /** Los titulares y cada cambio con su hora, del primero al último. */
  async conCambios(
    partidoId: string,
    tx: EjecutorDb,
  ): Promise<{ titulares: string[]; cambios: CambioConHora[] }> {
    const [titulares, cambios] = await Promise.all([
      this.titularesDe(partidoId, tx),
      this.cambiosDe(partidoId, tx),
    ]);

    return { titulares, cambios };
  }

  private async cambiosDe(
    partidoId: string,
    tx?: EjecutorDb,
  ): Promise<(CambioJugado & CambioConHora)[]> {
    const filas = await (tx ?? this.db.db)
      .select({
        id: eventos.id,
        sale: eventos.jugadorId,
        entra: eventos.jugadorEntraId,
        minuto: eventos.minutoCalculado,
        creadoEn: eventos.creadoEn,
        de: eventos.reportadoPor,
      })
      .from(eventos)
      .where(
        and(
          eq(eventos.partidoId, partidoId),
          eq(eventos.tipo, 'cambio'),
          isNull(eventos.eliminadoEn),
        ),
      )
      .orderBy(asc(eventos.creadoEn));

    // El check de la base exige los dos jugadores en un cambio; el filtro es
    // solo para que TypeScript lo sepa también.
    return filas.filter(
      (f): f is CambioJugado & CambioConHora => f.sale !== null && f.entra !== null,
    );
  }
}
