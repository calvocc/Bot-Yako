import type { EventoCargado } from '../../eventos/eventos.service';
import type { NotaJugador } from '../../eventos/puntaje';
import type { Partido } from '../../partidos/partido.mapper';
import type { FilaRendimiento } from '../rendimiento';

/** Datos de ejemplo para los armadores de PDF: solo tests y muestras. */

export function partidoDePrueba(cambios: Partial<Partido> = {}): Partido {
  return {
    id: 'p1',
    equipoId: 'e1',
    rival: 'Tigres',
    fecha: '2026-09-14',
    competenciaId: 'c1',
    competenciaNombre: 'Liga del Atlántico',
    cantidadTiempos: 2,
    minutosPorTiempo: 25,
    modoCarga: 'en_vivo',
    estado: 'cerrado',
    tiempoActual: 2,
    tiempoEstado: 'finalizado',
    tiempoIniciadoEn: null,
    marcadorPropio: 3,
    marcadorRival: 1,
    marcadorPropioConfirmado: null,
    marcadorRivalConfirmado: null,
    iniciadoPor: null,
    creadoPor: 'u1',
    cerradoEn: null,
    cerradoPor: null,
    reabiertoEn: null,
    ...cambios,
  };
}

const CEROS = {
  goles: 0,
  golesPenal: 0,
  golesTiroLibre: 0,
  asistencias: 0,
  amarillas: 0,
  rojas: 0,
  autogoles: 0,
  atajadas: 0,
  penalesAtajados: 0,
  recuperaciones: 0,
  rechazos: 0,
  bloqueos: 0,
  salidasCentro: 0,
  regates: 0,
  tirosAlArco: 0,
  tirosAfuera: 0,
  pases: 0,
  faltasRecibidas: 0,
  faltasCometidas: 0,
};

export function filaDePrueba(
  nombre: string,
  dorsal: number | null,
  cambios: Partial<FilaRendimiento> = {},
): FilaRendimiento {
  return {
    ...CEROS,
    jugadorId: `j-${nombre}`,
    nombre,
    dorsal,
    esArquero: false,
    promedio: 6,
    partidos: 6,
    puntos: 0,
    minutos: 0,
    partidosConReloj: 0,
    golesRecibidos: null,
    partidosAtajados: 0,
    ...cambios,
  };
}

/** Un plantel con goleador, asistidor, arquero y alguien que no jugó. */
export const PLANTEL: FilaRendimiento[] = [
  filaDePrueba('Jacob', 10, {
    goles: 9,
    asistencias: 3,
    tirosAlArco: 14,
    tirosAfuera: 6,
    regates: 6,
    pases: 11,
    recuperaciones: 2,
    amarillas: 1,
    promedio: 7.8,
    partidos: 8,
    puntos: 40,
    minutos: 320,
    partidosConReloj: 6,
  }),
  filaDePrueba('Andrés Muñoz', 7, {
    goles: 2,
    asistencias: 5,
    recuperaciones: 14,
    amarillas: 3,
    rojas: 1,
    promedio: 6.9,
    partidos: 7,
    puntos: 25,
  }),
  filaDePrueba('Tomás', 1, {
    esArquero: true,
    atajadas: 21,
    penalesAtajados: 1,
    promedio: 6.4,
    golesRecibidos: 8,
    partidosAtajados: 6,
    puntos: 18,
  }),
  filaDePrueba('Martín Ñáñez', 5, { goles: 1, recuperaciones: 9, promedio: 6.1, partidos: 5 }),
  filaDePrueba('Nuevo', 20, { promedio: null, partidos: 0 }),
];

let siguiente = 0;

export function eventoDePrueba(cambios: Partial<EventoCargado>): EventoCargado {
  siguiente += 1;

  return {
    id: `ev${siguiente}`,
    tipo: 'gol',
    equipoOrigen: 'propio',
    jugadorId: null,
    jugadorNombre: null,
    jugadorDorsal: null,
    jugadorPosicion: null,
    jugadorEntraId: null,
    jugadorEntraNombre: null,
    jugadorEntraDorsal: null,
    tiempo: 1,
    minutoCalculado: null,
    reportadoPor: 'u1',
    reportanteNombre: null,
    creadoEn: new Date('2026-09-14T10:00:00Z'),
    ...cambios,
  };
}

const JACOB = { jugadorId: 'j-Jacob', jugadorNombre: 'Jacob', jugadorDorsal: 10 };
const ANDRES = { jugadorId: 'j-Andrés', jugadorNombre: 'Andrés Muñoz', jugadorDorsal: 7 };

/** 3-1 a Tigres: 2-0 en el primer tiempo, 1-1 en el segundo. */
export const EVENTOS_PARTIDO: EventoCargado[] = [
  eventoDePrueba({ ...JACOB, tipo: 'gol', tiempo: 1, minutoCalculado: 8 }),
  eventoDePrueba({ ...ANDRES, tipo: 'asistencia', tiempo: 1, minutoCalculado: 8 }),
  eventoDePrueba({ ...JACOB, tipo: 'tiro_al_arco', tiempo: 1, minutoCalculado: 12 }),
  eventoDePrueba({ ...ANDRES, tipo: 'gol', tiempo: 1, minutoCalculado: 19 }),
  eventoDePrueba({ ...ANDRES, tipo: 'recuperacion', tiempo: 1, minutoCalculado: 21 }),
  eventoDePrueba({ ...ANDRES, tipo: 'tarjeta_amarilla', tiempo: 2, minutoCalculado: 31 }),
  eventoDePrueba({ equipoOrigen: 'rival', tipo: 'gol', tiempo: 2, minutoCalculado: 34 }),
  eventoDePrueba({ ...JACOB, tipo: 'regate', tiempo: 2, minutoCalculado: 40 }),
  eventoDePrueba({ ...JACOB, tipo: 'gol', tiempo: 2, minutoCalculado: 44 }),
];

function nota(
  jugador: { jugadorId: string; jugadorNombre: string; jugadorDorsal: number },
  cambios: Partial<NotaJugador>,
): NotaJugador {
  return {
    ...CEROS,
    jugadorId: jugador.jugadorId,
    nombre: jugador.jugadorNombre,
    dorsal: jugador.jugadorDorsal,
    posicion: null,
    puntosBrutos: 0,
    nota: 6,
    minutos: 0,
    ...cambios,
  };
}

export const NOTAS_PARTIDO: NotaJugador[] = [
  nota(JACOB, { goles: 2, regates: 1, tirosAlArco: 1, puntosBrutos: 6, nota: 8.5 }),
  nota(ANDRES, { goles: 1, asistencias: 1, recuperaciones: 1, puntosBrutos: 4, nota: 7.4 }),
];
