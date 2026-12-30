import { randomBytes, randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { TypedConfigService } from '../config/config.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { limpiarNombre } from '../core/limpiar-nombre';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academiaPersonal,
  academiaPersonalEquipos,
  academiaPersonalInvitaciones,
  academias,
  entrenamientoRecurrenteDias,
  entrenamientosRecurrentes,
  equipos,
  sedes,
  usuarios,
  usuariosEquipos,
} from '../db/schema';
import { MembresiasService } from '../identidad/membresias.service';
import { cumpleRol, type Rol } from '../identidad/roles';
import {
  type EstadoPersonalAcademia,
  type PermisoModulo,
  type ResumenAdminMiembro,
  dejariaSinAdministradorActivo,
  normalizarPermisos,
  permisosDeFicha,
  permisosPorRolHeredado,
  rolParaEquipoAsignado,
} from './permisos';

const ALFABETO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const VIGENCIA_INVITACION_DIAS = 14;

export interface AsignacionEquipoEntrada {
  equipoId: string;
  rolEquipo?: Rol;
}

export interface CrearPersonalEntrada {
  nombre: string;
  cargo?: string | null;
  celular?: string | null;
  correo?: string | null;
  notas?: string | null;
  rolBase: Rol;
  todosLosEquipos: boolean;
  permisos: readonly string[];
  equipos?: readonly AsignacionEquipoEntrada[];
}

export interface ActualizarPersonalEntrada {
  nombre?: string;
  cargo?: string | null;
  celular?: string | null;
  correo?: string | null;
  notas?: string | null;
  rolBase?: Rol;
  todosLosEquipos?: boolean;
  permisos?: readonly string[];
  equipos?: readonly AsignacionEquipoEntrada[];
}

export interface InvitacionPersonalVista {
  token: string;
  codigo: string;
  enlace: string;
  whatsapp: string;
  expiraEn: string;
}

export interface EquipoAsignadoPersonalVista {
  equipoId: string;
  nombre: string;
  sede: string | null;
  rolEquipo: Rol;
  diasSemana: number[];
}

export interface PersonalAcademiaVista {
  id: string;
  /** `true` si proviene de `usuarios_equipos` y aún no tiene fila propia en `academia_personal`. */
  heredado: boolean;
  usuarioId: string | null;
  nombre: string;
  cargo: string | null;
  celular: string | null;
  correo: string | null;
  notas: string | null;
  estado: EstadoPersonalAcademia;
  rolBase: Rol;
  todosLosEquipos: boolean;
  permisos: PermisoModulo[];
  equipos: EquipoAsignadoPersonalVista[];
  invitacion: InvitacionPersonalVista | null;
  activadoEn: string | null;
  creadoEn: string;
}

export interface ResumenPersonalAcademiaVista {
  resumen: {
    total: number;
    activos: number;
    pendientes: number;
    suspendidos: number;
    equiposSinEntrenador: number;
  };
  personal: PersonalAcademiaVista[];
}

export interface InvitacionPersonalPublicaVista {
  estado: 'vigente' | 'canjeada' | 'expirada' | 'revocada';
  academia: { id: string; nombre: string };
  miembro: {
    nombre: string;
    cargo: string | null;
    rolBase: Rol;
    todosLosEquipos: boolean;
    permisos: PermisoModulo[];
    equipos: { id: string; nombre: string; rolEquipo: Rol }[];
  };
  codigo: string;
  expiraEn: string;
}

export type ResultadoCanjePersonal =
  | {
      estado: 'ok_personal';
      academiaId: string;
      academiaNombre: string;
      cargo: string | null;
      equiposCount: number;
      todosLosEquipos: boolean;
    }
  | { estado: 'ya_vinculado_personal'; academiaNombre: string }
  | { estado: 'no_existe' }
  | { estado: 'expirada' }
  | { estado: 'revocada' }
  | { estado: 'agotada' };

function textoOpcional(valor: string | null | undefined, max: number): string | null {
  if (valor === undefined || valor === null) return null;
  const limpio = valor.trim();
  return limpio ? limpio.slice(0, max) : null;
}

@Injectable()
export class PersonalService {
  constructor(
    private readonly db: DbService,
    private readonly membresias: MembresiasService,
    private readonly config: TypedConfigService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  private enlaceInvitacion(token: string): string {
    const origen = this.config.get('PANEL_ORIGEN')?.replace(/\/$/, '') ?? '';
    return origen ? `${origen}/personal/invitacion/${token}` : `/personal/invitacion/${token}`;
  }

  private urlWhatsappInvitacion(
    academiaNombre: string,
    nombrePersona: string,
    enlace: string,
    codigo: string,
    celular?: string | null,
  ): string {
    const texto = `Hola ${nombrePersona}, te agregamos al equipo de trabajo de ${academiaNombre} en Yako. Activa tu acceso aquí: ${enlace} (o en Telegram con /unirme ${codigo})`;
    const digitos = (celular ?? '').replace(/\D/g, '');
    const prefijo = digitos.length >= 10 ? `https://wa.me/${digitos}` : 'https://wa.me/';
    return `${prefijo}?text=${encodeURIComponent(texto)}`;
  }

  private async generarCodigoUnico(tx: EjecutorDb): Promise<string> {
    for (let intento = 0; intento < 12; intento++) {
      let sufijo = '';
      for (let i = 0; i < 6; i++) {
        sufijo += ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)];
      }
      const codigo = `YAKO-${sufijo}`;
      const [existe] = await tx
        .select({ id: academiaPersonalInvitaciones.id })
        .from(academiaPersonalInvitaciones)
        .where(eq(academiaPersonalInvitaciones.codigo, codigo))
        .limit(1);
      if (!existe) return codigo;
    }
    throw new Error('No se pudo generar un código único de invitación de personal');
  }

  private generarToken(): string {
    return randomBytes(24).toString('base64url');
  }

  private async nombreAcademia(academiaId: string, tx?: EjecutorDb): Promise<string> {
    const [fila] = await (tx ?? this.db.db)
      .select({ nombre: academias.nombre })
      .from(academias)
      .where(eq(academias.id, academiaId))
      .limit(1);
    return fila?.nombre ?? 'Academia';
  }

  private async validarEquiposDeAcademia(
    academiaId: string,
    asignaciones: readonly AsignacionEquipoEntrada[],
    tx: EjecutorDb,
  ): Promise<AsignacionEquipoEntrada[]> {
    if (asignaciones.length === 0) return [];
    const unicos = new Map<string, Rol | undefined>();
    for (const a of asignaciones) {
      unicos.set(a.equipoId, a.rolEquipo);
    }
    const ids = [...unicos.keys()];
    const encontrados = await tx
      .select({ id: equipos.id })
      .from(equipos)
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
          inArray(equipos.id, ids),
        ),
      );
    if (encontrados.length !== ids.length) {
      throw new BadRequestException(
        'Alguno de los equipos seleccionados no pertenece a la academia',
      );
    }
    return ids.map((equipoId) => ({ equipoId, rolEquipo: unicos.get(equipoId) }));
  }

  /**
   * Lista todo el personal de la academia: fichas explícitas en `academia_personal`
   * más miembros heredados que solo existen en `usuarios_equipos`.
   */
  async listar(academiaId: string): Promise<ResumenPersonalAcademiaVista> {
    const [academiaNombre, equiposAcademia, filasPersonal, filasLegacy] = await Promise.all([
      this.nombreAcademia(academiaId),
      this.db.db
        .select({
          id: equipos.id,
          nombre: equipos.nombre,
          sedeNombre: sedes.nombre,
        })
        .from(equipos)
        .leftJoin(sedes, eq(sedes.id, equipos.sedeId))
        .where(and(eq(equipos.academiaId, academiaId), isNull(equipos.archivadoEn)))
        .orderBy(asc(equipos.nombre)),
      this.db.db
        .select()
        .from(academiaPersonal)
        .where(eq(academiaPersonal.academiaId, academiaId))
        .orderBy(asc(academiaPersonal.nombre)),
      this.db.db
        .select({
          usuarioId: usuarios.id,
          nombre: usuarios.nombre,
          equipoId: equipos.id,
          rol: usuariosEquipos.rol,
          creadoEn: usuariosEquipos.creadoEn,
        })
        .from(usuariosEquipos)
        .innerJoin(usuarios, eq(usuarios.id, usuariosEquipos.usuarioId))
        .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
        .where(eq(equipos.academiaId, academiaId))
        .orderBy(asc(usuarios.nombre), asc(equipos.nombre)),
    ]);

    const equipoPorId = new Map(equiposAcademia.map((e) => [e.id, e]));
    const personalIds = filasPersonal.map((p) => p.id);
    const equipoIdsAcademia = equiposAcademia.map((e) => e.id);

    const [asignacionesFilas, invitacionesFilas, diasFilas] = await Promise.all([
      personalIds.length
        ? this.db.db
            .select()
            .from(academiaPersonalEquipos)
            .where(inArray(academiaPersonalEquipos.personalId, personalIds))
        : [],
      personalIds.length
        ? this.db.db
            .select()
            .from(academiaPersonalInvitaciones)
            .where(
              and(
                inArray(academiaPersonalInvitaciones.personalId, personalIds),
                isNull(academiaPersonalInvitaciones.revocadaEn),
                isNull(academiaPersonalInvitaciones.canjeadaEn),
              ),
            )
            .orderBy(desc(academiaPersonalInvitaciones.creadoEn))
        : [],
      equipoIdsAcademia.length
        ? this.db.db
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
                inArray(entrenamientosRecurrentes.equipoId, equipoIdsAcademia),
                eq(entrenamientosRecurrentes.activo, true),
              ),
            )
        : [],
    ]);

    const diasPorEquipo = new Map<string, number[]>();
    for (const d of diasFilas) {
      const actual = diasPorEquipo.get(d.equipoId) ?? [];
      if (!actual.includes(d.diaSemana)) actual.push(d.diaSemana);
      diasPorEquipo.set(d.equipoId, actual);
    }
    for (const lista of diasPorEquipo.values()) lista.sort((a, b) => a - b);

    const asignacionesPorPersonal = new Map<string, EquipoAsignadoPersonalVista[]>();
    for (const a of asignacionesFilas) {
      const eqInfo = equipoPorId.get(a.equipoId);
      if (!eqInfo) continue;
      const lista = asignacionesPorPersonal.get(a.personalId) ?? [];
      lista.push({
        equipoId: a.equipoId,
        nombre: eqInfo.nombre,
        sede: eqInfo.sedeNombre ?? null,
        rolEquipo: a.rolEquipo,
        diasSemana: diasPorEquipo.get(a.equipoId) ?? [],
      });
      asignacionesPorPersonal.set(a.personalId, lista);
    }

    const invPorPersonal = new Map<string, typeof academiaPersonalInvitaciones.$inferSelect>();
    for (const inv of invitacionesFilas) {
      if (!invPorPersonal.has(inv.personalId)) invPorPersonal.set(inv.personalId, inv);
    }

    const usuariosConFicha = new Set(
      filasPersonal.map((p) => p.usuarioId).filter((u): u is string => u !== null),
    );

    const personal: PersonalAcademiaVista[] = filasPersonal.map((p) => {
      const inv = p.estado === 'pendiente' ? (invPorPersonal.get(p.id) ?? null) : null;
      const enlace = inv ? this.enlaceInvitacion(inv.token) : '';
      return {
        id: p.id,
        heredado: false,
        usuarioId: p.usuarioId,
        nombre: p.nombre,
        cargo: p.cargo,
        celular: p.celular,
        correo: p.correo,
        notas: p.notas,
        estado: p.estado,
        rolBase: p.rolBase,
        todosLosEquipos: p.todosLosEquipos,
        permisos: permisosDeFicha(p),
        equipos: (asignacionesPorPersonal.get(p.id) ?? []).sort((a, b) =>
          a.nombre.localeCompare(b.nombre, 'es'),
        ),
        invitacion: inv
          ? {
              token: inv.token,
              codigo: inv.codigo,
              enlace,
              whatsapp: this.urlWhatsappInvitacion(
                academiaNombre,
                p.nombre,
                enlace,
                inv.codigo,
                p.celular,
              ),
              expiraEn: inv.expiraEn.toISOString(),
            }
          : null,
        activadoEn: p.activadoEn ? p.activadoEn.toISOString() : null,
        creadoEn: p.creadoEn.toISOString(),
      };
    });

    // Agrupar miembros heredados de `usuarios_equipos` sin fila en `academia_personal`
    const heredadosPorUsuario = new Map<
      string,
      {
        usuarioId: string;
        nombre: string;
        rolMax: Rol;
        creadoEn: Date;
        equipos: EquipoAsignadoPersonalVista[];
      }
    >();
    for (const f of filasLegacy) {
      if (usuariosConFicha.has(f.usuarioId)) continue;
      const eqInfo = equipoPorId.get(f.equipoId);
      const actual = heredadosPorUsuario.get(f.usuarioId) ?? {
        usuarioId: f.usuarioId,
        nombre: f.nombre,
        rolMax: f.rol,
        creadoEn: f.creadoEn,
        equipos: [],
      };
      if (cumpleRol(f.rol, actual.rolMax)) actual.rolMax = f.rol;
      if (f.creadoEn < actual.creadoEn) actual.creadoEn = f.creadoEn;
      // Sin datos: está archivado. No se lista, pero la persona sigue siendo del personal.
      if (eqInfo) {
        actual.equipos.push({
          equipoId: f.equipoId,
          nombre: eqInfo.nombre,
          sede: eqInfo.sedeNombre ?? null,
          rolEquipo: f.rol,
          diasSemana: diasPorEquipo.get(f.equipoId) ?? [],
        });
      }
      heredadosPorUsuario.set(f.usuarioId, actual);
    }

    for (const h of heredadosPorUsuario.values()) {
      personal.push({
        id: h.usuarioId,
        heredado: true,
        usuarioId: h.usuarioId,
        nombre: h.nombre,
        cargo:
          h.rolMax === 'admin' ? 'Director' : h.rolMax === 'editor' ? 'Entrenador' : 'Consulta',
        celular: null,
        correo: null,
        notas: null,
        estado: 'activo',
        rolBase: h.rolMax,
        todosLosEquipos: h.rolMax === 'admin',
        permisos: permisosPorRolHeredado(h.rolMax),
        equipos: h.equipos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
        invitacion: null,
        activadoEn: h.creadoEn.toISOString(),
        creadoEn: h.creadoEn.toISOString(),
      });
    }

    personal.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

    // Calcular equipos sin entrenador (activo o pendiente con rol editor o permiso equipos_editar)
    const equiposConEntrenador = new Set<string>();
    for (const p of personal) {
      if (p.estado === 'suspendido') continue;
      if (!p.permisos.includes('equipos_editar') && p.rolBase !== 'editor') continue;
      for (const eq of p.equipos) {
        if (eq.rolEquipo === 'editor') equiposConEntrenador.add(eq.equipoId);
      }
    }

    const activos = personal.filter((p) => p.estado === 'activo').length;
    const pendientes = personal.filter((p) => p.estado === 'pendiente').length;
    const suspendidos = personal.filter((p) => p.estado === 'suspendido').length;
    const equiposSinEntrenador = equiposAcademia.filter(
      (e) => !equiposConEntrenador.has(e.id),
    ).length;

    return {
      resumen: {
        total: personal.length,
        activos,
        pendientes,
        suspendidos,
        equiposSinEntrenador,
      },
      personal,
    };
  }

  /** Da de alta una ficha de personal (estado `pendiente`) con equipos preasignados e invitación. */
  async crear(
    academiaId: string,
    entrada: CrearPersonalEntrada,
    creadoPor: string,
  ): Promise<PersonalAcademiaVista> {
    const nombre = limpiarNombre(entrada.nombre);
    if (!nombre) throw new BadRequestException('El nombre es obligatorio');

    const permisos = normalizarPermisos(entrada.permisos);
    const idCreado = await this.db.db.transaction(async (tx) => {
      const asignaciones = await this.validarEquiposDeAcademia(
        academiaId,
        entrada.equipos ?? [],
        tx,
      );

      const [creado] = await tx
        .insert(academiaPersonal)
        .values({
          academiaId,
          nombre: nombre.slice(0, 100),
          cargo: textoOpcional(entrada.cargo, 80),
          celular: textoOpcional(entrada.celular, 30),
          correo: textoOpcional(entrada.correo, 120),
          notas: textoOpcional(entrada.notas, 500),
          estado: 'pendiente',
          rolBase: entrada.rolBase,
          todosLosEquipos: entrada.todosLosEquipos,
          permisos,
          creadoPor,
        })
        .returning({ id: academiaPersonal.id });

      if (asignaciones.length > 0) {
        await tx.insert(academiaPersonalEquipos).values(
          asignaciones.map((a) => ({
            personalId: creado.id,
            equipoId: a.equipoId,
            rolEquipo: rolParaEquipoAsignado(entrada.rolBase, permisos, a.rolEquipo),
          })),
        );
      }

      await this.crearInvitacionTx(tx, creado.id, creadoPor);
      return creado.id;
    });

    const vista = await this.obtenerVista(academiaId, idCreado);
    if (!vista) throw new NotFoundException('No se pudo cargar la ficha recién creada');
    return vista;
  }

  /** Actualiza datos, matriz de permisos y equipos asignados de un miembro (materializando si era heredado). */
  async actualizar(
    academiaId: string,
    idOusuarioId: string,
    entrada: ActualizarPersonalEntrada,
    actorId: string,
  ): Promise<PersonalAcademiaVista> {
    const personalId = await this.resolverOMaterializar(academiaId, idOusuarioId, actorId);

    await this.db.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(academiaPersonal)
        .where(
          and(eq(academiaPersonal.id, personalId), eq(academiaPersonal.academiaId, academiaId)),
        )
        .limit(1);
      if (!actual) throw new NotFoundException('Miembro del personal no encontrado');

      const permisosActuales = normalizarPermisos(
        Array.isArray(actual.permisos) ? actual.permisos : [],
      );
      const nuevosPermisos =
        entrada.permisos !== undefined ? normalizarPermisos(entrada.permisos) : permisosActuales;
      const nuevoRolBase = entrada.rolBase ?? actual.rolBase;
      const nuevoTodos = entrada.todosLosEquipos ?? actual.todosLosEquipos;

      // Proteger al último administrador activo si se le intenta quitar `personal_gestionar`
      if (
        actual.estado === 'activo' &&
        permisosActuales.includes('personal_gestionar') &&
        !nuevosPermisos.includes('personal_gestionar')
      ) {
        const miembrosAdmin = await this.resumenAdminsTx(academiaId, tx);
        if (
          dejariaSinAdministradorActivo(miembrosAdmin, personalId, actual.estado, nuevosPermisos)
        ) {
          throw new ConflictException(
            'Debe quedar al menos un administrador activo con permiso para gestionar personal',
          );
        }
      }

      const nombreLimpio =
        entrada.nombre !== undefined ? limpiarNombre(entrada.nombre).slice(0, 100) : actual.nombre;
      if (!nombreLimpio) throw new BadRequestException('El nombre no puede quedar vacío');

      await tx
        .update(academiaPersonal)
        .set({
          nombre: nombreLimpio,
          cargo: entrada.cargo !== undefined ? textoOpcional(entrada.cargo, 80) : actual.cargo,
          celular:
            entrada.celular !== undefined ? textoOpcional(entrada.celular, 30) : actual.celular,
          correo: entrada.correo !== undefined ? textoOpcional(entrada.correo, 120) : actual.correo,
          notas: entrada.notas !== undefined ? textoOpcional(entrada.notas, 500) : actual.notas,
          rolBase: nuevoRolBase,
          todosLosEquipos: nuevoTodos,
          permisos: nuevosPermisos,
          actualizadoEn: new Date(),
        })
        .where(eq(academiaPersonal.id, personalId));

      let asignacionesActuales: { equipoId: string; rolEquipo: Rol }[];
      if (entrada.equipos !== undefined) {
        const validas = await this.validarEquiposDeAcademia(academiaId, entrada.equipos, tx);
        // Los archivados no salen en la lista que se guarda: se conservan para
        // cuando los recuperen.
        const archivados = await tx
          .select({
            equipoId: academiaPersonalEquipos.equipoId,
            rolEquipo: academiaPersonalEquipos.rolEquipo,
          })
          .from(academiaPersonalEquipos)
          .innerJoin(equipos, eq(equipos.id, academiaPersonalEquipos.equipoId))
          .where(
            and(eq(academiaPersonalEquipos.personalId, personalId), isNotNull(equipos.archivadoEn)),
          );
        await tx
          .delete(academiaPersonalEquipos)
          .where(eq(academiaPersonalEquipos.personalId, personalId));
        asignacionesActuales = [...validas, ...archivados].map((a) => ({
          equipoId: a.equipoId,
          rolEquipo: rolParaEquipoAsignado(nuevoRolBase, nuevosPermisos, a.rolEquipo),
        }));
        if (asignacionesActuales.length > 0) {
          await tx.insert(academiaPersonalEquipos).values(
            asignacionesActuales.map((a) => ({
              personalId,
              equipoId: a.equipoId,
              rolEquipo: a.rolEquipo,
            })),
          );
        }
      } else {
        const existentes = await tx
          .select({
            equipoId: academiaPersonalEquipos.equipoId,
            rolEquipo: academiaPersonalEquipos.rolEquipo,
          })
          .from(academiaPersonalEquipos)
          .where(eq(academiaPersonalEquipos.personalId, personalId));
        // Recalcular rol en equipo si cambiaron rolBase o permisos
        asignacionesActuales = existentes.map((a) => ({
          equipoId: a.equipoId,
          rolEquipo: rolParaEquipoAsignado(nuevoRolBase, nuevosPermisos, a.rolEquipo),
        }));
        for (const a of asignacionesActuales) {
          await tx
            .update(academiaPersonalEquipos)
            .set({ rolEquipo: a.rolEquipo })
            .where(
              and(
                eq(academiaPersonalEquipos.personalId, personalId),
                eq(academiaPersonalEquipos.equipoId, a.equipoId),
              ),
            );
        }
      }

      if (actual.estado === 'activo' && actual.usuarioId) {
        await this.sincronizarMembresiasTx(
          tx,
          academiaId,
          actual.usuarioId,
          nuevoRolBase,
          nuevosPermisos,
          nuevoTodos,
          asignacionesActuales,
        );
      }
    });

    const vista = await this.obtenerVista(academiaId, personalId);
    if (!vista) throw new NotFoundException('Miembro del personal no encontrado');
    return vista;
  }

  /** Suspende o reactiva el acceso de un miembro del personal. */
  async cambiarEstado(
    academiaId: string,
    idOusuarioId: string,
    nuevoEstado: 'activo' | 'suspendido',
    actorId: string,
  ): Promise<PersonalAcademiaVista> {
    const personalId = await this.resolverOMaterializar(academiaId, idOusuarioId, actorId);

    await this.db.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(academiaPersonal)
        .where(
          and(eq(academiaPersonal.id, personalId), eq(academiaPersonal.academiaId, academiaId)),
        )
        .limit(1);
      if (!actual) throw new NotFoundException('Miembro del personal no encontrado');

      if (nuevoEstado === 'activo' && !actual.usuarioId) {
        throw new BadRequestException(
          'Esta persona aún no ha aceptado su invitación; compártele el enlace o código de acceso.',
        );
      }

      if (nuevoEstado === 'suspendido' && actual.estado === 'activo') {
        const miembrosAdmin = await this.resumenAdminsTx(academiaId, tx);
        if (dejariaSinAdministradorActivo(miembrosAdmin, personalId, 'suspendido')) {
          throw new ConflictException(
            'No puedes suspender al último administrador activo de la academia',
          );
        }
      }

      await tx
        .update(academiaPersonal)
        .set({ estado: nuevoEstado, actualizadoEn: new Date() })
        .where(eq(academiaPersonal.id, personalId));

      if (nuevoEstado === 'suspendido') {
        await tx
          .update(academiaPersonalInvitaciones)
          .set({ revocadaEn: new Date() })
          .where(
            and(
              eq(academiaPersonalInvitaciones.personalId, personalId),
              isNull(academiaPersonalInvitaciones.revocadaEn),
              isNull(academiaPersonalInvitaciones.canjeadaEn),
            ),
          );
        if (actual.usuarioId) {
          await this.membresias.sincronizarEquiposEnAcademia(actual.usuarioId, academiaId, [], tx);
        }
      } else if (actual.usuarioId) {
        const asignaciones = await tx
          .select({
            equipoId: academiaPersonalEquipos.equipoId,
            rolEquipo: academiaPersonalEquipos.rolEquipo,
          })
          .from(academiaPersonalEquipos)
          .where(eq(academiaPersonalEquipos.personalId, personalId));
        const permisos = normalizarPermisos(Array.isArray(actual.permisos) ? actual.permisos : []);
        await this.sincronizarMembresiasTx(
          tx,
          academiaId,
          actual.usuarioId,
          actual.rolBase,
          permisos,
          actual.todosLosEquipos,
          asignaciones,
        );
      }
    });

    const vista = await this.obtenerVista(academiaId, personalId);
    if (!vista) throw new NotFoundException('Miembro del personal no encontrado');
    return vista;
  }

  /** Elimina la ficha de la academia y revoca sus membresías en `usuarios_equipos`. */
  async eliminar(academiaId: string, idOusuarioId: string, actorId: string): Promise<void> {
    const personalId = await this.resolverOMaterializar(academiaId, idOusuarioId, actorId);

    await this.db.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(academiaPersonal)
        .where(
          and(eq(academiaPersonal.id, personalId), eq(academiaPersonal.academiaId, academiaId)),
        )
        .limit(1);
      if (!actual) throw new NotFoundException('Miembro del personal no encontrado');

      if (actual.estado === 'activo') {
        const miembrosAdmin = await this.resumenAdminsTx(academiaId, tx);
        if (dejariaSinAdministradorActivo(miembrosAdmin, personalId, null)) {
          throw new ConflictException(
            'No puedes eliminar al último administrador activo de la academia',
          );
        }
      }

      if (actual.usuarioId) {
        await this.membresias.sincronizarEquiposEnAcademia(actual.usuarioId, academiaId, [], tx);
      }

      await tx.delete(academiaPersonal).where(eq(academiaPersonal.id, personalId));
    });
  }

  /** Revoca invitaciones anteriores y genera un nuevo enlace y código para un miembro pendiente. */
  async regenerarInvitacion(
    academiaId: string,
    personalId: string,
    actorId: string,
  ): Promise<InvitacionPersonalVista> {
    const [miembro] = await this.db.db
      .select()
      .from(academiaPersonal)
      .where(and(eq(academiaPersonal.id, personalId), eq(academiaPersonal.academiaId, academiaId)))
      .limit(1);

    if (!miembro) throw new NotFoundException('Miembro del personal no encontrado');
    if (miembro.usuarioId) {
      throw new ConflictException('Esta persona ya activó su cuenta en la academia');
    }

    const academiaNombre = await this.nombreAcademia(academiaId);
    const inv = await this.db.db.transaction(async (tx) => {
      await tx
        .update(academiaPersonalInvitaciones)
        .set({ revocadaEn: new Date() })
        .where(
          and(
            eq(academiaPersonalInvitaciones.personalId, personalId),
            isNull(academiaPersonalInvitaciones.revocadaEn),
            isNull(academiaPersonalInvitaciones.canjeadaEn),
          ),
        );
      if (miembro.estado === 'suspendido') {
        await tx
          .update(academiaPersonal)
          .set({ estado: 'pendiente', actualizadoEn: new Date() })
          .where(eq(academiaPersonal.id, personalId));
      }
      return this.crearInvitacionTx(tx, personalId, actorId);
    });

    const enlace = this.enlaceInvitacion(inv.token);
    return {
      token: inv.token,
      codigo: inv.codigo,
      enlace,
      whatsapp: this.urlWhatsappInvitacion(
        academiaNombre,
        miembro.nombre,
        enlace,
        inv.codigo,
        miembro.celular,
      ),
      expiraEn: inv.expiraEn.toISOString(),
    };
  }

  /**
   * Asignación rápida desde Sedes o Equipos: define qué miembros del personal
   * son entrenadores (`editor`) de un equipo puntual, sincronizando `usuarios_equipos`.
   */
  async asignarEntrenadoresAEquipo(
    academiaId: string,
    equipoId: string,
    miembroIds: readonly string[],
    actorId: string,
  ): Promise<{ equipoId: string; entrenadores: { id: string; nombre: string }[] }> {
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
    if (!equipo) throw new NotFoundException('Equipo no encontrado en esta academia');

    const idsMaterializados: string[] = [];
    for (const id of new Set(miembroIds)) {
      idsMaterializados.push(await this.resolverOMaterializar(academiaId, id, actorId));
    }

    await this.db.db.transaction(async (tx) => {
      // Quitar los que antes tenían rol `editor` en este equipo y ya no están en la lista
      const actuales = await tx
        .select({
          personalId: academiaPersonalEquipos.personalId,
          rolEquipo: academiaPersonalEquipos.rolEquipo,
        })
        .from(academiaPersonalEquipos)
        .innerJoin(academiaPersonal, eq(academiaPersonal.id, academiaPersonalEquipos.personalId))
        .where(
          and(
            eq(academiaPersonalEquipos.equipoId, equipoId),
            eq(academiaPersonal.academiaId, academiaId),
            // Los suspendidos no salen para escoger: conservan el suyo para cuando vuelvan.
            ne(academiaPersonal.estado, 'suspendido'),
          ),
        );

      const deseados = new Set(idsMaterializados);
      const afectados = new Set<string>(idsMaterializados);

      for (const a of actuales) {
        if (a.rolEquipo === 'editor' && !deseados.has(a.personalId)) {
          await tx
            .delete(academiaPersonalEquipos)
            .where(
              and(
                eq(academiaPersonalEquipos.personalId, a.personalId),
                eq(academiaPersonalEquipos.equipoId, equipoId),
              ),
            );
          afectados.add(a.personalId);
        }
      }

      for (const pid of idsMaterializados) {
        await tx
          .insert(academiaPersonalEquipos)
          .values({ personalId: pid, equipoId, rolEquipo: 'editor' })
          .onConflictDoUpdate({
            target: [academiaPersonalEquipos.personalId, academiaPersonalEquipos.equipoId],
            set: { rolEquipo: 'editor' },
          });
      }

      // También limpiar editores heredados de `usuarios_equipos` que no estén seleccionados
      // (quien coordina también es editor, pero por su ficha: ese no se toca).
      const legacyEditores = await tx
        .select({ usuarioId: usuariosEquipos.usuarioId })
        .from(usuariosEquipos)
        .leftJoin(
          academiaPersonal,
          and(
            eq(academiaPersonal.usuarioId, usuariosEquipos.usuarioId),
            eq(academiaPersonal.academiaId, academiaId),
            eq(academiaPersonal.estado, 'activo'),
            eq(academiaPersonal.todosLosEquipos, true),
          ),
        )
        .where(
          and(
            eq(usuariosEquipos.equipoId, equipoId),
            eq(usuariosEquipos.rol, 'editor'),
            isNull(academiaPersonal.id),
          ),
        );

      if (afectados.size > 0) {
        const fichas = await tx
          .select()
          .from(academiaPersonal)
          .where(inArray(academiaPersonal.id, [...afectados]));

        const usuariosSeleccionados = new Set(
          fichas.filter((f) => deseados.has(f.id) && f.usuarioId).map((f) => f.usuarioId as string),
        );

        for (const leg of legacyEditores) {
          if (usuariosSeleccionados.has(leg.usuarioId)) continue;
          const tieneFicha = fichas.some((f) => f.usuarioId === leg.usuarioId);
          if (!tieneFicha) {
            await this.membresias.quitarRol(leg.usuarioId, equipoId, tx);
          }
        }

        for (const f of fichas) {
          let permisos = normalizarPermisos(Array.isArray(f.permisos) ? f.permisos : []);
          let rolBase = f.rolBase;
          // Si fue asignado como entrenador (`editor`) de este equipo y no tenía
          // permiso `equipos_editar`, se lo habilitamos para mantener coherencia entre
          // `academia_personal_equipos` y `usuarios_equipos`.
          if (deseados.has(f.id) && !permisos.includes('equipos_editar')) {
            permisos = normalizarPermisos([...permisos, 'equipos_editar']);
            if (rolBase === 'viewer') rolBase = 'editor';
            await tx
              .update(academiaPersonal)
              .set({ permisos, rolBase, actualizadoEn: new Date() })
              .where(eq(academiaPersonal.id, f.id));
          }
          if (f.estado !== 'activo' || !f.usuarioId) continue;
          const asigs = await tx
            .select({
              equipoId: academiaPersonalEquipos.equipoId,
              rolEquipo: academiaPersonalEquipos.rolEquipo,
            })
            .from(academiaPersonalEquipos)
            .where(eq(academiaPersonalEquipos.personalId, f.id));
          await this.sincronizarMembresiasTx(
            tx,
            academiaId,
            f.usuarioId,
            rolBase,
            permisos,
            f.todosLosEquipos,
            asigs,
          );
        }
      } else {
        for (const leg of legacyEditores) {
          await this.membresias.quitarRol(leg.usuarioId, equipoId, tx);
        }
      }
    });

    const entrenadores = idsMaterializados.length
      ? await this.db.db
          .select({ id: academiaPersonal.id, nombre: academiaPersonal.nombre })
          .from(academiaPersonal)
          .where(inArray(academiaPersonal.id, idsMaterializados))
          .orderBy(asc(academiaPersonal.nombre))
      : [];

    return { equipoId, entrenadores };
  }

  /** Consulta pública (sin login) de una invitación de personal por token. */
  async obtenerInvitacionPublica(token: string): Promise<InvitacionPersonalPublicaVista> {
    const [inv] = await this.db.db
      .select()
      .from(academiaPersonalInvitaciones)
      .where(eq(academiaPersonalInvitaciones.token, token.trim()))
      .limit(1);

    if (!inv) throw new NotFoundException('Invitación no encontrada');

    const [miembro] = await this.db.db
      .select()
      .from(academiaPersonal)
      .where(eq(academiaPersonal.id, inv.personalId))
      .limit(1);
    if (!miembro) throw new NotFoundException('Invitación no encontrada');

    const [academiaNombre, equiposAsig] = await Promise.all([
      this.nombreAcademia(miembro.academiaId),
      this.db.db
        .select({
          id: equipos.id,
          nombre: equipos.nombre,
          rolEquipo: academiaPersonalEquipos.rolEquipo,
        })
        .from(academiaPersonalEquipos)
        .innerJoin(equipos, eq(equipos.id, academiaPersonalEquipos.equipoId))
        .where(and(eq(academiaPersonalEquipos.personalId, miembro.id), isNull(equipos.archivadoEn)))
        .orderBy(asc(equipos.nombre)),
    ]);

    const estado: InvitacionPersonalPublicaVista['estado'] = inv.canjeadaEn
      ? 'canjeada'
      : inv.revocadaEn
        ? 'revocada'
        : inv.expiraEn.getTime() <= Date.now()
          ? 'expirada'
          : 'vigente';

    return {
      estado,
      academia: { id: miembro.academiaId, nombre: academiaNombre },
      miembro: {
        nombre: miembro.nombre,
        cargo: miembro.cargo,
        rolBase: miembro.rolBase,
        todosLosEquipos: miembro.todosLosEquipos,
        permisos: normalizarPermisos(Array.isArray(miembro.permisos) ? miembro.permisos : []),
        equipos: equiposAsig,
      },
      codigo: inv.codigo,
      expiraEn: inv.expiraEn.toISOString(),
    };
  }

  /** Acepta una invitación de personal desde el panel web (usuario autenticado). */
  async aceptarPorToken(
    token: string,
    usuarioId: string,
  ): Promise<{ academiaId: string; academiaNombre: string; yaVinculado: boolean }> {
    const res = await this.canjearInvitacion({ token: token.trim() }, usuarioId);
    if (res.estado === 'ok_personal') {
      return {
        academiaId: res.academiaId,
        academiaNombre: res.academiaNombre,
        yaVinculado: false,
      };
    }
    if (res.estado === 'ya_vinculado_personal') {
      const [inv] = await this.db.db
        .select({ academiaId: academiaPersonal.academiaId })
        .from(academiaPersonalInvitaciones)
        .innerJoin(
          academiaPersonal,
          eq(academiaPersonal.id, academiaPersonalInvitaciones.personalId),
        )
        .where(eq(academiaPersonalInvitaciones.token, token.trim()))
        .limit(1);
      return {
        academiaId: inv?.academiaId ?? '',
        academiaNombre: res.academiaNombre,
        yaVinculado: true,
      };
    }
    if (res.estado === 'expirada') throw new ConflictException('Esta invitación venció');
    if (res.estado === 'revocada') throw new ConflictException('Esta invitación fue revocada');
    if (res.estado === 'agotada') {
      throw new ConflictException('Esta invitación ya fue usada por otra cuenta');
    }
    throw new NotFoundException('Invitación no encontrada');
  }

  /** Canjea una invitación de personal por código `YAKO-XXXXXX` (bot `/unirme` o panel). */
  async canjearPorCodigo(codigo: string, usuarioId: string): Promise<ResultadoCanjePersonal> {
    return this.canjearInvitacion({ codigo: codigo.trim().toUpperCase() }, usuarioId);
  }

  /** Para preguntar en el chat; `null` si el enlace ya no sirve. */
  async porConfirmar(
    codigo: string,
  ): Promise<{ academia: string; nombre: string; cargo: string | null } | null> {
    const [fila] = await this.db.db
      .select({
        academia: academias.nombre,
        nombre: academiaPersonal.nombre,
        cargo: academiaPersonal.cargo,
      })
      .from(academiaPersonalInvitaciones)
      .innerJoin(academiaPersonal, eq(academiaPersonal.id, academiaPersonalInvitaciones.personalId))
      .innerJoin(academias, eq(academias.id, academiaPersonal.academiaId))
      .where(
        and(
          eq(academiaPersonalInvitaciones.codigo, codigo),
          isNull(academiaPersonalInvitaciones.canjeadaEn),
          isNull(academiaPersonalInvitaciones.revocadaEn),
          gt(academiaPersonalInvitaciones.expiraEn, new Date()),
          isNull(academiaPersonal.usuarioId),
        ),
      );

    return fila ?? null;
  }

  /** «No soy yo»: el enlace le llegó a otra persona y deja de servir. */
  async rechazar(codigo: string): Promise<void> {
    await this.db.db
      .update(academiaPersonalInvitaciones)
      .set({ revocadaEn: new Date() })
      .where(
        and(
          eq(academiaPersonalInvitaciones.codigo, codigo),
          isNull(academiaPersonalInvitaciones.canjeadaEn),
          isNull(academiaPersonalInvitaciones.revocadaEn),
        ),
      );
  }

  private async canjearInvitacion(
    filtro: { token?: string; codigo?: string },
    usuarioId: string,
  ): Promise<ResultadoCanjePersonal> {
    const canje = await this.db.db.transaction(async (tx): Promise<ResultadoCanjePersonal> => {
      const condicion = filtro.token
        ? eq(academiaPersonalInvitaciones.token, filtro.token)
        : eq(academiaPersonalInvitaciones.codigo, filtro.codigo ?? '');

      const [inv] = await tx
        .select()
        .from(academiaPersonalInvitaciones)
        .where(condicion)
        .for('update')
        .limit(1);

      if (!inv) return { estado: 'no_existe' };

      const [miembro] = await tx
        .select()
        .from(academiaPersonal)
        .where(eq(academiaPersonal.id, inv.personalId))
        .for('update')
        .limit(1);

      if (!miembro) return { estado: 'no_existe' };
      const academiaNombre = await this.nombreAcademia(miembro.academiaId, tx);

      if (miembro.usuarioId === usuarioId) {
        return { estado: 'ya_vinculado_personal', academiaNombre };
      }
      if (inv.revocadaEn) return { estado: 'revocada' };
      if (inv.canjeadaEn || miembro.usuarioId) return { estado: 'agotada' };
      if (inv.expiraEn.getTime() <= Date.now()) return { estado: 'expirada' };

      // Evitar duplicar si el usuario ya tenía otra ficha explícita en la misma academia
      const [otraFicha] = await tx
        .select({ id: academiaPersonal.id })
        .from(academiaPersonal)
        .where(
          and(
            eq(academiaPersonal.academiaId, miembro.academiaId),
            eq(academiaPersonal.usuarioId, usuarioId),
          ),
        )
        .limit(1);
      if (otraFicha) {
        return { estado: 'ya_vinculado_personal', academiaNombre };
      }

      const ahora = new Date();
      await tx
        .update(academiaPersonal)
        .set({
          usuarioId,
          estado: 'activo',
          activadoEn: ahora,
          actualizadoEn: ahora,
        })
        .where(eq(academiaPersonal.id, miembro.id));

      await tx
        .update(academiaPersonalInvitaciones)
        .set({ canjeadaEn: ahora })
        .where(eq(academiaPersonalInvitaciones.id, inv.id));

      const asignaciones = await tx
        .select({
          equipoId: academiaPersonalEquipos.equipoId,
          rolEquipo: academiaPersonalEquipos.rolEquipo,
        })
        .from(academiaPersonalEquipos)
        .where(eq(academiaPersonalEquipos.personalId, miembro.id));

      const permisos = normalizarPermisos(Array.isArray(miembro.permisos) ? miembro.permisos : []);
      await this.sincronizarMembresiasTx(
        tx,
        miembro.academiaId,
        usuarioId,
        miembro.rolBase,
        permisos,
        miembro.todosLosEquipos,
        asignaciones,
      );

      return {
        estado: 'ok_personal',
        academiaId: miembro.academiaId,
        academiaNombre,
        cargo: miembro.cargo,
        equiposCount: asignaciones.length,
        todosLosEquipos: miembro.todosLosEquipos,
      };
    });
    if (canje.estado === 'ok_personal') {
      await this.eventosDominio?.emitirNovedadStaff({ academiaId: canje.academiaId });
    }

    return canje;
  }

  private async crearInvitacionTx(tx: EjecutorDb, personalId: string, creadoPor: string) {
    const expiraEn = new Date();
    expiraEn.setDate(expiraEn.getDate() + VIGENCIA_INVITACION_DIAS);
    const [inv] = await tx
      .insert(academiaPersonalInvitaciones)
      .values({
        personalId,
        token: this.generarToken(),
        codigo: await this.generarCodigoUnico(tx),
        expiraEn,
        creadoPor,
      })
      .returning();
    return inv;
  }

  private async obtenerVista(
    academiaId: string,
    personalId: string,
  ): Promise<PersonalAcademiaVista | null> {
    const { personal } = await this.listar(academiaId);
    return personal.find((p) => p.id === personalId) ?? null;
  }

  /**
   * Si `idOusuarioId` corresponde a una ficha existente de `academia_personal`, la devuelve.
   * Si corresponde a un miembro heredado en `usuarios_equipos`, crea su ficha explícita
   * (`estado = 'activo'`) conservando sus equipos y rol para poder editarla sin fricción.
   */
  private async resolverOMaterializar(
    academiaId: string,
    idOusuarioId: string,
    actorId: string,
  ): Promise<string> {
    const [porId] = await this.db.db
      .select({ id: academiaPersonal.id })
      .from(academiaPersonal)
      .where(
        and(eq(academiaPersonal.id, idOusuarioId), eq(academiaPersonal.academiaId, academiaId)),
      )
      .limit(1);
    if (porId) return porId.id;

    const [porUsuario] = await this.db.db
      .select({ id: academiaPersonal.id })
      .from(academiaPersonal)
      .where(
        and(
          eq(academiaPersonal.usuarioId, idOusuarioId),
          eq(academiaPersonal.academiaId, academiaId),
        ),
      )
      .limit(1);
    if (porUsuario) return porUsuario.id;

    // Buscar si existe como miembro heredado en `usuarios_equipos` dentro de esta academia
    const legacy = await this.db.db
      .select({
        usuarioId: usuarios.id,
        nombre: usuarios.nombre,
        equipoId: equipos.id,
        rol: usuariosEquipos.rol,
        creadoEn: usuariosEquipos.creadoEn,
      })
      .from(usuariosEquipos)
      .innerJoin(usuarios, eq(usuarios.id, usuariosEquipos.usuarioId))
      .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
      .where(and(eq(usuariosEquipos.usuarioId, idOusuarioId), eq(equipos.academiaId, academiaId)));

    if (legacy.length === 0) {
      throw new NotFoundException('Miembro del personal no encontrado');
    }

    let rolMax: Rol = 'viewer';
    for (const f of legacy) {
      if (cumpleRol(f.rol, rolMax)) rolMax = f.rol;
    }

    const permisos = permisosPorRolHeredado(rolMax);
    const [creado] = await this.db.db.transaction(async (tx) => {
      const [ficha] = await tx
        .insert(academiaPersonal)
        .values({
          academiaId,
          usuarioId: idOusuarioId,
          nombre: legacy[0].nombre,
          cargo: rolMax === 'admin' ? 'Director' : rolMax === 'editor' ? 'Entrenador' : 'Consulta',
          estado: 'activo',
          rolBase: rolMax,
          todosLosEquipos: rolMax === 'admin',
          permisos,
          creadoPor: actorId,
          activadoEn: legacy[0].creadoEn,
        })
        .returning({ id: academiaPersonal.id });

      await tx.insert(academiaPersonalEquipos).values(
        legacy.map((l) => ({
          personalId: ficha.id,
          equipoId: l.equipoId,
          rolEquipo: l.rol,
        })),
      );
      return [ficha];
    });

    return creado.id;
  }

  /**
   * Sincroniza `usuarios_equipos` en `academiaId` para que el bot de Telegram y
   * las consultas por equipo respeten exactamente la configuración del miembro.
   */
  private async sincronizarMembresiasTx(
    tx: EjecutorDb,
    academiaId: string,
    usuarioId: string,
    rolBase: Rol,
    permisos: readonly PermisoModulo[],
    todosLosEquipos: boolean,
    asignaciones: readonly { equipoId: string; rolEquipo: Rol }[],
  ): Promise<void> {
    if (todosLosEquipos) {
      const todos = await tx
        .select({ id: equipos.id })
        .from(equipos)
        .where(eq(equipos.academiaId, academiaId));
      const rolExplicitoPorEquipo = new Map(asignaciones.map((a) => [a.equipoId, a.rolEquipo]));
      await this.membresias.sincronizarEquiposEnAcademia(
        usuarioId,
        academiaId,
        todos.map((e) => ({
          equipoId: e.id,
          // Quien dirige también puede entrenar uno: no deja de ser admin ahí.
          rol: rolParaEquipoAsignado(rolBase, permisos, rolExplicitoPorEquipo.get(e.id)),
        })),
        tx,
      );
      return;
    }

    await this.membresias.sincronizarEquiposEnAcademia(
      usuarioId,
      academiaId,
      asignaciones.map((a) => ({
        equipoId: a.equipoId,
        rol: rolParaEquipoAsignado(rolBase, permisos, a.rolEquipo),
      })),
      tx,
    );
  }

  /** Lista combinada de miembros (explícitos + heredados) para verificar protección de último admin. */
  private async resumenAdminsTx(
    academiaId: string,
    tx: EjecutorDb,
  ): Promise<ResumenAdminMiembro[]> {
    const [explicitos, legacy] = await Promise.all([
      tx
        .select({
          id: academiaPersonal.id,
          usuarioId: academiaPersonal.usuarioId,
          estado: academiaPersonal.estado,
          permisos: academiaPersonal.permisos,
        })
        .from(academiaPersonal)
        .where(eq(academiaPersonal.academiaId, academiaId)),
      tx
        .select({
          usuarioId: usuariosEquipos.usuarioId,
          rol: usuariosEquipos.rol,
        })
        .from(usuariosEquipos)
        .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
        .where(and(eq(equipos.academiaId, academiaId), eq(usuariosEquipos.rol, 'admin'))),
    ]);

    const conFicha = new Set(
      explicitos.map((e) => e.usuarioId).filter((u): u is string => u !== null),
    );
    const resultado: ResumenAdminMiembro[] = explicitos.map((e) => ({
      id: e.id,
      estado: e.estado,
      permisos: normalizarPermisos(Array.isArray(e.permisos) ? e.permisos : []),
    }));

    const legacyAdminsUnicos = new Set(legacy.map((l) => l.usuarioId));
    for (const uid of legacyAdminsUnicos) {
      if (conFicha.has(uid)) continue;
      resultado.push({
        id: uid,
        estado: 'activo',
        permisos: permisosPorRolHeredado('admin'),
      });
    }

    return resultado;
  }
}
