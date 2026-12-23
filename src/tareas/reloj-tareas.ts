import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { horaLocal } from '../comunidad/avisos-texto';
import { TypedConfigService } from '../config/config.service';
import { hoyLocal } from '../partidos/fechas';
import { CorridaDiariaService } from './corrida-diaria.service';
import { TareasDiarias } from './tareas-diarias';

const HORA_MS = 3_600_000;
/** Al desplegar, el bot anterior alcanza a apagarse antes de la primera vuelta. */
const ESPERA_AL_ARRANCAR_MS = 2 * 60_000;
/** Un temporizador puede despertar unos milisegundos antes de la hora. */
const MARGEN_MS = 1_000;
const HORA_DIARIA = 7;
/** Desde aquí no se reintenta la diaria: algunas de sus tareas escriben a las familias. */
const HORA_LIMITE_REINTENTOS = 20;

/**
 * El reloj de las tareas programadas, dentro del bot: cada hora en punto corre
 * las de cada hora y, a las 7 a. m. de Colombia, la diaria. Las rutas de
 * `TareasController` siguen para correrlas a mano.
 *
 * Que la diaria ya corrió solo se recuerda en memoria. Por eso, al arrancar,
 * se recupera únicamente si todavía son las 7: un despliegue de la tarde no
 * la repite, y lo que falte lo pone al día la de mañana.
 */
@Injectable()
export class RelojTareas implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RelojTareas.name);
  private temporizador: NodeJS.Timeout | null = null;
  private apagado = false;
  private vueltaEnCurso: Promise<void> | null = null;
  private diaCorrido: string | null = null;
  /** El día cuya corrida diaria falló y se reintenta en la vuelta siguiente. */
  private diaPorReintentar: string | null = null;

  constructor(
    private readonly config: TypedConfigService,
    private readonly tareas: TareasDiarias,
    private readonly diaria: CorridaDiariaService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.esProduccion || !this.config.get('TAREAS_SECRETO')) return;

    this.logger.log('Reloj de tareas encendido: cada hora, y la diaria a las 7 a. m.');
    this.programar(ESPERA_AL_ARRANCAR_MS);
  }

  /** Espera la vuelta que esté a medias, para no cortar un envío. */
  async onModuleDestroy(): Promise<void> {
    this.apagado = true;
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
    await this.vueltaEnCurso;
  }

  private programar(esperaMs: number): void {
    if (this.apagado) return;

    this.temporizador = setTimeout(() => {
      // La siguiente se programa al terminar: nunca hay dos vueltas a la vez.
      this.vueltaEnCurso = this.vuelta(new Date()).finally(() => {
        this.vueltaEnCurso = null;
        this.programar(HORA_MS - (Date.now() % HORA_MS) + MARGEN_MS);
      });
    }, esperaMs);
  }

  private async vuelta(ahora: Date): Promise<void> {
    // Cada tarea que falla ya queda en el log de `TareasDiarias`.
    await this.sinTumbar('de cada hora', () => this.tareas.correrCadaHora(ahora));

    const hoy = hoyLocal(ahora);
    if (!this.apagado && this.tocaDiaria(hoy, horaLocal(ahora))) {
      const salioBien = await this.sinTumbar('diaria', () => this.diaria.correr(hoy));
      this.diaCorrido = salioBien ? hoy : this.diaCorrido;
      this.diaPorReintentar = salioBien ? null : hoy;
    }
  }

  private tocaDiaria(hoy: string, hora: number): boolean {
    if (this.diaCorrido === hoy) return false;
    if (hora === HORA_DIARIA) return true;

    return this.diaPorReintentar === hoy && hora < HORA_LIMITE_REINTENTOS;
  }

  private async sinTumbar(cual: string, correr: () => Promise<unknown>): Promise<boolean> {
    try {
      await correr();
      return true;
    } catch (error) {
      this.logger.error(
        `Falló la tarea ${cual}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }
}
