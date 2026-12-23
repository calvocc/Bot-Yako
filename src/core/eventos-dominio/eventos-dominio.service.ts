import { Injectable, Logger } from '@nestjs/common';
import type { MensajeAdicional } from '../../channels/channel.types';

export interface EventoAsistenciaGuardada {
  entrenamientoId: string;
  jugadorIds: readonly string[];
}

export interface EventoPartidoCerrado {
  partidoId: string;
  equipoId: string;
  /** Líneas que un oyente quiere sumar al resumen que recibe quien cerró. */
  avisos?: string[];
  cerradoPor?: string;
  /** Mensajes para quien cerró, después de todo lo demás. */
  alFinal?: MensajeAdicional[];
}

export interface EventoSalidaNino {
  academiaId: string;
  personaId: string;
  cambioEstadoId: string;
  motivo: 'programada' | 'efectiva';
}

/**
 * Pasó algo que le interesa al personal de una academia. Con `academiaId` se
 * buscan las novedades en la base; las de un torneo no quedan fechadas allí,
 * así que dicen cuáles son.
 */
export type EventoNovedadStaff =
  | { academiaId: string }
  | {
      torneo: {
        tipo: 'torneo_calendario' | 'torneo_cambio' | 'torneo_resultado';
        equipoId: string;
        /** El torneo en `torneo_calendario`; en los demás, el partido del torneo. */
        referencia: string;
        /** Rehicieron las llaves: el calendario de esa fase queda en pausa. */
        llaves?: true;
      }[];
      /** Quien lo hizo no recibe el aviso. */
      actorId: string | null;
    };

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

  private readonly oyentesNovedadStaff: Oyente<EventoNovedadStaff>[] = [];

  alGuardarAsistencia(oyente: Oyente<EventoAsistenciaGuardada>): void {
    this.oyentesAsistencia.push(oyente);
  }

  alCerrarPartido(oyente: Oyente<EventoPartidoCerrado>): void {
    this.oyentesPartidoCerrado.push(oyente);
  }

  alSalirNino(oyente: Oyente<EventoSalidaNino>): void {
    this.oyentesSalidaNino.push(oyente);
  }

  alHaberNovedadStaff(oyente: Oyente<EventoNovedadStaff>): void {
    this.oyentesNovedadStaff.push(oyente);
  }

  async emitirNovedadStaff(evento: EventoNovedadStaff): Promise<void> {
    await this.despachar('novedad_staff', this.oyentesNovedadStaff, evento);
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
