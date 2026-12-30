import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { usuarios } from './identidad';

/**
 * Personas autorizadas para administrar Yako desde `/admin`, además de los
 * UUIDs definidos en `YAKO_SUPERADMINS`. Si `revocadoEn` tiene fecha, el
 * acceso quedó revocado pero se conserva el rastro histórico.
 */
export const superadmins = pgTable('superadmins', {
  usuarioId: uuid('usuario_id')
    .primaryKey()
    .references(() => usuarios.id, { onDelete: 'cascade' }),
  agregadoPor: uuid('agregado_por').references(() => usuarios.id, { onDelete: 'set null' }),
  creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  revocadoEn: timestamp('revocado_en', { withTimezone: true }),
}).enableRLS();

/**
 * Bitácora de cambios hechos desde la administración interna de Yako (`/admin`).
 * Registra quién hizo qué y cuándo para auditoría.
 */
export const adminCambios = pgTable(
  'admin_cambios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    accion: text('accion').notNull(),
    entidad: text('entidad').notNull(),
    entidadId: uuid('entidad_id'),
    resumen: text('resumen').notNull(),
    detalle: jsonb('detalle').$type<Record<string, unknown>>(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_admin_cambios_fecha').on(t.creadoEn.desc())],
).enableRLS();

/**
 * Biblioteca de retos administrada por Yako (Entrega B de `docs/yako-administracion.md`).
 * `posiciones = []` aplica a todas las posiciones; de lo contrario restringe a
 * `arquero`, `defensa`, `medio` y/o `delantero`.
 */
export const retosCatalogo = pgTable(
  'retos_catalogo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nombre: text('nombre').notNull(),
    comoSeHace: text('como_se_hace').notNull(),
    posiciones: text('posiciones')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** `todas`, `6_11` o `12_17`. */
    edad: text('edad').notNull().default('todas'),
    meta: integer('meta').notNull().default(1),
    /** `repeticiones`, `minutos`, `dias` o `una_vez`. */
    unidad: text('unidad').notNull().default('repeticiones'),
    /** Por defecto 10 un reto normal, 20 el reto de la semana. */
    puntos: integer('puntos').notNull().default(10),
    esDestacado: boolean('es_destacado').notNull().default(false),
    archivadoEn: timestamp('archivado_en', { withTimezone: true }),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('retos_catalogo_meta_check', sql`${t.meta} >= 1`),
    check('retos_catalogo_puntos_check', sql`${t.puntos} between 0 and 500`),
    check('retos_catalogo_edad_check', sql`${t.edad} in ('todas', '6_11', '12_17')`),
    check(
      'retos_catalogo_unidad_check',
      sql`${t.unidad} in ('repeticiones', 'minutos', 'dias', 'una_vez')`,
    ),
  ],
).enableRLS();

/**
 * Catálogo de insignias en base de datos. Se siembra con las 12 insignias
 * existentes de `src/insignias/logros.ts` (en 0 puntos). Cambiar o archivar
 * una insignia nunca borra filas de `insignias_logros` ni baja puntos/niveles.
 */
export const insigniasCatalogo = pgTable(
  'insignias_catalogo',
  {
    clave: text('clave').primaryKey(),
    nombre: text('nombre').notNull(),
    /** `balon`, `escudo`, `mano`, `arco`, `rayo` o `corona`. */
    icono: text('icono').notNull().default('balon'),
    /** `partido`, `sorpresa` o `racha`. */
    categoria: text('categoria').notNull().default('partido'),
    posiciones: text('posiciones')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    metrica: text('metrica').notNull(),
    cantidad: integer('cantidad').notNull().default(1),
    /** `partido`, `semana`, `mes` o `temporada`. */
    ventana: text('ventana').notNull().default('partido'),
    puntos: integer('puntos').notNull().default(0),
    sorpresa: boolean('sorpresa').notNull().default(false),
    delSistema: boolean('del_sistema').notNull().default(false),
    archivadaEn: timestamp('archivada_en', { withTimezone: true }),
    reglaDesde: date('regla_desde'),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('insignias_catalogo_cantidad_check', sql`${t.cantidad} >= 1`),
    check('insignias_catalogo_puntos_check', sql`${t.puntos} between 0 and 500`),
    check(
      'insignias_catalogo_categoria_check',
      sql`${t.categoria} in ('partido', 'sorpresa', 'racha')`,
    ),
    check(
      'insignias_catalogo_ventana_check',
      sql`${t.ventana} in ('partido', 'semana', 'mes', 'temporada')`,
    ),
  ],
).enableRLS();

/**
 * Programación semanal de retos e insignia sorpresa (clave = lunes `YYYY-MM-DD`).
 * La semana que ya empezó no se edita. Si una casilla queda vacía, Yako elige
 * automáticamente un reto de la biblioteca que lleve más tiempo sin salir.
 */
export const retosSemana = pgTable('retos_semana', {
  semana: date('semana').primaryKey(),
  retoSemanaId: uuid('reto_semana_id').references(() => retosCatalogo.id, {
    onDelete: 'set null',
  }),
  retoArqueroId: uuid('reto_arquero_id').references(() => retosCatalogo.id, {
    onDelete: 'set null',
  }),
  retoDefensaId: uuid('reto_defensa_id').references(() => retosCatalogo.id, {
    onDelete: 'set null',
  }),
  retoMedioId: uuid('reto_medio_id').references(() => retosCatalogo.id, {
    onDelete: 'set null',
  }),
  retoDelanteroId: uuid('reto_delantero_id').references(() => retosCatalogo.id, {
    onDelete: 'set null',
  }),
  insigniaSorpresaClave: text('insignia_sorpresa_clave').references(() => insigniasCatalogo.clave, {
    onDelete: 'set null',
  }),
  actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, {
    onDelete: 'set null',
  }),
  actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();
