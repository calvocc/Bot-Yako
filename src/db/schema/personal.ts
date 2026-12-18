import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { estadoPersonalAcademiaEnum, rolEquipoEnum } from './enums';
import { usuarios } from './identidad';
import { academias, equipos } from './organizacion';

/**
 * Ficha de cada entrenador o miembro del staff de la academia.
 *
 * Puede existir antes de que la persona cree o vincule su cuenta de Yako
 * (`usuarioId = null`, `estado = 'pendiente'`), con sus permisos por módulo
 * y sus equipos ya preasignados. Al aceptar la invitación se vincula su
 * `usuarioId` y se sincronizan sus filas en `usuarios_equipos`.
 */
export const academiaPersonal = pgTable(
  'academia_personal',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    nombre: text('nombre').notNull(),
    cargo: text('cargo'),
    celular: text('celular'),
    correo: text('correo'),
    notas: text('notas'),
    estado: estadoPersonalAcademiaEnum('estado').notNull().default('pendiente'),
    rolBase: rolEquipoEnum('rol_base').notNull().default('editor'),
    todosLosEquipos: boolean('todos_los_equipos').notNull().default(false),
    permisos: jsonb('permisos').$type<string[]>().notNull().default([]),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    activadoEn: timestamp('activado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_academia_personal_academia').on(t.academiaId, t.estado),
    index('idx_academia_personal_usuario').on(t.usuarioId),
    uniqueIndex('academia_personal_academia_usuario_key')
      .on(t.academiaId, t.usuarioId)
      .where(sql`${t.usuarioId} is not null`),
  ],
);

/**
 * Equipos explícitamente asignados a una ficha de personal (cuando
 * `todosLosEquipos` es `false` o para designar entrenadores responsables
 * de cada equipo). Se puede configurar desde antes de activar la cuenta.
 */
export const academiaPersonalEquipos = pgTable(
  'academia_personal_equipos',
  {
    personalId: uuid('personal_id')
      .notNull()
      .references(() => academiaPersonal.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    rolEquipo: rolEquipoEnum('rol_equipo').notNull().default('editor'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.personalId, t.equipoId] }),
    index('idx_academia_personal_equipos_equipo').on(t.equipoId),
  ],
);

/**
 * Enlace web y código legible (`YAKO-XXXXXX`) para que un miembro del staff
 * en estado `pendiente` vincule su cuenta real de Yako (desde el panel web o
 * desde Telegram con `/unirme`).
 */
export const academiaPersonalInvitaciones = pgTable(
  'academia_personal_invitaciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personalId: uuid('personal_id')
      .notNull()
      .references(() => academiaPersonal.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    codigo: text('codigo').notNull().unique(),
    expiraEn: timestamp('expira_en', { withTimezone: true }).notNull(),
    canjeadaEn: timestamp('canjeada_en', { withTimezone: true }),
    revocadaEn: timestamp('revocada_en', { withTimezone: true }),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_academia_personal_inv_personal').on(t.personalId),
    index('idx_academia_personal_inv_codigo').on(t.codigo),
  ],
);

export const academiaPersonalRelations = relations(academiaPersonal, ({ one, many }) => ({
  academia: one(academias, { fields: [academiaPersonal.academiaId], references: [academias.id] }),
  usuario: one(usuarios, { fields: [academiaPersonal.usuarioId], references: [usuarios.id] }),
  equipos: many(academiaPersonalEquipos),
  invitaciones: many(academiaPersonalInvitaciones),
}));

export const academiaPersonalEquiposRelations = relations(academiaPersonalEquipos, ({ one }) => ({
  personal: one(academiaPersonal, {
    fields: [academiaPersonalEquipos.personalId],
    references: [academiaPersonal.id],
  }),
  equipo: one(equipos, { fields: [academiaPersonalEquipos.equipoId], references: [equipos.id] }),
}));

export const academiaPersonalInvitacionesRelations = relations(
  academiaPersonalInvitaciones,
  ({ one }) => ({
    personal: one(academiaPersonal, {
      fields: [academiaPersonalInvitaciones.personalId],
      references: [academiaPersonal.id],
    }),
  }),
);
