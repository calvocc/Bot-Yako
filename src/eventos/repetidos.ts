import type { Marcador } from './eventos.service';
import { type EquipoOrigen, mueveElMarcador, type TipoEvento } from './evento.tipos';

/**
 * Qué hacer cuando dos personas anotan lo mismo y a una le faltaba la señal.
 *
 * En menos de un minuto es lo mismo y se une solo. Un gol con más diferencia
 * cambia el marcador: si pudo ser el mismo, lo decide una persona. Lo demás
 * cuenta aparte.
 */

/** Más cerca que esto, dos personas vieron lo mismo. */
export const MISMO_MS = 60_000;
/** Hasta aquí, dos goles del mismo niño (o del rival) pueden ser uno solo. */
export const DUDA_MS = 5 * 60_000;
/** Con autores distintos, solo si están muy cerca. */
export const DUDA_OTRO_AUTOR_MS = 2 * 60_000;

export interface Anotado {
  id: string;
  tipo: TipoEvento;
  equipoOrigen: EquipoOrigen;
  jugadorId: string | null;
  jugadorEntraId: string | null;
  creadoEn: Date;
}

/** A quién le suma: un autogol del equipo es el mismo que un «Gol rival». */
export function ladoQueSuma(tipo: TipoEvento, origen: EquipoOrigen): EquipoOrigen | null {
  if (!mueveElMarcador(tipo)) return null;
  if (tipo !== 'autogol') return origen;

  return origen === 'propio' ? 'rival' : 'propio';
}

function comparables(a: Anotado, b: Anotado): boolean {
  const lado = ladoQueSuma(a.tipo, a.equipoOrigen);
  if (lado) return lado === ladoQueSuma(b.tipo, b.equipoOrigen);
  if (a.tipo !== b.tipo || a.equipoOrigen !== b.equipoOrigen) return false;

  return a.tipo === 'cambio' ? a.jugadorEntraId === b.jugadorEntraId : a.jugadorId === b.jugadorId;
}

const mismoAutor = (a: Anotado, b: Anotado): boolean =>
  !a.jugadorId || !b.jugadorId || a.jugadorId === b.jugadorId;

/**
 * `otros` son los de las demás personas que todavía no tienen pareja entre los
 * de quien manda este: así dos pases seguidos se emparejan de a uno.
 */
export function buscarRepetido(
  nuevo: Anotado,
  otros: readonly Anotado[],
  {
    sinReloj,
    conDudas,
    vistos = [],
  }: {
    /** Después del partido no hay minutos: solo se sabe quién y qué. */
    sinReloj: boolean;
    /** Solo si llegó tarde: en vivo ya veía en su pantalla el gol anterior. */
    conDudas: boolean;
    /** Los de otras personas que ya veía al tocar el suyo: es otro. */
    vistos?: readonly string[];
  },
): { id: string; como: 'unido' | 'duda' } | null {
  const lejos = (o: Anotado) => Math.abs(o.creadoEn.getTime() - nuevo.creadoEn.getTime());
  const cerca = otros
    .filter((o) => comparables(nuevo, o))
    .sort(
      (a, b) => Number(mismoAutor(nuevo, b)) - Number(mismoAutor(nuevo, a)) || lejos(a) - lejos(b),
    );
  if (sinReloj) {
    const igual = cerca.find((o) => mismoAutor(nuevo, o) && !vistos.includes(o.id));

    return igual ? { id: igual.id, como: 'unido' } : null;
  }
  const mismo = cerca.find((o) => lejos(o) < MISMO_MS);
  if (mismo) return { id: mismo.id, como: 'unido' };
  if (!conDudas || !ladoQueSuma(nuevo.tipo, nuevo.equipoOrigen)) return null;
  const duda = cerca.find(
    (o) =>
      !vistos.includes(o.id) && lejos(o) <= (mismoAutor(nuevo, o) ? DUDA_MS : DUDA_OTRO_AUTOR_MS),
  );

  return duda ? { id: duda.id, como: 'duda' } : null;
}

/**
 * El marcador de un partido cerrado cuando sus goles cambian. Si lo habían
 * puesto a mano, solo sube cuando los goles ya suman más: el que llega puede ser
 * justo el que habían corregido.
 */
export function confirmadoTras(confirmado: Marcador, antes: Marcador, despues: Marcador): Marcador {
  const lado = (l: keyof Marcador) =>
    confirmado[l] === antes[l] ? despues[l] : Math.max(confirmado[l], despues[l]);

  return { propio: lado('propio'), rival: lado('rival') };
}
