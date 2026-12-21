import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  estadoLiquidacionPersonalEnum,
  medioPagoPersonalEnum,
  modalidadPagoPersonalEnum,
  periodicidadPagoPersonalEnum,
  tipoAjusteLiquidacionEnum,
} from './enums';
import { usuarios } from './identidad';
import { academias } from './organizacion';
import { academiaPersonal } from './personal';

/**
 * Acuerdo de pago (tarifas y periodicidad) de cada entrenador o miembro del staff.
 * Montos en pesos colombianos (COP), enteros sin decimales.
 */
export const personalEsquemasPago = pgTable(
  'personal_esquemas_pago',
  {
    personalId: uuid('personal_id')
      .primaryKey()
      .references(() => academiaPersonal.id, { onDelete: 'cascade' }),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    modalidad: modalidadPagoPersonalEnum('modalidad').notNull().default('fijo'),
    periodicidad: periodicidadPagoPersonalEnum('periodicidad').notNull().default('mensual'),
    /** Valor fijo por periodo (mes o quincena según `periodicidad`). */
    valorFijo: integer('valor_fijo').notNull().default(0),
    /** Valor pagado por cada entrenamiento dirigido. */
    valorEntrenamiento: integer('valor_entrenamiento').notNull().default(0),
    /** Valor pagado por cada partido dirigido. */
    valorPartido: integer('valor_partido').notNull().default(0),
    /** Cuenta bancaria, Nequi o Daviplata de referencia para transferirle. */
    datosBancarios: text('datos_bancarios'),
    /** Si es `false`, el miembro no entra en las pre-liquidaciones automáticas (ej. socio/voluntario). */
    activo: boolean('activo').notNull().default(true),
    actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_personal_esquemas_academia').on(t.academiaId, t.activo),
    check(
      'personal_esquemas_valores_check',
      sql`${t.valorFijo} >= 0 and ${t.valorEntrenamiento} >= 0 and ${t.valorPartido} >= 0`,
    ),
  ],
);

/**
 * Liquidación de honorarios/nómina de un entrenador o miembro del staff para
 * un periodo concreto (`periodo`: 0 = mes completo, 1 = 1.ª quincena, 2 = 2.ª quincena).
 * Congela tarifas, nombre y cargo para preservar el historial contable.
 */
export const personalLiquidaciones = pgTable(
  'personal_liquidaciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id),
    personalId: uuid('personal_id').references(() => academiaPersonal.id, {
      onDelete: 'set null',
    }),
    personalNombre: text('personal_nombre').notNull(),
    personalCargo: text('personal_cargo'),
    anio: smallint('anio').notNull(),
    mes: smallint('mes').notNull(),
    /** 0 = mes completo, 1 = 1.ª quincena (1–15), 2 = 2.ª quincena (16–fin de mes). */
    periodo: smallint('periodo').notNull().default(0),
    fechaInicio: date('fecha_inicio').notNull(),
    fechaFin: date('fecha_fin').notNull(),
    modalidad: modalidadPagoPersonalEnum('modalidad').notNull(),
    valorFijo: integer('valor_fijo').notNull().default(0),
    valorEntrenamiento: integer('valor_entrenamiento').notNull().default(0),
    valorPartido: integer('valor_partido').notNull().default(0),
    entrenamientosCalculados: smallint('entrenamientos_calculados').notNull().default(0),
    entrenamientosLiquidados: smallint('entrenamientos_liquidados').notNull().default(0),
    partidosCalculados: smallint('partidos_calculados').notNull().default(0),
    partidosLiquidados: smallint('partidos_liquidados').notNull().default(0),
    subtotalFijo: integer('subtotal_fijo').notNull().default(0),
    subtotalActividad: integer('subtotal_actividad').notNull().default(0),
    totalBonos: integer('total_bonos').notNull().default(0),
    totalDescuentos: integer('total_descuentos').notNull().default(0),
    totalNeto: integer('total_neto').notNull().default(0),
    pagado: integer('pagado').notNull().default(0),
    estado: estadoLiquidacionPersonalEnum('estado').notNull().default('borrador'),
    observaciones: text('observaciones'),
    aprobadaPor: uuid('aprobada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    aprobadaEn: timestamp('aprobada_en', { withTimezone: true }),
    pagadaEn: date('pagada_en'),
    anuladaPor: uuid('anulada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    motivoAnulacion: text('motivo_anulacion'),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_personal_liq_academia_periodo').on(t.academiaId, t.anio, t.mes, t.periodo),
    index('idx_personal_liq_personal_estado').on(t.personalId, t.estado),
    uniqueIndex('personal_liq_activa_periodo_key')
      .on(t.academiaId, t.personalId, t.anio, t.mes, t.periodo)
      .where(sql`${t.estado} <> 'anulada' and ${t.personalId} is not null`),
    check(
      'personal_liq_periodo_check',
      sql`${t.mes} between 1 and 12 and ${t.periodo} between 0 and 2`,
    ),
    check(
      'personal_liq_montos_check',
      sql`${t.valorFijo} >= 0 and ${t.valorEntrenamiento} >= 0 and ${t.valorPartido} >= 0 and ${t.entrenamientosCalculados} >= 0 and ${t.entrenamientosLiquidados} >= 0 and ${t.partidosCalculados} >= 0 and ${t.partidosLiquidados} >= 0 and ${t.subtotalFijo} >= 0 and ${t.subtotalActividad} >= 0 and ${t.totalBonos} >= 0 and ${t.totalDescuentos} >= 0 and ${t.totalNeto} >= 0 and ${t.pagado} >= 0`,
    ),
  ],
);

/** Bonos y descuentos detallados que ajustan una liquidación en borrador. */
export const personalLiquidacionAjustes = pgTable(
  'personal_liquidacion_ajustes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    liquidacionId: uuid('liquidacion_id')
      .notNull()
      .references(() => personalLiquidaciones.id, { onDelete: 'cascade' }),
    tipo: tipoAjusteLiquidacionEnum('tipo').notNull(),
    concepto: text('concepto').notNull(),
    valor: integer('valor').notNull(),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_personal_liq_ajustes_liq').on(t.liquidacionId),
    check('personal_liq_ajustes_valor_check', sql`${t.valor} > 0`),
  ],
);

/**
 * Desembolsos reales (pago total o abonos parciales) hechos por la academia a
 * un entrenador/staff, con consecutivo único `EGR-XXXX` por academia.
 */
export const personalPagos = pgTable(
  'personal_pagos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id),
    liquidacionId: uuid('liquidacion_id')
      .notNull()
      .references(() => personalLiquidaciones.id),
    numero: integer('numero').notNull(),
    monto: integer('monto').notNull(),
    fecha: date('fecha').notNull(),
    medio: medioPagoPersonalEnum('medio').notNull(),
    referencia: text('referencia'),
    nota: text('nota'),
    anulado: boolean('anulado').notNull().default(false),
    anuladoPor: uuid('anulado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    anuladoEn: timestamp('anulado_en', { withTimezone: true }),
    motivoAnulacion: text('motivo_anulacion'),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_personal_pagos_liquidacion').on(t.liquidacionId, t.anulado),
    index('idx_personal_pagos_academia_fecha').on(t.academiaId, t.fecha),
    uniqueIndex('personal_pagos_academia_numero_key').on(t.academiaId, t.numero),
    check('personal_pagos_monto_check', sql`${t.monto} > 0 and ${t.numero} > 0`),
  ],
);

export const personalEsquemasPagoRelations = relations(personalEsquemasPago, ({ one }) => ({
  academia: one(academias, {
    fields: [personalEsquemasPago.academiaId],
    references: [academias.id],
  }),
  personal: one(academiaPersonal, {
    fields: [personalEsquemasPago.personalId],
    references: [academiaPersonal.id],
  }),
}));

export const personalLiquidacionesRelations = relations(personalLiquidaciones, ({ one, many }) => ({
  academia: one(academias, {
    fields: [personalLiquidaciones.academiaId],
    references: [academias.id],
  }),
  personal: one(academiaPersonal, {
    fields: [personalLiquidaciones.personalId],
    references: [academiaPersonal.id],
  }),
  ajustes: many(personalLiquidacionAjustes),
  pagos: many(personalPagos),
}));

export const personalLiquidacionAjustesRelations = relations(
  personalLiquidacionAjustes,
  ({ one }) => ({
    liquidacion: one(personalLiquidaciones, {
      fields: [personalLiquidacionAjustes.liquidacionId],
      references: [personalLiquidaciones.id],
    }),
  }),
);

export const personalPagosRelations = relations(personalPagos, ({ one }) => ({
  academia: one(academias, {
    fields: [personalPagos.academiaId],
    references: [academias.id],
  }),
  liquidacion: one(personalLiquidaciones, {
    fields: [personalPagos.liquidacionId],
    references: [personalLiquidaciones.id],
  }),
}));
