import {
  diasHasta,
  estadoCuenta,
  fechaSoloLectura,
  fechaVencimiento,
  periodoFacturable,
  primerPeriodoFacturable,
} from './cuenta';

const REGLAS = { diaVencimiento: 5, diaSoloLectura: 10 };

describe('gracia y primer mes facturado', () => {
  it('el primer mes cobrado es el siguiente al fin de la gracia', () => {
    expect(primerPeriodoFacturable('2027-02-14')).toEqual({ anio: 2027, mes: 3 });
    expect(primerPeriodoFacturable('2027-12-31')).toEqual({ anio: 2028, mes: 1 });
  });

  it('los meses de la gracia no se facturan; los siguientes sí', () => {
    const cuenta = { estado: 'gracia' as const, graciaHasta: '2027-02-14' };

    expect(periodoFacturable({ anio: 2027, mes: 1 }, cuenta)).toBe(false);
    expect(periodoFacturable({ anio: 2027, mes: 2 }, cuenta)).toBe(false);
    expect(periodoFacturable({ anio: 2027, mes: 3 }, cuenta)).toBe(true);
  });

  it('una cuenta exenta nunca se factura', () => {
    expect(periodoFacturable({ anio: 2030, mes: 1 }, { estado: 'exenta', graciaHasta: null })).toBe(
      false,
    );
  });
});

describe('fechas de la factura', () => {
  it('la factura de marzo vence el 5 de abril y bloquea desde el 10', () => {
    const vence = fechaVencimiento({ anio: 2027, mes: 3 }, REGLAS);

    expect(vence).toBe('2027-04-05');
    expect(fechaSoloLectura(vence, REGLAS)).toBe('2027-04-10');
  });

  it('la de diciembre vence en enero del año siguiente', () => {
    expect(fechaVencimiento({ anio: 2027, mes: 12 }, REGLAS)).toBe('2028-01-05');
  });

  it('cuenta los días que faltan', () => {
    expect(diasHasta('2027-04-02', '2027-04-05')).toBe(3);
    expect(diasHasta('2027-04-05', '2027-04-05')).toBe(0);
  });
});

describe('estadoCuenta', () => {
  const base = { exenta: false, graciaHasta: '2027-02-14', reglas: REGLAS };
  const marzo = [{ venceEn: '2027-04-05' }];

  it('en gracia mientras no termine', () => {
    expect(estadoCuenta({ ...base, pendientes: [], hoy: '2027-02-14' })).toBe('gracia');
    expect(estadoCuenta({ ...base, pendientes: [], hoy: '2027-02-15' })).toBe('al_dia');
  });

  it('al día hasta el vencimiento, vencida desde el 6, solo lectura desde el 10', () => {
    expect(estadoCuenta({ ...base, pendientes: marzo, hoy: '2027-04-05' })).toBe('al_dia');
    expect(estadoCuenta({ ...base, pendientes: marzo, hoy: '2027-04-06' })).toBe('vencida');
    expect(estadoCuenta({ ...base, pendientes: marzo, hoy: '2027-04-09' })).toBe('vencida');
    expect(estadoCuenta({ ...base, pendientes: marzo, hoy: '2027-04-10' })).toBe('solo_lectura');
  });

  it('al pagar (sin pendientes) vuelve a estar al día', () => {
    expect(estadoCuenta({ ...base, pendientes: [], hoy: '2027-04-20' })).toBe('al_dia');
  });

  it('al prorrogar una factura más allá de diaSoloLectura sale de solo lectura', () => {
    const prorrogada = [{ venceEn: '2027-04-22' }];
    expect(fechaSoloLectura('2027-04-22', REGLAS)).toBe('2027-04-27');
    expect(estadoCuenta({ ...base, pendientes: prorrogada, hoy: '2027-04-15' })).toBe('al_dia');
    expect(estadoCuenta({ ...base, pendientes: prorrogada, hoy: '2027-04-23' })).toBe('vencida');
    expect(estadoCuenta({ ...base, pendientes: prorrogada, hoy: '2027-04-27' })).toBe(
      'solo_lectura',
    );
  });

  it('una cuenta exenta nunca cambia, deba lo que deba', () => {
    expect(estadoCuenta({ ...base, exenta: true, pendientes: marzo, hoy: '2027-12-31' })).toBe(
      'exenta',
    );
  });

  it('una cuenta invitada nunca cambia ni se factura mientras siga invitada', () => {
    expect(
      estadoCuenta({
        ...base,
        exenta: false,
        invitada: true,
        pendientes: marzo,
        hoy: '2027-12-31',
      }),
    ).toBe('invitada');
    expect(
      periodoFacturable({ anio: 2027, mes: 6 }, { estado: 'invitada', graciaHasta: null }),
    ).toBe(false);
  });
});
