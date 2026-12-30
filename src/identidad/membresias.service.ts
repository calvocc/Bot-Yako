import { condicionJugadorVisible } from '../jugadores/visibilidad';
import { Injectable, Optional } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academiaPersonal,
  academias,
  equipos,
  jugadores,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../db/schema';
import { permisosDeFicha, rolEfectivoDePersonal } from '../personal/permisos';
import { cumpleRol, type Rol } from './roles';

export interface EquipoDelUsuario {
  equipoId: string;
  equipoNombre: string;
  academiaId: string;
  academiaNombre: string;
  rol: Rol;
}

export interface HijoDelUsuario {
  jugadorId: string;
  jugadorNombre: string;
  equipoId: string;
  equipoNombre: string;
}

export interface MiembroDelEquipo {
  usuarioId: string;
  nombre: string;
  rol: Rol;
}

/** Qué academias, de las dadas, están en solo lectura (lo provee facturación). */
export type ConsultaSoloLectura = (academiaIds: string[]) => Promise<Set<string>>;

export type AmbitoMembresia = 'general' | 'cobros' | 'retencion' | 'equipo';

export interface BloqueoEscrituraInvitada {
  codigo: string;
  etapa: string;
  mensaje: string;
}

export type ValidadorEscrituraInvitada = (
  academiaId: string,
  ambito: AmbitoMembresia,
  equipoId?: string,
) => Promise<BloqueoEscrituraInvitada | null>;

const TTL_PERMISO_SEGUNDOS = 60;

interface PermisoCacheado {
  rol: Rol | null;
  academiaId: string | null;
}

export function claveSoloLectura(academiaId: string): string {
  return `solo-lectura:${academiaId}`;
}

@Injectable()
export class MembresiasService {
  private soloLectura?: ConsultaSoloLectura;
  private invitadasSoloLectura?: ConsultaSoloLectura;
  private validadorInvitada?: ValidadorEscrituraInvitada;

  constructor(
    private readonly db: DbService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  private clavePermiso(usuarioId: string, equipoId: string): string {
    return `permiso:${usuarioId}:${equipoId}`;
  }

  /**
   * Facturación avisa qué academias están en solo lectura. Es un gancho y no
   * una dependencia para no atar identidad a facturación (que ya depende de
   * identidad). Sin gancho, ninguna academia está bloqueada.
   */
  registrarConsultaSoloLectura(consulta: ConsultaSoloLectura): void {
    if (this.soloLectura) throw new Error('La consulta de solo lectura ya estaba registrada');

    this.soloLectura = consulta;
  }

  /** Gancho de Fase 4C: academias invitadas en cierre o historial (solo lectura total). */
  registrarConsultaInvitadasSoloLectura(consulta: ConsultaSoloLectura): void {
    this.invitadasSoloLectura = consulta;
  }

  /** Gancho de Fase 4C: bloqueos por ámbito (`general`, `cobros`, `retencion`, `equipo`). */
  registrarValidadorInvitada(fn: ValidadorEscrituraInvitada): void {
    this.validadorInvitada = fn;
  }

  async bloqueoInvitada(
    academiaId: string,
    ambito: AmbitoMembresia = 'general',
    equipoId?: string,
  ): Promise<BloqueoEscrituraInvitada | null> {
    if (!this.validadorInvitada) return null;
    return this.validadorInvitada(academiaId, ambito, equipoId);
  }

  /**
   * Como `equiposDe`, pero sin los equipos de academias en solo lectura (una
   * factura sin pagar) ni bloqueados por el ciclo de academia invitada.
   */
  async equiposParaEscribir(usuarioId: string, rolMinimo?: Rol): Promise<EquipoDelUsuario[]> {
    const todos = await this.equiposDe(usuarioId, rolMinimo);
    if (todos.length === 0) return todos;

    const academiaIds = [...new Set(todos.map((e) => e.academiaId))];
    const bloqueadas = new Set<string>();
    if (this.soloLectura) {
      for (const id of await this.soloLectura(academiaIds)) bloqueadas.add(id);
    }
    if (this.invitadasSoloLectura) {
      for (const id of await this.invitadasSoloLectura(academiaIds)) bloqueadas.add(id);
    }

    let filtrados = todos.filter((e) => !bloqueadas.has(e.academiaId));
    if (this.validadorInvitada && filtrados.length > 0) {
      const checks = await Promise.all(
        filtrados.map(async (e) => ({
          equipo: e,
          bloqueo: await this.validadorInvitada!(e.academiaId, 'equipo', e.equipoId),
        })),
      );
      filtrados = checks.filter((c) => !c.bloqueo).map((c) => c.equipo);
    }

    return filtrados;
  }

  /**
   * Equipos a los que pertenece el usuario, opcionalmente filtrados por el rol
   * mínimo que necesita la acción.
   *
   * Filtrar acá es lo que hace que un Viewer no vea siquiera como opción un
   * equipo donde no puede cargar eventos, en vez de dejarlo elegir y negarle
   * el permiso un paso más tarde.
   *
   * Incluye los equipos alcanzables solo por ser papá/tutor de un jugador ahí
   * (Frente B: `usuarios_jugadores`), con rol `'viewer'` — un papá ve todo el
   * equipo de su hijo, igual que un Viewer normal. Si además tiene una fila
   * directa en `usuarios_equipos` para ese mismo equipo, esa es la que manda
   * (puede ser un rol mayor, nunca uno menor a viewer). El join con `jugadores`
   * exige `activo`: si dan de baja al hijo, el vínculo (`usuarios_jugadores`)
   * sigue existiendo pero deja de dar acceso — no hay otro punto donde
   * revocarlo, así que el filtro tiene que vivir acá.
   */
  async equiposDe(
    usuarioId: string,
    rolMinimo?: Rol,
    { archivados = false }: { archivados?: boolean } = {},
  ): Promise<EquipoDelUsuario[]> {
    const [directos, porHijo] = await Promise.all([
      this.db.db
        .select({
          equipoId: equipos.id,
          equipoNombre: equipos.nombre,
          academiaId: academias.id,
          academiaNombre: academias.nombre,
          rol: usuariosEquipos.rol,
        })
        .from(usuariosEquipos)
        .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
        .innerJoin(academias, eq(academias.id, equipos.academiaId))
        .where(
          and(
            eq(usuariosEquipos.usuarioId, usuarioId),
            archivados ? undefined : isNull(equipos.archivadoEn),
          ),
        ),

      this.db.db
        .selectDistinct({
          equipoId: equipos.id,
          equipoNombre: equipos.nombre,
          academiaId: academias.id,
          academiaNombre: academias.nombre,
        })
        .from(usuariosJugadores)
        .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
        .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
        .innerJoin(academias, eq(academias.id, equipos.academiaId))
        .where(and(eq(usuariosJugadores.usuarioId, usuarioId), condicionJugadorVisible())),
    ]);

    const yaDirectos = new Set(directos.map((d) => d.equipoId));
    const combinados: EquipoDelUsuario[] = [
      ...directos,
      ...porHijo
        .filter((e) => !yaDirectos.has(e.equipoId))
        .map((e) => ({ ...e, rol: 'viewer' as const })),
    ].sort(
      (a, b) =>
        a.academiaNombre.localeCompare(b.academiaNombre) ||
        a.equipoNombre.localeCompare(b.equipoNombre),
    );

    return rolMinimo ? combinados.filter((f) => cumpleRol(f.rol, rolMinimo)) : combinados;
  }

  async rolEn(usuarioId: string, equipoId: string, tx?: EjecutorDb): Promise<Rol | null> {
    const ejecutor = tx ?? this.db.db;
    const [fila] = await ejecutor
      .select({ rol: usuariosEquipos.rol })
      .from(usuariosEquipos)
      .where(and(eq(usuariosEquipos.usuarioId, usuarioId), eq(usuariosEquipos.equipoId, equipoId)))
      .limit(1);

    if (fila) return fila.rol;

    // Sin fila directa: ¿es papá/tutor de algún jugador ACTIVO de este equipo?
    // Si dieron de baja al hijo, el vínculo sigue existiendo pero ya no da acceso.
    const [vinculo] = await ejecutor
      .select({ jugadorId: usuariosJugadores.jugadorId })
      .from(usuariosJugadores)
      .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
      .where(
        and(
          eq(usuariosJugadores.usuarioId, usuarioId),
          eq(jugadores.equipoId, equipoId),
          condicionJugadorVisible(),
        ),
      )
      .limit(1);

    return vinculo ? 'viewer' : null;
  }

  async puede(usuarioId: string, equipoId: string, rolMinimo: Rol): Promise<boolean> {
    const rol = await this.rolEn(usuarioId, equipoId);
    return rol !== null && cumpleRol(rol, rolMinimo);
  }

  /**
   * Admin de la academia = admin de al menos uno de sus equipos, o con ficha de
   * dirección (quien la creó en la página todavía no tiene ninguno).
   *
   * Los roles viven por equipo (así un papá puede ser Editor en el equipo de su
   * hijo y Viewer en otro), pero acciones como crear un equipo nuevo son de
   * alcance académico. Derivarlo así evita una tabla de roles por academia que
   * habría que mantener sincronizada.
   */
  async esAdminDeAcademia(usuarioId: string, academiaId: string): Promise<boolean> {
    return (await this.academiasQueAdministra(usuarioId)).some((a) => a.academiaId === academiaId);
  }

  /**
   * Como `puede`, para una acción que escribe: además exige que la academia
   * del equipo no esté en solo lectura (factura sin pagar). Lo usan todos los
   * flujos al volver a mirar el permiso justo antes de escribir.
   */
  async puedeEscribir(usuarioId: string, equipoId: string, rolMinimo: Rol): Promise<boolean> {
    const clave = this.clavePermiso(usuarioId, equipoId);
    let permiso = await this.cache?.obtener<PermisoCacheado>(clave, TTL_PERMISO_SEGUNDOS);

    if (!permiso) {
      // Una sola consulta resuelve el rol directo + la academia del equipo,
      // ahorrando el segundo SELECT sobre `equipos` en cada validación.
      const [directo] = await this.db.db
        .select({
          rol: usuariosEquipos.rol,
          academiaId: equipos.academiaId,
          archivadoEn: equipos.archivadoEn,
        })
        .from(usuariosEquipos)
        .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
        .where(
          and(eq(usuariosEquipos.usuarioId, usuarioId), eq(usuariosEquipos.equipoId, equipoId)),
        )
        .limit(1);

      if (directo) {
        permiso = {
          rol: directo.archivadoEn ? null : directo.rol,
          academiaId: directo.academiaId,
        };
      } else {
        const rol = await this.rolEn(usuarioId, equipoId);
        const [equipo] =
          rol !== null
            ? await this.db.db
                .select({ academiaId: equipos.academiaId })
                .from(equipos)
                .where(eq(equipos.id, equipoId))
                .limit(1)
            : [];

        permiso = { rol, academiaId: equipo?.academiaId ?? null };
      }

      await this.cache?.escribir(clave, permiso, TTL_PERMISO_SEGUNDOS);
    }

    if (permiso.rol === null || !cumpleRol(permiso.rol, rolMinimo)) return false;
    if (!permiso.academiaId) return !this.soloLectura && !this.validadorInvitada;

    if (await this.academiaEnSoloLectura(permiso.academiaId)) return false;
    if (this.validadorInvitada) {
      const bloqueo = await this.validadorInvitada(permiso.academiaId, 'equipo', equipoId);
      if (bloqueo) return false;
    }

    return true;
  }

  async academiaEnSoloLectura(academiaId: string): Promise<boolean> {
    if (this.soloLectura) {
      const clave = claveSoloLectura(academiaId);
      const enCache = await this.cache?.obtener<boolean>(clave, TTL_PERMISO_SEGUNDOS);

      let bloqueadaFacturacion: boolean;
      if (enCache !== null && enCache !== undefined) {
        bloqueadaFacturacion = enCache;
      } else {
        bloqueadaFacturacion = (await this.soloLectura([academiaId])).has(academiaId);
        await this.cache?.escribir(clave, bloqueadaFacturacion, TTL_PERMISO_SEGUNDOS);
      }

      if (bloqueadaFacturacion) return true;
    }

    if (this.invitadasSoloLectura) {
      return (await this.invitadasSoloLectura([academiaId])).has(academiaId);
    }

    return false;
  }

  /** Academias que administra y donde hoy se puede escribir (no en solo lectura ni bloqueadas). */
  async academiasParaEscribir(
    usuarioId: string,
    ambito: AmbitoMembresia = 'general',
  ): Promise<{ academiaId: string; nombre: string }[]> {
    const todas = await this.academiasQueAdministra(usuarioId);
    if (todas.length === 0) return todas;

    const ids = todas.map((a) => a.academiaId);
    const bloqueadas = new Set<string>();
    if (this.soloLectura) {
      for (const id of await this.soloLectura(ids)) bloqueadas.add(id);
    }
    if (this.invitadasSoloLectura) {
      for (const id of await this.invitadasSoloLectura(ids)) bloqueadas.add(id);
    }

    let libres = todas.filter((a) => !bloqueadas.has(a.academiaId));
    if (this.validadorInvitada && libres.length > 0) {
      const checks = await Promise.all(
        libres.map(async (a) => ({
          academia: a,
          bloqueo: await this.validadorInvitada!(a.academiaId, ambito),
        })),
      );
      libres = checks.filter((c) => !c.bloqueo).map((c) => c.academia);
    }

    return libres;
  }

  /** Academias donde el usuario puede administrar. */
  async academiasQueAdministra(
    usuarioId: string,
  ): Promise<{ academiaId: string; nombre: string }[]> {
    const [propios, fichas] = await Promise.all([
      // Dirige la academia aunque el único equipo que tenía esté archivado.
      this.equiposDe(usuarioId, 'admin', { archivados: true }),
      this.academiasQueDirige(usuarioId),
    ]);
    const vistas = new Map<string, string>();

    for (const e of propios) vistas.set(e.academiaId, e.academiaNombre);
    for (const f of fichas) vistas.set(f.academiaId, f.nombre);

    return [...vistas].map(([academiaId, nombre]) => ({ academiaId, nombre }));
  }

  /** Si administra la academia de ese equipo por su ficha, no por su rol en el equipo. */
  async dirigePorFicha(usuarioId: string, equipoId: string): Promise<boolean> {
    const [equipo] = await this.db.db
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, equipoId));

    return (await this.academiasQueDirige(usuarioId)).some(
      (a) => a.academiaId === equipo?.academiaId,
    );
  }

  /** Por su ficha de personal, tenga equipos o no. */
  private async academiasQueDirige(
    usuarioId: string,
  ): Promise<{ academiaId: string; nombre: string }[]> {
    const fichas = await this.db.db
      .select({
        academiaId: academias.id,
        nombre: academias.nombre,
        rolBase: academiaPersonal.rolBase,
        todosLosEquipos: academiaPersonal.todosLosEquipos,
        permisos: academiaPersonal.permisos,
      })
      .from(academiaPersonal)
      .innerJoin(academias, eq(academias.id, academiaPersonal.academiaId))
      .where(and(eq(academiaPersonal.usuarioId, usuarioId), eq(academiaPersonal.estado, 'activo')))
      .orderBy(asc(academias.nombre));

    return fichas
      .filter(
        (f) => rolEfectivoDePersonal(f.rolBase, permisosDeFicha(f), f.todosLosEquipos) === 'admin',
      )
      .map(({ academiaId, nombre }) => ({ academiaId, nombre }));
  }

  async miembrosDe(equipoId: string): Promise<MiembroDelEquipo[]> {
    return this.db.db
      .select({
        usuarioId: usuarios.id,
        nombre: usuarios.nombre,
        rol: usuariosEquipos.rol,
      })
      .from(usuariosEquipos)
      .innerJoin(usuarios, eq(usuarios.id, usuariosEquipos.usuarioId))
      .where(eq(usuariosEquipos.equipoId, equipoId))
      .orderBy(asc(usuarios.nombre));
  }

  /**
   * Alta o cambio de rol. Es idempotente: volver a asignar el mismo rol no falla.
   *
   * Acepta un ejecutor de transacción para poder participar de una operación
   * mayor. Crear un equipo y volver admin a su creador tienen que ser atómicos:
   * un equipo sin admin no se puede administrar, y su nombre ya quedó ocupado.
   */
  async asignarRol(usuarioId: string, equipoId: string, rol: Rol, tx?: EjecutorDb): Promise<void> {
    await (tx ?? this.db.db)
      .insert(usuariosEquipos)
      .values({ usuarioId, equipoId, rol })
      .onConflictDoUpdate({
        target: [usuariosEquipos.usuarioId, usuariosEquipos.equipoId],
        set: { rol },
      });
    await this.cache?.invalidar(this.clavePermiso(usuarioId, equipoId));
  }

  /**
   * Vincula a un usuario como papá/tutor de un jugador (Frente B). Sin rol
   * que actualizar —a diferencia de `asignarRol`— así que un segundo vínculo
   * al mismo jugador simplemente no hace nada.
   */
  async vincularAJugador(usuarioId: string, jugadorId: string, tx?: EjecutorDb): Promise<void> {
    await (tx ?? this.db.db)
      .insert(usuariosJugadores)
      .values({ usuarioId, jugadorId })
      .onConflictDoNothing();
    this.cache?.invalidarPrefijoLocal(`permiso:${usuarioId}:`);
  }

  /** Quita el vínculo de papá/tutor con todas las fichas de un niño. */
  async desvincularDeNino(usuarioId: string, personaId: string, tx?: EjecutorDb): Promise<void> {
    const ejecutor = tx ?? this.db.db;
    const fichas = await ejecutor
      .select({ id: jugadores.id, equipoId: jugadores.equipoId })
      .from(jugadores)
      .where(eq(jugadores.personaId, personaId));

    if (fichas.length === 0) return;

    await ejecutor.delete(usuariosJugadores).where(
      and(
        eq(usuariosJugadores.usuarioId, usuarioId),
        inArray(
          usuariosJugadores.jugadorId,
          fichas.map((f) => f.id),
        ),
      ),
    );
    this.cache?.invalidarPrefijoLocal(`permiso:${usuarioId}:`);
    for (const { equipoId } of fichas) {
      await this.cache?.invalidar(this.clavePermiso(usuarioId, equipoId));
    }
  }

  /**
   * Jugadores a los que el usuario está vinculado como papá/tutor, para
   * `/mishijos`. Solo los activos: uno dado de baja ya no le da acceso al
   * equipo (ver `equiposDe`), así que tampoco tiene sentido listarlo acá.
   */
  async hijosDe(usuarioId: string): Promise<HijoDelUsuario[]> {
    return this.db.db
      .select({
        jugadorId: jugadores.id,
        jugadorNombre: jugadores.nombre,
        equipoId: equipos.id,
        equipoNombre: equipos.nombre,
      })
      .from(usuariosJugadores)
      .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(eq(usuariosJugadores.usuarioId, usuarioId), condicionJugadorVisible()))
      .orderBy(asc(jugadores.nombre));
  }

  /**
   * ¿Queda algún otro admin en el equipo?
   *
   * Se consulta antes de degradar a alguien: un equipo sin admin no puede
   * invitar, ni cambiar roles, ni reabrir partidos. Quedaría bloqueado.
   */
  async hayOtroAdmin(equipoId: string, exceptoUsuarioId: string): Promise<boolean> {
    const miembros = await this.miembrosDe(equipoId);
    return miembros.some((m) => m.rol === 'admin' && m.usuarioId !== exceptoUsuarioId);
  }

  /** Después de archivar o recuperar un equipo: lo que se podía hacer en él cambió. */
  async olvidarPermisosDe(equipoId: string): Promise<void> {
    for (const { usuarioId } of await this.miembrosDe(equipoId)) {
      await this.cache?.invalidar(this.clavePermiso(usuarioId, equipoId));
    }
  }

  /** Quita el rol directo de un usuario en un equipo puntual e invalida su caché. */
  async quitarRol(usuarioId: string, equipoId: string, tx?: EjecutorDb): Promise<void> {
    await (tx ?? this.db.db)
      .delete(usuariosEquipos)
      .where(and(eq(usuariosEquipos.usuarioId, usuarioId), eq(usuariosEquipos.equipoId, equipoId)));
    await this.cache?.invalidar(this.clavePermiso(usuarioId, equipoId));
  }

  /**
   * Reemplaza los roles directos de `usuarioId` únicamente dentro de `academiaId`
   * para reflejar exactamente los equipos asignados en su ficha de personal.
   * No toca membresías de otras academias ni vínculos de padre (`usuarios_jugadores`).
   */
  async sincronizarEquiposEnAcademia(
    usuarioId: string,
    academiaId: string,
    asignaciones: readonly { equipoId: string; rol: Rol }[],
    tx?: EjecutorDb,
  ): Promise<void> {
    const ejecutor = tx ?? this.db.db;
    const equiposAcademia = await ejecutor
      .select({ id: equipos.id })
      .from(equipos)
      .where(eq(equipos.academiaId, academiaId));

    const idsAcademia = new Set(equiposAcademia.map((e) => e.id));
    const deseadas = new Map<string, Rol>();
    for (const a of asignaciones) {
      if (idsAcademia.has(a.equipoId)) deseadas.set(a.equipoId, a.rol);
    }

    const idsLista = [...idsAcademia];
    const existentes = idsLista.length
      ? await ejecutor
          .select({ equipoId: usuariosEquipos.equipoId, rol: usuariosEquipos.rol })
          .from(usuariosEquipos)
          .where(
            and(
              eq(usuariosEquipos.usuarioId, usuarioId),
              inArray(usuariosEquipos.equipoId, idsLista),
            ),
          )
      : [];

    const existentesMap = new Map(existentes.map((e) => [e.equipoId, e.rol]));

    // Eliminar equipos de la academia que ya no están asignados
    const aQuitar = existentes.filter((e) => !deseadas.has(e.equipoId)).map((e) => e.equipoId);
    if (aQuitar.length > 0) {
      await ejecutor
        .delete(usuariosEquipos)
        .where(
          and(eq(usuariosEquipos.usuarioId, usuarioId), inArray(usuariosEquipos.equipoId, aQuitar)),
        );
    }

    // Insertar o actualizar equipos asignados
    for (const [equipoId, rol] of deseadas) {
      if (existentesMap.get(equipoId) === rol) continue;
      await ejecutor
        .insert(usuariosEquipos)
        .values({ usuarioId, equipoId, rol })
        .onConflictDoUpdate({
          target: [usuariosEquipos.usuarioId, usuariosEquipos.equipoId],
          set: { rol },
        });
    }

    this.cache?.invalidarPrefijoLocal(`permiso:${usuarioId}:`);
    for (const equipoId of new Set([...aQuitar, ...deseadas.keys()])) {
      await this.cache?.invalidar(this.clavePermiso(usuarioId, equipoId));
    }
  }
}
