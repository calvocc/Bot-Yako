import { randomInt } from 'node:crypto';
import type { TypedConfigService } from '../config/config.service';

/** Flujo del bot que pide confirmación con botón para aprobar un ingreso web. */
export const FLUJO_AUTORIZAR_INGRESO = 'autorizar-ingreso';

/** Payload del deep link `t.me/Bot?start=login_XXXXXXXX`. */
export const PREFIJO_DEEP_LINK_INGRESO = 'login_';

/** Flujo del bot que suma este Telegram a la cuenta que lo pidió en el panel. */
export const FLUJO_CONECTAR_CHAT = 'conectar-chat';

/** Payload del deep link `t.me/Bot?start=con_XXXXXXXX`. */
const PREFIJO_CONECTAR = 'con_';

/** Encabezado con el secreto efímero del intento de ingreso (evita enviarlo en query string). */
export const HEADER_AUTH_SECRETO = 'x-auth-secreto';

/** Un intento de ingreso sin contraseña vence en 5 minutos. */
export const TTL_INTENTO_MS = 5 * 60 * 1000;

/** Un reto criptográfico de passkey (registro o ingreso) vence en 5 minutos. */
export const TTL_RETO_PASSKEY_MS = 5 * 60 * 1000;

/** Alfabeto sin caracteres ambiguos (0/O, 1/I/L) por si el usuario lee o dicta el código. */
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LARGO_CODIGO = 8;

/** Genera un código corto de ingreso (8 caracteres alfanuméricos, ~40 bits de entropía). */
export function generarCodigoIngreso(): string {
  let cuerpo = '';

  for (let i = 0; i < LARGO_CODIGO; i++) {
    cuerpo += ALFABETO[randomInt(ALFABETO.length)];
  }

  return cuerpo;
}

/** Limpia y valida un código de ingreso; `null` si no cumple el formato esperado. */
export function normalizarCodigoIngreso(crudo: string): string | null {
  const limpio = crudo.trim().toUpperCase().replace(/\s+/g, '');

  if (!/^[A-Z0-9]{6,16}$/.test(limpio)) return null;

  return limpio;
}

/** Extrae el código de ingreso de un payload de `/start` (`login_XXXXXXXX`). */
export function codigoIngresoDesdeDeepLink(payload: string): string | null {
  const recortado = payload.trim();

  if (!recortado.toLowerCase().startsWith(PREFIJO_DEEP_LINK_INGRESO)) return null;

  const resto = recortado.slice(PREFIJO_DEEP_LINK_INGRESO.length);

  return normalizarCodigoIngreso(resto);
}

/** Arma el enlace directo al bot de Telegram para confirmar el ingreso. */
export function deepLinkIngresoTelegram(codigo: string, usuarioBot: string): string {
  return `https://t.me/${usuarioBot}?start=${PREFIJO_DEEP_LINK_INGRESO}${codigo}`;
}

/** El mensaje ya escrito con el que se entra por WhatsApp: el usuario solo toca enviar. */
export function enlaceIngresoWhatsApp(codigo: string, numero: string): string {
  return enlaceWhatsApp(numero, `Quiero entrar a Yako. Código: YAKO ${codigo}`);
}

/** El mensaje con el que una cuenta suma su WhatsApp. */
export function enlaceConectarWhatsApp(codigo: string, numero: string): string {
  return enlaceWhatsApp(numero, `Quiero conectar mi WhatsApp a Yako. Código: YAKO ${codigo}`);
}

export function enlaceConectarTelegram(codigo: string, usuarioBot: string): string {
  return `https://t.me/${usuarioBot}?start=${PREFIJO_CONECTAR}${codigo}`;
}

export function codigoConectarDesdeDeepLink(payload: string): string | null {
  const m = /^con_([A-Z0-9]{6,16})$/i.exec(payload.trim());

  return m ? m[1].toUpperCase() : null;
}

/** Flujo del bot donde quien pidió su academia en la página confirma crearla. */
export const FLUJO_ALTA_ACADEMIA = 'alta-academia';

/** El mensaje con el que se confirma una academia nueva. */
export function enlaceAltaWhatsApp(codigo: string, numero: string): string {
  return enlaceWhatsApp(numero, `Quiero crear mi academia en Yako. Código: YAKO ${codigo}`);
}

/** `t.me/Bot?start=aca_XXXXXXXX`. */
export function enlaceAltaTelegram(codigo: string, usuarioBot: string): string {
  return `https://t.me/${usuarioBot}?start=aca_${codigo}`;
}

export function codigoAltaDesdeDeepLink(payload: string): string | null {
  const m = /^aca_([A-Z0-9]{6,16})$/i.exec(payload.trim());

  return m ? m[1].toUpperCase() : null;
}

/** Flujo del bot donde una familia confirma su equipo nuevo o su entrada con código. */
export const FLUJO_ALTA_FAMILIA = 'alta-familia';

export function enlaceFamiliaWhatsApp(codigo: string, numero: string): string {
  return enlaceWhatsApp(numero, `Quiero seguir a mi hijo en Yako. Código: YAKO ${codigo}`);
}

/** `t.me/Bot?start=fam_XXXXXXXX`. */
export function enlaceFamiliaTelegram(codigo: string, usuarioBot: string): string {
  return `https://t.me/${usuarioBot}?start=fam_${codigo}`;
}

export function codigoFamiliaDesdeDeepLink(payload: string): string | null {
  const m = /^fam_([A-Z0-9]{6,16})$/i.exec(payload.trim());

  return m ? m[1].toUpperCase() : null;
}

export function enlaceWhatsApp(numero: string, texto: string): string {
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

/**
 * El código de ingreso de un mensaje: después de «Código:», o `YAKO AB34CD56`
 * como único texto. Más suelto confundiría «Yako mañana…» con un código.
 */
export function codigoIngresoDesdeTexto(texto: string): string | null {
  const m =
    /c[oó]digo:?\s*yako\s+([a-z0-9]{8})\b/i.exec(texto) ??
    /^\s*yako\s+([a-hj-km-np-z2-9]{8})\s*$/i.exec(texto);

  return m ? m[1].toUpperCase() : null;
}

/**
 * Convierte un `User-Agent` o etiqueta libre en un texto corto, de una sola
 * línea y libre de caracteres de formato Markdown para mostrarlo en Telegram
 * antes de tocar "✅ Sí, soy yo".
 */
export function resumirDispositivo(crudo?: string | null): string | null {
  const texto = crudo?.trim();

  if (!texto) return null;

  // Si no parece User-Agent HTTP, se limpia para evitar inyección de líneas o Markdown.
  if (!texto.includes('Mozilla/') && !texto.includes('/')) {
    const limpio = sanitizarEtiquetaDispositivo(texto);
    return limpio || null;
  }

  const navegador = detectarNavegador(texto);
  const sistema = detectarSistema(texto);

  if (navegador && sistema) return `${navegador} en ${sistema}`;
  if (navegador) return navegador;
  if (sistema) return sistema;

  const limpio = sanitizarEtiquetaDispositivo(texto);
  return limpio || null;
}

function sanitizarEtiquetaDispositivo(texto: string): string {
  return texto
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[*_`[\]]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 80);
}

function detectarNavegador(ua: string): string | null {
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/OPR\//i.test(ua) || /Opera/i.test(ua)) return 'Opera';
  if (/Firefox\//i.test(ua) || /FxiOS\//i.test(ua)) return 'Firefox';
  if (/CriOS\//i.test(ua) || (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua))) return 'Chrome';
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Safari';
  return null;
}

function detectarSistema(ua: string): string | null {
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux/i.test(ua)) return 'Linux';
  return null;
}

export interface ConfigWebAuthn {
  rpID: string;
  rpName: string;
  expectedOrigins: string[];
}

/**
 * Resuelve la configuración de WebAuthn a partir de las variables de entorno.
 *
 * - `WEBAUTHN_ORIGIN` puede traer varios orígenes separados por coma.
 * - Si falta, se usa `PANEL_ORIGEN`.
 * - En desarrollo/test, si no hay ninguno configurado, cae en `http://localhost:3000`.
 * - Si falta `WEBAUTHN_RP_ID`, se toma el `hostname` del primer origen.
 */
export function resolverConfigWebAuthn(
  config: Pick<TypedConfigService, 'get' | 'esProduccion'>,
): ConfigWebAuthn {
  const origenCrudo = config.get('WEBAUTHN_ORIGIN') ?? config.get('PANEL_ORIGEN');
  const origenes = origenCrudo
    ? origenCrudo
        .split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : config.esProduccion
      ? []
      : ['http://localhost:3000'];

  if (origenes.length === 0) {
    throw new Error(
      'Falta configurar WEBAUTHN_ORIGIN o PANEL_ORIGEN para usar passkeys en producción',
    );
  }

  let rpID = config.get('WEBAUTHN_RP_ID')?.trim();

  if (!rpID) {
    const primeraUrl = new URL(origenes[0]);
    rpID = primeraUrl.hostname;
  }

  return {
    rpID,
    rpName: config.get('WEBAUTHN_RP_NAME'),
    expectedOrigins: origenes,
  };
}
