import type { Cartera, ConfiguracionCobros } from '../../cobros/cobros.service';
import { alertasDe, type Alerta } from '../../estadisticas/alertas';
import type { DatosAmbito } from '../../estadisticas/ambito';
import { calidadRegistro, evolucionMarcador, golesPorTramo } from '../../estadisticas/analitica';
import { resultadosDe } from '../../estadisticas/rendimiento';
import type { EstadoCuenta } from '../../facturacion/cuenta';
import { marcadorDe } from '../../partidos/partido.mapper';
import type { ResumenRetencionIa } from '../../retencion/retencion.service';
import type { HerramientaIa } from '../proveedor-ia';
import type { Seudonimos } from '../seudonimos';

/** Datos de un equipo ya cargados para las herramientas puras de academia. */
export interface EquipoAcademiaIa {
  equipoId: string;
  nombre: string;
  sede: string | null;
  categoria: string | null;
  entrenadores: string[];
  plantillaActiva: number;
  entrenamientosTemporada: number;
  entrenamientosUltimos30Dias: number;
  entrenamientosEsperados30Dias: number;
  asistenciaPromedio: number | null;
  datos: DatosAmbito;
}

/** Datos operativos de un entrenador (rol editor) en la academia. */
export interface EntrenadorAcademiaIa {
  usuarioId: string;
  nombre: string;
  equipoIds: string[];
  diasRecurrentesSemana: number;
}

/** Asistencia acumulada de un niño en la academia (para señales de retención). */
export interface AsistenciaNinoIa {
  personaId: string;
  equipos: string[];
  presentes: number;
  total: number;
  porcentaje: number | null;
}

/** Estado completo de una academia en memoria para las herramientas puras de IA. */
export interface DatosAcademiaIa {
  academiaId: string;
  academiaNombre: string;
  temporada: number;
  sedes: string[];
  ninos: {
    activos: number;
    salidaProgramada: { personaId: string; fechaSalida: string; equipos: string[] }[];
    inactivos: number;
    duplicadosPendientes: number;
    conDescuentoOBeca: number;
  };
  equipos: EquipoAcademiaIa[];
  entrenadores: EntrenadorAcademiaIa[];
  asistenciaNinos: AsistenciaNinoIa[];
  cartera: Cartera;
  configuracionCobros: ConfiguracionCobros;
  facturacionYako: {
    estado: EstadoCuenta;
    graciaHasta: string | null;
    estimadoMes: { ninos: number; total: number };
    facturasPendientes: number;
    totalPendienteYako: number;
  };
  retencion?: ResumenRetencionIa;
}

const ORDEN_EQUIPOS = [
  'asistencia',
  'victorias',
  'nota',
  'goles_contra',
  'plantilla',
  'alertas',
] as const;

const METRICAS_RANKING_ACADEMIA = [
  'goles',
  'asistencias',
  'nota',
  'minutos',
  'recuperaciones',
  'bloqueos',
  'atajadas',
  'asistencia',
] as const;

export const DEFINICIONES_ACADEMIA: HerramientaIa[] = [
  {
    nombre: 'resumen_academia',
    descripcion:
      'Pulso general de toda la academia: niños activos, bajas programadas e inactivos, sedes, equipos, balance deportivo agregado, asistencia promedio, salud de cartera y estado con Yako.',
    parametros: { type: 'object', properties: {} },
  },
  {
    nombre: 'comparar_equipos',
    descripcion:
      'Compara equipos de la academia (o agrupados por sede o categoría): plantilla, partidos, % victorias, goles a favor/en contra, nota media, asistencia a entrenamientos, calidad de registro y alertas.',
    parametros: {
      type: 'object',
      properties: {
        sede: { type: 'string', description: 'Filtrar por nombre de sede (opcional).' },
        categoria: { type: 'string', description: 'Filtrar por nombre de categoría (opcional).' },
        agruparPor: {
          type: 'string',
          enum: ['equipo', 'sede', 'categoria'],
          description: 'Nivel de agrupación (por defecto "equipo").',
        },
        ordenarPor: {
          type: 'string',
          enum: [...ORDEN_EQUIPOS],
          description: 'Criterio de ordenamiento (por defecto "asistencia").',
        },
      },
    },
  },
  {
    nombre: 'alertas_academia',
    descripcion:
      'Consolida todas las alertas para el director: alertas deportivas por equipo, niños en riesgo de retención (baja asistencia, salida programada, mora o pago tardío), cartera urgente y pendientes operativos (duplicados, equipos sin entrenamientos recientes).',
    parametros: { type: 'object', properties: {} },
  },
  {
    nombre: 'resumen_cartera_academia',
    descripcion:
      'Salud financiera y cobros a familias: configuración de mensualidad y pronto pago, recaudo del mes por modalidad (pronto pago, en fecha, tardío), descuentos otorgados, total pendiente y vencido, top morosos (con alias), familias que suelen pagar tarde y estado de facturación con Yako.',
    parametros: { type: 'object', properties: {} },
  },
  {
    nombre: 'actividad_entrenadores',
    descripcion:
      'Cómo están trabajando los entrenadores según los datos reales: equipos a cargo, entrenamientos registrados en los últimos 30 días vs esperados por horario recurrente, asistencia promedio en sus sesiones, partidos cerrados, calidad de registro de eventos, balance deportivo y alertas en sus equipos.',
    parametros: {
      type: 'object',
      properties: {
        entrenador: {
          type: 'string',
          description: 'Filtrar por nombre de entrenador (opcional, coincidencia parcial).',
        },
      },
    },
  },
  {
    nombre: 'detalle_equipo',
    descripcion:
      'Profundiza en un equipo puntual de la academia (igual que las consultas por equipo): resultados, top jugadores con alias, goles por tramo, evolución de marcador, asistencia reciente y alertas.',
    parametros: {
      type: 'object',
      properties: {
        equipo: { type: 'string', description: 'Nombre del equipo a consultar.' },
      },
      required: ['equipo'],
    },
  },
  {
    nombre: 'ranking_academia',
    descripcion:
      'Ranking de niños de toda la academia (o filtrado por equipo/categoría) en goles, asistencias, nota, minutos, recuperaciones, bloqueos, atajadas o asistencia a entrenamientos.',
    parametros: {
      type: 'object',
      properties: {
        metrica: {
          type: 'string',
          enum: [...METRICAS_RANKING_ACADEMIA],
          description: 'Métrica a rankear.',
        },
        equipo: { type: 'string', description: 'Filtrar por nombre de equipo (opcional).' },
        categoria: { type: 'string', description: 'Filtrar por categoría (opcional).' },
        cantidad: {
          type: 'number',
          description: 'Cuántos puestos devolver (por defecto 5, máx 15).',
        },
      },
      required: ['metrica'],
    },
  },
];

function plano(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .trim();
}

function redondear1(n: number): number {
  return Math.round(n * 10) / 10;
}

function promedio(valores: readonly number[]): number | null {
  if (valores.length === 0) return null;
  return redondear1(valores.reduce((s, v) => s + v, 0) / valores.length);
}

/**
 * Herramientas puras de IA a nivel academia (solo lectura). Todo menor sale
 * anonimizado con `Seudonimos`; jamás expone celulares ni datos de contacto.
 */
export class HerramientasAcademia {
  readonly definiciones = DEFINICIONES_ACADEMIA;

  constructor(
    private readonly datos: DatosAcademiaIa,
    private readonly seudonimos: Seudonimos,
    private readonly personaPorJugadorId: ReadonlyMap<string, string> = new Map(),
  ) {}

  private aliasDePersona(personaId: string): string {
    return this.seudonimos.alias(personaId);
  }

  private aliasDeJugador(jugadorId: string): string {
    return this.seudonimos.alias(this.personaPorJugadorId.get(jugadorId) ?? jugadorId);
  }

  ejecutar(nombre: string, argumentos: Record<string, unknown>): unknown {
    switch (nombre) {
      case 'resumen_academia':
        return this.resumenAcademia();
      case 'comparar_equipos':
        return this.compararEquipos(argumentos);
      case 'alertas_academia':
        return this.alertasAcademia();
      case 'resumen_cartera_academia':
        return this.resumenCartera();
      case 'actividad_entrenadores':
        return this.actividadEntrenadores(argumentos);
      case 'detalle_equipo':
        return this.detalleEquipo(argumentos);
      case 'ranking_academia':
        return this.rankingAcademia(argumentos);
      default:
        return { error: `Herramienta desconocida: ${nombre}` };
    }
  }

  private resumenAcademia() {
    let partidos = 0;
    let ganados = 0;
    let empatados = 0;
    let perdidos = 0;
    let golesFavor = 0;
    let golesContra = 0;
    const asistencias: number[] = [];

    for (const eq of this.datos.equipos) {
      const r = resultadosDe(eq.datos.partidos);
      partidos += r.partidos;
      ganados += r.ganados;
      empatados += r.empatados;
      perdidos += r.perdidos;
      golesFavor += r.golesFavor;
      golesContra += r.golesContra;
      if (eq.asistenciaPromedio !== null) asistencias.push(eq.asistenciaPromedio);
    }

    const morosos = this.datos.cartera.pendientes.filter((p) => p.diasAtraso > 0).length;
    const activos = this.datos.ninos.activos;

    return {
      academia: this.datos.academiaNombre,
      temporada: this.datos.temporada,
      estructura: {
        sedes: this.datos.sedes.length,
        equipos: this.datos.equipos.length,
        entrenadores: this.datos.entrenadores.length,
      },
      ninos: {
        activos,
        salidaProgramada: this.datos.ninos.salidaProgramada.length,
        inactivos: this.datos.ninos.inactivos,
        duplicadosPendientes: this.datos.ninos.duplicadosPendientes,
      },
      deporte: {
        partidos,
        ganados,
        empatados,
        perdidos,
        porcentajeVictorias: partidos > 0 ? Math.round((ganados / partidos) * 100) : null,
        golesFavor,
        golesContra,
        asistenciaPromedioPct: promedio(asistencias),
      },
      finanzas: {
        cobrosActivos: this.datos.configuracionCobros.cobrosDesde !== null,
        totalPendiente: this.datos.cartera.totalPendiente,
        totalVencido: this.datos.cartera.totalVencido,
        recaudadoMes: this.datos.cartera.mes.recaudado,
        morosos,
        porcentajeMorososSobreActivos: activos > 0 ? Math.round((morosos / activos) * 100) : 0,
        suelenPagarTarde: this.datos.cartera.sueleTarde.length,
        estadoCuentaYako: this.datos.facturacionYako.estado,
        facturasYakoPendientes: this.datos.facturacionYako.facturasPendientes,
        estimadoYakoMes: this.datos.facturacionYako.estimadoMes,
      },
    };
  }

  private compararEquipos(args: Record<string, unknown>) {
    const sedeFiltro = typeof args.sede === 'string' ? plano(args.sede) : null;
    const catFiltro = typeof args.categoria === 'string' ? plano(args.categoria) : null;
    const agruparPor =
      args.agruparPor === 'sede' || args.agruparPor === 'categoria' ? args.agruparPor : 'equipo';
    const ordenarPor =
      typeof args.ordenarPor === 'string' &&
      (ORDEN_EQUIPOS as readonly string[]).includes(args.ordenarPor)
        ? (args.ordenarPor as (typeof ORDEN_EQUIPOS)[number])
        : 'asistencia';

    const filtrados = this.datos.equipos.filter((eq) => {
      if (sedeFiltro && (!eq.sede || !plano(eq.sede).includes(sedeFiltro))) return false;
      if (catFiltro && (!eq.categoria || !plano(eq.categoria).includes(catFiltro))) return false;
      return true;
    });

    const filas = filtrados.map((eq) => {
      const r = resultadosDe(eq.datos.partidos);
      const notas = eq.datos.filas.map((f) => f.promedio).filter((n): n is number => n !== null);
      const alertas = alertasDe(eq.datos);
      const registro = calidadRegistro(eq.datos.porPartido);
      const jugadasOk = registro.filter((c) => c.estado === 'ok').length;

      return {
        equipo: eq.nombre,
        sede: eq.sede ?? 'Sin sede',
        categoria: eq.categoria ?? 'Sin categoría',
        entrenadores: eq.entrenadores,
        plantillaActiva: eq.plantillaActiva,
        partidos: r.partidos,
        ganados: r.ganados,
        empatados: r.empatados,
        perdidos: r.perdidos,
        porcentajeVictorias: r.partidos > 0 ? Math.round((r.ganados / r.partidos) * 100) : null,
        golesFavor: r.golesFavor,
        golesContra: r.golesContra,
        notaMedia: promedio(notas),
        entrenamientosTemporada: eq.entrenamientosTemporada,
        asistenciaPromedioPct: eq.asistenciaPromedio,
        alertasActivas: alertas.length,
        calidadRegistro: r.partidos === 0 ? 'sin_partidos' : jugadasOk >= 3 ? 'buena' : 'parcial',
      };
    });

    if (agruparPor !== 'equipo') {
      const grupos = new Map<string, typeof filas>();
      for (const f of filas) {
        const clave = agruparPor === 'sede' ? f.sede : f.categoria;
        grupos.set(clave, [...(grupos.get(clave) ?? []), f]);
      }

      return {
        agrupadoPor: agruparPor,
        grupos: [...grupos.entries()].map(([nombre, items]) => {
          const partidos = items.reduce((s, i) => s + i.partidos, 0);
          const ganados = items.reduce((s, i) => s + i.ganados, 0);
          const asistencias = items
            .map((i) => i.asistenciaPromedioPct)
            .filter((x): x is number => x !== null);
          const notas = items.map((i) => i.notaMedia).filter((x): x is number => x !== null);

          return {
            nombre,
            equipos: items.length,
            plantillaTotal: items.reduce((s, i) => s + i.plantillaActiva, 0),
            partidos,
            ganados,
            porcentajeVictorias: partidos > 0 ? Math.round((ganados / partidos) * 100) : null,
            golesFavor: items.reduce((s, i) => s + i.golesFavor, 0),
            golesContra: items.reduce((s, i) => s + i.golesContra, 0),
            notaMedia: promedio(notas),
            asistenciaPromedioPct: promedio(asistencias),
            alertasActivas: items.reduce((s, i) => s + i.alertasActivas, 0),
          };
        }),
      };
    }

    filas.sort((a, b) => {
      switch (ordenarPor) {
        case 'asistencia':
          return (a.asistenciaPromedioPct ?? -1) - (b.asistenciaPromedioPct ?? -1);
        case 'victorias':
          return (b.porcentajeVictorias ?? -1) - (a.porcentajeVictorias ?? -1);
        case 'nota':
          return (b.notaMedia ?? -1) - (a.notaMedia ?? -1);
        case 'goles_contra':
          return b.golesContra - a.golesContra;
        case 'plantilla':
          return b.plantillaActiva - a.plantillaActiva;
        case 'alertas':
          return b.alertasActivas - a.alertasActivas;
      }
    });

    return { agrupadoPor: 'equipo', ordenarPor, equipos: filas };
  }

  private alertasAcademia() {
    const deportivas = this.datos.equipos
      .map((eq) => ({
        equipo: eq.nombre,
        alertas: alertasDe(eq.datos).map((a) => this.anonimizarAlerta(a)),
      }))
      .filter((e) => e.alertas.length > 0);

    const salidasProgramadas = this.datos.ninos.salidaProgramada.map((s) => ({
      nino: this.aliasDePersona(s.personaId),
      fechaSalida: s.fechaSalida,
      equipos: s.equipos,
    }));

    const bajaAsistencia = this.datos.asistenciaNinos
      .filter((a) => a.total >= 3 && a.porcentaje !== null && a.porcentaje < 60)
      .sort((a, b) => (a.porcentaje ?? 100) - (b.porcentaje ?? 100))
      .slice(0, 10)
      .map((a) => ({
        nino: this.aliasDePersona(a.personaId),
        equipos: a.equipos,
        presentes: a.presentes,
        total: a.total,
        asistenciaPct: a.porcentaje,
      }));

    // Señal compuesta de retención: niños que combinan >= 2 factores de riesgo.
    const bajaAsistenciaSet = new Set(
      this.datos.asistenciaNinos
        .filter((a) => a.total >= 3 && a.porcentaje !== null && a.porcentaje < 60)
        .map((a) => a.personaId),
    );
    const salidaSet = new Set(this.datos.ninos.salidaProgramada.map((s) => s.personaId));
    const morosoSet = new Set(
      this.datos.cartera.pendientes.filter((p) => p.diasAtraso > 0).map((p) => p.personaId),
    );
    const tardeSet = new Set(this.datos.cartera.sueleTarde.map((s) => s.personaId));

    const candidatos = new Set([...bajaAsistenciaSet, ...salidaSet, ...morosoSet, ...tardeSet]);
    const riesgoAltoRetencion: { nino: string; senales: string[] }[] = [];

    for (const personaId of candidatos) {
      const senales: string[] = [];
      if (salidaSet.has(personaId)) senales.push('salida_programada');
      if (bajaAsistenciaSet.has(personaId)) senales.push('baja_asistencia');
      if (morosoSet.has(personaId)) senales.push('en_mora');
      if (tardeSet.has(personaId)) senales.push('suele_pagar_tarde');
      if (senales.length >= 2) {
        riesgoAltoRetencion.push({ nino: this.aliasDePersona(personaId), senales });
      }
    }

    const morososUrgentes = this.datos.cartera.pendientes
      .filter((p) => p.diasAtraso > 0)
      .sort((a, b) => b.diasAtraso - a.diasAtraso || b.saldo - a.saldo)
      .slice(0, 8)
      .map((p) => ({
        nino: this.aliasDePersona(p.personaId),
        equipos: p.equipos,
        saldo: p.saldo,
        diasAtraso: p.diasAtraso,
        suelePagarTarde: p.sueleTarde,
      }));

    const equiposSinEntrenamientosRecientes = this.datos.equipos
      .filter((eq) => eq.entrenamientosUltimos30Dias === 0 && eq.plantillaActiva > 0)
      .map((eq) => ({ equipo: eq.nombre, entrenadores: eq.entrenadores }));

    const semaforoRetencion = this.datos.retencion
      ? {
          conteo: this.datos.retencion.conteo,
          familiasEnRiesgo: this.datos.retencion.familiasEnRiesgo.map((f) => ({
            color: f.color,
            score: f.score,
            tendencia: f.tendencia,
            ninos: f.personaIds.map((pid) => this.aliasDePersona(pid)),
            equipos: f.equipos,
            causaPrincipal: f.causaPrincipal,
            accionSugerida: f.accionSugerida,
            tuvoSeguimientoReciente: f.tuvoSeguimientoReciente,
          })),
          alertasEstructuralesPorEquipo: this.datos.retencion.alertasEstructurales,
          motivosRetiro: this.datos.retencion.motivosRetiro,
        }
      : undefined;

    return {
      deportivas,
      retencion: {
        riesgoAlto: riesgoAltoRetencion.slice(0, 10),
        salidasProgramadas,
        bajaAsistencia,
        ...(semaforoRetencion ? { semaforo: semaforoRetencion } : {}),
      },
      cartera: {
        morososUrgentes,
        totalMorosos: this.datos.cartera.pendientes.filter((p) => p.diasAtraso > 0).length,
      },
      operativas: {
        duplicadosPendientes: this.datos.ninos.duplicadosPendientes,
        equiposSinEntrenamientosUltimos30Dias: equiposSinEntrenamientosRecientes,
      },
    };
  }

  private resumenCartera() {
    const cfg = this.datos.configuracionCobros;
    const cartera = this.datos.cartera;
    const morosos = cartera.pendientes.filter((p) => p.diasAtraso > 0);
    const alDiaConPendientePorVencer = cartera.pendientes.filter((p) => p.diasAtraso === 0).length;

    return {
      configuracion: {
        cobrosActivos: cfg.cobrosDesde !== null,
        cobrosDesde: cfg.cobrosDesde,
        valorMensualidad: cfg.valorMensualidad,
        diaVencimiento: cfg.diaVencimiento,
        prontoPago: cfg.prontoPago,
        sumarValorYako: cfg.sumarValorYako,
      },
      mesEnCurso: {
        periodo: `${cartera.mes.periodo.anio}-${String(cartera.mes.periodo.mes).padStart(2, '0')}`,
        mensualidadesGeneradas: cartera.mes.generadas,
        mensualidadesPagadas: cartera.mes.pagadas,
        tasaRecaudoMesPct:
          cartera.mes.generadas > 0
            ? Math.round((cartera.mes.pagadas / cartera.mes.generadas) * 100)
            : null,
        conProntoPago: cartera.mes.prontoPago,
        enFecha: cartera.mes.enFecha,
        tardio: cartera.mes.tardio,
        descuentosOtorgados: cartera.mes.descuentos,
        recaudado: cartera.mes.recaudado,
      },
      carteraActual: {
        totalPendiente: cartera.totalPendiente,
        totalVencido: cartera.totalVencido,
        ninosConDeudaVencida: morosos.length,
        ninosConSaldoPorVencer: alDiaConPendientePorVencer,
        ninosActivos: this.datos.ninos.activos,
        ninosConDescuentoOBeca: this.datos.ninos.conDescuentoOBeca,
        porcentajeMorosos:
          this.datos.ninos.activos > 0
            ? Math.round((morosos.length / this.datos.ninos.activos) * 100)
            : 0,
      },
      topMorosos: morosos
        .slice()
        .sort((a, b) => b.diasAtraso - a.diasAtraso || b.saldo - a.saldo)
        .slice(0, 10)
        .map((m) => ({
          nino: this.aliasDePersona(m.personaId),
          equipos: m.equipos,
          saldo: m.saldo,
          cuentasPendientes: m.cuentas,
          diasAtraso: m.diasAtraso,
          suelePagarTarde: m.sueleTarde,
        })),
      habitoPagoTardio: cartera.sueleTarde.slice(0, 10).map((s) => ({
        nino: this.aliasDePersona(s.personaId),
        cuentasTardias: s.historial.tardias,
        cuentasEvaluadas: s.historial.pagadas,
        atrasoPromedioDias: s.historial.atrasoPromedio,
      })),
      facturacionYako: this.datos.facturacionYako,
    };
  }

  private actividadEntrenadores(args: Record<string, unknown>) {
    const filtro = typeof args.entrenador === 'string' ? plano(args.entrenador) : null;
    const equipoPorId = new Map(this.datos.equipos.map((e) => [e.equipoId, e]));

    const lista = this.datos.entrenadores
      .filter((e) => !filtro || plano(e.nombre).includes(filtro))
      .map((ent) => {
        const equipos = ent.equipoIds
          .map((id) => equipoPorId.get(id))
          .filter((e): e is EquipoAcademiaIa => Boolean(e));

        let entrenamientos30d = 0;
        let esperados30d = 0;
        let entrenamientosTemporada = 0;
        let partidos = 0;
        let ganados = 0;
        let empatados = 0;
        let perdidos = 0;
        let alertasTotales = 0;
        const asistencias: number[] = [];
        const notas: number[] = [];
        let partidosConMinutos = 0;

        for (const eq of equipos) {
          entrenamientos30d += eq.entrenamientosUltimos30Dias;
          esperados30d += eq.entrenamientosEsperados30Dias;
          entrenamientosTemporada += eq.entrenamientosTemporada;
          if (eq.asistenciaPromedio !== null) asistencias.push(eq.asistenciaPromedio);

          const r = resultadosDe(eq.datos.partidos);
          partidos += r.partidos;
          ganados += r.ganados;
          empatados += r.empatados;
          perdidos += r.perdidos;
          alertasTotales += alertasDe(eq.datos).length;

          for (const f of eq.datos.filas) {
            if (f.promedio !== null) notas.push(f.promedio);
          }
          for (const pp of eq.datos.porPartido) {
            if (pp.minutoFinal > 0) partidosConMinutos++;
          }
        }

        return {
          entrenador: ent.nombre,
          equipos: equipos.map((e) => ({
            nombre: e.nombre,
            sede: e.sede,
            plantilla: e.plantillaActiva,
            asistenciaPct: e.asistenciaPromedio,
          })),
          diasRecurrentesPorSemana: ent.diasRecurrentesSemana,
          entrenamientosUltimos30Dias: entrenamientos30d,
          entrenamientosEsperados30Dias: esperados30d,
          cumplimientoRegistroEntrenosPct:
            esperados30d > 0
              ? Math.min(100, Math.round((entrenamientos30d / esperados30d) * 100))
              : null,
          entrenamientosTemporada,
          asistenciaPromedioPct: promedio(asistencias),
          partidosCerrados: partidos,
          balancePartidos: { ganados, empatados, perdidos },
          porcentajePartidosConReloj:
            partidos > 0 ? Math.round((partidosConMinutos / partidos) * 100) : null,
          notaMediaEquipos: promedio(notas),
          alertasEnSusEquipos: alertasTotales,
        };
      });

    return { entrenadores: lista };
  }

  private detalleEquipo(args: Record<string, unknown>) {
    const buscado = typeof args.equipo === 'string' ? plano(args.equipo) : '';
    if (!buscado) return { error: 'Indica el nombre del equipo' };

    const eq =
      this.datos.equipos.find((e) => plano(e.nombre) === buscado) ??
      this.datos.equipos.find((e) => plano(e.nombre).includes(buscado));

    if (!eq) {
      return {
        error: `No encontré un equipo llamado "${String(args.equipo)}".`,
        equiposDisponibles: this.datos.equipos.map((e) => e.nombre),
      };
    }

    const r = resultadosDe(eq.datos.partidos);
    const tramos = golesPorTramo(eq.datos.porPartido);
    const evolucion = evolucionMarcador(
      eq.datos.porPartido,
      new Map(eq.datos.partidos.map((p) => [p.id, marcadorDe(p)])),
    );
    const alertas = alertasDe(eq.datos).map((a) => this.anonimizarAlerta(a));

    const destacados = eq.datos.filas
      .slice()
      .sort((a, b) => (b.promedio ?? 0) - (a.promedio ?? 0))
      .slice(0, 8)
      .map((f) => ({
        jugador: this.aliasDeJugador(f.jugadorId),
        partidos: f.partidos,
        minutos: f.minutos,
        goles: f.goles,
        asistencias: f.asistencias,
        notaMedia: f.promedio,
      }));

    return {
      equipo: eq.nombre,
      sede: eq.sede,
      categoria: eq.categoria,
      entrenadores: eq.entrenadores,
      plantillaActiva: eq.plantillaActiva,
      entrenamientosTemporada: eq.entrenamientosTemporada,
      asistenciaPromedioPct: eq.asistenciaPromedio,
      resultados: r,
      destacados,
      golesPorTramo: tramos,
      evolucionMarcador: evolucion,
      alertas,
    };
  }

  private rankingAcademia(args: Record<string, unknown>) {
    const metrica =
      typeof args.metrica === 'string' &&
      (METRICAS_RANKING_ACADEMIA as readonly string[]).includes(args.metrica)
        ? (args.metrica as (typeof METRICAS_RANKING_ACADEMIA)[number])
        : null;
    if (!metrica) return { error: 'Métrica no válida' };

    const cantidad = Math.min(15, Math.max(1, Number(args.cantidad ?? 5) || 5));
    const eqFiltro = typeof args.equipo === 'string' ? plano(args.equipo) : null;
    const catFiltro = typeof args.categoria === 'string' ? plano(args.categoria) : null;

    if (metrica === 'asistencia') {
      const lista = this.datos.asistenciaNinos
        .filter((a) => a.total > 0 && a.porcentaje !== null)
        .filter((a) => !eqFiltro || a.equipos.some((n) => plano(n).includes(eqFiltro)))
        .map((a) => ({
          nino: this.aliasDePersona(a.personaId),
          equipos: a.equipos,
          presentes: a.presentes,
          total: a.total,
          asistenciaPct: a.porcentaje ?? 0,
          pocaMuestra: a.total < 3,
        }))
        .sort(
          (a, b) =>
            Number(a.pocaMuestra) - Number(b.pocaMuestra) ||
            b.asistenciaPct - a.asistenciaPct ||
            b.presentes - a.presentes,
        )
        .slice(0, cantidad);

      return { metrica, puestos: lista };
    }

    const equipos = this.datos.equipos.filter((eq) => {
      if (eqFiltro && !plano(eq.nombre).includes(eqFiltro)) return false;
      if (catFiltro && (!eq.categoria || !plano(eq.categoria).includes(catFiltro))) return false;
      return true;
    });

    const filas: {
      jugador: string;
      equipo: string;
      partidos: number;
      minutos: number;
      valor: number;
      pocaMuestra?: boolean;
    }[] = [];

    for (const eq of equipos) {
      for (const f of eq.datos.filas) {
        const valor =
          metrica === 'nota'
            ? (f.promedio ?? 0)
            : metrica === 'goles'
              ? f.goles
              : metrica === 'asistencias'
                ? f.asistencias
                : metrica === 'minutos'
                  ? f.minutos
                  : metrica === 'recuperaciones'
                    ? f.recuperaciones
                    : metrica === 'bloqueos'
                      ? f.bloqueos
                      : f.atajadas;
        if (valor <= 0) continue;

        filas.push({
          jugador: this.aliasDeJugador(f.jugadorId),
          equipo: eq.nombre,
          partidos: f.partidos,
          minutos: f.minutos,
          valor,
          ...(metrica === 'nota' ? { pocaMuestra: f.partidos < 3 } : {}),
        });
      }
    }

    filas.sort(
      (a, b) =>
        Number(Boolean(a.pocaMuestra)) - Number(Boolean(b.pocaMuestra)) ||
        b.valor - a.valor ||
        b.partidos - a.partidos,
    );

    return { metrica, puestos: filas.slice(0, cantidad) };
  }

  private anonimizarAlerta(alerta: Alerta): Record<string, unknown> {
    switch (alerta.tipo) {
      case 'sin_minutos':
        return {
          tipo: alerta.tipo,
          partidosDelEquipo: alerta.partidosDelEquipo,
          jugadores: alerta.jugadores.map((j) => this.aliasDeJugador(j.jugadorId)),
        };
      case 'pocos_minutos':
        return {
          tipo: alerta.tipo,
          promedioPlantelMin: alerta.promedio,
          partidosConReloj: alerta.partidosConReloj,
          jugadores: alerta.jugadores.map((j) => ({
            jugador: this.aliasDeJugador(j.jugadorId),
            minutos: j.minutos,
          })),
        };
      case 'goles_en_tramo':
        return {
          tipo: alerta.tipo,
          tramo: `${alerta.desde}-${alerta.hasta}'`,
          enContra: alerta.enContra,
          totalEnContra: alerta.total,
        };
      case 'goles_tras_anotar':
        return { tipo: alerta.tipo, cantidad: alerta.cantidad };
      case 'racha_sin_ganar':
        return { tipo: alerta.tipo, partidos: alerta.partidos };
      case 'registro_incompleto':
        return { tipo: alerta.tipo, jugadas: alerta.jugadas };
    }
  }
}
