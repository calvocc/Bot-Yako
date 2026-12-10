/**
 * Un PDF de estadísticas, descrito sin saber nada de PDF: título, subtítulo
 * y bloques. Lo arman las pantallas de `/stats` a partir de los mismos datos
 * con los que arman el mensaje de Telegram, y lo dibuja `renderizarPdf`.
 * Es serializable a JSON a propósito: se guarda en Redis detrás del botón
 * "📄 PDF" y se dibuja recién cuando alguien lo toca.
 */
export interface DocumentoPdf {
  /** Encabezado de la franja de color: "Yako · Sub-11". */
  encabezado: string;
  titulo: string;
  /** El ámbito: "Temporada 2026", "Liga del Atlántico · 2026", "vs Tigres · 14/09/2026". */
  subtitulo?: string;
  bloques: BloquePdf[];
}

/** Columna de una tabla: el título y cuánto ocupa (proporción del ancho útil). */
export interface ColumnaPdf {
  titulo: string;
  /** Peso relativo del ancho; por defecto 1. */
  ancho?: number;
  alinear?: 'left' | 'center' | 'right';
}

export type BloquePdf =
  /** Un título de sección en negrita y sus renglones debajo. */
  | { tipo: 'seccion'; titulo?: string; lineas: string[] }
  /** Varias secciones en dos columnas: una ficha entra en media página. */
  | { tipo: 'grilla'; secciones: { titulo?: string; lineas: string[] }[] }
  | { tipo: 'tabla'; titulo?: string; columnas: ColumnaPdf[]; filas: string[][] };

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
