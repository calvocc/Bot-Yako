import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Post,
  Query,
  type RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { TypedConfigService } from '../../config/config.service';
import { AvisosWhatsappService } from './avisos-whatsapp.service';
import { mapearEstados, mapearWebhook, type WebhookWhatsApp } from './whatsapp.mapper';
import { WhatsappService } from './whatsapp.service';

/** Webhook de WhatsApp Cloud API. Con el canal apagado, la ruta no existe (404). */
@Controller('webhook/whatsapp')
export class WhatsappController {
  private readonly logger = new Logger(WhatsappController.name);

  constructor(
    private readonly config: TypedConfigService,
    private readonly whatsapp: WhatsappService,
    private readonly avisos: AvisosWhatsappService,
  ) {}

  /** Meta comprueba la dirección al guardarla: se le devuelve su reto. */
  @Get()
  @Header('Content-Type', 'text/plain')
  verificar(
    @Query('hub.mode') modo?: unknown,
    @Query('hub.verify_token') token?: unknown,
    @Query('hub.challenge') reto?: unknown,
  ): string {
    this.exigirEncendido();

    const esperado = this.config.get('WHATSAPP_VERIFY_TOKEN');

    if (
      modo !== 'subscribe' ||
      typeof token !== 'string' ||
      typeof reto !== 'string' ||
      !esperado ||
      !iguales(token, esperado)
    ) {
      throw new ForbiddenException();
    }

    return reto;
  }

  /** Responde 200 de inmediato y procesa aparte: si tarda, Meta lo vuelve a mandar. */
  @Post()
  @HttpCode(HttpStatus.OK)
  recibir(
    @Req() pedido: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') firma?: string,
  ): { ok: true } {
    this.exigirEncendido();
    this.verificarFirma(pedido.rawBody, firma);

    const cuerpo = pedido.body as WebhookWhatsApp;
    const numero = this.config.get('WHATSAPP_PHONE_NUMBER_ID') ?? '';
    const fallo = (error: unknown) =>
      this.logger.error(
        'Fallo no capturado al procesar WhatsApp',
        error instanceof Error ? error.stack : String(error),
      );

    void this.whatsapp.procesar(mapearWebhook(cuerpo, numero)).catch(fallo);
    void this.avisos.alCambiarEstado(mapearEstados(cuerpo, numero)).catch(fallo);

    return { ok: true };
  }

  private exigirEncendido(): void {
    if (!this.config.get('WHATSAPP_ENABLED')) throw new NotFoundException();
  }

  /** Sin esto cualquiera podría escribir en nombre de otro celular y entrar a su cuenta. */
  private verificarFirma(cuerpo: Buffer | undefined, firma: string | undefined): void {
    const secreto = this.config.get('WHATSAPP_APP_SECRET');

    if (!cuerpo || !firma || !secreto) throw new UnauthorizedException();

    const esperada = `sha256=${createHmac('sha256', secreto).update(cuerpo).digest('hex')}`;

    if (!iguales(firma, esperada)) {
      this.logger.warn('Se rechazó un webhook de WhatsApp con firma inválida');
      throw new UnauthorizedException();
    }
  }
}

/** Tiempo constante; el hash iguala los largos, que `timingSafeEqual` exige. */
function iguales(a: string, b: string): boolean {
  const hash = (t: string) => createHash('sha256').update(t).digest();

  return timingSafeEqual(hash(a), hash(b));
}
