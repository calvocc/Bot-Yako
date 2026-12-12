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
import { equipos } from './organizacion';

/**
 * Cada `/pregunta` respondida: para el tope diario por equipo, para que el
 * entrenador califique (👍/👎) y para comparar proveedores y modelos con
 * respuestas reales.
 *
 * Solo se guarda la versión con alias ("J19"), nunca nombres de chicos: es
 * exactamente lo que vio la IA.
 */
export const consultasIa = pgTable(
  'consultas_ia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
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
  (t) => [index('idx_consultas_ia_equipo_fecha').on(t.equipoId, t.creadoEn)],
);
