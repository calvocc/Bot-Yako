import { z } from 'zod';

/** Días de la semana, en el orden de `Date.getUTCDay()` (0 = domingo). */
export const DIAS = [
  'domingo',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
] as const;
export type Dia = (typeof DIAS)[number];

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora en formato HH:MM');

/** Una franja en que se puede jugar en una cancha: `{ dia, desde, hasta }`. */
export const franjaSchema = z
  .object({ dia: z.enum(DIAS), desde: hora, hasta: hora })
  .refine((f) => f.desde < f.hasta, { message: '`desde` debe ser antes de `hasta`' });

export const disponibilidadSchema = z.array(franjaSchema).max(50);
export type Franja = z.infer<typeof franjaSchema>;
export type Disponibilidad = z.infer<typeof disponibilidadSchema>;

export const aMinutos = (h: string): number => {
  const [hh, mm] = h.split(':').map(Number);
  return hh * 60 + mm;
};

export const aHora = (m: number): string =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Día de la semana de una fecha `YYYY-MM-DD`. */
export const diaDe = (fecha: string): Dia => DIAS[new Date(`${fecha}T00:00:00Z`).getUTCDay()];

/** Las fechas entre `desde` y `hasta` (incluidas), `YYYY-MM-DD`. Máximo un año. */
export function fechasEntre(desde: string, hasta: string): string[] {
  const r: string[] = [];
  const fin = Date.parse(`${hasta}T00:00:00Z`);
  for (let t = Date.parse(`${desde}T00:00:00Z`); t <= fin && r.length < 366; t += 86_400_000) {
    r.push(new Date(t).toISOString().slice(0, 10));
  }
  return r;
}

/** De dónde sale el número de fechas disponibles del paso 3. */
export type OrigenFechas = 'manual' | 'dias_juego' | 'semanal';

/**
 * Fechas disponibles para el formato (paso 3): con días de juego marcados, una
 * por cada día del rango que cae en esos días; sin marcar, una por semana.
 * Es un estimado para avisar, no un límite: el paso 4 programa con los
 * horarios reales de las canchas y puede poner dos fechas el mismo día.
 */
export function fechasDisponibles(
  inicio: string | null,
  fin: string | null,
  diasJuego: readonly string[] | null | undefined,
): { fechas: number | null; origen: OrigenFechas | null } {
  if (!inicio || !fin || fin < inicio) return { fechas: null, origen: null };
  const marcados = new Set((diasJuego ?? []).filter((d): d is Dia => DIAS.includes(d as Dia)));
  if (marcados.size > 0) {
    const fechas = fechasEntre(inicio, fin).filter((f) => marcados.has(diaDe(f))).length;
    return { fechas, origen: 'dias_juego' };
  }
  const dias = (Date.parse(`${fin}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / 86_400_000;
  return { fechas: Math.floor(dias / 7) + 1, origen: 'semanal' };
}

/** Días de juego sin repetir, en el orden de la semana; null si no queda ninguno. */
export function normalizarDiasJuego(dias: readonly string[] | null | undefined): Dia[] | null {
  if (!dias) return null;
  const limpios = DIAS.filter((d) => dias.includes(d));
  return limpios.length ? limpios : null;
}
