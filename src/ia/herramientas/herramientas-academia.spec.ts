import type { Partido } from '../../partidos/partido.mapper';
import { enmascararTelefonos, sanitizarTextoAcademia } from '../agente-academia.service';
import { Seudonimos } from '../seudonimos';
import { HerramientasAcademia, type DatosAcademiaIa } from './herramientas-academia';

function partidoCerrado(id: string, propio: number, rival: number): Partido {
  return {
    id,
    equipoId: 'eq-1',
    rival: 'Rival FC',
    fecha: '2026-04-10',
    estado: 'cerrado',
    marcadorPropio: propio,
    marcadorRival: rival,
    marcadorPropioConfirmado: propio,
    marcadorRivalConfirmado: rival,
    cantidadTiempos: 2,
    minutosPorTiempo: 25,
    competenciaId: null,
    competenciaNombre: null,
  } as Partido;
}

function datosPrueba(): {
  datos: DatosAcademiaIa;
  seudonimos: Seudonimos;
  personaPorJugador: Map<string, string>;
} {
  const seudonimos = new Seudonimos([
    { id: 'p-1', nombre: 'Mateo Rojas', dorsal: null },
    { id: 'p-2', nombre: 'Sofía Castro', dorsal: null },
  ]);
  const personaPorJugador = new Map([
    ['j-1', 'p-1'],
    ['j-2', 'p-2'],
  ]);

  const datos: DatosAcademiaIa = {
    academiaId: 'acad-1',
    academiaNombre: 'Academia Estrella',
    temporada: 2026,
    sedes: ['Norte', 'Sur'],
    ninos: {
      activos: 2,
      salidaProgramada: [{ personaId: 'p-2', fechaSalida: '2026-04-30', equipos: ['Sub-13'] }],
      inactivos: 1,
      duplicadosPendientes: 1,
      conDescuentoOBeca: 1,
    },
    equipos: [
      {
        equipoId: 'eq-1',
        nombre: 'Sub-11',
        sede: 'Norte',
        categoria: 'Infantil',
        entrenadores: ['Profe Carlos'],
        plantillaActiva: 1,
        entrenamientosTemporada: 8,
        entrenamientosUltimos30Dias: 7,
        entrenamientosEsperados30Dias: 8,
        asistenciaPromedio: 85,
        datos: {
          partidos: [partidoCerrado('m-1', 3, 1)],
          plantilla: [],
          porPartido: [
            {
              partidoId: 'm-1',
              notas: [],
              golesRecibidos: new Map(),
              minutos: new Map([['j-1', 50]]),
              minutoFinal: 50,
            },
          ],
          filas: [
            {
              jugadorId: 'j-1',
              nombre: 'Mateo Rojas',
              dorsal: 10,
              esArquero: false,
              promedio: 8.2,
              partidos: 1,
              puntos: 5,
              minutos: 50,
              partidosConReloj: 1,
              golesRecibidos: null,
              partidosAtajados: 0,
              goles: 2,
              golesPenal: 0,
              golesTiroLibre: 0,
              asistencias: 1,
              amarillas: 0,
              rojas: 0,
              autogoles: 0,
              atajadas: 0,
              penalesAtajados: 0,
              recuperaciones: 4,
              rechazos: 1,
              bloqueos: 2,
              salidasCentro: 0,
              regates: 3,
              tirosAlArco: 3,
              tirosAfuera: 1,
              pases: 12,
              faltasRecibidas: 1,
              faltasCometidas: 0,
            },
          ],
        },
      },
      {
        equipoId: 'eq-2',
        nombre: 'Sub-13',
        sede: 'Sur',
        categoria: 'Prejuvenil',
        entrenadores: ['Profe Laura'],
        plantillaActiva: 1,
        entrenamientosTemporada: 4,
        entrenamientosUltimos30Dias: 0,
        entrenamientosEsperados30Dias: 8,
        asistenciaPromedio: 45,
        datos: { partidos: [], plantilla: [], porPartido: [], filas: [] },
      },
    ],
    entrenadores: [
      { usuarioId: 'u-1', nombre: 'Profe Carlos', equipoIds: ['eq-1'], diasRecurrentesSemana: 2 },
      { usuarioId: 'u-2', nombre: 'Profe Laura', equipoIds: ['eq-2'], diasRecurrentesSemana: 2 },
    ],
    asistenciaNinos: [
      { personaId: 'p-1', equipos: ['Sub-11'], presentes: 7, total: 8, porcentaje: 88 },
      { personaId: 'p-2', equipos: ['Sub-13'], presentes: 1, total: 4, porcentaje: 25 },
    ],
    cartera: {
      pendientes: [
        {
          personaId: 'p-2',
          nombre: 'Sofía Castro',
          equipos: ['Sub-13'],
          saldo: 120000,
          cuentas: 1,
          diasAtraso: 18,
          sueleTarde: true,
        },
      ],
      sueleTarde: [
        {
          personaId: 'p-2',
          nombre: 'Sofía Castro',
          historial: { tardias: 3, pagadas: 4, atrasoPromedio: 12 },
        },
      ],
      totalPendiente: 120000,
      totalVencido: 120000,
      mes: {
        periodo: { anio: 2026, mes: 4 },
        generadas: 2,
        pagadas: 1,
        prontoPago: 1,
        enFecha: 0,
        tardio: 0,
        descuentos: 12000,
        recaudado: 108000,
        recaudadoMensualidades: 108000,
        recaudadoOtros: 0,
      },
    },
    configuracionCobros: {
      valorMensualidad: 120000,
      diaVencimiento: 10,
      prontoPago: { porcentaje: 10, hastaDia: 5 },
      instruccionesPago: 'Nequi',
      cobrosDesde: '2026-01-01',
      sumarValorYako: false,
      valorYakoFamilia: null,
      valorYakoMinimoFamilia: 4200,
      porcentajeYako: 60,
      precioBaseYako: 2500,
      precioEspecialYako: null,
      valorYako: 2500,
    },
    facturacionYako: {
      estado: 'al_dia',
      graciaHasta: null,
      estimadoMes: { ninos: 2, total: 10000 },
      facturasPendientes: 0,
      totalPendienteYako: 0,
    },
    retencion: {
      conteo: { rojo: 1, amarillo: 0, verde: 1, salidaProgramada: 0 },
      familiasEnRiesgo: [
        {
          color: 'rojo',
          score: 78,
          tendencia: 'empeorando',
          personaIds: ['p-2'],
          equipos: ['Sub-13'],
          causaPrincipal: 'Lleva 3 entrenamientos seguidos sin asistir',
          accionSugerida: 'Escribir hoy a la familia',
          tuvoSeguimientoReciente: false,
        },
      ],
      alertasEstructurales: [],
      motivosRetiro: [{ motivo: 'minutos', cantidad: 2 }],
    },
  };

  return { datos, seudonimos, personaPorJugador };
}

describe('HerramientasAcademia', () => {
  it('calcula resumen, cartera, entrenadores, comparativas, alertas, detalle y rankings sin filtrar nombres de menores', () => {
    const { datos, seudonimos, personaPorJugador } = datosPrueba();
    const h = new HerramientasAcademia(datos, seudonimos, personaPorJugador);

    const resumen = h.ejecutar('resumen_academia', {}) as {
      ninos: { activos: number; salidaProgramada: number };
      finanzas: { totalVencido: number; morosos: number };
      deporte: { ganados: number };
    };
    expect(resumen.ninos.activos).toBe(2);
    expect(resumen.ninos.salidaProgramada).toBe(1);
    expect(resumen.finanzas.totalVencido).toBe(120000);
    expect(resumen.finanzas.morosos).toBe(1);
    expect(resumen.deporte.ganados).toBe(1);

    const porSede = h.ejecutar('comparar_equipos', { agruparPor: 'sede' }) as {
      grupos: Array<{ nombre: string; asistenciaPromedioPct: number | null }>;
    };
    expect(porSede.grupos.map((g) => g.nombre)).toEqual(['Norte', 'Sur']);

    const alertas = h.ejecutar('alertas_academia', {}) as {
      retencion: {
        riesgoAlto: Array<{ nino: string; senales: string[] }>;
        semaforo?: {
          conteo: { rojo: number };
          familiasEnRiesgo: Array<{ ninos: string[]; score: number; color: string }>;
        };
      };
      operativas: {
        duplicadosPendientes: number;
        equiposSinEntrenamientosUltimos30Dias: unknown[];
      };
    };
    // Sofía acumula salida programada + baja asistencia + mora + hábito tardío.
    expect(alertas.retencion.riesgoAlto).toHaveLength(1);
    expect(alertas.retencion.riesgoAlto[0].nino).toBe(seudonimos.alias('p-2'));
    expect(alertas.retencion.riesgoAlto[0].senales.length).toBe(4);
    expect(alertas.retencion.semaforo?.conteo.rojo).toBe(1);
    expect(alertas.retencion.semaforo?.familiasEnRiesgo[0].ninos).toEqual([
      seudonimos.alias('p-2'),
    ]);
    expect(alertas.operativas.duplicadosPendientes).toBe(1);
    expect(alertas.operativas.equiposSinEntrenamientosUltimos30Dias).toHaveLength(1);

    const cartera = h.ejecutar('resumen_cartera_academia', {}) as {
      mesEnCurso: { tasaRecaudoMesPct: number; recaudado: number };
      topMorosos: Array<{ nino: string; saldo: number }>;
    };
    expect(cartera.mesEnCurso.tasaRecaudoMesPct).toBe(50);
    expect(cartera.topMorosos[0].nino).toBe(seudonimos.alias('p-2'));

    const entrenadores = h.ejecutar('actividad_entrenadores', {}) as {
      entrenadores: Array<{ entrenador: string; cumplimientoRegistroEntrenosPct: number | null }>;
    };
    expect(entrenadores.entrenadores).toHaveLength(2);
    expect(entrenadores.entrenadores[0]).toMatchObject({
      entrenador: 'Profe Carlos',
      cumplimientoRegistroEntrenosPct: 88,
    });
    expect(entrenadores.entrenadores[1]).toMatchObject({
      entrenador: 'Profe Laura',
      cumplimientoRegistroEntrenosPct: 0,
    });

    const detalle = h.ejecutar('detalle_equipo', { equipo: 'sub-11' }) as {
      equipo: string;
      destacados: Array<{ jugador: string; goles: number }>;
    };
    expect(detalle.equipo).toBe('Sub-11');
    expect(detalle.destacados[0].jugador).toBe(seudonimos.alias('p-1'));

    const ranking = h.ejecutar('ranking_academia', { metrica: 'goles' }) as {
      puestos: Array<{ jugador: string; valor: number }>;
    };
    expect(ranking.puestos[0]).toMatchObject({ jugador: seudonimos.alias('p-1'), valor: 2 });

    // Privacidad: ningún nombre real de menor aparece en ninguna salida JSON.
    const todo = JSON.stringify([
      resumen,
      porSede,
      alertas,
      cartera,
      entrenadores,
      detalle,
      ranking,
    ]);
    expect(todo).not.toContain('Mateo');
    expect(todo).not.toContain('Sofía');
    expect(todo).not.toContain('Rojas');
    expect(todo).not.toContain('Castro');

    const rankingNota = h.ejecutar('ranking_academia', { metrica: 'nota' }) as {
      puestos: Array<{ jugador: string; pocaMuestra?: boolean }>;
    };
    expect(rankingNota.puestos[0]).toMatchObject({ pocaMuestra: true });
  });

  it('enmascara teléfonos sin alterar montos ni fechas y sanitiza nombres + teléfonos', () => {
    const seudonimos = new Seudonimos([{ id: 'p-1', nombre: 'Mateo Rojas', dorsal: null }]);

    expect(
      enmascararTelefonos(
        'Llamar a +57 310 234 2281 o 3155551234 por deuda de $120.000 (1.200.000) el 2026-12-15',
      ),
    ).toBe('Llamar a [TEL] o [TEL] por deuda de $120.000 (1.200.000) el 2026-12-15');

    const limpio = sanitizarTextoAcademia(
      'Mateo Rojas debe $80.000, celular 310-234-2281',
      seudonimos,
    );
    expect(limpio).toContain(seudonimos.alias('p-1'));
    expect(limpio).toContain('$80.000');
    expect(limpio).toContain('[TEL]');
    expect(limpio).not.toContain('Mateo');
    expect(limpio).not.toContain('310');
  });
});
