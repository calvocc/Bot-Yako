import { Injectable, Logger } from '@nestjs/common';

export type TareaDiaria = (hoy: string) => Promise<number>;
export type TareaCadaHora = (ahora: Date) => Promise<number>;

export interface ResultadoCorrida {
  resultados: Record<string, number>;
  fallidas: string[];
}

/**
 * Tareas que otros módulos suman a `POST /tareas/diarias` (por ejemplo, las
 * mensualidades de las familias) sin que facturación dependa de ellos.
 */
@Injectable()
export class TareasDiarias {
  private readonly logger = new Logger(TareasDiarias.name);
  private readonly tareas = new Map<string, TareaDiaria>();
  private readonly cadaHora = new Map<string, TareaCadaHora>();

  registrar(nombre: string, tarea: TareaDiaria): void {
    this.tareas.set(nombre, tarea);
  }

  /**
   * Para una tarea que manda mensajes y no guarda en la base que ya lo hizo:
   * si salió bien hoy, repetir la corrida (un reintento) no la repite.
   */
  registrarUnaVezAlDia(nombre: string, tarea: TareaDiaria): void {
    let ultimoDia: string | null = null;

    this.registrar(nombre, async (hoy) => {
      if (ultimoDia === hoy) return 0;
      const hechos = await tarea(hoy);
      ultimoDia = hoy;
      return hechos;
    });
  }

  /** Para `POST /tareas/cada-hora`: lo que no puede esperar a la tarea diaria. */
  registrarCadaHora(nombre: string, tarea: TareaCadaHora): void {
    this.cadaHora.set(nombre, tarea);
  }

  /**
   * Corre todas; una que falla no frena a las demás, pero queda en
   * `fallidas` para que el endpoint responda con error y el cron lo note.
   */
  correr(hoy: string): Promise<ResultadoCorrida> {
    return this.correrTodas(this.tareas, hoy, hoy);
  }

  correrCadaHora(ahora: Date): Promise<ResultadoCorrida> {
    return this.correrTodas(this.cadaHora, ahora, ahora.toISOString());
  }

  private async correrTodas<T>(
    tareas: ReadonlyMap<string, (cuando: T) => Promise<number>>,
    cuando: T,
    rotulo: string,
  ): Promise<ResultadoCorrida> {
    const resultados: Record<string, number> = {};
    const fallidas: string[] = [];

    for (const [nombre, tarea] of tareas) {
      try {
        resultados[nombre] = await tarea(cuando);
      } catch (error) {
        this.logger.error(
          `Falló la tarea ${nombre} del ${rotulo}: ${error instanceof Error ? error.message : String(error)}`,
          error instanceof Error ? error.stack : undefined,
        );
        fallidas.push(nombre);
      }
    }

    return { resultados, fallidas };
  }
}
