import { textos } from './cobros';

describe('cobros', () => {
  it('el aviso de la mensualidad dice cuánto se ahorra con pronto pago', () => {
    const texto = textos.mensualidadGenerada({
      nino: 'Juan',
      academia: 'Academia',
      periodo: { anio: 2027, mes: 3 },
      valor: 80000,
      venceEn: '2027-03-10',
      prontoPago: { porcentaje: 10, hasta: '2027-03-05', valor: 72000 },
    });

    expect(texto).toContain('marzo de 2027 de Juan');
    expect(texto).toMatch(/72\.000: ahorras .*8\.000/);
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
          { nombre: 'Juan', equipos: ['Sub-11'], saldo: 80000, cuentas: 2, diasAtraso: 5 },
          { nombre: 'Lucas', equipos: [], saldo: 10000, cuentas: 1, diasAtraso: 0 },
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

    expect(texto).toMatch(/Juan \(Sub-11\): .*80\.000, 2 meses — 5 días de atraso/);
    expect(texto).toContain('… y 1 más.');
    expect(texto).toContain('8 de 10 mensualidades pagadas');
    expect(texto).toContain('Con pronto pago: 5');
  });
});
