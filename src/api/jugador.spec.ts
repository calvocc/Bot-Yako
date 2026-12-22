import type { FilaRendimiento } from '../estadisticas/rendimiento';
import { nombreDeAparato } from './accesos-jugador.service';
import {
  asistenciaPorMes,
  entrenosDelJugador,
  minutosPorPartido,
  promediosDestacados,
  rachaActual,
  resumenDeTemporada,
  resumirAsistencia,
} from './jugador';

const lista = (fecha: string, ...ids: string[]) => ({ fecha, presentes: new Set(ids) });

function fila(cambios: Partial<FilaRendimiento> = {}): FilaRendimiento {
  return {
    jugadorId: 'yo',
    nombre: 'Yo',
    dorsal: 7,
    esArquero: false,
    promedio: null,
    partidos: 0,
    puntos: 0,
    minutos: 0,
    partidosConReloj: 0,
    golesRecibidos: null,
    partidosAtajados: 0,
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
    ...cambios,
  };
}

describe('asistencia del jugador', () => {
  const listas = [
    lista('2026-02-03', 'otro'),
    lista('2026-02-10', 'otro'),
    lista('2026-03-03', 'yo', 'otro'),
    lista('2026-03-10', 'otro'),
    lista('2026-04-07', 'yo'),
    lista('2026-04-14', 'yo'),
  ];

  it('cuenta desde que llegó: su primer entreno o su primer partido', () => {
    expect(resumirAsistencia(entrenosDelJugador(listas, 'yo', null))).toEqual({
      presentes: 3,
      total: 4,
      porcentaje: 75,
    });
    expect(entrenosDelJugador(listas, 'yo', '2026-02-08')).toHaveLength(5);
    expect(entrenosDelJugador(listas, 'nuevo', null)).toEqual([]);
    expect(resumirAsistencia([]).porcentaje).toBeNull();
  });

  it('por mes, el más reciente primero, y la racha desde el último entreno', () => {
    const suyos = entrenosDelJugador(listas, 'yo', null);

    expect(asistenciaPorMes(suyos).map((m) => [m.mes, m.presentes, m.total])).toEqual([
      ['2026-04', 2, 2],
      ['2026-03', 1, 2],
    ]);
    expect(rachaActual(suyos)).toBe(2);
    expect(rachaActual([...suyos, { fecha: '2026-04-21', presente: false }])).toBe(0);
    expect(rachaActual([])).toBe(0);
  });
});

describe('promedios de la ficha', () => {
  it('las cuatro más destacadas con su promedio y su total', () => {
    const defensa = fila({
      partidos: 16,
      goles: 1,
      rechazos: 40,
      recuperaciones: 24,
      pases: 8,
      regates: 1,
    });

    expect(promediosDestacados(defensa)).toEqual([
      { campo: 'recuperaciones', nombre: 'Recuperaciones', porPartido: 1.5, total: 24 },
      { campo: 'rechazos', nombre: 'Rechazos', porPartido: 2.5, total: 40 },
      { campo: 'goles', nombre: 'Gol', porPartido: 0.1, total: 1 },
      { campo: 'pases', nombre: 'Pases', porPartido: 0.5, total: 8 },
    ]);
  });

  it('sin partidos no hay promedios, ni minutos sin reloj', () => {
    expect(promediosDestacados(fila())).toEqual([]);
    expect(minutosPorPartido(fila({ partidos: 3 }))).toBeNull();
    expect(minutosPorPartido(fila({ partidos: 3, partidosConReloj: 2, minutos: 51 }))).toBe(26);
  });

  it('junta sus equipos y pesa la nota por partidos', () => {
    const r = resumenDeTemporada([
      fila({ partidos: 3, promedio: 8, goles: 2, minutos: 90, partidosConReloj: 3 }),
      fila({ partidos: 1, promedio: 6, goles: 1 }),
    ]);

    expect(r).toEqual({ partidos: 4, minutos: 90, goles: 3, asistencias: 0, promedio: 7.5 });
    expect(resumenDeTemporada([])).toEqual({
      partidos: 0,
      minutos: null,
      goles: 0,
      asistencias: 0,
      promedio: null,
    });
  });
});

describe('nombreDeAparato', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone'],
    [
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile Safari/537.36',
      'Celular Android',
    ],
    ['Mozilla/5.0 (Linux; Android 14; SM-X200) Chrome/131.0 Safari/537.36', 'Tablet Android'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Computador Windows'],
    [undefined, 'Aparato sin nombre'],
  ])('%s', (ua, nombre) => {
    expect(nombreDeAparato(ua)).toBe(nombre);
  });
});
