import {
  calcularFacturaAcademia,
  minimoCobroFamilia,
  repartoCobroFamilia,
  totalPorTramos,
  tramosDeTarifa,
} from './tarifas';

describe('tarifas de Yako para academias', () => {
  it('deriva los 3 tramos progresivos desde el valor base', () => {
    expect(tramosDeTarifa(2500)).toEqual([
      { desde: 1, hasta: 100, precio: 2500 },
      { desde: 101, hasta: 250, precio: 2000 },
      { desde: 251, hasta: null, precio: 1500 },
    ]);
    expect(tramosDeTarifa(3000)).toEqual([
      { desde: 1, hasta: 100, precio: 3000 },
      { desde: 101, hasta: 250, precio: 2400 },
      { desde: 251, hasta: null, precio: 1800 },
    ]);
  });

  it('calcula tramos progresivos sin piso mínimo', () => {
    expect(totalPorTramos(0, 2500)).toBe(0);
    expect(totalPorTramos(1, 2500)).toBe(2500);
    expect(totalPorTramos(50, 2500)).toBe(125000);
    expect(totalPorTramos(100, 2500)).toBe(250000);
    expect(totalPorTramos(150, 2500)).toBe(350000);
    expect(totalPorTramos(300, 2500)).toBe(625000);
  });

  it('calcula el mínimo al padre y el reparto 60/40 garantizando el valor base para Yako', () => {
    expect(minimoCobroFamilia(2500, 60)).toBe(4200);
    expect(repartoCobroFamilia(4200, 60)).toEqual({
      valorFamilia: 4200,
      parteYako: 2520,
      parteAcademia: 1680,
    });
    expect(repartoCobroFamilia(5000, 60)).toEqual({
      valorFamilia: 5000,
      parteYako: 3000,
      parteAcademia: 2000,
    });
    expect(minimoCobroFamilia(3000, 60)).toBe(5000);
  });

  it('aplica precio especial, reparto 60/40 o tramos según la configuración de la academia', () => {
    expect(
      calcularFacturaAcademia({
        cantidadNinos: 150,
        precioBase: 2500,
        precioEspecial: null,
        sumarValorYako: false,
        valorYakoFamilia: null,
      }),
    ).toEqual({
      cantidadNinos: 150,
      precioUnitario: 2333,
      total: 350000,
      modalidad: 'tramos',
    });

    expect(
      calcularFacturaAcademia({
        cantidadNinos: 100,
        precioBase: 2500,
        precioEspecial: null,
        sumarValorYako: true,
        valorYakoFamilia: 5000,
      }),
    ).toEqual({
      cantidadNinos: 100,
      precioUnitario: 3000,
      total: 300000,
      modalidad: 'reparto',
    });

    expect(
      calcularFacturaAcademia({
        cantidadNinos: 80,
        precioBase: 2500,
        precioEspecial: 1800,
        sumarValorYako: true,
        valorYakoFamilia: 5000,
      }),
    ).toEqual({
      cantidadNinos: 80,
      precioUnitario: 1800,
      total: 144000,
      modalidad: 'especial',
    });
  });
});
