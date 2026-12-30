import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { SesionActiva } from '../api/sesiones.service';
import { DbService } from '../db/db.service';
import { equipos, equiposFamilia, familiasEquipo, jugadores, planesNino } from '../db/schema';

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
        .select({ jugadorId: jugadores.id, plan: planesNino.plan })
        .from(familiasEquipo)
        .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
        .leftJoin(planesNino, eq(planesNino.personaId, jugadores.personaId))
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
    // El dueño sin un hijo en la lista la sigue llevando.
    const verTodo = suyos.length === 0 || suyos.some((s) => s.plan === 'equipo');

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

  /** Los niños cuya familia no dejó mostrar el nombre a las demás. */
  async sinNombre(equipoId: string): Promise<Set<string>> {
    const filas = await this.db.db
      .select({ jugadorId: familiasEquipo.jugadorId })
      .from(familiasEquipo)
      .where(
        and(
          eq(familiasEquipo.equipoId, equipoId),
          eq(familiasEquipo.estado, 'confirmada'),
          eq(familiasEquipo.mostrarAlEquipo, false),
        ),
      );

    return new Set(filas.flatMap((f) => f.jugadorId ?? []));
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
