import { nombreMes } from '../textos/facturacion';

export type ModalidadPagoPersonal = 'fijo' | 'por_actividad' | 'mixto';
export type PeriodicidadPagoPersonal = 'mensual' | 'quincenal';
export type EstadoLiquidacionPersonal = 'borrador' | 'aprobada' | 'parcial' | 'pagada' | 'anulada';
export type MedioPagoPersonal = 'efectivo' | 'transferencia' | 'nequi' | 'daviplata' | 'otro';
export type TipoAjusteLiquidacion = 'bono' | 'descuento';
/** 0 = mes completo, 1 = 1.ª quincena (1–15), 2 = 2.ª quincena (16–fin de mes). */
export type PeriodoLiquidacion = 0 | 1 | 2;

export interface RangoPeriodoPago {
  anio: number;
  mes: number;
  periodo: PeriodoLiquidacion;
  fechaInicio: string;
  fechaFin: string;
  etiqueta: string;
}

export interface AjusteCalculo {
  tipo: TipoAjusteLiquidacion;
  valor: number;
}

export interface EntradaCalculoLiquidacion {
  modalidad: ModalidadPagoPersonal;
  valorFijo: number;
  valorEntrenamiento: number;
  valorPartido: number;
  entrenamientos: number;
  partidos: number;
  ajustes: readonly AjusteCalculo[];
}

export interface TotalesLiquidacion {
  subtotalFijo: number;
  subtotalActividad: number;
  totalBonos: number;
  totalDescuentos: number;
  totalNeto: number;
}

export interface ValidacionEsquema {
  ok: true;
}

export interface ErrorValidacionEsquema {
  ok: false;
  motivo: string;
}

function dos(n: number): string {
  return String(n).padStart(2, '0');
}

/** Último día calendario del mes (maneja años bisiestos). */
export function ultimoDiaDelMes(anio: number, mes: number): number {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

/** Calcula fecha inicio, fecha fin y etiqueta legible del periodo de pago. */
export function rangoPeriodoPago(
  anio: number,
  mes: number,
  periodo: PeriodoLiquidacion,
): RangoPeriodoPago {
  const ultimoDia = ultimoDiaDelMes(anio, mes);
  const mesTexto = nombreMes(anio, mes);
  const mesCapitalizado = mesTexto.charAt(0).toUpperCase() + mesTexto.slice(1);

  if (periodo === 1) {
    return {
      anio,
      mes,
      periodo,
      fechaInicio: `${anio}-${dos(mes)}-01`,
      fechaFin: `${anio}-${dos(mes)}-15`,
      etiqueta: `${mesCapitalizado} · 1.ª quincena`,
    };
  }

  if (periodo === 2) {
    return {
      anio,
      mes,
      periodo,
      fechaInicio: `${anio}-${dos(mes)}-16`,
      fechaFin: `${anio}-${dos(mes)}-${dos(ultimoDia)}`,
      etiqueta: `${mesCapitalizado} · 2.ª quincena`,
    };
  }

  return {
    anio,
    mes,
    periodo: 0,
    fechaInicio: `${anio}-${dos(mes)}-01`,
    fechaFin: `${anio}-${dos(mes)}-${dos(ultimoDia)}`,
    etiqueta: mesCapitalizado,
  };
}

/** Valida coherencia entre modalidad y tarifas configuradas para un entrenador/staff. */
export function validarEsquemaPago(entrada: {
  modalidad: ModalidadPagoPersonal;
  valorFijo: number;
  valorEntrenamiento: number;
  valorPartido: number;
  activo: boolean;
}): ValidacionEsquema | ErrorValidacionEsquema {
  if (
    !Number.isInteger(entrada.valorFijo) ||
    !Number.isInteger(entrada.valorEntrenamiento) ||
    !Number.isInteger(entrada.valorPartido) ||
    entrada.valorFijo < 0 ||
    entrada.valorEntrenamiento < 0 ||
    entrada.valorPartido < 0
  ) {
    return { ok: false, motivo: 'Los valores deben ser montos enteros en pesos (≥ 0)' };
  }

  if (!entrada.activo) return { ok: true };

  if (entrada.modalidad === 'fijo' && entrada.valorFijo <= 0) {
    return { ok: false, motivo: 'En modalidad fija debes indicar un valor fijo mayor a 0' };
  }

  if (
    entrada.modalidad === 'por_actividad' &&
    entrada.valorEntrenamiento <= 0 &&
    entrada.valorPartido <= 0
  ) {
    return {
      ok: false,
      motivo: 'En modalidad por actividad debes indicar valor por entrenamiento o por partido',
    };
  }

  if (entrada.modalidad === 'mixto') {
    if (entrada.valorFijo <= 0) {
      return { ok: false, motivo: 'En modalidad mixta debes indicar una base fija mayor a 0' };
    }
    if (entrada.valorEntrenamiento <= 0 && entrada.valorPartido <= 0) {
      return {
        ok: false,
        motivo: 'En modalidad mixta debes indicar además valor por entrenamiento o por partido',
      };
    }
  }

  return { ok: true };
}

/** Calcula subtotales, bonos, descuentos y neto a pagar en pesos COP (piso en 0). */
export function calcularTotalesLiquidacion(entrada: EntradaCalculoLiquidacion): TotalesLiquidacion {
  const entrenamientos = Math.max(0, Math.trunc(entrada.entrenamientos));
  const partidos = Math.max(0, Math.trunc(entrada.partidos));

  const subtotalFijo =
    entrada.modalidad === 'fijo' || entrada.modalidad === 'mixto'
      ? Math.max(0, Math.trunc(entrada.valorFijo))
      : 0;

  const subtotalActividad =
    entrada.modalidad === 'por_actividad' || entrada.modalidad === 'mixto'
      ? entrenamientos * Math.max(0, Math.trunc(entrada.valorEntrenamiento)) +
        partidos * Math.max(0, Math.trunc(entrada.valorPartido))
      : 0;

  let totalBonos = 0;
  let totalDescuentos = 0;
  for (const aj of entrada.ajustes) {
    const val = Math.max(0, Math.trunc(aj.valor));
    if (aj.tipo === 'bono') totalBonos += val;
    else totalDescuentos += val;
  }

  const totalNeto = Math.max(0, subtotalFijo + subtotalActividad + totalBonos - totalDescuentos);

  return {
    subtotalFijo,
    subtotalActividad,
    totalBonos,
    totalDescuentos,
    totalNeto,
  };
}

/** Determina el estado resultante de una liquidación aprobada según lo pagado acumulado. */
export function calcularEstadoTrasPagos(
  totalNeto: number,
  totalPagado: number,
): Extract<EstadoLiquidacionPersonal, 'aprobada' | 'parcial' | 'pagada'> {
  if (totalNeto <= 0 || totalPagado >= totalNeto) return 'pagada';
  if (totalPagado > 0) return 'parcial';
  return 'aprobada';
}

/** Formato legible del comprobante de egreso (`EGR-0001`). */
export function formatoComprobanteEgreso(numero: number): string {
  return `EGR-${String(numero).padStart(4, '0')}`;
}
