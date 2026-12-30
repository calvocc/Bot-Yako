import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import type { NotaJugador } from '../eventos/puntaje';
import { ETIQUETA_POSICION, type Posicion } from '../jugadores/posicion';
import { aTitleCase } from '../estadisticas/pdf';
import {
  LOGO_ACENTOS,
  LOGO_ALTO,
  LOGO_BLANCO,
  LOGO_NOMBRE,
  LOGO_ORO,
  LOGO_PANELES,
} from '../marca/logo';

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
  /** Con jugadas de un solo niño no hubo con quién comparar: «Su partido». */
  titulo?: string;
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
 * Así la imagen usa las fuentes empaquetadas en `assets/fonts/`, sin depender
 * de las del sistema operativo (funciona igual en macOS y en `node:22-alpine`).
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
    ['Montserrat-SemiBold.woff', 'Montserrat-SemiBold.ttf'],
    ['Montserrat-Bold.woff', 'Montserrat-Bold.ttf'],
    ['Montserrat-ExtraBold.woff', 'Montserrat-ExtraBold.ttf'],
    // Para las letras que Montserrat no trae.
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
    .map((j) => ({ rotulo: j.nombre, valor: String(j.valor) }));

  if (positivas.length < 4 && mvp.minutos > 0) {
    positivas.push({ rotulo: 'Minutos', valor: `${mvp.minutos}'` });
  }

  const respaldo: EstadisticaCartaMvp[] =
    mvp.posicion === 'arquero'
      ? [
          { rotulo: 'Atajadas', valor: String(mvp.atajadas) },
          { rotulo: 'Salidas', valor: String(mvp.salidasCentro) },
          { rotulo: 'Recuperaciones', valor: String(mvp.recuperaciones) },
          { rotulo: 'Pases', valor: String(mvp.pases) },
        ]
      : [
          { rotulo: 'Goles', valor: String(mvp.goles) },
          { rotulo: 'Asistencias', valor: String(mvp.asistencias) },
          { rotulo: 'Recuperaciones', valor: String(mvp.recuperaciones) },
          { rotulo: 'Bloqueos', valor: String(mvp.bloqueos) },
        ];

  for (const item of respaldo) {
    if (positivas.length >= 4) break;
    // Lo que sí hizo ya está arriba, a veces en singular: aquí solo entran los ceros.
    if (item.valor === '0') positivas.push(item);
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

/** Parte el texto por palabras en uno o dos renglones de hasta `maximo` letras. */
function enDosRenglones(texto: string, maximo: number): string[] {
  const renglones: string[] = [];

  for (const palabra of texto.split(/\s+/).filter(Boolean)) {
    const ultimo = renglones.at(-1);

    if (ultimo !== undefined && ultimo.length + 1 + palabra.length <= maximo) {
      renglones[renglones.length - 1] = `${ultimo} ${palabra}`;
    } else {
      renglones.push(palabra);
    }
  }

  if (renglones.length <= 2) return renglones.map((r) => recortarTexto(r, maximo));

  return [recortarTexto(renglones[0], maximo), recortarTexto(`${renglones[1]}…`, maximo)];
}

/** Estos archivos de Montserrat se llaman por dentro «Montserrat Thin», en todos los pesos. */
const LETRA = 'Montserrat Thin, Noto Sans';

interface EstiloSvg {
  tamano: number;
  peso?: 600 | 700 | 800;
  color?: string;
  centrado?: boolean;
}

function textoSvg(x: number, y: number, texto: string, estilo: EstiloSvg): string {
  const { tamano, peso = 700, color = '#f4f2fa', centrado = false } = estilo;

  return `<text x="${x}" y="${y}" text-anchor="${centrado ? 'middle' : 'start'}" font-family="${LETRA}" font-size="${tamano}" font-weight="${peso}" fill="${color}">${escaparXml(texto)}</text>`;
}

/** Construye el SVG de 1080×1350 con el logo y los colores del panel. */
export function armarSvgCartaMvp(datos: DatosCartaMvp): string {
  const { mvp, marcadorPropio, marcadorRival } = datos;
  const APAGADO = '#c9c6e4';
  const OSCURO = '#121540';
  const nombre = recortarTexto(aTitleCase(mvp.nombre), 40);
  const posicion = mvp.posicion ? ETIQUETA_POSICION[mvp.posicion] : '';
  const dorsal = mvp.dorsal !== null ? `#${mvp.dorsal}` : '';
  const subtitulo = [
    datos.competenciaNombre
      ? recortarTexto(aTitleCase(datos.competenciaNombre), 28).replace(' …', '…')
      : null,
    formatearFecha(datos.fecha),
  ]
    .filter(Boolean)
    .join(' · ');
  const marcador = `${marcadorPropio} – ${marcadorRival}`;
  const contorno = 'M 140 60 L 940 60 L 1004 124 L 1004 1148 L 540 1286 L 76 1148 L 76 124 Z';

  const rayas = Array.from({ length: 58 }, (_, i) => -660 + i * 30)
    .map((x) => `M ${x} 1350 L ${x + 680} 0`)
    .join(' ');

  const insignia =
    dorsal || posicion
      ? [
          `<circle cx="814" cy="368" r="126" fill="#17163a" stroke="${LOGO_ORO}" stroke-width="6" />`,
          dorsal
            ? textoSvg(814, posicion ? 378 : 402, dorsal, {
                tamano: dorsal.length > 3 ? 76 : 96,
                peso: 800,
                centrado: true,
              })
            : '',
          posicion
            ? textoSvg(814, dorsal ? 422 : 380, posicion, {
                tamano: posicion.length > 9 ? 25 : dorsal ? 32 : 42,
                color: LOGO_ORO,
                centrado: true,
              })
            : '',
        ].join('\n  ')
      : '';

  const equipo = (texto: string, x: number, color: string) => {
    const renglones = enDosRenglones(texto, 15);
    const tamano = renglones.some((r) => r.length > 13) ? 28 : 32;

    return renglones
      .map((r, i) =>
        textoSvg(x, renglones.length === 1 ? 738 : 717 + i * 38, r, {
          tamano,
          color,
          centrado: true,
        }),
      )
      .join('\n  ');
  };

  const bloquesStats = estadisticasDestacadasMvp(mvp)
    .map((stat, i) => {
      const x = 136 + (i % 2) * 416;
      const y = 812 + Math.floor(i / 2) * 162;

      return [
        `<rect x="${x}" y="${y}" width="392" height="144" rx="16" fill="#232150" stroke="#4a477c" stroke-width="2" />`,
        textoSvg(x + 30, y + 80, stat.valor, { tamano: 72, peso: 800, color: LOGO_ORO }),
        textoSvg(x + 30, y + 122, stat.rotulo, { tamano: 32, peso: 600 }),
      ].join('\n  ');
    })
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${ANCHO_CARTA_MVP}" height="${ALTO_CARTA_MVP}" viewBox="0 0 ${ANCHO_CARTA_MVP} ${ALTO_CARTA_MVP}">
  <defs>
    <linearGradient id="fondo" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2b2860" />
      <stop offset="0.5" stop-color="#1b1a40" />
      <stop offset="1" stop-color="#131230" />
    </linearGradient>
    <linearGradient id="borde" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f6cf6e" />
      <stop offset="0.5" stop-color="#d79a1e" />
      <stop offset="1" stop-color="#f6cf6e" />
    </linearGradient>
    <radialGradient id="luz" cx="0.28" cy="0.25" r="0.55">
      <stop offset="0" stop-color="${LOGO_ORO}" stop-opacity="0.2" />
      <stop offset="1" stop-color="${LOGO_ORO}" stop-opacity="0" />
    </radialGradient>
  </defs>

  <rect width="${ANCHO_CARTA_MVP}" height="${ALTO_CARTA_MVP}" fill="#0e0d22" />
  <path d="${rayas}" stroke="#1d1b40" stroke-width="4" />
  <path d="${contorno}" fill="url(#fondo)" />
  <path d="${contorno}" fill="url(#luz)" stroke="url(#borde)" stroke-width="7" />

  <!-- Título y logo -->
  <rect x="136" y="106" width="396" height="62" rx="8" fill="${LOGO_ORO}" />
  ${textoSvg(334, 148, datos.titulo ?? 'Figura del partido', { tamano: 34, peso: 800, color: OSCURO, centrado: true })}
  <g transform="translate(740 107) scale(${60 / LOGO_ALTO})">
    <g transform="translate(100 100)">
      <path fill="${LOGO_ORO}" d="${LOGO_PANELES}" />
      <path fill="${LOGO_BLANCO}" d="${LOGO_ACENTOS}" />
    </g>
    <path fill="${LOGO_BLANCO}" d="${LOGO_NOMBRE}" />
  </g>
  ${textoSvg(136, 226, subtitulo, { tamano: 32, peso: 600, color: APAGADO })}

  <!-- Nota, dorsal y posición -->
  ${textoSvg(128, 424, formatearNota(mvp.nota), { tamano: 200, peso: 800, color: LOGO_ORO })}
  ${textoSvg(136, 502, 'Nota del partido', { tamano: 34, peso: 600, color: APAGADO })}
  ${insignia}

  <!-- Nombre -->
  <rect x="136" y="536" width="808" height="2" fill="#4a477c" />
  <rect x="136" y="533" width="180" height="8" rx="4" fill="${LOGO_ORO}" />
  ${textoSvg(540, 628, nombre, { tamano: Math.min(78, Math.floor(808 / (nombre.length * 0.66))), peso: 800, centrado: true })}

  <!-- Marcador -->
  <rect x="136" y="668" width="808" height="116" rx="18" fill="#131230" stroke="#4a477c" stroke-width="2" />
  <rect x="444" y="686" width="192" height="80" rx="14" fill="${LOGO_ORO}" />
  ${textoSvg(540, 745, marcador, { tamano: marcador.length < 6 ? 58 : 46, peso: 800, color: OSCURO, centrado: true })}
  ${equipo(datos.equipoNombre, 290, '#f4f2fa')}
  ${equipo(datos.rival, 790, APAGADO)}

  <!-- Lo más destacado -->
  ${bloquesStats}

  ${textoSvg(540, 1208, 'yako.futbol', { tamano: 32, color: APAGADO, centrado: true })}
</svg>`;
}

/** "9,4"; la nota máxima va sin decimales. */
function formatearNota(nota: number): string {
  return nota >= 10 ? '10' : nota.toFixed(1).replace('.', ',');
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
