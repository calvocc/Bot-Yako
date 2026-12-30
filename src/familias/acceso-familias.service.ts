import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { SesionActiva } from '../api/sesiones.service';
import { DbService } from '../db/db.service';
import { equipos, equiposFamilia, familiasEquipo, jugadores } from '../db/schema';
import { hoyLocal } from '../partidos/fechas';
import { planVigenteDePersonas } from './plan-vigente';

export type PlanFamilia = 'jugador' | 'equipo';

/** Lo que puede una persona en un equipo de familias. */
export interface PermisoFamilia {
  equipoId: string;
  academiaId: string;
  nombre: string;
  /** Lo creó: confirma familias y arregla la lista. */
  dueno: boolean;
  /** `jugador`: anota y ve lo de su hijo y el marcador. `equipo`: lo de todos. */
  plan: PlanFamilia;
  /** Sus hijos en este equipo. */
  hijos: ReadonlySet<string>;
  /** Se juntó con otro: aquí ya no se anota. */
  unidoA: string | null;
}

/**
 * La única puerta a un equipo de familias. Se pregunta en cada petición: a quien el
 * dueño quitó, o todavía no ha confirmado, no le abre.
 */
@Injectable()
export class AccesoFamiliasService {
  constructor(private readonly db: DbService) {}

  /** `null`: no es un equipo de familias, o esa persona no está en él. */
  async permisoDe(usuarioId: string, equipoId: string): Promise<PermisoFamilia | null> {
    const [[equipo], suyos] = await Promise.all([
      this.db.db
        .select({
          academiaId: equipos.academiaId,
          nombre: equipos.nombre,
          duenoId: equiposFamilia.duenoId,
          unidoA: equiposFamilia.unidoA,
        })
        .from(equiposFamilia)
        .innerJoin(equipos, eq(equipos.id, equiposFamilia.equipoId))
        .where(and(eq(equiposFamilia.equipoId, equipoId), isNull(equipos.archivadoEn))),
      this.db.db
        .select({
          jugadorId: jugadores.id,
          personaId: jugadores.personaId,
        })
        .from(familiasEquipo)
        .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
        .where(
          and(
            eq(familiasEquipo.equipoId, equipoId),
            eq(familiasEquipo.usuarioId, usuarioId),
            eq(familiasEquipo.estado, 'confirmada'),
            eq(jugadores.activo, true),
          ),
        ),
    ]);
    if (!equipo) return null;
    const { duenoId, ...datos } = equipo;
    const dueno = duenoId === usuarioId;
    if (!dueno && suyos.length === 0) return null;
    const hoy = hoyLocal();
    const personaIds = suyos.map((s) => s.personaId).filter((id): id is string => id !== null);
    const vigentes = await planVigenteDePersonas(this.db.db, personaIds, hoy);
    // Solo otorga vista de Equipo cuando hay un plan Equipo pagado y vigente hoy (fuente única).
    const verTodo =
      suyos.length === 0 || personaIds.some((pid) => vigentes.get(pid)?.planActivo === 'equipo');

    return {
      ...datos,
      equipoId,
      dueno,
      plan: verTodo ? 'equipo' : 'jugador',
      hijos: new Set(suyos.map((s) => s.jugadorId)),
    };
  }

  async exigir(
    sesion: SesionActiva,
    equipoId: string,
    { dueno = false, escritura = false }: { dueno?: boolean; escritura?: boolean } = {},
  ): Promise<PermisoFamilia> {
    const permiso = sesion.invitadoId ? null : await this.permisoDe(sesion.usuarioId, equipoId);
    if (!permiso) throw new NotFoundException('Equipo no encontrado');
    if (dueno && !permiso.dueno) {
      throw new ForbiddenException('Eso lo hace quien creó el equipo');
    }
    if (escritura) exigirSinJuntar(permiso);

    return permiso;
  }

  /**
   * Los niños cuya familia no dejó mostrar el nombre a las demás. Si ya no tiene
   * familia en el equipo, vale lo último que decidió la que salió.
   */
  async sinNombre(equipoId: string): Promise<Set<string>> {
    const filas = await this.db.db
      .select({
        jugadorId: familiasEquipo.jugadorId,
        estado: familiasEquipo.estado,
        mostrar: familiasEquipo.mostrarAlEquipo,
      })
      .from(familiasEquipo)
      .where(
        and(
          eq(familiasEquipo.equipoId, equipoId),
          inArray(familiasEquipo.estado, ['confirmada', 'retirada']),
        ),
      )
      .orderBy(asc(familiasEquipo.decididaEn));
    const porNino = new Map<string | null, typeof filas>();
    for (const f of filas) porNino.set(f.jugadorId, [...(porNino.get(f.jugadorId) ?? []), f]);

    return new Set(
      [...porNino].flatMap(([jugadorId, suyas]) => {
        const estan = suyas.filter((f) => f.estado === 'confirmada');
        const deciden = estan.length > 0 ? estan : suyas.slice(-1);

        return jugadorId && deciden.some((f) => !f.mostrar) ? [jugadorId] : [];
      }),
    );
  }

  /**
   * Si este equipo se juntó con otro, el de más adelante donde esa persona ya está.
   * `null`: todavía no la confirman allá, y este es el único que puede ver.
   */
  async sigueEn(
    usuarioId: string,
    { equipoId, unidoA }: Pick<PermisoFamilia, 'equipoId' | 'unidoA'>,
  ): Promise<{ id: string; nombre: string } | null> {
    const vistos = new Set([equipoId]);
    let ultimo: { id: string; nombre: string } | null = null;
    for (let id = unidoA; id && !vistos.has(id);) {
      vistos.add(id);
      const permiso = await this.permisoDe(usuarioId, id);
      if (permiso) {
        ultimo = { id, nombre: permiso.nombre };
        id = permiso.unidoA;
      } else {
        const [fila] = await this.db.db
          .select({ unidoA: equiposFamilia.unidoA })
          .from(equiposFamilia)
          .where(eq(equiposFamilia.equipoId, id));
        id = fila?.unidoA ?? null;
      }
    }

    return ultimo;
  }
}

export function exigirSinJuntar({ unidoA }: PermisoFamilia): void {
  if (unidoA) throw new ConflictException('Este equipo ya se juntó con otro. Anota en ese.');
}

/** «El 7», o «Un compañero» si tampoco tiene número. */
export const sinSuNombre = (dorsal: number | null): string =>
  dorsal === null ? 'Un compañero' : `El ${dorsal}`;

/** El nombre de un niño como lo ve esta persona. */
export function nombreVisible(
  { hijos }: Pick<PermisoFamilia, 'hijos'>,
  ocultos: ReadonlySet<string>,
  nino: { id: string; nombre: string; dorsal: number | null },
): string {
  return ocultos.has(nino.id) && !hijos.has(nino.id) ? sinSuNombre(nino.dorsal) : nino.nombre;
}
