import { formatoSchema } from '../formato/config';
import {
  calcularFiguras,
  calcularGoleadores,
  calcularTabla,
  calcularVallaMenosVencida,
  combinarEventosOficiales,
  compararPlanillas,
  nombreCortoMenor,
  type EventoPlanillaTorneo,
  type PartidoEstadisticaEntrada,
  type PartidoTablaEntrada,
} from './index';

const formatoBase = formatoSchema.parse({ inicio: 'grupos', grupos: 1, pasan: 2 });

const ev = (
  lado: 'local' | 'visitante',
  tipo: EventoPlanillaTorneo['tipo'],
  jugadorNombre: string,
  jugadorId: string | null = null,
): EventoPlanillaTorneo => ({
  lado,
  tipo,
  minuto: 10,
  tiempo: 1,
  jugadorId,
  jugadorNombre,
});

describe('torneos/resultados — funciones puras (4A-3)', () => {
  it('formatea nombres cortos de menores según Ley 1581', () => {
    expect(nombreCortoMenor('Samuel Rodríguez')).toBe('Samuel R.');
    expect(nombreCortoMenor('  Juan   Pérez Gómez ')).toBe('Juan P.');
    expect(nombreCortoMenor('Mateo')).toBe('Mateo');
  });

  it('compara planillas (sin planillas, una, coinciden, difieren)', () => {
    expect(compararPlanillas([]).estado).toBe('sin_planillas');
    expect(
      compararPlanillas([{ fuente: 'local', golesLocal: 2, golesVisitante: 1, eventos: [] }])
        .estado,
    ).toBe('una_planilla');
    expect(
      compararPlanillas([
        { fuente: 'local', golesLocal: 2, golesVisitante: 1, eventos: [] },
        { fuente: 'visitante', golesLocal: 2, golesVisitante: 1, eventos: [] },
      ]).estado,
    ).toBe('coinciden');
    const dif = compararPlanillas([
      { fuente: 'local', golesLocal: 2, golesVisitante: 1, eventos: [] },
      { fuente: 'visitante', golesLocal: 2, golesVisitante: 2, eventos: [] },
    ]);
    expect(dif.estado).toBe('difieren');
    expect(dif.diferencias[0]).toContain('Local: 2-1');
    expect(dif.diferencias[0]).toContain('Visitante: 2-2');
  });

  it('combina eventos propios de ambos equipos cuando sus planillas coinciden en marcador', () => {
    const planillaLocal = {
      fuente: 'local' as const,
      golesLocal: 1,
      golesVisitante: 2,
      eventos: [ev('local', 'gol', 'Lucas M.', 'j-loc')],
    };
    const planillaVisitante = {
      fuente: 'visitante' as const,
      golesLocal: 1,
      golesVisitante: 2,
      eventos: [
        ev('visitante', 'gol', 'Samuel R.', 'j-vis'),
        ev('visitante', 'gol', 'Samuel R.', 'j-vis'),
      ],
    };
    const combinados = combinarEventosOficiales(planillaLocal, [planillaLocal, planillaVisitante]);
    expect(combinados.map((e) => `${e.lado}:${e.jugadorNombre}`)).toEqual([
      'local:Lucas M.',
      'visitante:Samuel R.',
      'visitante:Samuel R.',
    ]);

    // Si los marcadores difieren, no mezcla eventos de la otra planilla.
    const distinta = { ...planillaVisitante, golesVisitante: 3 };
    const sinMezclar = combinarEventosOficiales(planillaLocal, [planillaLocal, distinta]);
    expect(sinMezclar.map((e) => e.jugadorNombre)).toEqual(['Lucas M.']);
  });

  it('ordena la tabla aplicando desempates en el orden configurado (incluyendo duelo directo y tarjetas)', () => {
    const equipos = [
      { inscripcionId: 'a', nombre: 'Alfa', orden: 1 },
      { inscripcionId: 'b', nombre: 'Beta', orden: 2 },
      { inscripcionId: 'c', nombre: 'Gamma', orden: 3 },
    ];
    // Alfa y Beta terminan con 3 pts, DG 0, GF 2 cada uno, pero Beta le ganó a Alfa 2-1.
    const partidos: PartidoTablaEntrada[] = [
      {
        id: 'p1',
        localId: 'a',
        visitanteId: 'b',
        golesLocal: 1,
        golesVisitante: 2,
        estado: 'confirmado',
        eventosOficiales: [],
      },
      {
        id: 'p2',
        localId: 'a',
        visitanteId: 'c',
        golesLocal: 1,
        golesVisitante: 0,
        estado: 'confirmado',
        eventosOficiales: [],
      },
      {
        id: 'p3',
        localId: 'b',
        visitanteId: 'c',
        golesLocal: 0,
        golesVisitante: 1,
        estado: 'confirmado',
        eventosOficiales: [],
      },
    ];

    const tabla = calcularTabla(equipos, partidos, formatoBase);
    // Todos tienen 3 pts y DG 0; Alfa y Beta tienen GF 2 (Gamma GF 1), y en duelo directo Beta ganó a Alfa.
    expect(tabla.map((f) => [f.nombre, f.pts, f.gf, f.destino])).toEqual([
      ['Beta', 3, 2, 'C1'],
      ['Alfa', 3, 2, 'C1'],
      ['Gamma', 3, 1, 'eliminado'],
    ]);

    // Con menos_tarjetas antes que duelo_directo, gana quien tenga menos tarjetas.
    const conTarjetas: PartidoTablaEntrada[] = [
      {
        ...partidos[0],
        eventosOficiales: [ev('visitante', 'tarjeta_roja', 'Jugador B')],
      },
      partidos[1],
      partidos[2],
    ];
    const tablaFairPlay = calcularTabla(equipos, conTarjetas, {
      ...formatoBase,
      desempates: [
        'puntos',
        'diferencia_gol',
        'goles_favor',
        'menos_tarjetas',
        'duelo_directo',
        'sorteo',
      ],
    });
    expect(tablaFairPlay.map((f) => f.nombre)).toEqual(['Alfa', 'Beta', 'Gamma']);
  });

  it('cuenta walkover en la tabla pero lo excluye de goleadores, valla y figura', () => {
    const equipos = [
      { inscripcionId: 'a', nombre: 'Halcones', orden: 1 },
      { inscripcionId: 'b', nombre: 'Tigres', orden: 2 },
    ];
    const mapa = new Map(equipos.map((e) => [e.inscripcionId, e.nombre]));
    const partidos: PartidoEstadisticaEntrada[] = [
      {
        id: 'p1',
        ronda: 1,
        localId: 'a',
        visitanteId: 'b',
        golesLocal: 3,
        golesVisitante: 0,
        estado: 'walkover',
        eventosOficiales: [ev('local', 'gol', 'Fantasma X')],
      },
      {
        id: 'p2',
        ronda: 2,
        localId: 'a',
        visitanteId: 'b',
        golesLocal: 2,
        golesVisitante: 1,
        estado: 'confirmado',
        eventosOficiales: [
          ev('local', 'gol', 'Samuel Rodríguez'),
          ev('local', 'gol_penal', 'Samuel Rodríguez'),
          ev('local', 'asistencia', 'Mateo López'),
          ev('visitante', 'gol', 'Kevin Torres'),
        ],
      },
    ];

    const tabla = calcularTabla(equipos, partidos, formatoBase);
    expect(tabla[0]).toMatchObject({ nombre: 'Halcones', pj: 2, gf: 5, gc: 1, pts: 6 });

    const goleadores = calcularGoleadores(partidos, mapa);
    expect(goleadores).toEqual([
      {
        posicion: 1,
        jugadorId: null,
        nombre: 'Samuel R.',
        inscripcionId: 'a',
        equipo: 'Halcones',
        goles: 2,
        partidos: 1,
      },
      {
        posicion: 2,
        jugadorId: null,
        nombre: 'Kevin T.',
        inscripcionId: 'b',
        equipo: 'Tigres',
        goles: 1,
        partidos: 1,
      },
    ]);

    const valla = calcularVallaMenosVencida(partidos, mapa, new Map([['a', 'Tomás Vargas']]));
    // Solo cuenta p2 (1 partido cada uno, no los 3-0 del walkover).
    expect(valla[0]).toMatchObject({
      equipo: 'Halcones',
      arquero: 'Tomás V.',
      golesRecibidos: 1,
      partidos: 1,
      promedio: 1,
    });
    expect(valla[1]).toMatchObject({
      equipo: 'Tigres',
      golesRecibidos: 2,
      partidos: 1,
      promedio: 2,
    });

    const { figuraFecha, figuraTorneo } = calcularFiguras(partidos, mapa);
    expect(figuraFecha?.nombre).toBe('Samuel R.');
    expect(figuraFecha?.ronda).toBe(2);
    expect(figuraTorneo?.goles).toBe(2);
  });
});
