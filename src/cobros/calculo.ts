import { type Periodo, primerDia } from '../facturacion/periodos';
import { parsearFecha, sumarDias } from '../partidos/fechas';

/**
 * Reglas puras del cobro a las familias (Fase 1B): sin base de datos, para
 * probarlas sueltas. Montos en pesos, enteros.
 */

export type DescuentoNino =
  { tipo: 'beca' } | { tipo: 'porcentaje'; valor: number } | { tipo: 'valor_fijo'; valor: number };

export interface ProntoPago {
  porcentaje: number;
  hastaDia: number;
}

export interface CondicionesCuenta {
  valorBase: number;
  descuentoNino: number;
  /** Lo que se suma por la plataforma Yako; ya va dentro de `valor`. */
  valorYako: number;
  valor: number;
  prontoPago: { porcentaje: number; hasta: string; valor: number } | null;
  venceEn: string;
}

export type Modalidad = 'pronto_pago' | 'en_fecha' | 'tardio';

export interface PagoRegistrado {
  monto: number;
  fecha: string;
}

export interface CuentaParaEstado {
  valor: number;
  venceEn: string;
  prontoPagoHasta: string | null;
  valorProntoPago: number | null;
}

export type EstadoCalculado =
  | {
      pagada: true;
      pagado: number;
      pagadaEn: string;
      modalidad: Modalidad;
      descuentoAplicado: number;
    }
  | {
      pagada: false;
      pagado: number;
      /** Lo que falta hoy: con el descuento si todavía está en plazo. */
      saldo: number;
      enProntoPago: boolean;
      vencida: boolean;
    };

/** Fecha `yyyy-mm-dd` del día `dia` del período. */
export function diaDe(periodo: Periodo, dia: number): string {
  return `${primerDia(periodo).slice(0, 8)}${String(dia).padStart(2, '0')}`;
}

/**
 * Mensualidad de un niño: la más alta entre sus equipos activos, donde un
 * equipo sin valor propio (`null`) vale la general. Sin equipos activos, la
 * general. `null` si no hay ningún valor configurado.
 */
export function valorBaseDe(
  general: number | null,
  deEquipos: readonly (number | null)[],
): number | null {
  const valores = (deEquipos.length > 0 ? deEquipos : [null])
    .map((v) => v ?? general)
    .filter((v): v is number => v !== null);

  return valores.length > 0 ? Math.max(...valores) : null;
}

/** "el 12 oct", pero "hoy", "mañana" y "ayer" sin artículo. */
export function conArticulo(fechaDescrita: string): string {
  return ['hoy', 'ayer', 'mañana'].includes(fechaDescrita) ? fechaDescrita : `el ${fechaDescrita}`;
}

/** Cuánto se le descuenta al niño sobre la mensualidad base. */
export function descuentoDe(base: number, descuento: DescuentoNino | null): number {
  if (!descuento) return 0;

  switch (descuento.tipo) {
    case 'beca':
      return base;
    case 'porcentaje':
      return Math.round((base * descuento.valor) / 100);
    case 'valor_fijo':
      return Math.max(base - descuento.valor, 0);
  }
}

/**
 * Condiciones que se congelan al generar la mensualidad de `periodo`. `null`
 * si no hay nada que cobrar (beca total o mensualidad en cero): a un niño
 * becado tampoco se le cobra el valor de Yako.
 *
 * `valorYako` se suma aparte y el pronto pago no lo descuenta: es lo que la
 * academia le paga a Yako por ese niño.
 */
export function condicionesMensualidad(entrada: {
  periodo: Periodo;
  valorBase: number;
  descuento: DescuentoNino | null;
  diaVencimiento: number;
  prontoPago: ProntoPago | null;
  valorYako?: number;
}): CondicionesCuenta | null {
  const { periodo, valorBase, descuento, diaVencimiento, prontoPago } = entrada;
  const valorYako = Math.max(entrada.valorYako ?? 0, 0);
  const descuentoNino = descuentoDe(valorBase, descuento);
  const mensualidad = valorBase - descuentoNino;

  if (mensualidad <= 0) return null;

  // Un porcentaje chico sobre un valor chico puede no descontar nada: sin
  // descuento real no se ofrece.
  const conDescuento = prontoPago
    ? Math.round((mensualidad * (100 - prontoPago.porcentaje)) / 100)
    : mensualidad;

  return {
    valorBase,
    descuentoNino,
    valorYako,
    valor: mensualidad + valorYako,
    prontoPago:
      prontoPago && conDescuento > 0 && conDescuento < mensualidad
        ? {
            porcentaje: prontoPago.porcentaje,
            hasta: diaDe(periodo, prontoPago.hastaDia),
            valor: conDescuento + valorYako,
          }
        : null,
    venceEn: diaDe(periodo, diaVencimiento),
  };
}

/**
 * Estado de una cuenta con sus abonos. Gana el pronto pago si lo pagado
 * hasta la fecha límite cubre el valor con descuento; si no, hay que cubrir
 * el valor completo, y es "en fecha" o "tardío" según el día en que se
 * completó.
 */
export function estadoDeCuenta(
  cuenta: CuentaParaEstado,
  pagos: PagoRegistrado[],
  hoy: string,
): EstadoCalculado {
  const ordenados = [...pagos].sort((a, b) => a.fecha.localeCompare(b.fecha));
  const pagado = ordenados.reduce((suma, p) => suma + p.monto, 0);
  const { prontoPagoHasta, valorProntoPago } = cuenta;

  if (prontoPagoHasta && valorProntoPago !== null) {
    const completo = completadoEn(
      ordenados.filter((p) => p.fecha <= prontoPagoHasta),
      valorProntoPago,
    );

    if (completo) {
      return {
        pagada: true,
        pagado,
        pagadaEn: completo,
        modalidad: 'pronto_pago',
        descuentoAplicado: cuenta.valor - valorProntoPago,
      };
    }
  }

  const completo = completadoEn(ordenados, cuenta.valor);

  if (completo) {
    return {
      pagada: true,
      pagado,
      pagadaEn: completo,
      modalidad: completo <= cuenta.venceEn ? 'en_fecha' : 'tardio',
      descuentoAplicado: 0,
    };
  }

  // Lo que falta para el valor completo, contando todos los pagos.
  const sinDescuento = cuenta.valor - pagado;
  // Con pronto pago vigente en `hoy` (que puede ser la fecha de un pago
  // anotado tarde), lo que falta para el descuento cuenta solo lo pagado
  // hasta la fecha límite, y nunca puede pasar de lo que falta para el valor
  // completo: si ya abonaron después del plazo, el descuento no cambia nada.
  const conDescuento =
    prontoPagoHasta && valorProntoPago !== null && hoy <= prontoPagoHasta
      ? valorProntoPago -
        ordenados.filter((p) => p.fecha <= prontoPagoHasta).reduce((s, p) => s + p.monto, 0)
      : null;
  const enProntoPago = conDescuento !== null && conDescuento < sinDescuento;

  return {
    pagada: false,
    pagado,
    saldo: enProntoPago ? conDescuento : sinDescuento,
    enProntoPago,
    vencida: hoy > cuenta.venceEn,
  };
}

/** Día en que la suma de los pagos (ya ordenados) llegó a `objetivo`. */
function completadoEn(pagos: PagoRegistrado[], objetivo: number): string | null {
  let suma = 0;

  for (const pago of pagos) {
    suma += pago.monto;
    if (suma >= objetivo) return pago.fecha;
  }

  return null;
}

/** Cuántas cuentas pagadas mira el historial de pago de un niño (las más recientes). */
export const CUENTAS_EN_HISTORIAL = 6;

/**
 * Cómo viene pagando una familia por un niño: sus últimas cuentas pagadas
 * (hasta `CUENTAS_EN_HISTORIAL`). Es una señal para la Fase 3 (retención).
 */
export interface HistorialPago {
  pagadas: number;
  /** Pagadas después del vencimiento. */
  tardias: number;
  /** Días promedio de atraso de las tardías (0 si no hay). */
  atrasoPromedio: number;
}

/** Arma el historial con los días de atraso de cada cuenta pagada (0 = a tiempo). */
export function historialDe(atrasos: readonly number[]): HistorialPago {
  const tardias = atrasos.filter((d) => d > 0);

  return {
    pagadas: atrasos.length,
    tardias: tardias.length,
    atrasoPromedio:
      tardias.length > 0 ? Math.round(tardias.reduce((s, d) => s + d, 0) / tardias.length) : 0,
  };
}

/**
 * "Suele pagar tarde": al menos 2 cuentas pagadas tarde y al menos la mitad
 * de las que mira el historial. Una sola tardía es un descuido, no un hábito.
 */
export function suelePagarTarde(h: HistorialPago): boolean {
  return h.tardias >= 2 && h.tardias * 2 >= h.pagadas;
}

/** Días de atraso de una cuenta sin pagar (0 si todavía no vence). */
export function diasDeAtraso(venceEn: string, hoy: string): number {
  const ms = Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${venceEn}T00:00:00Z`);

  return Math.max(Math.round(ms / 86_400_000), 0);
}

/**
 * Interpreta lo que escribe el admin como descuento de un niño: "beca",
 * "20%", "60000" (valor fijo de la mensualidad) o "quitar". `undefined` si
 * no se entiende.
 */
export function leerDescuento(texto: string): DescuentoNino | null | undefined {
  const limpio = texto.trim().toLowerCase();

  if (limpio === 'quitar' || limpio === 'ninguno' || limpio === 'no') return null;
  if (limpio === 'beca') return { tipo: 'beca' };

  const porcentaje = /^(\d{1,2})\s*%$/.exec(limpio);

  if (porcentaje) {
    const valor = Number(porcentaje[1]);
    return valor >= 1 && valor <= 99 ? { tipo: 'porcentaje', valor } : undefined;
  }

  const valor = leerMonto(limpio);

  return valor === null ? undefined : { tipo: 'valor_fijo', valor };
}

/** Hasta cuántos días atrás se puede registrar un pago. */
export const DIAS_ATRAS_PAGO = 90;

/** Hasta cuántos días adelante puede vencer un cobro puntual. */
export const DIAS_ADELANTE_VENCIMIENTO = 365;

/**
 * Día en que pagó la familia: "hoy", "ayer", "3" (el 3 más reciente que no
 * sea futuro), "3/12" o "3/12/2026". `null` si no se entiende o si queda
 * fuera del rango que se acepta (futuro o más de `DIAS_ATRAS_PAGO` atrás).
 */
export function leerFechaPago(texto: string, hoy: string): string | null {
  const fecha = leerDia(texto, hoy, -1) ?? parsearFecha(texto, hoy);

  return fecha && fechaDePagoValida(fecha, hoy) ? fecha : null;
}

export function fechaDePagoValida(fecha: string, hoy: string): boolean {
  return fecha <= hoy && fecha >= sumarDias(hoy, -DIAS_ATRAS_PAGO);
}

/**
 * Hasta cuándo se paga un cobro puntual: "20" (el próximo 20, hoy incluido),
 * "20/12", "mañana". `null` si no se entiende, ya pasó o queda a más de
 * `DIAS_ADELANTE_VENCIMIENTO`.
 */
export function leerVencimiento(texto: string, hoy: string): string | null {
  let fecha = leerDia(texto, hoy, 1) ?? parsearFecha(texto, hoy);

  // Sin año, `parsearFecha` toma el más cercano: "10/07" escrito en
  // diciembre es julio pasado. Un vencimiento va hacia adelante.
  if (fecha && fecha < hoy && /^\d{1,2}\s*[-/.]\s*\d{1,2}$/.test(texto.trim())) {
    fecha = unAnioDespues(fecha);
  }

  return fecha && vencimientoValido(fecha, hoy) ? fecha : null;
}

/** Mismo día y mes del año siguiente (`null` para un 29 de febrero que no existe). */
function unAnioDespues(iso: string): string | null {
  const siguiente = `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`;
  const real = new Date(`${siguiente}T00:00:00Z`);

  return !Number.isNaN(real.getTime()) && real.toISOString().slice(0, 10) === siguiente
    ? siguiente
    : null;
}

export function vencimientoValido(fecha: string, hoy: string): boolean {
  return fecha >= hoy && fecha <= sumarDias(hoy, DIAS_ADELANTE_VENCIMIENTO);
}

/**
 * Un día suelto ("3") en el mes de hoy o, si no cabe, en el anterior
 * (`sentido` -1, para pagos) o el siguiente (+1, para vencimientos).
 */
function leerDia(texto: string, hoy: string, sentido: -1 | 1): string | null {
  const limpio = texto.trim();

  if (!/^\d{1,2}$/.test(limpio)) return null;

  const dia = Number(limpio);
  const hoyDia = Number(hoy.slice(8, 10));
  let anio = Number(hoy.slice(0, 4));
  let mes = Number(hoy.slice(5, 7));

  if (sentido < 0 ? dia > hoyDia : dia < hoyDia) {
    mes += sentido;
    if (mes === 0) [anio, mes] = [anio - 1, 12];
    if (mes === 13) [anio, mes] = [anio + 1, 1];
  }

  const iso = `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  const real = new Date(`${iso}T00:00:00Z`);

  return dia >= 1 && !Number.isNaN(real.getTime()) && real.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

export type TipoRecordatorio = 'pronto_pago' | 'vence' | 'atraso_3' | 'atraso_10' | 'atraso_30';

/**
 * Qué recordatorio le toca hoy a una cuenta pendiente. La tarea diaria lo
 * pide todos los días y guarda los enviados, así que cada tipo sale una vez:
 * - `pronto_pago`: en los dos días anteriores al fin del descuento, y ese día;
 * - `vence`: el día anterior al vencimiento y ese día (si ya no hay descuento);
 * - `atraso_3`, `atraso_10`, `atraso_30`: desde esos días de atraso.
 *
 * Una cuenta creada hoy no recibe recordatorio: el aviso de la cuenta nueva
 * ya trae el plazo.
 */
export function recordatorioDe(
  cuenta: { venceEn: string; prontoPagoHasta: string | null; creadaEn: string },
  estado: EstadoCalculado,
  hoy: string,
): TipoRecordatorio | null {
  if (estado.pagada || cuenta.creadaEn >= hoy) return null;

  const atraso = diasDeAtraso(cuenta.venceEn, hoy);

  if (atraso >= 30) return 'atraso_30';
  if (atraso >= 10) return 'atraso_10';
  if (atraso >= 3) return 'atraso_3';
  if (atraso > 0) return null;

  if (estado.enProntoPago && cuenta.prontoPagoHasta) {
    return hoy >= sumarDias(cuenta.prontoPagoHasta, -2) ? 'pronto_pago' : null;
  }

  return hoy >= sumarDias(cuenta.venceEn, -1) ? 'vence' : null;
}

/** "80.000", "$80,000", "80000" → 80000. `null` si no es un entero >= 0. */
export function leerMonto(texto: string): number | null {
  const limpio = texto
    .trim()
    .replace(/^\$\s*/, '')
    .replace(/[.,\s]/g, '');

  if (!/^\d{1,9}$/.test(limpio)) return null;

  return Number(limpio);
}
