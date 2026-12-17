import { aMinutos } from './disponibilidad';

/** Un partido ya puesto en la grilla, lo que necesitan los choques y la agenda. */
export interface PartidoEnGrilla {
  id: string;
  fecha: string | null;
  /** `HH:MM`. */
  hora: string | null;
  canchaId: string | null;
  localId: string | null;
  visitanteId: string | null;
  /** Minutos que ocupa la cancha. */
  duracion: number;
}

export interface Choque {
  tipo: 'equipo' | 'cancha';
  /** El equipo (id de inscripción) o la cancha que choca. */
  id: string;
  fecha: string;
  partidos: [string, string];
}

const solapan = (a: PartidoEnGrilla, b: PartidoEnGrilla) => {
  const ia = aMinutos(a.hora as string);
  const ib = aMinutos(b.hora as string);
  return ia < ib + b.duracion && ib < ia + a.duracion;
};

/**
 * Los avisos del calendario (diseño `TCalendario`): un equipo con dos
 * partidos que se pisan el mismo día, o una cancha con dos partidos a la vez.
 */
export function choques(partidos: readonly PartidoEnGrilla[]): Choque[] {
  const r: Choque[] = [];
  const porFecha = new Map<string, PartidoEnGrilla[]>();
  for (const p of partidos) {
    if (!p.fecha || !p.hora) continue;
    porFecha.set(p.fecha, [...(porFecha.get(p.fecha) ?? []), p]);
  }
  for (const [fecha, lista] of porFecha) {
    for (let i = 0; i < lista.length; i++) {
      for (let j = i + 1; j < lista.length; j++) {
        const [a, b] = [lista[i], lista[j]];
        if (!solapan(a, b)) continue;
        const par: [string, string] = [a.id, b.id];
        if (a.canchaId && a.canchaId === b.canchaId) {
          r.push({ tipo: 'cancha', id: a.canchaId, fecha, partidos: par });
        }
        const ea = [a.localId, a.visitanteId].filter((x): x is string => !!x);
        for (const e of new Set(ea)) {
          if (e === b.localId || e === b.visitanteId) {
            r.push({ tipo: 'equipo', id: e, fecha, partidos: par });
          }
        }
      }
    }
  }
  return r;
}
