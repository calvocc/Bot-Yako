import {
  calcularNuevaVigencia,
  calcularProgresoReferidos,
  esEventoPermitidoEnGratis,
  resolverPlanEfectivo,
} from './planes';

describe('planes familiares — Freemium, vigencia y referidos', () => {
  it('permite solo gol, recuperación, tarjetas y cambio en plan Gratis', () => {
    expect(esEventoPermitidoEnGratis('gol')).toBe(true);
    expect(esEventoPermitidoEnGratis('gol_penal')).toBe(true);
    expect(esEventoPermitidoEnGratis('autogol')).toBe(true);
    expect(esEventoPermitidoEnGratis('recuperacion')).toBe(true);
    expect(esEventoPermitidoEnGratis('tarjeta_amarilla')).toBe(true);
    expect(esEventoPermitidoEnGratis('tarjeta_roja')).toBe(true);
    expect(esEventoPermitidoEnGratis('cambio')).toBe(true);

    // Eventos pagos (con candado en Gratis)
    expect(esEventoPermitidoEnGratis('asistencia')).toBe(false);
    expect(esEventoPermitidoEnGratis('atajada')).toBe(false);
    expect(esEventoPermitidoEnGratis('regate')).toBe(false);
    expect(esEventoPermitidoEnGratis('pase')).toBe(false);
    expect(esEventoPermitidoEnGratis('bloqueo')).toBe(false);
  });

  it('abre el primer partido completo y luego baja a Gratis si no hay pago vigente', () => {
    const primero = resolverPlanEfectivo({
      planGuardado: 'gratis',
      vigenteHasta: null,
      partidosRegistrados: 0,
      partidosCompletosGratis: 1,
      hoy: '2026-12-30',
    });
    expect(primero.primerPartidoAbierto).toBe(true);
    expect(primero.esPago).toBe(false);
    expect(primero.nivel).toBe('jugador');

    const segundo = resolverPlanEfectivo({
      planGuardado: 'jugador',
      vigenteHasta: '2026-12-20', // vencido
      partidosRegistrados: 1,
      partidosCompletosGratis: 1,
      hoy: '2026-12-30',
    });
    expect(segundo.nivel).toBe('gratis');
    expect(segundo.esPago).toBe(false);
    expect(segundo.primerPartidoAbierto).toBe(false);
  });

  it('extiende la vigencia anual y acumula meses gratis sin perder días ya pagados', () => {
    const inicial = calcularNuevaVigencia({
      vigenteHastaActual: null,
      periodo: 'anual',
      hoy: '2026-12-30',
    });
    expect(inicial.vigenteDesde).toBe('2026-12-30');
    expect(inicial.vigenteHasta).toBe('2027-12-29');

    // Al ganar +1 mes gratis (30 días) por referidos, se acumula sobre el vencimiento anual
    const conMesReferido = calcularNuevaVigencia({
      vigenteHastaActual: inicial.vigenteHasta,
      diasExtra: 30,
      hoy: '2027-03-15',
    });
    expect(conMesReferido.vigenteDesde).toBe('2027-12-30');
    expect(conMesReferido.vigenteHasta).toBe('2028-01-28');
  });

  it('calcula 1 mes gratis por cada 5 referidos que paguen', () => {
    expect(calcularProgresoReferidos({ registrados: 8, pagados: 3, umbral: 5 })).toEqual({
      registrados: 8,
      pagados: 3,
      umbral: 5,
      mesesGanados: 0,
      progresoActual: 3,
      faltanParaSiguiente: 2,
    });

    expect(calcularProgresoReferidos({ registrados: 12, pagados: 5, umbral: 5 })).toEqual({
      registrados: 12,
      pagados: 5,
      umbral: 5,
      mesesGanados: 1,
      progresoActual: 0,
      faltanParaSiguiente: 5,
    });
  });
});
