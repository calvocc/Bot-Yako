import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import { limpiarNombre } from '../core/limpiar-nombre';
import { DbService } from '../db/db.service';
import { equipos, invitadosAcceso } from '../db/schema';
import { ordenarSecciones, SECCIONES_INVITADO, type SeccionInvitado } from './invitado-secciones';
import { generarToken, hashToken } from './sesion';
import { SesionesService, type SesionActiva } from './sesiones.service';

const DIA_MS = 24 * 60 * 60 * 1000;
export const MIN_DIAS_INVITADO = 1;
export const MAX_DIAS_INVITADO = 7;

export interface InvitadoPanel {
  id: string;
  equipoId: string;
  equipoNombre: string;
  nombre: string;
  secciones: SeccionInvitado[];
  expiraEn: string;
  revocadoEn: string | null;
  creadoEn: string;
  activo: boolean;
}

const enEquipos = (ids: readonly string[] | null) =>
  ids ? inArray(invitadosAcceso.equipoId, [...ids]) : undefined;

/**
 * Enlaces temporales de invitado (1 a 7 días): permiten ver las partes elegidas
 * de un único equipo sin poder modificar nada, y se pueden revocar al instante.
 */
@Injectable()
export class InvitadosService {
  constructor(
    private readonly db: DbService,
    private readonly sesiones: SesionesService,
  ) {}

  /** `equipoIds` limita a los equipos de quien pregunta; `null` = todos. */
  async listar(
    academiaId: string,
    equipoIds: readonly string[] | null = null,
    ahora: Date = new Date(),
  ): Promise<InvitadoPanel[]> {
    const filas = await this.db.db
      .select({
        id: invitadosAcceso.id,
        equipoId: invitadosAcceso.equipoId,
        equipoNombre: equipos.nombre,
        nombre: invitadosAcceso.nombre,
        secciones: invitadosAcceso.secciones,
        expiraEn: invitadosAcceso.expiraEn,
        revocadoEn: invitadosAcceso.revocadoEn,
        creadoEn: invitadosAcceso.creadoEn,
      })
      .from(invitadosAcceso)
      .innerJoin(equipos, eq(equipos.id, invitadosAcceso.equipoId))
      .where(and(eq(invitadosAcceso.academiaId, academiaId), enEquipos(equipoIds)))
      .orderBy(desc(invitadosAcceso.creadoEn));

    return filas.map((f) => ({
      id: f.id,
      equipoId: f.equipoId,
      equipoNombre: f.equipoNombre,
      nombre: f.nombre,
      secciones: ordenarSecciones(f.secciones),
      expiraEn: f.expiraEn.toISOString(),
      revocadoEn: f.revocadoEn ? f.revocadoEn.toISOString() : null,
      creadoEn: f.creadoEn.toISOString(),
      activo: f.revocadoEn === null && f.expiraEn.getTime() > ahora.getTime(),
    }));
  }

  async crear(
    academiaId: string,
    entrada: { equipoId: string; nombre: string; dias: number; secciones?: SeccionInvitado[] },
    usuarioId: string,
    ahora: Date = new Date(),
  ): Promise<{ invitado: InvitadoPanel; token: string }> {
    const nombre = limpiarNombre(entrada.nombre);
    if (!nombre) throw new BadRequestException('El nombre del invitado no puede estar vacío');
    if (
      !Number.isInteger(entrada.dias) ||
      entrada.dias < MIN_DIAS_INVITADO ||
      entrada.dias > MAX_DIAS_INVITADO
    ) {
      throw new BadRequestException(
        `La duración debe ser entre ${MIN_DIAS_INVITADO} y ${MAX_DIAS_INVITADO} días`,
      );
    }

    const secciones = ordenarSecciones(entrada.secciones ?? SECCIONES_INVITADO);
    if (secciones.length === 0) {
      throw new BadRequestException('Escoge al menos una parte del equipo');
    }

    const [equipo] = await this.db.db
      .select({ id: equipos.id, nombre: equipos.nombre })
      .from(equipos)
      .where(
        and(
          eq(equipos.id, entrada.equipoId),
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
        ),
      )
      .limit(1);

    if (!equipo) throw new NotFoundException('Equipo no encontrado');

    const token = generarToken();
    const expiraEn = new Date(ahora.getTime() + entrada.dias * DIA_MS);

    const [fila] = await this.db.db
      .insert(invitadosAcceso)
      .values({
        academiaId,
        equipoId: equipo.id,
        nombre,
        secciones,
        tokenHash: hashToken(token),
        expiraEn,
        creadoPor: usuarioId,
      })
      .returning({
        id: invitadosAcceso.id,
        expiraEn: invitadosAcceso.expiraEn,
        creadoEn: invitadosAcceso.creadoEn,
      });

    return {
      token,
      invitado: {
        id: fila.id,
        equipoId: equipo.id,
        equipoNombre: equipo.nombre,
        nombre,
        secciones,
        expiraEn: fila.expiraEn.toISOString(),
        revocadoEn: null,
        creadoEn: fila.creadoEn.toISOString(),
        activo: true,
      },
    };
  }

  async revocar(
    academiaId: string,
    invitadoId: string,
    equipoIds: readonly string[] | null = null,
    ahora: Date = new Date(),
  ): Promise<void> {
    const [fila] = await this.db.db
      .update(invitadosAcceso)
      .set({ revocadoEn: ahora })
      .where(
        and(
          eq(invitadosAcceso.id, invitadoId),
          eq(invitadosAcceso.academiaId, academiaId),
          enEquipos(equipoIds),
        ),
      )
      .returning({ id: invitadosAcceso.id });

    if (!fila) throw new NotFoundException('Invitado no encontrado');

    // Cortar también las sesiones ya abiertas con ese enlace.
    await this.sesiones.revocarPorInvitado(invitadoId, ahora);
  }

  /** Canjea el token del enlace temporal por una sesión limitada a ese equipo. */
  async canjear(
    token: string,
    dispositivo: string | null = null,
    ahora: Date = new Date(),
  ): Promise<{ token: string; sesion: SesionActiva; equipo: { id: string; nombre: string } }> {
    const limpio = token.trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(limpio)) {
      throw new UnauthorizedException('El enlace de invitado no es válido o venció');
    }

    const [invitado] = await this.db.db
      .select({
        id: invitadosAcceso.id,
        equipoId: invitadosAcceso.equipoId,
        equipoNombre: equipos.nombre,
        expiraEn: invitadosAcceso.expiraEn,
        creadoPor: invitadosAcceso.creadoPor,
      })
      .from(invitadosAcceso)
      .innerJoin(equipos, eq(equipos.id, invitadosAcceso.equipoId))
      .where(
        and(
          eq(invitadosAcceso.tokenHash, hashToken(limpio)),
          isNull(invitadosAcceso.revocadoEn),
          isNull(equipos.archivadoEn),
          gt(invitadosAcceso.expiraEn, ahora),
        ),
      )
      .limit(1);

    if (!invitado?.creadoPor) {
      throw new UnauthorizedException('El enlace de invitado no es válido o venció');
    }

    const { token: tokenSesion, sesion } = await this.sesiones.crear(
      invitado.creadoPor,
      'academia',
      dispositivo ?? `invitado:${invitado.id}`,
      ahora,
      {
        equipoId: invitado.equipoId,
        invitadoId: invitado.id,
        venceEn: invitado.expiraEn,
      },
    );

    return {
      token: tokenSesion,
      sesion,
      equipo: { id: invitado.equipoId, nombre: invitado.equipoNombre },
    };
  }
}
