import { tipoEventoEnum } from '../db/schema/enums';
import { EVENTO_SIN_PUBLICAR, resumirAportes, resumirHechos, textoDeGol } from './resumen';

describe('resumirHechos', () => {
  it('pone primero los aportes y al final faltas, tarjetas y autogoles', () => {
    expect(
      resumirHechos({
        autogol: 1,
        tarjeta_amarilla: 1,
        falta_cometida: 2,
        recuperacion: 4,
        asistencia: 1,
        gol: 1,
      }),
    ).toEqual(['1 gol', '1 asistencia', '4 recuperaciones', '2 faltas', '1 amarilla', '1 autogol']);
  });

  it('suma todos los goles, sean de penal o de tiro libre', () => {
    expect(resumirHechos({ gol: 1, gol_penal: 1, gol_tiro_libre: 1 })).toEqual(['3 goles']);
  });

  it('un cambio no es algo para mostrar', () => {
    expect(resumirHechos({ cambio: 2 })).toEqual([]);
    expect(resumirHechos(undefined)).toEqual([]);
  });

  it('todo lo demás que se carga en un partido tiene su texto', () => {
    for (const tipo of tipoEventoEnum.enumValues) {
      if (tipo === EVENTO_SIN_PUBLICAR) continue;
      expect(resumirHechos({ [tipo]: 1 })).toHaveLength(1);
    }
  });
});

it('al niño se le cuenta lo que sumó, no sus faltas ni tarjetas', () => {
  expect(
    resumirAportes({ gol: 1, falta_cometida: 2, falta_recibida: 1, tarjeta_roja: 1, autogol: 1 }),
  ).toEqual(['1 gol']);
});

describe('textoDeGol', () => {
  const nombres = new Map([['a', 'Tomás H.']]);

  it('dice el nombre solo de quien se puede ver', () => {
    expect(textoDeGol({ tipo: 'gol', jugadorId: 'a' }, nombres)).toBe('Tomás H.');
    expect(textoDeGol({ tipo: 'gol_penal', jugadorId: 'b' }, nombres)).toBe('Gol del equipo');
    expect(textoDeGol({ tipo: 'gol', jugadorId: null }, nombres)).toBe('Gol del equipo');
    expect(textoDeGol({ tipo: 'autogol', jugadorId: null }, nombres)).toBe('Autogol del rival');
  });
});
