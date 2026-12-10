import { index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Lo que dibuja el botón "📄 PDF" de las estadísticas: el documento armado
 * al mostrar la pantalla (JSON chico) y los botones del mensaje de origen.
 * El PDF recién se dibuja cuando alguien toca el botón; la fila vive 24 h.
 *
 * Va en Postgres y no en Redis porque el despliegue no tiene Redis (ver
 * `docs/despliegue.md`): ahí el botón no aparecía nunca.
 */
export const documentosPdf = pgTable(
  'documentos_pdf',
  {
    id: text('id').primaryKey(),
    contenido: jsonb('contenido').notNull(),
    expiraEn: timestamp('expira_en', { withTimezone: true }).notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_documentos_pdf_expiracion').on(t.expiraEn)],
);
