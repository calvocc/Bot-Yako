import { aplicarTopeBono } from './catalogo';
import type { Valores } from './valores';

/**
 * Puntos de la temporada de un jugador (`docs/yako-saas-plan.md` §3l). Puro y
 * sin base de datos: recibe sus entrenamientos y partidos ya leídos.
 */

export const ENTRENAMIENTOS_POR_RACHA = 4;
/** Con menos entrenamientos que estos en el mes, un mes completo no da premio. */
export const MINIMO_MES_PERFECTO = 4;
export const NOTA_NEUTRA = 6;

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
  salidasCentro: number;
  recuperaciones: number;
  rechazos: number;
  bloqueos: number;
  regates: number;
  pases: number;
  tirosAlArco: number;
  amarillas: number;
  rojas: number;
  /** Sin goles en contra mientras jugó, y al menos medio partido. */
  vallaInvicta: boolean;
  figura: boolean;
  deTorneo: boolean;
}

/** Las acciones del partido que pueden dar puntos, y cuántas hizo en cada uno. */
const VECES = {
  atajada: (p) => p.atajadas,
  penalAtajado: (p) => p.penalesAtajados,
  salidaCentro: (p) => p.salidasCentro,
  recuperacion: (p) => p.recuperaciones,
  rechazo: (p) => p.rechazos,
  bloqueo: (p) => p.bloqueos,
  vallaInvicta: (p) => Number(p.vallaInvicta),
  asistencia: (p) => p.asistencias,
  regate: (p) => p.regates,
  pase: (p) => p.pases,
  gol: (p) => p.goles,
  tiroAlArco: (p) => p.tirosAlArco,
  figura: (p) => Number(p.figura),
} satisfies Partial<Record<keyof Valores, (p: PartidoJugado) => number>>;

export type Accion = keyof typeof VECES;
export const ACCIONES = Object.keys(VECES) as Accion[];

export interface PuntosTemporada {
  total: number;
  compromiso: number;
  partido: number;
  /** Lo que dan las acciones, ya con el tope de la academia. */
  rendimiento: number;
  /** Puntos de retos semanales aplicados con el tope del 20 %. */
  retos: number;
  /** Lo que restan las tarjetas. */
  descuento: number;
  entrenamientos: { presentes: number; total: number };
  rachas: number;
  /** `yyyy-mm`, en orden. */
  mesesPerfectos: string[];
  partidos: { jugados: number; minutos: number; sinTarjetas: number };
  /** Cuántas veces hizo cada acción en la temporada, dé puntos o no. */
  acciones: Record<Accion, number>;
  tarjetas: { amarillas: number; rojas: number };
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

export function puntosCompromiso(
  v: Valores,
  presentes: number,
  rachas: number,
  meses: number,
): number {
  return presentes * v.entrenamiento + rachas * v.racha + meses * v.mesPerfecto;
}

/** Lo máximo que da un partido sin contar acciones: jugarlo entero y sin tarjetas. */
export function puntosPartido(v: Valores, minutos: number, sinTarjetas: boolean): number {
  return v.jugar + Math.floor(minutos / 10) * v.cada10Minutos + (sinTarjetas ? v.sinTarjetas : 0);
}

const sinTarjetas = (p: PartidoJugado): boolean => p.amarillas === 0 && p.rojas === 0;

export function calcularPuntos(
  entrenamientos: readonly EntrenamientoJugador[],
  partidos: readonly PartidoJugado[],
  mesEnCurso: string,
  v: Valores,
  bonoRetosBruto = 0,
): PuntosTemporada {
  const presentes = entrenamientos.filter((e) => e.presente).length;
  const rachas = contarRachas(entrenamientos);
  const meses = mesesPerfectos(entrenamientos, mesEnCurso);
  const compromiso = puntosCompromiso(v, presentes, rachas, meses.length);

  const suma = (valor: (p: PartidoJugado) => number) =>
    partidos.reduce((total, p) => total + valor(p), 0);

  const partido = suma((p) => puntosPartido(v, p.minutos, sinTarjetas(p)));
  const acciones = Object.fromEntries(ACCIONES.map((a) => [a, suma(VECES[a])])) as Record<
    Accion,
    number
  >;
  const porAcciones = ACCIONES.reduce((total, a) => total + acciones[a] * v[a], 0);
  const porNota = suma((p) => Math.max(0, p.nota - NOTA_NEUTRA)) * v.nota;
  // Con 30 %, 30/70 de lo demás equivale al 30 % del total.
  const tope = Math.floor(((compromiso + partido) * v.topeAcciones) / (100 - v.topeAcciones));
  const rendimiento = Math.min(Math.round(porAcciones + porNota), tope);
  const tarjetas = { amarillas: suma((p) => p.amarillas), rojas: suma((p) => p.rojas) };
  const descuento = tarjetas.amarillas * v.amarilla + tarjetas.rojas * v.roja;
  const base = Math.max(0, compromiso + partido + rendimiento - descuento);
  const retos = aplicarTopeBono(base, bonoRetosBruto);

  return {
    total: base + retos,
    compromiso,
    partido,
    rendimiento,
    retos,
    descuento,
    entrenamientos: { presentes, total: entrenamientos.length },
    rachas,
    mesesPerfectos: meses,
    partidos: {
      jugados: partidos.length,
      minutos: suma((p) => p.minutos),
      sinTarjetas: partidos.filter(sinTarjetas).length,
    },
    acciones,
    tarjetas,
    goles: acciones.gol,
    asistencias: acciones.asistencia,
    figuras: acciones.figura,
    promedio:
      partidos.length > 0 ? Math.round((suma((p) => p.nota) / partidos.length) * 10) / 10 : null,
  };
}

export function ordenar<T extends { fecha: string }>(filas: readonly T[]): T[] {
  return [...filas].sort((a, b) => a.fecha.localeCompare(b.fecha));
}
