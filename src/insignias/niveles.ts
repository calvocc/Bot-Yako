import { sumarDias } from '../partidos/fechas';
import { ACCIONES, contarRachas, mesesPerfectos, puntosCompromiso, puntosPartido } from './puntos';
import { VALORES_YAKO, type Valores } from './valores';

/**
 * Los 5 niveles, del 1 al 5 (el número es lo que se guarda en la base). Estas
 * claves son internas; lo que se lee está en `NOMBRES`.
 */
export const NIVELES = ['bronce', 'plata', 'oro', 'platino', 'diamante'] as const;
export type Nivel = (typeof NIVELES)[number];
export const NIVEL_MAXIMO = NIVELES.length;

const NOMBRES: Record<Nivel, string> = {
  bronce: 'Promesa',
  plata: 'Talento',
  oro: 'Crack',
  platino: 'Estrella',
  diamante: 'Leyenda',
};

export const claveNivel = (numero: number): Nivel => NIVELES[numero - 1];
export const nombreNivel = (numero: number): string => NOMBRES[claveNivel(numero)];

/** Porcentaje de los puntos posibles que pide cada nivel (Promesa es la entrada). */
export interface Umbrales {
  plata: number;
  oro: number;
  platino: number;
  diamante: number;
}

export const UMBRALES_POR_DEFECTO: Umbrales = { plata: 15, oro: 35, platino: 55, diamante: 75 };

export function umbralesValidos(u: Umbrales): boolean {
  return (
    u.plata >= 1 &&
    u.plata < u.oro &&
    u.oro < u.platino &&
    u.platino < u.diamante &&
    u.diamante <= 100
  );
}

/**
 * Piso de los puntos posibles (unos dos meses de entrenamientos): sin él,
 * quien entra a fin de año llegaría a Leyenda con uno o dos entrenamientos.
 */
export const MINIMO_POSIBLE = 300;

/** Dos meses de constancia: 16 entrenamientos y 4 partidos de 50 minutos. */
const dosMeses = (v: Valores): number =>
  puntosCompromiso(v, 16, 4, 2) + 4 * puntosPartido(v, 50, true);

/** El piso a la escala de la academia: si todo vale el doble, pide el doble. */
export function minimoPosible(v: Valores): number {
  return Math.max(1, Math.round((MINIMO_POSIBLE * dosMeses(v)) / dosMeses(VALORES_YAKO)));
}

/**
 * Lo que sumaría un niño que no falta nunca, juega todos los partidos
 * completos, no ve tarjetas y llega en ellos al tope de las acciones. Sin las acciones
 * en el máximo, quien juega siempre pasaba del 100 %.
 */
export function puntosPosibles(
  fechasEntrenamiento: readonly string[],
  minutosPorPartido: readonly number[],
  v: Valores,
): number {
  const perfectos = fechasEntrenamiento.map((fecha) => ({ fecha, presente: true }));
  const compromiso = puntosCompromiso(
    v,
    perfectos.length,
    contarRachas(perfectos),
    mesesPerfectos(perfectos, '9999-12').length,
  );
  const partidos = minutosPorPartido.reduce((total, min) => total + puntosPartido(v, min, true), 0);

  const hayAcciones = v.nota > 0 || ACCIONES.some((accion) => v[accion] > 0);

  // El tope, solo sobre los partidos: entrenar más no puede exigir más jugadas.
  const acciones = hayAcciones
    ? Math.round((partidos * v.topeAcciones) / (100 - v.topeAcciones))
    : 0;

  return Math.max(minimoPosible(v), compromiso + partidos) + acciones;
}

/** Entrenamientos por semana que se suponen cuando no hay regla ni historia. */
export const ENTRENAMIENTOS_SEMANA_POR_DEFECTO = 2;
const SEMANAS_MINIMAS_DE_HISTORIA = 4;

/**
 * Las fechas de entrenamiento que faltan, de mañana al final de la temporada:
 * las de la regla recurrente del equipo o, si no tiene, al ritmo que lleva.
 * Si entrena menos de lo que dice la regla, manda el ritmo: las reglas viejas
 * quedan activas al cambiar de días y sumarían entrenamientos que no existen.
 */
export function entrenamientosQueFaltan(entrada: {
  hoy: string;
  fin: string;
  /** 0 = domingo … 6 = sábado. */
  diasSemana: readonly number[];
  fechasHechas: readonly string[];
}): string[] {
  const { hoy, fin, diasSemana, fechasHechas } = entrada;
  const dias = new Set(diasSemana);
  const fechas: string[] = [];

  const ritmo = ritmoSemanal(hoy, fechasHechas);

  if (dias.size > 0 && (ritmo === null || ritmo >= dias.size)) {
    for (let fecha = sumarDias(hoy, 1); fecha <= fin; fecha = sumarDias(fecha, 1)) {
      if (dias.has(new Date(`${fecha}T00:00:00Z`).getUTCDay())) fechas.push(fecha);
    }
    return fechas;
  }

  const paso = 7 / (ritmo ?? ENTRENAMIENTOS_SEMANA_POR_DEFECTO);

  for (let i = 1; ; i += 1) {
    const fecha = sumarDias(hoy, Math.round(i * paso));
    if (fecha > fin) return fechas;
    fechas.push(fecha);
  }
}

/**
 * Partidos que faltan sin programar, al ritmo que lleva un equipo que no
 * entrena. `null` si entrena, tiene regla o aún no hay un mes de partidos: ahí
 * lo que falta del año sale de los entrenamientos.
 */
export function partidosQueFaltan(entrada: {
  hoy: string;
  fin: string;
  diasSemana: readonly number[];
  fechasEntrenamiento: readonly string[];
  fechasPartido: readonly string[];
  programados: number;
}): number | null {
  const { hoy, fin, diasSemana, fechasEntrenamiento, fechasPartido, programados } = entrada;
  if (diasSemana.length > 0 || fechasEntrenamiento.length > 0) return null;

  const ritmo = ritmoSemanal(hoy, fechasPartido);
  if (ritmo === null) return null;

  const semanas = Math.max(0, Date.parse(fin) - Date.parse(hoy)) / (7 * 24 * 60 * 60 * 1000);

  return Math.max(0, Math.round(ritmo * semanas) - programados);
}

/** Veces por semana que entrena (o juega) el equipo; `null` con menos de un mes de historia. */
function ritmoSemanal(hoy: string, fechas: readonly string[]): number | null {
  const [primera] = [...fechas].sort();
  if (!primera) return null;

  const semanas = (Date.parse(hoy) - Date.parse(primera)) / (7 * 24 * 60 * 60 * 1000);
  if (semanas < SEMANAS_MINIMAS_DE_HISTORIA) return null;

  return Math.min(7, Math.max(0.5, fechas.length / semanas));
}

export interface AvanceNivel {
  /** 1 (Promesa) a 5 (Leyenda). */
  nivel: number;
  /** Puntos desde los que empieza cada nivel; el primero es siempre 0. */
  metas: number[];
  /** Lo que falta para el siguiente; `null` en el nivel máximo. */
  faltan: number | null;
  /** 0 a 100 dentro del nivel actual; 100 en el máximo. */
  avance: number;
}

/** El nivel de esos puntos. `ganado` es el más alto ya guardado: nunca se baja de ahí. */
export function calcularNivel(
  puntos: number,
  posibles: number,
  umbrales: Umbrales,
  ganado = 1,
): AvanceNivel {
  const metas = [
    0,
    ...[umbrales.plata, umbrales.oro, umbrales.platino, umbrales.diamante].map((pct) =>
      Math.ceil((posibles * pct) / 100),
    ),
  ];
  const alcanzado = metas.filter((meta) => puntos >= meta).length;
  const nivel = Math.max(alcanzado, ganado);

  if (nivel >= NIVEL_MAXIMO) return { nivel: NIVEL_MAXIMO, metas, faltan: null, avance: 100 };

  const desde = metas[nivel - 1];
  const hasta = metas[nivel];
  // Con valores muy bajos dos metas pueden quedar iguales.
  const avance = hasta > desde ? Math.floor(((puntos - desde) / (hasta - desde)) * 100) : 0;

  return {
    nivel,
    metas,
    faltan: Math.max(0, hasta - puntos),
    avance: Math.min(99, Math.max(0, avance)),
  };
}
