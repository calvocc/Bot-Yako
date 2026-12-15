import type { NotaJugador } from '../eventos/puntaje';
import type { GolCronologico, RendimientoPartido } from '../resumen/resumen.service';
import {
  calidadDeTiro,
  calidadRegistro,
  cifrasPorSesenta,
  confianzaPorMuestra,
  evolucionMarcador,
  golesPorTramo,
  masMenos,
  porSesenta,
  rankingAjustado,
  rankingPorTotal,
} from './analitica';

const nota = (jugadorId: string, extra: Partial<NotaJugador> = {}): NotaJugador => ({
  jugadorId,
  nombre: jugadorId,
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

const gol = (
  minuto: number | null,
  aFavor: boolean,
  tiempo: number | null = null,
): GolCronologico => ({
  minuto,
  tiempo,
  aFavor,
});

const partido = (id: string, extra: Partial<RendimientoPartido> = {}): RendimientoPartido => ({
  partidoId: id,
  notas: [],
  golesRecibidos: new Map(),
  minutos: new Map(),
  minutoFinal: 0,
  ...extra,
});

describe('porSesenta', () => {
  it('normaliza a 60 minutos con un decimal', () => {
    expect(porSesenta(2, 120)).toBe(1);
    expect(porSesenta(3, 200)).toBe(0.9);
  });

  it('no da cifra con pocos minutos: 1 gol en 10 no son 6 por 60', () => {
    expect(porSesenta(1, 10)).toBeNull();
    expect(porSesenta(1, 0, 0)).toBeNull();
  });
});

describe('confianzaPorMuestra', () => {
  it('sube con la muestra', () => {
    const umbral = { media: 4, alta: 8 };

    expect(confianzaPorMuestra(2, umbral)).toBe('baja');
    expect(confianzaPorMuestra(4, umbral)).toBe('media');
    expect(confianzaPorMuestra(9, umbral)).toBe('alta');
  });
});

describe('cifrasPorSesenta', () => {
  it('solo cuenta lo que pasó en los partidos con reloj', () => {
    const cifras = cifrasPorSesenta(
      [
        partido('p1', {
          minutoFinal: 50,
          minutos: new Map([['j', 60]]),
          notas: [nota('j', { goles: 1, recuperaciones: 2, tirosAlArco: 2 })],
        }),
        partido('p2', {
          minutoFinal: 50,
          minutos: new Map([['j', 60]]),
          notas: [nota('j', { goles: 1, asistencias: 1, recuperaciones: 4 })],
        }),
        // Sin reloj: sus goles no se mezclan con minutos que no se midieron.
        partido('p3', { notas: [nota('j', { goles: 5 })] }),
      ],
      'j',
    );

    expect(cifras).toMatchObject({
      minutos: 120,
      goles: 1,
      aportesDeGol: 1.5,
      recuperaciones: 3,
      tiros: 1,
      confianza: 'media',
    });
  });

  it('con pocos minutos no da cifras y la confianza es baja', () => {
    const cifras = cifrasPorSesenta(
      [
        partido('p1', {
          minutoFinal: 50,
          minutos: new Map([['j', 20]]),
          notas: [nota('j', { goles: 1 })],
        }),
      ],
      'j',
    );

    expect(cifras.goles).toBeNull();
    expect(cifras.confianza).toBe('baja');
  });
});

describe('calidadDeTiro', () => {
  it('calcula tiros estrictamente como tirosAlArco + tirosAfuera y devuelve null en porcentajes inconsistentes', () => {
    // Goles sin tiros al arco registrados: evita reportar 0% de precisión o 100% de definición.
    expect(calidadDeTiro({ goles: 2, tirosAlArco: 0, tirosAfuera: 2 })).toEqual({
      tiros: 2,
      precision: null,
      definicion: null,
    });
    // Más goles que tiros totales registrados: la precisión sigue siendo válida, la definición no.
    expect(calidadDeTiro({ goles: 3, tirosAlArco: 1, tirosAfuera: 1 })).toEqual({
      tiros: 2,
      precision: 50,
      definicion: null,
    });
    expect(calidadDeTiro({ goles: 2, tirosAlArco: 7, tirosAfuera: 4 })).toEqual({
      tiros: 11,
      precision: 64,
      definicion: 18,
    });
  });

  it('sin tiros no inventa porcentajes', () => {
    expect(calidadDeTiro({ goles: 0, tirosAlArco: 0, tirosAfuera: 0 })).toEqual({
      tiros: 0,
      precision: null,
      definicion: null,
    });
  });
});

describe('golesPorTramo', () => {
  it('ubica cada gol en su tramo y en su tiempo', () => {
    const resultado = golesPorTramo([
      partido('p1', {
        cronologia: {
          goles: [gol(5, true, 1), gol(10, false, 1), gol(48, false, 2)],
          titulares: [],
          cambios: [],
        },
      }),
    ]);

    expect(resultado.tramos).toEqual([
      { desde: 0, hasta: 10, aFavor: 1, enContra: 1 },
      { desde: 40, hasta: 50, aFavor: 0, enContra: 1 },
    ]);
    expect(resultado.porTiempo).toEqual([
      { tiempo: 1, aFavor: 1, enContra: 1 },
      { tiempo: 2, aFavor: 0, enContra: 1 },
    ]);
    expect(resultado.partidosConReloj).toBe(1);
  });

  it('cuenta los goles recibidos justo después de anotar', () => {
    const resultado = golesPorTramo([
      partido('p1', {
        cronologia: {
          goles: [gol(20, true), gol(22, false), gol(30, false)],
          titulares: [],
          cambios: [],
        },
      }),
    ]);

    expect(resultado.recibidosTrasAnotar).toBe(1);
  });

  it('los goles sin minuto se cuentan aparte, sin inventarles un tramo', () => {
    const resultado = golesPorTramo([
      partido('p1', { cronologia: { goles: [gol(null, true)], titulares: [], cambios: [] } }),
      partido('p2'),
    ]);

    expect(resultado.tramos).toEqual([]);
    expect(resultado.sinMinuto).toEqual({ aFavor: 1, enContra: 0 });
    expect(resultado.partidosConReloj).toBe(0);
    expect(resultado.confianza).toBe('baja');
  });
});

describe('masMenos', () => {
  it('reparte los goles según si el jugador estaba en cancha', () => {
    const resultado = masMenos(
      [
        partido('p1', {
          minutoFinal: 50,
          minutos: new Map([
            ['a', 25],
            ['b', 25],
          ]),
          cronologia: {
            // Sale A, entra B en el 25.
            titulares: ['a'],
            cambios: [{ sale: 'a', entra: 'b', minuto: 25 }],
            goles: [gol(10, true), gol(20, false), gol(30, false), gol(40, false), gol(null, true)],
          },
        }),
      ],
      'a',
    );

    expect(resultado).toEqual({
      conEl: { minutos: 25, aFavor: 1, enContra: 1 },
      sinEl: { minutos: 25, aFavor: 0, enContra: 2 },
      partidos: 1,
      confianza: 'baja',
    });
  });

  it('ignora los partidos sin reloj y en los que no jugó', () => {
    const resultado = masMenos(
      [
        partido('p1', { cronologia: { titulares: ['a'], cambios: [], goles: [gol(5, true)] } }),
        partido('p2', {
          minutoFinal: 50,
          minutos: new Map([['otro', 50]]),
          cronologia: { titulares: ['otro'], cambios: [], goles: [gol(5, true)] },
        }),
      ],
      'a',
    );

    expect(resultado.partidos).toBe(0);
    expect(resultado.conEl).toEqual({ minutos: 0, aFavor: 0, enContra: 0 });
  });
});

describe('calidadRegistro', () => {
  it('marca lo que nunca se registró y lo que se registra a veces', () => {
    const calidad = calidadRegistro([
      partido('p1', { notas: [nota('a', { tirosAlArco: 2, recuperaciones: 1 })] }),
      partido('p2', { notas: [nota('a', { tirosAfuera: 1 })] }),
      partido('p3', { notas: [nota('a', { tirosAlArco: 1 })] }),
    ]);
    const de = (jugada: string) => calidad.find((c) => c.jugada === jugada);

    expect(de('tiros')).toEqual({
      jugada: 'tiros',
      total: 4,
      partidosConRegistro: 3,
      estado: 'ok',
    });
    expect(de('recuperaciones')?.estado).toBe('irregular');
    expect(de('regates')?.estado).toBe('sin_registro');
  });
});

describe('rankingAjustado', () => {
  /** Un partido con reloj de 50' donde cada jugador tuvo sus minutos y su nota. */
  const partido = (
    id: string,
    jugadores: [string, number, Partial<NotaJugador>][],
    minutoFinal = 50,
  ): RendimientoPartido => ({
    partidoId: id,
    notas: jugadores.map(([jugadorId, , extra]) => nota(jugadorId, extra)),
    golesRecibidos: new Map(),
    minutos: new Map(jugadores.map(([jugadorId, minutos]) => [jugadorId, minutos])),
    minutoFinal,
  });

  it('el que hizo 1 gol en 10 minutos no encabeza: va aparte, con poca muestra', () => {
    const porPartido = [
      partido('p1', [
        ['a', 50, { goles: 1 }],
        ['b', 10, { goles: 1 }],
        ['c', 50, {}],
      ]),
      partido('p2', [
        ['a', 50, { goles: 2 }],
        ['c', 50, { goles: 1 }],
      ]),
      partido('p3', [
        ['a', 50, { goles: 1 }],
        ['c', 50, {}],
      ]),
    ];

    const ranking = rankingAjustado(porPartido, 'goles');

    expect(ranking).toMatchObject({ medida: 'cada60', minimo: 120, peso: 120 });
    expect(ranking.puestos.map((p) => p.jugadorId)).toEqual(['a', 'c']);
    // 4 goles en 150': 1.6 crudo; el ajuste lo acerca al promedio del equipo.
    expect(ranking.puestos[0]).toMatchObject({ conteo: 4, muestra: 150, cruda: 1.6 });
    expect(ranking.puestos[0].ajustada).toBeLessThan(1.6);
    expect(ranking.pocaMuestra).toEqual([
      expect.objectContaining({ jugadorId: 'b', cruda: 6, confianza: 'baja' }),
    ]);
  });

  it('a igual cifra cruda, el ajuste ordena primero al que tiene más muestra', () => {
    const porPartido = [
      partido('p1', [
        ['a', 50, { goles: 2 }],
        ['b', 50, { goles: 1 }],
        ['c', 50, {}],
      ]),
      partido('p2', [
        ['a', 50, { goles: 2 }],
        ['b', 50, { goles: 1 }],
        ['c', 50, {}],
      ]),
      partido('p3', [
        ['a', 50, {}],
        ['b', 50, {}],
        ['c', 50, {}],
      ]),
      partido('p4', [
        ['a', 50, {}],
        ['c', 50, {}],
      ]),
    ];

    // a: 4 goles en 200'; b: 2 en 150'. Crudo 1.2 y 0.8.
    const [primero, segundo] = rankingAjustado(porPartido, 'goles').puestos;

    expect(primero.jugadorId).toBe('a');
    expect(segundo.jugadorId).toBe('b');
  });

  it('precisión: 1 de 1 no le gana a 11 de 14; cuentan solo tiros, no minutos', () => {
    const porPartido = [
      partido(
        'p1',
        [
          ['a', 50, { goles: 6, tirosAlArco: 11, tirosAfuera: 3 }],
          ['b', 10, { tirosAlArco: 1 }],
          ['c', 50, { tirosAlArco: 3, tirosAfuera: 7 }],
          ['d', 50, { tirosAlArco: 3, tirosAfuera: 3 }],
        ],
        0,
      ),
    ];

    const ranking = rankingAjustado(porPartido, 'precision');

    expect(ranking).toMatchObject({ medida: 'porcentaje', minimo: 5 });
    expect(ranking.puestos.map((p) => [p.jugadorId, p.cruda])).toEqual([
      ['a', 78.6],
      ['d', 50],
      ['c', 30],
    ]);
    expect(ranking.pocaMuestra.map((p) => [p.jugadorId, p.cruda])).toEqual([['b', 100]]);

    // Definición: goles sobre tiros, con el gol contado como tiro al arco.
    expect(rankingAjustado(porPartido, 'definicion').puestos[0]).toMatchObject({
      jugadorId: 'a',
      conteo: 6,
      muestra: 14,
    });
  });

  it('sin reloj en ningún partido, las cantidades van por partido', () => {
    const porPartido = [
      partido(
        'p1',
        [
          ['a', 0, { goles: 1 }],
          ['b', 0, {}],
        ],
        0,
      ),
      partido(
        'p2',
        [
          ['a', 0, { goles: 1 }],
          ['b', 0, { goles: 1 }],
        ],
        0,
      ),
      partido(
        'p3',
        [
          ['a', 0, {}],
          ['b', 0, {}],
        ],
        0,
      ),
    ];

    const ranking = rankingAjustado(porPartido, 'goles');

    expect(ranking).toMatchObject({ medida: 'porPartido', minimo: 3 });
    expect(ranking.puestos.map((p) => [p.jugadorId, p.cruda])).toEqual([
      ['a', 0.7],
      ['b', 0.3],
    ]);
  });

  it('un partido sin reloj no entra en la tasa cada 60 pero sí en el total', () => {
    const ranking = rankingAjustado(
      [
        partido('p1', [['a', 50, { goles: 1, recuperaciones: 2 }]]),
        partido('p2', [['a', 0, { goles: 2, recuperaciones: 3 }]], 0),
      ],
      'goles',
    );

    expect(ranking.partidosSinReloj).toBe(1);
    expect(ranking.puestos[0]).toMatchObject({ conteo: 1, muestra: 50, total: 3 });
    expect(
      rankingAjustado(
        [
          partido('p1', [['a', 50, { recuperaciones: 2 }]]),
          partido('p2', [['a', 0, { recuperaciones: 3 }]], 0),
        ],
        'recuperaciones',
      ).puestos[0],
    ).toMatchObject({ conteo: 2, total: 5 });
  });

  it('en porcentaje no hay partidos fuera: el total es el mismo conteo', () => {
    const ranking = rankingAjustado(
      [partido('p1', [['a', 0, { goles: 1, tirosAlArco: 2, tirosAfuera: 1 }]], 0)],
      'precision',
    );

    expect(ranking.partidosSinReloj).toBe(0);
    expect(ranking.puestos[0]).toMatchObject({ conteo: 2, total: 2 });
  });

  it('si nadie llega al mínimo, se rankea a todos con el ajuste y nadie queda aparte', () => {
    const ranking = rankingAjustado(
      [
        partido('p1', [
          ['a', 50, { goles: 1 }],
          ['b', 10, { goles: 1 }],
        ]),
      ],
      'goles',
    );

    expect(ranking.pocaMuestra).toEqual([]);
    // 1 en 50' contra 1 en 10': el ajuste achica mucho más la de 10'.
    expect(ranking.puestos.map((p) => p.jugadorId)).toEqual(['b', 'a']);
    expect(ranking.puestos.every((p) => p.confianza === 'baja')).toBe(true);
  });
});

describe('rankingPorTotal', () => {
  const partido = (
    id: string,
    jugadores: [string, number, Partial<NotaJugador>][],
    minutoFinal = 50,
  ): RendimientoPartido => ({
    partidoId: id,
    notas: jugadores.map(([jugadorId, , extra]) => nota(jugadorId, extra)),
    golesRecibidos: new Map(),
    minutos:
      minutoFinal > 0 ? new Map(jugadores.map(([j, m]) => [j, m])) : new Map<string, number>(),
    minutoFinal,
  });

  it('ordena por total, aunque otro tenga mejor ritmo con pocos minutos', () => {
    // Como Santiago (2 en pocos minutos) y Jacob (8 en muchos).
    const ranking = rankingPorTotal(
      [
        partido('p1', [
          ['jacob', 50, { goles: 3 }],
          ['santi', 10, { goles: 2 }],
        ]),
        partido('p2', [['jacob', 50, { goles: 3 }]]),
      ],
      'goles',
    );

    expect(ranking.map((p) => [p.jugadorId, p.puesto, p.total])).toEqual([
      ['jacob', 1, 6],
      ['santi', 2, 2],
    ]);
    expect(ranking[1].cada60).toBe(12);
  });

  it('en un empate comparten el puesto y va primero el de mejor ritmo', () => {
    const ranking = rankingPorTotal(
      [
        partido('p1', [
          ['a', 50, { goles: 4 }],
          ['b', 50, { goles: 2 }],
          ['c', 20, { goles: 2 }],
          ['d', 50, { goles: 1 }],
        ]),
      ],
      'goles',
    );

    expect(ranking.map((p) => [p.jugadorId, p.puesto, p.empate])).toEqual([
      ['a', 1, false],
      ['c', 2, true],
      ['b', 2, true],
      ['d', 4, false],
    ]);
  });

  it('cuenta los partidos sin reloj en el total, no en el cada 60', () => {
    const ranking = rankingPorTotal(
      [
        partido('p1', [['a', 30, { goles: 1 }]]),
        partido(
          'p2',
          [
            ['a', 0, { goles: 2 }],
            ['b', 0, { goles: 1 }],
          ],
          0,
        ),
        partido('p3', [['c', 30, {}]]),
      ],
      'goles',
    );

    expect(ranking).toEqual([
      expect.objectContaining({
        jugadorId: 'a',
        total: 3,
        partidos: 2,
        minutosConReloj: 30,
        cada60: 2,
      }),
      // Solo jugó sin reloj: entra igual, sin ritmo.
      expect.objectContaining({ jugadorId: 'b', total: 1, minutosConReloj: 0, cada60: null }),
    ]);
  });
});

describe('evolucionMarcador', () => {
  const conGoles = (id: string, goles: GolCronologico[]): RendimientoPartido =>
    partido(id, { cronologia: { goles, titulares: [], cambios: [] } });

  it('ordena los goles por tiempo y minuto: quién marcó primero, remontadas y ventajas perdidas', () => {
    const { partidos } = evolucionMarcador(
      [
        // Cargados fuera de orden: el del rival fue primero (1.er tiempo).
        conGoles('remontada', [gol(5, true, 2), gol(20, false, 1), gol(10, true, 2)]),
        conGoles('se-escapo', [gol(3, true, 1), gol(30, false, 2), gol(35, false, 2)]),
        conGoles('cero', []),
      ],
      new Map([
        ['remontada', { propio: 2, rival: 1 }],
        ['se-escapo', { propio: 1, rival: 2 }],
        ['cero', { propio: 0, rival: 0 }],
      ]),
    );

    expect(partidos).toEqual([
      {
        partidoId: 'remontada',
        primerGol: 'rival',
        final: 'ganado',
        estuvoGanando: true,
        estuvoPerdiendo: true,
      },
      {
        partidoId: 'se-escapo',
        primerGol: 'propio',
        final: 'perdido',
        estuvoGanando: true,
        estuvoPerdiendo: true,
      },
      {
        partidoId: 'cero',
        primerGol: null,
        final: 'empatado',
        estuvoGanando: false,
        estuvoPerdiendo: false,
      },
    ]);
  });

  it('sin minutos solo entra si todos los goles son del mismo lado; si no suman el final, afuera', () => {
    const resultado = evolucionMarcador(
      [
        conGoles('goleada', [gol(null, true), gol(null, true)]),
        conGoles('mezclado', [gol(null, true), gol(null, false)]),
        conGoles('incompleto', [gol(4, true, 1)]),
      ],
      new Map([
        ['goleada', { propio: 2, rival: 0 }],
        ['mezclado', { propio: 1, rival: 1 }],
        ['incompleto', { propio: 3, rival: 0 }],
      ]),
    );

    expect(resultado.partidos.map((p) => [p.partidoId, p.primerGol])).toEqual([
      ['goleada', 'propio'],
    ]);
    expect(resultado.sinOrden).toEqual(['mezclado']);
    expect(resultado.incompletos).toEqual(['incompleto']);
  });
});
