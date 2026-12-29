import { Injectable } from '@nestjs/common';
import { TypedConfigService } from '../config/config.service';

export interface Correo {
  para: string;
  asunto: string;
  texto: string;
  /** Repetir el envío con la misma clave no manda dos correos. */
  clave: string;
}

/** Correos por la API de Resend. Sin `RESEND_API_KEY` queda apagado. */
@Injectable()
export class CorreoService {
  constructor(private readonly config: TypedConfigService) {}

  get activo(): boolean {
    return Boolean(this.config.get('RESEND_API_KEY'));
  }

  async enviar({ para, asunto, texto, clave }: Correo): Promise<void> {
    const respuesta = await fetch(`${this.config.get('RESEND_API_URL')}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.get('RESEND_API_KEY')}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': clave,
      },
      body: JSON.stringify({
        from: this.config.get('CORREO_REMITENTE'),
        to: [para],
        subject: asunto,
        text: texto,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!respuesta.ok) throw new Error(`Resend respondió ${respuesta.status}`);
  }
}
