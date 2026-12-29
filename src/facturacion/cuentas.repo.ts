import { eq } from 'drizzle-orm';
import type { EjecutorDb } from '../db/db.service';
import { cuentasAcademia, parametrosFacturacion } from '../db/schema';
import { sumarDias } from '../partidos/fechas';
import { PORCENTAJE_REPARTO_POR_DEFECTO, PRECIO_BASE_POR_DEFECTO } from './tarifas';

export interface ParametrosFacturacion {
  precioPorNino: number;
  porcentajeReparto: number;
  diasGracia: number;
  diaVencimiento: number;
  diaSoloLectura: number;
  instruccionesPago: string | null;
}

/**
 * Por si la fila no está (una base armada a mano): los valores iniciales de
 * la migración 0026, con la tarifa base vigente.
 */
const POR_DEFECTO: ParametrosFacturacion = {
  precioPorNino: PRECIO_BASE_POR_DEFECTO,
  porcentajeReparto: PORCENTAJE_REPARTO_POR_DEFECTO,
  diasGracia: 30,
  diaVencimiento: 5,
  diaSoloLectura: 10,
  instruccionesPago: null,
};

/** `env.schema.ts` ya lo validó al arrancar. */
function delEntorno(
  clave: 'YAKO_PRECIO_POR_NINO' | 'YAKO_DIAS_PRUEBA' | 'YAKO_PORCENTAJE_REPARTO',
): number | undefined {
  const valor = process.env[clave]?.trim();
  return valor ? Number(valor) : undefined;
}

/** El precio, el porcentaje de reparto y los días de prueba del `.env` mandan sobre los de la tabla. */
export async function leerParametros(ejecutor: EjecutorDb): Promise<ParametrosFacturacion> {
  const [fila] = await ejecutor
    .select({
      precioPorNino: parametrosFacturacion.precioPorNino,
      diasGracia: parametrosFacturacion.diasGracia,
      diaVencimiento: parametrosFacturacion.diaVencimiento,
      diaSoloLectura: parametrosFacturacion.diaSoloLectura,
      instruccionesPago: parametrosFacturacion.instruccionesPago,
    })
    .from(parametrosFacturacion)
    .where(eq(parametrosFacturacion.id, 1))
    .limit(1);

  const base = fila ?? POR_DEFECTO;

  return {
    ...base,
    precioPorNino: delEntorno('YAKO_PRECIO_POR_NINO') ?? base.precioPorNino,
    porcentajeReparto: delEntorno('YAKO_PORCENTAJE_REPARTO') ?? PORCENTAJE_REPARTO_POR_DEFECTO,
    diasGracia: delEntorno('YAKO_DIAS_PRUEBA') ?? base.diasGracia,
  };
}

/**
 * Abre la cuenta de una academia nueva, en gracia: `diasGracia` días
 * contando hoy. Sin dependencias de Nest para que `AcademiasService` la use
 * dentro de su propia transacción sin depender del módulo de facturación.
 */
export async function abrirCuentaEn(
  ejecutor: EjecutorDb,
  academiaId: string,
  hoy: string,
): Promise<void> {
  const { diasGracia } = await leerParametros(ejecutor);

  await ejecutor
    .insert(cuentasAcademia)
    .values({ academiaId, estado: 'gracia', graciaHasta: sumarDias(hoy, diasGracia - 1) })
    .onConflictDoNothing();
}

/**
 * Abre la cuenta de una academia nueva en estado `invitada` (Fase 4C): no se le
 * cobra Yako mientras sea invitada; `invitadaDesde` marca el inicio de sus 30
 * días de prueba completa.
 */
export async function abrirCuentaInvitadaEn(
  ejecutor: EjecutorDb,
  academiaId: string,
  hoy: string,
): Promise<void> {
  await ejecutor
    .insert(cuentasAcademia)
    .values({ academiaId, estado: 'invitada', graciaHasta: null, invitadaDesde: hoy })
    .onConflictDoNothing();
}
