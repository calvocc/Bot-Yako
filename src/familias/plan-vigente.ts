import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { EjecutorDb } from '../db/db.service';
import { pagosFamilia, planesNino } from '../db/schema';
import type { NivelPlanNino } from './planes';

export interface PlanVigentePersona {
  planActivo: NivelPlanNino;
  esPago: boolean;
  vigenteHasta: string | null;
}

/**
 * Fuente única de verdad del plan vigente HOY para un conjunto de personas.
 * Consulta primero los períodos aprobados en `pagos_familia` que cubren `hoy`
 * (respetando el plan de cada período pagado cuando se encolan planes distintos)
 * y cae a `planes_nino.vigente_hasta` si hay vigencia directa (ej. días de prueba/migrados).
 */
export async function planVigenteDePersonas(
  db: EjecutorDb,
  personaIds: readonly string[],
  hoy: string,
): Promise<Map<string, PlanVigentePersona>> {
  const resultado = new Map<string, PlanVigentePersona>();
  const unicos = [...new Set(personaIds.filter(Boolean))];
  if (unicos.length === 0) return resultado;

  const [pagosHoy, filasPlanes] = await Promise.all([
    db
      .select({
        personaId: pagosFamilia.personaId,
        plan: pagosFamilia.plan,
        vigenteHasta: pagosFamilia.vigenteHasta,
      })
      .from(pagosFamilia)
      .where(
        and(
          inArray(pagosFamilia.personaId, unicos),
          eq(pagosFamilia.estado, 'aprobado'),
          lte(pagosFamilia.vigenteDesde, hoy),
          gte(pagosFamilia.vigenteHasta, hoy),
        ),
      )
      .orderBy(desc(pagosFamilia.revisadoEn), desc(pagosFamilia.creadoEn)),
    db
      .select({
        personaId: planesNino.personaId,
        plan: planesNino.plan,
        vigenteHasta: planesNino.vigenteHasta,
      })
      .from(planesNino)
      .where(inArray(planesNino.personaId, unicos)),
  ]);

  const filaPorPersona = new Map(filasPlanes.map((f) => [f.personaId, f]));
  const pagoPorPersona = new Map<string, (typeof pagosHoy)[number]>();
  for (const p of pagosHoy) {
    if (!pagoPorPersona.has(p.personaId)) {
      pagoPorPersona.set(p.personaId, p);
    }
  }

  for (const pid of unicos) {
    const fila = filaPorPersona.get(pid);
    const pago = pagoPorPersona.get(pid);

    if (pago) {
      const nivel: NivelPlanNino = pago.plan === 'equipo' ? 'equipo' : 'jugador';
      resultado.set(pid, {
        planActivo: nivel,
        esPago: true,
        vigenteHasta: fila?.vigenteHasta ?? pago.vigenteHasta,
      });
      continue;
    }

    if (fila?.vigenteHasta && fila.vigenteHasta >= hoy && fila.plan !== 'gratis') {
      resultado.set(pid, {
        planActivo: fila.plan,
        esPago: true,
        vigenteHasta: fila.vigenteHasta,
      });
      continue;
    }

    resultado.set(pid, {
      planActivo: 'gratis',
      esPago: false,
      vigenteHasta: null,
    });
  }

  return resultado;
}
