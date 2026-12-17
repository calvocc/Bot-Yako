import { nombreCortoMenor, TIPOS_GOL_PROPIO, type EventoPlanillaTorneo } from './eventos';

/**
 * Goleadores, valla menos vencida y figura del torneo (`docs/plan-torneos-saas.md`
 * §5.2 y §10). Los partidos en estado `walkover` se excluyen siempre.
 */

export interface PartidoEstadisticaEntrada {
  id: string;
  ronda: number;
  localId: string;
  visitanteId: string;
  golesLocal: number;
  golesVisitante: number;
  estado: 'confirmado' | 'walkover';
  eventosOficiales: readonly EventoPlanillaTorneo[];
}

export interface GoleadorTorneo {
  posicion: number;
  jugadorId: string | null;
  nombre: string;
  inscripcionId: string;
  equipo: string;
  goles: number;
  partidos: number;
}

export interface VallaTorneo {
  posicion: number;
  inscripcionId: string;
  equipo: string;
  arquero: string | null;
  golesRecibidos: number;
  partidos: number;
  promedio: number;
}

export interface FiguraTorneo {
  jugadorId: string | null;
  nombre: string;
  inscripcionId: string;
  equipo: string;
  ronda: number | null;
  goles: number;
  asistencias: number;
  atajadas: number;
  penalesAtajados: number;
  nota: number;
  resumen: string;
}

export function calcularGoleadores(
  partidos: readonly PartidoEstadisticaEntrada[],
  equiposPorInscripcion: ReadonlyMap<string, string>,
): GoleadorTorneo[] {
  const acc = new Map<
    string,
    {
      jugadorId: string | null;
      nombre: string;
      inscripcionId: string;
      equipo: string;
      goles: number;
      partidosIds: Set<string>;
    }
  >();

  for (const p of partidos) {
    if (p.estado !== 'confirmado') continue;
    for (const ev of p.eventosOficiales) {
      if (!TIPOS_GOL_PROPIO.has(ev.tipo)) continue;
      const inscripcionId = ev.lado === 'local' ? p.localId : p.visitanteId;
      const equipo = equiposPorInscripcion.get(inscripcionId);
      if (!equipo) continue;
      if (!ev.jugadorId && !ev.jugadorNombre) continue;
      const nombre = nombreCortoMenor(ev.jugadorNombre ?? 'Jugador');
      const clave = `${inscripcionId}:${ev.jugadorId ?? nombre.toLowerCase()}`;
      const actual = acc.get(clave) ?? {
        jugadorId: ev.jugadorId,
        nombre,
        inscripcionId,
        equipo,
        goles: 0,
        partidosIds: new Set<string>(),
      };
      actual.goles++;
      actual.partidosIds.add(p.id);
      acc.set(clave, actual);
    }
  }

  return [...acc.values()]
    .sort(
      (a, b) =>
        b.goles - a.goles ||
        a.partidosIds.size - b.partidosIds.size ||
        a.nombre.localeCompare(b.nombre),
    )
    .map((g, idx) => ({
      posicion: idx + 1,
      jugadorId: g.jugadorId,
      nombre: g.nombre,
      inscripcionId: g.inscripcionId,
      equipo: g.equipo,
      goles: g.goles,
      partidos: g.partidosIds.size,
    }));
}

export function calcularVallaMenosVencida(
  partidos: readonly PartidoEstadisticaEntrada[],
  equiposPorInscripcion: ReadonlyMap<string, string>,
  arquerosPorInscripcion: ReadonlyMap<string, string> = new Map(),
): VallaTorneo[] {
  const acc = new Map<
    string,
    { inscripcionId: string; equipo: string; golesRecibidos: number; partidos: number }
  >();

  const sumar = (inscripcionId: string, gc: number) => {
    const equipo = equiposPorInscripcion.get(inscripcionId);
    if (!equipo) return;
    const actual = acc.get(inscripcionId) ?? {
      inscripcionId,
      equipo,
      golesRecibidos: 0,
      partidos: 0,
    };
    actual.golesRecibidos += gc;
    actual.partidos++;
    acc.set(inscripcionId, actual);
  };

  for (const p of partidos) {
    if (p.estado !== 'confirmado') continue;
    sumar(p.localId, p.golesVisitante);
    sumar(p.visitanteId, p.golesLocal);
  }

  return [...acc.values()]
    .filter((v) => v.partidos > 0)
    .map((v) => ({
      ...v,
      promedio: Number((v.golesRecibidos / v.partidos).toFixed(2)),
    }))
    .sort(
      (a, b) =>
        a.promedio - b.promedio ||
        a.golesRecibidos - b.golesRecibidos ||
        b.partidos - a.partidos ||
        a.equipo.localeCompare(b.equipo),
    )
    .map((v, idx) => {
      const arq = arquerosPorInscripcion.get(v.inscripcionId);
      return {
        posicion: idx + 1,
        inscripcionId: v.inscripcionId,
        equipo: v.equipo,
        arquero: arq ? nombreCortoMenor(arq) : null,
        golesRecibidos: v.golesRecibidos,
        partidos: v.partidos,
        promedio: v.promedio,
      };
    });
}

function calcularFiguraEnConjunto(
  partidos: readonly PartidoEstadisticaEntrada[],
  equiposPorInscripcion: ReadonlyMap<string, string>,
  ronda: number | null,
): FiguraTorneo | null {
  const acc = new Map<
    string,
    {
      jugadorId: string | null;
      nombre: string;
      inscripcionId: string;
      equipo: string;
      goles: number;
      asistencias: number;
      atajadas: number;
      penalesAtajados: number;
      puntos: number;
    }
  >();

  for (const p of partidos) {
    if (p.estado !== 'confirmado') continue;
    for (const ev of p.eventosOficiales) {
      if (!ev.jugadorId && !ev.jugadorNombre) continue;
      const inscripcionId = ev.lado === 'local' ? p.localId : p.visitanteId;
      const equipo = equiposPorInscripcion.get(inscripcionId);
      if (!equipo) continue;
      const nombre = nombreCortoMenor(ev.jugadorNombre ?? 'Jugador');
      const clave = `${inscripcionId}:${ev.jugadorId ?? nombre.toLowerCase()}`;
      const actual = acc.get(clave) ?? {
        jugadorId: ev.jugadorId,
        nombre,
        inscripcionId,
        equipo,
        goles: 0,
        asistencias: 0,
        atajadas: 0,
        penalesAtajados: 0,
        puntos: 0,
      };

      if (TIPOS_GOL_PROPIO.has(ev.tipo)) {
        actual.goles++;
        actual.puntos += 3;
      } else if (ev.tipo === 'asistencia') {
        actual.asistencias++;
        actual.puntos += 2;
      } else if (ev.tipo === 'penal_atajado') {
        actual.penalesAtajados++;
        actual.puntos += 2.5;
      } else if (ev.tipo === 'atajada') {
        actual.atajadas++;
        actual.puntos += 0.6;
      } else if (ev.tipo === 'tarjeta_amarilla') {
        actual.puntos -= 0.8;
      } else if (ev.tipo === 'tarjeta_roja') {
        actual.puntos -= 2.5;
      } else if (ev.tipo === 'autogol') {
        actual.puntos -= 1.5;
      }
      acc.set(clave, actual);
    }
  }

  const mejor = [...acc.values()]
    .filter((c) => c.puntos > 0)
    .sort(
      (a, b) =>
        b.puntos - a.puntos ||
        b.goles - a.goles ||
        b.asistencias - a.asistencias ||
        a.nombre.localeCompare(b.nombre),
    )[0];

  if (!mejor) return null;

  const nota = Number(Math.min(10, 6 + mejor.puntos * 0.35).toFixed(1));
  const piezas: string[] = [];
  if (mejor.goles > 0) piezas.push(`${mejor.goles} ${mejor.goles === 1 ? 'gol' : 'goles'}`);
  if (mejor.asistencias > 0) {
    piezas.push(`${mejor.asistencias} ${mejor.asistencias === 1 ? 'asistencia' : 'asistencias'}`);
  }
  if (mejor.penalesAtajados > 0) {
    piezas.push(
      `${mejor.penalesAtajados} ${mejor.penalesAtajados === 1 ? 'penal atajado' : 'penales atajados'}`,
    );
  }
  if (mejor.atajadas > 0) {
    piezas.push(`${mejor.atajadas} ${mejor.atajadas === 1 ? 'atajada' : 'atajadas'}`);
  }

  return {
    jugadorId: mejor.jugadorId,
    nombre: mejor.nombre,
    inscripcionId: mejor.inscripcionId,
    equipo: mejor.equipo,
    ronda,
    goles: mejor.goles,
    asistencias: mejor.asistencias,
    atajadas: mejor.atajadas,
    penalesAtajados: mejor.penalesAtajados,
    nota,
    resumen: piezas.join(' y '),
  };
}

export function calcularFiguras(
  partidos: readonly PartidoEstadisticaEntrada[],
  equiposPorInscripcion: ReadonlyMap<string, string>,
): { figuraFecha: FiguraTorneo | null; figuraTorneo: FiguraTorneo | null } {
  const confirmados = partidos.filter((p) => p.estado === 'confirmado');
  if (confirmados.length === 0) return { figuraFecha: null, figuraTorneo: null };

  const ultimaRonda = Math.max(...confirmados.map((p) => p.ronda));
  const deUltima = confirmados.filter((p) => p.ronda === ultimaRonda);

  return {
    figuraFecha: calcularFiguraEnConjunto(deUltima, equiposPorInscripcion, ultimaRonda),
    figuraTorneo: calcularFiguraEnConjunto(confirmados, equiposPorInscripcion, null),
  };
}
