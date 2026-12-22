import type { AsistenciaEquipoFecha } from '../entrenamientos/entrenamientos.service';
import type { FilaRendimiento } from '../estadisticas/rendimiento';
import { jugadasDestacadas } from '../resumen/carta-mvp';

/** Cuentas de la vista del jugador. Puras: sin base de datos. */

export interface AsistenciaJugador {
  presentes: number;
  total: number;
  /** `null` si todavía no hay entrenos con lista. */
  porcentaje: number | null;
}

export interface EntrenoJugador {
  fecha: string;
  presente: boolean;
}

const unDecimal = (valor: number): number => Math.round(valor * 10) / 10;

/**
 * Los entrenos con lista tomada desde que el niño llegó al equipo (su primer
 * entreno o su primer partido), como en los niveles: entrar en julio no le
 * cuenta como faltas todo lo de antes.
 */
export function entrenosDelJugador(
  listas: readonly AsistenciaEquipoFecha[],
  jugadorId: string,
  primerPartido: string | null,
): EntrenoJugador[] {
  const llegada = [
    ...listas.filter((l) => l.presentes.has(jugadorId)).map((l) => l.fecha),
    ...(primerPartido ? [primerPartido] : []),
  ].sort()[0];

  if (!llegada) return [];

  return listas
    .filter((l) => l.fecha >= llegada)
    .map((l) => ({ fecha: l.fecha, presente: l.presentes.has(jugadorId) }));
}

export function resumirAsistencia(entrenos: readonly EntrenoJugador[]): AsistenciaJugador {
  const total = entrenos.length;
  const presentes = entrenos.filter((e) => e.presente).length;

  return {
    presentes,
    total,
    porcentaje: total > 0 ? Math.round((presentes / total) * 100) : null,
  };
}

/** Asistencia por mes (`yyyy-mm`), el más reciente primero. */
export function asistenciaPorMes(
  entrenos: readonly EntrenoJugador[],
): (AsistenciaJugador & { mes: string })[] {
  const porMes = new Map<string, EntrenoJugador[]>();

  for (const e of entrenos) {
    const mes = e.fecha.slice(0, 7);
    porMes.set(mes, [...(porMes.get(mes) ?? []), e]);
  }

  return [...porMes]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([mes, lista]) => ({ mes, ...resumirAsistencia(lista) }));
}

/** Cuántos entrenos lleva seguidos sin faltar, contando desde el último. */
export function rachaActual(entrenos: readonly EntrenoJugador[]): number {
  const recientes = [...entrenos].sort((a, b) => b.fecha.localeCompare(a.fecha));
  const falta = recientes.findIndex((e) => !e.presente);

  return falta === -1 ? recientes.length : falta;
}

/** Las cuatro jugadas en las que más se destaca, por partido y en total. */
export function promediosDestacados(
  fila: FilaRendimiento,
): { campo: string; nombre: string; porPartido: number; total: number }[] {
  if (fila.partidos === 0) return [];

  return jugadasDestacadas(fila)
    .slice(0, 4)
    .map(({ campo, nombre, valor }) => ({
      campo,
      nombre,
      porPartido: unDecimal(valor / fila.partidos),
      total: valor,
    }));
}

/** Minutos por partido, solo de los que tuvieron reloj. */
export function minutosPorPartido(fila: FilaRendimiento): number | null {
  return fila.partidosConReloj > 0 ? Math.round(fila.minutos / fila.partidosConReloj) : null;
}

/** Su temporada sumando todos sus equipos. */
export function resumenDeTemporada(filas: readonly FilaRendimiento[]): {
  partidos: number;
  minutos: number | null;
  goles: number;
  asistencias: number;
  promedio: number | null;
} {
  const suma = (de: (f: FilaRendimiento) => number) => filas.reduce((s, f) => s + de(f), 0);
  const partidos = suma((f) => f.partidos);

  return {
    partidos,
    minutos: filas.some((f) => f.partidosConReloj > 0) ? suma((f) => f.minutos) : null,
    goles: suma((f) => f.goles),
    asistencias: suma((f) => f.asistencias),
    promedio:
      partidos > 0 ? unDecimal(suma((f) => (f.promedio ?? 0) * f.partidos) / partidos) : null,
  };
}
