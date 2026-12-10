import { Injectable } from '@nestjs/common';
import { and, eq, gt, lt } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { documentosPdf } from '../db/schema';

/**
 * Dónde viven los documentos del botón "📄 PDF" hasta que alguien lo toca.
 * Clase abstracta para usarla de token de Nest y poder cambiarla en tests.
 */
export abstract class AlmacenPdf {
  abstract guardar(id: string, contenido: unknown, segundos: number): Promise<void>;
  /** El contenido guardado, o `null` si no existe o ya venció. */
  abstract leer(id: string): Promise<unknown>;
}

/** En Postgres: el despliegue no tiene Redis (ver `documentosPdf`). */
@Injectable()
export class AlmacenPdfPostgres extends AlmacenPdf {
  constructor(private readonly db: DbService) {
    super();
  }

  async guardar(id: string, contenido: unknown, segundos: number): Promise<void> {
    const ahora = new Date();

    // Se aprovecha cada alta para barrer los vencidos: el índice por
    // `expira_en` lo vuelve barato y no hace falta una tarea aparte.
    await this.db.db.delete(documentosPdf).where(lt(documentosPdf.expiraEn, ahora));
    await this.db.db.insert(documentosPdf).values({
      id,
      contenido,
      expiraEn: new Date(ahora.getTime() + segundos * 1000),
    });
  }

  async leer(id: string): Promise<unknown> {
    const [fila] = await this.db.db
      .select({ contenido: documentosPdf.contenido })
      .from(documentosPdf)
      .where(and(eq(documentosPdf.id, id), gt(documentosPdf.expiraEn, new Date())))
      .limit(1);

    return fila?.contenido ?? null;
  }
}
