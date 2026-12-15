/** Funciones puras del panel: filtros, búsqueda y celulares. */

export const POR_PAGINA = 25;

/** Minúsculas, sin tildes ni signos: "Sub-11 B" → "sub11b". */
export function plano(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** ¿Alguno de los textos contiene la búsqueda? Sin tildes, mayúsculas ni espacios. */
export function coincide(
  busqueda: string | undefined,
  ...textos: (string | null | undefined)[]
): boolean {
  const q = plano(busqueda ?? '');
  if (!q) return true;

  return textos.some((t) => t && plano(t).includes(q));
}

/**
 * Celular a E.164. Acepta los formatos con que se escribe en Colombia
 * ("310 123 4567", "+57 310-123-4567", "573101234567"). Un número de 10
 * dígitos que empieza por 3 se toma como celular colombiano. Otros países
 * deben venir con "+". Devuelve null si no es un celular válido.
 */
export function normalizarCelular(texto: string): string | null {
  const limpio = texto.trim().replace(/[\s().-]/g, '');

  if (/^\+[1-9]\d{7,14}$/.test(limpio)) {
    return limpio.startsWith('+57') && !/^\+573\d{9}$/.test(limpio) ? null : limpio;
  }
  if (/^3\d{9}$/.test(limpio)) return `+57${limpio}`;
  if (/^573\d{9}$/.test(limpio)) return `+${limpio}`;

  return null;
}

/** "+573101234567" → "+57 310 ••• 4567", para listas donde no hace falta el número entero. */
export function celularOculto(e164: string): string {
  const m = /^\+57(\d{3})\d{3}(\d{4})$/.exec(e164);
  return m ? `+57 ${m[1]} ••• ${m[2]}` : e164.slice(0, -4).replace(/\d/g, '•') + e164.slice(-4);
}

export interface Pagina<T> {
  items: T[];
  pagina: number;
  porPagina: number;
  total: number;
  paginas: number;
}

/** Corta la lista en la página pedida (desde 1). Una página fuera de rango da la última. */
export function paginar<T>(lista: T[], pagina: number, porPagina = POR_PAGINA): Pagina<T> {
  const paginas = Math.max(1, Math.ceil(lista.length / porPagina));
  const actual = Math.min(Math.max(1, Math.trunc(pagina) || 1), paginas);

  return {
    items: lista.slice((actual - 1) * porPagina, actual * porPagina),
    pagina: actual,
    porPagina,
    total: lista.length,
    paginas,
  };
}

/**
 * Porcentaje de asistencia: presentes de la plantilla sobre lo posible
 * (sesiones × plantilla), redondeado y acotado a 0..100. `null` si no hay
 * sesiones o plantilla.
 */
export function promedioAsistencia(
  presentes: number,
  sesiones: number,
  plantilla: number,
): number | null {
  const posibles = sesiones * plantilla;

  if (posibles <= 0) return null;

  return Math.max(0, Math.min(100, Math.round((presentes / posibles) * 100)));
}
