import { nombreCuenta, textos } from './cobros';

describe('cobros', () => {
  it('el aviso de la mensualidad dice cuánto se ahorra con pronto pago', () => {
    const texto = textos.mensualidadGenerada({
      nino: 'Juan',
      academia: 'Academia',
      periodo: { anio: 2027, mes: 3 },
      valor: 80000,
      valorYako: 0,
      venceEn: '2027-03-10',
      prontoPago: { porcentaje: 10, hasta: '2027-03-05', valor: 72000 },
    });

    expect(texto).toContain('marzo de 2027 de Juan');
    expect(texto).toMatch(/72\.000: ahorras .*8\.000/);
    expect(texto).not.toContain('Yako');
  });

  it('con el valor de Yako sumado, el aviso lo muestra en una línea aparte', () => {
    const texto = textos.mensualidadGenerada({
      nino: 'Juan',
      academia: 'Academia',
      periodo: { anio: 2027, mes: 3 },
      valor: 85000,
      valorYako: 5000,
      venceEn: '2027-03-10',
      prontoPago: { porcentaje: 10, hasta: '2027-03-05', valor: 77000 },
    });

    expect(texto).toMatch(/85\.000 \(mensualidad .*80\.000 \+ plataforma Yako .*5\.000\)/);
    expect(texto).toMatch(/77\.000: ahorras .*8\.000/);
  });

  it('el pago dice si quedó al día y cómo, o cuánto falta', () => {
    expect(
      textos.pagoRegistrado('Juan', 72000, {
        pagada: true,
        pagado: 72000,
        pagadaEn: '2027-03-04',
        modalidad: 'pronto_pago',
        descuentoAplicado: 8000,
      }),
    ).toMatch(/quedó al día \(con pronto pago, ahorró .*8\.000\)/);
    expect(
      textos.pagoRegistrado('Juan', 20000, {
        pagada: false,
        pagado: 20000,
        saldo: 60000,
        enProntoPago: false,
        vencida: false,
      }),
    ).toMatch(/Abono .* Saldo de Juan: .*60\.000/);
  });

  it('la cartera corta la lista y resume el mes', () => {
    const texto = textos.cartera(
      'Academia',
      {
        pendientes: [
          {
            nombre: 'Juan',
            equipos: ['Sub-11'],
            saldo: 80000,
            cuentas: 2,
            diasAtraso: 5,
            sueleTarde: true,
          },
          {
            nombre: 'Lucas',
            equipos: [],
            saldo: 10000,
            cuentas: 1,
            diasAtraso: 0,
            sueleTarde: false,
          },
        ],
        sueleTarde: [
          { nombre: 'Juan', historial: { pagadas: 4, tardias: 3, atrasoPromedio: 9 } },
          { nombre: 'Ana', historial: { pagadas: 2, tardias: 2, atrasoPromedio: 1 } },
        ],
        totalPendiente: 90000,
        totalVencido: 80000,
        mes: {
          periodo: { anio: 2027, mes: 3 },
          generadas: 10,
          pagadas: 8,
          prontoPago: 5,
          enFecha: 2,
          tardio: 1,
          descuentos: 40000,
          recaudado: 600000,
        },
      },
      1,
    );

    expect(texto).toMatch(/Juan \(Sub-11\): .*80\.000, 2 cobros — 5 días de atraso ⏰/);
    expect(texto).toContain('⏰ Suelen pagar tarde:');
    expect(texto).toContain(
      '• Juan: 3 de 4 cobros pagados después del vencimiento, 9 días en promedio',
    );
    expect(texto).toContain(
      '• Ana: 2 de 2 cobros pagados después del vencimiento, 1 día en promedio',
    );
    expect(texto).toContain('… y 1 más.');
    expect(texto).toContain('8 de 10 mensualidades pagadas');
    expect(texto).toContain('Con pronto pago: 5');
  });

  it('nombra la mensualidad por el mes y el cobro puntual por su concepto', () => {
    const base = { anio: 2027, mes: 1, descripcion: null };
    expect(nombreCuenta({ ...base, concepto: 'mensualidad' })).toBe('Mensualidad de enero de 2027');
    expect(nombreCuenta({ ...base, concepto: 'matricula' })).toBe('Matrícula');
    expect(nombreCuenta({ ...base, concepto: 'torneo', descripcion: 'Copa Navidad' })).toBe(
      'Torneo: Copa Navidad',
    );
    expect(nombreCuenta({ ...base, concepto: 'otro', descripcion: 'Rifa' })).toBe('Rifa');
  });

  it('los recordatorios dicen cuánto se ahorra, cuándo vence o cuánto lleva de atraso', () => {
    const datos = {
      nino: 'Juan',
      academia: 'Academia',
      cuenta: { concepto: 'mensualidad' as const, descripcion: null, anio: 2099, mes: 1 },
      saldo: 72000,
      sinDescuento: 80000,
      venceEn: '2099-01-10',
      prontoPagoHasta: '2099-01-05',
      diasAtraso: 0,
    };

    expect(textos.recordatorio('pronto_pago', datos)).toMatch(
      /si pagas la mensualidad de enero de 2099 de Juan \(Academia\) hasta el 5 ene 2099 son .*72\.000 y ahorras .*8\.000/,
    );
    expect(textos.recordatorio('vence', { ...datos, saldo: 80000 })).toContain(
      'vence el 10 ene 2099',
    );
    expect(
      textos.recordatorio('atraso_10', {
        ...datos,
        cuenta: { ...datos.cuenta, concepto: 'uniforme' },
        saldo: 50000,
        diasAtraso: 12,
      }),
    ).toMatch(/^⚠️ «Uniforme» de Juan \(Academia\) tiene 12 días de atraso/);
  });
});
