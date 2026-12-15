import { Injectable } from '@nestjs/common';
import { and, count, eq, gte } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { consultasIa, consultasIaAcademia } from '../db/schema';
import type { AudienciaIa } from '../db/schema/consultas-ia';

export interface NuevaConsultaIa {
  equipoId: string;
  usuarioId?: string;
  audiencia: AudienciaIa;
  proveedor: string;
  modelo: string;
  preguntaAnonima: string;
  respuestaAnonima: string;
  herramientasUsadas: string[];
  tokensEntrada: number;
  tokensSalida: number;
  latenciaMs: number;
}

export interface NuevaConsultaIaAcademia {
  academiaId: string;
  usuarioId?: string;
  proveedor: string;
  modelo: string;
  preguntaAnonima: string;
  respuestaAnonima: string;
  herramientasUsadas: string[];
  tokensEntrada: number;
  tokensSalida: number;
  latenciaMs: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  /**
   * Cuántas respondió el staff del equipo desde `desde`: para el tope diario.
   * Las de las familias no cuentan acá —tienen su propio tope por persona—,
   * así veinte papás preguntando no le dejan al entrenador sin preguntas.
   */
  async contarDelStaffDesde(equipoId: string, desde: Date): Promise<number> {
    const [fila] = await this.db.db
      .select({ total: count() })
      .from(consultasIa)
      .where(
        and(
          eq(consultasIa.equipoId, equipoId),
          eq(consultasIa.audiencia, 'staff'),
          gte(consultasIa.creadoEn, desde),
        ),
      );

    return fila?.total ?? 0;
  }

  /** Cuántas hizo esta persona como familia desde `desde`: su tope diario. */
  async contarDeFamiliaDesde(usuarioId: string, desde: Date): Promise<number> {
    const [fila] = await this.db.db
      .select({ total: count() })
      .from(consultasIa)
      .where(
        and(
          eq(consultasIa.usuarioId, usuarioId),
          eq(consultasIa.audiencia, 'familia'),
          gte(consultasIa.creadoEn, desde),
        ),
      );

    return fila?.total ?? 0;
  }

  /** 👍 = 1, 👎 = -1. Solo dentro del equipo: un id ajeno no cambia nada. */
  async calificar(id: string, equipoId: string, calificacion: 1 | -1): Promise<boolean> {
    if (!UUID.test(id) || !UUID.test(equipoId)) return false;

    const filas = await this.db.db
      .update(consultasIa)
      .set({ calificacion })
      .where(and(eq(consultasIa.id, id), eq(consultasIa.equipoId, equipoId)))
      .returning({ id: consultasIa.id });

    return filas.length > 0;
  }

  async registrarDeAcademia(consulta: NuevaConsultaIaAcademia): Promise<string> {
    const [fila] = await this.db.db
      .insert(consultasIaAcademia)
      .values(consulta)
      .returning({ id: consultasIaAcademia.id });

    return fila.id;
  }

  async contarDeAcademiaDesde(academiaId: string, desde: Date): Promise<number> {
    const [fila] = await this.db.db
      .select({ total: count() })
      .from(consultasIaAcademia)
      .where(
        and(
          eq(consultasIaAcademia.academiaId, academiaId),
          gte(consultasIaAcademia.creadoEn, desde),
        ),
      );

    return fila?.total ?? 0;
  }

  async calificarDeAcademia(
    id: string,
    academiaId: string,
    calificacion: 1 | -1,
  ): Promise<boolean> {
    if (!UUID.test(id) || !UUID.test(academiaId)) return false;

    const filas = await this.db.db
      .update(consultasIaAcademia)
      .set({ calificacion })
      .where(and(eq(consultasIaAcademia.id, id), eq(consultasIaAcademia.academiaId, academiaId)))
      .returning({ id: consultasIaAcademia.id });

    return filas.length > 0;
  }
}
