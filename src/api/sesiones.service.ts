import { Injectable } from '@nestjs/common';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { sesiones } from '../db/schema';
import { type Cara, debeRenovar, generarToken, hashToken, vencimiento } from './sesion';

export interface SesionActiva {
  id: string;
  usuarioId: string;
  cara: Cara;
  venceEn: Date;
  /** Si existe, es una sesión de invitado temporal (solo lectura en este equipo). */
  equipoInvitadoId?: string | null;
  invitadoId?: string | null;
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
  ): Promise<{ token: string; sesion: SesionActiva }> {
    const token = generarToken();
    const [fila] = await this.db.db
      .insert(sesiones)
      .values({
        usuarioId,
        cara,
        dispositivo: dispositivo?.slice(0, 200) ?? null,
        equipoInvitadoId: invitado?.equipoId ?? null,
        invitadoId: invitado?.invitadoId ?? null,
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
        venceEn: sesiones.venceEn,
      });

    return { token, sesion: fila };
  }

  /** La sesión del token si sigue vigente (no vencida ni revocada). */
  async validar(token: string, ahora: Date = new Date()): Promise<SesionActiva | null> {
    const [fila] = await this.db.db
      .select({
        id: sesiones.id,
        usuarioId: sesiones.usuarioId,
        cara: sesiones.cara,
        equipoInvitadoId: sesiones.equipoInvitadoId,
        invitadoId: sesiones.invitadoId,
        venceEn: sesiones.venceEn,
        ultimoUsoEn: sesiones.ultimoUsoEn,
      })
      .from(sesiones)
      .where(
        and(
          eq(sesiones.tokenHash, hashToken(token)),
          isNull(sesiones.revocadaEn),
          gt(sesiones.venceEn, ahora),
        ),
      )
      .limit(1);

    if (!fila) return null;

    const { ultimoUsoEn, ...sesion } = fila;

    // Las sesiones de invitado temporal tienen vencimiento fijo (no se renuevan).
    if (sesion.equipoInvitadoId || !debeRenovar(ultimoUsoEn, ahora)) return sesion;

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
}
