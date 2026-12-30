import { createHash } from 'node:crypto';

const GOLES = new Set(['gol', 'gol_penal', 'gol_tiro_libre', 'autogol']);

/** Las jugadas que mueven el marcador. */
export const esGol = (tipo: string): boolean => GOLES.has(tipo);

/**
 * El id de la copia sale del original y del equipo que la recibe: traerlo otra vez
 * encuentra la misma fila, y no se repite aunque dos personas lo toquen a la vez.
 */
export function idDeCopia(equipoDestinoId: string, originalId: string): string {
  const h = createHash('sha256').update(`${equipoDestinoId}:${originalId}`).digest('hex');
  const variante = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);

  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface JugadaPorPasar {
  tipo: string;
  equipoOrigen: 'propio' | 'rival';
  jugadorId: string | null;
  jugadorEntraId: string | null;
}

/**
 * Quién queda en la copia de una jugada, o `null` si no pasa. `ninos`: de la ficha de
 * cada niño con permiso a la suya en la academia. Un gol siempre pasa, porque es del
 * marcador; si su niño no tiene permiso, queda como «Gol del equipo».
 */
export function jugadaQuePasa(
  e: JugadaPorPasar,
  ninos: ReadonlyMap<string, string>,
): { jugadorId: string | null; jugadorEntraId: string | null } | null {
  const jugadorId = (e.jugadorId && ninos.get(e.jugadorId)) || null;
  const jugadorEntraId = (e.jugadorEntraId && ninos.get(e.jugadorEntraId)) || null;

  if (e.tipo === 'cambio')
    return jugadorId && jugadorEntraId ? { jugadorId, jugadorEntraId } : null;
  if (e.equipoOrigen === 'rival' || esGol(e.tipo) || jugadorId) {
    return { jugadorId, jugadorEntraId };
  }

  return null;
}

/** El mensaje listo para WhatsApp. No lleva datos de niños. */
export function mensajeParaAcademia(equipo: string, familias: number, enlace: string): string {
  const quienes =
    familias > 1
      ? `somos ${familias} familias anotando los partidos`
      : 'estamos anotando los partidos';

  return `Hola, profe. En ${equipo} ${quienes} en Yako. Si la academia se une, usted recibe el equipo ya armado y con su historia. ${enlace}`;
}
