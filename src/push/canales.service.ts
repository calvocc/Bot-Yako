import { Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { avisosCanales } from '../db/schema';

export interface Canales {
  /** En sus navegadores. */
  yako: boolean;
  /** `null`: no ha escogido, y le llega por Telegram lo que no salió por WhatsApp. */
  telegram: boolean | null;
  cobros: boolean;
  comunicados: boolean;
}

export const CANALES_DE_SIEMPRE: Canales = {
  yako: true,
  telegram: null,
  cobros: true,
  comunicados: true,
};

/** Por dónde quiere cada persona sus avisos. Vale para todas sus caras. */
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
