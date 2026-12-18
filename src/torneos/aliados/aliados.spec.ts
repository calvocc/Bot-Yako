import {
  documentoComprobanteInscripcion,
  esAcademiaClienteYako,
  evaluarTorneoAliado,
  referidoDentroDeVentana,
  type ParametrosAliados,
} from './index';

const PARAMS: ParametrosAliados = {
  precioTorneo: 150_000,
  minAcademiasClienteGratis: 5,
  minReferidasActivadasGratis: 2,
  creditosPorReferida: 1,
  creditosCostoTorneo: 2,
  ventanaReferidosDias: 90,
};

describe('torneos/aliados — reglas puras y comprobante PDF (4D)', () => {
  it('distingue academias cliente activas de invitadas o suspendidas', () => {
    expect(esAcademiaClienteYako('al_dia')).toBe(true);
    expect(esAcademiaClienteYako('gracia')).toBe(true);
    expect(esAcademiaClienteYako('vencida')).toBe(true);
    expect(esAcademiaClienteYako('exenta')).toBe(true);
    expect(esAcademiaClienteYako('invitada')).toBe(false);
    expect(esAcademiaClienteYako('solo_lectura')).toBe(false);
    expect(esAcademiaClienteYako(null)).toBe(false);
  });

  it('valida la ventana de N días para referidos activados', () => {
    const creado = new Date('2027-01-01T12:00:00Z');
    const dia90 = new Date('2027-04-01T12:00:00Z'); // exactamente 90 días
    const dia91 = new Date('2027-04-02T12:00:01Z'); // 91 días
    const antes = new Date('2026-12-31T12:00:00Z');

    expect(referidoDentroDeVentana(creado, dia90, 90)).toBe(true);
    expect(referidoDentroDeVentana(creado, dia91, 90)).toBe(false);
    expect(referidoDentroDeVentana(creado, antes, 90)).toBe(false);
  });

  it('calcula progreso hacia torneo gratis y habilita canje de créditos cuando alcanza el costo', () => {
    const enProgreso = evaluarTorneoAliado({
      montoTorneo: 150_000,
      estadoCobro: 'pendiente',
      academiasClienteConfirmadas: 3,
      referidasActivadasEnVentana: 1,
      creditosDisponibles: 1,
      parametros: PARAMS,
    });
    expect(enProgreso).toMatchObject({
      cumpleReglaGratis: false,
      motivoGratis: null,
      faltanClientes: 2,
      faltanReferidas: 1,
      progresoPorcentaje: 60,
      puedeCanjearCreditos: false,
      saldoPendiente: 150_000,
    });

    const conCreditos = evaluarTorneoAliado({
      montoTorneo: 150_000,
      estadoCobro: 'pendiente',
      academiasClienteConfirmadas: 1,
      referidasActivadasEnVentana: 0,
      creditosDisponibles: 2,
      parametros: PARAMS,
    });
    expect(conCreditos.puedeCanjearCreditos).toBe(true);
    expect(conCreditos.saldoPendiente).toBe(150_000);
  });

  it('marca torneo gratis por academias cliente o por referidas activadas en ventana', () => {
    const porClientes = evaluarTorneoAliado({
      montoTorneo: 150_000,
      estadoCobro: 'pendiente',
      academiasClienteConfirmadas: 5,
      referidasActivadasEnVentana: 0,
      creditosDisponibles: 3,
      parametros: PARAMS,
    });
    expect(porClientes).toMatchObject({
      cumpleReglaGratis: true,
      motivoGratis: 'academias_cliente',
      faltanClientes: 0,
      progresoPorcentaje: 100,
      puedeCanjearCreditos: false,
      saldoPendiente: 0,
    });

    const porReferidas = evaluarTorneoAliado({
      montoTorneo: 150_000,
      estadoCobro: 'pendiente',
      academiasClienteConfirmadas: 1,
      referidasActivadasEnVentana: 2,
      creditosDisponibles: 2,
      parametros: PARAMS,
    });
    expect(porReferidas).toMatchObject({
      cumpleReglaGratis: true,
      motivoGratis: 'referidas_activadas',
      faltanReferidas: 0,
      progresoPorcentaje: 100,
      puedeCanjearCreditos: false,
      saldoPendiente: 0,
    });
  });

  it('construye el DocumentoPdf de comprobante de inscripción con saldo y estado', () => {
    const doc = documentoComprobanteInscripcion({
      organizador: 'Liga Infantil del Norte',
      torneo: 'Copa Verano 2027',
      categoria: 'Sub-10',
      equipo: 'Halcones 2017',
      academia: 'Academia Halcones',
      numeroComprobante: 'INS-AB12CD34',
      monto: 120_000,
      fecha: '2027-05-10',
      medio: 'transferencia',
      referencia: 'NEQUI-8841',
      valorInscripcion: 200_000,
      totalPagado: 120_000,
    });

    expect(doc.encabezado).toBe('Yako · Liga Infantil del Norte');
    expect(doc.portada?.destacado?.rotulo).toBe('ABONADO');
    expect(doc.bloques).toHaveLength(3);
  });
});
