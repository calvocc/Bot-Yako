import { Injectable } from '@nestjs/common';
import { sendNotification, WebPushError } from 'web-push';
import { TypedConfigService } from '../config/config.service';

/** Pasado un día ya no es noticia: si el celular estuvo apagado, lo ve en la campana. */
const DURA_S = 24 * 60 * 60;
const ESPERA_MS = 10_000;

export interface DestinoPush {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * - `caducado`: ese navegador ya no recibe (lo desinstaló, quitó el permiso).
 * - `reintentar`: el servicio del navegador está ocupado o no contestó.
 * - `rechazado`: no lo va a aceptar aunque se insista.
 */
export type ResultadoPush = 'enviado' | 'caducado' | 'reintentar' | 'rechazado';

/** Habla con el servicio de avisos de cada navegador (Google, Apple, Mozilla, Microsoft). */
@Injectable()
export class EnviadorPush {
  constructor(private readonly config: TypedConfigService) {}

  /** La pública la necesita el navegador para suscribirse. `null`: apagado. */
  get clave(): string | null {
    return this.llaves()?.publicKey ?? null;
  }

  async enviar(
    { endpoint, p256dh, auth }: DestinoPush,
    contenido: string,
    urgente = false,
  ): Promise<ResultadoPush> {
    const vapidDetails = this.llaves();
    if (!vapidDetails) return 'rechazado';
    try {
      await sendNotification({ endpoint, keys: { p256dh, auth } }, contenido, {
        vapidDetails,
        TTL: DURA_S,
        urgency: urgente ? 'high' : 'normal',
        timeout: ESPERA_MS,
      });

      return 'enviado';
    } catch (error) {
      return error instanceof WebPushError ? segunEstado(error.statusCode) : 'reintentar';
    }
  }

  private llaves() {
    const publicKey = this.config.get('PUSH_VAPID_PUBLICA');
    const privateKey = this.config.get('PUSH_VAPID_PRIVADA');

    return publicKey && privateKey
      ? { subject: this.config.get('PUSH_CONTACTO'), publicKey, privateKey }
      : null;
  }
}

export function segunEstado(estado: number): ResultadoPush {
  if (estado === 404 || estado === 410) return 'caducado';

  return estado === 429 || estado >= 500 ? 'reintentar' : 'rechazado';
}
