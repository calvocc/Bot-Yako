import { sumarDias } from '../partidos/fechas';

/**
 * Reglas puras del catálogo de retos, programación semanal, insignias y tope
 * del 20 % de puntos extra (Entrega B de `docs/yako-administracion.md`).
 * Sin base de datos: todas las reglas se prueban de forma determinista.
 */

export const POSICIONES_RETO = ['arquero', 'defensa', 'medio', 'delantero'] as const;
export type PosicionReto = (typeof POSICIONES_RETO)[number];

export const EDADES_RETO = ['todas', '6_8', '9_11', '12_14', '15_mas', '6_11', '12_17'] as const;
export type EdadReto = (typeof EDADES_RETO)[number];

export const RANGOS_EDAD_NINO = ['6_8', '9_11', '12_14', '15_mas'] as const;
export type RangoEdadNino = (typeof RANGOS_EDAD_NINO)[number];

export const NIVELES_IMPACTO_RETO = ['bajo', 'medio', 'alto'] as const;
export type NivelImpactoReto = (typeof NIVELES_IMPACTO_RETO)[number];

export const TIPOS_SUPERFICIE_RETO = ['cualquiera', 'pared', 'blanda'] as const;
export type TipoSuperficieReto = (typeof TIPOS_SUPERFICIE_RETO)[number];

export const NIVELES_DIFICULTAD_RETO = ['basico', 'intermedio', 'avanzado'] as const;
export type NivelDificultadReto = (typeof NIVELES_DIFICULTAD_RETO)[number];

export const UNIDADES_RETO = ['repeticiones', 'minutos', 'dias', 'una_vez'] as const;
export type UnidadReto = (typeof UNIDADES_RETO)[number];

export const ICONOS_INSIGNIA = ['balon', 'escudo', 'mano', 'arco', 'rayo', 'corona'] as const;
export type IconoInsignia = (typeof ICONOS_INSIGNIA)[number];

export const CATEGORIAS_INSIGNIA = ['partido', 'sorpresa', 'racha'] as const;
export type CategoriaInsignia = (typeof CATEGORIAS_INSIGNIA)[number];

export const VENTANAS_INSIGNIA = ['partido', 'semana', 'mes', 'temporada'] as const;
export type VentanaInsignia = (typeof VENTANAS_INSIGNIA)[number];

export const METRICAS_INSIGNIA = [
  'goles',
  'asistencias',
  'atajadas',
  'recuperaciones',
  'bloqueos',
  'regates',
  'pases',
  'valla_invicta',
  'dias_racha',
  'retos_cumplidos',
] as const;
export type MetricaInsignia = (typeof METRICAS_INSIGNIA)[number];

/** Porcentaje máximo del total de puntos de la temporada que pueden aportar retos + insignias. */
export const TOPE_BONO_PCT = 20;

export const PUNTOS_POR_DEFECTO = {
  reto: 10,
  retoSemana: 20,
  insignia: 30,
  insigniaRacha: 0,
} as const;

/**
 * Aplica el tope del 20 % sobre el total de la temporada:
 * `tope = floor((basePuntos * 20) / 80)`, igual que `topeAcciones` en `puntos.ts`.
 * Así `bonoEfectivo / (basePuntos + bonoEfectivo) <= 20 %`.
 */
export function aplicarTopeBono(basePuntos: number, bonoBruto: number): number {
  if (basePuntos <= 0 || bonoBruto <= 0) return 0;
  const tope = Math.floor((basePuntos * TOPE_BONO_PCT) / (100 - TOPE_BONO_PCT));
  return Math.min(Math.round(bonoBruto), tope);
}

/** Lunes `YYYY-MM-DD` de la semana a la que pertenece `fechaIso`. */
export function lunesDeSemana(fechaIso: string): string {
  const fecha = new Date(`${fechaIso.slice(0, 10)}T00:00:00Z`);
  const dia = fecha.getUTCDay(); // 0 = domingo, 1 = lunes ... 6 = sábado
  const resta = dia === 0 ? 6 : dia - 1;
  return sumarDias(fechaIso.slice(0, 10), -resta);
}

/** Las `cantidad` semanas a partir del lunes de `hoy` (semana actual + futuras). */
export function proximasSemanas(hoy: string, cantidad = 4): string[] {
  const inicio = lunesDeSemana(hoy);
  return Array.from({ length: cantidad }, (_, i) => sumarDias(inicio, i * 7));
}

/** Verdadero si la semana ya empezó (actual o pasada): no se puede editar. */
export function esSemanaBloqueada(lunesSemana: string, hoy: string): boolean {
  return lunesSemana <= lunesDeSemana(hoy);
}

export interface RetoCatalogoMinimo {
  id: string;
  nombre: string;
  posiciones: readonly string[];
  esDestacado: boolean;
  archivadoEn: Date | null;
}

export interface ProgramacionSemana {
  semana: string;
  retoSemanaId: string | null;
  retoArqueroId: string | null;
  retoDefensaId: string | null;
  retoMedioId: string | null;
  retoDelanteroId: string | null;
  insigniaSorpresaClave: string | null;
}

export interface SemanaResuelta {
  semana: string;
  retoSemanaId: string | null;
  retoArqueroId: string | null;
  retoDefensaId: string | null;
  retoMedioId: string | null;
  retoDelanteroId: string | null;
  insigniaSorpresaClave: string | null;
  /** True si alguna casilla se completó automáticamente desde la biblioteca. */
  autocompletada: boolean;
}

/**
 * Elige el reto activo de `biblioteca` compatible con `posicion` (null = reto de la semana)
 * que hace más tiempo no sale según `ultimoUso` (`retoId -> semana YYYY-MM-DD`).
 * Desempata por orden de biblioteca para ser 100 % determinista.
 */
export function elegirRetoRotacion(entrada: {
  biblioteca: readonly RetoCatalogoMinimo[];
  posicion: PosicionReto | null;
  ultimoUso: ReadonlyMap<string, string>;
  excluir?: ReadonlySet<string>;
}): RetoCatalogoMinimo | null {
  const { biblioteca, posicion, ultimoUso, excluir } = entrada;
  const activos = biblioteca.filter((r) => !r.archivadoEn && !(excluir && excluir.has(r.id)));
  if (activos.length === 0) return null;

  const compatibles = posicion
    ? activos.filter((r) => r.posiciones.length === 0 || r.posiciones.includes(posicion))
    : activos.filter((r) => r.posiciones.length === 0);

  const candidatos = compatibles.length > 0 ? compatibles : activos;

  // Preferir destacados para el reto de la semana cuando haya varios nunca usados.
  return [...candidatos].sort((a, b) => {
    const usoA = ultimoUso.get(a.id) ?? '';
    const usoB = ultimoUso.get(b.id) ?? '';
    if (usoA !== usoB) return usoA.localeCompare(usoB);
    if (posicion === null && a.esDestacado !== b.esDestacado) {
      return a.esDestacado ? -1 : 1;
    }
    return a.nombre.localeCompare(b.nombre, 'es');
  })[0];
}

/**
 * Resuelve los retos efectivos de una semana: si una casilla quedó sin programar,
 * Yako repite un reto de la biblioteca que lleve más tiempo sin salir.
 */
export function resolverSemana(entrada: {
  semana: string;
  programada: ProgramacionSemana | null;
  biblioteca: readonly RetoCatalogoMinimo[];
  ultimoUso: ReadonlyMap<string, string>;
}): SemanaResuelta {
  const { semana, programada, biblioteca, ultimoUso } = entrada;
  const usados = new Set<string>();
  let autocompletada = false;

  const tomar = (
    manual: string | null | undefined,
    posicion: PosicionReto | null,
  ): string | null => {
    if (manual) {
      usados.add(manual);
      return manual;
    }
    const auto = elegirRetoRotacion({ biblioteca, posicion, ultimoUso, excluir: usados });
    if (auto) {
      usados.add(auto.id);
      autocompletada = true;
      return auto.id;
    }
    return null;
  };

  return {
    semana,
    retoSemanaId: tomar(programada?.retoSemanaId, null),
    retoArqueroId: tomar(programada?.retoArqueroId, 'arquero'),
    retoDefensaId: tomar(programada?.retoDefensaId, 'defensa'),
    retoMedioId: tomar(programada?.retoMedioId, 'medio'),
    retoDelanteroId: tomar(programada?.retoDelanteroId, 'delantero'),
    insigniaSorpresaClave: programada?.insigniaSorpresaClave ?? null,
    autocompletada,
  };
}

/**
 * Retos visibles para un niño según su posición (`null` = sin posición) y si tiene Plus.
 * - Sin Plus: recibe solo el reto de la semana (público para todos, suma al ranking).
 * - Con Plus y sin posición: recibe el reto de la semana (no inventa posición).
 * - Con Plus y con posición: recibe el reto de la semana + el de su posición (sube nivel, no ranking).
 */
export function retosParaNino(entrada: {
  semana: SemanaResuelta;
  posicion: PosicionReto | null;
  tienePlus: boolean;
}): { retoId: string; esDeLaSemana: boolean; cuentaEnRanking: boolean }[] {
  const { semana, posicion, tienePlus } = entrada;
  const resultado: { retoId: string; esDeLaSemana: boolean; cuentaEnRanking: boolean }[] = [];

  if (semana.retoSemanaId) {
    resultado.push({ retoId: semana.retoSemanaId, esDeLaSemana: true, cuentaEnRanking: true });
  }

  if (!tienePlus || !posicion) return resultado;

  const porPosicion: Record<PosicionReto, string | null> = {
    arquero: semana.retoArqueroId,
    defensa: semana.retoDefensaId,
    medio: semana.retoMedioId,
    delantero: semana.retoDelanteroId,
  };
  const retoPosId = porPosicion[posicion];
  if (retoPosId && retoPosId !== semana.retoSemanaId) {
    resultado.push({ retoId: retoPosId, esDeLaSemana: false, cuentaEnRanking: false });
  }

  return resultado;
}

/**
 * Proyección segura de una insignia para la vista de familia:
 * si es sorpresa y el niño aún NO la ha ganado, nunca revela nombre ni condición.
 */
export function insigniaParaFamilia(entrada: {
  clave: string;
  nombre: string;
  icono: string;
  sorpresa: boolean;
  ganada: boolean;
  metrica: string;
  cantidad: number;
}): {
  clave: string;
  nombre: string;
  icono: string;
  sorpresa: boolean;
  ganada: boolean;
  oculta: boolean;
} {
  if (entrada.sorpresa && !entrada.ganada) {
    return {
      clave: 'sorpresa',
      nombre: 'Insignia sorpresa de esta semana',
      icono: 'interrogacion',
      sorpresa: true,
      ganada: false,
      oculta: true,
    };
  }
  return {
    clave: entrada.clave,
    nombre: entrada.nombre,
    icono: entrada.icono,
    sorpresa: entrada.sorpresa,
    ganada: entrada.ganada,
    oculta: false,
  };
}

/** Normaliza el nombre de una insignia a una clave slug segura (`Cerrojo` -> `cerrojo`). */
export function slugClaveInsignia(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export interface FilaEventoSimulacion {
  jugadorId: string;
  partidoId: string;
  fecha: string;
  posicion: string | null;
  cantidad: number;
}

/**
 * Evalúa cuántos jugadores únicos habrían ganado una regla en el período dado
 * (usado en Pantalla F antes de guardar una insignia).
 */
export function contarGanadoresSimulacion(entrada: {
  filas: readonly FilaEventoSimulacion[];
  posiciones: readonly string[];
  cantidad: number;
  ventana: VentanaInsignia;
}): number {
  const { filas, posiciones, cantidad, ventana } = entrada;
  const permitidas = posiciones.length > 0 ? new Set(posiciones) : null;
  const filtradas = permitidas
    ? filas.filter((f) => f.posicion !== null && permitidas.has(f.posicion))
    : filas;

  const ganadores = new Set<string>();

  if (ventana === 'partido') {
    const porPartido = new Map<string, { jugadorId: string; total: number }>();
    for (const f of filtradas) {
      const key = `${f.jugadorId}:${f.partidoId}`;
      const actual = porPartido.get(key) ?? { jugadorId: f.jugadorId, total: 0 };
      actual.total += f.cantidad;
      porPartido.set(key, actual);
      if (actual.total >= cantidad) ganadores.add(f.jugadorId);
    }
    return ganadores.size;
  }

  if (ventana === 'semana') {
    const porSemana = new Map<string, { jugadorId: string; total: number }>();
    for (const f of filtradas) {
      const key = `${f.jugadorId}:${lunesDeSemana(f.fecha)}`;
      const actual = porSemana.get(key) ?? { jugadorId: f.jugadorId, total: 0 };
      actual.total += f.cantidad;
      porSemana.set(key, actual);
      if (actual.total >= cantidad) ganadores.add(f.jugadorId);
    }
    return ganadores.size;
  }

  // `mes` o `temporada` dentro de la muestra del mes pasado
  const porJugador = new Map<string, number>();
  for (const f of filtradas) {
    const total = (porJugador.get(f.jugadorId) ?? 0) + f.cantidad;
    porJugador.set(f.jugadorId, total);
    if (total >= cantidad) ganadores.add(f.jugadorId);
  }
  return ganadores.size;
}
