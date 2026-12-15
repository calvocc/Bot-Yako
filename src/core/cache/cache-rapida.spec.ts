import type { RedisService } from '../redis/redis.service';
import { CacheRapidaService } from './cache-rapida.service';

function redisEnMemoria() {
  const mapa = new Map<string, string>();
  const servicio = {
    disponible: true,
    configurado: true,
    intentar: async <T>(
      op: (r: {
        get: (k: string) => Promise<string | null>;
        set: (k: string, v: string) => Promise<string>;
        del: (k: string) => Promise<number>;
      }) => Promise<T>,
    ): Promise<T | null> => {
      return op({
        get: (k: string) => Promise.resolve(mapa.get(k) ?? null),
        set: (k: string, v: string) => {
          mapa.set(k, v);
          return Promise.resolve('OK');
        },
        del: (k: string) => Promise.resolve(mapa.delete(k) ? 1 : 0),
      });
    },
  } as unknown as RedisService;

  return { servicio, mapa };
}

describe('CacheRapidaService', () => {
  it('lee y vence entradas en L1 según TTL sin requerir Redis', () => {
    const cache = new CacheRapidaService(undefined, { habilitada: true });

    cache.escribirLocal('k1', { ok: true }, 10, 1_000);
    expect(cache.leerLocal<{ ok: boolean }>('k1', 5_000)).toEqual({ ok: true });
    expect(cache.leerLocal<{ ok: boolean }>('k1', 11_000)).toBeNull();
  });

  it('reserva atómicamente en L1 para dedup local cuando no hay Redis', () => {
    const cache = new CacheRapidaService(undefined, { habilitada: true });

    expect(cache.reservarLocalSiNoExiste('update:telegram:99', 60, 1_000)).toBe(true);
    expect(cache.reservarLocalSiNoExiste('update:telegram:99', 60, 2_000)).toBe(false);
    expect(cache.reservarLocalSiNoExiste('update:telegram:99', 60, 62_000)).toBe(true);
  });

  it('cae a Redis L2 en miss de L1, repuebla L1 e invalida ambas capas', async () => {
    const { servicio, mapa } = redisEnMemoria();
    const cache = new CacheRapidaService(servicio, { habilitada: true });

    mapa.set('clave:1', JSON.stringify({ nombre: 'Jacob' }));
    expect(await cache.obtener<{ nombre: string }>('clave:1', 60)).toEqual({ nombre: 'Jacob' });
    expect(cache.leerLocal<{ nombre: string }>('clave:1')).toEqual({ nombre: 'Jacob' });

    await cache.invalidar('clave:1');
    expect(cache.leerLocal('clave:1')).toBeNull();
    expect(mapa.has('clave:1')).toBe(false);
  });

  it('no cachea nada cuando está deshabilitada', async () => {
    const cache = new CacheRapidaService(undefined, { habilitada: false });

    await cache.escribir('k', 'valor', 60);
    expect(await cache.obtener('k')).toBeNull();
    expect(cache.reservarLocalSiNoExiste('u1', 60)).toBe(true);
    expect(cache.reservarLocalSiNoExiste('u1', 60)).toBe(true);
  });
});
