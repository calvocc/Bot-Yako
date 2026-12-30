import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { clavePlantillaActiva } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  categorias,
  equipos,
  jugadores,
  mensualidadesEquipo,
  partidos,
  personas,
  sedes,
  torneoCategorias,
  torneoInscripciones,
  torneoPartidos,
  torneos,
} from '../db/schema';
import {
  EquiposService,
  FORMATOS_SUGERIDOS,
  LIMITES_FORMATO,
  NombreDeEquipoRepetidoError,
} from '../equipos/equipos.service';
import { MembresiasService } from '../identidad/membresias.service';
import { condicionEstaPersonaActiva } from '../jugadores/visibilidad';
import { PersonalService } from '../personal/personal.service';
import { type AccesoAcademia, AccesoService, equipoArchivado } from './acceso.service';
import { PanelService } from './panel.service';
import { conHistoria, PlantillaService } from './plantilla.service';

export interface DatosEquipo {
  nombre: string;
  tiempos: number;
  minutos: number;
  categoriaId?: string | null;
  sedeId?: string | null;
  entrenadorIds?: string[];
}

export interface DestinoNinos {
  ninos: 'sin_equipo' | 'otro_equipo';
  destinoId?: string;
}

/** Los equipos de la academia, para quien los tiene todos a cargo. */
@Injectable()
export class EquiposPanelService {
  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoService,
    private readonly panel: PanelService,
    private readonly equiposService: EquiposService,
    private readonly personal: PersonalService,
    private readonly plantilla: PlantillaService,
    private readonly membresias: MembresiasService,
    private readonly cache: CacheRapidaService,
  ) {}

  /** Lo que se puede escoger al crear o editar un equipo. */
  async opciones(usuarioId: string, academiaId: string) {
    await this.exigir(usuarioId, academiaId, false);
    const [lugares, cats, entrenadores] = await Promise.all([
      this.db.db
        .select({ id: sedes.id, nombre: sedes.nombre })
        .from(sedes)
        .where(eq(sedes.academiaId, academiaId))
        .orderBy(asc(sedes.nombre)),
      this.db.db
        .select({ id: categorias.id, nombre: categorias.nombre })
        .from(categorias)
        .where(eq(categorias.academiaId, academiaId))
        .orderBy(asc(categorias.nombre)),
      this.entrenadores(academiaId),
    ]);

    return {
      formatos: FORMATOS_SUGERIDOS.map((f) => ({
        etiqueta: f.etiqueta,
        tiempos: f.cantidadTiempos,
        minutos: f.minutosPorTiempo,
      })),
      limites: LIMITES_FORMATO,
      sedes: lugares,
      categorias: cats,
      entrenadores: entrenadores.map(({ id, nombre, cargo }) => ({ id, nombre, cargo })),
    };
  }

  async crear(usuarioId: string, academiaId: string, datos: DatosEquipo) {
    await this.exigir(usuarioId, academiaId);
    await this.validarLugar(academiaId, datos);
    const entrenadorIds = await this.validarEntrenadores(academiaId, datos.entrenadorIds ?? []);
    const equipo = await this.conNombreLibre(academiaId, datos.nombre, () =>
      this.equiposService.crear(
        academiaId,
        datos.nombre,
        { cantidadTiempos: datos.tiempos, minutosPorTiempo: datos.minutos },
        usuarioId,
        { sedeId: datos.sedeId, categoriaId: datos.categoriaId },
      ),
    );
    if (entrenadorIds.length > 0) {
      await this.personal.asignarEntrenadoresAEquipo(
        academiaId,
        equipo.id,
        entrenadorIds,
        usuarioId,
      );
    }

    return this.configuracion(usuarioId, academiaId, equipo.id);
  }

  async configuracion(usuarioId: string, academiaId: string, equipoId: string) {
    await this.exigir(usuarioId, academiaId, false);
    const equipo = await this.buscar(this.db.db, academiaId, equipoId);
    const entrenadores = await this.entrenadores(academiaId);

    return {
      id: equipo.id,
      nombre: equipo.nombre,
      tiempos: equipo.cantidadTiemposDefault,
      minutos: equipo.minutosPorTiempoDefault,
      categoriaId: equipo.categoriaId,
      sedeId: equipo.sedeId,
      entrenadorIds: entrenadores.filter((e) => e.equipoIds.includes(equipoId)).map((e) => e.id),
      archivadoEn: equipo.archivadoEn?.toISOString() ?? null,
    };
  }

  async editar(
    usuarioId: string,
    academiaId: string,
    equipoId: string,
    cambios: Partial<DatosEquipo>,
  ) {
    await this.exigir(usuarioId, academiaId, equipoId);
    const equipo = await this.buscar(this.db.db, academiaId, equipoId);
    if (equipo.archivadoEn) throw equipoArchivado();
    await this.validarLugar(academiaId, cambios);
    const entrenadorIds =
      cambios.entrenadorIds === undefined
        ? null
        : await this.validarEntrenadores(academiaId, cambios.entrenadorIds, equipoId);
    const { nombre } = cambios;

    if (nombre !== undefined && nombre !== equipo.nombre) {
      const iguales = (await this.nombres(academiaId)).filter(
        (e) => e.id !== equipoId && e.nombre.toLowerCase() === nombre.toLowerCase(),
      );
      if (iguales.length > 0) throw this.nombreRepetido(nombre, iguales[0].archivadoEn !== null);
    }
    // El formato es para los partidos que vengan: los que ya están guardan el suyo.
    const set = {
      nombre,
      cantidadTiemposDefault: cambios.tiempos,
      minutosPorTiempoDefault: cambios.minutos,
      categoriaId: cambios.categoriaId,
      sedeId: cambios.sedeId,
    };
    if (Object.values(set).some((v) => v !== undefined)) {
      await this.conNombreLibre(academiaId, nombre ?? equipo.nombre, () =>
        this.db.db.update(equipos).set(set).where(eq(equipos.id, equipoId)),
      );
    }
    if (entrenadorIds) {
      await this.personal.asignarEntrenadoresAEquipo(
        academiaId,
        equipoId,
        entrenadorIds,
        usuarioId,
      );
    }

    return this.configuracion(usuarioId, academiaId, equipoId);
  }

  // ── Archivar ───────────────────────────────────────────────────────────

  /** Qué pasa si se archiva: lo que lo impide, sus niños y a dónde pueden ir. */
  async paraArchivar(usuarioId: string, academiaId: string, equipoId: string) {
    await this.exigir(usuarioId, academiaId, false);
    const equipo = await this.buscar(this.db.db, academiaId, equipoId);
    if (equipo.archivadoEn) throw equipoArchivado();
    const [impedimentos, [{ ninos }], otros, [cobro]] = await Promise.all([
      this.impedimentos(this.db.db, equipoId),
      this.db.db
        .select({ ninos: sql<number>`count(distinct ${personas.id})::int` })
        .from(jugadores)
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .where(
          and(
            eq(jugadores.equipoId, equipoId),
            eq(jugadores.activo, true),
            condicionEstaPersonaActiva(),
          ),
        ),
      this.db.db
        .select({ id: equipos.id, nombre: equipos.nombre })
        .from(equipos)
        .where(
          and(
            eq(equipos.academiaId, academiaId),
            isNull(equipos.archivadoEn),
            ne(equipos.id, equipoId),
          ),
        )
        .orderBy(asc(equipos.nombre)),
      this.db.db
        .select({ valor: mensualidadesEquipo.valor })
        .from(mensualidadesEquipo)
        .where(eq(mensualidadesEquipo.equipoId, equipoId)),
    ]);

    return {
      equipo: { id: equipo.id, nombre: equipo.nombre },
      puede: impedimentos.partidosEnJuego.length + impedimentos.torneos.length === 0,
      ...impedimentos,
      ninos,
      /** Con valor propio: sus niños pasan a pagar el general, o el del otro equipo. */
      mensualidadPropia: cobro?.valor ?? null,
      otrosEquipos: otros,
    };
  }

  async archivar(usuarioId: string, academiaId: string, equipoId: string, destino: DestinoNinos) {
    await this.exigir(usuarioId, academiaId, equipoId);
    const destinoId = destino.ninos === 'otro_equipo' ? destino.destinoId : undefined;
    if (destino.ninos === 'otro_equipo' && (!destinoId || destinoId === equipoId)) {
      throw new BadRequestException('Escoge a qué equipo pasan los niños');
    }

    const movidos = await this.db.db.transaction(async (tx) => {
      // En orden, para no cruzarse con otro archivo al revés.
      const ids = destinoId ? [equipoId, destinoId] : [equipoId];
      const filas = await tx
        .select()
        .from(equipos)
        .where(and(inArray(equipos.id, ids), eq(equipos.academiaId, academiaId)))
        .orderBy(asc(equipos.id))
        .for('update');
      const equipo = filas.find((e) => e.id === equipoId);
      if (!equipo) throw new NotFoundException('Equipo no encontrado');
      if (equipo.archivadoEn) throw equipoArchivado();
      if (destinoId && !filas.some((e) => e.id === destinoId && !e.archivadoEn)) {
        throw new NotFoundException('El equipo al que pasan los niños no existe');
      }

      const impedimentos = await this.impedimentos(tx, equipoId);
      if (impedimentos.partidosEnJuego.length + impedimentos.torneos.length > 0) {
        throw new ConflictException({
          message: 'Todavía no se puede archivar',
          codigo: 'no_se_puede_archivar',
          ...impedimentos,
        });
      }

      await tx.update(equipos).set({ archivadoEn: new Date() }).where(eq(equipos.id, equipoId));
      const salen = await tx
        .update(jugadores)
        .set({ activo: false, fueraPorArchivo: true })
        .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.activo, true)))
        .returning({ personaId: jugadores.personaId, dorsal: jugadores.dorsal });
      if (!destinoId) return 0;

      // Los retirados de la academia no pasan: vuelven con el equipo.
      const personaIds = salen.map((j) => j.personaId).filter((id): id is string => id !== null);
      const activos =
        personaIds.length === 0
          ? []
          : await tx
              .select({ id: personas.id })
              .from(personas)
              .where(and(inArray(personas.id, personaIds), condicionEstaPersonaActiva()))
              .orderBy(asc(personas.nombre));
      const dorsales = new Map(salen.map((j) => [j.personaId, j.dorsal]));
      for (const { id } of activos) {
        await this.plantilla.poner(tx, destinoId, id, { dorsalPreferido: dorsales.get(id) });
      }

      return activos.length;
    });
    await this.olvidar(equipoId, destinoId);

    return { archivado: true, movidos };
  }

  async archivados(usuarioId: string, academiaId: string) {
    await this.exigir(usuarioId, academiaId, false);
    const filas = await this.db.db
      .select({
        id: equipos.id,
        nombre: equipos.nombre,
        archivadoEn: equipos.archivadoEn,
        partidos: sql<number>`(select count(*)::int from partidos p
          where p.equipo_id = equipos.id and p.estado = 'cerrado')`,
      })
      .from(equipos)
      .where(and(eq(equipos.academiaId, academiaId), isNotNull(equipos.archivadoEn)))
      .orderBy(desc(equipos.archivadoEn));

    return { equipos: filas };
  }

  /** Vuelve con los niños que quedaron sin equipo; los que pasaron a otro siguen allá. */
  async recuperar(usuarioId: string, academiaId: string, equipoId: string) {
    await this.exigir(usuarioId, academiaId, equipoId);
    const vuelven = await this.db.db.transaction(async (tx) => {
      const equipo = await this.buscar(tx, academiaId, equipoId, true);
      if (!equipo.archivadoEn) return 0;

      await tx.update(equipos).set({ archivadoEn: null }).where(eq(equipos.id, equipoId));
      // Una fusión de duplicados pudo dejar dos fichas del mismo niño, o dos
      // niños con el mismo dorsal: vuelve una ficha, y el dorsal lo conserva uno.
      const filas = await tx.execute<{ id: string }>(sql`
        with una as (
          select distinct on (j.persona_id) j.id, j.dorsal, j.creado_en
          from jugadores j join personas p on p.id = j.persona_id
          where j.equipo_id = ${equipoId} and j.fuera_por_archivo and p.estado <> 'archivado'
          order by j.persona_id, ${conHistoria(sql`j.id`)} desc, j.creado_en, j.id
        ), marcados as (
          select id, row_number() over (partition by dorsal order by creado_en, id) as orden
          from una
        )
        update jugadores j set activo = true, fuera_por_archivo = false,
          dorsal = case when m.orden = 1 then j.dorsal end
        from marcados m where m.id = j.id
        returning j.id`);
      await tx
        .update(jugadores)
        .set({ fueraPorArchivo: false })
        .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.fueraPorArchivo, true)));

      return filas.length;
    });
    await this.olvidar(equipoId);

    return { ...(await this.configuracion(usuarioId, academiaId, equipoId)), vuelven };
  }

  private async impedimentos(tx: EjecutorDb, equipoId: string) {
    const [enJuego, enTorneo] = await Promise.all([
      tx
        .select({ id: partidos.id, rival: partidos.rival })
        .from(partidos)
        .where(and(eq(partidos.equipoId, equipoId), eq(partidos.estado, 'en_progreso'))),
      tx
        .select({
          id: torneos.id,
          nombre: torneos.nombre,
          partidosPendientes: sql<number>`count(${torneoPartidos.id})::int`,
        })
        .from(torneoInscripciones)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
        .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
        .leftJoin(
          torneoPartidos,
          and(
            or(
              eq(torneoPartidos.localId, torneoInscripciones.id),
              eq(torneoPartidos.visitanteId, torneoInscripciones.id),
            ),
            notInArray(torneoPartidos.estado, ['confirmado', 'walkover']),
          ),
        )
        .where(
          and(
            eq(torneoInscripciones.equipoId, equipoId),
            inArray(torneoInscripciones.estado, ['pendiente', 'confirmada']),
            notInArray(torneos.estado, ['finalizado', 'cancelado']),
          ),
        )
        .groupBy(torneos.id, torneos.nombre)
        .orderBy(asc(torneos.nombre)),
    ]);

    return { partidosEnJuego: enJuego, torneos: enTorneo };
  }

  // ── Común ──────────────────────────────────────────────────────────────

  /** `escribe`: además, que la academia (o ese equipo) no esté en solo lectura. */
  private async exigir(
    usuarioId: string,
    academiaId: string,
    escribe: boolean | string = true,
  ): Promise<AccesoAcademia> {
    const acceso = await this.acceso.exigirPermiso(usuarioId, academiaId, 'equipos_editar', {
      escritura: escribe !== false,
      ambito: typeof escribe === 'string' ? 'equipo' : 'general',
      equipoIds: typeof escribe === 'string' ? escribe : undefined,
    });
    if (!acceso.todosLosEquipos) {
      throw new ForbiddenException('Los equipos los maneja quien los tiene todos a cargo');
    }

    return acceso;
  }

  private async buscar(tx: EjecutorDb, academiaId: string, equipoId: string, bloquear = false) {
    const consulta = tx
      .select()
      .from(equipos)
      .where(and(eq(equipos.id, equipoId), eq(equipos.academiaId, academiaId)));
    const [equipo] = await (bloquear ? consulta.for('update') : consulta);
    if (!equipo) throw new NotFoundException('Equipo no encontrado');

    return equipo;
  }

  private nombres(academiaId: string) {
    return this.db.db
      .select({ id: equipos.id, nombre: equipos.nombre, archivadoEn: equipos.archivadoEn })
      .from(equipos)
      .where(eq(equipos.academiaId, academiaId));
  }

  private nombreRepetido(nombre: string, archivado: boolean) {
    return new ConflictException({
      message: archivado
        ? `${nombre} está archivado. Recupéralo o escoge otro nombre`
        : `Ya hay un equipo llamado ${nombre}`,
      codigo: 'nombre_repetido',
      archivado,
    });
  }

  private async conNombreLibre<T>(
    academiaId: string,
    nombre: string,
    hacer: () => Promise<T>,
  ): Promise<T> {
    try {
      return await hacer();
    } catch (error) {
      const e = error as { constraint_name?: string; cause?: { constraint_name?: string } };
      const choca = (e.cause ?? e)?.constraint_name === 'equipos_academia_nombre_key';
      if (!(error instanceof NombreDeEquipoRepetidoError) && !choca) throw error;
      const igual = (await this.nombres(academiaId)).find(
        (x) => x.nombre.toLowerCase() === nombre.toLowerCase(),
      );
      throw this.nombreRepetido(nombre, Boolean(igual?.archivadoEn));
    }
  }

  private async validarLugar(academiaId: string, datos: Partial<DatosEquipo>): Promise<void> {
    if (datos.sedeId) await this.panel.exigirDeAcademia(sedes, datos.sedeId, academiaId, 'Sede');
    if (datos.categoriaId) {
      await this.panel.exigirDeAcademia(categorias, datos.categoriaId, academiaId, 'Categoría');
    }
  }

  /**
   * Quien ya puede entrenar: escoger a otro le daría un permiso que solo da
   * quien maneja el personal.
   */
  private async entrenadores(academiaId: string) {
    const { personal } = await this.personal.listar(academiaId);

    return personal
      .filter((p) => p.estado !== 'suspendido')
      .map((p) => ({
        id: p.id,
        nombre: p.nombre,
        cargo: p.cargo,
        puede: p.permisos.includes('equipos_editar'),
        equipoIds: p.equipos.filter((e) => e.rolEquipo === 'editor').map((e) => e.equipoId),
      }))
      .filter((p) => p.puede || p.equipoIds.length > 0);
  }

  private async validarEntrenadores(
    academiaId: string,
    ids: string[],
    equipoId?: string,
  ): Promise<string[]> {
    if (ids.length === 0) return ids;
    const posibles = await this.entrenadores(academiaId);
    const validos = new Set(
      posibles
        .filter((p) => p.puede || (equipoId && p.equipoIds.includes(equipoId)))
        .map((p) => p.id),
    );
    if (ids.some((id) => !validos.has(id))) {
      throw new BadRequestException('Escoge entrenadores del personal de la academia');
    }

    return ids;
  }

  private async olvidar(equipoId: string, destinoId?: string): Promise<void> {
    await this.membresias.olvidarPermisosDe(equipoId);
    for (const id of [equipoId, destinoId]) {
      if (id) await this.cache.invalidar(clavePlantillaActiva(id));
    }
  }
}
