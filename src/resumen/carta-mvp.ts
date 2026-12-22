import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import type { NotaJugador } from '../eventos/puntaje';
import type { Posicion } from '../jugadores/posicion';
import { aTitleCase } from '../estadisticas/pdf';

const CARPETA_FUENTES = join(__dirname, '..', '..', 'assets', 'fonts');

export const ANCHO_CARTA_MVP = 1080;
export const ALTO_CARTA_MVP = 1350;

export interface EstadisticaCartaMvp {
  rotulo: string;
  valor: string;
}

export interface DatosCartaMvp {
  mvp: NotaJugador;
  equipoNombre: string;
  rival: string;
  marcadorPropio: number;
  marcadorRival: number;
  /** `YYYY-MM-DD`, se formatea a `DD/MM/YYYY`. */
  fecha: string;
  competenciaNombre?: string | null;
}

export const SIGLA_POSICION: Record<Posicion, string> = {
  arquero: 'ARQ',
  defensa: 'DEF',
  mediocampista: 'MED',
  delantero: 'DEL',
};

let rutasFuentesTtfCache: string[] | null = null;

/**
 * Descomprime una fuente WOFF 1.0 a SFNT (TTF/OTF) en memoria para `resvg-js`.
 * Así la Carta MVP reutiliza exactamente las mismas fuentes empaquetadas en
 * `assets/fonts/` para los PDFs, sin duplicar binarios ni depender de fuentes
 * del sistema operativo (funciona igual en macOS y en `node:22-alpine`).
 */
export function woffATtf(woff: Buffer): Buffer {
  if (woff.length < 44 || woff.toString('ascii', 0, 4) !== 'wOFF') return woff;

  const flavor = woff.readUInt32BE(4);
  const numTables = woff.readUInt16BE(12);
  const totalSfntSize = woff.readUInt32BE(16);
  const out = Buffer.alloc(totalSfntSize);

  out.writeUInt32BE(flavor, 0);
  out.writeUInt16BE(numTables, 4);

  let searchRange = 1;
  let entrySelector = 0;

  while (searchRange * 2 <= numTables) {
    searchRange *= 2;
    entrySelector += 1;
  }

  out.writeUInt16BE(searchRange * 16, 6);
  out.writeUInt16BE(entrySelector, 8);
  out.writeUInt16BE(numTables * 16 - searchRange * 16, 10);

  let dataOffset = 12 + numTables * 16;

  for (let i = 0; i < numTables; i += 1) {
    const entryOff = 44 + i * 20;
    const tag = woff.subarray(entryOff, entryOff + 4);
    const offset = woff.readUInt32BE(entryOff + 4);
    const compLength = woff.readUInt32BE(entryOff + 8);
    const origLength = woff.readUInt32BE(entryOff + 12);
    const origChecksum = woff.readUInt32BE(entryOff + 16);
    const compressed = woff.subarray(offset, offset + compLength);
    const raw = compLength < origLength ? inflateSync(compressed) : compressed;
    const recOff = 12 + i * 16;

    tag.copy(out, recOff);
    out.writeUInt32BE(origChecksum, recOff + 4);
    out.writeUInt32BE(dataOffset, recOff + 8);
    out.writeUInt32BE(origLength, recOff + 12);
    raw.copy(out, dataOffset);
    dataOffset += (origLength + 3) & ~3;
  }

  return out;
}

function archivoNoVacio(ruta: string): boolean {
  try {
    return statSync(ruta).size > 0;
  } catch {
    return false;
  }
}

function cargarRutasFuentesTtf(): string[] {
  if (rutasFuentesTtfCache) return rutasFuentesTtfCache;

  const dir = join(tmpdir(), 'yako-fonts-ttf');

  mkdirSync(dir, { recursive: true });

  rutasFuentesTtfCache = [
    ['BebasNeue-Regular.woff', 'BebasNeue-Regular.ttf'],
    ['NotoSans-Regular.woff', 'NotoSans-Regular.ttf'],
    ['NotoSans-Bold.woff', 'NotoSans-Bold.ttf'],
  ].map(([origen, destino]) => {
    const rutaDestino = join(dir, destino);

    if (!archivoNoVacio(rutaDestino)) {
      const ttf = woffATtf(readFileSync(join(CARPETA_FUENTES, origen)));
      const rutaTemporal = `${rutaDestino}.${process.pid}.${Date.now()}.tmp`;

      writeFileSync(rutaTemporal, ttf);
      renameSync(rutaTemporal, rutaDestino);
    }

    return rutaDestino;
  });

  return rutasFuentesTtfCache;
}

/**
 * Las jugadas que se pueden destacar de un jugador. Pondera por impacto
 * deportivo para que goles, asistencias, penales atajados o atajadas clave
 * nunca queden ocultos detrás de conteos más numerosos (como pases).
 */
const JUGADAS_DESTACABLES = [
  { campo: 'goles', singular: 'Gol', plural: 'Goles', peso: 20 },
  { campo: 'asistencias', singular: 'Asistencia', plural: 'Asistencias', peso: 15 },
  { campo: 'penalesAtajados', singular: 'Pen. atajado', plural: 'Pen. atajados', peso: 22 },
  { campo: 'atajadas', singular: 'Atajada', plural: 'Atajadas', peso: 6 },
  { campo: 'bloqueos', singular: 'Bloqueo', plural: 'Bloqueos', peso: 4.5 },
  { campo: 'salidasCentro', singular: 'Salida', plural: 'Salidas', peso: 4.5 },
  { campo: 'recuperaciones', singular: 'Recuperación', plural: 'Recuperaciones', peso: 3.5 },
  { campo: 'tirosAlArco', singular: 'Tiro al arco', plural: 'Tiros al arco', peso: 2.5 },
  { campo: 'regates', singular: 'Regate', plural: 'Regates', peso: 2.2 },
  { campo: 'rechazos', singular: 'Rechazo', plural: 'Rechazos', peso: 2.0 },
  { campo: 'pases', singular: 'Pase', plural: 'Pases', peso: 0.9 },
  { campo: 'faltasRecibidas', singular: 'Falta recib.', plural: 'Faltas recib.', peso: 1.5 },
] as const;

export type CampoDestacable = (typeof JUGADAS_DESTACABLES)[number]['campo'];

export interface JugadaDestacada {
  campo: CampoDestacable;
  /** "Gol" o "Goles", según la cantidad. */
  nombre: string;
  valor: number;
}

/**
 * Lo que hizo, de lo más a lo menos destacado; lo que no hizo no viene. Sirve
 * para un partido y para la suma de la temporada. A igual impacto y cantidad
 * gana la que está antes en `JUGADAS_DESTACABLES`.
 */
export function jugadasDestacadas(
  conteos: Readonly<Record<CampoDestacable, number>>,
): JugadaDestacada[] {
  return JUGADAS_DESTACABLES.map((j) => ({ ...j, valor: conteos[j.campo] }))
    .filter((j) => j.valor > 0)
    .sort((a, b) => b.valor * b.peso - a.valor * a.peso || b.valor - a.valor)
    .map(({ campo, singular, plural, valor }) => ({
      campo,
      nombre: valor === 1 ? singular : plural,
      valor,
    }));
}

/**
 * Selecciona las 4 estadísticas más destacadas del partido para la grilla 2×2
 * de la Carta MVP (`jugadasDestacadas`) y completa con minutos y con las
 * propias de su posición si hizo menos de cuatro cosas.
 */
export function estadisticasDestacadasMvp(mvp: NotaJugador): EstadisticaCartaMvp[] {
  const positivas: EstadisticaCartaMvp[] = jugadasDestacadas(mvp)
    .slice(0, 4)
    .map((j) => ({ rotulo: j.nombre.toLocaleUpperCase('es'), valor: String(j.valor) }));

  if (positivas.length < 4 && mvp.minutos > 0) {
    positivas.push({ rotulo: 'MINUTOS', valor: `${mvp.minutos}'` });
  }

  const respaldo: EstadisticaCartaMvp[] =
    mvp.posicion === 'arquero'
      ? [
          { rotulo: 'ATAJADAS', valor: String(mvp.atajadas) },
          { rotulo: 'SALIDAS', valor: String(mvp.salidasCentro) },
          { rotulo: 'RECUPERACIONES', valor: String(mvp.recuperaciones) },
          { rotulo: 'PASES', valor: String(mvp.pases) },
        ]
      : [
          { rotulo: 'GOLES', valor: String(mvp.goles) },
          { rotulo: 'ASISTENCIAS', valor: String(mvp.asistencias) },
          { rotulo: 'RECUPERACIONES', valor: String(mvp.recuperaciones) },
          { rotulo: 'BLOQUEOS', valor: String(mvp.bloqueos) },
        ];

  for (const item of respaldo) {
    if (positivas.length >= 4) break;
    if (!positivas.some((p) => p.rotulo === item.rotulo)) {
      positivas.push(item);
    }
  }

  return positivas.slice(0, 4);
}

function escaparXml(texto: string): string {
  return texto
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function formatearFecha(fecha: string): string {
  const [anio, mes, dia] = fecha.split('-');

  return dia && mes && anio ? `${dia}/${mes}/${anio}` : fecha;
}

function recortarTexto(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo - 1)}…`;
}

/** Construye el SVG 1080×1350 estilo Ultimate Team con la paleta oscuro/verde neón de Yako. */
export function armarSvgCartaMvp(datos: DatosCartaMvp): string {
  const { mvp, equipoNombre, rival, marcadorPropio, marcadorRival } = datos;
  const nombre = aTitleCase(mvp.nombre);
  const nota = mvp.nota.toFixed(1);
  const siglaPosicion = mvp.posicion ? SIGLA_POSICION[mvp.posicion] : 'JUG';
  const dorsalTexto = mvp.dorsal !== null ? `#${mvp.dorsal}` : '★';
  const dorsalFondo = mvp.dorsal !== null ? String(mvp.dorsal) : '';
  const fechaTexto = formatearFecha(datos.fecha);
  const subtitulo = [
    datos.competenciaNombre ? aTitleCase(datos.competenciaNombre) : null,
    fechaTexto,
  ]
    .filter(Boolean)
    .join('  ·  ');
  const stats = estadisticasDestacadasMvp(mvp);
  const nombreTamano = nombre.length > 18 ? 64 : nombre.length > 13 ? 76 : 90;

  // Rayas diagonales sutiles de fondo estilo cancha de noche.
  const rayas: string[] = [];

  for (let x = -400; x < 1600; x += 28) {
    rayas.push(
      `<line x1="${x}" y1="1350" x2="${x + 680}" y2="0" stroke="#182720" stroke-width="4" opacity="0.55" />`,
    );
  }

  // Tarjetas de las 4 estadísticas más altas en grilla 2×2.
  const bloquesStats = stats
    .map((stat, i) => {
      const col = i % 2;
      const fila = Math.floor(i / 2);
      const x = 136 + col * 416;
      const y = 804 + fila * 164;

      return `
        <g>
          <rect x="${x}" y="${y}" width="392" height="142" rx="18" fill="#131f1a" stroke="#283d32" stroke-width="2" />
          <rect x="${x}" y="${y + 22}" width="6" height="98" rx="3" fill="#c6f24e" />
          <text x="${x + 36}" y="${y + 88}" font-family="Bebas Neue" font-size="80" fill="#c6f24e" letter-spacing="2">${escaparXml(stat.valor)}</text>
          <text x="${x + 36}" y="${y + 122}" font-family="Noto Sans" font-weight="700" font-size="21" fill="#9fb3a8" letter-spacing="2.8">${escaparXml(stat.rotulo)}</text>
        </g>`;
    })
    .join('\n');

  const equipoCorto = recortarTexto(equipoNombre.toLocaleUpperCase('es'), 18);
  const rivalCorto = recortarTexto(rival.toLocaleUpperCase('es'), 18);
  const largoMaxEquipo = Math.max(equipoCorto.length, rivalCorto.length);
  const tamanoEquipo = largoMaxEquipo > 15 ? 20 : largoMaxEquipo > 11 ? 23 : 26;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${ANCHO_CARTA_MVP}" height="${ALTO_CARTA_MVP}" viewBox="0 0 ${ANCHO_CARTA_MVP} ${ALTO_CARTA_MVP}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b120f" />
      <stop offset="55%" stop-color="#101b16" />
      <stop offset="100%" stop-color="#09100d" />
    </linearGradient>
    <linearGradient id="cardGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#16261f" />
      <stop offset="45%" stop-color="#0f1914" />
      <stop offset="100%" stop-color="#0c1410" />
    </linearGradient>
    <linearGradient id="neonBorder" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#c6f24e" />
      <stop offset="50%" stop-color="#87c934" />
      <stop offset="100%" stop-color="#c6f24e" />
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="28%" r="48%">
      <stop offset="0%" stop-color="#c6f24e" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#c6f24e" stop-opacity="0" />
    </radialGradient>
    <clipPath id="shieldClip">
      <path d="M 140 60 L 940 60 L 1004 124 L 1004 1148 L 540 1286 L 76 1148 L 76 124 Z" />
    </clipPath>
  </defs>

  <!-- Fondo general -->
  <rect width="${ANCHO_CARTA_MVP}" height="${ALTO_CARTA_MVP}" fill="url(#bg)" />
  ${rayas.join('\n  ')}

  <!-- Escudo exterior estilo Ultimate Team -->
  <path d="M 140 60 L 940 60 L 1004 124 L 1004 1148 L 540 1286 L 76 1148 L 76 124 Z"
        fill="url(#cardGrad)" stroke="url(#neonBorder)" stroke-width="6" />

  <!-- Resplandor neón y marco interno -->
  <g clip-path="url(#shieldClip)">
    <rect x="76" y="60" width="928" height="1226" fill="url(#glow)" />
    <path d="M 154 84 L 926 84 L 980 138 L 980 1132 L 540 1260 L 100 1132 L 100 138 Z"
          fill="none" stroke="#2c4438" stroke-width="2" />

    <!-- Dorsal gigante en marca de agua -->
    ${
      dorsalFondo
        ? `<text x="920" y="540" text-anchor="end" font-family="Bebas Neue" font-size="420" fill="#c6f24e" opacity="0.09">${escaparXml(dorsalFondo)}</text>`
        : ''
    }
  </g>

  <!-- Barra superior: YAKO + etiqueta MVP -->
  <rect x="136" y="114" width="268" height="46" rx="8" fill="#c6f24e" />
  <text x="270" y="147" text-anchor="middle" font-family="Bebas Neue" font-size="30" fill="#0d1411" letter-spacing="4">MVP DEL PARTIDO</text>
  <text x="944" y="148" text-anchor="end" font-family="Bebas Neue" font-size="36" fill="#c6f24e" letter-spacing="5">YAKO</text>

  <!-- Subtítulo torneo y fecha -->
  <text x="136" y="198" font-family="Noto Sans" font-weight="700" font-size="22" fill="#9fb3a8" letter-spacing="2.5">${escaparXml(subtitulo.toLocaleUpperCase('es'))}</text>

  <!-- Bloque izquierdo: NOTA gigante + posición -->
  <text x="136" y="420" font-family="Bebas Neue" font-size="236" fill="#c6f24e" letter-spacing="2">${escaparXml(nota)}</text>
  <rect x="136" y="440" width="112" height="46" rx="10" fill="#1a2c24" stroke="#c6f24e" stroke-width="2" />
  <text x="192" y="473" text-anchor="middle" font-family="Bebas Neue" font-size="32" fill="#f4f7f2" letter-spacing="3">${escaparXml(siglaPosicion)}</text>
  <text x="268" y="473" font-family="Noto Sans" font-weight="700" font-size="22" fill="#9fb3a8" letter-spacing="3">NOTA MVP</text>

  <!-- Insignia derecha: Dorsal -->
  <circle cx="812" cy="344" r="118" fill="#13211b" stroke="#c6f24e" stroke-width="5" />
  <circle cx="812" cy="344" r="102" fill="none" stroke="#2c4438" stroke-width="2" />
  <text x="812" y="384" text-anchor="middle" font-family="Bebas Neue" font-size="116" fill="#f4f7f2">${escaparXml(dorsalTexto)}</text>
  <text x="812" y="420" text-anchor="middle" font-family="Noto Sans" font-weight="700" font-size="18" fill="#c6f24e" letter-spacing="3">DORSAL</text>

  <!-- Divisor neón -->
  <line x1="136" y1="522" x2="944" y2="522" stroke="#2c4438" stroke-width="2" />
  <rect x="136" y="519" width="180" height="6" rx="3" fill="#c6f24e" />

  <!-- Nombre del jugador -->
  <text x="540" y="624" text-anchor="middle" font-family="Bebas Neue" font-size="${nombreTamano}" fill="#f4f7f2" letter-spacing="4">${escaparXml(nombre.toLocaleUpperCase('es'))}</text>

  <!-- Cápsula de marcador y rival -->
  <rect x="136" y="660" width="808" height="104" rx="20" fill="#111d18" stroke="#2b4236" stroke-width="2.5" />
  <text x="424" y="721" text-anchor="end" font-family="Noto Sans" font-weight="700" font-size="${tamanoEquipo}" fill="#f4f7f2">${escaparXml(equipoCorto)}</text>
  <rect x="448" y="680" width="184" height="64" rx="14" fill="#c6f24e" />
  <text x="540" y="731" text-anchor="middle" font-family="Bebas Neue" font-size="52" fill="#0d1411" letter-spacing="3">${marcadorPropio} - ${marcadorRival}</text>
  <text x="656" y="721" text-anchor="start" font-family="Noto Sans" font-weight="700" font-size="${tamanoEquipo}" fill="#9fb3a8">${escaparXml(rivalCorto)}</text>

  <!-- 4 estadísticas más altas del partido -->
  ${bloquesStats}

  <!-- Pie del escudo -->
  <text x="540" y="1212" text-anchor="middle" font-family="Noto Sans" font-weight="700" font-size="20" fill="#70877c" letter-spacing="6">GENERADO CON YAKO</text>
</svg>`;
}

/** Renderiza la Carta MVP en PNG (1080×1350 px). */
export function renderizarCartaMvp(datos: DatosCartaMvp): Buffer {
  const svg = armarSvgCartaMvp(datos);
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: ANCHO_CARTA_MVP },
    font: {
      fontFiles: cargarRutasFuentesTtf(),
      loadSystemFonts: false,
      defaultFontFamily: 'Noto Sans',
    },
  });

  return Buffer.from(resvg.render().asPng());
}

/** Nombre limpio de archivo PNG para enviar por Telegram/WhatsApp. */
export function nombreArchivoCartaMvp(nombreJugador: string): string {
  const limpio = aTitleCase(nombreJugador)
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  return `Yako - MVP - ${limpio || 'Partido'}.png`;
}
