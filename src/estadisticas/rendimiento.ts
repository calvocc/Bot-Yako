import { rankingAjustado, type JugadaRanking } from './analitica';
import type { Jugador } from '../jugadores/jugadores.service';
import { marcadorDe, type Partido } from '../partidos/partido.mapper';
import type { RendimientoPartido } from '../resumen/resumen.service';

/** Los conteos por jugada que se suman partido a partido (salen de `NotaJugador`). */
const CAMPOS_SUMABLES = [
  'goles',
  'golesPenal',
  'golesTiroLibre',
  'asistencias',
  'amarillas',
  'rojas',
  'autogoles',
  'atajadas',
  'penalesAtajados',
  'recuperaciones',
  'rechazos',
  'bloqueos',
  'salidasCentro',
  'regates',
  'tirosAlArco',
  'tirosAfuera',
  'pases',
  'faltasRecibidas',
  'faltasCometidas',
] as const;

export type CampoSumable = (typeof CAMPOS_SUMABLES)[number];

/**
 * Un renglón del listado de rendimiento de `/stats`: lo que el jugador hizo
 * en los partidos cerrados del ámbito (temporada, campeonato o partido),
 * más su promedio, minutos y puntos.
 */
export interface FilaRendimiento extends Record<CampoSumable, number> {
  jugadorId: string;
  nombre: string;
  dorsal: number | null;
  esArquero: boolean;
  /** Media de la nota (0–10) por partido; `null` si todavía no jugó ninguno. */
  promedio: number | null;
  partidos: number;
  /** Suma de puntos brutos (MVP): desempata mejor que la nota acotada. */
  puntos: number;
  /** Minutos jugados, solo de los partidos con reloj (`partidosConReloj`). */
  minutos: number;
  partidosConReloj: number;
  /** Solo para quien atajó algún partido; `null` en el resto. */
  golesRecibidos: number | null;
  partidosAtajados: number;
}

/**
 * Junta el rendimiento partido por partido en el del ámbito.
 *
 * Todo sale de los mismos partidos (los cerrados del ámbito, con la nota
 * del resumen): goles, tarjetas, minutos y promedio no pueden contar
 * partidos distintos —un partido en curso no suma goles que el promedio no
 * ve—. Puro y sin base de datos.
 *
 * El listado trae a toda la plantilla activa y, además, a quien ya no está
 * en ella pero jugó en el ámbito: nadie que sumó queda afuera.
 */
export function rendimientoDelAmbito(
  plantilla: readonly Jugador[],
  partidos: readonly RendimientoPartido[],
): FilaRendimiento[] {
  const filas = new Map<string, FilaRendimiento & { sumaNotas: number }>();
  const porId = new Map(plantilla.map((j) => [j.id, j]));

  const asegurar = (jugador: { jugadorId: string; nombre: string; dorsal: number | null }) => {
    const existente = filas.get(jugador.jugadorId);

    if (existente) return existente;

    const ceros = Object.fromEntries(CAMPOS_SUMABLES.map((campo) => [campo, 0])) as Record<
      CampoSumable,
      number
    >;
    const nueva = {
      ...jugador,
      ...ceros,
      esArquero: porId.get(jugador.jugadorId)?.posicion === 'arquero',
      promedio: null,
      partidos: 0,
      puntos: 0,
      minutos: 0,
      partidosConReloj: 0,
      golesRecibidos: null,
      partidosAtajados: 0,
      sumaNotas: 0,
    };

    filas.set(jugador.jugadorId, nueva);

    return nueva;
  };

  for (const jugador of plantilla) {
    if (jugador.activo) {
      asegurar({ jugadorId: jugador.id, nombre: jugador.nombre, dorsal: jugador.dorsal ?? null });
    }
  }

  for (const partido of partidos) {
    for (const nota of partido.notas) {
      const fila = asegurar(nota);

      fila.sumaNotas += nota.nota;
      fila.partidos += 1;
      fila.puntos += nota.puntosBrutos;

      for (const campo of CAMPOS_SUMABLES) fila[campo] += nota[campo];

      // Con reloj, quien tuvo nota sin estar en cancha (un evento suelto)
      // suma 0 minutos en ese partido, no un partido "sin reloj".
      if (partido.minutoFinal > 0) {
        fila.minutos += partido.minutos.get(nota.jugadorId) ?? 0;
        fila.partidosConReloj += 1;
      }
    }

    for (const [jugadorId, goles] of partido.golesRecibidos) {
      const fila = filas.get(jugadorId);

      if (!fila) continue;

      fila.golesRecibidos = (fila.golesRecibidos ?? 0) + goles;
      fila.partidosAtajados += 1;
    }
  }

  return [...filas.values()].map(({ sumaNotas, ...fila }) => ({
    ...fila,
    promedio: fila.partidos > 0 ? sumaNotas / fila.partidos : null,
  }));
}

/** Resultados y goles del equipo en un conjunto de partidos cerrados. */
export interface ResultadosEquipo {
  partidos: number;
  ganados: number;
  empatados: number;
  perdidos: number;
  golesFavor: number;
  golesContra: number;
}

/** Desde los marcadores (el confirmado al cerrar, si lo hay): no hace falta ninguna vista. */
export function resultadosDe(partidos: readonly Partido[]): ResultadosEquipo {
  const resultado: ResultadosEquipo = {
    partidos: partidos.length,
    ganados: 0,
    empatados: 0,
    perdidos: 0,
    golesFavor: 0,
    golesContra: 0,
  };

  for (const partido of partidos) {
    const { propio, rival } = marcadorDe(partido);

    resultado.golesFavor += propio;
    resultado.golesContra += rival;

    if (propio > rival) resultado.ganados += 1;
    else if (propio === rival) resultado.empatados += 1;
    else resultado.perdidos += 1;
  }

  return resultado;
}

/** Suma de un campo entre todas las filas: los totales del equipo (aportes, portería, disciplina). */
export function totalDe(filas: readonly FilaRendimiento[], campo: CampoSumable): number {
  return filas.reduce((suma, fila) => suma + fila[campo], 0);
}

/**
 * El MVP de un conjunto de partidos: más puntos brutos, y si empatan, más
 * aportes de gol. Sin puntaje positivo no hay a quién destacar.
 */
export function mvpDe(filas: readonly FilaRendimiento[]): FilaRendimiento | null {
  return (
    [...filas]
      .filter((fila) => fila.puntos > 0)
      .sort(
        (a, b) =>
          b.puntos - a.puntos ||
          b.goles + b.asistencias - (a.goles + a.asistencias) ||
          desempate(a, b),
      )[0] ?? null
  );
}

/** Una jugada de "🎯 Por jugada": cómo se rotula y qué número la mide. */
export interface Jugada {
  id: string;
  /** Rótulo del botón y del ranking ("⚽ Goles"). */
  rotulo: string;
  valor: (fila: FilaRendimiento) => number;
  /**
   * Si está, el ranking no es por total: es el ajustado por minutos jugados
   * o por tiros (`rankingAjustado`), así quien jugó poco no queda arriba por
   * una racha corta. Las jugadas raras o negativas (tarjetas, autogoles,
   * atajadas…) siguen por total.
   */
  ajustada?: JugadaRanking;
}

/**
 * Una por cada evento del panel (`EVENTOS`) más las combinadas (aportes,
 * tiros) y los goles recibidos de los arqueros. "Cambio" no está: no es una
 * jugada del jugador, y lo que dice (cuánto jugó) ya está en ⏱️ Minutos.
 */
export const JUGADAS: readonly Jugada[] = [
  // En el mismo orden por pares que el panel de carga en vivo (`EVENTOS`),
  // para encontrar cada jugada en el mismo lugar; después, las que no son un
  // evento del panel.
  { id: 'goles', rotulo: '⚽ Goles', valor: (f) => f.goles, ajustada: 'goles' },
  {
    id: 'asistencias',
    rotulo: '🅰️ Asistencias',
    valor: (f) => f.asistencias,
    ajustada: 'asistencias',
  },
  {
    id: 'recuperaciones',
    rotulo: '🛡️ Recuperaciones',
    valor: (f) => f.recuperaciones,
    ajustada: 'recuperaciones',
  },
  { id: 'rechazos', rotulo: '🧹 Rechazos', valor: (f) => f.rechazos, ajustada: 'rechazos' },
  { id: 'bloqueos', rotulo: '🧱 Bloqueos', valor: (f) => f.bloqueos, ajustada: 'bloqueos' },
  { id: 'salidas', rotulo: '🧤 Salidas / Centro', valor: (f) => f.salidasCentro },
  { id: 'regates', rotulo: '🤹 Regates', valor: (f) => f.regates, ajustada: 'regates' },
  { id: 'pases', rotulo: '👟 Pases', valor: (f) => f.pases, ajustada: 'pases' },
  {
    id: 'tirosarco',
    rotulo: '🎯 Tiros al arco',
    valor: (f) => f.tirosAlArco,
    ajustada: 'tiros_al_arco',
  },
  { id: 'tirosafuera', rotulo: '🎯 Tiros afuera', valor: (f) => f.tirosAfuera },
  { id: 'atajadas', rotulo: '🧤 Atajadas', valor: (f) => f.atajadas },
  { id: 'penales', rotulo: '🥅 Penales atajados', valor: (f) => f.penalesAtajados },
  {
    id: 'faltasrecibidas',
    rotulo: '🤕 Faltas recibidas',
    valor: (f) => f.faltasRecibidas,
    ajustada: 'faltas_recibidas',
  },
  { id: 'faltascometidas', rotulo: '🚫 Faltas cometidas', valor: (f) => f.faltasCometidas },
  { id: 'amarillas', rotulo: '🟨 Amarillas', valor: (f) => f.amarillas },
  { id: 'rojas', rotulo: '🟥 Rojas', valor: (f) => f.rojas },
  // "Cambio" no tiene jugada: en su lugar, junto a Autogoles, los goles
  // recibidos de los arqueros.
  { id: 'autogoles', rotulo: '🙃 Autogoles', valor: (f) => f.autogoles },
  { id: 'golesrecibidos', rotulo: '📉 Goles recibidos', valor: (f) => f.golesRecibidos ?? 0 },
  { id: 'golespenal', rotulo: '⚽ Goles de penal', valor: (f) => f.golesPenal },
  { id: 'golestirolibre', rotulo: '⚽ Goles tiro libre', valor: (f) => f.golesTiroLibre },
  {
    id: 'aportes',
    rotulo: '🔥 Aportes de gol',
    valor: (f) => f.goles + f.asistencias,
    ajustada: 'aportes_de_gol',
  },
  {
    id: 'tiros',
    rotulo: '🎯 Tiros',
    valor: (f) => f.tirosAlArco + f.tirosAfuera,
    ajustada: 'tiros',
  },
  // "El más certero": porcentajes sobre los tiros, siempre ajustados.
  {
    id: 'precision',
    rotulo: '🎯 Precisión',
    valor: (f) => f.tirosAlArco,
    ajustada: 'precision',
  },
  { id: 'definicion', rotulo: '🎯 Definición', valor: (f) => f.goles, ajustada: 'definicion' },
];

/** Ranking de una jugada: solo quien tiene al menos una, de mayor a menor. */
export function rankingDe(
  filas: readonly FilaRendimiento[],
  jugada: Jugada,
): { fila: FilaRendimiento; valor: number }[] {
  return filas
    .map((fila) => ({ fila, valor: jugada.valor(fila) }))
    .filter(({ valor }) => valor > 0)
    .sort((a, b) => b.valor - a.valor || desempate(a.fila, b.fila));
}

/** Un renglón del ranking ajustado, con nombre para mostrar. */
export interface PuestoAjustado {
  nombre: string;
  dorsal: number | null;
  /** La cifra ajustada (ordena) o, en `pocaMuestra`, la cruda. */
  valor: number;
  /** Lo que hizo: goles, aciertos… */
  conteo: number;
  /** Minutos, partidos o tiros. */
  muestra: number;
}

export interface RankingDeJugada {
  medida: 'cada60' | 'porPartido' | 'porcentaje';
  promedioEquipo: number;
  peso: number;
  minimo: number;
  filas: PuestoAjustado[];
  pocaMuestra: PuestoAjustado[];
}

/**
 * "🎯 Por jugada" con el ranking ajustado (`rankingAjustado`): quien no
 * tiene ninguna de la jugada no aparece, aunque cuenta para el promedio.
 */
export function rankingAjustadoDe(
  datos: { porPartido: readonly RendimientoPartido[]; filas: readonly FilaRendimiento[] },
  jugada: JugadaRanking,
): RankingDeJugada {
  const ranking = rankingAjustado(datos.porPartido, jugada);
  const porId = new Map(datos.filas.map((f) => [f.jugadorId, f]));
  const conNombre = (p: (typeof ranking.puestos)[number], valor: number): PuestoAjustado => ({
    nombre: porId.get(p.jugadorId)?.nombre ?? '—',
    dorsal: porId.get(p.jugadorId)?.dorsal ?? null,
    valor,
    conteo: p.conteo,
    muestra: p.muestra,
  });

  return {
    medida: ranking.medida,
    promedioEquipo: ranking.promedioEquipo,
    peso: ranking.peso,
    minimo: ranking.minimo,
    filas: ranking.puestos.filter((p) => p.conteo > 0).map((p) => conNombre(p, p.ajustada)),
    pocaMuestra: ranking.pocaMuestra.filter((p) => p.conteo > 0).map((p) => conNombre(p, p.cruda)),
  };
}

export interface Destacados {
  goleador: FilaRendimiento | null;
  mejorPromedio: FilaRendimiento | null;
  peorPromedio: FilaRendimiento | null;
  masAmonestado: FilaRendimiento | null;
  arqueros: FilaRendimiento[];
}

/**
 * Los destacados de la temporada. Empates: menor dorsal (sin dorsal al
 * final) y después nombre, como el goleador de `/tabla`. El peor promedio
 * solo se informa si hay al menos dos jugadores con nota —con uno solo
 * sería la misma persona que el mejor—, y el más amonestado solo si alguien
 * vio tarjeta.
 */
export function destacados(filas: readonly FilaRendimiento[]): Destacados {
  const conNota = filas.filter((f) => f.promedio !== null);
  const porPromedio = [...conNota].sort(
    (a, b) => (b.promedio ?? 0) - (a.promedio ?? 0) || desempate(a, b),
  );

  const goleador =
    [...filas].filter((f) => f.goles > 0).sort((a, b) => b.goles - a.goles || desempate(a, b))[0] ??
    null;

  const masAmonestado =
    [...filas]
      .filter((f) => f.amarillas + f.rojas > 0)
      .sort(
        (a, b) =>
          b.amarillas + b.rojas - (a.amarillas + a.rojas) || b.rojas - a.rojas || desempate(a, b),
      )[0] ?? null;

  const arqueros = filas
    .filter((f) => f.golesRecibidos !== null)
    .sort((a, b) => b.partidosAtajados - a.partidosAtajados || desempate(a, b));

  return {
    goleador,
    mejorPromedio: porPromedio[0] ?? null,
    peorPromedio: porPromedio.length >= 2 ? porPromedio[porPromedio.length - 1] : null,
    masAmonestado,
    arqueros,
  };
}

/** Listado: de mayor a menor promedio; quienes no tienen nota, al final. */
export function ordenarPorPromedio(filas: readonly FilaRendimiento[]): FilaRendimiento[] {
  return [...filas].sort((a, b) => {
    if (a.promedio === null) return b.promedio === null ? desempate(a, b) : 1;
    if (b.promedio === null) return -1;

    return b.promedio - a.promedio || desempate(a, b);
  });
}

function desempate(a: FilaRendimiento, b: FilaRendimiento): number {
  if (a.dorsal !== b.dorsal) {
    if (a.dorsal === null) return 1;
    if (b.dorsal === null) return -1;

    return a.dorsal - b.dorsal;
  }

  return a.nombre.localeCompare(b.nombre, 'es');
}

/** Historial contra un rival en los partidos del ámbito. */
export interface ResumenRival extends ResultadosEquipo {
  /** Como se escribió en el partido más reciente contra ese rival. */
  nombre: string;
  /** Sus partidos, del más reciente al más viejo. */
  lista: Partido[];
}

/**
 * Un renglón por rival. "Tigres" y "tigres " son el mismo: se agrupa por el
 * nombre sin espacios de más y en minúsculas, y se muestra como se escribió
 * la última vez. De más partidos jugados a menos; empate, por nombre.
 */
export function rivalesDe(partidos: readonly Partido[]): ResumenRival[] {
  const porClave = new Map<string, Partido[]>();
  const recientes = [...partidos].sort((a, b) => b.fecha.localeCompare(a.fecha));

  for (const partido of recientes) {
    const clave = partido.rival.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es');
    const grupo = porClave.get(clave) ?? [];

    grupo.push(partido);
    porClave.set(clave, grupo);
  }

  return [...porClave.values()]
    .map((lista) => ({ ...resultadosDe(lista), nombre: lista[0].rival.trim(), lista }))
    .sort((a, b) => b.partidos - a.partidos || a.nombre.localeCompare(b.nombre, 'es'));
}

/** Los minutos que se pudieron jugar en el ámbito: solo cuentan partidos con reloj. */
export function minutosPosibles(partidos: readonly RendimientoPartido[]): {
  minutos: number;
  conReloj: number;
  sinReloj: number;
} {
  const conReloj = partidos.filter((p) => p.minutoFinal > 0);

  return {
    minutos: conReloj.reduce((suma, p) => suma + p.minutoFinal, 0),
    conReloj: conReloj.length,
    sinReloj: partidos.length - conReloj.length,
  };
}

/** Ranking de minutos: solo quien jugó al menos uno, con su % de los posibles. */
export function rankingMinutos(
  filas: readonly FilaRendimiento[],
  posibles: number,
): { fila: FilaRendimiento; porcentaje: number }[] {
  return filas
    .filter((fila) => fila.minutos > 0)
    .sort((a, b) => b.minutos - a.minutos || desempate(a, b))
    .map((fila) => ({
      fila,
      porcentaje: posibles > 0 ? Math.round((fila.minutos / posibles) * 100) : 0,
    }));
}
