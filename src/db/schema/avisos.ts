import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tipoAvisoEnum } from './enums';
import { usuarios } from './identidad';
import { equipos, personas } from './organizacion';
import { partidos } from './partidos';

/**
 * Los avisos de Comunidad para un acudiente (`usuarioId`) o para el propio niño
 * (`personaId`). Como en `publicaciones`, no se guarda el texto: se arma al
 * leerlo, con los permisos de ese momento. Así un permiso que se quita o un
 * partido que se corrige se reflejan solos.
 */
export const avisos = pgTable(
  'avisos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tipo: tipoAvisoEnum('tipo').notNull(),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id').references(() => equipos.id, { onDelete: 'cascade' }),
    partidoId: uuid('partido_id').references(() => partidos.id, { onDelete: 'cascade' }),
    /** El día del aviso en Colombia. En `partido`, el día del partido. */
    fecha: date('fecha').notNull(),
    /** Qué fotos y reacciones entran: las de `desde` (sin incluirlo) a `hasta`. */
    desde: timestamp('desde', { withTimezone: true }),
    hasta: timestamp('hasta', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    vistoEn: timestamp('visto_en', { withTimezone: true }),
    /** Cuándo toca escribirle por Telegram; `null` = nada por mandar. */
    enviarDesde: timestamp('enviar_desde', { withTimezone: true }),
    intentos: smallint('intentos').notNull().default(0),
    enviadoEn: timestamp('enviado_en', { withTimezone: true }),
    /** El mensaje de Telegram, para corregirlo sin mandar otro. */
    mensajeId: text('mensaje_id'),
    /** SHA-256 de lo que decía, para no tocarlo si la corrección no cambió nada. */
    textoHash: text('texto_hash'),
  },
  (t) => [
    // Cerrar otra vez un partido o repetir el resumen del día nunca duplica.
    uniqueIndex('uq_aviso_partido_usuario')
      .on(t.usuarioId, t.partidoId)
      .where(sql`tipo = 'partido'`),
    uniqueIndex('uq_aviso_partido_persona')
      .on(t.personaId, t.partidoId)
      .where(sql`tipo = 'partido'`),
    uniqueIndex('uq_aviso_fotos_usuario')
      .on(t.usuarioId, t.partidoId, t.fecha)
      .where(sql`tipo = 'fotos'`),
    uniqueIndex('uq_aviso_fotos_persona')
      .on(t.personaId, t.partidoId, t.fecha)
      .where(sql`tipo = 'fotos'`),
    uniqueIndex('uq_aviso_reacciones_usuario')
      .on(t.usuarioId, t.fecha)
      .where(sql`tipo = 'reacciones'`),
    uniqueIndex('uq_aviso_reacciones_persona')
      .on(t.personaId, t.fecha)
      .where(sql`tipo = 'reacciones'`),
    index('idx_avisos_usuario').on(t.usuarioId, t.creadoEn.desc()),
    index('idx_avisos_persona').on(t.personaId, t.creadoEn.desc()),
    index('idx_avisos_partido').on(t.partidoId),
    index('idx_avisos_equipo').on(t.equipoId),
    index('idx_avisos_por_enviar')
      .on(t.enviarDesde)
      .where(sql`${t.enviarDesde} is not null`),
    check('avisos_destino_check', sql`num_nonnulls(${t.usuarioId}, ${t.personaId}) = 1`),
    check(
      'avisos_partido_check',
      sql`(${t.tipo} = 'reacciones') = (${t.partidoId} is null) and (${t.partidoId} is null) = (${t.equipoId} is null)`,
    ),
    check(
      'avisos_ventana_check',
      sql`num_nonnulls(${t.desde}, ${t.hasta}) = case when ${t.tipo} = 'partido' then 0 else 2 end`,
    ),
  ],
);

/** Qué quiere recibir cada acudiente por Telegram; sin fila, todo. En Yako siempre quedan. */
export const avisosPreferencias = pgTable('avisos_preferencias', {
  usuarioId: uuid('usuario_id')
    .primaryKey()
    .references(() => usuarios.id, { onDelete: 'cascade' }),
  telegramPartido: boolean('telegram_partido').notNull().default(true),
  telegramDia: boolean('telegram_dia').notNull().default(true),
  actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
});
