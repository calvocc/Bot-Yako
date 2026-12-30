import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, ne, or, sql, isNull } from 'drizzle-orm';
import { TypedConfigService } from '../config/config.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  competencias,
  equipos,
  partidos,
  torneoCategorias,
  torneoFases,
  torneoGrupos,
  torneoGruposEquipos,
  torneoInscripciones,
  torneoInvitaciones,
  torneoPartidos,
  torneoSedesCanchas,
  torneos,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { MembresiasService } from '../identidad/membresias.service';
import { describirFecha } from '../partidos/fechas';
import { textos } from '../textos/torneos';
import { enlacePublicoTorneo } from './publico';
import {
  agendar,
  type Choque,
  choques,
  type Disponibilidad,
  disponibilidadSchema,
  etapaDeTorneo,
  type PartidoEnGrilla,
  type PartidoPorAgendar,
  planDePartidos,
} from './calendario';
import { formatoSchema, repartir } from './formato';
import { TorneosService } from './torneos.service';

/** Turno de cancha por defecto al generar, en minutos. */
const DURACION_POR_DEFECTO = 60;

/** Duración efectiva en minutos de un partido en la grilla (coherente con `generar()`). */
function duracionDeGrilla(config: unknown, tiempos: number, minutos: number): number {
  const juego = tiempos * minutos;
  if (typeof config === 'object' && config !== null && 'duracionTurno' in config) {
    const turno = (config as { duracionTurno?: unknown }).duracionTurno;
    if (typeof turno === 'number' && Number.isFinite(turno) && turno > 0) {
      return Math.max(turno, juego);
    }
  }
  return juego;
}

/** `HH:MM:SS` de Postgres a `HH:MM`. */
const hhmm = (h: string | null): string | null => (h ? h.slice(0, 5) : null);

/** Avisos que salen después de la transacción (un aviso que falla no la deshace). */
interface Aviso {
  equipoId: string;
  texto: string;
  tipo: 'torneo_calendario' | 'torneo_cambio';
  /** El torneo o el partido del torneo, según el tipo. */
  referencia: string;
}

export interface GenerarCalendario {
  categoriaIds?: string[];
  duracionMinutos?: number;
  disponibilidad?: unknown;
  /** Fechas del torneo por día de juego (1 por defecto). */
  fechasPorDia?: number;
}

export interface MoverPartido {
  fecha: string | null;
  hora: string | null;
  canchaId: string | null;
}

export interface VincularEquipos {
  categorias: { categoriaId: string; equipos: { equipoId: string; nombre: string }[] }[];
}

/**
 * Paso 4 del torneo (`docs/plan-torneos-saas.md` §5.4 y §12): generar,
 * editar y publicar el calendario, vincular los equipos de Yako de una
 * academia invitada y llevar cada partido publicado a la fila `partidos` de
 * cada equipo (lo que ven `/cargar`, `/partidos` y las familias).
 *
 * Solo escribe en `partidos` y `competencias` filas nuevas, de torneo: nunca
 * edita ni borra una fila que no tenga `torneo_partido_id`, y de las de
 * torneo solo borra las que siguen `pendiente`.
 */
@Injectable()
export class CalendarioService {
  private readonly logger = new Logger(CalendarioService.name);

  constructor(
    private readonly db: DbService,
    private readonly torneos: TorneosService,
    private readonly membresias: MembresiasService,
    private readonly notificador: NotificadorService,
    @Optional() private readonly config?: TypedConfigService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  // ---------- Disponibilidad de canchas ----------

  private disponibilidad(entrada: unknown): Disponibilidad {
    const r = disponibilidadSchema.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException(
        r.error.issues.map((i) => `disponibilidad.${i.path.map(String).join('.')}: ${i.message}`),
      );
    }
    return r.data;
  }

  async actualizarDisponibilidad(
    usuarioId: string,
    torneoId: string,
    canchaId: string,
    entrada: unknown,
  ) {
    await this.torneos.exigir(usuarioId, torneoId, 'staff', true);
    const disponibilidad = this.disponibilidad(entrada);
    const [c] = await this.db.db
      .update(torneoSedesCanchas)
      .set({ disponibilidad })
      .where(and(eq(torneoSedesCanchas.id, canchaId), eq(torneoSedesCanchas.torneoId, torneoId)))
      .returning();
    if (!c) throw new NotFoundException('Cancha no encontrada');
    return { id: c.id, sede: c.sede, cancha: c.cancha, disponibilidad };
  }

  // ---------- Generar ----------

  /**
   * Arma grupos y partidos de las categorías con formato y los agenda en las
   * canchas. Reemplaza lo generado antes; si alguna fase ya está publicada,
   * 409: después de publicar solo se mueven partidos (4B: fases editables).
   */
  async generar(usuarioId: string, torneoId: string, entrada: GenerarCalendario) {
    const { torneo } = await this.torneos.exigir(usuarioId, torneoId, 'staff', true);
    if (!torneo.fechaInicio || !torneo.fechaFin) {
      throw new BadRequestException('Pon las fechas de inicio y fin del torneo antes de generar');
    }
    const disponibilidad =
      entrada.disponibilidad !== undefined ? this.disponibilidad(entrada.disponibilidad) : null;
    const duracion = entrada.duracionMinutos ?? DURACION_POR_DEFECTO;

    await this.db.db.transaction(async (tx) => {
      const todas = await tx
        .select()
        .from(torneoCategorias)
        .where(eq(torneoCategorias.torneoId, torneoId))
        .orderBy(asc(torneoCategorias.orden), asc(torneoCategorias.creadoEn))
        .for('update');
      if (entrada.categoriaIds?.some((id) => !todas.some((c) => c.id === id))) {
        throw new NotFoundException('Categoría no encontrada');
      }
      const fases = todas.length
        ? await tx
            .select()
            .from(torneoFases)
            .where(
              inArray(
                torneoFases.categoriaId,
                todas.map((c) => c.id),
              ),
            )
            .orderBy(asc(torneoFases.orden))
        : [];
      const elegidas = todas.filter(
        (c) =>
          (!entrada.categoriaIds || entrada.categoriaIds.includes(c.id)) &&
          fases.some((f) => f.categoriaId === c.id),
      );
      if (!elegidas.length) {
        throw new BadRequestException('Ninguna categoría tiene formato: arma el paso 3 primero');
      }
      for (const categoria of elegidas) {
        const fasesCat = fases.filter((f) => f.categoriaId === categoria.id);
        const hayBorrador = fasesCat.some((f) => f.estado === 'borrador');
        if (!hayBorrador) {
          throw new ConflictException(
            'El calendario ya se publicó: edita primero una fase no empezada o mueve los partidos uno por uno',
          );
        }
      }

      if (disponibilidad) {
        await tx
          .update(torneoSedesCanchas)
          .set({ disponibilidad })
          .where(eq(torneoSedesCanchas.torneoId, torneoId));
      }
      const canchas = await tx
        .select()
        .from(torneoSedesCanchas)
        .where(eq(torneoSedesCanchas.torneoId, torneoId))
        .orderBy(asc(torneoSedesCanchas.sede), asc(torneoSedesCanchas.orden));

      const porAgendar: PartidoPorAgendar[] = [];
      const partidosPorInsertar: (typeof torneoPartidos.$inferInsert)[] = [];
      for (const categoria of elegidas) {
        const fasesCat = fases.filter((f) => f.categoriaId === categoria.id);
        const faseGruposPublicada = fasesCat.find(
          (f) => f.tipo === 'grupos' && f.estado !== 'borrador',
        );
        const primera = faseGruposPublicada ?? fasesCat[0];
        const formato = formatoSchema.parse(primera?.config);
        const duracionCat = Math.max(
          duracion,
          categoria.cantidadTiempos * categoria.minutosPorTiempo,
        );

        if (faseGruposPublicada) {
          // Con la fase de grupos ya publicada, arma el plan de llaves con los grupos reales
          // guardados en `torneo_grupos_equipos` (no con los confirmados de hoy).
          const gruposDb = await tx
            .select()
            .from(torneoGrupos)
            .where(eq(torneoGrupos.faseId, faseGruposPublicada.id))
            .orderBy(asc(torneoGrupos.orden));
          const grupoIds = gruposDb.map((g) => g.id);
          const miembros = grupoIds.length
            ? await tx
                .select()
                .from(torneoGruposEquipos)
                .where(inArray(torneoGruposEquipos.grupoId, grupoIds))
                .orderBy(asc(torneoGruposEquipos.orden))
            : [];
          const gruposGuardados = gruposDb.map((g) =>
            miembros.filter((m) => m.grupoId === g.id).map((m) => m.inscripcionId),
          );
          const ordenGuardado = gruposGuardados.flat();
          const plan =
            gruposGuardados.length > 0
              ? planDePartidos(formato, ordenGuardado, gruposGuardados)
              : (() => {
                  throw new ConflictException(
                    `${categoria.nombre}: no se encontraron los grupos guardados para regenerar las llaves`,
                  );
                })();
          const config = {
            ...formato,
            inscritos: ordenGuardado,
            duracionTurno: duracionCat,
          };

          // Solo se regeneran las fases de llaves en borrador; la fase de grupos permanece intacta.
          const llavesBorradorIds = fasesCat
            .filter((f) => f.tipo === 'llaves' && f.estado === 'borrador')
            .map((f) => f.id);
          if (llavesBorradorIds.length) {
            await tx.delete(torneoFases).where(inArray(torneoFases.id, llavesBorradorIds));
          }

          const fasesLlavesPlan = plan.fases
            .map((f, idx) => ({ f, idx }))
            .filter(({ f }) => f.tipo === 'llaves');
          const fasesInsertadas = fasesLlavesPlan.length
            ? await tx
                .insert(torneoFases)
                .values(
                  fasesLlavesPlan.map(({ f }, i) => ({
                    categoriaId: categoria.id,
                    orden: i + 2,
                    tipo: f.tipo,
                    copaOrden: f.copaOrden,
                    copaNombre: f.copaNombre,
                    config,
                  })),
                )
                .returning({ id: torneoFases.id })
            : [];
          const faseIdPorIdx = new Map<number, string>();
          fasesLlavesPlan.forEach(({ idx }, i) => {
            faseIdPorIdx.set(idx, fasesInsertadas[i].id);
          });

          const partidosLlaves = plan.partidos.filter((p) => faseIdPorIdx.has(p.fase));
          const ids = new Map(partidosLlaves.map((p) => [p.clave, randomUUID()]));
          for (const p of partidosLlaves) {
            const id = ids.get(p.clave) as string;
            partidosPorInsertar.push({
              id,
              faseId: faseIdPorIdx.get(p.fase) as string,
              grupoId: null,
              ronda: p.ronda,
              numero: p.numero,
              llave: p.llave,
              vuelta: p.vuelta,
              localId: p.localId,
              visitanteId: p.visitanteId,
              etiquetaLocal: p.etiquetaLocal,
              etiquetaVisitante: p.etiquetaVisitante,
              siguientePartidoId: p.siguiente ? (ids.get(p.siguiente.clave) ?? null) : null,
              siguienteLado: p.siguiente?.lado ?? null,
            });
            porAgendar.push({
              id,
              fechaTorneo: p.fechaTorneo,
              localId: p.localId,
              visitanteId: p.visitanteId,
              duracion: duracionCat,
            });
          }
          continue;
        }

        const equiposCat = await this.torneos.confirmados(categoria.id, tx);
        const reparto = repartir(formato, equiposCat);
        if (reparto.estado === 'manual_desactualizado') {
          throw new ConflictException(
            `${categoria.nombre}: el reparto manual de los grupos quedó desactualizado; reajústalo en el paso 3`,
          );
        }
        const plan = planDePartidos(
          formato,
          reparto.orden.map((e) => e.id),
          reparto.grupos.map((g) => g.map((e) => e.id)),
        );

        const config = {
          ...formato,
          inscritos: equiposCat.map((e) => e.id),
          duracionTurno: duracionCat,
        };

        // Las fases se reescriben con el plan (los confirmados pueden haber
        // cambiado la cantidad de copas); en cascada se van grupos y partidos.
        await tx.delete(torneoFases).where(eq(torneoFases.categoriaId, categoria.id));
        const faseIds = await tx
          .insert(torneoFases)
          .values(
            plan.fases.map((f, i) => ({
              categoriaId: categoria.id,
              orden: i + 1,
              tipo: f.tipo,
              copaOrden: f.copaOrden,
              copaNombre: f.copaNombre,
              config,
            })),
          )
          .returning({ id: torneoFases.id });

        const grupoIds: string[] = [];
        if (plan.grupos.length) {
          const filas = await tx
            .insert(torneoGrupos)
            .values(
              plan.grupos.map((g, i) => ({
                faseId: faseIds[0].id,
                nombre: g.nombre,
                orden: i + 1,
              })),
            )
            .returning({ id: torneoGrupos.id });
          grupoIds.push(...filas.map((f) => f.id));
          const miembros = plan.grupos.flatMap((g, i) =>
            g.equipos.map((inscripcionId, k) => ({
              grupoId: grupoIds[i],
              inscripcionId,
              orden: k + 1,
            })),
          );
          if (miembros.length) await tx.insert(torneoGruposEquipos).values(miembros);
        }

        const ids = new Map(plan.partidos.map((p) => [p.clave, randomUUID()]));
        for (const p of plan.partidos) {
          const id = ids.get(p.clave) as string;
          partidosPorInsertar.push({
            id,
            faseId: faseIds[p.fase].id,
            grupoId: p.grupo === null ? null : grupoIds[p.grupo],
            ronda: p.ronda,
            numero: p.numero,
            llave: p.llave,
            vuelta: p.vuelta,
            localId: p.localId,
            visitanteId: p.visitanteId,
            etiquetaLocal: p.etiquetaLocal,
            etiquetaVisitante: p.etiquetaVisitante,
            siguientePartidoId: p.siguiente ? (ids.get(p.siguiente.clave) ?? null) : null,
            siguienteLado: p.siguiente?.lado ?? null,
          });
          porAgendar.push({
            id,
            fechaTorneo: p.fechaTorneo,
            localId: p.localId,
            visitanteId: p.visitanteId,
            duracion: duracionCat,
          });
        }
        await tx
          .update(torneoCategorias)
          .set({ pasoActual: 4 })
          .where(eq(torneoCategorias.id, categoria.id));
      }

      // Lo que ya ocupa la grilla: los partidos que permanecen (otras categorías o fases ya publicadas).
      const ocupados = await this.grilla(tx, torneoId);
      const lugares = agendar(porAgendar, {
        desde: torneo.fechaInicio as string,
        hasta: torneo.fechaFin as string,
        canchas: canchas.map((c) => ({
          id: c.id,
          disponibilidad: disponibilidadSchema.catch([]).parse(c.disponibilidad),
        })),
        ocupados,
        fechasPorDia: entrada.fechasPorDia,
      });
      if (partidosPorInsertar.length) {
        await tx.insert(torneoPartidos).values(
          partidosPorInsertar.map((p) => {
            const lugar = lugares.get(p.id as string);
            return {
              ...p,
              fecha: lugar?.fecha ?? null,
              hora: lugar?.hora ?? null,
              canchaId: lugar?.canchaId ?? null,
            };
          }),
        );
      }
    });

    return this.calendario(usuarioId, torneoId);
  }

  /** Los partidos con lugar de unas categorías, para `agendar` y `choques`. */
  private async grilla(
    tx: EjecutorDb,
    torneoId: string,
    categoriaIds?: string[],
  ): Promise<PartidoEnGrilla[]> {
    const filas = await tx
      .select({
        id: torneoPartidos.id,
        fecha: torneoPartidos.fecha,
        hora: torneoPartidos.hora,
        canchaId: torneoPartidos.canchaId,
        localId: torneoPartidos.localId,
        visitanteId: torneoPartidos.visitanteId,
        tiempos: torneoCategorias.cantidadTiempos,
        minutos: torneoCategorias.minutosPorTiempo,
        faseConfig: torneoFases.config,
      })
      .from(torneoPartidos)
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
      .where(
        and(
          eq(torneoCategorias.torneoId, torneoId),
          isNotNull(torneoPartidos.fecha),
          categoriaIds ? inArray(torneoCategorias.id, categoriaIds) : undefined,
        ),
      );
    return filas.map((f) => ({
      id: f.id,
      fecha: f.fecha,
      hora: hhmm(f.hora),
      canchaId: f.canchaId,
      localId: f.localId,
      visitanteId: f.visitanteId,
      duracion: duracionDeGrilla(f.faseConfig, f.tiempos, f.minutos),
    }));
  }

  // ---------- Ver ----------

  /** La grilla del diseño `TCalendario`: por fecha, cancha y hora; sin programar y choques. */
  async calendario(usuarioId: string, torneoId: string, fecha?: string) {
    const { torneo } = await this.torneos.exigir(usuarioId, torneoId, 'planillero');
    const filas = await this.partidosDelTorneo(this.db.db, torneoId);
    const grilla = await this.grilla(this.db.db, torneoId);
    const canchas = await this.db.db
      .select()
      .from(torneoSedesCanchas)
      .where(eq(torneoSedesCanchas.torneoId, torneoId))
      .orderBy(asc(torneoSedesCanchas.sede), asc(torneoSedesCanchas.orden));
    const orden = new Map(canchas.map((c, i) => [c.id, i]));
    const dias = [...new Set(filas.flatMap((p) => (p.fecha ? [p.fecha] : [])))].sort();
    const visibles = fecha ? filas.filter((p) => p.fecha === fecha) : filas;
    return {
      torneo: {
        id: torneo.id,
        nombre: torneo.nombre,
        fechaInicio: torneo.fechaInicio,
        fechaFin: torneo.fechaFin,
      },
      canchas: canchas.map((c) => ({
        id: c.id,
        sede: c.sede,
        cancha: c.cancha,
        disponibilidad: c.disponibilidad,
      })),
      dias,
      partidos: visibles
        .filter((p) => p.fecha)
        .sort(
          (a, b) =>
            (a.fecha as string).localeCompare(b.fecha as string) ||
            (a.hora ?? '').localeCompare(b.hora ?? '') ||
            (orden.get(a.cancha?.id ?? '') ?? 0) - (orden.get(b.cancha?.id ?? '') ?? 0),
        ),
      sinProgramar: filas.filter((p) => !p.fecha),
      choques: choques(grilla).filter((c) => !fecha || c.fecha === fecha),
    };
  }

  /** Todos los partidos del torneo, con nombres y etapa, listos para mostrar. */
  private async partidosDelTorneo(tx: EjecutorDb, torneoId: string, partidoId?: string) {
    const filas = await tx
      .select({
        p: torneoPartidos,
        faseTipo: torneoFases.tipo,
        faseEstado: torneoFases.estado,
        copaNombre: torneoFases.copaNombre,
        categoriaId: torneoCategorias.id,
        categoria: torneoCategorias.nombre,
        grupo: torneoGrupos.nombre,
        cancha: torneoSedesCanchas,
        rondas: sql<number>`max(${torneoPartidos.ronda}) over (partition by ${torneoPartidos.faseId})`,
      })
      .from(torneoPartidos)
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
      .leftJoin(torneoGrupos, eq(torneoGrupos.id, torneoPartidos.grupoId))
      .leftJoin(torneoSedesCanchas, eq(torneoSedesCanchas.id, torneoPartidos.canchaId))
      .where(eq(torneoCategorias.torneoId, torneoId))
      .orderBy(asc(torneoCategorias.orden), asc(torneoFases.orden), asc(torneoPartidos.numero));
    const visibles = partidoId ? filas.filter((f) => f.p.id === partidoId) : filas;
    const inscripcionIds = [
      ...new Set(
        visibles.flatMap((f) => [f.p.localId, f.p.visitanteId].filter((x): x is string => !!x)),
      ),
    ];
    const nombres = new Map(
      inscripcionIds.length
        ? (
            await tx
              .select({ id: torneoInscripciones.id, nombre: torneoInscripciones.nombreEquipo })
              .from(torneoInscripciones)
              .where(inArray(torneoInscripciones.id, inscripcionIds))
          ).map((i) => [i.id, i.nombre])
        : [],
    );
    // El nombre de la copa solo suma cuando la categoría tiene más de una.
    const copasPorCategoria = new Map<string, Set<string>>();
    for (const f of filas) {
      if (f.faseTipo !== 'llaves') continue;
      copasPorCategoria.set(
        f.categoriaId,
        (copasPorCategoria.get(f.categoriaId) ?? new Set()).add(f.p.faseId),
      );
    }
    const conVuelta = new Set(
      filas.filter((f) => f.p.vuelta).map((f) => `${f.p.faseId}:${f.p.llave}`),
    );
    const lado = (id: string | null, etiqueta: string | null) =>
      id ? { id, nombre: nombres.get(id) ?? '' } : { id: null, nombre: etiqueta ?? 'Por definir' };
    return visibles.map((f) => ({
      id: f.p.id,
      categoria: { id: f.categoriaId, nombre: f.categoria },
      etapa: etapaDeTorneo({
        tipo: f.faseTipo,
        copaNombre: (copasPorCategoria.get(f.categoriaId)?.size ?? 0) > 1 ? f.copaNombre : null,
        grupo: f.grupo,
        ronda: f.p.ronda,
        rondas: Number(f.rondas),
        tercerPuesto: f.p.etiquetaLocal === 'Perdedor semi 1',
        vuelta: f.p.vuelta,
        idaVuelta: conVuelta.has(`${f.p.faseId}:${f.p.llave}`),
      }),
      ronda: f.p.ronda,
      numero: f.p.numero,
      llave: f.p.llave,
      vuelta: f.p.vuelta,
      fecha: f.p.fecha,
      hora: hhmm(f.p.hora),
      cancha: f.cancha && { id: f.cancha.id, sede: f.cancha.sede, cancha: f.cancha.cancha },
      local: lado(f.p.localId, f.p.etiquetaLocal),
      visitante: lado(f.p.visitanteId, f.p.etiquetaVisitante),
      estado: f.p.estado,
      publicado: f.faseEstado !== 'borrador',
    }));
  }

  // ---------- Mover ----------

  /**
   * Mueve un partido (o lo deja sin programar, con los tres en nulo). Si ya
   * está publicado, actualiza las filas de los equipos y les avisa.
   */
  async moverPartido(usuarioId: string, torneoId: string, partidoId: string, a: MoverPartido) {
    const { torneo } = await this.torneos.exigir(usuarioId, torneoId, 'staff', true);
    const nulos = [a.fecha, a.hora, a.canchaId].filter((x) => x === null).length;
    if (nulos !== 0 && nulos !== 3) {
      throw new BadRequestException(
        'Indica fecha, hora y cancha, o las tres vacías para dejarlo sin programar',
      );
    }
    if (a.fecha && torneo.fechaInicio && torneo.fechaFin) {
      if (a.fecha < torneo.fechaInicio || a.fecha > torneo.fechaFin) {
        throw new BadRequestException('La fecha está fuera de las fechas del torneo');
      }
    }
    const avisos: Aviso[] = [];
    await this.db.db.transaction(async (tx) => {
      const [actual] = await tx
        .select({
          p: torneoPartidos,
          faseEstado: torneoFases.estado,
          torneoId: torneoCategorias.torneoId,
        })
        .from(torneoPartidos)
        .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
        .where(eq(torneoPartidos.id, partidoId))
        .for('update', { of: torneoPartidos });
      if (!actual || actual.torneoId !== torneoId)
        throw new NotFoundException('Partido no encontrado');
      if (actual.p.estado !== 'pendiente_equipos' && actual.p.estado !== 'programado') {
        throw new ConflictException('Ese partido ya se jugó: no se puede mover');
      }
      const [iniciado] = await tx
        .select({ id: partidos.id })
        .from(partidos)
        .where(and(eq(partidos.torneoPartidoId, partidoId), ne(partidos.estado, 'pendiente')))
        .limit(1);
      if (iniciado) {
        throw new ConflictException('Ese partido ya empezó o se cerró: no se puede mover');
      }
      if (a.canchaId) {
        const [c] = await tx
          .select({ id: torneoSedesCanchas.id })
          .from(torneoSedesCanchas)
          .where(
            and(eq(torneoSedesCanchas.id, a.canchaId), eq(torneoSedesCanchas.torneoId, torneoId)),
          );
        if (!c) throw new NotFoundException('Cancha no encontrada');
      }
      await tx
        .update(torneoPartidos)
        .set({ fecha: a.fecha, hora: a.hora, canchaId: a.canchaId })
        .where(eq(torneoPartidos.id, partidoId));
      if (actual.faseEstado === 'borrador') return;
      await this.sincronizarPartido(partidoId, usuarioId, tx);
      const cambio =
        (actual.p.fecha ?? null) !== a.fecha ||
        hhmm(actual.p.hora) !== a.hora ||
        (actual.p.canchaId ?? null) !== a.canchaId;
      if (cambio) {
        avisos.push(
          ...(await this.avisosDeMovida(tx, torneo.nombre, partidoId, {
            fecha: actual.p.fecha,
            hora: hhmm(actual.p.hora),
            canchaId: actual.p.canchaId,
          })),
        );
      }
    });
    await this.enviarAvisos(avisos, usuarioId);
    const [partido] = await this.partidosDelTorneo(this.db.db, torneoId, partidoId);
    const grilla = await this.grilla(this.db.db, torneoId);
    return {
      partido,
      choques: choques(grilla).filter((c: Choque) => c.partidos.includes(partidoId)),
    };
  }

  private async avisosDeMovida(
    tx: EjecutorDb,
    torneoNombre: string,
    partidoId: string,
    antes: { fecha: string | null; hora: string | null; canchaId: string | null },
  ): Promise<Aviso[]> {
    const [tp] = await tx.select().from(torneoPartidos).where(eq(torneoPartidos.id, partidoId));
    const lados = await this.ladosDe(tx, tp);
    const canchaIds = [antes.canchaId, tp.canchaId].filter((x): x is string => !!x);
    const canchas = canchaIds.length
      ? new Map(
          (
            await tx
              .select({
                id: torneoSedesCanchas.id,
                sede: torneoSedesCanchas.sede,
                cancha: torneoSedesCanchas.cancha,
              })
              .from(torneoSedesCanchas)
              .where(inArray(torneoSedesCanchas.id, [...new Set(canchaIds)]))
          ).map((c) => [c.id, `${c.sede}, ${c.cancha}`]),
        )
      : new Map<string, string>();
    const lugarAntes = antes.canchaId ? (canchas.get(antes.canchaId) ?? null) : null;
    const lugarAhora = tp.canchaId ? (canchas.get(tp.canchaId) ?? null) : null;
    const ahora = textos.avisos.cuando(
      tp.fecha && describirFecha(tp.fecha),
      hhmm(tp.hora),
      lugarAhora,
    );
    const previo = textos.avisos.cuando(
      antes.fecha && describirFecha(antes.fecha),
      antes.hora,
      lugarAntes,
    );
    return lados.flatMap((l, i) => {
      if (!l?.equipoId) return [];
      const rival =
        lados[1 - i]?.nombre ?? (i ? tp.etiquetaLocal : tp.etiquetaVisitante) ?? 'Por definir';
      return [
        {
          equipoId: l.equipoId,
          texto: textos.avisos.movido(torneoNombre, l.nombre, rival, previo, ahora),
          tipo: 'torneo_cambio' as const,
          referencia: partidoId,
        },
      ];
    });
  }

  private async enviarAvisos(avisos: Aviso[], actorId: string): Promise<void> {
    await this.eventosDominio?.emitirNovedadStaff({
      torneo: avisos.map(({ tipo, equipoId, referencia }) => ({ tipo, equipoId, referencia })),
      actorId,
    });
    for (const a of avisos) {
      try {
        const personas = await this.notificador.personasDelEquipo(a.equipoId);
        await this.notificador.avisarTutoresVarios(
          personas.map((personaId) => ({ personaId, texto: a.texto })),
        );
      } catch (error) {
        this.logger.warn(
          `No salió el aviso del torneo al equipo ${a.equipoId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  // ---------- Publicar ----------

  /**
   * Publica las fases en borrador que ya tienen partidos: los partidos con
   * los dos equipos quedan `programado` y cada equipo de Yako recibe su fila.
   */
  async publicar(usuarioId: string, torneoId: string, categoriaIds?: string[]) {
    const { torneo } = await this.torneos.exigir(usuarioId, torneoId, 'staff', true);
    if (categoriaIds && categoriaIds.length === 0) {
      throw new BadRequestException('Elige al menos una categoría para publicar');
    }
    const avisos: Aviso[] = [];
    const resultado = await this.db.db.transaction(async (tx) => {
      if (categoriaIds) {
        const unicas = [...new Set(categoriaIds)];
        const validas = await tx
          .select({ id: torneoCategorias.id })
          .from(torneoCategorias)
          .where(
            and(eq(torneoCategorias.torneoId, torneoId), inArray(torneoCategorias.id, unicas)),
          );
        if (validas.length !== unicas.length) {
          throw new NotFoundException('Categoría no encontrada');
        }
      }
      const fases = await tx
        .select({ id: torneoFases.id, categoriaId: torneoFases.categoriaId })
        .from(torneoFases)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
        .where(
          and(
            eq(torneoCategorias.torneoId, torneoId),
            eq(torneoFases.estado, 'borrador'),
            categoriaIds ? inArray(torneoCategorias.id, categoriaIds) : undefined,
            sql`exists (select 1 from ${torneoPartidos} where ${torneoPartidos.faseId} = ${torneoFases.id})`,
          ),
        )
        .for('update', { of: torneoFases });
      if (!fases.length) {
        throw new BadRequestException('No hay calendario generado para publicar');
      }
      const faseIds = fases.map((f) => f.id);
      await tx
        .update(torneoFases)
        .set({ estado: 'publicada' })
        .where(inArray(torneoFases.id, faseIds));
      await tx
        .update(torneos)
        .set({ estado: 'en_curso', actualizadoEn: new Date() })
        .where(and(eq(torneos.id, torneoId), inArray(torneos.estado, ['borrador', 'inscripcion'])));
      await tx
        .update(torneoPartidos)
        .set({ estado: 'programado' })
        .where(
          and(
            inArray(torneoPartidos.faseId, faseIds),
            eq(torneoPartidos.estado, 'pendiente_equipos'),
            isNotNull(torneoPartidos.localId),
            isNotNull(torneoPartidos.visitanteId),
          ),
        );
      const lista = await tx
        .select()
        .from(torneoPartidos)
        .where(inArray(torneoPartidos.faseId, faseIds))
        .orderBy(asc(torneoPartidos.fecha), asc(torneoPartidos.hora));
      const porEquipo = new Map<
        string,
        { nombre: string; partidos: number; primero: string | null }
      >();
      let filas = 0;
      for (const tp of lista) {
        const { creadas, lados } = await this.sincronizarPartidoConLados(tp.id, usuarioId, tx);
        filas += creadas;
        if (!tp.fecha) continue;
        lados.forEach((l, i) => {
          if (!l?.equipoId) return;
          const e = porEquipo.get(l.equipoId) ?? { nombre: l.nombre, partidos: 0, primero: null };
          e.partidos++;
          if (!e.primero) {
            const rival = lados[1 - i]?.nombre ?? (i ? tp.etiquetaLocal : tp.etiquetaVisitante);
            e.primero = `${textos.avisos.cuando(describirFecha(tp.fecha as string), hhmm(tp.hora))} vs ${rival ?? 'por definir'}`;
          }
          porEquipo.set(l.equipoId, e);
        });
      }
      const enlace = torneo.paginaPublica
        ? enlacePublicoTorneo(this.config?.get('PANEL_ORIGEN'), torneo.slugPublico)
        : null;
      for (const [equipoId, e] of porEquipo) {
        avisos.push({
          equipoId,
          texto: textos.avisos.publicado(torneo.nombre, e.nombre, e.partidos, e.primero, enlace),
          tipo: 'torneo_calendario',
          referencia: torneoId,
        });
      }
      return {
        fases: faseIds.length,
        categorias: [...new Set(fases.map((f) => f.categoriaId))].length,
        partidos: lista.length,
        filasDeEquipos: filas,
      };
    });
    await this.enviarAvisos(avisos, usuarioId);
    return resultado;
  }

  // ---------- Filas en `partidos` ----------

  /** Los dos lados de un partido de torneo con su equipo de Yako, si lo tienen. */
  private async ladosDe(
    tx: EjecutorDb,
    tp: Pick<typeof torneoPartidos.$inferSelect, 'localId' | 'visitanteId'>,
  ) {
    const ids = [tp.localId, tp.visitanteId].filter((x): x is string => !!x);
    const filas = ids.length
      ? await tx
          .select({
            id: torneoInscripciones.id,
            nombre: torneoInscripciones.nombreEquipo,
            equipoId: torneoInscripciones.equipoId,
            academiaId: equipos.academiaId,
          })
          .from(torneoInscripciones)
          .leftJoin(equipos, eq(equipos.id, torneoInscripciones.equipoId))
          .where(inArray(torneoInscripciones.id, ids))
      : [];
    const de = (id: string | null) => filas.find((f) => f.id === id) ?? null;
    return [de(tp.localId), de(tp.visitanteId)] as const;
  }

  /**
   * Deja las filas de `partidos` de los equipos en línea con el partido del
   * torneo (idempotente; también lo usará la aprobación de resultados en
   * 4A-3). Cada lado con equipo de Yako tiene su fila cuando el partido está
   * publicado y tiene fecha. Una fila que ya no corresponde se borra solo si
   * sigue `pendiente`: lo que ya se cargó nunca se toca. Devuelve cuántas
   * filas creó.
   */
  async sincronizarPartido(partidoId: string, usuarioId: string, tx: EjecutorDb): Promise<number> {
    const { creadas } = await this.sincronizarPartidoConLados(partidoId, usuarioId, tx);
    return creadas;
  }

  private async sincronizarPartidoConLados(
    partidoId: string,
    usuarioId: string,
    tx: EjecutorDb,
  ): Promise<{ creadas: number; lados: Awaited<ReturnType<CalendarioService['ladosDe']>> }> {
    const [fila] = await tx
      .select({
        tp: torneoPartidos,
        faseEstado: torneoFases.estado,
        tiempos: torneoCategorias.cantidadTiempos,
        minutos: torneoCategorias.minutosPorTiempo,
        torneo: torneos.nombre,
      })
      .from(torneoPartidos)
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoFases.categoriaId))
      .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
      .where(eq(torneoPartidos.id, partidoId));
    if (!fila) return { creadas: 0, lados: [null, null] as const };
    const { tp } = fila;
    const publicado = fila.faseEstado !== 'borrador';
    const lados = await this.ladosDe(tx, tp);
    const queridos = new Map<
      string,
      { rival: string; equipoRivalId: string | null; academiaId: string }
    >();
    if (publicado && tp.fecha) {
      lados.forEach((l, i) => {
        if (!l?.equipoId || !l.academiaId) return;
        const otro = lados[1 - i];
        const rival =
          otro?.nombre ?? (i ? tp.etiquetaLocal : tp.etiquetaVisitante) ?? 'Por definir';
        // Dos equipos del mismo club en el mismo partido: una fila por equipo.
        queridos.set(l.equipoId, {
          rival,
          equipoRivalId: otro?.equipoId ?? null,
          academiaId: l.academiaId,
        });
      });
    }

    const existentes = await tx
      .select({ id: partidos.id, equipoId: partidos.equipoId, estado: partidos.estado })
      .from(partidos)
      .where(eq(partidos.torneoPartidoId, partidoId));
    const sobran = existentes.filter((e) => !queridos.has(e.equipoId) && e.estado === 'pendiente');
    if (sobran.length) {
      await tx.delete(partidos).where(
        and(
          inArray(
            partidos.id,
            sobran.map((s) => s.id),
          ),
          eq(partidos.torneoPartidoId, partidoId),
          eq(partidos.estado, 'pendiente'),
        ),
      );
    }

    let creadas = 0;
    for (const [equipoId, q] of queridos) {
      const ya = existentes.find((e) => e.equipoId === equipoId);
      if (ya) {
        if (ya.estado !== 'pendiente') continue;
        await tx
          .update(partidos)
          .set({ fecha: tp.fecha as string, rival: q.rival, equipoRivalId: q.equipoRivalId })
          .where(and(eq(partidos.id, ya.id), eq(partidos.torneoPartidoId, partidoId)));
        continue;
      }
      const competenciaId = await this.competencia(tx, q.academiaId, fila.torneo, usuarioId);
      const nuevas = await tx
        .insert(partidos)
        .values({
          equipoId,
          rival: q.rival,
          fecha: tp.fecha as string,
          competenciaId,
          cantidadTiempos: fila.tiempos,
          minutosPorTiempo: fila.minutos,
          creadoPor: usuarioId,
          torneoPartidoId: partidoId,
          equipoRivalId: q.equipoRivalId,
        })
        .onConflictDoNothing()
        .returning({ id: partidos.id });
      creadas += nuevas.length;
    }
    return { creadas, lados };
  }

  /** La competencia con el nombre del torneo en la academia: la busca o la crea. */
  private async competencia(
    tx: EjecutorDb,
    academiaId: string,
    nombre: string,
    usuarioId: string,
  ): Promise<string> {
    const buscar = () =>
      tx
        .select({ id: competencias.id })
        .from(competencias)
        .where(
          and(
            eq(competencias.academiaId, academiaId),
            sql`lower(trim(${competencias.nombre})) = lower(trim(${nombre}))`,
          ),
        )
        .limit(1);
    const [ya] = await buscar();
    if (ya) return ya.id;
    await tx
      .insert(competencias)
      .values({ academiaId, nombre: nombre.trim(), creadoPor: usuarioId })
      .onConflictDoNothing();
    const [creada] = await buscar();
    return creada.id;
  }

  // ---------- Vincular equipos (enlace de la invitación) ----------

  private async invitacion(token: string) {
    const [inv] = await this.db.db
      .select()
      .from(torneoInvitaciones)
      .where(eq(torneoInvitaciones.token, token));
    if (!inv) throw new NotFoundException('Invitación no encontrada');
    return inv;
  }

  /** Academias del usuario que puede usar con esta invitación. */
  private async academiasPara(usuarioId: string, inv: typeof torneoInvitaciones.$inferSelect) {
    const propias = await this.membresias.academiasQueAdministra(usuarioId);
    const r = inv.academiaId ? propias.filter((a) => a.academiaId === inv.academiaId) : propias;
    if (!r.length) {
      throw new ForbiddenException(
        inv.academiaId
          ? 'Esta invitación es de otra academia: entra con un admin de esa academia'
          : 'Necesitas ser admin de una academia en Yako para elegir equipos',
      );
    }
    return r;
  }

  /** Lo que ve el admin de la academia invitada para elegir sus equipos. */
  async equiposDeInvitacion(usuarioId: string, token: string) {
    const inv = await this.invitacion(token);
    const academiasUsuario = await this.academiasPara(usuarioId, inv);
    const inscripciones = await this.db.db
      .select({
        id: torneoInscripciones.id,
        categoriaId: torneoInscripciones.categoriaId,
        categoria: torneoCategorias.nombre,
        cerrada: torneoCategorias.inscripcionCerrada,
        nombre: torneoInscripciones.nombreEquipo,
        equipoId: torneoInscripciones.equipoId,
        estado: torneoInscripciones.estado,
      })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .where(eq(torneoInscripciones.invitacionId, inv.id))
      .orderBy(asc(torneoCategorias.orden), asc(torneoInscripciones.creadoEn));
    const categorias = new Map<
      string,
      { id: string; nombre: string; inscripcionCerrada: boolean; inscripciones: unknown[] }
    >();
    for (const i of inscripciones) {
      const c = categorias.get(i.categoriaId) ?? {
        id: i.categoriaId,
        nombre: i.categoria,
        inscripcionCerrada: i.cerrada,
        inscripciones: [],
      };
      c.inscripciones.push({ id: i.id, nombre: i.nombre, equipoId: i.equipoId, estado: i.estado });
      categorias.set(i.categoriaId, c);
    }
    const disponibles = await this.db.db
      .select({
        id: equipos.id,
        nombre: equipos.nombre,
        academiaId: equipos.academiaId,
        academia: academias.nombre,
      })
      .from(equipos)
      .innerJoin(academias, eq(academias.id, equipos.academiaId))
      .where(
        and(
          isNull(equipos.archivadoEn),
          inArray(
            equipos.academiaId,
            academiasUsuario.map((a) => a.academiaId),
          ),
        ),
      )
      .orderBy(asc(academias.nombre), asc(equipos.nombre));
    return {
      equipo: inv.nombreEquipo,
      academiaId: inv.academiaId,
      categorias: [...categorias.values()],
      equipos: disponibles,
    };
  }

  /**
   * La academia organizadora vincula uno de sus equipos de Yako a una
   * inscripción suya que quedó sin equipo (se agregó como texto). Sirve aunque
   * la inscripción ya esté confirmada y el calendario publicado: deja la
   * invitación aceptada y lleva cada partido publicado a ese equipo. Nunca
   * toma una inscripción de otra academia.
   */
  async vincularEquipoPropio(
    usuarioId: string,
    torneoId: string,
    inscripcionId: string,
    equipoId: string,
  ) {
    const { torneo } = await this.torneos.exigir(usuarioId, torneoId, 'staff', true);
    const equipo = await this.torneos.equipoPropio(usuarioId, torneo, equipoId);
    if (await this.membresias.academiaEnSoloLectura(equipo.academiaId)) {
      throw new ForbiddenException(
        'La academia está en solo lectura hasta pagar la factura de Yako',
      );
    }
    return this.db.db.transaction(async (tx) => {
      const [fila] = await tx
        .select({ i: torneoInscripciones })
        .from(torneoInscripciones)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
        .where(
          and(eq(torneoInscripciones.id, inscripcionId), eq(torneoCategorias.torneoId, torneoId)),
        )
        .for('update', { of: torneoInscripciones });
      if (!fila) throw new NotFoundException('Inscripción no encontrada');
      const { i } = fila;
      if (i.academiaId && i.academiaId !== equipo.academiaId) {
        throw new NotFoundException('Inscripción no encontrada');
      }
      if (i.equipoId && i.equipoId !== equipo.id) {
        throw new ConflictException('Esa inscripción ya tiene un equipo vinculado');
      }
      const [otra] = await tx
        .select({ id: torneoInscripciones.id })
        .from(torneoInscripciones)
        .where(
          and(
            eq(torneoInscripciones.categoriaId, i.categoriaId),
            eq(torneoInscripciones.equipoId, equipo.id),
            ne(torneoInscripciones.id, i.id),
          ),
        );
      if (otra) throw new ConflictException('Ese equipo ya está inscrito en la categoría');

      await tx
        .update(torneoInscripciones)
        .set({ academiaId: equipo.academiaId, equipoId: equipo.id })
        .where(eq(torneoInscripciones.id, i.id));
      if (i.invitacionId) {
        await tx
          .update(torneoInvitaciones)
          .set({
            academiaId: equipo.academiaId,
            estado: 'aceptada',
            vistaEn: sql`coalesce(${torneoInvitaciones.vistaEn}, now())`,
            respondidaEn: new Date(),
          })
          .where(
            and(
              eq(torneoInvitaciones.id, i.invitacionId),
              ne(torneoInvitaciones.estado, 'aceptada'),
            ),
          );
      }

      const afectados = await tx
        .select({ id: torneoPartidos.id })
        .from(torneoPartidos)
        .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
        .where(
          and(
            ne(torneoFases.estado, 'borrador'),
            or(eq(torneoPartidos.localId, i.id), eq(torneoPartidos.visitanteId, i.id)),
          ),
        );
      let partidosCreados = 0;
      for (const p of afectados) {
        partidosCreados += await this.sincronizarPartido(p.id, usuarioId, tx);
      }
      return {
        id: i.id,
        equipoId: equipo.id,
        equipo: equipo.nombre,
        partidosCreados,
      };
    });
  }

  /**
   * El admin de la academia invitada elige con qué equipos de Yako juega
   * cada categoría. El primero completa la inscripción que ya existe; cada
   * uno más es otra inscripción, pendiente de confirmar, con su nombre.
   */
  async vincularEquipos(usuarioId: string, token: string, entrada: VincularEquipos) {
    if (new Set(entrada.categorias.map((c) => c.categoriaId)).size !== entrada.categorias.length) {
      throw new BadRequestException('Cada categoría va una sola vez');
    }
    for (const c of entrada.categorias) {
      const idsCat = c.equipos.map((e) => e.equipoId);
      if (new Set(idsCat).size !== idsCat.length) {
        throw new ConflictException('Ese equipo ya está inscrito en la categoría');
      }
    }
    const equipoIds = entrada.categorias.flatMap((c) => c.equipos.map((e) => e.equipoId));

    const tocadas: string[] = [];
    await this.db.db.transaction(async (tx) => {
      // Bloquear y leer la invitación dentro de la transacción evita carreras al reclamar `academiaId = null`.
      const [inv] = await tx
        .select()
        .from(torneoInvitaciones)
        .where(eq(torneoInvitaciones.token, token))
        .for('update');
      if (!inv) throw new NotFoundException('Invitación no encontrada');

      const academiasUsuario = await this.academiasPara(usuarioId, inv);
      const [torneo] = await tx.select().from(torneos).where(eq(torneos.id, inv.torneoId));
      if (torneo.estado === 'cancelado' || torneo.estado === 'finalizado') {
        throw new ConflictException('El torneo está cancelado o finalizado');
      }
      const propios = equipoIds.length
        ? await tx
            .select({ id: equipos.id, academiaId: equipos.academiaId })
            .from(equipos)
            .where(and(inArray(equipos.id, equipoIds), isNull(equipos.archivadoEn)))
        : [];
      const academiaIds = new Set(propios.map((e) => e.academiaId));
      if (
        propios.length !== new Set(equipoIds).size ||
        [...academiaIds].some((a) => !academiasUsuario.some((u) => u.academiaId === a))
      ) {
        throw new NotFoundException('Equipo no encontrado');
      }
      if (academiaIds.size > 1) {
        throw new BadRequestException(
          'Todos los equipos de una invitación son de la misma academia',
        );
      }
      const academiaId = [...academiaIds][0] ?? null;
      if (academiaId && (await this.membresias.academiaEnSoloLectura(academiaId))) {
        throw new ForbiddenException(
          'La academia está en solo lectura hasta pagar la factura de Yako',
        );
      }

      const actuales = await tx
        .select({
          i: torneoInscripciones,
          cerrada: torneoCategorias.inscripcionCerrada,
          valor: torneoCategorias.valorInscripcion,
        })
        .from(torneoInscripciones)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
        .where(eq(torneoInscripciones.invitacionId, inv.id))
        .orderBy(asc(torneoInscripciones.creadoEn), asc(torneoInscripciones.id));

      for (const c of entrada.categorias) {
        const propias = actuales.filter((a) => a.i.categoriaId === c.categoriaId);
        if (!propias.length) throw new NotFoundException('Esa categoría no es de esta invitación');
        if (propias[0].cerrada && c.equipos.length > propias.length) {
          throw new ConflictException(
            'La inscripción de esa categoría ya cerró: no se agregan equipos',
          );
        }

        // 1. Emparejar primero las filas que ya tienen ese mismo `equipoId` (evita 409 al reordenar).
        const usadas = new Set<string>();
        const asignaciones = new Map<number, (typeof propias)[number] | null>();
        for (const [k, e] of c.equipos.entries()) {
          const igual = propias.find((p) => p.i.equipoId === e.equipoId && !usadas.has(p.i.id));
          if (igual) {
            usadas.add(igual.i.id);
            asignaciones.set(k, igual);
          }
        }
        // 2. Reutilizar filas libres (primero sin equipoId) para los equipos restantes.
        const disponibles = [
          ...propias.filter((p) => !usadas.has(p.i.id) && p.i.equipoId === null),
          ...propias.filter((p) => !usadas.has(p.i.id) && p.i.equipoId !== null),
        ];
        for (const [k] of c.equipos.entries()) {
          if (!asignaciones.has(k)) {
            asignaciones.set(k, disponibles.shift() ?? null);
          }
        }

        for (const [k, e] of c.equipos.entries()) {
          const nombre = e.nombre.trim();
          const existente = asignaciones.get(k) ?? null;
          try {
            if (existente) {
              if (existente.i.equipoId && existente.i.equipoId !== e.equipoId) {
                const [bloqueado] = await tx
                  .select({ id: torneoPartidos.id })
                  .from(torneoPartidos)
                  .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
                  .where(
                    and(
                      ne(torneoFases.estado, 'borrador'),
                      or(
                        eq(torneoPartidos.localId, existente.i.id),
                        eq(torneoPartidos.visitanteId, existente.i.id),
                      ),
                    ),
                  )
                  .limit(1);
                if (bloqueado) {
                  throw new ConflictException(
                    'Esa inscripción ya tiene partidos publicados: no se puede cambiar el equipo',
                  );
                }
              }
              await tx
                .update(torneoInscripciones)
                .set({
                  equipoId: e.equipoId,
                  nombreEquipo: nombre,
                  academiaId,
                  ...(existente.i.estado === 'no_participa'
                    ? { estado: 'pendiente' as const }
                    : {}),
                })
                .where(eq(torneoInscripciones.id, existente.i.id));
              tocadas.push(existente.i.id);
            } else {
              const [nueva] = await tx
                .insert(torneoInscripciones)
                .values({
                  categoriaId: c.categoriaId,
                  invitacionId: inv.id,
                  nombreEquipo: nombre,
                  academiaId,
                  equipoId: e.equipoId,
                  origen: 'invitacion',
                  valorInscripcion: propias[0].valor,
                })
                .returning({ id: torneoInscripciones.id });
              tocadas.push(nueva.id);
            }
          } catch (error) {
            if (
              (error as { cause?: { code?: string }; code?: string })?.cause?.code === '23505' ||
              (error as { code?: string })?.code === '23505'
            ) {
              throw new ConflictException('Ese equipo ya está inscrito en la categoría');
            }
            throw error;
          }
        }
      }
      await tx
        .update(torneoInvitaciones)
        .set({
          estado: 'aceptada',
          respondidaEn: new Date(),
          ...(inv.academiaId ? {} : { academiaId }),
        })
        .where(eq(torneoInvitaciones.id, inv.id));

      // Los partidos ya publicados de esas inscripciones pasan a sus equipos.
      if (tocadas.length) {
        const afectados = await tx
          .select({ id: torneoPartidos.id })
          .from(torneoPartidos)
          .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
          .where(
            and(
              ne(torneoFases.estado, 'borrador'),
              or(
                inArray(torneoPartidos.localId, tocadas),
                inArray(torneoPartidos.visitanteId, tocadas),
              ),
            ),
          );
        for (const p of afectados) await this.sincronizarPartido(p.id, usuarioId, tx);
      }
    });
    return this.equiposDeInvitacion(usuarioId, token);
  }
}
