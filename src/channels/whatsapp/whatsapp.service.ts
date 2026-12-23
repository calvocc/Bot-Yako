import { Injectable, Logger, Optional } from '@nestjs/common';
import { IngresoWhatsappService } from '../../auth/ingreso-whatsapp.service';
import { CacheRapidaService } from '../../core/cache/cache-rapida.service';
import { reservarUnaVez } from '../../core/cache/reservar-una-vez';
import { RedisService } from '../../core/redis/redis.service';
import { textos } from '../../textos/whatsapp';
import { AvisosWhatsappService } from './avisos-whatsapp.service';
import { WhatsappAdapter } from './whatsapp.adapter';
import type { MensajeWhatsAppEntrante } from './whatsapp.mapper';

/** Meta reintenta hasta 7 días: lo viejo no se contesta, y lo reciente se recuerda más que eso. */
const MAX_EDAD_MS = 10 * 60 * 1000;
const TTL_DEDUP_SEGUNDOS = 20 * 60;

/** Cada respuesta gasta de los mensajes del mes, y los códigos no se pueden adivinar a la fuerza. */
export const MAX_RESPUESTAS_POR_HORA = 20;
export const MAX_RESPUESTAS_POR_DIA = 40;
const HORA_MS = 60 * 60 * 1000;
const TOPES = [
  { cada: HORA_MS, maximo: MAX_RESPUESTAS_POR_HORA },
  { cada: 24 * HORA_MS, maximo: MAX_RESPUESTAS_POR_DIA },
] as const;

/** Recibe los mensajes ya normalizados, pide la respuesta y la manda. */
@Injectable()
export class WhatsappService {
  private readonly logger = new Logger(WhatsappService.name);
  private readonly respuestas = TOPES.map(
    () => new Map<string, { desde: number; cuantas: number }>(),
  );

  constructor(
    private readonly ingreso: IngresoWhatsappService,
    private readonly adaptador: WhatsappAdapter,
    private readonly avisos: AvisosWhatsappService,
    private readonly redis: RedisService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  async procesar(mensajes: readonly MensajeWhatsAppEntrante[]): Promise<void> {
    // En orden: dos mensajes de la misma persona no se pueden cruzar.
    for (const mensaje of mensajes) await this.procesarUno(mensaje);
  }

  private async procesarUno(mensaje: MensajeWhatsAppEntrante): Promise<void> {
    // Antes de todo: aunque llegue tarde o pase del tope, «no más avisos» se cumple.
    const conCuenta = await this.avisos.anotarMensaje(mensaje);

    if (Date.now() - mensaje.recibidoEn.getTime() > MAX_EDAD_MS) return;

    const clave = `update:whatsapp:${mensaje.mensajeId}`;
    if (!(await reservarUnaVez(this.redis, this.cache, clave, TTL_DEDUP_SEGUNDOS))) return;

    const destino = { canal: mensaje.canal, chatId: mensaje.chatId };

    try {
      const pasadas = this.pasadasDelTope(mensaje.canalUserId);
      // Se avisa una vez; de ahí en adelante, silencio.
      if (pasadas > 1) return;
      const respuesta =
        pasadas === 1 ? { texto: textos.descanso() } : await this.ingreso.atender(mensaje);

      // Se acaba de conectar con este mensaje.
      if (!conCuenta) await this.avisos.anotarMensaje(mensaje);
      if (respuesta) await this.adaptador.enviar(destino, respuesta);
    } catch (error) {
      this.logger.error(
        'Error procesando un mensaje de WhatsApp',
        error instanceof Error ? error.stack : String(error),
      );
      await this.adaptador
        .enviar(destino, { texto: textos.error() })
        .catch(() => this.logger.warn('Tampoco se pudo avisar del error por WhatsApp'));
    }
  }

  /**
   * Cuántos mensajes lleva por encima de alguno de los topes (0 = puede seguir).
   * En memoria: hay una sola instancia, y tras un reinicio empezar de cero no
   * hace daño.
   */
  private pasadasDelTope(quien: string, ahora = Date.now()): number {
    const pasadas = TOPES.map(({ cada, maximo }, i) => {
      const cuentas = this.respuestas[i];

      for (const [id, r] of cuentas) {
        if (ahora - r.desde >= cada) cuentas.delete(id);
      }

      const actual = cuentas.get(quien) ?? { desde: ahora, cuantas: 0 };
      actual.cuantas += 1;
      cuentas.set(quien, actual);

      return actual.cuantas - maximo;
    });

    return Math.max(0, ...pasadas);
  }
}
