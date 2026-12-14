import { Injectable, Logger } from '@nestjs/common';

export type TareaDiaria = (hoy: string) => Promise<number>;

/**
 * Tareas que otros módulos suman a `POST /tareas/diarias` (por ejemplo, las
 * mensualidades de las familias) sin que facturación dependa de ellos.
 */
@Injectable()
export class TareasDiarias {
  private readonly logger = new Logger(TareasDiarias.name);
  private readonly tareas = new Map<string, TareaDiaria>();

  registrar(nombre: string, tarea: TareaDiaria): void {
    this.tareas.set(nombre, tarea);
  }

  /** Corre todas; una que falla no frena a las demás. */
  async correr(hoy: string): Promise<Record<string, number>> {
    const resultados: Record<string, number> = {};

    for (const [nombre, tarea] of this.tareas) {
      try {
        resultados[nombre] = await tarea(hoy);
      } catch (error) {
        this.logger.error(
          `Falló la tarea ${nombre} del ${hoy}: ${error instanceof Error ? error.message : String(error)}`,
        );
        resultados[nombre] = -1;
      }
    }

    return resultados;
  }
}
