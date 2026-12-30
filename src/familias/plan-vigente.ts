import { and, desc, eq, gte, inArray, isNotNull, lte, or } from 'drizzle-orm';
import { esEquipoDeFamilias } from '../academias/tipo';
import type { EjecutorDb } from '../db/db.service';
import { pagosFamilia, planesNino, traspasosNinos } from '../db/schema';
import type { NivelPlanNino } from './planes';

export interface PlanVigentePersona {
  planActivo: NivelPlanNino;
  esPago: boolean;
  vigenteHasta: string | null;
}

/**
 * El mismo niño puede tener dos personas: la del equipo de su familia y la de su
 * academia, unidas cuando la dirección trajo el equipo. Cada una, con todas las suyas.
 */
export async function personasDelMismoNino(
  db: EjecutorDb,
  personaIds: readonly string[],
): Promise<Map<string, string[]>> {
  const lazos =
    personaIds.length === 0
      ? []
      : await db
          .selectDistinct({
            una: traspasosNinos.personaId,
            otra: traspasosNinos.personaDestinoId,
          })
          .from(traspasosNinos)
          .where(
            and(
              isNotNull(traspasosNinos.personaId),
              isNotNull(traspasosNinos.personaDestinoId),
              or(
                inArray(traspasosNinos.personaId, [...personaIds]),
                inArray(traspasosNinos.personaDestinoId, [...personaIds]),
              ),
            ),
          );

  return new Map(
    personaIds.map((id) => [
      id,
      [
        ...new Set([
          id,
          ...lazos.flatMap(({ una, otra }) => (una === id ? [otra!] : otra === id ? [una!] : [])),
        ]),
      ],
    ]),
  );
}

/**
 * De quiénes se puede abrir y alimentar su propio muro (y sacar su ficha de figura).
 * En una academia, de todos. En un equipo de familias, solo de los que tienen plan:
 * con Gratis se ve el muro del equipo y se reacciona.
 */
export async function conMuroPropio(
  db: EjecutorDb,
  equipoId: string,
  personaIds: readonly string[],
  hoy: string,
): Promise<Set<string>> {
  if (!(await esEquipoDeFamilias(db, equipoId))) return new Set(personaIds);
  const planes = await planVigenteDePersonas(db, personaIds, hoy);

  return new Set(personaIds.filter((id) => planes.get(id)?.esPago));
}

const PESO: Record<NivelPlanNino, number> = { gratis: 0, jugador: 1, equipo: 2 };

/**
 * El plan vigente de cada niño. Lo pagado en una de sus dos fichas vale en la otra:
 * si las dos tienen, manda el más alto y, a igual plan, el que dura más.
 */
export async function planVigenteDePersonas(
  db: EjecutorDb,
  personaIds: readonly string[],
  hoy: string,
): Promise<Map<string, PlanVigentePersona>> {
  const mismas = await personasDelMismoNino(db, [...new Set(personaIds.filter(Boolean))]);
  const planes = await planesDePersonas(db, [...mismas.values()].flat(), hoy);

  return new Map(
    [...mismas].map(([id, suyas]) => [
      id,
      suyas
        .map((s) => planes.get(s)!)
        .reduce((mejor, p) =>
          PESO[p.planActivo] > PESO[mejor.planActivo] ||
          (p.planActivo === mejor.planActivo && (p.vigenteHasta ?? '') > (mejor.vigenteHasta ?? ''))
            ? p
            : mejor,
        ),
    ]),
  );
}

/**
 * Fuente única de verdad del plan vigente HOY para un conjunto de personas.
 * Consulta primero los períodos aprobados en `pagos_familia` que cubren `hoy`
 * (respetando el plan de cada período pagado cuando se encolan planes distintos)
 * y cae a `planes_nino.vigente_hasta` si hay vigencia directa (ej. días de prueba/migrados).
 */
async function planesDePersonas(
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
