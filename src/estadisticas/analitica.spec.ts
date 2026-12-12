import type { NotaJugador } from '../eventos/puntaje';
import type { GolCronologico, RendimientoPartido } from '../resumen/resumen.service';
import {
  calidadDeTiro,
  calidadRegistro,
  cifrasPorSesenta,
  confianzaPorMuestra,
  golesPorTramo,
  masMenos,
  porSesenta,
} from './analitica';

const nota = (jugadorId: string, extra: Partial<NotaJugador> = {}): NotaJugador => ({
  jugadorId,
  nombre: jugadorId,
  dorsal: null,
  posicion: null,
  puntosBrutos: 0,
  nota: 6,
  goles: 0,
  asistencias: 0,
  amarillas: 0,
  rojas: 0,
  autogoles: 0,
  recuperaciones: 0,
  rechazos: 0,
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
  it('cuenta el gol como tiro al arco aunque no se haya cargado como tal', () => {
    expect(calidadDeTiro({ goles: 2, tirosAlArco: 0, tirosAfuera: 2 })).toEqual({
      tiros: 4,
      precision: 50,
      definicion: 50,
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
