import { describirFecha } from '../partidos/fechas';

/** Textos de la facturación de Yako a la academia: `/facturacion`, avisos y solo lectura. */

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const PESOS = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});

export const pesos = (valor: number): string => PESOS.format(valor).replace(/\s/g, ' ');

/** "sep 2027": cabe en un botón sin que Telegram lo corte. */
export const mesCorto = (anio: number, mes: number): string =>
  `${MESES[mes - 1].slice(0, 3)} ${anio}`;

export const nombreMes = (anio: number, mes: number): string => `${MESES[mes - 1]} de ${anio}`;

const ninos = (n: number): string => `${n} niño${n === 1 ? '' : 's'}`;

export interface PaqueteEscrito {
  academia: string;
  codigo: string;
  nombre: string;
  mensajes: number;
  precio: number;
}
const paquete = (p: PaqueteEscrito): string =>
  `el paquete ${p.nombre}, de ${new Intl.NumberFormat('es-CO').format(p.mensajes)} anuncios (${pesos(p.precio)})`;
const mayuscula = (t: string): string => `${t[0].toUpperCase()}${t.slice(1)}`;

export const textos = {
  accion: 'ver la facturación',
  preguntaAcademia: '¿De cuál academia?',

  estado: {
    gracia: (hasta: string | null) =>
      hasta
        ? `🎁 Período de gracia hasta el ${describirFecha(hasta)}: todavía no se cobra.`
        : '🎁 Período de gracia: todavía no se cobra.',
    al_dia: () => '✅ Al día.',
    vencida: () => '⚠️ Tienes una factura vencida.',
    solo_lectura: () =>
      '🔒 Cuenta en solo lectura por una factura sin pagar: puedes consultar todo, pero no cargar nada nuevo.',
    exenta: () => '⭐ Cuenta exenta: no se factura.',
    invitada: () => '🏆 Academia invitada por torneo: no se cobra Yako mientras sea invitada.',
  },

  resumen: (academia: string, estado: string, estimado: string, facturas: string) =>
    [
      `💳 Facturación de ${academia}`,
      '',
      estado,
      '',
      estimado,
      ...(facturas ? ['', facturas] : []),
    ].join('\n'),

  estimado: (
    anio: number,
    mes: number,
    cantidad: number,
    precio: number,
    cobrable: boolean,
    total?: number,
    tramos: readonly { cantidad: number; precio: number }[] = [],
    reparto: { ninos: number; total: number } = { ninos: 0, total: 0 },
  ) => {
    if (!cobrable) {
      return `📅 Este mes (${nombreMes(anio, mes)}): ${ninos(cantidad)} activos. No se factura.`;
    }
    const monto = total ?? cantidad * precio;
    const partes = [
      ...(reparto.ninos > 0
        ? [`${pesos(reparto.total)} de ${reparto.ninos} con cobro a la familia`]
        : []),
      ...tramos.map((t) => `${t.cantidad} × ${pesos(t.precio)}`),
    ];
    if (partes.length > 1) {
      return `📅 Este mes (${nombreMes(anio, mes)}): ${ninos(cantidad)} activos (${partes.join(' + ')} = ${pesos(monto)}), se factura el 1 del mes que viene.`;
    }
    if (monto !== cantidad * precio) {
      return `📅 Este mes (${nombreMes(anio, mes)}): ${ninos(cantidad)} activos · ${pesos(monto)}, se factura el 1 del mes que viene.`;
    }
    return `📅 Este mes (${nombreMes(anio, mes)}): ${ninos(cantidad)} activos × ${pesos(precio)} = ${pesos(monto)}, se factura el 1 del mes que viene.`;
  },

  lineaFactura: (anio: number, mes: number, total: number, estado: string, venceEn: string) =>
    `• ${nombreMes(anio, mes)}: ${pesos(total)} — ${
      estado === 'pagada'
        ? '✅ pagada'
        : estado === 'anulada'
          ? 'anulada'
          : `pendiente, vence el ${describirFecha(venceEn)}`
    }`,

  tituloFacturas: '🧾 Facturas',
  botonDetalle: (anio: number, mes: number) => `🧾 ${mesCorto(anio, mes)}`,
  botonListo: '👌 Listo',
  fin: '👌 Listo.',
  botonVolver: '◀ Volver',

  detalle: (
    anio: number,
    mes: number,
    filas: readonly { nombre: string; diasActivos: number }[],
    precio: number,
    total: number,
  ) =>
    [
      `🧾 Factura de ${nombreMes(anio, mes)}`,
      '',
      ...filas.map(
        (f) => `• ${f.nombre} — ${f.diasActivos} día${f.diasActivos === 1 ? '' : 's'} activo`,
      ),
      '',
      filas.length * precio === total
        ? `${ninos(filas.length)} × ${pesos(precio)} = ${pesos(total)}`
        : `${ninos(filas.length)} activos · Total: ${pesos(total)}`,
      'Se cobra todo niño que estuvo activo al menos un día del mes, una sola vez.',
    ].join('\n'),

  comoPagar: (instrucciones: string | null) =>
    instrucciones
      ? `💸 Cómo pagar:\n${instrucciones}`
      : '💸 Para pagar, escríbele al equipo de Yako: te pasamos los datos de transferencia.',

  // --- Paquetes de anuncios: lo que ve el equipo de Yako en su chat ---
  paquetePedido: (p: PaqueteEscrito) =>
    `🛒 ${p.academia} pidió ${paquete(p)}.\nCódigo: ${p.codigo}. Falta el pago.`,
  paqueteComprobante: (p: PaqueteEscrito) =>
    `🧾 Comprobante de ${p.academia}\n${mayuscula(paquete(p))}. Código: ${p.codigo}.\nRevisa que el dinero haya llegado y actívalo con /facturacion.`,
  paqueteCancelado: (p: PaqueteEscrito) =>
    `↩️ ${p.academia} canceló el pedido ${p.codigo} (${paquete(p)}) y ya había enviado un comprobante.`,
  paquetesPorActivar: (n: number) =>
    n === 0
      ? 'No hay paquetes de anuncios por activar.'
      : `Paquetes de anuncios por activar: ${n}. Escoge uno.`,
  botonPaquete: (p: PaqueteEscrito) => `${p.codigo} · ${p.academia}`,
  botonFacturacionPropia: 'Facturación de mi academia',
  confirmarPaquete: (p: PaqueteEscrito, comprobante: boolean) =>
    [
      `¿Activar ${paquete(p)} a ${p.academia}?`,
      `Código: ${p.codigo}`,
      comprobante ? 'Ya envió el comprobante.' : '⚠️ No ha enviado el comprobante.',
      '',
      'Los puede usar enseguida.',
    ].join('\n'),
  botonActivar: 'Sí, ya pagó: activar',
  paqueteActivado: (p: PaqueteEscrito) =>
    `✅ Listo: ${p.academia} ya tiene ${paquete(p)}. Le avisamos en Yako y por Telegram.`,
  paqueteYaNoEsta: 'Ese pedido ya no está pendiente: lo activaron o lo cancelaron.',

  // --- Solo lectura en el bot ---
  bloqueado: () =>
    '🔒 Tu academia está en solo lectura por una factura sin pagar. Puedes consultar estadísticas y partidos, pero no cargar nada nuevo. Un admin puede ver cómo pagar con /facturacion.',

  // --- Alerta interna para el equipo de Yako ---
  alertaCambiosRepetidos: (
    academia: string,
    ventanaDias: number,
    ninosAfectados: readonly { nombre: string; cambios: number }[],
  ) =>
    [
      `🚨 Revisión interna · ${academia}`,
      `${ninos(ninosAfectados.length)} con cambios de estado repetidos en los últimos ${ventanaDias} días:`,
      '',
      ...ninosAfectados.map((n) => `• ${n.nombre}: ${n.cambios} cambios`),
      '',
      'Revisar historial en `personas_cambios_estado`.',
    ].join('\n'),
};
