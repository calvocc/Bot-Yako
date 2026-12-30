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
import { retosCatalogo } from './admin';
import { usuarios } from './identidad';
import { personas } from './organizacion';

/**
 * Configuración de la racha deportiva por niño (Entrega 2 de `docs/yako-familias.md`).
 * - `diasEntreno`: días de la semana (0 = domingo ... 6 = sábado) en los que el niño entrena.
 *   Debe dejar mínimo 1 día de descanso (`cardinality(dias_entreno) <= 6`).
 * - `rangoEdad`: opcional para equipos de familia sin fecha de nacimiento; sirve para
 *   aplicar las reglas de seguridad de los retos (nunca pliometría a <12).
 * - `pausadaDesde`: cuando hay lesión o enfermedad, la racha queda en pausa sin romperse.
 */
export interface PausaRacha {
  desde: string;
  hasta: string | null;
  motivo: string | null;
}

export interface VigenciaDiasEntreno {
  desde: string;
  diasEntreno: number[];
}

export const rachaConfig = pgTable(
  'racha_config',
  {
    personaId: uuid('persona_id')
      .primaryKey()
      .references(() => personas.id, { onDelete: 'cascade' }),
    diasEntreno: smallint('dias_entreno')
      .array()
      .notNull()
      .default(sql`'{1,3,5}'::smallint[]`),
    /** Historial de días de entreno con fecha de vigencia para no romper el pasado al cambiar la semana. */
    historialDias: jsonb('historial_dias')
      .$type<VigenciaDiasEntreno[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** `6_8`, `9_11`, `12_14` o `15_mas` (null = sin confirmar, solo recibe impacto bajo). */
    rangoEdad: text('rango_edad'),
    pausadaDesde: date('pausada_desde'),
    pausadaMotivo: text('pausada_motivo'),
    /** Historial de pausas con inicio y fin para que reanudar nunca borre la racha previa. */
    pausas: jsonb('pausas')
      .$type<PausaRacha[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('racha_config_dias_descanso_check', sql`cardinality(${t.diasEntreno}) <= 6`),
    check(
      'racha_config_rango_edad_check',
      sql`${t.rangoEdad} is null or ${t.rangoEdad} in ('6_8', '9_11', '12_14', '15_mas')`,
    ),
  ],
).enableRLS();

/**
 * Registro diario de la racha deportiva de un niño.
 * En un día de descanso, marcar `descanse` cuenta para la racha.
 * Se pueden marcar los últimos 7 días hacia atrás y usar hasta 2 comodines al mes.
 */
export const rachaDias = pgTable(
  'racha_dias',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    fecha: date('fecha').notNull(),
    /** `entrene`, `jugue`, `descanse`, `reto` o `comodin`. */
    marca: text('marca').notNull(),
    /** Quién registró el día: `familia` o `jugador`. */
    origen: text('origen').notNull().default('familia'),
    marcadoPor: uuid('marcado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('racha_dias_persona_fecha_key').on(t.personaId, t.fecha),
    index('idx_racha_dias_persona_fecha').on(t.personaId, t.fecha.desc()),
    check(
      'racha_dias_marca_check',
      sql`${t.marca} in ('entrene', 'jugue', 'descanse', 'reto', 'comodin')`,
    ),
    check('racha_dias_origen_check', sql`${t.origen} in ('familia', 'jugador')`),
  ],
).enableRLS();

/**
 * Retos semanales completados por un niño.
 * - `puntosGanados` queda congelado al completarlo.
 * - `cuentaEnRanking`: true para el reto de la semana (público); false para retos de posición
 *   (suben nivel personal pero nunca alteran el ranking de una academia).
 */
export const retosCumplidos = pgTable(
  'retos_cumplidos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    retoId: uuid('reto_id')
      .notNull()
      .references(() => retosCatalogo.id, { onDelete: 'restrict' }),
    semana: date('semana').notNull(),
    fecha: date('fecha').notNull(),
    esDeLaSemana: boolean('es_de_la_semana').notNull().default(false),
    cuentaEnRanking: boolean('cuenta_en_ranking').notNull().default(false),
    puntosGanados: integer('puntos_ganados').notNull().default(0),
    marcadoPor: uuid('marcado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('retos_cumplidos_persona_semana_reto_key').on(t.personaId, t.semana, t.retoId),
    index('idx_retos_cumplidos_persona_fecha').on(t.personaId, t.fecha.desc()),
    check('retos_cumplidos_puntos_check', sql`${t.puntosGanados} between 0 and 500`),
  ],
).enableRLS();
