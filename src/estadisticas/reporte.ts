import { cifrasPorSesenta, type CifrasPorSesenta } from './analitica';
import { competenciasDe, torneosDeJugador, type DatosAmbito, type TorneoJugador } from './ambito';
import { rendimientoDelAmbito, type FilaRendimiento } from './rendimiento';

/**
 * Los datos del reporte de un jugador ("🧠 Análisis" de la ficha): lo que
 * hizo en el ámbito y sus cifras cada 60' contra sí mismo en otro tramo de
 * la temporada. Todo se calcula acá; la IA solo lo redacta. Nunca se
 * compara a un chico con sus compañeros.
 */

/** El reporte se pide para la temporada o un campeonato, no para un partido suelto. */
export type AmbitoReporte =
  { tipo: 'temporada' } | { tipo: 'campeonato'; competenciaId: string | null };

export interface FilaCadaSesenta {
  jugada: string;
  antes: number;
  ahora: number;
  /** `ahora - antes`, con un decimal. */
  cambio: number;
}

/**
 * Antes contra ahora, cada 60'. En un campeonato, "antes" es el resto de
 * la temporada; en la temporada, la primera mitad de sus partidos contra
 * la segunda. Sin minutos suficientes de los dos lados no hay filas.
 */
export interface ComparacionCadaSesenta {
  anterior: string;
  actual: string;
  filas: FilaCadaSesenta[];
}

export interface HechosDelReporte {
  /** "Copa Verano" o "Temporada 2026". */
  ambito: string;
  partidosDelEquipo: number;
  fila: FilaRendimiento;
  /** Las del ámbito; `null` sin reloj suficiente. */
  cadaSesenta: CifrasPorSesenta;
  comparacion: ComparacionCadaSesenta;
  /** En la temporada, cómo le fue en cada campeonato (si jugó más de uno). */
  torneos: TorneoJugador[];
}

const JUGADAS_CADA_SESENTA = [
  ['Goles', 'goles'],
  ['Aportes de gol', 'aportesDeGol'],
  ['Tiros', 'tiros'],
  ['Recuperaciones', 'recuperaciones'],
  ['Rechazos', 'rechazos'],
] as const satisfies readonly (readonly [string, keyof CifrasPorSesenta])[];

/**
 * Los hechos del reporte a partir de los datos de toda la temporada (los
 * de `AmbitoService.datosDe(..., { tipo: 'temporada' })`). `null` si el
 * jugador no jugó en el ámbito.
 */
export function hechosDelReporte(
  temporada: Pick<DatosAmbito, 'partidos' | 'plantilla' | 'porPartido'>,
  ambito: AmbitoReporte,
  jugadorId: string,
  etiquetaTemporada: string,
): HechosDelReporte | null {
  const enAmbito =
    ambito.tipo === 'campeonato'
      ? temporada.partidos.filter((p) => p.competenciaId === ambito.competenciaId)
      : temporada.partidos;
  const ids = new Set(enAmbito.map((p) => p.id));
  const porPartido = temporada.porPartido.filter((p) => ids.has(p.partidoId));
  const fila = rendimientoDelAmbito(temporada.plantilla, porPartido).find(
    (f) => f.jugadorId === jugadorId,
  );

  if (!fila || fila.partidos === 0) return null;

  const nombreAmbito =
    ambito.tipo === 'campeonato'
      ? (competenciasDe(enAmbito)[0]?.nombre ?? 'Sin competencia')
      : etiquetaTemporada;

  return {
    ambito: nombreAmbito,
    partidosDelEquipo: enAmbito.length,
    fila,
    cadaSesenta: cifrasPorSesenta(porPartido, jugadorId),
    comparacion: compararCadaSesenta(temporada, ambito, jugadorId, nombreAmbito),
    torneos: ambito.tipo === 'temporada' ? torneosDeJugador(temporada, jugadorId) : [],
  };
}

function compararCadaSesenta(
  temporada: Pick<DatosAmbito, 'partidos' | 'porPartido'>,
  ambito: AmbitoReporte,
  jugadorId: string,
  nombreAmbito: string,
): ComparacionCadaSesenta {
  let anteriores;
  let actuales;
  let anterior: string;
  let actual: string;

  if (ambito.tipo === 'campeonato') {
    actuales = temporada.partidos.filter((p) => p.competenciaId === ambito.competenciaId);
    anteriores = temporada.partidos.filter((p) => p.competenciaId !== ambito.competenciaId);

    const otros = competenciasDe(anteriores);

    anterior = otros.length === 1 ? otros[0].nombre : 'Resto de la temporada';
    actual = nombreAmbito;
  } else {
    // Del más viejo al más reciente: la segunda mitad es lo último que jugó el equipo.
    const ordenados = [...temporada.partidos].sort((a, b) => a.fecha.localeCompare(b.fecha));
    const mitad = Math.floor(ordenados.length / 2);

    anteriores = ordenados.slice(0, mitad);
    actuales = ordenados.slice(mitad);
    anterior = '1ª mitad';
    actual = '2ª mitad';
  }

  const cifrasDe = (partidos: readonly { id: string }[]) => {
    const ids = new Set(partidos.map((p) => p.id));

    return cifrasPorSesenta(
      temporada.porPartido.filter((p) => ids.has(p.partidoId)),
      jugadorId,
    );
  };
  const antes = cifrasDe(anteriores);
  const ahora = cifrasDe(actuales);
  const filas: FilaCadaSesenta[] = [];

  for (const [jugada, campo] of JUGADAS_CADA_SESENTA) {
    const a = antes[campo];
    const b = ahora[campo];

    if (typeof a !== 'number' || typeof b !== 'number' || (a === 0 && b === 0)) continue;

    filas.push({ jugada, antes: a, ahora: b, cambio: Math.round((b - a) * 10) / 10 });
  }

  return { anterior, actual, filas };
}

/** "+0.9", "−0.4", "0.0": con el signo menos tipográfico, como el diseño. */
export function formatearCambio(cambio: number): string {
  if (cambio > 0) return `+${cambio.toFixed(1)}`;
  if (cambio < 0) return `−${Math.abs(cambio).toFixed(1)}`;

  return '0.0';
}
