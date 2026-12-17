import { type Formato, formatoSchema } from './config';
import { calcularEsquema } from './esquema';

/**
 * Sugerencia de formato (`docs/plan-torneos-saas.md` §5.0). Es una regla
 * determinista: según los equipos confirmados propone la mejor opción y una
 * o dos alternativas, y baja a la siguiente si no cabe en las fechas.
 */

export type PlantillaYako = 'liga' | 'grupos_eliminacion' | 'grupos_copas' | 'eliminacion_directa';

export interface OpcionFormato {
  plantilla: PlantillaYako;
  titulo: string;
  formato: Formato;
  partidos: number;
  fechas: number;
  minimoPartidosPorEquipo: number;
  /** Nulo si no se sabe cuántas fechas hay. */
  cabe: boolean | null;
  /** Por qué no cabe ("necesita 9 fechas y tienes 6"). */
  motivo: string | null;
}

export interface Disponibilidad {
  /** Fechas (días de juego) disponibles en el torneo. */
  fechas?: number | null;
  /** Partidos que se pueden jugar en una fecha (canchas × franjas). */
  partidosPorFecha?: number | null;
}

export interface Sugerencia {
  /** La primera es la sugerida. */
  opciones: OpcionFormato[];
  aviso: string | null;
}

const formato = (f: Partial<Formato> & Pick<Formato, 'inicio'>): Formato => formatoSchema.parse(f);

/** Máximo de grupos que admite el formato (`formatoSchema.grupos`). */
const MAX_GRUPOS = 16;

/**
 * Cuántos grupos de 4 (o de 5 si no da exacto), entre 1 y 16. Con más de 80
 * equipos los grupos quedan más grandes: 16 es el tope del formato.
 */
export function gruposDeCuatroOCinco(n: number): number {
  const acotar = (g: number) => Math.max(1, Math.min(MAX_GRUPOS, g));
  if (n < 4) return 1;
  if (n % 4 === 0) return acotar(n / 4);
  if (n % 5 === 0) return acotar(n / 5);
  const g = Math.floor(n / 4);
  return acotar(Math.ceil(n / g) <= 5 ? g : Math.ceil(n / 4));
}

/**
 * Mejores del puesto siguiente que completan la Copa 1 hasta la potencia de 2
 * (12 equipos en 3 grupos, pasan 2: con 2 mejores terceros hay cuartos).
 * 0 si ya es potencia de 2 o si harían falta más que los grupos.
 */
export function mejoresParaCompletar(grupos: number, pasan: number): number {
  const total = grupos * pasan;
  if (grupos < 2 || total < 2) return 0;
  let p = 1;
  while (p < total) p *= 2;
  const falta = p - total;
  return falta <= grupos ? falta : 0;
}

function candidatas(n: number): [PlantillaYako, string, Formato][] {
  if (n <= 6) {
    return [
      ['liga', 'Liga ida y vuelta', formato({ inicio: 'grupos', grupos: 1, vuelta: 'ida_vuelta' })],
      [
        'liga',
        'Liga solo ida, con final entre 1.º y 2.º',
        formato({ inicio: 'grupos', grupos: 1, pasan: 2, tercerPuesto: false }),
      ],
    ];
  }
  if (n <= 10) {
    return [
      ['liga', 'Liga solo ida', formato({ inicio: 'grupos', grupos: 1 })],
      [
        'grupos_eliminacion',
        '2 grupos, semifinal y final',
        formato({ inicio: 'grupos', grupos: 2, pasan: 2 }),
      ],
    ];
  }
  const g = gruposDeCuatroOCinco(n);
  const opciones: [PlantillaYako, string, Formato][] = [
    [
      'grupos_copas',
      'Grupos y copas por puesto',
      formato({
        inicio: 'grupos',
        grupos: g,
        pasan: 2,
        mejores: mejoresParaCompletar(g, 2),
        resto: 'copas',
      }),
    ],
    [
      'grupos_eliminacion',
      'Grupos y eliminación',
      formato({ inicio: 'grupos', grupos: g, pasan: 2, mejores: mejoresParaCompletar(g, 2) }),
    ],
  ];
  if (n <= 20) {
    opciones.push([
      'grupos_eliminacion',
      'Grupos de 3 y llaves',
      formato({
        inicio: 'grupos',
        grupos: Math.floor(n / 3),
        pasan: 2,
        mejores: mejoresParaCompletar(Math.floor(n / 3), 2),
      }),
    ]);
  } else {
    opciones.push(['eliminacion_directa', 'Eliminación directa', formato({ inicio: 'directo' })]);
  }
  return opciones;
}

export function sugerirFormato(equipos: number, disponible: Disponibilidad = {}): Sugerencia {
  if (equipos < 2) {
    return { opciones: [], aviso: 'Hacen falta al menos 2 equipos confirmados.' };
  }
  const { fechas: fechasDisp = null, partidosPorFecha = null } = disponible;

  const opciones = candidatas(equipos).map(([plantilla, titulo, f]): OpcionFormato => {
    const e = calcularEsquema(f, equipos);
    let motivo: string | null = null;
    if (fechasDisp != null && e.fechas > fechasDisp) {
      motivo = `Necesita ${e.fechas} fechas y tienes ${fechasDisp}.`;
    } else if (
      fechasDisp != null &&
      partidosPorFecha != null &&
      e.partidos > fechasDisp * partidosPorFecha
    ) {
      motivo = `Son ${e.partidos} partidos y en tus fechas caben ${fechasDisp * partidosPorFecha}.`;
    }
    return {
      plantilla,
      titulo,
      formato: f,
      partidos: e.partidos,
      fechas: e.fechas,
      minimoPartidosPorEquipo: e.minimoPartidosPorEquipo,
      cabe: fechasDisp == null ? null : motivo === null,
      motivo,
    };
  });

  const primera = opciones.findIndex((o) => o.cabe !== false);
  if (primera > 0) {
    const [elegida] = opciones.splice(primera, 1);
    opciones.unshift(elegida);
  }
  const aviso =
    primera === -1
      ? `Ninguna opción cabe en tus fechas. ${opciones[0].motivo} Agrega fechas o canchas, o ajusta el formato.`
      : primera > 0
        ? `La opción habitual no cabe: ${opciones[1].motivo}`
        : null;
  return { opciones: opciones.slice(0, 3), aviso };
}
