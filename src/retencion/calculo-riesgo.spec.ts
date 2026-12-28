import {
  debeAvisarDirector,
  detectarAlertasEstructuralesEquipo,
  evaluarFamilia,
  evaluarNino,
  type DatosNinoRiesgo,
} from './calculo-riesgo';
import { agruparFamilias } from './familias';
import { calcularAsistenciaNino, extraerSatisfaccionNino } from './retencion.service';

function ninoBase(parcial: Partial<DatosNinoRiesgo> = {}): DatosNinoRiesgo {
  return {
    personaId: 'p1',
    inactivacionProgramadaPara: null,
    diasEnAcademia: 120,
    periodosActivos: 1,
    asistencia: {
      recientesTotal: 6,
      recientesPresentes: 5,
      previasTotal: 10,
      previasPresentes: 8,
      rachaAusencias: 0,
    },
    minutos: {
      partidosCerradosEquipo: 5,
      partidosJugadosNino: 5,
      partidosConRelojEquipo: 5,
      minutosNino: 150,
      promedioPlantel: 150,
      partidosRecientesConReloj: 3,
      minutosRecientesPromedio: 30,
      minutosPreviosPromedio: 30,
    },
    pagos: {
      cobrosActivos: true,
      becado: false,
      cuentasVencidas: 0,
      diasAtrasoMaximo: 0,
      suelePagarTarde: false,
      regresionProntoPago: false,
    },
    satisfaccion: {
      respuestaNegativaFuerte: null,
      respuestaTibia: null,
      rachaTristeVozNino: 0,
    },
    vinculo: {
      tuvoActividadPrevia: true,
      diasSinActividadDigital: 4,
    },
    ...parcial,
  };
}

describe('agruparFamilias', () => {
  it('agrupa hermanos por usuarioId compartido y por celular compartido sin perder niños sin acudiente', () => {
    const familias = agruparFamilias(
      ['p1', 'p2', 'p3', 'p4', 'p5'],
      [
        { personaId: 'p1', usuarioId: 'u-mama', nombre: 'Laura' },
        { personaId: 'p2', usuarioId: 'u-mama', nombre: 'Laura' },
      ],
      [
        { personaId: 'p3', celular: '+573001112233', nombre: 'Carlos', usuarioId: null },
        { personaId: 'p4', celular: '+573001112233', nombre: 'Carlos', usuarioId: null },
      ],
    );

    expect(familias).toHaveLength(3);
    expect(familias).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          claveFamilia: 'usr:u-mama',
          acudienteUsuarioId: 'u-mama',
          acudienteNombre: 'Laura',
          personaIds: ['p1', 'p2'],
        }),
        expect.objectContaining({
          claveFamilia: 'cel:+573001112233',
          acudienteUsuarioId: null,
          acudienteCelular: '+573001112233',
          personaIds: ['p3', 'p4'],
        }),
        expect.objectContaining({
          claveFamilia: 'per:p5',
          acudienteUsuarioId: null,
          personaIds: ['p5'],
        }),
      ]),
    );
  });

  it('une transitivamente hermanos cuando uno comparte usuario y el otro comparte celular con el segundo', () => {
    const familias = agruparFamilias(
      ['p1', 'p2', 'p3'],
      [{ personaId: 'p1', usuarioId: 'u1', nombre: 'Ana' }],
      [
        { personaId: 'p1', celular: '+573001', nombre: 'Ana', usuarioId: 'u1' },
        { personaId: 'p2', celular: '+573001', nombre: 'Ana', usuarioId: null },
        { personaId: 'p2', celular: '+573002', nombre: 'Pedro', usuarioId: null },
        { personaId: 'p3', celular: '+573002', nombre: 'Pedro', usuarioId: null },
      ],
    );

    expect(familias).toHaveLength(1);
    expect(familias[0].personaIds).toEqual(['p1', 'p2', 'p3']);
    expect(familias[0].claveFamilia).toBe('usr:u1');
  });
});

describe('motor de cálculo de riesgo de retiro', () => {
  it('mantiene en verde a un niño sano y no genera falsos positivos con muestra insuficiente', () => {
    const sano = evaluarFamilia([ninoBase()], 0);
    expect(sano.color).toBe('verde');
    expect(sano.score).toBe(0);

    // Vacaciones o equipo recién creado (<3 sesiones y <3 partidos): 0 alertas.
    const pocaMuestra = evaluarFamilia(
      [
        ninoBase({
          asistencia: {
            recientesTotal: 2,
            recientesPresentes: 0,
            previasTotal: 0,
            previasPresentes: 0,
            rachaAusencias: 2,
          },
          minutos: {
            partidosCerradosEquipo: 2,
            partidosJugadosNino: 0,
            partidosConRelojEquipo: 2,
            minutosNino: 0,
            promedioPlantel: 40,
            partidosRecientesConReloj: 2,
            minutosRecientesPromedio: 0,
            minutosPreviosPromedio: null,
          },
        }),
      ],
      null,
    );
    expect(pocaMuestra.color).toBe('verde');
    expect(pocaMuestra.score).toBe(0);
  });

  it('detecta caída relativa de asistencia aunque todavía esté en 65%', () => {
    const res = evaluarFamilia(
      [
        ninoBase({
          asistencia: {
            recientesTotal: 6,
            recientesPresentes: 4, // 67%
            previasTotal: 10,
            previasPresentes: 10, // 100% -> caída de 33 pts
            rachaAusencias: 2,
          },
        }),
      ],
      5,
    );

    expect(res.color).toBe('amarillo');
    expect(res.tendencia).toBe('empeorando');
    expect(res.senales.map((s) => s.codigo)).toContain('caida_asistencia');
  });

  it('detecta brecha esfuerzo vs minutos (asiste >=75% pero juega poco)', () => {
    const res = evaluarFamilia(
      [
        ninoBase({
          asistencia: {
            recientesTotal: 8,
            recientesPresentes: 7, // 88%
            previasTotal: 8,
            previasPresentes: 7,
            rachaAusencias: 0,
          },
          minutos: {
            partidosCerradosEquipo: 4,
            partidosJugadosNino: 4,
            partidosConRelojEquipo: 4,
            minutosNino: 30,
            promedioPlantel: 120, // 25% del promedio
            partidosRecientesConReloj: 3,
            minutosRecientesPromedio: 8,
            minutosPreviosPromedio: 25,
          },
        }),
      ],
      null,
    );

    expect(res.color).toBe('amarillo');
    expect(res.senales.map((s) => s.codigo)).toContain('brecha_esfuerzo_minutos');
    expect(res.accionSugerida).toContain('entrenador');
  });

  it('detecta regresión de pronto pago y no penaliza a niños becados ni con cobros apagados', () => {
    const regresion = evaluarFamilia(
      [
        ninoBase({
          pagos: {
            cobrosActivos: true,
            becado: false,
            cuentasVencidas: 1,
            diasAtrasoMaximo: 4,
            suelePagarTarde: false,
            regresionProntoPago: true,
          },
        }),
      ],
      null,
    );
    expect(regresion.color).toBe('amarillo');
    expect(regresion.senales.map((s) => s.codigo)).toContain('regresion_pronto_pago');

    const becado = evaluarNino(
      ninoBase({
        pagos: {
          cobrosActivos: true,
          becado: true,
          cuentasVencidas: 0,
          diasAtrasoMaximo: 0,
          suelePagarTarde: true,
          regresionProntoPago: true,
        },
      }),
    );
    expect(becado.score).toBe(0);
  });

  it('aplica multiplicador de adaptación en primeros 60 días solo si ya hay señal negativa', () => {
    const nuevoSano = evaluarNino(ninoBase({ diasEnAcademia: 25 }));
    expect(nuevoSano.score).toBe(0);

    const nuevoConMora = evaluarNino(
      ninoBase({
        diasEnAcademia: 25,
        pagos: {
          cobrosActivos: true,
          becado: false,
          cuentasVencidas: 1,
          diasAtrasoMaximo: 20,
          suelePagarTarde: false,
          regresionProntoPago: false,
        },
      }),
    );
    // 22 base * 1.25 = 28 (22 + 6)
    expect(nuevoConMora.score).toBe(28);
    expect(nuevoConMora.senales.map((s) => s.codigo)).toContain('ventana_adaptacion');
  });

  it('pinta rojo ante respuesta negativa fuerte, tres 😞 seguidos o combinación de 2 pilares fuertes', () => {
    const respuestaMala = evaluarFamilia(
      [
        ninoBase({
          satisfaccion: {
            respuestaNegativaFuerte: { codigo: 'mal', detalle: 'Respondió "Mal" al primer mes' },
            respuestaTibia: null,
            rachaTristeVozNino: 0,
          },
        }),
      ],
      null,
    );
    expect(respuestaMala.color).toBe('rojo');

    const tresTristes = evaluarFamilia(
      [
        ninoBase({
          satisfaccion: {
            respuestaNegativaFuerte: null,
            respuestaTibia: null,
            rachaTristeVozNino: 3,
          },
        }),
      ],
      null,
    );
    expect(tresTristes.color).toBe('rojo');

    const dosPilares = evaluarFamilia(
      [
        ninoBase({
          asistencia: {
            recientesTotal: 5,
            recientesPresentes: 2,
            previasTotal: 5,
            previasPresentes: 4,
            rachaAusencias: 3,
          },
          pagos: {
            cobrosActivos: true,
            becado: false,
            cuentasVencidas: 1,
            diasAtrasoMaximo: 20,
            suelePagarTarde: false,
            regresionProntoPago: false,
          },
        }),
      ],
      null,
    );
    expect(dosPilares.color).toBe('rojo');
    expect(dosPilares.score).toBeGreaterThanOrEqual(55);
  });

  it('no pinta rojo la salida programada sola, pero contagia riesgo al hermano que sigue activo', () => {
    const soloSalida = evaluarFamilia(
      [ninoBase({ personaId: 'p1', inactivacionProgramadaPara: '2026-12-31' })],
      null,
    );
    expect(soloSalida.salidaProgramada).toBe(true);
    expect(soloSalida.color).toBe('verde');
    expect(soloSalida.score).toBe(0);

    const conHermanoActivo = evaluarFamilia(
      [
        ninoBase({ personaId: 'p1', inactivacionProgramadaPara: '2026-12-31' }),
        ninoBase({
          personaId: 'p2',
          pagos: {
            cobrosActivos: true,
            becado: false,
            cuentasVencidas: 1,
            diasAtrasoMaximo: 10,
            suelePagarTarde: false,
            regresionProntoPago: false,
          },
        }),
      ],
      null,
    );
    expect(conHermanoActivo.salidaProgramada).toBe(false);
    expect(conHermanoActivo.color).toBe('amarillo');
    expect(conHermanoActivo.senales.map((s) => s.codigo)).toContain('hermano_salida_programada');
  });

  it('respeta enfriamiento de 30 días en avisos al director y re-avisa solo si empeora materialmente', () => {
    const hoy = new Date('2026-12-16T12:00:00Z');
    const hace10Dias = new Date('2026-12-06T12:00:00Z');
    const hace35Dias = new Date('2026-11-11T12:00:00Z');

    // Primer paso a rojo: avisa.
    expect(
      debeAvisarDirector({
        colorActual: 'rojo',
        scoreActual: 65,
        salidaProgramada: false,
        ultimoAvisoEn: null,
        ultimoAvisoScore: null,
        ultimoSeguimientoEn: null,
        ultimoSeguimientoScore: null,
        ultimoSeguimientoColor: null,
        ahora: hoy,
      }),
    ).toBe(true);

    // Aviso reciente sin empeoramiento (+5 pts): no re-avisa.
    expect(
      debeAvisarDirector({
        colorActual: 'rojo',
        scoreActual: 70,
        salidaProgramada: false,
        ultimoAvisoEn: hace10Dias,
        ultimoAvisoScore: 65,
        ultimoSeguimientoEn: null,
        ultimoSeguimientoScore: null,
        ultimoSeguimientoColor: null,
        ahora: hoy,
      }),
    ).toBe(false);

    // Empeoramiento material (+15 pts): sí re-avisa.
    expect(
      debeAvisarDirector({
        colorActual: 'rojo',
        scoreActual: 82,
        salidaProgramada: false,
        ultimoAvisoEn: hace10Dias,
        ultimoAvisoScore: 65,
        ultimoSeguimientoEn: null,
        ultimoSeguimientoScore: null,
        ultimoSeguimientoColor: null,
        ahora: hoy,
      }),
    ).toBe(true);

    // Seguimiento reciente apaga el aviso si no empeoró.
    expect(
      debeAvisarDirector({
        colorActual: 'rojo',
        scoreActual: 68,
        salidaProgramada: false,
        ultimoAvisoEn: hace35Dias,
        ultimoAvisoScore: 65,
        ultimoSeguimientoEn: hace10Dias,
        ultimoSeguimientoScore: 65,
        ultimoSeguimientoColor: 'rojo',
        ahora: hoy,
      }),
    ).toBe(false);

    // Pasados 30 días y sigue en rojo: vuelve a avisar.
    expect(
      debeAvisarDirector({
        colorActual: 'rojo',
        scoreActual: 65,
        salidaProgramada: false,
        ultimoAvisoEn: hace35Dias,
        ultimoAvisoScore: 65,
        ultimoSeguimientoEn: null,
        ultimoSeguimientoScore: null,
        ultimoSeguimientoColor: null,
        ahora: hoy,
      }),
    ).toBe(true);
  });

  it('refleja mora en cobros puntuales aunque las mensualidades recurrentes no estén activas o el niño esté becado', () => {
    const res = evaluarNino(
      ninoBase({
        pagos: {
          cobrosActivos: false,
          becado: false,
          cuentasVencidas: 1,
          diasAtrasoMaximo: 6,
          suelePagarTarde: false,
          regresionProntoPago: false,
        },
      }),
    );

    expect(res.score).toBe(10);
    expect(res.senales.map((s) => s.codigo)).toContain('mora_reciente');

    const becado = evaluarNino(
      ninoBase({
        pagos: {
          cobrosActivos: false,
          becado: true,
          cuentasVencidas: 1,
          diasAtrasoMaximo: 6,
          suelePagarTarde: true,
          regresionProntoPago: true,
        },
      }),
    );

    expect(becado.score).toBe(10);
    expect(becado.senales.map((s) => s.codigo)).toEqual(['mora_reciente']);
  });

  it('detecta alerta estructural por equipo cuando >=3 familias y >=25% están en riesgo', () => {
    const alertas = detectarAlertasEstructuralesEquipo(
      [
        { color: 'rojo', salidaProgramada: false, equipoIds: ['eq1'] },
        { color: 'amarillo', salidaProgramada: false, equipoIds: ['eq1'] },
        { color: 'amarillo', salidaProgramada: false, equipoIds: ['eq1'] },
        { color: 'verde', salidaProgramada: false, equipoIds: ['eq1'] },
        { color: 'rojo', salidaProgramada: false, equipoIds: ['eq2'] },
        { color: 'verde', salidaProgramada: false, equipoIds: ['eq2'] },
      ],
      new Map([
        ['eq1', 'Sub-11'],
        ['eq2', 'Sub-13'],
      ]),
    );

    expect(alertas).toEqual([
      {
        equipoId: 'eq1',
        equipoNombre: 'Sub-11',
        familiasEnRiesgo: 3,
        totalFamilias: 4,
        porcentajeEnRiesgo: 75,
        familiasEnRojo: 1,
      },
    ]);
  });

  it('ignora entrenamientos previos a la fecha de ingreso del niño', () => {
    const entrenos = new Map([
      [
        'eq1',
        [
          { id: 'e4', fecha: '2026-12-14' },
          { id: 'e3', fecha: '2026-12-11' },
          { id: 'e2', fecha: '2026-12-04' },
          { id: 'e1', fecha: '2026-12-01' },
        ],
      ],
    ]);
    const presentes = new Map([
      ['e4', new Set(['j1'])],
      ['e3', new Set(['j1'])],
    ]);

    const res = calcularAsistenciaNino(
      [{ jugadorId: 'j1', equipoId: 'eq1' }],
      entrenos,
      presentes,
      '2026-11-16',
      '2026-12-10',
    );

    expect(res.recientesTotal).toBe(2);
    expect(res.recientesPresentes).toBe(2);
    expect(res.rachaAusencias).toBe(0);
  });

  it('aplica ventana de 45 días a preguntas cortas pero conserva racha de voz del niño en 90 días', () => {
    const desde45d = new Date('2026-11-01T00:00:00Z');
    const res = extraerSatisfaccionNino(
      [
        {
          tipoPregunta: 'voz_nino',
          valorCodigo: 'triste',
          respondidaEn: new Date('2026-12-10T00:00:00Z'),
        },
        {
          tipoPregunta: 'voz_nino',
          valorCodigo: 'triste',
          respondidaEn: new Date('2026-11-20T00:00:00Z'),
        },
        {
          tipoPregunta: 'voz_nino',
          valorCodigo: 'triste',
          respondidaEn: new Date('2026-10-25T00:00:00Z'),
        },
        {
          tipoPregunta: 'primer_mes',
          valorCodigo: 'mal',
          respondidaEn: new Date('2026-10-15T00:00:00Z'),
        },
      ],
      desde45d,
    );

    expect(res.rachaTristeVozNino).toBe(3);
    expect(res.respuestaNegativaFuerte).toBeNull();
  });
});
