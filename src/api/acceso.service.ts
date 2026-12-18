import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { academias, equipos, jugadores, usuariosEquipos } from '../db/schema';
import { MembresiasService } from '../identidad/membresias.service';
import { cumpleRol, type Rol } from '../identidad/roles';
import type { AmbitoEscrituraAcademia, MotivoBloqueoInvitada } from '../torneos/invitada';

export type ValidadorInvitada = (
  academiaId: string,
  ambito: AmbitoEscrituraAcademia,
  equipoIds?: string | readonly string[],
) => Promise<MotivoBloqueoInvitada | null>;

export interface AccesoAcademia {
  academiaId: string;
  academiaNombre: string;
  /** El rol más alto que tiene en algún equipo de la academia. */
  rol: Rol;
  /** Equipos donde tiene rol directo (el admin ve todos igual). */
  equipoIds: string[];
}

/**
 * Quién puede qué en el panel de la academia. Cuenta solo el rol directo en
 * `usuarios_equipos`: ser papá de un jugador no abre el panel de la academia
 * (eso es la cara "familia", en `/familia/*`).
 */
@Injectable()
export class AccesoService {
  private validadorInvitada?: ValidadorInvitada;

  constructor(
    private readonly db: DbService,
    private readonly membresias: MembresiasService,
  ) {}

  registrarValidadorInvitada(fn: ValidadorInvitada): void {
    this.validadorInvitada = fn;
  }

  /** Las academias donde el usuario tiene algún rol directo. */
  async academiasDe(usuarioId: string): Promise<AccesoAcademia[]> {
    const filas = await this.db.db
      .select({
        academiaId: academias.id,
        academiaNombre: academias.nombre,
        equipoId: equipos.id,
        rol: usuariosEquipos.rol,
      })
      .from(usuariosEquipos)
      .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
      .innerJoin(academias, eq(academias.id, equipos.academiaId))
      .where(eq(usuariosEquipos.usuarioId, usuarioId));

    const porAcademia = new Map<string, AccesoAcademia>();

    for (const f of filas) {
      const actual = porAcademia.get(f.academiaId);

      if (!actual) {
        porAcademia.set(f.academiaId, {
          academiaId: f.academiaId,
          academiaNombre: f.academiaNombre,
          rol: f.rol,
          equipoIds: [f.equipoId],
        });
        continue;
      }

      actual.equipoIds.push(f.equipoId);
      if (cumpleRol(f.rol, actual.rol)) actual.rol = f.rol;
    }

    return [...porAcademia.values()].sort((a, b) =>
      a.academiaNombre.localeCompare(b.academiaNombre),
    );
  }

  /**
   * Exige un rol mínimo en la academia. Sin ningún rol responde 404 (no
   * revela que la academia existe); con rol menor, 403.
   */
  async exigirAcademia(
    usuarioId: string,
    academiaId: string,
    minimo: Rol,
  ): Promise<AccesoAcademia> {
    const acceso = (await this.academiasDe(usuarioId)).find((a) => a.academiaId === academiaId);

    if (!acceso) throw new NotFoundException('Academia no encontrada');
    if (!cumpleRol(acceso.rol, minimo)) throw new ForbiddenException('No tienes permiso para esto');

    return acceso;
  }

  /**
   * Como `exigirAcademia`, y además que no esté en solo lectura (factura sin pagar)
   * ni bloqueada por el ciclo de academia invitada (`plan_invitado`, `invitada_cierre`,
   * `invitada_historial`).
   */
  async exigirEscritura(
    usuarioId: string,
    academiaId: string,
    minimo: Rol,
    ambito: AmbitoEscrituraAcademia = 'general',
    equipoIds?: string | readonly string[],
  ): Promise<AccesoAcademia> {
    const acceso = await this.exigirAcademia(usuarioId, academiaId, minimo);

    if (this.validadorInvitada) {
      const bloqueo = await this.validadorInvitada(academiaId, ambito, equipoIds);
      if (bloqueo) {
        throw new ForbiddenException({
          message: bloqueo.mensaje,
          codigo: bloqueo.codigo,
          etapa: bloqueo.etapa,
        });
      }
    }

    if (await this.membresias.academiaEnSoloLectura(academiaId)) {
      throw new ForbiddenException(
        'La academia está en solo lectura hasta pagar la factura de Yako',
      );
    }

    return acceso;
  }

  /**
   * Igual que `exigirEscritura`, pero evalúa el ámbito `'equipo'` contra todos
   * los equipos del niño en la academia: en `plan_invitado` permite gestionar
   * niños que juegan en el equipo inscrito al torneo.
   */
  async exigirEscrituraNino(
    usuarioId: string,
    academiaId: string,
    personaId: string,
    minimo: Rol,
  ): Promise<AccesoAcademia> {
    const fichas = await this.db.db
      .select({ equipoId: jugadores.equipoId })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(eq(jugadores.personaId, personaId), eq(equipos.academiaId, academiaId)));

    return this.exigirEscritura(
      usuarioId,
      academiaId,
      minimo,
      'equipo',
      fichas.map((f) => f.equipoId),
    );
  }

  /**
   * Exige poder ver un equipo: rol directo en él con el mínimo pedido, o ser
   * admin de su academia. Devuelve la academia del equipo.
   */
  async exigirEquipo(
    usuarioId: string,
    equipoId: string,
    minimo: Rol,
  ): Promise<{ academiaId: string }> {
    const [equipo] = await this.db.db
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, equipoId))
      .limit(1);

    const acceso = equipo
      ? (await this.academiasDe(usuarioId)).find((a) => a.academiaId === equipo.academiaId)
      : undefined;

    if (!equipo || !acceso) throw new NotFoundException('Equipo no encontrado');
    if (acceso.rol === 'admin') return equipo;

    const [directo] = await this.db.db
      .select({ rol: usuariosEquipos.rol })
      .from(usuariosEquipos)
      .where(and(eq(usuariosEquipos.usuarioId, usuarioId), eq(usuariosEquipos.equipoId, equipoId)))
      .limit(1);

    if (!directo) throw new NotFoundException('Equipo no encontrado');
    if (!cumpleRol(directo.rol, minimo))
      throw new ForbiddenException('No tienes permiso para esto');

    return equipo;
  }

  /**
   * Como `exigirEquipo`, pero admite una sesión de invitado temporal solo para
   * lectura (`minimo === 'viewer'`) sobre su único equipo asignado.
   */
  async exigirEquipoSesion(
    sesion: { usuarioId: string; cara: 'academia' | 'familia'; equipoInvitadoId?: string | null },
    equipoId: string,
    minimo: Rol,
    escritura = false,
  ): Promise<{ academiaId: string }> {
    if (sesion.cara !== 'academia') {
      throw new ForbiddenException('Entra con la cara de academia');
    }

    if (sesion.equipoInvitadoId) {
      if (sesion.equipoInvitadoId !== equipoId) {
        throw new NotFoundException('Equipo no encontrado');
      }
      if (escritura || minimo !== 'viewer') {
        throw new ForbiddenException('El acceso de invitado es de solo lectura');
      }

      const [equipo] = await this.db.db
        .select({ academiaId: equipos.academiaId })
        .from(equipos)
        .where(eq(equipos.id, equipoId))
        .limit(1);

      if (!equipo) throw new NotFoundException('Equipo no encontrado');

      return equipo;
    }

    const equipo = await this.exigirEquipo(sesion.usuarioId, equipoId, minimo);

    if (escritura && this.validadorInvitada) {
      const bloqueo = await this.validadorInvitada(equipo.academiaId, 'equipo', equipoId);
      if (bloqueo) {
        throw new ForbiddenException({
          message: bloqueo.mensaje,
          codigo: bloqueo.codigo,
          etapa: bloqueo.etapa,
        });
      }
    }

    if (escritura && (await this.membresias.academiaEnSoloLectura(equipo.academiaId))) {
      throw new ForbiddenException(
        'La academia está en solo lectura hasta pagar la factura de Yako',
      );
    }

    return equipo;
  }
}
