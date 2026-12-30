import { eq } from 'drizzle-orm';
import type { EjecutorDb } from '../db/db.service';
import { rachaConfig, rachaDias, retosCumplidos } from '../db/schema';

/**
 * Elimina completamente los datos de racha deportiva y retos de una persona
 * (incluyendo el motivo de pausa por lesión/enfermedad). Se llama al retirar a un
 * niño en equipos de familias y al anonimizar un menor en privacidad (Ley 1581).
 */
export async function borrarDatosRachaPersona(tx: EjecutorDb, personaId: string): Promise<void> {
  await tx.delete(rachaDias).where(eq(rachaDias.personaId, personaId));
  await tx.delete(retosCumplidos).where(eq(retosCumplidos.personaId, personaId));
  await tx.delete(rachaConfig).where(eq(rachaConfig.personaId, personaId));
}

/**
 * Copia configuración de racha, días marcados y retos cumplidos de una persona origen
 * hacia una persona destino sin pisar lo que la persona destino ya tenga.
 * Se usa al juntar equipos de familias y al fusionar fichas duplicadas de un niño.
 */
export async function copiarDatosRachaPersona(
  tx: EjecutorDb,
  origenPersonaId: string,
  destinoPersonaId: string,
): Promise<void> {
  if (origenPersonaId === destinoPersonaId) return;

  const [[config], dias, retos] = await Promise.all([
    tx.select().from(rachaConfig).where(eq(rachaConfig.personaId, origenPersonaId)).limit(1),
    tx.select().from(rachaDias).where(eq(rachaDias.personaId, origenPersonaId)),
    tx.select().from(retosCumplidos).where(eq(retosCumplidos.personaId, origenPersonaId)),
  ]);

  if (config) {
    await tx
      .insert(rachaConfig)
      .values({ ...config, personaId: destinoPersonaId })
      .onConflictDoNothing();
  }

  if (dias.length > 0) {
    await tx
      .insert(rachaDias)
      .values(
        dias.map((d) => ({
          personaId: destinoPersonaId,
          fecha: d.fecha,
          marca: d.marca,
          origen: d.origen,
          marcadoPor: d.marcadoPor,
          creadoEn: d.creadoEn,
        })),
      )
      .onConflictDoNothing();
  }

  if (retos.length > 0) {
    await tx
      .insert(retosCumplidos)
      .values(
        retos.map((r) => ({
          personaId: destinoPersonaId,
          retoId: r.retoId,
          semana: r.semana,
          fecha: r.fecha,
          esDeLaSemana: r.esDeLaSemana,
          cuentaEnRanking: r.cuentaEnRanking,
          puntosGanados: r.puntosGanados,
          marcadoPor: r.marcadoPor,
          creadoEn: r.creadoEn,
        })),
      )
      .onConflictDoNothing();
  }
}
