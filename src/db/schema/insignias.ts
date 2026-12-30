import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { usuarios } from './identidad';
import { academias, jugadores } from './organizacion';
import { partidos } from './partidos';

/**
 * Una fila por nivel alcanzado (1 = Promesa … 5 = Leyenda). Los puntos no se
 * guardan: salen de asistencias y partidos. Esto sirve para el historial, para
 * no bajar a nadie de un nivel ya ganado y para avisar cada subida una vez.
 */
export const insigniasNiveles = pgTable(
  'insignias_niveles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jugadorId: uuid('jugador_id')
      .notNull()
      .references(() => jugadores.id, { onDelete: 'cascade' }),
    temporada: smallint('temporada').notNull(),
    nivel: smallint('nivel').notNull(),
    /** True si este nivel se alcanzó solo gracias a retos de posición (Plus): no sube el ranking. */
    soloPersonal: boolean('solo_personal').notNull().default(false),
    alcanzadoEn: timestamp('alcanzado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('insignias_niveles_jugador_key').on(t.jugadorId, t.temporada, t.nivel),
    check('insignias_niveles_nivel_check', sql`${t.nivel} between 1 and 5`),
  ],
);

/** Insignias sueltas ganadas (`src/insignias/logros.ts`), una vez por temporada. */
export const insigniasLogros = pgTable(
  'insignias_logros',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    jugadorId: uuid('jugador_id')
      .notNull()
      .references(() => jugadores.id, { onDelete: 'cascade' }),
    temporada: smallint('temporada').notNull(),
    logro: text('logro').notNull(),
    fecha: date('fecha').notNull(),
    /** Puntos congelados al ganar la insignia: editar el catálogo después no los altera. */
    puntosGanados: integer('puntos_ganados').notNull().default(0),
    partidoId: uuid('partido_id').references(() => partidos.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('insignias_logros_jugador_key').on(t.jugadorId, t.temporada, t.logro),
    index('idx_insignias_logros_partido').on(t.partidoId),
  ],
);

/** Ajustes de la academia; sin fila aplican los de `src/insignias/`. */
export const configuracionInsignias = pgTable(
  'configuracion_insignias',
  {
    academiaId: uuid('academia_id')
      .primaryKey()
      .references(() => academias.id, { onDelete: 'cascade' }),
    /** Si las familias ven la lista de niveles del equipo. */
    rankingActivo: boolean('ranking_activo').notNull().default(true),
    pctPlata: smallint('pct_plata').notNull().default(15),
    pctOro: smallint('pct_oro').notNull().default(35),
    pctPlatino: smallint('pct_platino').notNull().default(55),
    pctDiamante: smallint('pct_diamante').notNull().default(75),
    /** Cuánto suma cada cosa (`src/insignias/valores.ts`); null = los de Yako. */
    puntos: jsonb('puntos'),
    actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'configuracion_insignias_umbrales_check',
      sql`${t.pctPlata} >= 1 and ${t.pctPlata} < ${t.pctOro} and ${t.pctOro} < ${t.pctPlatino} and ${t.pctPlatino} < ${t.pctDiamante} and ${t.pctDiamante} <= 100`,
    ),
  ],
);
