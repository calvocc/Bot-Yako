import { createHash, randomBytes } from 'node:crypto';

export type Cara = 'academia' | 'familia';

/** Nombre de la cookie httpOnly del panel. */
export const COOKIE_SESION = 'yako_sesion';

/**
 * Encabezado que el panel manda en todo pedido que escribe cuando se
 * autentica por cookie. Un sitio ajeno no puede ponerlo sin pasar por CORS,
 * así que corta el CSRF aunque el navegador mande la cookie sola.
 */
export const HEADER_PANEL = 'x-yako-panel';

const DIA_MS = 24 * 60 * 60 * 1000;

/** Días que dura una sesión sin uso: 30 la academia, 90 la familia. */
export const DIAS_SESION: Record<Cara, number> = { academia: 30, familia: 90 };

/** Cada cuánto se renueva el vencimiento al usarla (no en cada pedido). */
export const RENOVAR_CADA_MS = DIA_MS;

/** Token opaco de 32 bytes, en base64url: es lo único que viaja al navegador. */
export function generarToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Lo que se guarda en la base: nunca el token, solo su SHA-256. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function vencimiento(cara: Cara, desde: Date): Date {
  return new Date(desde.getTime() + DIAS_SESION[cara] * DIA_MS);
}

/** ¿Pasó más de un día desde el último uso? Entonces se corre el vencimiento. */
export function debeRenovar(ultimoUso: Date, ahora: Date): boolean {
  return ahora.getTime() - ultimoUso.getTime() >= RENOVAR_CADA_MS;
}

export interface TokenLeido {
  token: string;
  origen: 'bearer' | 'cookie';
}

/**
 * Saca el token del pedido: primero `Authorization: Bearer`, después la
 * cookie. Formato del token: base64url de 43 caracteres; cualquier otra cosa
 * se ignora sin ir a la base.
 */
export function leerToken(
  authorization: string | undefined,
  cookie: string | undefined,
): TokenLeido | null {
  const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization?.trim() ?? '');
  if (bearer) return { token: bearer[1], origen: 'bearer' };

  for (const parte of (cookie ?? '').split(';')) {
    const i = parte.indexOf('=');
    if (i < 0 || parte.slice(0, i).trim() !== COOKIE_SESION) continue;

    const valor = parte.slice(i + 1).trim();
    if (/^[A-Za-z0-9_-]{43}$/.test(valor)) return { token: valor, origen: 'cookie' };
  }

  return null;
}

/**
 * `Set-Cookie` de la sesión. `Secure` siempre salvo en desarrollo local.
 * `SameSite=Lax` exige que panel y API sean del mismo sitio (subdominios
 * del mismo dominio, o proxy desde el panel): ver `docs/despliegue.md`.
 */
export function cookieSesion(token: string, venceEn: Date, segura: boolean): string {
  return [
    `${COOKIE_SESION}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${venceEn.toUTCString()}`,
    ...(segura ? ['Secure'] : []),
  ].join('; ');
}

/** `Set-Cookie` que la borra al salir. */
export function cookieBorrada(segura: boolean): string {
  return [
    `${COOKIE_SESION}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ...(segura ? ['Secure'] : []),
  ].join('; ');
}
