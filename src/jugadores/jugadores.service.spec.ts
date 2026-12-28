import { parsearJugador, parsearNombreJugador } from './jugadores.service';

describe('parsearNombreJugador', () => {
  it('acepta un nombre', () => {
    expect(parsearNombreJugador('Jacob')).toBe('Jacob');
  });

  it('quita los caracteres invisibles que vienen al pegar', () => {
    expect(parsearNombreJugador('\u200b\u2060Samuel\u00a0 Ortiz\ufeff')).toBe('Samuel Ortiz');
    expect(parsearNombreJugador('\u200b\u3164')).toBeNull();
  });

  it('recorta espacios de los bordes y colapsa los del medio', () => {
    expect(parsearNombreJugador('  Jacob   Restrepo  ')).toBe('Jacob Restrepo');
  });

  it('rechaza vacío', () => {
    expect(parsearNombreJugador('   ')).toBeNull();
  });

  it('rechaza un número a secas: sería un dorsal, no un nombre', () => {
    expect(parsearNombreJugador('10')).toBeNull();
  });
});

describe('parsearJugador', () => {
  const HOY = '2026-12-15';

  it('acepta nombre, dorsal y fecha de nacimiento opcional', () => {
    expect(parsearJugador('Jacob, 10, 12/05/2015', HOY)).toEqual({
      nombre: 'Jacob',
      dorsal: 10,
      fechaNacimiento: '2015-05-12',
    });
    expect(parsearJugador('10 Jacob, 12/05/2015', HOY)).toEqual({
      nombre: 'Jacob',
      dorsal: 10,
      fechaNacimiento: '2015-05-12',
    });
    expect(parsearJugador('Jacob, 12/05/2015', HOY)).toEqual({
      nombre: 'Jacob',
      fechaNacimiento: '2015-05-12',
    });
  });

  it('mantiene los formatos clásicos sin fecha', () => {
    expect(parsearJugador('Jacob, 10', HOY)).toEqual({ nombre: 'Jacob', dorsal: 10 });
    expect(parsearJugador('10 Jacob', HOY)).toEqual({ nombre: 'Jacob', dorsal: 10 });
    expect(parsearJugador('Jacob', HOY)).toEqual({ nombre: 'Jacob' });
  });
});
