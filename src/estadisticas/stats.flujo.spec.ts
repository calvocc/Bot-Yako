import { seleccionDePrueba } from '../channels/testing/fake.adapter';
import { LIMITE_BYTES_ID_BOTON, type RespuestaBot } from '../channels/channel.types';
import type { ContextoFlujo, DatosFlujo, Paso, Transicion } from '../conversacion/flow.types';
import type { NotaJugador } from '../eventos/puntaje';
import type { MembresiasService } from '../identidad/membresias.service';
import type { Jugador, JugadoresService } from '../jugadores/jugadores.service';
import type { Partido } from '../partidos/partido.mapper';
import type { PartidosService } from '../partidos/partidos.service';
import type { RendimientoPartido, ResumenService } from '../resumen/resumen.service';
import type { EntrenamientosService } from '../entrenamientos/entrenamientos.service';
import { AmbitoService } from './ambito';
import { RegistroAnalisis, type PedidoAnalisis } from './analisis';
import { temporadaActual } from './estadisticas.service';
import { PASOS_STATS, StatsFlujo } from './stats.flujo';
import type { PdfService } from '../pdf/pdf.service';
import { pdfDePrueba } from '../pdf/testing/pdf-de-prueba';

const TEMPORADA = temporadaActual();
const JACOB = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const ANDRES = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const NUEVO = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const LIGA = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

const jugador = (id: string, nombre: string, dorsal: number): Jugador =>
  ({ id, nombre, dorsal, activo: true, posicion: null }) as Jugador;

const nota = (jugadorId: string, nombre: string, extra: Partial<NotaJugador>): NotaJugador => ({
  jugadorId,
  nombre,
  dorsal: null,
  posicion: null,
  puntosBrutos: 0,
  nota: 6,
  minutos: 0,
  goles: 0,
  asistencias: 0,
  amarillas: 0,
  rojas: 0,
  autogoles: 0,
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
  atajadas: 0,
  penalesAtajados: 0,
  golesPenal: 0,
  golesTiroLibre: 0,
  ...extra,
});

const partido = (
  id: string,
  fecha: string,
  propio: number,
  rival: number,
  competenciaId: string | null,
): Partido =>
  ({
    id,
    equipoId: 'eq1',
    rival: id === 'p1' ? 'Tigres' : 'Leones',
    fecha,
    competenciaId,
    competenciaNombre: competenciaId ? 'Liga' : null,
    marcadorPropio: propio,
    marcadorRival: rival,
    marcadorPropioConfirmado: null,
    marcadorRivalConfirmado: null,
  }) as Partido;

const ANTERIOR = TEMPORADA - 1;

const PARTIDOS = [
  partido('p2', `${TEMPORADA}-03-08`, 1, 1, null),
  partido('p1', `${TEMPORADA}-03-01`, 3, 1, LIGA),
  partido('p0', `${ANTERIOR}-10-04`, 0, 2, null),
];

const RENDIMIENTOS: Record<string, RendimientoPartido> = {
  p1: {
    partidoId: 'p1',
    notas: [
      nota(JACOB, 'Jacob', { goles: 2, puntosBrutos: 6, nota: 9 }),
      nota(ANDRES, 'Andrés', { goles: 1, asistencias: 2, puntosBrutos: 7, nota: 8 }),
    ],
    golesRecibidos: new Map(),
    minutos: new Map([
      [JACOB, 50],
      [ANDRES, 30],
    ]),
    minutoFinal: 50,
  },
  p2: {
    partidoId: 'p2',
    notas: [nota(JACOB, 'Jacob', { goles: 1, amarillas: 1, puntosBrutos: 2, nota: 7 })],
    golesRecibidos: new Map(),
    minutos: new Map(),
    minutoFinal: 0,
  },
  p0: {
    partidoId: 'p0',
    notas: [nota(ANDRES, 'Andrés', { goles: 4, puntosBrutos: 8, nota: 9 })],
    golesRecibidos: new Map(),
    minutos: new Map(),
    minutoFinal: 0,
  },
};

interface Opciones {
  membresias?: MembresiasService;
  analisis?: RegistroAnalisis;
  /** Partidos cerrados del equipo, de cualquier año (por defecto, `PARTIDOS`). */
  partidos?: Partido[];
}

function flujo(opciones: Opciones = {}): {
  pasos: Map<string, Paso>;
  generar: jest.Mock;
  pdf: PdfService;
} {
  const { pdf } = pdfDePrueba();
  const generar = jest.fn().mockResolvedValue('🏆 resumen del partido');
  const resumen = {
    rendimientoDe: (p: Partido) => Promise.resolve(RENDIMIENTOS[p.id]),
    generar,
    datosDelPartido: () =>
      Promise.resolve({ eventos: [], notas: [], minutoFinal: 0, minutos: new Map() }),
  } as unknown as ResumenService;
  const jugadores = {
    listar: () =>
      Promise.resolve([
        jugador(JACOB, 'Jacob', 10),
        jugador(ANDRES, 'Andrés', 7),
        jugador(NUEVO, 'Nuevo', 20),
      ]),
  } as unknown as JugadoresService;
  const todos = opciones.partidos ?? PARTIDOS;
  const anio = (p: Partido) => Number(p.fecha.slice(0, 4));
  const ambitos = new AmbitoService(
    {
      cerradosDeTemporada: (_equipo: string, temporada: number) =>
        Promise.resolve(todos.filter((p) => anio(p) === temporada)),
      temporadasConPartidos: () =>
        Promise.resolve([...new Set(todos.map(anio))].sort((a, b) => b - a)),
    } as unknown as PartidosService,
    jugadores,
    resumen,
  );
  const entrenamientos = {
    asistenciaPorJugador: () =>
      Promise.resolve({
        sesiones: 4,
        presentes: new Map([
          [JACOB, 3],
          [ANDRES, 4],
        ]),
      }),
  } as unknown as EntrenamientosService;
  const construido = new StatsFlujo(
    opciones.membresias ?? ({} as MembresiasService),
    ambitos,
    resumen,
    jugadores,
    entrenamientos,
    pdf,
    opciones.analisis ?? new RegistroAnalisis(),
  ).construir();

  return { pasos: new Map(construido.pasos.map((p) => [p.id, p])), generar, pdf };
}

const contexto = (datos: DatosFlujo, seleccion = ''): ContextoFlujo => ({
  mensaje: seleccionDePrueba(seleccion),
  datos: { equipoId: 'eq1', equipoNombre: 'Sub-11', ...datos },
  usuarioId: 'u1',
});

async function entrar(
  pasoId: string,
  datos: DatosFlujo,
  opciones: Opciones = {},
): Promise<RespuestaBot> {
  const entrada = await flujo(opciones).pasos.get(pasoId)?.entrar(contexto(datos));

  if (!entrada || !('respuesta' in entrada)) throw new Error('esperaba una respuesta');

  return entrada.respuesta;
}

async function tocar(
  pasoId: string,
  datos: DatosFlujo,
  seleccion: string,
  opciones: Opciones = {},
): Promise<Transicion> {
  const paso = flujo(opciones).pasos.get(pasoId);

  if (!paso?.recibir) throw new Error(`el paso ${pasoId} no recibe`);

  return paso.recibir(contexto(datos, seleccion));
}

/** El id del botón "📄 PDF" es al azar: se compara solo `cmd:pdf`. */
const ids = (respuesta: RespuestaBot) =>
  (respuesta.botones ?? []).map((b) => (b.id.startsWith('cmd:pdf:') ? 'cmd:pdf' : b.id));

describe('StatsFlujo — navegación', () => {
  it('el menú ofrece las siete opciones y, con otro año con partidos, "Otra temporada"', async () => {
    const menu = await entrar(PASOS_STATS.menu, {});

    expect(menu.texto).toContain(`📊 Estadísticas — Sub-11 · Temporada ${TEMPORADA}`);
    expect(menu.texto).not.toContain('temporada anterior');
    expect(ids(menu)).toEqual([
      'st:o:equipo',
      'st:o:jugadores',
      'st:o:campeonatos',
      'st:o:jugada',
      'st:o:rivales',
      'st:o:minutos',
      'st:o:entrenamientos',
      'st:temporada',
    ]);
  });

  it('sin partidos de otro año, no ofrece "Otra temporada"', async () => {
    const menu = await entrar(PASOS_STATS.menu, {}, { partidos: PARTIDOS.slice(0, 2) });

    expect(ids(menu)).not.toContain('st:temporada');
  });

  it('"Entrenamientos" no pide ámbito; Rivales y Minutos no ofrecen "Un partido"', async () => {
    expect(await tocar(PASOS_STATS.menu, {}, 'st:o:entrenamientos')).toMatchObject({
      pasoId: PASOS_STATS.resultado,
      datos: { statsOpcion: 'entrenamientos' },
    });

    for (const opcion of ['rivales', 'minutos']) {
      expect(ids(await entrar(PASOS_STATS.ambito, { statsOpcion: opcion }))).toEqual([
        'st:a:temporada',
        'st:a:campeonato',
        'st:menu',
      ]);
    }
  });

  it('cada opción va a elegir ámbito; "Campeonatos" va directo a elegir cuál', async () => {
    expect(await tocar(PASOS_STATS.menu, {}, 'st:o:equipo')).toMatchObject({
      tipo: 'ir',
      pasoId: PASOS_STATS.ambito,
      datos: { statsOpcion: 'equipo' },
    });
    expect(await tocar(PASOS_STATS.menu, {}, 'st:o:campeonatos')).toMatchObject({
      tipo: 'ir',
      pasoId: PASOS_STATS.competencia,
      datos: { statsOpcion: 'campeonatos', statsAmbito: 'campeonato' },
    });
  });

  it('el ámbito ofrece temporada, campeonato y partido; "Por jugada" pide la jugada', async () => {
    const ambito = await entrar(PASOS_STATS.ambito, { statsOpcion: 'jugadores' });

    expect(ids(ambito)).toEqual(['st:a:temporada', 'st:a:campeonato', 'st:a:partido', 'st:menu']);
    expect(
      await tocar(PASOS_STATS.ambito, { statsOpcion: 'jugada' }, 'st:a:temporada'),
    ).toMatchObject({ pasoId: PASOS_STATS.jugada });
    expect(
      await tocar(PASOS_STATS.ambito, { statsOpcion: 'equipo' }, 'st:a:temporada'),
    ).toMatchObject({ pasoId: PASOS_STATS.resultado });
  });

  it('ofrece los campeonatos y los partidos de la temporada, con ids que entran en Telegram', async () => {
    const competencias = await entrar(PASOS_STATS.competencia, { statsOpcion: 'equipo' });
    const partidos = await entrar(PASOS_STATS.partido, { statsOpcion: 'equipo' });

    expect(ids(competencias)).toEqual([`st:c:${LIGA}`, 'st:c:ninguna', 'st:menu']);
    expect(partidos.botones?.map((b) => b.texto)).toContain('01/03 Tigres 3-1');

    for (const boton of [...(competencias.botones ?? []), ...(partidos.botones ?? [])]) {
      expect(Buffer.byteLength(boton.id, 'utf8')).toBeLessThanOrEqual(LIMITE_BYTES_ID_BOTON);
    }
  });

  it('"↩️ Menú" vuelve al menú y limpia la elección', async () => {
    expect(await tocar(PASOS_STATS.resultado, { statsOpcion: 'equipo' }, 'st:menu')).toMatchObject({
      pasoId: PASOS_STATS.menu,
      datos: { statsOpcion: '', statsAmbito: '' },
    });
  });
});

describe('StatsFlujo — 🗓️ Otra temporada', () => {
  it('ofrece cada año con partidos, marca el que se ve y al elegir vuelve al menú en ese año', async () => {
    expect(await tocar(PASOS_STATS.menu, {}, 'st:temporada')).toMatchObject({
      pasoId: PASOS_STATS.temporada,
    });

    const eleccion = await entrar(PASOS_STATS.temporada, {});

    expect(eleccion.texto).toContain('¿Qué temporada quieres ver?');
    expect(eleccion.botones?.map((b) => b.texto)).toEqual([
      `✅ ${TEMPORADA}`,
      String(ANTERIOR),
      '↩️ Menú',
    ]);
    expect(await tocar(PASOS_STATS.temporada, {}, `st:t:${ANTERIOR}`)).toMatchObject({
      pasoId: PASOS_STATS.menu,
      datos: { statsTemporada: ANTERIOR, statsOpcion: '' },
    });
  });

  it('un año que no está en la lista no se acepta', async () => {
    expect(await tocar(PASOS_STATS.temporada, {}, 'st:t:1999')).toMatchObject({ tipo: 'repetir' });
  });

  it('en un año anterior el menú lo dice y los resultados son de ese año', async () => {
    const menu = await entrar(PASOS_STATS.menu, { statsTemporada: ANTERIOR });

    expect(menu.texto).toContain(`Temporada ${ANTERIOR}`);
    expect(menu.texto).toContain('Estás viendo una temporada anterior');
    expect(ids(menu)).toContain('st:temporada');

    const goles = await entrar(PASOS_STATS.resultado, {
      statsTemporada: ANTERIOR,
      statsOpcion: 'jugada',
      statsAmbito: 'temporada',
      statsJugada: 'goles',
    });

    expect(goles.texto).toContain(`⚽ Goles — Sub-11 · Temporada ${ANTERIOR}`);
    expect(goles.texto).toContain('#7 Andrés');
    expect(goles.texto).not.toContain('Jacob');
  });

  it('"↩️ Menú" mantiene el año elegido', async () => {
    const transicion = await tocar(
      PASOS_STATS.resultado,
      { statsTemporada: ANTERIOR, statsOpcion: 'equipo' },
      'st:menu',
    );

    expect(transicion).toMatchObject({ pasoId: PASOS_STATS.menu });
    expect(transicion.tipo === 'ir' && transicion.datos).not.toHaveProperty('statsTemporada');
  });

  it('el año actual sin partidos sugiere ver otro año', async () => {
    const r = await entrar(
      PASOS_STATS.ambito,
      { statsOpcion: 'equipo' },
      { partidos: [partido('p0', `${ANTERIOR}-10-04`, 0, 2, null)] },
    );

    expect(r.texto).toContain('Sin partidos cerrados todavía.');
    expect(r.texto).toContain(`Toca 🗓️ Otra temporada para ver la ${ANTERIOR}.`);
    expect(ids(r)).toEqual(['st:temporada', 'st:menu']);
  });
});

describe('StatsFlujo — elegir jugada', () => {
  it('ofrece las jugadas en dos columnas y en el orden del panel de carga', async () => {
    const r = await entrar(PASOS_STATS.jugada, {
      statsOpcion: 'jugada',
      statsAmbito: 'temporada',
    });

    expect(r.columnas).toBe(2);
    expect(ids(r)).toEqual([
      'st:g:goles',
      'st:g:asistencias',
      'st:g:recuperaciones',
      'st:g:rechazos',
      'st:g:bloqueos',
      'st:g:salidas',
      'st:g:regates',
      'st:g:pases',
      'st:g:tirosarco',
      'st:g:tirosafuera',
      'st:g:atajadas',
      'st:g:penales',
      'st:g:faltasrecibidas',
      'st:g:faltascometidas',
      'st:g:amarillas',
      'st:g:rojas',
      'st:g:autogoles',
      'st:g:golesrecibidos',
      'st:g:golespenal',
      'st:g:golestirolibre',
      'st:g:aportes',
      'st:g:tiros',
      'st:g:precision',
      'st:g:definicion',
      'st:menu',
    ]);
  });
});

describe('StatsFlujo — resultados', () => {
  it('Equipo en la temporada: resultados, un bloque por campeonato y aportes', async () => {
    const r = await entrar(PASOS_STATS.resultado, {
      statsOpcion: 'equipo',
      statsAmbito: 'temporada',
    });

    expect(r.texto).toContain(`📋 Sub-11 — Temporada ${TEMPORADA}`);
    expect(r.texto).toContain('2 partidos · 🟢 1 ganado · 🟡 1 empate · 🔴 0 perdidos');
    expect(r.texto).toContain('🏆 POR CAMPEONATO');
    expect(r.texto).toContain('🏆 Liga');
    expect(r.texto).toContain('🥇 Goleador: Jacob (2 goles)');
    // Andrés suma 7 puntos en la Liga contra 6 de Jacob.
    expect(r.texto).toContain('⭐ MVP: Andrés (7 pts)');
    expect(r.texto).toContain('🏆 Sin competencia');
    expect(r.texto).toContain('⚽ 4 goles · 🅰️ 2 asistencias');
    expect(ids(r)).toEqual(['st:o:jugadores', 'st:o:jugada', 'cmd:pdf', 'st:menu']);
  });

  it('Equipo en un campeonato: solo esos partidos, sin el título "POR CAMPEONATO"', async () => {
    const r = await entrar(PASOS_STATS.resultado, {
      statsOpcion: 'campeonatos',
      statsAmbito: 'campeonato',
      statsCompetencia: LIGA,
    });

    expect(r.texto).toContain(`📋 Sub-11 — Liga · ${TEMPORADA}`);
    expect(r.texto).toContain('1 partido · 🟢 1 ganado');
    expect(r.texto).not.toContain('POR CAMPEONATO');
    expect(r.texto).not.toContain('Sin competencia');
  });

  it('Equipo en un partido: el resumen de ese partido', async () => {
    const { pasos, generar } = flujo();
    const entrada = await pasos
      .get(PASOS_STATS.resultado)
      ?.entrar(contexto({ statsOpcion: 'equipo', statsAmbito: 'partido', statsPartido: 'p1' }));

    if (!entrada || !('respuesta' in entrada)) throw new Error('esperaba una respuesta');
    expect(entrada.respuesta.texto).toBe('🏆 resumen del partido');
    expect(generar).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), 'Sub-11');
  });

  it('Jugadores: rendimiento del ámbito y un botón por quien jugó', async () => {
    const r = await entrar(PASOS_STATS.resultado, {
      statsOpcion: 'jugadores',
      statsAmbito: 'temporada',
    });

    expect(r.texto).toContain(`📈 Rendimiento — Sub-11 · Temporada ${TEMPORADA}`);
    // Empatan a 8.0: desempata el menor dorsal.
    expect(r.texto).toContain('🥇 #7 Andrés · ⭐ 8.0');
    expect(r.texto).toContain('🥈 #10 Jacob · ⭐ 8.0');
    expect(r.texto).toContain('#20 Nuevo · ⭐ —');
    // Nuevo no jugó: no tiene ficha que abrir.
    expect(ids(r)).toEqual([`st:j:${ANDRES}`, `st:j:${JACOB}`, 'cmd:pdf', 'st:menu']);
  });

  it('Por jugada: ranking ajustado por minutos, con medallas', async () => {
    const r = await entrar(PASOS_STATS.resultado, {
      statsOpcion: 'jugada',
      statsAmbito: 'temporada',
      statsJugada: 'goles',
    });

    expect(r.texto).toContain(`⚽ Goles — Sub-11 · Temporada ${TEMPORADA}`);
    expect(r.texto).toContain('Cada 60 minutos, ajustado por minutos jugados');
    expect(r.texto).toContain("🥇 #10 Jacob · 2.3 (2 en 50')\n🥈 #7 Andrés · 2.2 (1 en 30')");
    expect(r.texto).toContain("se le suman 120' con el promedio del equipo");
    expect(ids(r)).toEqual(['st:otra', 'cmd:pdf', 'st:menu']);
  });

  it('Por jugada: las jugadas sin ajuste siguen ordenadas por total', async () => {
    const r = await entrar(PASOS_STATS.resultado, {
      statsOpcion: 'jugada',
      statsAmbito: 'temporada',
      statsJugada: 'golesrecibidos',
    });

    expect(r.texto).not.toContain('ajustado');
    expect(ids(r)).toEqual(['st:otra', 'cmd:pdf', 'st:menu']);
  });

  it('la ficha de un jugador respeta el ámbito: campeonato y partido', async () => {
    const enLiga = await entrar(PASOS_STATS.jugador, {
      statsOpcion: 'jugadores',
      statsAmbito: 'campeonato',
      statsCompetencia: LIGA,
      statsJugador: JACOB,
    });

    expect(enLiga.texto).toContain(`📊 Jacob #10 — Sub-11 · Liga · ${TEMPORADA}`);
    expect(enLiga.texto).toContain('⚽ 2 goles');
    expect(enLiga.texto).toContain('⏱️ 50 min registrados en 1 partido');

    const enPartido = await entrar(PASOS_STATS.jugador, {
      statsOpcion: 'jugadores',
      statsAmbito: 'partido',
      statsPartido: 'p2',
      statsJugador: JACOB,
    });

    expect(enPartido.texto).toContain('vs Leones');
    expect(enPartido.texto).toContain('⚽ 1 gol');
    expect(enPartido.texto).toContain('sin registro de minutos');
    expect(ids(enPartido)).toEqual(['st:volver', 'cmd:pdf', 'st:menu']);
  });
});

describe('StatsFlujo — 🧠 Análisis de la ficha', () => {
  const FICHA = {
    statsOpcion: 'jugadores',
    statsAmbito: 'campeonato',
    statsCompetencia: LIGA,
    statsJugador: JACOB,
  };
  const membresias = (rol: 'staff' | 'familia' | 'viewer') =>
    ({
      equiposDe: () =>
        Promise.resolve(rol === 'staff' ? [{ equipoId: 'eq1', equipoNombre: 'Sub-11' }] : []),
      hijosDe: () =>
        Promise.resolve(
          rol === 'familia' ? [{ jugadorId: JACOB, equipoId: 'eq1', equipoNombre: 'Sub-11' }] : [],
        ),
    }) as unknown as MembresiasService;
  const registro = () => {
    const analisis = new RegistroAnalisis();
    const pedidos: PedidoAnalisis[] = [];

    analisis.registrar((pedido) => {
      pedidos.push(pedido);

      return Promise.resolve({
        tipo: 'analisis',
        analisis: {
          resumen: 'Jacob jugó en la Liga y marcó 2 goles.',
          fortalezas: [{ cifra: '2', unidad: 'GOLES', texto: 'Definió bien.' }],
          mejorar: 'Probar más tiros desde afuera.',
          meta: 'Llegar a 3 tiros al arco cada 60 minutos.',
        },
        comparacion: { anterior: 'Resto de la temporada', actual: 'Liga', filas: [] },
      });
    });

    return { analisis, pedidos };
  };

  it('sin IA no aparece el botón', async () => {
    const ficha = await entrar(PASOS_STATS.jugador, FICHA, { membresias: membresias('staff') });

    expect(ids(ficha)).toEqual(['st:volver', 'cmd:pdf', 'st:menu']);
  });

  it('el staff y la familia del chico lo ven; un viewer cualquiera, no', async () => {
    for (const rol of ['staff', 'familia'] as const) {
      const ficha = await entrar(PASOS_STATS.jugador, FICHA, {
        membresias: membresias(rol),
        analisis: registro().analisis,
      });

      expect(ids(ficha)).toEqual(['st:analisis', 'st:volver', 'cmd:pdf', 'st:menu']);
    }

    const deOtro = await entrar(PASOS_STATS.jugador, FICHA, {
      membresias: membresias('viewer'),
      analisis: registro().analisis,
    });

    expect(ids(deOtro)).toEqual(['st:volver', 'cmd:pdf', 'st:menu']);
  });

  it('en un partido suelto no hay análisis', async () => {
    const enPartido = await entrar(
      PASOS_STATS.jugador,
      { ...FICHA, statsAmbito: 'partido', statsPartido: 'p2' },
      { membresias: membresias('staff'), analisis: registro().analisis },
    );

    expect(ids(enPartido)).not.toContain('st:analisis');
  });

  it('tocarlo manda el análisis con su PDF, y la familia pide como familia', async () => {
    const { analisis, pedidos } = registro();
    const transicion = await tocar(PASOS_STATS.jugador, FICHA, 'st:analisis', {
      membresias: membresias('familia'),
      analisis,
    });

    if (transicion.tipo !== 'repetir') throw new Error('esperaba repetir');

    // Primero la ficha como la ve el entrenador, después el análisis.
    expect(transicion.respuesta.texto).toMatch(/^📊 Jacob #10 — Sub-11 · Liga/);
    expect(transicion.respuesta.texto).toContain('⚽ 2 goles');
    expect(transicion.respuesta.texto).toContain(`🧠 Análisis de Jacob — Liga · ${TEMPORADA}`);
    expect(transicion.respuesta.texto).toContain('• 2 goles: Definió bien.');
    expect(transicion.respuesta.texto).toContain('🎯 META: Llegar a 3 tiros');
    expect(transicion.respuesta.texto).toContain('Generado con IA');
    expect(ids(transicion.respuesta)).toEqual(['st:ficha', 'cmd:pdf', 'st:menu']);
    expect(pedidos).toEqual([
      expect.objectContaining({
        jugadorId: JACOB,
        audiencia: 'familia',
        ambito: { tipo: 'campeonato', competenciaId: LIGA },
      }),
    ]);
  });

  it('un viewer que no es familia no puede pedirlo aunque toque un botón viejo', async () => {
    const { analisis, pedidos } = registro();
    const transicion = await tocar(PASOS_STATS.jugador, FICHA, 'st:analisis', {
      membresias: membresias('viewer'),
      analisis,
    });

    expect(transicion.tipo === 'repetir' && transicion.respuesta.texto).toContain('🔒');
    expect(pedidos).toHaveLength(0);
  });

  it('"◀ Ficha" vuelve a la ficha', async () => {
    const transicion = await tocar(PASOS_STATS.jugador, FICHA, 'st:ficha');

    expect(transicion.tipo === 'repetir' && transicion.respuesta.texto).toContain('📊 Jacob #10');
  });
});

describe('StatsFlujo — rivales, minutos y entrenamientos', () => {
  it('Rivales: un renglón por rival y su detalle por índice', async () => {
    const lista = await entrar(PASOS_STATS.resultado, {
      statsOpcion: 'rivales',
      statsAmbito: 'temporada',
    });

    expect(lista.texto).toContain(`🆚 Rivales — Sub-11 · Temporada ${TEMPORADA}`);
    expect(lista.texto).toContain('Leones · 1 partido · 🟢0 🟡1 🔴0 · 1-1');
    expect(lista.texto).toContain('Tigres · 1 partido · 🟢1 🟡0 🔴0 · 3-1');
    expect(ids(lista)).toEqual(['st:r:0', 'st:r:1', 'cmd:pdf', 'st:menu']);
    expect(await tocar(PASOS_STATS.resultado, {}, 'st:r:1')).toMatchObject({
      pasoId: PASOS_STATS.rival,
      datos: { statsRival: '1' },
    });

    const detalle = await entrar(PASOS_STATS.rival, {
      statsOpcion: 'rivales',
      statsAmbito: 'temporada',
      statsRival: '1',
    });

    expect(detalle.texto).toContain('🆚 Sub-11 vs Tigres');
    expect(detalle.texto).toContain(`🟢 01/03/${TEMPORADA} · 3-1 · Liga`);
    expect(ids(detalle)).toEqual(['st:volver', 'cmd:pdf', 'st:menu']);
  });

  it('un rival que ya no está en la lista vuelve a dibujarla', async () => {
    const entrada = await flujo()
      .pasos.get(PASOS_STATS.rival)
      ?.entrar(contexto({ statsOpcion: 'rivales', statsAmbito: 'temporada', statsRival: '9' }));

    expect(entrada).toEqual({ transicion: { tipo: 'ir', pasoId: PASOS_STATS.resultado } });
  });

  it('Minutos: ranking sobre los partidos con reloj, avisando los que no tienen', async () => {
    const r = await entrar(PASOS_STATS.resultado, {
      statsOpcion: 'minutos',
      statsAmbito: 'temporada',
    });

    expect(r.texto).toContain(`⏱️ Minutos — Sub-11 · Temporada ${TEMPORADA}`);
    expect(r.texto).toContain('1 partido con reloj · 50 min posibles');
    expect(r.texto).toContain('🥇 #10 Jacob · 50 min · 100%\n🥈 #7 Andrés · 30 min · 60%');
    expect(r.texto).toContain('1 partido cargado post partido, sin reloj');
  });

  it('Entrenamientos: asistencia de la plantilla con porcentaje', async () => {
    const r = await entrar(PASOS_STATS.resultado, { statsOpcion: 'entrenamientos' });

    expect(r.texto).toContain(`📅 Entrenamientos — Sub-11 · Temporada ${TEMPORADA}`);
    expect(r.texto).toContain('4 sesiones · asistencia promedio 58%');
    expect(r.texto).toContain(
      '🥇 #7 Andrés · 4/4 · 100%\n🥈 #10 Jacob · 3/4 · 75%\n🥉 #20 Nuevo · 0/4 · 0%',
    );
  });
});

describe('StatsFlujo — 📄 PDF', () => {
  const opciones = ['equipo', 'jugadores', 'jugada', 'rivales', 'minutos', 'entrenamientos'];

  it.each(opciones)('"%s" ofrece el botón antes de "↩️ Menú"', async (opcion) => {
    const r = await entrar(PASOS_STATS.resultado, {
      statsOpcion: opcion,
      statsAmbito: 'temporada',
      statsJugada: 'goles',
    });
    const botones = ids(r);

    expect(botones).toContain('cmd:pdf');
    expect(botones.indexOf('cmd:pdf')).toBe(botones.indexOf('st:menu') - 1);
  });

  it('el botón manda el PDF con los mismos botones debajo', async () => {
    const { pasos, pdf } = flujo();
    const entrada = await pasos.get(PASOS_STATS.resultado)?.entrar(
      contexto({
        statsOpcion: 'jugadores',
        statsAmbito: 'temporada',
      }),
    );
    const r = entrada && 'respuesta' in entrada ? entrada.respuesta : undefined;
    const boton = r?.botones?.find((b) => b.id.startsWith('cmd:pdf:'));

    expect(boton?.texto).toBe('📄 PDF');

    const archivo = await pdf.responder(boton?.id.slice('cmd:pdf:'.length));

    expect(archivo.texto).toBe(`📄 📈 Rendimiento — Sub-11 · Temporada ${TEMPORADA}`);
    expect(archivo.documento?.nombre).toBe(
      `Yako - Rendimiento - Sub-11 - Temporada ${TEMPORADA}.pdf`,
    );
    expect(archivo.documento?.contenido.subarray(0, 4).toString()).toBe('%PDF');
    // Los del mensaje, salvo el mismo "📄 PDF": ese archivo ya llegó.
    expect(archivo.botones).toEqual(r?.botones?.filter((b) => b !== boton));
  });
});
