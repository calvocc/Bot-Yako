import type { tipoEnvioWhatsappEnum } from '../../db/schema';

export type TipoEnvioWhatsapp = (typeof tipoEnvioWhatsappEnum.enumValues)[number];

export const IDIOMA_PLANTILLAS = 'es';
/** Meta admite 1.024 en el mensaje ya armado: así caben todos los datos. */
const MAX_DATO = 160;
export const MAX_PRIMERAS_LINEAS = 300;

export interface Plantilla {
  nombre: string;
  /** Tal como se crea en Meta. No empieza ni termina con un dato. */
  cuerpo: string;
  boton: string;
  ejemplo: readonly string[];
}

/**
 * Los mensajes que Meta aprueba de antemano, para escribirle a quien no ha
 * escrito en 24 horas. Cambiar `cuerpo` o `boton` obliga a aprobarlos otra vez.
 * No llevan enlace: el botón abre la conversación y ahí va el detalle.
 */
export const PLANTILLAS: Record<TipoEnvioWhatsapp, Plantilla> = {
  partido: {
    nombre: 'partido_terminado',
    cuerpo:
      '⚽ Terminó el partido: {{1}}. En este partido, {{2}}. Toca el botón para ver el resumen completo.',
    boton: 'Ver más',
    ejemplo: ['Semillas 3–1 Tigres', 'Tomás: 1 gol'],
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
  comunicado: {
    nombre: 'comunicado',
    cuerpo:
      '📣 La academia {{1}} publicó un comunicado: *{{2}}*. Empieza así: {{3}} Toca el botón para leerlo completo.',
    boton: 'Leer más',
    ejemplo: ['Semillas', 'Entreno del sábado', 'Nos vemos a las 8 en la cancha de siempre…'],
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
