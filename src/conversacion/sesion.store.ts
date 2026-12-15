import { Injectable, Logger, type OnModuleDestroy, Optional } from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';
import type { ReferenciaCanal } from '../channels/channel.types';
import { claveReferencia } from '../channels/channel.types';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { RedisService } from '../core/redis/redis.service';
import { DbService } from '../db/db.service';
import { sesionesConversacion } from '../db/schema';
import type { EstadoSesion } from './flow.types';

/** Cuánto sobrevive una conversación sin actividad antes de darse por perdida. */
export const TTL_SESION_SEGUNDOS = 60 * 60;

interface EscrituraPendiente {
  ref: ReferenciaCanal;
  completo: EstadoSesion;
  ahora: Date;
  expiraEn: Date;
}

/**
 * Estado conversacional con L1 en memoria, Redis opcional y respaldo durable
 * en Postgres.
 *
 * En ejecución normal (fuera de `NODE_ENV === 'test'`), guardar una sesión
 * actualiza la caché al instante y persiste en Postgres por debajo en una cola
 * serializada por usuario con coalescing (si llegan varios toques seguidos,
 * solo se escribe el último estado), evitando 1–3 saltos de red bloqueantes en
 * cada paso intermedio del partido en vivo.
 *
 * Si Redis está configurado pero falla al escribir, se invalida la caché y se
 * cae a escritura síncrona en Postgres para que nunca gane una caché obsoleta.
 */
@Injectable()
export class SesionStore implements OnModuleDestroy {
  private readonly logger = new Logger(SesionStore.name);
  private readonly writeBehindHabilitado: boolean;
  /** Último estado pendiente de persistir por usuario (coalescing). */
  private readonly pendientes = new Map<string, EscrituraPendiente>();
  /** Promesa en curso de persistencia por usuario (serialización FIFO). */
  private readonly enVuelo = new Map<string, Promise<void>>();

  constructor(
    private readonly redis: RedisService,
    private readonly db: DbService,
    @Optional() private readonly cache?: CacheRapidaService,
    @Optional() opciones?: { writeBehind?: boolean },
  ) {
    this.writeBehindHabilitado = opciones?.writeBehind ?? process.env.NODE_ENV !== 'test';
  }

  private clave(ref: ReferenciaCanal): string {
    return `sesion:${claveReferencia(ref)}`;
  }

  async leer(ref: ReferenciaCanal): Promise<EstadoSesion | null> {
    const clave = this.clave(ref);
    const enL1 = this.cache?.leerLocal<EstadoSesion>(clave);

    if (enL1) return enL1;

    const enCache = await this.redis.intentar((redis) => redis.get(clave));

    if (enCache) {
      try {
        const parseado = JSON.parse(enCache) as EstadoSesion;

        this.cache?.escribirLocal(clave, parseado, TTL_SESION_SEGUNDOS);
        return parseado;
      } catch {
        // Un valor corrupto en caché no debe tumbar la conversación:
        // se ignora y se resuelve contra Postgres.
        this.logger.warn(`Sesión ilegible en caché para ${claveReferencia(ref)}`);
      }
    }

    const [fila] = await this.db.db
      .select()
      .from(sesionesConversacion)
      .where(
        and(
          eq(sesionesConversacion.canal, ref.canal),
          eq(sesionesConversacion.canalUserId, ref.canalUserId),
        ),
      )
      .limit(1);

    if (!fila || fila.expiraEn.getTime() <= Date.now()) {
      return null;
    }

    const estado: EstadoSesion = {
      flujoId: fila.flujoId,
      pasoId: fila.pasoId,
      datos: fila.datos as EstadoSesion['datos'],
      actualizadoEn: fila.actualizadoEn.toISOString(),
    };

    this.cache?.escribirLocal(clave, estado, TTL_SESION_SEGUNDOS);

    return estado;
  }

  async guardar(ref: ReferenciaCanal, estado: Omit<EstadoSesion, 'actualizadoEn'>): Promise<void> {
    const ahora = new Date();
    const completo: EstadoSesion = { ...estado, actualizadoEn: ahora.toISOString() };
    const expiraEn = new Date(ahora.getTime() + TTL_SESION_SEGUNDOS * 1000);
    const clave = this.clave(ref);

    const redisConfigurado = this.redis.configurado ?? this.redis.disponible;
    const tieneCapaRapida = redisConfigurado || Boolean(this.cache?.activa);

    if (this.writeBehindHabilitado && tieneCapaRapida) {
      if (redisConfigurado) {
        const poblada = await this.redis.ejecutar((redis) =>
          redis.set(clave, JSON.stringify(completo), 'EX', TTL_SESION_SEGUNDOS),
        );

        if (!poblada.ok) {
          // Redis configurado pero fallando: invalida para que nunca gane una
          // caché vieja y escribe síncrono en Postgres.
          this.cache?.invalidarLocal(clave);
          await this.invalidarCache(ref);
          await this.persistirEnPostgres({ ref, completo, ahora, expiraEn });
          this.logger.debug(`No se pudo poblar la caché de ${claveReferencia(ref)}`);
          return;
        }
      }

      this.cache?.escribirLocal(clave, completo, TTL_SESION_SEGUNDOS);
      this.encolarPersistencia({ ref, completo, ahora, expiraEn });
      return;
    }

    // Camino síncrono (tests e2e / modo sin write-behind): invalidar → escribir → poblar.
    this.cache?.invalidarLocal(clave);
    await this.invalidarCache(ref);
    await this.persistirEnPostgres({ ref, completo, ahora, expiraEn });

    const poblada = await this.redis.ejecutar((redis) =>
      redis.set(clave, JSON.stringify(completo), 'EX', TTL_SESION_SEGUNDOS),
    );

    if (poblada.ok) {
      this.cache?.escribirLocal(clave, completo, TTL_SESION_SEGUNDOS);
    } else {
      // Sin caché las lecturas van a Postgres: más lento, pero correcto.
      this.logger.debug(`No se pudo poblar la caché de ${claveReferencia(ref)}`);
    }
  }

  async borrar(ref: ReferenciaCanal): Promise<void> {
    const clave = this.clave(ref);

    // Cancelar cualquier escritura en segundo plano pendiente de este usuario y
    // esperar a que termine la que ya esté en vuelo antes de borrar en Postgres.
    this.pendientes.delete(clave);
    await this.enVuelo.get(clave);

    // También aquí primero la caché: si el borrado en Redis fallara después de
    // borrar en Postgres, la sesión seguiría viva en caché y `/cancelar`
    // dejaría al usuario atrapado en el flujo que acaba de cancelar.
    this.cache?.invalidarLocal(clave);
    await this.invalidarCache(ref);

    await this.db.db
      .delete(sesionesConversacion)
      .where(
        and(
          eq(sesionesConversacion.canal, ref.canal),
          eq(sesionesConversacion.canalUserId, ref.canalUserId),
        ),
      );

    this.cache?.invalidarLocal(clave);
    await this.invalidarCache(ref);
  }

  /** Espera a que terminen todas las escrituras en segundo plano pendientes. */
  async drenar(): Promise<void> {
    while (this.enVuelo.size > 0) {
      await Promise.allSettled([...this.enVuelo.values()]);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.drenar();
  }

  private encolarPersistencia(trabajo: EscrituraPendiente): void {
    const clave = this.clave(trabajo.ref);

    this.pendientes.set(clave, trabajo);

    if (this.enVuelo.has(clave)) return;

    const promesa = this.drenarClave(clave).finally(() => {
      this.enVuelo.delete(clave);
    });

    this.enVuelo.set(clave, promesa);
  }

  private async drenarClave(clave: string): Promise<void> {
    while (true) {
      const siguiente = this.pendientes.get(clave);

      if (!siguiente) return;

      this.pendientes.delete(clave);

      try {
        await this.persistirEnPostgres(siguiente);
      } catch (error) {
        this.logger.warn(
          `No se pudo persistir sesión ${clave} en segundo plano: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  private async persistirEnPostgres(trabajo: EscrituraPendiente): Promise<void> {
    const { ref, completo, ahora, expiraEn } = trabajo;

    await this.db.db
      .insert(sesionesConversacion)
      .values({
        canal: ref.canal,
        canalUserId: ref.canalUserId,
        flujoId: completo.flujoId,
        pasoId: completo.pasoId,
        datos: completo.datos,
        expiraEn,
        actualizadoEn: ahora,
      })
      .onConflictDoUpdate({
        target: [sesionesConversacion.canal, sesionesConversacion.canalUserId],
        set: {
          flujoId: completo.flujoId,
          pasoId: completo.pasoId,
          datos: completo.datos,
          expiraEn,
          actualizadoEn: ahora,
        },
      });
  }

  /**
   * Quita la clave de la caché. Si Redis no responde, tampoco responderá a las
   * lecturas, así que estas caerán a Postgres igual.
   */
  private async invalidarCache(ref: ReferenciaCanal): Promise<void> {
    await this.redis.intentar((redis) => redis.del(this.clave(ref)));
  }

  /** Borra sesiones vencidas. Pensado para una tarea periódica. */
  async limpiarVencidas(): Promise<number> {
    const borradas = await this.db.db
      .delete(sesionesConversacion)
      .where(lt(sesionesConversacion.expiraEn, new Date()))
      .returning({ canal: sesionesConversacion.canal });

    return borradas.length;
  }
}
