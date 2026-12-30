import { idDeCopia, jugadaQuePasa, mensajeParaAcademia } from './traspaso';

const ninos = new Map([
  ['jacob', 'jacob-2'],
  ['tomas', 'tomas-2'],
]);
const jugada = (dato: object) => ({
  tipo: 'gol',
  equipoOrigen: 'propio' as const,
  jugadorId: null,
  jugadorEntraId: null,
  ...dato,
});

describe('traspaso a la academia', () => {
  it('la copia tiene siempre el mismo id, distinto en cada equipo', () => {
    const id = idDeCopia('equipo-a', 'gol-1');
    expect(id).toBe(idDeCopia('equipo-a', 'gol-1'));
    expect(id).not.toBe(idDeCopia('equipo-b', 'gol-1'));
    expect(id).not.toBe(idDeCopia('equipo-a', 'gol-2'));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('el gol de quien no dio permiso pasa sin su nombre', () => {
    expect(jugadaQuePasa(jugada({ jugadorId: 'jacob' }), ninos)?.jugadorId).toBe('jacob-2');
    expect(jugadaQuePasa(jugada({ jugadorId: 'samuel' }), ninos)).toEqual({
      jugadorId: null,
      jugadorEntraId: null,
    });
  });

  it('lo demás de quien no dio permiso no pasa', () => {
    expect(jugadaQuePasa(jugada({ tipo: 'atajada', jugadorId: 'samuel' }), ninos)).toBeNull();
    expect(jugadaQuePasa(jugada({ tipo: 'atajada', jugadorId: 'tomas' }), ninos)).not.toBeNull();
  });

  it('un cambio necesita a los dos', () => {
    const cambio = (sale: string, entra: string) =>
      jugadaQuePasa(jugada({ tipo: 'cambio', jugadorId: sale, jugadorEntraId: entra }), ninos);
    expect(cambio('jacob', 'tomas')).toEqual({ jugadorId: 'jacob-2', jugadorEntraId: 'tomas-2' });
    expect(cambio('jacob', 'samuel')).toBeNull();
  });

  it('lo del rival siempre pasa', () => {
    expect(
      jugadaQuePasa(jugada({ tipo: 'tarjeta_roja', equipoOrigen: 'rival' }), ninos),
    ).not.toBeNull();
  });

  it('el mensaje dice cuántas familias son', () => {
    expect(mensajeParaAcademia('Tucanes', 9, 'https://x')).toContain('somos 9 familias');
    expect(mensajeParaAcademia('Tucanes', 1, 'https://x')).not.toContain('1 familia');
  });
});
