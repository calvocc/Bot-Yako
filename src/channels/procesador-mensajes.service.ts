import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { RedisService } from '../core/redis/redis.service';
import { comandosDisponibles, comandosParaUsuario } from '../conversacion/comandos';
import { RESOLVEDOR_USUARIO, type ResolvedorUsuario } from '../conversacion/resolvedor-usuario';
import { Router } from '../conversacion/router.service';
import { MembresiasService } from '../identidad/membresias.service';
import type { ChannelAdapter } from './channel-adapter.interface';
import { ChannelRegistry } from './channel.registry';
import {
  claveReferencia,
  type Canal,
  type DestinoMensaje,
  type MensajeEntrante,
} from './channel.types';

/** Cuánto se recuerda un update ya procesado, para descartar reentregas. */
const TTL_DEDUP_UPDATE_SEGUNDOS = 300;
/** Cuánto se recuerda con qué versión del catálogo se publicó el menú de un chat. */
const TTL_MENU_PUBLICADO_SEGUNDOS = 90 * 24 * 60 * 60;

/**
 * Une la capa de canal con el motor conversacional.
 *
 * Es el único punto donde se cruzan: recibe un mensaje ya normalizado, deja que
 * el router decida qué responder, y devuelve la respuesta por el mismo canal
 * por el que llegó.
 */
@Injectable()
export class ProcesadorMensajes {
  private readonly logger = new Logger(ProcesadorMensajes.name);
  /** Huella del catálogo de comandos; se calcula la primera vez que hace falta. */
  private huellaCatalogo?: string;

  constructor(
    private readonly canales: ChannelRegistry,
    private readonly router: Router,
    private readonly redis: RedisService,
    private readonly membresias: MembresiasService,
    @Optional()
    @Inject(RESOLVEDOR_USUARIO)
    private readonly resolvedor?: ResolvedorUsuario,
    @Optional()
    private readonly cache?: CacheRapidaService,
  ) {}

  async procesar(mensaje: MensajeEntrante, updateId?: number): Promise<void> {
    const inicio = Date.now();
    // Resolver el adaptador va dentro del try: si el canal no tiene uno
    // registrado, `obtener` lanza, y fuera del try eso sería un rechazo sin
    // capturar que en Node termina el proceso.
    let adaptador: ChannelAdapter | undefined;
    let acuseEnVuelo: Promise<void> | undefined;

    try {
      adaptador = this.canales.obtener(mensaje.canal);

      if (updateId !== undefined && (await this.yaProcesado(mensaje.canal, updateId))) {
        this.logger.debug(`Update ${updateId} ya procesado, se descarta`);
        return;
      }

      // Se dispara en paralelo para que el botón deje de girar de inmediato
      // sin frenar ~100-250 ms el procesamiento real del flujo.
      if (mensaje.acuseId) {
        acuseEnVuelo = adaptador.acusarRecibo(mensaje.acuseId).catch(() => undefined);
      }

      // Se resuelve antes de enrutar para que cualquier flujo pueda dar por
      // hecho que hay un usuario, sin repetir el alta en cada uno.
      const usuarioId = await this.resolvedor?.resolverUsuario(mensaje);

      if (usuarioId && (await this.resolvedor?.estaBloqueadoGrave?.(usuarioId))) {
        await adaptador.enviar(
          { canal: mensaje.canal, chatId: mensaje.chatId },
          {
            texto:
              '🚫 Esta cuenta se encuentra bloqueada preventivamente por un reporte grave pendiente de revisión por Yako.',
          },
        );
        return;
      }

      const respuesta = await this.router.resolver(mensaje, usuarioId);

      if (respuesta) {
        const destino = { canal: mensaje.canal, chatId: mensaje.chatId };
        const { adicionales, ...principal } = respuesta;

        await adaptador.enviar(destino, principal);

        // Van despues y siempre como mensajes nuevos: la bitacora del partido
        // vive en el chat, mientras que el panel se edita en el sitio.
        for (const extra of adicionales ?? []) {
          await adaptador.enviar(destino, { ...extra, editarMensajeId: undefined });
        }

        if (adaptador.actualizarMenu && usuarioId) {
          await this.refrescarMenuSiHaceFalta(
            adaptador,
            destino,
            usuarioId,
            principal.actualizarMenu === true,
          );
        }
      }

      this.logger.debug(
        `Procesado ${mensaje.seleccionId ? 'callback' : 'texto'} de ${claveReferencia(mensaje)} en ${Date.now() - inicio}ms`,
      );
    } catch (error) {
      // El webhook ya respondió 200, así que este es el último lugar donde el
      // error puede registrarse. Y el usuario merece saber que algo falló en
      // vez de quedarse mirando el chat.
      this.logger.error(
        `Error procesando mensaje de ${claveReferencia(mensaje)}`,
        error instanceof Error ? error.stack : String(error),
      );

      if (adaptador) {
        await this.avisarDelError(adaptador, mensaje);
      }
    } finally {
      if (acuseEnVuelo) await acuseEnVuelo;
    }
  }

  /**
   * Telegram reentrega un update si no recibe 200 a tiempo. Sin este chequeo,
   * una reentrega registraría el mismo gol dos veces.
   *
   * La reserva se hace con `SET NX`, que decide y escribe en una sola
   * operación: dos entregas simultáneas del mismo update no pueden pasar
   * ambas. Si Redis no está disponible se deja pasar, y queda como respaldo el
   * chequeo de duplicados del dominio.
   */
  private async yaProcesado(canal: Canal, updateId: number): Promise<boolean> {
    const clave = `update:${canal}:${updateId}`;

    // Sin Redis configurado (p. ej. despliegue en VPS de 1 instancia), la L1
    // descarta reentregas de Telegram en 0 ms sin depender de caché externa.
    if (this.redis.configurado === false && this.cache?.activa) {
      return !this.cache.reservarLocalSiNoExiste(clave, TTL_DEDUP_UPDATE_SEGUNDOS);
    }

    const resultado = await this.redis.ejecutar((redis) =>
      redis.set(clave, '1', 'EX', TTL_DEDUP_UPDATE_SEGUNDOS, 'NX'),
    );

    // Si Redis no respondió, se deja pasar. Descartar por un fallo de la caché
    // dejaría al usuario sin respuesta y sin rastro visible; procesar de más,
    // en cambio, lo cubre el chequeo de duplicados del dominio.
    if (!resultado.ok) return false;

    // Con el comando ejecutado, `null` sí es inequívoco: la clave ya existía.
    return resultado.valor === null;
  }

  /**
   * El menú "/" de Telegram se guarda por chat y manda sobre el general que
   * se publica al arrancar. Antes solo se refrescaba con `/ayuda`, `/start`
   * y los cambios de rol, así que un despliegue que quitaba o agregaba un
   * comando dejaba a cada chat con su lista vieja hasta que escribiera
   * `/ayuda`.
   *
   * Ahora cada chat recuerda en Redis con qué versión del catálogo se
   * publicó su menú, y la primera vez que escribe después de un despliegue
   * que cambió los comandos se le republica. Cuesta un GET por mensaje; la
   * consulta de equipos y la llamada a Telegram solo cuando hay que
   * refrescar. Sin Redis no se refresca por esta vía (sería una consulta y
   * una llamada por mensaje), pero `forzar` (la respuesta lo pidió) publica
   * igual, como antes.
   */
  private async refrescarMenuSiHaceFalta(
    adaptador: ChannelAdapter,
    destino: DestinoMensaje,
    usuarioId: string,
    forzar: boolean,
  ): Promise<void> {
    const huella = this.huellaDelCatalogo();
    const clave = `menu:${destino.canal}:${destino.chatId}`;

    if (!forzar) {
      const guardada = await this.redis.ejecutar((redis) => redis.get(clave));

      if (!guardada.ok || guardada.valor === huella) return;
    }

    try {
      const equipos = await this.membresias.equiposDe(usuarioId);

      await adaptador.actualizarMenu?.(
        destino,
        comandosParaUsuario(this.router.comandosRegistrados, equipos),
      );
      await this.redis.ejecutar((redis) =>
        redis.set(clave, huella, 'EX', TTL_MENU_PUBLICADO_SEGUNDOS),
      );
    } catch (error) {
      // Un menú desactualizado no justifica que la respuesta real se pierda.
      this.logger.debug(
        `No se pudo refrescar el menú de ${destino.chatId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Cambia solo si cambia lo que el menú muestra (nombre, descripción o rol
   * de un comando): un despliegue que no toca comandos no refresca nada.
   * Perezosa porque los comandos se registran en `onModuleInit` de cada
   * módulo, después de construido este servicio.
   */
  private huellaDelCatalogo(): string {
    this.huellaCatalogo ??= createHash('sha1')
      .update(
        JSON.stringify(
          comandosDisponibles(this.router.comandosRegistrados).map((c) => [
            c.nombre,
            c.descripcion,
            c.rolMinimo,
          ]),
        ),
      )
      .digest('hex')
      .slice(0, 12);

    return this.huellaCatalogo;
  }

  private async avisarDelError(adaptador: ChannelAdapter, mensaje: MensajeEntrante): Promise<void> {
    try {
      await adaptador.enviar(
        { canal: mensaje.canal, chatId: mensaje.chatId },
        { texto: 'Se me complicó procesar eso. Inténtalo de nuevo en un momento.' },
      );
    } catch {
      // Si tampoco se puede avisar, ya quedó el error en el log.
    }
  }
}
