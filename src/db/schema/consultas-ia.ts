import {
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { usuarios } from './identidad';
import { academias, equipos } from './organizacion';

/**
 * Cada pregunta a la IA respondida: para los topes diarios, para que el
 * entrenador califique (👍/👎) y para comparar proveedores y modelos con
 * respuestas reales.
 *
 * Solo se guarda la versión con alias ("J19"), nunca nombres de chicos: es
 * exactamente lo que vio la IA.
 */
export type AudienciaIa = 'staff' | 'familia';

export const consultasIa = pgTable(
  'consultas_ia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    /** Quién preguntó: para el tope por familia. Se borra con el usuario. */
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    /** 'staff' (todo el equipo) o 'familia' (solo su hijo): cada una con su tope. */
    audiencia: text('audiencia').$type<AudienciaIa>().notNull().default('staff'),
    proveedor: text('proveedor').notNull(),
    modelo: text('modelo').notNull(),
    preguntaAnonima: text('pregunta_anonima').notNull(),
    respuestaAnonima: text('respuesta_anonima').notNull(),
    herramientasUsadas: jsonb('herramientas_usadas').notNull().$type<string[]>(),
    tokensEntrada: integer('tokens_entrada').notNull(),
    tokensSalida: integer('tokens_salida').notNull(),
    latenciaMs: integer('latencia_ms').notNull(),
    /** 1 = 👍, -1 = 👎, null = sin calificar. */
    calificacion: smallint('calificacion'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_consultas_ia_equipo_fecha').on(t.equipoId, t.creadoEn),
    index('idx_consultas_ia_usuario_fecha').on(t.usuarioId, t.creadoEn),
  ],
);

/**
 * Preguntas del director a la IA a nivel academia (deporte agregado, cartera,
 * retención y actividad de entrenadores). Tabla separada para mantener
 * `consultas_ia` intacta (regla §0) y tener cuota diaria independiente por
 * academia. Igual que `consultas_ia`, guarda solo la versión anonimizada.
 */
export const consultasIaAcademia = pgTable(
  'consultas_ia_academia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    proveedor: text('proveedor').notNull(),
    modelo: text('modelo').notNull(),
    preguntaAnonima: text('pregunta_anonima').notNull(),
    respuestaAnonima: text('respuesta_anonima').notNull(),
    herramientasUsadas: jsonb('herramientas_usadas').notNull().$type<string[]>(),
    tokensEntrada: integer('tokens_entrada').notNull(),
    tokensSalida: integer('tokens_salida').notNull(),
    latenciaMs: integer('latencia_ms').notNull(),
    /** 1 = 👍, -1 = 👎, null = sin calificar. */
    calificacion: smallint('calificacion'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_consultas_ia_academia_fecha').on(t.academiaId, t.creadoEn)],
);
