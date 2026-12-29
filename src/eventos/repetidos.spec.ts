import { type Anotado, buscarRepetido, confirmadoTras } from './repetidos';

const base = Date.parse('2026-03-07T14:00:00Z');
const en = (id: string, segundos: number, mas: Partial<Anotado> = {}): Anotado => ({
  id,
  tipo: 'gol',
  equipoOrigen: 'propio',
  jugadorId: 'jacob',
  jugadorEntraId: null,
  creadoEn: new Date(base + segundos * 1000),
  ...mas,
});
const tarde = { sinReloj: false, conDudas: true };

describe('buscarRepetido', () => {
  it('une lo que pasó en menos de un minuto, también un gol con otro autor', () => {
    expect(buscarRepetido(en('b', 40), [en('a', 0)], tarde)).toEqual({ id: 'a', como: 'unido' });
    expect(buscarRepetido(en('b', 40, { jugadorId: 'mateo' }), [en('a', 0)], tarde)).toEqual({
      id: 'a',
      como: 'unido',
    });
    const pase = { tipo: 'pase' as const };
    expect(buscarRepetido(en('b', 40, pase), [en('a', 0, pase)], tarde)?.como).toBe('unido');
    expect(
      buscarRepetido(en('b', 40, { ...pase, jugadorId: 'mateo' }), [en('a', 0, pase)], tarde),
    ).toBeNull();
  });

  it('pregunta por un gol que pudo ser el mismo, y solo por goles', () => {
    expect(buscarRepetido(en('b', 120), [en('a', 0)], tarde)?.como).toBe('duda');
    expect(buscarRepetido(en('b', 301), [en('a', 0)], tarde)).toBeNull();
    const otro = { jugadorId: 'mateo' };
    expect(buscarRepetido(en('b', 100, otro), [en('a', 0)], tarde)?.como).toBe('duda');
    expect(buscarRepetido(en('b', 130, otro), [en('a', 0)], tarde)).toBeNull();
    const rival = { equipoOrigen: 'rival' as const, jugadorId: null };
    expect(buscarRepetido(en('b', 200, rival), [en('a', 0, rival)], tarde)?.como).toBe('duda');
    const atajada = { tipo: 'atajada' as const };
    expect(buscarRepetido(en('b', 90, atajada), [en('a', 0, atajada)], tarde)).toBeNull();
  });

  it('no pregunta si ya veía el otro gol o si estaba en vivo', () => {
    expect(buscarRepetido(en('b', 120), [en('a', 0)], { ...tarde, vistos: ['a'] })).toBeNull();
    expect(buscarRepetido(en('b', 120), [en('a', 0)], { ...tarde, conDudas: false })).toBeNull();
  });

  it('un autogol del equipo es el mismo «Gol rival»', () => {
    const autogol = en('b', 10, { tipo: 'autogol' });
    const rival = en('a', 0, { equipoOrigen: 'rival', jugadorId: null });
    expect(buscarRepetido(autogol, [rival], tarde)?.como).toBe('unido');
    expect(buscarRepetido(autogol, [en('a', 0)], tarde)).toBeNull();
  });

  it('prefiere el del mismo niño y, entre esos, el más cercano', () => {
    const otros = [en('lejos', 0), en('cerca', 25), en('otro', 31, { jugadorId: 'mateo' })];
    expect(buscarRepetido(en('b', 30), otros, tarde)?.id).toBe('cerca');
  });

  it('sin reloj une lo que es del mismo niño, sin mirar la hora', () => {
    const modo = { sinReloj: true, conDudas: true };
    expect(buscarRepetido(en('b', 9_000), [en('a', 0)], modo)?.como).toBe('unido');
    expect(buscarRepetido(en('b', 0, { jugadorId: 'mateo' }), [en('a', 0)], modo)).toBeNull();
    // El tercero de Jacob, con los otros dos a la vista.
    expect(buscarRepetido(en('b', 0), [en('a', 0)], { ...modo, vistos: ['a'] })).toBeNull();
  });
});

describe('confirmadoTras', () => {
  const m = (propio: number, rival = 0) => ({ propio, rival });

  it('sigue a los goles, y no pasa por encima de lo que pusieron a mano', () => {
    expect(confirmadoTras(m(2), m(2), m(3))).toEqual(m(3));
    expect(confirmadoTras(m(3), m(3), m(2))).toEqual(m(2));
    // Pusieron 3 porque faltaba un gol, y después llegó.
    expect(confirmadoTras(m(3), m(2), m(3))).toEqual(m(3));
    expect(confirmadoTras(m(3), m(3), m(4, 1))).toEqual(m(4, 1));
  });
});
