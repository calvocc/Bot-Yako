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
