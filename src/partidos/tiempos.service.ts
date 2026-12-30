import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { claveEnCancha, claveEstadoPartido } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import { partidoTiempos, partidos, usuarios } from '../db/schema';
import { AlineacionService } from './alineacion.service';
import { calcularMinuto, type Minuto, type TiempoJugado } from './minuto';
import { mapearPartido, type Partido } from './partido.mapper';

/** En qué punto del partido está la carga: qué tiempo corre y en qué minuto. */
export interface ContextoDeCarga {
  partido: Partido;
  /** Tiempo al que se imputan los eventos. Nunca menor que 1. */
  tiempo: number;
  minuto: Minuto;
  /** Los tiempos del formato ya se jugaron todos: no hay reloj corriendo. */
  sinReloj: boolean;
}

export type ResultadoInicio =
  | { tipo: 'iniciado'; partido: Partido }
  | { tipo: 'ya_en_vivo'; partido: Partido }
  /** No se puede arrancar sin al menos un titular: es la única forma de que
   * el minuto jugado por niño sea confiable. */
  | { tipo: 'sin_titulares'; partido: Partido }
  | { tipo: 'cerrado'; partido: Partido }
  | { tipo: 'no_existe' };

export type ResultadoInicioPostPartido =
  | { tipo: 'iniciado'; partido: Partido }
  /** Ya tiene un modo elegido (en vivo o post partido); no hay nada que arrancar. */
  | { tipo: 'ya_tiene_modo'; partido: Partido }
  | { tipo: 'cerrado'; partido: Partido }
  | { tipo: 'no_existe' };

export type ResultadoTiempo =
  /** Hay un tiempo corriendo. `recienIniciado` distingue si lo arrancó esta llamada. */
  | { tipo: 'en_curso'; partido: Partido; recienIniciado: boolean }
  /** Se jugaron todos los tiempos del formato; se puede seguir cargando sin reloj. */
  | { tipo: 'sin_tiempos'; partido: Partido }
  | { tipo: 'cerrado'; partido: Partido }
  | { tipo: 'no_existe' };

export type ResultadoFinTiempo =
  | { tipo: 'finalizado'; partido: Partido; numero: number; esUltimo: boolean }
  | { tipo: 'ya_finalizado'; partido: Partido; porQuien: string | null }
  | { tipo: 'no_iniciado'; partido: Partido }
  | { tipo: 'cerrado'; partido: Partido }
  | { tipo: 'no_existe' };

/** Ningún tiempo dura tanto: si sigue corriendo, se les olvidó terminarlo. */
const HORAS_OLVIDADO = 3;

/** Lo que alguien tenía sin enviar todavía entra a un partido cerrado. */
const DIAS_PARA_COMPLETAR = 2;

/**
 * Lo que llega de un celular dice a qué hora se tocó, y eso no se puede comprobar:
 * pasados unos días del cierre, el resultado solo cambia reabriendo el partido.
 */
export function exigirCierreReciente(partido: Partido, ahora: Date = new Date()): void {
  if (partido.estado !== 'cerrado') return;
  const pasaron = ahora.getTime() - (partido.cerradoEn?.getTime() ?? 0);
  if (pasaron > DIAS_PARA_COMPLETAR * 24 * 3600_000) {
    throw new ConflictException('El partido se cerró hace más de dos días');
  }
}

export const seOlvidoTerminar = (
  { tiempoEstado, tiempoIniciadoEn }: Pick<Partido, 'tiempoEstado' | 'tiempoIniciadoEn'>,
  ahora: Date = new Date(),
): boolean =>
  tiempoEstado === 'en_curso' &&
  tiempoIniciadoEn !== null &&
  ahora.getTime() - tiempoIniciadoEn.getTime() > HORAS_OLVIDADO * 3_600_000;

/**
 * Los tiempos del partido y el minuto que se deriva de ellos.
 *
 * Toda transición de tiempo se hace bajo un `select ... for update` sobre la
 * fila del partido. Es lo que hace que dos personas tocando "Finalizar tiempo"
 * a la vez no cierren el tiempo dos veces ni lo cierren y lo reabran: la
 * segunda espera, relee el estado ya cambiado y responde "ya lo finalizó
 * Carlos". Sin lock, ambas leerían `en_curso` y ambas escribirían.
 */
@Injectable()
export class TiemposService {
  constructor(
    private readonly db: DbService,
    private readonly alineacion: AlineacionService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  /**
   * Pasa el partido a modo en vivo y arranca el Tiempo 1.
   *
   * La titular normalmente ya se guardó antes, sin arrancar nada
   * (`AlineacionService.guardarTitulares`, vía el paso `titulares` del
   * flujo): elegirla no dispara el arranque por sí sola. `titularesIds`
   * sigue existiendo para quien llama a esto directamente (tests, scripts):
   * si viene con datos, `guardarTitulares` los deja guardados (reemplazando
   * cualquier selección previa) antes de arrancar; no hace falta chequear
   * si la lista viene vacía, `guardarTitulares` ya no hace nada en ese caso.
   */
  async iniciarEnVivo(
    partidoId: string,
    usuarioId: string,
    titularesIds: readonly string[] = [],
    /** Cuándo se tocó, si el celular estaba sin señal. */
    ahora: Date = new Date(),
  ): Promise<ResultadoInicio> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const partido = await this.bloquear(tx, partidoId);

      if (!partido) return { tipo: 'no_existe' as const };
      if (partido.estado === 'cerrado') return { tipo: 'cerrado' as const, partido };

      if (partido.tiempoEstado !== 'no_iniciado' || partido.modoCarga === 'en_vivo') {
        return { tipo: 'ya_en_vivo' as const, partido };
      }

      await this.alineacion.guardarTitulares(partidoId, usuarioId, titularesIds, tx);

      if (!(await this.alineacion.hayTitulares(partidoId, tx))) {
        return { tipo: 'sin_titulares' as const, partido };
      }

      await tx.insert(partidoTiempos).values({
        partidoId,
        numero: 1,
        iniciadoEn: ahora,
        iniciadoPor: usuarioId,
      });

      const [fila] = await tx
        .update(partidos)
        .set({
          modoCarga: 'en_vivo',
          estado: 'en_progreso',
          iniciadoPor: partido.iniciadoPor ?? usuarioId,
          tiempoActual: 1,
          tiempoEstado: 'en_curso',
          tiempoIniciadoEn: ahora,
        })
        .where(eq(partidos.id, partidoId))
        .returning();

      return { tipo: 'iniciado' as const, partido: mapearPartido(fila) };
    });

    if (resultado.tipo === 'iniciado') {
      await Promise.all([
        this.cache?.invalidar(claveEstadoPartido(partidoId)),
        this.cache?.invalidar(claveEnCancha(partidoId)),
      ]);
    }

    return resultado;
  }

  /**
   * Pasa el partido a modo post partido (RF-4.1): sin reloj, así que a
   * diferencia de `iniciarEnVivo` no toca `partido_tiempos` ni `tiempoEstado`
   * — se queda en `no_iniciado`, que es exactamente lo correcto: nunca corre
   * un reloj.
   */
  async iniciarPostPartido(
    partidoId: string,
    usuarioId: string,
    /** Quiénes jugaron, si ya se sabe: en los equipos de familias, su hijo. */
    jugaron: readonly string[] = [],
  ): Promise<ResultadoInicioPostPartido> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const partido = await this.bloquear(tx, partidoId);

      if (!partido) return { tipo: 'no_existe' as const };
      if (partido.estado === 'cerrado') return { tipo: 'cerrado' as const, partido };

      if (partido.modoCarga !== null) {
        return { tipo: 'ya_tiene_modo' as const, partido };
      }

      // Post partido no mide minutos jugados, así que no necesita titular
      // para nada -- pero alguien pudo haber elegido una con "👥 Elegir
      // titular" y cambiado de opinión. Sin este borrado, esa titular
      // huérfana quedaría contaminando las notas del resumen con jugadores
      // que quizás nunca tuvieron un evento en esta carga.
      await this.alineacion.borrarTitulares(partidoId, tx);
      await this.alineacion.guardarTitulares(partidoId, usuarioId, jugaron, tx);

      const [fila] = await tx
        .update(partidos)
        .set({
          modoCarga: 'post_partido',
          estado: 'en_progreso',
          iniciadoPor: partido.iniciadoPor ?? usuarioId,
        })
        .where(eq(partidos.id, partidoId))
        .returning();

      return { tipo: 'iniciado' as const, partido: mapearPartido(fila) };
    });

    if (resultado.tipo === 'iniciado') {
      await Promise.all([
        this.cache?.invalidar(claveEstadoPartido(partidoId)),
        this.cache?.invalidar(claveEnCancha(partidoId)),
      ]);
    }

    return resultado;
  }

  /**
   * Garantiza que haya un tiempo corriendo antes de cargar un evento (RF-3.8).
   *
   * Si el tiempo anterior está finalizado, arranca el siguiente en ese mismo
   * momento: durante un partido nadie se acuerda de tocar "Iniciar Tiempo 2"
   * antes de cargar el gol que acaba de pasar.
   */
  async asegurarTiempoEnCurso(partidoId: string, usuarioId: string): Promise<ResultadoTiempo> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const partido = await this.bloquear(tx, partidoId);

      if (!partido) return { tipo: 'no_existe' as const };
      if (partido.estado === 'cerrado') return { tipo: 'cerrado' as const, partido };

      if (partido.tiempoEstado === 'en_curso') {
        return { tipo: 'en_curso' as const, partido, recienIniciado: false };
      }

      const siguiente = partido.tiempoEstado === 'no_iniciado' ? 1 : partido.tiempoActual + 1;

      if (siguiente > partido.cantidadTiempos) {
        return { tipo: 'sin_tiempos' as const, partido };
      }

      const ahora = new Date();

      await tx.insert(partidoTiempos).values({
        partidoId,
        numero: siguiente,
        iniciadoEn: ahora,
        iniciadoPor: usuarioId,
      });

      const [fila] = await tx
        .update(partidos)
        .set({
          modoCarga: partido.modoCarga ?? 'en_vivo',
          estado: 'en_progreso',
          iniciadoPor: partido.iniciadoPor ?? usuarioId,
          tiempoActual: siguiente,
          tiempoEstado: 'en_curso',
          tiempoIniciadoEn: ahora,
        })
        .where(eq(partidos.id, partidoId))
        .returning();

      return { tipo: 'en_curso' as const, partido: mapearPartido(fila), recienIniciado: true };
    });

    if (resultado.tipo === 'en_curso' && resultado.recienIniciado) {
      await this.cache?.invalidar(claveEstadoPartido(partidoId));
    }

    return resultado;
  }

  async finalizarTiempo(partidoId: string, usuarioId: string): Promise<ResultadoFinTiempo> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const partido = await this.bloquear(tx, partidoId);

      if (!partido) return { tipo: 'no_existe' as const };
      if (partido.estado === 'cerrado') return { tipo: 'cerrado' as const, partido };
      if (partido.tiempoEstado === 'no_iniciado') return { tipo: 'no_iniciado' as const, partido };

      if (partido.tiempoEstado === 'finalizado') {
        return {
          tipo: 'ya_finalizado' as const,
          partido,
          porQuien: await this.quienFinalizo(tx, partidoId, partido.tiempoActual),
        };
      }

      const ahora = new Date();

      await tx
        .update(partidoTiempos)
        .set({ finalizadoEn: ahora, finalizadoPor: usuarioId })
        .where(
          and(
            eq(partidoTiempos.partidoId, partidoId),
            eq(partidoTiempos.numero, partido.tiempoActual),
            isNull(partidoTiempos.finalizadoEn),
          ),
        );

      const [fila] = await tx
        .update(partidos)
        .set({ tiempoEstado: 'finalizado' })
        .where(eq(partidos.id, partidoId))
        .returning();

      return {
        tipo: 'finalizado' as const,
        partido: mapearPartido(fila),
        numero: partido.tiempoActual,
        esUltimo: partido.tiempoActual >= partido.cantidadTiempos,
      };
    });

    if (resultado.tipo === 'finalizado') {
      await this.cache?.invalidar(claveEstadoPartido(partidoId));
    }

    return resultado;
  }

  /**
   * El fin de un tiempo que se tocó sin señal, a la hora en que se tocó. Si ya lo
   * había terminado alguien, vale el suyo; si lo cerró Yako por olvidado, vale este.
   */
  async terminarEn(
    partidoId: string,
    usuarioId: string,
    numero: number,
    en: Date,
  ): Promise<{ cambioCerrado: boolean }> {
    return this.conTiempos(partidoId, async (tx, partido, tiempos) => {
      const suyo = tiempos.find((t) => t.numero === numero);
      const siguiente = tiempos.find((t) => t.numero === numero + 1);
      if (!suyo || (suyo.finalizadoEn && suyo.finalizadoPor)) return false;
      const fin = Math.max(
        suyo.iniciadoEn.getTime(),
        Math.min(en.getTime(), siguiente?.iniciadoEn.getTime() ?? Infinity),
      );
      await tx
        .update(partidoTiempos)
        .set({ finalizadoEn: new Date(fin), finalizadoPor: usuarioId })
        .where(and(eq(partidoTiempos.partidoId, partidoId), eq(partidoTiempos.numero, numero)));
      if (partido.tiempoActual === numero) {
        await tx
          .update(partidos)
          .set({ tiempoEstado: 'finalizado' })
          .where(eq(partidos.id, partidoId));
      }

      return true;
    });
  }

  /** El inicio de un tiempo que se tocó sin señal. Si ya había empezado, vale ese. */
  async empezarEn(
    partidoId: string,
    usuarioId: string,
    numero: number,
    en: Date,
  ): Promise<{ cambioCerrado: boolean }> {
    return this.conTiempos(partidoId, async (tx, partido, tiempos) => {
      if (tiempos.some((t) => t.numero === numero)) return false;
      const anterior = tiempos.find((t) => t.numero === numero - 1);
      if (!anterior || numero > partido.cantidadTiempos) {
        throw new ConflictException('Ese tiempo no se puede iniciar');
      }
      const inicio = new Date(Math.max(en.getTime(), anterior.iniciadoEn.getTime()));
      // El anterior terminó antes, aunque quien lo cerró lo haya tocado después.
      if (!anterior.finalizadoEn || anterior.finalizadoEn > inicio) {
        await tx
          .update(partidoTiempos)
          .set({ finalizadoEn: inicio, finalizadoPor: anterior.finalizadoPor ?? usuarioId })
          .where(
            and(eq(partidoTiempos.partidoId, partidoId), eq(partidoTiempos.numero, numero - 1)),
          );
      }
      await tx
        .insert(partidoTiempos)
        .values({ partidoId, numero, iniciadoEn: inicio, iniciadoPor: usuarioId });
      await tx
        .update(partidos)
        .set({
          tiempoActual: numero,
          tiempoIniciadoEn: inicio,
          ...(partido.estado === 'cerrado' ? {} : { tiempoEstado: 'en_curso' as const }),
        })
        .where(eq(partidos.id, partidoId));

      return true;
    });
  }

  /** De un partido ya cerrado no queda ningún tiempo corriendo: va hasta lo último que pasó. */
  async cerrarSueltos(partidoId: string): Promise<void> {
    await this.db.db.execute(sql`
      update partido_tiempos t set finalizado_en = greatest(t.iniciado_en,
        (select max(e.creado_en) from eventos e where e.partido_id = t.partido_id
          and e.tiempo = t.numero and e.eliminado_en is null))
      from partidos p
      where p.id = t.partido_id and p.id = ${partidoId} and p.estado = 'cerrado'
        and t.finalizado_en is null`);
  }

  private async conTiempos(
    partidoId: string,
    fn: (
      tx: EjecutorDb,
      partido: Partido,
      tiempos: (typeof partidoTiempos.$inferSelect)[],
    ) => Promise<boolean>,
  ): Promise<{ cambioCerrado: boolean }> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const partido = await this.bloquear(tx, partidoId);
      if (!partido) throw new NotFoundException('Partido no encontrado');
      if (partido.modoCarga !== 'en_vivo') return { cambio: false, cambioCerrado: false };
      const tiempos = await tx
        .select()
        .from(partidoTiempos)
        .where(eq(partidoTiempos.partidoId, partidoId))
        .orderBy(asc(partidoTiempos.numero));
      const cambio = await fn(tx, partido, tiempos);
      if (cambio) exigirCierreReciente(partido);

      return { cambio, cambioCerrado: cambio && partido.estado === 'cerrado' };
    });
    if (resultado.cambio) await this.cache?.invalidar(claveEstadoPartido(partidoId));

    return { cambioCerrado: resultado.cambioCerrado };
  }

  /**
   * Termina el tiempo que nadie terminó. Queda con lo que duraba en el papel, o
   * hasta lo último que se registró: contar las horas de más inflaría los minutos
   * de todos los niños.
   */
  async terminarOlvidado(partidoId: string, ahora: Date = new Date()): Promise<void> {
    const termino = await this.db.db.transaction(async (tx) => {
      const partido = await this.bloquear(tx, partidoId);
      if (!partido || !seOlvidoTerminar(partido, ahora)) return false;
      await tx.execute(sql`
        update partido_tiempos t set finalizado_en = least(
          t.iniciado_en + make_interval(hours => ${HORAS_OLVIDADO}),
          greatest(
            t.iniciado_en + make_interval(mins => ${partido.minutosPorTiempo}),
            (select max(e.creado_en) from eventos e where e.partido_id = t.partido_id
              and e.tiempo = t.numero and e.eliminado_en is null)))
        where t.partido_id = ${partidoId} and t.finalizado_en is null`);
      await tx
        .update(partidos)
        .set({ tiempoEstado: 'finalizado' })
        .where(eq(partidos.id, partidoId));

      return true;
    });
    if (termino) await this.cache?.invalidar(claveEstadoPartido(partidoId));
  }

  /** Cierra el tiempo abierto, si lo hay. Lo usa el cierre del partido. */
  async cerrarTiempoAbierto(
    tx: EjecutorDb,
    partidoId: string,
    usuarioId: string,
    en: Date = new Date(),
  ): Promise<void> {
    await tx
      .update(partidoTiempos)
      .set({
        finalizadoEn: sql`greatest(${partidoTiempos.iniciadoEn}, ${en.toISOString()}::timestamptz)`,
        finalizadoPor: usuarioId,
      })
      .where(and(eq(partidoTiempos.partidoId, partidoId), isNull(partidoTiempos.finalizadoEn)));
  }

  async tiemposDe(partidoId: string, tx?: EjecutorDb): Promise<TiempoJugado[]> {
    return (tx ?? this.db.db)
      .select({
        numero: partidoTiempos.numero,
        iniciadoEn: partidoTiempos.iniciadoEn,
        finalizadoEn: partidoTiempos.finalizadoEn,
      })
      .from(partidoTiempos)
      .where(eq(partidoTiempos.partidoId, partidoId))
      .orderBy(asc(partidoTiempos.numero));
  }

  /**
   * Dónde imputar un evento que se carga ahora.
   *
   * Con todos los tiempos jugados —o en un partido reabierto— no hay reloj
   * corriendo, pero se sigue pudiendo cargar: el evento va al último tiempo,
   * con el minuto final acumulado. Es la única forma de completar lo que faltó
   * sin inventar un tiempo que nadie jugó.
   */
  async contextoDeCarga(
    partido: Partido,
    tx?: EjecutorDb,
    ahora: Date = new Date(),
  ): Promise<ContextoDeCarga> {
    const tiempos = await this.tiemposDe(partido.id, tx);

    return {
      partido,
      tiempo: Math.max(1, Math.min(partido.tiempoActual, partido.cantidadTiempos)),
      minuto: calcularMinuto(tiempos, partido, ahora),
      sinReloj: partido.tiempoEstado !== 'en_curso',
    };
  }

  private async bloquear(tx: EjecutorDb, partidoId: string): Promise<Partido | null> {
    const [fila] = await tx
      .select()
      .from(partidos)
      .where(eq(partidos.id, partidoId))
      .for('update')
      .limit(1);

    return fila ? mapearPartido(fila) : null;
  }

  private async quienFinalizo(
    tx: EjecutorDb,
    partidoId: string,
    numero: number,
  ): Promise<string | null> {
    const [fila] = await tx
      .select({ nombre: usuarios.nombre })
      .from(partidoTiempos)
      .leftJoin(usuarios, eq(usuarios.id, partidoTiempos.finalizadoPor))
      .where(and(eq(partidoTiempos.partidoId, partidoId), eq(partidoTiempos.numero, numero)))
      .limit(1);

    return fila?.nombre ?? null;
  }
}
