import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  canalInteraccionFamiliaEnum,
  colorSemaforoEnum,
  estadoPreguntaFamiliaEnum,
  tendenciaSemaforoEnum,
  tipoActividadFamiliaEnum,
  tipoAutorizacionAcudienteEnum,
  tipoPreguntaFamiliaEnum,
} from './enums';
import { usuarios } from './identidad';
import { personasCambiosEstado } from './ninos';
import { academias, equipos, personas, sedes } from './organizacion';

/** Pilar al que pertenece una señal de riesgo de retención. */
export type PilarRiesgo = 'asistencia' | 'minutos' | 'pagos' | 'satisfaccion' | 'contexto';

/** Severidad individual de una señal calculada para explicar el semáforo. */
export type SeveridadSenal = 'leve' | 'fuerte' | 'critica';

/**
 * Evidencia serializada en `semaforo_familia.senales`. Siempre usa `personaId`
 * (nunca teléfonos); los nombres se resuelven al vuelo para el director y se
 * anonimizan con `Seudonimos` antes de enviarlos a la IA.
 */
export interface SenalGuardada {
  codigo: string;
  pilar: PilarRiesgo;
  severidad: SeveridadSenal;
  puntos: number;
  personaId: string;
  detalle: string;
}

/**
 * Configuración de satisfacción y retención por academia (Fase 3).
 * Si no existe fila para una academia, aplican los valores por defecto.
 */
export const configuracionRetencion = pgTable(
  'configuracion_retencion',
  {
    academiaId: uuid('academia_id')
      .primaryKey()
      .references(() => academias.id, { onDelete: 'cascade' }),
    activo: boolean('activo').notNull().default(true),
    /** Límite mensual por familia de preguntas por mensajería (panel web no consume). */
    maxPreguntasMes: smallint('max_preguntas_mes').notNull().default(2),
    vozNinoActiva: boolean('voz_nino_activa').notNull().default(true),
    encuestaSalidaActiva: boolean('encuesta_salida_activa').notNull().default(true),
    /** Por defecto solo el director ve respuestas individuales; el DT ve agregados. */
    entrenadorVeRespuestas: boolean('entrenador_ve_respuestas').notNull().default(false),
    diasMoraAlerta: smallint('dias_mora_alerta').notNull().default(15),
    pctAsistenciaAlerta: smallint('pct_asistencia_alerta').notNull().default(60),
    partidosSinMinutosAlerta: smallint('partidos_sin_minutos_alerta').notNull().default(3),
    actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'configuracion_retencion_max_preguntas_check',
      sql`${t.maxPreguntasMes} between 0 and 10`,
    ),
    check('configuracion_retencion_dias_mora_check', sql`${t.diasMoraAlerta} between 1 and 90`),
    check(
      'configuracion_retencion_pct_asistencia_check',
      sql`${t.pctAsistenciaAlerta} between 10 and 95`,
    ),
    check(
      'configuracion_retencion_partidos_sin_min_check',
      sql`${t.partidosSinMinutosAlerta} between 1 and 15`,
    ),
  ],
);

/**
 * Autorización explícita del acudiente (Ley 1581). Sin una autorización vigente
 * (`otorgada = true` y `revocada_en is null`) de tipo `datos_y_encuestas`, Yako
 * no envía preguntas cortas, voz del niño ni encuesta de salida.
 */
export const autorizacionesAcudiente = pgTable(
  'autorizaciones_acudiente',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    celular: text('celular'),
    tipo: tipoAutorizacionAcudienteEnum('tipo').notNull(),
    otorgada: boolean('otorgada').notNull().default(true),
    canal: canalInteraccionFamiliaEnum('canal').notNull(),
    versionTexto: text('version_texto').notNull().default('v1'),
    otorgadaEn: timestamp('otorgada_en', { withTimezone: true }).notNull().defaultNow(),
    revocadaEn: timestamp('revocada_en', { withTimezone: true }),
    /** Quién de la academia la registró en la matrícula; null = la dio la familia. */
    registradaPor: uuid('registrada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** El acudiente que firmó en papel, cuando la registró la academia. */
    firmadaPor: text('firmada_por'),
  },
  (t) => [
    index('idx_autorizaciones_acudiente_persona').on(t.academiaId, t.personaId, t.tipo),
    index('idx_autorizaciones_acudiente_usuario').on(t.usuarioId),
  ],
);

/**
 * Semáforo actual de riesgo de retiro por unidad familiar dentro de una academia.
 * Agrupa hermanos que comparten acudiente (usuario o celular); los niños sin
 * acudiente vinculado aún se evalúan como unidad individual (`per:<personaId>`).
 */
export const semaforoFamilia = pgTable(
  'semaforo_familia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    /** Clave determinista de agrupación: `usr:<id>`, `cel:<e164>` o `per:<personaId>`. */
    claveFamilia: text('clave_familia').notNull(),
    acudienteUsuarioId: uuid('acudiente_usuario_id').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    acudienteCelular: text('acudiente_celular'),
    acudienteNombre: text('acudiente_nombre'),
    personaIds: uuid('persona_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    equipoIds: uuid('equipo_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    sedeIds: uuid('sede_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    color: colorSemaforoEnum('color').notNull().default('verde'),
    score: smallint('score').notNull().default(0),
    scoreHace7d: smallint('score_hace_7d'),
    tendencia: tendenciaSemaforoEnum('tendencia').notNull().default('estable'),
    /** True si todos los hijos activos de la unidad ya tienen salida programada. */
    salidaProgramada: boolean('salida_programada').notNull().default(false),
    causaPrincipal: text('causa_principal'),
    accionSugerida: text('accion_sugerida'),
    senales: jsonb('senales')
      .notNull()
      .$type<SenalGuardada[]>()
      .default(sql`'[]'::jsonb`),
    ultimoAvisoEn: timestamp('ultimo_aviso_en', { withTimezone: true }),
    ultimoAvisoScore: smallint('ultimo_aviso_score'),
    ultimoAvisoColor: colorSemaforoEnum('ultimo_aviso_color'),
    calculadoEn: timestamp('calculado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('semaforo_familia_academia_clave_key').on(t.academiaId, t.claveFamilia),
    index('idx_semaforo_familia_academia_color').on(t.academiaId, t.color, t.score.desc()),
    check('semaforo_familia_score_check', sql`${t.score} between 0 and 100`),
    check(
      'semaforo_familia_score_7d_check',
      sql`${t.scoreHace7d} is null or ${t.scoreHace7d} between 0 and 100`,
    ),
  ],
);

/**
 * Snapshot diario/semanal del semáforo: alimenta `score_hace_7d`, tendencias
 * históricas y calibración futura frente a retiros reales.
 */
export const semaforoFamiliaHistorial = pgTable(
  'semaforo_familia_historial',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    semaforoId: uuid('semaforo_id')
      .notNull()
      .references(() => semaforoFamilia.id, { onDelete: 'cascade' }),
    fecha: date('fecha').notNull(),
    color: colorSemaforoEnum('color').notNull(),
    score: smallint('score').notNull(),
    causaPrincipal: text('causa_principal'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('semaforo_familia_historial_dia_key').on(t.semaforoId, t.fecha),
    index('idx_semaforo_historial_academia_fecha').on(t.academiaId, t.fecha.desc()),
    check('semaforo_historial_score_check', sql`${t.score} between 0 and 100`),
  ],
);

/**
 * Seguimientos registrados por el director ("Hablé con la familia" + nota corta).
 * Apagan el re-aviso por 30 días salvo empeoramiento material.
 */
export const seguimientosFamilia = pgTable(
  'seguimientos_familia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    semaforoId: uuid('semaforo_id')
      .notNull()
      .references(() => semaforoFamilia.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    nota: text('nota').notNull(),
    colorEnSeguimiento: colorSemaforoEnum('color_en_seguimiento').notNull(),
    scoreEnSeguimiento: smallint('score_en_seguimiento').notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_seguimientos_familia_semaforo').on(t.semaforoId, t.creadoEn.desc()),
    index('idx_seguimientos_familia_academia').on(t.academiaId, t.creadoEn.desc()),
    check('seguimientos_familia_score_check', sql`${t.scoreEnSeguimiento} between 0 and 100`),
  ],
);

/**
 * Preguntas cortas y voz del niño programadas/enviadas a las familias (Fase 3B).
 */
export const preguntasFamilia = pgTable(
  'preguntas_familia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    acudienteUsuarioId: uuid('acudiente_usuario_id').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    claveFamilia: text('clave_familia').notNull(),
    tipo: tipoPreguntaFamiliaEnum('tipo').notNull(),
    /** Partido, entrenamiento o pregunta padre (para seguimiento_mejora) que disparó esto. */
    referenciaId: uuid('referencia_id'),
    canal: canalInteraccionFamiliaEnum('canal').notNull(),
    estado: estadoPreguntaFamiliaEnum('estado').notNull().default('pendiente'),
    enviadaEn: timestamp('enviada_en', { withTimezone: true }),
    expiraEn: timestamp('expira_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_preguntas_familia_clave').on(t.academiaId, t.claveFamilia, t.creadoEn.desc()),
    index('idx_preguntas_familia_persona_tipo').on(
      t.academiaId,
      t.personaId,
      t.tipo,
      t.creadoEn.desc(),
    ),
    uniqueIndex('preguntas_familia_referencia_key')
      .on(t.personaId, t.tipo, t.referenciaId)
      .where(sql`referencia_id is not null`),
  ],
);

/** Respuesta de un toque (y texto libre opcional en mejora) a una `preguntas_familia`. */
export const respuestasFamilia = pgTable(
  'respuestas_familia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    preguntaId: uuid('pregunta_id')
      .notNull()
      .unique()
      .references(() => preguntasFamilia.id, { onDelete: 'cascade' }),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    valorCodigo: text('valor_codigo').notNull(),
    textoLibre: text('texto_libre'),
    canalRespuesta: canalInteraccionFamiliaEnum('canal_respuesta').notNull(),
    respondidaEn: timestamp('respondida_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_respuestas_familia_persona').on(t.academiaId, t.personaId, t.respondidaEn.desc()),
    index('idx_respuestas_familia_academia').on(t.academiaId, t.respondidaEn.desc()),
  ],
);

/**
 * Encuesta de salida (3 preguntas opcionales, una sola vez por retiro).
 * Ligada al cambio de estado de `personas_cambios_estado` que inició el retiro.
 */
export const encuestasSalida = pgTable(
  'encuestas_salida',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    cambioEstadoId: uuid('cambio_estado_id')
      .notNull()
      .unique()
      .references(() => personasCambiosEstado.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id').references(() => equipos.id, { onDelete: 'set null' }),
    sedeId: uuid('sede_id').references(() => sedes.id, { onDelete: 'set null' }),
    estado: estadoPreguntaFamiliaEnum('estado').notNull().default('pendiente'),
    motivoPrincipal: text('motivo_principal'),
    motivoOtro: text('motivo_otro'),
    disfrute: text('disfrute'),
    volverian: text('volverian'),
    /** Snapshot del score que tenía la familia al momento del retiro (para calibración). */
    scoreAlSalir: smallint('score_al_salir'),
    enviadaEn: timestamp('enviada_en', { withTimezone: true }),
    respondidaEn: timestamp('respondida_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_encuestas_salida_academia').on(t.academiaId, t.creadoEn.desc()),
    check(
      'encuestas_salida_score_check',
      sql`${t.scoreAlSalir} is null or ${t.scoreAlSalir} between 0 and 100`,
    ),
  ],
);

/**
 * Registro ligero de aperturas de ficha del hijo, PDFs y Carta MVP por parte de
 * las familias. Solo alimenta la señal leve de caída de vínculo digital.
 */
export const actividadFamilia = pgTable(
  'actividad_familia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'set null' }),
    tipo: tipoActividadFamiliaEnum('tipo').notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_actividad_familia_usuario').on(t.academiaId, t.usuarioId, t.creadoEn.desc())],
);
