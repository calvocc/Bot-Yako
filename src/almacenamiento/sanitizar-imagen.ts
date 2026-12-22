import { type FormatoImagenSoportado, validarImagenFoto } from './imagen';

export type ResultadoSanitizacionImagen =
  { ok: true; buffer: Buffer; formato: FormatoImagenSoportado } | { ok: false; motivo: string };

const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PREFIJO_EXIF = Buffer.from([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]); // "Exif\0\0"

const CHUNKS_PNG_PERMITIDOS = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
]);

const CHUNKS_WEBP_IMAGEN = new Set(['VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF']);

const TABLA_CRC32: Uint32Array = (() => {
  const tabla = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tabla[n] = c >>> 0;
  }
  return tabla;
})();

function crc32(datos: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < datos.length; i += 1) {
    c = TABLA_CRC32[(c ^ datos[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Extrae únicamente el tag TIFF `0x0112` (`Orientation`, valores 2..8) desde un
 * bloque TIFF crudo (o con prefijo `Exif\0\0`). Ignora todo lo demás (GPS,
 * cámara, software, fechas). Devuelve `null` si no existe o es 1 (normal).
 */
export function extraerOrientacionExif(bloque: Buffer): number | null {
  const tiff =
    bloque.length >= 6 && bloque.subarray(0, 6).equals(PREFIJO_EXIF) ? bloque.subarray(6) : bloque;
  if (tiff.length < 8) return null;

  const orden = tiff.subarray(0, 2).toString('ascii');
  let le: boolean;
  if (orden === 'II') le = true;
  else if (orden === 'MM') le = false;
  else return null;

  const leer16 = (off: number) => (le ? tiff.readUInt16LE(off) : tiff.readUInt16BE(off));
  const leer32 = (off: number) => (le ? tiff.readUInt32LE(off) : tiff.readUInt32BE(off));

  if (leer16(2) !== 42) return null;
  const ifdOffset = leer32(4);
  if (ifdOffset < 8 || ifdOffset + 2 > tiff.length) return null;

  const entradas = leer16(ifdOffset);
  const maxEntradas = Math.min(entradas, 256);
  for (let i = 0; i < maxEntradas; i += 1) {
    const base = ifdOffset + 2 + i * 12;
    if (base + 12 > tiff.length) break;
    const tag = leer16(base);
    if (tag !== 0x0112) continue;

    const tipo = leer16(base + 2);
    const count = leer32(base + 4);
    if (tipo === 3 && count === 1) {
      const valor = leer16(base + 8);
      return valor >= 2 && valor <= 8 ? valor : null;
    }
    return null;
  }

  return null;
}

/**
 * Construye un bloque TIFF mínimo de 26 bytes que contiene exclusivamente el
 * tag `Orientation` (sin GPS, dispositivo, software ni fechas).
 */
function construirTiffSoloOrientacion(orientacion: number): Buffer {
  const tiff = Buffer.alloc(26, 0);
  // Cabecera TIFF little-endian: "II", 42, offset IFD0 = 8
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  // IFD0: 1 sola entrada (tag 0x0112 Orientation, SHORT=3, count=1, value=orientacion)
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientacion, 18);
  // Next IFD offset = 0 (bytes 22..25 ya en cero)
  return tiff;
}

function crearChunkPng(tipo: string, datos: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(datos.length, 0);
  const tipoYDatos = Buffer.concat([Buffer.from(tipo, 'ascii'), datos]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(tipoYDatos), 0);
  return Buffer.concat([len, tipoYDatos, crc]);
}

function esSofJpeg(marcador: number): boolean {
  return (
    (marcador >= 0xc0 && marcador <= 0xc3) ||
    (marcador >= 0xc5 && marcador <= 0xc7) ||
    (marcador >= 0xc9 && marcador <= 0xcb) ||
    (marcador >= 0xcd && marcador <= 0xcf)
  );
}

/**
 * Elimina todos los segmentos de metadatos de un JPEG (`APP1..APP15` incluyendo
 * EXIF, GPS, XMP, IPTC, ICC y `COM`), preservando únicamente el tag `Orientation`
 * (si era 2..8) en un bloque EXIF mínimo de 26 bytes para no acostar fotos verticales.
 */
function sanitizarJpeg(entrada: Buffer): Buffer | null {
  if (entrada.length < 4 || entrada[0] !== 0xff || entrada[1] !== 0xd8) return null;

  const cuerpo: Buffer[] = [];
  let app0Limpio: Buffer | null = null;
  let orientacion: number | null = null;
  let pos = 2;
  let vioSof = false;
  let vioSos = false;
  let vioEoi = false;

  while (pos < entrada.length) {
    if (entrada[pos] !== 0xff) return null;
    while (pos < entrada.length && entrada[pos] === 0xff) pos += 1;
    if (pos >= entrada.length) return null;

    const marcador = entrada[pos];
    pos += 1;

    if (marcador === 0xd9) {
      cuerpo.push(Buffer.from([0xff, 0xd9]));
      vioEoi = true;
      break;
    }

    if (marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7)) {
      cuerpo.push(Buffer.from([0xff, marcador]));
      continue;
    }

    if (pos + 2 > entrada.length) return null;
    const longitud = entrada.readUInt16BE(pos);
    if (longitud < 2 || pos + longitud > entrada.length) return null;

    const inicioSegmento = pos - 2;
    const finSegmento = pos + longitud;

    if (marcador === 0xda) {
      vioSos = true;
      let scanPos = finSegmento;
      while (scanPos < entrada.length) {
        if (entrada[scanPos] !== 0xff) {
          scanPos += 1;
          continue;
        }
        let siguiente = scanPos + 1;
        while (siguiente < entrada.length && entrada[siguiente] === 0xff) {
          siguiente += 1;
        }
        if (siguiente >= entrada.length) return null;

        const codigo = entrada[siguiente];
        if (codigo === 0x00 || (codigo >= 0xd0 && codigo <= 0xd7)) {
          scanPos = siguiente + 1;
          continue;
        }
        break;
      }

      if (scanPos > entrada.length) return null;
      cuerpo.push(entrada.subarray(inicioSegmento, scanPos));
      pos = scanPos;
      continue;
    }

    // APP1: extraer solo Orientation antes de descartar todo EXIF/GPS/XMP.
    if (marcador === 0xe1) {
      if (orientacion === null) {
        const payload = entrada.subarray(pos + 2, finSegmento);
        if (payload.length >= 14 && payload.subarray(0, 6).equals(PREFIJO_EXIF)) {
          orientacion = extraerOrientacionExif(payload);
        }
      }
      pos = finSegmento;
      continue;
    }

    // APP2..APP15 y COM se descartan siempre.
    if ((marcador >= 0xe2 && marcador <= 0xef) || marcador === 0xfe) {
      pos = finSegmento;
      continue;
    }

    // APP0: conservar solo si es JFIF puro sin miniatura embebida.
    if (marcador === 0xe0) {
      const payload = entrada.subarray(pos + 2, finSegmento);
      const esJfifSinMiniatura =
        payload.length === 14 &&
        payload.subarray(0, 5).equals(Buffer.from([0x4a, 0x46, 0x49, 0x46, 0x00])) &&
        payload[12] === 0 &&
        payload[13] === 0;
      if (esJfifSinMiniatura && !app0Limpio) {
        app0Limpio = entrada.subarray(inicioSegmento, finSegmento);
      }
      pos = finSegmento;
      continue;
    }

    if (esSofJpeg(marcador)) {
      vioSof = true;
    }

    if (esSofJpeg(marcador) || marcador === 0xdb || marcador === 0xc4 || marcador === 0xdd) {
      cuerpo.push(entrada.subarray(inicioSegmento, finSegmento));
    }

    pos = finSegmento;
  }

  if (!vioSof || !vioSos || !vioEoi) return null;

  const salida: Buffer[] = [Buffer.from([0xff, 0xd8])];
  if (app0Limpio) salida.push(app0Limpio);
  if (orientacion !== null) {
    const payload = Buffer.concat([PREFIJO_EXIF, construirTiffSoloOrientacion(orientacion)]);
    const head = Buffer.alloc(4);
    head[0] = 0xff;
    head[1] = 0xe1;
    head.writeUInt16BE(payload.length + 2, 2);
    salida.push(head, payload);
  }
  salida.push(...cuerpo);
  return Buffer.concat(salida);
}

/**
 * Conserva únicamente los chunks PNG necesarios para renderizar la imagen
 * (`IHDR`, `PLTE`, `IDAT`, `IEND`, `tRNS`, `gAMA`, `cHRM`, `sRGB`), eliminando
 * `tEXt`, `iTXt`, `zTXt`, `tIME`, `iCCP` y metadatos `eXIf`, preservando solo
 * el tag `Orientation` (2..8) en un chunk `eXIf` mínimo si estaba presente.
 */
function sanitizarPng(entrada: Buffer): Buffer | null {
  if (entrada.length < 8 || !entrada.subarray(0, 8).equals(FIRMA_PNG)) return null;

  let ihdrChunk: Buffer | null = null;
  const resto: Buffer[] = [];
  let orientacion: number | null = null;
  let pos = 8;
  let vioIdat = false;
  let vioIend = false;

  while (pos + 12 <= entrada.length) {
    const longitud = entrada.readUInt32BE(pos);
    const tipo = entrada.subarray(pos + 4, pos + 8).toString('ascii');
    const finChunk = pos + 12 + longitud;

    if (finChunk > entrada.length) return null;

    if (!ihdrChunk) {
      if (tipo !== 'IHDR') return null;
      ihdrChunk = entrada.subarray(pos, finChunk);
      pos = finChunk;
      continue;
    }

    if (tipo === 'eXIf' && orientacion === null) {
      orientacion = extraerOrientacionExif(entrada.subarray(pos + 8, pos + 8 + longitud));
      pos = finChunk;
      continue;
    }

    if (tipo === 'IDAT') vioIdat = true;

    if (CHUNKS_PNG_PERMITIDOS.has(tipo)) {
      resto.push(entrada.subarray(pos, finChunk));
    }

    pos = finChunk;
    if (tipo === 'IEND') {
      vioIend = true;
      break;
    }
  }

  if (!ihdrChunk || !vioIdat || !vioIend) return null;

  const partes: Buffer[] = [FIRMA_PNG, ihdrChunk];
  if (orientacion !== null) {
    partes.push(crearChunkPng('eXIf', construirTiffSoloOrientacion(orientacion)));
  }
  partes.push(...resto);
  return Buffer.concat(partes);
}

/**
 * Elimina chunks `EXIF`, `XMP `, `ICCP` y desconocidos de un contenedor WebP
 * (`RIFF....WEBP`), preservando solo `Orientation` (2..8) en un chunk `EXIF`
 * mínimo de 26 bytes si estaba presente, y actualizando los flags de `VP8X`.
 */
function sanitizarWebp(entrada: Buffer): Buffer | null {
  if (
    entrada.length < 12 ||
    entrada.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    entrada.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    return null;
  }

  const riffSize = entrada.readUInt32LE(4);
  const limite = Math.min(entrada.length, 8 + riffSize);
  if (limite < 12) return null;

  let vp8xCopia: Buffer | null = null;
  const otrosChunks: Buffer[] = [];
  let orientacion: number | null = null;
  let pos = 12;
  let tieneImagen = false;

  while (pos + 8 <= limite) {
    const fourcc = entrada.subarray(pos, pos + 4).toString('ascii');
    const size = entrada.readUInt32LE(pos + 4);
    const padded = size + (size % 2);
    const finChunk = pos + 8 + padded;

    if (pos + 8 + size > limite) return null;
    const finReal = Math.min(finChunk, limite);

    if (fourcc === 'VP8X') {
      if (size !== 10) return null;
      vp8xCopia = Buffer.from(entrada.subarray(pos, pos + 8 + 10));
      vp8xCopia[8] = vp8xCopia[8] & ~(0x04 | 0x08 | 0x20);
    } else if (fourcc === 'EXIF') {
      if (orientacion === null) {
        orientacion = extraerOrientacionExif(entrada.subarray(pos + 8, pos + 8 + size));
      }
    } else if (CHUNKS_WEBP_IMAGEN.has(fourcc)) {
      if (fourcc === 'VP8 ' || fourcc === 'VP8L' || fourcc === 'ANMF') {
        tieneImagen = true;
      }
      const chunkBytes = entrada.subarray(pos, pos + 8 + size);
      if (size % 2 === 1) {
        otrosChunks.push(Buffer.concat([chunkBytes, Buffer.from([0x00])]));
      } else {
        otrosChunks.push(chunkBytes);
      }
    }

    pos = finReal;
  }

  if (!tieneImagen || (!vp8xCopia && otrosChunks.length === 0)) return null;

  const chunksFinales: Buffer[] = [];
  if (vp8xCopia) {
    if (orientacion !== null) {
      vp8xCopia[8] = vp8xCopia[8] | 0x08;
    }
    chunksFinales.push(vp8xCopia);
  }
  chunksFinales.push(...otrosChunks);
  if (vp8xCopia && orientacion !== null) {
    const tiff = construirTiffSoloOrientacion(orientacion);
    const head = Buffer.alloc(8);
    head.write('EXIF', 0, 'ascii');
    head.writeUInt32LE(tiff.length, 4);
    chunksFinales.push(head, tiff);
  }

  const cuerpo = Buffer.concat(chunksFinales);
  const cabecera = Buffer.alloc(12);
  cabecera.write('RIFF', 0, 'ascii');
  cabecera.writeUInt32LE(4 + cuerpo.length, 4);
  cabecera.write('WEBP', 8, 'ascii');
  return Buffer.concat([cabecera, cuerpo]);
}

/**
 * Valida una imagen (tamaño ≤ 5 MB y magic bytes reales JPG/PNG/WebP) y elimina
 * de forma obligatoria todos los metadatos sensibles (GPS, dispositivo, cámara,
 * fechas, XMP, IPTC, comentarios y chunks de texto), preservando únicamente el
 * tag `Orientation` si la foto estaba girada (2..8).
 */
export function sanitizarImagenSinMetadatos(entrada: Buffer): ResultadoSanitizacionImagen {
  const validacion = validarImagenFoto(entrada);
  if (!validacion.ok) return validacion;

  let limpio: Buffer | null;
  switch (validacion.formato.extension) {
    case 'jpg':
      limpio = sanitizarJpeg(entrada);
      break;
    case 'png':
      limpio = sanitizarPng(entrada);
      break;
    case 'webp':
      limpio = sanitizarWebp(entrada);
      break;
  }

  if (!limpio || limpio.length === 0) {
    return {
      ok: false,
      motivo: 'El archivo de imagen está dañado o incompleto y no se puede procesar',
    };
  }

  return { ok: true, buffer: limpio, formato: validacion.formato };
}
