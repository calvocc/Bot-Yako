/**
 * Nombres reales ⇄ alias ("J19"). A la IA nunca le llega el nombre de un
 * chico: las herramientas devuelven alias, la pregunta se anonimiza antes de
 * salir y la respuesta se traduce de vuelta al llegar.
 *
 * El alias es el dorsal (`J19`) cuando es único en el plantel; si no hay
 * dorsal o se repite, uno correlativo (`S1`, `S2`…) que no puede chocar
 * con un dorsal.
 */

export const OTRO_JUGADOR = 'otro jugador';

export interface JugadorConAlias {
  id: string;
  nombre: string;
  dorsal: number | null;
}

/** Sin tildes y en minúsculas: "Hernán" y "hernan" son el mismo nombre. */
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');
}

interface Patron {
  palabras: string[];
  /** Por qué se reemplaza: un alias, o varios si el nombre es ambiguo. */
  reemplazo: string;
}

export class Seudonimos {
  private readonly aliasPorId = new Map<string, string>();
  private readonly nombrePorAlias = new Map<string, string>();
  private readonly patrones: Patron[];

  constructor(jugadores: readonly JugadorConAlias[]) {
    const dorsales = new Map<number, number>();

    for (const j of jugadores) {
      if (j.dorsal !== null) dorsales.set(j.dorsal, (dorsales.get(j.dorsal) ?? 0) + 1);
    }

    let correlativo = 0;

    for (const j of jugadores) {
      const alias =
        j.dorsal !== null && dorsales.get(j.dorsal) === 1 ? `J${j.dorsal}` : `S${++correlativo}`;

      this.aliasPorId.set(j.id, alias);
      this.nombrePorAlias.set(alias, j.nombre);
    }

    this.patrones = this.armarPatrones(jugadores);
  }

  alias(jugadorId: string): string {
    return this.aliasPorId.get(jugadorId) ?? 'desconocido';
  }

  /** El id detrás de un alias, o `null` si no es de este plantel. */
  idDe(alias: string): string | null {
    const buscado = alias.trim().toUpperCase();

    for (const [id, a] of this.aliasPorId) {
      if (a === buscado) return id;
    }

    return null;
  }

  /**
   * Reemplaza en un texto escrito por una persona los nombres del plantel por
   * su alias. Nombre completo primero; el nombre de pila solo, si es único.
   * Un nombre de pila que comparten varios se cambia por todos sus alias
   * ("J8/J11"), así la IA sabe que tiene que preguntar cuál.
   */
  anonimizar(texto: string): string {
    const tokens = [...texto.matchAll(/\p{L}+/gu)].map((m) => ({
      inicio: m.index,
      fin: m.index + m[0].length,
      normal: normalizar(m[0]),
    }));
    const cortes: { inicio: number; fin: number; reemplazo: string }[] = [];

    for (let i = 0; i < tokens.length;) {
      const patron = this.patrones.find((p) =>
        p.palabras.every((palabra, k) => tokens[i + k]?.normal === palabra),
      );

      if (!patron) {
        i += 1;
        continue;
      }

      cortes.push({
        inicio: tokens[i].inicio,
        fin: tokens[i + patron.palabras.length - 1].fin,
        reemplazo: patron.reemplazo,
      });
      i += patron.palabras.length;
    }

    let resultado = texto;

    for (const corte of cortes.reverse()) {
      resultado = resultado.slice(0, corte.inicio) + corte.reemplazo + resultado.slice(corte.fin);
    }

    return resultado;
  }

  /**
   * Lo que escribió la IA, con los nombres de vuelta. Con `soloJugadorId`
   * vuelve solo el nombre de ese chico: los demás quedan como `OTRO_JUGADOR`.
   */
  revertir(texto: string, soloJugadorId?: string): string {
    const propio = soloJugadorId ? this.alias(soloJugadorId) : null;

    return texto.replace(/\b([JS]\d+)\b/g, (alias: string) => {
      const nombre = this.nombrePorAlias.get(alias);

      return nombre && propio && alias !== propio ? OTRO_JUGADOR : (nombre ?? alias);
    });
  }

  /** Los patrones de más palabras primero, para que "Juan Pérez" gane sobre "Juan". */
  private armarPatrones(jugadores: readonly JugadorConAlias[]): Patron[] {
    const completos: Patron[] = [];
    const porPila = new Map<string, string[]>();

    for (const j of jugadores) {
      const palabras = normalizar(j.nombre).match(/\p{L}+/gu) ?? [];

      if (palabras.length === 0) continue;

      const alias = this.alias(j.id);

      completos.push({ palabras, reemplazo: alias });

      // Nombre de pila, y nombre + primer apellido ("Hernán Rosas" de "Hernán Rosas Díaz").
      for (const prefijo of [palabras.slice(0, 1), palabras.slice(0, 2)]) {
        if (prefijo.length === palabras.length) continue;

        const clave = prefijo.join(' ');

        porPila.set(clave, [...(porPila.get(clave) ?? []), alias]);
      }
    }

    const parciales: Patron[] = [...porPila].map(([clave, alias]) => ({
      palabras: clave.split(' '),
      reemplazo: [...new Set(alias)].join('/'),
    }));

    return [...completos, ...parciales].sort((a, b) => b.palabras.length - a.palabras.length);
  }
}
