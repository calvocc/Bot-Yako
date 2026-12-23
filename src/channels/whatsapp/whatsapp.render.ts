import type { Boton, RespuestaBot } from '../channel.types';

/**
 * Traducción de una RespuestaBot al formato interactivo de WhatsApp Cloud API.
 *
 * Los límites son de la plataforma, no elegidos por nosotros:
 *  - hasta 3 botones de respuesta rápida por mensaje;
 *  - hasta 10 filas en un mensaje de lista;
 *  - 20 caracteres en el rótulo de un botón, 24 en el título de una fila;
 *  - 256 bytes en el id que viaja de ida y vuelta;
 *  - 4096 caracteres en un texto suelto y 1024 en el de un mensaje con botones.
 */
export const MAX_BOTONES_RESPUESTA = 3;
export const MAX_FILAS_LISTA = 10;
export const MAX_CARACTERES_ROTULO_BOTON = 20;
export const MAX_CARACTERES_TITULO_FILA = 24;
export const MAX_CARACTERES_TEXTO = 4096;
export const MAX_CARACTERES_CUERPO = 1024;

export type MensajeWhatsApp =
  | { tipo: 'texto'; cuerpo: string }
  | { tipo: 'botones'; cuerpo: string; botones: { id: string; titulo: string }[] }
  | {
      tipo: 'lista';
      cuerpo: string;
      rotuloBoton: string;
      filas: { id: string; titulo: string }[];
    }
  | { tipo: 'enlace'; cuerpo: string; rotulo: string; url: string }
  | { tipo: 'pedir_celular'; cuerpo: string };

export interface OpcionesRender {
  /** Rótulo del botón que despliega la lista. */
  rotuloLista?: string;
}

/**
 * Elige la representación según cuántas opciones haya, y devuelve los
 * mensajes a mandar en orden.
 *
 * Un grupo de más de 3 botones se convierte en lista automáticamente. Más
 * de 10 opciones —el panel en vivo, una plantilla completa— no entran en
 * una sola lista de WhatsApp, así que se reparten en varias listas
 * seguidas: el bot ya no pagina en los flujos (Telegram muestra todo de
 * una), y es este canal el que tiene que adaptarse. Los ids viajan intactos
 * y son estables —nunca posicionales—, así que el flujo acepta la opción
 * venga de la lista que venga, sin guardar en qué página se estaba.
 */
export function renderizarParaWhatsApp(
  original: RespuestaBot,
  opciones: OpcionesRender = {},
): MensajeWhatsApp[] {
  const mensajes = armar(original, opciones);
  const [primero] = mensajes;

  // Un texto largo no cabe junto a los botones: va antes, en mensajes aparte.
  if (primero.tipo === 'texto') return trozos(primero.cuerpo);
  if (primero.cuerpo.length <= MAX_CARACTERES_CUERPO) return mensajes;

  return [...trozos(primero.cuerpo), { ...primero, cuerpo: 'Elige aquí:' }, ...mensajes.slice(1)];
}

function trozos(texto: string): MensajeWhatsApp[] {
  const partes: MensajeWhatsApp[] = [];

  for (let i = 0; i === 0 || i < texto.length; i += MAX_CARACTERES_TEXTO) {
    partes.push({ tipo: 'texto', cuerpo: texto.slice(i, i + MAX_CARACTERES_TEXTO) });
  }

  return partes;
}

function armar(original: RespuestaBot, opciones: OpcionesRender): MensajeWhatsApp[] {
  if (original.pedirCelular) return [{ tipo: 'pedir_celular', cuerpo: original.texto }];

  const [unico, ...resto] = original.botones ?? [];

  if (unico?.url && resto.length === 0) {
    return [
      {
        tipo: 'enlace',
        cuerpo: original.texto,
        rotulo: recortar(unico.texto, MAX_CARACTERES_ROTULO_BOTON),
        url: unico.url,
      },
    ];
  }

  // Un enlace no se puede mezclar con otros botones: va escrito en el mensaje.
  const enlaces = (original.botones ?? []).flatMap((b) => (b.url ? [`${b.texto}: ${b.url}`] : []));
  const respuesta = { ...original, texto: [original.texto, ...enlaces].join('\n\n') };
  const botones = (respuesta.botones ?? []).filter((b) => !b.url);

  if (botones.length === 0) {
    return [{ tipo: 'texto', cuerpo: respuesta.texto }];
  }

  if (botones.length <= MAX_BOTONES_RESPUESTA) {
    return [
      {
        tipo: 'botones',
        cuerpo: respuesta.texto,
        botones: botones.map((boton) => ({
          id: boton.id,
          titulo: recortar(boton.texto, MAX_CARACTERES_ROTULO_BOTON),
        })),
      },
    ];
  }

  const rotuloBoton = recortar(opciones.rotuloLista ?? 'Ver opciones', MAX_CARACTERES_ROTULO_BOTON);
  const partes = Math.ceil(botones.length / MAX_FILAS_LISTA);
  const mensajes: MensajeWhatsApp[] = [];

  for (let parte = 0; parte < partes; parte++) {
    mensajes.push({
      tipo: 'lista',
      // El cuerpo es obligatorio en una lista: las que siguen a la primera
      // solo dicen que continúan, sin repetir la pregunta.
      cuerpo: parte === 0 ? respuesta.texto : `Más opciones (${parte + 1}/${partes})`,
      rotuloBoton,
      filas: botones.slice(parte * MAX_FILAS_LISTA, (parte + 1) * MAX_FILAS_LISTA).map((boton) => ({
        id: boton.id,
        titulo: recortar(boton.texto, MAX_CARACTERES_TITULO_FILA),
      })),
    });
  }

  return mensajes;
}

/** Avisa de rótulos que WhatsApp truncaría, para detectarlos en desarrollo. */
export function rotulosDemasiadoLargos(botones: Boton[]): Boton[] {
  return botones.filter((boton) => boton.texto.length > MAX_CARACTERES_ROTULO_BOTON);
}

function recortar(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo - 1)}…`;
}
