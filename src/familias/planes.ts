import { sumarDias } from '../partidos/fechas';

/**
 * Reglas puras del modelo Freemium ($0 siempre + primer partido completo abierto),
 * vigencia de suscripciones (anual por defecto / mensual) y premio de referidos
 * (+1 mes gratis cada 5 familias invitadas que paguen). Sin base de datos.
 */

export type NivelPlanNino = 'gratis' | 'jugador' | 'equipo';
export type PlanPago = 'jugador' | 'equipo' | 'plus';
export type PeriodoPlan = 'anual' | 'mensual';

/**
 * Eventos permitidos en el plan Gratis ($0 siempre) a partir del segundo partido:
 * - Goles del equipo (eligiendo su hijo u otro chico) y del rival (`gol`, `gol_penal`, `gol_tiro_libre`, `autogol`)
 * - Recuperación (`recuperacion`)
 * - Tarjetas (`amarilla`, `roja`)
 * - Cambios (`cambio`)
 * Los demás eventos (asistencias, atajadas, regates, pases, bloqueos, etc.) salen con candado.
 */
export const EVENTOS_GRATIS_VIVO = [
  'gol',
  'gol_penal',
  'gol_tiro_libre',
  'autogol',
  'recuperacion',
  'tarjeta_amarilla',
  'tarjeta_roja',
  'cambio',
] as const;

const SET_EVENTOS_GRATIS = new Set<string>(EVENTOS_GRATIS_VIVO);

export function esEventoPermitidoEnGratis(tipoEvento: string): boolean {
  return SET_EVENTOS_GRATIS.has(tipoEvento);
}

export interface EstadoPlanEfectivo {
  nivel: NivelPlanNino;
  esPago: boolean;
  primerPartidoAbierto: boolean;
  vigenteHasta: string | null;
  diasRestantes: number | null;
}

/**
 * Resuelve qué nivel efectivo tiene un niño hoy:
 * 1. Si tiene un plan pago vigente (`vigenteHasta >= hoy`), aplica ese plan (`jugador` o `equipo`).
 * 2. Si aún no agota sus partidos completos gratis (por defecto 1), abre el partido completo.
 * 3. De lo contrario, aplica el plan `gratis` ($0 siempre) sin borrar ni ocultar su historia.
 */
export function resolverPlanEfectivo(entrada: {
  planGuardado: NivelPlanNino | null;
  vigenteHasta: string | null;
  partidosRegistrados: number;
  partidosCompletosGratis: number;
  hoy: string;
}): EstadoPlanEfectivo {
  const { planGuardado, vigenteHasta, partidosRegistrados, partidosCompletosGratis, hoy } = entrada;

  if (
    vigenteHasta &&
    vigenteHasta >= hoy &&
    (planGuardado === 'jugador' || planGuardado === 'equipo')
  ) {
    const a = Date.parse(`${hoy.slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${vigenteHasta.slice(0, 10)}T00:00:00Z`);
    const diasRestantes = Math.max(0, Math.round((b - a) / 86_400_000));
    return {
      nivel: planGuardado,
      esPago: true,
      primerPartidoAbierto: false,
      vigenteHasta,
      diasRestantes,
    };
  }

  if (partidosRegistrados < partidosCompletosGratis) {
    return {
      nivel: planGuardado === 'equipo' ? 'equipo' : 'jugador',
      esPago: false,
      primerPartidoAbierto: true,
      vigenteHasta: null,
      diasRestantes: null,
    };
  }

  return {
    nivel: 'gratis',
    esPago: false,
    primerPartidoAbierto: false,
    vigenteHasta: null,
    diasRestantes: null,
  };
}

/**
 * Calcula `(vigenteDesde, vigenteHasta)` al aprobar un pago o sumar meses gratis.
 * Si el plan ya estaba vigente, extiende desde el día siguiente al vencimiento actual
 * para no perder ni un día ya pagado.
 */
export function calcularNuevaVigencia(entrada: {
  vigenteHastaActual: string | null;
  periodo?: PeriodoPlan;
  diasExtra?: number;
  hoy: string;
}): { vigenteDesde: string; vigenteHasta: string } {
  const { vigenteHastaActual, periodo, diasExtra = 0, hoy } = entrada;
  const vigente = Boolean(vigenteHastaActual && vigenteHastaActual >= hoy);
  const vigenteDesde = vigente ? sumarDias(vigenteHastaActual!, 1) : hoy;

  const diasPeriodo = periodo === 'anual' ? 365 : periodo === 'mensual' ? 30 : 0;
  const totalDias = Math.max(1, diasPeriodo + diasExtra);

  return {
    vigenteDesde,
    vigenteHasta: sumarDias(vigenteDesde, totalDias - 1),
  };
}

export interface ProgresoReferidos {
  registrados: number;
  pagados: number;
  umbral: number;
  mesesGanados: number;
  progresoActual: number;
  faltanParaSiguiente: number;
}

/** Progreso hacia el premio de +1 mes gratis por cada `umbral` (5) familias que paguen. */
export function calcularProgresoReferidos(entrada: {
  registrados: number;
  pagados: number;
  umbral: number;
}): ProgresoReferidos {
  const umbral = Math.max(1, entrada.umbral);
  const pagados = Math.max(0, entrada.pagados);
  const mesesGanados = Math.floor(pagados / umbral);
  const progresoActual = pagados % umbral;
  return {
    registrados: Math.max(pagados, entrada.registrados),
    pagados,
    umbral,
    mesesGanados,
    progresoActual,
    faltanParaSiguiente: umbral - progresoActual,
  };
}
