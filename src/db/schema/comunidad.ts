import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  pgTable,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tipoPublicacionEnum, tipoReaccionEnum } from './enums';
import { usuarios } from './identidad';
import { equipos, jugadores, personas } from './organizacion';
import { partidos } from './partidos';

/**
 * Una entrada del muro del equipo. No guarda el contenido: el marcador, lo que
 * hizo cada niño, los niveles y las insignias se leen al abrirlo, así una
 * corrección o una anonimización se refleja sola.
 */
export const publicaciones = pgTable(
  'publicaciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tipo: tipoPublicacionEnum('tipo').notNull(),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    partidoId: uuid('partido_id').references(() => partidos.id, { onDelete: 'cascade' }),
    jugadorId: uuid('jugador_id').references(() => jugadores.id, { onDelete: 'cascade' }),
    /** La del partido, o el día en que ganó el nivel o la insignia. */
    fecha: date('fecha').notNull(),
    /** Una corrección la dejó sin nada que mostrar; si vuelve a tener, reaparece. */
    ocultaEn: timestamp('oculta_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Garantizan que cerrar otra vez un partido actualice y nunca duplique.
    uniqueIndex('uq_publicacion_partido')
      .on(t.partidoId)
      .where(sql`tipo = 'partido'`),
    uniqueIndex('uq_publicacion_jugador')
      .on(t.partidoId, t.jugadorId)
      .where(sql`tipo = 'jugador_partido'`),
    uniqueIndex('uq_publicacion_logros')
      .on(t.jugadorId, t.fecha)
      .where(sql`tipo = 'jugador_logros'`),
    index('idx_publicaciones_equipo').on(t.equipoId, t.fecha.desc()),
    index('idx_publicaciones_jugador').on(t.jugadorId, t.fecha.desc()),
    check(
      'publicaciones_partido_check',
      sql`(${t.tipo} = 'jugador_logros') = (${t.partidoId} is null)`,
    ),
    check('publicaciones_jugador_check', sql`(${t.tipo} = 'partido') = (${t.jugadorId} is null)`),
  ],
);

/** Una por persona y publicación. El niño no es un usuario: reacciona como `persona`. */
export const reacciones = pgTable(
  'reacciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    publicacionId: uuid('publicacion_id')
      .notNull()
      .references(() => publicaciones.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'cascade' }),
    tipo: tipoReaccionEnum('tipo').notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('reacciones_usuario_key').on(t.publicacionId, t.usuarioId),
    unique('reacciones_persona_key').on(t.publicacionId, t.personaId),
    index('idx_reacciones_usuario').on(t.usuarioId),
    index('idx_reacciones_persona').on(t.personaId),
    check('reacciones_autor_check', sql`num_nonnulls(${t.usuarioId}, ${t.personaId}) = 1`),
  ],
);
