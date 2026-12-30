import { generarCodigoEquipo, normalizarCodigoEquipo } from './codigo-equipo';

describe('código del equipo de familias', () => {
  it('lleva una palabra del nombre y un final que no se adivina', () => {
    expect(generarCodigoEquipo('Club Los Tucanes')).toMatch(/^TUCANES-[B-Z2-9]{5}$/);
    expect(generarCodigoEquipo('Águilas del Norte')).toMatch(/^AGUILAS-/);
    expect(generarCodigoEquipo('Ñandúes')).toMatch(/^NANDUES-/);
    expect(generarCodigoEquipo('Ocelotes voladores')).toMatch(/^OCELOTES-/);
    expect(generarCodigoEquipo('F7')).toMatch(/^EQUIPO-/);
    const varios = new Set(Array.from({ length: 200 }, () => generarCodigoEquipo('Tucanes')));
    expect(varios.size).toBe(200);
  });

  it('lo entiende escrito de cualquier forma y pegado con el enlace', () => {
    for (const texto of [
      'TUCAN-4K8R7',
      ' tucan-4k8r7 ',
      'tucan 4k8r7',
      'Tucán4K8R7',
      'https://yako.futbol/e/TUCAN-4K8R7',
      'El código es TUCAN-4K8R7',
    ]) {
      expect(normalizarCodigoEquipo(texto)).toBe('TUCAN-4K8R7');
    }
    for (const texto of ['', 'TUCAN', 'TUCAN-48', 'TUCAN-4K8R7X9', '4K8R7']) {
      expect(normalizarCodigoEquipo(texto)).toBeNull();
    }
  });

  it('siempre reconoce los que genera', () => {
    for (const nombre of ['Tucanes', 'Los Halcones', 'Osos', 'F7', 'Jaguares Dorados']) {
      const codigo = generarCodigoEquipo(nombre);
      expect(normalizarCodigoEquipo(codigo.toLowerCase())).toBe(codigo);
    }
  });
});
