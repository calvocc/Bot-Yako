import {
  diasActivosEnPeriodo,
  fechaEfectivaInactivacion,
  ninosFacturables,
  periodoAnterior,
  periodoDe,
  periodoSiguiente,
  ultimoDia,
} from './periodos';

const MARZO = { anio: 2027, mes: 3 };
const ABRIL = { anio: 2027, mes: 4 };
const MAYO = { anio: 2027, mes: 5 };
const DESPUES = '2027-12-31';

describe('períodos', () => {
  it('calcula el último día de cada mes, con bisiestos', () => {
    expect(ultimoDia({ anio: 2027, mes: 2 })).toBe('2027-02-28');
    expect(ultimoDia({ anio: 2028, mes: 2 })).toBe('2028-02-29');
    expect(ultimoDia({ anio: 2026, mes: 12 })).toBe('2026-12-31');
  });

  it('cruza el año hacia adelante y hacia atrás', () => {
    expect(periodoSiguiente({ anio: 2026, mes: 12 })).toEqual({ anio: 2027, mes: 1 });
    expect(periodoAnterior({ anio: 2027, mes: 1 })).toEqual({ anio: 2026, mes: 12 });
    expect(periodoDe('2027-03-25')).toEqual(MARZO);
  });

  it('inactivar hoy aplica al cierre del mes', () => {
    expect(fechaEfectivaInactivacion('2027-03-25')).toBe('2027-03-31');
    expect(fechaEfectivaInactivacion('2027-04-30')).toBe('2027-04-30');
  });
});

describe('diasActivosEnPeriodo', () => {
  it('recorta los rangos al período y no cuenta días dos veces', () => {
    const rangos = [
      { desde: '2027-02-20', hasta: '2027-03-10' },
      { desde: '2027-03-05', hasta: '2027-03-12' },
    ];

    expect(diasActivosEnPeriodo(rangos, MARZO, DESPUES)).toBe(12);
  });

  it('un rango abierto llega solo hasta hoy', () => {
    expect(diasActivosEnPeriodo([{ desde: '2027-03-01', hasta: null }], MARZO, '2027-03-10')).toBe(
      10,
    );
  });

  it('un período que todavía no empezó no tiene días', () => {
    expect(diasActivosEnPeriodo([{ desde: '2027-03-01', hasta: null }], ABRIL, '2027-03-10')).toBe(
      0,
    );
  });
});

describe('ninosFacturables', () => {
  // El caso de Juan, sección 6.4 de docs/yako-saas-producto.md.
  const juan = {
    personaId: 'juan',
    rangos: [
      // Activado el 3 de marzo, inactivado el 25: sigue activo hasta el 31.
      { desde: '2027-03-03', hasta: '2027-03-31' },
      // Reactivado el 2 de abril, inactivado el 30: activo hasta el 30.
      { desde: '2027-04-02', hasta: '2027-04-30' },
    ],
  };

  it('Juan se cobra en marzo y en abril, y no en mayo', () => {
    expect(ninosFacturables([juan], MARZO, DESPUES)).toEqual([
      { personaId: 'juan', diasActivos: 29 },
    ]);
    expect(ninosFacturables([juan], ABRIL, DESPUES)).toEqual([
      { personaId: 'juan', diasActivos: 29 },
    ]);
    expect(ninosFacturables([juan], MAYO, DESPUES)).toEqual([]);
  });

  it('un solo día activo ya cuenta el mes', () => {
    const nino = { personaId: 'n', rangos: [{ desde: '2027-03-31', hasta: '2027-03-31' }] };

    expect(ninosFacturables([nino], MARZO, DESPUES)).toHaveLength(1);
  });

  it('activar e inactivar varias veces en el mes cobra una sola vez', () => {
    const nino = {
      personaId: 'n',
      rangos: [
        { desde: '2027-03-01', hasta: '2027-03-05' },
        { desde: '2027-03-10', hasta: '2027-03-12' },
        { desde: '2027-03-20', hasta: '2027-03-31' },
      ],
    };

    expect(ninosFacturables([nino], MARZO, DESPUES)).toEqual([{ personaId: 'n', diasActivos: 20 }]);
  });

  it('un niño que llega desde dos equipos se cobra una vez', () => {
    const rango = [{ desde: '2027-03-01', hasta: null }];

    expect(
      ninosFacturables(
        [
          { personaId: 'jacob', rangos: rango },
          { personaId: 'jacob', rangos: rango },
          { personaId: 'lucas', rangos: [] },
        ],
        MARZO,
        DESPUES,
      ),
    ).toEqual([{ personaId: 'jacob', diasActivos: 31 }]);
  });
});
