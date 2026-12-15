import { Injectable, Optional } from '@nestjs/common';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import {
  claveEnCancha,
  claveEstadoPartido,
  clavePlantillaActiva,
} from '../core/cache/claves-cache';
import { esGol, type EquipoOrigen, type TipoEvento } from '../eventos/evento.tipos';
import type { Jugador } from '../jugadores/jugadores.service';
import type { TiempoJugado } from './minuto';
import type { Partido } from './partido.mapper';

const TTL_PARTIDO_VIVO_SEGUNDOS = 5 * 60;

export interface EstadoPartidoVivo {
  partido: Partido;
  tiempos: TiempoJugado[];
}

interface EventoOptimistaCache {
  tipo: TipoEvento;
  equipoOrigen: EquipoOrigen;
  jugadorId: string | null;
  jugadorEntraId: string | null;
}

/**
 * Snapshot caliente de un partido en vivo: plantilla activa, jugadores en
 * cancha y estado+tiempos del partido.
 *
 * Reduce a 0 las lecturas a Postgres durante los toques consecutivos de un
 * partido y se actualiza optimísticamente al aceptar un evento en vivo.
 * Cualquier mutación real (cambios, titulares, altas/ediciones de jugadores,
 * fin de tiempo, cierre/reapertura) invalida o refresca la clave al instante.
 */
@Injectable()
export class CachePartidoVivoService {
  constructor(@Optional() private readonly cache?: CacheRapidaService) {}

  get activa(): boolean {
    return this.cache?.activa ?? false;
  }

  async obtenerPlantilla(equipoId: string): Promise<Jugador[] | null> {
    return (
      (await this.cache?.obtener<Jugador[]>(
        clavePlantillaActiva(equipoId),
        TTL_PARTIDO_VIVO_SEGUNDOS,
      )) ?? null
    );
  }

  async guardarPlantilla(equipoId: string, plantilla: readonly Jugador[]): Promise<void> {
    await this.cache?.escribir(
      clavePlantillaActiva(equipoId),
      [...plantilla],
      TTL_PARTIDO_VIVO_SEGUNDOS,
    );
  }

  async invalidarPlantilla(equipoId: string): Promise<void> {
    await this.cache?.invalidar(clavePlantillaActiva(equipoId));
  }

  async obtenerEnCancha(partidoId: string): Promise<Set<string> | null> {
    const ids = await this.cache?.obtener<string[]>(
      claveEnCancha(partidoId),
      TTL_PARTIDO_VIVO_SEGUNDOS,
    );

    return ids ? new Set(ids) : null;
  }

  async guardarEnCancha(partidoId: string, ids: ReadonlySet<string>): Promise<void> {
    await this.cache?.escribir(claveEnCancha(partidoId), [...ids], TTL_PARTIDO_VIVO_SEGUNDOS);
  }

  async invalidarEnCancha(partidoId: string): Promise<void> {
    await this.cache?.invalidar(claveEnCancha(partidoId));
  }

  async obtenerEstado(partidoId: string): Promise<EstadoPartidoVivo | null> {
    const crudo = await this.cache?.obtener<EstadoPartidoVivo>(
      claveEstadoPartido(partidoId),
      TTL_PARTIDO_VIVO_SEGUNDOS,
    );

    return crudo ? rehidratarEstado(crudo) : null;
  }

  async guardarEstado(partidoId: string, estado: EstadoPartidoVivo): Promise<void> {
    await this.cache?.escribir(claveEstadoPartido(partidoId), estado, TTL_PARTIDO_VIVO_SEGUNDOS);
  }

  /** Actualiza solo el `partido` conservando `tiempos` y `competenciaNombre` si el estado ya estaba cacheado. */
  async actualizarPartido(partido: Partido): Promise<void> {
    const actual = await this.obtenerEstado(partido.id);

    if (!actual) return;

    const partidoCombinado: Partido = {
      ...partido,
      competenciaNombre: partido.competenciaNombre ?? actual.partido.competenciaNombre,
    };

    await this.guardarEstado(partido.id, { partido: partidoCombinado, tiempos: actual.tiempos });
  }

  /**
   * Aplica en memoria (y propaga en segundo plano a Redis L2 si está activo) el
   * efecto inmediato de un evento aceptado en vivo: marcador para goles/autogoles
   * y `enCancha` para cambios. Devuelve el `Partido` actualizado para dibujar el
   * panel al toque.
   */
  aplicarEventoOptimista(estado: EstadoPartidoVivo, evento: EventoOptimistaCache): Partido {
    const partido = partidoConDeltaDeEvento(estado.partido, evento.tipo, evento.equipoOrigen);

    if (this.cache?.activa) {
      const nuevoEstado: EstadoPartidoVivo = { partido, tiempos: estado.tiempos };

      this.cache.escribirLocal(
        claveEstadoPartido(partido.id),
        nuevoEstado,
        TTL_PARTIDO_VIVO_SEGUNDOS,
      );
      void this.cache
        .escribir(claveEstadoPartido(partido.id), nuevoEstado, TTL_PARTIDO_VIVO_SEGUNDOS)
        .catch(() => undefined);

      if (evento.tipo === 'cambio' && evento.jugadorId && evento.jugadorEntraId) {
        const actuales = this.cache.leerLocal<string[]>(claveEnCancha(partido.id));

        if (actuales && actuales.length > 0) {
          const conjunto = new Set(actuales);

          conjunto.delete(evento.jugadorId);
          conjunto.add(evento.jugadorEntraId);
          const actualizados = [...conjunto];

          this.cache.escribirLocal(
            claveEnCancha(partido.id),
            actualizados,
            TTL_PARTIDO_VIVO_SEGUNDOS,
          );
          void this.cache
            .escribir(claveEnCancha(partido.id), actualizados, TTL_PARTIDO_VIVO_SEGUNDOS)
            .catch(() => undefined);
        }
      }
    }

    return partido;
  }

  async invalidarPartido(partidoId: string): Promise<void> {
    await Promise.all([
      this.cache?.invalidar(claveEstadoPartido(partidoId)),
      this.cache?.invalidar(claveEnCancha(partidoId)),
    ]);
  }
}

/**
 * Mismo cálculo que el trigger de marcador en Postgres: gol suma a su equipo,
 * autogol suma al rival.
 */
export function partidoConDeltaDeEvento(
  partido: Partido,
  tipo: TipoEvento,
  equipoOrigen: EquipoOrigen,
): Partido {
  if (esGol(tipo)) {
    return equipoOrigen === 'propio'
      ? { ...partido, marcadorPropio: partido.marcadorPropio + 1 }
      : { ...partido, marcadorRival: partido.marcadorRival + 1 };
  }

  if (tipo === 'autogol') {
    return equipoOrigen === 'propio'
      ? { ...partido, marcadorRival: partido.marcadorRival + 1 }
      : { ...partido, marcadorPropio: partido.marcadorPropio + 1 };
  }

  return partido;
}

function aFecha(valor: Date | string | null): Date | null {
  if (valor === null) return null;

  return valor instanceof Date ? valor : new Date(valor);
}

/** Rehidrata instancias `Date` cuando el estado viene deserializado desde Redis L2. */
function rehidratarEstado(crudo: EstadoPartidoVivo): EstadoPartidoVivo {
  return {
    partido: {
      ...crudo.partido,
      tiempoIniciadoEn: aFecha(crudo.partido.tiempoIniciadoEn),
      cerradoEn: aFecha(crudo.partido.cerradoEn),
      reabiertoEn: aFecha(crudo.partido.reabiertoEn),
    },
    tiempos: crudo.tiempos.map((t) => ({
      numero: t.numero,
      iniciadoEn: aFecha(t.iniciadoEn) ?? new Date(0),
      finalizadoEn: aFecha(t.finalizadoEn),
    })),
  };
}
