import { z } from 'zod';

/**
 * Cuánto suma cada cosa en los niveles (`docs/yako-saas-plan.md` §3l). Cada
 * academia lo ajusta; sin ajustes valen los de Yako. Una acción vale lo mismo
 * para todos los niños, sin importar su posición.
 */

const puntos = z.number().int().min(0).max(100);

export const TOPE_MAXIMO = 60;

/** Estricto a propósito: un nombre mal escrito debe dar error, no ignorarse. */
export const valoresSchema = z
  .strictObject({
    // Compromiso
    entrenamiento: puntos,
    racha: puntos,
    mesPerfecto: puntos,
    // Partidos
    jugar: puntos,
    cada10Minutos: puntos,
    sinTarjetas: puntos,
    // Acciones: arco
    atajada: puntos,
    penalAtajado: puntos,
    salidaCentro: puntos,
    // Acciones: defensa
    recuperacion: puntos,
    rechazo: puntos,
    bloqueo: puntos,
    vallaInvicta: puntos,
    // Acciones: mediocampo
    asistencia: puntos,
    regate: puntos,
    pase: puntos,
    // Acciones: ataque
    gol: puntos,
    tiroAlArco: puntos,
    // Acciones: para todos
    figura: puntos,
    /** Por cada punto de la nota sobre 6. */
    nota: puntos,
    // Lo que restan
    roja: puntos,
    amarilla: puntos,
    /** Máximo del total que puede salir de las acciones, en porcentaje. */
    topeAcciones: z.number().int().min(0).max(TOPE_MAXIMO),
  })
  // Los niveles se miden contra ir a todo: sin esto no habría con qué comparar.
  .refine((v) => v.entrenamiento > 0 || v.jugar > 0);

export type Valores = z.infer<typeof valoresSchema>;

/**
 * La nota va en 0: ya incluye estas mismas acciones, y los goles recibidos le
 * borrarían al defensa lo que ganó recuperando balones.
 */
export const VALORES_YAKO: Valores = {
  entrenamiento: 10,
  racha: 20,
  mesPerfecto: 30,
  jugar: 15,
  cada10Minutos: 2,
  sinTarjetas: 5,
  atajada: 2,
  penalAtajado: 8,
  salidaCentro: 3,
  recuperacion: 4,
  rechazo: 3,
  bloqueo: 4,
  vallaInvicta: 5,
  asistencia: 5,
  regate: 2,
  pase: 1,
  gol: 5,
  tiroAlArco: 1,
  figura: 10,
  nota: 0,
  roja: 10,
  amarilla: 0,
  topeAcciones: 30,
};

/** Lo guardado por la academia; lo que falte sale de los de Yako. */
export function leerValores(guardado: unknown): Valores {
  if (typeof guardado !== 'object' || guardado === null) return { ...VALORES_YAKO };
  const leido = valoresSchema.safeParse({ ...VALORES_YAKO, ...guardado });

  return leido.success ? leido.data : { ...VALORES_YAKO };
}

export function mismosValores(a: Valores, b: Valores): boolean {
  return (Object.keys(VALORES_YAKO) as (keyof Valores)[]).every((clave) => a[clave] === b[clave]);
}
