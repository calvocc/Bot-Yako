/**
 * Puntos de la temporada de un jugador (`docs/yako-saas-plan.md` §3l). Puro y
 * sin base de datos: recibe sus entrenamientos y partidos ya leídos.
 */

export const PUNTOS_ENTRENAMIENTO = 10;
export const ENTRENAMIENTOS_POR_RACHA = 4;
export const PUNTOS_RACHA = 20;
export const PUNTOS_MES_PERFECTO = 30;
/** Con menos entrenamientos que estos en el mes, un mes completo no da premio. */
export const MINIMO_MES_PERFECTO = 4;

export const PUNTOS_JUGAR = 15;
export const PUNTOS_CADA_10_MINUTOS = 2;
export const PUNTOS_SIN_TARJETAS = 5;

export const NOTA_NEUTRA = 6;
export const PUNTOS_POR_NOTA = 5;
export const PUNTOS_GOL_O_ASISTENCIA = 3;
export const PUNTOS_ARQUERO = 5;
export const PUNTOS_FIGURA = 10;
export const PUNTOS_ROJA = 10;

/** Un entrenamiento con la lista tomada y si el jugador fue. */
export interface EntrenamientoJugador {
  fecha: string;
  presente: boolean;
}

/** Lo que hizo el jugador en un partido cerrado que jugó. */
export interface PartidoJugado {
  partidoId: string;
  fecha: string;
  /** 0 si el partido no tuvo reloj. */
  minutos: number;
  nota: number;
  goles: number;
  asistencias: number;
  atajadas: number;
  penalesAtajados: number;
  amarillas: number;
  rojas: number;
  vallaInvicta: boolean;
  figura: boolean;
  deTorneo: boolean;
}

export interface PuntosTemporada {
  total: number;
  compromiso: number;
  partido: number;
  /** Ya con el tope: nunca pasa del 30 % de las tres bolsas. */
  rendimiento: number;
  /** Lo que restan las tarjetas rojas. */
  descuento: number;
  entrenamientos: { presentes: number; total: number };
  rachas: number;
  /** `yyyy-mm`, en orden. */
  mesesPerfectos: string[];
  partidos: { jugados: number; minutos: number; sinTarjetas: number };
  goles: number;
  asistencias: number;
  figuras: number;
  promedio: number | null;
}

const mesDe = (fecha: string): string => fecha.slice(0, 7);

/** Meses ya terminados en los que fue a todos los entrenamientos (mínimo 4). */
export function mesesPerfectos(
  entrenamientos: readonly EntrenamientoJugador[],
  mesEnCurso: string,
): string[] {
  const porMes = new Map<string, { total: number; presentes: number }>();

  for (const e of entrenamientos) {
    const mes = porMes.get(mesDe(e.fecha)) ?? { total: 0, presentes: 0 };
    mes.total += 1;
    if (e.presente) mes.presentes += 1;
    porMes.set(mesDe(e.fecha), mes);
  }

  return [...porMes]
    .filter(
      ([mes, m]) => mes < mesEnCurso && m.total >= MINIMO_MES_PERFECTO && m.presentes === m.total,
    )
    .map(([mes]) => mes)
    .sort();
}

/** Cuántas veces completó 4 entrenamientos seguidos sin faltar. */
export function contarRachas(entrenamientos: readonly EntrenamientoJugador[]): number {
  let seguidos = 0;
  let rachas = 0;

  for (const e of ordenar(entrenamientos)) {
    seguidos = e.presente ? seguidos + 1 : 0;
    if (seguidos > 0 && seguidos % ENTRENAMIENTOS_POR_RACHA === 0) rachas += 1;
  }

  return rachas;
}

export function puntosCompromiso(presentes: number, rachas: number, meses: number): number {
  return presentes * PUNTOS_ENTRENAMIENTO + rachas * PUNTOS_RACHA + meses * PUNTOS_MES_PERFECTO;
}

/** Lo máximo que da un partido sin contar goles ni notas: jugarlo entero y sin tarjetas. */
export function puntosPartido(minutos: number, sinTarjetas: boolean): number {
  return (
    PUNTOS_JUGAR +
    Math.floor(minutos / 10) * PUNTOS_CADA_10_MINUTOS +
    (sinTarjetas ? PUNTOS_SIN_TARJETAS : 0)
  );
}

const sinTarjetas = (p: PartidoJugado): boolean => p.amarillas === 0 && p.rojas === 0;

function rendimientoDe(p: PartidoJugado): number {
  return (
    Math.max(0, p.nota - NOTA_NEUTRA) * PUNTOS_POR_NOTA +
    (p.goles + p.asistencias) * PUNTOS_GOL_O_ASISTENCIA +
    p.penalesAtajados * PUNTOS_ARQUERO +
    (p.vallaInvicta ? PUNTOS_ARQUERO : 0) +
    (p.figura ? PUNTOS_FIGURA : 0)
  );
}

export function calcularPuntos(
  entrenamientos: readonly EntrenamientoJugador[],
  partidos: readonly PartidoJugado[],
  mesEnCurso: string,
): PuntosTemporada {
  const presentes = entrenamientos.filter((e) => e.presente).length;
  const rachas = contarRachas(entrenamientos);
  const meses = mesesPerfectos(entrenamientos, mesEnCurso);
  const compromiso = puntosCompromiso(presentes, rachas, meses.length);

  const suma = (valor: (p: PartidoJugado) => number) =>
    partidos.reduce((total, p) => total + valor(p), 0);

  const partido = suma((p) => puntosPartido(p.minutos, sinTarjetas(p)));
  // 3/7 de lo demás equivale al 30 % del total.
  const tope = Math.floor(((compromiso + partido) * 3) / 7);
  const rendimiento = Math.min(Math.round(suma(rendimientoDe)), tope);
  const descuento = suma((p) => p.rojas) * PUNTOS_ROJA;

  return {
    total: Math.max(0, compromiso + partido + rendimiento - descuento),
    compromiso,
    partido,
    rendimiento,
    descuento,
    entrenamientos: { presentes, total: entrenamientos.length },
    rachas,
    mesesPerfectos: meses,
    partidos: {
      jugados: partidos.length,
      minutos: suma((p) => p.minutos),
      sinTarjetas: partidos.filter(sinTarjetas).length,
    },
    goles: suma((p) => p.goles),
    asistencias: suma((p) => p.asistencias),
    figuras: partidos.filter((p) => p.figura).length,
    promedio:
      partidos.length > 0 ? Math.round((suma((p) => p.nota) / partidos.length) * 10) / 10 : null,
  };
}

export function ordenar<T extends { fecha: string }>(filas: readonly T[]): T[] {
  return [...filas].sort((a, b) => a.fecha.localeCompare(b.fecha));
}
