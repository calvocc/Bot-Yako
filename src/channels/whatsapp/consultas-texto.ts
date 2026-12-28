/** Lo que se entiende de un mensaje escrito sin gastar una pregunta a la IA. */

export type Consulta = 'proximo' | 'ultimo' | 'pagos';

/** El id del botón de una consulta, con el niño si ya se sabe cuál. */
export const ID_CONSULTA = 'wa:con:';

/** Sin tildes, signos ni emojis, en minúsculas. */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const SALUDO =
  /^(hola+|holi|buenas|buen dia|buenos dias|buenas (tardes|noches)|menu|opciones|ayuda|inicio|empezar|start|yako)( (yako|buenas|buenos dias|buenas tardes|buenas noches))?$/;
const CORTESIA = /^((muchas |mil )?gracias|ok(ay|ey)?|listo|vale|perfecto|genial|entendido|chao)$/;

const PROXIMO = /^((el|su) )?proximo partido$/;
const CUANDO_JUEGA =
  /^(hola )?(cuando|a que hora|que dia|donde|contra quien)\b.*\b(juega|juegan|jugamos|partido)\b/;
const YA_PASO = /\b(ultimo|pasado|anterior|jugo|jugaron|fue|marco|hizo|gano|perdio)\b/;
const ULTIMO = /^((el|su) )?ultimo (resultado|partido)$/;
const PAGOS = /\b(mis pagos|cuanto debo|cuanto debemos|mensualidad|saldo|como pago|donde pago)\b/;

const BAJA =
  /^(por favor )?(no (quiero |mandes |manden |envies |envien )?mas (avisos|mensajes)|no quiero (avisos|mensajes)|no me (escriban|escribas|avisen|avises)( mas)?|(quitar|apagar|cancelar|desactivar|parar) (los )?(avisos|mensajes)|parar|stop|baja|darme de baja)( por favor)?$/;
const BAJA_ANUNCIOS =
  /^(por favor )?(no (quiero |mandes |manden |envies |envien )?(mas |recibir )?(anuncios|publicidad|promociones)|(quitar|apagar|cancelar|desactivar|parar) (los )?(anuncios|publicidad))( por favor)?$/;
const AVISOS =
  /^(avisos|(si )?quiero (recibir )?(los )?avisos|(activar|prender|encender|recibir) (los )?avisos)$/;

/** «No más anuncios» apaga solo la publicidad. */
export const esBajaAnuncios = (texto: string): boolean => BAJA_ANUNCIOS.test(normalizar(texto));

/** «No más avisos», «parar»: se apagan sin preguntar. */
export const esBaja = (texto: string): boolean => BAJA.test(normalizar(texto));

export const pideAvisos = (texto: string): boolean => AVISOS.test(normalizar(texto));

export const esSaludo = (texto: string): boolean => SALUDO.test(normalizar(texto));

/** "Gracias", "ok" o solo un emoji: contestarlo gastaría un mensaje sin decir nada. */
export function esCortesia(texto: string): boolean {
  const limpio = normalizar(texto);

  return texto !== '' && (limpio === '' ? !texto.includes('?') : CORTESIA.test(limpio));
}

/** La IA solo ve partidos jugados: el calendario y los pagos se contestan aparte. */
export function consultaDeTexto(texto: string): Consulta | null {
  const limpio = normalizar(texto);

  if (PAGOS.test(limpio)) return 'pagos';
  if (ULTIMO.test(limpio)) return 'ultimo';
  if (PROXIMO.test(limpio) || (CUANDO_JUEGA.test(limpio) && !YA_PASO.test(limpio))) {
    return 'proximo';
  }

  return null;
}

/** Los niños que nombra el mensaje, por su nombre de pila. */
export function mencionados<T extends { nombre: string }>(texto: string, ninos: readonly T[]): T[] {
  const palabras = new Set(normalizar(texto).split(' '));

  return ninos.filter((n) => palabras.has(normalizar(n.nombre).split(' ')[0]));
}
