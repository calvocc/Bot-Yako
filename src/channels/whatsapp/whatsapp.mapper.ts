import { normalizarCelular } from '../../api/panel';
import type { MensajeEntrante } from '../channel.types';

/** Lo que Yako lee del webhook de WhatsApp Cloud API. Todo puede faltar. */
export interface WebhookWhatsApp {
  object?: string;
  entry?: { changes?: { field?: string; value?: ValorWhatsApp }[] }[];
}

interface ValorWhatsApp {
  metadata?: { phone_number_id?: string };
  contacts?: { profile?: { name?: string }; wa_id?: string; user_id?: string }[];
  messages?: MensajeCrudo[];
  statuses?: EstadoCrudo[];
}

interface EstadoCrudo {
  id?: string;
  status?: string;
  pricing?: { billable?: boolean };
  errors?: { code?: number }[];
}

interface MensajeCrudo {
  id?: string;
  from?: string;
  from_user_id?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  /** El botón de una plantilla. */
  button?: { payload?: string };
  interactive?: { button_reply?: { id?: string }; list_reply?: { id?: string } };
  contacts?: { origin?: string; phones?: { phone?: string; wa_id?: string }[] }[];
}

export interface MensajeWhatsAppEntrante extends MensajeEntrante {
  mensajeId: string;
  /** El celular de quien escribe, en E.164. `null` si lo tiene oculto. */
  celular: string | null;
  /**
   * Compartió un contacto. `celular` solo viene si fue con el botón oficial,
   * que manda el propio; uno reenviado puede ser de cualquiera.
   */
  contacto?: { celular: string | null };
}

/** Los mensajes de un envío de Meta (puede traer varios) para este número. */
export function mapearWebhook(
  cuerpo: WebhookWhatsApp,
  phoneNumberId: string,
): MensajeWhatsAppEntrante[] {
  return valoresDe(cuerpo, phoneNumberId).flatMap((valor) =>
    (valor.messages ?? []).flatMap((m) => mapearMensaje(m, valor) ?? []),
  );
}

/** Qué pasó con un mensaje que mandó Yako. */
export interface EstadoWhatsApp {
  mensajeId: string;
  estado: 'enviado' | 'entregado' | 'leido' | 'fallido';
  /** `false`: Meta no lo cobró. */
  cobrado: boolean;
  codigo: number | null;
}

const ESTADOS: Record<string, EstadoWhatsApp['estado'] | undefined> = {
  sent: 'enviado',
  delivered: 'entregado',
  read: 'leido',
  failed: 'fallido',
};

export function mapearEstados(cuerpo: WebhookWhatsApp, phoneNumberId: string): EstadoWhatsApp[] {
  return valoresDe(cuerpo, phoneNumberId).flatMap((valor) =>
    (valor.statuses ?? []).flatMap((s) => {
      const estado = ESTADOS[s.status ?? ''];

      return s.id && estado
        ? [
            {
              mensajeId: s.id,
              estado,
              cobrado: s.pricing?.billable !== false,
              codigo: s.errors?.[0]?.code ?? null,
            },
          ]
        : [];
    }),
  );
}

function valoresDe(cuerpo: WebhookWhatsApp, phoneNumberId: string): ValorWhatsApp[] {
  if (cuerpo?.object !== 'whatsapp_business_account') return [];

  return (cuerpo.entry ?? [])
    .flatMap((e) => e.changes ?? [])
    .flatMap(({ field, value }) =>
      field === 'messages' && value?.metadata?.phone_number_id === phoneNumberId ? [value] : [],
    );
}

function mapearMensaje(m: MensajeCrudo, valor: ValorWhatsApp): MensajeWhatsAppEntrante | null {
  const contacto = (valor.contacts ?? []).find(
    (c) => (m.from_user_id && c.user_id === m.from_user_id) || (m.from && c.wa_id === m.from),
  );
  const numero = m.from ?? contacto?.wa_id;
  const canalUserId = m.from_user_id ?? contacto?.user_id ?? numero;

  if (!m.id || !canalUserId) return null;

  const compartido = m.type === 'contacts' ? m.contacts?.[0] : undefined;
  const telefono = compartido?.phones?.[0];

  return {
    canal: 'whatsapp',
    mensajeId: m.id,
    canalUserId,
    chatId: numero ?? canalUserId,
    nombre: contacto?.profile?.name?.trim() || 'Sin nombre',
    celular: aE164(numero),
    texto: m.text?.body,
    seleccionId:
      m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? m.button?.payload,
    ...(compartido
      ? {
          contacto: {
            celular:
              compartido.origin === 'contact_request'
                ? aE164(telefono?.wa_id ?? telefono?.phone)
                : null,
          },
        }
      : {}),
    recibidoEn: new Date(Number(m.timestamp ?? 0) * 1000),
  };
}

function aE164(numero?: string): string | null {
  const digitos = numero?.replace(/\D/g, '');

  return digitos ? normalizarCelular(`+${digitos}`) : null;
}
