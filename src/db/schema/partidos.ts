import { relations, sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  type AnyPgColumn,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { competencias } from './competencias';
import { estadoPartidoEnum, estadoTiempoEnum, modoCargaPartidoEnum } from './enums';
import { usuarios } from './identidad';
import { equipos, jugadores } from './organizacion';
import { torneoPartidos } from './torneos';

export const partidos = pgTable(
  'partidos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    rival: text('rival').notNull(),
    fecha: date('fecha').notNull(),
    /** Nula = "sin competencia", una elección válida (amistoso suelto). */
    competenciaId: uuid('competencia_id').references(() => competencias.id),

    cantidadTiempos: smallint('cantidad_tiempos').notNull(),
    minutosPorTiempo: smallint('minutos_por_tiempo').notNull(),

    modoCarga: modoCargaPartidoEnum('modo_carga'),
    estado: estadoPartidoEnum('estado').notNull().default('pendiente'),

    tiempoActual: smallint('tiempo_actual').notNull().default(0),
    tiempoEstado: estadoTiempoEnum('tiempo_estado').notNull().default('no_iniciado'),
    tiempoIniciadoEn: timestamp('tiempo_iniciado_en', { withTimezone: true }),

    /** Derivado de los eventos por el trigger `trg_actualizar_marcador_*`. */
    marcadorPropio: smallint('marcador_propio').notNull().default(0),
    marcadorRival: smallint('marcador_rival').notNull().default(0),

    /**
     * C5: marcador que confirmo quien cerro el partido. Puede diferir del
     * derivado si faltaron eventos por cargar; el resumen muestra este.
     */
    marcadorPropioConfirmado: smallint('marcador_propio_confirmado'),
    marcadorRivalConfirmado: smallint('marcador_rival_confirmado'),

    iniciadoPor: uuid('iniciado_por').references(() => usuarios.id),
    creadoPor: uuid('creado_por')
      .notNull()
      .references(() => usuarios.id),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    cerradoEn: timestamp('cerrado_en', { withTimezone: true }),
    cerradoPor: uuid('cerrado_por').references(() => usuarios.id),
    /**
     * Cuándo se reabrió por última vez (`PartidosService.reabrir`). Null si
     * nunca se reabrió. Es lo que `abiertosDe` usa junto con `creadoEn` para
     * decidir si sigue ofreciéndose en /cargar: sin esto, reabrir un partido
     * creado hace más de un día lo revivía en la base pero lo dejaba
     * invisible para /cargar, que solo miraba `creadoEn`.
     */
    reabiertoEn: timestamp('reabierto_en', { withTimezone: true }),
    /** Fase 4: el partido de campeonato del que sale esta fila (nulo en los demás). */
    torneoPartidoId: uuid('torneo_partido_id').references((): AnyPgColumn => torneoPartidos.id, {
      onDelete: 'set null',
    }),
    /** Fase 4: el equipo rival, cuando también usa Yako. */
    equipoRivalId: uuid('equipo_rival_id').references((): AnyPgColumn => equipos.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    // Un equipo no puede duplicar su fila del mismo partido del torneo.
    uniqueIndex('partidos_torneo_partido_equipo_key')
      .on(t.torneoPartidoId, t.equipoId)
      .where(sql`${t.torneoPartidoId} is not null`),
    index('idx_partidos_equipo_estado').on(t.equipoId, t.estado),
    index('idx_partidos_equipo_fecha').on(t.equipoId, t.fecha.desc()),
    check('partidos_cantidad_tiempos_check', sql`${t.cantidadTiempos} between 1 and 6`),
    check('partidos_minutos_por_tiempo_check', sql`${t.minutosPorTiempo} between 1 and 60`),
    check('partidos_tiempo_actual_check', sql`${t.tiempoActual} >= 0`),
    // C9: el trigger de marcador resta al deshacer; el check evita que un
    // desfase silencioso deje el marcador en negativo.
    check('partidos_marcador_propio_check', sql`${t.marcadorPropio} >= 0`),
    check('partidos_marcador_rival_check', sql`${t.marcadorRival} >= 0`),
  ],
);

/**
 * C4: un registro por tiempo jugado, con inicio y fin reales.
 *
 * Sin esta tabla el minuto de los tiempos posteriores se calcula con la
 * duracion *configurada* del formato, asi que un primer tiempo con adicion
 * desfasa todo lo que sigue. Ademas es lo que permite reconstruir el estado
 * de un partido en vivo si Redis se vacia.
 */
export const partidoTiempos = pgTable(
  'partido_tiempos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partidoId: uuid('partido_id')
      .notNull()
      .references(() => partidos.id, { onDelete: 'cascade' }),
    numero: smallint('numero').notNull(),
    iniciadoEn: timestamp('iniciado_en', { withTimezone: true }).notNull(),
    finalizadoEn: timestamp('finalizado_en', { withTimezone: true }),
    iniciadoPor: uuid('iniciado_por').references(() => usuarios.id),
    finalizadoPor: uuid('finalizado_por').references(() => usuarios.id),
  },
  (t) => [
    unique('partido_tiempos_partido_numero_key').on(t.partidoId, t.numero),
    check('partido_tiempos_numero_check', sql`${t.numero} >= 1`),
  ],
);

/**
 * Titular del partido: quiénes lo arrancan.
 *
 * Es la única forma de que el minuto jugado por niño sea confiable — sin
 * saber quién estaba en cancha, un gol es de "alguien de la plantilla", no de
 * quien realmente lo jugó. Se puede guardar en cualquier momento, sin que eso
 * arranque nada (`AlineacionService.guardarTitulares`), pero se exige al
 * menos una fila antes de dejar arrancar el partido en vivo
 * (`TiemposService.iniciarEnVivo`).
 *
 * Quién sigue en cancha en un momento dado no se guarda acá: se deriva de
 * esta lista más los eventos `cambio` no deshechos, en `alineacion.ts` — el
 * mismo principio que ya usa el marcador (derivado del trigger sobre
 * `eventos`, nunca una segunda fuente de verdad que se pueda desincronizar).
 */
export const partidoTitulares = pgTable(
  'partido_titulares',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partidoId: uuid('partido_id')
      .notNull()
      .references(() => partidos.id, { onDelete: 'cascade' }),
    jugadorId: uuid('jugador_id')
      .notNull()
      .references(() => jugadores.id, { onDelete: 'cascade' }),
    creadoPor: uuid('creado_por')
      .notNull()
      .references(() => usuarios.id),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('partido_titulares_partido_jugador_key').on(t.partidoId, t.jugadorId)],
);

/**
 * Acudientes que el entrenador escogió para registrar: un partido, o todos los
 * de la temporada si `partidoId` es nulo. No los vuelve personal de la academia.
 * Quitarlos no borra la fila: lo que ya registraron cuenta para la insignia.
 */
export const partidoColaboradores = pgTable(
  'partido_colaboradores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    partidoId: uuid('partido_id').references(() => partidos.id, { onDelete: 'cascade' }),
    /** El año de los partidos que puede registrar. */
    temporada: smallint('temporada').notNull(),
    escogidoPor: uuid('escogido_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    /** Avisó que no puede. Uno de temporada que no puede un partido tiene su fila aparte. */
    noPuedeEn: timestamp('no_puede_en', { withTimezone: true }),
    retiradoEn: timestamp('retirado_en', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_partido_colaboradores_partido')
      .on(t.partidoId, t.usuarioId)
      .where(sql`${t.partidoId} is not null and ${t.retiradoEn} is null`),
    uniqueIndex('uq_partido_colaboradores_temporada')
      .on(t.equipoId, t.usuarioId, t.temporada)
      .where(sql`${t.partidoId} is null and ${t.retiradoEn} is null`),
    index('idx_partido_colaboradores_equipo').on(t.equipoId, t.temporada),
    index('idx_partido_colaboradores_usuario').on(t.usuarioId),
    index('idx_partido_colaboradores_escogido_por').on(t.escogidoPor),
  ],
);

export const partidosRelations = relations(partidos, ({ one, many }) => ({
  equipo: one(equipos, { fields: [partidos.equipoId], references: [equipos.id] }),
  competencia: one(competencias, {
    fields: [partidos.competenciaId],
    references: [competencias.id],
  }),
  tiempos: many(partidoTiempos),
  titulares: many(partidoTitulares),
}));

export const partidoTiemposRelations = relations(partidoTiempos, ({ one }) => ({
  partido: one(partidos, { fields: [partidoTiempos.partidoId], references: [partidos.id] }),
}));

export const partidoTitularesRelations = relations(partidoTitulares, ({ one }) => ({
  partido: one(partidos, { fields: [partidoTitulares.partidoId], references: [partidos.id] }),
  jugador: one(jugadores, { fields: [partidoTitulares.jugadorId], references: [jugadores.id] }),
}));
