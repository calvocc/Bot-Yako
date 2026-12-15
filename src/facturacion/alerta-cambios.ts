import { sumarDias } from '../partidos/fechas';

/** Ventana deslizante (en días) donde se revisan los cambios repetidos de estado. */
export const VENTANA_DIAS_CAMBIOS = 90;

/**
 * Mínimo de cambios de estado manuales de un mismo niño (sin contar su alta
 * inicial) dentro de la ventana para marcar la academia para revisión.
 */
export const UMBRAL_CAMBIOS_NINO = 3;

/** Días mínimos entre alertas repetidas de una misma academia si no aumentaron los cambios. */
export const DIAS_ENFRIAMIENTO_ALERTA = 30;

export type AccionEstadoNino =
  'activar' | 'programar_inactivacion' | 'cancelar_inactivacion' | 'inactivar' | 'archivar';

export interface RegistroCambioEstado {
  academiaId: string;
  academiaNombre: string;
  personaId: string;
  personaNombre: string;
  accion: AccionEstadoNino;
  /** Fecha local (YYYY-MM-DD) en que se registró el cambio. */
  fecha: string;
  /** Marca de tiempo para ordenar y reconocer el primer `activar` (alta inicial). */
  creadoEnMs: number;
}

export interface NinoConCambiosRepetidos {
  personaId: string;
  nombre: string;
  cambios: number;
}

export interface AlertaAcademiaCambios {
  academiaId: string;
  academiaNombre: string;
  ninos: NinoConCambiosRepetidos[];
  totalCambios: number;
}

export interface UltimaAlertaRegistrada {
  fecha: string;
  totalCambios: number;
}

const ACCIONES_MANUALES = new Set<AccionEstadoNino>([
  'activar',
  'programar_inactivacion',
  'cancelar_inactivacion',
]);

/**
 * Detecta academias con niños que acumulan muchos cambios de estado repetidos
 * dentro de la ventana (por defecto 90 días), señal de posible evasión mes a
 * mes (sección 6.4 de `docs/yako-saas-producto.md`).
 *
 * Criterio:
 * - Solo cuentan decisiones manuales (`activar`, `programar_inactivacion`,
 *   `cancelar_inactivacion`); los cierres automáticos (`inactivar`) y el archivo
 *   por fusión (`archivar`) no inflan el conteo.
 * - El primer `activar` histórico de cada niño es su alta normal y no cuenta.
 * - Si un niño tiene ≥ `umbral` cambios en la ventana `[hoy - ventanaDias, hoy]`,
 *   entra en el reporte de su academia.
 */
export function detectarCambiosRepetidos(
  registros: readonly RegistroCambioEstado[],
  hoy: string,
  opciones: { ventanaDias?: number; umbral?: number } = {},
): AlertaAcademiaCambios[] {
  const ventanaDias = opciones.ventanaDias ?? VENTANA_DIAS_CAMBIOS;
  const umbral = opciones.umbral ?? UMBRAL_CAMBIOS_NINO;
  const desde = sumarDias(hoy, -ventanaDias);

  // Agrupamos por persona para identificar su primer `activar` histórico.
  const porPersona = new Map<string, RegistroCambioEstado[]>();

  for (const registro of registros) {
    const lista = porPersona.get(registro.personaId);
    if (lista) lista.push(registro);
    else porPersona.set(registro.personaId, [registro]);
  }

  const porAcademia = new Map<
    string,
    { academiaNombre: string; ninos: NinoConCambiosRepetidos[]; totalCambios: number }
  >();

  for (const [personaId, historial] of porPersona) {
    const ordenado = [...historial].sort((a, b) => a.creadoEnMs - b.creadoEnMs);
    let primerAltaConsumido = false;
    let cambiosEnVentana = 0;

    for (const item of ordenado) {
      if (!ACCIONES_MANUALES.has(item.accion)) continue;

      if (item.accion === 'activar' && !primerAltaConsumido) {
        primerAltaConsumido = true;
        continue;
      }

      if (item.fecha >= desde && item.fecha <= hoy) {
        cambiosEnVentana++;
      }
    }

    if (cambiosEnVentana < umbral) continue;

    const muestra = ordenado[ordenado.length - 1];
    const actual = porAcademia.get(muestra.academiaId) ?? {
      academiaNombre: muestra.academiaNombre,
      ninos: [],
      totalCambios: 0,
    };

    actual.ninos.push({
      personaId,
      nombre: muestra.personaNombre,
      cambios: cambiosEnVentana,
    });
    actual.totalCambios += cambiosEnVentana;
    porAcademia.set(muestra.academiaId, actual);
  }

  return [...porAcademia.entries()]
    .map(([academiaId, datos]) => ({
      academiaId,
      academiaNombre: datos.academiaNombre,
      ninos: datos.ninos.sort(
        (a, b) => b.cambios - a.cambios || a.nombre.localeCompare(b.nombre, 'es'),
      ),
      totalCambios: datos.totalCambios,
    }))
    .sort(
      (a, b) =>
        b.totalCambios - a.totalCambios || a.academiaNombre.localeCompare(b.academiaNombre, 'es'),
    );
}

/**
 * Decide si conviene registrar y notificar una nueva alerta para evitar spam
 * diario cuando la tarea corre cada mañana:
 * - Sin alerta previa → sí.
 * - Ya pasó el enfriamiento (30 días) → sí.
 * - Dentro del enfriamiento, solo si aumentaron los cambios detectados.
 */
export function debeNotificarAlerta(
  actual: Pick<AlertaAcademiaCambios, 'totalCambios'>,
  ultima: UltimaAlertaRegistrada | null,
  hoy: string,
  enfriamientoDias: number = DIAS_ENFRIAMIENTO_ALERTA,
): boolean {
  if (!ultima) return true;

  const limiteEnfriamiento = sumarDias(ultima.fecha, enfriamientoDias);

  if (hoy >= limiteEnfriamiento) return true;

  return actual.totalCambios > ultima.totalCambios;
}
