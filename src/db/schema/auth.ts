import { sql } from 'drizzle-orm';
import { bigint, boolean, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { canalMensajeriaEnum, estadoIntentoIngresoEnum, propositoRetoPasskeyEnum } from './enums';
import { usuarios } from './identidad';

/**
 * Intento temporal (5 min) de ingreso sin contraseña al panel web.
 *
 * Agnóstico del canal: hoy se aprueba desde Telegram (`/start login_<codigo>`
 * + botón de confirmación) y mañana desde WhatsApp (`YAKO <codigo>`). El
 * `secretoHash` garantiza que solo el navegador/servidor que inició el intento
 * puede consultar su estado o canjearlo por una sesión.
 */
export const intentosIngreso = pgTable(
  'intentos_ingreso',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    canal: canalMensajeriaEnum('canal').notNull().default('telegram'),
    codigo: text('codigo').notNull().unique(),
    /** SHA-256 del secreto efímero entregado únicamente a quien abrió el intento. */
    secretoHash: text('secreto_hash').notNull().unique(),
    estado: estadoIntentoIngresoEnum('estado').notNull().default('pendiente'),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    /** Telegram user id o número E.164 de WhatsApp que aprobó/rechazó el intento. */
    identificadorOrigen: text('identificador_origen'),
    /** User-Agent o etiqueta del navegador, mostrada en el mensaje de confirmación. */
    dispositivo: text('dispositivo'),
    venceEn: timestamp('vence_en', { withTimezone: true }).notNull(),
    resueltoEn: timestamp('resuelto_en', { withTimezone: true }),
    consumidoEn: timestamp('consumido_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_intentos_ingreso_vence').on(t.venceEn),
    index('idx_intentos_ingreso_usuario').on(t.usuarioId),
  ],
);

/**
 * Credenciales WebAuthn (huella / Face ID / llave de seguridad) registradas por
 * el usuario. Completamente independientes del canal de mensajería.
 */
export const passkeys = pgTable(
  'passkeys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    /** `credential.id` en base64url devuelto por el autenticador WebAuthn. */
    credencialId: text('credencial_id').notNull().unique(),
    /** Clave pública COSE codificada en base64url. */
    clavePublica: text('clave_publica').notNull(),
    /** Contador de firmas para detección de clonado (WebAuthn). */
    contador: bigint('contador', { mode: 'number' }).notNull().default(0),
    transports: text('transports')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** `'singleDevice'` o `'multiDevice'`. */
    tipoDispositivo: text('tipo_dispositivo').notNull().default('singleDevice'),
    respaldada: boolean('respaldada').notNull().default(false),
    dispositivo: text('dispositivo'),
    ultimoUsoEn: timestamp('ultimo_uso_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_passkeys_usuario').on(t.usuarioId)],
);

/**
 * Reto criptográfico WebAuthn de un solo uso (TTL 5 min). Guardado en Postgres
 * para soportar varias réplicas sin depender de Redis y consumirse atómicamente.
 */
export const retosPasskey = pgTable(
  'retos_passkey',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposito: propositoRetoPasskeyEnum('proposito').notNull(),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    challenge: text('challenge').notNull().unique(),
    venceEn: timestamp('vence_en', { withTimezone: true }).notNull(),
    usadoEn: timestamp('usado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_retos_passkey_vence').on(t.venceEn)],
);
