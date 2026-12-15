import type { EstadoNino } from './ninos.service';
import type { RangoActivo } from '../facturacion/periodos';
import { sumarDias } from '../partidos/fechas';

export type TipoCoincidenciaDuplicado = 'nombre_y_fecha' | 'solo_nombre';

export interface PersonaComparable {
  personaId: string;
  nombre: string;
  fechaNacimiento: string | null;
}

export interface ParDuplicadoBase<T extends PersonaComparable = PersonaComparable> {
  primero: T;
  segundo: T;
  coincidencia: TipoCoincidenciaDuplicado;
}

/**
 * Normaliza un nombre para comparar duplicados: minúsculas, espacios colapsados
 * y sin tildes ni diacríticos ("José  Riaño" === "jose riano").
 */
export function normalizarNombre(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Decide si dos fichas podrían ser el mismo niño:
 * - Si los nombres normalizados difieren → no coinciden.
 * - Si ambos tienen fecha de nacimiento y son iguales → `'nombre_y_fecha'` (alta confianza).
 * - Si ambos tienen fecha de nacimiento y son distintas → `null` (dos homónimos distintos).
 * - Si al menos uno no tiene fecha de nacimiento → `'solo_nombre'` (posible duplicado).
 */
export function clasificarCoincidencia(
  a: Pick<PersonaComparable, 'nombre' | 'fechaNacimiento'>,
  b: Pick<PersonaComparable, 'nombre' | 'fechaNacimiento'>,
): TipoCoincidenciaDuplicado | null {
  const nombreA = normalizarNombre(a.nombre);
  const nombreB = normalizarNombre(b.nombre);

  if (!nombreA || nombreA !== nombreB) return null;

  if (a.fechaNacimiento && b.fechaNacimiento) {
    return a.fechaNacimiento === b.fechaNacimiento ? 'nombre_y_fecha' : null;
  }

  return 'solo_nombre';
}

/**
 * Encuentra pares candidatos a duplicado dentro de una academia.
 * Los pares con mismo nombre y misma fecha de nacimiento salen primero.
 */
export function detectarDuplicadosAcademia<T extends PersonaComparable>(
  personas: readonly T[],
): ParDuplicadoBase<T>[] {
  const porNombre = new Map<string, T[]>();

  for (const persona of personas) {
    const clave = normalizarNombre(persona.nombre);
    if (!clave) continue;
    const grupo = porNombre.get(clave);
    if (grupo) grupo.push(persona);
    else porNombre.set(clave, [persona]);
  }

  const pares: ParDuplicadoBase<T>[] = [];

  for (const grupo of porNombre.values()) {
    if (grupo.length < 2) continue;

    for (let i = 0; i < grupo.length; i++) {
      for (let j = i + 1; j < grupo.length; j++) {
        const coincidencia = clasificarCoincidencia(grupo[i], grupo[j]);
        if (coincidencia) {
          pares.push({ primero: grupo[i], segundo: grupo[j], coincidencia });
        }
      }
    }
  }

  return pares.sort((a, b) => {
    if (a.coincidencia !== b.coincidencia) {
      return a.coincidencia === 'nombre_y_fecha' ? -1 : 1;
    }

    return a.primero.nombre.localeCompare(b.primero.nombre, 'es');
  });
}

/**
 * Une los rangos activos de dos fichas que se fusionan en una sola persona.
 *
 * Garantías:
 * - Si al menos una ficha estuvo activa un día del mes, el rango resultante
 *   sigue cubriendo ese día (no se pierde ningún mes facturable).
 * - Si ambas estuvieron activas en el mismo mes, los rangos se funden en uno
 *   solo (se cobra una sola vez, no doble).
 * - A lo sumo queda un rango abierto (`hasta: null`), al final, respetando el
 *   índice único `personas_periodos_un_abierto` de la base.
 */
export function fusionarRangosActivos(
  rangosA: readonly RangoActivo[],
  rangosB: readonly RangoActivo[],
): RangoActivo[] {
  const todos = [...rangosA, ...rangosB]
    .filter((r) => r.hasta === null || r.hasta >= r.desde)
    .sort((a, b) => {
      if (a.desde !== b.desde) return a.desde.localeCompare(b.desde);
      if (a.hasta === b.hasta) return 0;
      if (a.hasta === null) return 1;
      if (b.hasta === null) return -1;
      return a.hasta.localeCompare(b.hasta);
    });

  const fusionados: RangoActivo[] = [];

  for (const actual of todos) {
    const ultimo = fusionados[fusionados.length - 1];

    if (!ultimo) {
      fusionados.push({ desde: actual.desde, hasta: actual.hasta });
      continue;
    }

    // Si el anterior ya está abierto, absorbe cualquier rango posterior.
    if (ultimo.hasta === null) continue;

    // Solapados o contiguos (ej. termina el 31 y el siguiente arranca el 1).
    if (actual.desde <= sumarDias(ultimo.hasta, 1)) {
      if (actual.hasta === null || actual.hasta > ultimo.hasta) {
        ultimo.hasta = actual.hasta;
      }
      continue;
    }

    fusionados.push({ desde: actual.desde, hasta: actual.hasta });
  }

  return fusionados;
}

export interface EstadoPersonaFusion {
  estado: EstadoNino;
  inactivacionProgramadaPara: string | null;
}

/**
 * Estado resultante para la persona principal tras fusionar dos fichas:
 * - Si cualquiera de las dos está activa sin inactivación programada, queda activa.
 * - Si ambas están activas con inactivación programada, conserva la fecha más tardía.
 * - Si una está activa (con o sin programación) y la otra inactiva, queda activa.
 * - Si ambas están inactivas, queda inactiva.
 */
export function estadoFusionado(
  a: EstadoPersonaFusion,
  b: EstadoPersonaFusion,
): EstadoPersonaFusion {
  const aActiva = a.estado === 'activo';
  const bActiva = b.estado === 'activo';

  if (!aActiva && !bActiva) {
    return { estado: 'inactivo', inactivacionProgramadaPara: null };
  }

  if (aActiva && !a.inactivacionProgramadaPara) {
    return { estado: 'activo', inactivacionProgramadaPara: null };
  }

  if (bActiva && !b.inactivacionProgramadaPara) {
    return { estado: 'activo', inactivacionProgramadaPara: null };
  }

  const fechas = [
    aActiva ? a.inactivacionProgramadaPara : null,
    bActiva ? b.inactivacionProgramadaPara : null,
  ].filter((f): f is string => Boolean(f));

  const ultimaFecha = fechas.sort().at(-1) ?? null;

  return { estado: 'activo', inactivacionProgramadaPara: ultimaFecha };
}
