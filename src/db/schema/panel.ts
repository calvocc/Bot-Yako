import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { DatosComunicado } from '../../api/comunicados-tipos';
import { alcanceComunicadoEnum, caraSesionEnum, tipoComunicadoEnum } from './enums';
import { usuarios } from './identidad';
import { academias, categorias, equipos, personas, sedes } from './organizacion';

/**
 * Celular de un acudiente, anotado por la academia en la ficha del niño.
 * Cuando ese número entre a Yako por WhatsApp queda vinculado solo
 * (`usuario_id`). Sin cuenta todavía: `usuario_id` null.
 */
export const acudientesContacto = pgTable(
  'acudientes_contacto',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    /** Formato E.164, por ejemplo +573101234567. */
    celular: text('celular').notNull(),
    nombre: text('nombre').notNull(),
    parentesco: text('parentesco'),
    /** El que recibe lo que va solo al principal. Si ninguno está marcado, es el primero anotado. */
    principal: boolean('principal').notNull().default(false),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    anotadoPor: uuid('anotado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('acudientes_contacto_persona_celular_key').on(t.personaId, t.celular),
    // Para vincular al entrar: "¿este número es acudiente de algún niño?".
    index('idx_acudientes_contacto_celular').on(t.celular),
    uniqueIndex('uq_acudientes_contacto_principal')
      .on(t.personaId)
      .where(sql`${t.principal}`),
  ],
);

/**
 * Enlace para que un acudiente anotado conecte su cuenta (`usuario_id` del
 * contacto). Sirve una vez y vence a los 7 días. Uno solo abierto por
 * acudiente: sacar otro anula el anterior. `rechazada_en` va con `revocada_en`
 * cuando quien lo abrió dijo que no era esa persona.
 */
export const acudientesInvitaciones = pgTable(
  'acudientes_invitaciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    acudienteId: uuid('acudiente_id')
      .notNull()
      .references(() => acudientesContacto.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    /** `YAKO-XXXXXX`, el mismo formato de los demás códigos de `/unirme`. */
    codigo: text('codigo').notNull().unique(),
    expiraEn: timestamp('expira_en', { withTimezone: true }).notNull(),
    canjeadaEn: timestamp('canjeada_en', { withTimezone: true }),
    revocadaEn: timestamp('revocada_en', { withTimezone: true }),
    rechazadaEn: timestamp('rechazada_en', { withTimezone: true }),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_acudientes_invitaciones_acudiente').on(t.acudienteId, t.creadoEn.desc()),
    uniqueIndex('uq_acudientes_invitaciones_abierta')
      .on(t.acudienteId)
      .where(sql`canjeada_en is null and revocada_en is null`),
  ],
);

/**
 * Enlace temporal de invitado (1 a 7 días) para ver un solo equipo sin poder
 * editar nada. Solo se guarda el SHA-256 del token.
 */
export const invitadosAcceso = pgTable(
  'invitados_acceso',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id')
      .notNull()
      .references(() => equipos.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    /** Qué ve del equipo (`SECCIONES_INVITADO`). Los enlaces de antes veían todo. */
    secciones: text('secciones')
      .array()
      .notNull()
      .default(sql`'{plantilla,partidos,cifras,alertas,entrenos}'::text[]`),
    tokenHash: text('token_hash').notNull().unique(),
    expiraEn: timestamp('expira_en', { withTimezone: true }).notNull(),
    revocadoEn: timestamp('revocado_en', { withTimezone: true }),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_invitados_acceso_academia').on(t.academiaId, t.creadoEn.desc())],
);

/**
 * Sesión del panel web. Solo se guarda el hash del token: quien lea la base
 * no puede entrar con él. Vence a los 30 días (academia) o 90 (familia), y
 * se renueva al usarla. Si `equipoInvitadoId` está presente, la sesión es de
 * invitado temporal (solo lectura sobre ese único equipo).
 */
export const sesiones = pgTable(
  'sesiones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    /** SHA-256 del token, en hexadecimal. */
    tokenHash: text('token_hash').notNull().unique(),
    cara: caraSesionEnum('cara').notNull(),
    dispositivo: text('dispositivo'),
    /** Si existe, restringe esta sesión a modo lectura sobre un único equipo. */
    equipoInvitadoId: uuid('equipo_invitado_id').references(() => equipos.id, {
      onDelete: 'cascade',
    }),
    invitadoId: uuid('invitado_id').references(() => invitadosAcceso.id, {
      onDelete: 'cascade',
    }),
    /** True cuando la sesión se abrió verificando una passkey (huella o rostro). */
    conPasskey: boolean('con_passkey').notNull().default(false),
    venceEn: timestamp('vence_en', { withTimezone: true }).notNull(),
    ultimoUsoEn: timestamp('ultimo_uso_en', { withTimezone: true }).notNull().defaultNow(),
    revocadaEn: timestamp('revocada_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_sesiones_usuario').on(t.usuarioId),
    index('idx_sesiones_invitado')
      .on(t.invitadoId)
      .where(sql`invitado_id is not null`),
  ],
);

/**
 * Acceso del niño a su propia vista (`/jugador/*`). Cada fila es un aparato:
 * nace como un enlace de un solo uso que crea su acudiente y, al canjearlo,
 * guarda la sesión de ese aparato. No es una fila de `sesiones` porque el niño
 * no es un usuario: así su token no sirve en ninguna ruta de familia ni de
 * academia. De los dos tokens solo se guarda el SHA-256.
 */
export const accesosJugador = pgTable(
  'accesos_jugador',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    /** El acudiente que lo creó: si deja de serlo, el acceso se corta. */
    autorizadoPor: uuid('autorizado_por')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    enlaceHash: text('enlace_hash').notNull().unique(),
    enlaceVenceEn: timestamp('enlace_vence_en', { withTimezone: true }).notNull(),
    /** Los cuatro son null hasta que el niño abre el enlace y entra. */
    canjeadoEn: timestamp('canjeado_en', { withTimezone: true }),
    sesionHash: text('sesion_hash').unique(),
    sesionVenceEn: timestamp('sesion_vence_en', { withTimezone: true }),
    ultimoUsoEn: timestamp('ultimo_uso_en', { withTimezone: true }),
    /** "iPhone", "Tablet Android"…: para que el acudiente lo reconozca. */
    dispositivo: text('dispositivo'),
    revocadoEn: timestamp('revocado_en', { withTimezone: true }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_accesos_jugador_persona').on(t.personaId),
    index('idx_accesos_jugador_autorizado_por').on(t.autorizadoPor),
  ],
);

/**
 * Comunicados enviados por la academia (a toda la academia, una sede, una
 * categoría o un equipo). Visibles en el panel de padres y reenviados por el
 * canal cuando hay tutores vinculados.
 */
export const comunicados = pgTable(
  'comunicados',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    titulo: text('titulo').notNull(),
    cuerpo: text('cuerpo').notNull(),
    /** Con `datos`, de dónde salen el título y el cuerpo. Nulos en los que se escribían a mano. */
    tipo: tipoComunicadoEnum('tipo'),
    datos: jsonb('datos').$type<DatosComunicado>(),
    /** A cuántos acudientes les llegó al enviarlo. */
    notificados: integer('notificados'),
    alcance: alcanceComunicadoEnum('alcance').notNull(),
    sedeId: uuid('sede_id').references(() => sedes.id, { onDelete: 'cascade' }),
    categoriaId: uuid('categoria_id').references(() => categorias.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id').references(() => equipos.id, { onDelete: 'cascade' }),
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_comunicados_academia_fecha').on(t.academiaId, t.creadoEn.desc()),
    check(
      'comunicados_alcance_destino_check',
      sql`(${t.alcance} = 'academia' and ${t.sedeId} is null and ${t.categoriaId} is null and ${t.equipoId} is null)
        or (${t.alcance} = 'sede' and ${t.sedeId} is not null and ${t.categoriaId} is null and ${t.equipoId} is null)
        or (${t.alcance} = 'categoria' and ${t.categoriaId} is not null and ${t.sedeId} is null and ${t.equipoId} is null)
        or (${t.alcance} = 'equipo' and ${t.equipoId} is not null and ${t.sedeId} is null and ${t.categoriaId} is null)`,
    ),
  ],
);
