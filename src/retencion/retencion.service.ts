import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, lte, notInArray } from 'drizzle-orm';
import { CobrosService } from '../cobros/cobros.service';
import { DbService } from '../db/db.service';
import {
  academias,
  actividadFamilia,
  acudientesContacto,
  configuracionRetencion,
  consultasIa,
  cuentasCobro,
  descuentosNino,
  encuestasSalida,
  entrenamientoPresentes,
  entrenamientos,
  equipos,
  jugadores,
  personas,
  personasPeriodosActivos,
  preguntasFamilia,
  respuestasFamilia,
  seguimientosFamilia,
  semaforoFamilia,
  semaforoFamiliaHistorial,
  sesiones,
  usuarios,
  usuariosJugadores,
} from '../db/schema';
import type { SenalGuardada } from '../db/schema/retencion';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import { NotificadorService } from '../facturacion/notificador.service';
import { condicionJugadorVisible } from '../jugadores/visibilidad';
import { hoyLocal } from '../partidos/fechas';
import { textosRetencion } from '../textos/retencion';
import {
  debeAvisarDirector,
  detectarAlertasEstructuralesEquipo,
  evaluarFamilia,
  UMBRALES_POR_DEFECTO,
  type AlertaEstructuralEquipo,
  type ColorSemaforo,
  type DatosNinoRiesgo,
  type TendenciaSemaforo,
  type UmbralesRetencion,
} from './calculo-riesgo';
import { agruparFamilias } from './familias';

const EQUIPOS_EN_PARALELO = 4;
const VENTANA_RESPUESTAS_DIAS = 45;
const VENTANA_VOZ_NINO_DIAS = 90;
const VENTANA_ACTIVIDAD_DIAS = 180;

export interface ConfiguracionRetencionVista {
  activo: boolean;
  maxPreguntasMes: number;
  vozNinoActiva: boolean;
  encuestaSalidaActiva: boolean;
  entrenadorVeRespuestas: boolean;
  diasMoraAlerta: number;
  pctAsistenciaAlerta: number;
  partidosSinMinutosAlerta: number;
}

export interface ActualizarConfiguracionRetencionEntrada {
  activo?: boolean;
  maxPreguntasMes?: number;
  vozNinoActiva?: boolean;
  encuestaSalidaActiva?: boolean;
  entrenadorVeRespuestas?: boolean;
  diasMoraAlerta?: number;
  pctAsistenciaAlerta?: number;
  partidosSinMinutosAlerta?: number;
}

export interface FamiliaSemaforoVista {
  id: string;
  claveFamilia: string;
  acudienteNombre: string | null;
  acudienteVinculado: boolean;
  hijos: { personaId: string; nombre: string; equipos: string[] }[];
  equipoIds: string[];
  sedeIds: string[];
  color: ColorSemaforo;
  score: number;
  scoreHace7d: number | null;
  tendencia: TendenciaSemaforo;
  salidaProgramada: boolean;
  causaPrincipal: string | null;
  accionSugerida: string | null;
  senales: (SenalGuardada & { ninoNombre: string })[];
  ultimoSeguimiento: {
    id: string;
    nota: string;
    usuarioNombre: string | null;
    creadoEn: string;
  } | null;
  ultimoAvisoEn: string | null;
  calculadoEn: string;
}

export interface DetalleFamiliaRetencion extends FamiliaSemaforoVista {
  seguimientos: {
    id: string;
    nota: string;
    usuarioNombre: string | null;
    colorEnSeguimiento: ColorSemaforo;
    scoreEnSeguimiento: number;
    creadoEn: string;
  }[];
  respuestasRecientes: {
    id: string;
    personaId: string;
    ninoNombre: string;
    tipoPregunta: string;
    valorCodigo: string;
    textoLibre: string | null;
    respondidaEn: string;
  }[];
}

export interface ResumenRetencionAcademia {
  calculadoEn: string | null;
  conteo: {
    rojo: number;
    amarillo: number;
    verde: number;
    salidaProgramada: number;
    total: number;
  };
  alertasEstructurales: AlertaEstructuralEquipo[];
  vozNinoPorEquipo: {
    equipoId: string;
    equipoNombre: string;
    feliz: number;
    neutral: number;
    triste: number;
    total: number;
    porcentajeFeliz: number;
  }[];
  motivosRetiro: {
    motivo: string;
    cantidad: number;
    porcentaje: number;
  }[];
}

/** Datos estrictamente sin PII para las herramientas de IA de academia. */
export interface ResumenRetencionIa {
  conteo: {
    rojo: number;
    amarillo: number;
    verde: number;
    salidaProgramada: number;
  };
  familiasEnRiesgo: {
    color: ColorSemaforo;
    score: number;
    tendencia: TendenciaSemaforo;
    personaIds: string[];
    equipos: string[];
    causaPrincipal: string | null;
    accionSugerida: string | null;
    tuvoSeguimientoReciente: boolean;
  }[];
  alertasEstructurales: AlertaEstructuralEquipo[];
  motivosRetiro: { motivo: string; cantidad: number }[];
}

export interface AlertaRetencionEquipo {
  color: ColorSemaforo;
  score: number;
  hijos: string[];
  causaPrincipal: string | null;
}

const DEFAULT_CONFIG: ConfiguracionRetencionVista = {
  activo: true,
  maxPreguntasMes: 2,
  vozNinoActiva: true,
  encuestaSalidaActiva: true,
  entrenadorVeRespuestas: false,
  ...UMBRALES_POR_DEFECTO,
};

/**
 * Servicio principal de Retención y Satisfacción (Fase 3A).
 * Orquesta la lectura en bloque de datos reales de la academia, ejecuta el
 * motor puro de riesgo (`calculo-riesgo.ts`), persiste el semáforo diario,
 * envía avisos al director y expone consultas para el panel, el bot y la IA.
 */
@Injectable()
export class RetencionService {
  private readonly logger = new Logger(RetencionService.name);

  constructor(
    private readonly db: DbService,
    private readonly ambitos: AmbitoService,
    private readonly cobros: CobrosService,
    private readonly notificador: NotificadorService,
  ) {}

  async obtenerConfiguracion(academiaId: string): Promise<ConfiguracionRetencionVista> {
    const [fila] = await this.db.db
      .select()
      .from(configuracionRetencion)
      .where(eq(configuracionRetencion.academiaId, academiaId))
      .limit(1);

    if (!fila) return { ...DEFAULT_CONFIG };

    return {
      activo: fila.activo,
      maxPreguntasMes: fila.maxPreguntasMes,
      vozNinoActiva: fila.vozNinoActiva,
      encuestaSalidaActiva: fila.encuestaSalidaActiva,
      entrenadorVeRespuestas: fila.entrenadorVeRespuestas,
      diasMoraAlerta: fila.diasMoraAlerta,
      pctAsistenciaAlerta: fila.pctAsistenciaAlerta,
      partidosSinMinutosAlerta: fila.partidosSinMinutosAlerta,
    };
  }

  async actualizarConfiguracion(
    academiaId: string,
    entrada: ActualizarConfiguracionRetencionEntrada,
    usuarioId: string,
  ): Promise<ConfiguracionRetencionVista> {
    const actual = await this.obtenerConfiguracion(academiaId);
    const siguiente: ConfiguracionRetencionVista = {
      activo: entrada.activo ?? actual.activo,
      maxPreguntasMes: entrada.maxPreguntasMes ?? actual.maxPreguntasMes,
      vozNinoActiva: entrada.vozNinoActiva ?? actual.vozNinoActiva,
      encuestaSalidaActiva: entrada.encuestaSalidaActiva ?? actual.encuestaSalidaActiva,
      entrenadorVeRespuestas: entrada.entrenadorVeRespuestas ?? actual.entrenadorVeRespuestas,
      diasMoraAlerta: entrada.diasMoraAlerta ?? actual.diasMoraAlerta,
      pctAsistenciaAlerta: entrada.pctAsistenciaAlerta ?? actual.pctAsistenciaAlerta,
      partidosSinMinutosAlerta: entrada.partidosSinMinutosAlerta ?? actual.partidosSinMinutosAlerta,
    };

    await this.db.db
      .insert(configuracionRetencion)
      .values({
        academiaId,
        ...siguiente,
        actualizadoPor: usuarioId,
        actualizadoEn: new Date(),
      })
      .onConflictDoUpdate({
        target: configuracionRetencion.academiaId,
        set: {
          ...siguiente,
          actualizadoPor: usuarioId,
          actualizadoEn: new Date(),
        },
      });

    return siguiente;
  }

  /**
   * Tarea diaria (`POST /tareas/diarias`): recalcula el semáforo de todas las
   * academias y envía avisos a directores por nuevas familias en rojo.
   * Devuelve el total de avisos enviados al staff.
   */
  async recalcularTodasLasAcademias(hoy: string): Promise<number> {
    const lista = await this.db.db.select({ id: academias.id }).from(academias);
    let avisosTotales = 0;

    for (const ac of lista) {
      try {
        const res = await this.recalcularAcademia(ac.id, hoy, { enviarAvisos: true });
        avisosTotales += res.avisosEnviados;
      } catch (error) {
        this.logger.warn(
          `Error recalculando retención de academia ${ac.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return avisosTotales;
  }

  /**
   * Recalcula el semáforo de una academia, persiste snapshot diario y envía
   * avisos al director cuando corresponde. Totalmente idempotente por día.
   */
  async recalcularAcademia(
    academiaId: string,
    hoy = hoyLocal(),
    opciones: { enviarAvisos?: boolean; ahora?: Date } = {},
  ): Promise<{
    familiasEvaluadas: number;
    enRojo: number;
    enAmarillo: number;
    avisosEnviados: number;
  }> {
    const ahora = opciones.ahora ?? new Date();
    const temporada = temporadaActual(ahora);
    const hace30d = restarDiasIso(hoy, 30);
    const hace90d = restarDiasIso(hoy, 90);
    const hace7d = restarDiasIso(hoy, 7);
    const desdeRespuestas = new Date(ahora.getTime() - VENTANA_RESPUESTAS_DIAS * 86_400_000);
    const desdeVozNino = new Date(ahora.getTime() - VENTANA_VOZ_NINO_DIAS * 86_400_000);
    const desdeActividad = new Date(ahora.getTime() - VENTANA_ACTIVIDAD_DIAS * 86_400_000);

    const [[academia], config, personasActivas, equiposFilas, cartera, configCobros, existentes] =
      await Promise.all([
        this.db.db
          .select({ id: academias.id, nombre: academias.nombre })
          .from(academias)
          .where(eq(academias.id, academiaId))
          .limit(1),
        this.obtenerConfiguracion(academiaId),
        this.db.db
          .select({
            id: personas.id,
            nombre: personas.nombre,
            inactivacionProgramadaPara: personas.inactivacionProgramadaPara,
          })
          .from(personas)
          .where(and(eq(personas.academiaId, academiaId), eq(personas.estado, 'activo'))),
        this.db.db
          .select({
            id: equipos.id,
            nombre: equipos.nombre,
            sedeId: equipos.sedeId,
          })
          .from(equipos)
          .where(eq(equipos.academiaId, academiaId)),
        this.cobros.cartera(academiaId, hoy),
        this.cobros.configuracion(academiaId),
        this.db.db.select().from(semaforoFamilia).where(eq(semaforoFamilia.academiaId, academiaId)),
      ]);

    if (!academia) throw new NotFoundException('Academia no encontrada');

    if (personasActivas.length === 0) {
      if (existentes.length > 0) {
        await this.db.db.delete(semaforoFamilia).where(eq(semaforoFamilia.academiaId, academiaId));
      }
      return { familiasEvaluadas: 0, enRojo: 0, enAmarillo: 0, avisosEnviados: 0 };
    }

    const personaIds = personasActivas.map((p) => p.id);
    const equipoIds = equiposFilas.map((e) => e.id);
    const nombrePersona = new Map(personasActivas.map((p) => [p.id, p.nombre]));
    const equipoInfo = new Map(equiposFilas.map((e) => [e.id, e]));

    // Carga en bloque de todas las señales reales de los niños activos.
    const [
      periodosFilas,
      fichasFilas,
      becasFilas,
      contactosFilas,
      entrenosFilas,
      presentesFilas,
      cuentasPagadasFilas,
      cuentasVencidasFilas,
      respuestasFilas,
      semaforosPreviosHistorial,
      seguimientosPrevios,
    ] = await Promise.all([
      this.db.db
        .select({
          personaId: personasPeriodosActivos.personaId,
          desde: personasPeriodosActivos.desde,
          hasta: personasPeriodosActivos.hasta,
        })
        .from(personasPeriodosActivos)
        .where(inArray(personasPeriodosActivos.personaId, personaIds)),
      equipoIds.length > 0
        ? this.db.db
            .select({
              jugadorId: jugadores.id,
              personaId: jugadores.personaId,
              equipoId: jugadores.equipoId,
            })
            .from(jugadores)
            .where(and(inArray(jugadores.equipoId, equipoIds), condicionJugadorVisible(hoy)))
        : Promise.resolve([]),
      this.db.db
        .select({ personaId: descuentosNino.personaId, tipo: descuentosNino.tipo })
        .from(descuentosNino)
        .where(and(inArray(descuentosNino.personaId, personaIds), eq(descuentosNino.tipo, 'beca'))),
      this.db.db
        .select({
          personaId: acudientesContacto.personaId,
          celular: acudientesContacto.celular,
          nombre: acudientesContacto.nombre,
          usuarioId: acudientesContacto.usuarioId,
        })
        .from(acudientesContacto)
        .where(inArray(acudientesContacto.personaId, personaIds)),
      equipoIds.length > 0
        ? this.db.db
            .select({
              id: entrenamientos.id,
              equipoId: entrenamientos.equipoId,
              fecha: entrenamientos.fecha,
            })
            .from(entrenamientos)
            .where(
              and(
                inArray(entrenamientos.equipoId, equipoIds),
                gte(entrenamientos.fecha, hace90d),
                lte(entrenamientos.fecha, hoy),
              ),
            )
            .orderBy(desc(entrenamientos.fecha))
        : Promise.resolve([]),
      equipoIds.length > 0
        ? this.db.db
            .select({
              entrenamientoId: entrenamientoPresentes.entrenamientoId,
              jugadorId: entrenamientoPresentes.jugadorId,
            })
            .from(entrenamientoPresentes)
            .innerJoin(
              entrenamientos,
              eq(entrenamientos.id, entrenamientoPresentes.entrenamientoId),
            )
            .where(
              and(
                inArray(entrenamientos.equipoId, equipoIds),
                gte(entrenamientos.fecha, hace90d),
                lte(entrenamientos.fecha, hoy),
              ),
            )
        : Promise.resolve([]),
      this.db.db
        .select({
          personaId: cuentasCobro.personaId,
          modalidad: cuentasCobro.modalidad,
          anio: cuentasCobro.anio,
          mes: cuentasCobro.mes,
        })
        .from(cuentasCobro)
        .where(
          and(
            eq(cuentasCobro.academiaId, academiaId),
            eq(cuentasCobro.concepto, 'mensualidad'),
            eq(cuentasCobro.estado, 'pagada'),
            inArray(cuentasCobro.personaId, personaIds),
          ),
        )
        .orderBy(desc(cuentasCobro.anio), desc(cuentasCobro.mes)),
      this.db.db
        .select({ personaId: cuentasCobro.personaId })
        .from(cuentasCobro)
        .where(
          and(
            eq(cuentasCobro.academiaId, academiaId),
            eq(cuentasCobro.estado, 'pendiente'),
            inArray(cuentasCobro.personaId, personaIds),
            lt(cuentasCobro.venceEn, hoy),
          ),
        ),
      this.db.db
        .select({
          personaId: respuestasFamilia.personaId,
          tipoPregunta: preguntasFamilia.tipo,
          valorCodigo: respuestasFamilia.valorCodigo,
          respondidaEn: respuestasFamilia.respondidaEn,
        })
        .from(respuestasFamilia)
        .innerJoin(preguntasFamilia, eq(preguntasFamilia.id, respuestasFamilia.preguntaId))
        .where(
          and(
            eq(respuestasFamilia.academiaId, academiaId),
            inArray(respuestasFamilia.personaId, personaIds),
            gte(respuestasFamilia.respondidaEn, desdeVozNino),
          ),
        )
        .orderBy(desc(respuestasFamilia.respondidaEn)),
      existentes.length > 0
        ? this.db.db
            .select({
              semaforoId: semaforoFamiliaHistorial.semaforoId,
              fecha: semaforoFamiliaHistorial.fecha,
              score: semaforoFamiliaHistorial.score,
            })
            .from(semaforoFamiliaHistorial)
            .where(
              and(
                eq(semaforoFamiliaHistorial.academiaId, academiaId),
                lte(semaforoFamiliaHistorial.fecha, hace7d),
              ),
            )
            .orderBy(desc(semaforoFamiliaHistorial.fecha))
        : Promise.resolve([]),
      existentes.length > 0
        ? this.db.db
            .select({
              semaforoId: seguimientosFamilia.semaforoId,
              creadoEn: seguimientosFamilia.creadoEn,
              scoreEnSeguimiento: seguimientosFamilia.scoreEnSeguimiento,
              colorEnSeguimiento: seguimientosFamilia.colorEnSeguimiento,
            })
            .from(seguimientosFamilia)
            .where(eq(seguimientosFamilia.academiaId, academiaId))
            .orderBy(desc(seguimientosFamilia.creadoEn))
        : Promise.resolve([]),
    ]);

    // Vínculos de `usuarios_jugadores` para los jugadores visibles.
    const jugadorIds = fichasFilas.map((f) => f.jugadorId);
    const personaPorJugador = new Map<string, string>();
    const jugadoresPorPersona = new Map<string, { jugadorId: string; equipoId: string }[]>();
    for (const f of fichasFilas) {
      if (!f.personaId) continue;
      personaPorJugador.set(f.jugadorId, f.personaId);
      const lista = jugadoresPorPersona.get(f.personaId) ?? [];
      lista.push({ jugadorId: f.jugadorId, equipoId: f.equipoId });
      jugadoresPorPersona.set(f.personaId, lista);
    }

    const vinculosFilas =
      jugadorIds.length > 0
        ? await this.db.db
            .select({
              jugadorId: usuariosJugadores.jugadorId,
              usuarioId: usuariosJugadores.usuarioId,
              nombre: usuarios.nombre,
            })
            .from(usuariosJugadores)
            .innerJoin(usuarios, eq(usuarios.id, usuariosJugadores.usuarioId))
            .where(inArray(usuariosJugadores.jugadorId, jugadorIds))
        : [];

    const vinculosUsuario = vinculosFilas
      .map((v) => {
        const personaId = personaPorJugador.get(v.jugadorId);
        return personaId ? { personaId, usuarioId: v.usuarioId, nombre: v.nombre } : null;
      })
      .filter((x): x is { personaId: string; usuarioId: string; nombre: string } => x !== null);

    // Agrupar niños en unidades familiares.
    const unidades = agruparFamilias(personaIds, vinculosUsuario, contactosFilas);

    // Actividad digital de los acudientes vinculados (sesiones, consultas IA, aperturas).
    const acudienteUsuarioIds = [
      ...new Set(
        unidades.map((u) => u.acudienteUsuarioId).filter((id): id is string => id !== null),
      ),
    ];

    const [sesionesFam, consultasFam, aperturasFam] =
      acudienteUsuarioIds.length > 0
        ? await Promise.all([
            this.db.db
              .select({ usuarioId: sesiones.usuarioId, fecha: sesiones.ultimoUsoEn })
              .from(sesiones)
              .where(
                and(
                  inArray(sesiones.usuarioId, acudienteUsuarioIds),
                  eq(sesiones.cara, 'familia'),
                  gte(sesiones.ultimoUsoEn, desdeActividad),
                ),
              ),
            this.db.db
              .select({ usuarioId: consultasIa.usuarioId, fecha: consultasIa.creadoEn })
              .from(consultasIa)
              .where(
                and(
                  inArray(consultasIa.usuarioId, acudienteUsuarioIds),
                  eq(consultasIa.audiencia, 'familia'),
                  gte(consultasIa.creadoEn, desdeActividad),
                ),
              ),
            this.db.db
              .select({ usuarioId: actividadFamilia.usuarioId, fecha: actividadFamilia.creadoEn })
              .from(actividadFamilia)
              .where(
                and(
                  eq(actividadFamilia.academiaId, academiaId),
                  inArray(actividadFamilia.usuarioId, acudienteUsuarioIds),
                  gte(actividadFamilia.creadoEn, desdeActividad),
                ),
              ),
          ])
        : [[], [], []];

    const ultimaActividadPorUsuario = new Map<string, Date>();
    const registrarActividad = (usuarioId: string | null, fecha: Date): void => {
      if (!usuarioId) return;
      const previa = ultimaActividadPorUsuario.get(usuarioId);
      if (!previa || fecha > previa) ultimaActividadPorUsuario.set(usuarioId, fecha);
    };
    for (const s of sesionesFam) registrarActividad(s.usuarioId, s.fecha);
    for (const c of consultasFam) registrarActividad(c.usuarioId, c.fecha);
    for (const a of aperturasFam) registrarActividad(a.usuarioId, a.fecha);

    // Datos deportivos por equipo en lotes de a 4 para calcular minutos reales.
    const datosPorEquipo = new Map<string, Awaited<ReturnType<AmbitoService['datosDe']>>>();
    for (let i = 0; i < equipoIds.length; i += EQUIPOS_EN_PARALELO) {
      const lote = equipoIds.slice(i, i + EQUIPOS_EN_PARALELO);
      const resLote = await Promise.all(
        lote.map((id) => this.ambitos.datosDe(id, temporada, { tipo: 'temporada' })),
      );
      lote.forEach((id, idx) => datosPorEquipo.set(id, resLote[idx]));
    }

    // Índices auxiliares para armar `DatosNinoRiesgo` en O(1).
    const periodosPorPersona = new Map<string, { desde: string; hasta: string | null }[]>();
    for (const p of periodosFilas) {
      const lista = periodosPorPersona.get(p.personaId) ?? [];
      lista.push({ desde: p.desde, hasta: p.hasta });
      periodosPorPersona.set(p.personaId, lista);
    }

    const becadosSet = new Set(becasFilas.map((b) => b.personaId));

    const entrenosPorEquipo = new Map<string, { id: string; fecha: string }[]>();
    for (const e of entrenosFilas) {
      const lista = entrenosPorEquipo.get(e.equipoId) ?? [];
      lista.push({ id: e.id, fecha: e.fecha });
      entrenosPorEquipo.set(e.equipoId, lista);
    }

    const presentesPorEntreno = new Map<string, Set<string>>();
    for (const pr of presentesFilas) {
      const set = presentesPorEntreno.get(pr.entrenamientoId) ?? new Set<string>();
      set.add(pr.jugadorId);
      presentesPorEntreno.set(pr.entrenamientoId, set);
    }

    const pendientePorPersona = new Map(cartera.pendientes.map((p) => [p.personaId, p]));
    const sueleTardeSet = new Set(cartera.sueleTarde.map((s) => s.personaId));

    // Últimas 2 mensualidades pagadas por persona para detectar regresión de pronto pago.
    const ultimasPagadasPorPersona = new Map<string, (string | null)[]>();
    for (const c of cuentasPagadasFilas) {
      const lista = ultimasPagadasPorPersona.get(c.personaId) ?? [];
      if (lista.length < 3) {
        lista.push(c.modalidad);
        ultimasPagadasPorPersona.set(c.personaId, lista);
      }
    }

    // Conteo exacto de cuentas realmente vencidas (`vence_en < hoy`), excluyendo cobros aún en plazo.
    const cuentasVencidasPorPersona = new Map<string, number>();
    for (const c of cuentasVencidasFilas) {
      cuentasVencidasPorPersona.set(
        c.personaId,
        (cuentasVencidasPorPersona.get(c.personaId) ?? 0) + 1,
      );
    }

    // Respuestas recientes por persona.
    const respuestasPorPersona = new Map<
      string,
      { tipoPregunta: string; valorCodigo: string; respondidaEn: Date }[]
    >();
    for (const r of respuestasFilas) {
      const lista = respuestasPorPersona.get(r.personaId) ?? [];
      lista.push({
        tipoPregunta: r.tipoPregunta,
        valorCodigo: r.valorCodigo,
        respondidaEn: r.respondidaEn,
      });
      respuestasPorPersona.set(r.personaId, lista);
    }

    // Mapas de estado previo (semaforo, score hace 7d y último seguimiento).
    const existentePorClave = new Map(existentes.map((e) => [e.claveFamilia, e]));
    const score7dPorSemaforo = new Map<string, number>();
    for (const h of semaforosPreviosHistorial) {
      if (!score7dPorSemaforo.has(h.semaforoId)) {
        score7dPorSemaforo.set(h.semaforoId, h.score);
      }
    }
    const ultimoSeguimientoPorSemaforo = new Map<
      string,
      { creadoEn: Date; score: number; color: ColorSemaforo }
    >();
    for (const seg of seguimientosPrevios) {
      if (!ultimoSeguimientoPorSemaforo.has(seg.semaforoId)) {
        ultimoSeguimientoPorSemaforo.set(seg.semaforoId, {
          creadoEn: seg.creadoEn,
          score: seg.scoreEnSeguimiento,
          color: seg.colorEnSeguimiento,
        });
      }
    }

    const umbrales: UmbralesRetencion = {
      diasMoraAlerta: config.diasMoraAlerta,
      pctAsistenciaAlerta: config.pctAsistenciaAlerta,
      partidosSinMinutosAlerta: config.partidosSinMinutosAlerta,
    };

    const cobrosActivos = configCobros.cobrosDesde !== null;
    const personaActivaPorId = new Map(personasActivas.map((p) => [p.id, p]));

    let enRojo = 0;
    let enAmarillo = 0;
    let avisosEnviados = 0;
    const clavesVigentes = unidades.map((u) => u.claveFamilia);
    const clavesVigentesSet = new Set(clavesVigentes);
    // Filas cuya clave cambiará (ej. `per:<id>` -> `usr:<id>` al vincular acudiente):
    // preservamos sus seguimientos, historial y `ultimoAvisoEn` antes de limpiarlas.
    const obsoletas = existentes.filter((e) => !clavesVigentesSet.has(e.claveFamilia));
    const obsoletasMigradas = new Set<string>();

    for (const unidad of unidades) {
      const previo = existentePorClave.get(unidad.claveFamilia) ?? null;
      const antecesoras = obsoletas.filter(
        (o) =>
          !obsoletasMigradas.has(o.id) &&
          o.personaIds.some((pid) => unidad.personaIds.includes(pid)),
      );
      const idsReferencia = [...(previo ? [previo.id] : []), ...antecesoras.map((a) => a.id)];

      let scoreHace7d: number | null = null;
      for (const refId of idsReferencia) {
        const s7 = score7dPorSemaforo.get(refId);
        if (s7 !== undefined && (scoreHace7d === null || s7 > scoreHace7d)) {
          scoreHace7d = s7;
        }
      }

      const ultimaAct = unidad.acudienteUsuarioId
        ? (ultimaActividadPorUsuario.get(unidad.acudienteUsuarioId) ?? null)
        : null;
      const diasSinActividadDigital = ultimaAct
        ? Math.floor((ahora.getTime() - ultimaAct.getTime()) / 86_400_000)
        : null;

      const equipoIdsSet = new Set<string>();
      const sedeIdsSet = new Set<string>();

      const hijosDatos: DatosNinoRiesgo[] = unidad.personaIds.map((personaId) => {
        const pInfo = personaActivaPorId.get(personaId);
        const fichas = jugadoresPorPersona.get(personaId) ?? [];

        for (const f of fichas) {
          equipoIdsSet.add(f.equipoId);
          const sId = equipoInfo.get(f.equipoId)?.sedeId;
          if (sId) sedeIdsSet.add(sId);
        }

        // Períodos y días en academia.
        const periodos = periodosPorPersona.get(personaId) ?? [];
        const abierto = periodos.find((pr) => pr.hasta === null);
        const diasEnAcademia = abierto ? diasEntreIso(abierto.desde, hoy) : null;

        // Asistencia últimos 30d, previos 31–90d y racha de ausencias (solo desde ingreso del niño).
        const asistencia = calcularAsistenciaNino(
          fichas,
          entrenosPorEquipo,
          presentesPorEntreno,
          hace30d,
          abierto?.desde ?? null,
        );

        // Minutos y participación deportiva (tomando el peor equipo si juega en varios).
        const minutos = calcularMinutosNino(fichas, datosPorEquipo);

        // Pagos y regresión de pronto pago.
        const pend = pendientePorPersona.get(personaId);
        const ultimasPagadas = ultimasPagadasPorPersona.get(personaId) ?? [];
        const veniaPuntual =
          ultimasPagadas.length >= 2 &&
          ultimasPagadas.slice(0, 2).every((m) => m === 'pronto_pago' || m === 'en_fecha');
        const diasAtrasoMaximo = pend?.diasAtraso ?? 0;
        const cuentasVencidas = cuentasVencidasPorPersona.get(personaId) ?? 0;

        // Satisfacción directa (45d preguntas cortas, 90d racha de voz del niño).
        const satisfaccion = extraerSatisfaccionNino(
          respuestasPorPersona.get(personaId) ?? [],
          desdeRespuestas,
        );

        return {
          personaId,
          inactivacionProgramadaPara: pInfo?.inactivacionProgramadaPara ?? null,
          diasEnAcademia,
          periodosActivos: periodos.length,
          asistencia,
          minutos,
          pagos: {
            cobrosActivos,
            becado: becadosSet.has(personaId),
            cuentasVencidas,
            diasAtrasoMaximo,
            suelePagarTarde: sueleTardeSet.has(personaId),
            regresionProntoPago: veniaPuntual && diasAtrasoMaximo > 0,
          },
          satisfaccion,
          vinculo: {
            tuvoActividadPrevia: ultimaAct !== null,
            diasSinActividadDigital,
          },
        };
      });

      const evaluacion = evaluarFamilia(hijosDatos, scoreHace7d, umbrales);
      if (evaluacion.color === 'rojo') enRojo += 1;
      else if (evaluacion.color === 'amarillo') enAmarillo += 1;

      const equipoIdsArr = [...equipoIdsSet].sort();
      const sedeIdsArr = [...sedeIdsSet].sort();

      // Si esta unidad absorbió una o más filas obsoletas (p. ej. el acudiente se vinculó
      // y `claveFamilia` pasó de `per:<id>` a `usr:<id>`), heredar aviso y migrar seguimientos/historial.
      const avisoHeredado = antecesoras
        .filter((a) => a.ultimoAvisoEn !== null)
        .sort((a, b) => b.ultimoAvisoEn!.getTime() - a.ultimoAvisoEn!.getTime())[0];

      const [guardado] = await this.db.db
        .insert(semaforoFamilia)
        .values({
          academiaId,
          claveFamilia: unidad.claveFamilia,
          acudienteUsuarioId: unidad.acudienteUsuarioId,
          acudienteCelular: unidad.acudienteCelular,
          acudienteNombre: unidad.acudienteNombre,
          personaIds: unidad.personaIds,
          equipoIds: equipoIdsArr,
          sedeIds: sedeIdsArr,
          color: evaluacion.color,
          score: evaluacion.score,
          scoreHace7d: evaluacion.scoreHace7d,
          tendencia: evaluacion.tendencia,
          salidaProgramada: evaluacion.salidaProgramada,
          causaPrincipal: evaluacion.causaPrincipal,
          accionSugerida: evaluacion.accionSugerida,
          senales: evaluacion.senales,
          ultimoAvisoEn: avisoHeredado?.ultimoAvisoEn ?? null,
          ultimoAvisoScore: avisoHeredado?.ultimoAvisoScore ?? null,
          ultimoAvisoColor: avisoHeredado?.ultimoAvisoColor ?? null,
          calculadoEn: ahora,
        })
        .onConflictDoUpdate({
          target: [semaforoFamilia.academiaId, semaforoFamilia.claveFamilia],
          set: {
            acudienteUsuarioId: unidad.acudienteUsuarioId,
            acudienteCelular: unidad.acudienteCelular,
            acudienteNombre: unidad.acudienteNombre,
            personaIds: unidad.personaIds,
            equipoIds: equipoIdsArr,
            sedeIds: sedeIdsArr,
            color: evaluacion.color,
            score: evaluacion.score,
            scoreHace7d: evaluacion.scoreHace7d,
            tendencia: evaluacion.tendencia,
            salidaProgramada: evaluacion.salidaProgramada,
            causaPrincipal: evaluacion.causaPrincipal,
            accionSugerida: evaluacion.accionSugerida,
            senales: evaluacion.senales,
            calculadoEn: ahora,
          },
        })
        .returning({
          id: semaforoFamilia.id,
          ultimoAvisoEn: semaforoFamilia.ultimoAvisoEn,
          ultimoAvisoScore: semaforoFamilia.ultimoAvisoScore,
        });

      if (antecesoras.length > 0) {
        const idsAntecesoras = antecesoras.map((a) => a.id);
        for (const idAnt of idsAntecesoras) obsoletasMigradas.add(idAnt);

        // Re-apuntar seguimientos "Hablé con la familia" para que no se pierdan al borrar la fila vieja.
        await this.db.db
          .update(seguimientosFamilia)
          .set({ semaforoId: guardado.id })
          .where(inArray(seguimientosFamilia.semaforoId, idsAntecesoras));

        // Copiar historial diario previo sin colisionar fechas existentes.
        const historialAnt = await this.db.db
          .select({
            fecha: semaforoFamiliaHistorial.fecha,
            color: semaforoFamiliaHistorial.color,
            score: semaforoFamiliaHistorial.score,
            causaPrincipal: semaforoFamiliaHistorial.causaPrincipal,
          })
          .from(semaforoFamiliaHistorial)
          .where(inArray(semaforoFamiliaHistorial.semaforoId, idsAntecesoras));

        if (historialAnt.length > 0) {
          await this.db.db
            .insert(semaforoFamiliaHistorial)
            .values(
              historialAnt.map((h) => ({
                academiaId,
                semaforoId: guardado.id,
                fecha: h.fecha,
                color: h.color,
                score: h.score,
                causaPrincipal: h.causaPrincipal,
              })),
            )
            .onConflictDoNothing({
              target: [semaforoFamiliaHistorial.semaforoId, semaforoFamiliaHistorial.fecha],
            });
        }

        // Si la fila ya existía (fusión de hermanos) pero la antecesora tenía un aviso más reciente, preservarlo.
        if (
          avisoHeredado?.ultimoAvisoEn &&
          (!guardado.ultimoAvisoEn || avisoHeredado.ultimoAvisoEn > guardado.ultimoAvisoEn)
        ) {
          await this.db.db
            .update(semaforoFamilia)
            .set({
              ultimoAvisoEn: avisoHeredado.ultimoAvisoEn,
              ultimoAvisoScore: avisoHeredado.ultimoAvisoScore,
              ultimoAvisoColor: avisoHeredado.ultimoAvisoColor,
            })
            .where(eq(semaforoFamilia.id, guardado.id));
          guardado.ultimoAvisoEn = avisoHeredado.ultimoAvisoEn;
          guardado.ultimoAvisoScore = avisoHeredado.ultimoAvisoScore;
        }
      }

      // Snapshot diario idempotente (alimenta tendencia de 7d e historial).
      await this.db.db
        .insert(semaforoFamiliaHistorial)
        .values({
          academiaId,
          semaforoId: guardado.id,
          fecha: hoy,
          color: evaluacion.color,
          score: evaluacion.score,
          causaPrincipal: evaluacion.causaPrincipal,
        })
        .onConflictDoUpdate({
          target: [semaforoFamiliaHistorial.semaforoId, semaforoFamiliaHistorial.fecha],
          set: {
            color: evaluacion.color,
            score: evaluacion.score,
            causaPrincipal: evaluacion.causaPrincipal,
          },
        });

      if (opciones.enviarAvisos && config.activo) {
        let ultSeg = ultimoSeguimientoPorSemaforo.get(guardado.id) ?? null;
        for (const ant of antecesoras) {
          const segAnt = ultimoSeguimientoPorSemaforo.get(ant.id);
          if (segAnt && (!ultSeg || segAnt.creadoEn > ultSeg.creadoEn)) {
            ultSeg = segAnt;
          }
        }
        const avisar = debeAvisarDirector({
          colorActual: evaluacion.color,
          scoreActual: evaluacion.score,
          salidaProgramada: evaluacion.salidaProgramada,
          ultimoAvisoEn: guardado.ultimoAvisoEn,
          ultimoAvisoScore: guardado.ultimoAvisoScore,
          ultimoSeguimientoEn: ultSeg?.creadoEn ?? null,
          ultimoSeguimientoScore: ultSeg?.score ?? null,
          ultimoSeguimientoColor: ultSeg?.color ?? null,
          ahora,
        });

        if (avisar && evaluacion.causaPrincipal && evaluacion.accionSugerida) {
          const hijosNombres = unidad.personaIds
            .map((id) => nombrePersona.get(id))
            .filter((n): n is string => Boolean(n));
          const equiposNombres = equipoIdsArr
            .map((id) => equipoInfo.get(id)?.nombre)
            .filter((n): n is string => Boolean(n));

          const texto = textosRetencion.avisoDirectorRojo({
            academiaNombre: academia.nombre,
            familiaNombre: unidad.acudienteNombre ?? hijosNombres[0] ?? 'Familia',
            hijos: hijosNombres,
            equipos: equiposNombres,
            score: evaluacion.score,
            tendencia: evaluacion.tendencia,
            causaPrincipal: evaluacion.causaPrincipal,
            accionSugerida: evaluacion.accionSugerida,
          });

          const enviados = await this.notificador.avisarAdmins(academiaId, texto);
          if (enviados > 0) {
            avisosEnviados += 1;
            await this.db.db
              .update(semaforoFamilia)
              .set({
                ultimoAvisoEn: ahora,
                ultimoAvisoScore: evaluacion.score,
                ultimoAvisoColor: evaluacion.color,
              })
              .where(eq(semaforoFamilia.id, guardado.id));
          }
        }
      }
    }

    // Limpiar familias obsoletas (cuyos hijos ya no están activos o cuya clave cambió al vincularse).
    if (clavesVigentes.length > 0) {
      await this.db.db
        .delete(semaforoFamilia)
        .where(
          and(
            eq(semaforoFamilia.academiaId, academiaId),
            notInArray(semaforoFamilia.claveFamilia, clavesVigentes),
          ),
        );
    }

    return {
      familiasEvaluadas: unidades.length,
      enRojo,
      enAmarillo,
      avisosEnviados,
    };
  }

  /**
   * Garantiza que el semáforo exista si aún no se ha corrido el cron diario hoy.
   */
  private async asegurarCalculoReciente(academiaId: string, hoy: string): Promise<void> {
    const [ultimo] = await this.db.db
      .select({ calculadoEn: semaforoFamilia.calculadoEn })
      .from(semaforoFamilia)
      .where(eq(semaforoFamilia.academiaId, academiaId))
      .orderBy(desc(semaforoFamilia.calculadoEn))
      .limit(1);

    if (!ultimo || hoyLocal(ultimo.calculadoEn) < hoy) {
      await this.recalcularAcademia(academiaId, hoy, { enviarAvisos: false });
    }
  }

  async resumenAcademia(academiaId: string, hoy = hoyLocal()): Promise<ResumenRetencionAcademia> {
    await this.asegurarCalculoReciente(academiaId, hoy);

    const hace30Dias = new Date(Date.now() - 30 * 86_400_000);
    const [filas, equiposFilas, vozFilas, salidasFilas, fichasFilas] = await Promise.all([
      this.db.db
        .select({
          color: semaforoFamilia.color,
          salidaProgramada: semaforoFamilia.salidaProgramada,
          equipoIds: semaforoFamilia.equipoIds,
          calculadoEn: semaforoFamilia.calculadoEn,
        })
        .from(semaforoFamilia)
        .where(eq(semaforoFamilia.academiaId, academiaId)),
      this.db.db
        .select({ id: equipos.id, nombre: equipos.nombre })
        .from(equipos)
        .where(eq(equipos.academiaId, academiaId))
        .orderBy(asc(equipos.nombre)),
      this.db.db
        .select({
          personaId: respuestasFamilia.personaId,
          valorCodigo: respuestasFamilia.valorCodigo,
        })
        .from(respuestasFamilia)
        .innerJoin(preguntasFamilia, eq(preguntasFamilia.id, respuestasFamilia.preguntaId))
        .where(
          and(
            eq(respuestasFamilia.academiaId, academiaId),
            eq(preguntasFamilia.tipo, 'voz_nino'),
            gte(respuestasFamilia.respondidaEn, hace30Dias),
          ),
        ),
      this.db.db
        .select({ motivoPrincipal: encuestasSalida.motivoPrincipal })
        .from(encuestasSalida)
        .where(
          and(eq(encuestasSalida.academiaId, academiaId), eq(encuestasSalida.estado, 'respondida')),
        ),
      this.db.db
        .select({ personaId: jugadores.personaId, equipoId: jugadores.equipoId })
        .from(jugadores)
        .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
        .where(and(eq(equipos.academiaId, academiaId), eq(jugadores.activo, true))),
    ]);

    const conteo = { rojo: 0, amarillo: 0, verde: 0, salidaProgramada: 0, total: filas.length };
    let calculadoEn: string | null = null;
    for (const f of filas) {
      if (!calculadoEn || f.calculadoEn.toISOString() > calculadoEn) {
        calculadoEn = f.calculadoEn.toISOString();
      }
      if (f.salidaProgramada) conteo.salidaProgramada += 1;
      else conteo[f.color] += 1;
    }

    const nombresEquipo = new Map(equiposFilas.map((e) => [e.id, e.nombre]));
    const alertasEstructurales = detectarAlertasEstructuralesEquipo(filas, nombresEquipo);

    // Voz del niño agregada por equipo (últimos 30 días).
    const equiposDePersona = new Map<string, string[]>();
    for (const f of fichasFilas) {
      if (!f.personaId) continue;
      const lista = equiposDePersona.get(f.personaId) ?? [];
      lista.push(f.equipoId);
      equiposDePersona.set(f.personaId, lista);
    }

    const vozAcum = new Map<string, { feliz: number; neutral: number; triste: number }>();
    for (const v of vozFilas) {
      const eqs = equiposDePersona.get(v.personaId) ?? [];
      for (const eqId of eqs) {
        const cur = vozAcum.get(eqId) ?? { feliz: 0, neutral: 0, triste: 0 };
        if (v.valorCodigo === 'feliz') cur.feliz += 1;
        else if (v.valorCodigo === 'neutral') cur.neutral += 1;
        else if (v.valorCodigo === 'triste') cur.triste += 1;
        vozAcum.set(eqId, cur);
      }
    }

    const vozNinoPorEquipo = [...vozAcum.entries()]
      .map(([equipoId, c]) => {
        const total = c.feliz + c.neutral + c.triste;
        return {
          equipoId,
          equipoNombre: nombresEquipo.get(equipoId) ?? 'Equipo',
          ...c,
          total,
          porcentajeFeliz: total > 0 ? Math.round((c.feliz / total) * 100) : 0,
        };
      })
      .filter((x) => x.total > 0)
      .sort((a, b) => a.porcentajeFeliz - b.porcentajeFeliz);

    // Motivos de retiro agregados.
    const motivosMap = new Map<string, number>();
    let totalSalidas = 0;
    for (const s of salidasFilas) {
      if (!s.motivoPrincipal) continue;
      motivosMap.set(s.motivoPrincipal, (motivosMap.get(s.motivoPrincipal) ?? 0) + 1);
      totalSalidas += 1;
    }
    const motivosRetiro = [...motivosMap.entries()]
      .map(([motivo, cantidad]) => ({
        motivo,
        cantidad,
        porcentaje: totalSalidas > 0 ? Math.round((cantidad / totalSalidas) * 100) : 0,
      }))
      .sort((a, b) => b.cantidad - a.cantidad);

    return {
      calculadoEn,
      conteo,
      alertasEstructurales,
      vozNinoPorEquipo,
      motivosRetiro,
    };
  }

  async listarFamilias(
    academiaId: string,
    filtros: { color?: ColorSemaforo; equipoId?: string; sedeId?: string } = {},
    hoy = hoyLocal(),
  ): Promise<FamiliaSemaforoVista[]> {
    await this.asegurarCalculoReciente(academiaId, hoy);

    const filas = await this.db.db
      .select()
      .from(semaforoFamilia)
      .where(
        and(
          eq(semaforoFamilia.academiaId, academiaId),
          ...(filtros.color ? [eq(semaforoFamilia.color, filtros.color)] : []),
        ),
      )
      .orderBy(desc(semaforoFamilia.score), asc(semaforoFamilia.claveFamilia));

    const filtradas = filas.filter((f) => {
      if (filtros.equipoId && !f.equipoIds.includes(filtros.equipoId)) return false;
      if (filtros.sedeId && !f.sedeIds.includes(filtros.sedeId)) return false;
      return true;
    });

    if (filtradas.length === 0) return [];

    const allPersonaIds = [...new Set(filtradas.flatMap((f) => f.personaIds))];
    const semaforoIds = filtradas.map((f) => f.id);

    const [personasFilas, fichasFilas, segFilas] = await Promise.all([
      allPersonaIds.length > 0
        ? this.db.db
            .select({ id: personas.id, nombre: personas.nombre })
            .from(personas)
            .where(inArray(personas.id, allPersonaIds))
        : Promise.resolve([]),
      allPersonaIds.length > 0
        ? this.db.db
            .select({
              personaId: jugadores.personaId,
              equipoNombre: equipos.nombre,
            })
            .from(jugadores)
            .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
            .where(and(inArray(jugadores.personaId, allPersonaIds), eq(jugadores.activo, true)))
        : Promise.resolve([]),
      this.db.db
        .select({
          id: seguimientosFamilia.id,
          semaforoId: seguimientosFamilia.semaforoId,
          nota: seguimientosFamilia.nota,
          usuarioNombre: usuarios.nombre,
          creadoEn: seguimientosFamilia.creadoEn,
        })
        .from(seguimientosFamilia)
        .leftJoin(usuarios, eq(usuarios.id, seguimientosFamilia.usuarioId))
        .where(inArray(seguimientosFamilia.semaforoId, semaforoIds))
        .orderBy(desc(seguimientosFamilia.creadoEn)),
    ]);

    const nombrePersona = new Map(personasFilas.map((p) => [p.id, p.nombre]));
    const equiposPersona = new Map<string, Set<string>>();
    for (const f of fichasFilas) {
      if (!f.personaId) continue;
      const set = equiposPersona.get(f.personaId) ?? new Set<string>();
      set.add(f.equipoNombre);
      equiposPersona.set(f.personaId, set);
    }

    const ultimoSeg = new Map<
      string,
      { id: string; nota: string; usuarioNombre: string | null; creadoEn: string }
    >();
    for (const s of segFilas) {
      if (!ultimoSeg.has(s.semaforoId)) {
        ultimoSeg.set(s.semaforoId, {
          id: s.id,
          nota: s.nota,
          usuarioNombre: s.usuarioNombre ?? null,
          creadoEn: s.creadoEn.toISOString(),
        });
      }
    }

    // Orden: 🔴 primero, luego 🟡, luego 🟢; dentro de cada color, mayor score primero.
    const pesoColor = (c: ColorSemaforo, salida: boolean): number => {
      if (salida) return 0;
      if (c === 'rojo') return 3;
      if (c === 'amarillo') return 2;
      return 1;
    };

    return filtradas
      .slice()
      .sort(
        (a, b) =>
          pesoColor(b.color, b.salidaProgramada) - pesoColor(a.color, a.salidaProgramada) ||
          b.score - a.score,
      )
      .map((f) => ({
        id: f.id,
        claveFamilia: f.claveFamilia,
        acudienteNombre: f.acudienteNombre,
        acudienteVinculado: f.acudienteUsuarioId !== null,
        hijos: f.personaIds.map((pid) => ({
          personaId: pid,
          nombre: nombrePersona.get(pid) ?? 'Jugador',
          equipos: [...(equiposPersona.get(pid) ?? [])].sort(),
        })),
        equipoIds: f.equipoIds,
        sedeIds: f.sedeIds,
        color: f.color,
        score: f.score,
        scoreHace7d: f.scoreHace7d,
        tendencia: f.tendencia,
        salidaProgramada: f.salidaProgramada,
        causaPrincipal: f.causaPrincipal,
        accionSugerida: f.accionSugerida,
        senales: f.senales.map((s) => ({
          ...s,
          ninoNombre: nombrePersona.get(s.personaId) ?? 'Jugador',
        })),
        ultimoSeguimiento: ultimoSeg.get(f.id) ?? null,
        ultimoAvisoEn: f.ultimoAvisoEn ? f.ultimoAvisoEn.toISOString() : null,
        calculadoEn: f.calculadoEn.toISOString(),
      }));
  }

  async detalleFamilia(
    academiaId: string,
    semaforoId: string,
    incluirRespuestas: boolean,
  ): Promise<DetalleFamiliaRetencion> {
    const [fila] = await this.db.db
      .select()
      .from(semaforoFamilia)
      .where(and(eq(semaforoFamilia.academiaId, academiaId), eq(semaforoFamilia.id, semaforoId)))
      .limit(1);

    if (!fila) throw new NotFoundException('Registro de retención no encontrado');

    const [personasFilas, fichasFilas, segFilas, respFilas] = await Promise.all([
      fila.personaIds.length > 0
        ? this.db.db
            .select({ id: personas.id, nombre: personas.nombre })
            .from(personas)
            .where(inArray(personas.id, fila.personaIds))
        : Promise.resolve([]),
      fila.personaIds.length > 0
        ? this.db.db
            .select({ personaId: jugadores.personaId, equipoNombre: equipos.nombre })
            .from(jugadores)
            .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
            .where(and(inArray(jugadores.personaId, fila.personaIds), eq(jugadores.activo, true)))
        : Promise.resolve([]),
      this.db.db
        .select({
          id: seguimientosFamilia.id,
          nota: seguimientosFamilia.nota,
          usuarioNombre: usuarios.nombre,
          colorEnSeguimiento: seguimientosFamilia.colorEnSeguimiento,
          scoreEnSeguimiento: seguimientosFamilia.scoreEnSeguimiento,
          creadoEn: seguimientosFamilia.creadoEn,
        })
        .from(seguimientosFamilia)
        .leftJoin(usuarios, eq(usuarios.id, seguimientosFamilia.usuarioId))
        .where(eq(seguimientosFamilia.semaforoId, semaforoId))
        .orderBy(desc(seguimientosFamilia.creadoEn))
        .limit(20),
      incluirRespuestas && fila.personaIds.length > 0
        ? this.db.db
            .select({
              id: respuestasFamilia.id,
              personaId: respuestasFamilia.personaId,
              tipoPregunta: preguntasFamilia.tipo,
              valorCodigo: respuestasFamilia.valorCodigo,
              textoLibre: respuestasFamilia.textoLibre,
              respondidaEn: respuestasFamilia.respondidaEn,
            })
            .from(respuestasFamilia)
            .innerJoin(preguntasFamilia, eq(preguntasFamilia.id, respuestasFamilia.preguntaId))
            .where(
              and(
                eq(respuestasFamilia.academiaId, academiaId),
                inArray(respuestasFamilia.personaId, fila.personaIds),
              ),
            )
            .orderBy(desc(respuestasFamilia.respondidaEn))
            .limit(20)
        : Promise.resolve([]),
    ]);

    const nombrePersona = new Map(personasFilas.map((p) => [p.id, p.nombre]));
    const equiposPersona = new Map<string, Set<string>>();
    for (const f of fichasFilas) {
      if (!f.personaId) continue;
      const set = equiposPersona.get(f.personaId) ?? new Set<string>();
      set.add(f.equipoNombre);
      equiposPersona.set(f.personaId, set);
    }

    const seguimientos = segFilas.map((s) => ({
      id: s.id,
      nota: s.nota,
      usuarioNombre: s.usuarioNombre ?? null,
      colorEnSeguimiento: s.colorEnSeguimiento,
      scoreEnSeguimiento: s.scoreEnSeguimiento,
      creadoEn: s.creadoEn.toISOString(),
    }));

    return {
      id: fila.id,
      claveFamilia: fila.claveFamilia,
      acudienteNombre: fila.acudienteNombre,
      acudienteVinculado: fila.acudienteUsuarioId !== null,
      hijos: fila.personaIds.map((pid) => ({
        personaId: pid,
        nombre: nombrePersona.get(pid) ?? 'Jugador',
        equipos: [...(equiposPersona.get(pid) ?? [])].sort(),
      })),
      equipoIds: fila.equipoIds,
      sedeIds: fila.sedeIds,
      color: fila.color,
      score: fila.score,
      scoreHace7d: fila.scoreHace7d,
      tendencia: fila.tendencia,
      salidaProgramada: fila.salidaProgramada,
      causaPrincipal: fila.causaPrincipal,
      accionSugerida: fila.accionSugerida,
      senales: fila.senales.map((s) => ({
        ...s,
        ninoNombre: nombrePersona.get(s.personaId) ?? 'Jugador',
      })),
      ultimoSeguimiento: seguimientos[0]
        ? {
            id: seguimientos[0].id,
            nota: seguimientos[0].nota,
            usuarioNombre: seguimientos[0].usuarioNombre,
            creadoEn: seguimientos[0].creadoEn,
          }
        : null,
      ultimoAvisoEn: fila.ultimoAvisoEn ? fila.ultimoAvisoEn.toISOString() : null,
      calculadoEn: fila.calculadoEn.toISOString(),
      seguimientos,
      respuestasRecientes: respFilas.map((r) => ({
        id: r.id,
        personaId: r.personaId,
        ninoNombre: nombrePersona.get(r.personaId) ?? 'Jugador',
        tipoPregunta: r.tipoPregunta,
        valorCodigo: r.valorCodigo,
        textoLibre: r.textoLibre,
        respondidaEn: r.respondidaEn.toISOString(),
      })),
    };
  }

  /** Registra "Hablé con la familia" con una nota corta y apaga el aviso por 30 días. */
  async registrarSeguimiento(
    academiaId: string,
    semaforoId: string,
    usuarioId: string,
    nota: string,
  ): Promise<{ id: string; nota: string; creadoEn: string }> {
    const [fila] = await this.db.db
      .select({
        id: semaforoFamilia.id,
        color: semaforoFamilia.color,
        score: semaforoFamilia.score,
      })
      .from(semaforoFamilia)
      .where(and(eq(semaforoFamilia.academiaId, academiaId), eq(semaforoFamilia.id, semaforoId)))
      .limit(1);

    if (!fila) throw new NotFoundException('Registro de retención no encontrado');

    const [creado] = await this.db.db
      .insert(seguimientosFamilia)
      .values({
        academiaId,
        semaforoId,
        usuarioId,
        nota: nota.trim(),
        colorEnSeguimiento: fila.color,
        scoreEnSeguimiento: fila.score,
      })
      .returning({
        id: seguimientosFamilia.id,
        nota: seguimientosFamilia.nota,
        creadoEn: seguimientosFamilia.creadoEn,
      });

    return {
      id: creado.id,
      nota: creado.nota,
      creadoEn: creado.creadoEn.toISOString(),
    };
  }

  /**
   * Resumen sin PII para `HerramientasAcademia` (`alertas_academia`):
   * entrega solo `personaIds` para que la IA los anonimice con `Seudonimos`.
   */
  async resumenParaIa(academiaId: string, hoy = hoyLocal()): Promise<ResumenRetencionIa> {
    await this.asegurarCalculoReciente(academiaId, hoy);

    const hace30Dias = new Date(Date.now() - 30 * 86_400_000);
    const [filas, equiposFilas, segRecientes, salidasFilas] = await Promise.all([
      this.db.db
        .select()
        .from(semaforoFamilia)
        .where(eq(semaforoFamilia.academiaId, academiaId))
        .orderBy(desc(semaforoFamilia.score)),
      this.db.db
        .select({ id: equipos.id, nombre: equipos.nombre })
        .from(equipos)
        .where(eq(equipos.academiaId, academiaId)),
      this.db.db
        .select({ semaforoId: seguimientosFamilia.semaforoId })
        .from(seguimientosFamilia)
        .where(
          and(
            eq(seguimientosFamilia.academiaId, academiaId),
            gte(seguimientosFamilia.creadoEn, hace30Dias),
          ),
        ),
      this.db.db
        .select({ motivoPrincipal: encuestasSalida.motivoPrincipal })
        .from(encuestasSalida)
        .where(
          and(eq(encuestasSalida.academiaId, academiaId), eq(encuestasSalida.estado, 'respondida')),
        ),
    ]);

    const nombresEquipo = new Map(equiposFilas.map((e) => [e.id, e.nombre]));
    const conSegSet = new Set(segRecientes.map((s) => s.semaforoId));
    const conteo = { rojo: 0, amarillo: 0, verde: 0, salidaProgramada: 0 };

    for (const f of filas) {
      if (f.salidaProgramada) conteo.salidaProgramada += 1;
      else conteo[f.color] += 1;
    }

    const familiasEnRiesgo = filas
      .filter((f) => !f.salidaProgramada && (f.color === 'rojo' || f.color === 'amarillo'))
      .slice(0, 12)
      .map((f) => ({
        color: f.color,
        score: f.score,
        tendencia: f.tendencia,
        personaIds: f.personaIds,
        equipos: f.equipoIds
          .map((id) => nombresEquipo.get(id))
          .filter((n): n is string => Boolean(n)),
        causaPrincipal: f.causaPrincipal,
        accionSugerida: f.accionSugerida,
        tuvoSeguimientoReciente: conSegSet.has(f.id),
      }));

    const motivosMap = new Map<string, number>();
    for (const s of salidasFilas) {
      if (!s.motivoPrincipal) continue;
      motivosMap.set(s.motivoPrincipal, (motivosMap.get(s.motivoPrincipal) ?? 0) + 1);
    }

    return {
      conteo,
      familiasEnRiesgo,
      alertasEstructurales: detectarAlertasEstructuralesEquipo(filas, nombresEquipo),
      motivosRetiro: [...motivosMap.entries()]
        .map(([motivo, cantidad]) => ({ motivo, cantidad }))
        .sort((a, b) => b.cantidad - a.cantidad),
    };
  }

  /** Alertas de retención de un equipo puntual (usado en `/alertas` del bot para admins). */
  async alertasRetencionDeEquipo(
    academiaId: string,
    equipoId: string,
    hoy = hoyLocal(),
  ): Promise<AlertaRetencionEquipo[]> {
    const lista = await this.listarFamilias(academiaId, { equipoId }, hoy);
    return lista
      .filter((f) => !f.salidaProgramada && (f.color === 'rojo' || f.color === 'amarillo'))
      .map((f) => ({
        color: f.color,
        score: f.score,
        hijos: f.hijos.map((h) => h.nombre),
        causaPrincipal: f.causaPrincipal,
      }));
  }
}

export function calcularAsistenciaNino(
  fichas: readonly { jugadorId: string; equipoId: string }[],
  entrenosPorEquipo: ReadonlyMap<string, { id: string; fecha: string }[]>,
  presentesPorEntreno: ReadonlyMap<string, Set<string>>,
  hace30d: string,
  fechaIngreso: string | null = null,
): DatosNinoRiesgo['asistencia'] {
  let recientesTotal = 0;
  let recientesPresentes = 0;
  let previasTotal = 0;
  let previasPresentes = 0;
  const historialSesiones: { fecha: string; presente: boolean }[] = [];

  for (const ficha of fichas) {
    const sesionesEq = entrenosPorEquipo.get(ficha.equipoId) ?? [];
    for (const ses of sesionesEq) {
      if (fechaIngreso && ses.fecha < fechaIngreso) continue;
      const presente = presentesPorEntreno.get(ses.id)?.has(ficha.jugadorId) ?? false;
      historialSesiones.push({ fecha: ses.fecha, presente });
      if (ses.fecha >= hace30d) {
        recientesTotal += 1;
        if (presente) recientesPresentes += 1;
      } else {
        previasTotal += 1;
        if (presente) previasPresentes += 1;
      }
    }
  }

  historialSesiones.sort((a, b) => b.fecha.localeCompare(a.fecha));
  let rachaAusencias = 0;
  for (const s of historialSesiones) {
    if (s.presente) break;
    rachaAusencias += 1;
  }

  return { recientesTotal, recientesPresentes, previasTotal, previasPresentes, rachaAusencias };
}

function calcularMinutosNino(
  fichas: readonly { jugadorId: string; equipoId: string }[],
  datosPorEquipo: ReadonlyMap<string, Awaited<ReturnType<AmbitoService['datosDe']>>>,
): DatosNinoRiesgo['minutos'] {
  let mejorMuestra: DatosNinoRiesgo['minutos'] = {
    partidosCerradosEquipo: 0,
    partidosJugadosNino: 0,
    partidosConRelojEquipo: 0,
    minutosNino: 0,
    promedioPlantel: 0,
    partidosRecientesConReloj: 0,
    minutosRecientesPromedio: null,
    minutosPreviosPromedio: null,
  };

  for (const ficha of fichas) {
    const datos = datosPorEquipo.get(ficha.equipoId);
    if (!datos || datos.partidos.length === 0) continue;

    const fila = datos.filas.find((f) => f.jugadorId === ficha.jugadorId);
    const activosSet = new Set(datos.plantilla.filter((j) => j.activo).map((j) => j.id));
    const conMinutos = datos.filas.filter(
      (f) => activosSet.has(f.jugadorId) && f.partidosConReloj > 0,
    );
    const promedioPlantel =
      conMinutos.length > 0
        ? Math.round(conMinutos.reduce((s, f) => s + f.minutos, 0) / conMinutos.length)
        : 0;

    // `porPartido` llega del más reciente al más viejo.
    const partidosConReloj = datos.porPartido.filter((p) => p.minutos.size > 0);
    const recientes = partidosConReloj.slice(0, 3);
    const previos = partidosConReloj.slice(3);

    const minutosRecientesPromedio =
      recientes.length >= 3
        ? recientes.reduce((s, p) => s + (p.minutos.get(ficha.jugadorId) ?? 0), 0) /
          recientes.length
        : null;
    const minutosPreviosPromedio =
      previos.length >= 2
        ? previos.reduce((s, p) => s + (p.minutos.get(ficha.jugadorId) ?? 0), 0) / previos.length
        : null;

    const candidato: DatosNinoRiesgo['minutos'] = {
      partidosCerradosEquipo: datos.partidos.length,
      partidosJugadosNino: fila?.partidos ?? 0,
      partidosConRelojEquipo: partidosConReloj.length,
      minutosNino: fila?.minutos ?? 0,
      promedioPlantel,
      partidosRecientesConReloj: recientes.length,
      minutosRecientesPromedio,
      minutosPreviosPromedio,
    };

    if (candidato.partidosCerradosEquipo > mejorMuestra.partidosCerradosEquipo) {
      mejorMuestra = candidato;
    }
  }

  return mejorMuestra;
}

export function extraerSatisfaccionNino(
  respuestas: readonly { tipoPregunta: string; valorCodigo: string; respondidaEn: Date }[],
  desdeRespuestasCortas: Date,
): DatosNinoRiesgo['satisfaccion'] {
  let respuestaNegativaFuerte: { codigo: string; detalle: string } | null = null;
  let respuestaTibia: { codigo: string; detalle: string } | null = null;

  for (const r of respuestas) {
    if (r.tipoPregunta === 'voz_nino' || r.tipoPregunta === 'seguimiento_mejora') continue;
    if (r.respondidaEn < desdeRespuestasCortas) continue;
    const v = r.valorCodigo;
    if (!respuestaNegativaFuerte && (v === 'mal' || v === 'no' || v === '1' || v === '2')) {
      respuestaNegativaFuerte = {
        codigo: v,
        detalle: `Respuesta negativa reciente de la familia (${etiquetaRespuesta(v)})`,
      };
    } else if (!respuestaTibia && (v === 'regular' || v === 'mas_o_menos' || v === '3')) {
      respuestaTibia = {
        codigo: v,
        detalle: `Respuesta tibia reciente de la familia (${etiquetaRespuesta(v)})`,
      };
    }
  }

  // Racha de 😞 consecutivos en "La voz del niño" (ordenadas de más reciente a más vieja).
  let rachaTristeVozNino = 0;
  for (const r of respuestas) {
    if (r.tipoPregunta !== 'voz_nino') continue;
    if (r.valorCodigo === 'triste') rachaTristeVozNino += 1;
    else break;
  }

  return { respuestaNegativaFuerte, respuestaTibia, rachaTristeVozNino };
}

function etiquetaRespuesta(codigo: string): string {
  switch (codigo) {
    case 'mal':
      return 'Mal';
    case 'no':
      return 'No';
    case 'regular':
      return 'Regular';
    case 'mas_o_menos':
      return 'Más o menos';
    case '1':
    case '2':
    case '3':
      return `recomendación ${codigo}/5`;
    default:
      return codigo;
  }
}

function restarDiasIso(iso: string, dias: number): string {
  const fecha = new Date(`${iso}T12:00:00Z`);
  fecha.setUTCDate(fecha.getUTCDate() - dias);
  return fecha.toISOString().slice(0, 10);
}

function diasEntreIso(desde: string, hasta: string): number {
  const a = new Date(`${desde}T12:00:00Z`).getTime();
  const b = new Date(`${hasta}T12:00:00Z`).getTime();
  return Math.max(0, Math.floor((b - a) / 86_400_000));
}
