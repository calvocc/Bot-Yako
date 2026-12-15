import { textos } from './ninos';

describe('ninos', () => {
  it('el resumen solo menciona las inactivaciones programadas si hay', () => {
    expect(textos.resumen('Academia', 10, 0, 2)).not.toContain('⏳');
    expect(textos.resumen('Academia', 10, 1, 2)).toContain('al cierre del mes: 1');
  });

  it('explica que inactivar no es inmediato', () => {
    expect(textos.inactivacionProgramada('Juan', '2027-03-31')).toContain('sigue activo hasta');
  });

  it('el detalle dice desde cuándo deja de cobrarse', () => {
    expect(textos.detalle('Juan', 'activo', '2027-03-31', ['Sub-11'])).toContain('ya no se cobra');
    expect(textos.detalle('Juan', 'inactivo', null, [])).toContain('Sin equipo');
  });

  it('cada estado tiene su ícono', () => {
    expect(textos.icono('activo', false)).toBe('✅');
    expect(textos.icono('activo', true)).toBe('⏳');
    expect(textos.icono('inactivo', false)).toBe('⛔');
  });

  it('el resumen menciona posibles duplicados cuando hay', () => {
    expect(textos.resumen('Academia', 10, 0, 2, 0)).not.toContain('Posibles duplicados');
    expect(textos.resumen('Academia', 10, 0, 2, 2)).toContain('Posibles duplicados: 2');
  });

  it('confirmarFusion distingue coincidencia por nombre y fecha de solo nombre', () => {
    const f1 = {
      nombre: 'Mateo',
      estado: 'activo',
      equipos: ['Sub-11'],
      fechaNacimiento: '2015-05-12',
    };
    const f2 = {
      nombre: 'Mateo',
      estado: 'activo',
      equipos: ['Sub-13'],
      fechaNacimiento: '2015-05-12',
    };
    expect(textos.confirmarFusion(f1, f2, 'nombre_y_fecha')).toContain(
      'Coinciden en nombre y fecha de nacimiento',
    );
    expect(textos.confirmarFusion(f1, { ...f2, fechaNacimiento: null }, 'solo_nombre')).toContain(
      'Coinciden en nombre',
    );
  });
});
