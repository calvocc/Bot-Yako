import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  academias,
  equipos,
  jugadores,
  organizadores,
  personas,
  torneoCategorias,
  torneoFases,
  torneoGrupos,
  torneoInscripciones,
  torneoPartidos,
  torneoPlanillas,
  torneoSedesCanchas,
  torneos,
  usuariosEquipos,
  usuariosJugadores,
  usuariosOrganizadores,
  usuariosTorneos,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { textos } from '../textos/torneos';
import { etapaDeTorneo } from './calendario';
import { formatoSchema } from './formato';
import { LlavesService } from './llaves.service';
import {
  filtrarFiguraPublica,
  filtrarGoleadoresPublicos,
  filtrarVallaPublica,
  torneoEsPublico,
} from './publico';
import { ResultadosService } from './resultados.service';

const HORAS_RECORDATORIO_APROBAR = 48;
const hhmm = (h: string | null): string | null => (h ? h.slice(0, 5) : null);

export interface PartidoPublicoVista {
  id: string;
  categoriaId: string;
  categoriaNombre: string;
  etapa: string;
  tipoFase: 'grupos' | 'llaves';
  copa: string | null;
  ronda: number;
  fecha: string | null;
  hora: string | null;
  sede: string | null;
  cancha: string | null;
  estado: 'programado' | 'pendiente_equipos' | 'confirmado' | 'walkover';
  local: { id: string | null; nombre: string };
  visitante: { id: string | null; nombre: string };
  golesLocal: number | null;
  golesVisitante: number | null;
  penalesLocal: number | null;
  penalesVisitante: number | null;
}

export interface TorneoFamiliaVista {
  torneoId: string;
  nombre: string;
  estado: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  slugPublico: string | null;
  equipos: {
    inscripcionId: string;
    equipoId: string;
    equipoNombre: string;
    categoriaId: string;
    categoriaNombre: string;
    hijos: string[];
  }[];
  proximoPartido: {
    fecha: string;
    hora: string | null;
    cancha: string | null;
    sede: string | null;
    etapa: string;
    local: string;
    visitante: string;
  } | null;
  ultimoResultado: {
    fecha: string | null;
    etapa: string;
    local: string;
    visitante: string;
    golesLocal: number;
    golesVisitante: number;
    penalesLocal: number | null;
    penalesVisitante: number | null;
    estado: 'confirmado' | 'walkover';
  } | null;
}

/**
 * Entrega 4E (`docs/plan-torneos-saas.md` §10, §6.7 y §13):
 * - página pública del torneo sin login (`GET /api/v1/torneos-publicos/:slug`) con privacidad Ley 1581;
 * - vista de campeonatos para el portal de familias (`GET /api/v1/familia/torneos`);
 * - recordatorio diario al organizador y staff por partidos pendientes de aprobar (>48 h).
 */
@Injectable()
export class TorneoPublicoService {
  private readonly logger = new Logger(TorneoPublicoService.name);

  constructor(
    private readonly db: DbService,
    private readonly resultados: ResultadosService,
    private readonly llaves: LlavesService,
    @Optional() private readonly notificador?: NotificadorService,
  ) {}

  async obtenerPorSlug(slug: string, categoriaId?: string) {
    const limpio = slug.trim();
    if (!limpio || limpio.length > 80) throw new NotFoundException('Torneo no encontrado');

    const [torneo] = await this.db.db
      .select()
      .from(torneos)
      .where(eq(torneos.slugPublico, limpio))
      .limit(1);

    if (!torneo || !torneoEsPublico(torneo)) {
      throw new NotFoundException('Torneo no encontrado o página pública desactivada');
    }

    const torneoRef = { id: torneo.id, nombre: torneo.nombre };

    const [
      nombreOrganizador,
      sedesFilas,
      categoriasFilas,
      tablaRes,
      goleadoresRes,
      vallaRes,
      llavesRes,
    ] = await Promise.all([
      torneo.academiaOrganizadoraId
        ? this.db.db
            .select({ nombre: academias.nombre })
            .from(academias)
            .where(eq(academias.id, torneo.academiaOrganizadoraId))
            .limit(1)
            .then((r) => r[0]?.nombre ?? 'Organizador')
        : torneo.organizadorId
          ? this.db.db
              .select({ nombre: organizadores.nombre })
              .from(organizadores)
              .where(eq(organizadores.id, torneo.organizadorId))
              .limit(1)
              .then((r) => r[0]?.nombre ?? 'Organizador')
          : Promise.resolve('Organizador'),
      this.db.db
        .select({
          id: torneoSedesCanchas.id,
          sede: torneoSedesCanchas.sede,
          direccion: torneoSedesCanchas.direccion,
          cancha: torneoSedesCanchas.cancha,
        })
        .from(torneoSedesCanchas)
        .where(eq(torneoSedesCanchas.torneoId, torneo.id))
        .orderBy(asc(torneoSedesCanchas.sede), asc(torneoSedesCanchas.cancha)),
      this.db.db
        .select({
          id: torneoCategorias.id,
          nombre: torneoCategorias.nombre,
          anioNacimientoDesde: torneoCategorias.anioNacimientoDesde,
          anioNacimientoHasta: torneoCategorias.anioNacimientoHasta,
        })
        .from(torneoCategorias)
        .where(eq(torneoCategorias.torneoId, torneo.id))
        .orderBy(asc(torneoCategorias.orden), asc(torneoCategorias.creadoEn)),
      this.resultados.tablaDeTorneo(torneoRef, categoriaId),
      this.resultados.goleadoresDeTorneo(torneoRef, categoriaId),
      this.resultados.vallaDeTorneo(torneoRef, categoriaId),
      this.llaves.llavesDeTorneo(torneoRef, false, categoriaId),
    ]);

    const catIds = categoriaId
      ? categoriasFilas.filter((c) => c.id === categoriaId).map((c) => c.id)
      : categoriasFilas.map((c) => c.id);

    if (categoriaId && catIds.length === 0) {
      throw new NotFoundException('Categoría no encontrada en este torneo');
    }

    const [fasesPublicas, inscripcionesConfirmadas] = catIds.length
      ? await Promise.all([
          this.db.db
            .select()
            .from(torneoFases)
            .where(
              and(inArray(torneoFases.categoriaId, catIds), ne(torneoFases.estado, 'borrador')),
            )
            .orderBy(asc(torneoFases.orden)),
          this.db.db
            .select({
              id: torneoInscripciones.id,
              categoriaId: torneoInscripciones.categoriaId,
              nombreEquipo: torneoInscripciones.nombreEquipo,
            })
            .from(torneoInscripciones)
            .where(
              and(
                inArray(torneoInscripciones.categoriaId, catIds),
                eq(torneoInscripciones.estado, 'confirmada'),
              ),
            ),
        ])
      : [[], []];

    const faseIds = fasesPublicas.map((f) => f.id);
    const [gruposFilas, partidosFilas] = faseIds.length
      ? await Promise.all([
          this.db.db.select().from(torneoGrupos).where(inArray(torneoGrupos.faseId, faseIds)),
          this.db.db
            .select()
            .from(torneoPartidos)
            .where(inArray(torneoPartidos.faseId, faseIds))
            .orderBy(
              asc(torneoPartidos.fecha),
              asc(torneoPartidos.hora),
              asc(torneoPartidos.ronda),
              asc(torneoPartidos.numero),
            ),
        ])
      : [[], []];

    const catNombrePorId = new Map(categoriasFilas.map((c) => [c.id, c.nombre]));
    const fasePorId = new Map(fasesPublicas.map((f) => [f.id, f]));
    const grupoPorId = new Map(gruposFilas.map((g) => [g.id, g.nombre]));
    const canchaPorId = new Map(sedesFilas.map((s) => [s.id, s]));
    const nombreEquipoPorId = new Map(inscripcionesConfirmadas.map((i) => [i.id, i.nombreEquipo]));

    // Destinos de copa por categoría para pintar el esquema de grupos con color de copa (§10).
    const destinosPorCat = new Map<string, { puesto: number; destino: string }[]>();
    for (const f of fasesPublicas) {
      if (f.tipo !== 'grupos') continue;
      const parsed = formatoSchema.safeParse(f.config);
      if (parsed.success) {
        const nombres = parsed.data.nombresCopas;
        const nombreCopa = (clave: string): string => {
          if (clave === 'C1') return nombres.C1 ?? 'Copa 1';
          if (clave === 'C2') return nombres.C2 ?? 'Copa 2';
          if (clave === 'C3') return nombres.C3 ?? 'Copa 3';
          if (clave === 'C4') return nombres.C4 ?? 'Copa 4';
          return clave;
        };
        const dests: { puesto: number; destino: string }[] = [];
        for (let p = 1; p <= parsed.data.pasan; p++) {
          dests.push({ puesto: p, destino: nombreCopa('C1') });
        }
        const entradas = Object.entries(parsed.data.destinos)
          .map(([p, d]) => ({
            puesto: Number(p),
            destino: d === 'eliminado' ? 'eliminado' : nombreCopa(d),
          }))
          .filter((x) => Number.isInteger(x.puesto) && x.puesto > parsed.data.pasan)
          .sort((a, b) => a.puesto - b.puesto);
        dests.push(...entradas);
        destinosPorCat.set(f.categoriaId, dests);
      }
    }

    const maxRondaPorFase = new Map<string, number>();
    const faseTieneVuelta = new Set<string>();
    for (const p of partidosFilas) {
      const prev = maxRondaPorFase.get(p.faseId) ?? 0;
      if (p.ronda > prev) maxRondaPorFase.set(p.faseId, p.ronda);
      if (p.vuelta) faseTieneVuelta.add(p.faseId);
    }

    const partidos: PartidoPublicoVista[] = partidosFilas.map((p) => {
      const fase = fasePorId.get(p.faseId)!;
      const cancha = p.canchaId ? canchaPorId.get(p.canchaId) : null;
      const aprobado = p.estado === 'confirmado' || p.estado === 'walkover';
      // Nunca exponemos `por_aprobar` ni `en_reclamo` ni marcadores sin aprobar al público (§2.4 / §10).
      const estadoPublico: PartidoPublicoVista['estado'] = aprobado
        ? (p.estado as 'confirmado' | 'walkover')
        : p.localId && p.visitanteId
          ? 'programado'
          : 'pendiente_equipos';

      const maxRonda = maxRondaPorFase.get(p.faseId) ?? p.ronda;
      const esTercerPuesto = p.etiquetaLocal?.toLowerCase().includes('perdedor') ?? false;
      const idaVuelta =
        fase.tipo === 'llaves' &&
        !esTercerPuesto &&
        p.ronda < maxRonda &&
        faseTieneVuelta.has(p.faseId);

      return {
        id: p.id,
        categoriaId: fase.categoriaId,
        categoriaNombre: catNombrePorId.get(fase.categoriaId) ?? '',
        etapa: etapaDeTorneo({
          tipo: fase.tipo,
          copaNombre: fase.copaNombre,
          grupo: p.grupoId ? (grupoPorId.get(p.grupoId) ?? null) : null,
          ronda: p.ronda,
          rondas: maxRonda,
          tercerPuesto: esTercerPuesto,
          vuelta: p.vuelta,
          idaVuelta,
        }),
        tipoFase: fase.tipo,
        copa: fase.copaNombre,
        ronda: p.ronda,
        fecha: p.fecha,
        hora: hhmm(p.hora),
        sede: cancha?.sede ?? null,
        cancha: cancha?.cancha ?? null,
        estado: estadoPublico,
        local: {
          id: p.localId,
          nombre:
            (p.localId ? nombreEquipoPorId.get(p.localId) : null) ??
            p.etiquetaLocal ??
            'Por definir',
        },
        visitante: {
          id: p.visitanteId,
          nombre:
            (p.visitanteId ? nombreEquipoPorId.get(p.visitanteId) : null) ??
            p.etiquetaVisitante ??
            'Por definir',
        },
        golesLocal: aprobado ? p.golesLocal : null,
        golesVisitante: aprobado ? p.golesVisitante : null,
        penalesLocal: aprobado ? p.penalesLocal : null,
        penalesVisitante: aprobado ? p.penalesVisitante : null,
      };
    });

    const mostrarJugadores = torneo.mostrarJugadoresPublico;

    const sedesAgrupadas = new Map<
      string,
      { sede: string; direccion: string | null; canchas: string[] }
    >();
    for (const s of sedesFilas) {
      const actual = sedesAgrupadas.get(s.sede) ?? {
        sede: s.sede,
        direccion: s.direccion,
        canchas: [],
      };
      actual.canchas.push(s.cancha);
      sedesAgrupadas.set(s.sede, actual);
    }

    return {
      torneo: {
        id: torneo.id,
        nombre: torneo.nombre,
        descripcion: torneo.descripcion,
        organizador: nombreOrganizador,
        estado: torneo.estado,
        fechaInicio: torneo.fechaInicio,
        fechaFin: torneo.fechaFin,
        reglamento: torneo.reglamento,
        premiacion: torneo.premiacion,
        slugPublico: torneo.slugPublico,
        mostrarJugadoresPublico: mostrarJugadores,
        sedes: [...sedesAgrupadas.values()],
      },
      categorias: categoriasFilas,
      tabla: {
        categorias: tablaRes.categorias.map((c) => ({
          ...c,
          destinos: destinosPorCat.get(c.id) ?? [],
        })),
      },
      goleadores: {
        categorias: goleadoresRes.categorias.map((c) => ({
          id: c.id,
          nombre: c.nombre,
          goleadores: filtrarGoleadoresPublicos(c.goleadores, mostrarJugadores),
        })),
      },
      valla: {
        categorias: vallaRes.categorias.map((c) => ({
          id: c.id,
          nombre: c.nombre,
          valla: filtrarVallaPublica(c.valla, mostrarJugadores),
          figuraFecha: filtrarFiguraPublica(c.figuraFecha, mostrarJugadores),
          figuraTorneo: filtrarFiguraPublica(c.figuraTorneo, mostrarJugadores),
        })),
      },
      esquema: {
        categorias: llavesRes.categorias,
      },
      partidos,
    };
  }

  /**
   * Lista los campeonatos activos y recientes de los hijos vinculados de una familia
   * (`GET /api/v1/familia/torneos`), con próximo partido, último resultado oficial y enlace público.
   */
  async torneosDeFamilia(usuarioId: string): Promise<TorneoFamiliaVista[]> {
    const vinculos = await this.db.db
      .select({
        equipoId: jugadores.equipoId,
        hijoNombre: personas.nombre,
      })
      .from(usuariosJugadores)
      .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
      .innerJoin(personas, eq(personas.id, jugadores.personaId))
      .where(
        and(
          eq(usuariosJugadores.usuarioId, usuarioId),
          eq(jugadores.activo, true),
          eq(personas.estado, 'activo'),
        ),
      );

    const equipoIds = [...new Set(vinculos.map((v) => v.equipoId))];
    if (equipoIds.length === 0) return [];

    const hijosPorEquipo = new Map<string, Set<string>>();
    for (const v of vinculos) {
      const set = hijosPorEquipo.get(v.equipoId) ?? new Set();
      set.add(v.hijoNombre);
      hijosPorEquipo.set(v.equipoId, set);
    }

    const inscFilas = await this.db.db
      .select({
        inscripcionId: torneoInscripciones.id,
        equipoId: torneoInscripciones.equipoId,
        equipoNombre: torneoInscripciones.nombreEquipo,
        categoriaId: torneoCategorias.id,
        categoriaNombre: torneoCategorias.nombre,
        torneoId: torneos.id,
        torneoNombre: torneos.nombre,
        torneoEstado: torneos.estado,
        fechaInicio: torneos.fechaInicio,
        fechaFin: torneos.fechaFin,
        paginaPublica: torneos.paginaPublica,
        slugPublico: torneos.slugPublico,
      })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
      .where(
        and(
          inArray(torneoInscripciones.equipoId, equipoIds),
          eq(torneoInscripciones.estado, 'confirmada'),
          inArray(torneos.estado, ['inscripcion', 'en_curso', 'finalizado']),
        ),
      )
      .orderBy(desc(torneos.fechaInicio), asc(torneos.nombre));

    if (inscFilas.length === 0) return [];

    const inscIds = inscFilas.map((i) => i.inscripcionId);
    const torneoIds = [...new Set(inscFilas.map((i) => i.torneoId))];

    const [partidosFilas, todasInscTorneos] = await Promise.all([
      this.db.db
        .select({
          p: torneoPartidos,
          faseTipo: torneoFases.tipo,
          copaNombre: torneoFases.copaNombre,
          torneoId: torneoCategorias.torneoId,
          grupoNombre: torneoGrupos.nombre,
          sede: torneoSedesCanchas.sede,
          cancha: torneoSedesCanchas.cancha,
        })
        .from(torneoPartidos)
        .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
        .leftJoin(torneoGrupos, eq(torneoGrupos.id, torneoPartidos.grupoId))
        .leftJoin(torneoSedesCanchas, eq(torneoSedesCanchas.id, torneoPartidos.canchaId))
        .where(
          and(inArray(torneoCategorias.torneoId, torneoIds), ne(torneoFases.estado, 'borrador')),
        )
        .orderBy(asc(torneoPartidos.fecha), asc(torneoPartidos.hora)),
      this.db.db
        .select({
          id: torneoInscripciones.id,
          nombreEquipo: torneoInscripciones.nombreEquipo,
        })
        .from(torneoInscripciones)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
        .where(inArray(torneoCategorias.torneoId, torneoIds)),
    ]);

    const inscSet = new Set(inscIds);
    const nombrePorInsc = new Map(todasInscTorneos.map((i) => [i.id, i.nombreEquipo]));

    const porTorneo = new Map<string, TorneoFamiliaVista>();
    for (const f of inscFilas) {
      const actual = porTorneo.get(f.torneoId) ?? {
        torneoId: f.torneoId,
        nombre: f.torneoNombre,
        estado: f.torneoEstado,
        fechaInicio: f.fechaInicio,
        fechaFin: f.fechaFin,
        slugPublico: torneoEsPublico({ paginaPublica: f.paginaPublica, estado: f.torneoEstado })
          ? f.slugPublico
          : null,
        equipos: [],
        proximoPartido: null,
        ultimoResultado: null,
      };
      actual.equipos.push({
        inscripcionId: f.inscripcionId,
        equipoId: f.equipoId as string,
        equipoNombre: f.equipoNombre,
        categoriaId: f.categoriaId,
        categoriaNombre: f.categoriaNombre,
        hijos: [...(hijosPorEquipo.get(f.equipoId as string) ?? [])],
      });
      porTorneo.set(f.torneoId, actual);
    }

    const maxRondaFam = new Map<string, number>();
    const vueltaFam = new Set<string>();
    for (const row of partidosFilas) {
      const prev = maxRondaFam.get(row.p.faseId) ?? 0;
      if (row.p.ronda > prev) maxRondaFam.set(row.p.faseId, row.p.ronda);
      if (row.p.vuelta) vueltaFam.add(row.p.faseId);
    }

    for (const row of partidosFilas) {
      const { p } = row;
      const esNuestro =
        (p.localId && inscSet.has(p.localId)) || (p.visitanteId && inscSet.has(p.visitanteId));
      if (!esNuestro) continue;

      const vista = porTorneo.get(row.torneoId);
      if (!vista) continue;

      const maxRonda = maxRondaFam.get(p.faseId) ?? p.ronda;
      const esTercerPuesto = p.etiquetaLocal?.toLowerCase().includes('perdedor') ?? false;
      const idaVuelta =
        row.faseTipo === 'llaves' &&
        !esTercerPuesto &&
        p.ronda < maxRonda &&
        vueltaFam.has(p.faseId);

      const etapa = etapaDeTorneo({
        tipo: row.faseTipo,
        copaNombre: row.copaNombre,
        grupo: row.grupoNombre,
        ronda: p.ronda,
        rondas: maxRonda,
        tercerPuesto: esTercerPuesto,
        vuelta: p.vuelta,
        idaVuelta,
      });
      const local =
        (p.localId ? nombrePorInsc.get(p.localId) : null) ?? p.etiquetaLocal ?? 'Por definir';
      const visitante =
        (p.visitanteId ? nombrePorInsc.get(p.visitanteId) : null) ??
        p.etiquetaVisitante ??
        'Por definir';

      const aprobado =
        (p.estado === 'confirmado' || p.estado === 'walkover') &&
        p.golesLocal !== null &&
        p.golesVisitante !== null;

      if (aprobado) {
        vista.ultimoResultado = {
          fecha: p.fecha,
          etapa,
          local,
          visitante,
          golesLocal: p.golesLocal as number,
          golesVisitante: p.golesVisitante as number,
          penalesLocal: p.penalesLocal,
          penalesVisitante: p.penalesVisitante,
          estado: p.estado as 'confirmado' | 'walkover',
        };
      } else if (!vista.proximoPartido && p.estado === 'programado' && p.fecha) {
        vista.proximoPartido = {
          fecha: p.fecha,
          hora: hhmm(p.hora),
          cancha: row.cancha,
          sede: row.sede,
          etapa,
          local,
          visitante,
        };
      }
    }

    return [...porTorneo.values()];
  }

  /**
   * Tarea diaria (§6.7): recuerda al organizador y staff de cada campeonato cuando hay
   * partidos en estado `por_aprobar` o `en_reclamo` hace más de 48 horas. Nunca aprueba solo.
   */
  async recordarPartidosPorAprobar(ahora: Date = new Date()): Promise<number> {
    if (!this.notificador) return 0;

    const limite = new Date(ahora.getTime() - HORAS_RECORDATORIO_APROBAR * 3_600_000);

    const pendientes = await this.db.db
      .select({
        partidoId: torneoPartidos.id,
        estado: torneoPartidos.estado,
        reclamoEn: torneoPartidos.reclamoEn,
        torneoId: torneos.id,
        torneoNombre: torneos.nombre,
        academiaOrganizadoraId: torneos.academiaOrganizadoraId,
        organizadorId: torneos.organizadorId,
        ultimaPlanilla: sql<Date | null>`max(${torneoPlanillas.creadoEn})`,
      })
      .from(torneoPartidos)
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
      .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
      .leftJoin(torneoPlanillas, eq(torneoPlanillas.torneoPartidoId, torneoPartidos.id))
      .where(
        and(
          inArray(torneoPartidos.estado, ['por_aprobar', 'en_reclamo']),
          inArray(torneos.estado, ['inscripcion', 'en_curso']),
        ),
      )
      .groupBy(
        torneoPartidos.id,
        torneos.id,
        torneos.nombre,
        torneos.academiaOrganizadoraId,
        torneos.organizadorId,
      );

    const porTorneo = new Map<
      string,
      {
        torneoId: string;
        torneoNombre: string;
        academiaOrganizadoraId: string | null;
        organizadorId: string | null;
        porAprobar: number;
        enReclamo: number;
      }
    >();

    for (const p of pendientes) {
      const referencia =
        p.estado === 'en_reclamo' ? p.reclamoEn : (p.ultimaPlanilla ?? p.reclamoEn);
      if (!referencia || new Date(referencia).getTime() > limite.getTime()) continue;

      const actual = porTorneo.get(p.torneoId) ?? {
        torneoId: p.torneoId,
        torneoNombre: p.torneoNombre,
        academiaOrganizadoraId: p.academiaOrganizadoraId,
        organizadorId: p.organizadorId,
        porAprobar: 0,
        enReclamo: 0,
      };
      if (p.estado === 'en_reclamo') actual.enReclamo += 1;
      else actual.porAprobar += 1;
      porTorneo.set(p.torneoId, actual);
    }

    let avisosEnviados = 0;

    for (const t of porTorneo.values()) {
      try {
        const [adminsAcademia, miembrosOrg, staffTorneo] = await Promise.all([
          t.academiaOrganizadoraId
            ? this.db.db
                .selectDistinct({ usuarioId: usuariosEquipos.usuarioId })
                .from(usuariosEquipos)
                .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
                .where(
                  and(
                    eq(equipos.academiaId, t.academiaOrganizadoraId),
                    eq(usuariosEquipos.rol, 'admin'),
                  ),
                )
            : Promise.resolve([]),
          t.organizadorId
            ? this.db.db
                .select({ usuarioId: usuariosOrganizadores.usuarioId })
                .from(usuariosOrganizadores)
                .where(eq(usuariosOrganizadores.organizadorId, t.organizadorId))
            : Promise.resolve([]),
          this.db.db
            .select({ usuarioId: usuariosTorneos.usuarioId })
            .from(usuariosTorneos)
            .where(and(eq(usuariosTorneos.torneoId, t.torneoId), eq(usuariosTorneos.rol, 'staff'))),
        ]);

        const destinatarios = [
          ...new Set([
            ...adminsAcademia.map((u) => u.usuarioId),
            ...miembrosOrg.map((u) => u.usuarioId),
            ...staffTorneo.map((u) => u.usuarioId),
          ]),
        ];
        if (destinatarios.length === 0) continue;

        const texto = textos.avisos.recordatorioPorAprobar(
          t.torneoNombre,
          t.porAprobar,
          t.enReclamo,
        );
        avisosEnviados += await this.notificador.avisarUsuarios(destinatarios, texto);
      } catch (error) {
        this.logger.warn(
          `No pude enviar recordatorio de aprobación para torneo ${t.torneoId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return avisosEnviados;
  }
}
