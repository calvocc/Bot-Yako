import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { alcanceComunicadoEnum, estadoPaqueteAnunciosEnum } from './enums';
import { usuarios } from './identidad';
import { academias, categorias, equipos, sedes } from './organizacion';

/** Publicidad de la academia: solo le llega a quien aceptó recibir anuncios. */
export const anuncios = pgTable(
  'anuncios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    titulo: text('titulo').notNull(),
    texto: text('texto').notNull(),
    alcance: alcanceComunicadoEnum('alcance').notNull(),
    sedeId: uuid('sede_id').references(() => sedes.id, { onDelete: 'cascade' }),
    categoriaId: uuid('categoria_id').references(() => categorias.id, { onDelete: 'cascade' }),
    equipoId: uuid('equipo_id').references(() => equipos.id, { onDelete: 'cascade' }),
    /** Los mensajes que gastó; baja si alguno no se entrega. */
    gastados: integer('gastados').notNull(),
    /** Quien lo creó confirmó que las imágenes son suyas y que las familias autorizaron. */
    creadoPor: uuid('creado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_anuncios_academia_fecha').on(t.academiaId, t.creadoEn.desc()),
    check('anuncios_gastados_check', sql`${t.gastados} >= 0`),
    check(
      'anuncios_alcance_destino_check',
      sql`(${t.alcance} = 'academia' and ${t.sedeId} is null and ${t.categoriaId} is null and ${t.equipoId} is null)
        or (${t.alcance} = 'sede' and ${t.sedeId} is not null and ${t.categoriaId} is null and ${t.equipoId} is null)
        or (${t.alcance} = 'categoria' and ${t.categoriaId} is not null and ${t.sedeId} is null and ${t.equipoId} is null)
        or (${t.alcance} = 'equipo' and ${t.equipoId} is not null and ${t.sedeId} is null and ${t.categoriaId} is null)`,
    ),
  ],
);

/** Se suben antes de enviar el anuncio; las que quedan sin anuncio se borran al otro día. */
export const anunciosImagenes = pgTable(
  'anuncios_imagenes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id, { onDelete: 'cascade' }),
    anuncioId: uuid('anuncio_id').references(() => anuncios.id, { onDelete: 'cascade' }),
    orden: smallint('orden'),
    /** Solo en el carrusel: lo que se lee debajo. */
    texto: text('texto'),
    claveR2: text('clave_r2').notNull(),
    /** El id que le dio Meta: dura 30 días. */
    mediaId: text('media_id'),
    subidaPor: uuid('subida_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_anuncios_imagenes_academia').on(t.academiaId),
    uniqueIndex('uq_anuncios_imagenes_orden').on(t.anuncioId, t.orden),
    index('idx_anuncios_imagenes_sueltas')
      .on(t.creadoEn)
      .where(sql`${t.anuncioId} is null`),
    check('anuncios_imagenes_orden_check', sql`(${t.anuncioId} is null) = (${t.orden} is null)`),
  ],
);

/**
 * Mensajes de más que compra una academia. Se paga por transferencia y el equipo
 * de Yako lo activa; duran hasta que se gastan. Sin borrado en cascada, como las
 * facturas: es historia de cobro.
 */
export const paquetesAnuncios = pgTable(
  'paquetes_anuncios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    academiaId: uuid('academia_id')
      .notNull()
      .references(() => academias.id),
    /** Lo que se escribe en la transferencia: PAQ-4F7K. */
    codigo: text('codigo').notNull().unique(),
    /** Como se llamaba y valía al pedirlo: cambiar el `.env` no lo toca. */
    nombre: text('nombre').notNull(),
    mensajes: integer('mensajes').notNull(),
    /** En pesos, el del día en que se pidió. */
    precio: integer('precio').notNull(),
    gastados: integer('gastados').notNull().default(0),
    estado: estadoPaqueteAnunciosEnum('estado').notNull().default('pendiente'),
    pedidoPor: uuid('pedido_por').references(() => usuarios.id, { onDelete: 'set null' }),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
    comprobanteEn: timestamp('comprobante_en', { withTimezone: true }),
    activadoEn: timestamp('activado_en', { withTimezone: true }),
    activadoPor: uuid('activado_por').references(() => usuarios.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('idx_paquetes_anuncios_academia').on(t.academiaId, t.estado),
    uniqueIndex('uq_paquetes_anuncios_pendiente')
      .on(t.academiaId)
      .where(sql`${t.estado} = 'pendiente'`),
    check('paquetes_anuncios_valores_check', sql`${t.mensajes} > 0 and ${t.precio} >= 0`),
    check('paquetes_anuncios_gastados_check', sql`${t.gastados} between 0 and ${t.mensajes}`),
  ],
);
