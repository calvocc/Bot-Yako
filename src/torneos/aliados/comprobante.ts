import { fechaLarga } from '../../cobros/documentos';
import type { DocumentoPdf } from '../../pdf/documento';
import { pesos } from '../../textos/facturacion';

/**
 * Comprobante de pago/abono de inscripción de un equipo a un campeonato
 * (`docs/plan-torneos-saas.md` §11 — Fase 4D), descrito como `DocumentoPdf`
 * puro para renderizar con `renderizarPdf`.
 */

const NOTA_LEGAL =
  'Documento generado por Yako con los pagos de inscripción que registró el organizador del campeonato. No es una factura electrónica.';

const MEDIO = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  wompi: 'Pago en línea (Wompi)',
  otro: 'Otro',
} as const;

export interface DatosComprobanteInscripcion {
  organizador: string;
  torneo: string;
  categoria: string;
  equipo: string;
  academia: string | null;
  numeroComprobante: string;
  monto: number;
  fecha: string;
  medio: keyof typeof MEDIO;
  referencia: string | null;
  valorInscripcion: number;
  totalPagado: number;
}

export function documentoComprobanteInscripcion(d: DatosComprobanteInscripcion): DocumentoPdf {
  const saldo = Math.max(0, d.valorInscripcion - d.totalPagado);
  const alDia = saldo === 0;

  return {
    encabezado: `Yako · ${d.organizador}`,
    titulo: `Comprobante inscripción ${d.numeroComprobante}`,
    subtitulo: `${d.torneo} · ${d.categoria} · ${d.equipo}`,
    portada: {
      marca: 'CAMPEONATOS',
      etiqueta: d.organizador.toUpperCase(),
      titulo: 'COMPROBANTE',
      linea: `${d.numeroComprobante} · ${fechaLarga(d.fecha)}`.toUpperCase(),
      destacado: { valor: pesos(d.monto), rotulo: 'ABONADO' },
    },
    bloques: [
      {
        tipo: 'tabla',
        titulo: 'Pago de inscripción',
        columnas: [
          { titulo: '', ancho: 1, alinear: 'left' as const },
          { titulo: '', ancho: 2, alinear: 'left' as const },
        ],
        filas: [
          ['Campeonato', d.torneo],
          ['Categoría', d.categoria],
          ['Equipo', d.equipo],
          ...(d.academia ? [['Academia', d.academia]] : []),
          ['Fecha del pago', fechaLarga(d.fecha)],
          ['Medio', MEDIO[d.medio]],
          ...(d.referencia ? [['Referencia', d.referencia]] : []),
          ['Monto abonado', pesos(d.monto)],
        ],
      },
      {
        tipo: 'tabla',
        titulo: 'Estado de la inscripción',
        columnas: [
          { titulo: '', ancho: 1, alinear: 'left' as const },
          { titulo: '', ancho: 2, alinear: 'left' as const },
        ],
        filas: [
          [
            'Valor de inscripción',
            d.valorInscripcion > 0 ? pesos(d.valorInscripcion) : 'Sin costo',
          ],
          ['Total pagado a la fecha', pesos(d.totalPagado)],
          ['Saldo pendiente', pesos(saldo)],
          ['Estado', alDia ? 'Inscripción al día' : 'Abono parcial'],
        ],
      },
      {
        tipo: 'nota',
        texto: NOTA_LEGAL,
      },
    ],
  };
}
