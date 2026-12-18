import { COPAS, type Copa, type Desempate, type Formato } from '../formato/config';
import { destinoDePuesto } from '../formato/esquema';
import type { FilaTablaTorneo } from '../resultados/tabla';

/**
 * Resolución pura de clasificados al cerrar la fase de grupos
 * (`docs/plan-torneos-saas.md` §5.2, §5.3 y §13 — Fase 4B).
 *
 * Traduce las tablas finales de cada grupo a las etiquetas que dejó
 * `calcularEsquema` en las llaves (`"1.º A"`, `"2.º B"`, `"Mejor 3.º 1"`,
 * `"Otro 3.º 1"`, `"1.º de la tabla"`), incluyendo desempate justo entre
 * grupos desparejos y separación de equipos del mismo grupo cuando un
 * mejor siguiente cae contra un rival de su propio grupo.
 */

const LETRAS = 'ABCDEFGHIJKLMNOP';
const ordinal = (p: number): string => `${p}.º`;

export interface GrupoConTabla {
  grupoId: string;
  /** "A", "B"… o "" cuando hay un solo grupo (liga/tabla única). */
  letra: string;
  nombre: string;
  filas: readonly FilaTablaTorneo[];
}

export interface ClasificadoCopa {
  copa: Copa;
  inscripcionId: string;
  nombre: string;
  origen: string;
  grupoLetra: string;
}

export interface ResolucionGrupos {
  /** Etiqueta del esquema ("1.º A", "Mejor 3.º 1"...) -> inscripcionId real. */
  porEtiqueta: Map<string, string>;
  /** inscripcionId -> letra del grupo ("A", "B"..., o "" en tabla única). */
  grupoPorEquipo: Map<string, string>;
  clasificados: ClasificadoCopa[];
}

/** Extrae la letra del grupo ("Grupo A" -> "A") o "" si hay un solo grupo. */
export function extraerLetraGrupo(nombreGrupo: string, orden: number, totalGrupos: number): string {
  if (totalGrupos <= 1) return '';
  const m = /^Grupo\s+([A-P])$/i.exec(nombreGrupo.trim());
  if (m) return m[1].toUpperCase();
  return LETRAS[Math.max(0, orden - 1)] ?? '';
}

interface CandidatoMejor {
  fila: FilaTablaTorneo;
  grupoLetra: string;
}

function puntajeDisciplina(f: Pick<FilaTablaTorneo, 'amarillas' | 'rojas'>): number {
  return f.amarillas + f.rojas * 3;
}

/**
 * Hash determinístico reproducible a partir de `formato.sorteo` y el id del equipo,
 * para que el criterio `sorteo` sea imparcial entre grupos y no favorezca al Grupo A.
 */
function puntajeSorteo(inscripcionId: string, semilla: number): number {
  let h = (2166136261 ^ (semilla >>> 0)) >>> 0;
  for (let i = 0; i < inscripcionId.length; i++) {
    h ^= inscripcionId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h = Math.imul(h ^ (h >>> 15), h | 1) >>> 0;
  h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
  return (h ^ (h >>> 14)) >>> 0;
}

/**
 * Compara dos equipos de grupos distintos (para elegir los "mejores terceros").
 * Si jugaron distinta cantidad de partidos (grupos desparejos), compara por
 * promedio por partido para no perjudicar a los grupos más pequeños.
 */
export function compararEntreGrupos(
  a: CandidatoMejor,
  b: CandidatoMejor,
  desempates: readonly Desempate[],
  semillaSorteo = 0,
): number {
  const distintoPj = a.fila.pj !== b.fila.pj;
  const norm = (val: number, pj: number) => (distintoPj && pj > 0 ? val / pj : val);

  for (const criterio of desempates) {
    let diff = 0;
    switch (criterio) {
      case 'puntos':
        diff = norm(b.fila.pts, b.fila.pj) - norm(a.fila.pts, a.fila.pj);
        break;
      case 'diferencia_gol':
        diff = norm(b.fila.dg, b.fila.pj) - norm(a.fila.dg, a.fila.pj);
        break;
      case 'goles_favor':
        diff = norm(b.fila.gf, b.fila.pj) - norm(a.fila.gf, a.fila.pj);
        break;
      case 'menos_tarjetas':
        diff =
          norm(puntajeDisciplina(a.fila), a.fila.pj) - norm(puntajeDisciplina(b.fila), b.fila.pj);
        if (Math.abs(diff) < 1e-9) {
          diff = a.fila.rojas - b.fila.rojas || a.fila.amarillas - b.fila.amarillas;
        }
        break;
      case 'duelo_directo':
        // Vienen de grupos distintos: no aplica duelo directo.
        diff = 0;
        break;
      case 'sorteo':
        diff =
          puntajeSorteo(a.fila.inscripcionId, semillaSorteo) -
          puntajeSorteo(b.fila.inscripcionId, semillaSorteo);
        if (diff === 0) diff = a.fila.inscripcionId.localeCompare(b.fila.inscripcionId);
        break;
    }
    if (Math.abs(diff) > 1e-9) return diff > 0 ? 1 : -1;
  }

  return (
    puntajeSorteo(a.fila.inscripcionId, semillaSorteo) -
      puntajeSorteo(b.fila.inscripcionId, semillaSorteo) ||
    a.fila.inscripcionId.localeCompare(b.fila.inscripcionId)
  );
}

/**
 * Resuelve todas las etiquetas de puestos de grupo a los `inscripcionId` reales
 * según las tablas cerradas y el formato guardado.
 */
export function resolverClasificadosGrupos(
  grupos: readonly GrupoConTabla[],
  formato: Pick<Formato, 'pasan' | 'mejores' | 'resto' | 'destinos' | 'desempates'> & {
    sorteo?: number;
  },
): ResolucionGrupos {
  const porEtiqueta = new Map<string, string>();
  const grupoPorEquipo = new Map<string, string>();
  const clasificados: ClasificadoCopa[] = [];

  const g = grupos.length;
  if (g === 0) return { porEtiqueta, grupoPorEquipo, clasificados };

  for (const grupo of grupos) {
    for (const fila of grupo.filas) {
      grupoPorEquipo.set(fila.inscripcionId, grupo.letra);
    }
  }

  const tamanos = grupos.map((gr) => gr.filas.length);
  const maxGrupo = Math.max(...tamanos);
  const minGrupo = Math.min(...tamanos);
  const pasan = Math.max(0, Math.min(minGrupo, formato.pasan));
  const mejores = g >= 2 && pasan > 0 && pasan < minGrupo ? Math.min(formato.mejores ?? 0, g) : 0;

  for (let puesto = 1; puesto <= maxGrupo; puesto++) {
    const d = destinoDePuesto(formato as Formato, pasan, puesto);

    if (mejores > 0 && puesto === pasan + 1) {
      const candidatos: CandidatoMejor[] = [];
      for (const grupo of grupos) {
        const fila = grupo.filas[puesto - 1];
        if (fila) candidatos.push({ fila, grupoLetra: grupo.letra });
      }
      candidatos.sort((a, b) => compararEntreGrupos(a, b, formato.desempates, formato.sorteo ?? 0));

      const elegidos = candidatos.slice(0, mejores);
      elegidos.forEach((c, idx) => {
        const etiqueta = `Mejor ${ordinal(puesto)} ${idx + 1}`;
        porEtiqueta.set(etiqueta, c.fila.inscripcionId);
        clasificados.push({
          copa: 'C1',
          inscripcionId: c.fila.inscripcionId,
          nombre: c.fila.nombre,
          origen: etiqueta,
          grupoLetra: c.grupoLetra,
        });
      });

      if (d !== 'eliminado' && d !== 'tabla') {
        const restantes = candidatos.slice(mejores);
        const d2 = puesto < maxGrupo ? destinoDePuesto(formato as Formato, pasan, puesto + 1) : d;
        const destinoResto: Copa =
          restantes.length === 1 && d2 !== 'eliminado' && d2 !== 'tabla' ? d2 : d;
        restantes.forEach((c, idx) => {
          const etiqueta = `Otro ${ordinal(puesto)} ${idx + 1}`;
          porEtiqueta.set(etiqueta, c.fila.inscripcionId);
          clasificados.push({
            copa: destinoResto,
            inscripcionId: c.fila.inscripcionId,
            nombre: c.fila.nombre,
            origen: etiqueta,
            grupoLetra: c.grupoLetra,
          });
        });
      }
      continue;
    }

    if (d === 'eliminado' || d === 'tabla') continue;
    for (let i = 0; i < g; i++) {
      const fila = grupos[i].filas[puesto - 1];
      if (!fila) continue;
      const etiqueta =
        g === 1 ? `${ordinal(puesto)} de la tabla` : `${ordinal(puesto)} ${grupos[i].letra}`;
      porEtiqueta.set(etiqueta, fila.inscripcionId);
      if (COPAS.includes(d)) {
        clasificados.push({
          copa: d,
          inscripcionId: fila.inscripcionId,
          nombre: fila.nombre,
          origen: etiqueta,
          grupoLetra: grupos[i].letra,
        });
      }
    }
  }

  return { porEtiqueta, grupoPorEquipo, clasificados };
}

export interface CrucePorAsignar {
  id: string;
  etiquetaLocal: string | null;
  etiquetaVisitante: string | null;
}

export interface CruceAsignado {
  id: string;
  localId: string | null;
  visitanteId: string | null;
}

const esMejorSiguiente = (etiqueta: string | null): boolean =>
  Boolean(etiqueta && /^Mejor \d+\.º \d+$/.test(etiqueta));

/**
 * Resuelve los `localId`/`visitanteId` de una lista de cruces de una copa a
 * partir de `porEtiqueta`. Si un cruce de primera ronda junta dos equipos del
 * mismo grupo por culpa de un "Mejor X.º k", intercambia ese "Mejor X.º" con
 * otro cruce que también reciba un "Mejor X.º" para evitar el choque del mismo
 * grupo cuando sea posible.
 */
export function asignarCrucesDeCopa(
  cruces: readonly CrucePorAsignar[],
  resolucion: Pick<ResolucionGrupos, 'porEtiqueta' | 'grupoPorEquipo'>,
): CruceAsignado[] {
  const asignados = cruces.map((c) => ({
    id: c.id,
    etiquetaLocal: c.etiquetaLocal,
    etiquetaVisitante: c.etiquetaVisitante,
    localId: c.etiquetaLocal ? (resolucion.porEtiqueta.get(c.etiquetaLocal) ?? null) : null,
    visitanteId: c.etiquetaVisitante
      ? (resolucion.porEtiqueta.get(c.etiquetaVisitante) ?? null)
      : null,
  }));

  const mismoGrupo = (a: string | null, b: string | null): boolean => {
    if (!a || !b) return false;
    const ga = resolucion.grupoPorEquipo.get(a);
    const gb = resolucion.grupoPorEquipo.get(b);
    return Boolean(ga && gb && ga === gb);
  };

  for (let i = 0; i < asignados.length; i++) {
    const ci = asignados[i];
    if (!mismoGrupo(ci.localId, ci.visitanteId)) continue;
    if (!esMejorSiguiente(ci.etiquetaVisitante) || !ci.visitanteId) continue;

    for (let j = 0; j < asignados.length; j++) {
      if (i === j) continue;
      const cj = asignados[j];
      if (!esMejorSiguiente(cj.etiquetaVisitante) || !cj.visitanteId) continue;
      if (!mismoGrupo(ci.localId, cj.visitanteId) && !mismoGrupo(cj.localId, ci.visitanteId)) {
        const tmp = ci.visitanteId;
        ci.visitanteId = cj.visitanteId;
        cj.visitanteId = tmp;
        break;
      }
    }
  }

  return asignados.map((a) => ({
    id: a.id,
    localId: a.localId,
    visitanteId: a.visitanteId,
  }));
}
