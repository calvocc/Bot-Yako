import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { estadoCuentaAcademiaEnum, estadoFacturaEnum, medioPagoEnum } from './enums';
import { usuarios } from './identidad';
import { academias, personas } from './organizacion';

/**
 * Valores del modelo de precios que todavía se están validando (sección 13
 * de `docs/yako-saas-producto.md`). Una sola fila: cambiarlos no requiere
 * desplegar. Montos en pesos colombianos, sin decimales.
 */
export const parametrosFacturacion = pgTable(
  'parametros_facturacion',
  {
    id: smallint('id').primaryKey().default(1),
    precioPorNino: integer('precio_por_nino').notNull(),
    diasGracia: smallint('dias_gracia').notNull(),
    /** Último día del mes para pagar sin atraso. */
    diaVencimiento: smallint('dia_vencimiento').notNull(),
    /** Desde este día del mes, una factura sin pagar deja la cuenta en solo lectura. */
    diaSoloLectura: smallint('dia_solo_lectura').notNull(),
    /** Cómo pagar mientras no hay pasarela (cuenta para transferir, contacto). */
    instruccionesPago: text('instrucciones_pago'),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('parametros_facturacion_una_fila', sql`${t.id} = 1`),
    check(
      'parametros_facturacion_valores_check',
      sql`${t.precioPorNino} >= 0 and ${t.diasGracia} >= 1`,
    ),
    check(
      'parametros_facturacion_dias_check',
      sql`${t.diaVencimiento} between 1 and 28 and ${t.diaSoloLectura} between ${t.diaVencimiento} and 28`,
    ),
  ],
);

/** La cuenta de cada academia con Yako: una por academia. */
export const cuentasAcademia = pgTable('cuentas_academia', {
  academiaId: uuid('academia_id')
    .primaryKey()
    .references(() => academias.id, { onDelete: 'cascade' }),
  estado: estadoCuentaAcademiaEnum('estado').notNull(),
  /** Último día de la gracia. Null en las exentas o invitadas. */
  graciaHasta: date('gracia_hasta'),
  /** Primer día de ingreso como academia invitada por torneo (Fase 4C). Null en cuentas normales. */
  invitadaDesde: date('invitada_desde'),
  /** Precio especial para esta academia; null = el de `parametros_facturacion`. */
  precioPorNino: integer('precio_por_nino'),
  creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Factura mensual, mes vencido: se genera el día 1 por el mes que terminó.
 * Sin borrado en cascada (igual que sus pagos y su detalle): el historial de
 * cobro no desaparece por borrar una academia.
 */
export const facturas = pgTable(
  'facturas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id),
    anio: smallint('anio').notNull(),
    mes: smallint('mes').notNull(),
    cantidadNinos: integer('cantidad_ninos').notNull(),
    precioUnitario: integer('precio_unitario').notNull(),
    total: integer('total').notNull(),
    venceEn: date('vence_en').notNull(),
    estado: estadoFacturaEnum('estado').notNull().default('pendiente'),
    pagadaEn: timestamp('pagada_en', { withTimezone: true }),
    /** Día en que salió el último recordatorio: correr la tarea dos veces no lo repite. */
    ultimoRecordatorioEn: date('ultimo_recordatorio_en'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Generar el cierre dos veces no duplica la factura.
    unique('facturas_academia_periodo_key').on(t.academiaId, t.anio, t.mes),
    index('idx_facturas_estado').on(t.estado, t.venceEn),
    index('idx_facturas_academia_estado').on(t.academiaId, t.estado),
    check('facturas_mes_check', sql`${t.mes} between 1 and 12`),
    check('facturas_total_check', sql`${t.total} = ${t.cantidadNinos} * ${t.precioUnitario}`),
    check('facturas_valores_check', sql`${t.cantidadNinos} >= 0 and ${t.precioUnitario} >= 0`),
  ],
);

/** Los niños cobrados en cada factura, con el nombre congelado al facturar. */
export const facturasDetalle = pgTable(
  'facturas_detalle',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    facturaId: uuid('factura_id')
      .notNull()
      .references(() => facturas.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id),
    nombre: text('nombre').notNull(),
    diasActivos: smallint('dias_activos').notNull(),
  },
  (t) => [
    unique('facturas_detalle_persona_key').on(t.facturaId, t.personaId),
    index('idx_facturas_detalle_persona').on(t.personaId),
    check('facturas_detalle_dias_check', sql`${t.diasActivos} between 1 and 31`),
  ],
);

/** Pagos de las academias a Yako: manuales (transferencia) o por pasarela. */
export const pagosYako = pgTable(
  'pagos_yako',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    facturaId: uuid('factura_id')
      .notNull()
      .references(() => facturas.id),
    monto: integer('monto').notNull(),
    medio: medioPagoEnum('medio').notNull(),
    /** Comprobante de la transferencia o id de la transacción: no se registra dos veces. */
    referencia: text('referencia').notNull().unique(),
    registradoPor: uuid('registrado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_pagos_yako_factura').on(t.facturaId),
    check('pagos_yako_monto_check', sql`${t.monto} > 0`),
  ],
);

export interface DetalleNinoAlertaCambio {
  personaId: string;
  nombre: string;
  cambios: number;
}

/**
 * Alertas internas para el equipo de Yako cuando una academia acumula muchos
 * cambios de estado repetidos sobre los mismos niños (sección 6.4 del producto).
 * Quedan guardadas para revisión y evitan repetir avisos todos los días.
 */
export const alertasCambiosEstado = pgTable(
  'alertas_cambios_estado',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    fecha: date('fecha').notNull(),
    cantidadNinos: integer('cantidad_ninos').notNull(),
    totalCambios: integer('total_cambios').notNull(),
    detalle: jsonb('detalle').$type<DetalleNinoAlertaCambio[]>().notNull(),
    notificada: boolean('notificada').notNull().default(false),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('alertas_cambios_academia_fecha_key').on(t.academiaId, t.fecha),
    index('idx_alertas_cambios_academia_fecha').on(t.academiaId, t.fecha.desc()),
    check(
      'alertas_cambios_estado_valores_check',
      sql`${t.cantidadNinos} >= 1 and ${t.totalCambios} >= 1`,
    ),
  ],
);
