import { eq, sql, type SQL } from 'drizzle-orm';
import type { EjecutorDb } from '../db/db.service';
import { academias, equipos } from '../db/schema';

/**
 * Lo que recorre todas las academias pasa por aquí: los equipos de familias no se
 * facturan, no reciben encuestas ni semáforo, no van a torneos y no están en las
 * tareas del día. Es el único sitio que decide eso.
 */
export const soloAcademias = (): SQL => eq(academias.tipo, 'academia');

/** Lo mismo cuando la consulta tiene el equipo y no la academia. */
export const equipoDeAcademia = (equipoId: SQL): SQL => sql`exists (
  select 1 from equipos eq_a join academias ac_a on ac_a.id = eq_a.academia_id
  where eq_a.id = ${equipoId} and ac_a.tipo = 'academia')`;

export async function esEquipoDeFamilias(ejecutor: EjecutorDb, equipoId: string): Promise<boolean> {
  const [fila] = await ejecutor
    .select({ tipo: academias.tipo })
    .from(equipos)
    .innerJoin(academias, eq(academias.id, equipos.academiaId))
    .where(eq(equipos.id, equipoId));

  return fila?.tipo === 'familia';
}
