import { type FormatoImagenSoportado, validarImagenFoto } from './imagen';

export type ResultadoSanitizacionImagen =
  { ok: true; buffer: Buffer; formato: FormatoImagenSoportado } | { ok: false; motivo: string };

const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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
 * EXIF, GPS, XMP, IPTC, ICC y `COM`), conservando solo los segmentos necesarios
 * para decodificar la imagen.
 */
function sanitizarJpeg(entrada: Buffer): Buffer | null {
  if (entrada.length < 4 || entrada[0] !== 0xff || entrada[1] !== 0xd8) return null;

  const partes: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let pos = 2;
  let vioSof = false;
  let vioSos = false;
  let vioEoi = false;

  while (pos < entrada.length) {
    // Buscar inicio de marcador 0xFF
    if (entrada[pos] !== 0xff) return null;
    while (pos < entrada.length && entrada[pos] === 0xff) pos += 1;
    if (pos >= entrada.length) return null;

    const marcador = entrada[pos];
    pos += 1;

    // EOI: fin de la imagen (se ignoran datos extra pegados al final).
    if (marcador === 0xd9) {
      partes.push(Buffer.from([0xff, 0xd9]));
      vioEoi = true;
      break;
    }

    // Marcadores sin longitud (TEM, RST0..RST7).
    if (marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7)) {
      partes.push(Buffer.from([0xff, marcador]));
      continue;
    }

    // Todos los demás marcadores tienen 2 bytes de longitud (incluidos esos 2 bytes).
    if (pos + 2 > entrada.length) return null;
    const longitud = entrada.readUInt16BE(pos);
    if (longitud < 2 || pos + longitud > entrada.length) return null;

    const inicioSegmento = pos - 2;
    const finSegmento = pos + longitud;

    if (marcador === 0xda) {
      // SOS (Start of Scan): copiar cabecera + flujo codificado hasta el siguiente marcador real.
      vioSos = true;
      let scanPos = finSegmento;
      while (scanPos < entrada.length) {
        if (entrada[scanPos] !== 0xff) {
          scanPos += 1;
          continue;
        }
        // Avanzar secuencia de 0xFF
        let siguiente = scanPos + 1;
        while (siguiente < entrada.length && entrada[siguiente] === 0xff) {
          siguiente += 1;
        }
        if (siguiente >= entrada.length) return null;

        const codigo = entrada[siguiente];
        // 0x00 es byte-stuffing; 0xD0..0xD7 son marcadores de reinicio dentro del scan.
        if (codigo === 0x00 || (codigo >= 0xd0 && codigo <= 0xd7)) {
          scanPos = siguiente + 1;
          continue;
        }
        // Encontramos el marcador que cierra este scan.
        break;
      }

      if (scanPos > entrada.length) return null;
      partes.push(entrada.subarray(inicioSegmento, scanPos));
      pos = scanPos;
      continue;
    }

    // Metadatos: APP1..APP15 (EXIF, GPS, XMP, ICC, IPTC) y COM (comentarios) se eliminan siempre.
    if ((marcador >= 0xe1 && marcador <= 0xef) || marcador === 0xfe) {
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
      if (esJfifSinMiniatura) {
        partes.push(entrada.subarray(inicioSegmento, finSegmento));
      }
      pos = finSegmento;
      continue;
    }

    if (esSofJpeg(marcador)) {
      vioSof = true;
    }

    // Conservar tablas y frames de decodificación (DQT, DHT, DRI, SOF*, etc.).
    if (esSofJpeg(marcador) || marcador === 0xdb || marcador === 0xc4 || marcador === 0xdd) {
      partes.push(entrada.subarray(inicioSegmento, finSegmento));
    }

    pos = finSegmento;
  }

  if (!vioSof || !vioSos || !vioEoi) return null;
  return Buffer.concat(partes);
}

/**
 * Conserva únicamente los chunks PNG necesarios para renderizar la imagen
 * (`IHDR`, `PLTE`, `IDAT`, `IEND`, `tRNS`, `gAMA`, `cHRM`, `sRGB`), eliminando
 * `eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`, `iCCP` y cualquier chunk ancilar o privado.
 */
function sanitizarPng(entrada: Buffer): Buffer | null {
  if (entrada.length < 8 || !entrada.subarray(0, 8).equals(FIRMA_PNG)) return null;

  const partes: Buffer[] = [FIRMA_PNG];
  let pos = 8;
  let vioIhdr = false;
  let vioIdat = false;
  let vioIend = false;

  while (pos + 12 <= entrada.length) {
    const longitud = entrada.readUInt32BE(pos);
    const tipo = entrada.subarray(pos + 4, pos + 8).toString('ascii');
    const finChunk = pos + 12 + longitud;

    if (finChunk > entrada.length) return null;

    if (!vioIhdr) {
      if (tipo !== 'IHDR') return null;
      vioIhdr = true;
    }
    if (tipo === 'IDAT') vioIdat = true;

    if (CHUNKS_PNG_PERMITIDOS.has(tipo)) {
      partes.push(entrada.subarray(pos, finChunk));
    }

    pos = finChunk;
    if (tipo === 'IEND') {
      vioIend = true;
      break;
    }
  }

  if (!vioIhdr || !vioIdat || !vioIend) return null;
  return Buffer.concat(partes);
}

/**
 * Elimina chunks `EXIF`, `XMP `, `ICCP` y desconocidos de un contenedor WebP
 * (`RIFF....WEBP`), limpiando también los bits correspondientes en `VP8X`.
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

  const chunks: Buffer[] = [];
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
      const copia = Buffer.from(entrada.subarray(pos, pos + 8 + 10));
      // Limpiar flags: bit 2 = XMP (0x04), bit 3 = EXIF (0x08), bit 5 = ICCP (0x20).
      copia[8] = copia[8] & ~(0x04 | 0x08 | 0x20);
      chunks.push(copia);
    } else if (CHUNKS_WEBP_IMAGEN.has(fourcc)) {
      if (fourcc === 'VP8 ' || fourcc === 'VP8L' || fourcc === 'ANMF') {
        tieneImagen = true;
      }
      const chunkBytes = entrada.subarray(pos, pos + 8 + size);
      if (size % 2 === 1) {
        chunks.push(Buffer.concat([chunkBytes, Buffer.from([0x00])]));
      } else {
        chunks.push(chunkBytes);
      }
    }

    pos = finReal;
  }

  if (!tieneImagen || chunks.length === 0) return null;

  const cuerpo = Buffer.concat(chunks);
  const cabecera = Buffer.alloc(12);
  cabecera.write('RIFF', 0, 'ascii');
  cabecera.writeUInt32LE(4 + cuerpo.length, 4);
  cabecera.write('WEBP', 8, 'ascii');
  return Buffer.concat([cabecera, cuerpo]);
}

/**
 * Valida una imagen (tamaño ≤ 5 MB y magic bytes reales JPG/PNG/WebP) y elimina
 * de forma obligatoria todos los metadatos embebidos (EXIF, GPS, dispositivo,
 * XMP, IPTC, comentarios y chunks de texto) antes de guardarla en R2.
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
