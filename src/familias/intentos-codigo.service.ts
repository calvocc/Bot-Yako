import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { RedisService } from '../core/redis/redis.service';

const HORA_S = 3_600;
/** Códigos que no existen, por persona, antes de pedirle que espere una hora. */
export const MAX_POR_PERSONA = 10;
/**
 * Sin cuenta no se sabe quién prueba: van juntos todos los de la misma palabra
 * (`TUCAN-…`). Son 17 millones por palabra, así que a este paso no se adivina ninguno.
 */
export const MAX_POR_PALABRA = 200;

/** Cuenta en Redis los códigos de equipo que no existían; sin Redis, en la memoria. */
@Injectable()
export class IntentosCodigoService {
  private readonly local = new Map<string, { hasta: number; van: number }>();

  constructor(private readonly redis: RedisService) {}

  /** Busca el código contando el intento. Si existía, ese no cuenta. */
  async contando<T>(
    codigo: string,
    usuarioId: string | null,
    buscar: () => Promise<T | null>,
  ): Promise<T | null> {
    // A quien ya tiene cuenta no lo frena lo que prueben los demás.
    const [clave, tope] = usuarioId
      ? [`codigo-equipo:persona:${usuarioId}`, MAX_POR_PERSONA]
      : [`codigo-equipo:palabra:${codigo.split('-')[0]}`, MAX_POR_PALABRA];
    // Se cuenta antes de buscar: muchas peticiones a la vez tampoco se pasan del tope.
    if ((await this.sumar(clave, 1)) > tope) {
      throw new HttpException(
        'Probaste varios códigos que no existen. Espera una hora o pide el enlace otra vez.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const encontrado = await buscar();
    if (encontrado) await this.sumar(clave, -1);

    return encontrado;
  }

  private async sumar(clave: string, cuanto: number): Promise<number> {
    const r = await this.redis.ejecutar((redis) =>
      redis.multi().set(clave, 0, 'EX', HORA_S, 'NX').incrby(clave, cuanto).exec(),
    );
    const total = r.ok ? r.valor?.[1]?.[1] : undefined;

    return typeof total === 'number' ? total : this.sumarLocal(clave, cuanto);
  }

  private sumarLocal(clave: string, cuanto: number, ahora = Date.now()): number {
    if (this.local.size > 1_000) {
      for (const [k, v] of this.local) if (v.hasta <= ahora) this.local.delete(k);
    }
    const antes = this.local.get(clave);
    const fila = antes && antes.hasta > ahora ? antes : { hasta: ahora + HORA_S * 1000, van: 0 };
    fila.van += cuanto;
    this.local.set(clave, fila);

    return fila.van;
  }
}
