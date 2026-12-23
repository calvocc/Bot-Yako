import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { FacturacionService } from '../facturacion/facturacion.service';
import { periodoAnterior, periodoDe } from '../facturacion/periodos';
import { NinosService } from '../ninos/ninos.service';
import { TareasDiarias } from './tareas-diarias';

export interface ResultadoTareas {
  hoy: string;
  inactivacionesAplicadas: number;
  facturasCreadas: number;
  /** Lo que hicieron las tareas de otros módulos (por ejemplo, mensualidades generadas). */
  otras: Record<string, number>;
}

/**
 * La corrida del día: aplicar inactivaciones vencidas, facturar el mes
 * anterior, recalcular el estado de cada cuenta y correr las tareas de otros
 * módulos (`TareasDiarias`). La llaman el reloj del bot y `POST /tareas/diarias`.
 */
@Injectable()
export class CorridaDiariaService {
  private readonly logger = new Logger(CorridaDiariaService.name);

  constructor(
    private readonly ninos: NinosService,
    private readonly facturacion: FacturacionService,
    private readonly otras: TareasDiarias,
  ) {}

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
}
