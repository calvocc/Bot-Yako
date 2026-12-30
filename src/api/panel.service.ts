import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte, ne, notInArray, sql, isNull } from 'drizzle-orm';
import { urlFotoParaPanel } from '../almacenamiento';
import { limpiarNombre } from '../core/limpiar-nombre';
import { CobrosService } from '../cobros/cobros.service';
import { DbService } from '../db/db.service';
import {
  academiaPersonal,
  academiaPersonalEquipos,
  acudientesContacto,
  acudientesInvitaciones,
  categorias,
  cuentasAcademia,
  entrenamientoPresentes,
  entrenamientoRecurrenteDias,
  entrenamientos,
  entrenamientosRecurrentes,
  equipos,
  jugadores,
  personas,
  personasCambiosEstado,
  sedes,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../db/schema';
import { alertasDe, type Alerta } from '../estadisticas/alertas';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import type { FilaRendimiento } from '../estadisticas/rendimiento';
import { MembresiasService } from '../identidad/membresias.service';
import { JugadoresService } from '../jugadores/jugadores.service';
import { condicionJugadorVisible } from '../jugadores/visibilidad';
import { type EstadoNino, NinosService } from '../ninos/ninos.service';
import { hoyLocal } from '../partidos/fechas';
import { type InvitacionResumen, resumenInvitacion } from './acudiente-invitacion';
import { coincide, normalizarCelular, type Pagina, paginar, promedioAsistencia } from './panel';

export interface EquipoPanel {
  id: string;
  nombre: string;
  sede: { id: string; nombre: string } | null;
  categoria: { id: string; nombre: string } | null;
  ninos: number;
  entrenadores: string[];
}

export type PestanaNinos = 'activos' | 'salida' | 'inactivos';
export type EstadoPagos = 'al_dia' | 'mora' | 'riesgo';

export interface FiltrosNinos {
  q?: string;
  pestana?: PestanaNinos;
  equipoId?: string;
  categoriaId?: string;
  pagos?: EstadoPagos;
  sinAcudiente?: boolean;
  pagina?: number;
}

export interface AcudientePanel {
  id: string;
  nombre: string;
  celular: string;
  parentesco: string | null;
  /** Uno por niño: el escogido o, si no han escogido, el primero anotado. */
  principal: boolean;
  /** Ya conectó su cuenta de Yako. */
  vinculado: boolean;
  /** El último enlace para entrar; `null` si no se ha invitado o ya entró. */
  invitacion: InvitacionResumen | null;
}

export interface AsistenciaNino {
  presentes: number;
  total: number;
  porcentaje: number | null;
}

export interface NinoPanel {
  personaId: string;
  nombre: string;
  fechaNacimiento: string | null;
  fotoUrl: string | null;
  estado: EstadoNino;
  inactivacionProgramadaPara: string | null;
  equipos: { id: string; nombre: string }[];
  acudientes: AcudientePanel[];
  pagos: { estado: EstadoPagos; saldo: number; diasAtraso: number };
  asistencia: AsistenciaNino;
}

export interface CambioEstadoHistorial {
  id: string;
  accion: typeof personasCambiosEstado.$inferSelect.accion;
  efectivoEn: string;
  usuarioNombre: string | null;
  creadoEn: string;
}

export interface JugadorCarrusel {
  jugadorId: string;
  personaId: string | null;
  nombre: string;
  dorsal: number | null;
  posicion: string | null;
  fechaNacimiento: string | null;
  fotoUrl: string | null;
  partidos: number;
  goles: number;
  asistencias: number;
  promedio: number | null;
}

export interface EstadisticasEquipoPanel {
  temporada: number;
  temporadasDisponibles: number[];
  resumen: {
    partidos: number;
    ganados: number;
    empatados: number;
    perdidos: number;
    golesFavor: number;
    golesContra: number;
  };
  jugadores: FilaRendimiento[];
  partidos: {
    id: string;
    fecha: string;
    rival: string;
    competencia: string | null;
    marcadorPropio: number;
    marcadorRival: number;
  }[];
}

export interface EntrenamientoPanel {
  id: string;
  fecha: string;
  objetivo: string | null;
  ejercicios: string | null;
  presentes: number;
}

export interface EntrenadorPanel {
  usuarioId: string;
  nombre: string;
  equipos: {
    id: string;
    nombre: string;
    sede: string | null;
    diasSemana: number[];
  }[];
}

export interface DirectorioNinos extends Pagina<NinoPanel> {
  conteos: Record<PestanaNinos, number> & { sinAcudiente: number };
}

export interface AcudienteEntrada {
  nombre: string;
  celular: string;
  parentesco?: string | null;
}

export interface SesionAsistencia {
  fecha: string;
  presentes: number;
}

export interface AsistenciaEquipo {
  plantilla: number;
  totalEntrenamientos: number;
  promedio: number | null;
  sesiones: SesionAsistencia[];
}

/** Máximo de acudientes por niño. Quien ya tenía más los conserva, pero no suma otro. */
export const MAX_ACUDIENTES = 2;

const SESIONES_RECIENTES = 12;

/** El nombre como se guarda; vacío es un error (el DTO ya recorta). */
export function nombreLimpio(nombre: string): string {
  const limpio = limpiarNombre(nombre);

  if (!limpio) throw new BadRequestException('El nombre no puede estar vacío');

  return limpio;
}

interface PagosDeNino {
  saldo: number;
  diasAtraso: number;
  sueleTarde: boolean;
}

/**
 * Las consultas del panel de la academia (Fase 2). Lee lo que ya existe
 * (`NinosService`, `CobrosService`) y suma las tablas nuevas de la 0033:
 * sedes, categorías y acudientes. Los permisos los revisa el controlador
 * con `AccesoService` antes de llamar acá.
 */
@Injectable()
export class PanelService {
  constructor(
    private readonly db: DbService,
    private readonly membresias: MembresiasService,
    private readonly ninos: NinosService,
    private readonly cobros: CobrosService,
    private readonly jugadores: JugadoresService,
    private readonly ambitos: AmbitoService,
  ) {}

  /**
   * Equipos de la academia para la lista y el selector con autocompletar.
   * `visibles` null = todos (admin); si no, solo esos ids. `q` busca en el
   * nombre, la sede, la categoría y los entrenadores.
   */
  async equipos(
    academiaId: string,
    visibles: string[] | null,
    q?: string,
    hoy: string = hoyLocal(),
  ): Promise<EquipoPanel[]> {
    if (visibles && visibles.length === 0) return [];

    const filas = await this.db.db
      .select({
        id: equipos.id,
        nombre: equipos.nombre,
        sedeId: sedes.id,
        sedeNombre: sedes.nombre,
        categoriaId: categorias.id,
        categoriaNombre: categorias.nombre,
        categoriaOrden: categorias.orden,
        ninos: sql<number>`(select count(distinct coalesce(${jugadores.personaId}, ${jugadores.id}))::int from ${jugadores} where ${jugadores.equipoId} = ${equipos.id} and ${condicionJugadorVisible(hoy)})`,
      })
      .from(equipos)
      .leftJoin(sedes, eq(sedes.id, equipos.sedeId))
      .leftJoin(categorias, eq(categorias.id, equipos.categoriaId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
          visibles ? inArray(equipos.id, visibles) : undefined,
        ),
      );

    const entrenadores = await this.entrenadoresPorEquipo(filas.map((f) => f.id));

    return filas
      .map((f) => ({
        id: f.id,
        nombre: f.nombre,
        sede: f.sedeId ? { id: f.sedeId, nombre: f.sedeNombre ?? '' } : null,
        categoria: f.categoriaId ? { id: f.categoriaId, nombre: f.categoriaNombre ?? '' } : null,
        ninos: f.ninos,
        entrenadores: entrenadores.get(f.id) ?? [],
        orden: f.categoriaOrden ?? 0,
      }))
      .filter((e) =>
        coincide(q, e.nombre, e.sede?.nombre, e.categoria?.nombre, e.entrenadores.join(' ')),
      )
      .sort(
        (a, b) =>
          (a.sede?.nombre ?? '').localeCompare(b.sede?.nombre ?? '', 'es') ||
          a.orden - b.orden ||
          a.nombre.localeCompare(b.nombre, 'es', { numeric: true }),
      )
      .map((e) => ({
        id: e.id,
        nombre: e.nombre,
        sede: e.sede,
        categoria: e.categoria,
        ninos: e.ninos,
        entrenadores: e.entrenadores,
      }));
  }

  /** Se marcan solos con lo que ya hay. `pruebaHasta` es `null` si no está en prueba. */
  async primerosPasos(academiaId: string, hoy: string = hoyLocal()) {
    const [[cuenta], [equipo], [nino], personal] = await Promise.all([
      this.db.db
        .select({ estado: cuentasAcademia.estado, graciaHasta: cuentasAcademia.graciaHasta })
        .from(cuentasAcademia)
        .where(eq(cuentasAcademia.academiaId, academiaId)),
      this.db.db
        .select({ id: equipos.id, nombre: equipos.nombre })
        .from(equipos)
        .where(and(eq(equipos.academiaId, academiaId), isNull(equipos.archivadoEn)))
        .orderBy(asc(equipos.creadoEn))
        .limit(1),
      this.db.db
        .select({ id: jugadores.id })
        .from(jugadores)
        .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
        .where(and(eq(equipos.academiaId, academiaId), condicionJugadorVisible(hoy)))
        .limit(1),
      // La primera ficha es la de quien la dirige.
      this.db.db
        .select({ id: academiaPersonal.id })
        .from(academiaPersonal)
        .where(eq(academiaPersonal.academiaId, academiaId))
        .limit(2),
    ]);

    return {
      pruebaHasta: cuenta?.estado === 'gracia' ? cuenta.graciaHasta : null,
      equipo: equipo ?? null,
      jugadores: Boolean(nino),
      personal: personal.length > 1,
    };
  }

  /** Directorio de niños: pestañas, filtros, búsqueda y página de 25. */
  async directorio(
    academiaId: string,
    filtros: FiltrosNinos & { equipoIdsPermitidos?: readonly string[] | null },
    hoy: string = hoyLocal(),
  ): Promise<DirectorioNinos> {
    const todosCrudos = await this.ninosCompletos(academiaId, hoy);
    const permitidosSet =
      filtros.equipoIdsPermitidos != null ? new Set(filtros.equipoIdsPermitidos) : null;
    const todos = permitidosSet
      ? todosCrudos.filter((n) => n.equipos.some((e) => permitidosSet.has(e.id)))
      : todosCrudos;
    const pestana = filtros.pestana ?? 'activos';
    const todosIds = todos.map((n) => n.personaId);
    const vinculadosBot =
      todosIds.length > 0
        ? new Set(
            (
              await this.db.db
                .selectDistinct({ personaId: jugadores.personaId })
                .from(usuariosJugadores)
                .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
                .where(inArray(jugadores.personaId, todosIds))
            ).map((r) => r.personaId),
          )
        : new Set<string>();
    const tieneAcudiente = (n: NinoPanel) =>
      n.acudientes.length > 0 || vinculadosBot.has(n.personaId);
    const conteos: Record<PestanaNinos, number> & { sinAcudiente: number } = {
      activos: 0,
      salida: 0,
      inactivos: 0,
      sinAcudiente: 0,
    };

    for (const n of todos) {
      const p = pestanaDe(n);
      conteos[p]++;
      if (p === 'activos' && !tieneAcudiente(n)) conteos.sinAcudiente++;
    }

    const equiposCategoria = filtros.categoriaId
      ? new Set(
          (
            await this.db.db
              .select({ id: equipos.id })
              .from(equipos)
              .where(
                and(
                  eq(equipos.academiaId, academiaId),
                  eq(equipos.categoriaId, filtros.categoriaId),
                ),
              )
          ).map((e) => e.id),
        )
      : null;

    const filtrados = todos.filter(
      (n) =>
        pestanaDe(n) === pestana &&
        (!filtros.equipoId || n.equipos.some((e) => e.id === filtros.equipoId)) &&
        (!equiposCategoria || n.equipos.some((e) => equiposCategoria.has(e.id))) &&
        (!filtros.pagos || n.pagos.estado === filtros.pagos) &&
        (!filtros.sinAcudiente || !tieneAcudiente(n)) &&
        coincide(
          filtros.q,
          n.nombre,
          ...n.equipos.map((e) => e.nombre),
          ...n.acudientes.flatMap((a) => [a.nombre, a.celular]),
        ),
    );

    return { ...paginar(filtrados, filtros.pagina ?? 1), conteos };
  }

  async ficha(academiaId: string, personaId: string, hoy: string = hoyLocal()): Promise<NinoPanel> {
    const nino = (await this.ninosCompletos(academiaId, hoy, personaId))[0];

    if (!nino) throw new NotFoundException('Niño no encontrado');

    return nino;
  }

  /**
   * Reemplaza los acudientes del niño por la lista dada. Un número que sigue
   * en la lista conserva su vínculo (si ese papá ya entró a Yako); uno que
   * sale de la lista se borra de esta tabla, nunca la cuenta del papá.
   */
  async guardarAcudientes(
    academiaId: string,
    personaId: string,
    lista: AcudienteEntrada[],
    usuarioId: string,
  ): Promise<AcudientePanel[]> {
    const limpios = lista.map((a) => {
      const celular = normalizarCelular(a.celular);

      if (!celular) throw new BadRequestException(`Celular no válido: ${a.celular}`);

      return { nombre: nombreLimpio(a.nombre), celular, parentesco: a.parentesco?.trim() || null };
    });

    if (new Set(limpios.map((a) => a.celular)).size !== limpios.length) {
      throw new BadRequestException('Hay un celular repetido');
    }

    await this.db.db.transaction(async (tx) => {
      const [persona] = await tx
        .select({ id: personas.id })
        .from(personas)
        .where(
          and(
            eq(personas.id, personaId),
            eq(personas.academiaId, academiaId),
            ne(personas.estado, 'archivado'),
          ),
        )
        .for('update')
        .limit(1);

      if (!persona) throw new NotFoundException('Niño no encontrado');

      const anotados = new Set(
        (
          await tx
            .select({ celular: acudientesContacto.celular })
            .from(acudientesContacto)
            .where(eq(acudientesContacto.personaId, personaId))
        ).map((a) => a.celular),
      );

      if (limpios.length > MAX_ACUDIENTES && limpios.some((a) => !anotados.has(a.celular))) {
        throw new BadRequestException(`Máximo ${MAX_ACUDIENTES} acudientes por niño`);
      }

      const quitados = await tx
        .delete(acudientesContacto)
        .where(
          and(
            eq(acudientesContacto.personaId, personaId),
            limpios.length
              ? notInArray(
                  acudientesContacto.celular,
                  limpios.map((a) => a.celular),
                )
              : undefined,
          ),
        )
        .returning({ usuarioId: acudientesContacto.usuarioId });

      for (const { usuarioId: cuenta } of quitados) {
        if (cuenta) await this.membresias.desvincularDeNino(cuenta, personaId, tx);
      }

      for (const a of limpios) {
        await tx
          .insert(acudientesContacto)
          .values({ personaId, ...a, anotadoPor: usuarioId })
          .onConflictDoUpdate({
            target: [acudientesContacto.personaId, acudientesContacto.celular],
            set: { nombre: a.nombre, parentesco: a.parentesco },
          });
      }
    });

    return (await this.acudientesDe([personaId])).get(personaId) ?? [];
  }

  async sedes(academiaId: string) {
    return this.db.db
      .select({ id: sedes.id, nombre: sedes.nombre, direccion: sedes.direccion })
      .from(sedes)
      .where(eq(sedes.academiaId, academiaId))
      .orderBy(asc(sedes.nombre));
  }

  async crearSede(academiaId: string, nombre: string, direccion?: string | null) {
    const [fila] = await this.db.db
      .insert(sedes)
      .values({ academiaId, nombre: nombreLimpio(nombre), direccion: direccion?.trim() || null })
      .onConflictDoNothing()
      .returning({ id: sedes.id, nombre: sedes.nombre, direccion: sedes.direccion });

    if (!fila) throw new ConflictException('Ya hay una sede con ese nombre');

    return fila;
  }

  async categorias(academiaId: string) {
    return this.db.db
      .select({ id: categorias.id, nombre: categorias.nombre, orden: categorias.orden })
      .from(categorias)
      .where(eq(categorias.academiaId, academiaId))
      .orderBy(asc(categorias.orden), asc(categorias.nombre));
  }

  async crearCategoria(academiaId: string, nombre: string, orden?: number) {
    const [fila] = await this.db.db
      .insert(categorias)
      .values({ academiaId, nombre: nombreLimpio(nombre), orden: orden ?? 0 })
      .onConflictDoNothing()
      .returning({ id: categorias.id, nombre: categorias.nombre, orden: categorias.orden });

    if (!fila) throw new ConflictException('Ya hay una categoría con ese nombre');

    return fila;
  }

  /**
   * Asigna sede y categoría a un equipo. `undefined` deja el valor como
   * está; `null` lo quita. La sede y la categoría deben ser de la misma
   * academia que el equipo.
   */
  async asignarEquipo(
    academiaId: string,
    equipoId: string,
    cambios: { sedeId?: string | null; categoriaId?: string | null },
  ): Promise<void> {
    const [equipo] = await this.db.db
      .select({ id: equipos.id })
      .from(equipos)
      .where(
        and(
          eq(equipos.id, equipoId),
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
        ),
      )
      .limit(1);

    if (!equipo) throw new NotFoundException('Equipo no encontrado');

    if (cambios.sedeId) await this.exigirDeAcademia(sedes, cambios.sedeId, academiaId, 'Sede');
    if (cambios.categoriaId) {
      await this.exigirDeAcademia(categorias, cambios.categoriaId, academiaId, 'Categoría');
    }

    const set: { sedeId?: string | null; categoriaId?: string | null } = {};
    if (cambios.sedeId !== undefined) set.sedeId = cambios.sedeId;
    if (cambios.categoriaId !== undefined) set.categoriaId = cambios.categoriaId;

    if (Object.keys(set).length === 0) return;

    await this.db.db
      .update(equipos)
      .set(set)
      .where(and(eq(equipos.id, equipoId), eq(equipos.academiaId, academiaId)));
  }

  /**
   * Asistencia del equipo en sus últimas `SESIONES_RECIENTES` sesiones. El
   * promedio cuenta solo a la plantilla de hoy (los que se fueron del equipo
   * no suman presentes) y nunca pasa de 100. `presentes` de cada sesión sí
   * cuenta a todos los que fueron ese día.
   */
  async asistencia(equipoId: string, hoy: string = hoyLocal()): Promise<AsistenciaEquipo> {
    const plantillaHoy = this.db.db
      .select({ id: jugadores.id })
      .from(jugadores)
      .where(and(eq(jugadores.equipoId, equipoId), condicionJugadorVisible(hoy)));
    const delEquipo = and(eq(entrenamientos.equipoId, equipoId), lte(entrenamientos.fecha, hoy));
    const [[{ plantilla } = { plantilla: 0 }], [{ total } = { total: 0 }], filas] =
      await Promise.all([
        this.db.db.select({ plantilla: sql<number>`count(*)::int` }).from(plantillaHoy.as('p')),
        this.db.db
          .select({ total: sql<number>`count(*)::int` })
          .from(entrenamientos)
          .where(delEquipo),
        this.db.db
          .select({
            fecha: entrenamientos.fecha,
            presentes: sql<number>`count(${entrenamientoPresentes.id})::int`,
            dePlantilla: sql<number>`(count(${entrenamientoPresentes.id}) filter (where ${inArray(entrenamientoPresentes.jugadorId, plantillaHoy)}))::int`,
          })
          .from(entrenamientos)
          .leftJoin(
            entrenamientoPresentes,
            eq(entrenamientoPresentes.entrenamientoId, entrenamientos.id),
          )
          .where(delEquipo)
          .groupBy(entrenamientos.id)
          .orderBy(desc(entrenamientos.fecha), desc(entrenamientos.id))
          .limit(SESIONES_RECIENTES),
      ]);

    return {
      plantilla,
      totalEntrenamientos: total,
      promedio: promedioAsistencia(
        filas.reduce((s, f) => s + f.dePlantilla, 0),
        filas.length,
        plantilla,
      ),
      sesiones: filas.map(({ fecha, presentes }) => ({ fecha, presentes })),
    };
  }

  /** Historial de cambios de estado de un niño (auditoría de `personas_cambios_estado`). */
  async historialNino(academiaId: string, personaId: string): Promise<CambioEstadoHistorial[]> {
    const [existe] = await this.db.db
      .select({ id: personas.id })
      .from(personas)
      .where(and(eq(personas.id, personaId), eq(personas.academiaId, academiaId)))
      .limit(1);

    if (!existe) throw new NotFoundException('Niño no encontrado');

    const filas = await this.db.db
      .select({
        id: personasCambiosEstado.id,
        accion: personasCambiosEstado.accion,
        efectivoEn: personasCambiosEstado.efectivoEn,
        usuarioNombre: usuarios.nombre,
        creadoEn: personasCambiosEstado.creadoEn,
      })
      .from(personasCambiosEstado)
      .leftJoin(usuarios, eq(usuarios.id, personasCambiosEstado.usuarioId))
      .where(eq(personasCambiosEstado.personaId, personaId))
      .orderBy(desc(personasCambiosEstado.creadoEn), desc(personasCambiosEstado.id));

    return filas.map((f) => ({ ...f, creadoEn: f.creadoEn.toISOString() }));
  }

  /** Plantilla activa de un equipo con stats de temporada (para el carrusel de Equipos). */
  async jugadoresDeEquipo(
    equipoId: string,
    temporada: number = temporadaActual(),
  ): Promise<JugadorCarrusel[]> {
    const [plantilla, datos] = await Promise.all([
      this.jugadores.listar(equipoId),
      this.ambitos.datosDe(equipoId, temporada, { tipo: 'temporada' }),
    ]);

    if (plantilla.length === 0) return [];

    const personaIds = plantilla
      .map((j) => j.personaId)
      .filter((id): id is string => typeof id === 'string');
    const fotos =
      personaIds.length > 0
        ? new Map(
            (
              await this.db.db
                .select({ id: personas.id, fotoUrl: personas.fotoUrl })
                .from(personas)
                .where(inArray(personas.id, personaIds))
            ).map((f) => [f.id, f.fotoUrl]),
          )
        : new Map<string, string | null>();
    const porJugador = new Map(datos.filas.map((f) => [f.jugadorId, f]));

    return plantilla.map((j) => {
      const stats = porJugador.get(j.id);
      return {
        jugadorId: j.id,
        personaId: j.personaId ?? null,
        nombre: j.nombre,
        dorsal: j.dorsal,
        posicion: j.posicion,
        fechaNacimiento: j.fechaNacimiento,
        fotoUrl: j.personaId ? urlFotoParaPanel(j.personaId, fotos.get(j.personaId)) : null,
        partidos: stats?.partidos ?? 0,
        goles: stats?.goles ?? 0,
        asistencias: stats?.asistencias ?? 0,
        promedio: stats?.promedio ?? null,
      };
    });
  }

  /** Años con partidos cerrados del equipo, del más nuevo al más viejo. */
  temporadasDeEquipo(equipoId: string): Promise<number[]> {
    return this.ambitos.temporadasCon(equipoId);
  }

  /** Años con partidos cerrados en los equipos visibles de la academia. */
  temporadasDeAcademia(
    academiaId: string,
    equiposVisibles?: readonly string[] | null,
  ): Promise<number[]> {
    if (equiposVisibles) {
      return this.ambitos.temporadasConEquipos(equiposVisibles);
    }
    return this.ambitos.temporadasDeAcademia(academiaId);
  }

  /** Estadísticas completas de un equipo para la temporada (mismo motor que `/stats`). */
  async estadisticasEquipo(
    equipoId: string,
    temporada: number = temporadaActual(),
  ): Promise<EstadisticasEquipoPanel> {
    const [datos, temporadasDisponibles] = await Promise.all([
      this.ambitos.datosDe(equipoId, temporada, { tipo: 'temporada' }),
      this.ambitos.temporadasCon(equipoId),
    ]);
    let ganados = 0;
    let empatados = 0;
    let perdidos = 0;
    let golesFavor = 0;
    let golesContra = 0;

    for (const p of datos.partidos) {
      const propio = p.marcadorPropioConfirmado ?? p.marcadorPropio;
      const rival = p.marcadorRivalConfirmado ?? p.marcadorRival;
      golesFavor += propio;
      golesContra += rival;
      if (propio > rival) ganados++;
      else if (propio < rival) perdidos++;
      else empatados++;
    }

    return {
      temporada,
      temporadasDisponibles,
      resumen: {
        partidos: datos.partidos.length,
        ganados,
        empatados,
        perdidos,
        golesFavor,
        golesContra,
      },
      jugadores: datos.filas,
      partidos: datos.partidos.map((p) => ({
        id: p.id,
        fecha: p.fecha,
        rival: p.rival,
        competencia: p.competenciaNombre ?? null,
        marcadorPropio: p.marcadorPropioConfirmado ?? p.marcadorPropio,
        marcadorRival: p.marcadorRivalConfirmado ?? p.marcadorRival,
      })),
    };
  }

  /** Alertas de rendimiento/minutos/racha del equipo (mismo motor que `/alertas`). */
  async alertasEquipo(
    equipoId: string,
    temporada: number = temporadaActual(),
  ): Promise<{ temporada: number; temporadasDisponibles: number[]; alertas: Alerta[] }> {
    const [datos, temporadasDisponibles] = await Promise.all([
      this.ambitos.datosDe(equipoId, temporada, { tipo: 'temporada' }),
      this.ambitos.temporadasCon(equipoId),
    ]);

    return { temporada, temporadasDisponibles, alertas: alertasDe(datos) };
  }

  /** Entrenamientos de un equipo con objetivo, ejercicios y presentes. */
  async entrenamientosEquipo(equipoId: string, limite = 20): Promise<EntrenamientoPanel[]> {
    const filas = await this.db.db
      .select({
        id: entrenamientos.id,
        fecha: entrenamientos.fecha,
        objetivo: entrenamientos.objetivo,
        ejercicios: entrenamientos.ejercicios,
        presentes: sql<number>`count(${entrenamientoPresentes.id})::int`,
      })
      .from(entrenamientos)
      .leftJoin(
        entrenamientoPresentes,
        eq(entrenamientoPresentes.entrenamientoId, entrenamientos.id),
      )
      .where(eq(entrenamientos.equipoId, equipoId))
      .groupBy(entrenamientos.id)
      .orderBy(desc(entrenamientos.fecha))
      .limit(limite);

    return filas;
  }

  /** Actualiza objetivo y ejercicios de una sesión de entrenamiento. */
  async actualizarEntrenamiento(
    equipoId: string,
    entrenamientoId: string,
    cambios: { objetivo?: string | null; ejercicios?: string | null },
  ): Promise<EntrenamientoPanel> {
    const set: { objetivo?: string | null; ejercicios?: string | null } = {};
    if (cambios.objetivo !== undefined) set.objetivo = cambios.objetivo?.trim() || null;
    if (cambios.ejercicios !== undefined) set.ejercicios = cambios.ejercicios?.trim() || null;

    const [actualizado] =
      Object.keys(set).length > 0
        ? await this.db.db
            .update(entrenamientos)
            .set(set)
            .where(
              and(eq(entrenamientos.id, entrenamientoId), eq(entrenamientos.equipoId, equipoId)),
            )
            .returning({
              id: entrenamientos.id,
              fecha: entrenamientos.fecha,
              objetivo: entrenamientos.objetivo,
              ejercicios: entrenamientos.ejercicios,
            })
        : await this.db.db
            .select({
              id: entrenamientos.id,
              fecha: entrenamientos.fecha,
              objetivo: entrenamientos.objetivo,
              ejercicios: entrenamientos.ejercicios,
            })
            .from(entrenamientos)
            .where(
              and(eq(entrenamientos.id, entrenamientoId), eq(entrenamientos.equipoId, equipoId)),
            )
            .limit(1);

    if (!actualizado) throw new NotFoundException('Entrenamiento no encontrado');

    const [{ presentes } = { presentes: 0 }] = await this.db.db
      .select({ presentes: sql<number>`count(*)::int` })
      .from(entrenamientoPresentes)
      .where(eq(entrenamientoPresentes.entrenamientoId, entrenamientoId));

    return { ...actualizado, presentes };
  }

  /** Ficha de entrenadores (editores) de la academia con sus equipos y horarios recurrentes. */
  async entrenadores(academiaId: string): Promise<EntrenadorPanel[]> {
    const filas = await this.db.db
      .select({
        usuarioId: usuarios.id,
        nombre: usuarios.nombre,
        equipoId: equipos.id,
        equipoNombre: equipos.nombre,
        sedeNombre: sedes.nombre,
      })
      .from(usuariosEquipos)
      .innerJoin(usuarios, eq(usuarios.id, usuariosEquipos.usuarioId))
      .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
      .leftJoin(sedes, eq(sedes.id, equipos.sedeId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
          eq(usuariosEquipos.rol, 'editor'),
        ),
      )
      .orderBy(asc(usuarios.nombre), asc(equipos.nombre));

    if (filas.length === 0) return [];

    const equipoIds = [...new Set(filas.map((f) => f.equipoId))];
    const diasFilas = await this.db.db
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
      );

    const diasPorEquipo = new Map<string, Set<number>>();
    for (const d of diasFilas) {
      const set = diasPorEquipo.get(d.equipoId) ?? new Set<number>();
      set.add(d.diaSemana);
      diasPorEquipo.set(d.equipoId, set);
    }

    const porUsuario = new Map<string, EntrenadorPanel>();
    for (const f of filas) {
      const actual = porUsuario.get(f.usuarioId) ?? {
        usuarioId: f.usuarioId,
        nombre: f.nombre,
        equipos: [],
      };
      actual.equipos.push({
        id: f.equipoId,
        nombre: f.equipoNombre,
        sede: f.sedeNombre ?? null,
        diasSemana: [...(diasPorEquipo.get(f.equipoId) ?? [])].sort((a, b) => a - b),
      });
      porUsuario.set(f.usuarioId, actual);
    }

    return [...porUsuario.values()];
  }

  async exigirDeAcademia(
    tabla: typeof sedes | typeof categorias,
    id: string,
    academiaId: string,
    que: string,
  ): Promise<void> {
    const [fila] = await this.db.db
      .select({ id: tabla.id })
      .from(tabla)
      .where(and(eq(tabla.id, id), eq(tabla.academiaId, academiaId)))
      .limit(1);

    if (!fila) throw new BadRequestException(`${que} no encontrada en la academia`);
  }

  /** Niños de la academia con equipos, acudientes y estado de pagos. */
  private async ninosCompletos(
    academiaId: string,
    hoy: string,
    personaId?: string,
  ): Promise<NinoPanel[]> {
    const base = personaId
      ? await this.ninos.obtener(academiaId, personaId).then((n) => (n ? [n] : []))
      : await this.ninos.listar(academiaId, hoy);

    if (base.length === 0) return [];

    const ids = base.map((n) => n.personaId);
    const [equiposDe, acudientes, pagosDe, fotosDe, asistenciaDe] = await Promise.all([
      this.equiposPorPersona(academiaId, personaId),
      this.acudientesDe(personaId ? ids : null, academiaId),
      this.pagosPorPersona(academiaId, hoy, personaId),
      this.fotosPorPersona(ids),
      this.asistenciaPorPersona(academiaId, hoy, personaId),
    ]);

    return base.map((n) => {
      const linea = pagosDe.get(n.personaId);
      const estado: EstadoPagos =
        linea && linea.diasAtraso > 0 ? 'mora' : linea?.sueleTarde ? 'riesgo' : 'al_dia';

      return {
        personaId: n.personaId,
        nombre: n.nombre,
        fechaNacimiento: n.fechaNacimiento,
        fotoUrl: urlFotoParaPanel(n.personaId, fotosDe.get(n.personaId)),
        estado: n.estado,
        inactivacionProgramadaPara: n.inactivacionProgramadaPara,
        equipos: equiposDe.get(n.personaId) ?? [],
        acudientes: acudientes.get(n.personaId) ?? [],
        pagos: { estado, saldo: linea?.saldo ?? 0, diasAtraso: linea?.diasAtraso ?? 0 },
        asistencia: asistenciaDe.get(n.personaId) ?? { presentes: 0, total: 0, porcentaje: null },
      };
    });
  }

  private async fotosPorPersona(
    personaIds: readonly string[],
  ): Promise<Map<string, string | null>> {
    if (personaIds.length === 0) return new Map();

    const filas = await this.db.db
      .select({ id: personas.id, fotoUrl: personas.fotoUrl })
      .from(personas)
      .where(inArray(personas.id, [...personaIds]));

    return new Map(filas.map((f) => [f.id, f.fotoUrl]));
  }

  /** Asistencia acumulada por niño en sus equipos activos hasta `hoy`. */
  private async asistenciaPorPersona(
    academiaId: string,
    hoy: string,
    personaId?: string,
  ): Promise<Map<string, AsistenciaNino>> {
    const fichas = await this.db.db
      .select({
        jugadorId: jugadores.id,
        personaId: jugadores.personaId,
        equipoId: jugadores.equipoId,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          eq(jugadores.activo, true),
          personaId ? eq(jugadores.personaId, personaId) : undefined,
        ),
      );

    if (fichas.length === 0) return new Map();

    const equipoIds = [...new Set(fichas.map((f) => f.equipoId))];
    const jugadorIds = fichas.map((f) => f.jugadorId);

    const [totalesEquipo, presentesJugador] = await Promise.all([
      this.db.db
        .select({
          equipoId: entrenamientos.equipoId,
          total: sql<number>`count(*)::int`,
        })
        .from(entrenamientos)
        .where(and(inArray(entrenamientos.equipoId, equipoIds), lte(entrenamientos.fecha, hoy)))
        .groupBy(entrenamientos.equipoId),
      this.db.db
        .select({
          jugadorId: entrenamientoPresentes.jugadorId,
          presentes: sql<number>`count(*)::int`,
        })
        .from(entrenamientoPresentes)
        .innerJoin(entrenamientos, eq(entrenamientos.id, entrenamientoPresentes.entrenamientoId))
        .where(
          and(
            inArray(entrenamientoPresentes.jugadorId, jugadorIds),
            lte(entrenamientos.fecha, hoy),
          ),
        )
        .groupBy(entrenamientoPresentes.jugadorId),
    ]);

    const totalPorEquipo = new Map(totalesEquipo.map((t) => [t.equipoId, t.total]));
    const presentesPorJugador = new Map(presentesJugador.map((p) => [p.jugadorId, p.presentes]));
    const acumulado = new Map<string, { presentes: number; total: number }>();

    for (const f of fichas) {
      if (!f.personaId) continue;
      const actual = acumulado.get(f.personaId) ?? { presentes: 0, total: 0 };
      actual.total += totalPorEquipo.get(f.equipoId) ?? 0;
      actual.presentes += presentesPorJugador.get(f.jugadorId) ?? 0;
      acumulado.set(f.personaId, actual);
    }

    const resultado = new Map<string, AsistenciaNino>();
    for (const [id, { presentes, total }] of acumulado) {
      resultado.set(id, {
        presentes,
        total,
        porcentaje: total > 0 ? Math.min(100, Math.round((presentes / total) * 100)) : null,
      });
    }

    return resultado;
  }

  /**
   * Saldo, atraso y si suele pagar tarde, por niño. Con `personaId` consulta
   * solo ese niño (la ficha); sin él, la cartera de la academia (el directorio).
   */
  private async pagosPorPersona(
    academiaId: string,
    hoy: string,
    personaId?: string,
  ): Promise<Map<string, PagosDeNino>> {
    if (personaId) {
      return new Map([[personaId, await this.cobros.pagosDeNino(academiaId, personaId, hoy)]]);
    }

    const cartera = await this.cobros.cartera(academiaId, hoy);
    const mapa = new Map<string, PagosDeNino>(
      cartera.pendientes.map((l) => [l.personaId, { ...l, sueleTarde: false }]),
    );

    for (const s of cartera.sueleTarde) {
      const linea = mapa.get(s.personaId) ?? { saldo: 0, diasAtraso: 0, sueleTarde: false };
      mapa.set(s.personaId, { ...linea, sueleTarde: true });
    }

    return mapa;
  }

  /** Equipos donde cada niño tiene ficha activa en el equipo. */
  private async equiposPorPersona(
    academiaId: string,
    personaId?: string,
  ): Promise<Map<string, { id: string; nombre: string }[]>> {
    const filas = await this.db.db
      .selectDistinct({ personaId: jugadores.personaId, id: equipos.id, nombre: equipos.nombre })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          eq(jugadores.activo, true),
          personaId ? eq(jugadores.personaId, personaId) : undefined,
        ),
      );
    const mapa = new Map<string, { id: string; nombre: string }[]>();

    for (const f of filas) {
      if (!f.personaId) continue;
      const lista = mapa.get(f.personaId) ?? [];
      lista.push({ id: f.id, nombre: f.nombre });
      mapa.set(f.personaId, lista);
    }

    for (const lista of mapa.values()) {
      lista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
    }

    return mapa;
  }

  /** Acudientes por niño: de los ids dados o, con `null`, de toda la academia. */
  async acudientesDe(
    personaIds: string[] | null,
    academiaId?: string,
  ): Promise<Map<string, AcudientePanel[]>> {
    const filas = await this.db.db
      .select({
        personaId: acudientesContacto.personaId,
        id: acudientesContacto.id,
        nombre: acudientesContacto.nombre,
        celular: acudientesContacto.celular,
        parentesco: acudientesContacto.parentesco,
        principal: acudientesContacto.principal,
        usuarioId: acudientesContacto.usuarioId,
      })
      .from(acudientesContacto)
      .innerJoin(personas, eq(personas.id, acudientesContacto.personaId))
      .where(
        personaIds
          ? inArray(acudientesContacto.personaId, personaIds)
          : eq(personas.academiaId, academiaId ?? ''),
      )
      .orderBy(asc(acudientesContacto.creadoEn), asc(acudientesContacto.nombre));
    const sinEntrar = filas.filter((f) => !f.usuarioId).map((f) => f.id);
    const invitaciones = new Map(
      sinEntrar.length === 0
        ? []
        : (
            await this.db.db
              .selectDistinctOn([acudientesInvitaciones.acudienteId])
              .from(acudientesInvitaciones)
              .where(inArray(acudientesInvitaciones.acudienteId, sinEntrar))
              .orderBy(acudientesInvitaciones.acudienteId, desc(acudientesInvitaciones.creadoEn))
          ).map((i) => [i.acudienteId, resumenInvitacion(i)] as const),
    );
    const mapa = new Map<string, AcudientePanel[]>();

    for (const { personaId, usuarioId, ...a } of filas) {
      const lista = mapa.get(personaId) ?? [];
      lista.push({
        ...a,
        vinculado: usuarioId !== null,
        invitacion: invitaciones.get(a.id) ?? null,
      });
      mapa.set(personaId, lista);
    }
    for (const lista of mapa.values()) {
      if (!lista.some((a) => a.principal)) lista[0].principal = true;
    }

    return mapa;
  }

  private async entrenadoresPorEquipo(equipoIds: string[]): Promise<Map<string, string[]>> {
    if (equipoIds.length === 0) return new Map();

    const [filasLegacy, filasPersonal] = await Promise.all([
      this.db.db
        .select({
          equipoId: usuariosEquipos.equipoId,
          usuarioId: usuariosEquipos.usuarioId,
          nombre: usuarios.nombre,
        })
        .from(usuariosEquipos)
        .innerJoin(usuarios, eq(usuarios.id, usuariosEquipos.usuarioId))
        .where(
          // El entrenador es el editor del equipo; el admin suele ser el director
          // y aparecería en todos.
          and(inArray(usuariosEquipos.equipoId, equipoIds), eq(usuariosEquipos.rol, 'editor')),
        )
        .orderBy(asc(usuarios.nombre)),
      this.db.db
        .select({
          equipoId: academiaPersonalEquipos.equipoId,
          usuarioId: academiaPersonal.usuarioId,
          nombre: academiaPersonal.nombre,
          estado: academiaPersonal.estado,
        })
        .from(academiaPersonalEquipos)
        .innerJoin(academiaPersonal, eq(academiaPersonal.id, academiaPersonalEquipos.personalId))
        .where(
          and(
            inArray(academiaPersonalEquipos.equipoId, equipoIds),
            eq(academiaPersonalEquipos.rolEquipo, 'editor'),
            inArray(academiaPersonal.estado, ['activo', 'pendiente']),
          ),
        )
        .orderBy(asc(academiaPersonal.nombre)),
    ]);

    const mapa = new Map<string, string[]>();
    const usuariosPorEquipo = new Map<string, Set<string>>();

    for (const f of filasPersonal) {
      const etiqueta = f.estado === 'pendiente' ? `${f.nombre} (pendiente)` : f.nombre;
      mapa.set(f.equipoId, [...(mapa.get(f.equipoId) ?? []), etiqueta]);
      if (f.usuarioId) {
        const vistos = usuariosPorEquipo.get(f.equipoId) ?? new Set<string>();
        vistos.add(f.usuarioId);
        usuariosPorEquipo.set(f.equipoId, vistos);
      }
    }

    for (const f of filasLegacy) {
      if (usuariosPorEquipo.get(f.equipoId)?.has(f.usuarioId)) continue;
      mapa.set(f.equipoId, [...(mapa.get(f.equipoId) ?? []), f.nombre]);
    }

    return mapa;
  }
}

/** En qué pestaña del directorio va un niño. */
export function pestanaDe(
  n: Pick<NinoPanel, 'estado' | 'inactivacionProgramadaPara'>,
): PestanaNinos {
  if (n.estado !== 'activo') return 'inactivos';

  return n.inactivacionProgramadaPara ? 'salida' : 'activos';
}
