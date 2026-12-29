import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { usuarios } from './identidad';
import { personas } from './organizacion';
import { accesosJugador, sesiones } from './panel';

/**
 * Un navegador donde alguien prendió los avisos: el de un adulto (`usuarioId`) o el
 * del niño (`personaId`). Va atado a su sesión: al salir de Yako deja de sonar.
 */
export const pushDispositivos = pgTable(
  'push_dispositivos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'cascade' }),
    sesionId: uuid('sesion_id').references(() => sesiones.id, { onDelete: 'cascade' }),
    accesoId: uuid('acceso_id').references(() => accesosJugador.id, { onDelete: 'cascade' }),
    /** A dónde se manda y con qué se cifra: lo da el navegador. */
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    /** "Android, Chrome", "iPhone": para reconocerlo en los ajustes. */
    nombre: text('nombre').notNull(),
    /** Lo abrió desde el ícono, no en el navegador. */
    instalada: boolean('instalada').notNull().default(false),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_push_dispositivos_usuario').on(t.usuarioId),
    index('idx_push_dispositivos_persona').on(t.personaId),
    index('idx_push_dispositivos_sesion').on(t.sesionId),
    index('idx_push_dispositivos_acceso').on(t.accesoId),
    check(
      'push_dispositivos_dueno_check',
      sql`(${t.usuarioId} is not null and ${t.sesionId} is not null and ${t.personaId} is null and ${t.accesoId} is null)
        or (${t.personaId} is not null and ${t.accesoId} is not null and ${t.usuarioId} is null and ${t.sesionId} is null)`,
    ),
  ],
);

/**
 * Lo que está por sonar en los navegadores de una persona. Igual que en `avisos`,
 * no se guarda lo que dice: se arma al salir. Solo los de un torneo llevan su
 * texto, que es el mismo para todo el equipo y no nombra a ningún niño.
 */
export const pushEnvios = pgTable(
  'push_envios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'cascade' }),
    tipo: text('tipo').notNull(),
    referencia: text('referencia').notNull(),
    texto: text('texto'),
    /** Suena también de noche: la foto denunciada por un caso grave. */
    urgente: boolean('urgente').notNull().default(false),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    /** `null` = nada por mandar. */
    enviarDesde: timestamp('enviar_desde', { withTimezone: true }),
    intentos: smallint('intentos').notNull().default(0),
    enviadoEn: timestamp('enviado_en', { withTimezone: true }),
    /** SHA-256 de lo que decía: si al corregirlo no cambió, no se manda otra vez. */
    textoHash: text('texto_hash'),
  },
  (t) => [
    uniqueIndex('uq_push_envios_usuario')
      .on(t.usuarioId, t.tipo, t.referencia)
      .where(sql`usuario_id is not null`),
    uniqueIndex('uq_push_envios_persona')
      .on(t.personaId, t.tipo, t.referencia)
      .where(sql`persona_id is not null`),
    index('idx_push_envios_por_enviar')
      .on(t.enviarDesde)
      .where(sql`${t.enviarDesde} is not null`),
    index('idx_push_envios_creado').on(t.creadoEn),
    check('push_envios_destino_check', sql`num_nonnulls(${t.usuarioId}, ${t.personaId}) = 1`),
  ],
);

/**
 * Por dónde quiere cada persona sus avisos. Puede prender varios o ninguno. Lo de
 * WhatsApp vive en `whatsapp_permisos`, porque ahí es un permiso. Sin fila, o con
 * `telegram` en `null`, no ha escogido: le llegan por Telegram los que no salieron
 * por WhatsApp.
 */
export const avisosCanales = pgTable('avisos_canales', {
  usuarioId: uuid('usuario_id')
    .primaryKey()
    .references(() => usuarios.id, { onDelete: 'cascade' }),
  /** En sus navegadores (`push_dispositivos`). */
  yako: boolean('yako').notNull().default(true),
  /** El de los avisos de familia. */
  telegram: boolean('telegram'),
  /** El de los avisos del personal: apagar uno no apaga el otro. */
  telegramStaff: boolean('telegram_staff'),
  /** Los de partidos y fotos están en `avisos_preferencias`. */
  cobros: boolean('cobros').notNull().default(true),
  comunicados: boolean('comunicados').notNull().default(true),
  actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
});
