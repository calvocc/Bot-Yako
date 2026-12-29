import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tipoAvisoEnum, tipoAvisoStaffEnum } from './enums';
import { usuarios } from './identidad';
import { academias, equipos, personas } from './organizacion';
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
    // Los de `registrar`, dichos sin nombrarlo: un valor nuevo del enum no se puede
    // usar en la migración que lo crea, y convertido a texto no sirve en un índice.
    uniqueIndex('uq_aviso_registrar_partido')
      .on(t.usuarioId, t.partidoId)
      .where(sql`tipo not in ('partido', 'fotos', 'reacciones') and partido_id is not null`),
    uniqueIndex('uq_aviso_registrar_temporada')
      .on(t.usuarioId, t.equipoId)
      .where(sql`partido_id is null and equipo_id is not null`),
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
      // Como texto: un valor nuevo del enum no se puede usar en la migración que lo crea.
      sql`case ${t.tipo}::text when 'reacciones' then num_nonnulls(${t.partidoId}, ${t.equipoId}) = 0 when 'registrar' then ${t.equipoId} is not null else num_nonnulls(${t.partidoId}, ${t.equipoId}) = 2 end`,
    ),
    check(
      'avisos_ventana_check',
      sql`num_nonnulls(${t.desde}, ${t.hasta}) = case when ${t.tipo}::text in ('partido', 'registrar') then 0 else 2 end`,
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

/** Las cuentas de la semana, congeladas el lunes: son totales, sin nombres. */
export interface DatosCartera {
  entro: number;
  atrasados: number;
}

/**
 * Los avisos del personal de una academia: uno por persona y novedad. Tampoco
 * guardan su texto, y al leerlos se vuelven a mirar los permisos y los equipos
 * de esa persona. `referencia` dice de qué trata (el partido, la foto, el día…).
 */
export const avisosStaff = pgTable(
  'avisos_staff',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    tipo: tipoAvisoStaffEnum('tipo').notNull(),
    referencia: text('referencia').notNull(),
    /** Nulo cuando no es de un solo equipo. */
    equipoId: uuid('equipo_id').references(() => equipos.id, { onDelete: 'cascade' }),
    /** El día de la novedad en Colombia. */
    fecha: date('fecha').notNull(),
    /** Solo en `cartera`. */
    datos: jsonb('datos').$type<DatosCartera>(),
    /** Sale por Telegram a cualquier hora: la foto denunciada por un caso grave. */
    urgente: boolean('urgente').notNull().default(false),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    vistoEn: timestamp('visto_en', { withTimezone: true }),
    /** Cuándo toca escribirle por Telegram; `null` = nada por mandar. */
    enviarDesde: timestamp('enviar_desde', { withTimezone: true }),
    intentos: smallint('intentos').notNull().default(0),
    enviadoEn: timestamp('enviado_en', { withTimezone: true }),
    mensajeId: text('mensaje_id'),
    textoHash: text('texto_hash'),
  },
  (t) => [
    // Volver a buscar novedades nunca repite un aviso.
    uniqueIndex('uq_avisos_staff_novedad').on(t.usuarioId, t.academiaId, t.tipo, t.referencia),
    index('idx_avisos_staff_usuario').on(t.usuarioId, t.academiaId, t.creadoEn.desc()),
    index('idx_avisos_staff_academia').on(t.academiaId),
    index('idx_avisos_staff_equipo').on(t.equipoId),
    index('idx_avisos_staff_por_enviar')
      .on(t.enviarDesde)
      .where(sql`${t.enviarDesde} is not null`),
  ],
);

/** Lo que cada persona apagó por Telegram en cada academia; sin fila, nada. */
export const avisosStaffPreferencias = pgTable(
  'avisos_staff_preferencias',
  {
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    apagados: text('apagados')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.usuarioId, t.academiaId] }),
    index('idx_avisos_staff_preferencias_academia').on(t.academiaId),
  ],
);
