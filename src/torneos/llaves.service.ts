import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  partidos,
  torneoCategorias,
  torneoFases,
  torneoGrupos,
  torneoGruposEquipos,
  torneoInscripciones,
  torneoPartidos,
  torneoSedesCanchas,
} from '../db/schema';
import { CalendarioService } from './calendario.service';
import { etapaDeTorneo } from './calendario';
import { formatoSchema } from './formato';
import {
  asignarCrucesDeCopa,
  type ClasificadoCopa,
  extraerLetraGrupo,
  resolverClasificadosGrupos,
  resolverLlave,
  type GrupoConTabla,
  type PartidoLlaveSnapshot,
  type ResultadoLlave,
} from './llaves';
import { calcularTabla, eventosPlanillaSchema } from './resultados';
import { TorneosService } from './torneos.service';

const hhmm = (h: string | null): string | null => (h ? h.slice(0, 5) : null);

export type ResultadoAvanceLlave =
  | {
      estado: 'pendiente' | 'definida';
      ganadorId?: string;
      perdedorId?: string;
      por?: 'marcador' | 'global' | 'gol_visitante' | 'penales' | 'walkover';
      siguientePartidoId?: string | null;
      tercerPuestoPartidoId?: string | null;
    }
  | {
      estado: 'grupos_recalculados';
      partidosActualizados: number;
      clasificados: ClasificadoCopa[];
    };

/**
 * Entrega 4B (`docs/plan-torneos-saas.md` §5.2, §5.3 y §13):
 * - cierre de fase de grupos -> llena los cruces reales de cada copa (incluyendo mejores siguientes);
 * - validación de penales y avance automático del ganador (y del perdedor al 3.º puesto) en llaves;
 * - protección de reclamos cuando la siguiente ronda o las llaves ya comenzaron;
 * - consulta del cuadro en vivo de llaves por categoría y copa (`GET /torneos/:id/llaves`).
 */
@Injectable()
export class LlavesService {
  constructor(
    private readonly db: DbService,
    private readonly torneos: TorneosService,
    private readonly calendario: CalendarioService,
  ) {}

  // ---------- Cierre de grupos ----------

  /**
   * Cierra la fase de grupos de una categoría cuando todos sus partidos están
   * aprobados (`confirmado` o `walkover`), calcula las tablas con desempates y
   * llena los equipos reales en los cruces de cada copa (incluyendo mejores siguientes).
   */
  async cerrarGrupos(usuarioId: string, torneoId: string, categoriaId: string) {
    await this.torneos.exigir(usuarioId, torneoId, 'staff', true);
    await this.torneos.categoria(torneoId, categoriaId);

    return this.db.db.transaction(async (tx) => {
      await tx.execute(sql`select id from torneo_categorias where id = ${categoriaId} for update`);

      const fases = await tx
        .select()
        .from(torneoFases)
        .where(eq(torneoFases.categoriaId, categoriaId))
        .orderBy(asc(torneoFases.orden));

      const faseGrupos = fases.find((f) => f.tipo === 'grupos');
      if (!faseGrupos) {
        throw new BadRequestException('Esta categoría no tiene fase de grupos');
      }
      if (faseGrupos.estado === 'borrador') {
        throw new ConflictException('Primero publica el calendario antes de cerrar los grupos');
      }
      const fasesLlaves = fases.filter((f) => f.tipo === 'llaves');
      if (faseGrupos.estado === 'cerrada') {
        const llavesIds = fasesLlaves.map((f) => f.id);
        if (await this.llavesIniciadasEnTx(tx, llavesIds)) {
          throw new ConflictException(
            'Las llaves ya comenzaron: no se puede volver a cerrar la fase de grupos',
          );
        }
      }

      const partidosGrupos = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.faseId, faseGrupos.id));

      const pendientes = partidosGrupos.filter(
        (p) => p.estado !== 'confirmado' && p.estado !== 'walkover',
      );
      if (pendientes.length > 0) {
        throw new ConflictException(
          `Todavía faltan ${pendientes.length} ${pendientes.length === 1 ? 'partido' : 'partidos'} de grupos por aprobar`,
        );
      }

      const { clasificados, partidosActualizados } =
        await this.recalcularClasificadosDesdeGruposEnTx(
          tx,
          categoriaId,
          faseGrupos,
          fasesLlaves,
          partidosGrupos,
          usuarioId,
        );

      await tx
        .update(torneoFases)
        .set({ estado: 'cerrada' })
        .where(eq(torneoFases.id, faseGrupos.id));

      return {
        categoriaId,
        faseGruposId: faseGrupos.id,
        clasificados,
        partidosActualizados,
      };
    });
  }

  private async llavesIniciadasEnTx(tx: EjecutorDb, llavesIds: string[]): Promise<boolean> {
    if (!llavesIds.length) return false;
    const [tpIniciado] = await tx
      .select({ id: torneoPartidos.id })
      .from(torneoPartidos)
      .where(
        and(
          inArray(torneoPartidos.faseId, llavesIds),
          sql`${torneoPartidos.estado} not in ('pendiente_equipos', 'programado')`,
        ),
      )
      .limit(1);
    if (tpIniciado) return true;
    const [pEquipoIniciado] = await tx
      .select({ id: partidos.id })
      .from(partidos)
      .innerJoin(torneoPartidos, eq(torneoPartidos.id, partidos.torneoPartidoId))
      .where(and(inArray(torneoPartidos.faseId, llavesIds), ne(partidos.estado, 'pendiente')))
      .limit(1);
    return Boolean(pEquipoIniciado);
  }

  private async recalcularClasificadosDesdeGruposEnTx(
    tx: EjecutorDb,
    categoriaId: string,
    faseGrupos: typeof torneoFases.$inferSelect,
    fasesLlaves: readonly (typeof torneoFases.$inferSelect)[],
    partidosGrupos: readonly (typeof torneoPartidos.$inferSelect)[],
    usuarioId: string,
  ): Promise<{ clasificados: ClasificadoCopa[]; partidosActualizados: number }> {
    const formato = formatoSchema.parse(faseGrupos.config);
    const gruposDb = await tx
      .select()
      .from(torneoGrupos)
      .where(eq(torneoGrupos.faseId, faseGrupos.id))
      .orderBy(asc(torneoGrupos.orden));

    const grupoIds = gruposDb.map((g) => g.id);
    const [miembros, inscripciones] = await Promise.all([
      grupoIds.length
        ? tx
            .select()
            .from(torneoGruposEquipos)
            .where(inArray(torneoGruposEquipos.grupoId, grupoIds))
            .orderBy(asc(torneoGruposEquipos.orden))
        : [],
      tx
        .select({ id: torneoInscripciones.id, nombre: torneoInscripciones.nombreEquipo })
        .from(torneoInscripciones)
        .where(eq(torneoInscripciones.categoriaId, categoriaId)),
    ]);
    const nombrePorId = new Map(inscripciones.map((i) => [i.id, i.nombre]));

    const gruposConTablas: GrupoConTabla[] = gruposDb.map((g) => {
      const equiposGrupo = miembros
        .filter((m) => m.grupoId === g.id)
        .map((m) => ({
          inscripcionId: m.inscripcionId,
          nombre: nombrePorId.get(m.inscripcionId) ?? 'Equipo',
          orden: m.orden,
        }));
      const partidosGrupo = partidosGrupos
        .filter(
          (p) =>
            p.grupoId === g.id &&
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
        grupoId: g.id,
        letra: extraerLetraGrupo(g.nombre, g.orden, gruposDb.length),
        nombre: g.nombre,
        filas: calcularTabla(equiposGrupo, partidosGrupo, formato),
      };
    });

    const resolucion = resolverClasificadosGrupos(gruposConTablas, formato);
    const partidosActualizados = await this.poblarFasesLlavesConClasificados(
      tx,
      fasesLlaves,
      resolucion,
      usuarioId,
    );
    return { clasificados: resolucion.clasificados, partidosActualizados };
  }

  /**
   * Completa los partidos de las fases de llaves a partir de las etiquetas de
   * puestos resueltas tras cerrar grupos (reutilizable también al regenerar
   * fases de llaves no empezadas después de cerrar grupos).
   */
  async poblarFasesLlavesConClasificados(
    tx: EjecutorDb,
    fasesLlaves: readonly (typeof torneoFases.$inferSelect)[],
    resolucion: { porEtiqueta: Map<string, string>; grupoPorEquipo: Map<string, string> },
    usuarioId: string,
  ): Promise<number> {
    let actualizados = 0;

    for (const fase of fasesLlaves) {
      if (fase.estado === 'borrador') {
        await tx
          .update(torneoFases)
          .set({ estado: 'publicada' })
          .where(eq(torneoFases.id, fase.id));
      }

      const lista = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.faseId, fase.id))
        .orderBy(asc(torneoPartidos.ronda), asc(torneoPartidos.numero));

      const idas = lista.filter((p) => !p.vuelta);
      const vueltasPorLlave = new Map<number, typeof torneoPartidos.$inferSelect>();
      for (const p of lista) {
        if (p.vuelta && p.llave !== null) vueltasPorLlave.set(p.llave, p);
      }

      const asignaciones = asignarCrucesDeCopa(
        idas.map((p) => ({
          id: p.id,
          etiquetaLocal: p.etiquetaLocal,
          etiquetaVisitante: p.etiquetaVisitante,
        })),
        resolucion,
      );
      const asignacionPorId = new Map(asignaciones.map((a) => [a.id, a]));

      for (const ida of idas) {
        if (ida.estado !== 'pendiente_equipos' && ida.estado !== 'programado') continue;
        const asig = asignacionPorId.get(ida.id);
        if (!asig) continue;
        const nuevoLocal = asig.localId ?? ida.localId;
        const nuevoVisitante = asig.visitanteId ?? ida.visitanteId;
        const cambio = nuevoLocal !== ida.localId || nuevoVisitante !== ida.visitanteId;
        if (!cambio) continue;

        const nuevoEstado =
          nuevoLocal && nuevoVisitante
            ? 'programado'
            : ida.estado === 'programado'
              ? 'pendiente_equipos'
              : ida.estado;

        await tx
          .update(torneoPartidos)
          .set({ localId: nuevoLocal, visitanteId: nuevoVisitante, estado: nuevoEstado })
          .where(eq(torneoPartidos.id, ida.id));
        await this.calendario.sincronizarPartido(ida.id, usuarioId, tx);
        actualizados++;

        const vuelta = ida.llave !== null ? vueltasPorLlave.get(ida.llave) : undefined;
        if (vuelta && (vuelta.estado === 'pendiente_equipos' || vuelta.estado === 'programado')) {
          // En la vuelta, local y visitante van invertidos respecto a la ida.
          const vueltaLocal = nuevoVisitante;
          const vueltaVisitante = nuevoLocal;
          const estadoVuelta =
            vueltaLocal && vueltaVisitante
              ? 'programado'
              : vuelta.estado === 'programado'
                ? 'pendiente_equipos'
                : vuelta.estado;
          await tx
            .update(torneoPartidos)
            .set({ localId: vueltaLocal, visitanteId: vueltaVisitante, estado: estadoVuelta })
            .where(eq(torneoPartidos.id, vuelta.id));
          await this.calendario.sincronizarPartido(vuelta.id, usuarioId, tx);
          actualizados++;
        }
      }
    }

    return actualizados;
  }

  // ---------- Validación de penales y avance automático ----------

  /**
   * Comprueba si en una fase de llaves el partido que se está aprobando admite
   * penales (en partido único: empate del partido; en vuelta de ida y vuelta:
   * empate del marcador global con la ida ya oficializada).
   */
  async validarPenalesEnTx(
    tx: EjecutorDb,
    tp: typeof torneoPartidos.$inferSelect,
    golesLocal: number,
    golesVisitante: number,
    tienePenales: boolean,
  ): Promise<void> {
    if (!tienePenales) return;

    const [fase] = await tx
      .select({ tipo: torneoFases.tipo, config: torneoFases.config })
      .from(torneoFases)
      .where(eq(torneoFases.id, tp.faseId))
      .limit(1);

    if (fase?.tipo === 'llaves' && tp.llave !== null) {
      if (!tp.vuelta) {
        const [tieneVuelta] = await tx
          .select({ id: torneoPartidos.id })
          .from(torneoPartidos)
          .where(
            and(
              eq(torneoPartidos.faseId, tp.faseId),
              eq(torneoPartidos.llave, tp.llave),
              eq(torneoPartidos.vuelta, true),
            ),
          )
          .limit(1);
        if (tieneVuelta) {
          throw new BadRequestException(
            'Los penales en un cruce de ida y vuelta solo se registran en el partido de vuelta',
          );
        }
      } else {
        const [ida] = await tx
          .select()
          .from(torneoPartidos)
          .where(
            and(
              eq(torneoPartidos.faseId, tp.faseId),
              eq(torneoPartidos.llave, tp.llave),
              eq(torneoPartidos.vuelta, false),
            ),
          )
          .limit(1);
        if (
          !ida ||
          (ida.estado !== 'confirmado' && ida.estado !== 'walkover') ||
          ida.golesLocal === null ||
          ida.golesVisitante === null
        ) {
          throw new BadRequestException(
            'Primero aprueba el partido de ida antes de registrar penales en la vuelta',
          );
        }
        if (ida.estado === 'walkover') {
          throw new BadRequestException(
            'La ida se definió por walkover: este cruce no lleva penales',
          );
        }
        const globalLocal = ida.golesVisitante + golesLocal;
        const globalVisitante = ida.golesLocal + golesVisitante;
        if (globalLocal !== globalVisitante) {
          throw new BadRequestException(
            'Solo se pueden registrar penales cuando el marcador global termina empatado',
          );
        }
        const formato = formatoSchema.parse(fase.config);
        if (formato.empateLlaves === 'gol_visitante' && ida.golesVisitante !== golesVisitante) {
          throw new BadRequestException(
            'El gol de visitante ya definió este cruce: no corresponden penales',
          );
        }
        return;
      }
    }

    if (golesLocal !== golesVisitante) {
      throw new BadRequestException(
        'Solo se pueden registrar penales cuando el partido termina empatado',
      );
    }
  }

  /**
   * Tras aprobar o declarar walkover en un partido dentro de una transacción
   * (`FOR UPDATE`), si pertenece a una fase `llaves`:
   * 1. Exige penales (`400`) si el cruce quedó empatado sin definición.
   * 2. Si el cruce ya se definió, avanza al ganador al `siguientePartidoId` (y
   *    su pareja de vuelta si es ida y vuelta), y si es semifinal avanza al
   *    perdedor al partido de tercer puesto.
   * 3. Sincroniza `partidos` de los equipos de Yako en cada partido completado.
   * 4. Si todos los partidos de la fase quedaron aprobados, cierra la fase (`finalizada`).
   */
  async avanzarTrasResultadoEnTx(
    tx: EjecutorDb,
    partidoId: string,
    usuarioId: string,
  ): Promise<ResultadoAvanceLlave | null> {
    const [fila] = await tx
      .select({
        tp: torneoPartidos,
        fase: torneoFases,
      })
      .from(torneoPartidos)
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .where(eq(torneoPartidos.id, partidoId))
      .limit(1);

    if (!fila) return null;

    // Si se re-aprobó un partido de una fase de grupos ya cerrada (tras un reclamo) y las llaves
    // aún no comenzaron, recalculamos la tabla y actualizamos los cruces automáticamente.
    if (fila.fase.tipo === 'grupos' && fila.fase.estado === 'cerrada') {
      const partidosGrupos = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.faseId, fila.fase.id));
      const quedanPendientes = partidosGrupos.some(
        (p) => p.estado !== 'confirmado' && p.estado !== 'walkover',
      );
      if (quedanPendientes) return null;

      const fasesLlaves = await tx
        .select()
        .from(torneoFases)
        .where(
          and(eq(torneoFases.categoriaId, fila.fase.categoriaId), eq(torneoFases.tipo, 'llaves')),
        )
        .orderBy(asc(torneoFases.orden));
      if (!fasesLlaves.length) return null;
      if (
        await this.llavesIniciadasEnTx(
          tx,
          fasesLlaves.map((f) => f.id),
        )
      )
        return null;

      const { clasificados, partidosActualizados } =
        await this.recalcularClasificadosDesdeGruposEnTx(
          tx,
          fila.fase.categoriaId,
          fila.fase,
          fasesLlaves,
          partidosGrupos,
          usuarioId,
        );
      return { estado: 'grupos_recalculados', partidosActualizados, clasificados };
    }

    if (fila.fase.tipo !== 'llaves') return null;

    const { tp } = fila;
    const formato = formatoSchema.parse(fila.fase.config);

    const cruceFilas =
      tp.llave !== null
        ? await tx
            .select()
            .from(torneoPartidos)
            .where(and(eq(torneoPartidos.faseId, tp.faseId), eq(torneoPartidos.llave, tp.llave)))
            .orderBy(asc(torneoPartidos.vuelta))
        : [tp];

    const snapshots: PartidoLlaveSnapshot[] = cruceFilas.map((p) => ({
      id: p.id,
      llave: p.llave,
      vuelta: p.vuelta,
      localId: p.localId,
      visitanteId: p.visitanteId,
      estado: p.estado,
      golesLocal: p.golesLocal,
      golesVisitante: p.golesVisitante,
      penalesLocal: p.penalesLocal,
      penalesVisitante: p.penalesVisitante,
    }));

    const resolucion: ResultadoLlave = resolverLlave(snapshots, formato.empateLlaves);
    if (resolucion.estado === 'requiere_penales') {
      throw new BadRequestException(
        `El cruce terminó empatado (${resolucion.globalLocal}-${resolucion.globalVisitante}): indica los penales para definir quién avanza`,
      );
    }
    if (resolucion.estado === 'pendiente') {
      return { estado: 'pendiente' };
    }

    const decisivo = cruceFilas.find((p) => p.siguientePartidoId !== null) ?? cruceFilas[0];
    let tercerPuestoPartidoId: string | null = null;

    if (
      decisivo.siguientePartidoId &&
      (decisivo.siguienteLado === 'local' || decisivo.siguienteLado === 'visitante')
    ) {
      const lado = decisivo.siguienteLado;
      await this.colocarEquipoEnCruceEnTx(
        tx,
        decisivo.siguientePartidoId,
        lado,
        resolucion.ganadorId,
        usuarioId,
      );

      // Si el siguiente partido es la final (ronda máxima de la fase), el perdedor va al tercer puesto si existe.
      const [maxRondaRow] = await tx
        .select({ maxRonda: sql<number>`max(${torneoPartidos.ronda})` })
        .from(torneoPartidos)
        .where(eq(torneoPartidos.faseId, tp.faseId));
      const maxRonda = Number(maxRondaRow?.maxRonda ?? 0);

      const [sig] = await tx
        .select({ ronda: torneoPartidos.ronda })
        .from(torneoPartidos)
        .where(eq(torneoPartidos.id, decisivo.siguientePartidoId))
        .limit(1);

      if (sig && sig.ronda === maxRonda) {
        const [tercero] = await tx
          .select()
          .from(torneoPartidos)
          .where(
            and(
              eq(torneoPartidos.faseId, tp.faseId),
              eq(torneoPartidos.etiquetaLocal, 'Perdedor semi 1'),
            ),
          )
          .limit(1);
        if (tercero) {
          await this.colocarEquipoEnCruceEnTx(
            tx,
            tercero.id,
            lado,
            resolucion.perdedorId,
            usuarioId,
          );
          tercerPuestoPartidoId = tercero.id;
        }
      }
    }

    // Si todos los partidos de esta fase de llaves ya están oficializados, cerramos la fase.
    const [abierto] = await tx
      .select({ id: torneoPartidos.id })
      .from(torneoPartidos)
      .where(
        and(
          eq(torneoPartidos.faseId, tp.faseId),
          sql`${torneoPartidos.estado} not in ('confirmado', 'walkover')`,
        ),
      )
      .limit(1);
    if (!abierto) {
      await tx.update(torneoFases).set({ estado: 'cerrada' }).where(eq(torneoFases.id, tp.faseId));
    }

    return {
      estado: 'definida',
      ganadorId: resolucion.ganadorId,
      perdedorId: resolucion.perdedorId,
      por: resolucion.por,
      siguientePartidoId: decisivo.siguientePartidoId,
      tercerPuestoPartidoId,
    };
  }

  private async colocarEquipoEnCruceEnTx(
    tx: EjecutorDb,
    destinoId: string,
    lado: 'local' | 'visitante',
    inscripcionId: string,
    usuarioId: string,
  ): Promise<void> {
    const [destino] = await tx
      .select()
      .from(torneoPartidos)
      .where(eq(torneoPartidos.id, destinoId))
      .for('update');
    if (!destino) return;
    if (destino.estado !== 'pendiente_equipos' && destino.estado !== 'programado') {
      throw new ConflictException(
        'La siguiente ronda ya comenzó: no se puede cambiar el equipo que avanzó',
      );
    }

    const nuevoLocal = lado === 'local' ? inscripcionId : destino.localId;
    const nuevoVisitante = lado === 'visitante' ? inscripcionId : destino.visitanteId;
    const nuevoEstado =
      nuevoLocal && nuevoVisitante && destino.estado === 'pendiente_equipos'
        ? 'programado'
        : destino.estado;

    await tx
      .update(torneoPartidos)
      .set({ localId: nuevoLocal, visitanteId: nuevoVisitante, estado: nuevoEstado })
      .where(eq(torneoPartidos.id, destino.id));
    await this.calendario.sincronizarPartido(destino.id, usuarioId, tx);

    // Si el destino es la ida de un cruce a ida y vuelta, actualizar también la vuelta (lados invertidos).
    if (!destino.vuelta && destino.llave !== null) {
      const [vuelta] = await tx
        .select()
        .from(torneoPartidos)
        .where(
          and(
            eq(torneoPartidos.faseId, destino.faseId),
            eq(torneoPartidos.llave, destino.llave),
            eq(torneoPartidos.vuelta, true),
          ),
        )
        .for('update');
      if (vuelta && (vuelta.estado === 'pendiente_equipos' || vuelta.estado === 'programado')) {
        const vueltaLocal = nuevoVisitante;
        const vueltaVisitante = nuevoLocal;
        const estadoVuelta =
          vueltaLocal && vueltaVisitante && vuelta.estado === 'pendiente_equipos'
            ? 'programado'
            : vuelta.estado;
        await tx
          .update(torneoPartidos)
          .set({ localId: vueltaLocal, visitanteId: vueltaVisitante, estado: estadoVuelta })
          .where(eq(torneoPartidos.id, vuelta.id));
        await this.calendario.sincronizarPartido(vuelta.id, usuarioId, tx);
      }
    }
  }

  // ---------- Protección de reclamos en grupos cerrados / llaves ----------

  async validarReclamoPermitidoEnTx(
    tx: EjecutorDb,
    tp: typeof torneoPartidos.$inferSelect,
  ): Promise<void> {
    const [fase] = await tx
      .select()
      .from(torneoFases)
      .where(eq(torneoFases.id, tp.faseId))
      .limit(1);
    if (!fase) return;

    if (fase.tipo === 'grupos' && fase.estado === 'cerrada') {
      const llaves = await tx
        .select({ id: torneoFases.id })
        .from(torneoFases)
        .where(and(eq(torneoFases.categoriaId, fase.categoriaId), eq(torneoFases.tipo, 'llaves')));
      if (
        llaves.length > 0 &&
        (await this.llavesIniciadasEnTx(
          tx,
          llaves.map((l) => l.id),
        ))
      ) {
        throw new ConflictException(
          'Las llaves ya comenzaron: no se puede reclamar un partido de grupos',
        );
      }
      return;
    }

    if (fase.tipo === 'llaves') {
      const partidosCruce =
        tp.llave !== null
          ? await tx
              .select()
              .from(torneoPartidos)
              .where(and(eq(torneoPartidos.faseId, tp.faseId), eq(torneoPartidos.llave, tp.llave)))
          : [tp];
      const decisivo = partidosCruce.find((p) => p.siguientePartidoId !== null);
      if (!decisivo?.siguientePartidoId) return;

      const objetivos: string[] = [decisivo.siguientePartidoId];
      const [sig] = await tx
        .select()
        .from(torneoPartidos)
        .where(eq(torneoPartidos.id, decisivo.siguientePartidoId))
        .limit(1);
      if (sig && !sig.vuelta && sig.llave !== null) {
        const [vueltaSig] = await tx
          .select({ id: torneoPartidos.id })
          .from(torneoPartidos)
          .where(
            and(
              eq(torneoPartidos.faseId, sig.faseId),
              eq(torneoPartidos.llave, sig.llave),
              eq(torneoPartidos.vuelta, true),
            ),
          )
          .limit(1);
        if (vueltaSig) objetivos.push(vueltaSig.id);
      }

      const [yaJugado] = await tx
        .select({ id: torneoPartidos.id })
        .from(torneoPartidos)
        .where(
          and(
            inArray(torneoPartidos.id, objetivos),
            sql`${torneoPartidos.estado} not in ('pendiente_equipos', 'programado')`,
          ),
        )
        .limit(1);
      if (yaJugado) {
        throw new ConflictException(
          'La siguiente ronda ya comenzó: no se puede reclamar este cruce',
        );
      }

      const [partidoEquipoIniciado] = await tx
        .select({ id: partidos.id })
        .from(partidos)
        .where(and(inArray(partidos.torneoPartidoId, objetivos), ne(partidos.estado, 'pendiente')))
        .limit(1);
      if (partidoEquipoIniciado) {
        throw new ConflictException(
          'La siguiente ronda ya comenzó: no se puede reclamar este cruce',
        );
      }
    }
  }

  // ---------- Consulta en vivo del cuadro de llaves (`GET /torneos/:id/llaves`) ----------

  async consultarLlaves(usuarioId: string, torneoId: string, categoriaId?: string) {
    const acceso = await this.torneos.exigirAccesoConsulta(usuarioId, torneoId);
    return this.llavesDeTorneo(
      { id: acceso.id, nombre: acceso.nombre },
      acceso.rol !== null,
      categoriaId,
    );
  }

  /** Consulta en vivo del cuadro de llaves reutilizada por la página pública (`esStaffTorneo = false`). */
  async llavesDeTorneo(
    torneo: { id: string; nombre: string },
    esStaffTorneo: boolean,
    categoriaId?: string,
  ) {
    const torneoId = torneo.id;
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
    const catIds = cats.map((c) => c.id);
    if (catIds.length === 0) return { torneo, categorias: [] };

    const [fasesTodas, inscripciones] = await Promise.all([
      this.db.db
        .select()
        .from(torneoFases)
        .where(inArray(torneoFases.categoriaId, catIds))
        .orderBy(asc(torneoFases.orden)),
      this.db.db
        .select({ id: torneoInscripciones.id, nombre: torneoInscripciones.nombreEquipo })
        .from(torneoInscripciones)
        .where(inArray(torneoInscripciones.categoriaId, catIds)),
    ]);

    // Los participantes sin rol en el torneo solo ven fases ya publicadas/en curso/cerradas.
    const fases = esStaffTorneo ? fasesTodas : fasesTodas.filter((f) => f.estado !== 'borrador');

    const faseIds = fases.map((f) => f.id);
    const filasPartidos = faseIds.length
      ? await this.db.db
          .select({
            p: torneoPartidos,
            cancha: torneoSedesCanchas,
          })
          .from(torneoPartidos)
          .leftJoin(torneoSedesCanchas, eq(torneoSedesCanchas.id, torneoPartidos.canchaId))
          .where(inArray(torneoPartidos.faseId, faseIds))
          .orderBy(asc(torneoPartidos.ronda), asc(torneoPartidos.numero))
      : [];

    const nombrePorId = new Map(inscripciones.map((i) => [i.id, i.nombre]));
    const partidosPorFase = new Map<string, typeof filasPartidos>();
    for (const row of filasPartidos) {
      const lista = partidosPorFase.get(row.p.faseId) ?? [];
      lista.push(row);
      partidosPorFase.set(row.p.faseId, lista);
    }

    return {
      torneo,
      categorias: cats.map((cat) => {
        const fasesCat = fases.filter((f) => f.categoriaId === cat.id);
        const faseGrupos = fasesCat.find((f) => f.tipo === 'grupos') ?? null;
        const partidosGrupos = faseGrupos ? (partidosPorFase.get(faseGrupos.id) ?? []) : [];
        const gruposAprobados = partidosGrupos.filter(
          ({ p }) => p.estado === 'confirmado' || p.estado === 'walkover',
        ).length;

        const gruposEstado:
          'sin_grupos' | 'borrador' | 'en_curso' | 'listo_para_cerrar' | 'cerrados' = !faseGrupos
          ? 'sin_grupos'
          : faseGrupos.estado === 'borrador'
            ? 'borrador'
            : faseGrupos.estado === 'cerrada'
              ? 'cerrados'
              : partidosGrupos.length > 0 && gruposAprobados === partidosGrupos.length
                ? 'listo_para_cerrar'
                : 'en_curso';

        const fasesLlaves = fasesCat.filter((f) => f.tipo === 'llaves');
        const copas = fasesLlaves.map((fase) => {
          const formato = formatoSchema.parse(fase.config);
          const lista = partidosPorFase.get(fase.id) ?? [];
          const maxRonda = lista.reduce((m, r) => Math.max(m, r.p.ronda), 0);
          const empezada = lista.some(
            ({ p }) => p.estado !== 'pendiente_equipos' && p.estado !== 'programado',
          );
          const idaVuelta = lista.some(({ p }) => p.vuelta);

          // Agrupa por ronda y dentro de cada ronda por llave (juntando ida + vuelta).
          const porRonda = new Map<number, typeof lista>();
          for (const item of lista) {
            const arr = porRonda.get(item.p.ronda) ?? [];
            arr.push(item);
            porRonda.set(item.p.ronda, arr);
          }

          const rondas = [...porRonda.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([rondaNum, items]) => {
              const porLlave = new Map<string, typeof items>();
              for (const item of items) {
                const key = item.p.llave !== null ? `L:${item.p.llave}` : `P:${item.p.id}`;
                const arr = porLlave.get(key) ?? [];
                arr.push(item);
                porLlave.set(key, arr);
              }

              const cruces = [...porLlave.values()].map((piernas) => {
                const ordenadas = [...piernas].sort(
                  (a, b) => Number(a.p.vuelta) - Number(b.p.vuelta),
                );
                const base = ordenadas[0].p;
                const tercerPuesto = base.etiquetaLocal === 'Perdedor semi 1';
                const res = resolverLlave(
                  ordenadas.map(({ p }) => ({
                    id: p.id,
                    llave: p.llave,
                    vuelta: p.vuelta,
                    localId: p.localId,
                    visitanteId: p.visitanteId,
                    estado: p.estado,
                    golesLocal: p.golesLocal,
                    golesVisitante: p.golesVisitante,
                    penalesLocal: p.penalesLocal,
                    penalesVisitante: p.penalesVisitante,
                  })),
                  formato.empateLlaves,
                );

                return {
                  llave: base.llave,
                  tercerPuesto,
                  etapa: etapaDeTorneo({
                    tipo: 'llaves',
                    copaNombre: fasesLlaves.length > 1 ? fase.copaNombre : null,
                    grupo: null,
                    ronda: base.ronda,
                    rondas: maxRonda,
                    tercerPuesto,
                    vuelta: false,
                    idaVuelta: ordenadas.length > 1,
                  }),
                  local: {
                    id: base.localId,
                    nombre:
                      (base.localId && nombrePorId.get(base.localId)) ||
                      base.etiquetaLocal ||
                      'Por definir',
                    etiqueta: base.etiquetaLocal,
                  },
                  visitante: {
                    id: base.visitanteId,
                    nombre:
                      (base.visitanteId && nombrePorId.get(base.visitanteId)) ||
                      base.etiquetaVisitante ||
                      'Por definir',
                    etiqueta: base.etiquetaVisitante,
                  },
                  ganadorId: res.estado === 'definida' ? res.ganadorId : null,
                  definidoPor: res.estado === 'definida' ? res.por : null,
                  partidos: ordenadas.map(({ p, cancha }) => ({
                    id: p.id,
                    vuelta: p.vuelta,
                    fecha: p.fecha,
                    hora: hhmm(p.hora),
                    cancha: cancha
                      ? { id: cancha.id, sede: cancha.sede, cancha: cancha.cancha }
                      : null,
                    localId: p.localId,
                    visitanteId: p.visitanteId,
                    estado: p.estado,
                    golesLocal: p.golesLocal,
                    golesVisitante: p.golesVisitante,
                    penalesLocal: p.penalesLocal,
                    penalesVisitante: p.penalesVisitante,
                  })),
                };
              });

              const nombreRonda = etapaDeTorneo({
                tipo: 'llaves',
                copaNombre: null,
                grupo: null,
                ronda: rondaNum,
                rondas: maxRonda,
                tercerPuesto: false,
                vuelta: false,
                idaVuelta: false,
              });

              return {
                ronda: rondaNum,
                nombre: nombreRonda,
                cruces,
              };
            });

          return {
            faseId: fase.id,
            copaOrden: fase.copaOrden,
            copaNombre: fase.copaNombre ?? 'Llaves',
            estado: fase.estado,
            editable: !empezada && fase.estado !== 'cerrada',
            idaVuelta,
            empateLlaves: formato.empateLlaves,
            rondas,
          };
        });

        return {
          id: cat.id,
          nombre: cat.nombre,
          gruposEstado,
          partidosGruposTotal: partidosGrupos.length,
          partidosGruposAprobados: gruposAprobados,
          copas,
        };
      }),
    };
  }
}
