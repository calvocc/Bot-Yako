import { fechaLarga } from '../cobros/documentos';
import type { DocumentoPdf } from '../pdf/documento';
import { pesos } from '../textos/facturacion';
import {
  formatoComprobanteEgreso,
  type MedioPagoPersonal,
  type ModalidadPagoPersonal,
  type TipoAjusteLiquidacion,
} from './calculo-pagos';

const NOTA_LEGAL =
  'Comprobante interno de pago a personal generado por Yako con los datos registrados por la academia. No constituye documento soporte electrónico DIAN.';

const MEDIO_TEXTO: Record<MedioPagoPersonal, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia bancaria',
  nequi: 'Nequi',
  daviplata: 'Daviplata',
  otro: 'Otro medio',
};

const MODALIDAD_TEXTO: Record<ModalidadPagoPersonal, string> = {
  fijo: 'Honorario fijo',
  por_actividad: 'Por actividad',
  mixto: 'Mixto (base + actividad)',
};

export interface DatosComprobantePagoPersonal {
  academia: string;
  numero: number;
  fechaPago: string;
  montoPago: number;
  medio: MedioPagoPersonal;
  referencia: string | null;
  nota: string | null;
  beneficiario: {
    nombre: string;
    cargo: string | null;
  };
  liquidacion: {
    etiquetaPeriodo: string;
    fechaInicio: string;
    fechaFin: string;
    modalidad: ModalidadPagoPersonal;
    valorFijo: number;
    valorEntrenamiento: number;
    valorPartido: number;
    entrenamientosLiquidados: number;
    partidosLiquidados: number;
    subtotalFijo: number;
    subtotalActividad: number;
    totalBonos: number;
    totalDescuentos: number;
    totalNeto: number;
    pagadoAcumulado: number;
    ajustes: readonly { tipo: TipoAjusteLiquidacion; concepto: string; valor: number }[];
  };
}

export function documentoComprobantePagoPersonal(d: DatosComprobantePagoPersonal): DocumentoPdf {
  const codigo = formatoComprobanteEgreso(d.numero);
  const saldoRestante = Math.max(0, d.liquidacion.totalNeto - d.liquidacion.pagadoAcumulado);
  const estadoTexto = saldoRestante === 0 ? 'Pagada completa' : 'Abono parcial';

  const filasDesglose: string[][] = [];
  if (d.liquidacion.subtotalFijo > 0) {
    filasDesglose.push(['Base fija del periodo', pesos(d.liquidacion.subtotalFijo)]);
  }
  if (d.liquidacion.entrenamientosLiquidados > 0 && d.liquidacion.valorEntrenamiento > 0) {
    filasDesglose.push([
      `Entrenamientos (${d.liquidacion.entrenamientosLiquidados} × ${pesos(d.liquidacion.valorEntrenamiento)})`,
      pesos(d.liquidacion.entrenamientosLiquidados * d.liquidacion.valorEntrenamiento),
    ]);
  }
  if (d.liquidacion.partidosLiquidados > 0 && d.liquidacion.valorPartido > 0) {
    filasDesglose.push([
      `Partidos dirigidos (${d.liquidacion.partidosLiquidados} × ${pesos(d.liquidacion.valorPartido)})`,
      pesos(d.liquidacion.partidosLiquidados * d.liquidacion.valorPartido),
    ]);
  }
  for (const ajuste of d.liquidacion.ajustes) {
    const signo = ajuste.tipo === 'bono' ? '+' : '−';
    const prefijo = ajuste.tipo === 'bono' ? 'Bono' : 'Descuento';
    filasDesglose.push([`${prefijo}: ${ajuste.concepto}`, `${signo} ${pesos(ajuste.valor)}`]);
  }
  filasDesglose.push(['Total neto liquidado', pesos(d.liquidacion.totalNeto)]);

  const filasDesembolso: string[][] = [
    ['Comprobante', codigo],
    ['Beneficiario', d.beneficiario.nombre],
    ...(d.beneficiario.cargo ? [['Cargo', d.beneficiario.cargo]] : []),
    [
      'Periodo',
      `${d.liquidacion.etiquetaPeriodo} (${d.liquidacion.fechaInicio} a ${d.liquidacion.fechaFin})`,
    ],
    ['Modalidad', MODALIDAD_TEXTO[d.liquidacion.modalidad]],
    ['Fecha de pago', fechaLarga(d.fechaPago)],
    ['Medio de pago', MEDIO_TEXTO[d.medio]],
    ...(d.referencia ? [['Referencia', d.referencia]] : []),
    ...(d.nota ? [['Nota', d.nota]] : []),
    ['Monto de este pago', pesos(d.montoPago)],
    ['Pagado acumulado', pesos(d.liquidacion.pagadoAcumulado)],
    ['Saldo pendiente', pesos(saldoRestante)],
    ['Estado de la liquidación', estadoTexto],
  ];

  return {
    encabezado: `Yako · ${d.academia}`,
    titulo: `Comprobante ${codigo}`,
    subtitulo: `${d.beneficiario.nombre} · ${d.liquidacion.etiquetaPeriodo}`,
    portada: {
      marca: 'PAGOS PERSONAL',
      etiqueta: d.academia.toUpperCase(),
      titulo: 'COMPROBANTE DE PAGO',
      linea: `${codigo} · ${fechaLarga(d.fechaPago)}`.toUpperCase(),
      destacado: { valor: pesos(d.montoPago), rotulo: 'DESEMBOLSADO' },
    },
    bloques: [
      {
        tipo: 'tabla',
        titulo: 'Detalle del pago',
        columnas: [
          { titulo: 'Campo', ancho: 1, alinear: 'left' as const },
          { titulo: 'Detalle', ancho: 2, alinear: 'right' as const },
        ],
        filas: filasDesembolso,
      },
      {
        tipo: 'tabla',
        titulo: 'Desglose de la liquidación',
        columnas: [
          { titulo: 'Concepto', ancho: 2, alinear: 'left' as const },
          { titulo: 'Valor', ancho: 1, alinear: 'right' as const },
        ],
        filas: filasDesglose,
      },
      { tipo: 'nota', texto: NOTA_LEGAL },
    ],
  };
}
