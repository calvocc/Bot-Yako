/**
 * Motor puro de tarifas de Yako para academias (sin base de datos).
 *
 * Dos modalidades (ver sección 6 de `docs/yako-saas-producto.md`):
 * 1) La academia absorbe el costo: tramos progresivos por volumen de niños
 *    activos (1–100: 100%, 101–250: 80%, 251+: 60% del valor base en `.env`),
 *    sin piso mínimo mensual.
 * 2) La academia traslada el cobro a los padres (`cuentas_cobro.valor_yako > 0`
 *    en el período): reparto 60% Yako / 40% academia sobre lo realmente cobrado
 *    (con mínimo `precioBase` para Yako), y los niños activos sin ese cobro en
 *    su mensualidad (ej. becados o altas tardías) se cobran por tramos.
 */

export const PRECIO_BASE_POR_DEFECTO = 2500;
export const PORCENTAJE_REPARTO_POR_DEFECTO = 60;
/** Tope razonable por niño al trasladar Yako a familias: evita desbordes de `integer` al facturar. */
export const VALOR_MAXIMO_YAKO_FAMILIA = 100_000;

export interface TramoTarifa {
  desde: number;
  hasta: number | null;
  precio: number;
}

export interface DesgloseTramo {
  desde: number;
  hasta: number | null;
  cantidad: number;
  precio: number;
  subtotal: number;
}

export interface RepartoCobroFamilia {
  valorFamilia: number;
  parteYako: number;
  parteAcademia: number;
}

export interface CalculoFacturaAcademia {
  cantidadNinos: number;
  /** Precio unitario efectivo (o promedio redondeado cuando hay varios tramos o reparto mixto). */
  precioUnitario: number;
  total: number;
  modalidad: 'especial' | 'reparto' | 'tramos';
  /** Desglose de niños cobrados por tramos progresivos (vacío en `especial` o si todos fueron reparto). */
  tramos: readonly DesgloseTramo[];
  /** Niños del período cuya mensualidad incluyó `valor_yako > 0` (facturados por reparto). */
  ninosEnReparto: number;
  /** Total correspondiente a los niños facturados por reparto. */
  totalReparto: number;
}

function redondearCentena(valor: number): number {
  return Math.round(valor / 100) * 100;
}

/** Los 3 tramos progresivos derivados del valor base en `.env`. */
export function tramosDeTarifa(
  precioBase: number,
): readonly [TramoTarifa, TramoTarifa, TramoTarifa] {
  const base = Math.max(0, Math.round(precioBase));
  return [
    { desde: 1, hasta: 100, precio: base },
    { desde: 101, hasta: 250, precio: redondearCentena(base * 0.8) },
    { desde: 251, hasta: null, precio: redondearCentena(base * 0.6) },
  ];
}

/**
 * Mínimo que la academia puede cobrar al padre para que el porcentaje de Yako
 * (60%) garantice al menos `precioBase` por niño. Redondeado a centena hacia
 * arriba: con $2.500 y 60% → $4.200 ($2.520 Yako / $1.680 academia).
 */
export function minimoCobroFamilia(
  precioBase: number,
  porcentajeYako: number = PORCENTAJE_REPARTO_POR_DEFECTO,
): number {
  if (precioBase <= 0 || porcentajeYako <= 0) return 0;
  const exacto = precioBase / (porcentajeYako / 100);
  return Math.ceil(exacto / 100) * 100;
}

/** Cómo se reparte el valor cobrado al padre entre Yako y la academia. */
export function repartoCobroFamilia(
  valorFamilia: number,
  porcentajeYako: number = PORCENTAJE_REPARTO_POR_DEFECTO,
): RepartoCobroFamilia {
  const limpio = Math.max(0, Math.round(valorFamilia));
  const parteYako = Math.round((limpio * porcentajeYako) / 100);
  return {
    valorFamilia: limpio,
    parteYako,
    parteAcademia: Math.max(0, limpio - parteYako),
  };
}

/** Desglose progresivo por tramos: solo devuelve los tramos con al menos 1 niño. */
export function desglosePorTramos(cantidadNinos: number, precioBase: number): DesgloseTramo[] {
  if (cantidadNinos <= 0 || precioBase <= 0) return [];
  const [t1, t2, t3] = tramosDeTarifa(precioBase);
  const cantidades = [
    Math.min(cantidadNinos, 100),
    Math.min(Math.max(cantidadNinos - 100, 0), 150),
    Math.max(cantidadNinos - 250, 0),
  ];
  const tramos = [t1, t2, t3];
  const resultado: DesgloseTramo[] = [];
  for (let i = 0; i < tramos.length; i++) {
    const cantidad = cantidades[i];
    if (cantidad > 0) {
      resultado.push({
        desde: tramos[i].desde,
        hasta: tramos[i].hasta,
        cantidad,
        precio: tramos[i].precio,
        subtotal: cantidad * tramos[i].precio,
      });
    }
  }
  return resultado;
}

/** Suma progresiva por tramos: los primeros 100 a tramo 1, 101–250 a tramo 2, 251+ a tramo 3. */
export function totalPorTramos(cantidadNinos: number, precioBase: number): number {
  return desglosePorTramos(cantidadNinos, precioBase).reduce((acc, t) => acc + t.subtotal, 0);
}

/**
 * Calcula la factura mensual de una academia según su modalidad:
 * 1. `precioEspecial` (tarifa manual acordada en `cuentas_academia.precio_por_nino`).
 * 2. `cobrosFamiliaPeriodo`: montos `valor_yako > 0` realmente emitidos en `cuentas_cobro`
 *    del período (sin anuladas). Cada niño con cobro se liquida al `porcentajeYako`%
 *    (mínimo `precioBase`); los niños activos restantes sin ese cobro (ej. becados)
 *    se cobran por tramos progresivos.
 * 3. Estándar (academia absorbe): tramos progresivos sin piso mínimo.
 */
export function calcularFacturaAcademia(entrada: {
  cantidadNinos: number;
  precioBase: number;
  precioEspecial: number | null;
  cobrosFamiliaPeriodo?: readonly number[];
  porcentajeYako?: number;
}): CalculoFacturaAcademia {
  const {
    cantidadNinos,
    precioBase,
    precioEspecial,
    cobrosFamiliaPeriodo = [],
    porcentajeYako = PORCENTAJE_REPARTO_POR_DEFECTO,
  } = entrada;

  if (precioEspecial !== null) {
    return {
      cantidadNinos,
      precioUnitario: precioEspecial,
      total: cantidadNinos * precioEspecial,
      modalidad: 'especial',
      tramos: [],
      ninosEnReparto: 0,
      totalReparto: 0,
    };
  }

  const cobrosValidos = cobrosFamiliaPeriodo.filter((v) => v > 0);
  if (cobrosValidos.length > 0 && cantidadNinos > 0) {
    const tomados = cobrosValidos.slice(0, cantidadNinos);
    const totalReparto = tomados.reduce((acc, valorFamilia) => {
      const { parteYako } = repartoCobroFamilia(valorFamilia, porcentajeYako);
      return acc + Math.max(precioBase, parteYako);
    }, 0);
    const ninosSinCobroYako = Math.max(0, cantidadNinos - tomados.length);
    const tramos = desglosePorTramos(ninosSinCobroYako, precioBase);
    const totalTramos = tramos.reduce((acc, t) => acc + t.subtotal, 0);
    const total = totalReparto + totalTramos;

    return {
      cantidadNinos,
      precioUnitario: Math.round(total / cantidadNinos),
      total,
      modalidad: 'reparto',
      tramos,
      ninosEnReparto: tomados.length,
      totalReparto,
    };
  }

  const tramos = desglosePorTramos(cantidadNinos, precioBase);
  const total = tramos.reduce((acc, t) => acc + t.subtotal, 0);
  return {
    cantidadNinos,
    precioUnitario: cantidadNinos > 0 ? Math.round(total / cantidadNinos) : precioBase,
    total,
    modalidad: 'tramos',
    tramos,
    ninosEnReparto: 0,
    totalReparto: 0,
  };
}
