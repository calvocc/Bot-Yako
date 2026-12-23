import type { RedisService } from '../redis/redis.service';
import type { CacheRapidaService } from './cache-rapida.service';

/**
 * `true` la primera vez que se pide la clave; `false` mientras siga vigente.
 *
 * La reserva decide y escribe en una sola operación (`SET NX`), así que dos
 * entregas simultáneas no pasan ambas. Sin Redis configurado basta la memoria:
 * hay una sola instancia. Si Redis falla se deja pasar: descartar por un fallo
 * de la caché dejaría al usuario sin respuesta y sin rastro visible.
 */
export async function reservarUnaVez(
  redis: RedisService,
  cache: CacheRapidaService | undefined,
  clave: string,
  ttlSegundos: number,
): Promise<boolean> {
  if (redis.configurado === false && cache?.activa) {
    return cache.reservarLocalSiNoExiste(clave, ttlSegundos);
  }

  const resultado = await redis.ejecutar((r) => r.set(clave, '1', 'EX', ttlSegundos, 'NX'));

  // Con el comando ejecutado, `null` es inequívoco: la clave ya existía.
  return !resultado.ok || resultado.valor !== null;
}
