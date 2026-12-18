import { aHora, aMinutos, type Disponibilidad, diaDe, fechasEntre } from './disponibilidad';
import type { PartidoEnGrilla } from './choques';

/**
 * Agenda los partidos en las canchas (`docs/plan-torneos-saas.md` §5.4):
 *
 * - Los días de juego son los días entre el inicio y el fin del torneo en que
 *   alguna cancha tiene disponibilidad. La fecha k del torneo va al k-ésimo
 *   (con `fechasPorDia` = 2, las fechas 1 y 2 van al primer día, la 3 y 4 al
 *   segundo, y así: un equipo puede jugar dos partidos el mismo día, nunca a
 *   la vez).
 * - Cada franja de cada cancha se parte en turnos de `duracion` minutos.
 * - Los partidos de todas las categorías se reparten en los turnos libres, en
 *   el orden en que llegan, sin pisar lo ya ocupado y sin que un equipo juegue
 *   dos partidos que se pisan.
 * - Lo que no cabe queda sin fecha: la lista "sin programar".
 */

export interface CanchaAgenda {
  id: string;
  disponibilidad: Disponibilidad;
}

export interface PartidoPorAgendar {
  id: string;
  fechaTorneo: number;
  localId: string | null;
  visitanteId: string | null;
  /** Minutos que ocupa la cancha (los de su categoría). */
  duracion: number;
}

export interface Lugar {
  fecha: string;
  hora: string;
  canchaId: string;
}

interface Turno {
  canchaId: string;
  inicio: number;
  fin: number;
}

/** Días del torneo en que alguna cancha tiene disponibilidad. */
export function diasDeJuego(
  desde: string,
  hasta: string,
  canchas: readonly CanchaAgenda[],
): string[] {
  const dias = new Set(canchas.flatMap((c) => c.disponibilidad.map((f) => f.dia)));
  return fechasEntre(desde, hasta).filter((f) => dias.has(diaDe(f)));
}

export function agendar(
  partidos: readonly PartidoPorAgendar[],
  opciones: {
    desde: string;
    hasta: string;
    canchas: readonly CanchaAgenda[];
    /** Partidos que ya ocupan la grilla (de otras categorías ya publicadas). */
    ocupados?: readonly PartidoEnGrilla[];
    /** Fechas del torneo por día de juego (1 por defecto). */
    fechasPorDia?: number;
  },
): Map<string, Lugar | null> {
  const dias = diasDeJuego(opciones.desde, opciones.hasta, opciones.canchas);
  const porDia = Math.max(1, Math.floor(opciones.fechasPorDia ?? 1));
  const orden = new Map(opciones.canchas.map((c, i) => [c.id, i]));
  // Lo ocupado por fecha: canchas y equipos con su intervalo.
  const ocupado = new Map<string, PartidoEnGrilla[]>();
  const ocupar = (p: PartidoEnGrilla) => {
    if (!p.fecha || !p.hora) return;
    ocupado.set(p.fecha, [...(ocupado.get(p.fecha) ?? []), p]);
  };
  (opciones.ocupados ?? []).forEach(ocupar);

  const resultado = new Map<string, Lugar | null>();
  const pisa = (
    fecha: string,
    canchaId: string,
    inicio: number,
    fin: number,
    p: PartidoPorAgendar,
  ) =>
    (ocupado.get(fecha) ?? []).some((o) => {
      const oi = aMinutos(o.hora as string);
      if (!(inicio < oi + o.duracion && oi < fin)) return false;
      if (o.canchaId === canchaId) return true;
      const equipos = [o.localId, o.visitanteId];
      return (
        (!!p.localId && equipos.includes(p.localId)) ||
        (!!p.visitanteId && equipos.includes(p.visitanteId))
      );
    });

  for (const p of [...partidos].sort((a, b) => a.fechaTorneo - b.fechaTorneo)) {
    const fecha = dias[Math.floor((p.fechaTorneo - 1) / porDia)];
    if (!fecha) {
      resultado.set(p.id, null);
      continue;
    }
    const dia = diaDe(fecha);
    const turnos: Turno[] = [];
    for (const c of opciones.canchas) {
      for (const f of c.disponibilidad) {
        if (f.dia !== dia) continue;
        const fin = aMinutos(f.hasta);
        for (let t = aMinutos(f.desde); t + p.duracion <= fin; t += p.duracion) {
          turnos.push({ canchaId: c.id, inicio: t, fin: t + p.duracion });
        }
      }
    }
    turnos.sort(
      (a, b) => a.inicio - b.inicio || (orden.get(a.canchaId) ?? 0) - (orden.get(b.canchaId) ?? 0),
    );
    const libre = turnos.find((t) => !pisa(fecha, t.canchaId, t.inicio, t.fin, p));
    if (!libre) {
      resultado.set(p.id, null);
      continue;
    }
    const lugar = { fecha, hora: aHora(libre.inicio), canchaId: libre.canchaId };
    resultado.set(p.id, lugar);
    ocupar({
      id: p.id,
      ...lugar,
      localId: p.localId,
      visitanteId: p.visitanteId,
      duracion: p.duracion,
    });
  }
  return resultado;
}
