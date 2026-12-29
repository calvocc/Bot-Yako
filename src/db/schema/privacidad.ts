import { boolean, index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { estadoSolicitudPrivacidadEnum, tipoSolicitudPrivacidadEnum } from './enums';
import { usuarios } from './identidad';
import { academias, personas } from './organizacion';

/**
 * Solicitudes formales de derechos de Habeas Data (Ley 1581 de 2012 — art. 15):
 * supresión, rectificación o revocatoria de autorización de datos de menores o
 * del propio acudiente. Conserva trazabilidad de radicado, plazo legal de 15 días
 * hábiles y respuesta de la academia sin destruir integridad histórica ni contable.
 */
export const solicitudesPrivacidad = pgTable(
  'solicitudes_privacidad',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    radicado: text('radicado').notNull().unique(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'set null' }),
    tipo: tipoSolicitudPrivacidadEnum('tipo').notNull(),
    motivo: text('motivo').notNull(),
    estado: estadoSolicitudPrivacidadEnum('estado').notNull().default('pendiente'),
    plazoLegalEn: timestamp('plazo_legal_en', { withTimezone: true }).notNull(),
    respuesta: text('respuesta'),
    anonimizado: boolean('anonimizado').notNull().default(false),
    resueltoPor: uuid('resuelto_por').references(() => usuarios.id, { onDelete: 'set null' }),
    resueltoEn: timestamp('resuelto_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_solicitudes_privacidad_academia').on(t.academiaId, t.estado, t.creadoEn),
    index('idx_solicitudes_privacidad_usuario').on(t.usuarioId, t.creadoEn),
    index('idx_solicitudes_privacidad_persona').on(t.personaId),
  ],
);

/**
 * Los términos que aceptó la academia, por versión. Desde la `v2` confirma que
 * tiene la autorización de los jugadores, y quien registra ve sus nombres completos.
 */
export const terminosAceptados = pgTable(
  'terminos_aceptados',
  {
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    version: text('version').notNull(),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    aceptadoEn: timestamp('aceptado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.academiaId, t.version] })],
).enableRLS();
