import {
  clasificarCoincidencia,
  detectarDuplicadosAcademia,
  estadoFusionado,
  fusionarRangosActivos,
  normalizarNombre,
} from './duplicados';

describe('normalizarNombre', () => {
  it('ignora mayúsculas, tildes y espacios extras', () => {
    expect(normalizarNombre('  José   Riaño  ')).toBe('jose riano');
    expect(normalizarNombre('JOSE RIANO')).toBe('jose riano');
  });
});

describe('clasificarCoincidencia', () => {
  it('marca nombre_y_fecha cuando nombre normalizado y fecha coinciden', () => {
    expect(
      clasificarCoincidencia(
        { nombre: 'José Riaño', fechaNacimiento: '2015-05-12' },
        { nombre: 'Jose Riano', fechaNacimiento: '2015-05-12' },
      ),
    ).toBe('nombre_y_fecha');
  });

  it('descarta dos homónimos con fechas de nacimiento distintas', () => {
    expect(
      clasificarCoincidencia(
        { nombre: 'Mateo García', fechaNacimiento: '2015-05-12' },
        { nombre: 'Mateo Garcia', fechaNacimiento: '2017-03-01' },
      ),
    ).toBeNull();
  });

  it('marca solo_nombre si al menos uno no tiene fecha de nacimiento', () => {
    expect(
      clasificarCoincidencia(
        { nombre: 'Mateo García', fechaNacimiento: '2015-05-12' },
        { nombre: 'Mateo García', fechaNacimiento: null },
      ),
    ).toBe('solo_nombre');
    expect(
      clasificarCoincidencia(
        { nombre: 'Mateo García', fechaNacimiento: null },
        { nombre: 'Mateo García', fechaNacimiento: null },
      ),
    ).toBe('solo_nombre');
  });

  it('devuelve null cuando el nombre es distinto aunque la fecha coincida', () => {
    expect(
      clasificarCoincidencia(
        { nombre: 'Mateo García', fechaNacimiento: '2015-05-12' },
        { nombre: 'Lucas García', fechaNacimiento: '2015-05-12' },
      ),
    ).toBeNull();
  });
});

describe('detectarDuplicadosAcademia', () => {
  it('prioriza nombre_y_fecha sobre solo_nombre y excluye fechas distintas', () => {
    const pares = detectarDuplicadosAcademia([
      { personaId: 'p1', nombre: 'Andrés', fechaNacimiento: null },
      { personaId: 'p2', nombre: 'Andres', fechaNacimiento: null },
      { personaId: 'p3', nombre: 'Mateo', fechaNacimiento: '2015-05-12' },
      { personaId: 'p4', nombre: 'Mateo', fechaNacimiento: '2015-05-12' },
      { personaId: 'p5', nombre: 'Mateo', fechaNacimiento: '2016-01-10' },
    ]);

    expect(pares).toEqual([
      {
        primero: { personaId: 'p3', nombre: 'Mateo', fechaNacimiento: '2015-05-12' },
        segundo: { personaId: 'p4', nombre: 'Mateo', fechaNacimiento: '2015-05-12' },
        coincidencia: 'nombre_y_fecha',
      },
      {
        primero: { personaId: 'p1', nombre: 'Andrés', fechaNacimiento: null },
        segundo: { personaId: 'p2', nombre: 'Andres', fechaNacimiento: null },
        coincidencia: 'solo_nombre',
      },
    ]);
  });
});

describe('fusionarRangosActivos', () => {
  it('fusiona dos rangos abiertos en uno solo desde la fecha más antigua', () => {
    expect(
      fusionarRangosActivos(
        [{ desde: '2027-03-01', hasta: null }],
        [{ desde: '2027-03-15', hasta: null }],
      ),
    ).toEqual([{ desde: '2027-03-01', hasta: null }]);
  });

  it('conserva rangos disjuntos y une rangos contiguos o solapados', () => {
    expect(
      fusionarRangosActivos(
        [
          { desde: '2027-01-01', hasta: '2027-01-31' },
          { desde: '2027-04-01', hasta: '2027-04-30' },
        ],
        [
          { desde: '2027-02-01', hasta: '2027-02-28' },
          { desde: '2027-04-15', hasta: null },
        ],
      ),
    ).toEqual([
      { desde: '2027-01-01', hasta: '2027-02-28' },
      { desde: '2027-04-01', hasta: null },
    ]);
  });
});

describe('estadoFusionado', () => {
  it('mantiene activo sin programación si alguna de las dos está activa plena', () => {
    expect(
      estadoFusionado(
        { estado: 'inactivo', inactivacionProgramadaPara: null },
        { estado: 'activo', inactivacionProgramadaPara: null },
      ),
    ).toEqual({ estado: 'activo', inactivacionProgramadaPara: null });

    expect(
      estadoFusionado(
        { estado: 'activo', inactivacionProgramadaPara: '2027-03-31' },
        { estado: 'activo', inactivacionProgramadaPara: null },
      ),
    ).toEqual({ estado: 'activo', inactivacionProgramadaPara: null });
  });

  it('conserva la fecha de inactivación programada si ninguna es activa plena', () => {
    expect(
      estadoFusionado(
        { estado: 'activo', inactivacionProgramadaPara: '2027-03-31' },
        { estado: 'inactivo', inactivacionProgramadaPara: null },
      ),
    ).toEqual({ estado: 'activo', inactivacionProgramadaPara: '2027-03-31' });
  });

  it('queda inactivo si ambas estaban inactivas', () => {
    expect(
      estadoFusionado(
        { estado: 'inactivo', inactivacionProgramadaPara: null },
        { estado: 'inactivo', inactivacionProgramadaPara: null },
      ),
    ).toEqual({ estado: 'inactivo', inactivacionProgramadaPara: null });
  });
});
