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

  /**
   * Corre todas; una que falla no frena a las demás, pero queda en
   * `fallidas` para que el endpoint responda con error y el cron lo note.
   */
  async correr(hoy: string): Promise<{ resultados: Record<string, number>; fallidas: string[] }> {
    const resultados: Record<string, number> = {};
    const fallidas: string[] = [];

    for (const [nombre, tarea] of this.tareas) {
      try {
        resultados[nombre] = await tarea(hoy);
      } catch (error) {
        this.logger.error(
          `Falló la tarea ${nombre} del ${hoy}: ${error instanceof Error ? error.message : String(error)}`,
          error instanceof Error ? error.stack : undefined,
        );
        fallidas.push(nombre);
      }
    }

    return { resultados, fallidas };
  }
}
