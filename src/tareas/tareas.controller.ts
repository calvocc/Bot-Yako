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
import { FacturacionService } from '../facturacion/facturacion.service';
import { periodoAnterior, periodoDe } from '../facturacion/periodos';
import { NinosService } from '../ninos/ninos.service';
import { hoyLocal } from '../partidos/fechas';
import { TareasDiarias } from './tareas-diarias';

const HEADER_SECRETO = 'x-tareas-secreto';

export interface ResultadoTareas {
  hoy: string;
  inactivacionesAplicadas: number;
  facturasCreadas: number;
  /** Lo que hicieron las tareas de otros módulos (por ejemplo, mensualidades generadas). */
  otras: Record<string, number>;
}

/**
 * Tareas diarias de facturación, disparadas por un cron externo (Dokploy):
 * aplicar inactivaciones vencidas, facturar el mes anterior, recalcular el
 * estado de cada cuenta y correr las tareas de otros módulos (`TareasDiarias`). Todo idempotente: correrlo dos veces no duplica.
 *
 * Sin `TAREAS_SECRETO` configurado el endpoint no existe (404): así nadie lo
 * dispara en un entorno donde no se pensó facturar.
 */
@Controller('tareas')
export class TareasController {
  private readonly logger = new Logger(TareasController.name);
  private readonly secreto: Buffer | null;

  constructor(
    config: TypedConfigService,
    private readonly ninos: NinosService,
    private readonly facturacion: FacturacionService,
    private readonly otras: TareasDiarias,
  ) {
    const secreto = config.get('TAREAS_SECRETO');
    this.secreto = secreto ? Buffer.from(secreto, 'utf8') : null;
  }

  @Post('diarias')
  @HttpCode(HttpStatus.OK)
  async diarias(@Headers(HEADER_SECRETO) recibido?: string): Promise<ResultadoTareas> {
    this.verificarSecreto(recibido);

    return this.correr(hoyLocal());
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

  /** Separado del endpoint para poder correrlo con otra fecha en las pruebas. */
  async correr(hoy: string): Promise<ResultadoTareas> {
    const inactivacionesAplicadas = await this.ninos.aplicarCierres(hoy);
    // Todos los días, no solo el 1: si el cron falló el día del cierre, la
    // corrida siguiente factura igual. Lo ya facturado no se repite.
    const facturasCreadas = await this.facturacion.cerrarPeriodo(
      periodoAnterior(periodoDe(hoy)),
      hoy,
    );

    await this.facturacion.actualizarEstados(hoy);

    const { resultados: otras, fallidas } = await this.otras.correr(hoy);

    this.logger.log(
      `Tareas del ${hoy}: ${inactivacionesAplicadas} inactivaciones, ${facturasCreadas} facturas, ${JSON.stringify(otras)}`,
    );

    const resultado = { hoy, inactivacionesAplicadas, facturasCreadas, otras };

    // Lo demás ya quedó hecho; el 500 es para que el cron (`curl -f`) avise.
    if (fallidas.length > 0) {
      throw new InternalServerErrorException({
        mensaje: `Fallaron tareas: ${fallidas.join(', ')}`,
        ...resultado,
      });
    }

    return resultado;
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
