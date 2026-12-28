import { ordenarSecciones } from './invitado-secciones';

describe('ordenarSecciones', () => {
  it('deja las que existen, sin repetir y en orden', () => {
    expect(ordenarSecciones(['partidos', 'plantilla', 'partidos'])).toEqual([
      'plantilla',
      'partidos',
    ]);
  });

  it('un valor desconocido no da acceso', () => {
    expect(ordenarSecciones(['todo', ''])).toEqual([]);
  });
});
