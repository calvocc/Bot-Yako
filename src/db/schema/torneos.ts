import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { medioPagoFamiliaEnum } from './enums';
import { usuarios } from './identidad';
import { academias, equipos } from './organizacion';
import { partidos } from './partidos';

/**
 * Campeonatos (Fase 4, `docs/plan-torneos-saas.md` §7). Todo es nuevo: la
 * migración que crea estas tablas no toca filas que ya existen.
 */

export const estadoOrganizadorEnum = pgEnum('estado_organizador', ['activo', 'solo_lectura']);

/** Ciclo de vida del torneo completo; cada categoría avanza por pasos aparte. */
export const estadoTorneoEnum = pgEnum('estado_torneo', [
  'borrador',
  'inscripcion',
  'en_curso',
  'finalizado',
  'cancelado',
]);

export const estadoInvitacionTorneoEnum = pgEnum('estado_invitacion_torneo', [
  'enviada',
  'vista',
  'aceptada',
  'rechazada',
]);

export const estadoInscripcionTorneoEnum = pgEnum('estado_inscripcion_torneo', [
  'pendiente',
  'confirmada',
  'no_participa',
  'retirada',
  'descalificada',
]);

/** Por dónde llegó el equipo a la lista del paso 2. */
export const origenInscripcionTorneoEnum = pgEnum('origen_inscripcion_torneo', [
  'invitacion',
  'enlace_abierto',
]);

/** Una liga es una fase de grupos con un solo grupo. */
export const tipoFaseTorneoEnum = pgEnum('tipo_fase_torneo', ['grupos', 'llaves']);

export const estadoFaseTorneoEnum = pgEnum('estado_fase_torneo', [
  'borrador',
  'publicada',
  'en_curso',
  'cerrada',
]);

export const estadoPartidoTorneoEnum = pgEnum('estado_partido_torneo', [
  'pendiente_equipos',
  'programado',
  'por_aprobar',
  'en_reclamo',
  'confirmado',
  'walkover',
]);

export const fuentePlanillaTorneoEnum = pgEnum('fuente_planilla_torneo', [
  'local',
  'visitante',
  'planillero',
]);

export const propositoCodigoTorneoEnum = pgEnum('proposito_codigo_torneo', [
  'equipo',
  'staff',
  'planillero',
]);

/** Roles guardados del torneo. El de organizador se deriva (§3). */
export const rolTorneoEnum = pgEnum('rol_torneo', ['planillero', 'staff']);

export const estadoReferidoTorneoEnum = pgEnum('estado_referido_torneo', ['invitada', 'activada']);

export const estadoCobroTorneoEnum = pgEnum('estado_cobro_torneo', [
  'pendiente',
  'gratis',
  'pagado_creditos',
  'pagado_manual',
  'anulado',
]);

export const motivoCreditoOrganizadorEnum = pgEnum('motivo_credito_organizador', [
  'referido_activado',
  'canje_torneo',
  'ajuste_manual',
]);

/** Cuenta de organizador sin academia (una liga, una empresa de eventos). */
export const organizadores = pgTable('organizadores', {
  id: uuid('id').primaryKey().defaultRandom(),
  nombre: text('nombre').notNull(),
  celular: text('celular'),
  correo: text('correo'),
  estado: estadoOrganizadorEnum('estado').notNull().default('activo'),
  creditos: integer('creditos').notNull().default(0),
  creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
});

export const usuariosOrganizadores = pgTable(
  'usuarios_organizadores',
  {
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    organizadorId: uuid('organizador_id')
      .notNull()
      .references(() => organizadores.id, { onDelete: 'cascade' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.usuarioId, t.organizadorId] }),
    index('idx_usuarios_organizadores_organizador').on(t.organizadorId),
  ],
);

export const torneos = pgTable(
  'torneos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nombre: text('nombre').notNull(),
    descripcion: text('descripcion'),
    /** Exactamente uno de los dos organiza (CHECK abajo). */
    academiaOrganizadoraId: uuid('academia_organizadora_id').references(() => academias.id),
    organizadorId: uuid('organizador_id').references(() => organizadores.id),
    fechaInicio: date('fecha_inicio'),
    fechaFin: date('fecha_fin'),
    /**
     * Días de la semana en que se juega (`domingo`…`sabado`), para estimar las
     * fechas disponibles del formato. Null = no se marcaron (una fecha por semana).
     */
    diasJuego: text('dias_juego').array(),
    reglamento: text('reglamento'),
    premiacion: text('premiacion'),
    instruccionesPago: text('instrucciones_pago'),
    /** El enlace abierto: otros equipos pueden pedir inscribirse con el código. */
    inscripcionAbierta: boolean('inscripcion_abierta').notNull().default(false),
    copiadoDeTorneoId: uuid('copiado_de_torneo_id').references((): AnyPgColumn => torneos.id, {
      onDelete: 'set null',
    }),
    /**
     * Plantilla elegida en el paso 1: cada categoría sin formato arranca el
     * paso 3 con ella. No escribe fases por sí sola.
     */
    plantillaId: uuid('plantilla_id').references((): AnyPgColumn => torneoPlantillas.id, {
      onDelete: 'set null',
    }),
    estado: estadoTorneoEnum('estado').notNull().default('borrador'),
    /** Parte de la dirección de la página pública. */
    slugPublico: text('slug_publico').notNull().unique(),
    paginaPublica: boolean('pagina_publica').notNull().default(true),
    /** Si está en false, la página pública muestra solo equipos (oculta goleadores y figuras). */
    mostrarJugadoresPublico: boolean('mostrar_jugadores_publico').notNull().default(true),
    creadoPor: uuid('creado_por')
      .notNull()
      .references(() => usuarios.id),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_torneos_academia').on(t.academiaOrganizadoraId),
    index('idx_torneos_organizador').on(t.organizadorId),
    check(
      'torneos_un_organizador_check',
      sql`num_nonnulls(${t.academiaOrganizadoraId}, ${t.organizadorId}) = 1`,
    ),
    check(
      'torneos_fechas_check',
      sql`${t.fechaFin} is null or ${t.fechaInicio} is null or ${t.fechaFin} >= ${t.fechaInicio}`,
    ),
  ],
);

/** Sedes y canchas del torneo; no son las sedes de la academia organizadora. */
export const torneoSedesCanchas = pgTable(
  'torneo_sedes_canchas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    torneoId: uuid('torneo_id')
      .notNull()
      .references(() => torneos.id, { onDelete: 'cascade' }),
    sede: text('sede').notNull(),
    direccion: text('direccion'),
    cancha: text('cancha').notNull(),
    /** Días y franjas en que se puede jugar; la usa el calendario (4A-2). */
    disponibilidad: jsonb('disponibilidad')
      .notNull()
      .default(sql`'[]'::jsonb`),
    orden: smallint('orden').notNull().default(0),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('torneo_sedes_canchas_key').on(t.torneoId, t.sede, t.cancha)],
);

export const torneoCategorias = pgTable(
  'torneo_categorias',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    torneoId: uuid('torneo_id')
      .notNull()
      .references(() => torneos.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    anioNacimientoDesde: smallint('anio_nacimiento_desde'),
    anioNacimientoHasta: smallint('anio_nacimiento_hasta'),
    cupo: smallint('cupo'),
    /** En pesos; 0 = sin costo. */
    valorInscripcion: integer('valor_inscripcion').notNull().default(0),
    cantidadTiempos: smallint('cantidad_tiempos').notNull().default(2),
    minutosPorTiempo: smallint('minutos_por_tiempo').notNull().default(20),
    pasoActual: smallint('paso_actual').notNull().default(1),
    inscripcionCerrada: boolean('inscripcion_cerrada').notNull().default(false),
    /** "Solo confirmar equipos al día": no deja confirmar sin el pago completo. */
    soloAlDia: boolean('solo_al_dia').notNull().default(false),
    orden: smallint('orden').notNull().default(0),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('torneo_categorias_torneo_nombre_key').on(t.torneoId, t.nombre),
    check('torneo_categorias_paso_check', sql`${t.pasoActual} between 1 and 4`),
    check('torneo_categorias_cupo_check', sql`${t.cupo} is null or ${t.cupo} between 2 and 256`),
    check('torneo_categorias_valor_check', sql`${t.valorInscripcion} >= 0`),
    check('torneo_categorias_tiempos_check', sql`${t.cantidadTiempos} between 1 and 6`),
    check('torneo_categorias_minutos_check', sql`${t.minutosPorTiempo} between 1 and 60`),
  ],
);

/** Una por equipo invitado; sus categorías son sus inscripciones. */
export const torneoInvitaciones = pgTable(
  'torneo_invitaciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    torneoId: uuid('torneo_id')
      .notNull()
      .references(() => torneos.id, { onDelete: 'cascade' }),
    nombreEquipo: text('nombre_equipo').notNull(),
    /** La academia, si ya usa Yako. */
    academiaId: uuid('academia_id').references(() => academias.id, { onDelete: 'set null' }),
    contactoNombre: text('contacto_nombre'),
    contactoCelular: text('contacto_celular'),
    contactoCorreo: text('contacto_correo'),
    /** Va en el enlace personal de la invitación. */
    token: text('token').notNull().unique(),
    estado: estadoInvitacionTorneoEnum('estado').notNull().default('enviada'),
    vistaEn: timestamp('vista_en', { withTimezone: true }),
    respondidaEn: timestamp('respondida_en', { withTimezone: true }),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_torneo_invitaciones_torneo').on(t.torneoId)],
);

/** Un equipo en una categoría: la fila de la lista del paso 2. */
export const torneoInscripciones = pgTable(
  'torneo_inscripciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    categoriaId: uuid('categoria_id')
      .notNull()
      .references(() => torneoCategorias.id, { onDelete: 'cascade' }),
    invitacionId: uuid('invitacion_id').references(() => torneoInvitaciones.id, {
      onDelete: 'set null',
    }),
    nombreEquipo: text('nombre_equipo').notNull(),
    academiaId: uuid('academia_id').references(() => academias.id, { onDelete: 'set null' }),
    /** El equipo de Yako que juega, cuando la academia lo usa. */
    equipoId: uuid('equipo_id').references(() => equipos.id, { onDelete: 'set null' }),
    origen: origenInscripcionTorneoEnum('origen').notNull(),
    estado: estadoInscripcionTorneoEnum('estado').notNull().default('pendiente'),
    siembra: smallint('siembra'),
    /** Valor de la categoría al inscribirse: cambiarlo después no lo mueve. */
    valorInscripcion: integer('valor_inscripcion').notNull().default(0),
    confirmadaPor: uuid('confirmada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    confirmadaEn: timestamp('confirmada_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_torneo_inscripciones_categoria').on(t.categoriaId, t.estado),
    index('idx_torneo_inscripciones_invitacion').on(t.invitacionId),
    uniqueIndex('torneo_inscripciones_categoria_equipo_key')
      .on(t.categoriaId, t.equipoId)
      .where(sql`${t.equipoId} is not null`),
    check('torneo_inscripciones_valor_check', sql`${t.valorInscripcion} >= 0`),
  ],
);

/** Abonos a la inscripción (pago manual en la primera versión). */
export const torneoInscripcionesPagos = pgTable(
  'torneo_inscripciones_pagos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    inscripcionId: uuid('inscripcion_id')
      .notNull()
      .references(() => torneoInscripciones.id, { onDelete: 'cascade' }),
    valor: integer('valor').notNull(),
    medio: medioPagoFamiliaEnum('medio').notNull(),
    nota: text('nota'),
    pagadoEn: date('pagado_en').notNull(),
    registradoPor: uuid('registrado_por')
      .notNull()
      .references(() => usuarios.id),
    anuladoEn: timestamp('anulado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_torneo_inscripciones_pagos_inscripcion').on(t.inscripcionId),
    check('torneo_inscripciones_pagos_valor_check', sql`${t.valor} > 0`),
  ],
);

/** Fase de una categoría. Cada copa es una fase de llaves con su nombre. */
export const torneoFases = pgTable(
  'torneo_fases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    categoriaId: uuid('categoria_id')
      .notNull()
      .references(() => torneoCategorias.id, { onDelete: 'cascade' }),
    orden: smallint('orden').notNull(),
    tipo: tipoFaseTorneoEnum('tipo').notNull(),
    copaOrden: smallint('copa_orden'),
    copaNombre: text('copa_nombre'),
    /** Validada con el esquema zod de `src/torneos/formato/config.ts`. */
    config: jsonb('config').notNull(),
    estado: estadoFaseTorneoEnum('estado').notNull().default('borrador'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('torneo_fases_categoria_orden_key').on(t.categoriaId, t.orden),
    check(
      'torneo_fases_copa_check',
      sql`${t.tipo} = 'llaves' or (${t.copaOrden} is null and ${t.copaNombre} is null)`,
    ),
  ],
);

export const torneoGrupos = pgTable(
  'torneo_grupos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    faseId: uuid('fase_id')
      .notNull()
      .references(() => torneoFases.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    orden: smallint('orden').notNull(),
  },
  (t) => [unique('torneo_grupos_fase_orden_key').on(t.faseId, t.orden)],
);

export const torneoGruposEquipos = pgTable(
  'torneo_grupos_equipos',
  {
    grupoId: uuid('grupo_id')
      .notNull()
      .references(() => torneoGrupos.id, { onDelete: 'cascade' }),
    inscripcionId: uuid('inscripcion_id')
      .notNull()
      .references(() => torneoInscripciones.id, { onDelete: 'cascade' }),
    orden: smallint('orden').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.grupoId, t.inscripcionId] }),
    index('idx_torneo_grupos_equipos_inscripcion').on(t.inscripcionId),
  ],
);

/** Código `YAKO-XXXXXX`: enlace abierto, staff o planillero. Molde de `invitaciones`. */
export const torneoCodigos = pgTable(
  'torneo_codigos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    torneoId: uuid('torneo_id')
      .notNull()
      .references(() => torneos.id, { onDelete: 'cascade' }),
    codigo: text('codigo').notNull().unique(),
    proposito: propositoCodigoTorneoEnum('proposito').notNull(),
    categoriaId: uuid('categoria_id').references(() => torneoCategorias.id, {
      onDelete: 'cascade',
    }),
    usosMaximos: smallint('usos_maximos').notNull().default(1),
    creadoPor: uuid('creado_por')
      .notNull()
      .references(() => usuarios.id),
    expiraEn: timestamp('expira_en', { withTimezone: true }),
    revocadoEn: timestamp('revocado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_torneo_codigos_torneo').on(t.torneoId, t.proposito),
    check('torneo_codigos_usos_maximos_check', sql`${t.usosMaximos} between 1 and 500`),
  ],
);

/**
 * Un canje por uso del código. Staff y planillero: uno por persona. Enlace
 * abierto (`equipo`): uno por equipo inscrito, así `usos_maximos` cuenta
 * equipos y un mismo admin no lo gasta con un solo uso.
 */
export const torneoCodigosCanjes = pgTable(
  'torneo_codigos_canjes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    codigoId: uuid('codigo_id')
      .notNull()
      .references(() => torneoCodigos.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id').references(() => equipos.id, { onDelete: 'cascade' }),
    canjeadoEn: timestamp('canjeado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('torneo_codigos_canjes_usuario_key')
      .on(t.codigoId, t.usuarioId)
      .where(sql`${t.equipoId} is null`),
    uniqueIndex('torneo_codigos_canjes_equipo_key')
      .on(t.codigoId, t.equipoId)
      .where(sql`${t.equipoId} is not null`),
  ],
);

/** Staff y planilleros del torneo. */
export const usuariosTorneos = pgTable(
  'usuarios_torneos',
  {
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    torneoId: uuid('torneo_id')
      .notNull()
      .references(() => torneos.id, { onDelete: 'cascade' }),
    rol: rolTorneoEnum('rol').notNull(),
    /** Canchas (`torneo_sedes_canchas`) del planillero. */
    canchaIds: uuid('cancha_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.usuarioId, t.torneoId] }),
    index('idx_usuarios_torneos_torneo').on(t.torneoId),
  ],
);

/** El partido compartido del torneo. Cada equipo tiene además su fila en `partidos`. */
export const torneoPartidos = pgTable(
  'torneo_partidos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    faseId: uuid('fase_id')
      .notNull()
      .references(() => torneoFases.id, { onDelete: 'cascade' }),
    grupoId: uuid('grupo_id').references(() => torneoGrupos.id, { onDelete: 'cascade' }),
    /** Fecha del torneo (1, 2…) en grupos; ronda (1 = primera) en llaves. */
    ronda: smallint('ronda').notNull(),
    numero: smallint('numero').notNull(),
    fecha: date('fecha'),
    hora: time('hora'),
    canchaId: uuid('cancha_id').references(() => torneoSedesCanchas.id, { onDelete: 'set null' }),
    /** Nulos en las llaves hasta que se sabe quién juega. */
    localId: uuid('local_id').references(() => torneoInscripciones.id),
    visitanteId: uuid('visitante_id').references(() => torneoInscripciones.id),
    /** A qué partido avanza el ganador, y de qué lado. */
    siguientePartidoId: uuid('siguiente_partido_id').references(
      (): AnyPgColumn => torneoPartidos.id,
      { onDelete: 'set null' },
    ),
    siguienteLado: text('siguiente_lado'),
    /** El número P del esquema de llaves (P1, P2…); nulo en grupos. */
    llave: smallint('llave'),
    /** El partido de vuelta de un cruce a ida y vuelta. */
    vuelta: boolean('vuelta').notNull().default(false),
    /** "Ganador P3", "1.º A"… mientras no se sabe quién juega. */
    etiquetaLocal: text('etiqueta_local'),
    etiquetaVisitante: text('etiqueta_visitante'),
    estado: estadoPartidoTorneoEnum('estado').notNull().default('pendiente_equipos'),
    golesLocal: smallint('goles_local'),
    golesVisitante: smallint('goles_visitante'),
    penalesLocal: smallint('penales_local'),
    penalesVisitante: smallint('penales_visitante'),
    /** Qué planilla quedó oficial (nulo si se corrigió a mano o fue walkover). */
    fuenteOficial: fuentePlanillaTorneoEnum('fuente_oficial'),
    /** Eventos oficiales congelados al aprobar (goles, tarjetas, asistencias); vacío en walkover. */
    eventosOficiales: jsonb('eventos_oficiales')
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Reclamo abierto sobre el resultado aprobado (dentro de 48h). */
    reclamoMotivo: text('reclamo_motivo'),
    reclamoPor: uuid('reclamo_por').references(() => usuarios.id, { onDelete: 'set null' }),
    reclamoInscripcionId: uuid('reclamo_inscripcion_id').references(() => torneoInscripciones.id, {
      onDelete: 'set null',
    }),
    reclamoEn: timestamp('reclamo_en', { withTimezone: true }),
    aprobadoPor: uuid('aprobado_por').references(() => usuarios.id),
    aprobadoEn: timestamp('aprobado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('torneo_partidos_fase_numero_key').on(t.faseId, t.numero),
    index('idx_torneo_partidos_fase').on(t.faseId, t.ronda),
    index('idx_torneo_partidos_estado').on(t.estado),
    check(
      'torneo_partidos_aprobado_check',
      sql`${t.estado} not in ('confirmado', 'walkover') or ${t.aprobadoPor} is not null`,
    ),
    check(
      'torneo_partidos_lado_check',
      sql`${t.siguienteLado} is null or ${t.siguienteLado} in ('local', 'visitante')`,
    ),
    check(
      'torneo_partidos_goles_check',
      sql`coalesce(${t.golesLocal}, 0) >= 0 and coalesce(${t.golesVisitante}, 0) >= 0`,
    ),
  ],
);

/** Una versión del resultado por fuente: local, visitante o planillero. */
export const torneoPlanillas = pgTable(
  'torneo_planillas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    torneoPartidoId: uuid('torneo_partido_id')
      .notNull()
      .references(() => torneoPartidos.id, { onDelete: 'cascade' }),
    fuente: fuentePlanillaTorneoEnum('fuente').notNull(),
    /** El `partidos` de la academia, cuando la planilla es de un equipo. */
    partidoId: uuid('partido_id').references(() => partidos.id, { onDelete: 'set null' }),
    golesLocal: smallint('goles_local'),
    golesVisitante: smallint('goles_visitante'),
    /** Eventos del planillero, que no tiene fila en `partidos`. */
    eventos: jsonb('eventos')
      .notNull()
      .default(sql`'[]'::jsonb`),
    cerradaEn: timestamp('cerrada_en', { withTimezone: true }),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('torneo_planillas_partido_fuente_key').on(t.torneoPartidoId, t.fuente)],
);

/** Academia que llegó a Yako por el código de un torneo. */
export const torneoReferidos = pgTable(
  'torneo_referidos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    torneoId: uuid('torneo_id')
      .notNull()
      .references(() => torneos.id, { onDelete: 'cascade' }),
    academiaId: uuid('academia_id')
      .notNull()
      .unique()
      .references(() => academias.id, { onDelete: 'cascade' }),
    estado: estadoReferidoTorneoEnum('estado').notNull().default('invitada'),
    activadaEn: timestamp('activada_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_torneo_referidos_torneo').on(t.torneoId)],
);

/** "Tus plantillas": reglas de un formato, sin equipos. */
export const torneoPlantillas = pgTable(
  'torneo_plantillas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id').references(() => academias.id, { onDelete: 'cascade' }),
    organizadorId: uuid('organizador_id').references(() => organizadores.id, {
      onDelete: 'cascade',
    }),
    nombre: text('nombre').notNull(),
    /** Validada con el mismo esquema zod de las fases. */
    config: jsonb('config').notNull(),
    vecesUsada: integer('veces_usada').notNull().default(0),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_torneo_plantillas_academia').on(t.academiaId),
    index('idx_torneo_plantillas_organizador').on(t.organizadorId),
    check(
      'torneo_plantillas_un_dueno_check',
      sql`num_nonnulls(${t.academiaId}, ${t.organizadorId}) = 1`,
    ),
  ],
);

/**
 * Cobro de Yako por torneo para organizadores sin academia (Fase 4D).
 * Una academia cliente no genera filas aquí: sus torneos van incluidos en su plan.
 */
export const organizadorCobrosTorneo = pgTable(
  'organizador_cobros_torneo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizadorId: uuid('organizador_id')
      .notNull()
      .references(() => organizadores.id, { onDelete: 'cascade' }),
    torneoId: uuid('torneo_id')
      .notNull()
      .unique()
      .references(() => torneos.id, { onDelete: 'cascade' }),
    /** Monto en COP congelado al crear el torneo (según `TORNEO_PRECIO_ORGANIZADOR`). */
    monto: integer('monto').notNull(),
    estado: estadoCobroTorneoEnum('estado').notNull().default('pendiente'),
    motivoGratis: text('motivo_gratis'),
    creditosUsados: integer('creditos_usados').notNull().default(0),
    /** Comprobante único de transferencia cuando se registra un pago manual. */
    referenciaPago: text('referencia_pago').unique(),
    pagadoEn: timestamp('pagado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_organizador_cobros_torneo_org').on(t.organizadorId, t.estado),
    check('organizador_cobros_torneo_monto_check', sql`${t.monto} >= 0`),
    check('organizador_cobros_torneo_creditos_check', sql`${t.creditosUsados} >= 0`),
  ],
);

/**
 * Libro inmutable de créditos de un organizador aliado (Fase 4D):
 * cada referido activado en ventana acredita exactamente una vez (`referido_id` UNIQUE).
 */
export const organizadorCreditosMovimientos = pgTable(
  'organizador_creditos_movimientos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizadorId: uuid('organizador_id')
      .notNull()
      .references(() => organizadores.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    motivo: motivoCreditoOrganizadorEnum('motivo').notNull(),
    torneoId: uuid('torneo_id').references(() => torneos.id, { onDelete: 'set null' }),
    referidoId: uuid('referido_id')
      .unique()
      .references(() => torneoReferidos.id, { onDelete: 'set null' }),
    nota: text('nota'),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_organizador_creditos_mov_org').on(t.organizadorId, t.creadoEn),
    check('organizador_creditos_mov_delta_check', sql`${t.delta} <> 0`),
  ],
);
