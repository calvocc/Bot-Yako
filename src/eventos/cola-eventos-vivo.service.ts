import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ChannelRegistry } from '../channels/channel.registry';
import type { DestinoMensaje } from '../channels/channel.types';
import type { Posicion } from '../jugadores/posicion';
import {
  CachePartidoVivoService,
  type EstadoPartidoVivo,
} from '../partidos/cache-partido-vivo.service';
import { calcularMinuto, type Minuto } from '../partidos/minuto';
import { puedeSerDuplicado, VENTANA_DEDUP_MS, type EventoComparable } from './dedup';
import {
  EventosService,
  type EventoCargado,
  type ResultadoRegistro,
  type SolicitudEvento,
} from './eventos.service';
import { lineaDeBitacora } from './mensajes';

export interface JugadorResumenCache {
  id: string;
  nombre: string;
  dorsal: number | null;
  posicion: Posicion | null;
}

export interface EntradaOptimista {
  solicitud: SolicitudEvento;
  estado: EstadoPartidoVivo;
  jugador: JugadorResumenCache | null;
  jugadorEntra?: Pick<JugadorResumenCache, 'id' | 'nombre' | 'dorsal'> | null;
  reportanteNombre: string;
  equipoNombre: string;
  destinoAviso?: DestinoMensaje;
}

export type ResultadoOptimista =
  | {
      tipo: 'registrado';
      evento: EventoCargado;
      partido: EstadoPartidoVivo['partido'];
      marcador: { propio: number; rival: number };
      minuto: Minuto;
    }
  | { tipo: 'posible_duplicado'; reciente: EventoCargado };

const RETRASOS_REINTENTO_DEFECTO_MS = [250, 750] as const;

/**
 * Cola de guardado optimista (*write-behind*) para eventos en vivo (Opción B).
 *
 * Permite responder al toque en Telegram en 0 ms de Postgres usando el estado
 * cacheado del partido y persiste el evento por debajo en una cola FIFO
 * estricta por `partidoId`:
 * - Pre-genera el UUID del evento antes de responder (así `[Cambiar jugador]`
 *   conoce el id real desde el primer milisegundo).
 * - Detecta duplicados en la ventana de 60 s en memoria antes de aceptar.
 * - Reintenta errores transitorios de red/BD y, si la persistencia falla o el
 *   partido ya estaba cerrado, invalida la caché y avisa al chat del usuario.
 * - Expone `drenar(partidoId)` como barrera antes de `Deshacer`, `Cambiar
 *   jugador`, `Resumen`, `Fin de tiempo`, `Finalizar` y `Corregir`.
 */
@Injectable()
export class ColaEventosEnVivoService implements OnModuleDestroy {
  private readonly logger = new Logger(ColaEventosEnVivoService.name);
  private readonly asincrono: boolean;
  private readonly retrasosReintentoMs: readonly number[];
  /** Promesa de cola FIFO por `partidoId`. */
  private readonly colas = new Map<string, Promise<void>>();
  /** Cantidad de escrituras en cola/en vuelo por `partidoId` (evita pisar deltas más nuevos). */
  private readonly pendientesPorPartido = new Map<string, number>();
  /** Último evento aceptado por `(partidoId, tipo, equipoOrigen)` para dedup 60s en 0 ms. */
  private readonly recientes = new Map<string, EventoCargado>();

  constructor(
    private readonly eventos: EventosService,
    private readonly cachePartido: CachePartidoVivoService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional()
    opciones?: {
      asincrono?: boolean;
      retrasosReintentoMs?: readonly number[];
      canales?: ChannelRegistry;
    },
  ) {
    this.asincrono = opciones?.asincrono ?? process.env.NODE_ENV !== 'test';
    this.retrasosReintentoMs = opciones?.retrasosReintentoMs ?? RETRASOS_REINTENTO_DEFECTO_MS;
    this.canalesExplicito = opciones?.canales;
  }

  private readonly canalesExplicito?: ChannelRegistry;

  private obtenerCanales(): ChannelRegistry | null {
    if (this.canalesExplicito) return this.canalesExplicito;
    if (!this.moduleRef) return null;

    try {
      return this.moduleRef.get(ChannelRegistry, { strict: false });
    } catch {
      return null;
    }
  }

  get modoAsincrono(): boolean {
    return this.asincrono;
  }

  /**
   * Acepta el evento de inmediato sobre el snapshot en memoria y encola su
   * persistencia en Postgres (en modo síncrono de tests espera la escritura).
   */
  async registrarOptimista(entrada: EntradaOptimista): Promise<ResultadoOptimista> {
    const { solicitud, estado, jugador, jugadorEntra, reportanteNombre } = entrada;
    const ahora = new Date();

    if (!solicitud.forzar && solicitud.origen !== 'post_partido') {
      const duplicado = this.buscarReciente(solicitud, ahora);

      if (duplicado) {
        return { tipo: 'posible_duplicado', reciente: duplicado };
      }
    }

    const id = solicitud.id ?? randomUUID();
    const tiempo = Math.max(
      1,
      Math.min(estado.partido.tiempoActual, estado.partido.cantidadTiempos),
    );
    const minuto = calcularMinuto(estado.tiempos, estado.partido, ahora);

    const evento: EventoCargado = {
      id,
      tipo: solicitud.tipo,
      equipoOrigen: solicitud.equipoOrigen,
      jugadorId: solicitud.jugadorId ?? null,
      jugadorNombre: jugador?.nombre ?? null,
      jugadorDorsal: jugador?.dorsal ?? null,
      jugadorPosicion: jugador?.posicion ?? null,
      jugadorEntraId: solicitud.jugadorEntraId ?? null,
      jugadorEntraNombre: jugadorEntra?.nombre ?? null,
      jugadorEntraDorsal: jugadorEntra?.dorsal ?? null,
      tiempo,
      minutoCalculado: minuto.minuto,
      reportadoPor: solicitud.reportadoPor,
      reportanteNombre,
      creadoEn: ahora,
    };

    const partidoActualizado = this.cachePartido.aplicarEventoOptimista(estado, {
      tipo: solicitud.tipo,
      equipoOrigen: solicitud.equipoOrigen,
      jugadorId: evento.jugadorId,
      jugadorEntraId: evento.jugadorEntraId,
    });
    const marcador = {
      propio: partidoActualizado.marcadorPropio,
      rival: partidoActualizado.marcadorRival,
    };

    this.guardarReciente(solicitud.partidoId, evento);

    const solicitudConContexto: SolicitudEvento = {
      ...solicitud,
      id,
      tiemposCacheados: estado.tiempos,
      resumenJugador: jugador
        ? { nombre: jugador.nombre, dorsal: jugador.dorsal, posicion: jugador.posicion }
        : undefined,
      resumenJugadorEntra: jugadorEntra
        ? { nombre: jugadorEntra.nombre, dorsal: jugadorEntra.dorsal }
        : undefined,
      reportanteNombre,
      // El cambio ya fue aplicado optimísticamente en `claveEnCancha`; invalidar
      // al persistir el primer cambio borraría un segundo cambio aún en cola.
      conservarCacheEnCancha: true,
    };

    const promesa = this.encolar(solicitud.partidoId, (esUltimoEnCola) =>
      this.persistirConReintento(solicitudConContexto, evento, marcador, entrada, esUltimoEnCola),
    );

    if (!this.asincrono) {
      await promesa;
    }

    return {
      tipo: 'registrado',
      evento,
      partido: partidoActualizado,
      marcador,
      minuto,
    };
  }

  /** Barrera de sincronización: espera a que terminen todas las escrituras en vuelo del partido. */
  async drenar(partidoId: string): Promise<void> {
    let enCurso = this.colas.get(partidoId);

    while (enCurso) {
      await enCurso;
      const siguiente = this.colas.get(partidoId);

      if (siguiente === enCurso) break;
      enCurso = siguiente;
    }
  }

  /** Lo que se registró en el panel: el bot pregunta si es el mismo antes de aceptarlo. */
  anotarReciente(partidoId: string, evento: EventoCargado): void {
    const previo = this.recientes.get(this.claveDedup(partidoId, evento.tipo, evento.equipoOrigen));

    if (!previo || previo.creadoEn <= evento.creadoEn) this.guardarReciente(partidoId, evento);
  }

  /** Limpia el rastro de dedup local (p. ej. tras `deshacer` o `borrar`). */
  limpiarRecientesDePartido(partidoId: string): void {
    const prefijo = `${partidoId}:`;

    for (const clave of this.recientes.keys()) {
      if (clave.startsWith(prefijo)) this.recientes.delete(clave);
    }
  }

  async onModuleDestroy(): Promise<void> {
    while (this.colas.size > 0) {
      await Promise.allSettled([...this.colas.values()]);
    }
  }

  private encolar(
    partidoId: string,
    tarea: (esUltimoEnCola: () => boolean) => Promise<void>,
  ): Promise<void> {
    const pendientes = (this.pendientesPorPartido.get(partidoId) ?? 0) + 1;

    this.pendientesPorPartido.set(partidoId, pendientes);

    const esUltimoEnCola = (): boolean => (this.pendientesPorPartido.get(partidoId) ?? 0) <= 1;
    const previa = this.colas.get(partidoId) ?? Promise.resolve();
    const ejecutar = () =>
      tarea(esUltimoEnCola).finally(() => {
        const restantes = (this.pendientesPorPartido.get(partidoId) ?? 1) - 1;

        if (restantes <= 0) this.pendientesPorPartido.delete(partidoId);
        else this.pendientesPorPartido.set(partidoId, restantes);
      });
    const siguiente = previa.then(ejecutar, ejecutar);
    const limpiada = siguiente.finally(() => {
      if (this.colas.get(partidoId) === limpiada) {
        this.colas.delete(partidoId);
      }
    });

    this.colas.set(partidoId, limpiada);
    return limpiada;
  }

  private async persistirConReintento(
    solicitud: SolicitudEvento,
    eventoOptimista: EventoCargado,
    marcadorOptimista: { propio: number; rival: number },
    entrada: EntradaOptimista,
    esUltimoEnCola: () => boolean,
  ): Promise<void> {
    let ultimoError: unknown;

    for (let intento = 0; intento <= this.retrasosReintentoMs.length; intento += 1) {
      try {
        const resultado = await this.eventos.registrar(solicitud);

        await this.procesarResultadoPersistido(
          resultado,
          eventoOptimista,
          marcadorOptimista,
          entrada,
          esUltimoEnCola,
        );
        return;
      } catch (error) {
        // Si el primer intento commiteó pero la respuesta se perdió, un
        // reintento con el mismo UUID puede recibir 23505 en eventos_pkey:
        // el evento ya quedó guardado de forma idempotente.
        if (esConflictoClavePrimariaEvento(error)) {
          return;
        }

        ultimoError = error;

        if (intento < this.retrasosReintentoMs.length) {
          await esperar(this.retrasosReintentoMs[intento]);
        }
      }
    }

    this.logger.error(
      `Fallo definitivo guardando evento ${eventoOptimista.id} del partido ${solicitud.partidoId}`,
      ultimoError instanceof Error ? ultimoError.stack : String(ultimoError),
    );
    this.limpiarRecientesDePartido(solicitud.partidoId);
    await this.cachePartido.invalidarPartido(solicitud.partidoId);

    const linea = lineaDeBitacora(
      eventoOptimista,
      marcadorOptimista,
      entrada.equipoNombre,
      entrada.estado.partido.rival,
    );

    await this.avisarAlChat(
      entrada.destinoAviso,
      `⚠️ No se pudo guardar en la base de datos: ${linea}. Vuelve a registrarlo.`,
    );
  }

  private async procesarResultadoPersistido(
    resultado: ResultadoRegistro,
    eventoOptimista: EventoCargado,
    marcadorOptimista: { propio: number; rival: number },
    entrada: EntradaOptimista,
    esUltimoEnCola: () => boolean,
  ): Promise<void> {
    if (resultado.tipo === 'registrado') {
      // Solo sincroniza el snapshot con el resultado de Postgres cuando ya no
      // hay otros eventos optimistas esperando detrás en la cola de este partido.
      if (esUltimoEnCola()) {
        await this.cachePartido.actualizarPartido(resultado.partido);
      }
      return;
    }

    this.limpiarRecientesDePartido(entrada.solicitud.partidoId);
    await this.cachePartido.invalidarPartido(entrada.solicitud.partidoId);

    const linea = lineaDeBitacora(
      eventoOptimista,
      marcadorOptimista,
      entrada.equipoNombre,
      entrada.estado.partido.rival,
    );

    if (resultado.tipo === 'partido_cerrado') {
      await this.avisarAlChat(
        entrada.destinoAviso,
        `⚠️ No se guardó (${linea}): el partido ya estaba cerrado.`,
      );
      return;
    }

    if (resultado.tipo === 'posible_duplicado') {
      await this.avisarAlChat(
        entrada.destinoAviso,
        `⚠️ No se duplicó (${linea}): ya existía un registro idéntico hace unos segundos.`,
      );
      return;
    }

    await this.avisarAlChat(
      entrada.destinoAviso,
      `⚠️ No se guardó (${linea}): el partido ya no existe.`,
    );
  }

  private async avisarAlChat(destino: DestinoMensaje | undefined, texto: string): Promise<void> {
    const canales = this.obtenerCanales();

    if (!destino || !canales) return;

    try {
      const adaptador = canales.obtener(destino.canal);

      await adaptador.enviar(destino, { texto });
    } catch (error) {
      this.logger.warn(
        `No se pudo enviar aviso de fallo al chat ${destino.chatId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private claveDedup(partidoId: string, tipo: string, equipoOrigen: string): string {
    return `${partidoId}:${tipo}:${equipoOrigen}`;
  }

  private buscarReciente(solicitud: SolicitudEvento, ahora: Date): EventoCargado | null {
    const clave = this.claveDedup(solicitud.partidoId, solicitud.tipo, solicitud.equipoOrigen);
    const reciente = this.recientes.get(clave);

    if (!reciente) return null;

    if (ahora.getTime() - reciente.creadoEn.getTime() > VENTANA_DEDUP_MS) {
      this.recientes.delete(clave);
      return null;
    }

    return puedeSerDuplicado(comparableDe(reciente), comparableDe(solicitud)) ? reciente : null;
  }

  private guardarReciente(partidoId: string, evento: EventoCargado): void {
    if (this.recientes.size > 500) {
      const corte = Date.now() - VENTANA_DEDUP_MS;

      for (const [k, ev] of this.recientes) {
        if (ev.creadoEn.getTime() < corte) this.recientes.delete(k);
      }
    }

    const clave = this.claveDedup(partidoId, evento.tipo, evento.equipoOrigen);

    this.recientes.set(clave, evento);
  }
}

function comparableDe(evento: {
  tipo: SolicitudEvento['tipo'];
  jugadorId?: string | null;
  jugadorEntraId?: string | null;
}): EventoComparable {
  if (evento.tipo === 'cambio') {
    return { modo: 'cambio', sale: evento.jugadorId ?? null, entra: evento.jugadorEntraId ?? null };
  }

  return { modo: 'jugador', jugadorId: evento.jugadorId ?? null };
}

function esConflictoClavePrimariaEvento(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;

  const registro = error as { code?: unknown; constraint_name?: unknown; cause?: unknown };

  if (registro.code === '23505') {
    return (
      registro.constraint_name === undefined ||
      (typeof registro.constraint_name === 'string' &&
        registro.constraint_name.includes('eventos_pkey'))
    );
  }

  return registro.cause ? esConflictoClavePrimariaEvento(registro.cause) : false;
}

function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}
