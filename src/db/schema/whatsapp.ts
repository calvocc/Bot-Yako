import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { paquetesAnuncios } from './anuncios';
import { estadoEnvioWhatsappEnum, formaEnvioWhatsappEnum, tipoEnvioWhatsappEnum } from './enums';
import { usuarios } from './identidad';
import { academias } from './organizacion';

/** Si cada quien aceptó avisos por WhatsApp, cuáles, y cuándo escribió por última vez. */
export const whatsappPermisos = pgTable('whatsapp_permisos', {
  usuarioId: uuid('usuario_id')
    .primaryKey()
    .references(() => usuarios.id, { onDelete: 'cascade' }),
  /** Abre 24 horas en las que se le puede escribir sin plantilla. */
  ultimoMensajeEn: timestamp('ultimo_mensaje_en', { withTimezone: true }),
  /** `null` = todavía no ha contestado: no se le escribe. */
  acepta: boolean('acepta'),
  respondidoEn: timestamp('respondido_en', { withTimezone: true }),
  /** Qué texto vio al contestar (`VERSION_PERMISO`). */
  versionTexto: smallint('version_texto'),
  partido: boolean('partido').notNull().default(true),
  cobros: boolean('cobros').notNull().default(true),
  comunicados: boolean('comunicados').notNull().default(true),
  /** Publicidad, aparte de los avisos. `null` = no ha contestado: no se le manda. */
  anuncios: boolean('anuncios'),
  anunciosRespondidoEn: timestamp('anuncios_respondido_en', { withTimezone: true }),
  /** Qué texto vio al contestar (`VERSION_ANUNCIOS`). */
  anunciosVersion: smallint('anuncios_version'),
});

/**
 * Los avisos que salen por WhatsApp: uno por persona y novedad. No guardan el
 * texto ni nombres: se arman al salir. Varias filas pueden ir en un mismo mensaje.
 */
export const whatsappEnvios = pgTable(
  'whatsapp_envios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    tipo: tipoEnvioWhatsappEnum('tipo').notNull(),
    /** De qué trata: el partido, la cuenta, el pago o el comunicado. */
    referencia: text('referencia').notNull(),
    estado: estadoEnvioWhatsappEnum('estado').notNull().default('pendiente'),
    /** Cómo salió, o cómo tiene que salir si Meta devolvió el primer intento. */
    forma: formaEnvioWhatsappEnum('forma'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    /** Cuándo toca mandarlo; `null` = nada por mandar. */
    enviarDesde: timestamp('enviar_desde', { withTimezone: true }),
    intentos: smallint('intentos').notNull().default(0),
    enviadoEn: timestamp('enviado_en', { withTimezone: true }),
    mensajeId: text('mensaje_id'),
    /** Gastó un mensaje de la bolsa de la academia. Solo en una fila por mensaje. */
    gastadoEn: timestamp('gastado_en', { withTimezone: true }),
    /** Solo en los anuncios: el paquete que lo pagó; nulo si salió del plan del mes. */
    paqueteId: uuid('paquete_id').references(() => paquetesAnuncios.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('uq_whatsapp_envios_novedad').on(t.usuarioId, t.tipo, t.referencia),
    index('idx_whatsapp_envios_gasto')
      .on(t.academiaId, t.gastadoEn)
      .where(sql`${t.gastadoEn} is not null`),
    index('idx_whatsapp_envios_academia').on(t.academiaId),
    index('idx_whatsapp_envios_creado').on(t.creadoEn),
    index('idx_whatsapp_envios_paquete').on(t.paqueteId),
    index('idx_whatsapp_envios_mensaje')
      .on(t.mensajeId)
      .where(sql`${t.mensajeId} is not null`),
    index('idx_whatsapp_envios_por_enviar')
      .on(t.enviarDesde)
      .where(sql`${t.enviarDesde} is not null`),
  ],
);
