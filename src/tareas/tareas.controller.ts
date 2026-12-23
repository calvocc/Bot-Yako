import { timingSafeEqual } from 'node:crypto';
import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { TypedConfigService } from '../config/config.service';
import { hoyLocal } from '../partidos/fechas';
import { CorridaDiariaService, type ResultadoTareas } from './corrida-diaria.service';
import { TareasDiarias } from './tareas-diarias';

const HEADER_SECRETO = 'x-tareas-secreto';

/**
 * Las tareas del reloj (`RelojTareas`), para correrlas a mano o desde un cron
 * externo. Repetirlas no duplica cobros, facturas ni avisos.
 *
 * Sin `TAREAS_SECRETO` configurado el endpoint no existe (404) y el reloj
 * tampoco se enciende: así nadie factura en un entorno donde no se pensó.
 */
@Controller('tareas')
export class TareasController {
  private readonly logger = new Logger(TareasController.name);
  private readonly secreto: Buffer | null;

  constructor(
    config: TypedConfigService,
    private readonly diaria: CorridaDiariaService,
    private readonly otras: TareasDiarias,
  ) {
    const secreto = config.get('TAREAS_SECRETO');
    this.secreto = secreto ? Buffer.from(secreto, 'utf8') : null;
  }

  @Post('diarias')
  @HttpCode(HttpStatus.OK)
  async diarias(@Headers(HEADER_SECRETO) recibido?: string): Promise<ResultadoTareas> {
    this.verificarSecreto(recibido);

    return this.diaria.correr(hoyLocal());
  }

  /**
   * Los avisos de Comunidad: el resumen de las 7 p. m. y lo que quedó de
   * anoche. Va cada hora para reintentar lo que falle; repetirlo no duplica.
   */
  @Post('cada-hora')
  @HttpCode(HttpStatus.OK)
  async cadaHora(@Headers(HEADER_SECRETO) recibido?: string) {
    this.verificarSecreto(recibido);
    const { resultados, fallidas } = await this.otras.correrCadaHora(new Date());

    if (fallidas.length > 0) {
      throw new InternalServerErrorException({
        mensaje: `Fallaron tareas: ${fallidas.join(', ')}`,
        resultados,
      });
    }

    return { resultados };
  }

  private verificarSecreto(recibido?: string): void {
    if (!this.secreto) throw new NotFoundException();
    if (!recibido) throw new UnauthorizedException();

    const buffer = Buffer.from(recibido, 'utf8');

    // Tiempo constante, como el webhook de Telegram.
    if (buffer.length !== this.secreto.length || !timingSafeEqual(buffer, this.secreto)) {
      this.logger.warn('Se rechazó una llamada a las tareas con secreto inválido');
      throw new UnauthorizedException();
    }
  }
}
