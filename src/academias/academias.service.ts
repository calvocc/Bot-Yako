import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DbService, type EjecutorDb } from '../db/db.service';
import { academias } from '../db/schema';
import { abrirCuentaEn } from '../facturacion/cuentas.repo';
import { hoyLocal } from '../partidos/fechas';

@Injectable()
export class AcademiasService {
  constructor(private readonly db: DbService) {}

  /**
   * Crea la academia con su cuenta en gracia, juntas: una academia sin
   * cuenta no se podría facturar (ver `docs/yako-saas-producto.md`, 6.5).
   */
  async crear(nombre: string, hoy: string = hoyLocal()): Promise<{ id: string; nombre: string }> {
    return this.db.db.transaction((tx) => this.crearEn(tx, { nombre }, hoy));
  }

  /** Lo mismo, dentro de la transacción de quien llama. */
  async crearEn(
    tx: EjecutorDb,
    datos: { nombre: string; ciudad?: string },
    hoy: string = hoyLocal(),
  ): Promise<{ id: string; nombre: string }> {
    const [fila] = await tx
      .insert(academias)
      .values(datos)
      .returning({ id: academias.id, nombre: academias.nombre });

    await abrirCuentaEn(tx, fila.id, hoy);

    return fila;
  }

  async obtener(academiaId: string): Promise<{ id: string; nombre: string } | null> {
    const [fila] = await this.db.db
      .select({ id: academias.id, nombre: academias.nombre })
      .from(academias)
      .where(eq(academias.id, academiaId))
      .limit(1);

    return fila ?? null;
  }
}
