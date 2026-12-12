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

/** Precisión y definición de tiro; `null` sin tiros. El gol cuenta como tiro al arco. */
export function calidadDeTiro(
  fila: Pick<FilaRendimiento, 'goles' | 'tirosAlArco' | 'tirosAfuera'>,
): {
  tiros: number;
  precision: number | null;
  definicion: number | null;
} {
  // Un gol es un tiro que entró: si no se cargó también como "tiro al arco",
  // se suma para que la precisión no quede por debajo de la definición.
  const alArco = Math.max(fila.tirosAlArco, fila.goles);
  const tiros = alArco + fila.tirosAfuera;

  if (tiros === 0) return { tiros: 0, precision: null, definicion: null };

  return {
    tiros,
    precision: Math.round((alArco / tiros) * 100),
    definicion: Math.round((fila.goles / tiros) * 100),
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
