/**
 * Sorteo reproducible: la misma semilla da el mismo orden, así "Sortear de
 * nuevo" solo cambia la semilla guardada y el esquema se puede volver a
 * dibujar igual.
 */
function generador(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Baraja una copia (Fisher-Yates) con la semilla dada. */
export function sortear<T>(equipos: readonly T[], semilla: number): T[] {
  const azar = generador(semilla);
  const copia = [...equipos];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(azar() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}
