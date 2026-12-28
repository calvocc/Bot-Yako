import type { tipoComunicadoEnum, tipoEnvioWhatsappEnum } from '../../db/schema';

export type TipoEnvioWhatsapp = (typeof tipoEnvioWhatsappEnum.enumValues)[number];

export const IDIOMA_PLANTILLAS = 'es';
/** Meta admite 1.024 en el mensaje ya armado: así caben todos los datos. */
const MAX_DATO = 160;

/** Los comunicados tienen una por tipo, y el partido una para quien no jugó. */
export type ClavePlantilla =
  | Exclude<TipoEnvioWhatsapp, 'comunicado' | 'anuncio'>
  | 'partido_sin_nota'
  | `comunicado_${(typeof tipoComunicadoEnum.enumValues)[number]}`;

export interface Plantilla {
  nombre: string;
  /** Tal como se crea en Meta. No empieza ni termina con un dato. */
  cuerpo: string;
  boton: string;
  /**
   * Si el botón abre Yako. Meta la guarda con la plantilla: con otro dominio hay
   * que aprobarla de nuevo. Sin ella, el botón abre la conversación.
   */
  url?: string;
  ejemplo: readonly string[];
}

const PANEL = 'https://yako.futbol';
const RESUMEN_PARTIDO = {
  boton: 'Ver completo',
  /** El dato es el final de la dirección. */
  url: `${PANEL}/familia/hijos/{{1}}`,
};
const EN_YAKO = { boton: 'Ver en Yako', url: `${PANEL}/familia/mensajes` };
const TOCA = ' Toca el botón para verlo en Yako.';

/**
 * Los mensajes que Meta aprueba de antemano, para escribirle a quien no ha
 * escrito en 24 horas. Cambiar `cuerpo`, `boton` o `url` obliga a aprobarlos otra
 * vez, con otro nombre.
 */
export const PLANTILLAS: Record<ClavePlantilla, Plantilla> = {
  partido: {
    ...RESUMEN_PARTIDO,
    nombre: 'partido_nota',
    cuerpo:
      'El partido del equipo de {{1}} terminó: {{2}}. La nota de {{3}} fue {{4}} de 10 y su promedio de la temporada es {{5}}.' +
      TOCA,
    ejemplo: ['Tomás', 'Semillas FC 3–1 Tigres', 'Tomás', '7,8', '7,4'],
  },
  partido_sin_nota: {
    ...RESUMEN_PARTIDO,
    nombre: 'partido_resultado',
    cuerpo: 'El partido del equipo de {{1}} terminó: {{2}}. Este es el resultado final.' + TOCA,
    ejemplo: ['Tomás', 'Semillas FC 3–1 Tigres'],
  },
  cobro_nuevo: {
    nombre: 'cobro_nuevo',
    cuerpo:
      '🧾 La academia {{1}} registró este cobro: {{2}}, por un total de {{3}}. Vence {{4}}. Toca el botón para ver el detalle y cómo pagar.',
    boton: 'Cómo pagar',
    ejemplo: ['Semillas', 'la mensualidad de enero de Tomás', '$120.000', 'el 10 de enero'],
  },
  cobro_recordatorio: {
    nombre: 'cobro_recordatorio',
    cuerpo:
      '⏰ Recordatorio de la academia {{1}}: {{2}}. El saldo pendiente es de {{3}}. Toca el botón para ver cómo pagar.',
    boton: 'Cómo pagar',
    ejemplo: ['Semillas', 'la mensualidad de enero de Tomás vence mañana', '$120.000'],
  },
  pago: {
    nombre: 'pago_recibido',
    cuerpo:
      '✅ La academia {{1}} recibió tu pago de {{2}}, para {{3}}. Toca el botón para ver tus pagos.',
    boton: 'Ver mis pagos',
    ejemplo: ['Semillas', '$120.000', 'la mensualidad de enero de Tomás'],
  },
  comunicado_cambio: {
    ...EN_YAKO,
    nombre: 'comunicado_cambio',
    cuerpo: 'El entrenamiento de {{1}} cambió. Será el {{2}}, en {{3}}, {{4}}.' + TOCA,
    ejemplo: [
      'Tomás en Semillas FC',
      'sábado 9 de enero a las 10:00 a. m.',
      'Cancha El Tunal',
      'por lluvia',
    ],
  },
  comunicado_cancelado: {
    ...EN_YAKO,
    nombre: 'comunicado_cancelado',
    cuerpo: 'El entrenamiento de {{1}} del {{2}} se canceló, {{3}}.' + TOCA,
    ejemplo: ['Tomás en Semillas FC', 'sábado 9 de enero', 'por lluvia'],
  },
  comunicado_citacion: {
    ...EN_YAKO,
    nombre: 'comunicado_citacion',
    cuerpo: 'El equipo de {{1}} tiene partido: {{2}}. Debe llegar {{3}} con uniforme {{4}}.' + TOCA,
    ejemplo: [
      'Tomás',
      'Semillas FC vs. Tigres, sábado 9 de enero, a las 9:00 a. m., en Cancha El Tunal',
      'a las 8:15 a. m.',
      'de local',
    ],
  },
  comunicado_aplazado: {
    ...EN_YAKO,
    nombre: 'comunicado_aplazado',
    cuerpo: 'El partido de {{1}}, {{2}}, no se jugará ese día: {{3}}.' + TOCA,
    ejemplo: ['Tomás', 'Semillas FC vs. Tigres, sábado 9 de enero', 'se aplazó por lluvia'],
  },
  comunicado_reunion: {
    ...EN_YAKO,
    nombre: 'comunicado_reunion',
    cuerpo:
      'La academia {{1}} cita a los acudientes de {{2}} a una reunión el {{3}}, en {{4}}. Tema: {{5}}.' +
      TOCA,
    ejemplo: [
      'Semillas FC',
      'Tomás',
      'miércoles 13 de enero a las 6:30 p. m.',
      'Sede Norte',
      'inicio de temporada',
    ],
  },
  comunicado_receso: {
    ...EN_YAKO,
    nombre: 'comunicado_receso',
    cuerpo: 'Los entrenamientos de {{1}} paran {{2}} desde el {{3}}. Vuelven el {{4}}.' + TOCA,
    ejemplo: ['Tomás en Semillas FC', 'por Semana Santa', 'lunes 22 de marzo', 'lunes 29 de marzo'],
  },
  comunicado_documento: {
    ...EN_YAKO,
    nombre: 'comunicado_documento',
    cuerpo:
      'La inscripción de {{1}} tiene un documento pendiente: {{2}}. Entrégalo antes del {{3}}.' +
      TOCA,
    ejemplo: ['Tomás en Semillas FC', 'certificado de EPS', 'miércoles 20 de enero'],
  },
  comunicado_torneo: {
    ...EN_YAKO,
    nombre: 'comunicado_torneo',
    cuerpo:
      'El equipo de {{1}} va a jugar un torneo: {{2}}, en {{3}}. Inscripción por niño: {{4}}.' +
      TOCA,
    ejemplo: [
      'Tomás en Semillas FC',
      'Copa Norte 2027, del sábado 6 de febrero al domingo 28 de marzo',
      'Cancha El Tunal',
      '$80.000',
    ],
  },
  comunicado_entrega: {
    ...EN_YAKO,
    nombre: 'comunicado_entrega',
    cuerpo: 'El {{1}} está listo. Recógelo el {{2}}, en {{3}}.' + TOCA,
    ejemplo: [
      'uniforme de local de Tomás en Semillas FC',
      'sábado 16 de enero a las 9:00 a. m.',
      'Sede Norte',
    ],
  },
};

/** Meta rechaza los datos vacíos, con saltos de línea o con muchos espacios seguidos. */
export function dato(texto: string, maximo = MAX_DATO): string {
  const limpio = texto.replace(/\s+/g, ' ').trim() || '-';
  if (limpio.length <= maximo) return limpio;
  const corte = limpio.slice(0, maximo - 1);
  const espacio = corte.lastIndexOf(' ');

  return `${(espacio > maximo / 2 ? corte.slice(0, espacio) : corte).trimEnd()}…`;
}

/** El mensaje como se lee, sin la frase del botón: es lo que va si no hace falta plantilla. */
export function textoDePlantilla(clave: ClavePlantilla, parametros: readonly string[]): string {
  return PLANTILLAS[clave].cuerpo
    .replace(TOCA, '')
    .replace(/\{\{(\d)\}\}/g, (_, n: string) => parametros[Number(n) - 1] ?? '');
}
