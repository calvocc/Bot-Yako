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

  estimado: (anio: number, mes: number, cantidad: number, precio: number, cobrable: boolean) =>
    cobrable
      ? `📅 Este mes (${nombreMes(anio, mes)}): ${ninos(cantidad)} activos × ${pesos(precio)} = ${pesos(cantidad * precio)}, se factura el 1 del mes que viene.`
      : `📅 Este mes (${nombreMes(anio, mes)}): ${ninos(cantidad)} activos. No se factura.`,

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
      `${ninos(filas.length)} × ${pesos(precio)} = ${pesos(total)}`,
      'Se cobra todo niño que estuvo activo al menos un día del mes, una sola vez.',
    ].join('\n'),

  comoPagar: (instrucciones: string | null) =>
    instrucciones
      ? `💸 Cómo pagar:\n${instrucciones}`
      : '💸 Para pagar, escríbele al equipo de Yako: te pasamos los datos de transferencia.',

  // --- Avisos a los admins ---
  facturaGenerada: (
    academia: string,
    anio: number,
    mes: number,
    cantidad: number,
    total: number,
    venceEn: string,
  ) =>
    `🧾 Factura de ${nombreMes(anio, mes)} para ${academia}: ${ninos(cantidad)} activos, ${pesos(total)}. Vence el ${describirFecha(venceEn)}. Mira el detalle con /facturacion.`,
  recordatorio: (academia: string, total: number, venceEn: string, dias: number) =>
    dias === 0
      ? `⏰ Hoy vence la factura de ${academia} (${pesos(total)}). Detalle en /facturacion.`
      : `⏰ La factura de ${academia} (${pesos(total)}) vence en ${dias} días, el ${describirFecha(venceEn)}. Detalle en /facturacion.`,
  pasoASoloLectura: (academia: string) =>
    `🔒 ${academia} quedó en solo lectura por una factura sin pagar. Pueden consultar todo, pero no cargar partidos ni asistencias hasta pagar. Nada se borra. Detalle en /facturacion.`,
  pagoRegistrado: (academia: string, anio: number, mes: number, total: number) =>
    `✅ Recibimos el pago de ${pesos(total)} de ${academia} por ${nombreMes(anio, mes)}. ¡Gracias!`,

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
