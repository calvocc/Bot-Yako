import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { estadoPersonaEnum, posicionJugadorEnum } from './enums';

export const academias = pgTable(
  'academias',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nombre: text('nombre').notNull(),
    /** Código DANE del municipio. Vacío en las anteriores a este dato y en las invitadas a un torneo. */
    ciudad: text('ciudad'),
    /**
     * `familia`: un equipo que armó un papá, sin academia. Comparte partidos y eventos,
     * pero no se factura ni entra a lo que recorre academias: ver `soloAcademias`.
     */
    tipo: text('tipo', { enum: ['academia', 'familia'] })
      .notNull()
      .default('academia'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('academias_tipo_check', sql`${t.tipo} in ('academia', 'familia')`)],
);

/** Sede física de la academia (cancha). Opcional: una academia puede no usarlas. */
export const sedes = pgTable(
  'sedes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    direccion: text('direccion'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('sedes_academia_nombre_key').on(t.academiaId, t.nombre)],
);

/**
 * Categoría por edad (Sub-9, Sub-11…), separada del equipo: una categoría
 * puede tener varios equipos (Sub-11 y Sub-11 B).
 */
export const categorias = pgTable(
  'categorias',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    /** Para listarlas de menor a mayor edad. */
    orden: smallint('orden').notNull().default(0),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('categorias_academia_nombre_key').on(t.academiaId, t.nombre)],
);

export const equipos = pgTable(
  'equipos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    cantidadTiemposDefault: smallint('cantidad_tiempos_default').notNull().default(2),
    minutosPorTiempoDefault: smallint('minutos_por_tiempo_default').notNull().default(25),
    /** Opcionales: los equipos anteriores a la migración 0033 quedan sin sede ni categoría. */
    sedeId: uuid('sede_id').references(() => sedes.id, { onDelete: 'set null' }),
    categoriaId: uuid('categoria_id').references(() => categorias.id, { onDelete: 'set null' }),
    /** Fuera de las listas, con su historia intacta. Null = en uso. */
    archivadoEn: timestamp('archivado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('equipos_academia_nombre_key').on(t.academiaId, t.nombre),
    index('idx_equipos_academia').on(t.academiaId),
    check('equipos_cantidad_tiempos_check', sql`${t.cantidadTiemposDefault} between 1 and 6`),
    check('equipos_minutos_por_tiempo_check', sql`${t.minutosPorTiempoDefault} between 1 and 60`),
  ],
);

/**
 * Enlaza a un mismo individuo entre equipos (un jugador que sube de categoria,
 * un DT que dirige dos). La ficha sigue viviendo por equipo en `jugadores`.
 */
export const personas = pgTable(
  'personas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nombre: text('nombre').notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    /**
     * El niño es de la academia, no de un equipo: es la unidad que se factura
     * (un niño en dos equipos se cobra una vez). Admite nulo solo por las
     * filas anteriores a la migración 0024, que las completa.
     */
    academiaId: uuid('academia_id').references(() => academias.id, { onDelete: 'cascade' }),
    /** `activo` se ve en todo el bot y cuenta para la factura del mes. */
    estado: estadoPersonaEnum('estado').notNull().default('activo'),
    /**
     * Último día del mes en que el admin pidió inactivarlo: hasta esa fecha
     * sigue activo (ese mes ya se cobra). Null = no hay nada programado.
     */
    inactivacionProgramadaPara: date('inactivacion_programada_para'),
    /** Fecha de nacimiento del niño: sirve para detectar duplicados con el mismo nombre. */
    fechaNacimiento: date('fecha_nacimiento'),
    /**
     * Si esta persona era una ficha duplicada y se fusionó en otra, apunta a
     * la persona principal que conserva el historial. Queda en estado `archivado`.
     */
    fusionadaEn: uuid('fusionada_en').references((): AnyPgColumn => personas.id),
    /** Foto de perfil del niño subida por un acudiente con autorización expresa. */
    fotoUrl: text('foto_url'),
    fotoAutorizadaEn: timestamp('foto_autorizada_en', { withTimezone: true }),
  },
  (t) => [
    index('idx_personas_academia').on(t.academiaId, t.estado),
    // Para el cierre diario sobre toda la base (`NinosService.aplicarCierres`).
    index('idx_personas_inactivacion_programada')
      .on(t.inactivacionProgramadaPara)
      .where(sql`estado = 'activo' and inactivacion_programada_para is not null`),
    index('idx_personas_fusionada_en')
      .on(t.fusionadaEn)
      .where(sql`fusionada_en is not null`),
    check(
      'personas_fusionada_distinta_check',
      sql`${t.fusionadaEn} is null or ${t.fusionadaEn} <> ${t.id}`,
    ),
  ],
);

export const jugadores = pgTable(
  'jugadores',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id').references(() => personas.id),
    nombre: text('nombre').notNull(),
    dorsal: smallint('dorsal'),
    activo: boolean('activo').notNull().default(true),
    /** Salió porque archivaron el equipo: vuelve con él si lo recuperan. */
    fueraPorArchivo: boolean('fuera_por_archivo').notNull().default(false),
    // Cargados por /editarjugador. Informativos salvo `posicion`, que pesa
    // el valor del gol en `puntaje.ts`.
    posicion: posicionJugadorEnum('posicion'),
    fechaNacimiento: date('fecha_nacimiento'),
    pesoKg: numeric('peso_kg', { precision: 5, scale: 2, mode: 'number' }),
    estaturaCm: smallint('estatura_cm'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_jugadores_equipo')
      .on(t.equipoId)
      .where(sql`activo`),
    // Fichas de un niño (/ninos y el vínculo entre equipos).
    index('idx_jugadores_persona').on(t.personaId),
    // C9: dos jugadores activos del mismo equipo no pueden compartir dorsal.
    uniqueIndex('jugadores_equipo_dorsal_key')
      .on(t.equipoId, t.dorsal)
      .where(sql`activo and dorsal is not null`),
    check('jugadores_dorsal_check', sql`${t.dorsal} is null or ${t.dorsal} between 0 and 99`),
    // Rangos holgados para descartar errores de tipeo, no para validar
    // edad exacta — eso lo hace el flujo de /editarjugador.
    check('jugadores_peso_check', sql`${t.pesoKg} is null or ${t.pesoKg} between 10 and 120`),
    check(
      'jugadores_estatura_check',
      sql`${t.estaturaCm} is null or ${t.estaturaCm} between 80 and 210`,
    ),
  ],
);

/**
 * Rangos de días en que un niño estuvo activo. Un niño se cobra en un mes si
 * algún rango toca ese mes (regla de los "≥1 día", sección 6.4 de
 * `docs/yako-saas-producto.md`). `hasta` null = sigue activo.
 */
export const personasPeriodosActivos = pgTable(
  'personas_periodos_activos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    desde: date('desde').notNull(),
    hasta: date('hasta'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_personas_periodos_persona').on(t.personaId, t.desde),
    // A lo sumo un período abierto por niño.
    uniqueIndex('personas_periodos_un_abierto')
      .on(t.personaId)
      .where(sql`hasta is null`),
    check('personas_periodos_rango_check', sql`${t.hasta} is null or ${t.hasta} >= ${t.desde}`),
  ],
);

export const academiasRelations = relations(academias, ({ many }) => ({
  equipos: many(equipos),
}));

export const equiposRelations = relations(equipos, ({ one, many }) => ({
  academia: one(academias, { fields: [equipos.academiaId], references: [academias.id] }),
  jugadores: many(jugadores),
}));

export const jugadoresRelations = relations(jugadores, ({ one }) => ({
  equipo: one(equipos, { fields: [jugadores.equipoId], references: [equipos.id] }),
  persona: one(personas, { fields: [jugadores.personaId], references: [personas.id] }),
}));
