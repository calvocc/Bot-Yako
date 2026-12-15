import { EVENTOS } from '../eventos/evento.tipos';
import type { EventoCargado } from '../eventos/eventos.service';
import { calcularNotas, type NotaJugador } from '../eventos/puntaje';
import type { Jugador } from '../jugadores/jugadores.service';
import type { Partido } from '../partidos/partido.mapper';
import type { RendimientoPartido } from '../resumen/resumen.service';
import { competenciasDe, filtrarPorAmbito, torneosDeJugador } from './ambito';
import {
  JUGADAS,
  mvpDe,
  rankingAjustadoDe,
  rankingDe,
  rendimientoDelAmbito,
  minutosPosibles,
  rankingMinutos,
  resultadosDe,
  rivalesDe,
  totalDe,
} from './rendimiento';

const jugador = (id: string, nombre: string, dorsal: number, extra: Partial<Jugador> = {}) =>
  ({ id, nombre, dorsal, activo: true, posicion: null, ...extra }) as Jugador;

const nota = (
  jugadorId: string,
  nombre: string,
  extra: Partial<NotaJugador> = {},
): NotaJugador => ({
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
  propio: number,
  rival: number,
  competencia: { id: string | null; nombre: string | null } = { id: null, nombre: null },
): Partido =>
  ({
    id,
    competenciaId: competencia.id,
    competenciaNombre: competencia.nombre,
    marcadorPropio: propio,
    marcadorRival: rival,
    marcadorPropioConfirmado: null,
    marcadorRivalConfirmado: null,
  }) as Partido;

const rendimiento = (
  partidoId: string,
  notas: NotaJugador[],
  minutos: Record<string, number> = {},
  minutoFinal = 0,
): RendimientoPartido => ({
  partidoId,
  notas,
  golesRecibidos: new Map(),
  minutos: new Map(Object.entries(minutos)),
  minutoFinal,
});

describe('rendimientoDelAmbito', () => {
  const plantilla = [
    jugador('j', 'Jacob', 10),
    jugador('a', 'Andrés', 7),
    jugador('t', 'Tomás', 1, { posicion: 'arquero' }),
  ];

  it('suma todas las jugadas, puntos y minutos solo de partidos con reloj', () => {
    const filas = rendimientoDelAmbito(plantilla, [
      rendimiento(
        'p1',
        [nota('j', 'Jacob', { goles: 2, tirosAlArco: 3, pases: 4, puntosBrutos: 6, nota: 9 })],
        { j: 40 },
        50,
      ),
      // Post partido: sin reloj, el partido cuenta pero sus minutos no.
      rendimiento('p2', [nota('j', 'Jacob', { goles: 1, regates: 2, puntosBrutos: 3, nota: 7 })]),
    ]);
    const jacob = filas.find((f) => f.jugadorId === 'j');

    expect(jacob).toMatchObject({
      partidos: 2,
      goles: 3,
      tirosAlArco: 3,
      pases: 4,
      regates: 2,
      puntos: 9,
      promedio: 8,
      minutos: 40,
      partidosConReloj: 1,
    });
    expect(filas.find((f) => f.jugadorId === 't')?.esArquero).toBe(true);
    // Sin partidos: está en la lista, sin promedio.
    expect(filas.find((f) => f.jugadorId === 'a')?.promedio).toBeNull();
  });

  it('el ranking de una jugada deja afuera a quien no la tiene', () => {
    const filas = rendimientoDelAmbito(plantilla, [
      rendimiento('p1', [
        nota('j', 'Jacob', { tirosAlArco: 1, tirosAfuera: 1 }),
        nota('a', 'Andrés', { tirosAlArco: 3 }),
      ]),
    ]);
    const tiros = JUGADAS.find((j) => j.id === 'tiros');

    if (!tiros) throw new Error('falta la jugada tiros');

    expect(rankingDe(filas, tiros).map(({ fila, valor }) => [fila.nombre, valor])).toEqual([
      ['Andrés', 3],
      ['Jacob', 2],
    ]);
    expect(totalDe(filas, 'tirosAlArco')).toBe(4);
  });

  it('el MVP es quien más puntos sumó, y no hay MVP sin puntaje positivo', () => {
    const filas = rendimientoDelAmbito(plantilla, [
      rendimiento('p1', [
        nota('j', 'Jacob', { puntosBrutos: 4 }),
        nota('a', 'Andrés', { puntosBrutos: 5 }),
      ]),
    ]);

    expect(mvpDe(filas)?.nombre).toBe('Andrés');
    expect(mvpDe(rendimientoDelAmbito(plantilla, []))).toBeNull();
  });
});

describe('resultados y ámbitos', () => {
  const liga = { id: 'c1', nombre: 'Liga' };
  const copa = { id: 'c2', nombre: 'Copa' };
  const partidos = [
    partido('p1', 2, 1, liga),
    partido('p2', 1, 1, liga),
    partido('p3', 0, 3, copa),
    partido('p4', 4, 0),
  ];

  it('cuenta G-E-P y goles desde los marcadores', () => {
    expect(resultadosDe(partidos)).toEqual({
      partidos: 4,
      ganados: 2,
      empatados: 1,
      perdidos: 1,
      golesFavor: 7,
      golesContra: 5,
    });
  });

  it('usa el marcador confirmado al cerrar, no el derivado de los eventos (C5)', () => {
    const confirmado = {
      ...partido('p9', 1, 0),
      marcadorPropioConfirmado: 2,
      marcadorRivalConfirmado: 2,
    } as Partido;

    expect(resultadosDe([confirmado])).toMatchObject({
      empatados: 1,
      golesFavor: 2,
      golesContra: 2,
    });
  });

  it('agrupa por campeonato, con los sin competencia aparte', () => {
    expect(competenciasDe(partidos)).toEqual([
      { id: 'c1', nombre: 'Liga', partidos: 2 },
      { id: 'c2', nombre: 'Copa', partidos: 1 },
      { id: null, nombre: 'Sin competencia', partidos: 1 },
    ]);
  });

  it('filtra por campeonato (también el grupo sin competencia) y por partido', () => {
    const ids = (lista: Partido[]) => lista.map((p) => p.id);

    expect(ids(filtrarPorAmbito(partidos, { tipo: 'temporada' }))).toEqual([
      'p1',
      'p2',
      'p3',
      'p4',
    ]);
    expect(ids(filtrarPorAmbito(partidos, { tipo: 'campeonato', competenciaId: 'c1' }))).toEqual([
      'p1',
      'p2',
    ]);
    expect(ids(filtrarPorAmbito(partidos, { tipo: 'campeonato', competenciaId: null }))).toEqual([
      'p4',
    ]);
    expect(ids(filtrarPorAmbito(partidos, { tipo: 'partido', partidoId: 'p3' }))).toEqual(['p3']);
  });

  it('desglosa a un jugador por campeonato, solo donde jugó', () => {
    const plantilla = [jugador('j1', 'Jacob', 10), jugador('j2', 'Tomás', 1)];
    const porPartido = [
      rendimiento('p1', [nota('j1', 'Jacob', { goles: 2, nota: 8 })], { j1: 40 }, 50),
      rendimiento('p2', [nota('j1', 'Jacob', { asistencias: 1, nota: 7 })]),
      rendimiento('p3', [nota('j2', 'Tomás')]),
      rendimiento('p4', [nota('j1', 'Jacob', { recuperaciones: 3, nota: 6 })]),
    ];

    expect(torneosDeJugador({ partidos, plantilla, porPartido }, 'j1')).toEqual([
      {
        nombre: 'Liga',
        partidos: 2,
        total: 2,
        minutos: 40,
        goles: 2,
        asistencias: 1,
        recuperaciones: 0,
        promedio: 7.5,
      },
      {
        nombre: 'Sin competencia',
        partidos: 1,
        total: 1,
        minutos: null,
        goles: 0,
        asistencias: 0,
        recuperaciones: 3,
        promedio: 6,
      },
    ]);
  });
});

describe('rivales y minutos', () => {
  const contra = (id: string, rival: string, fecha: string, propio: number, enContra: number) => ({
    ...partido(id, propio, enContra),
    rival,
    fecha,
  });

  it('junta al mismo rival escrito distinto y lo nombra como la última vez', () => {
    const rivales = rivalesDe([
      contra('p1', 'tigres ', '2026-03-01', 2, 0),
      contra('p2', 'Leones', '2026-03-08', 0, 1),
      contra('p3', 'Tigres  FC', '2026-03-10', 1, 1),
      contra('p4', 'Tigres', '2026-03-15', 3, 2),
    ]);

    expect(rivales.map((r) => [r.nombre, r.partidos, r.ganados, r.golesFavor])).toEqual([
      ['Tigres', 2, 2, 5],
      ['Leones', 1, 0, 0],
      ['Tigres  FC', 1, 0, 1],
    ]);
    expect(rivales[0].lista.map((p) => p.id)).toEqual(['p4', 'p1']);
  });

  it('el % de minutos es sobre los partidos con reloj, y quien no jugó no entra', () => {
    const porPartido = [
      rendimiento('p1', [nota('j', 'Jacob'), nota('a', 'Andrés')], { j: 50, a: 25 }, 50),
      rendimiento('p2', [nota('j', 'Jacob')]),
    ];
    const filas = rendimientoDelAmbito([jugador('n', 'Nuevo', 20)], porPartido);
    const posibles = minutosPosibles(porPartido);

    expect(posibles).toEqual({ minutos: 50, conReloj: 1, sinReloj: 1 });
    expect(
      rankingMinutos(filas, posibles.minutos).map(({ fila, porcentaje }) => [
        fila.nombre,
        fila.minutos,
        porcentaje,
      ]),
    ).toEqual([
      ['Jacob', 50, 100],
      ['Andrés', 25, 50],
    ]);
  });
});

describe('JUGADAS cubre los eventos', () => {
  const evento = (tipo: EventoCargado['tipo']): EventoCargado =>
    ({
      id: `ev-${tipo}`,
      tipo,
      equipoOrigen: 'propio',
      jugadorId: 'j',
      jugadorNombre: 'Jacob',
      jugadorDorsal: 10,
      jugadorPosicion: null,
      jugadorEntraId: null,
      minutoCalculado: null,
    }) as EventoCargado;

  it('cada evento del panel (menos Cambio) suma en su propia jugada del ranking', () => {
    // Las combinadas suman varios eventos; acá interesa que cada evento tenga
    // una jugada propia que lo cuente.
    const combinadas = new Set(['aportes', 'tiros', 'goles']);

    for (const { tipo } of EVENTOS.filter((e) => e.tipo !== 'cambio')) {
      const filas = rendimientoDelAmbito(
        [jugador('j', 'Jacob', 10)],
        [rendimiento('p1', calcularNotas([evento(tipo)]))],
      );
      const cuentan = JUGADAS.filter((j) => !combinadas.has(j.id) && j.valor(filas[0]) > 0);

      // El gol simple solo lo cuenta "Goles": es la excepción a "una propia".
      expect({ tipo, cuentan: cuentan.length > 0 || tipo === 'gol' }).toEqual({
        tipo,
        cuentan: true,
      });
    }
  });

  it('los goles de penal y de tiro libre cuentan en Goles y además aparte', () => {
    const filas = rendimientoDelAmbito(
      [jugador('j', 'Jacob', 10)],
      [rendimiento('p1', calcularNotas([evento('gol_penal'), evento('gol_tiro_libre')]))],
    );

    expect(filas[0]).toMatchObject({ goles: 2, golesPenal: 1, golesTiroLibre: 1 });
  });
});

describe('rankingAjustadoDe', () => {
  const plantilla = [
    jugador('a', 'Jacob', 10),
    jugador('b', 'Nuevo', 20),
    jugador('c', 'Tomás', 1),
  ];
  const porPartido = [
    rendimiento(
      'p1',
      [nota('a', 'Jacob', { goles: 2 }), nota('b', 'Nuevo', { goles: 1 }), nota('c', 'Tomás')],
      { a: 60, b: 10, c: 60 },
      60,
    ),
    rendimiento(
      'p2',
      [nota('a', 'Jacob', { goles: 1 }), nota('c', 'Tomás', { goles: 1 })],
      { a: 60, c: 60 },
      60,
    ),
  ];
  const datos = { porPartido, filas: rendimientoDelAmbito(plantilla, porPartido) };

  it('ordena por la cifra ajustada y separa a los que tienen pocos minutos', () => {
    const ranking = rankingAjustadoDe(datos, 'goles');

    expect(ranking).toMatchObject({ medida: 'cada60', minimo: 120, peso: 120 });
    expect(ranking.filas.map((f) => [f.nombre, f.dorsal, f.conteo, f.muestra])).toEqual([
      ['Jacob', 10, 3, 120],
      ['Tomás', 1, 1, 120],
    ]);
    // El ajuste acerca la cifra al promedio del equipo: menos que la cruda (1.5).
    expect(ranking.filas[0].valor).toBeLessThan(1.5);
    // Los de poca muestra muestran su cifra cruda: 1 gol en 10' = 6 cada 60'.
    expect(ranking.pocaMuestra).toEqual([
      { nombre: 'Nuevo', dorsal: 20, valor: 6, conteo: 1, muestra: 10 },
    ]);
  });

  it('los que no tienen la jugada no aparecen', () => {
    const ranking = rankingAjustadoDe(datos, 'asistencias');

    expect(ranking.filas).toEqual([]);
    expect(ranking.pocaMuestra).toEqual([]);
  });
});
