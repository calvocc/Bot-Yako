/**
 * Reglas de facturación de Yako a la academia, puras y sin base de datos.
 *
 * Fuente: `docs/yako-saas-producto.md`, secciones 6.2 a 6.4.
 * - El período es el mes calendario.
 * - Se cobra todo niño que estuvo activo AL MENOS UN DÍA del período, una
 *   sola vez, sin importar cuántas veces se activó o inactivó.
 * - Inactivar no tiene efecto inmediato: queda programado para el último día
 *   del mes en curso, así que ese mes ya cuenta.
 *
 * Todas las fechas son `yyyy-mm-dd` en hora de Colombia (`hoyLocal`).
 */
import { sumarDias } from '../partidos/fechas';

export interface Periodo {
  anio: number;
  /** 1 a 12. */
  mes: number;
}

/** Rango de días activo de un niño. `hasta` null = sigue activo. */
export interface RangoActivo {
  desde: string;
  hasta: string | null;
}

export interface NinoConRangos {
  personaId: string;
  rangos: readonly RangoActivo[];
}

export interface NinoFacturable {
  personaId: string;
  /** Días del período en que estuvo activo (informativo: el cobro es por mes completo). */
  diasActivos: number;
}

const DOS = (n: number): string => String(n).padStart(2, '0');

export function periodoDe(fecha: string): Periodo {
  return { anio: Number(fecha.slice(0, 4)), mes: Number(fecha.slice(5, 7)) };
}

export function primerDia(periodo: Periodo): string {
  return `${periodo.anio}-${DOS(periodo.mes)}-01`;
}

export function ultimoDia(periodo: Periodo): string {
  const siguiente = periodoSiguiente(periodo);
  return sumarDias(primerDia(siguiente), -1);
}

export function periodoSiguiente({ anio, mes }: Periodo): Periodo {
  return mes === 12 ? { anio: anio + 1, mes: 1 } : { anio, mes: mes + 1 };
}

export function periodoAnterior({ anio, mes }: Periodo): Periodo {
  return mes === 1 ? { anio: anio - 1, mes: 12 } : { anio, mes: mes - 1 };
}

/** Hasta qué día sigue activo un niño si hoy se pide inactivarlo: el cierre del mes. */
export function fechaEfectivaInactivacion(hoy: string): string {
  return ultimoDia(periodoDe(hoy));
}

const DIA_MS = 86_400_000;

function diasEntre(desde: string, hasta: string): number {
  return (
    Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / DIA_MS) + 1
  );
}

/**
 * Días del período cubiertos por los rangos, sin contar dos veces un día que
 * caiga en dos rangos. Un rango abierto llega como mucho hasta `hoy`: el
 * futuro todavía no se usó.
 */
export function diasActivosEnPeriodo(
  rangos: readonly RangoActivo[],
  periodo: Periodo,
  hoy: string,
): number {
  const inicio = primerDia(periodo);
  const fin = ultimoDia(periodo) < hoy ? ultimoDia(periodo) : hoy;

  if (fin < inicio) return 0;

  const tramos = rangos
    .map((r) => ({
      desde: r.desde > inicio ? r.desde : inicio,
      hasta: r.hasta === null || r.hasta > fin ? fin : r.hasta,
    }))
    .filter((t) => t.desde <= t.hasta)
    .sort((a, b) => a.desde.localeCompare(b.desde));

  let total = 0;
  let cubiertoHasta: string | null = null;

  for (const tramo of tramos) {
    const desde: string =
      cubiertoHasta !== null && tramo.desde <= cubiertoHasta
        ? sumarDias(cubiertoHasta, 1)
        : tramo.desde;

    if (desde <= tramo.hasta) {
      total += diasEntre(desde, tramo.hasta);
      cubiertoHasta = tramo.hasta;
    }
  }

  return total;
}

/**
 * Niños que se cobran en el período: los que estuvieron activos ≥1 día. Un
 * mismo niño que llega repetido (por ejemplo, desde dos equipos) cuenta una
 * sola vez, con todos sus rangos juntos.
 */
export function ninosFacturables(
  ninos: readonly NinoConRangos[],
  periodo: Periodo,
  hoy: string,
): NinoFacturable[] {
  const porPersona = new Map<string, RangoActivo[]>();

  for (const nino of ninos) {
    porPersona.set(nino.personaId, [...(porPersona.get(nino.personaId) ?? []), ...nino.rangos]);
  }

  return [...porPersona.entries()]
    .map(([personaId, rangos]) => ({
      personaId,
      diasActivos: diasActivosEnPeriodo(rangos, periodo, hoy),
    }))
    .filter((n) => n.diasActivos > 0)
    .sort((a, b) => a.personaId.localeCompare(b.personaId));
}
