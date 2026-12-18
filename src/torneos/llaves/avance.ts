/**
 * Resolución pura de ganador/perdedor en llaves (partido único e ida y vuelta,
 * gol de visitante opcional, penales y walkover) para `docs/plan-torneos-saas.md`
 * §5.2 y §13 — Fase 4B.
 */

export interface PartidoLlaveSnapshot {
  id: string;
  llave: number | null;
  vuelta: boolean;
  localId: string | null;
  visitanteId: string | null;
  estado: string;
  golesLocal: number | null;
  golesVisitante: number | null;
  penalesLocal: number | null;
  penalesVisitante: number | null;
}

export type ResultadoLlave =
  | { estado: 'pendiente' }
  | { estado: 'requiere_penales'; globalLocal: number; globalVisitante: number }
  | {
      estado: 'definida';
      ganadorId: string;
      perdedorId: string;
      /** Marcador global visto desde `localId` y `visitanteId` del partido decisivo. */
      globalLocal: number;
      globalVisitante: number;
      por: 'marcador' | 'global' | 'gol_visitante' | 'penales' | 'walkover';
    };

const estaOficial = (p: PartidoLlaveSnapshot): boolean =>
  (p.estado === 'confirmado' || p.estado === 'walkover') &&
  p.localId !== null &&
  p.visitanteId !== null &&
  p.golesLocal !== null &&
  p.golesVisitante !== null;

/**
 * Resuelve quién gana y quién pierde una llave (uno o dos partidos de un mismo cruce).
 *
 * - En partido único: si empatan en goles, se define por penales; si no hay penales,
 *   devuelve `{ estado: 'requiere_penales' }`.
 * - En ida y vuelta: ambos partidos deben estar oficializados (`confirmado` o `walkover`).
 *   En la vuelta los equipos están invertidos (`ida.localId === vuelta.visitanteId`).
 *   Si empatan en el global, aplica `gol_visitante` (si está configurado) y luego los
 *   penales del partido de vuelta.
 */
export function resolverLlave(
  partidosCruce: readonly PartidoLlaveSnapshot[],
  empateLlaves: 'penales' | 'gol_visitante' = 'penales',
): ResultadoLlave {
  if (partidosCruce.length === 0) return { estado: 'pendiente' };

  if (partidosCruce.length === 1) {
    const p = partidosCruce[0];
    if (!estaOficial(p)) return { estado: 'pendiente' };
    const gl = p.golesLocal as number;
    const gv = p.golesVisitante as number;
    const loc = p.localId as string;
    const vis = p.visitanteId as string;

    if (gl > gv) {
      return {
        estado: 'definida',
        ganadorId: loc,
        perdedorId: vis,
        globalLocal: gl,
        globalVisitante: gv,
        por: p.estado === 'walkover' ? 'walkover' : 'marcador',
      };
    }
    if (gv > gl) {
      return {
        estado: 'definida',
        ganadorId: vis,
        perdedorId: loc,
        globalLocal: gl,
        globalVisitante: gv,
        por: p.estado === 'walkover' ? 'walkover' : 'marcador',
      };
    }
    if (
      p.penalesLocal !== null &&
      p.penalesVisitante !== null &&
      p.penalesLocal !== p.penalesVisitante
    ) {
      const ganaLocal = p.penalesLocal > p.penalesVisitante;
      return {
        estado: 'definida',
        ganadorId: ganaLocal ? loc : vis,
        perdedorId: ganaLocal ? vis : loc,
        globalLocal: gl,
        globalVisitante: gv,
        por: 'penales',
      };
    }
    return { estado: 'requiere_penales', globalLocal: gl, globalVisitante: gv };
  }

  // Cruce ida y vuelta
  const ida = partidosCruce.find((p) => !p.vuelta);
  const vuelta = partidosCruce.find((p) => p.vuelta);
  if (!ida || !vuelta || !estaOficial(ida) || !estaOficial(vuelta)) {
    return { estado: 'pendiente' };
  }

  // En la vuelta, `vuelta.localId` jugó de visitante en la ida (`ida.visitanteId`)
  // y `vuelta.visitanteId` jugó de local en la ida (`ida.localId`).
  const locVuelta = vuelta.localId as string;
  const visVuelta = vuelta.visitanteId as string;

  const golesEnIdaDe = (id: string) =>
    id === ida.localId ? (ida.golesLocal as number) : (ida.golesVisitante as number);
  const golesVisitanteDe = (id: string) =>
    id === ida.visitanteId ? (ida.golesVisitante as number) : (vuelta.golesVisitante as number);

  const globalLocal = golesEnIdaDe(locVuelta) + (vuelta.golesLocal as number);
  const globalVisitante = golesEnIdaDe(visVuelta) + (vuelta.golesVisitante as number);

  // Si alguna pierna del cruce se definió por walkover, avanza quien recibió el walkover
  // sin mirar el marcador global (evita exigir penales cuando el walkover empata el global).
  if (vuelta.estado === 'walkover' || ida.estado === 'walkover') {
    const piernaWalkover = vuelta.estado === 'walkover' ? vuelta : ida;
    const ganaLocalPierna =
      (piernaWalkover.golesLocal as number) > (piernaWalkover.golesVisitante as number);
    const ganadorId = ganaLocalPierna
      ? (piernaWalkover.localId as string)
      : (piernaWalkover.visitanteId as string);
    const perdedorId = ganadorId === locVuelta ? visVuelta : locVuelta;
    return {
      estado: 'definida',
      ganadorId,
      perdedorId,
      globalLocal,
      globalVisitante,
      por: 'walkover',
    };
  }

  if (globalLocal > globalVisitante) {
    return {
      estado: 'definida',
      ganadorId: locVuelta,
      perdedorId: visVuelta,
      globalLocal,
      globalVisitante,
      por: 'global',
    };
  }
  if (globalVisitante > globalLocal) {
    return {
      estado: 'definida',
      ganadorId: visVuelta,
      perdedorId: locVuelta,
      globalLocal,
      globalVisitante,
      por: 'global',
    };
  }

  if (empateLlaves === 'gol_visitante') {
    const gvLoc = golesVisitanteDe(locVuelta);
    const gvVis = golesVisitanteDe(visVuelta);
    if (gvLoc !== gvVis) {
      const ganaLocal = gvLoc > gvVis;
      return {
        estado: 'definida',
        ganadorId: ganaLocal ? locVuelta : visVuelta,
        perdedorId: ganaLocal ? visVuelta : locVuelta,
        globalLocal,
        globalVisitante,
        por: 'gol_visitante',
      };
    }
  }

  if (
    vuelta.penalesLocal !== null &&
    vuelta.penalesVisitante !== null &&
    vuelta.penalesLocal !== vuelta.penalesVisitante
  ) {
    const ganaLocal = vuelta.penalesLocal > vuelta.penalesVisitante;
    return {
      estado: 'definida',
      ganadorId: ganaLocal ? locVuelta : visVuelta,
      perdedorId: ganaLocal ? visVuelta : locVuelta,
      globalLocal,
      globalVisitante,
      por: 'penales',
    };
  }

  return { estado: 'requiere_penales', globalLocal, globalVisitante };
}
