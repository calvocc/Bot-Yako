import { index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { caraSesionEnum } from './enums';
import { usuarios } from './identidad';
import { personas } from './organizacion';

/**
 * Celular de un acudiente, anotado por la academia en la ficha del niño.
 * Cuando ese número entre a Yako por WhatsApp queda vinculado solo
 * (`usuario_id`). Sin cuenta todavía: `usuario_id` null.
 */
export const acudientesContacto = pgTable(
  'acudientes_contacto',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    /** Formato E.164, por ejemplo +573101234567. */
    celular: text('celular').notNull(),
    nombre: text('nombre').notNull(),
    parentesco: text('parentesco'),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    anotadoPor: uuid('anotado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('acudientes_contacto_persona_celular_key').on(t.personaId, t.celular),
    // Para vincular al entrar: "¿este número es acudiente de algún niño?".
    index('idx_acudientes_contacto_celular').on(t.celular),
  ],
);

/**
 * Sesión del panel web. Solo se guarda el hash del token: quien lea la base
 * no puede entrar con él. Vence a los 30 días (academia) o 90 (familia), y
 * se renueva al usarla.
 */
export const sesiones = pgTable(
  'sesiones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    /** SHA-256 del token, en hexadecimal. */
    tokenHash: text('token_hash').notNull().unique(),
    cara: caraSesionEnum('cara').notNull(),
    dispositivo: text('dispositivo'),
    venceEn: timestamp('vence_en', { withTimezone: true }).notNull(),
    ultimoUsoEn: timestamp('ultimo_uso_en', { withTimezone: true }).notNull().defaultNow(),
    revocadaEn: timestamp('revocada_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_sesiones_usuario').on(t.usuarioId)],
);
