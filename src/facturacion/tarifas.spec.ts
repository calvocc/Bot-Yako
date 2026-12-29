import {
  calcularFacturaAcademia,
  desglosePorTramos,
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

  it('calcula tramos progresivos y su desglose sin piso mínimo', () => {
    expect(totalPorTramos(0, 2500)).toBe(0);
    expect(totalPorTramos(1, 2500)).toBe(2500);
    expect(totalPorTramos(50, 2500)).toBe(125000);
    expect(totalPorTramos(100, 2500)).toBe(250000);
    expect(totalPorTramos(150, 2500)).toBe(350000);
    expect(totalPorTramos(300, 2500)).toBe(625000);

    expect(desglosePorTramos(150, 2500)).toEqual([
      { desde: 1, hasta: 100, cantidad: 100, precio: 2500, subtotal: 250000 },
      { desde: 101, hasta: 250, cantidad: 50, precio: 2000, subtotal: 100000 },
    ]);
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

  it('aplica precio especial, reparto 60/40 sobre lo cobrado (más becados por tramos) o tramos', () => {
    expect(
      calcularFacturaAcademia({
        cantidadNinos: 150,
        precioBase: 2500,
        precioEspecial: null,
      }),
    ).toEqual({
      cantidadNinos: 150,
      precioUnitario: 2333,
      total: 350000,
      modalidad: 'tramos',
      tramos: [
        { desde: 1, hasta: 100, cantidad: 100, precio: 2500, subtotal: 250000 },
        { desde: 101, hasta: 250, cantidad: 50, precio: 2000, subtotal: 100000 },
      ],
      ninosEnReparto: 0,
      totalReparto: 0,
    });

    // 100 niños activos: 95 con cobro de $5.000 (60% = $3.000 c/u) + 5 becados por tramos ($2.500 c/u)
    expect(
      calcularFacturaAcademia({
        cantidadNinos: 100,
        precioBase: 2500,
        precioEspecial: null,
        cobrosFamiliaPeriodo: Array.from({ length: 95 }, () => 5000),
      }),
    ).toEqual({
      cantidadNinos: 100,
      precioUnitario: 2975,
      total: 95 * 3000 + 5 * 2500,
      modalidad: 'reparto',
      tramos: [{ desde: 1, hasta: 100, cantidad: 5, precio: 2500, subtotal: 12500 }],
      ninosEnReparto: 95,
      totalReparto: 285000,
    });

    expect(
      calcularFacturaAcademia({
        cantidadNinos: 80,
        precioBase: 2500,
        precioEspecial: 1800,
        cobrosFamiliaPeriodo: Array.from({ length: 80 }, () => 5000),
      }),
    ).toEqual({
      cantidadNinos: 80,
      precioUnitario: 1800,
      total: 144000,
      modalidad: 'especial',
      tramos: [],
      ninosEnReparto: 0,
      totalReparto: 0,
    });
  });
});
