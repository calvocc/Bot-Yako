import { and, eq, gte, isNull, or, sql, type SQL } from 'drizzle-orm';
import { jugadores, personas } from '../db/schema';
import { hoyLocal } from '../partidos/fechas';

/**
 * Un jugador se ve en el bot si está activo en su equipo Y el niño está
 * activo en la academia (`personas.estado`). Un niño inactivo en la academia
 * desaparece de asistencia, carga de partidos, listados y acceso de los
 * papás, igual que uno dado de baja (sección 6.3 de `docs/yako-saas-producto.md`).
 *
 * Una inactivación programada cuya fecha ya pasó cuenta como inactivo,
 * aunque el cierre de mes (`NinosService.aplicarCierres`) todavía no la haya
 * aplicado: así nunca se ve a un niño un día de más.
 *
 * Una ficha sin persona (no debería haber después de la migración 0024)
 * cuenta como activa en la academia: nunca se oculta a nadie por falta de dato.
 */
export function condicionPersonaActiva(hoy: string = hoyLocal()): SQL {
  return sql`not exists (select 1 from ${personas} p_vis where p_vis.id = ${jugadores.personaId} and (p_vis.estado <> 'activo' or p_vis.inactivacion_programada_para < ${hoy}::date))`;
}

/**
 * La misma regla, para consultas que parten de `personas` (no de
 * `jugadores`): un niño sin ninguna ficha en un equipo también cuenta, y el
 * filtro usa `idx_personas_academia`.
 */
export function condicionEstaPersonaActiva(hoy: string = hoyLocal()): SQL {
  return and(
    eq(personas.estado, 'activo'),
    or(isNull(personas.inactivacionProgramadaPara), gte(personas.inactivacionProgramadaPara, hoy)),
  ) as SQL;
}

export function condicionJugadorVisible(hoy: string = hoyLocal()): SQL {
  return and(eq(jugadores.activo, true), condicionPersonaActiva(hoy)) as SQL;
}

/**
 * ¿Ese usuario es acudiente de esa persona? Por el contacto que anotó la
 * academia o por el vínculo del bot. Las dos son columnas de quien consulta.
 */
export const esAcudiente = (usuario: SQL, persona: SQL): SQL =>
  sql`(exists (select 1 from acudientes_contacto ac_v
      where ac_v.persona_id = ${persona} and ac_v.usuario_id = ${usuario})
    or exists (select 1 from usuarios_jugadores uj_v join jugadores j_v on j_v.id = uj_v.jugador_id
      where j_v.persona_id = ${persona} and uj_v.usuario_id = ${usuario}))`;

/** Misma regla que `condicionPersonaActiva`, para una fila ya leída. */
export function personaActivaEn(
  estado: string | null | undefined,
  inactivacionProgramadaPara: string | null | undefined,
  hoy: string = hoyLocal(),
): boolean {
  if (!estado) return true;
  if (estado !== 'activo') return false;

  return !inactivacionProgramadaPara || inactivacionProgramadaPara >= hoy;
}
