import { Injectable } from '@nestjs/common';
import { and, count, eq, gte } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { consultasIa } from '../db/schema';

export interface NuevaConsultaIa {
  equipoId: string;
  proveedor: string;
  modelo: string;
  preguntaAnonima: string;
  respuestaAnonima: string;
  herramientasUsadas: string[];
  tokensEntrada: number;
  tokensSalida: number;
  latenciaMs: number;
}

/** Las preguntas a la IA respondidas (ver `consultasIa`). */
@Injectable()
export class ConsultasIaRepo {
  constructor(private readonly db: DbService) {}

  async registrar(consulta: NuevaConsultaIa): Promise<string> {
    const [fila] = await this.db.db
      .insert(consultasIa)
      .values(consulta)
      .returning({ id: consultasIa.id });

    return fila.id;
  }

  /** Cuántas respondió el equipo desde `desde`: para el tope diario. */
  async contarDesde(equipoId: string, desde: Date): Promise<number> {
    const [fila] = await this.db.db
      .select({ total: count() })
      .from(consultasIa)
      .where(and(eq(consultasIa.equipoId, equipoId), gte(consultasIa.creadoEn, desde)));

    return fila?.total ?? 0;
  }

  /** 👍 = 1, 👎 = -1. Solo dentro del equipo: un id ajeno no cambia nada. */
  async calificar(id: string, equipoId: string, calificacion: 1 | -1): Promise<boolean> {
    const filas = await this.db.db
      .update(consultasIa)
      .set({ calificacion })
      .where(and(eq(consultasIa.id, id), eq(consultasIa.equipoId, equipoId)))
      .returning({ id: consultasIa.id });

    return filas.length > 0;
  }
}
