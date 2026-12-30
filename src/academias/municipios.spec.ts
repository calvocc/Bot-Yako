import { buscarMunicipios, describirMunicipio, esMunicipio, MUNICIPIOS } from './municipios';

const nombres = (texto: string) => buscarMunicipios(texto).map((m) => describirMunicipio(m.codigo));

describe('municipios', () => {
  it('están todos, con códigos únicos y su departamento', () => {
    expect(MUNICIPIOS).toHaveLength(1122);
    expect(new Set(MUNICIPIOS.map((m) => m.codigo)).size).toBe(1122);
    expect(MUNICIPIOS.every((m) => /^\d{5}$/.test(m.codigo) && m.nombre.length > 1)).toBe(true);
    expect(new Set(MUNICIPIOS.map((m) => m.departamento)).size).toBe(33);
    // Los dos primeros dígitos son el departamento.
    const porPrefijo = new Map(MUNICIPIOS.map((m) => [m.codigo.slice(0, 2), m.departamento]));
    expect(MUNICIPIOS.every((m) => porPrefijo.get(m.codigo.slice(0, 2)) === m.departamento)).toBe(
      true,
    );
  });

  it('encuentra sin tildes, por parte del nombre y con el departamento', () => {
    expect(nombres('medellin')).toEqual(['Medellín, Antioquia']);
    expect(nombres('BOGOTÁ')).toEqual(['Bogotá, D.C.']);
    expect(nombres('Rionegro, Antioquia')).toEqual(['Rionegro, Antioquia']);
    expect(nombres('la unión')).toHaveLength(4);
    expect(nombres('cali')).toContain('Santiago de Cali, Valle del Cauca');
    expect(nombres('cucuta')).toEqual(['San José de Cúcuta, Norte de Santander']);
    // Con el nombre exacto de unos, también salen los que empiezan igual.
    expect(nombres('san pedro')).toEqual(
      expect.arrayContaining(['San Pedro, Sucre', 'San Pedro de los Milagros, Antioquia']),
    );
    expect(nombres('  ')).toEqual([]);
    expect(nombres('xyz')).toEqual([]);
  });

  it('solo valen los códigos de la lista', () => {
    expect(esMunicipio('05615')).toBe(true);
    expect(esMunicipio('99999')).toBe(false);
    expect(describirMunicipio('99999')).toBe('');
  });
});
