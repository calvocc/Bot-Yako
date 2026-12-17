import { z } from 'zod';

/**
 * Eventos relevantes de una planilla de torneo (`torneo_planillas.eventos` y
 * `torneo_partidos.eventos_oficiales`). Se validan con Zod al entrar desde
 * planillero o corrección manual y se generan desde `eventos` al cerrar un
 * partido de equipo en Yako.
 */

export const TIPOS_EVENTO_TORNEO = [
  'gol',
  'gol_penal',
  'gol_tiro_libre',
  'autogol',
  'asistencia',
  'tarjeta_amarilla',
  'tarjeta_roja',
  'atajada',
  'penal_atajado',
] as const;

export type TipoEventoTorneo = (typeof TIPOS_EVENTO_TORNEO)[number];

export const eventoPlanillaSchema = z.object({
  lado: z.enum(['local', 'visitante']),
  tipo: z.enum(TIPOS_EVENTO_TORNEO),
  minuto: z.number().int().min(0).max(200).nullable().default(null),
  tiempo: z.number().int().min(1).max(6).nullable().default(null),
  jugadorId: z.uuid().nullable().default(null),
  jugadorNombre: z.string().trim().min(1).max(80).nullable().default(null),
});

export const eventosPlanillaSchema = z.array(eventoPlanillaSchema).max(200);

export type EventoPlanillaTorneo = z.infer<typeof eventoPlanillaSchema>;

export const TIPOS_GOL_PROPIO: ReadonlySet<TipoEventoTorneo> = new Set([
  'gol',
  'gol_penal',
  'gol_tiro_libre',
]);

/**
 * Nombre corto + inicial del apellido ("Samuel Rodríguez" → "Samuel R."),
 * según Ley 1581 (§10) para goleadores, valla y figura del torneo.
 */
export function nombreCortoMenor(nombreCompleto: string): string {
  const partes = nombreCompleto.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return 'Jugador';
  if (partes.length === 1) return partes[0];
  return `${partes[0]} ${partes[1][0].toUpperCase()}.`;
}

export interface PlanillaComparable {
  fuente: 'local' | 'visitante' | 'planillero';
  golesLocal: number | null;
  golesVisitante: number | null;
  eventos: readonly EventoPlanillaTorneo[];
}

export type EstadoComparacionPlanillas =
  'sin_planillas' | 'una_planilla' | 'coinciden' | 'difieren';

export interface ComparacionPlanillas {
  estado: EstadoComparacionPlanillas;
  diferencias: string[];
}

const ETIQUETA_FUENTE: Record<PlanillaComparable['fuente'], string> = {
  local: 'Local',
  visitante: 'Visitante',
  planillero: 'Planillero',
};

/**
 * Compara las versiones enviadas para un partido (local, visitante y/o planillero)
 * y resume si los marcadores coinciden o difieren.
 */
export function compararPlanillas(planillas: readonly PlanillaComparable[]): ComparacionPlanillas {
  const conMarcador = planillas.filter((p) => p.golesLocal !== null && p.golesVisitante !== null);
  if (conMarcador.length === 0) {
    return { estado: 'sin_planillas', diferencias: [] };
  }
  if (conMarcador.length === 1) {
    return { estado: 'una_planilla', diferencias: [] };
  }

  const marcadores = new Set(conMarcador.map((p) => `${p.golesLocal}-${p.golesVisitante}`));
  const diferencias: string[] = [];

  if (marcadores.size > 1) {
    const detalle = conMarcador
      .map((p) => `${ETIQUETA_FUENTE[p.fuente]}: ${p.golesLocal}-${p.golesVisitante}`)
      .join(' · ');
    diferencias.push(`Marcadores distintos (${detalle}).`);
  }

  return {
    estado: diferencias.length > 0 ? 'difieren' : 'coinciden',
    diferencias,
  };
}
