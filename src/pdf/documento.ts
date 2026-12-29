/**
 * Un PDF de estadísticas, descrito sin saber nada de PDF: título, subtítulo
 * y bloques. Lo arman las pantallas de `/stats` a partir de los mismos datos
 * con los que arman el mensaje de Telegram, y lo dibuja `renderizarPdf`.
 * Es serializable a JSON a propósito: se guarda en Postgres detrás del botón
 * "📄 PDF" y se dibuja recién cuando alguien lo toca.
 */
export interface DocumentoPdf {
  /** Encabezado de la franja de color: "Yako · Sub-11". */
  encabezado: string;
  titulo: string;
  /** El ámbito: "Temporada 2026", "Liga del Atlántico · 2026", "vs Tigres · 14/09/2026". */
  subtitulo?: string;
  /**
   * La cabecera grande de la primera página. Sin ella se arma sola con el
   * encabezado (el equipo va en el chip), el título y el subtítulo.
   */
  portada?: PortadaPdf;
  bloques: BloquePdf[];
}

/** Un número grande con su rótulo: "5-2-1 · GANADOS · EMPATES · PERDIDOS". */
export interface CifraPdf {
  valor: string;
  rotulo: string;
  /** En chico, junto al valor: "de 10". */
  detalle?: string;
}

export interface PortadaPdf {
  /** El chip dorado: "SUB-11", "SUB-11 · LIGA DEL ATLÁNTICO". */
  etiqueta?: string;
  /** El título gigante: "RENDIMIENTO", "JACOB". */
  titulo: string;
  /** Debajo del título: "TEMPORADA 2026 · 8 PARTIDOS CERRADOS". */
  linea?: string;
  /** A la derecha del título. */
  destacado?: CifraPdf;
  /** Una fila de cifras debajo del título (ficha: partidos, minutos, nota). */
  cifras?: CifraPdf[];
  /** El dorsal de fondo, en contorno (ficha). */
  dorsal?: string;
  /** Un partido: en vez del título va el marcador. */
  marcador?: MarcadorPdf;
  /** La palabra junto al logo, arriba de la portada; por defecto "ESTADÍSTICAS". */
  marca?: string;
}

export interface MarcadorPdf {
  propio: { nombre: string; goles: number };
  rival: { nombre: string; goles: number };
  /** Goles por tiempo, si los eventos cargados cuadran con el marcador. */
  tiempos: { rotulo: string; propio: number; rival: number }[];
}

/** Columna de una tabla: el título y cuánto ocupa (proporción del ancho útil). */
export interface ColumnaPdf {
  titulo: string;
  /** Peso relativo del ancho; por defecto 1. */
  ancho?: number;
  alinear?: 'left' | 'center' | 'right';
  /** El valor numérico de la celda se dibuja como barra sobre este máximo. */
  barra?: number;
  /** Un cambio ("+0.9", "−0.4"): dorado si sube, amarillo si baja. */
  cambio?: boolean;
}

/** Un anillo de porcentaje con el número en el centro. */
export interface AnilloPdf {
  valor: string;
  rotulo: string;
  detalle?: string;
  /** Cuánto del anillo se pinta, de 0 a 1. */
  fraccion: number;
}

export interface LiderPdf {
  categoria: string;
  nombre: string;
  dorsal: number | null;
  valor: string;
}

export interface GrupoBarrasPdf {
  titulo?: string;
  items: { rotulo: string; valor: number }[];
}

export type TarjetaPdf = { tipo: 'amarilla' | 'roja' | 'autogol'; valor: string; rotulo: string };

export interface GolPdf {
  minuto: number;
  texto: string;
  propio: boolean;
}

/** Una cifra destacada con su explicación: las fortalezas del análisis. */
export interface FortalezaPdf {
  cifra: string;
  unidad: string;
  texto: string;
}

export type BloquePdf =
  /** Un título de sección y sus renglones debajo. */
  | { tipo: 'seccion'; titulo?: string; lineas: string[] }
  /** Varias secciones en dos columnas: una ficha entra en media página. */
  | { tipo: 'grilla'; secciones: { titulo?: string; lineas: string[] }[] }
  | { tipo: 'tabla'; titulo?: string; columnas: ColumnaPdf[]; filas: string[][] }
  /** Hasta tres paneles en fila: un anillo, dos barras comparadas y cifras sueltas. */
  | {
      tipo: 'tablero';
      anillo?: AnilloPdf;
      barras?: { items: { valor: number; resaltado?: boolean }[]; leyenda: string };
      cifras?: CifraPdf[];
    }
  | { tipo: 'anillos'; titulo?: string; items: AnilloPdf[] }
  /** Los líderes en círculos con el dorsal. */
  | { tipo: 'lideres'; titulo?: string; items: LiderPdf[] }
  /** El jugador destacado, con su nota entre corchetes. */
  | {
      tipo: 'figura';
      titulo?: string;
      etiqueta?: string;
      nombre: string;
      dorsal: number | null;
      nota: string;
      rotuloNota?: string;
      datos: CifraPdf[];
    }
  /** Uno o dos grupos de barras horizontales, normalizadas al máximo de cada grupo. */
  | { tipo: 'barras'; titulo?: string; grupos: GrupoBarrasPdf[] }
  | { tipo: 'tarjetas'; titulo?: string; items: TarjetaPdf[] }
  /** Los goles del partido sobre una línea de 0 a `duracion` minutos. */
  | { tipo: 'lineaDeTiempo'; titulo?: string; duracion: number; cortes: number[]; goles: GolPdf[] }
  /**
   * Arranca una página nueva con su propia cabecera (el análisis de la
   * ficha, pág. 2). Con `pieIa`, desde esa página el pie dice "Generado con
   * IA desde los datos de Yako".
   */
  | { tipo: 'pagina'; rotulo: string; etiqueta?: string; titulo: string; pieIa?: boolean }
  | { tipo: 'parrafo'; titulo?: string; texto: string }
  /** Hasta tres tarjetas: la cifra grande en dorado, qué es y por qué importa. */
  | { tipo: 'fortalezas'; titulo?: string; items: FortalezaPdf[] }
  /** Dos columnas: algo para seguir creciendo y la meta, en un recuadro dorado. */
  | {
      tipo: 'crecer';
      mejorar: { titulo: string; texto: string };
      meta: { titulo: string; texto: string };
    }
  /** Texto chico en gris, en un panel: aclaraciones bajo una tabla. */
  | { tipo: 'nota'; texto: string }
  /** Recuadro compacto de 3 líneas con el resumen del Coach IA al cierre de la ficha individual. */
  | { tipo: 'coachIa'; titulo?: string; texto: string };

/**
 * El nombre del archivo, sin emojis ni caracteres que un sistema de archivos
 * rechace: "Yako - Rendimiento - Sub-11 - Temporada 2026.pdf".
 */
export function nombreDeArchivo(documento: DocumentoPdf): string {
  const limpio = (texto: string) =>
    texto
      // Los separadores con espacios ("·", "—") pasan a " - "; el guion de
      // "Sub-11" queda como está.
      .replace(/\s+[·—-]\s+/g, ' - ')
      .replace(/[^\p{L}\p{N}\s\-.#]/gu, '')
      .replace(/\s+/g, ' ')
      .replace(/( - )+/g, ' - ')
      .trim()
      .replace(/^-\s*|\s*-$/g, '');

  const partes = [
    'Yako',
    limpio(documento.titulo),
    documento.subtitulo && limpio(documento.subtitulo),
  ]
    .filter(Boolean)
    .join(' - ');

  return `${partes.slice(0, 120)}.pdf`;
}

/**
 * Convierte el texto de un mensaje de estadísticas en un documento: la
 * primera línea es el título y cada grupo de líneas separado por una línea
 * en blanco es una sección; si su primera línea está en mayúsculas
 * ("🏟️ RESULTADOS", "⭐ DESTACADOS") es el título de la sección.
 *
 * Es lo que permite que toda pantalla tenga su PDF sin un diseño propio; las
 * que son listas reemplazan su listado por una tabla (ver `estadisticas/pdf.ts`).
 */
export function documentoDesdeTexto(
  texto: string,
  opciones: { encabezado: string; subtitulo?: string; dosColumnas?: boolean },
): DocumentoPdf {
  const [primera = '', ...resto] = texto.split('\n');
  const secciones: { titulo?: string; lineas: string[] }[] = [];
  let actual: { titulo?: string; lineas: string[] } | null = null;

  for (const linea of resto) {
    if (linea.trim() === '') {
      actual = null;
      continue;
    }

    if (!actual) {
      actual = esTituloDeSeccion(linea) ? { titulo: linea, lineas: [] } : { lineas: [linea] };
      secciones.push(actual);
      continue;
    }

    actual.lineas.push(linea);
  }

  const { titulo, subtitulo } = separarTitulo(primera, opciones.subtitulo);

  return {
    encabezado: opciones.encabezado,
    titulo,
    subtitulo,
    bloques: opciones.dosColumnas
      ? [{ tipo: 'grilla', secciones }]
      : secciones.map((s) => ({ tipo: 'seccion' as const, ...s })),
  };
}

/** "📈 Rendimiento — Sub-11 · Temporada 2026" → título y subtítulo, si no vino uno. */
function separarTitulo(linea: string, subtitulo?: string): { titulo: string; subtitulo?: string } {
  // Con el subtítulo ya dado, se quita del título si lo repite al final.
  if (subtitulo) {
    const repetido = ` · ${subtitulo}`;

    return {
      titulo: linea.endsWith(repetido) ? linea.slice(0, -repetido.length) : linea,
      subtitulo,
    };
  }

  // El primer " · " después del " — ": "📊 Jacob #10 — Sub-11 · Liga · 2026"
  // corta en "Liga · 2026", no en "2026".
  const corte = linea.indexOf(' · ', Math.max(0, linea.indexOf(' — ')));

  return corte > 0
    ? { titulo: linea.slice(0, corte), subtitulo: linea.slice(corte + 3) }
    : { titulo: linea };
}

/** "🟨 DISCIPLINA" o "🧤 PORTERÍA — 12 goles recibidos": en mayúsculas antes del " — ". */
function esTituloDeSeccion(linea: string): boolean {
  const letras = linea.split(' — ')[0].replace(/[^\p{L}]/gu, '');

  return letras.length >= 3 && letras === letras.toLocaleUpperCase('es');
}
