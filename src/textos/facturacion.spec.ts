import { nombreMes, pesos, textos } from './facturacion';

describe('facturacion', () => {
  it('formatea pesos colombianos sin decimales', () => {
    expect(pesos(255000)).toMatch(/255\.000/);
  });

  it('nombra el mes en español', () => {
    expect(nombreMes(2027, 3)).toBe('marzo de 2027');
  });

  it('el estimado dice cuánto va y cuándo se factura', () => {
    expect(textos.estimado(2027, 3, 51, 5000, true)).toMatch(
      /51 niños activos × .*5\.000 = .*255\.000/,
    );
    expect(textos.estimado(2027, 3, 51, 5000, false)).toContain('No se factura');
  });

  it('el detalle explica la regla de al menos un día', () => {
    const texto = textos.detalle(2027, 3, [{ nombre: 'Juan', diasActivos: 1 }], 5000, 5000);

    expect(texto).toContain('Juan — 1 día activo');
    expect(texto).toContain('al menos un día');
  });

  it('sin instrucciones configuradas, indica a quién escribir', () => {
    expect(textos.comoPagar(null)).toContain('equipo de Yako');
    expect(textos.comoPagar('Bancolombia 123')).toContain('Bancolombia 123');
  });

  it('el recordatorio del día del vencimiento dice "hoy"', () => {
    expect(textos.recordatorio('Academia', 5000, '2027-04-05', 0)).toContain('Hoy vence');
  });

  it('el bloqueo aclara que se puede seguir consultando', () => {
    expect(textos.bloqueado()).toContain('consultar');
  });

  it('la alerta interna de cambios repetidos lista la academia y cada niño', () => {
    const texto = textos.alertaCambiosRepetidos('Academia Norte', 90, [
      { nombre: 'Juan', cambios: 4 },
      { nombre: 'Lucas', cambios: 3 },
    ]);

    expect(texto).toContain('Academia Norte');
    expect(texto).toContain('2 niños');
    expect(texto).toContain('Juan: 4 cambios');
    expect(texto).toContain('Lucas: 3 cambios');
  });
});
