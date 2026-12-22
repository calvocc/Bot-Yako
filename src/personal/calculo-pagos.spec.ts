import {
  calcularEstadoTrasPagos,
  calcularTotalesLiquidacion,
  formatoComprobanteEgreso,
  rangoPeriodoPago,
  ultimoDiaDelMes,
  validarEsquemaPago,
} from './calculo-pagos';

describe('calculo-pagos (dominio puro de pagos a entrenadores)', () => {
  it('calcula rangos exactos de mes completo y quincenas, incluyendo años bisiestos', () => {
    expect(ultimoDiaDelMes(2024, 2)).toBe(29);
    expect(ultimoDiaDelMes(2026, 2)).toBe(28);

    expect(rangoPeriodoPago(2026, 12, 0)).toMatchObject({
      fechaInicio: '2026-12-01',
      fechaFin: '2026-12-31',
    });
    expect(rangoPeriodoPago(2026, 12, 1)).toMatchObject({
      fechaInicio: '2026-12-01',
      fechaFin: '2026-12-15',
    });
    expect(rangoPeriodoPago(2024, 2, 2)).toMatchObject({
      fechaInicio: '2024-02-16',
      fechaFin: '2024-02-29',
    });
  });

  it('valida coherencia de tarifas según modalidad', () => {
    expect(
      validarEsquemaPago({
        modalidad: 'fijo',
        valorFijo: 1_200_000,
        valorEntrenamiento: 0,
        valorPartido: 0,
        activo: true,
      }),
    ).toEqual({ ok: true });

    expect(
      validarEsquemaPago({
        modalidad: 'fijo',
        valorFijo: 0,
        valorEntrenamiento: 0,
        valorPartido: 0,
        activo: true,
      }).ok,
    ).toBe(false);

    expect(
      validarEsquemaPago({
        modalidad: 'por_actividad',
        valorFijo: 0,
        valorEntrenamiento: 35_000,
        valorPartido: 0,
        activo: true,
      }),
    ).toEqual({ ok: true });

    expect(
      validarEsquemaPago({
        modalidad: 'mixto',
        valorFijo: 600_000,
        valorEntrenamiento: 0,
        valorPartido: 0,
        activo: true,
      }).ok,
    ).toBe(false);

    // Un miembro marcado como inactivo en nómina (ej. voluntario) puede tener tarifas en 0
    expect(
      validarEsquemaPago({
        modalidad: 'fijo',
        valorFijo: 0,
        valorEntrenamiento: 0,
        valorPartido: 0,
        activo: false,
      }),
    ).toEqual({ ok: true });
  });

  it('calcula subtotales, bonos, descuentos y piso en cero para todas las modalidades', () => {
    expect(
      calcularTotalesLiquidacion({
        modalidad: 'fijo',
        valorFijo: 1_500_000,
        valorEntrenamiento: 50_000,
        valorPartido: 80_000,
        entrenamientos: 10,
        partidos: 4,
        ajustes: [{ tipo: 'bono', valor: 100_000 }],
      }),
    ).toEqual({
      subtotalFijo: 1_500_000,
      subtotalActividad: 0,
      totalBonos: 100_000,
      totalDescuentos: 0,
      totalNeto: 1_600_000,
    });

    expect(
      calcularTotalesLiquidacion({
        modalidad: 'mixto',
        valorFijo: 600_000,
        valorEntrenamiento: 30_000,
        valorPartido: 50_000,
        entrenamientos: 12,
        partidos: 3,
        ajustes: [
          { tipo: 'bono', valor: 80_000 },
          { tipo: 'descuento', valor: 120_000 },
        ],
      }),
    ).toEqual({
      subtotalFijo: 600_000,
      subtotalActividad: 510_000,
      totalBonos: 80_000,
      totalDescuentos: 120_000,
      totalNeto: 1_070_000,
    });

    // Descuento mayor al bruto nunca deja saldo negativo
    expect(
      calcularTotalesLiquidacion({
        modalidad: 'por_actividad',
        valorFijo: 0,
        valorEntrenamiento: 20_000,
        valorPartido: 0,
        entrenamientos: 2,
        partidos: 0,
        ajustes: [{ tipo: 'descuento', valor: 100_000 }],
      }).totalNeto,
    ).toBe(0);
  });

  it('resuelve estados tras abonos y formatea comprobantes EGR', () => {
    expect(calcularEstadoTrasPagos(500_000, 0)).toBe('aprobada');
    expect(calcularEstadoTrasPagos(500_000, 200_000)).toBe('parcial');
    expect(calcularEstadoTrasPagos(500_000, 500_000)).toBe('pagada');
    expect(calcularEstadoTrasPagos(0, 0)).toBe('pagada');
    expect(formatoComprobanteEgreso(7)).toBe('EGR-0007');
    expect(formatoComprobanteEgreso(1234)).toBe('EGR-1234');
  });
});
