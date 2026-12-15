import { conArticulo, type DescuentoNino, type EstadoCalculado } from '../cobros/calculo';
import type { Periodo } from '../facturacion/periodos';
import { describirFecha } from '../partidos/fechas';
import { mesCorto, nombreMes, pesos } from './facturacion';

/** Textos de los cobros a las familias: `/cobros`, `/cartera`, `/mispagos` y avisos. */

const mes = (p: Periodo) => nombreMes(p.anio, p.mes);

/** "el 5 mar", o "hoy" / "mañana" sin artículo. */
const fecha = (iso: string) => conArticulo(describirFecha(iso));

const descripcionDescuento = (d: DescuentoNino | null): string => {
  if (!d) return 'sin descuento';
  if (d.tipo === 'beca') return 'beca completa';
  if (d.tipo === 'porcentaje') return `${d.valor}% de descuento`;
  return `paga ${pesos(d.valor)}`;
};

const MODALIDAD = {
  pronto_pago: 'con pronto pago',
  en_fecha: 'en fecha',
  tardio: 'después del vencimiento',
} as const;

export const textos = {
  accion: 'manejar los cobros',
  accionCartera: 'ver la cartera',
  preguntaAcademia: '¿De cuál academia?',
  fin: '👌 Listo.',
  botonListo: '👌 Listo',
  botonVolver: '◀ Volver',
  botonAnteriores: '◀ Anteriores',
  botonSiguientes: 'Siguientes ▶',

  // --- /cobros: menú ---
  menu: (
    academia: string,
    c: {
      valorMensualidad: number | null;
      diaVencimiento: number;
      prontoPago: { porcentaje: number; hastaDia: number } | null;
      instruccionesPago: string | null;
      cobrosDesde: string | null;
    },
    aviso: string,
  ) =>
    [
      ...(aviso ? [aviso, ''] : []),
      `💵 Cobros de ${academia}`,
      '',
      c.cobrosDesde
        ? `▶️ Activos: las mensualidades salen el día 1 de cada mes (desde ${fecha(c.cobrosDesde)}).`
        : '⏸️ Apagados: no sale ninguna mensualidad.',
      `• Mensualidad general: ${c.valorMensualidad ? pesos(c.valorMensualidad) : 'sin definir'}`,
      `• Vence el día ${c.diaVencimiento} de cada mes`,
      `• Pronto pago: ${
        c.prontoPago
          ? `${c.prontoPago.porcentaje}% pagando hasta el día ${c.prontoPago.hastaDia}`
          : 'no se usa'
      }`,
      `• Cómo pagar: ${c.instruccionesPago ?? 'sin definir'}`,
    ].join('\n'),

  botonPago: '💵 Registrar pago',
  botonValor: '💲 Mensualidad general',
  botonVencimiento: '📅 Vencimiento',
  botonProntoPago: '🏷️ Pronto pago',
  botonEquipos: '🏟️ Valor por equipo',
  botonDescuentos: '🎓 Becas y descuentos',
  botonInstrucciones: '📝 Cómo pagar',
  botonActivar: '▶️ Activar cobros',
  botonPausar: '⏸️ Pausar cobros',

  // --- /cobros: configurar ---
  preguntaValor: '¿Cuánto vale la mensualidad general? Escribe el valor, por ejemplo: 80000',
  preguntaVencimiento: '¿Hasta qué día del mes se paga la mensualidad? Escribe un día del 1 al 28.',
  preguntaProntoPago:
    'Escribe el descuento y hasta qué día aplica, por ejemplo "10% 5" (10% pagando del 1 al 5). Escribe "no" para no usar descuento.',
  preguntaInstrucciones:
    'Escribe cómo pagan las familias (cuenta para transferir, Nequi, a quién entregar el efectivo). Escribe "borrar" para quitarlo.',
  preguntaValorEquipo: (equipo: string) =>
    `¿Cuánto vale la mensualidad de ${equipo}? Escribe el valor, o "general" para usar la mensualidad general.`,
  preguntaDescuento: (nino: string, actual: DescuentoNino | null) =>
    `${nino} tiene ${descripcionDescuento(actual)}. Escribe "beca", un porcentaje ("20%"), lo que paga al mes ("60000") o "quitar".`,
  noEntendido: 'No lo entendí. Inténtalo de nuevo o toca Volver.',

  guardado: '✅ Guardado. Aplica a las mensualidades que salgan desde ahora.',
  invalido: {
    dia: '⚠️ El día tiene que estar entre 1 y 28.',
    porcentaje: '⚠️ El descuento tiene que estar entre 1% y 50%.',
    pronto_despues_de_vencer:
      '⚠️ El pronto pago tiene que terminar el día del vencimiento o antes.',
    valor: '⚠️ La mensualidad tiene que ser mayor que cero.',
  },
  activado: (desde: string, generadas: number) =>
    generadas > 0
      ? `▶️ Cobros activos. Ya salió la mensualidad de este mes para ${generadas} niño${generadas === 1 ? '' : 's'}, y les llegó un aviso a los papás vinculados.`
      : `▶️ Cobros activos. La primera mensualidad sale ${fecha(desde)} para cada niño activo, y les llega un aviso a los papás vinculados.`,
  yaActivo: (desde: string) => `Los cobros ya estaban activos desde ${fecha(desde)}.`,
  sinValor: '⚠️ Primero define la mensualidad general o la de algún equipo.',
  pausado: '⏸️ Cobros pausados: no salen más mensualidades. Las que ya salieron siguen pendientes.',

  // --- /cobros: equipos y descuentos ---
  preguntaEquipo: 'Elige el equipo:',
  botonEquipo: (nombre: string, valor: number | null) =>
    `${nombre}: ${valor === null ? 'general' : pesos(valor)}`,
  valorEquipoGuardado: '✅ Valor del equipo guardado. Un niño en dos equipos paga el más alto.',
  preguntaNino: 'Elige el niño:',
  botonNinoDescuento: (nombre: string, d: DescuentoNino | null) =>
    d ? `${nombre} · ${descripcionDescuento(d)}` : nombre,
  descuentoGuardado: (nino: string, d: DescuentoNino | null) =>
    `✅ ${nino}: ${descripcionDescuento(d)}. Aplica desde la próxima mensualidad.`,
  sinNinos: 'No hay niños activos en la academia.',

  // --- /cobros: registrar pago ---
  sinDeudas: '✅ Nadie debe nada en este momento.',
  preguntaNinoPago: '¿De qué niño es el pago? (solo los que deben)',
  botonNinoDeuda: (nombre: string, saldo: number) => `${nombre} · ${pesos(saldo)}`,
  preguntaCuenta: (nino: string) => `¿Qué mensualidad de ${nino} paga?`,
  botonCuenta: (p: Periodo, saldo: number) => `${mesCorto(p.anio, p.mes)} · ${pesos(saldo)}`,
  preguntaMonto: (
    nino: string,
    p: Periodo,
    c: {
      valor: number;
      pagado: number;
      saldo: number;
      prontoPago: string | null;
      enPronto: boolean;
    },
  ) =>
    [
      `🧾 Mensualidad de ${mes(p)} de ${nino}: ${pesos(c.valor)}`,
      ...(c.pagado > 0 ? [`Ya abonó ${pesos(c.pagado)}.`] : []),
      c.enPronto && c.prontoPago
        ? `Saldo con pronto pago (hasta ${fecha(c.prontoPago)}): ${pesos(c.saldo)}`
        : `Saldo: ${pesos(c.saldo)}`,
      '',
      '¿Cuánto pagó? Escribe el monto (puede ser un abono) o toca el botón.',
    ].join('\n'),
  botonPagoCompleto: (saldo: number) => `✅ Pagó ${pesos(saldo)}`,
  botonAnular: '🗑️ Anular esta mensualidad',
  montoExcede: (saldo: number) => `⚠️ El saldo es ${pesos(saldo)}: no se puede registrar más.`,
  preguntaMedio: (monto: number) => `¿Cómo pagó los ${pesos(monto)}?`,
  medios: { efectivo: '💵 Efectivo', transferencia: '🏦 Transferencia', otro: 'Otro' },
  pagoRegistrado: (nino: string, monto: number, estado: EstadoCalculado) =>
    estado.pagada
      ? `✅ Pago de ${pesos(monto)} registrado: ${nino} quedó al día (${MODALIDAD[estado.modalidad]}${
          estado.descuentoAplicado > 0 ? `, ahorró ${pesos(estado.descuentoAplicado)}` : ''
        }).`
      : `✅ Abono de ${pesos(monto)} registrado. Saldo de ${nino}: ${pesos(estado.saldo)}.`,
  pagoNoPendiente: '⚠️ Esa mensualidad ya no está pendiente.',
  anulada: '🗑️ Mensualidad anulada.',
  noSeAnula: '⚠️ Esa mensualidad tiene abonos: no se puede anular.',

  // --- /cartera ---
  cartera: (
    academia: string,
    c: {
      pendientes: {
        nombre: string;
        equipos: string[];
        saldo: number;
        cuentas: number;
        diasAtraso: number;
      }[];
      totalPendiente: number;
      totalVencido: number;
      mes: {
        periodo: Periodo;
        generadas: number;
        pagadas: number;
        prontoPago: number;
        enFecha: number;
        tardio: number;
        descuentos: number;
        recaudado: number;
      };
    },
    maximo: number,
  ) => {
    const lineas = c.pendientes
      .slice(0, maximo)
      .map(
        (p) =>
          `• ${p.nombre}${p.equipos.length ? ` (${p.equipos.join(', ')})` : ''}: ${pesos(p.saldo)}${
            p.cuentas > 1 ? `, ${p.cuentas} meses` : ''
          }${p.diasAtraso > 0 ? ` — ${p.diasAtraso} días de atraso` : ''}`,
      );
    const resto = c.pendientes.length - maximo;

    return [
      `📒 Cartera de ${academia}`,
      '',
      c.pendientes.length === 0
        ? '✅ Nadie debe nada.'
        : `Por cobrar: ${pesos(c.totalPendiente)} (vencido: ${pesos(c.totalVencido)})`,
      ...lineas,
      ...(resto > 0 ? [`… y ${resto} más.`] : []),
      '',
      `📅 ${mes(c.mes.periodo)}: ${c.mes.pagadas} de ${c.mes.generadas} mensualidades pagadas, ${pesos(c.mes.recaudado)} recaudado.`,
      `Con pronto pago: ${c.mes.prontoPago} · en fecha: ${c.mes.enFecha} · después del vencimiento: ${c.mes.tardio}`,
      ...(c.mes.descuentos > 0 ? [`Descuentos por pronto pago: ${pesos(c.mes.descuentos)}`] : []),
    ].join('\n');
  },

  // --- /mispagos ---
  sinHijos:
    'No tienes jugadores vinculados. Pídele a la academia un código con /invitarjugador para ver sus pagos.',
  misPagos: (
    hijos: {
      nombre: string;
      academia: string;
      instruccionesPago: string | null;
      pendientes: {
        anio: number;
        mes: number;
        valor: number;
        valorProntoPago: number | null;
        prontoPagoHasta: string | null;
        venceEn: string;
        estado: EstadoCalculado;
      }[];
      pagadas: {
        anio: number;
        mes: number;
        valor: number;
        modalidad: keyof typeof MODALIDAD | null;
        descuento: number;
      }[];
    }[],
  ) =>
    hijos
      .map((h) =>
        [
          `👦 ${h.nombre} — ${h.academia}`,
          ...(h.pendientes.length === 0 && h.pagadas.length === 0
            ? ['Sin mensualidades todavía.']
            : []),
          ...h.pendientes.map((c) => {
            if (c.estado.pagada) return '';
            const plazo =
              c.estado.enProntoPago && c.prontoPagoHasta && c.valorProntoPago !== null
                ? ` Si pagas hasta ${fecha(c.prontoPagoHasta)} son ${pesos(c.estado.saldo)} (ahorras ${pesos(c.valor - c.valorProntoPago)}).`
                : '';
            // Con pronto pago vigente, `saldo` ya trae el descuento: "debes" es
            // lo que se paga después del plazo, y la línea siguiente lo contrasta.
            return `⏳ ${nombreMes(c.anio, c.mes)}: debes ${pesos(c.valor - c.estado.pagado)}${
              c.estado.vencida ? ', vencida' : `, vence ${fecha(c.venceEn)}`
            }.${plazo}`;
          }),
          ...h.pagadas.map(
            (p) =>
              `✅ ${nombreMes(p.anio, p.mes)}: pagada ${p.modalidad ? MODALIDAD[p.modalidad] : ''}${
                p.descuento > 0 ? ` (ahorraste ${pesos(p.descuento)})` : ''
              }`,
          ),
          ...(h.pendientes.length > 0 && h.instruccionesPago
            ? [`💸 Cómo pagar: ${h.instruccionesPago}`]
            : []),
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .join('\n\n'),

  // --- Avisos a los papás ---
  mensualidadGenerada: (a: {
    nino: string;
    academia: string;
    periodo: Periodo;
    valor: number;
    venceEn: string;
    prontoPago: { porcentaje: number; hasta: string; valor: number } | null;
  }) =>
    [
      `🧾 Ya está la mensualidad de ${mes(a.periodo)} de ${a.nino} en ${a.academia}: ${pesos(a.valor)}, vence ${fecha(a.venceEn)}.`,
      ...(a.prontoPago
        ? [
            `🏷️ Si pagas hasta ${fecha(a.prontoPago.hasta)} son ${pesos(a.prontoPago.valor)}: ahorras ${pesos(a.valor - a.prontoPago.valor)}.`,
          ]
        : []),
      'Mira el detalle con /mispagos.',
    ].join('\n'),
  pagoRecibido: (a: { nino: string; periodo: Periodo; monto: number; estado: EstadoCalculado }) =>
    a.estado.pagada
      ? `✅ Recibimos el pago de la mensualidad de ${mes(a.periodo)} de ${a.nino}. ¡Quedó al día${
          a.estado.descuentoAplicado > 0
            ? ` y ahorraste ${pesos(a.estado.descuentoAplicado)} por pronto pago`
            : ''
        }!`
      : `✅ Recibimos un abono de ${pesos(a.monto)} a la mensualidad de ${mes(a.periodo)} de ${a.nino}. Saldo: ${pesos(a.estado.saldo)}.`,
};
