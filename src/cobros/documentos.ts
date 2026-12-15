import type { DocumentoPdf } from '../pdf/documento';
import { nombreCuenta, type CuentaNombrada } from '../textos/cobros';
import { nombreMes, pesos } from '../textos/facturacion';
import type { EstadoCalculado, Modalidad } from './calculo';

/**
 * Comprobante de pago y paz y salvo de los cobros a las familias, descritos
 * como `DocumentoPdf` (sin base de datos, para probarlos sueltos). Los dibuja
 * `renderizarPdf`, igual que los PDF de estadísticas.
 */

const NOTA_LEGAL =
  'Documento generado por Yako con los pagos que registró la academia. No es una factura electrónica.';

const MEDIO = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  wompi: 'Pago en línea (Wompi)',
  otro: 'Otro',
} as const;

const MODALIDAD: Record<Modalidad, string> = {
  pronto_pago: 'con pronto pago',
  en_fecha: 'en fecha',
  tardio: 'después del vencimiento',
};

/** "15 de diciembre de 2026". */
export function fechaLarga(iso: string): string {
  const [anio, mes, dia] = iso.split('-').map(Number);

  return `${dia} de ${nombreMes(anio, mes)}`;
}

/** "Nº 0012". */
export function numeroComprobante(numero: number): string {
  return `Nº ${String(numero).padStart(4, '0')}`;
}

export interface DatosComprobante {
  academia: string;
  nino: string;
  numero: number;
  monto: number;
  fecha: string;
  medio: keyof typeof MEDIO;
  referencia: string | null;
  cuenta: CuentaNombrada & {
    valor: number;
    valorYako: number;
    venceEn: string;
    prontoPagoHasta: string | null;
  };
  /** Cómo quedó la cuenta con este pago (y los anteriores). */
  estado: EstadoCalculado;
}

export function documentoComprobante(d: DatosComprobante): DocumentoPdf {
  const valor =
    d.cuenta.valorYako > 0
      ? `${pesos(d.cuenta.valor)} (mensualidad ${pesos(d.cuenta.valor - d.cuenta.valorYako)} + plataforma Yako ${pesos(d.cuenta.valorYako)})`
      : pesos(d.cuenta.valor);
  const quedo = d.estado.pagada
    ? [
        ['Estado', `Pagado ${MODALIDAD[d.estado.modalidad]}`],
        ...(d.estado.descuentoAplicado > 0
          ? [['Descuento por pronto pago', pesos(d.estado.descuentoAplicado)]]
          : []),
        ['Total pagado', pesos(d.estado.pagado)],
      ]
    : [
        ['Pagado hasta este pago', pesos(d.estado.pagado)],
        // El saldo pleno siempre; el del descuento aparte y con su fecha
        // límite, para que la resta cuadre a la vista y nadie pague de menos
        // después del plazo.
        ['Saldo', pesos(d.cuenta.valor - d.estado.pagado)],
        ...(d.estado.enProntoPago && d.cuenta.prontoPagoHasta
          ? [
              [
                `Saldo con pronto pago (hasta el ${fechaLarga(d.cuenta.prontoPagoHasta)})`,
                pesos(d.estado.saldo),
              ],
            ]
          : []),
      ];

  return {
    encabezado: `Yako · ${d.academia}`,
    titulo: `Comprobante ${numeroComprobante(d.numero)}`,
    subtitulo: `${d.nino} · ${nombreCuenta(d.cuenta)}`,
    portada: {
      marca: 'COBROS',
      etiqueta: d.academia.toUpperCase(),
      titulo: 'COMPROBANTE',
      linea: `${numeroComprobante(d.numero)} · ${fechaLarga(d.fecha)}`.toUpperCase(),
      destacado: { valor: pesos(d.monto), rotulo: 'PAGADO' },
    },
    bloques: [
      {
        tipo: 'tabla',
        titulo: 'Pago',
        columnas: [
          { titulo: '', ancho: 1, alinear: 'left' as const },
          { titulo: '', ancho: 2, alinear: 'left' as const },
        ],
        filas: [
          ['Niño', d.nino],
          ['Concepto', nombreCuenta(d.cuenta)],
          ['Fecha del pago', fechaLarga(d.fecha)],
          ['Medio', MEDIO[d.medio]],
          ...(d.referencia ? [['Referencia', d.referencia]] : []),
          ['Monto', pesos(d.monto)],
        ],
      },
      {
        tipo: 'tabla',
        titulo: 'Cuenta',
        columnas: [
          { titulo: '', ancho: 1, alinear: 'left' as const },
          { titulo: '', ancho: 2, alinear: 'left' as const },
        ],
        filas: [['Valor', valor], ['Vence', fechaLarga(d.cuenta.venceEn)], ...quedo],
      },
      { tipo: 'nota', texto: NOTA_LEGAL },
    ],
  };
}

export interface CuentaVigente extends CuentaNombrada {
  /** Lo que falta para el valor completo, sin el descuento por pronto pago. */
  saldo: number;
  venceEn: string;
  vencida: boolean;
}

/**
 * ¿Se puede dar paz y salvo? Sí, si no hay nada vencido: lo que todavía no
 * vence se menciona en el documento, pero no lo impide.
 */
export function puedePazYSalvo(pendientes: readonly { vencida: boolean }[]): boolean {
  return pendientes.every((c) => !c.vencida);
}

export interface DatosPazYSalvo {
  academia: string;
  nino: string;
  hoy: string;
  /** Las pendientes que todavía no vencen. */
  porVencer: CuentaVigente[];
  /** Las últimas cuentas pagadas, la más reciente primero. */
  pagadas: (CuentaNombrada & { pagado: number; pagadaEn: string })[];
}

export function documentoPazYSalvo(d: DatosPazYSalvo): DocumentoPdf {
  return {
    encabezado: `Yako · ${d.academia}`,
    titulo: 'Paz y salvo',
    subtitulo: `${d.nino} · ${fechaLarga(d.hoy)}`,
    portada: {
      marca: 'COBROS',
      etiqueta: d.academia.toUpperCase(),
      titulo: 'PAZ Y SALVO',
      linea: `${d.nino} · ${fechaLarga(d.hoy)}`.toUpperCase(),
    },
    bloques: [
      {
        tipo: 'parrafo',
        texto: `Según los pagos registrados por ${d.academia}, ${d.nino} no tiene cobros vencidos al ${fechaLarga(d.hoy)}.`,
      },
      ...(d.porVencer.length > 0
        ? [
            {
              tipo: 'tabla' as const,
              titulo: 'Por vencer (todavía en plazo)',
              columnas: [
                { titulo: 'Concepto', ancho: 2 },
                { titulo: 'Saldo', alinear: 'right' as const },
                { titulo: 'Vence', alinear: 'right' as const },
              ],
              filas: d.porVencer.map((c) => [
                nombreCuenta(c),
                pesos(c.saldo),
                fechaLarga(c.venceEn),
              ]),
            },
          ]
        : []),
      ...(d.pagadas.length > 0
        ? [
            {
              tipo: 'tabla' as const,
              titulo: 'Últimos pagos',
              columnas: [
                { titulo: 'Concepto', ancho: 2 },
                { titulo: 'Pagado', alinear: 'right' as const },
                { titulo: 'Fecha', alinear: 'right' as const },
              ],
              filas: d.pagadas.map((c) => [
                nombreCuenta(c),
                pesos(c.pagado),
                fechaLarga(c.pagadaEn),
              ]),
            },
          ]
        : []),
      { tipo: 'nota', texto: `Válido para la fecha de emisión. ${NOTA_LEGAL}` },
    ],
  };
}
