import { marcadorDe } from '../partidos/partido.mapper';
import { calidadRegistro, golesPorTramo, type JugadaRegistrable } from './analitica';
import type { DatosAmbito } from './ambito';
import { minutosPosibles } from './rendimiento';

/**
 * Alertas para el staff, por reglas fijas y sin IA: lo que conviene mirar
 * antes del próximo partido o entrenamiento. Cada regla pide una muestra
 * mínima, así un mal día no se convierte en "patrón".
 *
 * Puro y sin base de datos: lo usan `/alertas` y la IA (como herramienta).
 */

interface JugadorAlerta {
  jugadorId: string;
  nombre: string;
  dorsal: number | null;
}

export type Alerta =
  /** Jugadores del plantel que no jugaron ningún partido. */
  | { tipo: 'sin_minutos'; jugadores: JugadorAlerta[]; partidosDelEquipo: number }
  /** Jugadores que juegan menos de la mitad del promedio del plantel. */
  | {
      tipo: 'pocos_minutos';
      jugadores: (JugadorAlerta & { minutos: number })[];
      promedio: number;
      partidosConReloj: number;
    }
  /** Muchos de los goles en contra caen en el mismo tramo de 10'. */
  | { tipo: 'goles_en_tramo'; desde: number; hasta: number; enContra: number; total: number }
  /** Goles en contra a los pocos minutos de haber anotado. */
  | { tipo: 'goles_tras_anotar'; cantidad: number }
  /** Partidos seguidos sin ganar, contando desde el último. */
  | { tipo: 'racha_sin_ganar'; partidos: number }
  /** Jugadas que no se están anotando: los números de esas jugadas no sirven. */
  | { tipo: 'registro_incompleto'; jugadas: JugadaRegistrable[] };

/** Con menos partidos que esto no se avisa nada de minutos ni de registro. */
export const PARTIDOS_MINIMOS = 3;
/** "Pocos minutos": por debajo de esta fracción del promedio del plantel. */
const FRACCION_POCOS_MINUTOS = 0.5;
/** Goles en un tramo: al menos esta cantidad y esta parte del total en contra. */
const GOLES_MINIMOS_TRAMO = 4;
const PARTE_MINIMA_TRAMO = 0.4;
/** Partidos con reloj que hacen falta para hablar de tramos. */
const PARTIDOS_CON_RELOJ_TRAMO = 4;
const GOLES_TRAS_ANOTAR_MINIMOS = 3;
const RACHA_MINIMA = 3;

export function alertasDe(
  datos: Pick<DatosAmbito, 'partidos' | 'plantilla' | 'porPartido' | 'filas'>,
): Alerta[] {
  const { partidos, plantilla, porPartido, filas } = datos;
  const alertas: Alerta[] = [];
  const activos = new Set(plantilla.filter((j) => j.activo).map((j) => j.id));
  const delPlantel = filas.filter((f) => activos.has(f.jugadorId));
  const jugador = (f: (typeof filas)[number]): JugadorAlerta => ({
    jugadorId: f.jugadorId,
    nombre: f.nombre,
    dorsal: f.dorsal,
  });

  if (partidos.length >= PARTIDOS_MINIMOS) {
    const sinJugar = delPlantel.filter((f) => f.partidos === 0);

    if (sinJugar.length > 0) {
      alertas.push({
        tipo: 'sin_minutos',
        jugadores: sinJugar.map(jugador),
        partidosDelEquipo: partidos.length,
      });
    }
  }

  const { conReloj } = minutosPosibles(porPartido);
  const conMinutos = delPlantel.filter((f) => f.partidosConReloj > 0);

  if (conReloj >= PARTIDOS_MINIMOS && conMinutos.length > 1) {
    const promedio = Math.round(
      conMinutos.reduce((suma, f) => suma + f.minutos, 0) / conMinutos.length,
    );
    const pocos = conMinutos
      .filter((f) => f.minutos < promedio * FRACCION_POCOS_MINUTOS)
      .sort((a, b) => a.minutos - b.minutos);

    if (pocos.length > 0) {
      alertas.push({
        tipo: 'pocos_minutos',
        jugadores: pocos.map((f) => ({ ...jugador(f), minutos: f.minutos })),
        promedio,
        partidosConReloj: conReloj,
      });
    }
  }

  const goles = golesPorTramo(porPartido);
  const enContra = goles.tramos.reduce((suma, t) => suma + t.enContra, 0);

  if (goles.partidosConReloj >= PARTIDOS_CON_RELOJ_TRAMO && enContra > 0) {
    const peor = [...goles.tramos].sort((a, b) => b.enContra - a.enContra || a.desde - b.desde)[0];

    if (peor.enContra >= GOLES_MINIMOS_TRAMO && peor.enContra / enContra >= PARTE_MINIMA_TRAMO) {
      alertas.push({
        tipo: 'goles_en_tramo',
        desde: peor.desde,
        hasta: peor.hasta,
        enContra: peor.enContra,
        total: enContra,
      });
    }
  }

  if (goles.recibidosTrasAnotar >= GOLES_TRAS_ANOTAR_MINIMOS) {
    alertas.push({ tipo: 'goles_tras_anotar', cantidad: goles.recibidosTrasAnotar });
  }

  // `partidos` llega del más reciente al más viejo.
  const racha = partidos.findIndex((p) => {
    const { propio, rival } = marcadorDe(p);

    return propio > rival;
  });
  const sinGanar = racha === -1 ? partidos.length : racha;

  if (sinGanar >= RACHA_MINIMA) alertas.push({ tipo: 'racha_sin_ganar', partidos: sinGanar });

  if (porPartido.length >= PARTIDOS_MINIMOS) {
    const jugadas = calidadRegistro(porPartido)
      .filter((c) => c.estado !== 'ok')
      .map((c) => c.jugada);

    if (jugadas.length > 0) alertas.push({ tipo: 'registro_incompleto', jugadas });
  }

  return alertas;
}
