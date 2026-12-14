import { date, index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { accionEstadoPersonaEnum } from './enums';
import { usuarios } from './identidad';
import { personas } from './organizacion';

/**
 * Auditoría de cada cambio de estado de un niño: qué se hizo, desde cuándo
 * aplica y quién lo hizo. La factura la muestra y sirve para detectar
 * activaciones e inactivaciones repetidas (sección 6.4 del producto).
 */
export const personasCambiosEstado = pgTable(
  'personas_cambios_estado',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    accion: accionEstadoPersonaEnum('accion').notNull(),
    /** Desde cuándo aplica: hoy para activar, fin de mes para inactivar. */
    efectivoEn: date('efectivo_en').notNull(),
    /** Null = lo hizo el sistema (cierre de mes, migración). */
    usuarioId: uuid('usuario_id').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_personas_cambios_persona').on(t.personaId, t.creadoEn)],
);
