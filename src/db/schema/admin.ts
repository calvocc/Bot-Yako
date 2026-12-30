import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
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
