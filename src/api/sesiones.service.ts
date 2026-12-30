import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { comunidadBloqueosGraves, invitadosAcceso, sesiones } from '../db/schema';
import { ordenarSecciones, type SeccionInvitado } from './invitado-secciones';
import { type Cara, debeRenovar, generarToken, hashToken, vencimiento } from './sesion';

export interface SesionActiva {
  id: string;
  usuarioId: string;
  cara: Cara;
  venceEn: Date;
  /** Si existe, es una sesión de invitado temporal (solo lectura en este equipo). */
  equipoInvitadoId?: string | null;
  invitadoId?: string | null;
  /** Solo en la sesión de invitado: qué puede ver de su equipo. */
  seccionesInvitado?: SeccionInvitado[];
  /** True si la sesión se abrió con passkey (huella o rostro). */
  conPasskey?: boolean;
  /** `validar` corrió el vencimiento en este pedido: hay que reemitir la cookie. */
  renovada?: boolean;
}

/**
 * Sesiones del panel web. El token sale una sola vez (al crearla); la base
 * guarda su hash. Validar renueva el vencimiento si pasó un día desde el
 * último uso: quien entra seguido no vuelve a pedir código.
 */
@Injectable()
export class SesionesService {
  constructor(private readonly db: DbService) {}

  async crear(
    usuarioId: string,
    cara: Cara,
    dispositivo: string | null = null,
    ahora: Date = new Date(),
    invitado?: { equipoId: string; invitadoId: string; venceEn: Date },
    conPasskey = false,
  ): Promise<{ token: string; sesion: SesionActiva }> {
    if (await this.tieneBloqueoGrave(usuarioId)) {
      throw new ForbiddenException(
        'Esta cuenta se encuentra bloqueada preventivamente por un reporte grave pendiente de revisión por Yako',
      );
    }

    const token = generarToken();
    const [fila] = await this.db.db
      .insert(sesiones)
      .values({
        usuarioId,
        cara,
        dispositivo: dispositivo?.slice(0, 200) ?? null,
        equipoInvitadoId: invitado?.equipoId ?? null,
        invitadoId: invitado?.invitadoId ?? null,
        conPasskey: invitado ? false : conPasskey,
        tokenHash: hashToken(token),
        venceEn: invitado?.venceEn ?? vencimiento(cara, ahora),
        ultimoUsoEn: ahora,
      })
      .returning({
        id: sesiones.id,
        usuarioId: sesiones.usuarioId,
        cara: sesiones.cara,
        equipoInvitadoId: sesiones.equipoInvitadoId,
        invitadoId: sesiones.invitadoId,
        conPasskey: sesiones.conPasskey,
        venceEn: sesiones.venceEn,
      });

    return { token, sesion: fila };
  }

  /**
   * La sesión del token si sigue vigente: no vencida, no revocada y sin un bloqueo
   * grave. Va en una sola consulta porque se hace en cada pedido.
   */
  async validar(token: string, ahora: Date = new Date()): Promise<SesionActiva | null> {
    const [fila] = await this.db.db
      .select({
        sesion: {
          id: sesiones.id,
          usuarioId: sesiones.usuarioId,
          cara: sesiones.cara,
          equipoInvitadoId: sesiones.equipoInvitadoId,
          invitadoId: sesiones.invitadoId,
          conPasskey: sesiones.conPasskey,
          venceEn: sesiones.venceEn,
          ultimoUsoEn: sesiones.ultimoUsoEn,
        },
        bloqueoId: comunidadBloqueosGraves.id,
        secciones: invitadosAcceso.secciones,
      })
      .from(sesiones)
      .leftJoin(invitadosAcceso, eq(invitadosAcceso.id, sesiones.invitadoId))
      .leftJoin(
        comunidadBloqueosGraves,
        and(
          eq(comunidadBloqueosGraves.usuarioId, sesiones.usuarioId),
          isNull(comunidadBloqueosGraves.levantadoEn),
        ),
      )
      .where(
        and(
          eq(sesiones.tokenHash, hashToken(token)),
          isNull(sesiones.revocadaEn),
          gt(sesiones.venceEn, ahora),
        ),
      )
      .limit(1);

    if (!fila || fila.bloqueoId) return null;

    const { ultimoUsoEn, ...sesion } = fila.sesion;

    // Las sesiones de invitado temporal tienen vencimiento fijo (no se renuevan).
    if (sesion.equipoInvitadoId) {
      return { ...sesion, seccionesInvitado: ordenarSecciones(fila.secciones ?? []) };
    }
    if (!debeRenovar(ultimoUsoEn, ahora)) return sesion;

    const venceEn = vencimiento(sesion.cara, ahora);

    await this.db.db
      .update(sesiones)
      .set({ ultimoUsoEn: ahora, venceEn })
      .where(and(eq(sesiones.id, sesion.id), isNull(sesiones.revocadaEn)));

    return { ...sesion, venceEn, renovada: true };
  }

  async revocarPorInvitado(invitadoId: string, ahora: Date = new Date()): Promise<void> {
    await this.db.db
      .update(sesiones)
      .set({ revocadaEn: ahora })
      .where(and(eq(sesiones.invitadoId, invitadoId), isNull(sesiones.revocadaEn)));
  }

  async revocar(sesionId: string, ahora: Date = new Date()): Promise<void> {
    await this.db.db
      .update(sesiones)
      .set({ revocadaEn: ahora })
      .where(and(eq(sesiones.id, sesionId), isNull(sesiones.revocadaEn)));
  }

  /** Revoca de inmediato todas las sesiones activas de un usuario (ej. bloqueo por caso grave). */
  async revocarTodasDeUsuario(usuarioId: string, ahora: Date = new Date()): Promise<void> {
    await this.db.db
      .update(sesiones)
      .set({ revocadaEn: ahora })
      .where(and(eq(sesiones.usuarioId, usuarioId), isNull(sesiones.revocadaEn)));
  }

  async tieneBloqueoGrave(usuarioId: string): Promise<boolean> {
    const [fila] = await this.db.db
      .select({ id: comunidadBloqueosGraves.id })
      .from(comunidadBloqueosGraves)
      .where(
        and(
          eq(comunidadBloqueosGraves.usuarioId, usuarioId),
          isNull(comunidadBloqueosGraves.levantadoEn),
        ),
      )
      .limit(1);
    return Boolean(fila);
  }
}
