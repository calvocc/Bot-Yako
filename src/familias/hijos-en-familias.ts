import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { EjecutorDb } from '../db/db.service';
import { academias, equipos, familiasEquipo, jugadores, personas } from '../db/schema';

/**
 * Los hijos en equipos de familias. Allá no hay acudientes registrados por una
 * academia: el lazo es la familia que confirmó quien creó el equipo.
 */
export async function hijosEnFamilias(
  db: EjecutorDb,
  usuarioIds: readonly string[],
  filtro: { personaId?: string; equipoId?: string } = {},
) {
  if (usuarioIds.length === 0) return [];

  return db
    .selectDistinct({
      usuarioId: familiasEquipo.usuarioId,
      jugadorId: jugadores.id,
      personaId: personas.id,
      nombre: personas.nombre,
      equipoId: equipos.id,
      academiaId: academias.id,
      academiaNombre: academias.nombre,
    })
    .from(familiasEquipo)
    .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
    .innerJoin(personas, eq(personas.id, jugadores.personaId))
    .innerJoin(equipos, eq(equipos.id, familiasEquipo.equipoId))
    .innerJoin(academias, eq(academias.id, equipos.academiaId))
    .where(
      and(
        inArray(familiasEquipo.usuarioId, [...usuarioIds]),
        eq(familiasEquipo.estado, 'confirmada'),
        isNotNull(jugadores.personaId),
        eq(jugadores.activo, true),
        eq(personas.estado, 'activo'),
        filtro.personaId ? eq(personas.id, filtro.personaId) : undefined,
        filtro.equipoId ? eq(equipos.id, filtro.equipoId) : undefined,
      ),
    );
}
