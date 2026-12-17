import type { Desempate, Destino, Formato } from '../formato/config';
import { destinoDePuesto } from '../formato/esquema';
import type { EventoPlanillaTorneo } from './eventos';

/**
 * Tabla de posiciones de un grupo o liga (`docs/plan-torneos-saas.md` §5.2 y §6).
 * Solo cuentan partidos `confirmado` o `walkover`; los desempates se aplican en
 * el orden exacto configurado en `formato.desempates`.
 */

export interface EquipoTablaEntrada {
  inscripcionId: string;
  nombre: string;
  /** Orden del equipo dentro del grupo (desempate determinista para `sorteo`). */
  orden: number;
}

export interface PartidoTablaEntrada {
  id: string;
  localId: string;
  visitanteId: string;
  golesLocal: number;
  golesVisitante: number;
  estado: 'confirmado' | 'walkover';
  eventosOficiales: readonly EventoPlanillaTorneo[];
}

export interface FilaTablaTorneo {
  posicion: number;
  inscripcionId: string;
  nombre: string;
  pj: number;
  g: number;
  e: number;
  p: number;
  gf: number;
  gc: number;
  dg: number;
  pts: number;
  amarillas: number;
  rojas: number;
  destino: Destino | 'tabla';
}

interface Acumulado {
  inscripcionId: string;
  nombre: string;
  orden: number;
  pj: number;
  g: number;
  e: number;
  p: number;
  gf: number;
  gc: number;
  pts: number;
  amarillas: number;
  rojas: number;
}

function acumular(
  equipos: readonly EquipoTablaEntrada[],
  partidos: readonly PartidoTablaEntrada[],
  puntos: Formato['puntos'],
): Acumulado[] {
  const mapa = new Map<string, Acumulado>();
  for (const eq of equipos) {
    mapa.set(eq.inscripcionId, {
      inscripcionId: eq.inscripcionId,
      nombre: eq.nombre,
      orden: eq.orden,
      pj: 0,
      g: 0,
      e: 0,
      p: 0,
      gf: 0,
      gc: 0,
      pts: 0,
      amarillas: 0,
      rojas: 0,
    });
  }

  for (const partido of partidos) {
    const loc = mapa.get(partido.localId);
    const vis = mapa.get(partido.visitanteId);
    if (!loc || !vis) continue;

    loc.pj++;
    vis.pj++;
    loc.gf += partido.golesLocal;
    loc.gc += partido.golesVisitante;
    vis.gf += partido.golesVisitante;
    vis.gc += partido.golesLocal;

    if (partido.golesLocal > partido.golesVisitante) {
      loc.g++;
      loc.pts += puntos.ganar;
      vis.p++;
      vis.pts += puntos.perder;
    } else if (partido.golesLocal < partido.golesVisitante) {
      vis.g++;
      vis.pts += puntos.ganar;
      loc.p++;
      loc.pts += puntos.perder;
    } else {
      loc.e++;
      vis.e++;
      loc.pts += puntos.empatar;
      vis.pts += puntos.empatar;
    }

    if (partido.estado === 'confirmado') {
      for (const ev of partido.eventosOficiales) {
        const destino = ev.lado === 'local' ? loc : vis;
        if (ev.tipo === 'tarjeta_amarilla') destino.amarillas++;
        else if (ev.tipo === 'tarjeta_roja') destino.rojas++;
      }
    }
  }

  return [...mapa.values()];
}

function puntajeDisciplina(a: Pick<Acumulado, 'amarillas' | 'rojas'>): number {
  return a.amarillas + a.rojas * 3;
}

function claveSimple(criterio: Exclude<Desempate, 'duelo_directo'>, a: Acumulado): number {
  switch (criterio) {
    case 'puntos':
      return a.pts;
    case 'diferencia_gol':
      return a.gf - a.gc;
    case 'goles_favor':
      return a.gf;
    case 'menos_tarjetas':
      // Negativo para que "mayor valor" sea mejor (menos tarjetas primero).
      return -puntajeDisciplina(a);
    case 'sorteo':
      return -a.orden;
  }
}

/**
 * Ordena recursivamente un subgrupo empatado aplicando el criterio `idx` de `criterios`.
 * Cuando aparece `duelo_directo`, construye la mini-tabla solo con los partidos entre
 * los equipos del subgrupo empatado y ordena por puntos → diferencia de gol → goles a favor
 * en esos duelos antes de continuar con el siguiente criterio.
 */
function ordenarConCriterios(
  subgrupo: readonly Acumulado[],
  criterios: readonly Desempate[],
  idx: number,
  partidos: readonly PartidoTablaEntrada[],
  puntos: Formato['puntos'],
): Acumulado[] {
  if (subgrupo.length <= 1) return [...subgrupo];
  if (idx >= criterios.length) {
    return [...subgrupo].sort(
      (a, b) => a.orden - b.orden || a.inscripcionId.localeCompare(b.inscripcionId),
    );
  }

  const criterio = criterios[idx];
  if (criterio === 'duelo_directo') {
    const ids = new Set(subgrupo.map((e) => e.inscripcionId));
    const duelos = partidos.filter((p) => ids.has(p.localId) && ids.has(p.visitanteId));
    if (duelos.length === 0) {
      return ordenarConCriterios(subgrupo, criterios, idx + 1, partidos, puntos);
    }
    const mini = new Map(
      acumular(
        subgrupo.map((e) => ({ inscripcionId: e.inscripcionId, nombre: e.nombre, orden: e.orden })),
        duelos,
        puntos,
      ).map((m) => [m.inscripcionId, m]),
    );
    const claveDuelo = (e: Acumulado): string => {
      const m = mini.get(e.inscripcionId);
      if (!m) return '0|0|0';
      return `${m.pts}|${m.gf - m.gc}|${m.gf}`;
    };
    const ordenados = [...subgrupo].sort((a, b) => {
      const ma = mini.get(a.inscripcionId);
      const mb = mini.get(b.inscripcionId);
      if (!ma || !mb) return 0;
      return mb.pts - ma.pts || mb.gf - mb.gc - (ma.gf - ma.gc) || mb.gf - ma.gf;
    });
    return dividirYSeguir(ordenados, claveDuelo, criterios, idx + 1, partidos, puntos);
  }

  const ordenados = [...subgrupo].sort((a, b) => {
    const diff = claveSimple(criterio, b) - claveSimple(criterio, a);
    if (diff !== 0) return diff;
    if (criterio === 'menos_tarjetas') {
      return a.rojas - b.rojas || a.amarillas - b.amarillas;
    }
    return 0;
  });

  const clave = (e: Acumulado): string =>
    criterio === 'menos_tarjetas'
      ? `${puntajeDisciplina(e)}|${e.rojas}|${e.amarillas}`
      : String(claveSimple(criterio, e));

  return dividirYSeguir(ordenados, clave, criterios, idx + 1, partidos, puntos);
}

function dividirYSeguir(
  ordenados: readonly Acumulado[],
  clave: (e: Acumulado) => string,
  criterios: readonly Desempate[],
  siguienteIdx: number,
  partidos: readonly PartidoTablaEntrada[],
  puntos: Formato['puntos'],
): Acumulado[] {
  const resultado: Acumulado[] = [];
  let i = 0;
  while (i < ordenados.length) {
    const k = clave(ordenados[i]);
    let j = i + 1;
    while (j < ordenados.length && clave(ordenados[j]) === k) j++;
    const bloque = ordenados.slice(i, j);
    if (bloque.length === 1) {
      resultado.push(bloque[0]);
    } else {
      resultado.push(...ordenarConCriterios(bloque, criterios, siguienteIdx, partidos, puntos));
    }
    i = j;
  }
  return resultado;
}

export function calcularTabla(
  equipos: readonly EquipoTablaEntrada[],
  partidos: readonly PartidoTablaEntrada[],
  formato: Pick<Formato, 'puntos' | 'desempates' | 'pasan' | 'resto' | 'destinos'>,
): FilaTablaTorneo[] {
  const acumulados = acumular(equipos, partidos, formato.puntos);
  const ordenados = ordenarConCriterios(
    acumulados,
    formato.desempates,
    0,
    partidos,
    formato.puntos,
  );
  const pasan = Math.max(0, Math.min(equipos.length, formato.pasan));

  return ordenados.map((a, idx) => ({
    posicion: idx + 1,
    inscripcionId: a.inscripcionId,
    nombre: a.nombre,
    pj: a.pj,
    g: a.g,
    e: a.e,
    p: a.p,
    gf: a.gf,
    gc: a.gc,
    dg: a.gf - a.gc,
    pts: a.pts,
    amarillas: a.amarillas,
    rojas: a.rojas,
    destino: destinoDePuesto(formato as Formato, pasan, idx + 1),
  }));
}
