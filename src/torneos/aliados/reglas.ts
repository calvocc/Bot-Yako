import type { EstadoCuenta } from '../../facturacion/cuenta';

/**
 * Reglas puras del programa de organizadores aliados y cobro por torneo
 * (`docs/plan-torneos-saas.md` §4.1, §11 y §13 — Fase 4D).
 *
 * Los parámetros vienen de variables de entorno (`.env`) con valores por defecto
 * para poder ajustarlos en cualquier momento sin tocar código.
 */

export type EstadoCobroTorneo =
  'pendiente' | 'gratis' | 'pagado_creditos' | 'pagado_manual' | 'anulado';

export type MotivoGratisTorneo = 'precio_cero' | 'academias_cliente' | 'referidas_activadas';

export interface ParametrosAliados {
  precioTorneo: number;
  minAcademiasClienteGratis: number;
  minReferidasActivadasGratis: number;
  creditosPorReferida: number;
  creditosCostoTorneo: number;
  ventanaReferidosDias: number;
}

const MS_DIA = 86_400_000;

const ESTADOS_ACADEMIA_CLIENTE = new Set<EstadoCuenta>(['gracia', 'al_dia', 'vencida', 'exenta']);

/**
 * ¿Cuenta una academia como "academia cliente de Yako" para la regla de torneo gratis?
 * Excluye `invitada` (todavía no activa Yako), `solo_lectura` (suspendida) y sin cuenta.
 */
export function esAcademiaClienteYako(estado: EstadoCuenta | null | undefined): boolean {
  return Boolean(estado && ESTADOS_ACADEMIA_CLIENTE.has(estado));
}

/**
 * ¿La activación de una academia referida ocurrió dentro de la ventana de N días
 * desde que se creó el referido?
 */
export function referidoDentroDeVentana(
  creadoEn: Date,
  activadaEn: Date,
  ventanaDias: number,
): boolean {
  const diff = activadaEn.getTime() - creadoEn.getTime();
  return diff >= 0 && diff <= ventanaDias * MS_DIA;
}

export interface EvaluacionTorneoAliado {
  cumpleReglaGratis: boolean;
  motivoGratis: MotivoGratisTorneo | null;
  academiasClienteConfirmadas: number;
  referidasActivadasEnVentana: number;
  faltanClientes: number;
  faltanReferidas: number;
  /** Porcentaje 0..100 del camino más avanzado hacia torneo gratis. */
  progresoPorcentaje: number;
  puedeCanjearCreditos: boolean;
  saldoPendiente: number;
}

export function evaluarTorneoAliado(entrada: {
  montoTorneo: number;
  estadoCobro: EstadoCobroTorneo;
  academiasClienteConfirmadas: number;
  referidasActivadasEnVentana: number;
  creditosDisponibles: number;
  parametros: ParametrosAliados;
}): EvaluacionTorneoAliado {
  const {
    montoTorneo,
    estadoCobro,
    academiasClienteConfirmadas,
    referidasActivadasEnVentana,
    creditosDisponibles,
    parametros,
  } = entrada;

  let motivoGratis: MotivoGratisTorneo | null = null;
  if (estadoCobro !== 'anulado') {
    if (montoTorneo === 0) {
      motivoGratis = 'precio_cero';
    } else if (academiasClienteConfirmadas >= parametros.minAcademiasClienteGratis) {
      motivoGratis = 'academias_cliente';
    } else if (referidasActivadasEnVentana >= parametros.minReferidasActivadasGratis) {
      motivoGratis = 'referidas_activadas';
    }
  }

  const cumpleReglaGratis = motivoGratis !== null;
  const faltanClientes = Math.max(
    0,
    parametros.minAcademiasClienteGratis - academiasClienteConfirmadas,
  );
  const faltanReferidas = Math.max(
    0,
    parametros.minReferidasActivadasGratis - referidasActivadasEnVentana,
  );

  const pctClientes = Math.min(
    100,
    Math.round(
      (academiasClienteConfirmadas / Math.max(1, parametros.minAcademiasClienteGratis)) * 100,
    ),
  );
  const pctReferidas = Math.min(
    100,
    Math.round(
      (referidasActivadasEnVentana / Math.max(1, parametros.minReferidasActivadasGratis)) * 100,
    ),
  );
  const progresoPorcentaje =
    cumpleReglaGratis || estadoCobro === 'gratis' ? 100 : Math.max(pctClientes, pctReferidas);

  const yaSaldado =
    estadoCobro === 'gratis' ||
    estadoCobro === 'pagado_creditos' ||
    estadoCobro === 'pagado_manual' ||
    estadoCobro === 'anulado' ||
    cumpleReglaGratis;

  const puedeCanjearCreditos =
    !yaSaldado &&
    estadoCobro === 'pendiente' &&
    creditosDisponibles >= parametros.creditosCostoTorneo;

  return {
    cumpleReglaGratis,
    motivoGratis,
    academiasClienteConfirmadas,
    referidasActivadasEnVentana,
    faltanClientes,
    faltanReferidas,
    progresoPorcentaje,
    puedeCanjearCreditos,
    saldoPendiente: yaSaldado ? 0 : montoTorneo,
  };
}
