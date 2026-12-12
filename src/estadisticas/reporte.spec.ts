import { temporadaDePrueba } from '../ia/testing/temporada-de-prueba';
import { formatearCambio, hechosDelReporte } from './reporte';

/** La temporada de prueba con 130' de Jacob por partido: alcanza para cada 60'. */
function conMinutos(minutos: number) {
  const datos = temporadaDePrueba();

  for (const partido of datos.porPartido) partido.minutos.set('j', minutos);

  return datos;
}

describe('hechosDelReporte', () => {
  it('en un campeonato compara cada 60 contra el otro torneo, consigo mismo', () => {
    const hechos = hechosDelReporte(
      conMinutos(130),
      { tipo: 'campeonato', competenciaId: 'c2' },
      'j',
      'Temporada 2026',
    );

    expect(hechos).toMatchObject({
      ambito: 'Copa Verano',
      partidosDelEquipo: 1,
      fila: { goles: 1, partidos: 1, minutos: 130 },
      torneos: [],
    });
    expect(hechos?.comparacion).toMatchObject({
      anterior: 'Liga del Atlántico',
      actual: 'Copa Verano',
    });
    // Liga: 4 goles en 260' (0.9); Copa: 1 en 130' (0.5).
    expect(hechos?.comparacion.filas.find((f) => f.jugada === 'Goles')).toEqual({
      jugada: 'Goles',
      antes: 0.9,
      ahora: 0.5,
      cambio: -0.4,
    });
    // Sin rechazos de ningún lado: la fila no aporta nada.
    expect(hechos?.comparacion.filas.map((f) => f.jugada)).not.toContain('Rechazos');
  });

  it('en la temporada compara la primera mitad de los partidos con la segunda', () => {
    const hechos = hechosDelReporte(conMinutos(130), { tipo: 'temporada' }, 'j', 'Temporada 2026');

    expect(hechos?.ambito).toBe('Temporada 2026');
    expect(hechos?.comparacion).toMatchObject({ anterior: '1ª mitad', actual: '2ª mitad' });
    expect(hechos?.torneos.map((t) => t.nombre)).toEqual(['Liga del Atlántico', 'Copa Verano']);
  });

  it('sin minutos suficientes de los dos lados no hay filas, pero sí hechos', () => {
    const hechos = hechosDelReporte(
      temporadaDePrueba(),
      { tipo: 'campeonato', competenciaId: 'c2' },
      'j',
      'Temporada 2026',
    );

    expect(hechos?.comparacion.filas).toEqual([]);
    expect(hechos?.cadaSesenta.goles).toBeNull();
    expect(hechos?.fila.goles).toBe(1);
  });

  it('quien no jugó en el ámbito no tiene reporte', () => {
    expect(hechosDelReporte(temporadaDePrueba(), { tipo: 'temporada' }, 't', 'T')).toBeNull();
  });

  it('el cambio va con signo, como en el diseño', () => {
    expect([0.9, -0.4, 0].map(formatearCambio)).toEqual(['+0.9', '−0.4', '0.0']);
  });
});
