import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  academiaPersonal,
  academiaPersonalEquipos,
  academias,
  comunidadBloqueosGraves,
  equipos,
  jugadores,
  usuariosEquipos,
} from '../db/schema';
import { MembresiasService } from '../identidad/membresias.service';
import { cumpleRol, type Rol } from '../identidad/roles';
import {
  type PermisoModulo,
  permisosDeFicha,
  permisosPorRolHeredado,
  rolEfectivoDePersonal,
} from '../personal/permisos';
import type { AmbitoEscrituraAcademia, MotivoBloqueoInvitada } from '../torneos/invitada';
import type { SeccionInvitado } from './invitado-secciones';
import type { SesionActiva } from './sesiones.service';

export type ValidadorInvitada = (
  academiaId: string,
  ambito: AmbitoEscrituraAcademia,
  equipoIds?: string | readonly string[],
) => Promise<MotivoBloqueoInvitada | null>;

export interface AccesoAcademia {
  academiaId: string;
  academiaNombre: string;
  /** Rol de compatibilidad (`admin` | `editor` | `viewer`). */
  rol: Rol;
  /** Permisos granulares habilitados por módulo en esta academia. */
  permisos: PermisoModulo[];
  /** Si es `true`, tiene acceso a todos los equipos actuales y futuros de la academia. */
  todosLosEquipos: boolean;
  /** Cargo descriptivo si proviene de `academia_personal`. */
  cargo: string | null;
  /** ID de ficha en `academia_personal` si existe. */
  personalId: string | null;
  /** Equipos donde tiene acceso asignado (si `todosLosEquipos` es `true`, puede ver todos). */
  equipoIds: string[];
  /** Rol por equipo cuando está explícitamente asignado. */
  rolPorEquipo: Record<string, Rol>;
}

/** Se sigue mirando su historia, pero no se le escribe hasta recuperarlo. */
export const equipoArchivado = () =>
  new ConflictException({
    message: 'Ese equipo está archivado: recupéralo para cambiarlo',
    codigo: 'equipo_archivado',
  });

/**
 * Quién puede qué en el panel de la academia. Combina las fichas explícitas de
 * `academia_personal` (con matriz de permisos personalizable) con los roles
 * directos heredados en `usuarios_equipos` (retrocompatibilidad regla §0).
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

  /** Las academias donde el usuario tiene acceso activo (por personal o rol directo). */
  async academiasDe(usuarioId: string): Promise<AccesoAcademia[]> {
    const [bloqueoGrave, filasPersonal, filasLegacy, asignaciones] = await Promise.all([
      this.db.db
        .select({ id: comunidadBloqueosGraves.id })
        .from(comunidadBloqueosGraves)
        .where(
          and(
            eq(comunidadBloqueosGraves.usuarioId, usuarioId),
            isNull(comunidadBloqueosGraves.levantadoEn),
          ),
        )
        .limit(1),
      this.db.db
        .select({
          personalId: academiaPersonal.id,
          academiaId: academias.id,
          academiaNombre: academias.nombre,
          estado: academiaPersonal.estado,
          rolBase: academiaPersonal.rolBase,
          todosLosEquipos: academiaPersonal.todosLosEquipos,
          permisos: academiaPersonal.permisos,
          cargo: academiaPersonal.cargo,
        })
        .from(academiaPersonal)
        .innerJoin(academias, eq(academias.id, academiaPersonal.academiaId))
        .where(eq(academiaPersonal.usuarioId, usuarioId)),
      this.db.db
        .select({
          academiaId: academias.id,
          academiaNombre: academias.nombre,
          equipoId: equipos.id,
          archivadoEn: equipos.archivadoEn,
          rol: usuariosEquipos.rol,
        })
        .from(usuariosEquipos)
        .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
        .innerJoin(academias, eq(academias.id, equipos.academiaId))
        .where(eq(usuariosEquipos.usuarioId, usuarioId)),
      this.db.db
        .select({
          personalId: academiaPersonalEquipos.personalId,
          equipoId: academiaPersonalEquipos.equipoId,
          rolEquipo: academiaPersonalEquipos.rolEquipo,
          archivadoEn: equipos.archivadoEn,
        })
        .from(academiaPersonalEquipos)
        .innerJoin(equipos, eq(equipos.id, academiaPersonalEquipos.equipoId))
        .innerJoin(academiaPersonal, eq(academiaPersonal.id, academiaPersonalEquipos.personalId))
        .where(eq(academiaPersonal.usuarioId, usuarioId)),
    ]);

    // Un bloqueo grave activo corta acceso en todas las academias sin alterar fichas ajenas.
    if (bloqueoGrave.length > 0) return [];

    const asigPorPersonal = new Map<string, typeof asignaciones>();
    for (const a of asignaciones) {
      const lista = asigPorPersonal.get(a.personalId) ?? [];
      lista.push(a);
      asigPorPersonal.set(a.personalId, lista);
    }

    const porAcademia = new Map<string, AccesoAcademia>();
    const academiasConFicha = new Set<string>();

    for (const p of filasPersonal) {
      academiasConFicha.add(p.academiaId);
      // Si su ficha en esta academia está suspendida o pendiente, no tiene acceso
      if (p.estado !== 'activo') continue;

      const permisos = permisosDeFicha(p);
      const asigs = asigPorPersonal.get(p.personalId) ?? [];
      const rolPorEquipo: Record<string, Rol> = {};
      const equipoIds: string[] = [];
      for (const a of asigs) {
        if (!a.archivadoEn) equipoIds.push(a.equipoId);
        rolPorEquipo[a.equipoId] = a.rolEquipo;
      }

      porAcademia.set(p.academiaId, {
        academiaId: p.academiaId,
        academiaNombre: p.academiaNombre,
        rol: rolEfectivoDePersonal(p.rolBase, permisos, p.todosLosEquipos),
        permisos,
        todosLosEquipos: p.todosLosEquipos,
        cargo: p.cargo,
        personalId: p.personalId,
        equipoIds,
        rolPorEquipo,
      });
    }

    // Retrocompatibilidad: usuarios existentes en `usuarios_equipos` sin ficha explícita
    for (const f of filasLegacy) {
      if (academiasConFicha.has(f.academiaId)) continue;
      const actual = porAcademia.get(f.academiaId);

      if (!actual) {
        porAcademia.set(f.academiaId, {
          academiaId: f.academiaId,
          academiaNombre: f.academiaNombre,
          rol: f.rol,
          permisos: permisosPorRolHeredado(f.rol),
          todosLosEquipos: f.rol === 'admin',
          cargo: null,
          personalId: null,
          equipoIds: f.archivadoEn ? [] : [f.equipoId],
          rolPorEquipo: { [f.equipoId]: f.rol },
        });
        continue;
      }

      if (!f.archivadoEn) actual.equipoIds.push(f.equipoId);
      actual.rolPorEquipo[f.equipoId] = f.rol;
      if (cumpleRol(f.rol, actual.rol)) {
        actual.rol = f.rol;
        actual.permisos = permisosPorRolHeredado(f.rol);
        actual.todosLosEquipos = f.rol === 'admin';
      }
    }

    return [...porAcademia.values()].sort((a, b) =>
      a.academiaNombre.localeCompare(b.academiaNombre),
    );
  }

  /**
   * Exige un rol mínimo en la academia. Sin ningún acceso responde 404 (no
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
   * Exige un permiso granular de módulo en la academia.
   * Si `escritura` es `true`, valida además reglas de academia invitada y solo lectura.
   */
  async exigirPermiso(
    usuarioId: string,
    academiaId: string,
    permiso: PermisoModulo,
    opciones: {
      escritura?: boolean;
      ambito?: AmbitoEscrituraAcademia;
      equipoIds?: string | readonly string[];
    } = {},
  ): Promise<AccesoAcademia> {
    const acceso = (await this.academiasDe(usuarioId)).find((a) => a.academiaId === academiaId);

    if (!acceso) throw new NotFoundException('Academia no encontrada');
    if (!acceso.permisos.includes(permiso)) {
      throw new ForbiddenException('No tienes permiso para este módulo');
    }

    if (opciones.escritura) {
      await this.validarEscrituraAcademia(
        academiaId,
        opciones.ambito ?? 'general',
        opciones.equipoIds,
      );
    }

    return acceso;
  }

  /**
   * Como `exigirAcademia`, y además que no esté en solo lectura (factura sin pagar)
   * ni bloqueada por el ciclo de academia invitada.
   */
  async exigirEscritura(
    usuarioId: string,
    academiaId: string,
    minimo: Rol,
    ambito: AmbitoEscrituraAcademia = 'general',
    equipoIds?: string | readonly string[],
  ): Promise<AccesoAcademia> {
    const acceso = await this.exigirAcademia(usuarioId, academiaId, minimo);
    await this.validarEscrituraAcademia(academiaId, ambito, equipoIds);
    return acceso;
  }

  /** Que la academia no esté en solo lectura ni bloqueada por el ciclo de invitada. */
  async validarEscrituraAcademia(
    academiaId: string,
    ambito: AmbitoEscrituraAcademia,
    equipoIds?: string | readonly string[],
  ): Promise<void> {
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
  }

  /**
   * Valida permiso sobre un niño específico (`ninos_ver` o `ninos_editar`).
   * Si el miembro no tiene `todosLosEquipos`, exige que el niño juegue en alguno
   * de sus equipos asignados.
   */
  async exigirAccesoNino(
    usuarioId: string,
    academiaId: string,
    personaId: string,
    permiso: 'ninos_ver' | 'ninos_editar',
    escritura = false,
  ): Promise<AccesoAcademia> {
    const fichas = await this.db.db
      .select({ equipoId: jugadores.equipoId })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(eq(jugadores.personaId, personaId), eq(equipos.academiaId, academiaId)));

    const equipoIdsNino = fichas.map((f) => f.equipoId);
    const acceso = await this.exigirPermiso(usuarioId, academiaId, permiso, {
      escritura,
      ambito: 'equipo',
      equipoIds: equipoIdsNino,
    });

    if (!acceso.todosLosEquipos) {
      const permitidos = new Set(acceso.equipoIds);
      const coincide = equipoIdsNino.some((id) => permitidos.has(id));
      if (!coincide) throw new NotFoundException('Niño no encontrado');
    }

    return acceso;
  }

  /** Alias retrocompatible para escritura de niños (respaldado por `ninos_editar`). */
  async exigirEscrituraNino(
    usuarioId: string,
    academiaId: string,
    personaId: string,
  ): Promise<AccesoAcademia> {
    return this.exigirAccesoNino(usuarioId, academiaId, personaId, 'ninos_editar', true);
  }

  /**
   * Exige poder ver o editar un equipo: acceso en la academia (`todosLosEquipos`
   * o asignado al equipo) + permiso `equipos_ver` (o `equipos_editar` si `minimo !== 'viewer'`).
   */
  async exigirEquipo(
    usuarioId: string,
    equipoId: string,
    minimo: Rol,
  ): Promise<{ academiaId: string }> {
    const [[fila], accesos] = await Promise.all([
      this.db.db
        .select({ academiaId: equipos.academiaId, archivadoEn: equipos.archivadoEn })
        .from(equipos)
        .where(eq(equipos.id, equipoId))
        .limit(1),
      this.academiasDe(usuarioId),
    ]);
    const acceso = accesos.find((a) => a.academiaId === fila?.academiaId);

    if (!fila || !acceso) throw new NotFoundException('Equipo no encontrado');

    const requiereEditar = minimo !== 'viewer';
    const enUso = () => {
      if (requiereEditar && fila.archivadoEn) throw equipoArchivado();
      return { academiaId: fila.academiaId };
    };
    const permisoNecesario: PermisoModulo = requiereEditar ? 'equipos_editar' : 'equipos_ver';
    if (!acceso.permisos.includes(permisoNecesario) && acceso.rol !== 'admin') {
      throw new ForbiddenException('No tienes permiso para esto');
    }

    if (acceso.todosLosEquipos) {
      if (minimo === 'admin' && acceso.rol !== 'admin') {
        throw new ForbiddenException('No tienes permiso para esto');
      }
      return enUso();
    }

    const rolDirecto = acceso.rolPorEquipo[equipoId];
    if (!rolDirecto) throw new NotFoundException('Equipo no encontrado');
    if (!cumpleRol(rolDirecto, minimo)) {
      throw new ForbiddenException('No tienes permiso para esto');
    }

    return enUso();
  }

  /**
   * Como `exigirEquipo`, pero admite una sesión de invitado temporal solo para
   * lectura (`minimo === 'viewer'`) sobre su único equipo asignado y solo en
   * las secciones que le dejó ver el enlace. Sin `seccion`, el invitado no entra.
   */
  async exigirEquipoSesion(
    sesion: Pick<SesionActiva, 'usuarioId' | 'cara' | 'equipoInvitadoId' | 'seccionesInvitado'>,
    equipoId: string,
    minimo: Rol,
    { escritura = false, seccion }: { escritura?: boolean; seccion?: SeccionInvitado } = {},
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
      if (!seccion || !sesion.seccionesInvitado?.includes(seccion)) {
        throw new ForbiddenException('Este enlace no incluye esta parte del equipo');
      }

      const [equipo] = await this.db.db
        .select({ academiaId: equipos.academiaId })
        .from(equipos)
        .where(and(eq(equipos.id, equipoId), isNull(equipos.archivadoEn)))
        .limit(1);

      if (!equipo) throw new NotFoundException('Equipo no encontrado');

      return equipo;
    }

    const equipo = await this.exigirEquipo(sesion.usuarioId, equipoId, minimo);
    if (escritura) {
      await this.validarEscrituraAcademia(equipo.academiaId, 'equipo', equipoId);
    }

    return equipo;
  }
}
