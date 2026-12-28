import { join } from 'node:path';
import * as fontkit from 'fontkit';
import PDFDocument from 'pdfkit';
import {
  LOGO_ACENTOS,
  LOGO_ALTO,
  LOGO_BLANCO,
  LOGO_NOMBRE,
  LOGO_ORO,
  LOGO_PANELES,
} from '../marca/logo';
import { hoyLocal } from '../partidos/fechas';
import type {
  AnilloPdf,
  BloquePdf,
  ColumnaPdf,
  DocumentoPdf,
  FortalezaPdf,
  GrupoBarrasPdf,
  MarcadorPdf,
  PortadaPdf,
} from './documento';

const CARPETA_FUENTES = join(__dirname, '..', '..', 'assets', 'fonts');

/**
 * Bebas Neue para los números y títulos grandes; Noto Sans (latín, con
 * acentos, ñ, "·" y "—") para el texto y Noto Emoji monocromo para los
 * emojis: un PDF sin navegador no puede dibujarlos a color. Cada carácter
 * sale con la primera fuente que lo tenga; uno que no tenga ninguna
 * (rarísimo) se omite en vez de dibujar un cuadrado.
 */
const FUENTES = {
  normal: join(CARPETA_FUENTES, 'NotoSans-Regular.woff'),
  negrita: join(CARPETA_FUENTES, 'NotoSans-Bold.woff'),
  display: join(CARPETA_FUENTES, 'BebasNeue-Regular.woff'),
  emoji: join(CARPETA_FUENTES, 'NotoEmoji.ttf'),
} as const;

type NombreFuente = keyof typeof FUENTES;

interface FuenteConGlifos {
  hasGlyphForCodePoint(codigo: number): boolean;
}

let cobertura: Record<'texto' | 'display' | 'emoji', FuenteConGlifos> | null = null;

function coberturaDeFuentes(): Record<'texto' | 'display' | 'emoji', FuenteConGlifos> {
  cobertura ??= {
    texto: fontkit.openSync(FUENTES.normal) as FuenteConGlifos,
    display: fontkit.openSync(FUENTES.display) as FuenteConGlifos,
    emoji: fontkit.openSync(FUENTES.emoji) as FuenteConGlifos,
  };

  return cobertura;
}

/**
 * Los colores del panel en modo oscuro: índigo, dorado y texto claro. Los
 * grises pasan 4.5:1 sobre el fondo.
 */
const COLOR = {
  fondo: '#131230',
  franja: '#1b1a40',
  raya: '#25234f',
  panel: '#1d1c42',
  pista: '#34325a',
  pistaBarra: '#25234c',
  linea: '#3d3b68',
  oro: LOGO_ORO,
  texto: '#f4f2fa',
  apagado: '#b9b6d8',
  oscuro: '#121540',
  gris: '#7f7ca8',
  fantasma: '#3d3a73',
};

const ANCHO_PAGINA = 595.28;
const ALTO_PAGINA = 841.89;
const MARGEN = 32;
const ANCHO = ANCHO_PAGINA - MARGEN * 2;
/** Desde acá abajo va el pie. */
const LIMITE = ALTO_PAGINA - 44;
const SEPARACION = 12;

/**
 * Emojis cuyo sentido es el color: en monocromo un 🥇 y un 🥉 son la misma
 * medalla y un 🟨 un cuadrado vacío. Se dibujan como formas a color.
 */
const FORMAS: Record<string, Forma> = {
  '🥇': { tipo: 'medalla', color: '#e9b730', numero: '1' },
  '🥈': { tipo: 'medalla', color: '#c9d1cc', numero: '2' },
  '🥉': { tipo: 'medalla', color: '#c9824a', numero: '3' },
  '🟨': { tipo: 'tarjeta', color: '#f2c200' },
  '🟥': { tipo: 'tarjeta', color: '#e0453a' },
  '🟢': { tipo: 'punto', color: '#4cc26b' },
  '🟡': { tipo: 'punto', color: '#f2c200' },
  '🔴': { tipo: 'punto', color: '#e0453a' },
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

interface EstiloTexto {
  tamano: number;
  negrita?: boolean;
  /** Bebas Neue, en mayúsculas. */
  display?: boolean;
  color?: string;
  alinear?: 'left' | 'center' | 'right';
  /** Espacio extra entre letras, en puntos. */
  espaciado?: number;
  mayusculas?: boolean;
}

/** Divide el texto en tramos por fuente. */
function tramosDe(texto: string, estilo: EstiloTexto): Tramo[] {
  const fuentes = coberturaDeFuentes();
  const tramos: Tramo[] = [];

  for (const caracter of texto) {
    const codigo = caracter.codePointAt(0) ?? 0;

    if (INVISIBLES.has(codigo)) continue;

    const forma = FORMAS[caracter];

    if (forma) {
      tramos.push({ forma });
      continue;
    }

    const fuente: NombreFuente | null =
      estilo.display && fuentes.display.hasGlyphForCodePoint(codigo)
        ? 'display'
        : fuentes.texto.hasGlyphForCodePoint(codigo)
          ? estilo.negrita || estilo.display
            ? 'negrita'
            : 'normal'
          : fuentes.emoji.hasGlyphForCodePoint(codigo)
            ? 'emoji'
            : null;

    if (!fuente) continue;

    const ultimo = tramos.at(-1);

    if (ultimo && 'fuente' in ultimo && ultimo.fuente === fuente) ultimo.texto += caracter;
    else tramos.push({ texto: caracter, fuente });
  }

  return tramos;
}

/**
 * Dibuja texto con fuentes mezcladas: ningún `text()` de pdfkit cambia de
 * fuente a mitad de línea, así que se mide y dibuja tramo por tramo. Corta
 * en renglones por palabras si no entra en `ancho`, y devuelve el alto usado.
 */
class Lienzo {
  constructor(readonly pdf: PDFKit.PDFDocument) {}

  private preparar(texto: string, estilo: EstiloTexto): string {
    return estilo.display || estilo.mayusculas ? texto.toLocaleUpperCase('es') : texto;
  }

  medir(texto: string, estilo: EstiloTexto): number {
    return tramosDe(this.preparar(texto, estilo), estilo).reduce(
      (suma, tramo) => suma + this.anchoDe(tramo, estilo),
      0,
    );
  }

  private anchoDe(tramo: Tramo, estilo: EstiloTexto): number {
    if ('forma' in tramo) {
      if (tramo.forma.tipo === 'tarjeta') {
        const alto = Math.max(estilo.tamano * 1.45, 10);

        return alto * 0.72 + 2;
      }

      return estilo.tamano * 1.15;
    }

    this.pdf.font(FUENTES[tramo.fuente]).fontSize(this.tamanoDe(tramo, estilo));

    return this.pdf.widthOfString(tramo.texto, { characterSpacing: estilo.espaciado ?? 0 });
  }

  /** Lo que no es Bebas dentro de un texto display va más chico, a su altura. */
  private tamanoDe(tramo: { fuente: NombreFuente }, estilo: EstiloTexto): number {
    return estilo.display && tramo.fuente !== 'display' ? estilo.tamano * 0.7 : estilo.tamano;
  }

  /** Medalla con su número, tarjeta o punto, del alto de la letra. */
  private dibujarForma(forma: Forma, x: number, y: number, estilo: EstiloTexto): void {
    const lado = Math.min(estilo.tamano, 14) * 0.9;
    const centroY = y + this.altoDeRenglon(estilo) / 2 - (estilo.display ? 0 : 1);

    if (forma.tipo === 'tarjeta') {
      const altoTarjeta = Math.max(estilo.tamano * 1.45, 10);
      const anchoTarjeta = altoTarjeta * 0.72;

      this.pdf
        .roundedRect(x + 1, centroY - altoTarjeta / 2, anchoTarjeta, altoTarjeta, 1.4)
        .fill(forma.color);
      return;
    }

    const radio = forma.tipo === 'medalla' ? lado / 2 + 1 : lado / 3;

    this.pdf.circle(x + lado / 2, centroY, radio).fill(forma.color);

    if (forma.numero) {
      this.pdf
        .font(FUENTES.negrita)
        .fontSize(lado * 0.7)
        .fillColor(COLOR.oscuro)
        .text(forma.numero, x - 2, centroY - lado * 0.48, {
          width: lado + 4,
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
    return estilo.tamano * (estilo.display ? 0.92 : 1.45);
  }

  /** Dibuja el texto en (x, y) dentro de `ancho`; devuelve el alto que ocupó. */
  escribir(texto: string, x: number, y: number, ancho: number, estilo: EstiloTexto): number {
    const renglones = this.renglones(this.preparar(texto, estilo), ancho, estilo);
    const alto = this.altoDeRenglon(estilo);

    renglones.forEach((renglon, i) => {
      const total = this.medir(renglon, estilo);
      let cursor =
        estilo.alinear === 'right'
          ? x + ancho - total
          : estilo.alinear === 'center'
            ? x + (ancho - total) / 2
            : x;
      const arriba = y + i * alto;

      for (const tramo of tramosDe(renglon, estilo)) {
        if ('forma' in tramo) {
          this.dibujarForma(tramo.forma, cursor, arriba, estilo);
        } else {
          const tamano = this.tamanoDe(tramo, estilo);
          // pdfkit ubica la caja de la línea, no la mayúscula: Bebas tiene
          // aire arriba y el resto se centra contra ella.
          const ajuste =
            tramo.fuente === 'display'
              ? -tamano * 0.06
              : estilo.display
                ? (estilo.tamano - tamano) / 2 - tamano * 0.12
                : 0;

          this.pdf
            .font(FUENTES[tramo.fuente])
            .fontSize(tamano)
            .fillColor(estilo.color ?? COLOR.texto)
            .text(tramo.texto, cursor, arriba + ajuste, {
              lineBreak: false,
              characterSpacing: estilo.espaciado ?? 0,
            });
        }

        cursor += this.anchoDe(tramo, estilo);
      }
    });

    return renglones.length * alto;
  }

  /** El tamaño más grande (hasta `maximo`) con el que `texto` entra en una línea de `ancho`. */
  ajustar(texto: string, ancho: number, estilo: EstiloTexto, minimo = 10): EstiloTexto {
    let tamano = estilo.tamano;

    while (tamano > minimo && this.medir(texto, { ...estilo, tamano }) > ancho) tamano -= 1;

    return { ...estilo, tamano };
  }
}

// Estilos que se repiten.
const ROTULO: EstiloTexto = {
  tamano: 7.5,
  negrita: true,
  color: COLOR.apagado,
  espaciado: 1.4,
  mayusculas: true,
};
const LINEA: EstiloTexto = { tamano: 10, color: COLOR.texto };
const TITULO_SECCION: EstiloTexto = {
  tamano: 17,
  display: true,
  color: COLOR.oro,
  espaciado: 2.6,
};

/**
 * Dibuja el documento en A4: la portada (franja con rayas, chip del equipo,
 * título gigante o marcador), los bloques y un pie con "PÁG. N/M" en cada
 * página. Cada bloque mide su alto antes de dibujarse y, si no entra, pasa
 * entero a la página siguiente (las tablas y secciones largas, por renglón).
 */
export async function renderizarPdf(
  documento: DocumentoPdf,
  generado: Date = new Date(),
): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'A4',
    margin: 0,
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
  // Formato DD/MM/YYYY explícito para evitar variaciones de locale/ICU.
  const fecha = formatearFechaEncabezado(generado);
  const portada = documento.portada ?? portadaPorDefecto(documento);

  pdf.rect(0, 0, ANCHO_PAGINA, ALTO_PAGINA).fill(COLOR.fondo);

  /** Desde qué página (base 0) el pie dice que lo redactó la IA. */
  let pieIaDesde = Number.POSITIVE_INFINITY;
  const cursor = {
    y: dibujarPortada(lienzo, portada, fecha) + 20,
    /** Si lo que sigue no entra, pasa a una página nueva con una franja chica. */
    asegurar(alto: number) {
      if (this.y + alto <= LIMITE) return;

      pdf.addPage({ size: 'A4', margin: 0 });
      pdf.rect(0, 0, ANCHO_PAGINA, ALTO_PAGINA).fill(COLOR.fondo);
      this.y = dibujarFranjaChica(lienzo, portada, fecha) + 20;
    },
  };

  for (const bloque of documento.bloques) {
    if (bloque.tipo === 'pagina') {
      pdf.addPage({ size: 'A4', margin: 0 });
      pdf.rect(0, 0, ANCHO_PAGINA, ALTO_PAGINA).fill(COLOR.fondo);
      cursor.y = dibujarCabeceraDePagina(lienzo, bloque, fecha) + 20;

      if (bloque.pieIa) pieIaDesde = Math.min(pieIaDesde, pdf.bufferedPageRange().count - 1);

      continue;
    }

    dibujarBloque(lienzo, bloque, cursor);
    cursor.y += SEPARACION;
  }

  // Pie en todas las páginas, con el total ya conocido.
  const paginas = pdf.bufferedPageRange();

  for (let i = 0; i < paginas.count; i++) {
    pdf.switchToPage(paginas.start + i);
    const yPie = ALTO_PAGINA - 30;

    pdf
      .moveTo(MARGEN, yPie - 10)
      .lineTo(ANCHO_PAGINA - MARGEN, yPie - 10)
      .lineWidth(0.75)
      .strokeColor(COLOR.linea)
      .stroke();
    const generadoCon = i >= pieIaDesde ? 'GENERADO CON IA DESDE LOS DATOS DE ' : 'GENERADO CON ';

    lienzo.escribir(generadoCon, MARGEN, yPie, ANCHO / 2, ROTULO);
    dibujarLogo(lienzo, MARGEN + lienzo.medir(generadoCon, ROTULO) + 2, yPie - 3.5, 17);
    lienzo.escribir(`PÁG. ${i + 1}/${paginas.count}`, MARGEN + ANCHO / 2, yPie, ANCHO / 2, {
      ...ROTULO,
      alinear: 'right',
    });
  }

  pdf.end();

  return terminado;
}

/** Sin portada propia: el equipo del encabezado en el chip y el título sin emoji. */
function portadaPorDefecto(documento: DocumentoPdf): PortadaPdf {
  const equipo = documento.encabezado.replace(/^Yako · /, '');
  const titulo = sinEmojis(documento.titulo).split(' — ')[0] || documento.titulo;

  return {
    etiqueta: equipo === documento.encabezado ? undefined : equipo,
    titulo,
    linea: documento.subtitulo,
  };
}

function sinEmojis(texto: string): string {
  return texto
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** La franja con rayas diagonales y borde dorado, de `alto` puntos. */
function dibujarFranja(lienzo: Lienzo, alto: number): void {
  const pdf = lienzo.pdf;

  pdf.rect(0, 0, ANCHO_PAGINA, alto).fill(COLOR.franja);
  pdf.save();
  pdf.rect(0, 0, ANCHO_PAGINA, alto).clip();

  for (let x = -alto; x < ANCHO_PAGINA + alto; x += 8) {
    pdf
      .moveTo(x, alto)
      .lineTo(x + alto * 0.58, 0)
      .lineWidth(1.4)
      .strokeColor(COLOR.raya)
      .stroke();
  }

  pdf.restore();
  pdf.rect(0, alto, ANCHO_PAGINA, 3).fill(COLOR.oro);
}

/** El logo, de `alto` puntos, con la esquina de arriba en (x, y). */
function dibujarLogo(lienzo: Lienzo, x: number, y: number, alto: number): void {
  const pdf = lienzo.pdf;

  pdf.save();
  pdf.translate(x, y).scale(alto / LOGO_ALTO);
  pdf.save();
  pdf.translate(100, 100);
  pdf.path(LOGO_PANELES).fill(LOGO_ORO);
  pdf.path(LOGO_ACENTOS).fill(LOGO_BLANCO);
  pdf.restore();
  pdf.path(LOGO_NOMBRE).fill(LOGO_BLANCO);
  pdf.restore();
}

/** El logo, "ESTADÍSTICAS ..... 10 · 12 · 2026" arriba de la franja. */
function dibujarMarca(lienzo: Lienzo, y: number, rotulo: string, fecha: string): void {
  dibujarLogo(lienzo, MARGEN, y - 3, 30);
  lienzo.escribir(rotulo, MARGEN + 116, y + 9, 260, { ...ROTULO, espaciado: 2.2 });
  lienzo.escribir(fecha, MARGEN + ANCHO / 2, y + 9, ANCHO / 2, {
    ...ROTULO,
    alinear: 'right',
  });
}

function dibujarFranjaChica(lienzo: Lienzo, portada: PortadaPdf, fecha: string): number {
  const alto = 46;

  dibujarFranja(lienzo, alto);
  dibujarMarca(lienzo, 13, sinEmojis(portada.titulo).toLocaleUpperCase('es'), fecha);

  return alto + 3;
}

/** La cabecera de una página que arranca un tema propio (el análisis): marca, chip y título. */
function dibujarCabeceraDePagina(
  lienzo: Lienzo,
  pagina: Extract<BloquePdf, { tipo: 'pagina' }>,
  fecha: string,
): number {
  const alto = 56 + (pagina.etiqueta ? 30 : 0) + 48 + 14;

  dibujarFranja(lienzo, alto);
  dibujarMarca(lienzo, 16, sinEmojis(pagina.rotulo).toLocaleUpperCase('es'), fecha);

  let y = 56;

  if (pagina.etiqueta) y = dibujarChip(lienzo, pagina.etiqueta, y);

  lienzo.escribir(
    pagina.titulo,
    MARGEN,
    y,
    ANCHO,
    lienzo.ajustar(pagina.titulo, ANCHO, { tamano: 48, display: true, color: COLOR.texto }, 24),
  );

  return alto + 3;
}

/** El chip dorado en trapecio ("SUB-11 · COPA VERANO"); devuelve dónde sigue. */
function dibujarChip(lienzo: Lienzo, texto: string, y: number): number {
  const estilo: EstiloTexto = { tamano: 18, display: true, color: COLOR.oscuro, espaciado: 0.5 };
  const ancho = Math.min(lienzo.medir(texto, estilo) + 30, ANCHO);

  lienzo.pdf
    .polygon([MARGEN, y], [MARGEN + ancho, y], [MARGEN + ancho - 10, y + 22], [MARGEN, y + 22])
    .fill(COLOR.oro);
  lienzo.escribir(texto, MARGEN + 10, y + 3, ancho - 20, estilo);

  return y + 30;
}

/** La portada de la primera página; devuelve dónde termina. */
function dibujarPortada(lienzo: Lienzo, portada: PortadaPdf, fecha: string): number {
  const pdf = lienzo.pdf;
  const alto = altoDePortada(portada);

  dibujarFranja(lienzo, alto);

  if (portada.dorsal) {
    pdf.save();
    pdf.rect(0, 0, ANCHO_PAGINA, alto).clip();
    pdf
      .font(FUENTES.display)
      .fontSize(230)
      .lineWidth(1.5)
      .strokeColor(COLOR.fantasma)
      .text(portada.dorsal, 0, -22, {
        width: ANCHO_PAGINA - 8,
        align: 'right',
        lineBreak: false,
        stroke: true,
        fill: false,
      });
    pdf.restore();
  }

  dibujarMarca(
    lienzo,
    16,
    portada.marca ?? (portada.marcador ? 'RESUMEN DE PARTIDO' : 'ESTADÍSTICAS'),
    fecha,
  );

  let y = 56;

  if (portada.marcador) {
    dibujarMarcador(lienzo, portada.marcador, portada.linea, y);
    return alto + 3;
  }

  if (portada.etiqueta) y = dibujarChip(lienzo, portada.etiqueta, y);

  const anchoDestacado = portada.destacado ? 170 : 0;
  const titulo = lienzo.ajustar(
    portada.titulo,
    ANCHO - anchoDestacado - 10,
    { tamano: 64, display: true, color: COLOR.texto },
    30,
  );

  lienzo.escribir(portada.titulo, MARGEN, y + (64 - titulo.tamano) * 0.92, ANCHO, titulo);

  if (portada.destacado) {
    const estilo = lienzo.ajustar(
      portada.destacado.valor,
      anchoDestacado,
      { tamano: 50, display: true, color: COLOR.oro, alinear: 'right' },
      20,
    );

    lienzo.escribir(
      portada.destacado.valor,
      ANCHO_PAGINA - MARGEN - anchoDestacado,
      y + 8 + (50 - estilo.tamano) * 0.92,
      anchoDestacado,
      estilo,
    );
    lienzo.escribir(portada.destacado.rotulo, MARGEN, y + 58, ANCHO, {
      ...ROTULO,
      alinear: 'right',
    });
  }

  y += 64;

  if (portada.linea) {
    y +=
      2 +
      lienzo.escribir(portada.linea, MARGEN, y, ANCHO - anchoDestacado, {
        ...ROTULO,
        tamano: 9,
        espaciado: 2,
      });
  }

  if (portada.cifras?.length) {
    y += 10;
    let x = MARGEN;

    for (const cifra of portada.cifras) {
      const anchoValor = lienzo.medir(cifra.valor, { tamano: 30, display: true });
      let anchoNumero = anchoValor;

      lienzo.escribir(cifra.valor, x, y, 140, { tamano: 30, display: true, color: COLOR.oro });

      if (cifra.detalle) {
        // Alineado a la base del número grande, en el tono de los rótulos.
        const detalle: EstiloTexto = { tamano: 10, negrita: true, color: COLOR.apagado };

        lienzo.escribir(cifra.detalle, x + anchoValor + 5, y + 15, 80, detalle);
        anchoNumero += 5 + lienzo.medir(cifra.detalle, detalle);
      }

      lienzo.escribir(cifra.rotulo, x, y + 30, 140, ROTULO);
      x += Math.max(lienzo.medir(cifra.rotulo, ROTULO), anchoNumero) + 24;
    }
  }

  return alto + 3;
}

function altoDePortada(portada: PortadaPdf): number {
  if (portada.marcador) return 56 + 166;

  return (
    56 +
    (portada.etiqueta ? 30 : 0) +
    64 +
    (portada.linea ? 15 : 0) +
    (portada.cifras?.length ? 52 : 0) +
    18
  );
}

/** "FINAL", los dos equipos con sus goles gigantes y las barras por tiempo. */
function dibujarMarcador(
  lienzo: Lienzo,
  marcador: MarcadorPdf,
  linea: string | undefined,
  y: number,
): void {
  lienzo.escribir('FINAL', MARGEN, y, ANCHO, {
    tamano: 16,
    display: true,
    color: COLOR.apagado,
    alinear: 'center',
    espaciado: 6,
  });

  if (linea) {
    lienzo.escribir(linea, MARGEN, y + 18, ANCHO, { ...ROTULO, alinear: 'center' });
  }

  const lado = 170;
  const centro = ANCHO - lado * 2;
  const equipo = (nombre: string, goles: number, x: number, color: string) => {
    lienzo.escribir(
      nombre,
      x,
      y + 40,
      lado,
      lienzo.ajustar(nombre, lado, { tamano: 26, display: true, color, alinear: 'center' }),
    );
    lienzo.escribir(String(goles), x, y + 66, lado, {
      tamano: 100,
      display: true,
      color,
      alinear: 'center',
    });
  };

  equipo(marcador.propio.nombre, marcador.propio.goles, MARGEN, COLOR.oro);
  equipo(marcador.rival.nombre, marcador.rival.goles, MARGEN + lado + centro, COLOR.texto);

  const x = MARGEN + lado + 10;
  const ancho = centro - 20;
  let fila = y + 62;

  for (const tiempo of marcador.tiempos) {
    lienzo.escribir(tiempo.rotulo, x, fila, ancho, { ...ROTULO, alinear: 'center' });
    fila += 13;
    lienzo.escribir(String(tiempo.propio), x, fila, 16, {
      tamano: 20,
      display: true,
      color: COLOR.oro,
    });
    lienzo.escribir(String(tiempo.rival), x + ancho - 16, fila, 16, {
      tamano: 20,
      display: true,
      alinear: 'right',
    });

    const total = tiempo.propio + tiempo.rival;
    const parte = total === 0 ? 0.5 : tiempo.propio / total;
    const inicio = x + 22;
    const largo = ancho - 44;

    segmentos(lienzo, inicio, fila + 4, largo * parte, total === 0 ? COLOR.gris : COLOR.oro);
    segmentos(
      lienzo,
      inicio + largo * parte + 3,
      fila + 4,
      largo * (1 - parte) - 3,
      total === 0 ? COLOR.gris : COLOR.texto,
    );
    fila += 30;
  }
}

/** Una barra de segmentos cortos, como un tablero de luces. */
function segmentos(lienzo: Lienzo, x: number, y: number, largo: number, color: string): void {
  for (let i = x; i + 5 <= x + largo + 0.5; i += 7.5) lienzo.pdf.rect(i, y, 5, 10).fill(color);
}

interface Cursor {
  y: number;
  asegurar(alto: number): void;
}

/** "———— TÍTULO ————" en lima, centrado. */
function dibujarTituloSeccion(lienzo: Lienzo, titulo: string, cursor: Cursor): void {
  const texto = sinEmojis(titulo);
  const ancho = lienzo.medir(texto, TITULO_SECCION);
  const medio = cursor.y + 8;
  const pdf = lienzo.pdf;

  lienzo.escribir(texto, MARGEN, cursor.y, ANCHO, { ...TITULO_SECCION, alinear: 'center' });
  pdf.lineWidth(1.5).strokeColor(COLOR.linea);
  pdf
    .moveTo(MARGEN, medio)
    .lineTo(MARGEN + (ANCHO - ancho) / 2 - 12, medio)
    .stroke();
  pdf
    .moveTo(MARGEN + (ANCHO + ancho) / 2 + 12, medio)
    .lineTo(MARGEN + ANCHO, medio)
    .stroke();
  cursor.y += 26;
}

const ALTO_TITULO = 26;

function dibujarBloque(lienzo: Lienzo, bloque: BloquePdf, cursor: Cursor): void {
  switch (bloque.tipo) {
    case 'seccion':
      return dibujarSeccion(lienzo, bloque, cursor);
    case 'grilla':
      return dibujarGrilla(lienzo, bloque.secciones, cursor);
    case 'tabla':
      return dibujarTabla(lienzo, bloque, cursor);
    case 'tablero':
      return dibujarTablero(lienzo, bloque, cursor);
    case 'anillos':
      return conTitulo(lienzo, bloque.titulo, ALTO_ANILLO, cursor, () =>
        dibujarAnillos(lienzo, bloque.items, cursor),
      );
    case 'lideres':
      return conTitulo(lienzo, bloque.titulo, 128, cursor, () =>
        dibujarLideres(lienzo, bloque.items, cursor),
      );
    case 'figura':
      return conTitulo(lienzo, bloque.titulo, 78, cursor, () =>
        dibujarFigura(lienzo, bloque, cursor),
      );
    case 'barras':
      return conTitulo(lienzo, bloque.titulo, altoDeBarras(bloque.grupos), cursor, () =>
        dibujarBarras(lienzo, bloque.grupos, cursor),
      );
    case 'tarjetas':
      return conTitulo(lienzo, bloque.titulo, 44, cursor, () =>
        dibujarTarjetas(lienzo, bloque.items, cursor),
      );
    case 'lineaDeTiempo':
      return conTitulo(lienzo, bloque.titulo, 72, cursor, () =>
        dibujarLineaDeTiempo(lienzo, bloque, cursor),
      );
    case 'parrafo':
      return conTitulo(
        lienzo,
        bloque.titulo,
        lienzo.renglones(bloque.texto, ANCHO, PARRAFO).length * lienzo.altoDeRenglon(PARRAFO),
        cursor,
        () => {
          cursor.y += lienzo.escribir(bloque.texto, MARGEN, cursor.y, ANCHO, PARRAFO);
        },
      );
    case 'fortalezas':
      return conTitulo(lienzo, bloque.titulo, altoDeFortalezas(lienzo, bloque.items), cursor, () =>
        dibujarFortalezas(lienzo, bloque.items, cursor),
      );
    case 'crecer':
      return dibujarCrecer(lienzo, bloque, cursor);
    case 'nota':
      return dibujarNota(lienzo, bloque.texto, cursor);
    case 'coachIa':
      return dibujarCoachIa(lienzo, bloque, cursor);
    case 'pagina':
      // La dibuja `renderizarPdf`: necesita la fecha y abrir la página.
      return;
  }
}

const PARRAFO: EstiloTexto = { tamano: 11, color: COLOR.texto };
const TEXTO_CHICO: EstiloTexto = { tamano: 9, color: COLOR.apagado };
const SEPARACION_TARJETAS = 12;

function anchoDeFortaleza(cantidad: number): number {
  const n = Math.max(cantidad, 1);

  return (ANCHO - SEPARACION_TARJETAS * (n - 1)) / n;
}

function altoDeFortalezas(lienzo: Lienzo, items: FortalezaPdf[]): number {
  const interior = anchoDeFortaleza(items.length) - 24;
  const renglones = Math.max(
    1,
    ...items.map((f) => lienzo.renglones(f.texto, interior, TEXTO_CHICO).length),
  );

  return 14 + 40 + 16 + renglones * lienzo.altoDeRenglon(TEXTO_CHICO) + 14;
}

/** Tarjetas en fila con borde dorado a la izquierda: cifra, unidad y texto. */
function dibujarFortalezas(lienzo: Lienzo, items: FortalezaPdf[], cursor: Cursor): void {
  const pdf = lienzo.pdf;
  const ancho = anchoDeFortaleza(items.length);
  const alto = altoDeFortalezas(lienzo, items);

  items.forEach((fortaleza, i) => {
    const x = MARGEN + i * (ancho + SEPARACION_TARJETAS);
    const y = cursor.y;

    pdf.rect(x, y, ancho, alto).fill(COLOR.panel);
    pdf.rect(x, y, 3, alto).fill(COLOR.oro);
    lienzo.escribir(
      fortaleza.cifra,
      x + 14,
      y + 14,
      ancho - 24,
      lienzo.ajustar(
        fortaleza.cifra,
        ancho - 24,
        { tamano: 40, display: true, color: COLOR.oro },
        20,
      ),
    );
    lienzo.escribir(fortaleza.unidad, x + 14, y + 56, ancho - 24, {
      ...ROTULO,
      color: COLOR.texto,
    });
    lienzo.escribir(fortaleza.texto, x + 14, y + 70, ancho - 24, TEXTO_CHICO);
  });

  cursor.y += alto;
}

/** "Para seguir creciendo" a la izquierda y la meta en un recuadro lima a la derecha. */
function dibujarCrecer(
  lienzo: Lienzo,
  bloque: Extract<BloquePdf, { tipo: 'crecer' }>,
  cursor: Cursor,
): void {
  const pdf = lienzo.pdf;
  const mitad = (ANCHO - 20) / 2;
  const tituloChico: EstiloTexto = { tamano: 15, display: true, color: COLOR.oro, espaciado: 1.5 };
  const metaTexto: EstiloTexto = { tamano: 12, negrita: true, color: COLOR.oscuro };
  const altoMejorar =
    22 + lienzo.renglones(bloque.mejorar.texto, mitad, LINEA).length * lienzo.altoDeRenglon(LINEA);
  const altoMeta =
    14 +
    20 +
    lienzo.renglones(bloque.meta.texto, mitad - 56, metaTexto).length *
      lienzo.altoDeRenglon(metaTexto) +
    14;
  const alto = Math.max(altoMejorar, altoMeta);

  cursor.asegurar(alto);

  const y = cursor.y;

  lienzo.escribir(sinEmojis(bloque.mejorar.titulo), MARGEN, y, mitad, tituloChico);
  pdf
    .moveTo(MARGEN, y + 16)
    .lineTo(MARGEN + mitad, y + 16)
    .lineWidth(1)
    .strokeColor(COLOR.linea)
    .stroke();
  lienzo.escribir(bloque.mejorar.texto, MARGEN, y + 22, mitad, LINEA);

  const x = MARGEN + mitad + 20;

  pdf.roundedRect(x, y, mitad, alto, 4).fill(COLOR.oro);

  // La diana: dos anillos y el centro.
  const cx = x + 26;
  const cy = y + alto / 2;

  for (const radio of [14, 9])
    pdf.circle(cx, cy, radio).lineWidth(2).strokeColor(COLOR.oscuro).stroke();
  pdf.circle(cx, cy, 4).fill(COLOR.oscuro);

  lienzo.escribir(sinEmojis(bloque.meta.titulo), x + 50, y + 14, mitad - 60, {
    ...ROTULO,
    color: COLOR.oscuro,
  });
  lienzo.escribir(bloque.meta.texto, x + 50, y + 30, mitad - 60, metaTexto);

  cursor.y += alto;
}

function dibujarNota(lienzo: Lienzo, texto: string, cursor: Cursor): void {
  const alto =
    lienzo.renglones(texto, ANCHO - 24, TEXTO_CHICO).length * lienzo.altoDeRenglon(TEXTO_CHICO) +
    16;

  cursor.asegurar(alto);
  lienzo.pdf.rect(MARGEN, cursor.y, ANCHO, alto).fill(COLOR.panel);
  lienzo.escribir(texto, MARGEN + 12, cursor.y + 8, ANCHO - 24, TEXTO_CHICO);
  cursor.y += alto;
}

/** Recuadro compacto de hasta 3 líneas con el resumen del Coach IA al cierre de la ficha. */
function dibujarCoachIa(
  lienzo: Lienzo,
  bloque: Extract<BloquePdf, { tipo: 'coachIa' }>,
  cursor: Cursor,
): void {
  const anchoTexto = ANCHO - 28;
  const estiloCuerpo: EstiloTexto = { tamano: 9.5, color: COLOR.texto };
  const todos = lienzo.renglones(bloque.texto, anchoTexto, estiloCuerpo);
  const renglones = todos.slice(0, 3);

  if (todos.length > 3 && renglones.length === 3) {
    renglones[2] = truncarConElipsis(lienzo, renglones[2], anchoTexto, estiloCuerpo);
  }

  const altoRenglon = lienzo.altoDeRenglon(estiloCuerpo);
  const alto = 22 + renglones.length * altoRenglon + 12;

  cursor.asegurar(alto);

  const y = cursor.y;

  lienzo.pdf.rect(MARGEN, y, ANCHO, alto).fill(COLOR.panel);
  lienzo.pdf.rect(MARGEN, y, 3, alto).fill(COLOR.oro);
  lienzo.escribir(bloque.titulo ?? 'COACH IA', MARGEN + 14, y + 8, anchoTexto, {
    ...ROTULO,
    color: COLOR.oro,
  });
  renglones.forEach((linea, i) => {
    lienzo.escribir(linea, MARGEN + 14, y + 22 + i * altoRenglon, anchoTexto, estiloCuerpo);
  });
  cursor.y += alto;
}

function truncarConElipsis(
  lienzo: Lienzo,
  linea: string,
  ancho: number,
  estilo: EstiloTexto,
): string {
  const limpio = linea.replace(/[.,;:\s]+$/, '');

  if (lienzo.medir(`${limpio}…`, estilo) <= ancho) return `${limpio}…`;

  const palabras = limpio.split(' ');

  while (palabras.length > 1) {
    palabras.pop();
    const candidato = `${palabras.join(' ').replace(/[.,;:\s]+$/, '')}…`;

    if (lienzo.medir(candidato, estilo) <= ancho) return candidato;
  }

  let chars = limpio;

  while (chars.length > 1 && lienzo.medir(`${chars}…`, estilo) > ancho) {
    chars = chars.slice(0, -1);
  }

  return `${chars}…`;
}

export function formatearFechaEncabezado(fecha: Date): string {
  const [anio, mes, dia] = hoyLocal(fecha).split('-');

  return `${dia}/${mes}/${anio}`;
}

/** El título y el bloque van juntos: nunca queda un título solo al pie. */
function conTitulo(
  lienzo: Lienzo,
  titulo: string | undefined,
  alto: number,
  cursor: Cursor,
  dibujar: () => void,
): void {
  cursor.asegurar(alto + (titulo ? ALTO_TITULO : 0));

  if (titulo) dibujarTituloSeccion(lienzo, titulo, cursor);

  dibujar();
}

function dibujarSeccion(
  lienzo: Lienzo,
  seccion: { titulo?: string; lineas: string[] },
  cursor: Cursor,
): void {
  cursor.asegurar(ALTO_TITULO + lienzo.altoDeRenglon(LINEA) * Math.min(2, seccion.lineas.length));

  if (seccion.titulo) dibujarTituloSeccion(lienzo, seccion.titulo, cursor);

  for (const linea of seccion.lineas) {
    cursor.asegurar(lienzo.altoDeRenglon(LINEA));
    cursor.y += lienzo.escribir(linea, MARGEN, cursor.y, ANCHO, LINEA);
  }
}

/** Secciones de a dos, con el título a la izquierda (sin líneas). */
function dibujarGrilla(
  lienzo: Lienzo,
  secciones: { titulo?: string; lineas: string[] }[],
  cursor: Cursor,
): void {
  const mitad = (ANCHO - 24) / 2;
  const tituloChico: EstiloTexto = { tamano: 15, display: true, color: COLOR.oro, espaciado: 1.5 };
  const altoDe = (s: { titulo?: string; lineas: string[] }) =>
    (s.titulo ? 20 : 0) +
    s.lineas.reduce(
      (suma, l) => suma + lienzo.renglones(l, mitad, LINEA).length * lienzo.altoDeRenglon(LINEA),
      0,
    );

  for (let i = 0; i < secciones.length; i += 2) {
    const par = secciones.slice(i, i + 2);

    cursor.asegurar(Math.max(...par.map(altoDe)));

    const inicio = cursor.y;
    let fin = inicio;

    par.forEach((seccion, j) => {
      const x = MARGEN + j * (mitad + 24);
      let y = inicio;

      if (seccion.titulo) {
        lienzo.escribir(sinEmojis(seccion.titulo), x, y, mitad, tituloChico);
        lienzo.pdf
          .moveTo(x, y + 16)
          .lineTo(x + mitad, y + 16)
          .lineWidth(1)
          .strokeColor(COLOR.linea)
          .stroke();
        y += 22;
      }

      for (const linea of seccion.lineas) y += lienzo.escribir(linea, x, y, mitad, LINEA);

      fin = Math.max(fin, y);
    });

    cursor.y = fin + 12;
  }
}

function dibujarTabla(
  lienzo: Lienzo,
  tabla: { titulo?: string; columnas: ColumnaPdf[]; filas: string[][] },
  cursor: Cursor,
): void {
  const pdf = lienzo.pdf;
  const total = tabla.columnas.reduce((suma, c) => suma + (c.ancho ?? 1), 0);
  const anchos = tabla.columnas.map((c) => ((c.ancho ?? 1) / total) * ANCHO);
  const alto = 21;
  const relleno = 6;

  cursor.asegurar((tabla.titulo ? ALTO_TITULO : 0) + alto * 3);

  if (tabla.titulo) dibujarTituloSeccion(lienzo, tabla.titulo, cursor);

  const alinear = (i: number): EstiloTexto['alinear'] =>
    tabla.columnas[i]?.alinear ?? (i === 0 ? 'left' : 'center');

  const cabecera = () => {
    let x = MARGEN;

    tabla.columnas.forEach((columna, i) => {
      lienzo.escribir(columna.titulo, x + relleno, cursor.y + 5, anchos[i] - relleno * 2, {
        ...ROTULO,
        tamano: 7,
        alinear: alinear(i),
      });
      x += anchos[i];
    });
    pdf
      .moveTo(MARGEN, cursor.y + alto - 3)
      .lineTo(MARGEN + ANCHO, cursor.y + alto - 3)
      .lineWidth(1)
      .strokeColor(COLOR.linea)
      .stroke();
    cursor.y += alto;
  };

  cabecera();

  tabla.filas.forEach((celdas, n) => {
    if (cursor.y + alto > LIMITE) {
      cursor.asegurar(alto * 2);
      cabecera();
    }

    const y = cursor.y;

    if (n % 2 === 0) pdf.rect(MARGEN, y, ANCHO, alto).fill(COLOR.panel);

    let x = MARGEN;

    celdas.forEach((celda, i) => {
      const columna = tabla.columnas[i];
      const ancho = anchos[i] - relleno * 2;

      if (columna?.barra !== undefined) {
        const valor = Number.parseFloat(celda);
        const largo = ancho - 34;

        pdf.rect(x + relleno, y + 8, largo, 6).fill(COLOR.pista);

        if (Number.isFinite(valor) && valor > 0) {
          pdf
            .rect(x + relleno, y + 8, largo * Math.min(1, valor / columna.barra), 6)
            .fill(COLOR.oro);
        }

        lienzo.escribir(celda, x + relleno + largo + 4, y + 4, 30, {
          tamano: 16,
          display: true,
          alinear: 'right',
        });
      } else {
        const color = !columna?.cambio
          ? undefined
          : celda.startsWith('+')
            ? COLOR.oro
            : celda.startsWith('−') || celda.startsWith('-')
              ? '#f2c200'
              : COLOR.apagado;

        lienzo.escribir(celda, x + relleno, y + 5, ancho, {
          tamano: 9,
          negrita:
            columna?.cambio || i === 1 || (i === 0 && alinear(0) === 'left' && anchos[0] > 60),
          alinear: alinear(i),
          color,
        });
      }

      x += anchos[i];
    });

    cursor.y += alto;
  });
}

const RADIO_ANILLO = 34;
const ALTO_ANILLO = RADIO_ANILLO * 2 + 34;

/** Un anillo: la pista entera y el arco pintado desde las 12, en sentido horario. */
function dibujarAnillo(
  lienzo: Lienzo,
  anillo: AnilloPdf,
  cx: number,
  cy: number,
  color: string,
  radio = RADIO_ANILLO,
): void {
  const pdf = lienzo.pdf;
  const grosor = radio * 0.24;
  const fraccion = Math.max(0, Math.min(1, anillo.fraccion));

  pdf.circle(cx, cy, radio).lineWidth(grosor).strokeColor(COLOR.pista).stroke();

  if (fraccion >= 0.999) {
    pdf.circle(cx, cy, radio).lineWidth(grosor).strokeColor(color).stroke();
  } else if (fraccion > 0) {
    const angulo = -Math.PI / 2 + fraccion * Math.PI * 2;
    const x2 = cx + radio * Math.cos(angulo);
    const y2 = cy + radio * Math.sin(angulo);

    pdf
      .path(`M ${cx} ${cy - radio} A ${radio} ${radio} 0 ${fraccion > 0.5 ? 1 : 0} 1 ${x2} ${y2}`)
      .lineWidth(grosor)
      .lineCap('butt')
      .strokeColor(color)
      .stroke();
  }

  const valor = lienzo.ajustar(
    anillo.valor,
    radio * 1.5,
    { tamano: radio * 0.95, display: true, alinear: 'center' },
    10,
  );

  lienzo.escribir(anillo.valor, cx - radio, cy - valor.tamano * 0.46, radio * 2, valor);
}

function dibujarAnillos(lienzo: Lienzo, anillos: AnilloPdf[], cursor: Cursor): void {
  const columna = ANCHO / Math.max(anillos.length, 1);

  anillos.forEach((anillo, i) => {
    const cx = MARGEN + columna * i + columna / 2;
    const cy = cursor.y + RADIO_ANILLO + 4;

    dibujarAnillo(lienzo, anillo, cx, cy, i % 2 === 0 ? COLOR.oro : COLOR.texto);
    lienzo.escribir(anillo.rotulo, cx - columna / 2, cy + RADIO_ANILLO + 10, columna, {
      ...ROTULO,
      alinear: 'center',
    });

    if (anillo.detalle) {
      lienzo.escribir(anillo.detalle, cx - columna / 2, cy + RADIO_ANILLO + 22, columna, {
        tamano: 8,
        color: COLOR.apagado,
        alinear: 'center',
      });
    }
  });

  cursor.y += ALTO_ANILLO + (anillos.some((a) => a.detalle) ? 10 : 0);
}

/** Anillo, barras comparadas y cifras, en tres columnas. */
function dibujarTablero(
  lienzo: Lienzo,
  tablero: Extract<BloquePdf, { tipo: 'tablero' }>,
  cursor: Cursor,
): void {
  const alto = 84;
  const tercio = ANCHO / 3;
  const pdf = lienzo.pdf;

  cursor.asegurar(alto);

  const y = cursor.y;

  if (tablero.anillo) {
    const radio = 36;

    dibujarAnillo(lienzo, tablero.anillo, MARGEN + radio + 4, y + alto / 2, COLOR.oro, radio);
    lienzo.escribir(
      tablero.anillo.rotulo,
      MARGEN + radio * 2 + 16,
      y + alto / 2 - 4,
      tercio - radio * 2 - 16,
      ROTULO,
    );
  }

  if (tablero.barras) {
    const x = MARGEN + tercio + 6;
    const ancho = tercio - 12;
    const maximo = Math.max(...tablero.barras.items.map((b) => b.valor), 1);
    let fila = y + 14;

    for (const barra of tablero.barras.items) {
      const color = barra.resaltado ? COLOR.oro : COLOR.gris;

      lienzo.escribir(String(barra.valor), x, fila - 3, 30, {
        tamano: 22,
        display: true,
        color: barra.resaltado ? COLOR.oro : COLOR.texto,
        alinear: 'right',
      });
      barraDiagonal(pdf, x + 36, fila, (ancho - 36) * (barra.valor / maximo), 14, color);
      fila += 24;
    }

    lienzo.escribir(tablero.barras.leyenda, x, fila, ancho, ROTULO);
  }

  if (tablero.cifras?.length) {
    const x = MARGEN + tercio * 2;
    const columna = tercio / tablero.cifras.length;

    tablero.cifras.forEach((cifra, i) => {
      lienzo.escribir(cifra.valor, x + columna * i, y + 14, columna, {
        tamano: 40,
        display: true,
        color: i === 0 ? COLOR.oro : COLOR.texto,
        alinear: 'center',
      });
      lienzo.escribir(cifra.rotulo, x + columna * i, y + 56, columna, {
        ...ROTULO,
        alinear: 'center',
      });
    });
  }

  cursor.y += alto;
}

/** Una barra con el extremo cortado en diagonal. */
function barraDiagonal(
  pdf: PDFKit.PDFDocument,
  x: number,
  y: number,
  largo: number,
  alto: number,
  color: string,
): void {
  if (largo <= 0) return;

  const corte = Math.min(alto * 0.6, largo);

  pdf.polygon([x, y], [x + largo, y], [x + largo - corte, y + alto], [x, y + alto]).fill(color);
}

function dibujarLideres(
  lienzo: Lienzo,
  lideres: Extract<BloquePdf, { tipo: 'lideres' }>['items'],
  cursor: Cursor,
): void {
  const columna = ANCHO / Math.max(lideres.length, 4);
  const inicio = MARGEN + (ANCHO - columna * lideres.length) / 2;
  const radio = 34;

  lideres.forEach((lider, i) => {
    const x = inicio + columna * i;
    const cx = x + columna / 2;
    const cy = cursor.y + 16 + radio;

    lienzo.escribir(lider.categoria, x, cursor.y, columna, { ...ROTULO, alinear: 'center' });
    lienzo.pdf.circle(cx, cy, radio).fill(COLOR.texto);

    const nombre = lienzo.ajustar(
      lider.nombre,
      radio * 1.6,
      {
        tamano: 8,
        negrita: true,
        mayusculas: true,
        color: COLOR.oscuro,
        alinear: 'center',
        espaciado: 0.4,
      },
      5.5,
    );

    if (lider.dorsal !== null) {
      lienzo.escribir(lider.nombre, cx - radio, cy - 20, radio * 2, nombre);
      lienzo.escribir(String(lider.dorsal), cx - radio, cy - 6, radio * 2, {
        tamano: 34,
        display: true,
        color: COLOR.oscuro,
        alinear: 'center',
      });
    } else {
      lienzo.escribir(lider.nombre, cx - radio, cy - 8, radio * 2, {
        ...lienzo.ajustar(lider.nombre, radio * 1.7, { tamano: 18, display: true }, 9),
        color: COLOR.oscuro,
        alinear: 'center',
      });
    }

    lienzo.escribir(lider.valor, x, cy + radio + 6, columna, {
      tamano: 30,
      display: true,
      color: COLOR.oro,
      alinear: 'center',
    });
  });

  cursor.y += 16 + radio * 2 + 6 + 30;
}

function dibujarFigura(
  lienzo: Lienzo,
  figura: Extract<BloquePdf, { tipo: 'figura' }>,
  cursor: Cursor,
): void {
  const y = cursor.y;
  const anchoDatos = figura.datos.length ? 128 : 0;
  const anchoNota = 130;
  const anchoNombre = ANCHO - anchoDatos - anchoNota - 16;
  const nombre = `${figura.nombre}${figura.dorsal !== null ? ` #${figura.dorsal}` : ''}`;
  const estiloNombre = lienzo.ajustar(
    nombre,
    anchoNombre,
    { tamano: 48, display: true, color: COLOR.texto },
    20,
  );

  if (figura.etiqueta) {
    lienzo.escribir(figura.etiqueta, MARGEN, y + 4, anchoNombre, {
      tamano: 14,
      display: true,
      color: COLOR.apagado,
      espaciado: 2,
    });
  }

  const yNombre = y + 22 + (48 - estiloNombre.tamano) * 0.6;

  lienzo.escribir(figura.nombre, MARGEN, yNombre, anchoNombre, estiloNombre);

  if (figura.dorsal !== null) {
    lienzo.escribir(
      `#${figura.dorsal}`,
      MARGEN + lienzo.medir(`${figura.nombre} `, estiloNombre),
      yNombre,
      anchoNombre,
      { ...estiloNombre, color: COLOR.oro },
    );
  }

  const xNota = MARGEN + anchoNombre + 8;
  const corchete: EstiloTexto = { tamano: 62, display: true, color: COLOR.linea };

  lienzo.escribir('[', xNota, y + 4, 20, corchete);
  lienzo.escribir(']', xNota + anchoNota - 16, y + 4, 20, corchete);
  lienzo.escribir(figura.nota, xNota + 10, y + 6, anchoNota - 20, {
    tamano: 54,
    display: true,
    color: COLOR.oro,
    alinear: 'center',
  });
  lienzo.escribir(figura.rotuloNota ?? 'NOTA', xNota + 10, y + 58, anchoNota - 20, {
    ...ROTULO,
    alinear: 'center',
  });

  const xDatos = MARGEN + ANCHO - anchoDatos;
  let fila = y + 6;

  figura.datos.forEach((dato, i) => {
    lienzo.escribir(dato.rotulo, xDatos, fila + 6, anchoDatos - 40, ROTULO);
    lienzo.escribir(dato.valor, xDatos, fila, anchoDatos, {
      tamano: 20,
      display: true,
      alinear: 'right',
    });

    if (i < figura.datos.length - 1) {
      lienzo.pdf
        .moveTo(xDatos, fila + 21)
        .lineTo(xDatos + anchoDatos, fila + 21)
        .lineWidth(0.75)
        .strokeColor(COLOR.linea)
        .stroke();
    }

    fila += 24;
  });

  cursor.y += 74;
}

function altoDeBarras(grupos: GrupoBarrasPdf[]): number {
  const filas = Math.max(...grupos.map((g) => g.items.length), 0);
  const conTitulo = grupos.some((g) => g.titulo);

  return (conTitulo ? 24 : 0) + filas * 22;
}

function dibujarBarras(lienzo: Lienzo, grupos: GrupoBarrasPdf[], cursor: Cursor): void {
  const columnas = Math.min(grupos.length, 2);
  const ancho = (ANCHO - (columnas - 1) * 24) / columnas;
  const conTitulo = grupos.some((g) => g.titulo);

  grupos.slice(0, 2).forEach((grupo, i) => {
    const x = MARGEN + i * (ancho + 24);
    let y = cursor.y;
    const maximo = Math.max(...grupo.items.map((item) => item.valor), 1);
    const color = i === 0 ? COLOR.oro : COLOR.texto;

    if (grupo.titulo) {
      const estilo: EstiloTexto = { tamano: 15, display: true, color: COLOR.oro, espaciado: 2 };
      const largo = lienzo.medir(grupo.titulo, estilo);

      lienzo.escribir(grupo.titulo, x, y, ancho, { ...estilo, alinear: 'center' });
      lienzo.pdf.lineWidth(1.2).strokeColor(COLOR.linea);
      lienzo.pdf
        .moveTo(x, y + 7)
        .lineTo(x + (ancho - largo) / 2 - 8, y + 7)
        .stroke();
      lienzo.pdf
        .moveTo(x + (ancho + largo) / 2 + 8, y + 7)
        .lineTo(x + ancho, y + 7)
        .stroke();
    }

    if (conTitulo) y += 24;

    for (const item of grupo.items) {
      const etiqueta = 92;
      const largo = ancho - etiqueta - 36;

      lienzo.escribir(item.rotulo, x, y + 3, etiqueta - 4, ROTULO);
      lienzo.pdf.rect(x + etiqueta, y + 1, largo, 12).fill(COLOR.pistaBarra);
      barraDiagonal(lienzo.pdf, x + etiqueta, y + 1, largo * (item.valor / maximo), 12, color);
      lienzo.escribir(String(item.valor), x + etiqueta + largo, y - 1, 34, {
        tamano: 20,
        display: true,
        alinear: 'right',
      });
      y += 22;
    }
  });

  cursor.y += altoDeBarras(grupos.slice(0, 2));
}

function dibujarTarjetas(
  lienzo: Lienzo,
  tarjetas: Extract<BloquePdf, { tipo: 'tarjetas' }>['items'],
  cursor: Cursor,
): void {
  const pdf = lienzo.pdf;
  const columna = Math.min(ANCHO / Math.max(tarjetas.length, 1), 170);
  const inicio = MARGEN + (ANCHO - columna * tarjetas.length) / 2;
  const y = cursor.y;

  tarjetas.forEach((tarjeta, i) => {
    const x = inicio + columna * i + 14;
    const cx = x + 10;
    const cy = y + 18;

    if (tarjeta.tipo === 'autogol') {
      pdf.circle(cx, cy, 11).lineWidth(2.2).strokeColor(COLOR.gris).stroke();
    } else {
      pdf.save();
      pdf.rotate(i % 2 === 0 ? -8 : 6, { origin: [cx, cy] });
      pdf
        .roundedRect(cx - 10, cy - 14, 20, 28, 3)
        .fill(tarjeta.tipo === 'amarilla' ? '#f2c200' : '#e0453a');
      pdf.restore();
    }

    lienzo.escribir(tarjeta.valor, x + 30, y + 2, columna - 44, {
      tamano: 28,
      display: true,
    });
    lienzo.escribir(tarjeta.rotulo, x + 30, y + 28, columna - 44, ROTULO);
  });

  cursor.y += 44;
}

function dibujarLineaDeTiempo(
  lienzo: Lienzo,
  linea: Extract<BloquePdf, { tipo: 'lineaDeTiempo' }>,
  cursor: Cursor,
): void {
  const pdf = lienzo.pdf;
  const eje = cursor.y + 28;
  const posicion = (minuto: number) =>
    MARGEN + (Math.max(0, Math.min(minuto, linea.duracion)) / linea.duracion) * ANCHO;

  pdf
    .moveTo(MARGEN, eje)
    .lineTo(MARGEN + ANCHO, eje)
    .lineWidth(1.5)
    .strokeColor(COLOR.linea)
    .stroke();

  for (const corte of linea.cortes) {
    pdf
      .moveTo(posicion(corte), eje - 7)
      .lineTo(posicion(corte), eje + 7)
      .lineWidth(1.5)
      .strokeColor(COLOR.gris)
      .stroke();
  }

  const estilo: EstiloTexto = { tamano: 8.5, negrita: true };

  linea.goles.forEach((gol, i) => {
    const x = posicion(gol.minuto);
    const texto = `${gol.minuto}' ${gol.texto}`;
    const ancho = lienzo.medir(texto, estilo) + 2;
    const izquierda = Math.max(MARGEN, Math.min(x - ancho / 2, MARGEN + ANCHO - ancho));

    pdf.circle(x, eje, 5).fill(gol.propio ? COLOR.oro : COLOR.texto);
    lienzo.escribir(texto, izquierda, i % 2 === 0 ? eje - 22 : eje + 9, ancho, estilo);
  });

  const abajo = eje + 26;

  lienzo.escribir("0'", MARGEN, abajo, 40, ROTULO);
  lienzo.escribir(`${linea.duracion}'`, MARGEN + ANCHO - 40, abajo, 40, {
    ...ROTULO,
    alinear: 'right',
  });

  cursor.y += 68;
}
