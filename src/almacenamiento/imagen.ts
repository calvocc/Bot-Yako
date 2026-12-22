import { randomUUID } from 'node:crypto';

export const PREFIJO_FOTO_R2 = 'r2://';
export const MAX_BYTES_FOTO = 5 * 1024 * 1024;
export const MIN_BYTES_FOTO = 32;

export type FormatoImagenSoportado =
  | { extension: 'jpg'; mime: 'image/jpeg' }
  | { extension: 'png'; mime: 'image/png' }
  | { extension: 'webp'; mime: 'image/webp' };

/**
 * Detecta el formato real de una imagen inspeccionando sus magic bytes (nunca
 * confía en `Content-Type` ni en la extensión enviada por el cliente).
 */
export function detectarFormatoImagen(buffer: Buffer): FormatoImagenSoportado | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: 'jpg', mime: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { extension: 'png', mime: 'image/png' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { extension: 'webp', mime: 'image/webp' };
  }

  return null;
}

/** Valida tamaño y formato real del buffer de imagen para foto de menor. */
export function validarImagenFoto(
  buffer: Buffer,
): { ok: true; formato: FormatoImagenSoportado } | { ok: false; motivo: string } {
  if (buffer.length < MIN_BYTES_FOTO) {
    return { ok: false, motivo: 'El archivo de imagen está vacío o incompleto' };
  }
  if (buffer.length > MAX_BYTES_FOTO) {
    return { ok: false, motivo: 'La foto supera el límite permitido de 5 MB' };
  }
  const formato = detectarFormatoImagen(buffer);
  if (!formato) {
    return { ok: false, motivo: 'Formato no soportado. Sube una imagen JPG, PNG o WebP' };
  }
  return { ok: true, formato };
}

/** Construye una clave única y aislada por academia y menor dentro del bucket R2. */
export function construirClaveFotoMenor(
  academiaId: string,
  personaId: string,
  extension: FormatoImagenSoportado['extension'],
): string {
  return `fotos-menores/${academiaId}/${personaId}/${randomUUID()}.${extension}`;
}

/** Construye una clave única y aislada por academia y partido para fotos de Comunidad. */
export function construirClaveFotoComunidad(
  academiaId: string,
  partidoId: string,
  extension: FormatoImagenSoportado['extension'],
): string {
  return `comunidad/${academiaId}/partidos/${partidoId}/${randomUUID()}.${extension}`;
}

export function esFotoR2(valor: string | null | undefined): valor is string {
  return typeof valor === 'string' && valor.startsWith(PREFIJO_FOTO_R2);
}

export function extraerClaveR2(valor: string | null | undefined): string | null {
  if (!esFotoR2(valor)) return null;
  const clave = valor.slice(PREFIJO_FOTO_R2.length).trim();
  return clave.length > 0 && !clave.includes('..') ? clave : null;
}

/**
 * Traduce el valor guardado en `personas.foto_url` a una URL consumible por el
 * panel web:
 * - Si vive en R2 (`r2://...`), devuelve la ruta BFF autenticada `/api/fotos/:personaId?v=...`
 *   (mismo origen `'self'`, compatible con la CSP estricta y bucket 100% privado).
 * - Si es una URL HTTPS previa, la conserva intacta.
 */
export function urlFotoParaPanel(
  personaId: string,
  fotoUrl: string | null | undefined,
): string | null {
  return rutaDeFoto(`/api/fotos/${personaId}`, fotoUrl);
}

/** La foto en la vista del niño: la misma idea, con una ruta que no lleva su id. */
export function urlFotoParaJugador(fotoUrl: string | null | undefined): string | null {
  return rutaDeFoto('/api/jugador/foto', fotoUrl);
}

function rutaDeFoto(ruta: string, fotoUrl: string | null | undefined): string | null {
  if (!fotoUrl) return null;
  const clave = extraerClaveR2(fotoUrl);
  if (!clave) return fotoUrl;

  const segmento = clave.split('/').pop() ?? '';
  const version = segmento.split('.')[0]?.slice(0, 12) || '1';
  return `${ruta}?v=${encodeURIComponent(version)}`;
}
