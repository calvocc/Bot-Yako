import type { EventosService, EventoCargado } from '../eventos/eventos.service';
import type { ContextoCalificacion, JugadorParticipante } from '../eventos/puntaje';
import type { Jugador, JugadoresService } from '../jugadores/jugadores.service';
import type { AlineacionService } from '../partidos/alineacion.service';
import type { Partido } from '../partidos/partido.mapper';
import type { TiemposService } from '../partidos/tiempos.service';
import { componerResumen, ResumenService } from './resumen.service';

const partido = (parcial: Partial<Partido> = {}): Partido => ({
  id: 'p1',
  equipoId: 'e1',
  rival: 'Deportivo Norte',
  fecha: '2026-09-06',
  competenciaId: 'c1',
  competenciaNombre: 'Liga del Atlántico',
  cantidadTiempos: 2,
  minutosPorTiempo: 25,
  modoCarga: 'en_vivo',
  estado: 'cerrado',
  tiempoActual: 2,
  tiempoEstado: 'finalizado',
  tiempoIniciadoEn: null,
  marcadorPropio: 2,
  marcadorRival: 1,
  marcadorPropioConfirmado: null,
  marcadorRivalConfirmado: null,
  iniciadoPor: 'u1',
  creadoPor: 'u1',
  cerradoEn: new Date(),
  cerradoPor: 'u1',
  reabiertoEn: null,
  ...parcial,
});

const gol = (nombre: string, minuto: number): EventoCargado => ({
  id: `ev-${nombre}-${minuto}`,
  tipo: 'gol',
  equipoOrigen: 'propio',
  jugadorId: nombre,
  jugadorNombre: nombre,
  jugadorDorsal: 10,
  jugadorPosicion: null,
  jugadorEntraId: null,
  jugadorEntraNombre: null,
  jugadorEntraDorsal: null,
  tiempo: 1,
  minutoCalculado: minuto,
  reportadoPor: 'u1',
  reportanteNombre: 'Carlos',
  creadoEn: new Date(),
});

describe('componerResumen', () => {
  it('arma el resumen compartible', () => {
    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya Sub-11',
      eventos: [
        gol('Jacob', 23),
        gol('Jacob', 41),
        {
          ...gol('Andrés', 35),
          tipo: 'tarjeta_amarilla',
        },
      ],
    });

    expect(texto).toContain('🏆 Ringo Amaya Sub-11  2 - 1  Deportivo Norte');
    expect(texto).toContain('Liga del Atlántico');
  });

  it('no detalla los eventos evento por evento: eso ya se vio en la bitácora en vivo', () => {
    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya Sub-11',
      eventos: [
        gol('Jacob', 23),
        gol('Jacob', 41),
        {
          ...gol('Andrés', 35),
          tipo: 'tarjeta_amarilla',
        },
      ],
    });

    expect(texto).not.toContain("⚽ Gol: Jacob '23, Jacob '41");
    expect(texto).not.toContain("🟨 Amarilla: Andrés '35");
  });

  it('muestra el marcador confirmado, no el derivado (C5)', () => {
    // Quien cerró declaró 3-1 aunque solo se hubieran cargado dos goles: el
    // resumen tiene que decir lo que pasó en la cancha.
    const texto = componerResumen({
      partido: partido({ marcadorPropioConfirmado: 3, marcadorRivalConfirmado: 1 }),
      equipoNombre: 'Ringo Amaya',
      eventos: [gol('Jacob', 23)],
    });

    expect(texto).toContain('3 - 1');
  });

  it('no cuenta los eventos del rival entre los propios', () => {
    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      eventos: [
        { ...gol('nadie', 12), equipoOrigen: 'rival', jugadorNombre: null, jugadorId: null },
      ],
    });

    expect(texto).toContain('Sin eventos cargados.');
  });

  it('avisa cuando el partido sigue abierto', () => {
    const texto = componerResumen({
      partido: partido({ estado: 'en_progreso' }),
      equipoNombre: 'Ringo Amaya',
      eventos: [gol('Jacob', 23)],
    });

    expect(texto).toContain('todavía está abierto');
  });

  it('incluye la figura del partido (M4)', () => {
    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      eventos: [gol('Jacob', 23), gol('Jacob', 41)],
    });

    // 2 goles sin posición (perfil MED: 1.4 c/u) = 2.8 → nota = 6.0 + 2.8 = 8.8.
    expect(texto).toContain('Figura del partido: Jacob (8.8) — 2 goles');
  });

  it('no muestra MVP si solo hubo tarjetas (sin evento positivo)', () => {
    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      eventos: [{ ...gol('Andrés', 35), tipo: 'tarjeta_amarilla' }],
    });

    expect(texto).not.toContain('Figura del partido');
  });

  it('no muestra MVP sin eventos cargados', () => {
    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      eventos: [],
    });

    expect(texto).not.toContain('Figura del partido');
  });

  it('lista la nota de todos los que jugaron, de mayor a menor', () => {
    const participantes: JugadorParticipante[] = [
      { jugadorId: 'Jacob', nombre: 'Jacob', dorsal: 10, posicion: null },
      { jugadorId: 'Andrés', nombre: 'Andrés', dorsal: 7, posicion: null },
    ];

    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      eventos: [gol('Jacob', 23)],
      participantes,
    });

    const posNotas = texto.indexOf('📊 Notas:');

    expect(posNotas).toBeGreaterThan(-1);
    // Jacob (con un gol) queda antes que Andrés (sin eventos, nota base).
    expect(texto.indexOf('#10 Jacob', posNotas)).toBeLessThan(texto.indexOf('#7 Andrés', posNotas));
  });

  it('muestra con nota base (6.0) a quien jugó sin tener ningún evento', () => {
    const participantes: JugadorParticipante[] = [
      { jugadorId: 'Andrés', nombre: 'Andrés', dorsal: 7, posicion: null },
    ];

    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      eventos: [],
      participantes,
    });

    expect(texto).toContain('#7 Andrés: 6.0');
    // Sí hay a quién listar, aunque nadie tuvo eventos: no es "sin eventos".
    expect(texto).not.toContain('Sin eventos cargados.');
  });

  it('aplica los bonos colectivos de cierre (valla invicta y resultado) a la nota del jugador', () => {
    const participantes: JugadorParticipante[] = [
      { jugadorId: 'Andrés', nombre: 'Andrés', dorsal: 7, posicion: 'defensa' },
    ];
    const contexto: ContextoCalificacion = {
      minutoFinal: 50,
      minutos: new Map([['Andrés', 50]]),
      golesEnContraPorJugador: new Map([['Andrés', 0]]),
      resultado: 'victoria',
    };

    const texto = componerResumen({
      partido: partido(),
      equipoNombre: 'Ringo Amaya',
      eventos: [],
      participantes,
      contexto,
    });

    // 6.0 + 0.50 (valla invicta DEF) + 0.30 (victoria) = 6.8.
    expect(texto).toContain('#7 Andrés: 6.8');
  });
});

describe('ResumenService.notasDe', () => {
  it('devuelve las notas con el mismo cálculo del resumen', async () => {
    const servicio = new ResumenService(
      {
        delPartido: () => Promise.resolve([gol('Jacob', 23)]),
      } as unknown as EventosService,
      {
        datosDeParticipacion: () =>
          Promise.resolve({
            participantes: ['Jacob'],
            minutos: new Map(),
            titulares: [],
            cambios: [],
          }),
      } as unknown as AlineacionService,
      {
        contextoDeCarga: () => Promise.resolve({ minuto: { minuto: 50 } }),
      } as unknown as TiemposService,
      {
        listar: () =>
          Promise.resolve([
            { id: 'Jacob', nombre: 'Jacob', dorsal: 10, posicion: null } as Jugador,
          ]),
      } as unknown as JugadoresService,
    );

    const notas = await servicio.notasDe(partido());

    // 1 gol sin posición (perfil MED: +1.4) + victoria 2-1 (+0.3) = +1.7 → nota 7.7.
    expect(notas).toHaveLength(1);
    expect(notas[0]).toMatchObject({ nombre: 'Jacob', goles: 1, puntosBrutos: 1.7, nota: 7.7 });
  });

  it('en un partido en progreso no aplica bonos colectivos de cierre (valla invicta ni resultado)', async () => {
    const servicio = new ResumenService(
      {
        delPartido: () => Promise.resolve([]),
      } as unknown as EventosService,
      {
        datosDeParticipacion: () =>
          Promise.resolve({
            participantes: ['Arq'],
            minutos: new Map([['Arq', 10]]),
            titulares: ['Arq'],
            cambios: [],
          }),
      } as unknown as AlineacionService,
      {
        contextoDeCarga: () => Promise.resolve({ minuto: { minuto: 10 } }),
      } as unknown as TiemposService,
      {
        listar: () =>
          Promise.resolve([
            { id: 'Arq', nombre: 'Tomás', dorsal: 1, posicion: 'arquero' } as Jugador,
          ]),
      } as unknown as JugadoresService,
    );

    const notas = await servicio.notasDe(
      partido({ estado: 'en_progreso', marcadorPropio: 1, marcadorRival: 0 }),
    );

    expect(notas).toHaveLength(1);
    expect(notas[0]).toMatchObject({ nombre: 'Tomás', puntosBrutos: 0, nota: 6.0 });
  });

  it('cierreDelPartido devuelve resumen y notas con una sola consulta a la base de datos', async () => {
    const delPartido = jest.fn().mockResolvedValue([gol('Jacob', 23)]);
    const servicio = new ResumenService(
      { delPartido } as unknown as EventosService,
      {
        datosDeParticipacion: () =>
          Promise.resolve({
            participantes: ['Jacob'],
            minutos: new Map([['Jacob', 50]]),
            titulares: ['Jacob'],
            cambios: [],
          }),
      } as unknown as AlineacionService,
      {
        contextoDeCarga: () => Promise.resolve({ minuto: { minuto: 50 } }),
      } as unknown as TiemposService,
      {
        listar: () =>
          Promise.resolve([
            { id: 'Jacob', nombre: 'Jacob', dorsal: 10, posicion: null } as Jugador,
          ]),
      } as unknown as JugadoresService,
    );

    const { resumen, notas } = await servicio.cierreDelPartido(partido(), 'Ringo Amaya');

    expect(delPartido).toHaveBeenCalledTimes(1);
    expect(resumen).toContain('Figura del partido: Jacob (7.7)');
    expect(notas[0]).toMatchObject({ nombre: 'Jacob', nota: 7.7 });
  });
});

describe('ResumenService.rendimientoDe', () => {
  const arquero = (id: string): Jugador =>
    ({ id, nombre: id, dorsal: 1, activo: true, posicion: 'arquero' }) as Jugador;
  const campo = (id: string): Jugador =>
    ({ id, nombre: id, dorsal: 9, activo: true, posicion: null }) as Jugador;

  function servicio(
    eventos: EventoCargado[],
    titulares: string[],
    listar: jest.Mock = jest.fn(),
  ): ResumenService {
    return new ResumenService(
      { delPartido: () => Promise.resolve(eventos) } as unknown as EventosService,
      {
        datosDeParticipacion: () =>
          Promise.resolve({ participantes: titulares, minutos: new Map(), titulares, cambios: [] }),
      } as unknown as AlineacionService,
      {
        contextoDeCarga: () => Promise.resolve({ minuto: { minuto: 50 } }),
      } as unknown as TiemposService,
      { listar } as unknown as JugadoresService,
    );
  }

  it('no le cuenta goles al arquero suplente que solo vio tarjeta desde el banco', async () => {
    const plantilla = [arquero('titular'), arquero('suplente'), campo('jacob')];
    const amarillaDelSuplente: EventoCargado = {
      ...gol('suplente', 10),
      tipo: 'tarjeta_amarilla',
      jugadorPosicion: 'arquero',
    };
    const listar = jest.fn();

    const { golesRecibidos } = await servicio(
      [amarillaDelSuplente],
      ['titular', 'jacob'],
      listar,
    ).rendimientoDe(partido({ marcadorRival: 2 }), plantilla);

    expect(golesRecibidos).toEqual(new Map([['titular', 2]]));
    // Con la plantilla ya cargada no se vuelve a pedir.
    expect(listar).not.toHaveBeenCalled();
  });

  it('con dos arqueros titulares, el gol va al que atajó, no al que jugó de campo', async () => {
    const plantilla = [arquero('de-campo'), arquero('del-arco')];
    const atajada: EventoCargado = {
      ...gol('del-arco', 5),
      tipo: 'atajada',
      jugadorPosicion: 'arquero',
    };
    const golRival: EventoCargado = { ...gol('rival', 20), equipoOrigen: 'rival', jugadorId: null };

    const { golesRecibidos } = await servicio(
      [atajada, golRival],
      ['de-campo', 'del-arco'],
    ).rendimientoDe(partido({ marcadorRival: 1 }), plantilla);

    expect(golesRecibidos.get('del-arco')).toBe(1);
    expect(golesRecibidos.get('de-campo')).toBe(0);
  });

  it('trae la cronología de goles: a favor, en contra y autogoles de cada lado', async () => {
    const golRival: EventoCargado = {
      ...gol('rival', 20),
      equipoOrigen: 'rival',
      jugadorId: null,
      tiempo: 2,
    };
    const autogolPropio: EventoCargado = { ...gol('jacob', 30), tipo: 'autogol' };
    const autogolRival: EventoCargado = {
      ...gol('rival', 40),
      tipo: 'autogol',
      equipoOrigen: 'rival',
      minutoCalculado: null,
    };

    const { cronologia } = await servicio(
      [gol('jacob', 5), golRival, autogolPropio, autogolRival],
      ['jacob'],
    ).rendimientoDe(partido(), [campo('jacob')]);

    expect(cronologia).toEqual({
      titulares: ['jacob'],
      cambios: [],
      goles: [
        { minuto: 5, tiempo: 1, aFavor: true },
        { minuto: 20, tiempo: 2, aFavor: false },
        { minuto: 30, tiempo: 1, aFavor: false },
        { minuto: null, tiempo: 1, aFavor: true },
      ],
    });
  });
});
