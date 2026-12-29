import { randomInt } from 'node:crypto';

export type TipoSolicitudPrivacidad = 'supresion' | 'rectificacion' | 'revocatoria';
export type EstadoSolicitudPrivacidad = 'pendiente' | 'en_revision' | 'atendida' | 'rechazada';

/** Versión vigente de la Política de Tratamiento de Datos y Términos. */
export const VERSION_POLITICA_PRIVACIDAD = 'v1';
/** `v2`: la academia confirma que tiene la autorización de los jugadores. */
export const VERSION_TERMINOS_USO = 'v2';

/** Plazo legal máximo en Colombia para resolver reclamos (Ley 1581 de 2012, art. 15). */
export const PLAZO_LEGAL_DIAS_HABILES = 15;

const ALFABETO_RADICADO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PREFIJO_RADICADO = 'YKP-';
const LARGO_RADICADO = 6;

export const ETIQUETA_TIPO_SOLICITUD: Record<TipoSolicitudPrivacidad, string> = {
  supresion: 'Supresión de datos',
  rectificacion: 'Rectificación de datos',
  revocatoria: 'Revocatoria de autorización',
};

export const ETIQUETA_ESTADO_SOLICITUD: Record<EstadoSolicitudPrivacidad, string> = {
  pendiente: 'Pendiente',
  en_revision: 'En revisión',
  atendida: 'Atendida',
  rechazada: 'Rechazada',
};

/**
 * Suma `diasHabiles` (lunes a viernes) a partir de una fecha dada.
 * Conserva la hora UTC del instante base para que el plazo sea determinístico.
 */
export function sumarDiasHabiles(
  desde: Date,
  diasHabiles: number = PLAZO_LEGAL_DIAS_HABILES,
): Date {
  const resultado = new Date(desde.getTime());
  let restantes = Math.max(0, Math.floor(diasHabiles));
  while (restantes > 0) {
    resultado.setUTCDate(resultado.getUTCDate() + 1);
    const dia = resultado.getUTCDay();
    if (dia !== 0 && dia !== 6) {
      restantes -= 1;
    }
  }
  return resultado;
}

/** Genera un número de radicado legible sin caracteres ambiguos (ej. `YKP-7K4M2P`). */
export function generarRadicadoPrivacidad(): string {
  let cuerpo = '';
  for (let i = 0; i < LARGO_RADICADO; i++) {
    cuerpo += ALFABETO_RADICADO[randomInt(ALFABETO_RADICADO.length)];
  }
  return `${PREFIJO_RADICADO}${cuerpo}`;
}

/** Solo las solicitudes abiertas (`pendiente` o `en_revision`) admiten trámite o resolución. */
export function puedeResolverSolicitud(estado: EstadoSolicitudPrivacidad): boolean {
  return estado === 'pendiente' || estado === 'en_revision';
}

export function esTipoSolicitudValido(valor: string): valor is TipoSolicitudPrivacidad {
  return valor === 'supresion' || valor === 'rectificacion' || valor === 'revocatoria';
}

export function esEstadoResolucionValido(
  valor: string,
): valor is Exclude<EstadoSolicitudPrivacidad, 'pendiente'> {
  return valor === 'en_revision' || valor === 'atendida' || valor === 'rechazada';
}
