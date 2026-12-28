import { limpiarNombre } from './limpiar-nombre';

describe('limpiarNombre', () => {
  it('quita los caracteres que no se ven', () => {
    expect(limpiarNombre('\u200bAna\u2060 Ruiz\ufeff')).toBe('Ana Ruiz');
    expect(limpiarNombre('\u3164Leo\u2800')).toBe('Leo');
  });

  it('deja un solo espacio entre palabras y ninguno en las puntas', () => {
    expect(limpiarNombre('  Ana \u00a0  María\tRuiz ')).toBe('Ana María Ruiz');
  });

  it('conserva tildes, eñes, guiones y apóstrofos', () => {
    expect(limpiarNombre("Íñigo Peña-O'Neil")).toBe("Íñigo Peña-O'Neil");
  });

  it('queda vacío si solo había invisibles', () => {
    expect(limpiarNombre(' \u200b\u3164 ')).toBe('');
  });
});
