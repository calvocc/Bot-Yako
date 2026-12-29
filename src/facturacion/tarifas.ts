/**
 * Motor puro de tarifas de Yako para academias (sin base de datos).
 *
 * Dos modalidades (ver sección 6 de `docs/yako-saas-producto.md`):
 * 1) La academia absorbe el costo: tramos progresivos por volumen de niños
 *    activos (1–100: 100%, 101–250: 80%, 251+: 60% del valor base en `.env`),
 *    sin piso mínimo mensual.
 * 2) La academia traslada el cobro a los padres (`sumarValorYako` con valor
 *    libre `valorYakoFamilia`): reparto 60% Yako / 40% academia, con un mínimo
 *    al padre que garantiza al menos el valor base para Yako.
 */

export const PRECIO_BASE_POR_DEFECTO = 2500;
export const PORCENTAJE_REPARTO_POR_DEFECTO = 60;

export interface TramoTarifa {
  desde: number;
  hasta: number | null;
  precio: number;
}

export interface RepartoCobroFamilia {
  valorFamilia: number;
  parteYako: number;
  parteAcademia: number;
}

export interface CalculoFacturaAcademia {
  cantidadNinos: number;
  /** Precio unitario efectivo (o promedio redondeado en tramos). */
  precioUnitario: number;
  total: number;
  modalidad: 'especial' | 'reparto' | 'tramos';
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

/** Suma progresiva por tramos: los primeros 100 a tramo 1, 101–250 a tramo 2, 251+ a tramo 3. */
export function totalPorTramos(cantidadNinos: number, precioBase: number): number {
  if (cantidadNinos <= 0 || precioBase <= 0) return 0;
  const [t1, t2, t3] = tramosDeTarifa(precioBase);
  const en1 = Math.min(cantidadNinos, 100);
  const en2 = Math.min(Math.max(cantidadNinos - 100, 0), 150);
  const en3 = Math.max(cantidadNinos - 250, 0);
  return en1 * t1.precio + en2 * t2.precio + en3 * t3.precio;
}

/**
 * Calcula la factura mensual de una academia según su modalidad:
 * 1. `precioEspecial` (tarifa manual acordada en `cuentas_academia.precio_por_nino`).
 * 2. `sumarValorYako` con `valorYakoFamilia` configurado: 60% para Yako (mínimo `precioBase`).
 * 3. Estándar (academia absorbe): tramos progresivos sin piso mínimo.
 */
export function calcularFacturaAcademia(entrada: {
  cantidadNinos: number;
  precioBase: number;
  precioEspecial: number | null;
  sumarValorYako: boolean;
  valorYakoFamilia: number | null;
  porcentajeYako?: number;
}): CalculoFacturaAcademia {
  const {
    cantidadNinos,
    precioBase,
    precioEspecial,
    sumarValorYako,
    valorYakoFamilia,
    porcentajeYako = PORCENTAJE_REPARTO_POR_DEFECTO,
  } = entrada;

  if (precioEspecial !== null) {
    return {
      cantidadNinos,
      precioUnitario: precioEspecial,
      total: cantidadNinos * precioEspecial,
      modalidad: 'especial',
    };
  }

  if (sumarValorYako && valorYakoFamilia !== null && valorYakoFamilia > 0) {
    const { parteYako } = repartoCobroFamilia(valorYakoFamilia, porcentajeYako);
    const unitario = Math.max(precioBase, parteYako);
    return {
      cantidadNinos,
      precioUnitario: unitario,
      total: cantidadNinos * unitario,
      modalidad: 'reparto',
    };
  }

  const total = totalPorTramos(cantidadNinos, precioBase);
  return {
    cantidadNinos,
    precioUnitario: cantidadNinos > 0 ? Math.round(total / cantidadNinos) : precioBase,
    total,
    modalidad: 'tramos',
  };
}
