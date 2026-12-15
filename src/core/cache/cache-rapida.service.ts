import { Injectable, Optional } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';

interface EntradaLocal {
  valor: unknown;
  expiraEn: number;
}

const MAX_ENTRADAS_LOCALES = 2_000;

/**
 * Caché de dos niveles (L1 en memoria del proceso + L2 en Redis opcional).
 *
 * Pensada para acelerar lecturas frecuentes durante un partido en vivo
 * (identidad, permisos, plantilla, alineación y reloj del partido) incluso
 * cuando `REDIS_URL` no está configurada: la capa L1 responde en 0 ms dentro
 * de la instancia actual, y si Redis está conectado actúa como L2 compartida.
 */
@Injectable()
export class CacheRapidaService {
  private readonly local = new Map<string, EntradaLocal>();
  private readonly habilitada: boolean;

  constructor(
    @Optional() private readonly redis?: RedisService,
    @Optional() opciones?: { habilitada?: boolean },
  ) {
    this.habilitada = opciones?.habilitada ?? process.env.NODE_ENV !== 'test';
  }

  get activa(): boolean {
    return this.habilitada;
  }

  /** Lectura síncrona de L1 (0 ms); `null` si no existe, venció o está desactivada. */
  leerLocal<T>(clave: string, ahora = Date.now()): T | null {
    if (!this.habilitada) return null;

    const entrada = this.local.get(clave);

    if (!entrada) return null;

    if (entrada.expiraEn <= ahora) {
      this.local.delete(clave);
      return null;
    }

    return entrada.valor as T;
  }

  /** Escritura síncrona en L1 con evicción FIFO al superar el tope. */
  escribirLocal<T>(clave: string, valor: T, ttlSegundos: number, ahora = Date.now()): void {
    if (!this.habilitada || ttlSegundos <= 0) return;

    if (this.local.has(clave)) {
      this.local.delete(clave);
    } else if (this.local.size >= MAX_ENTRADAS_LOCALES) {
      const primera = this.local.keys().next().value;

      if (primera !== undefined) this.local.delete(primera);
    }

    this.local.set(clave, { valor, expiraEn: ahora + ttlSegundos * 1000 });
  }

  /**
   * Reserva atómica en memoria (equivalente local a `SET NX EX`): devuelve
   * `true` si la clave no existía y quedó reservada; `false` si ya existía y
   * sigue vigente.
   */
  reservarLocalSiNoExiste(clave: string, ttlSegundos: number, ahora = Date.now()): boolean {
    if (!this.habilitada) return true;
    if (this.leerLocal<true>(clave, ahora) !== null) return false;

    this.escribirLocal(clave, true, ttlSegundos, ahora);
    return true;
  }

  /**
   * Busca primero en L1; si no está y Redis está disponible, consulta L2 y
   * repuebla L1 con `ttlLocalSegundos`.
   */
  async obtener<T>(clave: string, ttlLocalSegundos = 60): Promise<T | null> {
    if (!this.habilitada) return null;

    const enL1 = this.leerLocal<T>(clave);

    if (enL1 !== null) return enL1;

    if (!this.redis?.disponible) return null;

    const crudo = await this.redis.intentar((r) => r.get(clave));

    if (!crudo) return null;

    try {
      const parseado = JSON.parse(crudo) as T;

      this.escribirLocal(clave, parseado, ttlLocalSegundos);
      return parseado;
    } catch {
      return null;
    }
  }

  /** Escribe en L1 y, si Redis está disponible, también en L2. */
  async escribir<T>(clave: string, valor: T, ttlSegundos: number): Promise<void> {
    if (!this.habilitada) return;

    this.escribirLocal(clave, valor, ttlSegundos);

    if (!this.redis?.disponible) return;

    await this.redis.intentar((r) => r.set(clave, JSON.stringify(valor), 'EX', ttlSegundos));
  }

  invalidarLocal(clave: string): void {
    this.local.delete(clave);
  }

  async invalidar(clave: string): Promise<void> {
    this.local.delete(clave);

    if (!this.redis?.disponible) return;

    await this.redis.intentar((r) => r.del(clave));
  }

  invalidarPrefijoLocal(prefijo: string): void {
    for (const clave of this.local.keys()) {
      if (clave.startsWith(prefijo)) this.local.delete(clave);
    }
  }

  limpiarLocal(): void {
    this.local.clear();
  }
}
