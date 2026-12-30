import { randomInt } from 'node:crypto';

/** Sin vocales, para no formar palabras, ni letras que se confunden al dictarlo. */
const ALFABETO = 'BCDFGHJKMNPQRSTVWXYZ23456789';
const LARGO = 5;
const LARGO_PALABRA = 8;
const DE_RELLENO = new Set(['CLUB', 'EQUIPO', 'LOS', 'LAS', 'DEL', 'ESCUELA', 'ACADEMIA']);

const enMayusculas = (texto: string): string =>
  texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase();

/**
 * `TUCAN-4K8R7`: la palabra ayuda a reconocerlo y lo que sigue evita que alguien lo
 * adivine, porque con él se llega a la lista de los niños.
 */
export function generarCodigoEquipo(nombre: string): string {
  const palabras = enMayusculas(nombre).match(/[A-Z]{3,}/g) ?? [];
  const palabra = palabras.find((p) => !DE_RELLENO.has(p)) ?? palabras[0] ?? 'EQUIPO';
  const final = Array.from({ length: LARGO }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');

  return `${palabra.slice(0, LARGO_PALABRA)}-${final}`;
}

/** Como lo escriban o peguen, con el enlace completo también. */
export function normalizarCodigoEquipo(texto: string): string | null {
  const m = new RegExp(
    `(?:^|[/\\s])([A-Z]{3,${LARGO_PALABRA}})[-\\s]*([${ALFABETO}]{${LARGO}})$`,
  ).exec(enMayusculas(texto).trim());

  return m ? `${m[1]}-${m[2]}` : null;
}
