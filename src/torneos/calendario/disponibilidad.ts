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
