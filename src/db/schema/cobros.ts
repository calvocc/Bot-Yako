import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  conceptoCobroEnum,
  estadoCuentaCobroEnum,
  medioPagoFamiliaEnum,
  modalidadPagoEnum,
  motivoAnulacionCobroEnum,
  tipoDescuentoNinoEnum,
  tipoRecordatorioCobroEnum,
} from './enums';
import { usuarios } from './identidad';
import { academias, equipos, personas } from './organizacion';

/**
 * Cómo cobra cada academia a sus familias. Una fila por academia, que se
 * crea al configurar `/cobros`: una academia sin fila (o con `cobros_desde`
 * vacío) no genera nada. Montos en pesos colombianos, sin decimales.
 */
export const configuracionCobros = pgTable(
  'configuracion_cobros',
  {
    academiaId: uuid('academia_id')
      .primaryKey()
      .references(() => academias.id, { onDelete: 'cascade' }),
    /** Mensualidad general; cada equipo puede tener la suya (`mensualidades_equipo`). */
    valorMensualidad: integer('valor_mensualidad'),
    /** Día del mes en que vence la mensualidad del mes en curso (mes anticipado). */
    diaVencimiento: smallint('dia_vencimiento').notNull().default(10),
    /** Descuento por pronto pago: los dos vacíos = la academia no lo usa. */
    prontoPagoPorcentaje: smallint('pronto_pago_porcentaje'),
    /** Último día del mes con descuento (del 1 a este día). */
    prontoPagoHastaDia: smallint('pronto_pago_hasta_dia'),
    /** Cómo pagar mientras no hay pasarela (cuenta para transferir, Nequi, contacto). */
    instruccionesPago: text('instrucciones_pago'),
    /** Primer día del primer mes que se cobra. Null = cobros apagados. */
    cobrosDesde: date('cobros_desde'),
    /**
     * Sumar a cada mensualidad lo que Yako le cobra a la academia por niño:
     * la familia lo ve en una línea aparte y el pronto pago no lo descuenta.
     */
    sumarValorYako: boolean('sumar_valor_yako').notNull().default(false),
    /**
     * Valor libre que la academia cobra al padre por plataforma digital (cuando
     * `sumar_valor_yako` está activo). Reparto 60% Yako / 40% academia.
     */
    valorYakoFamilia: integer('valor_yako_familia'),
    /** Último número de comprobante de pago usado (consecutivo de la academia). */
    ultimoComprobante: integer('ultimo_comprobante').notNull().default(0),
    actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'configuracion_cobros_valores_check',
      sql`(${t.valorMensualidad} is null or ${t.valorMensualidad} >= 0) and ${t.diaVencimiento} between 1 and 28`,
    ),
    check('configuracion_cobros_ultimo_comprobante_check', sql`${t.ultimoComprobante} >= 0`),
    check(
      'configuracion_cobros_pronto_pago_check',
      sql`(${t.prontoPagoPorcentaje} is null and ${t.prontoPagoHastaDia} is null) or (${t.prontoPagoPorcentaje} between 1 and 50 and ${t.prontoPagoHastaDia} between 1 and ${t.diaVencimiento})`,
    ),
  ],
);

/** Mensualidad propia de un equipo o categoría (por ejemplo, Sub-15 cuesta más). */
export const mensualidadesEquipo = pgTable(
  'mensualidades_equipo',
  {
    equipoId: uuid('equipo_id')
      .primaryKey()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    valor: integer('valor').notNull(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('mensualidades_equipo_valor_check', sql`${t.valor} >= 0`)],
);

/**
 * Beca o descuento de un niño (también el descuento por hermanos). Se congela
 * en cada cuenta al generarla: cambiarlo no toca las que ya salieron.
 */
export const descuentosNino = pgTable(
  'descuentos_nino',
  {
    personaId: uuid('persona_id')
      .primaryKey()
      .references(() => personas.id, { onDelete: 'cascade' }),
    tipo: tipoDescuentoNinoEnum('tipo').notNull(),
    /** Porcentaje (1 a 99) o valor fijo de la mensualidad; vacío en la beca. */
    valor: integer('valor'),
    motivo: text('motivo'),
    actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'descuentos_nino_valor_check',
      sql`(${t.tipo} = 'beca' and ${t.valor} is null) or (${t.tipo} = 'porcentaje' and ${t.valor} between 1 and 99) or (${t.tipo} = 'valor_fijo' and ${t.valor} >= 0)`,
    ),
  ],
);

/**
 * Lo que una familia debe por un niño: una mensualidad (mes anticipado) o un
 * cobro puntual. Las condiciones (valor, descuento del niño, pronto pago y
 * vencimiento) se congelan al generarla. Sin borrado en cascada: el historial
 * de cobro no desaparece por borrar una academia o un niño.
 */
export const cuentasCobro = pgTable(
  'cuentas_cobro',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id),
    concepto: conceptoCobroEnum('concepto').notNull(),
    anio: smallint('anio').notNull(),
    mes: smallint('mes').notNull(),
    descripcion: text('descripcion'),
    /** Mensualidad del equipo (o la general) antes del descuento del niño. */
    valorBase: integer('valor_base').notNull(),
    descuentoNino: integer('descuento_nino').notNull().default(0),
    /** Lo que se suma por la plataforma Yako (solo mensualidades); ya va dentro de `valor`. */
    valorYako: integer('valor_yako').notNull().default(0),
    /** Lo que se cobra después de la fecha de pronto pago. */
    valor: integer('valor').notNull(),
    prontoPagoPorcentaje: smallint('pronto_pago_porcentaje'),
    prontoPagoHasta: date('pronto_pago_hasta'),
    /** Lo que se cobra si se paga completo hasta `pronto_pago_hasta`. */
    valorProntoPago: integer('valor_pronto_pago'),
    venceEn: date('vence_en').notNull(),
    estado: estadoCuentaCobroEnum('estado').notNull().default('pendiente'),
    /** Suma de los pagos registrados (abonos). */
    pagado: integer('pagado').notNull().default(0),
    modalidad: modalidadPagoEnum('modalidad'),
    /** Lo que se descontó por pronto pago al quedar pagada. */
    descuentoAplicado: integer('descuento_aplicado').notNull().default(0),
    pagadaEn: date('pagada_en'),
    anuladaPor: uuid('anulada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    motivoAnulacion: motivoAnulacionCobroEnum('motivo_anulacion'),
    /** La mensualidad anulada que esta corrige (reemitir). */
    reemplazaA: uuid('reemplaza_a').references((): AnyPgColumn => cuentasCobro.id),
    /** Quién creó el cobro puntual; vacío en las mensualidades de la tarea diaria. */
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /**
     * Confirmación de `/cobros` que creó este cobro puntual: un doble toque o
     * un reintento del webhook trae la misma y no duplica el lote.
     */
    solicitud: uuid('solicitud'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // La tarea diaria corre todos los días: una mensualidad por niño y mes.
    // Una anulada para corregirla no cuenta, para que salga la corregida; una
    // anulada para no cobrarla sí, para que la tarea no la vuelva a generar.
    uniqueIndex('cuentas_cobro_mensualidad_key')
      .on(t.personaId, t.anio, t.mes)
      .where(sql`concepto = 'mensualidad' and motivo_anulacion is distinct from 'reemitir'`),
    index('idx_cuentas_cobro_academia_estado').on(t.academiaId, t.estado),
    index('idx_cuentas_cobro_persona').on(t.personaId),
    // Resumen del mes en `/cartera` sin recorrer todo el historial de la academia.
    index('idx_cuentas_cobro_academia_periodo').on(t.academiaId, t.anio, t.mes),
    uniqueIndex('cuentas_cobro_solicitud_key')
      .on(t.solicitud, t.personaId)
      .where(sql`solicitud is not null`),
    // Para seguir la cadena de correcciones de una mensualidad.
    index('idx_cuentas_cobro_reemplaza_a')
      .on(t.reemplazaA)
      .where(sql`reemplaza_a is not null`),
    check('cuentas_cobro_mes_check', sql`${t.mes} between 1 and 12`),
    check(
      'cuentas_cobro_motivo_anulacion_check',
      sql`${t.motivoAnulacion} is null or ${t.estado} = 'anulada'`,
    ),
    // Solo una mensualidad se corrige y vuelve a generar.
    check(
      'cuentas_cobro_reemplaza_a_check',
      sql`${t.reemplazaA} is null or ${t.concepto} = 'mensualidad'`,
    ),
    check(
      'cuentas_cobro_valores_check',
      sql`${t.valorBase} >= 0 and ${t.descuentoNino} >= 0 and ${t.valorYako} >= 0 and ${t.valor} = ${t.valorBase} - ${t.descuentoNino} + ${t.valorYako} and ${t.valor} > 0 and ${t.pagado} >= 0 and ${t.descuentoAplicado} >= 0`,
    ),
    check(
      'cuentas_cobro_valor_yako_check',
      sql`${t.valorYako} = 0 or ${t.concepto} = 'mensualidad'`,
    ),
    check(
      'cuentas_cobro_pronto_pago_check',
      sql`(${t.prontoPagoPorcentaje} is null and ${t.prontoPagoHasta} is null and ${t.valorProntoPago} is null) or (${t.prontoPagoPorcentaje} between 1 and 50 and ${t.prontoPagoHasta} is not null and ${t.valorProntoPago} between 1 and ${t.valor})`,
    ),
  ],
);

/** Pagos de las familias: abonos o pagos completos, manuales por ahora. */
export const pagosCobro = pgTable(
  'pagos_cobro',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    cuentaId: uuid('cuenta_id')
      .notNull()
      .references(() => cuentasCobro.id),
    monto: integer('monto').notNull(),
    /**
     * Número del comprobante, consecutivo por academia
     * (`configuracion_cobros.ultimo_comprobante`).
     */
    numero: integer('numero'),
    /** Día del pago: decide si alcanzó el pronto pago o si fue tardío. */
    fecha: date('fecha').notNull(),
    medio: medioPagoFamiliaEnum('medio').notNull(),
    referencia: text('referencia'),
    registradoPor: uuid('registrado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_pagos_cobro_cuenta').on(t.cuentaId),
    check('pagos_cobro_monto_check', sql`${t.monto} > 0`),
    check('pagos_cobro_numero_check', sql`${t.numero} is null or ${t.numero} > 0`),
  ],
);

/**
 * Recordatorios ya enviados: la tarea diaria puede correr más de una vez al
 * día y un papá no recibe dos veces el mismo aviso de la misma cuenta.
 */
export const recordatoriosCobro = pgTable(
  'recordatorios_cobro',
  {
    cuentaId: uuid('cuenta_id')
      .notNull()
      .references(() => cuentasCobro.id),
    tipo: tipoRecordatorioCobroEnum('tipo').notNull(),
    enviadoEn: date('enviado_en').notNull(),
  },
  (t) => [primaryKey({ columns: [t.cuentaId, t.tipo] })],
);
