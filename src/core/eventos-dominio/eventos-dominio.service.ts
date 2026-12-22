import { Injectable, Logger } from '@nestjs/common';

export interface EventoAsistenciaGuardada {
  entrenamientoId: string;
  jugadorIds: readonly string[];
}

export interface EventoPartidoCerrado {
  partidoId: string;
  equipoId: string;
  /** Líneas que un oyente quiere sumar al resumen que recibe quien cerró. */
  avisos?: string[];
}

export interface EventoSalidaNino {
  academiaId: string;
  personaId: string;
  cambioEstadoId: string;
  motivo: 'programada' | 'efectiva';
}

type Oyente<T> = (evento: T) => Promise<void>;

/**
 * Bus liviano de eventos de dominio (en proceso, sin dependencias externas).
 * Permite que `RetencionModule` reaccione a cierres de partido, asistencias
 * guardadas e inactivaciones de niños sin crear dependencias circulares ni
 * bloquear nunca el flujo principal si falla una encuesta.
 */
@Injectable()
export class EventosDominio {
  private readonly logger = new Logger(EventosDominio.name);
  private readonly oyentesAsistencia: Oyente<EventoAsistenciaGuardada>[] = [];
  private readonly oyentesPartidoCerrado: Oyente<EventoPartidoCerrado>[] = [];
  private readonly oyentesSalidaNino: Oyente<EventoSalidaNino>[] = [];

  alGuardarAsistencia(oyente: Oyente<EventoAsistenciaGuardada>): void {
    this.oyentesAsistencia.push(oyente);
  }

  alCerrarPartido(oyente: Oyente<EventoPartidoCerrado>): void {
    this.oyentesPartidoCerrado.push(oyente);
  }

  alSalirNino(oyente: Oyente<EventoSalidaNino>): void {
    this.oyentesSalidaNino.push(oyente);
  }

  async emitirAsistenciaGuardada(evento: EventoAsistenciaGuardada): Promise<void> {
    await this.despachar('asistencia_guardada', this.oyentesAsistencia, evento);
  }

  async emitirPartidoCerrado(evento: EventoPartidoCerrado): Promise<void> {
    await this.despachar('partido_cerrado', this.oyentesPartidoCerrado, evento);
  }

  async emitirSalidaNino(evento: EventoSalidaNino): Promise<void> {
    await this.despachar('salida_nino', this.oyentesSalidaNino, evento);
  }

  private async despachar<T>(
    nombre: string,
    oyentes: readonly Oyente<T>[],
    evento: T,
  ): Promise<void> {
    for (const oyente of oyentes) {
      try {
        await oyente(evento);
      } catch (error) {
        this.logger.warn(
          `Falló oyente de ${nombre}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
