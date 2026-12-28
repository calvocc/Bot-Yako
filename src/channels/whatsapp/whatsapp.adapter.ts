import { Injectable } from '@nestjs/common';
import { TypedConfigService } from '../../config/config.service';
import type { ChannelAdapter } from '../channel-adapter.interface';
import type { DestinoMensaje, MensajeEnviado, RespuestaBot } from '../channel.types';
import { IDIOMA_PLANTILLAS } from './plantillas';
import { type MensajeWhatsApp, renderizarParaWhatsApp } from './whatsapp.render';

const ESPERA_MS = 10_000;
const ESPERA_IMAGEN_MS = 30_000;

/** Meta contestó que no: el mensaje no salió. Un corte de red no llega aquí. */
export class ErrorWhatsapp extends Error {
  constructor(
    readonly codigo: number | null,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

const SIN_CONEXION = new Set([
  'ECONNREFUSED',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/** No hubo conexión con Meta: se puede repetir sin que llegue dos veces. */
export function noAlcanzoASalir(error: unknown): boolean {
  const causa = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined;

  return SIN_CONEXION.has(causa?.code ?? '');
}

interface Contenido {
  parametros: readonly string[];
  /** Id de una imagen ya subida a Meta (`subirImagen`): va arriba. */
  imagen?: string;
  /**
   * Con `id`, vuelve en el webhook cuando toca el botón; con `url`, es el final de
   * la dirección que abre. Sin él, el botón siempre abre la misma página.
   */
  boton?: { id: string; indice?: number } | { url: string };
}

export interface EnvioPlantilla extends Contenido {
  nombre: string;
  /** Las de un carrusel, cada una con su imagen, su texto y su botón. */
  tarjetas?: readonly Contenido[];
}

/**
 * Envía por WhatsApp Cloud API. No está en `ChannelRegistry` a propósito: los
 * avisos salen solo de `AvisosWhatsappService`, que mira el permiso, las 24
 * horas y la bolsa de la academia.
 */
@Injectable()
export class WhatsappAdapter implements ChannelAdapter {
  readonly canal = 'whatsapp' as const;

  constructor(private readonly config: TypedConfigService) {}

  async enviar(destino: DestinoMensaje, respuesta: RespuestaBot): Promise<MensajeEnviado> {
    let mensajeId = '';

    for (const mensaje of renderizarParaWhatsApp(respuesta)) {
      mensajeId = await this.mandar(destino.chatId, cuerpoDe(mensaje));
    }

    return { mensajeId };
  }

  /** Lo único que se puede mandar a quien no ha escrito en 24 horas. Se cobra. */
  async enviarPlantilla(chatId: string, plantilla: EnvioPlantilla): Promise<string> {
    return this.mandar(chatId, {
      type: 'template',
      template: {
        name: plantilla.nombre,
        language: { code: IDIOMA_PLANTILLAS },
        components: [
          ...componentesDe(plantilla),
          ...(plantilla.tarjetas
            ? [
                {
                  type: 'carousel',
                  cards: plantilla.tarjetas.map((t, i) => ({
                    card_index: i,
                    components: componentesDe(t),
                  })),
                },
              ]
            : []),
        ],
      },
    });
  }

  /** La deja en Meta 30 días y devuelve su id, para usarla en una plantilla. */
  async subirImagen(imagen: { buffer: Buffer; contentType: string }): Promise<string> {
    const cuerpo = new FormData();
    cuerpo.set('messaging_product', 'whatsapp');
    cuerpo.set('type', imagen.contentType);
    cuerpo.set(
      'file',
      new Blob([new Uint8Array(imagen.buffer)], { type: imagen.contentType }),
      `imagen.${imagen.contentType === 'image/png' ? 'png' : 'jpg'}`,
    );
    const { id } = await this.pedir<{ id?: string }>('media', cuerpo, ESPERA_IMAGEN_MS);
    if (!id) throw new Error('Meta no devolvió el id de la imagen');

    return id;
  }

  /** WhatsApp no tiene acuse de botones. */
  acusarRecibo(): Promise<void> {
    return Promise.resolve();
  }

  private async mandar(chatId: string, cuerpo: object): Promise<string> {
    const datos = await this.pedir<{ messages?: { id?: string }[] }>(
      'messages',
      JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        // Un celular, o el `user_id` de Meta si lo tiene oculto.
        ...(/^\d+$/.test(chatId) ? { to: chatId } : { recipient: chatId }),
        ...cuerpo,
      }),
      ESPERA_MS,
    );

    return datos.messages?.[0]?.id ?? '';
  }

  private async pedir<T extends object>(
    recurso: 'messages' | 'media',
    body: string | FormData,
    espera: number,
  ): Promise<T> {
    const base = this.config.get('WHATSAPP_API_URL').replace(/\/+$/, '');
    const url = `${base}/${this.config.get('WHATSAPP_API_VERSION')}/${this.config.get('WHATSAPP_PHONE_NUMBER_ID')}/${recurso}`;
    const respuesta = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.get('WHATSAPP_ACCESS_TOKEN')}`,
        ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
      signal: AbortSignal.timeout(espera),
    });
    const datos = (await respuesta.json().catch(() => null)) as
      (T & { error?: { code?: number; error_subcode?: number } }) | null;

    if (!respuesta.ok) {
      // Solo códigos: el texto del error puede traer el celular.
      throw new ErrorWhatsapp(
        datos?.error?.code ?? null,
        `WhatsApp respondió ${respuesta.status} (código ${datos?.error?.code ?? '?'}, ${datos?.error?.error_subcode ?? '-'})`,
      );
    }

    return datos ?? ({} as T);
  }
}

function componentesDe({ imagen, parametros, boton }: Contenido): object[] {
  return [
    ...(imagen ? [{ type: 'header', parameters: [{ type: 'image', image: { id: imagen } }] }] : []),
    { type: 'body', parameters: parametros.map((text) => ({ type: 'text', text })) },
    ...botonDe(boton),
  ];
}

function botonDe(boton: Contenido['boton']): object[] {
  if (!boton) return [];

  return [
    'id' in boton
      ? {
          type: 'button',
          sub_type: 'quick_reply',
          index: String(boton.indice ?? 0),
          parameters: [{ type: 'payload', payload: boton.id }],
        }
      : {
          type: 'button',
          sub_type: 'url',
          index: '0',
          parameters: [{ type: 'text', text: boton.url }],
        },
  ];
}

function cuerpoDe(m: MensajeWhatsApp): object {
  if (m.tipo === 'texto') return { type: 'text', text: { body: m.cuerpo } };

  return { type: 'interactive', interactive: { body: { text: m.cuerpo }, ...interactivo(m) } };
}

function interactivo(m: Exclude<MensajeWhatsApp, { tipo: 'texto' }>): object {
  switch (m.tipo) {
    case 'botones':
      return {
        type: 'button',
        action: {
          buttons: m.botones.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.titulo } })),
        },
      };
    case 'lista':
      return {
        type: 'list',
        action: {
          button: m.rotuloBoton,
          sections: [{ rows: m.filas.map((f) => ({ id: f.id, title: f.titulo })) }],
        },
      };
    case 'enlace':
      return {
        type: 'cta_url',
        action: { name: 'cta_url', parameters: { display_text: m.rotulo, url: m.url } },
      };
    case 'pedir_celular':
      return { type: 'request_contact_info', action: { name: 'request_contact_info' } };
  }
}
