import { Injectable } from '@nestjs/common';
import { TypedConfigService } from '../../config/config.service';
import type { ChannelAdapter } from '../channel-adapter.interface';
import type { DestinoMensaje, MensajeEnviado, RespuestaBot } from '../channel.types';
import { type MensajeWhatsApp, renderizarParaWhatsApp } from './whatsapp.render';

const ESPERA_MS = 10_000;

/**
 * Envía por WhatsApp Cloud API. No está en `ChannelRegistry` a propósito: hoy
 * solo se responde a quien escribe, y ningún aviso debe salir por aquí sin
 * plantilla ni permiso.
 */
@Injectable()
export class WhatsappAdapter implements ChannelAdapter {
  readonly canal = 'whatsapp' as const;

  constructor(private readonly config: TypedConfigService) {}

  async enviar(destino: DestinoMensaje, respuesta: RespuestaBot): Promise<MensajeEnviado> {
    let mensajeId = '';

    for (const mensaje of renderizarParaWhatsApp(respuesta)) {
      mensajeId = await this.mandar(destino.chatId, mensaje);
    }

    return { mensajeId };
  }

  /** WhatsApp no tiene acuse de botones. */
  acusarRecibo(): Promise<void> {
    return Promise.resolve();
  }

  private async mandar(chatId: string, mensaje: MensajeWhatsApp): Promise<string> {
    const base = this.config.get('WHATSAPP_API_URL').replace(/\/+$/, '');
    const url = `${base}/${this.config.get('WHATSAPP_API_VERSION')}/${this.config.get('WHATSAPP_PHONE_NUMBER_ID')}/messages`;
    const respuesta = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.get('WHATSAPP_ACCESS_TOKEN')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        // Un celular, o el `user_id` de Meta si lo tiene oculto.
        ...(/^\d+$/.test(chatId) ? { to: chatId } : { recipient: chatId }),
        ...cuerpoDe(mensaje),
      }),
      signal: AbortSignal.timeout(ESPERA_MS),
    });
    const datos = (await respuesta.json().catch(() => null)) as {
      messages?: { id?: string }[];
      error?: { code?: number; error_subcode?: number };
    } | null;

    if (!respuesta.ok) {
      // Solo códigos: el texto del error puede traer el celular.
      throw new Error(
        `WhatsApp respondió ${respuesta.status} (código ${datos?.error?.code ?? '?'}, ${datos?.error?.error_subcode ?? '-'})`,
      );
    }

    return datos?.messages?.[0]?.id ?? '';
  }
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
