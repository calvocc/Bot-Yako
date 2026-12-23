/** Lo que se entiende de un mensaje escrito sin gastar una pregunta a la IA. */

export type Consulta = 'proximo' | 'ultimo' | 'pagos';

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
