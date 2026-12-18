import {
  DIAS_CIERRE_INVITADA,
  DIAS_PRUEBA_INVITADA,
  TOPE_IA_SEMANAL_INVITADA,
  evaluarCicloInvitada,
  motivoBloqueoInvitada,
} from './ciclo';

describe('torneos/invitada — ciclo puro de academia invitada (4C)', () => {
  it('mantiene prueba completa durante los primeros 30 días (día 1 al día 30 inclusive)', () => {
    const dia1 = evaluarCicloInvitada({
      invitadaDesde: '2027-03-01',
      hoy: '2027-03-01',
      tieneTorneoActivo: true,
      fechaFinUltimoTorneo: null,
    });
    expect(dia1).toMatchObject({
      etapa: 'prueba_completa',
      pruebaHasta: '2027-03-30',
      diasRestantes: DIAS_PRUEBA_INVITADA,
      puedeEscribirFull: true,
      puedeEscribirTorneo: true,
      muestraEjemploCobros: false,
      muestraEjemploRetencion: false,
      topeIaSemanal: null,
    });

    const dia30 = evaluarCicloInvitada({
      invitadaDesde: '2027-03-01',
      hoy: '2027-03-30',
      tieneTorneoActivo: false,
      fechaFinUltimoTorneo: '2027-03-20',
    });
    expect(dia30.etapa).toBe('prueba_completa');
    expect(dia30.diasRestantes).toBe(1);
    expect(motivoBloqueoInvitada({ etapa: dia30.etapa, ambito: 'cobros' })).toBeNull();
  });

  it('pasa a plan_invitado desde el día 31 mientras tenga un torneo activo (incluso liga de 1 año)', () => {
    const dia31 = evaluarCicloInvitada({
      invitadaDesde: '2027-03-01',
      hoy: '2027-03-31',
      tieneTorneoActivo: true,
      fechaFinUltimoTorneo: null,
    });
    expect(dia31).toMatchObject({
      etapa: 'plan_invitado',
      diasRestantes: null,
      puedeEscribirFull: false,
      puedeEscribirTorneo: true,
      muestraEjemploCobros: true,
      muestraEjemploRetencion: true,
      topeIaSemanal: TOPE_IA_SEMANAL_INVITADA,
    });

    // Un año después sigue en plan_invitado si el torneo sigue activo.
    const unAnio = evaluarCicloInvitada({
      invitadaDesde: '2027-03-01',
      hoy: '2028-02-15',
      tieneTorneoActivo: true,
      fechaFinUltimoTorneo: null,
    });
    expect(unAnio.etapa).toBe('plan_invitado');

    // En plan_invitado permite operar el equipo del torneo pero bloquea cobros, retención y otros equipos.
    expect(
      motivoBloqueoInvitada({
        etapa: 'plan_invitado',
        ambito: 'equipo',
        equipoPermitidoEnTorneo: true,
      }),
    ).toBeNull();
    expect(
      motivoBloqueoInvitada({
        etapa: 'plan_invitado',
        ambito: 'equipo',
        equipoPermitidoEnTorneo: false,
      })?.codigo,
    ).toBe('plan_invitado');
    expect(motivoBloqueoInvitada({ etapa: 'plan_invitado', ambito: 'cobros' })?.codigo).toBe(
      'plan_invitado',
    );
    expect(motivoBloqueoInvitada({ etapa: 'plan_invitado', ambito: 'retencion' })?.codigo).toBe(
      'plan_invitado',
    );
  });

  it('pasa a cierre (30 días solo lectura inclusive) al terminar el último torneo y luego a historial', () => {
    // Torneo terminó el 2027-05-10 (después del día 30 de prueba: 2027-03-30).
    // Cierre va del 2027-05-10 hasta 2027-06-08 inclusive (30 días exactos).
    const cierreDia1 = evaluarCicloInvitada({
      invitadaDesde: '2027-03-01',
      hoy: '2027-05-10',
      tieneTorneoActivo: false,
      fechaFinUltimoTorneo: '2027-05-10',
    });
    expect(cierreDia1).toMatchObject({
      etapa: 'cierre',
      cierreHasta: '2027-06-08',
      diasRestantes: DIAS_CIERRE_INVITADA,
      puedeEscribirFull: false,
      puedeEscribirTorneo: false,
      topeIaSemanal: 0,
    });
    expect(
      motivoBloqueoInvitada({
        etapa: 'cierre',
        ambito: 'equipo',
        equipoPermitidoEnTorneo: true,
      })?.codigo,
    ).toBe('invitada_cierre');

    const cierreUltimoDia = evaluarCicloInvitada({
      invitadaDesde: '2027-03-01',
      hoy: '2027-06-08',
      tieneTorneoActivo: false,
      fechaFinUltimoTorneo: '2027-05-10',
    });
    expect(cierreUltimoDia.etapa).toBe('cierre');
    expect(cierreUltimoDia.diasRestantes).toBe(1);

    const historial = evaluarCicloInvitada({
      invitadaDesde: '2027-03-01',
      hoy: '2027-06-09',
      tieneTorneoActivo: false,
      fechaFinUltimoTorneo: '2027-05-10',
    });
    expect(historial).toMatchObject({
      etapa: 'historial',
      cierreHasta: '2027-06-08',
      diasRestantes: 0,
      puedeEscribirFull: false,
      puedeEscribirTorneo: false,
      topeIaSemanal: 0,
    });
    expect(motivoBloqueoInvitada({ etapa: 'historial', ambito: 'general' })?.codigo).toBe(
      'invitada_historial',
    );
  });

  it('si el torneo terminó durante los 30 días de prueba, los 30 días de cierre corren desde el fin de la prueba', () => {
    const dia31 = evaluarCicloInvitada({
      invitadaDesde: '2027-03-01',
      hoy: '2027-03-31',
      tieneTorneoActivo: false,
      fechaFinUltimoTorneo: '2027-03-15',
    });
    expect(dia31.etapa).toBe('cierre');
    expect(dia31.cierreHasta).toBe('2027-04-29');
    expect(dia31.diasRestantes).toBe(30);
  });
});
