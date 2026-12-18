import {
  esEstadoResolucionValido,
  esTipoSolicitudValido,
  generarRadicadoPrivacidad,
  PLAZO_LEGAL_DIAS_HABILES,
  puedeResolverSolicitud,
  sumarDiasHabiles,
} from './reglas-privacidad';

describe('reglas de privacidad (Ley 1581)', () => {
  it('suma 15 días hábiles saltando sábados y domingos', () => {
    // Viernes 18 de diciembre de 2026 -> 15 días hábiles = Viernes 8 de enero de 2027
    const base = new Date('2026-12-18T15:00:00.000Z');
    const plazo = sumarDiasHabiles(base, PLAZO_LEGAL_DIAS_HABILES);
    expect(plazo.toISOString()).toBe('2027-01-08T15:00:00.000Z');

    // Sábado -> 1 día hábil cae el lunes siguiente
    const sabado = new Date('2026-12-19T12:00:00.000Z');
    expect(sumarDiasHabiles(sabado, 1).toISOString()).toBe('2026-12-21T12:00:00.000Z');
  });

  it('genera radicados legibles con prefijo YKP- sin caracteres ambiguos', () => {
    const radicado = generarRadicadoPrivacidad();
    expect(radicado).toMatch(/^YKP-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
  });

  it('solo permite resolver solicitudes pendientes o en revisión', () => {
    expect(puedeResolverSolicitud('pendiente')).toBe(true);
    expect(puedeResolverSolicitud('en_revision')).toBe(true);
    expect(puedeResolverSolicitud('atendida')).toBe(false);
    expect(puedeResolverSolicitud('rechazada')).toBe(false);
  });

  it('valida tipos y estados de resolución', () => {
    expect(esTipoSolicitudValido('supresion')).toBe(true);
    expect(esTipoSolicitudValido('rectificacion')).toBe(true);
    expect(esTipoSolicitudValido('revocatoria')).toBe(true);
    expect(esTipoSolicitudValido('otro')).toBe(false);

    expect(esEstadoResolucionValido('en_revision')).toBe(true);
    expect(esEstadoResolucionValido('atendida')).toBe(true);
    expect(esEstadoResolucionValido('rechazada')).toBe(true);
    expect(esEstadoResolucionValido('pendiente')).toBe(false);
  });
});
