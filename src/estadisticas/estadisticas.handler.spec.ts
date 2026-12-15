import type { RespuestaBot } from '../channels/channel.types';
import type { DelegarAFlujo } from '../conversacion/router.service';
import type { EquipoDelUsuario } from '../identidad/membresias.service';
import type { MembresiasService } from '../identidad/membresias.service';
import type { Jugador } from '../jugadores/jugadores.service';
import type { JugadoresService } from '../jugadores/jugadores.service';
import type { AlineacionService } from '../partidos/alineacion.service';
import type { PartidosService } from '../partidos/partidos.service';
import type { Partido } from '../partidos/partido.mapper';
import type { TiemposService } from '../partidos/tiempos.service';
import type { AmbitoService } from './ambito';
import { EstadisticasHandler } from './estadisticas.handler';
import { temporadaActual } from './estadisticas.service';
import type { EstadisticaJugador } from './estadisticas.service';
import type { EstadisticasService } from './estadisticas.service';
import { pdfSinAlmacen } from '../pdf/testing/pdf-de-prueba';

const EQUIPO_1 = '11111111-1111-1111-1111-111111111111';
const EQUIPO_2 = '22222222-2222-2222-2222-222222222222';
const JACOB_1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const ANDRES_1 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

function equipo(equipoId: string, equipoNombre: string): EquipoDelUsuario {
  return {
    equipoId,
    equipoNombre,
    academiaId: 'academia-1',
    academiaNombre: 'Ringo Amaya',
    rol: 'viewer',
  };
}

function jugador(
  id: string,
  nombre: string,
  dorsal: number | null,
  posicion: Jugador['posicion'] = null,
): Jugador {
  return {
    id,
    nombre,
    dorsal,
    activo: true,
    posicion,
    fechaNacimiento: null,
    pesoKg: null,
    estaturaCm: null,
  };
}

function fila(jugadorId: string, equipoId: string, nombre: string): EstadisticaJugador {
  return {
    jugadorId,
    equipoId,
    personaId: null,
    nombre,
    dorsal: 10,
    temporada: temporadaActual(),
    partidosJugados: 8,
    goles: 6,
    autogoles: 0,
    asistencias: 2,
    amarillas: 1,
    rojas: 0,
    recuperaciones: 0,
    rechazos: 0,
    bloqueos: 0,
    salidasCentro: 0,
    regates: 0,
    tirosAlArco: 0,
    faltasRecibidas: 0,
    atajadas: 0,
    penalesAtajados: 0,
    tirosAfuera: 0,
    pases: 0,
    faltasCometidas: 0,
  };
}

interface Mundo {
  equipos: EquipoDelUsuario[];
  plantillas: Record<string, Jugador[]>;
  stats: Record<string, EstadisticaJugador[]>;
  /** Partidos cerrados por equipo, para el cálculo de minutos. */
  cerrados?: Record<string, Partido[]>;
  /** Minutos por partido (`partidoId -> jugadorId -> minutos`). */
  minutos?: Record<string, Record<string, number>>;
}

function partido(id: string, fecha: string, competenciaId: string | null = null): Partido {
  return {
    id,
    equipoId: EQUIPO_1,
    rival: 'Rival',
    fecha,
    competenciaId,
    competenciaNombre: null,
    cantidadTiempos: 2,
    minutosPorTiempo: 25,
    tiempoActual: 2,
    tiempoEstado: 'finalizado',
    tiempoIniciadoEn: null,
    estado: 'cerrado',
    marcadorPropio: 1,
    marcadorRival: 0,
    creadoPor: 'admin',
    creadoEn: new Date(),
  } as unknown as Partido;
}

function handlerDe(mundo: Mundo): EstadisticasHandler {
  const membresias = {
    equiposDe: () => Promise.resolve(mundo.equipos),
  } as unknown as MembresiasService;

  const jugadores = {
    listar: (equipoId: string) => Promise.resolve(mundo.plantillas[equipoId] ?? []),
  } as unknown as JugadoresService;

  const estadisticas = {
    deJugador: (equipoId: string) => Promise.resolve(mundo.stats[equipoId] ?? []),
  } as unknown as EstadisticasService;

  const partidos = {
    cerradosDe: (equipoId: string) => Promise.resolve(mundo.cerrados?.[equipoId] ?? []),
    cerradosDeTemporada: (equipoId: string, temporada: number) =>
      Promise.resolve(
        (mundo.cerrados?.[equipoId] ?? []).filter((p) => p.fecha.startsWith(String(temporada))),
      ),
  } as unknown as PartidosService;

  const tiempos = {
    contextoDeCarga: () => Promise.resolve({ minuto: { minuto: 50 } }),
  } as unknown as TiemposService;

  const alineacion = {
    datosDeParticipacion: (partidoId: string) => {
      const minutos = new Map(Object.entries(mundo.minutos?.[partidoId] ?? {}));

      return Promise.resolve({ participantes: [...minutos.keys()], minutos });
    },
  } as unknown as AlineacionService;

  return new EstadisticasHandler(
    membresias,
    jugadores,
    estadisticas,
    partidos,
    tiempos,
    alineacion,
    pdfSinAlmacen(),
    {
      datosDe: () => Promise.resolve({ partidos: [], plantilla: [], porPartido: [], filas: [] }),
    } as unknown as AmbitoService,
  );
}

/** `/stats <nombre>` responde de una; sin nombre delega al flujo. */
function comoRespuesta(resultado: RespuestaBot | DelegarAFlujo): RespuestaBot {
  if ('tipo' in resultado && resultado.tipo === 'delegar')
    throw new Error('esperaba una respuesta');

  return resultado as RespuestaBot;
}

describe('EstadisticasHandler.stats', () => {
  it('/stats con nombre sigue buscando directo, sin botones', async () => {
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11'), equipo(EQUIPO_2, 'Sub-13')],
      plantillas: {},
      stats: { [EQUIPO_1]: [fila(JACOB_1, EQUIPO_1, 'Jacob')] },
    });

    const respuesta = comoRespuesta(await handler.stats('Jacob', 'user-1'));

    expect(respuesta.texto).toContain('📊 Jacob #10 — Sub-11');
    expect(respuesta.botones).toBeUndefined();
  });

  it('/stats sin nombre abre el centro de estadísticas', async () => {
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11'), equipo(EQUIPO_2, 'Sub-13')],
      plantillas: {},
      stats: {},
    });

    expect(await handler.stats(undefined, 'user-1')).toEqual({
      tipo: 'delegar',
      flujoId: 'stats',
    });
  });

  it('un botón viejo de equipo abre el menú de ese equipo; uno ajeno, el selector', async () => {
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11')],
      plantillas: {},
      stats: {},
    });

    expect(await handler.stats(`equipo:${EQUIPO_1}`, 'user-1')).toEqual({
      tipo: 'delegar',
      flujoId: 'stats',
      pasoInicial: 'menu',
      datos: { equipoId: EQUIPO_1, equipoNombre: 'Sub-11' },
    });
    expect(await handler.stats(`equipo:${EQUIPO_2}`, 'user-1')).toEqual({
      tipo: 'delegar',
      flujoId: 'stats',
    });
  });

  it('/tabla abre el centro de estadísticas', () => {
    const handler = handlerDe({ equipos: [], plantillas: {}, stats: {} });

    expect(handler.tabla()).toEqual({ tipo: 'delegar', flujoId: 'stats' });
  });

  it('elegir jugador muestra sus estadísticas', async () => {
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11')],
      plantillas: { [EQUIPO_1]: [jugador(JACOB_1, 'Jacob', 10)] },
      stats: { [EQUIPO_1]: [fila(JACOB_1, EQUIPO_1, 'Jacob')] },
    });

    const respuesta = await handler.ficha(JACOB_1, 'user-1');

    expect(respuesta.texto).toContain('📊 Jacob #10 — Sub-11');
    expect(respuesta.texto).toContain('⚽ 6 goles · 🅰️ 2 asistencias');
  });

  it('elegir jugador sin estadísticas cargadas lo dice', async () => {
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11')],
      plantillas: { [EQUIPO_1]: [jugador(JACOB_1, 'Jacob', 10)] },
      stats: {},
    });

    const respuesta = await handler.ficha(JACOB_1, 'user-1');

    expect(respuesta.texto).toContain('Todavía no tiene estadísticas cargadas');
  });

  it('elegir un jugador ajeno no muestra nada', async () => {
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11')],
      plantillas: { [EQUIPO_1]: [jugador(JACOB_1, 'Jacob', 10)] },
      stats: {},
    });

    const respuesta = await handler.ficha(ANDRES_1, 'user-1');

    expect(respuesta.texto).toContain('No encontré a ese jugador entre tus equipos');
  });

  it('la ficha trae grupos, minutos y ritmo cuando hay reloj', async () => {
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11')],
      plantillas: { [EQUIPO_1]: [jugador(JACOB_1, 'Jacob', 10)] },
      stats: { [EQUIPO_1]: [fila(JACOB_1, EQUIPO_1, 'Jacob')] },
      cerrados: { [EQUIPO_1]: [partido('p1', `${temporadaActual()}-03-01`)] },
      minutos: { p1: { [JACOB_1]: 58 } },
    });

    const respuesta = await handler.ficha(JACOB_1, 'user-1');

    expect(respuesta.texto).toContain('🏟️ PARTICIPACIÓN');
    expect(respuesta.texto).toContain('8 partidos');
    expect(respuesta.texto).toContain('⏱️ 58 min registrados en 1 partido');
    expect(respuesta.texto).toContain('⚽ ATAQUE');
    expect(respuesta.texto).toContain('⚽ 6 goles · 🅰️ 2 asistencias');
    expect(respuesta.texto).toContain('🔥 8 aportes de gol en total');
    expect(respuesta.texto).toContain('📈 Un aporte de gol por partido');
    // Sin nada en defensa ni portería esos grupos no aparecen; disciplina
    // sale siempre, aunque la fila solo traiga 1 amarilla.
    expect(respuesta.texto).not.toContain('🛡️ DEFENSA');
    expect(respuesta.texto).not.toContain('🧤 PORTERÍA');
    expect(respuesta.texto).toContain('🟨 1 amarilla · 🟥 0 rojas · 🙃 0 autogoles');
  });

  it('sin reloj avisa que no hay minutos, sin tecnicismos', async () => {
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11')],
      plantillas: { [EQUIPO_1]: [jugador(JACOB_1, 'Jacob', 10)] },
      stats: { [EQUIPO_1]: [fila(JACOB_1, EQUIPO_1, 'Jacob')] },
    });

    const respuesta = await handler.ficha(JACOB_1, 'user-1');

    expect(respuesta.texto).toContain('⏱️ sin registro de minutos');
    expect(respuesta.texto).not.toContain("90'");
    expect(respuesta.texto).not.toContain('G/PJ');
    expect(respuesta.texto).toContain('⚽ 6 goles · 🅰️ 2 asistencias');
  });

  it('el grupo portería sale solo con atajadas o posición de arquero', async () => {
    const arquero = { ...fila(JACOB_1, EQUIPO_1, 'Jacob'), atajadas: 7, penalesAtajados: 1 };
    const handler = handlerDe({
      equipos: [equipo(EQUIPO_1, 'Sub-11')],
      plantillas: { [EQUIPO_1]: [jugador(JACOB_1, 'Jacob', 1, 'arquero')] },
      stats: { [EQUIPO_1]: [arquero] },
    });

    const respuesta = await handler.ficha(JACOB_1, 'user-1');

    expect(respuesta.texto).toContain('🧤 PORTERÍA');
    expect(respuesta.texto).toContain('🧤 7 atajadas · 🥅 1 penal atajado');
  });
});
