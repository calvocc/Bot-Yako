import { dato } from './plantillas';
import type { EnvioPlantilla } from './whatsapp.adapter';

export const MAX_IMAGENES_ANUNCIO = 5;
export const MAX_TITULO_ANUNCIO = 60;
export const MAX_TEXTO_ANUNCIO = 500;
export const MAX_TEXTO_IMAGEN = 120;
export const ID_SIN_ANUNCIOS = 'wa:anu:baja';

/**
 * Las plantillas de publicidad (categoría `marketing`): `anuncio_imagen` lleva una
 * imagen arriba; `anuncio_carrusel_2` a `_5`, una tarjeta por imagen. Meta pide
 * una por cada cantidad y que todas las tarjetas tengan lo mismo. Cambiar algo
 * obliga a aprobarlas otra vez, con otro nombre.
 */
export const PLANTILLA_ANUNCIO = {
  cuerpo: 'Anuncio de {{1}}: {{2}}. {{3}} Toca el botón para ver los detalles en Yako.',
  /** El texto de cada tarjeta: Meta no deja que sea solo el dato. */
  tarjeta: 'Sobre esta imagen: {{1}}.',
  /** En este orden, debajo del mensaje o dentro de cada tarjeta. */
  botones: [
    { texto: 'Ver más', url: 'https://yako.futbol/familia/mensajes' },
    { texto: 'No más anuncios' },
  ],
} as const;

const BOTON_BAJA = { id: ID_SIN_ANUNCIOS, indice: 1 };

export interface AnuncioParaEnviar {
  academia: string;
  titulo: string;
  texto: string;
  /** Los ids que dio Meta al subirlas, en orden. */
  imagenes: readonly { mediaId: string; texto: string | null }[];
}

/** La plantilla ya pone el punto después del dato. */
const sinPunto = (texto: string) => texto.trim().replace(/[.…]+$/, '');
const conPunto = (texto: string) => (/[.!?…]$/.test(texto.trim()) ? texto : `${texto.trim()}.`);

export function plantillaDeAnuncio(a: AnuncioParaEnviar): EnvioPlantilla {
  const parametros = [
    dato(a.academia),
    dato(sinPunto(a.titulo)),
    dato(conPunto(a.texto), MAX_TEXTO_ANUNCIO + 1),
  ];
  if (a.imagenes.length === 1) {
    return {
      nombre: 'anuncio_imagen',
      parametros,
      imagen: a.imagenes[0].mediaId,
      boton: BOTON_BAJA,
    };
  }

  return {
    nombre: `anuncio_carrusel_${a.imagenes.length}`,
    parametros,
    tarjetas: a.imagenes.map((i) => ({
      imagen: i.mediaId,
      parametros: [dato(sinPunto(i.texto ?? ''))],
      boton: BOTON_BAJA,
    })),
  };
}
