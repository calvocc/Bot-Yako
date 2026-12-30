import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or } from 'drizzle-orm';
import { soloAcademias } from '../academias/tipo';
import { ChannelRegistry } from '../channels/channel.registry';
import type { Boton, Canal } from '../channels/channel.types';
import { botonComando } from '../conversacion/comandos';
import type { RespuestaBot } from '../channels/channel.types';
import { DbService } from '../db/db.service';
import {
  academias,
  actividadFamilia,
  acudientesContacto,
  encuestasSalida,
  entrenamientos,
  equipos,
  identidadesUsuario,
  jugadores,
  partidos,
  personas,
  personasPeriodosActivos,
  preguntasFamilia,
  respuestasFamilia,
  semaforoFamilia,
  usuariosJugadores,
} from '../db/schema';
import type {
  EventoAsistenciaGuardada,
  EventoPartidoCerrado,
  EventoSalidaNino,
} from '../core/eventos-dominio/eventos-dominio.service';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import { hoyLocal } from '../partidos/fechas';
import { AutorizacionesService } from './autorizaciones.service';
import {
  DIAS_EXPIRACION_ENCUESTA_SALIDA,
  DIAS_EXPIRACION_PREGUNTA,
  DISFRUTE_SALIDA,
  esDisfruteSalidaValido,
  esMotivoSalidaValido,
  esOpcionValidaPregunta,
  esRespuestaNegativa,
  esVolverianSalidaValido,
  evaluarElegibilidadPregunta,
  MOTIVOS_SALIDA,
  nombreCortoDe,
  OPCIONES_PREGUNTA,
  textoPreguntaFamilia,
  VOLVERIAN_SALIDA,
  type CanalInteraccionFamilia,
  type OpcionRespuesta,
  type TipoPreguntaFamilia,
} from './reglas-preguntas';
import { RetencionService } from './retencion.service';

export const COMANDO_RESPONDER_ENCUESTA = 'enc';
export const COMANDO_RESPONDER_SALIDA = 'sal';
export const COMANDO_AUTORIZAR_1581 = 'aut';

const VENTANA_HISTORIAL_PREGUNTAS_DIAS = 95;
const VENTANA_DEDUP_SALIDA_DIAS = 45;
const UMBRAL_FRACCION_MINUTOS_PARTIDO = 0.35;

export interface PreguntaPendienteFamiliaVista {
  id: string;
  academiaId: string;
  academiaNombre: string;
  personaId: string;
  ninoNombre: string;
  tipo: TipoPreguntaFamilia;
  enunciado: string;
  opciones: readonly OpcionRespuesta[];
  permiteTextoLibre: boolean;
  creadoEn: string;
  expiraEn: string | null;
}

export interface EncuestaSalidaPendienteVista {
  id: string;
  academiaId: string;
  academiaNombre: string;
  personaId: string;
  ninoNombre: string;
  motivos: readonly OpcionRespuesta[];
  disfruteOpciones: readonly OpcionRespuesta[];
  volverianOpciones: readonly OpcionRespuesta[];
  creadoEn: string;
}

export interface ResultadoResponderPregunta {
  respondida: true;
  preguntaId: string;
  seguimiento: PreguntaPendienteFamiliaVista | null;
}

export type TipoActividadFamilia =
  'ficha_panel' | 'pdf_nino' | 'pdf_partido' | 'carta_mvp' | 'pagos_panel';

/** Compacta un UUID (`36` chars con guiones) a `32` hex para caber en callback_data (64 bytes). */
export function compactarUuid(uuid: string): string {
  return uuid.replace(/-/g, '').toLowerCase();
}

export function expandirUuid(compacto: string): string | null {
  const limpio = compacto.trim().toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(limpio)) {
    return limpio;
  }
  if (!/^[0-9a-f]{32}$/.test(limpio)) return null;
  return `${limpio.slice(0, 8)}-${limpio.slice(8, 12)}-${limpio.slice(12, 16)}-${limpio.slice(16, 20)}-${limpio.slice(20)}`;
}

/**
 * Orquestador de encuestas cortas, voz del niño, encuesta de salida y tracking
 * de vínculo digital (Fase 3B). Respeta estrictamente autorización Ley 1581,
 * límites semanales/mensuales y canal agnóstico (Telegram hoy, WhatsApp mañana,
 * y tarjeta sin costo en el panel web).
 */
export type ConsultaInvitadasSinEncuestas = (
  academiaIds: readonly string[],
  hoy: string,
) => Promise<Set<string>>;

@Injectable()
export class EncuestasService {
  private readonly logger = new Logger(EncuestasService.name);
  private invitadasSinEncuestas?: ConsultaInvitadasSinEncuestas;

  constructor(
    private readonly db: DbService,
    private readonly moduleRef: ModuleRef,
    private readonly retencion: RetencionService,
    private readonly autorizaciones: AutorizacionesService,
    private readonly ambitos: AmbitoService,
  ) {}

  /** Gancho de Fase 4C: academias invitadas fuera de la prueba completa no envían encuestas. */
  registrarConsultaInvitadasSinEncuestas(fn: ConsultaInvitadasSinEncuestas): void {
    this.invitadasSinEncuestas = fn;
  }

  private async estaExcluidaInvitada(academiaId: string, hoy: string): Promise<boolean> {
    if (!this.invitadasSinEncuestas) return false;
    const excluidas = await this.invitadasSinEncuestas([academiaId], hoy);
    return excluidas.has(academiaId);
  }

  /**
   * Tarea diaria (`retencion_preguntas_diarias`):
   * 1. Expira preguntas vencidas.
   * 2. Programa `primer_mes` (30–37 días) y `nps_trimestral` (>=90 días) a
   *    familias con autorización Ley 1581 vigente.
   */
  async correrPreguntasDiarias(
    hoy: string = hoyLocal(),
    ahora: Date = new Date(),
  ): Promise<number> {
    await this.expirarVencidas(ahora);

    const listaAcademias = await this.db.db
      .select({ id: academias.id, nombre: academias.nombre })
      .from(academias)
      .where(soloAcademias());

    const excluidas =
      this.invitadasSinEncuestas && listaAcademias.length > 0
        ? await this.invitadasSinEncuestas(
            listaAcademias.map((a) => a.id),
            hoy,
          )
        : new Set<string>();

    let programadas = 0;

    for (const ac of listaAcademias) {
      if (excluidas.has(ac.id)) continue;
      try {
        programadas += await this.programarDiariasDeAcademia(ac.id, ac.nombre, hoy, ahora);
      } catch (error) {
        this.logger.warn(
          `Error programando preguntas diarias en academia ${ac.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return programadas;
  }

  /**
   * Hook tras guardar asistencia: programa "La voz del niño" únicamente a los
   * niños presentes en esa sesión (respetando toggle, Ley 1581 y enfriamientos).
   */
  async procesarAsistenciaGuardada(
    ev: EventoAsistenciaGuardada,
    ahora: Date = new Date(),
  ): Promise<number> {
    if (ev.jugadorIds.length === 0) return 0;

    const [entreno] = await this.db.db
      .select({
        id: entrenamientos.id,
        equipoId: entrenamientos.equipoId,
        academiaId: equipos.academiaId,
        academiaNombre: academias.nombre,
      })
      .from(entrenamientos)
      .innerJoin(equipos, eq(equipos.id, entrenamientos.equipoId))
      .innerJoin(academias, eq(academias.id, equipos.academiaId))
      .where(eq(entrenamientos.id, ev.entrenamientoId))
      .limit(1);

    if (!entreno) return 0;
    if (await this.estaExcluidaInvitada(entreno.academiaId, hoyLocal(ahora))) return 0;

    const config = await this.retencion.obtenerConfiguracion(entreno.academiaId);
    if (!config.activo || !config.vozNinoActiva) return 0;

    const fichas = await this.db.db
      .select({
        jugadorId: jugadores.id,
        personaId: jugadores.personaId,
        nombre: personas.nombre,
      })
      .from(jugadores)
      .innerJoin(personas, eq(personas.id, jugadores.personaId))
      .where(and(inArray(jugadores.id, [...ev.jugadorIds]), eq(personas.estado, 'activo')));

    const personasUnicas = [
      ...new Map(
        fichas
          .filter((f): f is { jugadorId: string; personaId: string; nombre: string } =>
            Boolean(f.personaId),
          )
          .map((f) => [f.personaId, { personaId: f.personaId, nombre: f.nombre }]),
      ).values(),
    ];

    if (personasUnicas.length === 0) return 0;

    const autorizadas = await this.autorizaciones.personasAutorizadas(
      entreno.academiaId,
      personasUnicas.map((p) => p.personaId),
    );
    if (autorizadas.size === 0) return 0;

    let creadas = 0;
    for (const p of personasUnicas) {
      if (!autorizadas.has(p.personaId)) continue;
      const creada = await this.intentarProgramarPregunta({
        academiaId: entreno.academiaId,
        academiaNombre: entreno.academiaNombre,
        personaId: p.personaId,
        ninoNombre: p.nombre,
        tipo: 'voz_nino',
        referenciaId: entreno.id,
        ahora,
      });
      if (creada) creadas += 1;
    }

    return creadas;
  }

  /**
   * Hook tras cerrar un partido: programa `post_partido_pocos_minutos` a niños
   * activos del equipo que jugaron 0 min o <35 % de la duración (con reloj).
   */
  async procesarPartidoCerrado(
    ev: EventoPartidoCerrado,
    ahora: Date = new Date(),
  ): Promise<number> {
    const [info] = await this.db.db
      .select({
        partidoId: partidos.id,
        equipoId: partidos.equipoId,
        fecha: partidos.fecha,
        academiaId: equipos.academiaId,
        academiaNombre: academias.nombre,
      })
      .from(partidos)
      .innerJoin(equipos, eq(equipos.id, partidos.equipoId))
      .innerJoin(academias, eq(academias.id, equipos.academiaId))
      .where(eq(partidos.id, ev.partidoId))
      .limit(1);

    if (!info) return 0;
    if (await this.estaExcluidaInvitada(info.academiaId, hoyLocal(ahora))) return 0;

    const config = await this.retencion.obtenerConfiguracion(info.academiaId);
    if (!config.activo) return 0;

    const temporada = temporadaActual(new Date(`${info.fecha}T12:00:00Z`));
    const ambito = await this.ambitos.datosDe(info.equipoId, temporada, {
      tipo: 'partido',
      partidoId: info.partidoId,
    });

    const rend = ambito.porPartido[0];
    if (!rend || rend.minutoFinal <= 0 || rend.minutos.size === 0) return 0;

    const umbralMin = rend.minutoFinal * UMBRAL_FRACCION_MINUTOS_PARTIDO;
    const candidatos = ambito.plantilla.filter((j) => {
      if (!j.activo || !j.personaId) return false;
      const min = rend.minutos.get(j.id) ?? 0;
      return min < umbralMin;
    });

    if (candidatos.length === 0) return 0;

    const autorizadas = await this.autorizaciones.personasAutorizadas(
      info.academiaId,
      candidatos.map((c) => c.personaId!),
    );
    if (autorizadas.size === 0) return 0;

    let creadas = 0;
    for (const c of candidatos) {
      if (!c.personaId || !autorizadas.has(c.personaId)) continue;
      const creada = await this.intentarProgramarPregunta({
        academiaId: info.academiaId,
        academiaNombre: info.academiaNombre,
        personaId: c.personaId,
        ninoNombre: c.nombre,
        tipo: 'post_partido_pocos_minutos',
        referenciaId: info.partidoId,
        ahora,
      });
      if (creada) creadas += 1;
    }

    return creadas;
  }

  /**
   * Hook al programar salida o inactivar un niño (`NinosService`):
   * crea la encuesta de salida una sola vez por retiro (deduplicando si ya se
   * creó en los últimos 45 días al programar la salida) y la envía si tiene
   * autorización Ley 1581.
   */
  async procesarSalidaNino(ev: EventoSalidaNino, ahora: Date = new Date()): Promise<boolean> {
    if (await this.estaExcluidaInvitada(ev.academiaId, hoyLocal(ahora))) return false;
    const config = await this.retencion.obtenerConfiguracion(ev.academiaId);
    if (!config.encuestaSalidaActiva) return false;

    const desdeDedup = new Date(ahora.getTime() - VENTANA_DEDUP_SALIDA_DIAS * 86_400_000);
    const [reciente] = await this.db.db
      .select({ id: encuestasSalida.id })
      .from(encuestasSalida)
      .where(
        and(
          eq(encuestasSalida.academiaId, ev.academiaId),
          eq(encuestasSalida.personaId, ev.personaId),
          gte(encuestasSalida.creadoEn, desdeDedup),
        ),
      )
      .limit(1);

    if (reciente) return false;

    const autorizado = await this.autorizaciones.tieneAutorizacionVigente(
      ev.academiaId,
      ev.personaId,
    );
    if (!autorizado) return false;

    const [[persona], [academia], [ficha], semaforos] = await Promise.all([
      this.db.db
        .select({ id: personas.id, nombre: personas.nombre })
        .from(personas)
        .where(eq(personas.id, ev.personaId))
        .limit(1),
      this.db.db
        .select({ id: academias.id, nombre: academias.nombre })
        .from(academias)
        .where(eq(academias.id, ev.academiaId))
        .limit(1),
      this.db.db
        .select({ equipoId: jugadores.equipoId, sedeId: equipos.sedeId })
        .from(jugadores)
        .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
        .where(and(eq(jugadores.personaId, ev.personaId), eq(equipos.academiaId, ev.academiaId)))
        .limit(1),
      this.db.db
        .select({ personaIds: semaforoFamilia.personaIds, score: semaforoFamilia.score })
        .from(semaforoFamilia)
        .where(eq(semaforoFamilia.academiaId, ev.academiaId)),
    ]);

    if (!persona || !academia) return false;

    const sem = semaforos.find((s) => s.personaIds.includes(ev.personaId));
    const [creada] = await this.db.db
      .insert(encuestasSalida)
      .values({
        academiaId: ev.academiaId,
        personaId: ev.personaId,
        cambioEstadoId: ev.cambioEstadoId,
        equipoId: ficha?.equipoId ?? null,
        sedeId: ficha?.sedeId ?? null,
        estado: 'pendiente',
        scoreAlSalir: sem?.score ?? null,
      })
      .onConflictDoNothing({ target: encuestasSalida.cambioEstadoId })
      .returning({ id: encuestasSalida.id });

    if (!creada) return false;

    // Intentar enviar paso 1 por el canal activo (Telegram hoy) si el acudiente está vinculado.
    const destino = await this.destinoAcudienteDePersona(ev.personaId);
    if (destino) {
      const enviado = await this.enviarMensajeCanal(destino.canal, destino.chatId, {
        texto: [
          `💙 Gracias por el tiempo de ${nombreCortoDe(persona.nombre)} en ${academia.nombre}.`,
          'Si tienes 30 segundos, cuéntanos (es opcional):',
          '',
          '1/3 · ¿Cuál fue el motivo principal de su salida?',
        ].join('\n'),
        botones: MOTIVOS_SALIDA.map((m) =>
          botonComando(
            COMANDO_RESPONDER_SALIDA,
            m.etiqueta,
            `${compactarUuid(creada.id)}:1:${m.codigo}`,
          ),
        ),
      });

      if (enviado) {
        await this.db.db
          .update(encuestasSalida)
          .set({ estado: 'enviada', enviadaEn: ahora })
          .where(eq(encuestasSalida.id, creada.id));
      }
    }

    return true;
  }

  /**
   * Lista las preguntas cortas/voz del niño y encuestas de salida abiertas para
   * la tarjeta del portal de padres (`/api/v1/familia/preguntas`, sin costo).
   */
  async pendientesParaUsuario(
    usuarioId: string,
    ahora: Date = new Date(),
  ): Promise<{
    preguntas: PreguntaPendienteFamiliaVista[];
    encuestasSalida: EncuestaSalidaPendienteVista[];
  }> {
    const hijos = await this.autorizaciones.hijosDelUsuario(usuarioId);
    if (hijos.length === 0) return { preguntas: [], encuestasSalida: [] };

    const personaIds = hijos.map((h) => h.personaId);
    const infoHijo = new Map(hijos.map((h) => [h.personaId, h]));
    const limiteSalida = new Date(ahora.getTime() - DIAS_EXPIRACION_ENCUESTA_SALIDA * 86_400_000);

    const [pregsFilas, salidasFilas] = await Promise.all([
      this.db.db
        .select()
        .from(preguntasFamilia)
        .where(
          and(
            inArray(preguntasFamilia.personaId, personaIds),
            or(eq(preguntasFamilia.estado, 'pendiente'), eq(preguntasFamilia.estado, 'enviada')),
          ),
        )
        .orderBy(desc(preguntasFamilia.creadoEn))
        .limit(10),
      this.db.db
        .select()
        .from(encuestasSalida)
        .where(
          and(
            inArray(encuestasSalida.personaId, personaIds),
            or(eq(encuestasSalida.estado, 'pendiente'), eq(encuestasSalida.estado, 'enviada')),
            gte(encuestasSalida.creadoEn, limiteSalida),
          ),
        )
        .orderBy(desc(encuestasSalida.creadoEn))
        .limit(5),
    ]);

    const preguntas = pregsFilas
      .filter((p) => !p.expiraEn || p.expiraEn > ahora)
      .map((p): PreguntaPendienteFamiliaVista => {
        const h = infoHijo.get(p.personaId);
        const nombre = h?.nombre ?? 'tu hijo';
        return {
          id: p.id,
          academiaId: p.academiaId,
          academiaNombre: h?.academiaNombre ?? 'Academia',
          personaId: p.personaId,
          ninoNombre: nombre,
          tipo: p.tipo,
          enunciado: textoPreguntaFamilia(p.tipo, nombreCortoDe(nombre)),
          opciones: OPCIONES_PREGUNTA[p.tipo],
          permiteTextoLibre: p.tipo === 'seguimiento_mejora',
          creadoEn: p.creadoEn.toISOString(),
          expiraEn: p.expiraEn ? p.expiraEn.toISOString() : null,
        };
      });

    const encuestasSalidaVista = salidasFilas.map((s): EncuestaSalidaPendienteVista => {
      const h = infoHijo.get(s.personaId);
      return {
        id: s.id,
        academiaId: s.academiaId,
        academiaNombre: h?.academiaNombre ?? 'Academia',
        personaId: s.personaId,
        ninoNombre: h?.nombre ?? 'tu hijo',
        motivos: MOTIVOS_SALIDA,
        disfruteOpciones: DISFRUTE_SALIDA,
        volverianOpciones: VOLVERIAN_SALIDA,
        creadoEn: s.creadoEn.toISOString(),
      };
    });

    return { preguntas, encuestasSalida: encuestasSalidaVista };
  }

  /** Registra la respuesta de un padre a una pregunta y abre seguimiento si fue negativa. */
  async responderPregunta(entrada: {
    preguntaId: string;
    usuarioId: string;
    valorCodigo: string;
    canal: CanalInteraccionFamilia;
    textoLibre?: string | null;
    ahora?: Date;
  }): Promise<ResultadoResponderPregunta> {
    const ahora = entrada.ahora ?? new Date();
    const [preg] = await this.db.db
      .select()
      .from(preguntasFamilia)
      .where(eq(preguntasFamilia.id, entrada.preguntaId))
      .limit(1);

    if (!preg) throw new NotFoundException('Pregunta no encontrada');
    if (await this.estaExcluidaInvitada(preg.academiaId, hoyLocal(ahora))) {
      throw new NotFoundException('Pregunta no encontrada');
    }

    const hijos = await this.autorizaciones.hijosDelUsuario(entrada.usuarioId);
    const hijo = hijos.find((h) => h.personaId === preg.personaId);
    if (!hijo) throw new ForbiddenException('Esta pregunta no pertenece a tu cuenta');

    if (preg.estado === 'respondida') {
      throw new ConflictException('Esta pregunta ya fue respondida');
    }
    if (preg.estado === 'expirada' || (preg.expiraEn && preg.expiraEn <= ahora)) {
      throw new ConflictException('Esta pregunta ya expiró');
    }
    if (!esOpcionValidaPregunta(preg.tipo, entrada.valorCodigo)) {
      throw new BadRequestException('Opción de respuesta inválida');
    }

    const textoLimpio =
      preg.tipo === 'seguimiento_mejora' && entrada.textoLibre
        ? entrada.textoLibre.trim().slice(0, 500) || null
        : null;

    await this.db.db.transaction(async (tx) => {
      // Marcar respondida atómicamente antes de insertar para evitar 500 por doble toque simultáneo.
      const [actualizada] = await tx
        .update(preguntasFamilia)
        .set({ estado: 'respondida' })
        .where(
          and(
            eq(preguntasFamilia.id, preg.id),
            or(eq(preguntasFamilia.estado, 'pendiente'), eq(preguntasFamilia.estado, 'enviada')),
          ),
        )
        .returning({ id: preguntasFamilia.id });

      if (!actualizada) {
        throw new ConflictException('Esta pregunta ya fue respondida');
      }

      await tx.insert(respuestasFamilia).values({
        preguntaId: preg.id,
        academiaId: preg.academiaId,
        personaId: preg.personaId,
        valorCodigo: entrada.valorCodigo,
        textoLibre: textoLimpio,
        canalRespuesta: entrada.canal,
        respondidaEn: ahora,
      });
    });

    // Si la respuesta fue negativa, abrir de inmediato "¿Qué podríamos mejorar?".
    let seguimiento: PreguntaPendienteFamiliaVista | null = null;
    if (esRespuestaNegativa(preg.tipo, entrada.valorCodigo)) {
      const expira = new Date(ahora.getTime() + DIAS_EXPIRACION_PREGUNTA * 86_400_000);
      const [seg] = await this.db.db
        .insert(preguntasFamilia)
        .values({
          academiaId: preg.academiaId,
          personaId: preg.personaId,
          acudienteUsuarioId: entrada.usuarioId,
          claveFamilia: preg.claveFamilia,
          tipo: 'seguimiento_mejora',
          referenciaId: preg.id,
          canal: entrada.canal,
          estado: entrada.canal === 'panel' ? 'pendiente' : 'enviada',
          enviadaEn: entrada.canal === 'panel' ? null : ahora,
          expiraEn: expira,
        })
        .onConflictDoNothing()
        .returning();

      if (seg) {
        seguimiento = {
          id: seg.id,
          academiaId: seg.academiaId,
          academiaNombre: hijo.academiaNombre,
          personaId: seg.personaId,
          ninoNombre: hijo.nombre,
          tipo: 'seguimiento_mejora',
          enunciado: textoPreguntaFamilia('seguimiento_mejora', nombreCortoDe(hijo.nombre)),
          opciones: OPCIONES_PREGUNTA.seguimiento_mejora,
          permiteTextoLibre: true,
          creadoEn: seg.creadoEn.toISOString(),
          expiraEn: seg.expiraEn ? seg.expiraEn.toISOString() : null,
        };
      }
    }

    // Recalcular el semáforo de la academia para reflejar la respuesta al instante (sin bloquear).
    void this.retencion
      .recalcularAcademia(preg.academiaId, hoyLocal(ahora), { enviarAvisos: true, ahora })
      .catch((err) => {
        this.logger.warn(
          `No se pudo recalcular semáforo tras respuesta ${preg.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      });

    return { respondida: true, preguntaId: preg.id, seguimiento };
  }

  /** Registra la encuesta de salida (completa desde el panel web). */
  async responderEncuestaSalida(entrada: {
    encuestaId: string;
    usuarioId: string;
    motivoPrincipal: string;
    motivoOtro?: string | null;
    disfrute: string;
    volverian: string;
    ahora?: Date;
  }): Promise<{ respondida: true; encuestaId: string }> {
    const ahora = entrada.ahora ?? new Date();
    const [enc] = await this.db.db
      .select()
      .from(encuestasSalida)
      .where(eq(encuestasSalida.id, entrada.encuestaId))
      .limit(1);

    if (!enc) throw new NotFoundException('Encuesta de salida no encontrada');
    if (await this.estaExcluidaInvitada(enc.academiaId, hoyLocal(ahora))) {
      throw new NotFoundException('Encuesta de salida no encontrada');
    }

    const hijos = await this.autorizaciones.hijosDelUsuario(entrada.usuarioId);
    if (!hijos.some((h) => h.personaId === enc.personaId)) {
      throw new ForbiddenException('Esta encuesta no pertenece a tu cuenta');
    }
    if (enc.estado === 'respondida') {
      throw new ConflictException('Esta encuesta de salida ya fue respondida');
    }
    if (!esMotivoSalidaValido(entrada.motivoPrincipal)) {
      throw new BadRequestException('Motivo principal inválido');
    }
    if (!esDisfruteSalidaValido(entrada.disfrute)) {
      throw new BadRequestException('Valor de disfrute inválido');
    }
    if (!esVolverianSalidaValido(entrada.volverian)) {
      throw new BadRequestException('Valor de retorno inválido');
    }

    await this.db.db
      .update(encuestasSalida)
      .set({
        estado: 'respondida',
        motivoPrincipal: entrada.motivoPrincipal,
        motivoOtro: entrada.motivoOtro?.trim().slice(0, 400) || null,
        disfrute: entrada.disfrute,
        volverian: entrada.volverian,
        respondidaEn: ahora,
      })
      .where(eq(encuestasSalida.id, enc.id));

    return { respondida: true, encuestaId: enc.id };
  }

  /**
   * Comando interno de Telegram/WhatsApp (`cmd:enc:<id32>:<valor>`): responde de 1 toque
   * sin interrumpir ningún flujo activo del usuario.
   */
  async manejarComandoRespuestaBot(
    argumento: string | undefined,
    usuarioId: string | undefined,
    canal: Canal,
  ): Promise<RespuestaBot> {
    if (!usuarioId || !argumento) {
      return { texto: 'No pude identificar esa pregunta. Intenta de nuevo desde el panel.' };
    }

    const [idCompacto, valorCodigo] = argumento.split(':');
    const preguntaId = idCompacto ? expandirUuid(idCompacto) : null;
    if (!preguntaId || !valorCodigo) {
      return { texto: 'Esa opción ya no es válida.' };
    }

    try {
      const res = await this.responderPregunta({
        preguntaId,
        usuarioId,
        valorCodigo,
        canal,
      });

      if (res.seguimiento) {
        return {
          texto: `✅ ${res.seguimiento.enunciado}`,
          botones: res.seguimiento.opciones.map((op) =>
            botonComando(
              COMANDO_RESPONDER_ENCUESTA,
              op.etiqueta,
              `${compactarUuid(res.seguimiento!.id)}:${op.codigo}`,
            ),
          ),
        };
      }

      return { texto: '✅ ¡Gracias por tu respuesta! Nos ayuda mucho a mejorar la academia.' };
    } catch (error) {
      if (error instanceof ConflictException) {
        return { texto: 'Esta pregunta ya fue respondida o venció. ¡Gracias!' };
      }
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        return { texto: 'No encontramos esa pregunta en tu cuenta.' };
      }
      return { texto: 'No pude guardar tu respuesta. Intenta de nuevo en un momento.' };
    }
  }

  /**
   * Comando interno de 3 toques para encuesta de salida en mensajería
   * (`cmd:sal:<id32>:<paso 1|2|3>:<valor>`).
   */
  async manejarComandoSalidaBot(
    argumento: string | undefined,
    usuarioId: string | undefined,
  ): Promise<RespuestaBot> {
    if (!usuarioId || !argumento) return { texto: 'No pude identificar esa encuesta.' };

    const [idCompacto, paso, valor] = argumento.split(':');
    const encuestaId = idCompacto ? expandirUuid(idCompacto) : null;
    if (!encuestaId || !paso || !valor) return { texto: 'Opción no reconocida.' };

    const [enc] = await this.db.db
      .select()
      .from(encuestasSalida)
      .where(eq(encuestasSalida.id, encuestaId))
      .limit(1);

    if (!enc) return { texto: 'No encontramos esa encuesta.' };

    const hijos = await this.autorizaciones.hijosDelUsuario(usuarioId);
    const hijo = hijos.find((h) => h.personaId === enc.personaId);
    if (!hijo) return { texto: 'Esta encuesta no pertenece a tu cuenta.' };
    if (enc.estado === 'respondida')
      return { texto: 'Ya registramos tu encuesta de salida. ¡Gracias!' };

    if (paso === '1') {
      if (!esMotivoSalidaValido(valor)) return { texto: 'Motivo inválido.' };
      await this.db.db
        .update(encuestasSalida)
        .set({ motivoPrincipal: valor })
        .where(eq(encuestasSalida.id, enc.id));

      return {
        texto: `2/3 · ¿Qué tanto disfrutó ${nombreCortoDe(hijo.nombre)} su tiempo en la academia?`,
        botones: DISFRUTE_SALIDA.map((d) =>
          botonComando(
            COMANDO_RESPONDER_SALIDA,
            d.etiqueta,
            `${compactarUuid(enc.id)}:2:${d.codigo}`,
          ),
        ),
      };
    }

    if (paso === '2') {
      if (!esDisfruteSalidaValido(valor)) return { texto: 'Opción inválida.' };
      await this.db.db
        .update(encuestasSalida)
        .set({ disfrute: valor })
        .where(eq(encuestasSalida.id, enc.id));

      return {
        texto: '3/3 · ¿Volverían más adelante?',
        botones: VOLVERIAN_SALIDA.map((v) =>
          botonComando(
            COMANDO_RESPONDER_SALIDA,
            v.etiqueta,
            `${compactarUuid(enc.id)}:3:${v.codigo}`,
          ),
        ),
      };
    }

    if (paso === '3') {
      if (!esVolverianSalidaValido(valor)) return { texto: 'Opción inválida.' };
      await this.db.db
        .update(encuestasSalida)
        .set({ volverian: valor, estado: 'respondida', respondidaEn: new Date() })
        .where(eq(encuestasSalida.id, enc.id));

      return {
        texto: '💙 ¡Muchas gracias por compartir tu opinión! Siempre tendrán las puertas abiertas.',
      };
    }

    return { texto: 'Paso no reconocido.' };
  }

  /** Comando interno de autorización Ley 1581 en 1 toque (`cmd:aut:<personaId32>:<1|0>`). */
  async manejarComandoAutorizacionBot(
    argumento: string | undefined,
    usuarioId: string | undefined,
    canal: Canal,
  ): Promise<RespuestaBot> {
    if (!usuarioId || !argumento) return { texto: 'No pude procesar tu autorización.' };

    const [idCompacto, decision] = argumento.split(':');
    const personaId = idCompacto ? expandirUuid(idCompacto) : null;
    if (!personaId || (decision !== '1' && decision !== '0')) {
      return { texto: 'Opción inválida.' };
    }

    try {
      await this.autorizaciones.actualizarParaUsuario({
        usuarioId,
        personaId,
        autorizado: decision === '1',
        canal,
      });

      return decision === '1'
        ? {
            texto:
              '✅ Autorización registrada (Ley 1581). Puedes cambiarla cuando quieras desde tu panel de padres.',
          }
        : {
            texto:
              'Entendido: no te enviaremos preguntas cortas ni encuestas. Puedes activarlo cuando quieras desde el panel.',
          };
    } catch {
      return { texto: 'No encontramos ese hijo vinculado a tu cuenta.' };
    }
  }

  /**
   * Registro silencioso de apertura de ficha, pagos o PDF por parte de la
   * familia (señal leve de vínculo digital). Nunca lanza excepción al caller.
   */
  async registrarActividadFamilia(entrada: {
    academiaId: string;
    usuarioId: string;
    personaId?: string | null;
    tipo: TipoActividadFamilia;
  }): Promise<void> {
    try {
      await this.db.db.insert(actividadFamilia).values({
        academiaId: entrada.academiaId,
        usuarioId: entrada.usuarioId,
        personaId: entrada.personaId ?? null,
        tipo: entrada.tipo,
      });
    } catch (error) {
      this.logger.debug(
        `No se pudo registrar actividad familiar (${entrada.tipo}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async expirarVencidas(ahora: Date): Promise<void> {
    await this.db.db
      .update(preguntasFamilia)
      .set({ estado: 'expirada' })
      .where(
        and(
          or(eq(preguntasFamilia.estado, 'pendiente'), eq(preguntasFamilia.estado, 'enviada')),
          lt(preguntasFamilia.expiraEn, ahora),
        ),
      );
  }

  private async programarDiariasDeAcademia(
    academiaId: string,
    academiaNombre: string,
    hoy: string,
    ahora: Date,
  ): Promise<number> {
    const config = await this.retencion.obtenerConfiguracion(academiaId);
    if (!config.activo) return 0;

    const activos = await this.db.db
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        desde: personasPeriodosActivos.desde,
      })
      .from(personas)
      .innerJoin(
        personasPeriodosActivos,
        and(
          eq(personasPeriodosActivos.personaId, personas.id),
          isNull(personasPeriodosActivos.hasta),
        ),
      )
      .where(
        and(
          eq(personas.academiaId, academiaId),
          eq(personas.estado, 'activo'),
          isNull(personas.inactivacionProgramadaPara),
          lte(personasPeriodosActivos.desde, hoy),
        ),
      );

    // Conservar solo el período abierto/más reciente por niño.
    const porPersona = new Map<string, { personaId: string; nombre: string; desde: string }>();
    for (const a of activos) {
      const prev = porPersona.get(a.personaId);
      if (!prev || a.desde > prev.desde) porPersona.set(a.personaId, a);
    }

    const lista = [...porPersona.values()];
    if (lista.length === 0) return 0;

    const autorizadas = await this.autorizaciones.personasAutorizadas(
      academiaId,
      lista.map((p) => p.personaId),
    );
    if (autorizadas.size === 0) return 0;

    let programadas = 0;

    for (const p of lista) {
      if (!autorizadas.has(p.personaId)) continue;
      const dias = diasEntreIso(p.desde, hoy);

      // Primer mes: ventana de 30–37 días desde el ingreso.
      if (dias >= 30 && dias <= 37) {
        const ok = await this.intentarProgramarPregunta({
          academiaId,
          academiaNombre,
          personaId: p.personaId,
          ninoNombre: p.nombre,
          tipo: 'primer_mes',
          ahora,
        });
        if (ok) programadas += 1;
        continue;
      }

      // NPS trimestral: a partir de los 90 días (el enfriamiento de 60d + chequeo de 90d evita repetir).
      if (dias >= 90) {
        const hace90 = new Date(ahora.getTime() - 90 * 86_400_000);
        const [npsReciente] = await this.db.db
          .select({ id: preguntasFamilia.id })
          .from(preguntasFamilia)
          .where(
            and(
              eq(preguntasFamilia.academiaId, academiaId),
              eq(preguntasFamilia.personaId, p.personaId),
              eq(preguntasFamilia.tipo, 'nps_trimestral'),
              gte(preguntasFamilia.creadoEn, hace90),
            ),
          )
          .limit(1);

        if (!npsReciente) {
          const ok = await this.intentarProgramarPregunta({
            academiaId,
            academiaNombre,
            personaId: p.personaId,
            ninoNombre: p.nombre,
            tipo: 'nps_trimestral',
            ahora,
          });
          if (ok) programadas += 1;
        }
      }
    }

    return programadas;
  }

  private async intentarProgramarPregunta(entrada: {
    academiaId: string;
    academiaNombre: string;
    personaId: string;
    ninoNombre: string;
    tipo: TipoPreguntaFamilia;
    referenciaId?: string;
    ahora: Date;
  }): Promise<boolean> {
    const [config, destino, semaforos] = await Promise.all([
      this.retencion.obtenerConfiguracion(entrada.academiaId),
      this.destinoAcudienteDePersona(entrada.personaId),
      this.db.db
        .select({
          claveFamilia: semaforoFamilia.claveFamilia,
          personaIds: semaforoFamilia.personaIds,
        })
        .from(semaforoFamilia)
        .where(eq(semaforoFamilia.academiaId, entrada.academiaId)),
    ]);
    const claveDesdeSemaforo = semaforos.find((s) =>
      s.personaIds.includes(entrada.personaId),
    )?.claveFamilia;
    const claveFamilia =
      claveDesdeSemaforo ?? (destino ? `usr:${destino.usuarioId}` : `per:${entrada.personaId}`);
    const desdeHistorial = new Date(
      entrada.ahora.getTime() - VENTANA_HISTORIAL_PREGUNTAS_DIAS * 86_400_000,
    );

    const historial = await this.db.db
      .select({
        personaId: preguntasFamilia.personaId,
        tipo: preguntasFamilia.tipo,
        canal: preguntasFamilia.canal,
        estado: preguntasFamilia.estado,
        creadoEn: preguntasFamilia.creadoEn,
      })
      .from(preguntasFamilia)
      .where(
        and(
          eq(preguntasFamilia.academiaId, entrada.academiaId),
          eq(preguntasFamilia.claveFamilia, claveFamilia),
          gte(preguntasFamilia.creadoEn, desdeHistorial),
        ),
      );

    // Decidir canal: intentar mensajería si hay destino; si alcanza el tope mensual, caer a `panel` (sin costo).
    let canalElegido: CanalInteraccionFamilia = destino ? destino.canal : 'panel';
    const checkCanal = evaluarElegibilidadPregunta({
      autorizadoLey1581: true,
      retencionActiva: config.activo,
      vozNinoActiva: config.vozNinoActiva,
      maxPreguntasMes: config.maxPreguntasMes,
      tipo: entrada.tipo,
      personaId: entrada.personaId,
      canal: canalElegido,
      historialFamilia: historial,
      ahora: entrada.ahora,
    });

    if (!checkCanal.elegible) {
      if (checkCanal.motivo === 'tope_mensual_mensajeria' && canalElegido !== 'panel') {
        const checkPanel = evaluarElegibilidadPregunta({
          autorizadoLey1581: true,
          retencionActiva: config.activo,
          vozNinoActiva: config.vozNinoActiva,
          maxPreguntasMes: config.maxPreguntasMes,
          tipo: entrada.tipo,
          personaId: entrada.personaId,
          canal: 'panel',
          historialFamilia: historial,
          ahora: entrada.ahora,
        });
        if (!checkPanel.elegible) return false;
        canalElegido = 'panel';
      } else {
        return false;
      }
    }

    const expiraEn = new Date(entrada.ahora.getTime() + DIAS_EXPIRACION_PREGUNTA * 86_400_000);
    const [creada] = await this.db.db
      .insert(preguntasFamilia)
      .values({
        academiaId: entrada.academiaId,
        personaId: entrada.personaId,
        acudienteUsuarioId: destino?.usuarioId ?? null,
        claveFamilia,
        tipo: entrada.tipo,
        referenciaId: entrada.referenciaId ?? null,
        canal: canalElegido,
        estado: 'pendiente',
        expiraEn,
      })
      .onConflictDoNothing()
      .returning({ id: preguntasFamilia.id });

    if (!creada) return false;

    if (canalElegido !== 'panel' && destino) {
      const enunciado = textoPreguntaFamilia(entrada.tipo, nombreCortoDe(entrada.ninoNombre));
      const botones: Boton[] = OPCIONES_PREGUNTA[entrada.tipo].map((op) =>
        botonComando(
          COMANDO_RESPONDER_ENCUESTA,
          op.etiqueta,
          `${compactarUuid(creada.id)}:${op.codigo}`,
        ),
      );
      const enviado = await this.enviarMensajeCanal(canalElegido, destino.chatId, {
        texto: `⚽ ${entrada.academiaNombre}\n\n${enunciado}`,
        botones,
      });

      if (enviado) {
        await this.db.db
          .update(preguntasFamilia)
          .set({ estado: 'enviada', enviadaEn: entrada.ahora })
          .where(eq(preguntasFamilia.id, creada.id));
      } else {
        // Si no se pudo entregar por mensajería, queda disponible sin costo en el panel de padres.
        await this.db.db
          .update(preguntasFamilia)
          .set({ canal: 'panel' })
          .where(eq(preguntasFamilia.id, creada.id));
      }
    }

    return true;
  }

  private async destinoAcudienteDePersona(
    personaId: string,
  ): Promise<{ usuarioId: string; canal: Canal; chatId: string } | null> {
    const [porJugador, porContacto] = await Promise.all([
      this.db.db
        .select({
          usuarioId: usuariosJugadores.usuarioId,
          canal: identidadesUsuario.canal,
          chatId: identidadesUsuario.canalUserId,
        })
        .from(jugadores)
        .innerJoin(usuariosJugadores, eq(usuariosJugadores.jugadorId, jugadores.id))
        .innerJoin(
          identidadesUsuario,
          eq(identidadesUsuario.usuarioId, usuariosJugadores.usuarioId),
        )
        .where(eq(jugadores.personaId, personaId))
        .orderBy(asc(usuariosJugadores.usuarioId)),
      this.db.db
        .select({
          usuarioId: identidadesUsuario.usuarioId,
          canal: identidadesUsuario.canal,
          chatId: identidadesUsuario.canalUserId,
        })
        .from(acudientesContacto)
        .innerJoin(
          identidadesUsuario,
          eq(identidadesUsuario.usuarioId, acudientesContacto.usuarioId),
        )
        .where(
          and(eq(acudientesContacto.personaId, personaId), isNotNull(acudientesContacto.usuarioId)),
        )
        .orderBy(asc(identidadesUsuario.usuarioId)),
    ]);

    // Por WhatsApp todavía no salen mensajes: quien solo entra por ahí la ve en el panel.
    const combinados = [...porJugador, ...porContacto]
      .filter((d) => d.canal === 'telegram')
      .sort((a, b) => a.usuarioId.localeCompare(b.usuarioId));
    return combinados[0] ?? null;
  }

  private async enviarMensajeCanal(
    canal: Canal,
    chatId: string,
    respuesta: RespuestaBot,
  ): Promise<boolean> {
    try {
      const registro = this.moduleRef.get(ChannelRegistry, { strict: false });
      if (!registro) return false;
      await registro.obtener(canal).enviar({ canal, chatId }, respuesta);
      return true;
    } catch (error) {
      this.logger.warn(
        `No se pudo enviar encuesta por ${canal} a ${chatId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}

function diasEntreIso(desde: string, hasta: string): number {
  const a = new Date(`${desde}T12:00:00Z`).getTime();
  const b = new Date(`${hasta}T12:00:00Z`).getTime();
  return Math.max(0, Math.floor((b - a) / 86_400_000));
}
