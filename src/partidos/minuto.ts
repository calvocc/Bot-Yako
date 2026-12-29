/**
 * Cálculo del minuto de partido sobre duraciones reales (C4).
 *
 * El documento original calculaba el minuto sumando la duración *configurada*
 * de los tiempos anteriores. Un primer tiempo con 6 minutos de adición dejaba
 * todo el segundo tiempo corrido: un gol al 5' del segundo tiempo se guardaba
 * como min 30 cuando en realidad iba 36. Por eso `partido_tiempos` registra
 * cuándo arrancó y cuándo terminó cada tiempo de verdad.
 */

export interface TiempoJugado {
  numero: number;
  iniciadoEn: Date;
  finalizadoEn: Date | null;
}

export interface Minuto {
  /** Minuto acumulado real del partido. Es el que se guarda en el evento. */
  minuto: number;
  /**
   * Minutos que el tiempo en curso lleva por encima de lo configurado. Solo
   * afecta cómo se muestra; el minuto guardado no cambia.
   */
  adicion: number;
  /**
   * Base "al estilo futbolístico" para mostrar junto a `adicion` (25+3, no
   * 28). Cada tiempo ya cerrado cuenta por su duración *configurada*, no la
   * real: si el tiempo anterior se pasó de la hora, ese exceso no tiene que
   * arrastrarse al minuto que se muestra del tiempo siguiente.
   */
  baseMostrada: number;
}

const MS_POR_MINUTO = 60_000;

export interface FormatoTiempos {
  minutosPorTiempo: number;
}

/**
 * Suma lo que duraron los tiempos ya cerrados más lo que lleva el actual.
 *
 * Un tiempo abierto que no sea el último de la lista se considera cerrado en
 * el arranque del siguiente: es lo que pasa si el bot se cae entre el fin de
 * un tiempo y el inicio del otro, y contar ese hueco falsearía el minuto.
 */
export function calcularMinuto(
  tiempos: readonly TiempoJugado[],
  formato: FormatoTiempos,
  ahora: Date = new Date(),
): Minuto {
  const ordenados = [...tiempos].sort((a, b) => a.numero - b.numero);

  let acumuladoMs = 0;
  let enCursoMs = 0;
  // Nominal: cada tiempo ya cerrado aporta lo que duraba en el papel, no lo
  // que de verdad duró. Es la base que se muestra; `acumuladoMs` sigue
  // siendo el real, que es el que se guarda en el evento.
  let baseNominalMin = 0;

  for (const [indice, tiempo] of ordenados.entries()) {
    const siguiente = ordenados[indice + 1];
    const fin = tiempo.finalizadoEn ?? siguiente?.iniciadoEn ?? null;

    if (fin) {
      acumuladoMs += Math.max(0, fin.getTime() - tiempo.iniciadoEn.getTime());
      baseNominalMin += formato.minutosPorTiempo;
      continue;
    }

    enCursoMs = Math.max(0, ahora.getTime() - tiempo.iniciadoEn.getTime());
  }

  const enCursoMin = Math.floor(enCursoMs / MS_POR_MINUTO);
  const adicion = Math.max(0, enCursoMin - formato.minutosPorTiempo);

  return {
    minuto: Math.floor(acumuladoMs / MS_POR_MINUTO) + enCursoMin,
    adicion,
    baseMostrada: baseNominalMin + Math.min(enCursoMin, formato.minutosPorTiempo),
  };
}

/**
 * El tiempo y el minuto de algo que pasó en `momento`, que puede ser antes: un
 * celular sin señal manda el evento después. Si en ese momento no se jugaba, va
 * al final del tiempo anterior; nunca antes de que empezara el primero.
 */
export function contextoEn(
  tiempos: readonly TiempoJugado[],
  formato: FormatoTiempos,
  momento: Date,
): { tiempo: number; minuto: Minuto } | null {
  const ordenados = [...tiempos].sort((a, b) => a.numero - b.numero);
  const empezados = ordenados.filter((t) => t.iniciadoEn <= momento);
  const jugados = empezados.length > 0 ? empezados : ordenados.slice(0, 1);
  const actual = jugados.at(-1);
  if (!actual) return null;
  const termino = actual.finalizadoEn !== null && actual.finalizadoEn <= momento;

  return {
    tiempo: actual.numero,
    minuto: calcularMinuto(
      [...jugados.slice(0, -1), { ...actual, finalizadoEn: termino ? actual.finalizadoEn : null }],
      formato,
      momento,
    ),
  };
}

/**
 * Rótulo futbolístico del minuto: `25+3` cuando el tiempo se pasó de lo
 * configurado.
 *
 * Solo cambia el texto. El evento guarda el minuto corrido —28 en ese
 * ejemplo—, porque una estadística que miente para verse bien no sirve.
 */
export function describirMinuto({ adicion, baseMostrada }: Minuto): string {
  return adicion > 0 ? `${baseMostrada}+${adicion}` : String(baseMostrada);
}
