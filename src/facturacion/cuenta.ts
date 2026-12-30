/**
 * Estado de la cuenta de una academia con Yako, puro y sin base de datos.
 *
 * Fuente: `docs/yako-saas-producto.md`, secciones 6.2, 6.5 y 6.6.
 * - Durante la gracia no se factura. El primer mes cobrado es el siguiente
 *   al mes en que termina la gracia.
 * - La factura de un mes vence el día `diaVencimiento` del mes siguiente.
 * - Sin pagar, desde el día `diaSoloLectura` de ese mes la cuenta queda en
 *   solo lectura: se puede consultar todo, pero no cargar nada nuevo.
 * - Una cuenta exenta (el prototipo) nunca se factura ni se bloquea.
 */
import { sumarDias } from '../partidos/fechas';
import { periodoDe, periodoSiguiente, type Periodo } from './periodos';

export type EstadoCuenta = 'gracia' | 'al_dia' | 'vencida' | 'solo_lectura' | 'exenta' | 'invitada';

export interface ReglasFacturacion {
  diaVencimiento: number;
  diaSoloLectura: number;
}

const DOS = (n: number): string => String(n).padStart(2, '0');

function diaDelMes(periodo: Periodo, dia: number): string {
  return `${periodo.anio}-${DOS(periodo.mes)}-${DOS(dia)}`;
}

/** Orden natural de períodos: negativo si `a` va antes que `b`. */
export function compararPeriodos(a: Periodo, b: Periodo): number {
  return a.anio - b.anio || a.mes - b.mes;
}

/** Primer mes que se factura: el siguiente al mes en que termina la gracia. */
export function primerPeriodoFacturable(graciaHasta: string): Periodo {
  return periodoSiguiente(periodoDe(graciaHasta));
}

/** ¿Se le factura este mes a la cuenta? */
export function periodoFacturable(
  periodo: Periodo,
  cuenta: { estado: EstadoCuenta; graciaHasta: string | null },
): boolean {
  if (cuenta.estado === 'exenta' || cuenta.estado === 'invitada') return false;
  if (!cuenta.graciaHasta) return true;

  return compararPeriodos(periodo, primerPeriodoFacturable(cuenta.graciaHasta)) >= 0;
}

/** Hasta cuándo se paga la factura del mes facturado: día N del mes siguiente. */
export function fechaVencimiento(periodoFacturado: Periodo, reglas: ReglasFacturacion): string {
  return diaDelMes(periodoSiguiente(periodoFacturado), reglas.diaVencimiento);
}

/** Desde cuándo una factura sin pagar deja la cuenta en solo lectura. */
export function fechaSoloLectura(venceEn: string, reglas: ReglasFacturacion): string {
  const margen = Math.max(0, reglas.diaSoloLectura - reglas.diaVencimiento);
  return sumarDias(venceEn, margen);
}

/**
 * Estado de la cuenta hoy, según sus facturas sin pagar. Solo mira la
 * deuda: el pago de la más vieja es lo que la saca de solo lectura.
 */
export function estadoCuenta(entrada: {
  exenta: boolean;
  invitada?: boolean;
  graciaHasta: string | null;
  /** Vencimiento de cada factura pendiente. */
  pendientes: readonly { venceEn: string }[];
  hoy: string;
  reglas: ReglasFacturacion;
}): EstadoCuenta {
  const { exenta, invitada = false, graciaHasta, pendientes, hoy, reglas } = entrada;

  if (exenta) return 'exenta';
  if (invitada) return 'invitada';

  if (pendientes.some((f) => fechaSoloLectura(f.venceEn, reglas) <= hoy)) return 'solo_lectura';
  if (pendientes.some((f) => f.venceEn < hoy)) return 'vencida';
  if (graciaHasta && hoy <= graciaHasta) return 'gracia';

  return 'al_dia';
}

/** Días que faltan para una fecha (0 = hoy, negativo = ya pasó). */
export function diasHasta(hoy: string, fecha: string): number {
  return Math.round(
    (Date.parse(`${fecha}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86_400_000,
  );
}
