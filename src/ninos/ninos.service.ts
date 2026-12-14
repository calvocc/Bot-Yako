import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  equipos,
  jugadores,
  personas,
  personasCambiosEstado,
  personasPeriodosActivos,
} from '../db/schema';
import { fechaEfectivaInactivacion } from '../facturacion/periodos';
import { hoyLocal } from '../partidos/fechas';

export type EstadoNino = 'activo' | 'inactivo' | 'archivado';

/** Un niño de la academia, como lo ve el admin en /ninos. */
export interface NinoAcademia {
  personaId: string;
  nombre: string;
  estado: EstadoNino;
  /** Último día en que sigue activo, si el admin pidió inactivarlo. */
  inactivacionProgramadaPara: string | null;
  /** Equipos donde tiene ficha activa en el equipo. */
  equipos: string[];
}

export type ResultadoCambio =
  | { tipo: 'activado' }
  | { tipo: 'inactivacion_programada'; hasta: string }
  | { tipo: 'inactivacion_cancelada' }
  | { tipo: 'sin_cambios'; estado: EstadoNino; inactivacionProgramadaPara: string | null }
  | { tipo: 'no_encontrado' };

/**
 * Estado de los niños en la academia: lo que decide qué se ve en el bot y qué
 * se factura. Reglas en `docs/yako-saas-producto.md`, sección 6.3 y 6.4:
 * - Activar es inmediato y cuenta en el mes en curso.
 * - Inactivar se programa para el cierre del mes (se puede cancelar antes).
 * - Todo cambio queda en `personas_cambios_estado`.
 *
 * `hoy` se recibe como parámetro (por defecto, hoy en Colombia) para que las
 * pruebas puedan recorrer un mes entero sin esperar.
 */
@Injectable()
export class NinosService {
  constructor(private readonly db: DbService) {}

  async listar(academiaId: string, hoy: string = hoyLocal()): Promise<NinoAcademia[]> {
    await this.aplicarCierres(hoy, academiaId);

    return this.consultar(academiaId);
  }

  /**
   * Un niño, filtrado en SQL. No aplica los cierres: lo abre `/ninos` desde
   * la lista, que ya los aplicó, y cada acción revisa el estado al escribir.
   */
  async obtener(academiaId: string, personaId: string): Promise<NinoAcademia | null> {
    const [nino] = await this.consultar(academiaId, personaId);
    return nino ?? null;
  }

  private async consultar(academiaId: string, personaId?: string): Promise<NinoAcademia[]> {
    const filas = await this.db.db
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        estado: personas.estado,
        inactivacionProgramadaPara: personas.inactivacionProgramadaPara,
        equipos: sql<
          string[] | null
        >`array_agg(distinct ${equipos.nombre}) filter (where ${jugadores.activo})`,
      })
      .from(personas)
      .leftJoin(jugadores, eq(jugadores.personaId, personas.id))
      .leftJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(
        and(
          eq(personas.academiaId, academiaId),
          ne(personas.estado, 'archivado'),
          personaId ? eq(personas.id, personaId) : undefined,
        ),
      )
      .groupBy(personas.id)
      .orderBy(asc(personas.nombre));

    return filas.map((f) => ({ ...f, equipos: (f.equipos ?? []).sort() }));
  }

  /** Activa a un niño inactivo, o cancela su inactivación si estaba programada. */
  async activar(
    academiaId: string,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoCambio> {
    await this.aplicarCierres(hoy, academiaId);

    return this.db.db.transaction(async (tx) => {
      const persona = await this.bloquear(tx, academiaId, personaId);

      if (!persona) return { tipo: 'no_encontrado' };

      if (persona.estado === 'activo') {
        if (persona.inactivacionProgramadaPara) {
          return this.cancelarEn(tx, personaId, usuarioId, hoy);
        }

        return { tipo: 'sin_cambios', estado: 'activo', inactivacionProgramadaPara: null };
      }

      await tx
        .update(personas)
        .set({ estado: 'activo', inactivacionProgramadaPara: null })
        .where(eq(personas.id, personaId));
      await tx.insert(personasPeriodosActivos).values({ personaId, desde: hoy });
      await this.auditar(tx, personaId, 'activar', hoy, usuarioId);

      return { tipo: 'activado' };
    });
  }

  /** Pide inactivarlo: sigue activo (y se cobra) hasta el último día del mes. */
  async programarInactivacion(
    academiaId: string,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoCambio> {
    await this.aplicarCierres(hoy, academiaId);

    return this.db.db.transaction(async (tx) => {
      const persona = await this.bloquear(tx, academiaId, personaId);

      if (!persona) return { tipo: 'no_encontrado' };

      if (persona.estado !== 'activo' || persona.inactivacionProgramadaPara) {
        return {
          tipo: 'sin_cambios',
          estado: persona.estado,
          inactivacionProgramadaPara: persona.inactivacionProgramadaPara,
        };
      }

      const hasta = fechaEfectivaInactivacion(hoy);

      await tx
        .update(personas)
        .set({ inactivacionProgramadaPara: hasta })
        .where(eq(personas.id, personaId));
      await this.auditar(tx, personaId, 'programar_inactivacion', hasta, usuarioId);

      return { tipo: 'inactivacion_programada', hasta };
    });
  }

  async cancelarInactivacion(
    academiaId: string,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoCambio> {
    await this.aplicarCierres(hoy, academiaId);

    return this.db.db.transaction(async (tx) => {
      const persona = await this.bloquear(tx, academiaId, personaId);

      if (!persona) return { tipo: 'no_encontrado' };

      if (persona.estado !== 'activo' || !persona.inactivacionProgramadaPara) {
        return {
          tipo: 'sin_cambios',
          estado: persona.estado,
          inactivacionProgramadaPara: persona.inactivacionProgramadaPara,
        };
      }

      return this.cancelarEn(tx, personaId, usuarioId, hoy);
    });
  }

  /**
   * Aplica las inactivaciones cuya fecha ya pasó: el niño pasa a inactivo y
   * su período activo se cierra EN LA FECHA PROGRAMADA (no hoy), así que la
   * factura sale igual aunque esto corra días después. Idempotente: lo usan
   * /ninos al abrir y la tarea diaria del cierre de mes.
   */
  async aplicarCierres(hoy: string = hoyLocal(), academiaId?: string): Promise<number> {
    const vencidas = await this.db.db
      .select({ id: personas.id, hasta: personas.inactivacionProgramadaPara })
      .from(personas)
      .where(
        and(
          eq(personas.estado, 'activo'),
          isNotNull(personas.inactivacionProgramadaPara),
          lt(personas.inactivacionProgramadaPara, hoy),
          academiaId ? eq(personas.academiaId, academiaId) : undefined,
        ),
      );

    let aplicadas = 0;

    for (const { id, hasta } of vencidas) {
      await this.db.db.transaction(async (tx) => {
        const [aplicada] = await tx
          .update(personas)
          .set({ estado: 'inactivo', inactivacionProgramadaPara: null })
          .where(
            and(
              eq(personas.id, id),
              eq(personas.estado, 'activo'),
              eq(personas.inactivacionProgramadaPara, hasta!),
            ),
          )
          .returning({ id: personas.id });

        // Otro proceso ya la aplicó (o el admin la canceló justo ahora).
        if (!aplicada) return;

        await tx
          .update(personasPeriodosActivos)
          .set({ hasta })
          .where(
            and(eq(personasPeriodosActivos.personaId, id), isNull(personasPeriodosActivos.hasta)),
          );
        await this.auditar(tx, id, 'inactivar', hasta!, undefined);
        aplicadas++;
      });
    }

    // Solo las que aplicó esta corrida: otra pudo ganarle o el admin cancelar.
    return aplicadas;
  }

  private async cancelarEn(
    tx: EjecutorDb,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string,
  ): Promise<ResultadoCambio> {
    await tx
      .update(personas)
      .set({ inactivacionProgramadaPara: null })
      .where(eq(personas.id, personaId));
    await this.auditar(tx, personaId, 'cancelar_inactivacion', hoy, usuarioId);

    return { tipo: 'inactivacion_cancelada' };
  }

  private async bloquear(tx: EjecutorDb, academiaId: string, personaId: string) {
    const [persona] = await tx
      .select({
        estado: personas.estado,
        inactivacionProgramadaPara: personas.inactivacionProgramadaPara,
      })
      .from(personas)
      .where(and(eq(personas.id, personaId), eq(personas.academiaId, academiaId)))
      .for('update')
      .limit(1);

    return persona ?? null;
  }

  private async auditar(
    tx: EjecutorDb,
    personaId: string,
    accion: typeof personasCambiosEstado.$inferInsert.accion,
    efectivoEn: string,
    usuarioId: string | undefined,
  ): Promise<void> {
    await tx
      .insert(personasCambiosEstado)
      .values({ personaId, accion, efectivoEn, usuarioId: usuarioId ?? null });
  }
}
