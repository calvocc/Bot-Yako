import { derivarEnCancha } from '../partidos/alineacion';
import type { RendimientoPartido } from '../resumen/resumen.service';
import type { CampoSumable, FilaRendimiento } from './rendimiento';

/**
 * Análisis que van más allá de sumar: cifras por minuto jugado, en qué
 * minutos pasan los goles, qué pasa con el equipo con cada jugador en
 * cancha (+/-) y qué tan confiable es lo que se registró.
 *
 * Todo puro y sin base de datos. Son las cuentas que después explica la IA
 * (`src/ia`): la IA nunca calcula, solo lee estos resultados. Por eso cada
 * resultado dice también cuánta muestra tiene detrás (`Confianza`).
 */

export type Confianza = 'alta' | 'media' | 'baja';

/** Por debajo de esto, una cifra por 60' engaña (1 gol en 10' son "6 por 60'"). */
export const MINUTOS_MINIMOS_POR_SESENTA = 120;

/** Cuánta muestra hace falta para cada nivel; `n` es lo que se cuenta (partidos, minutos…). */
export function confianzaPorMuestra(n: number, umbral: { media: number; alta: number }): Confianza {
  if (n >= umbral.alta) return 'alta';

  if (n >= umbral.media) return 'media';

  return 'baja';
}

/** `valor` cada 60 minutos, con un decimal; `null` si hay muy pocos minutos para que diga algo. */
export function porSesenta(
  valor: number,
  minutos: number,
  minimo = MINUTOS_MINIMOS_POR_SESENTA,
): number | null {
  if (minutos <= 0 || minutos < minimo) return null;

  return Math.round(((valor * 60) / minutos) * 10) / 10;
}

/** Las cifras de un jugador cada 60', solo si tiene minutos con reloj suficientes. */
export interface CifrasPorSesenta {
  minutos: number;
  goles: number | null;
  tiros: number | null;
  aportesDeGol: number | null;
  recuperaciones: number | null;
  rechazos: number | null;
  faltasCometidas: number | null;
  confianza: Confianza;
}

/**
 * Las cifras por 60' salen de `FilaRendimiento`, cuyos `minutos` son solo
 * de los partidos con reloj; los conteos, en cambio, son de todos los
 * partidos. Para no mezclar, se usa `porPartido` y se suma solo lo que pasó
 * en los partidos con reloj.
 */
export function cifrasPorSesenta(
  porPartido: readonly RendimientoPartido[],
  jugadorId: string,
): CifrasPorSesenta {
  let minutos = 0;
  const suma: Partial<Record<CampoSumable, number>> = {};

  for (const partido of porPartido) {
    const jugados = partido.minutos.get(jugadorId);

    if (partido.minutoFinal <= 0 || !jugados) continue;

    minutos += jugados;

    const nota = partido.notas.find((n) => n.jugadorId === jugadorId);

    if (!nota) continue;

    for (const campo of [
      'goles',
      'tirosAlArco',
      'tirosAfuera',
      'asistencias',
      'recuperaciones',
      'rechazos',
      'faltasCometidas',
    ] as const) {
      suma[campo] = (suma[campo] ?? 0) + nota[campo];
    }
  }

  const de = (campo: CampoSumable): number => suma[campo] ?? 0;

  return {
    minutos,
    goles: porSesenta(de('goles'), minutos),
    tiros: porSesenta(de('tirosAlArco') + de('tirosAfuera'), minutos),
    aportesDeGol: porSesenta(de('goles') + de('asistencias'), minutos),
    recuperaciones: porSesenta(de('recuperaciones'), minutos),
    rechazos: porSesenta(de('rechazos'), minutos),
    faltasCometidas: porSesenta(de('faltasCometidas'), minutos),
    confianza: confianzaPorMuestra(minutos, { media: MINUTOS_MINIMOS_POR_SESENTA, alta: 300 }),
  };
}

/**
 * Total unificado de tiros: estrictamente tiros al arco + tiros afuera.
 * Se comparte entre analítica, rankings y PDFs para evitar descuadres entre
 * los distintos indicadores del mismo jugador.
 */
export function tirosTotales(fila: Pick<FilaRendimiento, 'tirosAlArco' | 'tirosAfuera'>): number {
  return fila.tirosAlArco + fila.tirosAfuera;
}

/**
 * Precisión y definición de tiro; `null` sin tiros o cuando hay goles sin
 * tiros al arco registrados (o más goles que tiros), para no reportar
 * porcentajes engañosos (`0%` precisión / `100%` definición) a la IA.
 */
export function calidadDeTiro(
  fila: Pick<FilaRendimiento, 'goles' | 'tirosAlArco' | 'tirosAfuera'>,
): {
  tiros: number;
  precision: number | null;
  definicion: number | null;
} {
  const alArco = fila.tirosAlArco;
  const tiros = tirosTotales(fila);

  if (tiros === 0) return { tiros: 0, precision: null, definicion: null };

  const sinTirosAlArcoConGoles = alArco === 0 && fila.goles > 0;

  return {
    tiros,
    precision: sinTirosAlArcoConGoles ? null : Math.round((alArco / tiros) * 100),
    definicion:
      sinTirosAlArcoConGoles || tiros < fila.goles ? null : Math.round((fila.goles / tiros) * 100),
  };
}

/** Goles a favor y en contra entre los minutos `desde + 1` y `hasta` (el minuto 0 cae en el primero). */
export interface TramoGoles {
  desde: number;
  hasta: number;
  aFavor: number;
  enContra: number;
}

export interface GolesPorTramo {
  tramos: TramoGoles[];
  porTiempo: { tiempo: number; aFavor: number; enContra: number }[];
  /** Goles sin minuto (partidos sin reloj): se cuentan, pero no se ubican. */
  sinMinuto: { aFavor: number; enContra: number };
  /** Goles en contra dentro de los 3' siguientes a uno a favor. */
  recibidosTrasAnotar: number;
  partidosConReloj: number;
  confianza: Confianza;
}

/** Ventana después de un gol propio en la que un gol en contra cuenta como "desconcentración". */
const MINUTOS_TRAS_ANOTAR = 3;

export function golesPorTramo(
  porPartido: readonly RendimientoPartido[],
  ancho = 10,
): GolesPorTramo {
  const tramos = new Map<number, TramoGoles>();
  const porTiempo = new Map<number, { tiempo: number; aFavor: number; enContra: number }>();
  const sinMinuto = { aFavor: 0, enContra: 0 };
  let recibidosTrasAnotar = 0;
  let partidosConReloj = 0;

  for (const partido of porPartido) {
    const goles = partido.cronologia?.goles ?? [];

    if (goles.some((g) => g.minuto !== null)) partidosConReloj += 1;

    for (const gol of goles) {
      const lado = gol.aFavor ? 'aFavor' : 'enContra';

      if (gol.tiempo !== null) {
        const t = porTiempo.get(gol.tiempo) ?? { tiempo: gol.tiempo, aFavor: 0, enContra: 0 };

        t[lado] += 1;
        porTiempo.set(gol.tiempo, t);
      }

      if (gol.minuto === null) {
        sinMinuto[lado] += 1;
        continue;
      }

      const desde = Math.floor(Math.max(0, gol.minuto - 1) / ancho) * ancho;
      const tramo = tramos.get(desde) ?? { desde, hasta: desde + ancho, aFavor: 0, enContra: 0 };

      tramo[lado] += 1;
      tramos.set(desde, tramo);

      if (
        !gol.aFavor &&
        goles.some(
          (otro) =>
            otro.aFavor &&
            otro.minuto !== null &&
            gol.minuto !== null &&
            gol.minuto >= otro.minuto &&
            gol.minuto - otro.minuto <= MINUTOS_TRAS_ANOTAR,
        )
      ) {
        recibidosTrasAnotar += 1;
      }
    }
  }

  return {
    tramos: [...tramos.values()].sort((a, b) => a.desde - b.desde),
    porTiempo: [...porTiempo.values()].sort((a, b) => a.tiempo - b.tiempo),
    sinMinuto,
    recibidosTrasAnotar,
    partidosConReloj,
    confianza: confianzaPorMuestra(partidosConReloj, { media: 4, alta: 8 }),
  };
}

/** Goles a favor y en contra con el jugador en cancha y sin él. */
export interface MasMenos {
  conEl: { minutos: number; aFavor: number; enContra: number };
  sinEl: { minutos: number; aFavor: number; enContra: number };
  /** Partidos con reloj en los que jugó: solo esos cuentan. */
  partidos: number;
  confianza: Confianza;
}

/**
 * Reconstruye quién estaba en cancha en el minuto de cada gol (titular +
 * cambios hasta ese minuto, mismo criterio que `golesRecibidosPorArquero`).
 * Solo cuentan los partidos con reloj en los que el jugador jugó; un gol sin
 * minuto no se puede ubicar y queda afuera.
 */
export function masMenos(porPartido: readonly RendimientoPartido[], jugadorId: string): MasMenos {
  const conEl = { minutos: 0, aFavor: 0, enContra: 0 };
  const sinEl = { minutos: 0, aFavor: 0, enContra: 0 };
  let partidos = 0;

  for (const partido of porPartido) {
    const jugados = partido.minutos.get(jugadorId) ?? 0;
    const cronologia = partido.cronologia;

    if (partido.minutoFinal <= 0 || jugados <= 0 || !cronologia) continue;

    partidos += 1;
    conEl.minutos += jugados;
    sinEl.minutos += Math.max(0, partido.minutoFinal - jugados);

    for (const gol of cronologia.goles) {
      if (gol.minuto === null) continue;

      const minuto = gol.minuto;
      const enCancha = derivarEnCancha(
        cronologia.titulares,
        cronologia.cambios.filter((c) => c.minuto !== null && c.minuto <= minuto),
      );
      const lado = enCancha.has(jugadorId) ? conEl : sinEl;

      if (gol.aFavor) lado.aFavor += 1;
      else lado.enContra += 1;
    }
  }

  return {
    conEl,
    sinEl,
    partidos,
    confianza: confianzaPorMuestra(partidos, { media: 4, alta: 8 }),
  };
}

/** Las jugadas que se registran en vivo y su campo en `NotaJugador`. */
const JUGADAS_REGISTRABLES = [
  ['tiros', ['tirosAlArco', 'tirosAfuera']],
  ['pases', ['pases']],
  ['regates', ['regates']],
  ['recuperaciones', ['recuperaciones']],
  ['rechazos', ['rechazos']],
  ['faltas', ['faltasCometidas', 'faltasRecibidas']],
  ['atajadas', ['atajadas']],
] as const satisfies readonly (readonly [string, readonly CampoSumable[]])[];

export type JugadaRegistrable = (typeof JUGADAS_REGISTRABLES)[number][0];

export interface CalidadJugada {
  jugada: JugadaRegistrable;
  total: number;
  /** En cuántos de los partidos del ámbito se cargó al menos una. */
  partidosConRegistro: number;
  /**
   * `sin_registro`: ninguna en todo el ámbito (seguramente no se anotan);
   * `irregular`: en menos de la mitad de los partidos; `ok` en el resto.
   */
  estado: 'ok' | 'irregular' | 'sin_registro';
}

/**
 * Qué tan completo es el registro de cada jugada. "0 regates" casi nunca
 * significa que nadie regateó: significa que nadie los anotó. La IA usa
 * esto para no sacar conclusiones de un dato que no se cargó.
 */
export function calidadRegistro(porPartido: readonly RendimientoPartido[]): CalidadJugada[] {
  const partidos = porPartido.length;

  return JUGADAS_REGISTRABLES.map(([jugada, campos]) => {
    let total = 0;
    let partidosConRegistro = 0;

    for (const partido of porPartido) {
      const enPartido = partido.notas.reduce(
        (suma, nota) => suma + campos.reduce((s, campo) => s + nota[campo], 0),
        0,
      );

      total += enPartido;

      if (enPartido > 0) partidosConRegistro += 1;
    }

    const estado: CalidadJugada['estado'] =
      total === 0 ? 'sin_registro' : partidosConRegistro * 2 < partidos ? 'irregular' : 'ok';

    return { jugada, total, partidosConRegistro, estado };
  });
}

// --- Rankings ajustados por muestra -----------------------------------------

/**
 * Jugadas que se pueden rankear. Las de cantidad se miden cada 60 minutos
 * (o por partido si el equipo nunca usó reloj); `precision` y `definicion`
 * son porcentajes sobre los tiros.
 */
export const JUGADAS_RANKING = [
  'goles',
  'asistencias',
  'aportes_de_gol',
  'tiros',
  'tiros_al_arco',
  'recuperaciones',
  'rechazos',
  'bloqueos',
  'regates',
  'pases',
  'faltas_recibidas',
  'precision',
  'definicion',
] as const;

export type JugadaRanking = (typeof JUGADAS_RANKING)[number];

/**
 * Cuánta "muestra imaginaria" con el promedio del equipo se le suma a cada
 * chico (ver `rankingAjustado`). Con menos muestra propia que esto, su
 * cifra queda más cerca del promedio que de la suya.
 */
export const PESO_MINUTOS = 120;
export const PESO_PARTIDOS = 2;
export const PESO_TIROS = 5;

type Medida = 'cada60' | 'porPartido' | 'porcentaje';

export interface PuestoRanking {
  jugadorId: string;
  /** Lo que hizo: goles, tiros al arco… (para el porcentaje, los aciertos). */
  conteo: number;
  /** Minutos con reloj, partidos o tiros, según la medida. */
  muestra: number;
  /**
   * El conteo en todos los partidos del ámbito. Con la medida cada 60 puede
   * ser mayor que `conteo`, que solo suma los partidos con reloj.
   */
  total: number;
  /** La cifra sin ajustar (cada 60, por partido o %). */
  cruda: number;
  /** La que ordena el ranking: promedio bayesiano con el del equipo. */
  ajustada: number;
  confianza: Confianza;
}

export interface RankingAjustado {
  jugada: JugadaRanking;
  medida: Medida;
  /** La cifra del equipo en la misma medida: hacia ahí se tira a quien tiene poca muestra. */
  promedioEquipo: number;
  /** La muestra imaginaria sumada (minutos, partidos o tiros). */
  peso: number;
  /**
   * Los calificados (con la muestra mínima: 120 minutos, 3 partidos o 5
   * tiros), ordenados por la cifra ajustada. Si nadie califica todavía,
   * todos, igual ordenados.
   */
  puestos: PuestoRanking[];
  /** Muestra mínima para calificar, en la unidad de la medida. */
  minimo: number;
  /** Los que no la alcanzan: no se rankean, pero se pueden mencionar con su cifra. */
  pocaMuestra: PuestoRanking[];
  /** Quienes no tienen muestra (sin minutos con reloj, sin partidos o sin tiros). */
  sinMuestra: string[];
  /** Partidos que la medida cada 60 deja afuera por no tener reloj (0 en las otras). */
  partidosSinReloj: number;
}

type NotaConteo = Pick<
  RendimientoPartido['notas'][number],
  | 'goles'
  | 'asistencias'
  | 'tirosAlArco'
  | 'tirosAfuera'
  | 'recuperaciones'
  | 'rechazos'
  | 'bloqueos'
  | 'regates'
  | 'pases'
  | 'faltasRecibidas'
>;

function conteoDe(
  jugada: Exclude<JugadaRanking, 'precision' | 'definicion'>,
  n: NotaConteo,
): number {
  switch (jugada) {
    case 'goles':
      return n.goles;
    case 'asistencias':
      return n.asistencias;
    case 'aportes_de_gol':
      return n.goles + n.asistencias;
    case 'tiros':
      return tirosTotales(n);
    case 'tiros_al_arco':
      return n.tirosAlArco;
    case 'recuperaciones':
      return n.recuperaciones;
    case 'rechazos':
      return n.rechazos;
    case 'bloqueos':
      return n.bloqueos;
    case 'regates':
      return n.regates;
    case 'pases':
      return n.pases;
    case 'faltas_recibidas':
      return n.faltasRecibidas;
  }
}

/** Promedio bayesiano: `(conteo + promedio × peso) / (muestra + peso)`. */
function bayesiano(conteo: number, muestra: number, tasaEquipo: number, peso: number): number {
  return (conteo + tasaEquipo * peso) / (muestra + peso);
}

const redondear = (valor: number) => Math.round(valor * 10) / 10;

/**
 * Un ranking que no premia la muestra chica. "1 gol en 10 minutos" son 6
 * cada 60, pero no dice casi nada; el promedio bayesiano (el de los
 * rankings de IMDb, o la "regresión a la media" de la analítica deportiva)
 * le suma a cada chico `peso` de muestra con el promedio del equipo:
 *
 *   ajustada = (conteo + promedioEquipo × peso) / (muestra + peso)
 *
 * Con poca muestra, la cifra queda cerca del promedio; con mucha, manda la
 * propia. Las cantidades van cada 60 minutos y solo cuentan los partidos
 * con reloj (los minutos y las jugadas salen de los mismos partidos); si el
 * equipo nunca usó reloj, por partido. Precisión y definición son
 * porcentajes sobre los tiros, de todos los partidos.
 *
 * Además, como en las tablas de tasas del deporte profesional, solo se
 * rankea a quien tiene la muestra mínima (`minimo`); el resto va aparte.
 */
export function rankingAjustado(
  porPartido: readonly RendimientoPartido[],
  jugada: JugadaRanking,
): RankingAjustado {
  const porJugador = new Map<string, { conteo: number; muestra: number; total: number }>();
  const sumar = (jugadorId: string, conteo: number, muestra: number, total = conteo) => {
    const actual = porJugador.get(jugadorId) ?? { conteo: 0, muestra: 0, total: 0 };

    actual.conteo += conteo;
    actual.muestra += muestra;
    actual.total += total;
    porJugador.set(jugadorId, actual);
  };
  const jugadores = new Set(porPartido.flatMap((p) => p.notas.map((n) => n.jugadorId)));

  let medida: Medida;
  let peso: number;

  if (jugada === 'precision' || jugada === 'definicion') {
    medida = 'porcentaje';
    peso = PESO_TIROS;

    for (const partido of porPartido) {
      for (const nota of partido.notas) {
        const alArco = nota.tirosAlArco;
        const tiros = tirosTotales(nota);

        sumar(nota.jugadorId, jugada === 'precision' ? alArco : nota.goles, tiros);
      }
    }
  } else if (porPartido.some((p) => p.minutoFinal > 0)) {
    medida = 'cada60';
    peso = PESO_MINUTOS;

    // Sin reloj no hay minutos para la tasa, pero lo que hizo igual va al total.
    for (const partido of porPartido) {
      const conReloj = partido.minutoFinal > 0;

      for (const nota of partido.notas) {
        const conteo = conteoDe(jugada, nota);

        sumar(
          nota.jugadorId,
          conReloj ? conteo : 0,
          conReloj ? (partido.minutos.get(nota.jugadorId) ?? 0) : 0,
          conteo,
        );
      }
    }
  } else {
    medida = 'porPartido';
    peso = PESO_PARTIDOS;

    for (const partido of porPartido) {
      for (const nota of partido.notas) sumar(nota.jugadorId, conteoDe(jugada, nota), 1);
    }
  }

  const conMuestra = [...porJugador].filter(([, d]) => d.muestra > 0);
  const totalConteo = conMuestra.reduce((s, [, d]) => s + d.conteo, 0);
  const totalMuestra = conMuestra.reduce((s, [, d]) => s + d.muestra, 0);
  const tasa = totalMuestra > 0 ? totalConteo / totalMuestra : 0;
  const escala = medida === 'cada60' ? 60 : medida === 'porcentaje' ? 100 : 1;
  const umbral =
    medida === 'cada60'
      ? { media: MINUTOS_MINIMOS_POR_SESENTA, alta: 300 }
      : medida === 'porcentaje'
        ? { media: PESO_TIROS, alta: 15 }
        : { media: 3, alta: 8 };

  const todos = conMuestra
    .map(([jugadorId, d]) => ({
      jugadorId,
      conteo: d.conteo,
      muestra: d.muestra,
      total: d.total,
      cruda: redondear((d.conteo / d.muestra) * escala),
      exacta: bayesiano(d.conteo, d.muestra, tasa, peso),
      confianza: confianzaPorMuestra(d.muestra, umbral),
    }))
    .sort((a, b) => b.exacta - a.exacta || b.muestra - a.muestra)
    .map(({ exacta, ...resto }) => ({ ...resto, ajustada: redondear(exacta * escala) }));
  // Como los "calificados" de las tablas de tasas: sin la muestra mínima,
  // ni el ajuste alcanza para que una racha corta encabece el ranking.
  const calificados = todos.filter((p) => p.muestra >= umbral.media);
  const hayCalificados = calificados.length > 0;

  return {
    jugada,
    medida,
    promedioEquipo: redondear(tasa * escala),
    peso,
    minimo: umbral.media,
    puestos: hayCalificados ? calificados : todos,
    pocaMuestra: hayCalificados ? todos.filter((p) => p.muestra < umbral.media) : [],
    sinMuestra: [...jugadores].filter((id) => !(porJugador.get(id)?.muestra ?? 0)),
    partidosSinReloj: medida === 'cada60' ? porPartido.filter((p) => p.minutoFinal <= 0).length : 0,
  };
}

export type JugadaContable = Exclude<JugadaRanking, 'precision' | 'definicion'>;

export interface PuestoPorTotal {
  /** 1, 2, 2, 4…: quien empata en total comparte el puesto. */
  puesto: number;
  jugadorId: string;
  /** Lo que hizo en todos los partidos del ámbito, con o sin reloj. */
  total: number;
  /** Partidos en los que estuvo en la planilla. */
  partidos: number;
  /** Minutos jugados en los partidos con reloj (la base del cada 60). */
  minutosConReloj: number;
  /** Ritmo cada 60 en los partidos con reloj, sin ajustar; null si no tiene minutos con reloj. */
  cada60: number | null;
  /** Comparte el total con otro del ranking. */
  empate: boolean;
}

/**
 * El ranking "de la tabla": quién tiene más goles, asistencias, tiros…
 * Ordena por el total en todos los partidos del ámbito (con o sin reloj);
 * si dos empatan, va primero el de mejor ritmo cada 60, pero comparten el
 * puesto. Solo entra quien tiene al menos uno.
 */
export function rankingPorTotal(
  porPartido: readonly RendimientoPartido[],
  jugada: JugadaContable,
): PuestoPorTotal[] {
  const porJugador = new Map<
    string,
    { total: number; partidos: number; conteoConReloj: number; minutosConReloj: number }
  >();

  for (const partido of porPartido) {
    const conReloj = partido.minutoFinal > 0;

    for (const nota of partido.notas) {
      const actual = porJugador.get(nota.jugadorId) ?? {
        total: 0,
        partidos: 0,
        conteoConReloj: 0,
        minutosConReloj: 0,
      };
      const conteo = conteoDe(jugada, nota);

      actual.total += conteo;
      actual.partidos += 1;
      if (conReloj) {
        actual.conteoConReloj += conteo;
        actual.minutosConReloj += partido.minutos.get(nota.jugadorId) ?? 0;
      }
      porJugador.set(nota.jugadorId, actual);
    }
  }

  const ordenados = [...porJugador]
    .filter(([, d]) => d.total > 0)
    .map(([jugadorId, d]) => ({
      jugadorId,
      total: d.total,
      partidos: d.partidos,
      minutosConReloj: d.minutosConReloj,
      cada60: d.minutosConReloj > 0 ? redondear((d.conteoConReloj / d.minutosConReloj) * 60) : null,
    }))
    .sort((a, b) => b.total - a.total || (b.cada60 ?? -1) - (a.cada60 ?? -1));

  return ordenados.map((p, i) => ({
    ...p,
    puesto: ordenados.findIndex((o) => o.total === p.total) + 1,
    empate: ordenados.some((o, j) => j !== i && o.total === p.total),
  }));
}

export type ResultadoFinal = 'ganado' | 'empatado' | 'perdido';

/** Cómo fue cambiando el marcador de un partido. */
export interface EvolucionPartido {
  partidoId: string;
  /** Quién hizo el primer gol; null si terminó 0-0. */
  primerGol: 'propio' | 'rival' | null;
  final: ResultadoFinal;
  /** Si en algún momento fue ganando o perdiendo. */
  estuvoGanando: boolean;
  estuvoPerdiendo: boolean;
}

export interface EvolucionMarcador {
  partidos: EvolucionPartido[];
  /** Con goles de los dos lados pero sin minuto: no se sabe en qué orden cayeron. */
  sinOrden: string[];
  /** Los goles cargados no suman el marcador final: la evolución no sería la real. */
  incompletos: string[];
}

/**
 * Quién marcó primero y cómo terminó cada partido, ordenando los goles por
 * tiempo y minuto. Si todos los goles son del mismo lado (o no hubo), el
 * orden no importa y el partido entra aunque no tenga reloj.
 */
export function evolucionMarcador(
  porPartido: readonly RendimientoPartido[],
  finales: ReadonlyMap<string, { propio: number; rival: number }>,
): EvolucionMarcador {
  const resultado: EvolucionMarcador = { partidos: [], sinOrden: [], incompletos: [] };

  for (const partido of porPartido) {
    const final = finales.get(partido.partidoId);

    if (!final) continue;

    const goles = partido.cronologia?.goles ?? [];
    const aFavor = goles.filter((g) => g.aFavor).length;

    if (aFavor !== final.propio || goles.length - aFavor !== final.rival) {
      resultado.incompletos.push(partido.partidoId);
      continue;
    }

    const deUnSoloLado = aFavor === 0 || aFavor === goles.length;

    if (!deUnSoloLado && goles.some((g) => g.minuto === null || g.tiempo === null)) {
      resultado.sinOrden.push(partido.partidoId);
      continue;
    }

    const ordenados = [...goles].sort(
      (a, b) => (a.tiempo ?? 0) - (b.tiempo ?? 0) || (a.minuto ?? 0) - (b.minuto ?? 0),
    );
    let diferencia = 0;
    let estuvoGanando = false;
    let estuvoPerdiendo = false;

    for (const gol of ordenados) {
      diferencia += gol.aFavor ? 1 : -1;
      estuvoGanando ||= diferencia > 0;
      estuvoPerdiendo ||= diferencia < 0;
    }

    resultado.partidos.push({
      partidoId: partido.partidoId,
      primerGol: ordenados.length === 0 ? null : ordenados[0].aFavor ? 'propio' : 'rival',
      final:
        final.propio > final.rival
          ? 'ganado'
          : final.propio === final.rival
            ? 'empatado'
            : 'perdido',
      estuvoGanando,
      estuvoPerdiendo,
    });
  }

  return resultado;
}
