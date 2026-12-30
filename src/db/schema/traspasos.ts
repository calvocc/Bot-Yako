import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { usuarios } from './identidad';
import { academias, equipos, jugadores, personas } from './organizacion';
import { partidos } from './partidos';

/**
 * Un equipo de familias que invita a su academia. El enlace lo saca el dueño; la
 * dirección lo pide, cada familia dice si pasa lo de su hijo y ahí se copia. El
 * equipo de las familias nunca cambia.
 */
export const traspasosEquipo = pgTable(
  'traspasos_equipo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    /** El del enlace. No es el código del equipo: con ese se entra como familia. */
    token: text('token').notNull().unique(),
    /** `abierto`: nadie lo ha pedido. `pedido`: las familias están respondiendo. */
    estado: text('estado', { enum: ['abierto', 'pedido', 'recibido', 'cancelado'] })
      .notNull()
      .default('abierto'),
    /** La academia que lo pidió. */
    academiaId: uuid('academia_id').references(() => academias.id, { onDelete: 'cascade' }),
    /** La copia, en la academia. */
    equipoDestinoId: uuid('equipo_destino_id').references(() => equipos.id, {
      onDelete: 'set null',
    }),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    pedidoPor: uuid('pedido_por').references(() => usuarios.id, { onDelete: 'set null' }),
    pedidoEn: timestamp('pedido_en', { withTimezone: true }),
    recibidoPor: uuid('recibido_por').references(() => usuarios.id, { onDelete: 'set null' }),
    recibidoEn: timestamp('recibido_en', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_traspasos_equipo_vigente')
      .on(t.equipoId)
      .where(sql`${t.estado} <> 'cancelado'`),
    index('idx_traspasos_equipo_academia').on(t.academiaId, t.estado),
    index('idx_traspasos_equipo_destino').on(t.equipoDestinoId),
    index('idx_traspasos_equipo_creado_por').on(t.creadoPor),
    index('idx_traspasos_equipo_pedido_por').on(t.pedidoPor),
    index('idx_traspasos_equipo_recibido_por').on(t.recibidoPor),
    check(
      'traspasos_equipo_estado_check',
      sql`${t.estado} in ('abierto', 'pedido', 'recibido', 'cancelado')`,
    ),
    check(
      'traspasos_equipo_academia_check',
      sql`${t.estado} not in ('pedido', 'recibido') or ${t.academiaId} is not null`,
    ),
  ],
).enableRLS();

/** Lo que respondió la familia de cada niño, y quién es ese niño en la academia. */
export const traspasosNinos = pgTable(
  'traspasos_ninos',
  {
    traspasoId: uuid('traspaso_id')
      .notNull()
      .references(() => traspasosEquipo.id, { onDelete: 'cascade' }),
    /** Su ficha en el equipo de las familias. */
    jugadorId: uuid('jugador_id')
      .notNull()
      .references(() => jugadores.id, { onDelete: 'cascade' }),
    permitido: boolean('permitido').notNull(),
    decididoPor: uuid('decidido_por').references(() => usuarios.id, { onDelete: 'set null' }),
    decididoEn: timestamp('decidido_en', { withTimezone: true }).notNull().defaultNow(),
    /** Las dos personas son el mismo niño: su plan pagado vale en ambas. */
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'set null' }),
    personaDestinoId: uuid('persona_destino_id').references(() => personas.id, {
      onDelete: 'set null',
    }),
    jugadorDestinoId: uuid('jugador_destino_id').references(() => jugadores.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    primaryKey({ columns: [t.traspasoId, t.jugadorId] }),
    index('idx_traspasos_ninos_jugador').on(t.jugadorId),
    index('idx_traspasos_ninos_persona').on(t.personaId),
    index('idx_traspasos_ninos_persona_destino').on(t.personaDestinoId),
    index('idx_traspasos_ninos_jugador_destino').on(t.jugadorDestinoId),
    index('idx_traspasos_ninos_decidido_por').on(t.decididoPor),
  ],
).enableRLS();

/**
 * Los partidos de la academia que llegaron con un traspaso. Se ven, pero no dan puntos
 * ni cambian el ranking, y tampoco se le pagan a nadie del personal.
 */
export const partidosTraidos = pgTable(
  'partidos_traidos',
  {
    partidoId: uuid('partido_id')
      .primaryKey()
      .references(() => partidos.id, { onDelete: 'cascade' }),
    traspasoId: uuid('traspaso_id').references(() => traspasosEquipo.id, {
      onDelete: 'set null',
    }),
    traidoEn: timestamp('traido_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_partidos_traidos_traspaso').on(t.traspasoId)],
).enableRLS();
