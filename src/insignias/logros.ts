import { mesesPerfectos, ordenar, type EntrenamientoJugador, type PartidoJugado } from './puntos';

/** Insignias sueltas: se coleccionan una vez por temporada y no cambian el nivel. */
export const LOGROS = [
  'primer_gol',
  'hat_trick',
  'muro',
  'figura',
  'racha_10',
  'mes_perfecto',
  'juego_limpio',
  'debut_torneo',
  'campeon_copa',
  'familia_colaboradora_1',
  'familia_colaboradora_2',
  'familia_colaboradora_3',
] as const;
export type Logro = (typeof LOGROS)[number];

const NOMBRES: Record<Logro, string> = {
  primer_gol: 'Primer gol',
  hat_trick: 'Hat-trick',
  muro: 'Muro',
  figura: 'Figura del partido',
  racha_10: 'Racha de 10',
  mes_perfecto: 'Mes perfecto',
  juego_limpio: 'Juego limpio',
  debut_torneo: 'Debut en torneo',
  campeon_copa: 'Campeón de copa',
  familia_colaboradora_1: 'Familia colaboradora',
  familia_colaboradora_2: 'Familia colaboradora, segundo grado',
  familia_colaboradora_3: 'Familia colaboradora, tercer grado',
};

/** El nombre que se lee; `null` si ya no existe. */
export const nombreLogro = (logro: string): string | null => NOMBRES[logro as Logro] ?? null;

export const GOLES_HAT_TRICK = 3;
export const ATAJADAS_MURO = 5;
export const ENTRENAMIENTOS_RACHA_LARGA = 10;
export const PARTIDOS_JUEGO_LIMPIO = 10;
/** Partidos que registró su familia para cada grado. */
export const PARTIDOS_FAMILIA = {
  familia_colaboradora_1: 1,
  familia_colaboradora_2: 5,
  familia_colaboradora_3: 10,
} as const satisfies Partial<Record<Logro, number>>;

export interface LogroGanado {
  logro: Logro;
  fecha: string;
  partidoId: string | null;
}

export function calcularLogros(entrada: {
  entrenamientos: readonly EntrenamientoJugador[];
  partidos: readonly PartidoJugado[];
  mesEnCurso: string;
  /** Fecha en que su equipo ganó una copa que él jugó. */
  campeonEl: string | null;
  /** Los partidos que registró un acudiente escogido por el entrenador. */
  registrados?: readonly { partidoId: string; fecha: string }[];
}): LogroGanado[] {
  const entrenamientos = ordenar(entrada.entrenamientos);
  const partidos = ordenar(entrada.partidos);
  const ganados: LogroGanado[] = [];

  const porPartido = (logro: Logro, partido: PartidoJugado | undefined) => {
    if (partido) ganados.push({ logro, fecha: partido.fecha, partidoId: partido.partidoId });
  };
  const porFecha = (logro: Logro, fecha: string | null | undefined) => {
    if (fecha) ganados.push({ logro, fecha, partidoId: null });
  };

  porPartido(
    'primer_gol',
    partidos.find((p) => p.goles > 0),
  );
  porPartido(
    'hat_trick',
    partidos.find((p) => p.goles >= GOLES_HAT_TRICK),
  );
  porPartido(
    'muro',
    partidos.find((p) => p.atajadas >= ATAJADAS_MURO),
  );
  porPartido(
    'figura',
    partidos.find((p) => p.figura),
  );

  let seguidos = 0;
  porFecha(
    'racha_10',
    entrenamientos.find((e) => {
      seguidos = e.presente ? seguidos + 1 : 0;
      return seguidos === ENTRENAMIENTOS_RACHA_LARGA;
    })?.fecha,
  );

  const [mes] = mesesPerfectos(entrenamientos, entrada.mesEnCurso);
  porFecha(
    'mes_perfecto',
    mes && entrenamientos.filter((e) => e.fecha.startsWith(mes)).at(-1)?.fecha,
  );

  porPartido(
    'juego_limpio',
    partidos.filter((p) => p.amarillas === 0 && p.rojas === 0)[PARTIDOS_JUEGO_LIMPIO - 1],
  );
  porPartido(
    'debut_torneo',
    partidos.find((p) => p.deTorneo),
  );
  porFecha('campeon_copa', entrada.campeonEl);

  const registrados = ordenar(entrada.registrados ?? []);
  for (const [logro, cuantos] of Object.entries(PARTIDOS_FAMILIA)) {
    const partido = registrados[cuantos - 1];
    if (partido) ganados.push({ logro: logro as Logro, ...partido });
  }

  return ganados;
}
