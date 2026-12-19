/**
 * Aviso de invitaciones en el panel de una academia invitada a un torneo de
 * otro organizador (`docs/plan-torneos-saas.md`, «Aviso de invitaciones»).
 * Sin base de datos: decide si una invitación todavía le pide algo a la
 * academia y qué le pide.
 */

export type EstadoInvitacion = 'enviada' | 'vista' | 'aceptada' | 'rechazada';
export type EstadoInscripcion =
  'pendiente' | 'confirmada' | 'no_participa' | 'retirada' | 'descalificada';

/** `responder`: aún no la acepta. `elegir_equipos`: la aceptó, pero falta el equipo de Yako en alguna categoría. */
export type MotivoInvitacion = 'responder' | 'elegir_equipos';

export interface InscripcionDeInvitacion {
  estado: EstadoInscripcion;
  equipoId: string | null;
}

/** La inscripción sigue en juego: la academia todavía puede jugar esa categoría. */
export function inscripcionActiva(estado: EstadoInscripcion): boolean {
  return estado === 'pendiente' || estado === 'confirmada';
}

/** Qué le pide la invitación a la academia, o `null` si ya no le pide nada. */
export function clasificarInvitacion(
  estado: EstadoInvitacion,
  inscripciones: readonly InscripcionDeInvitacion[],
): MotivoInvitacion | null {
  if (estado === 'enviada' || estado === 'vista') return 'responder';
  if (estado === 'rechazada') return null;
  return inscripciones.some((i) => inscripcionActiva(i.estado) && i.equipoId === null)
    ? 'elegir_equipos'
    : null;
}
