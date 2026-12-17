import { z } from 'zod';

/**
 * Configuración del formato de una categoría (`docs/plan-torneos-saas.md`
 * §5.2 y §5.3). Se guarda como JSON en `torneo_fases.config` y en
 * `torneo_plantillas.config`; este esquema es el único que la valida.
 */

/** Copas por puesto. Se llaman "Copa 1", "Copa 2"… salvo que el organizador las nombre. */
export const COPAS = ['C1', 'C2', 'C3', 'C4'] as const;
export type Copa = (typeof COPAS)[number];
export type Destino = Copa | 'eliminado';

const copaSchema = z.enum(COPAS);

const reglasBase = z.object({
  /** Pregunta 1: empiezan en grupos (una liga es un solo grupo) o en eliminación directa. */
  inicio: z.enum(['grupos', 'directo']),
  /** Pregunta 3: cuántas veces se enfrentan dentro del grupo. */
  vuelta: z.enum(['ida', 'ida_vuelta']).default('ida'),
  /** Pregunta 4: cuántos de cada grupo pasan a la Copa 1. 0 = la tabla define al campeón. */
  pasan: z.number().int().min(0).max(32).default(0),
  /** Pregunta 5: los que no pasan siguen en otras copas o quedan eliminados. */
  resto: z.enum(['copas', 'eliminados']).default('eliminados'),
  /** Destino de cada puesto que no pasa a la Copa 1 (clave: el puesto, "3", "4"…). */
  destinos: z
    .record(z.string().regex(/^\d{1,2}$/), z.union([copaSchema, z.literal('eliminado')]))
    .default({}),
  /** Pregunta 6: cómo se juegan las llaves. */
  cruce: z.enum(['unico', 'ida_vuelta']).default('unico'),
  tercerPuesto: z.boolean().default(true),
  /** Nombres propios de las copas; las que falten usan "Copa n". */
  nombresCopas: z.partialRecord(copaSchema, z.string().trim().min(1).max(60)).default({}),
  puntos: z
    .object({
      ganar: z.number().int().min(0).max(10),
      empatar: z.number().int().min(0).max(10),
      perder: z.number().int().min(0).max(10),
    })
    .default({ ganar: 3, empatar: 1, perder: 0 }),
});

/** El formato aplicado a una categoría: con el número de grupos. */
export const formatoSchema = reglasBase.extend({
  /** Pregunta 2: en cuántos grupos se reparten los equipos. 1 = liga. */
  grupos: z.number().int().min(1).max(16).default(1),
});
export type Formato = z.infer<typeof formatoSchema>;
export type FormatoEntrada = z.input<typeof formatoSchema>;

/**
 * Una plantilla guarda las reglas, no los equipos: el tamaño del grupo en
 * vez del número de grupos, para aplicarla a otra cantidad de equipos.
 */
export const plantillaSchema = reglasBase.extend({
  tamGrupo: z.number().int().min(2).max(64).default(4),
});
export type ReglasPlantilla = z.infer<typeof plantillaSchema>;

/** Formato de una categoría con `n` equipos a partir de una plantilla. */
export function formatoDesdePlantilla(reglas: ReglasPlantilla, n: number): Formato {
  const { tamGrupo, ...resto } = reglas;
  const grupos = Math.max(1, Math.min(16, Math.round(n / Math.min(tamGrupo, Math.max(n, 1)))));
  return { ...resto, grupos };
}

/** Reglas para guardar como plantilla el formato de una categoría con `n` equipos. */
export function plantillaDesdeFormato(formato: Formato, n: number): ReglasPlantilla {
  const { grupos, ...resto } = formato;
  const tamGrupo = formato.inicio === 'directo' ? Math.max(2, n) : Math.ceil(n / grupos);
  return { ...resto, tamGrupo: Math.max(2, Math.min(64, tamGrupo)) };
}

export function nombreCopa(formato: Pick<Formato, 'nombresCopas'>, copa: Copa): string {
  return formato.nombresCopas[copa] ?? `Copa ${copa.slice(1)}`;
}
