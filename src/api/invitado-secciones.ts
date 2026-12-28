import type { JugadorCarrusel } from './panel.service';
import type { FichaPartido } from './partidos-panel';

/** Lo que se puede dejar ver en un enlace temporal, una por pestaña del panel. */
export const SECCIONES_INVITADO = [
  'plantilla',
  'partidos',
  'cifras',
  'alertas',
  'entrenos',
] as const;

export type SeccionInvitado = (typeof SECCIONES_INVITADO)[number];

/** Las que existen, sin repetir y en el orden de siempre. Un valor desconocido no da acceso. */
export function ordenarSecciones(secciones: readonly string[]): SeccionInvitado[] {
  return SECCIONES_INVITADO.filter((s) => secciones.includes(s));
}

/** La plantilla para quien no tiene «cifras»: quién es cada niño, sin cómo le va. */
export function plantillaSinCifras(jugadores: readonly JugadorCarrusel[]): JugadorCarrusel[] {
  return jugadores.map((j) => ({
    ...j,
    partidos: 0,
    goles: 0,
    asistencias: 0,
    promedio: null,
  }));
}

/** La ficha para quien no tiene «cifras»: el marcador y los goles, sin notas ni minutos. */
export function fichaSinCifras(ficha: FichaPartido): FichaPartido {
  return {
    ...ficha,
    figura: null,
    numeros: { tiros: null, atajadas: null },
    juego: [],
    defensa: [],
    tarjetas: [],
    eventos: [],
    plantel: [],
  };
}
