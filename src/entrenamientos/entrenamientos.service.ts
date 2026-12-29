import { condicionJugadorVisible } from '../jugadores/visibilidad';
import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  entrenamientoMarcas,
  entrenamientoPresentes,
  entrenamientoRecurrenteDias,
  entrenamientos,
  entrenamientosRecurrentes,
  jugadores,
} from '../db/schema';
import { JugadoresService } from '../jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../partidos/fechas';

export interface Entrenamiento {
  id: string;
  equipoId: string;
  fecha: string;
  recurrenteId: string | null;
}

export interface AsistenciaFecha {
  fecha: string;
  presente: boolean;
}

export interface AsistenciaJugadorDelDia {
  jugadorId: string;
  nombre: string;
  dorsal: number | null;
  presente: boolean;
}

export interface DetalleSesion {
  entrenamiento: Entrenamiento;
  jugadores: AsistenciaJugadorDelDia[];
}

export interface ResumenAsistenciaEquipo {
  totalEntrenamientos: number;
  /** `null` si todavía no hay ningún entrenamiento registrado. */
  promedioAsistencia: number | null;
}

/** Un día de la semana en que el equipo entrena, y desde qué fecha. */
export interface ReglaEntreno {
  dia: number;
  desde: string;
  recurrenteId: string;
}

export interface Marca {
  jugadorId: string;
  presente: boolean;
  /** Cuándo se tocó. `null`: no lo tocaron, así que no le gana a ninguna otra marca. */
  marcadoEn: Date | null;
}

/** Un entrenamiento con la lista tomada y quiénes fueron. */
export interface AsistenciaEquipoFecha {
  fecha: string;
  presentes: Set<string>;
}

/** Asistencia de la temporada para `/stats` → 📅 Entrenamientos. */
export interface AsistenciaTemporada {
  /** Sesiones de la temporada hasta hoy: una futura ya materializada no cuenta. */
  sesiones: number;
  /** Presentes por jugador (`jugadorId -> sesiones a las que fue`). */
  presentes: Map<string, number>;
}

function mapearEntrenamiento(fila: typeof entrenamientos.$inferSelect): Entrenamiento {
  return {
    id: fila.id,
    equipoId: fila.equipoId,
    fecha: fila.fecha,
    recurrenteId: fila.recurrenteId,
  };
}

/**
 * El día de la semana de una fecha `yyyy-mm-dd`, sin pasar por husos horarios
 * -- mismo criterio que `sumarDias` en `partidos/fechas.ts`. 0 = domingo.
 */
export function diaSemanaDe(fechaIso: string): number {
  return new Date(`${fechaIso}T00:00:00Z`).getUTCDay();
}

/** La regla por la que hay entrenamiento ese día, si la hay. */
export function reglaDe(reglas: readonly ReglaEntreno[], fecha: string): ReglaEntreno | null {
  const dia = diaSemanaDe(fecha);

  return reglas.find((r) => r.dia === dia && r.desde <= fecha) ?? null;
}

/** El primer día de entrenamiento desde esa fecha, o `null` sin reglas. */
export function primeraFecha(reglas: readonly ReglaEntreno[], desde: string): string | null {
  const fechas = reglas.map((r) => {
    const inicio = r.desde > desde ? r.desde : desde;

    return sumarDias(inicio, (r.dia - diaSemanaDe(inicio) + 7) % 7);
  });

  return fechas.sort()[0] ?? null;
}

/** Hasta cuándo se pregunta «¿cómo te fue hoy?» después de un entrenamiento. */
const DIAS_VOZ_NINO = 1;

/**
 * Entrenamientos y asistencia (RF nuevo: tomar asistencia por equipo).
 *
 * La recurrencia se resuelve bajo demanda: no hay tarea programada en el
 * bot, así que `asegurarSesionDeHoy` es lo que reemplaza a un cron -- se
 * llama al entrar a `/asistencia`, nunca en segundo plano.
 */
@Injectable()
export class EntrenamientosService {
  constructor(
    private readonly db: DbService,
    private readonly jugadores: JugadoresService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  /**
   * Crea (o reutiliza, si ya existía) la sesión puntual de esa fecha.
   *
   * `onConflictDoNothing` + relectura, no un `insert` a secas: dos personas
   * confirmando `/nuevoentrenamiento` para el mismo equipo y fecha casi a la
   * vez no deben terminar en un error de restricción única, sino compartir
   * la misma sesión -- mismo criterio que `resolverOCrear` en jugadores.
   */
  async crearPuntual(
    equipoId: string,
    fecha: string,
    creadoPor: string,
    objetivo: string | null = null,
  ): Promise<Entrenamiento> {
    return this.db.db.transaction((tx) =>
      this.materializar(equipoId, fecha, creadoPor, null, tx, objetivo),
    );
  }

  /**
   * Da de alta la regla recurrente (equipo + días de la semana) y, si la
   * fecha ancla ya cae en uno de esos días, materializa de una vez esa
   * primera sesión -- para que `/asistencia` tenga algo que mostrar
   * inmediatamente después de crear la recurrencia, sin esperar a la semana
   * que viene. Con `objetivo`, la primera sesión se crea ya aunque caiga
   * después, para poder guardárselo.
   */
  async crearRecurrente(
    equipoId: string,
    diasSemana: readonly number[],
    creadoPor: string,
    fechaAncla: string = hoyLocal(),
    objetivo: string | null = null,
  ): Promise<{ recurrenteId: string; entrenamiento: Entrenamiento | null }> {
    return this.db.db.transaction(async (tx) => {
      const [regla] = await tx
        .insert(entrenamientosRecurrentes)
        .values({ equipoId, creadoPor, desde: fechaAncla })
        .returning();

      await tx
        .insert(entrenamientoRecurrenteDias)
        .values(diasSemana.map((diaSemana) => ({ recurrenteId: regla.id, diaSemana })));

      const primera = primeraFecha(
        diasSemana.map((dia) => ({ dia, desde: fechaAncla, recurrenteId: regla.id })),
        fechaAncla,
      );
      const entrenamiento =
        primera && (primera === fechaAncla || objetivo)
          ? await this.materializar(equipoId, primera, creadoPor, regla.id, tx, objetivo)
          : null;

      return { recurrenteId: regla.id, entrenamiento };
    });
  }

  /**
   * El reemplazo del cron que no existe: si hoy no tiene sesión todavía pero
   * cae en un día de alguna regla recurrente activa de ese equipo, la crea.
   * Idempotente -- se puede llamar en cada `/asistencia` sin duplicar nada.
   */
  async asegurarSesionDeHoy(
    equipoId: string,
    usuarioId: string,
    hoy: string = hoyLocal(),
  ): Promise<Entrenamiento | null> {
    const [existente] = await this.db.db
      .select()
      .from(entrenamientos)
      .where(and(eq(entrenamientos.equipoId, equipoId), eq(entrenamientos.fecha, hoy)))
      .limit(1);

    if (existente) return mapearEntrenamiento(existente);

    const [regla] = await this.db.db
      .select({ id: entrenamientosRecurrentes.id })
      .from(entrenamientosRecurrentes)
      .innerJoin(
        entrenamientoRecurrenteDias,
        eq(entrenamientoRecurrenteDias.recurrenteId, entrenamientosRecurrentes.id),
      )
      .where(
        and(
          eq(entrenamientosRecurrentes.equipoId, equipoId),
          eq(entrenamientosRecurrentes.activo, true),
          or(isNull(entrenamientosRecurrentes.desde), lte(entrenamientosRecurrentes.desde, hoy)),
          eq(entrenamientoRecurrenteDias.diaSemana, diaSemanaDe(hoy)),
        ),
      )
      .limit(1);

    if (!regla) return null;

    return this.materializar(equipoId, hoy, usuarioId, regla.id);
  }

  /**
   * La fecha en que alguna regla recurrente activa de este equipo va a
   * materializar sola su próxima sesión (hoy inclusive), o `null` si no hay
   * ninguna regla activa. Es lo que le permite a `/asistencia` decir "ya
   * tenés una recurrencia, la próxima es tal día" en vez del genérico "no
   * hay nada, creá uno nuevo" -- que sería mal consejo si la regla ya existe.
   */
  async proximaFechaRecurrente(equipoId: string, hoy: string = hoyLocal()): Promise<string | null> {
    return primeraFecha(await this.reglas(equipoId), hoy);
  }

  /**
   * Las fechas en que el equipo entrena desde hoy y por `dias` días: las de
   * sus reglas recurrentes activas y las sesiones puntuales ya creadas.
   */
  async proximasFechas(
    equipoId: string,
    dias: number,
    hoy: string = hoyLocal(),
  ): Promise<string[]> {
    const ventana = Array.from({ length: dias }, (_, i) => sumarDias(hoy, i));
    const [reglas, puntuales] = await Promise.all([
      this.reglas(equipoId),
      this.db.db
        .select({ fecha: entrenamientos.fecha })
        .from(entrenamientos)
        .where(and(eq(entrenamientos.equipoId, equipoId), inArray(entrenamientos.fecha, ventana))),
    ]);
    const creadas = new Set(puntuales.map((p) => p.fecha));

    return ventana.filter((f) => creadas.has(f) || reglaDe(reglas, f) !== null);
  }

  /** Sesiones de un equipo sin asistencia tomada todavía, más recientes primero. */
  async pendientesDeAsistencia(equipoId: string): Promise<Entrenamiento[]> {
    const filas = await this.db.db
      .select()
      .from(entrenamientos)
      .where(
        and(
          eq(entrenamientos.equipoId, equipoId),
          sql`not exists (
            select 1 from ${entrenamientoPresentes}
            where ${entrenamientoPresentes.entrenamientoId} = ${entrenamientos.id}
          )`,
          // «No vino nadie» también es una lista pasada.
          sql`not exists (
            select 1 from ${entrenamientoMarcas}
            where ${entrenamientoMarcas.entrenamientoId} = ${entrenamientos.id}
          )`,
        ),
      )
      .orderBy(desc(entrenamientos.fecha));

    return filas.map(mapearEntrenamiento);
  }

  /**
   * Guarda quiénes asistieron, reemplazando lo que hubiera -- mismo criterio
   * que `AlineacionService.guardarTitulares`: sin esto, dos confirmaciones
   * para el mismo entrenamiento (o corregir la propia) sumarían en vez de
   * reemplazar. A diferencia de esa, acá una lista vacía es un resultado
   * válido ("nadie vino"), así que también se guarda -- nunca se corta antes.
   */
  async guardarPresentes(
    entrenamientoId: string,
    usuarioId: string,
    jugadorIds: readonly string[],
  ): Promise<void> {
    const marcadoEn = new Date();

    await this.db.db.transaction(async (tx) => {
      const [sesion] = await tx
        .select({ equipoId: entrenamientos.equipoId })
        .from(entrenamientos)
        .where(eq(entrenamientos.id, entrenamientoId))
        .for('update');
      if (!sesion) throw new NotFoundException('Ese entrenamiento ya no existe');
      const plantilla = await this.jugadores.listar(sesion.equipoId, false, tx);
      const presentes = new Set(jugadorIds);
      const todos = [...new Set([...plantilla.map((j) => j.id), ...jugadorIds])];

      await tx
        .delete(entrenamientoPresentes)
        .where(eq(entrenamientoPresentes.entrenamientoId, entrenamientoId));
      await tx
        .delete(entrenamientoMarcas)
        .where(eq(entrenamientoMarcas.entrenamientoId, entrenamientoId));

      if (presentes.size > 0) {
        await tx.insert(entrenamientoPresentes).values(
          [...presentes].map((jugadorId) => ({
            entrenamientoId,
            jugadorId,
            creadoPor: usuarioId,
          })),
        );
      }
      if (todos.length > 0) {
        await tx.insert(entrenamientoMarcas).values(
          todos.map((jugadorId) => ({
            entrenamientoId,
            jugadorId,
            presente: presentes.has(jugadorId),
            marcadoEn,
            usuarioId,
          })),
        );
      }
    });

    if (jugadorIds.length > 0) {
      await this.eventosDominio?.emitirAsistenciaGuardada({ entrenamientoId, jugadorIds });
    }
  }

  /**
   * La lista desde el panel: junta lo que marcó cada persona, niño por niño, y
   * gana la marca más nueva aunque llegue después. Volver a mandar lo mismo no
   * cambia nada. Un niño que nadie tocó queda en que no llegó, sin quitarle la
   * marca a quien sí lo tocó.
   */
  async juntarMarcas(
    {
      equipoId,
      fecha,
      recurrenteId,
    }: { equipoId: string; fecha: string; recurrenteId: string | null },
    usuarioId: string,
    marcas: readonly Marca[],
    hoy: string = hoyLocal(),
  ): Promise<void> {
    const { entrenamientoId, llegaron } = await this.db.db.transaction(async (tx) => {
      const { id } = await this.materializar(equipoId, fecha, usuarioId, recurrenteId, tx);
      await tx
        .select({ id: entrenamientos.id })
        .from(entrenamientos)
        .where(eq(entrenamientos.id, id))
        .for('update');
      const [previas, presentes, delEquipo] = await Promise.all([
        tx.select().from(entrenamientoMarcas).where(eq(entrenamientoMarcas.entrenamientoId, id)),
        tx
          .select({ jugadorId: entrenamientoPresentes.jugadorId })
          .from(entrenamientoPresentes)
          .where(eq(entrenamientoPresentes.entrenamientoId, id)),
        this.jugadores.listar(equipoId, false, tx),
      ]);
      const marcaDe = new Map(previas.map((m) => [m.jugadorId, m]));
      const estaba = new Set(presentes.map((p) => p.jugadorId));
      // Uno que salió del equipo mientras la lista esperaba señal no la frena.
      const suyos = new Set(delEquipo.map((j) => j.id));
      const nuevas = marcas.filter((m) => {
        if (!suyos.has(m.jugadorId)) return false;
        const previa = marcaDe.get(m.jugadorId);
        if (!m.marcadoEn) return !previa && !estaba.has(m.jugadorId);

        return !previa?.marcadoEn || m.marcadoEn >= previa.marcadoEn;
      });
      const entran = nuevas.filter((m) => m.presente && !estaba.has(m.jugadorId));
      const salen = nuevas.filter((m) => !m.presente && estaba.has(m.jugadorId));

      if (nuevas.length > 0) {
        await tx
          .insert(entrenamientoMarcas)
          .values(nuevas.map((m) => ({ ...m, entrenamientoId: id, usuarioId })))
          .onConflictDoUpdate({
            target: [entrenamientoMarcas.entrenamientoId, entrenamientoMarcas.jugadorId],
            set: {
              presente: sql`excluded.presente`,
              marcadoEn: sql`excluded.marcado_en`,
              usuarioId: sql`excluded.usuario_id`,
              guardadoEn: sql`now()`,
            },
          });
      }
      if (entran.length > 0) {
        await tx.insert(entrenamientoPresentes).values(
          entran.map(({ jugadorId }) => ({
            entrenamientoId: id,
            jugadorId,
            creadoPor: usuarioId,
          })),
        );
      }
      if (salen.length > 0) {
        await tx.delete(entrenamientoPresentes).where(
          and(
            eq(entrenamientoPresentes.entrenamientoId, id),
            inArray(
              entrenamientoPresentes.jugadorId,
              salen.map((m) => m.jugadorId),
            ),
          ),
        );
      }

      return { entrenamientoId: id, llegaron: entran.map((m) => m.jugadorId) };
    });

    // Una lista vieja que se completa hoy no pregunta «¿cómo te fue?» a destiempo.
    if (llegaron.length > 0 && fecha >= sumarDias(hoy, -DIAS_VOZ_NINO)) {
      await this.eventosDominio?.emitirAsistenciaGuardada({
        entrenamientoId,
        jugadorIds: llegaron,
      });
    }
  }

  /**
   * Toda la plantilla de un equipo en una fecha, marcada presente/ausente --
   * la planilla completa que pide `/asistencias <fecha>`. `null` si ese
   * equipo no tuvo entrenamiento ese día.
   */
  async detalleDeSesion(equipoId: string, fecha: string): Promise<DetalleSesion | null> {
    const [fila] = await this.db.db
      .select()
      .from(entrenamientos)
      .where(and(eq(entrenamientos.equipoId, equipoId), eq(entrenamientos.fecha, fecha)))
      .limit(1);

    if (!fila) return null;

    const entrenamiento = mapearEntrenamiento(fila);

    const [plantilla, presentes] = await Promise.all([
      this.jugadores.listar(equipoId),
      this.db.db
        .select({ jugadorId: entrenamientoPresentes.jugadorId })
        .from(entrenamientoPresentes)
        .where(eq(entrenamientoPresentes.entrenamientoId, entrenamiento.id)),
    ]);

    const presentesIds = new Set(presentes.map((p) => p.jugadorId));

    return {
      entrenamiento,
      jugadores: plantilla.map((j) => ({
        jugadorId: j.id,
        nombre: j.nombre,
        dorsal: j.dorsal,
        presente: presentesIds.has(j.id),
      })),
    };
  }

  /**
   * Fechas de entrenamiento de un equipo, con si ese jugador puntual estuvo
   * presente en cada una -- lo que arma `/asistencias <nombre>`.
   */
  async asistenciaDeJugador(equipoId: string, jugadorId: string): Promise<AsistenciaFecha[]> {
    const filas = await this.db.db
      .select({
        fecha: entrenamientos.fecha,
        presenteId: entrenamientoPresentes.id,
      })
      .from(entrenamientos)
      .leftJoin(
        entrenamientoPresentes,
        and(
          eq(entrenamientoPresentes.entrenamientoId, entrenamientos.id),
          eq(entrenamientoPresentes.jugadorId, jugadorId),
        ),
      )
      .where(eq(entrenamientos.equipoId, equipoId))
      .orderBy(desc(entrenamientos.fecha));

    return filas.map((f) => ({ fecha: f.fecha, presente: f.presenteId !== null }));
  }

  /**
   * Sesiones de la temporada (año de la fecha, hasta hoy) y a cuántas fue
   * cada jugador: el ranking de asistencia de `/stats`. Dos consultas, sin
   * una por jugador.
   */
  async asistenciaPorJugador(
    equipoId: string,
    temporada: number,
    hoy: string = hoyLocal(),
  ): Promise<AsistenciaTemporada> {
    const delPeriodo = and(
      eq(entrenamientos.equipoId, equipoId),
      gte(entrenamientos.fecha, `${temporada}-01-01`),
      lte(entrenamientos.fecha, hoy < `${temporada}-12-31` ? hoy : `${temporada}-12-31`),
    );

    const [[{ total } = { total: 0 }], filas] = await Promise.all([
      this.db.db
        .select({ total: sql<number>`count(*)::int` })
        .from(entrenamientos)
        .where(delPeriodo),
      this.db.db
        .select({
          jugadorId: entrenamientoPresentes.jugadorId,
          presentes: sql<number>`count(*)::int`,
        })
        .from(entrenamientoPresentes)
        .innerJoin(entrenamientos, eq(entrenamientos.id, entrenamientoPresentes.entrenamientoId))
        .where(delPeriodo)
        .groupBy(entrenamientoPresentes.jugadorId),
    ]);

    return {
      sesiones: total,
      presentes: new Map(filas.map((f) => [f.jugadorId, f.presentes])),
    };
  }

  /**
   * Los entrenamientos de la temporada (hasta hoy) con sus presentes, en
   * orden. Uno sin ningún presente no viene: es una lista sin tomar, no una
   * falta de todo el equipo.
   */
  async asistenciaPorFecha(
    equipoId: string,
    temporada: number,
    hoy: string = hoyLocal(),
  ): Promise<AsistenciaEquipoFecha[]> {
    const fin = `${temporada}-12-31`;
    const filas = await this.db.db
      .select({ fecha: entrenamientos.fecha, jugadorId: entrenamientoPresentes.jugadorId })
      .from(entrenamientos)
      .innerJoin(
        entrenamientoPresentes,
        eq(entrenamientoPresentes.entrenamientoId, entrenamientos.id),
      )
      .where(
        and(
          eq(entrenamientos.equipoId, equipoId),
          gte(entrenamientos.fecha, `${temporada}-01-01`),
          lte(entrenamientos.fecha, hoy < fin ? hoy : fin),
        ),
      )
      .orderBy(entrenamientos.fecha);
    const porFecha = new Map<string, Set<string>>();

    for (const { fecha, jugadorId } of filas) {
      porFecha.set(fecha, (porFecha.get(fecha) ?? new Set()).add(jugadorId));
    }

    return [...porFecha].map(([fecha, presentes]) => ({ fecha, presentes }));
  }

  /** Los días en que el equipo entrena según sus reglas activas, sin repetir. */
  async reglas(equipoId: string): Promise<ReglaEntreno[]> {
    const filas = await this.db.db
      .select({
        dia: entrenamientoRecurrenteDias.diaSemana,
        recurrenteId: entrenamientosRecurrentes.id,
        desde: entrenamientosRecurrentes.desde,
        creadoEn: entrenamientosRecurrentes.creadoEn,
      })
      .from(entrenamientoRecurrenteDias)
      .innerJoin(
        entrenamientosRecurrentes,
        eq(entrenamientosRecurrentes.id, entrenamientoRecurrenteDias.recurrenteId),
      )
      .where(
        and(
          eq(entrenamientosRecurrentes.equipoId, equipoId),
          eq(entrenamientosRecurrentes.activo, true),
        ),
      );
    const porDia = new Map<number, ReglaEntreno>();

    for (const { dia, recurrenteId, desde: puesta, creadoEn } of filas) {
      const desde = puesta ?? hoyLocal(creadoEn);
      const otra = porDia.get(dia);
      if (!otra || desde < otra.desde) porDia.set(dia, { dia, desde, recurrenteId });
    }

    return [...porDia.values()].sort((a, b) => a.dia - b.dia);
  }

  /** Cuántos entrenamientos lleva un equipo y su % de asistencia promedio, para `/asistencias` sin argumento. */
  async resumenDeEquipo(equipoId: string): Promise<ResumenAsistenciaEquipo> {
    const [{ total } = { total: 0 }] = await this.db.db
      .select({ total: sql<number>`count(*)::int` })
      .from(entrenamientos)
      .where(eq(entrenamientos.equipoId, equipoId));

    if (total === 0) return { totalEntrenamientos: 0, promedioAsistencia: null };

    const [[{ total: totalPresentes } = { total: 0 }], [{ total: totalJugadores } = { total: 0 }]] =
      await Promise.all([
        this.db.db
          .select({ total: sql<number>`count(*)::int` })
          .from(entrenamientoPresentes)
          .innerJoin(entrenamientos, eq(entrenamientos.id, entrenamientoPresentes.entrenamientoId))
          .where(eq(entrenamientos.equipoId, equipoId)),
        this.db.db
          .select({ total: sql<number>`count(*)::int` })
          .from(jugadores)
          .where(and(eq(jugadores.equipoId, equipoId), condicionJugadorVisible())),
      ]);

    const posible = total * totalJugadores;

    return {
      totalEntrenamientos: total,
      promedioAsistencia: posible > 0 ? Math.round((totalPresentes / posible) * 100) : null,
    };
  }

  /**
   * Inserta la sesión si no existía (`onConflictDoNothing` sobre
   * `entrenamientos_equipo_fecha_key`) y devuelve la fila resultante, sea la
   * recién creada o la que ya hubiera para ese equipo y fecha. El `objetivo`
   * no reemplaza al que ya tuviera.
   */
  private async materializar(
    equipoId: string,
    fecha: string,
    creadoPor: string,
    recurrenteId: string | null,
    tx?: EjecutorDb,
    objetivo: string | null = null,
  ): Promise<Entrenamiento> {
    const ejecutor = tx ?? this.db.db;

    await ejecutor
      .insert(entrenamientos)
      .values({ equipoId, fecha, recurrenteId, creadoPor, objetivo })
      .onConflictDoNothing();
    if (objetivo) {
      await ejecutor
        .update(entrenamientos)
        .set({ objetivo })
        .where(
          and(
            eq(entrenamientos.equipoId, equipoId),
            eq(entrenamientos.fecha, fecha),
            isNull(entrenamientos.objetivo),
          ),
        );
    }

    const [fila] = await ejecutor
      .select()
      .from(entrenamientos)
      .where(and(eq(entrenamientos.equipoId, equipoId), eq(entrenamientos.fecha, fecha)))
      .limit(1);

    return mapearEntrenamiento(fila);
  }
}
