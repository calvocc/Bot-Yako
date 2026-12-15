import type { tipoEventoEnum } from '../db/schema/enums';

export type TipoEvento = (typeof tipoEventoEnum.enumValues)[number];
export type EquipoOrigen = 'propio' | 'rival';

export interface DefinicionEvento {
  tipo: TipoEvento;
  emoji: string;
  /** Rótulo del botón. ≤ 20 caracteres por el límite de WhatsApp. */
  boton: string;
  /** Cómo se nombra en una frase: "Gol de Jacob". */
  sustantivo: string;
  /** Un evento del rival sin ficha de jugador se atribuye al equipo. */
  admiteRival: boolean;
  /** Si aparece como botón directo en el panel principal de carga en vivo (por defecto `true`). */
  enPanel?: boolean;
}

/**
 * Los eventos del dominio, en el orden en que aparecen en el panel en vivo.
 *
 * El orden no es decorativo: mantiene el panel principal en 11 filas exactas
 * (9 filas de eventos + 2 de controles) para evitar scroll en el teléfono.
 * Las variantes de gol (`gol_penal`, `gol_tiro_libre`) se seleccionan como
 * subtipo al tocar `⚽ Gol` en lugar de ocupar botones propios en el panel.
 */
export const EVENTOS: readonly DefinicionEvento[] = [
  { tipo: 'gol', emoji: '⚽', boton: '⚽ Gol', sustantivo: 'Gol', admiteRival: true },
  {
    tipo: 'asistencia',
    emoji: '🅰️',
    boton: '🅰️ Asistencia',
    sustantivo: 'Asistencia',
    admiteRival: false,
  },
  // Eventos defensivos y de arquero para calificar a defensores y porteros
  // (ver puntaje.ts). Siempre requieren jugador propio identificado.
  {
    tipo: 'recuperacion',
    emoji: '🛡️',
    boton: '🛡️ Recuperación',
    sustantivo: 'Recuperación',
    admiteRival: false,
  },
  { tipo: 'rechazo', emoji: '🧹', boton: '🧹 Rechazo', sustantivo: 'Rechazo', admiteRival: false },
  {
    tipo: 'bloqueo',
    emoji: '🧱',
    boton: '🧱 Bloqueo',
    sustantivo: 'Bloqueo',
    admiteRival: false,
  },
  {
    tipo: 'salida_centro',
    emoji: '🧤',
    boton: '🧤 Salida / Centro',
    sustantivo: 'Salida / Centro',
    admiteRival: false,
  },
  { tipo: 'regate', emoji: '🤹', boton: '🤹 Regate', sustantivo: 'Regate', admiteRival: false },
  {
    tipo: 'pase',
    emoji: '👟',
    boton: '👟 Pase',
    sustantivo: 'Pase',
    admiteRival: false,
  },
  {
    tipo: 'tiro_al_arco',
    emoji: '🎯',
    boton: '🎯 Tiro al arco',
    sustantivo: 'Tiro al arco',
    admiteRival: false,
  },
  {
    tipo: 'tiro_afuera',
    emoji: '🎯',
    boton: '🎯 Tiro afuera',
    sustantivo: 'Tiro afuera',
    admiteRival: false,
  },
  { tipo: 'atajada', emoji: '🧤', boton: '🧤 Atajada', sustantivo: 'Atajada', admiteRival: false },
  {
    tipo: 'penal_atajado',
    emoji: '🥅',
    boton: '🥅 Penal atajado',
    sustantivo: 'Penal atajado',
    admiteRival: false,
  },
  {
    tipo: 'falta_recibida',
    emoji: '🤕',
    boton: '🤕 Falta recibida',
    sustantivo: 'Falta recibida',
    admiteRival: false,
  },
  {
    tipo: 'falta_cometida',
    emoji: '🚫',
    boton: '🚫 Falta cometida',
    sustantivo: 'Falta cometida',
    admiteRival: false,
  },
  {
    tipo: 'tarjeta_amarilla',
    emoji: '🟨',
    boton: '🟨 Amarilla',
    sustantivo: 'Amarilla',
    admiteRival: false,
  },
  {
    tipo: 'tarjeta_roja',
    emoji: '🟥',
    boton: '🟥 Roja',
    sustantivo: 'Roja',
    admiteRival: false,
  },
  { tipo: 'autogol', emoji: '🙃', boton: '🙃 Autogol', sustantivo: 'Autogol', admiteRival: true },
  { tipo: 'cambio', emoji: '🔄', boton: '🔄 Cambio', sustantivo: 'Cambio', admiteRival: false },
  // Variantes de gol: se eligen como subtipo dentro del flujo de `⚽ Gol`,
  // conservando su valor propio en BD y en la bitácora sin duplicar botones
  // en el panel principal.
  {
    tipo: 'gol_penal',
    emoji: '⚽',
    boton: '⚽ Gol de penal',
    sustantivo: 'Gol de penal',
    admiteRival: true,
    enPanel: false,
  },
  {
    tipo: 'gol_tiro_libre',
    emoji: '⚽',
    boton: '⚽ Gol tiro libre',
    sustantivo: 'Gol de tiro libre',
    admiteRival: true,
    enPanel: false,
  },
];

/** Los 18 eventos que se muestran en el panel en vivo (9 filas × 2 columnas). */
export const EVENTOS_PANEL: readonly DefinicionEvento[] = EVENTOS.filter(
  (e) => e.enPanel !== false,
);

export function definicionDe(tipo: TipoEvento): DefinicionEvento {
  const definicion = EVENTOS.find((e) => e.tipo === tipo);

  if (!definicion) {
    throw new Error(`Tipo de evento sin definición: ${tipo}`);
  }

  return definicion;
}

export function esTipoDeEvento(valor: string): valor is TipoEvento {
  return EVENTOS.some((e) => e.tipo === valor);
}

/**
 * Los eventos que sí tiene sentido atribuir al rival.
 *
 * Una amarilla del rival no aporta nada a las estadísticas del equipo propio y
 * obligaría a pedir "¿de qué equipo?" en cada tarjeta. Los goles sí, porque sin
 * ellos el marcador no cuadra.
 */
export function admiteEquipoRival(tipo: TipoEvento): boolean {
  return definicionDe(tipo).admiteRival;
}

/**
 * Las variantes de gol: cuentan igual para el total de goles, lo que las
 * distingue es el puntaje. Un solo lugar para no tener que acordarse de
 * cada lista suelta al sumar una variante nueva.
 */
const TIPOS_GOL: ReadonlySet<TipoEvento> = new Set<TipoEvento>([
  'gol',
  'gol_penal',
  'gol_tiro_libre',
]);

export function esGol(tipo: TipoEvento): boolean {
  return TIPOS_GOL.has(tipo);
}

/** Lo que mueve el marcador, mismo criterio del trigger: cualquier gol o un autogol. */
export function mueveElMarcador(tipo: TipoEvento): boolean {
  return esGol(tipo) || tipo === 'autogol';
}
