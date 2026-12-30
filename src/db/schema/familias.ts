import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { intentosIngreso } from './auth';
import { posicionJugadorEnum } from './enums';
import { eventos } from './eventos';
import { usuarios } from './identidad';
import { equipos, jugadores, personas } from './organizacion';
import { partidos } from './partidos';

/**
 * Un equipo que armó un papá en la página. El equipo y sus partidos son los de
 * siempre; su academia tiene `tipo = 'familia'`.
 *
 * Quién entra vive solo en `familias_equipo`, nunca en las tablas de acudientes o
 * de personal: esas abren el equipo entero en el bot y lo meten a cobros,
 * encuestas y avisos de academia.
 */
export const equiposFamilia = pgTable(
  'equipos_familia',
  {
    equipoId: uuid('equipo_id')
      .primaryKey()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    /** Quien lo creó: confirma a las familias y arregla la lista. */
    duenoId: uuid('dueno_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    /** `TUCAN-4K8R7`: lo comparte por WhatsApp. */
    codigo: text('codigo').notNull().unique(),
    codigoActivo: boolean('codigo_activo').notNull().default(true),
    /** Otro papá había creado el mismo equipo y se juntaron allá. Este queda para mirar. */
    unidoA: uuid('unido_a').references(() => equipos.id, { onDelete: 'set null' }),
    /** De cada niño de este al suyo en el otro: si su familia lo saca, sale de los dos. */
    ninosUnidos: jsonb('ninos_unidos').$type<Record<string, string>>(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_equipos_familia_dueno').on(t.duenoId),
    index('idx_equipos_familia_unido').on(t.unidoA),
  ],
).enableRLS();

/**
 * Una familia en un equipo: la solicitud al entrar con el código y, cuando el dueño
 * dice que sí es la familia de ese niño, su lugar en el equipo.
 */
export const familiasEquipo = pgTable(
  'familias_equipo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    /** Vacío si no lo encontró en la lista: se agrega cuando el dueño confirma. */
    jugadorId: uuid('jugador_id').references(() => jugadores.id, { onDelete: 'cascade' }),
    /** El que pidió. El que vale está en `planes_nino`. */
    plan: text('plan', { enum: ['jugador', 'equipo'] }).notNull(),
    estado: text('estado', {
      enum: ['pendiente', 'confirmada', 'rechazada', 'cancelada', 'retirada'],
    })
      .notNull()
      .default('pendiente'),
    /** `573005550188`. El dueño solo ve cómo termina, para saber quién pide entrar. */
    celular: text('celular'),
    /** Es el del WhatsApp con el que entró. Si no, lo escribió a mano y se le dice al dueño. */
    celularVerificado: boolean('celular_verificado').notNull().default(false),
    /** Como lo escribió su familia: reemplaza al nombre que anotó el dueño. */
    ninoNombre: text('nino_nombre').notNull(),
    dorsal: smallint('dorsal'),
    posicion: posicionJugadorEnum('posicion'),
    /** Sin esto las demás familias ven «El 7», no su nombre. */
    mostrarAlEquipo: boolean('mostrar_al_equipo').notNull().default(false),
    versionTerminos: text('version_terminos').notNull(),
    /** Ya tenía este equipo creado aparte y ofrece juntarlos. */
    traeEquipoId: uuid('trae_equipo_id').references(() => equipos.id, { onDelete: 'set null' }),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
    decididaPor: uuid('decidida_por').references(() => usuarios.id, { onDelete: 'set null' }),
    decididaEn: timestamp('decidida_en', { withTimezone: true }),
    /** Cuándo contarle: al dueño que piden entrar, o a la familia la respuesta. */
    avisarDesde: timestamp('avisar_desde', { withTimezone: true }),
    /** Ya lo vio en la campana: el dueño la solicitud, o la familia la respuesta. */
    avisoVistoEn: timestamp('aviso_visto_en', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('uq_familias_equipo_nino')
      .on(t.equipoId, t.usuarioId, t.jugadorId)
      .where(sql`${t.estado} in ('pendiente', 'confirmada') and ${t.jugadorId} is not null`),
    index('idx_familias_equipo_equipo').on(t.equipoId, t.estado),
    index('idx_familias_equipo_usuario').on(t.usuarioId, t.estado),
    index('idx_familias_equipo_jugador').on(t.jugadorId),
    index('idx_familias_equipo_trae').on(t.traeEquipoId),
    index('idx_familias_equipo_decidida_por').on(t.decididaPor),
    index('idx_familias_equipo_por_avisar')
      .on(t.avisarDesde)
      .where(sql`${t.avisarDesde} is not null`),
    check('familias_equipo_plan_check', sql`${t.plan} in ('jugador', 'equipo')`),
    check(
      'familias_equipo_estado_check',
      sql`${t.estado} in ('pendiente', 'confirmada', 'rechazada', 'cancelada', 'retirada')`,
    ),
    check(
      'familias_equipo_confirmada_check',
      sql`${t.estado} <> 'confirmada' or ${t.jugadorId} is not null`,
    ),
  ],
).enableRLS();

/**
 * El plan de cada niño, que cubre a sus dos acudientes. No tiene que ver con
 * `facturas` ni `cuentas_academia`, que son de las academias.
 */
export const planesNino = pgTable(
  'planes_nino',
  {
    personaId: uuid('persona_id')
      .primaryKey()
      .references(() => personas.id, { onDelete: 'cascade' }),
    plan: text('plan', { enum: ['gratis', 'jugador', 'equipo'] }).notNull(),
    gratisDesde: date('gratis_desde').notNull(),
    /** El último día gratis que se le dijo: cambiar el `.env` no lo mueve. */
    gratisHasta: date('gratis_hasta').notNull(),
    /** Último día vigente del plan pago (null o pasado = plan Gratis). */
    vigenteHasta: date('vigente_hasta'),
    /** Periodo del último plan pago (`anual` por defecto o `mensual`). */
    periodo: text('periodo', { enum: ['mensual', 'anual'] }),
    /** Partido en el que este niño usó su cupo de primer partido completo gratis. */
    primerPartidoGratisId: uuid('primer_partido_gratis_id').references(() => partidos.id, {
      onDelete: 'set null',
    }),
    /** Fecha `vigente_hasta` para la que ya se envió el recordatorio de 3 días antes. */
    recordatorioVencimientoPara: date('recordatorio_vencimiento_para'),
    /** Quien invitó a la familia con el código de su equipo (para premio de referidos). */
    referidoPorUsuarioId: uuid('referido_por_usuario_id').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    /** Cuántos meses gratis ha acumulado por referidos (1 mes cada 5 referidos que paguen). */
    mesesReferidosAcumulados: smallint('meses_referidos_acumulados').notNull().default(0),
    actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_planes_nino_actualizado_por').on(t.actualizadoPor),
    index('idx_planes_nino_vigente_hasta').on(t.vigenteHasta),
    check('planes_nino_plan_check', sql`${t.plan} in ('gratis', 'jugador', 'equipo')`),
    check('planes_nino_gratis_check', sql`${t.gratisHasta} >= ${t.gratisDesde}`),
    check(
      'planes_nino_periodo_check',
      sql`${t.periodo} is null or ${t.periodo} in ('mensual', 'anual')`,
    ),
  ],
).enableRLS();

/**
 * Pagos de suscripción familiar (Fase 1: Nequi / transferencia con comprobante aprobado
 * en `/admin/familias`; Fase 2: Wompi sobre la misma tabla).
 */
export const pagosFamilia = pgTable(
  'pagos_familia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    plan: text('plan', { enum: ['jugador', 'equipo', 'plus'] }).notNull(),
    periodo: text('periodo', { enum: ['mensual', 'anual'] }).notNull(),
    monto: integer('monto').notNull(),
    medio: text('medio', { enum: ['nequi', 'manual', 'wompi'] })
      .notNull()
      .default('nequi'),
    referencia: text('referencia'),
    comprobanteKey: text('comprobante_key'),
    estado: text('estado', { enum: ['pendiente', 'aprobado', 'rechazado'] })
      .notNull()
      .default('pendiente'),
    motivoRechazo: text('motivo_rechazo'),
    vigenteDesde: date('vigente_desde'),
    vigenteHasta: date('vigente_hasta'),
    revisadoPor: uuid('revisado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    revisadoEn: timestamp('revisado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_pagos_familia_persona').on(t.personaId, t.creadoEn.desc()),
    index('idx_pagos_familia_estado').on(t.estado, t.creadoEn.desc()),
    uniqueIndex('uq_pagos_familia_referencia_activa')
      .on(sql`lower(trim(${t.referencia}))`)
      .where(sql`${t.estado} in ('pendiente', 'aprobado') and ${t.referencia} is not null`),
    check('pagos_familia_plan_check', sql`${t.plan} in ('jugador', 'equipo', 'plus')`),
    check('pagos_familia_periodo_check', sql`${t.periodo} in ('mensual', 'anual')`),
    check('pagos_familia_monto_check', sql`${t.monto} >= 0`),
    check('pagos_familia_medio_check', sql`${t.medio} in ('nequi', 'manual', 'wompi')`),
    check('pagos_familia_estado_check', sql`${t.estado} in ('pendiente', 'aprobado', 'rechazado')`),
  ],
).enableRLS();

/**
 * Seguimiento de referidos entre familias: cada 5 familias invitadas que paguen
 * acreditan +1 mes gratis al referidor (extendiendo su vencimiento anual o activando 1 mes Jugador).
 */
export const referidosFamilia = pgTable(
  'referidos_familia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    referidorUsuarioId: uuid('referidor_usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    referidoPersonaId: uuid('referido_persona_id')
      .notNull()
      .unique()
      .references(() => personas.id, { onDelete: 'cascade' }),
    referidoUsuarioId: uuid('referido_usuario_id').references(() => usuarios.id, {
      onDelete: 'set null',
    }),
    pagoAprobadoId: uuid('pago_aprobado_id').references(() => pagosFamilia.id, {
      onDelete: 'set null',
    }),
    pagadoEn: timestamp('pagado_en', { withTimezone: true }),
    acreditadoEn: timestamp('acreditado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_referidos_familia_referidor').on(t.referidorUsuarioId)],
).enableRLS();

/**
 * Lo que un papá pide desde la página sin tener cuenta: crear su equipo, o entrar con
 * un código. Como en `altas_academia`, nada nace hasta que confirma en su chat, y lo
 * que nadie confirma se borra al día siguiente.
 */
export const altasFamilia = pgTable(
  'altas_familia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** El ingreso que espera la página. */
    intentoId: uuid('intento_id')
      .unique()
      .references(() => intentosIngreso.id, { onDelete: 'set null' }),
    tipo: text('tipo', { enum: ['equipo', 'codigo'] }).notNull(),
    /** Con `equipo`: lo que escribió en el formulario. */
    equipo: text('equipo'),
    tiempos: smallint('tiempos'),
    minutos: smallint('minutos'),
    nino: text('nino'),
    dorsal: smallint('dorsal'),
    /** Con `codigo`: el equipo al que lo invitaron. */
    codigo: text('codigo'),
    nombre: text('nombre'),
    /** Queda para que el dueño lo reconozca cuando pida entrar. */
    celular: text('celular'),
    /** Confirmó con ese WhatsApp: el celular es suyo. */
    celularVerificado: boolean('celular_verificado').notNull().default(false),
    versionTerminos: text('version_terminos').notNull(),
    resultado: text('resultado', { enum: ['lista', 'usa_telegram'] }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id').references(() => equipos.id, { onDelete: 'set null' }),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_altas_familia_creada').on(t.creadaEn),
    index('idx_altas_familia_celular').on(t.celular, t.creadaEn),
    index('idx_altas_familia_usuario').on(t.usuarioId),
    index('idx_altas_familia_equipo').on(t.equipoId),
    check(
      'altas_familia_tipo_check',
      sql`(${t.tipo} = 'equipo' and num_nonnulls(${t.equipo}, ${t.tiempos}, ${t.minutos}) = 3)
        or (${t.tipo} = 'codigo' and ${t.codigo} is not null)`,
    ),
    check(
      'altas_familia_resultado_check',
      sql`${t.resultado} is null or ${t.resultado} in ('lista', 'usa_telegram')`,
    ),
  ],
).enableRLS();

/** «Sumar»: otra persona también vio esta jugada, aunque no la anotó. No cambia la cuenta. */
export const eventosSumados = pgTable(
  'eventos_sumados',
  {
    eventoId: uuid('evento_id')
      .notNull()
      .references(() => eventos.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.eventoId, t.usuarioId] }),
    index('idx_eventos_sumados_usuario').on(t.usuarioId),
  ],
).enableRLS();

/**
 * Parámetros editables desde `/admin/planes` para los planes de familias (una sola fila `id = 1`).
 * Si la fila existe, sus valores mandan sobre el `.env` (que queda como respaldo inicial).
 * Cambiarlos aplica a compras nuevas y renovaciones futuras, sin mover lo ya pagado.
 */
export const parametrosPlanesFamilia = pgTable(
  'parametros_planes_familia',
  {
    id: smallint('id').primaryKey().default(1),
    partidosCompletosGratis: smallint('partidos_completos_gratis').notNull().default(1),
    jugadorMes: integer('jugador_mes').notNull().default(9_900),
    jugadorAnio: integer('jugador_anio').notNull().default(79_900),
    equipoMes: integer('equipo_mes').notNull().default(19_900),
    equipoAnio: integer('equipo_anio').notNull().default(159_900),
    referidosParaMesGratis: smallint('referidos_para_mes_gratis').notNull().default(5),
    nequiNumero: text('nequi_numero'),
    nequiTitular: text('nequi_titular').notNull().default('Yako'),
    actualizadoPor: uuid('actualizado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    actualizadoEn: timestamp('actualizado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('parametros_planes_familia_una_fila', sql`${t.id} = 1`),
    check('parametros_planes_familia_partidos_check', sql`${t.partidosCompletosGratis} in (0, 1)`),
    check(
      'parametros_planes_familia_precios_check',
      sql`${t.jugadorMes} >= 0 and ${t.jugadorAnio} >= 0 and ${t.equipoMes} >= 0 and ${t.equipoAnio} >= 0`,
    ),
    check(
      'parametros_planes_familia_referidos_check',
      sql`${t.referidosParaMesGratis} between 1 and 50`,
    ),
  ],
).enableRLS();
