import { leerProntoPago } from './cobros.flujo';
import {
  condicionesMensualidad,
  descuentoDe,
  diasDeAtraso,
  estadoDeCuenta,
  historialDe,
  leerDescuento,
  leerMonto,
  valorBaseDe,
  conArticulo,
  leerFechaPago,
  leerVencimiento,
  recordatorioDe,
  suelePagarTarde,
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
      valorYako: 0,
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

  describe('con el valor de Yako sumado', () => {
    it('va en una línea aparte, dentro del valor, y el pronto pago no lo descuenta', () => {
      expect(
        condicionesMensualidad({
          periodo: ENERO,
          valorBase: 80000,
          descuento: null,
          diaVencimiento: 10,
          prontoPago: PRONTO,
          valorYako: 5000,
        }),
      ).toEqual({
        valorBase: 80000,
        descuentoNino: 0,
        valorYako: 5000,
        valor: 85000,
        // 10% de 80.000, más los 5.000 completos.
        prontoPago: { porcentaje: 10, hasta: '2027-01-05', valor: 77000 },
        venceEn: '2027-01-10',
      });
    });

    it('con descuento del niño, Yako se suma completo', () => {
      const c = condicionesMensualidad({
        periodo: ENERO,
        valorBase: 80000,
        descuento: { tipo: 'porcentaje', valor: 50 },
        diaVencimiento: 10,
        prontoPago: null,
        valorYako: 5000,
      });

      expect(c?.valor).toBe(45000);
      expect(c?.valorYako).toBe(5000);
    });

    it('a un niño becado no se le cobra nada, tampoco Yako', () => {
      expect(
        condicionesMensualidad({
          periodo: ENERO,
          valorBase: 80000,
          descuento: { tipo: 'beca' },
          diaVencimiento: 10,
          prontoPago: null,
          valorYako: 5000,
        }),
      ).toBeNull();
    });

    it('sin descuento real sobre la mensualidad no se ofrece pronto pago', () => {
      expect(
        condicionesMensualidad({
          periodo: ENERO,
          valorBase: 4,
          descuento: null,
          diaVencimiento: 10,
          prontoPago: PRONTO,
          valorYako: 5000,
        })?.prontoPago,
      ).toBeNull();
    });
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

describe('fecha real del pago', () => {
  const HOY = '2026-12-15';

  it('entiende hoy, ayer, un día suelto y una fecha', () => {
    expect(leerFechaPago('hoy', HOY)).toBe(HOY);
    expect(leerFechaPago('Ayer', HOY)).toBe('2026-12-14');
    expect(leerFechaPago('3', HOY)).toBe('2026-12-03');
    expect(leerFechaPago('15', HOY)).toBe(HOY);
    expect(leerFechaPago('28/11', HOY)).toBe('2026-11-28');
  });

  it('un día suelto que todavía no llegó es del mes anterior', () => {
    expect(leerFechaPago('20', HOY)).toBe('2026-11-20');
    expect(leerFechaPago('31', '2027-01-05')).toBe('2026-12-31');
    // El 31 de noviembre no existe.
    expect(leerFechaPago('31', HOY)).toBeNull();
  });

  it('no acepta fechas futuras ni de hace más de 90 días', () => {
    expect(leerFechaPago('mañana', HOY)).toBeNull();
    expect(leerFechaPago('20/12', HOY)).toBeNull();
    expect(leerFechaPago('16/09', HOY)).toBe('2026-09-16');
    expect(leerFechaPago('15/09', HOY)).toBeNull();
    expect(leerFechaPago('pronto', HOY)).toBeNull();
  });
});

describe('vencimiento de un cobro puntual', () => {
  const HOY = '2026-12-15';

  it('un día suelto es el próximo, hoy incluido', () => {
    expect(leerVencimiento('20', HOY)).toBe('2026-12-20');
    expect(leerVencimiento('15', HOY)).toBe(HOY);
    expect(leerVencimiento('5', HOY)).toBe('2027-01-05');
    expect(leerVencimiento('mañana', HOY)).toBe('2026-12-16');
  });

  it('con mes y sin año va hacia adelante, hasta un año', () => {
    expect(leerVencimiento('10/07', HOY)).toBe('2027-07-10');
    expect(leerVencimiento('14/12', HOY)).toBe('2027-12-14');
    expect(leerVencimiento('16/12', HOY)).toBe('2026-12-16');
  });

  it('con mes elige el año más cercano y no acepta fechas pasadas', () => {
    expect(leerVencimiento('10/01', HOY)).toBe('2027-01-10');
    expect(leerVencimiento('ayer', HOY)).toBeNull();
    expect(leerVencimiento('1/12/2026', HOY)).toBeNull();
    expect(leerVencimiento('20/12/2027', HOY)).toBeNull();
  });
});

describe('recordatorios', () => {
  const cuenta = { venceEn: '2027-01-10', prontoPagoHasta: '2027-01-05', creadaEn: '2027-01-01' };
  const pendiente = (hoy: string) =>
    estadoDeCuenta({ ...cuenta, valor: 100000, valorProntoPago: 90000 }, [], hoy);
  const tipo = (hoy: string) => recordatorioDe(cuenta, pendiente(hoy), hoy);

  it('avisa del pronto pago en sus últimos tres días', () => {
    expect(tipo('2027-01-02')).toBeNull();
    expect(tipo('2027-01-03')).toBe('pronto_pago');
    expect(tipo('2027-01-05')).toBe('pronto_pago');
  });

  it('avisa del vencimiento el día anterior y ese día', () => {
    expect(tipo('2027-01-06')).toBeNull();
    expect(tipo('2027-01-09')).toBe('vence');
    expect(tipo('2027-01-10')).toBe('vence');
  });

  it('avisa del atraso a los 3, 10 y 30 días', () => {
    expect(tipo('2027-01-12')).toBeNull();
    expect(tipo('2027-01-13')).toBe('atraso_3');
    expect(tipo('2027-01-20')).toBe('atraso_10');
    expect(tipo('2027-02-09')).toBe('atraso_30');
    expect(tipo('2027-06-01')).toBe('atraso_30');
  });

  it('nada si está pagada o si la cuenta se creó hoy', () => {
    const pagada = estadoDeCuenta(
      { ...cuenta, valor: 100000, valorProntoPago: 90000 },
      [{ monto: 90000, fecha: '2027-01-02' }],
      '2027-01-09',
    );
    expect(recordatorioDe(cuenta, pagada, '2027-01-09')).toBeNull();
    expect(
      recordatorioDe({ ...cuenta, creadaEn: '2027-01-05' }, pendiente('2027-01-05'), '2027-01-05'),
    ).toBeNull();
  });

  it('sin pronto pago, avisa del vencimiento', () => {
    const sinPronto = { venceEn: '2027-01-10', prontoPagoHasta: null, creadaEn: '2027-01-01' };
    const estado = estadoDeCuenta(
      { ...sinPronto, valor: 100000, valorProntoPago: null },
      [],
      '2027-01-09',
    );
    expect(recordatorioDe(sinPronto, estado, '2027-01-09')).toBe('vence');
  });
});

describe('saldo con un pago anotado tarde', () => {
  const cuenta = {
    valor: 80000,
    venceEn: '2027-03-10',
    prontoPagoHasta: '2027-03-05',
    valorProntoPago: 72000,
  };

  it('nunca es negativo: si ya abonaron después del plazo, el tope es el valor completo', () => {
    // El 7 abonaron 75.000; el 8 anotan un abono olvidado del 4.
    const alDia4 = estadoDeCuenta(cuenta, [{ monto: 75000, fecha: '2027-03-07' }], '2027-03-04');
    expect(alDia4).toMatchObject({ pagada: false, saldo: 5000, enProntoPago: false });

    const despues = estadoDeCuenta(
      cuenta,
      [
        { monto: 75000, fecha: '2027-03-07' },
        { monto: 5000, fecha: '2027-03-04' },
      ],
      '2027-03-08',
    );
    expect(despues).toMatchObject({ pagada: true, modalidad: 'en_fecha', pagadaEn: '2027-03-07' });
  });

  it('el saldo de un día dentro del plazo cierra la cuenta al pagarlo', () => {
    // El 7 abonaron 40.000; el saldo al día 4 es lo que falta del valor completo.
    const alDia4 = estadoDeCuenta(cuenta, [{ monto: 40000, fecha: '2027-03-07' }], '2027-03-04');
    expect(alDia4).toMatchObject({ pagada: false, saldo: 40000 });

    const despues = estadoDeCuenta(
      cuenta,
      [
        { monto: 40000, fecha: '2027-03-07' },
        { monto: 40000, fecha: '2027-03-04' },
      ],
      '2027-03-08',
    );
    expect(despues).toMatchObject({ pagada: true });
  });

  it('sin pagos posteriores, el saldo de un día dentro del plazo es el del descuento', () => {
    const alDia4 = estadoDeCuenta(cuenta, [{ monto: 20000, fecha: '2027-03-02' }], '2027-03-04');
    expect(alDia4).toMatchObject({ saldo: 52000, enProntoPago: true });
  });
});

describe('historial de pago (señal para retención)', () => {
  it('cuenta las tardías y su atraso promedio', () => {
    expect(historialDe([0, 4, 0, 10])).toEqual({ pagadas: 4, tardias: 2, atrasoPromedio: 7 });
    expect(historialDe([])).toEqual({ pagadas: 0, tardias: 0, atrasoPromedio: 0 });
  });

  it('suele pagar tarde: al menos 2 tardías y la mitad de lo pagado', () => {
    expect(suelePagarTarde(historialDe([3, 5]))).toBe(true);
    expect(suelePagarTarde(historialDe([3, 0, 5, 0]))).toBe(true);
    expect(suelePagarTarde(historialDe([3, 0, 5, 0, 0]))).toBe(false);
    // Una sola tardía es un descuido.
    expect(suelePagarTarde(historialDe([20]))).toBe(false);
    expect(suelePagarTarde(historialDe([0, 0, 0]))).toBe(false);
  });
});
