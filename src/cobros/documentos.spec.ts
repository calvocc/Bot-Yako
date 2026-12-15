import { renderizarPdf } from '../pdf/render';
import {
  documentoComprobante,
  documentoPazYSalvo,
  fechaLarga,
  numeroComprobante,
  puedePazYSalvo,
} from './documentos';

const CUENTA = {
  concepto: 'mensualidad' as const,
  descripcion: null,
  anio: 2027,
  mes: 3,
  valor: 85000,
  valorYako: 5000,
  venceEn: '2027-03-10',
  prontoPagoHasta: null,
};

const texto = (filas: string[][]) => filas.map((f) => f.join(' | ')).join('\n');

describe('comprobante de pago', () => {
  it('numera con ceros y escribe la fecha larga', () => {
    expect(numeroComprobante(12)).toBe('Nº 0012');
    expect(numeroComprobante(12345)).toBe('Nº 12345');
    expect(fechaLarga('2027-03-04')).toBe('4 de marzo de 2027');
  });

  it('un abono: el monto, el desglose de Yako y el saldo que queda', () => {
    const doc = documentoComprobante({
      academia: 'Academia Tigres',
      nino: 'Juan Pérez',
      numero: 7,
      monto: 30000,
      fecha: '2027-03-04',
      medio: 'transferencia',
      referencia: 'TR-889',
      cuenta: CUENTA,
      estado: { pagada: false, pagado: 30000, saldo: 55000, enProntoPago: false, vencida: false },
    });

    expect(doc.titulo).toBe('Comprobante Nº 0007');
    expect(doc.subtitulo).toBe('Juan Pérez · Mensualidad de marzo de 2027');
    expect(doc.portada?.destacado?.valor).toMatch(/30\.000/);

    const [pago, cuenta] = doc.bloques.filter((b) => b.tipo === 'tabla');

    expect(texto(pago.filas)).toContain('Referencia | TR-889');
    expect(texto(pago.filas)).toContain('Medio | Transferencia');
    expect(texto(cuenta.filas)).toMatch(/mensualidad .*80\.000 \+ plataforma Yako .*5\.000/);
    expect(texto(cuenta.filas)).toMatch(/Saldo \| .*55\.000/);
    expect(texto(cuenta.filas)).not.toContain('pronto pago');
  });

  it('un abono dentro del pronto pago: el saldo pleno y, aparte, el del descuento con su fecha', () => {
    const doc = documentoComprobante({
      academia: 'Academia Tigres',
      nino: 'Juan',
      numero: 9,
      monto: 30000,
      fecha: '2027-03-04',
      medio: 'efectivo',
      referencia: null,
      cuenta: { ...CUENTA, prontoPagoHasta: '2027-03-05' },
      // 85.000 con 77.000 de pronto pago: quedan 55.000, o 47.000 hasta el 5.
      estado: { pagada: false, pagado: 30000, saldo: 47000, enProntoPago: true, vencida: false },
    });
    const [, cuenta] = doc.bloques.filter((b) => b.tipo === 'tabla');

    expect(texto(cuenta.filas)).toMatch(/Saldo \| .*55\.000/);
    expect(texto(cuenta.filas)).toMatch(
      /Saldo con pronto pago \(hasta el 5 de marzo de 2027\) \| .*47\.000/,
    );
  });

  it('el pago que deja la cuenta al día dice cómo se pagó y el descuento', () => {
    const doc = documentoComprobante({
      academia: 'Academia Tigres',
      nino: 'Juan',
      numero: 8,
      monto: 72000,
      fecha: '2027-03-04',
      medio: 'efectivo',
      referencia: null,
      cuenta: { ...CUENTA, valor: 80000, valorYako: 0 },
      estado: {
        pagada: true,
        pagado: 72000,
        pagadaEn: '2027-03-04',
        modalidad: 'pronto_pago',
        descuentoAplicado: 8000,
      },
    });
    const filas = texto(doc.bloques.flatMap((b) => (b.tipo === 'tabla' ? b.filas : [])));

    expect(filas).not.toContain('Referencia');
    expect(filas).not.toContain('Yako');
    expect(filas).toContain('Estado | Pagado con pronto pago');
    expect(filas).toMatch(/Descuento por pronto pago \| .*8\.000/);
  });

  it('se dibuja como PDF', async () => {
    const pdf = await renderizarPdf(
      documentoComprobante({
        academia: 'Academia Tigres',
        nino: 'Juan',
        numero: 1,
        monto: 85000,
        fecha: '2027-03-04',
        medio: 'otro',
        referencia: null,
        cuenta: CUENTA,
        estado: {
          pagada: true,
          pagado: 85000,
          pagadaEn: '2027-03-04',
          modalidad: 'en_fecha',
          descuentoAplicado: 0,
        },
      }),
    );

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('paz y salvo', () => {
  it('se da sin nada vencido, aunque haya algo por vencer', () => {
    expect(puedePazYSalvo([])).toBe(true);
    expect(puedePazYSalvo([{ vencida: false }])).toBe(true);
    expect(puedePazYSalvo([{ vencida: false }, { vencida: true }])).toBe(false);
  });

  it('menciona lo que está por vencer y los últimos pagos', async () => {
    const doc = documentoPazYSalvo({
      academia: 'Academia Tigres',
      nino: 'Juan',
      hoy: '2027-03-04',
      porVencer: [{ ...CUENTA, saldo: 85000, vencida: false }],
      pagadas: [
        {
          concepto: 'uniforme',
          descripcion: null,
          anio: 2027,
          mes: 2,
          pagado: 120000,
          pagadaEn: '2027-02-20',
        },
      ],
    });

    expect(doc.titulo).toBe('Paz y salvo');
    expect(doc.bloques[0]).toEqual({
      tipo: 'parrafo',
      texto:
        'Según los pagos registrados por Academia Tigres, Juan no tiene cobros vencidos al 4 de marzo de 2027.',
    });

    const tablas = doc.bloques.filter((b) => b.tipo === 'tabla');

    expect(tablas.map((t) => t.titulo)).toEqual(['Por vencer (todavía en plazo)', 'Últimos pagos']);
    expect(texto(tablas[1].filas)).toMatch(/Uniforme \| .*120\.000 \| 20 de febrero de 2027/);

    const pdf = await renderizarPdf(doc);

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('sin pendientes ni pagos queda solo la constancia', () => {
    const doc = documentoPazYSalvo({
      academia: 'A',
      nino: 'Juan',
      hoy: '2027-03-04',
      porVencer: [],
      pagadas: [],
    });

    expect(doc.bloques.map((b) => b.tipo)).toEqual(['parrafo', 'nota']);
  });
});
