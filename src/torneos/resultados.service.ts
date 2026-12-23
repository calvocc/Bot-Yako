import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { TypedConfigService } from '../config/config.service';
import type { EventoPartidoCerrado } from '../core/eventos-dominio/eventos-dominio.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  eventos,
  jugadores,
  partidos,
  personas,
  torneoCategorias,
  torneoFases,
  torneoGrupos,
  torneoGruposEquipos,
  torneoInscripciones,
  torneoPartidos,
  torneoPlanillas,
  torneoSedesCanchas,
  torneos,
  usuarios,
  usuariosTorneos,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { MembresiasService } from '../identidad/membresias.service';
import { textos } from '../textos/torneos';
import { etapaDeTorneo } from './calendario';
import { formatoSchema } from './formato';
import { enlacePublicoTorneo } from './publico';
import {
  calcularFiguras,
  calcularGoleadores,
  calcularTabla,
  calcularVallaMenosVencida,
  combinarEventosOficiales,
  compararPlanillas,
  eventosPlanillaSchema,
  nombreCortoMenor,
  TIPOS_EVENTO_TORNEO,
  type EventoPlanillaTorneo,
  type TipoEventoTorneo,
} from './resultados';
import { LlavesService } from './llaves.service';
import { TorneosService } from './torneos.service';

const HORAS_RECLAMO = 48;
const MS_RECLAMO = HORAS_RECLAMO * 3_600_000;
const TIPOS_VALIDOS = new Set<string>(TIPOS_EVENTO_TORNEO);
const hhmm = (h: string | null): string | null => (h ? h.slice(0, 5) : null);

export interface AprobarPartidoEntrada {
  fuente?: 'local' | 'visitante' | 'planillero';
  golesLocal?: number;
  golesVisitante?: number;
  penalesLocal?: number | null;
  penalesVisitante?: number | null;
  eventos?: unknown[];
}

export interface WalkoverEntrada {
  ganador: 'local' | 'visitante';
  golesGanador?: number;
  golesPerdedor?: number;
}

export interface PlanillaPlanilleroEntrada {
  golesLocal: number;
  golesVisitante: number;
  eventos?: unknown[];
}

/**
 * Entrega 4A-3 (`docs/plan-torneos-saas.md` §6, §12 y §13):
 * - escucha el cierre de partidos de equipos en Yako (`EventosDominio`) y llena `torneo_planillas`;
 * - permite al planillero cargar su planilla;
 * - gestiona la cola de aprobación lado a lado, la aprobación con `FOR UPDATE`, walkover y reclamos (48 h);
 * - calcula tabla de posiciones (con desempates configurables), goleadores, valla menos vencida y figura.
 */
@Injectable()
export class ResultadosService {
  private readonly logger = new Logger(ResultadosService.name);

  constructor(
    private readonly db: DbService,
    private readonly torneos: TorneosService,
    private readonly membresias: MembresiasService,
    private readonly llaves: LlavesService,
    @Optional() private readonly notificador?: NotificadorService,
    @Optional() private readonly config?: TypedConfigService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  // ---------- Escucha de cierre de partido (EventosDominio) ----------

  /**
   * Al cerrar un partido de un equipo en Yako (`PartidosService.cerrar`),
   * si pertenece a un torneo (`torneo_partido_id`), crea/actualiza su planilla
   * (`local` o `visitante`) y pasa el partido del torneo a `por_aprobar`.
   */
  async procesarPartidoCerrado(ev: EventoPartidoCerrado): Promise<void> {
    const [p] = await this.db.db
      .select()
      .from(partidos)
      .where(eq(partidos.id, ev.partidoId))
      .limit(1);
    if (!p?.torneoPartidoId) return;

    const torneoPartidoId = p.torneoPartidoId;

    await this.db.db.transaction(async (tx) => {
      const [tp] = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.id, torneoPartidoId))
        .for('update');
      if (!tp) return;
      if (tp.estado === 'confirmado' || tp.estado === 'walkover') return;

      const [estadoTorneo] = await tx
        .select({ estado: torneos.estado })
        .from(torneoFases)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
        .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
        .where(eq(torneoFases.id, tp.faseId))
        .limit(1);
      if (
        !estadoTorneo ||
        estadoTorneo.estado === 'cancelado' ||
        estadoTorneo.estado === 'finalizado'
      ) {
        return;
      }

      const ladoIds = [tp.localId, tp.visitanteId].filter((x): x is string => Boolean(x));
      if (ladoIds.length === 0) return;

      const lados = await tx
        .select({ id: torneoInscripciones.id, equipoId: torneoInscripciones.equipoId })
        .from(torneoInscripciones)
        .where(inArray(torneoInscripciones.id, ladoIds));

      const localEq = lados.find((l) => l.id === tp.localId)?.equipoId ?? null;
      const visitaEq = lados.find((l) => l.id === tp.visitanteId)?.equipoId ?? null;
      const fuente: 'local' | 'visitante' | null =
        localEq === p.equipoId ? 'local' : visitaEq === p.equipoId ? 'visitante' : null;
      if (!fuente) return;

      const evs = await tx
        .select({
          tipo: eventos.tipo,
          equipoOrigen: eventos.equipoOrigen,
          minuto: eventos.minutoCalculado,
          tiempo: eventos.tiempo,
          jugadorId: eventos.jugadorId,
          jugadorNombre: jugadores.nombre,
        })
        .from(eventos)
        .leftJoin(jugadores, eq(jugadores.id, eventos.jugadorId))
        .where(and(eq(eventos.partidoId, p.id), isNull(eventos.eliminadoEn)))
        .orderBy(asc(eventos.tiempo), asc(eventos.minutoCalculado), asc(eventos.creadoEn));

      const otroLado: 'local' | 'visitante' = fuente === 'local' ? 'visitante' : 'local';
      const eventosPlanilla: EventoPlanillaTorneo[] = evs
        .filter((e) => TIPOS_VALIDOS.has(e.tipo))
        .map((e) => ({
          lado: e.equipoOrigen === 'propio' ? fuente : otroLado,
          tipo: e.tipo as TipoEventoTorneo,
          minuto: e.minuto,
          tiempo: e.tiempo,
          jugadorId: e.equipoOrigen === 'propio' ? e.jugadorId : null,
          jugadorNombre:
            e.equipoOrigen === 'propio' && e.jugadorNombre
              ? nombreCortoMenor(e.jugadorNombre)
              : null,
        }));

      const propio = p.marcadorPropioConfirmado ?? p.marcadorPropio;
      const rival = p.marcadorRivalConfirmado ?? p.marcadorRival;
      const golesLocal = fuente === 'local' ? propio : rival;
      const golesVisitante = fuente === 'local' ? rival : propio;

      await tx
        .insert(torneoPlanillas)
        .values({
          torneoPartidoId,
          fuente,
          partidoId: p.id,
          golesLocal,
          golesVisitante,
          eventos: eventosPlanilla,
          cerradaEn: p.cerradoEn ?? new Date(),
          creadoPor: p.cerradoPor,
        })
        .onConflictDoUpdate({
          target: [torneoPlanillas.torneoPartidoId, torneoPlanillas.fuente],
          set: {
            partidoId: p.id,
            golesLocal,
            golesVisitante,
            eventos: eventosPlanilla,
            cerradaEn: p.cerradoEn ?? new Date(),
            creadoPor: p.cerradoPor,
          },
        });

      if (tp.estado === 'programado' || tp.estado === 'pendiente_equipos') {
        await tx
          .update(torneoPartidos)
          .set({ estado: 'por_aprobar' })
          .where(eq(torneoPartidos.id, torneoPartidoId));
      }
    });
  }

  // ---------- Planilla del planillero ----------

  async cargarPlanilla(usuarioId: string, partidoId: string, entrada: PlanillaPlanilleroEntrada) {
    const contexto = await this.contextoPartido(this.db.db, partidoId);
    const { rol } = await this.torneos.exigir(usuarioId, contexto.torneoId, 'planillero', true);
    const eventosValidados = this.parsearEventos(entrada.eventos ?? []);

    if (rol === 'planillero') {
      const [asignacion] = await this.db.db
        .select({ canchaIds: usuariosTorneos.canchaIds })
        .from(usuariosTorneos)
        .where(
          and(
            eq(usuariosTorneos.usuarioId, usuarioId),
            eq(usuariosTorneos.torneoId, contexto.torneoId),
          ),
        )
        .limit(1);
      if (
        asignacion &&
        asignacion.canchaIds.length > 0 &&
        (!contexto.canchaId || !asignacion.canchaIds.includes(contexto.canchaId))
      ) {
        throw new ForbiddenException('Ese partido no está en tus canchas asignadas');
      }
    }

    return this.db.db.transaction(async (tx) => {
      const [tp] = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.id, partidoId))
        .for('update');
      if (!tp) throw new NotFoundException('Partido no encontrado');
      if (!tp.localId || !tp.visitanteId) {
        throw new ConflictException('Ese partido todavía no tiene los dos equipos definidos');
      }
      if (tp.estado === 'confirmado' || tp.estado === 'walkover') {
        throw new ConflictException('Ese partido ya tiene resultado oficial aprobado');
      }

      const [fila] = await tx
        .insert(torneoPlanillas)
        .values({
          torneoPartidoId: partidoId,
          fuente: 'planillero',
          golesLocal: entrada.golesLocal,
          golesVisitante: entrada.golesVisitante,
          eventos: eventosValidados,
          cerradaEn: new Date(),
          creadoPor: usuarioId,
        })
        .onConflictDoUpdate({
          target: [torneoPlanillas.torneoPartidoId, torneoPlanillas.fuente],
          set: {
            golesLocal: entrada.golesLocal,
            golesVisitante: entrada.golesVisitante,
            eventos: eventosValidados,
            cerradaEn: new Date(),
            creadoPor: usuarioId,
          },
        })
        .returning();

      if (tp.estado === 'programado' || tp.estado === 'pendiente_equipos') {
        await tx
          .update(torneoPartidos)
          .set({ estado: 'por_aprobar' })
          .where(eq(torneoPartidos.id, partidoId));
      }

      return {
        id: fila.id,
        torneoPartidoId: fila.torneoPartidoId,
        fuente: fila.fuente,
        golesLocal: fila.golesLocal,
        golesVisitante: fila.golesVisitante,
        eventos: eventosValidados,
        cerradaEn: fila.cerradaEn,
      };
    });
  }

  // ---------- Cola de aprobación ----------

  async porAprobar(usuarioId: string, torneoId: string, categoriaId?: string) {
    const { torneo } = await this.torneos.exigir(usuarioId, torneoId, 'staff');
    const items = await this.cargarColaDeTorneo(this.db.db, torneoId, categoriaId);
    return {
      torneo: { id: torneo.id, nombre: torneo.nombre },
      porAprobar: items.filter((i) => i.estado === 'por_aprobar').length,
      enReclamo: items.filter((i) => i.estado === 'en_reclamo').length,
      partidos: items,
    };
  }

  /** Para `/torneoaprobar` en el bot: torneos del usuario (organizador o staff) con pendientes. */
  async pendientesDeUsuario(usuarioId: string) {
    const lista = await this.torneos.listar(usuarioId);
    const administrables = lista.filter((t) => t.rol === 'organizador' || t.rol === 'staff');
    const colas = await Promise.all(
      administrables.map(async (t) => ({
        torneoId: t.id,
        torneoNombre: t.nombre,
        partidos: await this.cargarColaDeTorneo(this.db.db, t.id),
      })),
    );
    return colas.filter((c) => c.partidos.length > 0);
  }

  private async cargarColaDeTorneo(tx: EjecutorDb, torneoId: string, categoriaId?: string) {
    const filas = await tx
      .select({
        p: torneoPartidos,
        faseTipo: torneoFases.tipo,
        copaNombre: torneoFases.copaNombre,
        categoriaId: torneoCategorias.id,
        categoria: torneoCategorias.nombre,
        grupo: torneoGrupos.nombre,
        cancha: torneoSedesCanchas,
      })
      .from(torneoPartidos)
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
      .leftJoin(torneoGrupos, eq(torneoGrupos.id, torneoPartidos.grupoId))
      .leftJoin(torneoSedesCanchas, eq(torneoSedesCanchas.id, torneoPartidos.canchaId))
      .where(
        and(
          eq(torneoCategorias.torneoId, torneoId),
          inArray(torneoPartidos.estado, ['por_aprobar', 'en_reclamo']),
          categoriaId ? eq(torneoCategorias.id, categoriaId) : undefined,
        ),
      )
      .orderBy(asc(torneoPartidos.fecha), asc(torneoPartidos.hora), asc(torneoPartidos.numero));

    if (filas.length === 0) return [];

    const partidoIds = filas.map((f) => f.p.id);
    const faseIds = [...new Set(filas.map((f) => f.p.faseId))];
    const inscIds = [
      ...new Set(
        filas.flatMap((f) =>
          [f.p.localId, f.p.visitanteId, f.p.reclamoInscripcionId].filter((x): x is string => !!x),
        ),
      ),
    ];

    const [inscripciones, planillas, rondasPorFase] = await Promise.all([
      inscIds.length
        ? tx
            .select({ id: torneoInscripciones.id, nombre: torneoInscripciones.nombreEquipo })
            .from(torneoInscripciones)
            .where(inArray(torneoInscripciones.id, inscIds))
        : [],
      tx
        .select({
          pl: torneoPlanillas,
          autor: usuarios.nombre,
        })
        .from(torneoPlanillas)
        .leftJoin(usuarios, eq(usuarios.id, torneoPlanillas.creadoPor))
        .where(inArray(torneoPlanillas.torneoPartidoId, partidoIds)),
      tx
        .select({
          faseId: torneoPartidos.faseId,
          maxRonda: sql<number>`max(${torneoPartidos.ronda})`,
        })
        .from(torneoPartidos)
        .where(inArray(torneoPartidos.faseId, faseIds))
        .groupBy(torneoPartidos.faseId),
    ]);

    const rondasDeFase = new Map(rondasPorFase.map((r) => [r.faseId, Number(r.maxRonda)]));

    const nombreEquipo = new Map(inscripciones.map((i) => [i.id, i.nombre]));
    const planillasPorPartido = new Map<
      string,
      {
        id: string;
        fuente: 'local' | 'visitante' | 'planillero';
        golesLocal: number | null;
        golesVisitante: number | null;
        eventos: EventoPlanillaTorneo[];
        autor: string | null;
        cerradaEn: Date | null;
      }[]
    >();

    for (const { pl, autor } of planillas) {
      const lista = planillasPorPartido.get(pl.torneoPartidoId) ?? [];
      lista.push({
        id: pl.id,
        fuente: pl.fuente,
        golesLocal: pl.golesLocal,
        golesVisitante: pl.golesVisitante,
        eventos: eventosPlanillaSchema.catch([]).parse(pl.eventos),
        autor,
        cerradaEn: pl.cerradaEn,
      });
      planillasPorPartido.set(pl.torneoPartidoId, lista);
    }

    const ordenFuente = { local: 0, visitante: 1, planillero: 2 } as const;

    return filas.map((f) => {
      const pls = (planillasPorPartido.get(f.p.id) ?? []).sort(
        (a, b) => ordenFuente[a.fuente] - ordenFuente[b.fuente],
      );
      return {
        id: f.p.id,
        categoria: { id: f.categoriaId, nombre: f.categoria },
        etapa: etapaDeTorneo({
          tipo: f.faseTipo,
          copaNombre: f.copaNombre,
          grupo: f.grupo,
          ronda: f.p.ronda,
          rondas: rondasDeFase.get(f.p.faseId) ?? f.p.ronda,
          tercerPuesto: f.p.etiquetaLocal === 'Perdedor semi 1',
          vuelta: f.p.vuelta,
          idaVuelta: f.p.vuelta,
        }),
        fecha: f.p.fecha,
        hora: hhmm(f.p.hora),
        cancha: f.cancha ? { id: f.cancha.id, sede: f.cancha.sede, cancha: f.cancha.cancha } : null,
        local: {
          id: f.p.localId,
          nombre: (f.p.localId && nombreEquipo.get(f.p.localId)) || f.p.etiquetaLocal || 'Local',
        },
        visitante: {
          id: f.p.visitanteId,
          nombre:
            (f.p.visitanteId && nombreEquipo.get(f.p.visitanteId)) ||
            f.p.etiquetaVisitante ||
            'Visitante',
        },
        estado: f.p.estado,
        marcadorOficial:
          f.p.golesLocal !== null && f.p.golesVisitante !== null
            ? {
                golesLocal: f.p.golesLocal,
                golesVisitante: f.p.golesVisitante,
                penalesLocal: f.p.penalesLocal,
                penalesVisitante: f.p.penalesVisitante,
              }
            : null,
        reclamo: f.p.reclamoMotivo
          ? {
              motivo: f.p.reclamoMotivo,
              equipo:
                (f.p.reclamoInscripcionId && nombreEquipo.get(f.p.reclamoInscripcionId)) || null,
              en: f.p.reclamoEn,
            }
          : null,
        planillas: pls,
        comparacion: compararPlanillas(pls),
      };
    });
  }

  // ---------- Aprobar y Walkover ----------

  /**
   * Aprueba el resultado oficial de un partido (una planilla o marcador corregido).
   * Toma `FOR UPDATE` sobre `torneo_partidos`: dos aprobaciones simultáneas nunca
   * se pisan (la segunda recibe `409`).
   */
  async aprobar(usuarioId: string, partidoId: string, entrada: AprobarPartidoEntrada) {
    const contexto = await this.contextoPartido(this.db.db, partidoId);
    await this.torneos.exigir(usuarioId, contexto.torneoId, 'staff', true);

    const tieneMarcadorManual =
      entrada.golesLocal !== undefined ||
      entrada.golesVisitante !== undefined ||
      entrada.eventos !== undefined;
    if (entrada.fuente && tieneMarcadorManual) {
      throw new BadRequestException(
        'Envía la planilla a aprobar (fuente) o el marcador/eventos corregidos, no ambos a la vez',
      );
    }
    if (
      !entrada.fuente &&
      (entrada.golesLocal === undefined || entrada.golesVisitante === undefined)
    ) {
      throw new BadRequestException(
        'Indica la planilla a aprobar (fuente) o el marcador oficial (golesLocal y golesVisitante)',
      );
    }

    const tienePenalLocal = entrada.penalesLocal !== undefined && entrada.penalesLocal !== null;
    const tienePenalVisitante =
      entrada.penalesVisitante !== undefined && entrada.penalesVisitante !== null;
    if (tienePenalLocal !== tienePenalVisitante) {
      throw new BadRequestException('Indica los penales de ambos equipos');
    }
    if (tienePenalLocal && entrada.penalesLocal === entrada.penalesVisitante) {
      throw new BadRequestException('La tanda de penales debe tener un ganador');
    }

    const eventosManual =
      !entrada.fuente && entrada.eventos !== undefined
        ? this.parsearEventos(entrada.eventos)
        : null;

    const resultado = await this.db.db.transaction(async (tx) => {
      const [tp] = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.id, partidoId))
        .for('update');
      if (!tp) throw new NotFoundException('Partido no encontrado');
      if (!tp.localId || !tp.visitanteId) {
        throw new ConflictException('Ese partido todavía no tiene los dos equipos definidos');
      }
      if (tp.estado === 'confirmado' || tp.estado === 'walkover') {
        throw new ConflictException('Ese partido ya tiene resultado oficial aprobado');
      }

      let golesLocal: number;
      let golesVisitante: number;
      let fuenteOficial: 'local' | 'visitante' | 'planillero' | null = null;
      let eventosOficiales: EventoPlanillaTorneo[];

      if (entrada.fuente) {
        const filasPlanillas = await tx
          .select()
          .from(torneoPlanillas)
          .where(eq(torneoPlanillas.torneoPartidoId, partidoId));
        const pl = filasPlanillas.find((f) => f.fuente === entrada.fuente);
        if (!pl || pl.golesLocal === null || pl.golesVisitante === null) {
          throw new BadRequestException(`No hay planilla de ${entrada.fuente} para aprobar`);
        }
        golesLocal = pl.golesLocal;
        golesVisitante = pl.golesVisitante;
        fuenteOficial = entrada.fuente;
        const comparables = filasPlanillas.map((f) => ({
          fuente: f.fuente,
          golesLocal: f.golesLocal,
          golesVisitante: f.golesVisitante,
          eventos: eventosPlanillaSchema.catch([]).parse(f.eventos),
        }));
        const elegida = comparables.find((c) => c.fuente === entrada.fuente)!;
        eventosOficiales = combinarEventosOficiales(elegida, comparables);
      } else {
        golesLocal = entrada.golesLocal as number;
        golesVisitante = entrada.golesVisitante as number;
        eventosOficiales = eventosManual ?? [];
      }

      await this.llaves.validarPenalesEnTx(tx, tp, golesLocal, golesVisitante, tienePenalLocal);

      const [actualizado] = await tx
        .update(torneoPartidos)
        .set({
          estado: 'confirmado',
          golesLocal,
          golesVisitante,
          penalesLocal: entrada.penalesLocal ?? null,
          penalesVisitante: entrada.penalesVisitante ?? null,
          fuenteOficial,
          eventosOficiales,
          reclamoMotivo: null,
          reclamoPor: null,
          reclamoInscripcionId: null,
          reclamoEn: null,
          aprobadoPor: usuarioId,
          aprobadoEn: new Date(),
        })
        .where(eq(torneoPartidos.id, partidoId))
        .returning();

      await tx
        .update(torneoFases)
        .set({ estado: 'en_curso' })
        .where(and(eq(torneoFases.id, tp.faseId), eq(torneoFases.estado, 'publicada')));

      const avance = await this.llaves.avanzarTrasResultadoEnTx(tx, partidoId, usuarioId);

      return {
        respuesta: {
          id: actualizado.id,
          estado: actualizado.estado,
          golesLocal: actualizado.golesLocal,
          golesVisitante: actualizado.golesVisitante,
          penalesLocal: actualizado.penalesLocal,
          penalesVisitante: actualizado.penalesVisitante,
          fuenteOficial: actualizado.fuenteOficial,
          aprobadoPor: actualizado.aprobadoPor,
          aprobadoEn: actualizado.aprobadoEn,
          avance,
        },
        localId: tp.localId,
        visitanteId: tp.visitanteId,
      };
    });

    const penalesTxt =
      resultado.respuesta.penalesLocal !== null && resultado.respuesta.penalesVisitante !== null
        ? `${resultado.respuesta.penalesLocal}–${resultado.respuesta.penalesVisitante}`
        : null;
    await this.avisarResultadoAprobado(
      usuarioId,
      partidoId,
      contexto.torneoId,
      resultado.localId,
      resultado.visitanteId,
      resultado.respuesta.golesLocal as number,
      resultado.respuesta.golesVisitante as number,
      false,
      penalesTxt,
    );

    return resultado.respuesta;
  }

  /**
   * Declara walkover usando el marcador del formato (3–0 por defecto, editable).
   * Cuenta para la tabla, pero `eventosOficiales` queda vacío y nunca entra a
   * goleadores, valla menos vencida ni figura.
   */
  async walkover(usuarioId: string, partidoId: string, entrada: WalkoverEntrada) {
    const contexto = await this.contextoPartido(this.db.db, partidoId);
    await this.torneos.exigir(usuarioId, contexto.torneoId, 'staff', true);

    const formato = formatoSchema.parse(contexto.faseConfig);
    const golesGanador = entrada.golesGanador ?? formato.walkover.ganador;
    const golesPerdedor = entrada.golesPerdedor ?? formato.walkover.perdedor;
    if (golesGanador <= golesPerdedor) {
      throw new BadRequestException('El ganador del walkover debe tener más goles que el perdedor');
    }

    const golesLocal = entrada.ganador === 'local' ? golesGanador : golesPerdedor;
    const golesVisitante = entrada.ganador === 'visitante' ? golesGanador : golesPerdedor;

    const resultado = await this.db.db.transaction(async (tx) => {
      const [tp] = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.id, partidoId))
        .for('update');
      if (!tp) throw new NotFoundException('Partido no encontrado');
      if (!tp.localId || !tp.visitanteId) {
        throw new ConflictException('Ese partido todavía no tiene los dos equipos definidos');
      }
      if (tp.estado === 'confirmado' || tp.estado === 'walkover') {
        throw new ConflictException('Ese partido ya tiene resultado oficial aprobado');
      }

      const [actualizado] = await tx
        .update(torneoPartidos)
        .set({
          estado: 'walkover',
          golesLocal,
          golesVisitante,
          penalesLocal: null,
          penalesVisitante: null,
          fuenteOficial: null,
          eventosOficiales: [],
          reclamoMotivo: null,
          reclamoPor: null,
          reclamoInscripcionId: null,
          reclamoEn: null,
          aprobadoPor: usuarioId,
          aprobadoEn: new Date(),
        })
        .where(eq(torneoPartidos.id, partidoId))
        .returning();

      await tx
        .update(torneoFases)
        .set({ estado: 'en_curso' })
        .where(and(eq(torneoFases.id, tp.faseId), eq(torneoFases.estado, 'publicada')));

      const avance = await this.llaves.avanzarTrasResultadoEnTx(tx, partidoId, usuarioId);

      return {
        respuesta: {
          id: actualizado.id,
          estado: actualizado.estado,
          golesLocal: actualizado.golesLocal,
          golesVisitante: actualizado.golesVisitante,
          aprobadoPor: actualizado.aprobadoPor,
          aprobadoEn: actualizado.aprobadoEn,
          avance,
        },
        localId: tp.localId,
        visitanteId: tp.visitanteId,
      };
    });

    await this.avisarResultadoAprobado(
      usuarioId,
      partidoId,
      contexto.torneoId,
      resultado.localId,
      resultado.visitanteId,
      resultado.respuesta.golesLocal as number,
      resultado.respuesta.golesVisitante as number,
      true,
      null,
    );

    return resultado.respuesta;
  }

  // ---------- Reclamos ----------

  /**
   * Una academia participante reclama un resultado aprobado dentro de las 48h.
   * El partido vuelve a la cola (`en_reclamo`) para que el staff decida.
   */
  async reclamar(usuarioId: string, partidoId: string, motivo: string) {
    const limpio = motivo.trim();
    if (!limpio) throw new BadRequestException('Explica el motivo del reclamo');

    const contexto = await this.contextoPartido(this.db.db, partidoId);
    const [torneo] = await this.db.db
      .select({ estado: torneos.estado })
      .from(torneos)
      .where(eq(torneos.id, contexto.torneoId))
      .limit(1);
    if (!torneo) throw new NotFoundException('Torneo no encontrado');
    if (torneo.estado === 'cancelado' || torneo.estado === 'finalizado') {
      throw new ConflictException('El torneo ya cerró: no se reciben reclamos');
    }

    const academiasAdmin = new Set(
      (await this.membresias.academiasQueAdministra(usuarioId)).map((a) => a.academiaId),
    );

    return this.db.db.transaction(async (tx) => {
      const [tp] = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.id, partidoId))
        .for('update');
      if (!tp) throw new NotFoundException('Partido no encontrado');

      const ladoIds = [tp.localId, tp.visitanteId].filter((x): x is string => Boolean(x));
      const lados = ladoIds.length
        ? await tx
            .select({ id: torneoInscripciones.id, academiaId: torneoInscripciones.academiaId })
            .from(torneoInscripciones)
            .where(inArray(torneoInscripciones.id, ladoIds))
        : [];
      const propia = lados.find((l) => l.academiaId && academiasAdmin.has(l.academiaId));
      if (!propia) {
        throw new ForbiddenException(
          'Solo un admin de las academias que jugaron este partido puede reclamarlo',
        );
      }

      if (tp.estado === 'en_reclamo') {
        throw new ConflictException('Ese partido ya tiene un reclamo abierto');
      }
      if (tp.estado !== 'confirmado' && tp.estado !== 'walkover') {
        throw new ConflictException('Solo se puede reclamar un resultado ya aprobado');
      }
      if (!tp.aprobadoEn || Date.now() - tp.aprobadoEn.getTime() > MS_RECLAMO) {
        throw new ConflictException(
          `El plazo para reclamar un resultado es de ${HORAS_RECLAMO} horas desde su aprobación`,
        );
      }

      await this.llaves.validarReclamoPermitidoEnTx(tx, tp);

      const [actualizado] = await tx
        .update(torneoPartidos)
        .set({
          estado: 'en_reclamo',
          reclamoMotivo: limpio,
          reclamoPor: usuarioId,
          reclamoInscripcionId: propia.id,
          reclamoEn: new Date(),
        })
        .where(eq(torneoPartidos.id, partidoId))
        .returning();

      return {
        id: actualizado.id,
        estado: actualizado.estado,
        reclamoMotivo: actualizado.reclamoMotivo,
        reclamoEn: actualizado.reclamoEn,
      };
    });
  }

  // ---------- Tabla, goleadores, valla menos vencida y figura ----------

  async tabla(usuarioId: string, torneoId: string, categoriaId?: string) {
    const torneo = await this.exigirAccesoConsulta(usuarioId, torneoId);
    return this.tablaDeTorneo(torneo, categoriaId);
  }

  /** Cálculo de tabla reutilizado por `tabla()` y por la página pública. */
  async tablaDeTorneo(torneo: { id: string; nombre: string }, categoriaId?: string) {
    const torneoId = torneo.id;
    const cats = await this.categoriasDe(torneoId, categoriaId);
    const catIds = cats.map((c) => c.id);
    if (catIds.length === 0) return { torneo, categorias: [] };

    const [fases, grupos, inscripciones] = await Promise.all([
      this.db.db
        .select()
        .from(torneoFases)
        .where(and(inArray(torneoFases.categoriaId, catIds), eq(torneoFases.tipo, 'grupos')))
        .orderBy(asc(torneoFases.orden)),
      this.db.db
        .select({
          grupo: torneoGrupos,
          categoriaId: torneoFases.categoriaId,
        })
        .from(torneoGrupos)
        .innerJoin(torneoFases, eq(torneoFases.id, torneoGrupos.faseId))
        .where(inArray(torneoFases.categoriaId, catIds))
        .orderBy(asc(torneoGrupos.orden)),
      this.db.db
        .select({
          id: torneoInscripciones.id,
          categoriaId: torneoInscripciones.categoriaId,
          nombre: torneoInscripciones.nombreEquipo,
        })
        .from(torneoInscripciones)
        .where(
          and(
            inArray(torneoInscripciones.categoriaId, catIds),
            eq(torneoInscripciones.estado, 'confirmada'),
          ),
        ),
    ]);

    const faseIds = fases.map((f) => f.id);
    const grupoIds = grupos.map((g) => g.grupo.id);
    const [miembros, partidosAprobados] = await Promise.all([
      grupoIds.length
        ? this.db.db
            .select()
            .from(torneoGruposEquipos)
            .where(inArray(torneoGruposEquipos.grupoId, grupoIds))
            .orderBy(asc(torneoGruposEquipos.orden))
        : [],
      faseIds.length
        ? this.db.db
            .select()
            .from(torneoPartidos)
            .where(
              and(
                inArray(torneoPartidos.faseId, faseIds),
                inArray(torneoPartidos.estado, ['confirmado', 'walkover']),
              ),
            )
        : [],
    ]);

    const nombrePorId = new Map(inscripciones.map((i) => [i.id, i.nombre]));

    return {
      torneo,
      categorias: cats.map((cat) => {
        const fase = fases.find((f) => f.categoriaId === cat.id);
        const formato = fase ? formatoSchema.parse(fase.config) : null;
        const gruposCat = grupos.filter((g) => g.categoriaId === cat.id);

        return {
          id: cat.id,
          nombre: cat.nombre,
          desempates: formato?.desempates ?? [],
          pasan: formato?.pasan ?? 0,
          grupos: gruposCat.map(({ grupo }) => {
            const equiposGrupo = miembros
              .filter((m) => m.grupoId === grupo.id)
              .map((m) => ({
                inscripcionId: m.inscripcionId,
                nombre: nombrePorId.get(m.inscripcionId) ?? 'Equipo',
                orden: m.orden,
              }));
            const partidosGrupo = partidosAprobados
              .filter(
                (p) =>
                  p.grupoId === grupo.id &&
                  p.localId &&
                  p.visitanteId &&
                  p.golesLocal !== null &&
                  p.golesVisitante !== null,
              )
              .map((p) => ({
                id: p.id,
                localId: p.localId as string,
                visitanteId: p.visitanteId as string,
                golesLocal: p.golesLocal as number,
                golesVisitante: p.golesVisitante as number,
                estado: p.estado as 'confirmado' | 'walkover',
                eventosOficiales: eventosPlanillaSchema.catch([]).parse(p.eventosOficiales),
              }));
            return {
              id: grupo.id,
              nombre: grupo.nombre,
              filas: formato ? calcularTabla(equiposGrupo, partidosGrupo, formato) : [],
            };
          }),
        };
      }),
    };
  }

  async goleadores(usuarioId: string, torneoId: string, categoriaId?: string) {
    const torneo = await this.exigirAccesoConsulta(usuarioId, torneoId);
    return this.goleadoresDeTorneo(torneo, categoriaId);
  }

  /** Cálculo de goleadores reutilizado por `goleadores()` y por la página pública. */
  async goleadoresDeTorneo(torneo: { id: string; nombre: string }, categoriaId?: string) {
    const { cats, partidosPorCat, nombresPorCat } = await this.datosEstadisticas(
      torneo.id,
      categoriaId,
    );

    return {
      torneo,
      categorias: cats.map((cat) => ({
        id: cat.id,
        nombre: cat.nombre,
        goleadores: calcularGoleadores(
          partidosPorCat.get(cat.id) ?? [],
          nombresPorCat.get(cat.id) ?? new Map(),
        ),
      })),
    };
  }

  async valla(usuarioId: string, torneoId: string, categoriaId?: string) {
    const torneo = await this.exigirAccesoConsulta(usuarioId, torneoId);
    return this.vallaDeTorneo(torneo, categoriaId);
  }

  /** Cálculo de valla menos vencida y figuras reutilizado por `valla()` y por la página pública. */
  async vallaDeTorneo(torneo: { id: string; nombre: string }, categoriaId?: string) {
    const { cats, partidosPorCat, nombresPorCat, arquerosPorCat } = await this.datosEstadisticas(
      torneo.id,
      categoriaId,
    );

    return {
      torneo,
      categorias: cats.map((cat) => {
        const lista = partidosPorCat.get(cat.id) ?? [];
        const nombres = nombresPorCat.get(cat.id) ?? new Map();
        const arqueros = arquerosPorCat.get(cat.id) ?? new Map();
        const { figuraFecha, figuraTorneo } = calcularFiguras(lista, nombres);
        return {
          id: cat.id,
          nombre: cat.nombre,
          valla: calcularVallaMenosVencida(lista, nombres, arqueros),
          figuraFecha,
          figuraTorneo,
        };
      }),
    };
  }

  private async avisarResultadoAprobado(
    actorId: string,
    partidoId: string,
    torneoId: string,
    localId: string,
    visitanteId: string,
    golesLocal: number,
    golesVisitante: number,
    esWalkover: boolean,
    penales: string | null,
  ): Promise<void> {
    try {
      const [[torneo], lados] = await Promise.all([
        this.db.db
          .select({
            nombre: torneos.nombre,
            paginaPublica: torneos.paginaPublica,
            slugPublico: torneos.slugPublico,
          })
          .from(torneos)
          .where(eq(torneos.id, torneoId))
          .limit(1),
        this.db.db
          .select({
            id: torneoInscripciones.id,
            nombreEquipo: torneoInscripciones.nombreEquipo,
            equipoId: torneoInscripciones.equipoId,
          })
          .from(torneoInscripciones)
          .where(inArray(torneoInscripciones.id, [localId, visitanteId])),
      ]);
      if (!torneo) return;

      const local = lados.find((l) => l.id === localId);
      const visitante = lados.find((l) => l.id === visitanteId);
      const enlace = torneo.paginaPublica
        ? enlacePublicoTorneo(this.config?.get('PANEL_ORIGEN'), torneo.slugPublico)
        : null;
      const texto = textos.avisos.resultadoAprobado(
        torneo.nombre,
        local?.nombreEquipo ?? 'Local',
        visitante?.nombreEquipo ?? 'Visitante',
        golesLocal,
        golesVisitante,
        esWalkover,
        penales,
        enlace,
      );

      const equipoIds = [
        ...new Set(lados.map((l) => l.equipoId).filter((id): id is string => Boolean(id))),
      ];
      await this.eventosDominio?.emitirNovedadStaff({
        torneo: equipoIds.map((equipoId) => ({
          tipo: 'torneo_resultado',
          equipoId,
          referencia: partidoId,
        })),
        actorId,
      });
      if (!this.notificador) return;
      for (const equipoId of equipoIds) {
        const personasIds = await this.notificador.personasDelEquipo(equipoId);
        if (personasIds.length > 0) {
          await this.notificador.avisarTutoresVarios(
            personasIds.map((personaId) => ({ personaId, texto })),
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `No pude enviar el aviso de resultado aprobado del torneo ${torneoId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // ---------- Helpers internos ----------

  private async contextoPartido(tx: EjecutorDb, partidoId: string) {
    const [fila] = await tx
      .select({
        id: torneoPartidos.id,
        canchaId: torneoPartidos.canchaId,
        faseId: torneoFases.id,
        faseConfig: torneoFases.config,
        torneoId: torneoCategorias.torneoId,
      })
      .from(torneoPartidos)
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
      .where(eq(torneoPartidos.id, partidoId))
      .limit(1);
    if (!fila) throw new NotFoundException('Partido no encontrado');
    return fila;
  }

  private parsearEventos(entrada: unknown[]): EventoPlanillaTorneo[] {
    const r = eventosPlanillaSchema.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException(
        r.error.issues.map((i) => `eventos.${i.path.map(String).join('.')}: ${i.message}`),
      );
    }
    return r.data.map((e) => ({
      ...e,
      jugadorNombre: e.jugadorNombre ? nombreCortoMenor(e.jugadorNombre) : null,
    }));
  }

  private async exigirAccesoConsulta(
    usuarioId: string,
    torneoId: string,
  ): Promise<{ id: string; nombre: string }> {
    const { id, nombre } = await this.torneos.exigirAccesoConsulta(usuarioId, torneoId);
    return { id, nombre };
  }

  private async categoriasDe(torneoId: string, categoriaId?: string) {
    const cats = await this.db.db
      .select({ id: torneoCategorias.id, nombre: torneoCategorias.nombre })
      .from(torneoCategorias)
      .where(
        and(
          eq(torneoCategorias.torneoId, torneoId),
          categoriaId ? eq(torneoCategorias.id, categoriaId) : undefined,
        ),
      )
      .orderBy(asc(torneoCategorias.orden), asc(torneoCategorias.creadoEn));
    if (categoriaId && cats.length === 0) {
      throw new NotFoundException('Categoría no encontrada');
    }
    return cats;
  }

  private async datosEstadisticas(torneoId: string, categoriaId?: string) {
    const cats = await this.categoriasDe(torneoId, categoriaId);
    const catIds = cats.map((c) => c.id);
    const partidosPorCat = new Map<
      string,
      {
        id: string;
        ronda: number;
        localId: string;
        visitanteId: string;
        golesLocal: number;
        golesVisitante: number;
        estado: 'confirmado' | 'walkover';
        eventosOficiales: EventoPlanillaTorneo[];
      }[]
    >();
    const nombresPorCat = new Map<string, Map<string, string>>();
    const arquerosPorCat = new Map<string, Map<string, string>>();
    if (catIds.length === 0) return { cats, partidosPorCat, nombresPorCat, arquerosPorCat };

    const [inscripciones, filasPartidos] = await Promise.all([
      this.db.db
        .select({
          id: torneoInscripciones.id,
          categoriaId: torneoInscripciones.categoriaId,
          nombre: torneoInscripciones.nombreEquipo,
          equipoId: torneoInscripciones.equipoId,
        })
        .from(torneoInscripciones)
        .where(inArray(torneoInscripciones.categoriaId, catIds)),
      this.db.db
        .select({
          p: torneoPartidos,
          categoriaId: torneoFases.categoriaId,
        })
        .from(torneoPartidos)
        .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
        .where(
          and(
            inArray(torneoFases.categoriaId, catIds),
            inArray(torneoPartidos.estado, ['confirmado', 'walkover']),
          ),
        ),
    ]);

    const equipoIds = [
      ...new Set(inscripciones.map((i) => i.equipoId).filter((x): x is string => Boolean(x))),
    ];
    const arquerosDb = equipoIds.length
      ? await this.db.db
          .select({ equipoId: jugadores.equipoId, nombre: jugadores.nombre })
          .from(jugadores)
          .leftJoin(personas, eq(personas.id, jugadores.personaId))
          .where(
            and(
              inArray(jugadores.equipoId, equipoIds),
              eq(jugadores.activo, true),
              eq(jugadores.posicion, 'arquero'),
              sql`(${personas.estado} is null or ${personas.estado} = 'activo')`,
            ),
          )
          .orderBy(asc(jugadores.nombre))
      : [];
    const arqueroPorEquipo = new Map<string, string>();
    for (const a of arquerosDb) {
      if (!arqueroPorEquipo.has(a.equipoId)) arqueroPorEquipo.set(a.equipoId, a.nombre);
    }

    for (const i of inscripciones) {
      const m = nombresPorCat.get(i.categoriaId) ?? new Map<string, string>();
      m.set(i.id, i.nombre);
      nombresPorCat.set(i.categoriaId, m);

      if (i.equipoId && arqueroPorEquipo.has(i.equipoId)) {
        const am = arquerosPorCat.get(i.categoriaId) ?? new Map<string, string>();
        am.set(i.id, arqueroPorEquipo.get(i.equipoId) as string);
        arquerosPorCat.set(i.categoriaId, am);
      }
    }

    for (const { p, categoriaId: cid } of filasPartidos) {
      if (!p.localId || !p.visitanteId || p.golesLocal === null || p.golesVisitante === null) {
        continue;
      }
      const lista = partidosPorCat.get(cid) ?? [];
      lista.push({
        id: p.id,
        ronda: p.ronda,
        localId: p.localId,
        visitanteId: p.visitanteId,
        golesLocal: p.golesLocal,
        golesVisitante: p.golesVisitante,
        estado: p.estado as 'confirmado' | 'walkover',
        eventosOficiales: eventosPlanillaSchema.catch([]).parse(p.eventosOficiales),
      });
      partidosPorCat.set(cid, lista);
    }

    return { cats, partidosPorCat, nombresPorCat, arquerosPorCat };
  }
}
