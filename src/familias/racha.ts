import type { PausaRacha, VigenciaDiasEntreno } from '../db/schema/racha';
import type { NivelDificultadReto, PosicionReto, RangoEdadNino } from '../insignias/catalogo';
import { sumarDias } from '../partidos/fechas';

/**
 * Motor puro de la racha deportiva y los 3 filtros inteligentes de retos
 * (Entrega 2 de `docs/yako-familias.md`). Sin base de datos ni efectos laterales.
 */

export const MARCAS_RACHA = ['entrene', 'jugue', 'descanse', 'reto', 'comodin'] as const;
export type MarcaRacha = (typeof MARCAS_RACHA)[number];

export const ORIGENES_RACHA = ['familia', 'jugador'] as const;
export type OrigenRacha = (typeof ORIGENES_RACHA)[number];

export const MAX_COMODINES_MES = 2;
export const VENTANA_RETROACTIVA_DIAS = 7;

export interface HitoInsigniaRacha {
  clave: string;
  dias: number;
  nombre: string;
}

export const HITOS_INSIGNIA_RACHA: readonly HitoInsigniaRacha[] = [
  { clave: 'racha_7', dias: 7, nombre: 'Una semana' },
  { clave: 'racha_30', dias: 30, nombre: 'Un mes' },
  { clave: 'racha_100', dias: 100, nombre: '100 días' },
  { clave: 'racha_365', dias: 365, nombre: 'Un año' },
] as const;

export interface RegistroRachaDia {
  fecha: string;
  marca: MarcaRacha;
  origen: OrigenRacha;
}

export interface DiaRachaVentana {
  fecha: string;
  /** 0 = domingo, 1 = lunes ... 6 = sábado. */
  diaSemana: number;
  esDiaEntreno: boolean;
  marca: MarcaRacha | null;
  origen: OrigenRacha | null;
  enPausa: boolean;
  editable: boolean;
  /** Comodines disponibles en el mes calendario de ESTA fecha (resuelve cruces de mes). */
  comodinesRestantesMes: number;
}

export interface ResultadoRacha {
  rachaActual: number;
  mejorRacha: number;
  comodinesUsadosMes: number;
  comodinesRestantes: number;
  pausada: boolean;
  ultimos7Dias: DiaRachaVentana[];
  insigniasAlcanzadas: string[];
}

export interface RetoConSeguridad {
  id: string;
  nombre: string;
  comoSeHace: string;
  material: string | null;
  mediaUrl?: string | null;
  posiciones: readonly string[];
  edad: string;
  nivelImpacto: string;
  tipoSuperficie: string;
  nivelDificultad: string;
  meta: number;
  unidad: string;
  puntos: number;
  esDestacado: boolean;
  archivadoEn: Date | null;
}

/** Día de la semana UTC para una fecha ISO `YYYY-MM-DD` (0 = domingo ... 6 = sábado). */
export function diaSemanaDe(fechaIso: string): number {
  return new Date(`${fechaIso.slice(0, 10)}T00:00:00Z`).getUTCDay();
}

/** Diferencia en días enteros entre `desde` y `hasta` (`hasta - desde`). */
export function diferenciaDias(desde: string, hasta: string): number {
  const a = Date.parse(`${desde.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${hasta.slice(0, 10)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** Verdadero si `fecha` está entre `hoy - 7 días` y `hoy` (inclusive). */
export function dentroDeVentanaRetroactiva(fecha: string, hoy: string): boolean {
  const diff = diferenciaDias(fecha, hoy);
  return diff >= 0 && diff <= VENTANA_RETROACTIVA_DIAS;
}

/** Normaliza y valida los días de entreno (0..6, únicos, ordenados, máximo 6 para dejar >=1 descanso). */
export function normalizarDiasEntreno(dias: readonly number[]): number[] {
  const unicos = [...new Set(dias.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(
    (a, b) => a - b,
  );
  if (unicos.length > 6) {
    throw new Error('Debe quedar al menos un día de descanso por semana');
  }
  return unicos;
}

/** Años cumplidos a la fecha `hoy` o `null` si no hay fecha de nacimiento. */
export function edadDesdeFechaNacimiento(
  fechaNacimiento: string | null | undefined,
  hoy: string,
): number | null {
  if (!fechaNacimiento) return null;
  const [nacY, nacM, nacD] = fechaNacimiento.slice(0, 10).split('-').map(Number);
  const [hoyY, hoyM, hoyD] = hoy.slice(0, 10).split('-').map(Number);
  if (!nacY || !hoyY) return null;
  let edad = hoyY - nacY;
  if (hoyM < nacM || (hoyM === nacM && hoyD < nacD)) {
    edad -= 1;
  }
  return edad >= 0 ? edad : null;
}

/** Resuelve el rango de edad efectivo del niño a partir de su fecha de nacimiento o su configuración. */
export function rangoEdadEfectivo(entrada: {
  fechaNacimiento?: string | null;
  rangoEdad?: RangoEdadNino | null;
  hoy: string;
}): RangoEdadNino | null {
  const anios = edadDesdeFechaNacimiento(entrada.fechaNacimiento, entrada.hoy);
  if (anios !== null) {
    if (anios <= 8) return '6_8';
    if (anios <= 11) return '9_11';
    if (anios <= 14) return '12_14';
    return '15_mas';
  }
  return entrada.rangoEdad ?? null;
}

/**
 * Prioridad 1 (Seguridad — edad y pliometría):
 * - Sin edad confirmada (`null`) o 6–8 años: SOLO `nivelImpacto === 'bajo'` (cero pliometría ni impacto medio).
 * - 9–11 años: `bajo` o `medio`, NUNCA `alto` (regla de oro: edad siempre manda sobre nivel).
 * - 12+ años: permite `bajo`, `medio` o `alto` (con aviso de superficie blanda si aplica).
 */
export function esRetoSeguroParaNino(
  reto: Pick<RetoConSeguridad, 'edad' | 'nivelImpacto'>,
  rangoEdad: RangoEdadNino | null,
): boolean {
  const edad = reto.edad;
  const impacto = reto.nivelImpacto;

  if (rangoEdad === '6_8' || rangoEdad === null) {
    if (impacto !== 'bajo') return false;
    return edad === 'todas' || edad === '6_8' || edad === '6_11';
  }

  if (rangoEdad === '9_11') {
    if (impacto === 'alto') return false;
    return edad === 'todas' || edad === '9_11' || edad === '6_11';
  }

  if (rangoEdad === '12_14') {
    return edad === 'todas' || edad === '12_14' || edad === '12_17';
  }

  // `15_mas`
  return edad === 'todas' || edad === '15_mas' || edad === '12_17';
}

/** Prioridad 3 (Progresión): mapea el nivel de Yako (1 Promesa .. 5 Leyenda) a dificultad de reto. */
export function dificultadPorNivel(nivel: number): NivelDificultadReto {
  if (nivel >= 5) return 'avanzado';
  if (nivel >= 3) return 'intermedio';
  return 'basico';
}

/** Verdadero si el reto exige avisar que se haga en césped o superficie blanda. */
export function requiereAvisoSuperficieBlanda(
  reto: Pick<RetoConSeguridad, 'tipoSuperficie' | 'nivelImpacto'>,
): boolean {
  return reto.tipoSuperficie === 'blanda' || reto.nivelImpacto === 'alto';
}

/**
 * Selecciona un reto seguro para el niño siguiendo las 3 prioridades:
 * 1. Seguridad (edad + impacto): si el candidato semanal es seguro, se mantiene.
 * 2. Pertinencia (posición del niño).
 * 3. Progresión (dificultad acorde al nivel de Yako).
 */
export function seleccionarRetoSeguro(entrada: {
  candidato: RetoConSeguridad | null;
  biblioteca: readonly RetoConSeguridad[];
  posicion: PosicionReto | null;
  rangoEdad: RangoEdadNino | null;
  nivel: number;
  excluirIds?: ReadonlySet<string>;
}): RetoConSeguridad | null {
  const { candidato, biblioteca, posicion, rangoEdad, nivel, excluirIds } = entrada;

  if (
    candidato &&
    !candidato.archivadoEn &&
    !(excluirIds && excluirIds.has(candidato.id)) &&
    esRetoSeguroParaNino(candidato, rangoEdad)
  ) {
    return candidato;
  }

  const seguros = biblioteca.filter(
    (r) =>
      !r.archivadoEn && !(excluirIds && excluirIds.has(r.id)) && esRetoSeguroParaNino(r, rangoEdad),
  );
  if (seguros.length === 0) return null;

  const dificultadObjetivo = dificultadPorNivel(nivel);

  const compatiblesPosicion = posicion
    ? seguros.filter((r) => r.posiciones.length === 0 || r.posiciones.includes(posicion))
    : seguros.filter((r) => r.posiciones.length === 0);

  const poolPosicion = compatiblesPosicion.length > 0 ? compatiblesPosicion : seguros;

  const exactosPosicion = posicion
    ? poolPosicion.filter((r) => r.posiciones.includes(posicion))
    : poolPosicion;
  const poolFinal = exactosPosicion.length > 0 ? exactosPosicion : poolPosicion;

  const ordenDificultad = (d: string): number => {
    if (d === dificultadObjetivo) return 0;
    if (d === 'basico') return 1;
    if (d === 'intermedio') return 2;
    return 3;
  };

  return [...poolFinal].sort((a, b) => {
    const difA = ordenDificultad(a.nivelDificultad);
    const difB = ordenDificultad(b.nivelDificultad);
    if (difA !== difB) return difA - difB;
    if (posicion === null && a.esDestacado !== b.esDestacado) {
      return a.esDestacado ? -1 : 1;
    }
    return a.nombre.localeCompare(b.nombre, 'es');
  })[0];
}

/** Devuelve los días de entreno vigentes para `fecha` según `historialDias`. */
export function diasEntrenoEnFecha(
  fecha: string,
  diasPorDefecto: readonly number[],
  historialDias: readonly VigenciaDiasEntreno[],
): readonly number[] {
  if (historialDias.length === 0) return diasPorDefecto;
  let vigente: readonly number[] = historialDias[0].diasEntreno;
  for (const h of historialDias) {
    if (h.desde <= fecha) {
      vigente = h.diasEntreno;
    } else {
      break;
    }
  }
  return vigente;
}

/** Verdadero si `fecha` cae dentro de alguna pausa (activa o histórica). */
function estaEnPausa(
  fecha: string,
  pausadaDesde: string | null,
  pausas: readonly PausaRacha[],
): boolean {
  if (pausadaDesde && fecha >= pausadaDesde) return true;
  return pausas.some((p) => fecha >= p.desde && (p.hasta === null || fecha <= p.hasta));
}

/**
 * Calcula la racha deportiva actual, la mejor racha, los comodines por mes
 * calendario, los últimos 7 días editables y las insignias alcanzadas.
 *
 * Reglas:
 * - Cada día se juzga con los `diasEntreno` vigentes en esa fecha (`historialDias`).
 * - Cualquier pausa activa o histórica (`pausas`) se salta sin romper ni sumar.
 * - En un día de descanso, marcar `descanse` suma +1; dejarlo sin marcar no rompe la racha.
 * - `entrene`, `jugue`, `reto` y `comodin` siempre suman +1.
 * - Un día de entreno anterior a `hoy` sin marca (o con `descanse`) rompe la racha.
 * - `hoy` sin marca todavía está en curso y no rompe la racha acumulada hasta ayer.
 */
export function calcularRacha(entrada: {
  diasEntreno: readonly number[];
  historialDias?: readonly VigenciaDiasEntreno[];
  pausadaDesde: string | null;
  pausas?: readonly PausaRacha[];
  registros: readonly RegistroRachaDia[];
  hitosInsignia?: readonly HitoInsigniaRacha[];
  hoy: string;
}): ResultadoRacha {
  const { pausadaDesde, registros, hoy } = entrada;
  const pausas = entrada.pausas ?? [];
  const historialOrdenado = [...(entrada.historialDias ?? [])].sort((a, b) =>
    a.desde.localeCompare(b.desde),
  );
  const hitos = entrada.hitosInsignia ?? HITOS_INSIGNIA_RACHA;

  const porFecha = new Map<string, RegistroRachaDia>();
  const comodinesPorMes = new Map<string, number>();

  for (const r of registros) {
    const f = r.fecha.slice(0, 10);
    porFecha.set(f, r);
    if (r.marca === 'comodin') {
      const mes = f.slice(0, 7);
      comodinesPorMes.set(mes, (comodinesPorMes.get(mes) ?? 0) + 1);
    }
  }

  const mesActual = hoy.slice(0, 7);
  const comodinesUsadosMes = comodinesPorMes.get(mesActual) ?? 0;

  const fechasOrdenadas = [...porFecha.keys()].filter((f) => f <= hoy).sort();
  let rachaActual = 0;
  let mejorRacha = 0;

  if (fechasOrdenadas.length > 0) {
    const inicio = fechasOrdenadas[0];
    const totalDias = diferenciaDias(inicio, hoy);
    let racha = 0;

    for (let i = 0; i <= totalDias; i += 1) {
      const fecha = sumarDias(inicio, i);
      if (estaEnPausa(fecha, pausadaDesde, pausas)) {
        continue;
      }

      const diasVigentes = diasEntrenoEnFecha(fecha, entrada.diasEntreno, historialOrdenado);
      const esDiaEntreno = diasVigentes.includes(diaSemanaDe(fecha));
      const reg = porFecha.get(fecha);

      if (reg) {
        if (reg.marca === 'descanse') {
          if (!esDiaEntreno) {
            racha += 1;
          } else {
            racha = 0;
          }
        } else {
          // entrene | jugue | reto | comodin
          racha += 1;
        }
      } else if (fecha < hoy && esDiaEntreno) {
        racha = 0;
      }

      if (racha > mejorRacha) mejorRacha = racha;
    }

    rachaActual = racha;
  }

  const ultimos7Dias: DiaRachaVentana[] = Array.from({ length: 7 }, (_, idx) => {
    const fecha = sumarDias(hoy, idx - 6);
    const diaSemana = diaSemanaDe(fecha);
    const diasVigentes = diasEntrenoEnFecha(fecha, entrada.diasEntreno, historialOrdenado);
    const reg = porFecha.get(fecha) ?? null;
    const usadosEseMes = comodinesPorMes.get(fecha.slice(0, 7)) ?? 0;
    return {
      fecha,
      diaSemana,
      esDiaEntreno: diasVigentes.includes(diaSemana),
      marca: reg?.marca ?? null,
      origen: reg?.origen ?? null,
      enPausa: estaEnPausa(fecha, pausadaDesde, pausas),
      editable: true,
      comodinesRestantesMes: Math.max(0, MAX_COMODINES_MES - usadosEseMes),
    };
  });

  const maxHito = Math.max(rachaActual, mejorRacha);
  const insigniasAlcanzadas = hitos.filter((h) => maxHito >= h.dias).map((h) => h.clave);

  return {
    rachaActual,
    mejorRacha,
    comodinesUsadosMes,
    comodinesRestantes: Math.max(0, MAX_COMODINES_MES - comodinesUsadosMes),
    pausada: pausadaDesde !== null,
    ultimos7Dias,
    insigniasAlcanzadas,
  };
}
