import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  estadoDenunciaFotoEnum,
  estadoFotoEnum,
  motivoDenunciaFotoEnum,
  planInvitadoEnum,
  tipoPublicacionEnum,
  tipoReaccionEnum,
} from './enums';
import { usuarios } from './identidad';
import { academias, equipos, jugadores, personas } from './organizacion';
import { partidos } from './partidos';
import { academiaPersonal } from './personal';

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

/**
 * Fotos de partidos del módulo Comunidad (Entrega 2).
 *
 * Toda foto pertenece a un partido en curso o cerrado y se almacena en el
 * bucket privado R2 con metadatos EXIF/GPS eliminados en el servidor.
 * - Si la sube un padre, `jugadorId` apunta al hijo en ese equipo.
 * - Si la sube un entrenador, `jugadorId` queda nulo (vive en partido y muro del equipo).
 */
export const fotos = pgTable(
  'fotos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    partidoId: uuid('partido_id')
      .notNull()
      .references(() => partidos.id, { onDelete: 'cascade' }),
    jugadorId: uuid('jugador_id').references(() => jugadores.id, { onDelete: 'set null' }),
    subidaPor: uuid('subida_por')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    claveR2: text('clave_r2').notNull(),
    mimeType: text('mime_type').notNull(),
    estado: estadoFotoEnum('estado').notNull().default('visible'),
    retiradaEn: timestamp('retirada_en', { withTimezone: true }),
    evidenciaHasta: timestamp('evidencia_hasta', { withTimezone: true }),
    /** Fecha en que la tarea diaria borró el archivo de R2 (la fila se conserva por trazabilidad/reincidencia). */
    evidenciaPurgadaEn: timestamp('evidencia_purgada_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_fotos_partido_visible')
      .on(t.partidoId, t.creadoEn)
      .where(sql`${t.estado} = 'visible'`),
    index('idx_fotos_jugador_visible')
      .on(t.jugadorId, t.creadoEn)
      .where(sql`${t.estado} = 'visible'`),
    index('idx_fotos_academia_autor_estado').on(t.academiaId, t.subidaPor, t.estado),
    index('idx_fotos_equipo').on(t.equipoId, t.creadoEn),
    index('idx_fotos_evidencia_pendiente')
      .on(t.evidenciaHasta)
      .where(
        sql`${t.estado} = 'retirada' and ${t.evidenciaHasta} is not null and ${t.evidenciaPurgadaEn} is null`,
      ),
  ],
);

/**
 * Menores marcados como presentes en una foto de partido.
 * Todos deben tener autorización `foto_comunidad` vigente al subir y al leer;
 * revocarla oculta de inmediato las fotos donde aparezca el menor.
 */
export const fotoPersonas = pgTable(
  'foto_personas',
  {
    fotoId: uuid('foto_id')
      .notNull()
      .references(() => fotos.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.fotoId, t.personaId] }),
    index('idx_foto_personas_persona').on(t.personaId),
  ],
);

/**
 * Un familiar que sigue a UN niño (Comunidad — Entrega 3). Lo invita su
 * acudiente con un enlace de un solo uso y entra con sesión propia, como el
 * niño en `accesos_jugador`: no es un usuario, y su token no sirve en ninguna
 * otra ruta. No confundir con `invitados_acceso`, el invitado temporal que crea
 * la academia para ver un equipo.
 */
export const familiaresInvitados = pgTable(
  'familiares_invitados',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    /** El acudiente que responde por él: si deja de serlo, el acceso se corta. */
    invitadoPor: uuid('invitado_por')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    parentesco: text('parentesco').notNull(),
    plan: planInvitadoEnum('plan').notNull().default('basico'),
    /** El texto que autorizó el acudiente al invitarlo y que aceptó el familiar al entrar. */
    versionTexto: text('version_texto').notNull(),
    /** De los dos tokens solo se guarda el SHA-256. */
    enlaceHash: text('enlace_hash').notNull().unique(),
    enlaceVenceEn: timestamp('enlace_vence_en', { withTimezone: true }).notNull(),
    /** Se vacían al sacar un enlace nuevo: el aparato de antes queda desconectado. */
    canjeadoEn: timestamp('canjeado_en', { withTimezone: true }),
    sesionHash: text('sesion_hash').unique(),
    sesionVenceEn: timestamp('sesion_vence_en', { withTimezone: true }),
    /** Cuándo se comprometió a no reenviar ni publicar las fotos. */
    compromisoEn: timestamp('compromiso_en', { withTimezone: true }),
    ultimoUsoEn: timestamp('ultimo_uso_en', { withTimezone: true }),
    revocadoEn: timestamp('revocado_en', { withTimezone: true }),
    revocadoPor: uuid('revocado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** Solo si lo quitó la academia: lo ve la familia, no el familiar. */
    motivoAcademia: text('motivo_academia'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_familiares_invitados_persona').on(t.personaId),
    index('idx_familiares_invitados_invitado_por').on(t.invitadoPor),
  ],
);

/**
 * Denuncias sobre fotos de Comunidad.
 * Puede radicarla un adulto (`usuarioId`) un niño desde su vista
 * (`personaId`) o un familiar invitado (`invitadoId`).
 * Quien subió la foto nunca ve quién la denunció; la academia sí.
 */
export const denunciasFoto = pgTable(
  'denuncias_foto',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    fotoId: uuid('foto_id')
      .notNull()
      .references(() => fotos.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'set null' }),
    invitadoId: uuid('invitado_id').references(() => familiaresInvitados.id, {
      onDelete: 'set null',
    }),
    motivo: motivoDenunciaFotoEnum('motivo').notNull(),
    detalle: text('detalle'),
    esCasoGrave: boolean('es_caso_grave').notNull().default(false),
    estado: estadoDenunciaFotoEnum('estado').notNull().default('pendiente'),
    resolucionNota: text('resolucion_nota'),
    resueltaPor: uuid('resuelta_por').references(() => usuarios.id, { onDelete: 'set null' }),
    resueltaEn: timestamp('resuelta_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'denuncias_foto_un_solo_autor',
      sql`num_nonnulls(${t.usuarioId}, ${t.personaId}, ${t.invitadoId}) <= 1`,
    ),
    index('idx_denuncias_foto_academia_estado').on(t.academiaId, t.estado, t.creadoEn),
    index('idx_denuncias_foto_foto').on(t.fotoId),
    index('idx_denuncias_foto_persona').on(t.personaId),
    index('idx_denuncias_foto_invitado').on(t.invitadoId),
  ],
);

/**
 * Bloqueo inmediato de cuenta por caso grave (contenido sexual o que ponga en
 * riesgo a un menor). Aditivo sobre `usuarios`: no altera filas existentes y
 * bloquea sesiones activas y nuevos inicios hasta revisión de Yako.
 */
export const comunidadBloqueosGraves = pgTable(
  'comunidad_bloqueos_graves',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    denunciaId: uuid('denuncia_id').references(() => denunciasFoto.id, { onDelete: 'set null' }),
    /** Ficha `academia_personal` que pasó de `activo` a `suspendido` por este bloqueo (solo se restaura esa). */
    personalSuspendidoId: uuid('personal_suspendido_id').references(() => academiaPersonal.id, {
      onDelete: 'set null',
    }),
    motivo: text('motivo').notNull(),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    levantadoEn: timestamp('levantado_en', { withTimezone: true }),
  },
  (t) => [
    index('idx_comunidad_bloqueos_graves_usuario_activo')
      .on(t.usuarioId)
      .where(sql`${t.levantadoEn} is null`),
  ],
);

/**
 * Una reacción por persona en cada publicación o foto.
 * El niño y el familiar invitado no son usuarios: reaccionan como `persona` y
 * como `invitado`.
 */
export const reacciones = pgTable(
  'reacciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    publicacionId: uuid('publicacion_id').references(() => publicaciones.id, {
      onDelete: 'cascade',
    }),
    fotoId: uuid('foto_id').references(() => fotos.id, { onDelete: 'cascade' }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id').references(() => personas.id, { onDelete: 'cascade' }),
    invitadoId: uuid('invitado_id').references(() => familiaresInvitados.id, {
      onDelete: 'cascade',
    }),
    tipo: tipoReaccionEnum('tipo').notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('reacciones_usuario_key').on(t.publicacionId, t.usuarioId),
    unique('reacciones_persona_key').on(t.publicacionId, t.personaId),
    unique('reacciones_foto_usuario_key').on(t.fotoId, t.usuarioId),
    unique('reacciones_foto_persona_key').on(t.fotoId, t.personaId),
    unique('reacciones_invitado_key').on(t.publicacionId, t.invitadoId),
    unique('reacciones_foto_invitado_key').on(t.fotoId, t.invitadoId),
    index('idx_reacciones_usuario').on(t.usuarioId),
    index('idx_reacciones_persona').on(t.personaId),
    index('idx_reacciones_invitado').on(t.invitadoId),
    index('idx_reacciones_foto')
      .on(t.fotoId)
      .where(sql`${t.fotoId} is not null`),
    check(
      'reacciones_autor_check',
      sql`num_nonnulls(${t.usuarioId}, ${t.personaId}, ${t.invitadoId}) = 1`,
    ),
    check('reacciones_objetivo_check', sql`num_nonnulls(${t.publicacionId}, ${t.fotoId}) = 1`),
  ],
);
