import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { intentosIngreso } from './auth';
import { usuarios } from './identidad';
import { academias } from './organizacion';

/**
 * Lo que alguien pide desde las páginas públicas de Yako (`yako.futbol` y `/torneos`).
 * Se guarda antes de mandar el correo, para que ninguna se pierda si el correo falla.
 */
export const solicitudesSitio = pgTable(
  'solicitudes_sitio',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** `academia`: quiere probar Yako. `torneo`: quiere organizar un campeonato. */
    tipo: text('tipo', { enum: ['academia', 'torneo'] }).notNull(),
    /** Nombre de la academia o del torneo. */
    organizacion: text('organizacion').notNull(),
    nombre: text('nombre').notNull(),
    /** Solo dígitos, con indicativo. */
    whatsapp: text('whatsapp').notNull(),
    /** Niños de la academia o equipos del torneo. */
    cantidad: integer('cantidad'),
    intentos: smallint('intentos').notNull().default(0),
    ultimoIntentoEn: timestamp('ultimo_intento_en', { withTimezone: true }),
    enviadaEn: timestamp('enviada_en', { withTimezone: true }),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('solicitudes_sitio_tipo_check', sql`${t.tipo} in ('academia', 'torneo')`),
    index('idx_solicitudes_sitio_creada').on(t.creadaEn),
    index('idx_solicitudes_sitio_pendientes')
      .on(t.creadaEn)
      .where(sql`${t.enviadaEn} is null`),
  ],
);

/**
 * Academias pedidas desde la página principal o desde el perfil. La academia no
 * existe hasta que quien la pide confirma en su chat; lo que nadie confirma se
 * borra al día siguiente (`AltaAcademiaService.borrarSinConfirmar`).
 *
 * La fila confirmada queda sin los datos de la persona, que ya están en su ficha:
 * solo recuerda que esa cuenta ya usó sus días de prueba.
 */
export const altasAcademia = pgTable(
  'altas_academia',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** El ingreso que espera la página. Vacío si la creó con sesión. */
    intentoId: uuid('intento_id')
      .unique()
      .references(() => intentosIngreso.id, { onDelete: 'set null' }),
    academia: text('academia').notNull(),
    /** Código DANE del municipio. */
    ciudad: text('ciudad').notNull(),
    nombre: text('nombre'),
    /** `573005550188`. Es el contacto, no la prueba de quién es. */
    celular: text('celular'),
    versionTerminos: text('version_terminos').notNull(),
    /** `ya_dirige`: entra a la que ya tenía. Con los dos últimos no se creó nada. */
    resultado: text('resultado', {
      enum: ['creada', 'ya_dirige', 'prueba_usada', 'usa_telegram'],
    }),
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'cascade' }),
    academiaId: uuid('academia_id').references(() => academias.id, { onDelete: 'set null' }),
    creadaEn: timestamp('creada_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'altas_academia_resultado_check',
      sql`${t.resultado} in ('creada', 'ya_dirige', 'prueba_usada', 'usa_telegram')`,
    ),
    index('idx_altas_academia_creada').on(t.creadaEn),
    index('idx_altas_academia_usuario').on(t.usuarioId),
  ],
).enableRLS();
