/**
 * Reglas puras de privacidad y visibilidad para la página pública del torneo
 * (`docs/plan-torneos-saas.md` §10 — Fase 4E).
 *
 * Ley 1581 (menores): en la página pública nunca se expone el apellido completo,
 * foto, documento ni fecha de nacimiento — solo nombre corto e inicial del apellido
 * (por ejemplo, "Juan P.").
 */

const ESTADOS_PUBLICOS = new Set<string>(['inscripcion', 'en_curso', 'finalizado']);

/**
 * ¿Puede abrirse la página pública del torneo?
 * Exige `paginaPublica = true` y que el torneo no esté en `borrador` ni `cancelado`.
 */
export function torneoEsPublico(entrada: { paginaPublica: boolean; estado: string }): boolean {
  return entrada.paginaPublica && ESTADOS_PUBLICOS.has(entrada.estado);
}

/**
 * Acorta el nombre de un menor para publicación pública (Ley 1581):
 * - "Juan Pérez" -> "Juan P."
 * - "Juan Carlos Pérez Gómez" -> "Juan P." (si hay >= 3 palabras, toma primer nombre + inicial del primer apellido)
 * - "Juan P." -> "Juan P." (idempotente)
 * - "Juan" -> "Juan"
 */
export function nombrePublicoMenor(nombreCrudo: string): string {
  const partes = nombreCrudo.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  if (partes.length === 0) return 'Jugador';
  if (partes.length === 1) return partes[0];

  const primerNombre = partes[0];
  // Si ya viene con formato "Nombre X." (2 partes y la segunda es 1 letra con punto opcional)
  if (partes.length === 2 && /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]\.?$/.test(partes[1])) {
    const inicial = partes[1][0].toUpperCase();
    return `${primerNombre} ${inicial}.`;
  }

  // Con 2 palabras: "Nombre Apellido". Con 3+: si hay 4 palabras suele ser 2 nombres + 2 apellidos;
  // si hay 3 palabras, tomar la penúltima (o segunda si son 2) evita exponer el apellido completo.
  const apellido = partes.length >= 4 ? partes[2] : partes[1];
  const inicial = apellido[0].toUpperCase();
  return `${primerNombre} ${inicial}.`;
}

/** Arma la URL pública del torneo cuando `PANEL_ORIGIN` está configurado. */
export function enlacePublicoTorneo(
  panelOrigin: string | null | undefined,
  slugPublico: string,
): string | null {
  const base = panelOrigin?.trim().replace(/\/+$/, '');
  if (!base || !slugPublico.trim()) return null;
  return `${base}/torneos/${slugPublico}`;
}

export interface GoleadorEntrada {
  nombre: string;
}

export interface FiguraEntrada {
  nombre: string;
}

export interface VallaEntrada {
  arquero: string | null;
}

export function filtrarGoleadoresPublicos<T extends GoleadorEntrada>(
  goleadores: readonly T[],
  mostrarJugadores: boolean,
): T[] {
  if (!mostrarJugadores) return [];
  return goleadores.map((g) => ({
    ...g,
    nombre: nombrePublicoMenor(g.nombre),
  }));
}

export function filtrarFiguraPublica<T extends FiguraEntrada>(
  figura: T | null,
  mostrarJugadores: boolean,
): T | null {
  if (!mostrarJugadores || !figura) return null;
  return {
    ...figura,
    nombre: nombrePublicoMenor(figura.nombre),
  };
}

export function filtrarVallaPublica<T extends VallaEntrada>(
  valla: readonly T[],
  mostrarJugadores: boolean,
): T[] {
  return valla.map((v) => ({
    ...v,
    arquero: mostrarJugadores && v.arquero ? nombrePublicoMenor(v.arquero) : null,
  }));
}
