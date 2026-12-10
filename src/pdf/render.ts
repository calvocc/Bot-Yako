import { join } from 'node:path';
import * as fontkit from 'fontkit';
import PDFDocument from 'pdfkit';
import type { BloquePdf, ColumnaPdf, DocumentoPdf } from './documento';

const CARPETA_FUENTES = join(__dirname, '..', '..', 'assets', 'fonts');

/**
 * Noto Sans (latín, con acentos, ñ, "·" y "—") para el texto y Noto Emoji
 * monocromo para los emojis: un PDF sin navegador no puede dibujar emojis a
 * color. Cada carácter sale con la primera fuente que lo tenga; uno que no
 * tenga ninguna (rarísimo) se omite en vez de dibujar un cuadrado.
 */
const FUENTES = {
  normal: join(CARPETA_FUENTES, 'NotoSans-Regular.woff'),
  negrita: join(CARPETA_FUENTES, 'NotoSans-Bold.woff'),
  emoji: join(CARPETA_FUENTES, 'NotoEmoji.ttf'),
} as const;

type NombreFuente = keyof typeof FUENTES;

interface FuenteConGlifos {
  hasGlyphForCodePoint(codigo: number): boolean;
}

let cobertura: Record<'texto' | 'emoji', FuenteConGlifos> | null = null;

function coberturaDeFuentes(): Record<'texto' | 'emoji', FuenteConGlifos> {
  cobertura ??= {
    texto: fontkit.openSync(FUENTES.normal) as FuenteConGlifos,
    emoji: fontkit.openSync(FUENTES.emoji) as FuenteConGlifos,
  };

  return cobertura;
}

// Paleta: la del bot (verde cancha) sobre blanco, legible impresa en B/N.
const COLOR = {
  franja: '#1f6f43',
  textoFranja: '#ffffff',
  titulo: '#111111',
  subtitulo: '#555555',
  texto: '#222222',
  seccion: '#1f6f43',
  linea: '#d0d0d0',
  cabeceraTabla: '#e8f1ec',
  cebra: '#f6f6f6',
  pie: '#888888',
};

const MARGEN = 48;
const ALTO_FRANJA = 34;

/**
 * Emojis cuyo sentido es el color: en monocromo un 🥇 y un 🥉 son la misma
 * medalla y un 🟨 un cuadrado vacío. Se dibujan como formas a color.
 */
const FORMAS: Record<string, Forma> = {
  '🥇': { tipo: 'medalla', color: '#d4a017', numero: '1' },
  '🥈': { tipo: 'medalla', color: '#9e9e9e', numero: '2' },
  '🥉': { tipo: 'medalla', color: '#b87333', numero: '3' },
  '🟨': { tipo: 'tarjeta', color: '#f2c200' },
  '🟥': { tipo: 'tarjeta', color: '#d32f2f' },
  '🟢': { tipo: 'punto', color: '#2e7d32' },
  '🟡': { tipo: 'punto', color: '#f2c200' },
  '🔴': { tipo: 'punto', color: '#d32f2f' },
};

interface Forma {
  tipo: 'medalla' | 'tarjeta' | 'punto';
  color: string;
  numero?: string;
}

/** Un tramo de texto que se dibuja con una sola fuente, o una forma a color. */
type Tramo = { texto: string; fuente: NombreFuente } | { forma: Forma };

/** Selectores de variación y unión: modifican al emoji anterior, no se dibujan solos. */
const INVISIBLES = new Set([0xfe0f, 0xfe0e, 0x200d]);

/** Divide el texto en tramos por fuente; `negrita` elige la de texto. */
function tramosDe(texto: string, negrita: boolean): Tramo[] {
  const { texto: deTexto, emoji } = coberturaDeFuentes();
  const tramos: Tramo[] = [];

  for (const caracter of texto) {
    const codigo = caracter.codePointAt(0) ?? 0;

    if (INVISIBLES.has(codigo)) continue;

    const forma = FORMAS[caracter];

    if (forma) {
      tramos.push({ forma });
      continue;
    }

    const fuente: NombreFuente | null = deTexto.hasGlyphForCodePoint(codigo)
      ? negrita
        ? 'negrita'
        : 'normal'
      : emoji.hasGlyphForCodePoint(codigo)
        ? 'emoji'
        : null;

    if (!fuente) continue;

    const ultimo = tramos.at(-1);

    if (ultimo && 'fuente' in ultimo && ultimo.fuente === fuente) ultimo.texto += caracter;
    else tramos.push({ texto: caracter, fuente });
  }

  return tramos;
}

interface EstiloTexto {
  tamano: number;
  negrita?: boolean;
  color?: string;
  alinear?: 'left' | 'center' | 'right';
}

/**
 * Dibuja texto con fuentes mezcladas: ningún `text()` de pdfkit cambia de
 * fuente a mitad de línea, así que se mide y dibuja tramo por tramo. Corta
 * en renglones por palabras si no entra en `ancho`, y devuelve el alto usado.
 */
class Lienzo {
  constructor(readonly pdf: PDFKit.PDFDocument) {}

  medir(texto: string, estilo: EstiloTexto): number {
    return tramosDe(texto, estilo.negrita ?? false).reduce(
      (suma, tramo) => suma + this.anchoDe(tramo, estilo),
      0,
    );
  }

  private anchoDe(tramo: Tramo, estilo: EstiloTexto): number {
    if ('forma' in tramo) return estilo.tamano * 1.15;

    this.pdf.font(FUENTES[tramo.fuente]).fontSize(estilo.tamano);

    return this.pdf.widthOfString(tramo.texto);
  }

  /** Medalla con su número, tarjeta o punto, del alto de la letra. */
  private dibujarForma(forma: Forma, x: number, y: number, estilo: EstiloTexto): void {
    const lado = estilo.tamano * 0.9;
    const centroY = y + estilo.tamano * 0.68;

    if (forma.tipo === 'tarjeta') {
      this.pdf
        .roundedRect(x + lado * 0.2, centroY - lado / 2, lado * 0.7, lado, 1)
        .fill(forma.color);
      return;
    }

    const radio = forma.tipo === 'medalla' ? lado / 2 : lado / 3;

    this.pdf.circle(x + lado / 2, centroY, radio).fill(forma.color);

    if (forma.numero) {
      this.pdf
        .font(FUENTES.negrita)
        .fontSize(estilo.tamano * 0.6)
        .fillColor('#ffffff')
        .text(forma.numero, x, centroY - estilo.tamano * 0.42, {
          width: lado,
          align: 'center',
          lineBreak: false,
        });
    }
  }

  /** Renglones que entran en `ancho`, cortando entre palabras. */
  renglones(texto: string, ancho: number, estilo: EstiloTexto): string[] {
    const palabras = texto.split(' ');
    const renglones: string[] = [];
    let actual = '';

    for (const palabra of palabras) {
      const candidato = actual ? `${actual} ${palabra}` : palabra;

      if (actual && this.medir(candidato, estilo) > ancho) {
        renglones.push(actual);
        actual = palabra;
      } else {
        actual = candidato;
      }
    }

    if (actual) renglones.push(actual);

    return renglones;
  }

  altoDeRenglon(estilo: EstiloTexto): number {
    return estilo.tamano * 1.45;
  }

  /** Dibuja el texto en (x, y) dentro de `ancho`; devuelve el alto que ocupó. */
  escribir(texto: string, x: number, y: number, ancho: number, estilo: EstiloTexto): number {
    const renglones = this.renglones(texto, ancho, estilo);
    const alto = this.altoDeRenglon(estilo);

    renglones.forEach((renglon, i) => {
      const total = this.medir(renglon, estilo);
      let cursor =
        estilo.alinear === 'right'
          ? x + ancho - total
          : estilo.alinear === 'center'
            ? x + (ancho - total) / 2
            : x;

      for (const tramo of tramosDe(renglon, estilo.negrita ?? false)) {
        if ('forma' in tramo) {
          this.dibujarForma(tramo.forma, cursor, y + i * alto, estilo);
        } else {
          this.pdf
            .font(FUENTES[tramo.fuente])
            .fontSize(estilo.tamano)
            .fillColor(estilo.color ?? COLOR.texto)
            .text(tramo.texto, cursor, y + i * alto, { lineBreak: false });
        }

        cursor += this.anchoDe(tramo, estilo);
      }
    });

    return renglones.length * alto;
  }
}

/**
 * Dibuja el documento en A4: franja con el encabezado y la fecha, título,
 * subtítulo, los bloques (secciones, grillas de dos columnas y tablas con
 * cebra y cabecera repetida al cambiar de página) y un pie con "pág. N/M".
 */
export async function renderizarPdf(
  documento: DocumentoPdf,
  generado: Date = new Date(),
): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'A4',
    margin: MARGEN,
    bufferPages: true,
    info: { Title: documento.titulo, Creator: 'Yako', Producer: 'Yako' },
  });
  const partes: Buffer[] = [];
  const terminado = new Promise<Buffer>((resolver, rechazar) => {
    pdf.on('data', (parte: Buffer) => partes.push(parte));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);
  });

  const lienzo = new Lienzo(pdf);
  const ancho = pdf.page.width - MARGEN * 2;
  const limite = () => pdf.page.height - MARGEN - 24;
  const fecha = generado.toLocaleDateString('es-CO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const franja = () => {
    pdf.rect(0, 0, pdf.page.width, ALTO_FRANJA).fill(COLOR.franja);
    lienzo.escribir(documento.encabezado, MARGEN, 10, ancho / 2, {
      tamano: 10,
      negrita: true,
      color: COLOR.textoFranja,
    });
    lienzo.escribir(fecha, MARGEN + ancho / 2, 10, ancho / 2, {
      tamano: 10,
      color: COLOR.textoFranja,
      alinear: 'right',
    });
  };

  let y = ALTO_FRANJA + 24;
  const nuevaPagina = () => {
    pdf.addPage();
    franja();
    y = ALTO_FRANJA + 24;
  };
  /** Si lo que sigue no entra, salta de página antes de dibujarlo. */
  const asegurar = (alto: number) => {
    if (y + alto > limite()) nuevaPagina();
  };

  franja();
  y += lienzo.escribir(documento.titulo, MARGEN, y, ancho, {
    tamano: 18,
    negrita: true,
    color: COLOR.titulo,
  });

  if (documento.subtitulo) {
    y += lienzo.escribir(documento.subtitulo, MARGEN, y, ancho, {
      tamano: 11,
      color: COLOR.subtitulo,
    });
  }

  y += 6;
  pdf
    .moveTo(MARGEN, y)
    .lineTo(MARGEN + ancho, y)
    .lineWidth(1)
    .strokeColor(COLOR.linea)
    .stroke();
  y += 14;

  for (const bloque of documento.bloques) {
    y = dibujarBloque(
      lienzo,
      bloque,
      ancho,
      asegurar,
      () => y,
      (nuevo) => (y = nuevo),
    );
  }

  // Pie en todas las páginas, con el total ya conocido.
  const paginas = pdf.bufferedPageRange();

  for (let i = 0; i < paginas.count; i++) {
    pdf.switchToPage(paginas.start + i);
    const yPie = pdf.page.height - MARGEN + 8;

    lienzo.escribir('Generado con Yako', MARGEN, yPie, ancho / 2, {
      tamano: 8,
      color: COLOR.pie,
    });
    lienzo.escribir(`pág. ${i + 1}/${paginas.count}`, MARGEN + ancho / 2, yPie, ancho / 2, {
      tamano: 8,
      color: COLOR.pie,
      alinear: 'right',
    });
  }

  pdf.end();

  return terminado;
}

const ESTILO_SECCION: EstiloTexto = { tamano: 11, negrita: true, color: COLOR.seccion };
const ESTILO_LINEA: EstiloTexto = { tamano: 10 };

/** Dibuja un bloque desde `y` y devuelve el `y` siguiente. */
function dibujarBloque(
  lienzo: Lienzo,
  bloque: BloquePdf,
  ancho: number,
  asegurar: (alto: number) => void,
  leerY: () => number,
  fijarY: (y: number) => void,
): number {
  const x = MARGEN;

  if (bloque.tipo === 'seccion') {
    return dibujarSeccion(lienzo, bloque, x, ancho, asegurar, leerY, fijarY) + 10;
  }

  if (bloque.tipo === 'grilla') {
    const mitad = (ancho - 20) / 2;

    for (let i = 0; i < bloque.secciones.length; i += 2) {
      const par = bloque.secciones.slice(i, i + 2);
      const altos = par.map((s) => altoDeSeccion(lienzo, s, mitad));

      asegurar(Math.max(...altos));

      const inicio = leerY();
      let mayor = inicio;

      par.forEach((seccion, j) => {
        fijarY(inicio);
        const fin = dibujarSeccion(
          lienzo,
          seccion,
          x + j * (mitad + 20),
          mitad,
          () => {},
          leerY,
          fijarY,
        );

        mayor = Math.max(mayor, fin);
      });

      fijarY(mayor + 10);
    }

    return leerY();
  }

  return dibujarTabla(lienzo, bloque, x, ancho, asegurar, leerY, fijarY) + 12;
}

function altoDeSeccion(
  lienzo: Lienzo,
  seccion: { titulo?: string; lineas: string[] },
  ancho: number,
): number {
  const titulo = seccion.titulo
    ? lienzo.renglones(seccion.titulo, ancho, ESTILO_SECCION).length *
        lienzo.altoDeRenglon(ESTILO_SECCION) +
      2
    : 0;

  return (
    titulo +
    seccion.lineas.reduce(
      (suma, linea) =>
        suma +
        lienzo.renglones(linea, ancho - 8, ESTILO_LINEA).length *
          lienzo.altoDeRenglon(ESTILO_LINEA),
      0,
    )
  );
}

function dibujarSeccion(
  lienzo: Lienzo,
  seccion: { titulo?: string; lineas: string[] },
  x: number,
  ancho: number,
  asegurar: (alto: number) => void,
  leerY: () => number,
  fijarY: (y: number) => void,
): number {
  // El título no queda solo al pie de una página: se asegura lugar para él
  // y el primer renglón juntos.
  asegurar(lienzo.altoDeRenglon(ESTILO_SECCION) + lienzo.altoDeRenglon(ESTILO_LINEA) * 2);

  if (seccion.titulo) {
    fijarY(leerY() + lienzo.escribir(seccion.titulo, x, leerY(), ancho, ESTILO_SECCION) + 2);
  }

  for (const linea of seccion.lineas) {
    asegurar(lienzo.altoDeRenglon(ESTILO_LINEA));
    fijarY(leerY() + lienzo.escribir(linea, x + 8, leerY(), ancho - 8, ESTILO_LINEA));
  }

  return leerY();
}

function dibujarTabla(
  lienzo: Lienzo,
  tabla: { titulo?: string; columnas: ColumnaPdf[]; filas: string[][] },
  x: number,
  ancho: number,
  asegurar: (alto: number) => void,
  leerY: () => number,
  fijarY: (y: number) => void,
): number {
  const pdf = lienzo.pdf;
  const total = tabla.columnas.reduce((suma, c) => suma + (c.ancho ?? 1), 0);
  const anchos = tabla.columnas.map((c) => ((c.ancho ?? 1) / total) * ancho);
  const alto = 18;
  const relleno = 5;

  if (tabla.titulo) {
    asegurar(lienzo.altoDeRenglon(ESTILO_SECCION) + alto * 2);
    fijarY(leerY() + lienzo.escribir(tabla.titulo, x, leerY(), ancho, ESTILO_SECCION) + 4);
  }

  const fila = (celdas: string[], estilo: EstiloTexto, fondo?: string) => {
    const y = leerY();

    if (fondo) pdf.rect(x, y, ancho, alto).fill(fondo);

    let cursor = x;

    celdas.forEach((celda, i) => {
      const columna = tabla.columnas[i];

      lienzo.escribir(celda, cursor + relleno, y + 4, anchos[i] - relleno * 2, {
        ...estilo,
        alinear: columna?.alinear ?? (i === 0 ? 'left' : 'center'),
      });
      cursor += anchos[i];
    });

    pdf
      .moveTo(x, y + alto)
      .lineTo(x + ancho, y + alto)
      .lineWidth(0.5)
      .strokeColor(COLOR.linea)
      .stroke();
    fijarY(y + alto);
  };

  const cabecera = () =>
    fila(
      tabla.columnas.map((c) => c.titulo),
      { tamano: 9, negrita: true, color: COLOR.titulo },
      COLOR.cabeceraTabla,
    );

  asegurar(alto * 2);
  cabecera();

  tabla.filas.forEach((celdas, i) => {
    if (leerY() + alto > pdf.page.height - MARGEN - 24) {
      asegurar(alto * 2);
      cabecera();
    }

    fila(celdas, { tamano: 9 }, i % 2 === 1 ? COLOR.cebra : undefined);
  });

  return leerY();
}
