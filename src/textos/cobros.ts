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

const CONCEPTO = {
  mensualidad: 'Mensualidad',
  matricula: 'Matrícula',
  uniforme: 'Uniforme',
  torneo: 'Torneo',
  viaje: 'Viaje',
  otro: 'Cobro',
} as const;

type Concepto = keyof typeof CONCEPTO;

export interface CuentaNombrada {
  concepto: Concepto;
  descripcion: string | null;
  anio: number;
  mes: number;
}

/** "la mensualidad de enero de 2027", "Matrícula 2027", "Torneo: Copa Navidad". */
export const nombreCuenta = (c: CuentaNombrada): string => {
  if (c.concepto === 'mensualidad') return `Mensualidad de ${nombreMes(c.anio, c.mes)}`;
  if (c.concepto === 'otro') return c.descripcion ?? CONCEPTO.otro;
  return c.descripcion ? `${CONCEPTO[c.concepto]}: ${c.descripcion}` : CONCEPTO[c.concepto];
};

/** Rótulo corto para un botón: "ene 2027" o "Uniforme". */
const etiquetaCuenta = (c: CuentaNombrada): string =>
  c.concepto === 'mensualidad'
    ? mesCorto(c.anio, c.mes)
    : recortar(c.concepto === 'otro' ? (c.descripcion ?? CONCEPTO.otro) : CONCEPTO[c.concepto], 18);

const recortar = (texto: string, maximo: number) =>
  texto.length <= maximo ? texto : `${texto.slice(0, maximo - 1)}…`;

/** "Mensualidad de enero" → "la mensualidad de enero", para meterlo en una frase. */
export const enFrase = (c: CuentaNombrada): string => {
  const nombre = nombreCuenta(c);
  return c.concepto === 'mensualidad'
    ? `la ${nombre.charAt(0).toLowerCase()}${nombre.slice(1)}`
    : `«${nombre}»`;
};

/** " (mensualidad $80.000 + plataforma Yako $5.000)", o nada si no se sumó Yako. */
const desglose = (valor: number, valorYako: number): string =>
  valorYako > 0
    ? ` (mensualidad ${pesos(valor - valorYako)} + plataforma Yako ${pesos(valorYako)})`
    : '';

/** Niños listados en "Suelen pagar tarde" de `/cartera`. */
const MAXIMO_SUELE_TARDE = 10;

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
      sumarValorYako: boolean;
      valorYako: number;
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
      `• Valor de Yako: ${
        !c.sumarValorYako
          ? 'no se suma (lo paga la academia)'
          : c.valorYako > 0
            ? `se suma ${pesos(c.valorYako)} a cada mensualidad, en una línea aparte`
            : 'tu academia no le paga a Yako, así que no se suma nada'
      }`,
    ].join('\n'),

  botonPago: '💵 Registrar pago',
  botonValor: '💲 Mensualidad general',
  botonVencimiento: '📅 Vencimiento',
  botonProntoPago: '🏷️ Pronto pago',
  botonEquipos: '🏟️ Valor por equipo',
  botonDescuentos: '🎓 Becas y descuentos',
  botonInstrucciones: '📝 Cómo pagar',
  botonCobroPuntual: '➕ Cobro puntual',
  botonSumarYako: '➕ Sumar valor Yako',
  botonQuitarYako: '➖ Quitar valor Yako',
  yakoSumado: (valor: number) =>
    `✅ Desde la próxima mensualidad se suma ${pesos(valor)} por niño (en una línea aparte; puedes ajustar este valor desde el panel). El pronto pago no lo descuenta y a los becados no se les cobra. Las mensualidades que ya salieron no cambian.`,
  yakoExenta: 'Tu academia no le paga a Yako, así que no hay nada que sumar a las mensualidades.',
  yakoQuitado:
    '✅ Desde la próxima mensualidad ya no se suma el valor de Yako. Las que ya salieron no cambian.',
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
    valor_yako_minimo: '⚠️ El valor de Yako a las familias está por debajo del mínimo permitido.',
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
  preguntaCuenta: (nino: string) => `¿Qué cobro de ${nino} paga?`,
  botonCuenta: (c: CuentaNombrada, saldo: number) => `${etiquetaCuenta(c)} · ${pesos(saldo)}`,
  preguntaFechaPago: (
    nino: string,
    c: CuentaNombrada & { valor: number; pagado: number; venceEn: string },
  ) =>
    [
      `🧾 ${nombreCuenta(c)} de ${nino}: ${pesos(c.valor)}, vence ${fecha(c.venceEn)}.`,
      ...(c.pagado > 0 ? [`Ya abonó ${pesos(c.pagado)}.`] : []),
      '',
      '¿Qué día pagó? Toca un botón o escribe la fecha, por ejemplo "3" o "28/11".',
    ].join('\n'),
  botonHoy: '📅 Hoy',
  botonAyer: '📅 Ayer',
  fechaInvalida:
    '⚠️ No entendí la fecha. Escribe el día, por ejemplo "3" o "28/11": no puede ser futura ni de hace más de 90 días.',
  preguntaMonto: (
    nino: string,
    c: CuentaNombrada & { valor: number },
    e: {
      fecha: string;
      pagado: number;
      saldo: number;
      prontoPago: string | null;
      enPronto: boolean;
    },
  ) =>
    [
      `🧾 ${nombreCuenta(c)} de ${nino}: ${pesos(c.valor)}. Pago ${fecha(e.fecha)}.`,
      ...(e.pagado > 0 ? [`Ya abonó ${pesos(e.pagado)}.`] : []),
      e.enPronto && e.prontoPago
        ? `Saldo con pronto pago (hasta ${fecha(e.prontoPago)}): ${pesos(e.saldo)}`
        : `Saldo: ${pesos(e.saldo)}`,
      '',
      '¿Cuánto pagó? Escribe el monto (puede ser un abono) o toca el botón.',
    ].join('\n'),
  botonPagoCompleto: (saldo: number) => `✅ Pagó ${pesos(saldo)}`,
  botonAnular: '🗑️ Anular',
  montoExcede: (saldo: number) => `⚠️ El saldo es ${pesos(saldo)}: no se puede registrar más.`,
  preguntaMedio: (monto: number) => `¿Cómo pagó los ${pesos(monto)}?`,
  medios: { efectivo: '💵 Efectivo', transferencia: '🏦 Transferencia', otro: 'Otro' },
  pagoRegistrado: (nino: string, monto: number, estado: EstadoCalculado) =>
    estado.pagada
      ? `✅ Pago de ${pesos(monto)} registrado: ${nino} quedó al día (${MODALIDAD[estado.modalidad]}${
          estado.descuentoAplicado > 0 ? `, ahorró ${pesos(estado.descuentoAplicado)}` : ''
        }).`
      : `✅ Abono de ${pesos(monto)} registrado. Saldo de ${nino}: ${pesos(estado.saldo)}.`,
  pagoNoPendiente: '⚠️ Ese cobro ya no está pendiente.',
  anulada: '🗑️ Anulado: no se le cobra.',
  noSeAnula: '⚠️ Ese cobro tiene abonos: no se puede anular.',
  preguntaAnular: (c: CuentaNombrada, nino: string) =>
    c.concepto === 'mensualidad'
      ? [
          `¿Por qué anulas ${enFrase(c)} de ${nino}?`,
          '',
          '🚫 No cobrar: queda anulada y no vuelve a salir este mes.',
          '🔁 Corregir: sale otra vez con la configuración de hoy (valor del equipo, beca o descuento, pronto pago y vencimiento). Si hay que cambiar algo, cámbialo antes.',
        ].join('\n')
      : `¿Anulas ${enFrase(c)} de ${nino}? 🚫 No cobrar lo deja anulado. Si el valor estaba mal, crea otro cobro puntual con el correcto.`,
  botonNoCobrar: '🚫 No cobrar',
  botonReemitir: '🔁 Corregir y volver a generar',
  reemitida: (valor: number, venceEn: string) =>
    `🔁 Mensualidad corregida: ahora es de ${pesos(valor)} y vence ${fecha(venceEn)}. Les llegó un aviso a los papás.`,
  reemitidaSinCobro:
    '🗑️ Con la configuración de hoy no hay nada que cobrarle (beca, niño inactivo o sin valor): quedó anulada.',

  // --- /cobros: cobro puntual ---
  preguntaConcepto: '➕ ¿Qué vas a cobrar?',
  conceptos: {
    matricula: '📝 Matrícula',
    uniforme: '👕 Uniforme',
    torneo: '🏆 Torneo',
    viaje: '🚌 Viaje',
    otro: '✏️ Otro',
  },
  preguntaDescripcion: (concepto: Concepto) =>
    concepto === 'otro'
      ? '¿Qué es? Escribe una descripción corta, por ejemplo "Rifa de diciembre".'
      : `Escribe un detalle para ${CONCEPTO[concepto].toLowerCase()}, por ejemplo "Copa Navidad", o toca Sin detalle.`,
  botonSinDetalle: 'Sin detalle',
  preguntaValorPuntual: '¿Cuánto vale por niño? Escribe el valor, por ejemplo: 150000',
  preguntaVencePuntual: '¿Hasta cuándo se paga? Escribe el día, por ejemplo "20" o "10/01".',
  preguntaDestino: '¿A quién se le cobra?',
  botonDestinoNino: '👦 A un niño',
  botonDestinoEquipo: '🏟️ A un equipo',
  botonDestinoAcademia: '🏫 A toda la academia',
  confirmarPuntual: (
    c: CuentaNombrada & { valor: number; venceEn: string },
    para: string,
    ninos: number,
  ) =>
    [
      `➕ ${nombreCuenta(c)}: ${pesos(c.valor)} por niño, vence ${fecha(c.venceEn)}.`,
      `Para: ${para} (${ninos} niño${ninos === 1 ? '' : 's'} activo${ninos === 1 ? '' : 's'}, total ${pesos(c.valor * ninos)}).`,
      '',
      'A los papás vinculados les llega un aviso.',
    ].join('\n'),
  paraAcademia: 'toda la academia',
  botonCrear: '✅ Crear cobro',
  cobroCreado: (n: number) =>
    `✅ Cobro creado para ${n} niño${n === 1 ? '' : 's'}. Ya aparece en /cartera y en /mispagos.`,
  sinDestinatarios: '⚠️ No hay niños activos a quién cobrarle.',
  cobroYaCreado: 'Ese cobro ya estaba creado: no se duplicó.',
  sinEquipos: 'Esta academia todavía no tiene equipos.',
  invalidoPuntual: {
    valor: '⚠️ El valor tiene que ser mayor que cero y razonable (hasta $20.000.000).',
    vencimiento:
      '⚠️ No entendí la fecha: tiene que ser de hoy en adelante y dentro de un año. Escribe el día, por ejemplo "20" o "10/01".',
    descripcion: '⚠️ Escribe una descripción de hasta 100 letras.',
  },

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
        sueleTarde: boolean;
      }[];
      sueleTarde: {
        nombre: string;
        historial: { pagadas: number; tardias: number; atrasoPromedio: number };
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
        recaudadoMensualidades?: number;
        recaudadoOtros?: number;
      };
    },
    maximo: number,
  ) => {
    const lineas = c.pendientes
      .slice(0, maximo)
      .map(
        (p) =>
          `• ${p.nombre}${p.equipos.length ? ` (${p.equipos.join(', ')})` : ''}: ${pesos(p.saldo)}${
            p.cuentas > 1 ? `, ${p.cuentas} cobros` : ''
          }${p.diasAtraso > 0 ? ` — ${p.diasAtraso} días de atraso` : ''}${p.sueleTarde ? ' ⏰' : ''}`,
      );
    const resto = c.pendientes.length - maximo;
    const tarde = c.sueleTarde.slice(0, MAXIMO_SUELE_TARDE);

    return [
      `📒 Cartera de ${academia}`,
      '',
      c.pendientes.length === 0
        ? '✅ Nadie debe nada.'
        : `Por cobrar: ${pesos(c.totalPendiente)} (vencido: ${pesos(c.totalVencido)})`,
      ...lineas,
      ...(resto > 0 ? [`… y ${resto} más.`] : []),
      '',
      `📅 ${mes(c.mes.periodo)}: ${c.mes.pagadas} de ${c.mes.generadas} mensualidades pagadas, ${pesos(c.mes.recaudado)} recaudado${
        (c.mes.recaudadoOtros ?? 0) > 0
          ? ` (${pesos(c.mes.recaudadoMensualidades ?? 0)} mensualidades · ${pesos(c.mes.recaudadoOtros ?? 0)} otros cobros)`
          : ''
      }.`,
      `Con pronto pago: ${c.mes.prontoPago} · en fecha: ${c.mes.enFecha} · después del vencimiento: ${c.mes.tardio}`,
      ...(c.mes.descuentos > 0 ? [`Descuentos por pronto pago: ${pesos(c.mes.descuentos)}`] : []),
      ...(tarde.length > 0
        ? [
            '',
            '⏰ Suelen pagar tarde:',
            ...tarde.map(
              (t) =>
                `• ${t.nombre}: ${t.historial.tardias} de ${t.historial.pagadas} cobros pagados después del vencimiento, ${t.historial.atrasoPromedio} día${t.historial.atrasoPromedio === 1 ? '' : 's'} en promedio`,
            ),
            ...(c.sueleTarde.length > tarde.length
              ? [`… y ${c.sueleTarde.length - tarde.length} más.`]
              : []),
          ]
        : []),
    ].join('\n');
  },

  // --- Comprobante y paz y salvo ---
  noDisponible: 'Ese documento no está disponible.',
  pdfFallo: 'No pude generar el PDF. Inténtalo de nuevo en un momento.',
  botonComprobante: (numero: string, monto: number, nino: string) =>
    `🧾 ${numero} · ${pesos(monto)}${nino}`,
  botonPazYSalvo: '📄 Paz y salvo',
  botonComprobanteRecien: '🧾 Comprobante del pago',
  sinPazYSalvo: (nino: string, vencido: number) =>
    `⚠️ ${nino} tiene ${pesos(vencido)} vencidos: el paz y salvo sale cuando quede al día.`,
  nadieEnPazYSalvo: 'Ningún niño está al día: todos tienen algo vencido.',
  ninoInactivo: (nombre: string) => `${nombre} (inactivo)`,
  elegirPazYSalvo: (conVencidas: number) =>
    `¿De quién es el paz y salvo?${
      conVencidas > 0
        ? ` No aparecen ${conVencidas === 1 ? 'el niño' : `los ${conVencidas} niños`} con cobros vencidos.`
        : ''
    }`,

  // --- /mispagos ---
  sinHijos:
    'No tienes jugadores vinculados. Pídele a la academia un código con /invitarjugador para ver sus pagos.',
  misPagos: (
    hijos: {
      nombre: string;
      academia: string;
      instruccionesPago: string | null;
      pendientes: (CuentaNombrada & {
        valor: number;
        valorYako: number;
        valorProntoPago: number | null;
        prontoPagoHasta: string | null;
        venceEn: string;
        estado: EstadoCalculado;
      })[];
      pagadas: (CuentaNombrada & {
        valor: number;
        modalidad: keyof typeof MODALIDAD | null;
        descuento: number;
      })[];
    }[],
  ) =>
    hijos
      .map((h) =>
        [
          `👦 ${h.nombre} — ${h.academia}`,
          ...(h.pendientes.length === 0 && h.pagadas.length === 0 ? ['Sin cobros todavía.'] : []),
          ...h.pendientes.map((c) => {
            if (c.estado.pagada) return '';
            const plazo =
              c.estado.enProntoPago && c.prontoPagoHasta && c.valorProntoPago !== null
                ? ` Si pagas hasta ${fecha(c.prontoPagoHasta)} son ${pesos(c.estado.saldo)} (ahorras ${pesos(c.valor - c.valorProntoPago)}).`
                : '';
            // Con pronto pago vigente, `saldo` ya trae el descuento: "debes" es
            // lo que se paga después del plazo, y la línea siguiente lo contrasta.
            return `⏳ ${nombreCuenta(c)}: debes ${pesos(c.valor - c.estado.pagado)}${
              c.estado.vencida ? ', ya venció' : `, vence ${fecha(c.venceEn)}`
            }.${plazo}${
              c.valorYako > 0
                ? ` Incluye ${pesos(c.valorYako)} de la plataforma Yako, sin descuento.`
                : ''
            }`;
          }),
          ...h.pagadas.map(
            (p) =>
              `✅ ${nombreCuenta(p)}: se pagó ${p.modalidad ? MODALIDAD[p.modalidad] : ''}${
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
    valorYako: number;
    venceEn: string;
    prontoPago: { porcentaje?: number; hasta: string; valor: number } | null;
  }) =>
    [
      `🧾 Ya está la mensualidad de ${mes(a.periodo)} de ${a.nino} en ${a.academia}: ${pesos(a.valor)}${desglose(a.valor, a.valorYako)}, vence ${fecha(a.venceEn)}.`,
      ...(a.prontoPago
        ? [
            `🏷️ Si pagas hasta ${fecha(a.prontoPago.hasta)} son ${pesos(a.prontoPago.valor)}: ahorras ${pesos(a.valor - a.prontoPago.valor)}.`,
          ]
        : []),
      'Mira el detalle con /mispagos.',
    ].join('\n'),
  pagoRecibido: (a: {
    nino: string;
    cuenta: CuentaNombrada;
    monto: number;
    estado: EstadoCalculado;
  }) =>
    (a.estado.pagada
      ? `✅ Recibimos el pago de ${enFrase(a.cuenta)} de ${a.nino}. ¡Quedó al día${
          a.estado.descuentoAplicado > 0
            ? ` y ahorraste ${pesos(a.estado.descuentoAplicado)} por pronto pago`
            : ''
        }!`
      : `✅ Recibimos un abono de ${pesos(a.monto)} a ${enFrase(a.cuenta)} de ${a.nino}. Saldo: ${pesos(a.estado.saldo)}.`) +
    '\nEl comprobante está en /mispagos.',
  mensualidadCorregida: (a: {
    nino: string;
    academia: string;
    periodo: Periodo;
    valor: number;
    valorYako: number;
    venceEn: string;
    prontoPago: { porcentaje?: number; hasta: string; valor: number } | null;
  }) =>
    [
      `🔁 La academia ${a.academia} corrigió la mensualidad de ${mes(a.periodo)} de ${a.nino}: ahora es de ${pesos(a.valor)}${desglose(a.valor, a.valorYako)} y vence ${fecha(a.venceEn)}. La anterior quedó anulada.`,
      ...(a.prontoPago
        ? [`🏷️ Si pagas hasta ${fecha(a.prontoPago.hasta)} son ${pesos(a.prontoPago.valor)}.`]
        : []),
      'Mira el detalle con /mispagos.',
    ].join('\n'),
  cobroPuntualGenerado: (a: {
    nino: string;
    academia: string;
    cuenta: CuentaNombrada;
    valor: number;
    venceEn: string;
  }) =>
    `🧾 ${a.academia} le hizo un cobro a ${a.nino}: ${nombreCuenta(a.cuenta)}, ${pesos(a.valor)}, vence ${fecha(a.venceEn)}.\nMira el detalle con /mispagos.`,
  recordatorio: (
    tipo: 'pronto_pago' | 'vence' | 'atraso_3' | 'atraso_10' | 'atraso_30',
    a: {
      nino: string;
      academia: string;
      cuenta: CuentaNombrada;
      saldo: number;
      sinDescuento: number;
      venceEn: string;
      prontoPagoHasta: string | null;
      diasAtraso: number;
    },
  ) => {
    const que = `${enFrase(a.cuenta)} de ${a.nino} (${a.academia})`;
    const linea =
      tipo === 'pronto_pago' && a.prontoPagoHasta
        ? `🏷️ Recordatorio: si pagas ${que} hasta ${fecha(a.prontoPagoHasta)} son ${pesos(a.saldo)} y ahorras ${pesos(a.sinDescuento - a.saldo)}.`
        : tipo === 'vence'
          ? `⏰ Recordatorio: ${que} vence ${fecha(a.venceEn)}. Saldo: ${pesos(a.saldo)}.`
          : `⚠️ ${que.charAt(0).toUpperCase()}${que.slice(1)} tiene ${a.diasAtraso} días de atraso. Saldo: ${pesos(a.saldo)}.`;

    return `${linea}\nMira cómo pagar con /mispagos.`;
  },
};
