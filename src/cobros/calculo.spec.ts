import { leerProntoPago } from './cobros.flujo';
import {
  condicionesMensualidad,
  descuentoDe,
  diasDeAtraso,
  estadoDeCuenta,
  leerDescuento,
  leerMonto,
  valorBaseDe,
  conArticulo,
} from './calculo';

const ENERO = { anio: 2027, mes: 1 };
const PRONTO = { porcentaje: 10, hastaDia: 5 };

describe('valor de la mensualidad', () => {
  it('usa el del equipo, el más alto si juega en dos, o el general', () => {
    expect(valorBaseDe(80000, [])).toBe(80000);
    expect(valorBaseDe(80000, [90000])).toBe(90000);
    expect(valorBaseDe(80000, [90000, 100000])).toBe(100000);
    expect(valorBaseDe(null, [])).toBeNull();
  });

  it('un equipo sin valor propio vale la general al comparar', () => {
    // Iniciación rebajada a 60.000 y Sub-9 con la general de 100.000: paga 100.000.
    expect(valorBaseDe(100000, [60000, null])).toBe(100000);
    expect(valorBaseDe(100000, [60000])).toBe(60000);
    expect(valorBaseDe(null, [null, 70000])).toBe(70000);
    expect(valorBaseDe(null, [null])).toBeNull();
  });

  it('aplica la beca, el porcentaje o el valor fijo del niño', () => {
    expect(descuentoDe(80000, null)).toBe(0);
    expect(descuentoDe(80000, { tipo: 'beca' })).toBe(80000);
    expect(descuentoDe(80000, { tipo: 'porcentaje', valor: 25 })).toBe(20000);
    expect(descuentoDe(80000, { tipo: 'valor_fijo', valor: 60000 })).toBe(20000);
    // Un valor fijo más alto que la base no cobra de más.
    expect(descuentoDe(80000, { tipo: 'valor_fijo', valor: 90000 })).toBe(0);
  });
});

describe('condiciones congeladas de la mensualidad', () => {
  it('mes anticipado: vence el día de la academia, pronto pago hasta su día', () => {
    expect(
      condicionesMensualidad({
        periodo: ENERO,
        valorBase: 80000,
        descuento: null,
        diaVencimiento: 10,
        prontoPago: PRONTO,
      }),
    ).toEqual({
      valorBase: 80000,
      descuentoNino: 0,
      valor: 80000,
      prontoPago: { porcentaje: 10, hasta: '2027-01-05', valor: 72000 },
      venceEn: '2027-01-10',
    });
  });

  it('el pronto pago se calcula sobre lo que queda después del descuento del niño', () => {
    const c = condicionesMensualidad({
      periodo: ENERO,
      valorBase: 80000,
      descuento: { tipo: 'porcentaje', valor: 50 },
      diaVencimiento: 10,
      prontoPago: PRONTO,
    });

    expect(c?.valor).toBe(40000);
    expect(c?.prontoPago?.valor).toBe(36000);
  });

  it('academia sin descuento por pronto pago', () => {
    expect(
      condicionesMensualidad({
        periodo: ENERO,
        valorBase: 80000,
        descuento: null,
        diaVencimiento: 10,
        prontoPago: null,
      })?.prontoPago,
    ).toBeNull();
  });

  it('con beca total no hay nada que cobrar', () => {
    expect(
      condicionesMensualidad({
        periodo: ENERO,
        valorBase: 80000,
        descuento: { tipo: 'beca' },
        diaVencimiento: 10,
        prontoPago: PRONTO,
      }),
    ).toBeNull();
  });
});

describe('estado de la cuenta con abonos', () => {
  const cuenta = {
    valor: 80000,
    venceEn: '2027-01-10',
    prontoPagoHasta: '2027-01-05',
    valorProntoPago: 72000,
  };

  it('pagada completa dentro del plazo: pronto pago con el descuento', () => {
    expect(estadoDeCuenta(cuenta, [{ monto: 72000, fecha: '2027-01-04' }], '2027-01-04')).toEqual({
      pagada: true,
      pagado: 72000,
      pagadaEn: '2027-01-04',
      modalidad: 'pronto_pago',
      descuentoAplicado: 8000,
    });
  });

  it('abonos que completan el valor con descuento antes de la fecha límite', () => {
    const estado = estadoDeCuenta(
      cuenta,
      [
        { monto: 40000, fecha: '2027-01-02' },
        { monto: 32000, fecha: '2027-01-05' },
      ],
      '2027-01-06',
    );

    expect(estado).toMatchObject({
      pagada: true,
      modalidad: 'pronto_pago',
      pagadaEn: '2027-01-05',
    });
  });

  it('después de la fecha límite hay que cubrir el valor completo; en fecha hasta el vencimiento', () => {
    const pagos = [
      { monto: 40000, fecha: '2027-01-03' },
      { monto: 32000, fecha: '2027-01-07' },
    ];

    expect(estadoDeCuenta(cuenta, pagos, '2027-01-07')).toEqual({
      pagada: false,
      pagado: 72000,
      saldo: 8000,
      enProntoPago: false,
      vencida: false,
    });

    expect(
      estadoDeCuenta(cuenta, [...pagos, { monto: 8000, fecha: '2027-01-09' }], '2027-01-09'),
    ).toMatchObject({ pagada: true, modalidad: 'en_fecha', descuentoAplicado: 0 });
  });

  it('completada después del vencimiento: tardío', () => {
    expect(
      estadoDeCuenta(cuenta, [{ monto: 80000, fecha: '2027-01-15' }], '2027-01-15'),
    ).toMatchObject({ pagada: true, modalidad: 'tardio', pagadaEn: '2027-01-15' });
  });

  it('sin pagos: en plazo muestra el saldo con descuento, después el completo y vencida', () => {
    expect(estadoDeCuenta(cuenta, [], '2027-01-03')).toMatchObject({
      saldo: 72000,
      enProntoPago: true,
      vencida: false,
    });
    expect(estadoDeCuenta(cuenta, [], '2027-01-11')).toMatchObject({
      saldo: 80000,
      enProntoPago: false,
      vencida: true,
    });
  });

  it('sin pronto pago congelado: solo cuenta el valor completo', () => {
    const sinDescuento = { ...cuenta, prontoPagoHasta: null, valorProntoPago: null };

    expect(
      estadoDeCuenta(sinDescuento, [{ monto: 72000, fecha: '2027-01-02' }], '2027-01-02'),
    ).toMatchObject({ pagada: false, saldo: 8000, enProntoPago: false });
  });

  it('cuenta los días de atraso', () => {
    expect(diasDeAtraso('2027-01-10', '2027-01-08')).toBe(0);
    expect(diasDeAtraso('2027-01-10', '2027-01-17')).toBe(7);
  });
});

describe('lo que escribe el admin', () => {
  it('entiende montos con puntos, comas o signo', () => {
    expect(leerMonto('80.000')).toBe(80000);
    expect(leerMonto('$80,000')).toBe(80000);
    expect(leerMonto('80000')).toBe(80000);
    expect(leerMonto('ochenta')).toBeNull();
    expect(leerMonto('-5')).toBeNull();
  });

  it('entiende beca, porcentaje, valor fijo y quitar', () => {
    expect(leerDescuento('Beca')).toEqual({ tipo: 'beca' });
    expect(leerDescuento('20%')).toEqual({ tipo: 'porcentaje', valor: 20 });
    expect(leerDescuento('60.000')).toEqual({ tipo: 'valor_fijo', valor: 60000 });
    expect(leerDescuento('quitar')).toBeNull();
    expect(leerDescuento('0%')).toBeUndefined();
    expect(leerDescuento('mucho')).toBeUndefined();
  });
});

describe('pronto pago escrito por el admin', () => {
  it('entiende "10% 5", "10 5", "10% hasta el 5" y "no"', () => {
    expect(leerProntoPago('10% 5')).toEqual({ porcentaje: 10, hastaDia: 5 });
    expect(leerProntoPago('10 5')).toEqual({ porcentaje: 10, hastaDia: 5 });
    expect(leerProntoPago('10% hasta el 5')).toEqual({ porcentaje: 10, hastaDia: 5 });
    expect(leerProntoPago('No')).toBeNull();
    expect(leerProntoPago('diez')).toBeUndefined();
  });
});

describe('fechas con artículo', () => {
  it('no dice "el hoy"', () => {
    expect(conArticulo('hoy')).toBe('hoy');
    expect(conArticulo('mañana')).toBe('mañana');
    expect(conArticulo('12 oct')).toBe('el 12 oct');
  });
});
