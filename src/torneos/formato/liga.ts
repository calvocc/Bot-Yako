/**
 * Liga por el método del círculo (`docs/plan-torneos-saas.md` §5.2): todos
 * contra todos, una fecha por vuelta del círculo. Con número impar, se suma
 * un lugar vacío y el equipo que cae con él descansa esa fecha.
 */

export interface PartidoLiga<T> {
  local: T;
  visitante: T;
}

export interface FechaLiga<T> {
  /** 1, 2, 3… */
  numero: number;
  partidos: PartidoLiga<T>[];
  /** El equipo que no juega esta fecha (solo con número impar). */
  descansa: T | null;
}

export function generarLiga<T>(equipos: readonly T[], idaVuelta = false): FechaLiga<T>[] {
  if (equipos.length < 2) return [];
  const lugares: (T | null)[] = [...equipos];
  if (lugares.length % 2) lugares.push(null);
  const n = lugares.length;
  const ida: FechaLiga<T>[] = [];

  for (let r = 0; r < n - 1; r++) {
    const partidos: PartidoLiga<T>[] = [];
    let descansa: T | null = null;
    for (let i = 0; i < n / 2; i++) {
      const a = lugares[i];
      const b = lugares[n - 1 - i];
      if (a === null || b === null) {
        descansa = a ?? b;
        continue;
      }
      // Alterna la localía para que nadie sea local en todas las fechas.
      const invertir = i === 0 ? r % 2 === 1 : i % 2 === 1;
      partidos.push(invertir ? { local: b, visitante: a } : { local: a, visitante: b });
    }
    ida.push({ numero: r + 1, partidos, descansa });
    // Gira todos menos el primero.
    lugares.splice(1, 0, lugares.pop() as T | null);
  }

  if (!idaVuelta) return ida;
  const vuelta = ida.map((f, i) => ({
    numero: ida.length + i + 1,
    partidos: f.partidos.map((p) => ({ local: p.visitante, visitante: p.local })),
    descansa: f.descansa,
  }));
  return [...ida, ...vuelta];
}

/** Fechas que necesita una liga de `n` equipos. */
export function fechasDeLiga(n: number, idaVuelta = false): number {
  if (n < 2) return 0;
  return (n % 2 ? n : n - 1) * (idaVuelta ? 2 : 1);
}

/** Partidos de una liga de `n` equipos. */
export function partidosDeLiga(n: number, idaVuelta = false): number {
  return ((n * (n - 1)) / 2) * (idaVuelta ? 2 : 1);
}
