import type { Formato } from './config';
import { repartirEnGrupos, tamanosDeGrupos } from './esquema';
import { sortear } from './sorteo';

/**
 * El reparto de los equipos confirmados en grupos (`docs/plan-torneos-saas.md`
 * §5.3): los sembrados primero, en su orden; el resto según el sorteo
 * guardado (`formato.sorteo`); serpentina y, cuando se puede, dos equipos de
 * la misma academia en grupos distintos. Con un reparto manual guardado
 * (`formato.reparto`) se usa ese, si sigue cuadrando con los confirmados.
 */

export interface EquipoReparto {
  /** Id de la inscripción. */
  id: string;
  nombre: string;
  academiaId: string | null;
  /** Número de siembra (1 es el mejor); nulo si no está sembrado. */
  siembra: number | null;
}

/** El orden de siembra: los sembrados en su orden y luego el resto sorteado. */
export function ordenarParaSorteo<T extends EquipoReparto>(
  equipos: readonly T[],
  semilla: number,
): T[] {
  const sembrados = equipos
    .filter((e) => e.siembra !== null)
    .sort((a, b) => (a.siembra as number) - (b.siembra as number));
  const resto = equipos.filter((e) => e.siembra === null);
  return [...sembrados, ...sortear(resto, semilla)];
}

/** Cuántos equipos de una academia sobran en su grupo (0 = todos separados). */
export function choquesDeAcademia(grupos: readonly (readonly EquipoReparto[])[]): number {
  let total = 0;
  for (const g of grupos) {
    const vistas = new Map<string, number>();
    for (const e of g) {
      if (!e.academiaId) continue;
      const n = vistas.get(e.academiaId) ?? 0;
      if (n) total++;
      vistas.set(e.academiaId, n + 1);
    }
  }
  return total;
}

/**
 * Intercambia equipos entre grupos para que no queden dos de la misma
 * academia juntos. Prefiere cambiar con el del mismo lugar en el otro grupo
 * (el mismo "bombo" de la serpentina) y no mueve a los cabezas de grupo.
 * Si no hay grupos suficientes para separarlos a todos, deja lo mejor que encuentra.
 */
export function separarAcademias<T extends EquipoReparto>(
  grupos: readonly (readonly T[])[],
): T[][] {
  const r = grupos.map((g) => [...g]);
  const choca = (g: readonly T[], e: T, sin: T) =>
    !!e.academiaId && g.some((x) => x !== sin && x.academiaId === e.academiaId);
  for (let vuelta = 0; vuelta < 50; vuelta++) {
    let cambio = false;
    for (let i = 0; i < r.length; i++) {
      for (let k = 1; k < r[i].length; k++) {
        const x = r[i][k];
        if (!choca(r[i], x, x)) continue;
        // Candidatos: primero el mismo lugar en los otros grupos, luego el resto (sin cabezas).
        const candidatos: [number, number][] = [];
        for (let j = 0; j < r.length; j++) if (j !== i && k < r[j].length) candidatos.push([j, k]);
        for (let j = 0; j < r.length; j++) {
          for (let l = 1; l < r[j].length; l++) if (j !== i && l !== k) candidatos.push([j, l]);
        }
        const hallado = candidatos.find(([j, l]) => {
          const y = r[j][l];
          return !choca(r[i], y, x) && !choca(r[j], x, y);
        });
        if (!hallado) continue;
        const [j, l] = hallado;
        [r[i][k], r[j][l]] = [r[j][l], r[i][k]];
        cambio = true;
      }
    }
    if (!cambio) break;
  }
  return r;
}

export type EstadoReparto = 'automatico' | 'manual' | 'manual_desactualizado';

export interface Reparto<T extends EquipoReparto> {
  /** Para eliminación directa, un solo "grupo" con el orden de siembra. */
  grupos: T[][];
  /** Orden de siembra (sembrados y luego sorteo). */
  orden: T[];
  estado: EstadoReparto;
}

/**
 * Valida un reparto manual contra los confirmados: cada uno exactamente una
 * vez, sin ids de más. Devuelve los mensajes de error (vacío si cuadra).
 */
export function erroresDeReparto(
  reparto: readonly (readonly string[])[],
  confirmados: readonly string[],
  gruposEsperados?: number,
): string[] {
  const errores: string[] = [];
  const todos = reparto.flat();
  const set = new Set(confirmados);
  const vistos = new Set<string>();
  for (const id of todos) {
    if (!set.has(id)) errores.push(`El equipo ${id} no está confirmado en la categoría`);
    else if (vistos.has(id)) errores.push(`El equipo ${id} está en más de un grupo`);
    vistos.add(id);
  }
  const faltan = confirmados.filter((id) => !vistos.has(id)).length;
  if (faltan) errores.push(`Faltan ${faltan} equipo(s) confirmados en el reparto`);
  if (reparto.some((g) => g.length < 2)) errores.push('Cada grupo necesita al menos 2 equipos');
  if (gruposEsperados !== undefined && reparto.length !== gruposEsperados) {
    errores.push(`El reparto tiene ${reparto.length} grupos y el formato ${gruposEsperados}`);
  }
  return errores;
}

/** El reparto de una categoría según su formato y sus confirmados. */
export function repartir<T extends EquipoReparto>(
  formato: Formato,
  confirmados: readonly T[],
  semilla: number = formato.sorteo,
): Reparto<T> {
  const orden = ordenarParaSorteo(confirmados, semilla);
  if (formato.inicio !== 'grupos') return { grupos: [orden], orden, estado: 'automatico' };
  if (formato.reparto?.length) {
    const ids = confirmados.map((e) => e.id);
    if (!erroresDeReparto(formato.reparto, ids).length) {
      const porId = new Map(confirmados.map((e) => [e.id, e]));
      return {
        grupos: formato.reparto.map((g) => g.map((id) => porId.get(id) as T)),
        orden,
        estado: 'manual',
      };
    }
    // El manual ya no cuadra: se muestra el automático, pero no se puede generar.
    return { ...automatico(formato, orden), estado: 'manual_desactualizado' };
  }
  return automatico(formato, orden);
}

function automatico<T extends EquipoReparto>(formato: Formato, orden: T[]): Reparto<T> {
  if (orden.length < 2) return { grupos: [], orden, estado: 'automatico' };
  const tamanos = tamanosDeGrupos(orden.length, formato.grupos);
  const grupos = separarAcademias(repartirEnGrupos(orden, tamanos));
  return { grupos, orden, estado: 'automatico' };
}

/**
 * El aviso de `GET .../fases` cuando los confirmados cambiaron desde que se
 * guardó el formato (`formato.inscritos`). Nulo si no cambió nada.
 */
export function avisoDeInscritos(
  formato: Formato,
  confirmados: readonly string[],
): { entraron: number; salieron: number; mensaje: string } | null {
  if (!formato.inscritos) return null;
  const antes = new Set(formato.inscritos);
  const ahora = new Set(confirmados);
  const entraron = confirmados.filter((id) => !antes.has(id)).length;
  const salieron = formato.inscritos.filter((id) => !ahora.has(id)).length;
  if (!entraron && !salieron) return null;
  const partes = [
    entraron ? `se confirmaron ${entraron} equipo(s)` : null,
    salieron ? `salieron ${salieron} equipo(s)` : null,
  ].filter(Boolean);
  const cola = formato.reparto?.length
    ? ' El reparto manual quedó desactualizado: reajústalo en el paso 3 antes de generar el calendario.'
    : ' El reparto se recalcula solo con el sorteo guardado.';
  return {
    entraron,
    salieron,
    mensaje: `Desde que se guardó el formato ${partes.join(' y ')}.${cola}`,
  };
}
