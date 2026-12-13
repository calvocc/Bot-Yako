import { temporadaActual } from './estadisticas.service';

describe('temporadaActual', () => {
  it('usa el año de Colombia, no el del servidor (UTC)', () => {
    // 31/12 a las 8 p. m. en Bogotá ya es 1/1 en UTC: sigue siendo la temporada que termina.
    expect(temporadaActual(new Date('2027-01-01T01:00:00Z'))).toBe(2026);
    // Pasada la medianoche de Bogotá (5 a. m. UTC), ya es la nueva.
    expect(temporadaActual(new Date('2027-01-01T05:00:00Z'))).toBe(2027);
  });
});
