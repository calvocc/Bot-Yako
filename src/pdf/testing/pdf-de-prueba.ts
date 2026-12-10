import type { RedisService } from '../../core/redis/redis.service';
import { PdfService } from '../pdf.service';

/**
 * Un `PdfService` sobre un Redis en memoria (solo `set`/`get`), para los
 * tests unitarios: el botón "📄 PDF" aparece y `responder` lo encuentra.
 */
export function pdfDePrueba(): { pdf: PdfService; guardados: Map<string, string> } {
  const guardados = new Map<string, string>();
  const cliente = {
    set: (clave: string, valor: string) => {
      guardados.set(clave, valor);
      return Promise.resolve('OK');
    },
    get: (clave: string) => Promise.resolve(guardados.get(clave) ?? null),
  };
  const redis = {
    ejecutar: async <T>(operacion: (r: typeof cliente) => Promise<T>) => ({
      ok: true,
      valor: await operacion(cliente),
    }),
  } as unknown as RedisService;

  return { pdf: new PdfService(redis), guardados };
}

/** Un `PdfService` sin Redis: las pantallas salen sin el botón. */
export function pdfSinRedis(): PdfService {
  return new PdfService({
    ejecutar: () => Promise.resolve({ ok: false }),
  } as unknown as RedisService);
}
