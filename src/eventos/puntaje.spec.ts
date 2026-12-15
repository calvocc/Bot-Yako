import type { EventoCargado } from './eventos.service';
import {
  acotarNota,
  calcularMvp,
  calcularNotaJugador,
  calcularNotas,
  describirMvp,
  PESOS_EVENTO,
  type ContextoCalificacion,
  type JugadorParticipante,
} from './puntaje';

let contador = 0;

const evento = (parcial: Partial<EventoCargado>): EventoCargado => ({
  id: `ev-${++contador}`,
  tipo: 'gol',
  equipoOrigen: 'propio',
  jugadorId: 'j1',
  jugadorNombre: 'Jacob',
  jugadorDorsal: 10,
  jugadorPosicion: null,
  jugadorEntraId: null,
  jugadorEntraNombre: null,
  jugadorEntraDorsal: null,
  tiempo: 1,
  minutoCalculado: 10,
  reportadoPor: 'u1',
  reportanteNombre: 'Carlos',
  creadoEn: new Date(),
  ...parcial,
});

const participante = (parcial: Partial<JugadorParticipante>): JugadorParticipante => ({
  jugadorId: 'jacob',
  nombre: 'Jacob',
  dorsal: 10,
  posicion: null,
  ...parcial,
});

describe('acotarNota', () => {
  it('acota entre 1.0 y 10.0 con un decimal', () => {
    expect(acotarNota(6.0)).toBe(6.0);
    expect(acotarNota(14.5)).toBe(10.0);
    expect(acotarNota(-3.0)).toBe(1.0);
    expect(acotarNota(7.46)).toBe(7.5);
  });
});

describe('calcularNotaJugador', () => {
  it('devuelve 0 cuando hubo reloj, jugó 0 minutos y no registró eventos', () => {
    expect(
      calcularNotaJugador({
        posicion: 'delantero',
        minutosJugados: 0,
        minutosTotales: 60,
        eventos: [],
      }),
    ).toEqual({ nota: 0, puntosBrutos: 0 });
  });

  it('inicia en 6.0 con >= 25% de minutos y en 5.5 con < 25% de minutos', () => {
    expect(
      calcularNotaJugador({
        posicion: 'delantero',
        minutosJugados: 15,
        minutosTotales: 60,
        eventos: [],
      }).nota,
    ).toBe(6.0);

    expect(
      calcularNotaJugador({
        posicion: 'delantero',
        minutosJugados: 10,
        minutosTotales: 60,
        eventos: [],
      }).nota,
    ).toBe(5.5);
  });

  it('aplica los pesos por posición para goles (cualquier subtipo) y eventos defensivos/arquero', () => {
    expect(
      calcularNotaJugador({
        posicion: 'delantero',
        minutosJugados: 60,
        minutosTotales: 60,
        eventos: ['gol', 'gol_penal', 'tiro_afuera'],
      }).nota,
    ).toBe(8.4); // 6.0 + 1.2 + 1.2 - 0.05 = 8.35 → 8.4

    expect(
      calcularNotaJugador({
        posicion: 'defensa',
        minutosJugados: 60,
        minutosTotales: 60,
        eventos: ['gol_tiro_libre', 'bloqueo', 'atajada'],
      }).nota,
    ).toBe(8.5); // 6.0 + 1.6 + 0.4 + 0.5 = 8.5

    expect(
      calcularNotaJugador({
        posicion: 'arquero',
        minutosJugados: 60,
        minutosTotales: 60,
        eventos: ['penal_atajado', 'atajada', 'salida_centro'],
      }).nota,
    ).toBe(8.8); // 6.0 + 2.0 + 0.45 + 0.35 = 8.8
  });

  it('aplica bonos de valla invicta (>= 50% min) y penalización por goles en contra en cancha', () => {
    // Arquero con valla invicta y victoria: 6.0 + 0.80 + 0.30 = 7.1
    expect(
      calcularNotaJugador({
        posicion: 'arquero',
        minutosJugados: 30,
        minutosTotales: 60,
        eventos: [],
        golesEnContraEnCancha: 0,
        resultado: 'victoria',
      }).nota,
    ).toBe(7.1);

    // Defensa con < 50% min no recibe bono de valla invicta, solo victoria: 6.0 + 0.30 = 6.3
    expect(
      calcularNotaJugador({
        posicion: 'defensa',
        minutosJugados: 20,
        minutosTotales: 60,
        eventos: [],
        golesEnContraEnCancha: 0,
        resultado: 'victoria',
      }).nota,
    ).toBe(6.3);

    // Defensa con 2 goles en contra y empate: 6.0 - 0.30 + 0.10 = 5.8
    expect(
      calcularNotaJugador({
        posicion: 'defensa',
        minutosJugados: 60,
        minutosTotales: 60,
        eventos: [],
        golesEnContraEnCancha: 2,
        resultado: 'empate',
      }).nota,
    ).toBe(5.8);

    // Arquero con 3 goles en contra y derrota: 6.0 - 0.75 + 0 = 5.25 → 5.3
    expect(
      calcularNotaJugador({
        posicion: 'arquero',
        minutosJugados: 60,
        minutosTotales: 60,
        eventos: [],
        golesEnContraEnCancha: 3,
        resultado: 'derrota',
      }).nota,
    ).toBe(5.3);
  });
});

describe('calcularNotas', () => {
  it('siembra a los participantes con la nota base aunque no tengan eventos', () => {
    const notas = calcularNotas([], [participante({ jugadorId: 'andres', nombre: 'Andrés' })]);

    expect(notas).toEqual([
      expect.objectContaining({
        jugadorId: 'andres',
        nombre: 'Andrés',
        nota: 6.0,
        puntosBrutos: 0,
      }),
    ]);
  });

  it('el gol de un arquero o defensa vale más que el de un mediocampista o delantero', () => {
    const notas = calcularNotas([
      evento({ jugadorId: 'arq', jugadorNombre: 'Arq', jugadorPosicion: 'arquero', tipo: 'gol' }),
      evento({ jugadorId: 'def', jugadorNombre: 'Def', jugadorPosicion: 'defensa', tipo: 'gol' }),
      evento({
        jugadorId: 'med',
        jugadorNombre: 'Med',
        jugadorPosicion: 'mediocampista',
        tipo: 'gol',
      }),
      evento({
        jugadorId: 'del',
        jugadorNombre: 'Del',
        jugadorPosicion: 'delantero',
        tipo: 'gol',
      }),
    ]);

    expect(notas.map((n) => [n.jugadorId, n.puntosBrutos])).toEqual([
      ['arq', 2.0],
      ['def', 1.6],
      ['med', 1.4],
      ['del', 1.2],
    ]);
  });

  it('un jugador sin posición usa el perfil equilibrado de mediocampista', () => {
    const notas = calcularNotas([
      evento({ jugadorId: 'jacob', jugadorPosicion: null, tipo: 'gol' }),
    ]);

    expect(notas[0].puntosBrutos).toBe(PESOS_EVENTO.gol.mediocampista);
    expect(notas[0].nota).toBe(7.4);
  });

  it('acumula los eventos nuevos incluyendo bloqueo y salida_centro', () => {
    const notas = calcularNotas([
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'recuperacion' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'rechazo' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'bloqueo' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'salida_centro' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'regate' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'tiro_al_arco' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'falta_recibida' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'atajada' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'arquero', tipo: 'penal_atajado' }),
    ]);

    expect(notas[0]).toMatchObject({
      recuperaciones: 1,
      rechazos: 1,
      bloqueos: 1,
      salidasCentro: 1,
      regates: 1,
      tirosAlArco: 1,
      faltasRecibidas: 1,
      atajadas: 1,
      penalesAtajados: 1,
      puntosBrutos: 3.9,
      nota: 9.9,
    });
  });

  it('acumula tiro afuera, pase y falta cometida', () => {
    const notas = calcularNotas([
      evento({ jugadorId: 'jacob', jugadorPosicion: 'delantero', tipo: 'tiro_afuera' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'delantero', tipo: 'pase' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'delantero', tipo: 'falta_cometida' }),
    ]);

    expect(notas[0]).toMatchObject({
      tirosAfuera: 1,
      pases: 1,
      faltasCometidas: 1,
      puntosBrutos: -0.1,
      nota: 5.9,
    });
  });

  it('un gol de penal o de tiro libre suma al conteo de goles con el mismo peso de gol', () => {
    const notas = calcularNotas([
      evento({ jugadorId: 'jacob', jugadorPosicion: 'delantero', tipo: 'gol_penal' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'delantero', tipo: 'gol_tiro_libre' }),
    ]);

    expect(notas[0]).toMatchObject({
      goles: 2,
      golesPenal: 1,
      golesTiroLibre: 1,
      puntosBrutos: 2.4,
      nota: 8.4,
    });
  });

  it('no cuenta eventos del rival ni sin jugador identificado', () => {
    const notas = calcularNotas([
      evento({ equipoOrigen: 'rival', jugadorId: null, jugadorNombre: null }),
      evento({ jugadorId: null, jugadorNombre: null }),
    ]);

    expect(notas).toHaveLength(0);
  });

  it('desempata MVP: Nota → Goles+Asistencias+PenalesAtajados → Rec+Bloq+Ataj → Minutos', () => {
    const contexto: ContextoCalificacion = {
      minutoFinal: 60,
      minutos: new Map([
        ['j1', 60],
        ['j2', 60],
        ['j3', 30],
        ['j4', 50],
      ]),
    };

    // j1 (DEL: 1 gol + 1 asistencia = +2.0 → nota 8.0, 2 aportes decisivos)
    // j2 (ARQ: 1 gol = +2.0 → nota 8.0, 1 aporte decisivo)
    const desempate1 = calcularNotas(
      [
        evento({ jugadorId: 'j1', jugadorPosicion: 'delantero', tipo: 'gol' }),
        evento({ jugadorId: 'j1', jugadorPosicion: 'delantero', tipo: 'asistencia' }),
        evento({ jugadorId: 'j2', jugadorNombre: 'Arq', jugadorPosicion: 'arquero', tipo: 'gol' }),
      ],
      [],
      contexto,
    );

    expect(desempate1.map((n) => n.jugadorId)).toEqual(['j1', 'j2']);

    // Mismo impacto decisivo (0) y misma nota (6.6), pero j4 jugó más minutos que j3.
    const desempateMinutos = calcularNotas(
      [
        evento({
          jugadorId: 'j3',
          jugadorNombre: 'A',
          jugadorPosicion: 'defensa',
          tipo: 'recuperacion',
        }),
        evento({
          jugadorId: 'j3',
          jugadorNombre: 'A',
          jugadorPosicion: 'defensa',
          tipo: 'recuperacion',
        }),
        evento({
          jugadorId: 'j4',
          jugadorNombre: 'B',
          jugadorPosicion: 'defensa',
          tipo: 'recuperacion',
        }),
        evento({
          jugadorId: 'j4',
          jugadorNombre: 'B',
          jugadorPosicion: 'defensa',
          tipo: 'recuperacion',
        }),
      ],
      [],
      contexto,
    );

    expect(desempateMinutos.map((n) => n.jugadorId)).toEqual(['j4', 'j3']);
  });
});

describe('calcularMvp', () => {
  it('es quien queda primero en calcularNotas', () => {
    const eventos = [
      evento({ jugadorId: 'jacob', tipo: 'gol' }),
      evento({ jugadorId: 'andres', jugadorNombre: 'Andrés', tipo: 'tarjeta_amarilla' }),
    ];

    expect(calcularMvp(eventos)).toEqual(calcularNotas(eventos)[0]);
  });

  it('null sin eventos ni participantes', () => {
    expect(calcularMvp([])).toBeNull();
  });

  it('null si todos terminaron con puntaje neto negativo (solo tarjetas)', () => {
    const eventos = [
      evento({ jugadorId: 'andres', jugadorNombre: 'Andrés', tipo: 'tarjeta_amarilla' }),
    ];

    expect(calcularMvp(eventos)).toBeNull();
  });

  it('sin MVP si el único evento no suma ni resta puntos (cambio)', () => {
    expect(calcularMvp([evento({ jugadorId: 'jacob', tipo: 'cambio' })])).toBeNull();
  });

  it('sin MVP si un jugador sin eventos solo recibió el bono colectivo de victoria o empate', () => {
    const delanteroSinEventos = [
      participante({ jugadorId: 'jacob', nombre: 'Jacob', posicion: 'delantero' }),
    ];

    expect(
      calcularMvp([], delanteroSinEventos, {
        minutoFinal: 60,
        minutos: new Map([['jacob', 60]]),
        golesEnContraPorJugador: new Map([['jacob', 1]]),
        resultado: 'victoria',
      }),
    ).toBeNull();

    expect(
      calcularMvp([], delanteroSinEventos, {
        minutoFinal: 60,
        minutos: new Map([['jacob', 60]]),
        golesEnContraPorJugador: new Map([['jacob', 1]]),
        resultado: 'empate',
      }),
    ).toBeNull();
  });
});

describe('describirMvp', () => {
  it('lista solo las categorías con conteo, con la nota redondeada a un decimal', () => {
    const destacado = calcularMvp([
      evento({ jugadorId: 'jacob', jugadorPosicion: 'delantero', tipo: 'gol' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'delantero', tipo: 'gol' }),
      evento({ jugadorId: 'jacob', jugadorPosicion: 'delantero', tipo: 'asistencia' }),
    ]);

    // 6.0 + 1.2 + 1.2 + 0.8 = 9.2
    expect(destacado && describirMvp(destacado)).toBe('Jacob (9.2) — 2 goles, 1 asistencia');
  });

  it('un gol de penal o de tiro libre se cuenta junto al resto de los goles', () => {
    const destacado = calcularMvp([
      evento({ jugadorId: 'jacob', tipo: 'gol_penal' }),
      evento({ jugadorId: 'jacob', tipo: 'gol_tiro_libre' }),
    ]);

    expect(destacado && describirMvp(destacado)).toContain('2 goles');
  });

  it('sin desglose si el único aporte fue valla invicta o resultado colectivo', () => {
    const destacado = calcularMvp(
      [],
      [participante({ jugadorId: 'jacob', nombre: 'Jacob', posicion: 'arquero' })],
      {
        minutoFinal: 60,
        minutos: new Map([['jacob', 60]]),
        golesEnContraPorJugador: new Map([['jacob', 0]]),
        resultado: 'victoria',
      },
    );

    // 6.0 + 0.80 (valla invicta) + 0.30 (victoria) = 7.1
    expect(destacado && describirMvp(destacado)).toBe('Jacob (7.1)');
  });
});
