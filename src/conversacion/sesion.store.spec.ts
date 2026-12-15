import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import type { RedisService } from '../core/redis/redis.service';
import type { DbService } from '../db/db.service';
import { SesionStore } from './sesion.store';

const ref = { canal: 'telegram' as const, canalUserId: '1001' };

/**
 * Redis en memoria con la misma semántica que el servicio real: `ejecutar`
 * distingue "el comando corrió" de "Redis falló".
 */
function redisFalso() {
  const datos = new Map<string, string>();
  let roto = false;

  const cliente = {
    get: (k: string) => Promise.resolve(datos.get(k) ?? null),
    set: (k: string, v: string) => {
      if (roto) return Promise.reject(new Error('ECONNRESET'));
      datos.set(k, v);
      return Promise.resolve('OK');
    },
    del: (k: string) => Promise.resolve(datos.delete(k) ? 1 : 0),
  };

  const ejecutar = async (op: (r: typeof cliente) => Promise<unknown>) => {
    try {
      return { ok: true as const, valor: await op(cliente) };
    } catch {
      return { ok: false as const };
    }
  };

  const servicio = {
    disponible: true,
    ejecutar,
    intentar: async (op: (r: typeof cliente) => Promise<unknown>) => {
      const r = await ejecutar(op);
      return r.ok ? r.valor : null;
    },
  };

  return {
    servicio: servicio as unknown as RedisService,
    datos,
    romperEscritura: () => {
      roto = true;
    },
  };
}

/** Postgres en memoria con la forma mínima que usa el store. */
function dbFalsa() {
  const filas = new Map<string, Record<string, unknown>>();
  const clave = (c: string, u: string) => `${c}:${u}`;

  return {
    filas,
    servicio: {
      db: {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: () => Promise.resolve([...filas.values()]),
            }),
          }),
        }),
        insert: () => ({
          values: (v: Record<string, unknown>) => ({
            onConflictDoUpdate: () => {
              filas.clear();
              filas.set(clave(String(v.canal), String(v.canalUserId)), {
                ...v,
                expiraEn: v.expiraEn,
                actualizadoEn: v.actualizadoEn,
              });
              return Promise.resolve();
            },
          }),
        }),
        delete: () => ({
          where: () => {
            filas.clear();
            return Promise.resolve();
          },
        }),
      },
    } as unknown as DbService,
  };
}

describe('SesionStore', () => {
  it('no deja que una caché desactualizada gane sobre Postgres', async () => {
    // Si se escribiera Postgres y después la caché, un fallo al poblarla
    // dejaría el estado viejo mandando durante toda la vigencia de la clave:
    // el flujo del usuario iría hacia atrás.
    const redis = redisFalso();
    const db = dbFalsa();
    const store = new SesionStore(redis.servicio, db.servicio);

    await store.guardar(ref, { flujoId: 'alta', pasoId: 'nombre', datos: {} });
    expect((await store.leer(ref))?.pasoId).toBe('nombre');

    redis.romperEscritura();
    await store.guardar(ref, { flujoId: 'alta', pasoId: 'dorsal', datos: {} });

    // La caché quedó vacía en vez de con el valor viejo, así que la lectura
    // cae a Postgres y devuelve el paso correcto.
    expect(redis.datos.size).toBe(0);
    expect((await store.leer(ref))?.pasoId).toBe('dorsal');
  });

  it('borra la sesión de la caché al cancelar', async () => {
    const redis = redisFalso();
    const db = dbFalsa();
    const store = new SesionStore(redis.servicio, db.servicio);

    await store.guardar(ref, { flujoId: 'alta', pasoId: 'nombre', datos: {} });
    await store.borrar(ref);

    expect(redis.datos.size).toBe(0);
    expect(await store.leer(ref)).toBeNull();
  });

  it('con write-behind sin Redis actualiza L1 en 0 ms y hace coalescing hacia Postgres', async () => {
    const escrituras: string[] = [];
    let liberarPrimera!: () => void;
    const esperaPrimera = new Promise<void>((r) => {
      liberarPrimera = r;
    });

    const dbLenta = {
      db: {
        insert: () => ({
          values: (v: { pasoId: string }) => ({
            onConflictDoUpdate: async () => {
              if (escrituras.length === 0) await esperaPrimera;
              escrituras.push(v.pasoId);
            },
          }),
        }),
        delete: () => ({ where: () => Promise.resolve() }),
      },
    } as unknown as DbService;

    const redisSinConfigurar = {
      configurado: false,
      disponible: false,
      intentar: () => Promise.resolve(null),
      ejecutar: () => Promise.resolve({ ok: false }),
    } as unknown as RedisService;

    const cache = new CacheRapidaService(undefined, { habilitada: true });
    const store = new SesionStore(redisSinConfigurar, dbLenta, cache, { writeBehind: true });

    await store.guardar(ref, { flujoId: 'cargar', pasoId: 'panel', datos: {} });
    await store.guardar(ref, { flujoId: 'cargar', pasoId: 'jugador', datos: {} });
    await store.guardar(ref, { flujoId: 'cargar', pasoId: 'asistencia-gol', datos: {} });

    // L1 ya tiene el último paso inmediatamente sin esperar a Postgres.
    expect((await store.leer(ref))?.pasoId).toBe('asistencia-gol');

    liberarPrimera();
    await store.onModuleDestroy();

    // La primera estaba en vuelo ('panel') y las siguientes se fusionaron en 'asistencia-gol'.
    expect(escrituras).toEqual(['panel', 'asistencia-gol']);
  });

  it('sin Redis ni caché L1 activa cae a escritura síncrona para no devolver estado viejo', async () => {
    const db = dbFalsa();
    const redisSinConfigurar = {
      configurado: false,
      disponible: false,
      intentar: () => Promise.resolve(null),
      ejecutar: () => Promise.resolve({ ok: false }),
    } as unknown as RedisService;

    const store = new SesionStore(redisSinConfigurar, db.servicio, undefined, {
      writeBehind: true,
    });

    await store.guardar(ref, { flujoId: 'cargar', pasoId: 'jugador', datos: {} });
    expect((await store.leer(ref))?.pasoId).toBe('jugador');
  });
});
