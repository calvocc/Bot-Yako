import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { MensajeEntrante, ReferenciaCanal } from '../channels/channel.types';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import { comunidadBloqueosGraves, identidadesUsuario, usuarios } from '../db/schema';

const TTL_IDENTIDAD_SEGUNDOS = 15 * 60;

interface IdentidadCacheada {
  usuarioId: string;
  chatId: string | null;
  nombre: string;
}

/**
 * Resuelve quién está escribiendo, sin que el resto del sistema sepa por qué
 * canal llegó.
 *
 * La cuenta se crea al primer mensaje: así cualquier flujo posterior puede dar
 * por hecho que hay un `usuarioId`, y el onboarding solo decide a qué equipos
 * pertenece, no si existe.
 */
/** La identidad ya la creó otro mensaje concurrente del mismo usuario. */
class CarreraDeIdentidad extends Error {
  constructor() {
    super('La identidad fue creada por otra petición simultánea');
  }
}

@Injectable()
export class IdentidadService {
  private readonly logger = new Logger(IdentidadService.name);

  constructor(
    private readonly db: DbService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  private claveIdentidad(canal: MensajeEntrante['canal'], canalUserId: string): string {
    return `id:${canal}:${canalUserId}`;
  }

  private claveNombre(usuarioId: string): string {
    return `usr-nombre:${usuarioId}`;
  }

  /** Nombre en caché (0 ms), si ya se resolvió este usuario recientemente. */
  nombreEnCache(usuarioId: string): string | null {
    return this.cache?.leerLocal<string>(this.claveNombre(usuarioId)) ?? null;
  }

  /** Indica si el usuario tiene un bloqueo grave activo en Comunidad (bloquea el bot). */
  async estaBloqueadoGrave(usuarioId: string): Promise<boolean> {
    const [fila] = await this.db.db
      .select({ id: comunidadBloqueosGraves.id })
      .from(comunidadBloqueosGraves)
      .where(
        and(
          eq(comunidadBloqueosGraves.usuarioId, usuarioId),
          isNull(comunidadBloqueosGraves.levantadoEn),
        ),
      )
      .limit(1);
    return Boolean(fila);
  }

  /** Devuelve el id de usuario para este mensaje, creándolo si hace falta. */
  async resolverUsuario(mensaje: MensajeEntrante): Promise<string> {
    const clave = this.claveIdentidad(mensaje.canal, mensaje.canalUserId);
    const enCache = await this.cache?.obtener<IdentidadCacheada>(clave, TTL_IDENTIDAD_SEGUNDOS);

    if (enCache) {
      if (enCache.chatId !== mensaje.chatId) {
        await this.actualizarChatId(mensaje, enCache.usuarioId);
        await this.cache?.escribir(
          clave,
          { ...enCache, chatId: mensaje.chatId },
          TTL_IDENTIDAD_SEGUNDOS,
        );
      }

      this.cache?.escribirLocal(
        this.claveNombre(enCache.usuarioId),
        enCache.nombre,
        TTL_IDENTIDAD_SEGUNDOS,
      );

      return enCache.usuarioId;
    }

    const existente = await this.buscarPorIdentidad(mensaje.canal, mensaje.canalUserId);

    if (existente) {
      if (existente.chatId !== mensaje.chatId) {
        await this.actualizarChatId(mensaje, existente.usuarioId);
      }

      await this.cache?.escribir(
        clave,
        { ...existente, chatId: mensaje.chatId },
        TTL_IDENTIDAD_SEGUNDOS,
      );
      this.cache?.escribirLocal(
        this.claveNombre(existente.usuarioId),
        existente.nombre,
        TTL_IDENTIDAD_SEGUNDOS,
      );

      return existente.usuarioId;
    }

    try {
      const creadoId = await this.crear(mensaje);
      const nombre = mensaje.nombre || 'Sin nombre';

      await this.cache?.escribir(
        clave,
        { usuarioId: creadoId, chatId: mensaje.chatId, nombre },
        TTL_IDENTIDAD_SEGUNDOS,
      );
      this.cache?.escribirLocal(this.claveNombre(creadoId), nombre, TTL_IDENTIDAD_SEGUNDOS);

      return creadoId;
    } catch (error) {
      if (!(error instanceof CarreraDeIdentidad)) throw error;

      // Otro mensaje del mismo usuario nuevo ganó la carrera; su cuenta es la
      // buena. La nuestra ya fue revertida con la transacción.
      const ganador = await this.buscarPorIdentidad(mensaje.canal, mensaje.canalUserId);

      if (!ganador) throw error;

      await this.cache?.escribir(clave, ganador, TTL_IDENTIDAD_SEGUNDOS);
      this.cache?.escribirLocal(
        this.claveNombre(ganador.usuarioId),
        ganador.nombre,
        TTL_IDENTIDAD_SEGUNDOS,
      );

      return ganador.usuarioId;
    }
  }

  /** Quién es, sin crearle cuenta si no la tiene. */
  async usuarioDe(ref: ReferenciaCanal, tx?: EjecutorDb): Promise<string | null> {
    return (await this.buscarPorIdentidad(ref.canal, ref.canalUserId, tx))?.usuarioId ?? null;
  }

  /**
   * Suma este canal a una cuenta, o a una nueva con ese nombre. Falla si el
   * canal ya era de alguien: quien llama comprueba antes con `usuarioDe`.
   */
  async enlazar(
    ref: ReferenciaCanal & { chatId: string },
    cuenta: { usuarioId: string } | { nombre: string },
    tx?: EjecutorDb,
  ): Promise<string> {
    const ejecutor = tx ?? this.db.db;
    const usuarioId =
      'usuarioId' in cuenta
        ? cuenta.usuarioId
        : (await ejecutor.insert(usuarios).values(cuenta).returning({ id: usuarios.id }))[0].id;

    await ejecutor.insert(identidadesUsuario).values({
      usuarioId,
      canal: ref.canal,
      canalUserId: ref.canalUserId,
      chatId: ref.chatId,
    });

    return usuarioId;
  }

  /** Deja este chat en esta cuenta, aunque fuera de otra. Después de guardar, `olvidar`. */
  async pasarA(
    ref: ReferenciaCanal & { chatId: string },
    usuarioId: string,
    tx: EjecutorDb,
  ): Promise<void> {
    const { canal, canalUserId, chatId } = ref;
    await tx
      .insert(identidadesUsuario)
      .values({ usuarioId, canal, canalUserId, chatId })
      .onConflictDoUpdate({
        target: [identidadesUsuario.canal, identidadesUsuario.canalUserId],
        set: { usuarioId, chatId, creadoEn: new Date() },
      });
  }

  /** Que el próximo mensaje de este chat vuelva a mirar de quién es. */
  async olvidar(ref: ReferenciaCanal): Promise<void> {
    await this.cache?.invalidar(this.claveIdentidad(ref.canal, ref.canalUserId));
  }

  private async buscarPorIdentidad(
    canal: MensajeEntrante['canal'],
    canalUserId: string,
    tx?: EjecutorDb,
  ): Promise<IdentidadCacheada | null> {
    const [fila] = await (tx ?? this.db.db)
      .select({
        usuarioId: identidadesUsuario.usuarioId,
        chatId: identidadesUsuario.chatId,
        nombre: usuarios.nombre,
      })
      .from(identidadesUsuario)
      .innerJoin(usuarios, eq(usuarios.id, identidadesUsuario.usuarioId))
      .where(
        and(eq(identidadesUsuario.canal, canal), eq(identidadesUsuario.canalUserId, canalUserId)),
      )
      .limit(1);

    return fila ?? null;
  }

  private async crear(mensaje: MensajeEntrante): Promise<string> {
    return this.db.db.transaction(async (tx) => {
      const [usuario] = await tx
        .insert(usuarios)
        .values({ nombre: mensaje.nombre || 'Sin nombre' })
        .returning({ id: usuarios.id });

      const [identidad] = await tx
        .insert(identidadesUsuario)
        .values({
          usuarioId: usuario.id,
          canal: mensaje.canal,
          canalUserId: mensaje.canalUserId,
          chatId: mensaje.chatId,
        })
        .onConflictDoNothing()
        .returning({ usuarioId: identidadesUsuario.usuarioId });

      // Sin fila devuelta, la identidad ya existía: dos mensajes casi
      // simultáneos de alguien nuevo. Devolver `usuario.id` acá crearía una
      // cuenta que ninguna identidad apunta, y todo lo que el onboarding
      // colgara de ella sería inalcanzable para siempre. Se lanza para que la
      // transacción revierta y el llamador relea al ganador.
      if (!identidad) throw new CarreraDeIdentidad();

      this.logger.log(`Usuario nuevo desde ${mensaje.canal}`);
      return usuario.id;
    });
  }

  /** El chat de destino puede cambiar; se mantiene al día para poder escribirle. */
  private async actualizarChatId(mensaje: MensajeEntrante, usuarioId: string): Promise<void> {
    await this.db.db
      .update(identidadesUsuario)
      .set({ chatId: mensaje.chatId })
      .where(
        and(
          eq(identidadesUsuario.canal, mensaje.canal),
          eq(identidadesUsuario.canalUserId, mensaje.canalUserId),
          eq(identidadesUsuario.usuarioId, usuarioId),
        ),
      );
  }

  async nombreDe(usuarioId: string): Promise<string> {
    const enCache = await this.cache?.obtener<string>(
      this.claveNombre(usuarioId),
      TTL_IDENTIDAD_SEGUNDOS,
    );

    if (enCache) return enCache;

    const [fila] = await this.db.db
      .select({ nombre: usuarios.nombre })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .limit(1);

    const nombre = fila?.nombre ?? 'alguien';

    if (fila?.nombre) {
      await this.cache?.escribir(this.claveNombre(usuarioId), nombre, TTL_IDENTIDAD_SEGUNDOS);
    }

    return nombre;
  }
}
