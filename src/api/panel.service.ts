import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte, ne, notInArray, sql } from 'drizzle-orm';
import { CobrosService } from '../cobros/cobros.service';
import { DbService } from '../db/db.service';
import {
  acudientesContacto,
  categorias,
  entrenamientoPresentes,
  entrenamientos,
  equipos,
  jugadores,
  personas,
  sedes,
  usuarios,
  usuariosEquipos,
} from '../db/schema';
import { condicionJugadorVisible } from '../jugadores/visibilidad';
import { type EstadoNino, NinosService } from '../ninos/ninos.service';
import { hoyLocal } from '../partidos/fechas';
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
  pagina?: number;
}

export interface AcudientePanel {
  id: string;
  nombre: string;
  celular: string;
  parentesco: string | null;
  /** Ya entró a Yako con ese número y quedó vinculado. */
  vinculado: boolean;
}

export interface NinoPanel {
  personaId: string;
  nombre: string;
  estado: EstadoNino;
  inactivacionProgramadaPara: string | null;
  equipos: { id: string; nombre: string }[];
  acudientes: AcudientePanel[];
  pagos: { estado: EstadoPagos; saldo: number; diasAtraso: number };
}

export interface DirectorioNinos extends Pagina<NinoPanel> {
  conteos: Record<PestanaNinos, number>;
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

/** Máximo de acudientes por niño: alcanza para papá, mamá y dos más. */
export const MAX_ACUDIENTES = 4;

const SESIONES_RECIENTES = 12;

/** El nombre sin espacios sobrantes; vacío es un error (el DTO ya recorta). */
function nombreLimpio(nombre: string): string {
  const limpio = nombre.trim();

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
    private readonly ninos: NinosService,
    private readonly cobros: CobrosService,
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

  /** Directorio de niños: pestañas, filtros, búsqueda y página de 25. */
  async directorio(
    academiaId: string,
    filtros: FiltrosNinos,
    hoy: string = hoyLocal(),
  ): Promise<DirectorioNinos> {
    const todos = await this.ninosCompletos(academiaId, hoy);
    const pestana = filtros.pestana ?? 'activos';
    const conteos: Record<PestanaNinos, number> = { activos: 0, salida: 0, inactivos: 0 };

    for (const n of todos) conteos[pestanaDe(n)]++;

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
    if (lista.length > MAX_ACUDIENTES) {
      throw new BadRequestException(`Máximo ${MAX_ACUDIENTES} acudientes por niño`);
    }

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

      await tx.delete(acudientesContacto).where(
        and(
          eq(acudientesContacto.personaId, personaId),
          limpios.length
            ? notInArray(
                acudientesContacto.celular,
                limpios.map((a) => a.celular),
              )
            : undefined,
        ),
      );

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
      .where(and(eq(equipos.id, equipoId), eq(equipos.academiaId, academiaId)))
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

  private async exigirDeAcademia(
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
    const [equiposDe, acudientes, pagosDe] = await Promise.all([
      this.equiposPorPersona(academiaId, personaId),
      this.acudientesDe(personaId ? ids : null, academiaId),
      this.pagosPorPersona(academiaId, hoy, personaId),
    ]);

    return base.map((n) => {
      const linea = pagosDe.get(n.personaId);
      const estado: EstadoPagos =
        linea && linea.diasAtraso > 0 ? 'mora' : linea?.sueleTarde ? 'riesgo' : 'al_dia';

      return {
        personaId: n.personaId,
        nombre: n.nombre,
        estado: n.estado,
        inactivacionProgramadaPara: n.inactivacionProgramadaPara,
        equipos: equiposDe.get(n.personaId) ?? [],
        acudientes: acudientes.get(n.personaId) ?? [],
        pagos: { estado, saldo: linea?.saldo ?? 0, diasAtraso: linea?.diasAtraso ?? 0 },
      };
    });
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
  private async acudientesDe(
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
    const mapa = new Map<string, AcudientePanel[]>();

    for (const { personaId, usuarioId, ...a } of filas) {
      const lista = mapa.get(personaId) ?? [];
      lista.push({ ...a, vinculado: usuarioId !== null });
      mapa.set(personaId, lista);
    }

    return mapa;
  }

  private async entrenadoresPorEquipo(equipoIds: string[]): Promise<Map<string, string[]>> {
    if (equipoIds.length === 0) return new Map();

    const filas = await this.db.db
      .select({ equipoId: usuariosEquipos.equipoId, nombre: usuarios.nombre })
      .from(usuariosEquipos)
      .innerJoin(usuarios, eq(usuarios.id, usuariosEquipos.usuarioId))
      .where(
        // El entrenador es el editor del equipo; el admin suele ser el director
        // y aparecería en todos.
        and(inArray(usuariosEquipos.equipoId, equipoIds), eq(usuariosEquipos.rol, 'editor')),
      )
      .orderBy(asc(usuarios.nombre));
    const mapa = new Map<string, string[]>();

    for (const f of filas) mapa.set(f.equipoId, [...(mapa.get(f.equipoId) ?? []), f.nombre]);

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
