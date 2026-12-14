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
});
