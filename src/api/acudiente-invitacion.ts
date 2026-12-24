import { enlaceWhatsApp } from '../auth/codigo-ingreso';

/** Flujo del bot donde el acudiente confirma que el enlace es para él. */
export const FLUJO_INVITACION_ACUDIENTE = 'invitacion-acudiente';

export const VIGENCIA_ACUDIENTE_DIAS = 7;

const PREFIJO_ENLACE = 'acu_';
const PREFIJO_CODIGO = 'YAKO-';

export type EstadoInvitacion = 'vigente' | 'vencida' | 'anulada' | 'rechazada' | 'usada';

export interface InvitacionResumen {
  estado: EstadoInvitacion;
  expiraEn: string;
}

interface FechasInvitacion {
  expiraEn: Date;
  canjeadaEn: Date | null;
  revocadaEn: Date | null;
  rechazadaEn: Date | null;
}

export function estadoInvitacion(inv: FechasInvitacion, ahora = new Date()): EstadoInvitacion {
  if (inv.canjeadaEn) return 'usada';
  if (inv.rechazadaEn) return 'rechazada';
  if (inv.revocadaEn) return 'anulada';
  return inv.expiraEn <= ahora ? 'vencida' : 'vigente';
}

export function resumenInvitacion(inv: FechasInvitacion): InvitacionResumen {
  return { estado: estadoInvitacion(inv), expiraEn: inv.expiraEn.toISOString() };
}

export const nombreDePila = (nombre: string): string => nombre.trim().split(/\s+/)[0];

/**
 * `t.me/Bot?start=acu_XXXXXX_YYYYYYYY`: el código de la invitación y el del
 * intento de ingreso de la página que está esperando, si hay una.
 */
export function enlaceAcudienteTelegram(
  codigo: string,
  codigoIngreso: string | null,
  usuarioBot: string,
): string {
  const corto = codigo.replace(PREFIJO_CODIGO, '');
  return `https://t.me/${usuarioBot}?start=${PREFIJO_ENLACE}${corto}${codigoIngreso ? `_${codigoIngreso}` : ''}`;
}

/** Lo mismo por WhatsApp: el mensaje ya escrito lleva los dos códigos. */
export function enlaceAcudienteWhatsApp(
  codigo: string,
  codigoIngreso: string,
  numero: string,
): string {
  return enlaceWhatsApp(
    numero,
    `Quiero entrar a Yako. Invitación: ${codigo}. Código: YAKO ${codigoIngreso}`,
  );
}

/** El código de invitación (`YAKO-XXXXXX`) que trae un mensaje de WhatsApp. */
export function codigoAcudienteDesdeTexto(texto: string): string | null {
  const m = /\bYAKO-([A-Z0-9]{6})\b/i.exec(texto);

  return m ? `${PREFIJO_CODIGO}${m[1].toUpperCase()}` : null;
}

export function leerEnlaceAcudiente(
  payload: string,
): { codigoAcudiente: string; codigoIngreso: string } | null {
  const partes = /^acu_([A-Z0-9]{6})(?:_([A-Z0-9]{6,16}))?$/i.exec(payload.trim());

  if (!partes) return null;

  return {
    codigoAcudiente: `${PREFIJO_CODIGO}${partes[1].toUpperCase()}`,
    codigoIngreso: partes[2]?.toUpperCase() ?? '',
  };
}

/** El mensaje que la academia manda por WhatsApp o Telegram. */
export function mensajeInvitacion(d: {
  acudiente: string;
  academia: string;
  nino: string;
}): string {
  return `Hola, ${nombreDePila(d.acudiente)}. ${d.academia} te invita a seguir a ${nombreDePila(d.nino)} en Yako: partidos, asistencia y pagos. Entra aquí:`;
}
