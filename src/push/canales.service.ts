import { Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { avisosCanales } from '../db/schema';

export interface Canales {
  /** En sus navegadores. */
  yako: boolean;
  /** `null`: no ha escogido, y le llega por Telegram lo que no salió por WhatsApp. */
  telegram: boolean | null;
  /** Lo mismo para los avisos del personal, que no salen por WhatsApp. */
  telegramStaff: boolean | null;
  cobros: boolean;
  comunicados: boolean;
}

export const CANALES_DE_SIEMPRE: Canales = {
  yako: true,
  telegram: null,
  telegramStaff: null,
  cobros: true,
  comunicados: true,
};

/**
 * Los de cobros y comunicados se pueden apagar; los demás tienen su propio ajuste.
 * Vale para Telegram y los navegadores: WhatsApp tiene su permiso aparte.
 */
export function quiereAviso(canales: Canales, tipo?: string): boolean {
  if (tipo === 'comunicado') return canales.comunicados;

  return tipo === 'cobro_nuevo' || tipo === 'cobro_recordatorio' || tipo === 'pago'
    ? canales.cobros
    : true;
}

/** Por dónde quiere cada persona sus avisos. */
@Injectable()
export class CanalesService {
  constructor(private readonly db: DbService) {}

  async de(usuarioId: string): Promise<Canales> {
    return (await this.deVarios([usuarioId]))(usuarioId);
  }

  /** Quien no tiene fila recibe como siempre. */
  async deVarios(usuarioIds: readonly string[]): Promise<(usuarioId: string) => Canales> {
    const ids = [...new Set(usuarioIds)];
    const filas =
      ids.length > 0
        ? await this.db.db.select().from(avisosCanales).where(inArray(avisosCanales.usuarioId, ids))
        : [];
    const porUsuario = new Map(filas.map((f) => [f.usuarioId, f]));

    return (id) => porUsuario.get(id) ?? CANALES_DE_SIEMPRE;
  }

  async guardar(usuarioId: string, cambios: Partial<Canales>): Promise<void> {
    if (Object.values(cambios).every((v) => v === undefined)) return;
    await this.db.db
      .insert(avisosCanales)
      .values({ usuarioId, ...cambios })
      .onConflictDoUpdate({
        target: avisosCanales.usuarioId,
        set: { ...cambios, actualizadoEn: new Date() },
      });
  }
}
