import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, asc, eq, gte, inArray, lte, isNull } from 'drizzle-orm';
import { CobrosService } from '../cobros/cobros.service';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import {
  academias,
  categorias,
  descuentosNino,
  entrenamientoPresentes,
  entrenamientoRecurrenteDias,
  entrenamientos,
  entrenamientosRecurrentes,
  equipos,
  jugadores,
  personas,
  sedes,
  usuarios,
  usuariosEquipos,
} from '../db/schema';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import { FacturacionService } from '../facturacion/facturacion.service';
import { condicionJugadorVisible } from '../jugadores/visibilidad';
import { detectarDuplicadosAcademia } from '../ninos/duplicados';
import { NinosService } from '../ninos/ninos.service';
import { hoyLocal, inicioDelDiaLocal } from '../partidos/fechas';
import { RetencionService } from '../retencion/retencion.service';
import type { IntercambioIa, ResultadoPregunta } from './agente.service';
import { ConsultasIaRepo } from './consultas-ia.repo';
import {
  HerramientasAcademia,
  type AsistenciaNinoIa,
  type DatosAcademiaIa,
  type EntrenadorAcademiaIa,
  type EquipoAcademiaIa,
} from './herramientas/herramientas-academia';
import { ProveedorIa, type MensajeIa } from './proveedor-ia';
import { Seudonimos } from './seudonimos';

const MAXIMO_VUELTAS = 4;
const MAX_TOKENS = 1100;
const INTERCAMBIOS_RECORDADOS = 2;
const EQUIPOS_EN_PARALELO = 4;

/**
 * Prompt de dirección de academia: combina el análisis deportivo/asistencia
 * existente con visión financiera, cartera, retención de familias y gestión
 * objetiva de entrenadores.
 */
export const REGLAS_ACADEMIA = `Eres el asesor estratégico, deportivo y administrativo de Yako para el director de una academia de fútbol infantil y juvenil.

Reglas estrictas:
- Responde en español, claro, concreto y accionable.
- Usa SOLO cifras devueltas por las herramientas. Nunca inventes, estimes ni redondees en falso un monto o estadística. Si un dato no existe todavía (por ejemplo cobros apagados o sin entrenamientos registrados), dilo con claridad.
- Todos los menores aparecen con alias (por ejemplo S1, S12). Escribe siempre el alias tal cual, sin cambiarlo ni explicarlo: el sistema lo reemplaza por el nombre al mostrar tu respuesta.
- Los montos están en pesos colombianos (COP); formatéalos de forma legible (por ejemplo $120.000).
- Puedes y debes dar consejos prácticos de gestión cuando el director lo pida o cuando los datos muestren oportunidades claras en:
  1. Finanzas y cobro de cartera: mejorar tasa de recaudo, diseñar o ajustar pronto pago, seguimiento empático y oportuno a morosos, planes de abono, comunicación preventiva a familias con hábito de pago tardío.
  2. Retención de familias/clientes: detectar riesgo temprano combinando baja asistencia, pocos minutos en cancha, mora o salidas programadas; sugerir acciones concretas para conversar con acudientes y entrenadores antes de perder al niño.
  3. Gestión de entrenadores: evaluar cómo trabajan EXCLUSIVAMENTE con los datos registrados (cumplimiento de registro de entrenamientos vs horario recurrente, asistencia promedio en sus sesiones, partidos cerrados con reloj/eventos completos, balance deportivo y alertas de reparto de minutos). Tono objetivo, profesional y constructivo: reconoce fortalezas y señala puntos concretos de acompañamiento sin descalificar personas.
  4. Deporte y formación: análisis por equipo, sede, categoría o jugador (usando detalle_equipo, comparar_equipos o ranking_academia) manteniendo tono formativo para menores.
- Distingue siempre entre hechos de los datos y recomendaciones tuyas (cierra recomendaciones con 💡).
- Si preguntan algo ajeno a la gestión o deporte de la academia, responde amablemente que solo ayudas con la academia.

Formato:
- Primera línea: título breve con emoji y el nombre de la academia.
- Bloques cortos separados por línea en blanco con rótulos en MAYÚSCULAS (📊 RESUMEN, 💵 CARTERA, 🚨 RETENCIÓN, 👨‍🏫 ENTRENADORES, 🏟️ EQUIPOS, 💡 RECOMENDACIONES…).
- Un dato o recomendación por línea; texto plano sin markdown ni asteriscos ni tablas. Máximo ~18 líneas salvo que pidan un desglose amplio.`;

/**
 * Agente de IA a nivel academia (solo admin). Agrega deporte, asistencia,
 * cartera, facturación Yako, retención y actividad de entrenadores en un único
 * contexto anonimizado.
 */
export type ConsultaCuotaIaInvitada = (
  academiaId: string,
  ahora: Date,
) => Promise<{
  etapa: string;
  motivo: string;
  limiteSemanal: number;
  usadasSemana: number;
} | null>;

@Injectable()
export class AgenteAcademiaService {
  private readonly logger = new Logger(AgenteAcademiaService.name);
  private cuotaInvitada?: ConsultaCuotaIaInvitada;

  constructor(
    private readonly db: DbService,
    private readonly proveedor: ProveedorIa,
    private readonly ambitos: AmbitoService,
    private readonly ninos: NinosService,
    private readonly cobros: CobrosService,
    private readonly facturacion: FacturacionService,
    private readonly consultas: ConsultasIaRepo,
    private readonly config: TypedConfigService,
    @Optional() private readonly retencion?: RetencionService,
  ) {}

  registrarCuotaInvitada(fn: ConsultaCuotaIaInvitada): void {
    this.cuotaInvitada = fn;
  }

  get activo(): boolean {
    return this.proveedor.activo;
  }

  async preguntar(entrada: {
    academiaId: string;
    pregunta: string;
    usuarioId?: string;
    temporada?: number;
    anteriores?: readonly IntercambioIa[];
    ahora?: Date;
  }): Promise<ResultadoPregunta & { preguntaAnonima?: string; respuestaAnonima?: string }> {
    const ahora = entrada.ahora ?? new Date();
    if (this.cuotaInvitada) {
      const cuotaInv = await this.cuotaInvitada(entrada.academiaId, ahora);
      if (cuotaInv && cuotaInv.usadasSemana >= cuotaInv.limiteSemanal) {
        return {
          tipo: 'cuota',
          limite: cuotaInv.limiteSemanal,
          motivoInvitada: cuotaInv.motivo,
          etapaInvitada: cuotaInv.etapa,
        };
      }
    }

    const inicioDelDia = inicioDelDiaLocal(ahora);
    const limite = this.config.get('IA_PREGUNTAS_ACADEMIA_POR_DIA');
    const hechas = await this.consultas.contarDeAcademiaDesde(entrada.academiaId, inicioDelDia);

    if (hechas >= limite) return { tipo: 'cuota', limite };

    const inicio = Date.now();
    const temporada = entrada.temporada ?? temporadaActual(ahora);
    const hoy = hoyLocal(ahora);

    try {
      const { datos, seudonimos, personaPorJugadorId } = await this.cargarDatosAcademia(
        entrada.academiaId,
        temporada,
        hoy,
      );

      const herramientas = new HerramientasAcademia(datos, seudonimos, personaPorJugadorId);
      const preguntaAnonima = sanitizarTextoAcademia(entrada.pregunta, seudonimos);
      const { texto, usadas, uso } = await this.conversar(
        herramientas,
        contextoDeAcademia(datos, hoy),
        [
          ...(entrada.anteriores ?? [])
            .slice(-INTERCAMBIOS_RECORDADOS)
            .flatMap((i): MensajeIa[] => [
              { rol: 'usuario', texto: sanitizarTextoAcademia(i.pregunta, seudonimos) },
              { rol: 'asistente', texto: sanitizarTextoAcademia(i.respuesta, seudonimos) },
            ]),
          { rol: 'usuario', texto: preguntaAnonima },
        ],
      );

      const consultaId = await this.consultas.registrarDeAcademia({
        academiaId: entrada.academiaId,
        usuarioId: entrada.usuarioId,
        proveedor: this.proveedor.proveedor,
        modelo: this.proveedor.modelo,
        preguntaAnonima,
        respuestaAnonima: texto,
        herramientasUsadas: usadas,
        tokensEntrada: uso.entrada,
        tokensSalida: uso.salida,
        latenciaMs: Date.now() - inicio,
      });

      return {
        tipo: 'respuesta',
        texto: seudonimos.revertir(texto),
        consultaId,
        preguntaAnonima,
        respuestaAnonima: texto,
      };
    } catch (error) {
      this.logger.warn(
        `La IA de academia no pudo responder: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { tipo: 'error' };
    }
  }

  async calificar(consultaId: string, academiaId: string, calificacion: 1 | -1): Promise<boolean> {
    return this.consultas.calificarDeAcademia(consultaId, academiaId, calificacion);
  }

  private async conversar(
    herramientas: HerramientasAcademia,
    contexto: string,
    mensajes: MensajeIa[],
  ): Promise<{ texto: string; usadas: string[]; uso: { entrada: number; salida: number } }> {
    const usadas: string[] = [];
    const uso = { entrada: 0, salida: 0 };

    for (let vuelta = 1; vuelta <= MAXIMO_VUELTAS; vuelta += 1) {
      const ultima = vuelta === MAXIMO_VUELTAS;
      const respuesta = await this.proveedor.responder({
        sistema: `${REGLAS_ACADEMIA}\n\n${contexto}`,
        mensajes,
        herramientas: ultima ? [] : herramientas.definiciones,
        maxTokens: MAX_TOKENS,
      });

      uso.entrada += respuesta.uso.entrada;
      uso.salida += respuesta.uso.salida;

      if (respuesta.llamadas.length === 0 || ultima) {
        const texto = respuesta.texto?.trim();
        if (!texto) throw new Error('La IA no devolvió texto');
        return { texto, usadas, uso };
      }

      mensajes.push({ rol: 'asistente', texto: respuesta.texto, llamadas: respuesta.llamadas });

      const resultados = respuesta.llamadas.map((llamada) =>
        herramientas.ejecutar(llamada.nombre, llamada.argumentos),
      );

      for (const [i, llamada] of respuesta.llamadas.entries()) {
        usadas.push(llamada.nombre);
        mensajes.push({
          rol: 'herramienta',
          llamadaId: llamada.id,
          resultado: JSON.stringify(resultados[i]),
        });
      }
    }

    throw new Error('Se agotaron las vueltas');
  }

  private async cargarDatosAcademia(
    academiaId: string,
    temporada: number,
    hoy: string,
  ): Promise<{
    datos: DatosAcademiaIa;
    seudonimos: Seudonimos;
    personaPorJugadorId: Map<string, string>;
  }> {
    const hace30Dias = restarDias(hoy, 30);
    const inicioTemporada = `${temporada}-01-01`;
    const desdeEntrenos = inicioTemporada < hace30Dias ? inicioTemporada : hace30Dias;

    // Aplica cierres de mes una sola vez antes de leer cartera y estimado.
    const ninosLista = await this.ninos.listar(academiaId, hoy);
    const duplicados = detectarDuplicadosAcademia(ninosLista);

    const [
      [academia],
      sedesFilas,
      equiposFilas,
      cartera,
      configCobros,
      estadoYako,
      estimadoYako,
      facturasYako,
      descuentosFilas,
      resumenRetencion,
    ] = await Promise.all([
      this.db.db
        .select({ id: academias.id, nombre: academias.nombre })
        .from(academias)
        .where(eq(academias.id, academiaId))
        .limit(1),
      this.db.db
        .select({ nombre: sedes.nombre })
        .from(sedes)
        .where(eq(sedes.academiaId, academiaId))
        .orderBy(asc(sedes.nombre)),
      this.db.db
        .select({
          id: equipos.id,
          nombre: equipos.nombre,
          sedeNombre: sedes.nombre,
          categoriaNombre: categorias.nombre,
        })
        .from(equipos)
        .leftJoin(sedes, eq(sedes.id, equipos.sedeId))
        .leftJoin(categorias, eq(categorias.id, equipos.categoriaId))
        .where(and(eq(equipos.academiaId, academiaId), isNull(equipos.archivadoEn)))
        .orderBy(asc(equipos.nombre)),
      this.cobros.cartera(academiaId, hoy),
      this.cobros.configuracion(academiaId),
      this.facturacion.estadoDe(academiaId),
      this.facturacion.estimado(academiaId, hoy),
      this.facturacion.facturasDe(academiaId, 12),
      this.db.db
        .select({ personaId: descuentosNino.personaId })
        .from(descuentosNino)
        .innerJoin(personas, eq(personas.id, descuentosNino.personaId))
        .where(and(eq(personas.academiaId, academiaId), eq(personas.estado, 'activo'))),
      this.retencion
        ? this.retencion.resumenParaIa(academiaId, hoy).catch((err) => {
            this.logger.warn(
              `No se pudo cargar resumen de retención para IA: ${err instanceof Error ? err.message : String(err)}`,
            );
            return undefined;
          })
        : Promise.resolve(undefined),
    ]);

    if (!academia) throw new Error('Academia no encontrada');

    const equipoIds = equiposFilas.map((e) => e.id);
    const nombreEquipoPorId = new Map(equiposFilas.map((e) => [e.id, e.nombre]));

    // Cargar editores, días recurrentes, entrenamientos y fichas activas en paralelo.
    const [editoresFilas, recurrentesFilas, entrenosFilas, presentesFilas, fichasVisibles] =
      equipoIds.length > 0
        ? await Promise.all([
            this.db.db
              .select({
                usuarioId: usuarios.id,
                nombre: usuarios.nombre,
                equipoId: usuariosEquipos.equipoId,
              })
              .from(usuariosEquipos)
              .innerJoin(usuarios, eq(usuarios.id, usuariosEquipos.usuarioId))
              .where(
                and(
                  inArray(usuariosEquipos.equipoId, equipoIds),
                  eq(usuariosEquipos.rol, 'editor'),
                ),
              )
              .orderBy(asc(usuarios.nombre)),
            this.db.db
              .select({
                equipoId: entrenamientosRecurrentes.equipoId,
                diaSemana: entrenamientoRecurrenteDias.diaSemana,
              })
              .from(entrenamientosRecurrentes)
              .innerJoin(
                entrenamientoRecurrenteDias,
                eq(entrenamientoRecurrenteDias.recurrenteId, entrenamientosRecurrentes.id),
              )
              .where(
                and(
                  inArray(entrenamientosRecurrentes.equipoId, equipoIds),
                  eq(entrenamientosRecurrentes.activo, true),
                ),
              ),
            this.db.db
              .select({
                id: entrenamientos.id,
                equipoId: entrenamientos.equipoId,
                fecha: entrenamientos.fecha,
              })
              .from(entrenamientos)
              .where(
                and(
                  inArray(entrenamientos.equipoId, equipoIds),
                  gte(entrenamientos.fecha, desdeEntrenos),
                  lte(entrenamientos.fecha, hoy),
                ),
              ),
            this.db.db
              .select({
                entrenamientoId: entrenamientoPresentes.entrenamientoId,
                jugadorId: entrenamientoPresentes.jugadorId,
                equipoId: entrenamientos.equipoId,
              })
              .from(entrenamientoPresentes)
              .innerJoin(
                entrenamientos,
                eq(entrenamientos.id, entrenamientoPresentes.entrenamientoId),
              )
              .where(
                and(
                  inArray(entrenamientos.equipoId, equipoIds),
                  gte(entrenamientos.fecha, inicioTemporada),
                  lte(entrenamientos.fecha, hoy),
                ),
              ),
            this.db.db
              .select({
                jugadorId: jugadores.id,
                personaId: jugadores.personaId,
                equipoId: jugadores.equipoId,
              })
              .from(jugadores)
              .where(and(inArray(jugadores.equipoId, equipoIds), condicionJugadorVisible(hoy))),
          ])
        : [[], [], [], [], []];

    // Datos deportivos por equipo en lotes acotados.
    const datosPorEquipo = new Map<string, Awaited<ReturnType<AmbitoService['datosDe']>>>();
    for (let i = 0; i < equipoIds.length; i += EQUIPOS_EN_PARALELO) {
      const lote = equipoIds.slice(i, i + EQUIPOS_EN_PARALELO);
      const resultados = await Promise.all(
        lote.map((id) => this.ambitos.datosDe(id, temporada, { tipo: 'temporada' })),
      );
      lote.forEach((id, idx) => datosPorEquipo.set(id, resultados[idx]));
    }

    // Mapas auxiliares de entrenadores, días recurrentes y asistencia.
    const entrenadoresPorEquipo = new Map<string, string[]>();
    const equiposPorEntrenador = new Map<string, { nombre: string; equipoIds: string[] }>();
    for (const ed of editoresFilas) {
      entrenadoresPorEquipo.set(ed.equipoId, [
        ...(entrenadoresPorEquipo.get(ed.equipoId) ?? []),
        ed.nombre,
      ]);
      const actual = equiposPorEntrenador.get(ed.usuarioId) ?? {
        nombre: ed.nombre,
        equipoIds: [],
      };
      actual.equipoIds.push(ed.equipoId);
      equiposPorEntrenador.set(ed.usuarioId, actual);
    }

    const diasRecurrentesPorEquipo = new Map<string, Set<number>>();
    for (const r of recurrentesFilas) {
      const set = diasRecurrentesPorEquipo.get(r.equipoId) ?? new Set<number>();
      set.add(r.diaSemana);
      diasRecurrentesPorEquipo.set(r.equipoId, set);
    }

    const plantillaPorEquipo = new Map<string, Set<string>>();
    for (const f of fichasVisibles) {
      const set = plantillaPorEquipo.get(f.equipoId) ?? new Set<string>();
      set.add(f.jugadorId);
      plantillaPorEquipo.set(f.equipoId, set);
    }

    const entrenosPorEquipo = new Map<string, { total: number; ultimos30: number }>();
    for (const e of entrenosFilas) {
      const actual = entrenosPorEquipo.get(e.equipoId) ?? { total: 0, ultimos30: 0 };
      if (e.fecha >= inicioTemporada) actual.total++;
      if (e.fecha >= hace30Dias) actual.ultimos30++;
      entrenosPorEquipo.set(e.equipoId, actual);
    }

    const presentesPlantillaPorEquipo = new Map<string, number>();
    const presentesPorJugador = new Map<string, number>();
    for (const p of presentesFilas) {
      presentesPorJugador.set(p.jugadorId, (presentesPorJugador.get(p.jugadorId) ?? 0) + 1);
      if (plantillaPorEquipo.get(p.equipoId)?.has(p.jugadorId)) {
        presentesPlantillaPorEquipo.set(
          p.equipoId,
          (presentesPlantillaPorEquipo.get(p.equipoId) ?? 0) + 1,
        );
      }
    }

    const equiposIa: EquipoAcademiaIa[] = equiposFilas.map((eq) => {
      const plantilla = plantillaPorEquipo.get(eq.id)?.size ?? 0;
      const ent = entrenosPorEquipo.get(eq.id) ?? { total: 0, ultimos30: 0 };
      const diasSemana = diasRecurrentesPorEquipo.get(eq.id)?.size ?? 0;
      const pres = presentesPlantillaPorEquipo.get(eq.id) ?? 0;
      const asistenciaPromedio =
        ent.total > 0 && plantilla > 0
          ? Math.min(100, Math.round((pres / (ent.total * plantilla)) * 100))
          : null;

      return {
        equipoId: eq.id,
        nombre: eq.nombre,
        sede: eq.sedeNombre ?? null,
        categoria: eq.categoriaNombre ?? null,
        entrenadores: entrenadoresPorEquipo.get(eq.id) ?? [],
        plantillaActiva: plantilla,
        entrenamientosTemporada: ent.total,
        entrenamientosUltimos30Dias: ent.ultimos30,
        // ~4.3 semanas en 30 días.
        entrenamientosEsperados30Dias: Math.round(diasSemana * 4.3),
        asistenciaPromedio,
        datos: datosPorEquipo.get(eq.id) ?? {
          partidos: [],
          plantilla: [],
          porPartido: [],
          filas: [],
        },
      };
    });

    const entrenadoresIa: EntrenadorAcademiaIa[] = [...equiposPorEntrenador.entries()].map(
      ([usuarioId, info]) => {
        const diasTotales = info.equipoIds.reduce(
          (s, id) => s + (diasRecurrentesPorEquipo.get(id)?.size ?? 0),
          0,
        );
        return {
          usuarioId,
          nombre: info.nombre,
          equipoIds: info.equipoIds,
          diasRecurrentesSemana: diasTotales,
        };
      },
    );

    // Asistencia acumulada por persona (para señales de retención y ranking).
    const acumPersona = new Map<
      string,
      { presentes: number; total: number; equipos: Set<string> }
    >();
    for (const f of fichasVisibles) {
      if (!f.personaId) continue;
      const actual = acumPersona.get(f.personaId) ?? {
        presentes: 0,
        total: 0,
        equipos: new Set<string>(),
      };
      actual.total += entrenosPorEquipo.get(f.equipoId)?.total ?? 0;
      actual.presentes += presentesPorJugador.get(f.jugadorId) ?? 0;
      const nomEq = nombreEquipoPorId.get(f.equipoId);
      if (nomEq) actual.equipos.add(nomEq);
      acumPersona.set(f.personaId, actual);
    }

    const asistenciaNinos: AsistenciaNinoIa[] = [...acumPersona.entries()].map(
      ([personaId, a]) => ({
        personaId,
        equipos: [...a.equipos].sort(),
        presentes: a.presentes,
        total: a.total,
        porcentaje: a.total > 0 ? Math.min(100, Math.round((a.presentes / a.total) * 100)) : null,
      }),
    );

    // Seudónimos unificados de todos los menores de la academia (sin colisiones entre equipos).
    const personaPorJugadorId = new Map<string, string>();
    const sujetos = new Map<string, { id: string; nombre: string; dorsal: null }>();

    for (const n of ninosLista) {
      sujetos.set(n.personaId, { id: n.personaId, nombre: n.nombre, dorsal: null });
    }
    for (const eq of equiposIa) {
      for (const j of eq.datos.plantilla) {
        const clave = j.personaId ?? j.id;
        personaPorJugadorId.set(j.id, clave);
        if (!sujetos.has(clave)) sujetos.set(clave, { id: clave, nombre: j.nombre, dorsal: null });
      }
      for (const f of eq.datos.filas) {
        const clave = personaPorJugadorId.get(f.jugadorId) ?? f.jugadorId;
        personaPorJugadorId.set(f.jugadorId, clave);
        if (!sujetos.has(clave)) sujetos.set(clave, { id: clave, nombre: f.nombre, dorsal: null });
      }
    }

    const seudonimos = new Seudonimos([...sujetos.values()]);

    const activos = ninosLista.filter((n) => n.estado === 'activo');
    const salidas = activos
      .filter((n) => n.inactivacionProgramadaPara !== null)
      .map((n) => ({
        personaId: n.personaId,
        fechaSalida: n.inactivacionProgramadaPara!,
        equipos: n.equipos,
      }));
    const inactivos = ninosLista.filter((n) => n.estado === 'inactivo').length;

    const pendientesYako = facturasYako.filter((f) => f.estado === 'pendiente');

    const datos: DatosAcademiaIa = {
      academiaId: academia.id,
      academiaNombre: academia.nombre,
      temporada,
      sedes: sedesFilas.map((s) => s.nombre),
      ninos: {
        activos: activos.length,
        salidaProgramada: salidas,
        inactivos,
        duplicadosPendientes: duplicados.length,
        conDescuentoOBeca: descuentosFilas.length,
      },
      equipos: equiposIa,
      entrenadores: entrenadoresIa,
      asistenciaNinos,
      cartera,
      configuracionCobros: configCobros,
      facturacionYako: {
        estado: estadoYako.estado,
        graciaHasta: estadoYako.graciaHasta,
        estimadoMes: { ninos: estimadoYako.cantidad, total: estimadoYako.total },
        facturasPendientes: pendientesYako.length,
        totalPendienteYako: pendientesYako.reduce((s, f) => s + f.total, 0),
      },
      ...(resumenRetencion ? { retencion: resumenRetencion } : {}),
    };

    return { datos, seudonimos, personaPorJugadorId };
  }
}

export function contextoDeAcademia(datos: DatosAcademiaIa, hoy: string): string {
  return [
    `Te pregunta el director (admin) de la academia "${datos.academiaNombre}".`,
    `Fecha de hoy: ${hoy}. Temporada: ${datos.temporada}.`,
    `Sedes: ${datos.sedes.length > 0 ? datos.sedes.join(', ') : 'sin sedes cargadas'}.`,
    `Equipos: ${datos.equipos.length > 0 ? datos.equipos.map((e) => e.nombre).join(', ') : 'sin equipos'}.`,
    `Entrenadores registrados: ${datos.entrenadores.length > 0 ? datos.entrenadores.map((e) => e.nombre).join(', ') : 'ninguno con rol editor'}.`,
  ].join('\n');
}

/** Enmascara números telefónicos sin tocar montos (`$120.000`, `1.200.000`) ni fechas. */
export function enmascararTelefonos(texto: string): string {
  return texto.replace(/(?<![$\d])\+?\d(?:[\s().-]?\d){6,14}(?!\d)/g, (coincidencia) => {
    const limpio = coincidencia.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(limpio)) return coincidencia;
    if (/^\d{1,3}(?:\.\d{3})+$/.test(limpio)) return coincidencia;

    const digitos = limpio.replace(/\D/g, '');
    const pareceTelefono = limpio.startsWith('+') ? digitos.length >= 8 : digitos.length >= 10;

    return pareceTelefono ? '[TEL]' : coincidencia;
  });
}

/** Anonimiza nombres de menores y enmascara teléfonos antes de enviar al LLM. */
export function sanitizarTextoAcademia(texto: string, seudonimos: Seudonimos): string {
  return enmascararTelefonos(seudonimos.anonimizar(texto));
}

function restarDias(iso: string, dias: number): string {
  const fecha = new Date(`${iso}T12:00:00Z`);
  fecha.setUTCDate(fecha.getUTCDate() - dias);
  return fecha.toISOString().slice(0, 10);
}
