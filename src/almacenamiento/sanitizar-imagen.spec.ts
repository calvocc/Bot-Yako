import { extraerOrientacionExif, sanitizarImagenSinMetadatos } from './sanitizar-imagen';

/** Construye un TIFF little-endian con Orientation + datos sensibles de cámara/GPS. */
function construirTiffConOrientacionYMetadatos(orientacion: number, textoExtra: string): Buffer {
  const extraBuf = Buffer.from(textoExtra, 'utf8');
  const tiff = Buffer.alloc(26 + extraBuf.length, 0);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  // 1 entrada IFD0: Orientation (0x0112)
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientacion, 18);
  // Metadatos sensibles pegados al final del bloque EXIF
  extraBuf.copy(tiff, 26);
  return tiff;
}

/** Construye un JPEG mínimo válido con segmentos opcionales (EXIF, GPS, IPTC, COM). */
function construirJpegPrueba(segmentosExtra: Buffer[] = []): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const jfifPayload = Buffer.from([
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  const app0 = Buffer.concat([
    Buffer.from([0xff, 0xe0, 0x00, jfifPayload.length + 2]),
    jfifPayload,
  ]);
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x05, 0x00, 0x10, 0x10]);
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
  ]);
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xab, 0xff, 0x00, 0xcd,
  ]);
  const eoi = Buffer.from([0xff, 0xd9]);

  return Buffer.concat([soi, app0, ...segmentosExtra, dqt, sof0, sos, eoi]);
}

function segmentoJpegBytes(marcador: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marcador;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function segmentoJpeg(marcador: number, texto: string): Buffer {
  return segmentoJpegBytes(marcador, Buffer.from(texto, 'utf8'));
}

function chunkPng(tipo: string, datos: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(datos.length, 0);
  const crc = Buffer.alloc(4, 0x01);
  return Buffer.concat([len, Buffer.from(tipo, 'ascii'), datos, crc]);
}

function construirPngPrueba(chunksExtra: Buffer[] = []): Buffer {
  const firma = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = chunkPng('IHDR', Buffer.alloc(13, 0x01));
  const idat = chunkPng(
    'IDAT',
    Buffer.from([0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]),
  );
  const iend = chunkPng('IEND', Buffer.alloc(0));
  return Buffer.concat([firma, ihdr, ...chunksExtra, idat, iend]);
}

function chunkWebp(fourcc: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, 'ascii');
  head.writeUInt32LE(payload.length, 4);
  return payload.length % 2 === 1
    ? Buffer.concat([head, payload, Buffer.from([0x00])])
    : Buffer.concat([head, payload]);
}

function construirWebpConMetadatos(exifPayload?: Buffer): Buffer {
  const vp8xPayload = Buffer.alloc(10, 0x00);
  vp8xPayload[0] = 0x10 | 0x08 | 0x04;
  const vp8x = chunkWebp('VP8X', vp8xPayload);
  const vp8 = chunkWebp('VP8 ', Buffer.alloc(24, 0x22));
  const exif = chunkWebp(
    'EXIF',
    exifPayload ?? Buffer.from('Exif\0\0iPhone 15 Pro GPS 4.7110,-74.0721', 'utf8'),
  );
  const xmp = chunkWebp('XMP ', Buffer.from('<x:xmpmeta>CameraModel=Pixel 9</x:xmpmeta>', 'utf8'));
  const cuerpo = Buffer.concat([vp8x, vp8, exif, xmp]);
  const cabecera = Buffer.alloc(12);
  cabecera.write('RIFF', 0, 'ascii');
  cabecera.writeUInt32LE(4 + cuerpo.length, 4);
  cabecera.write('WEBP', 8, 'ascii');
  return Buffer.concat([cabecera, cuerpo]);
}

function extraerApp1Jpeg(buf: Buffer): Buffer | null {
  let pos = 2;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xff) break;
    const marcador = buf[pos + 1];
    if (marcador === 0xda || marcador === 0xd9) break;
    const len = buf.readUInt16BE(pos + 2);
    if (marcador === 0xe1) return buf.subarray(pos + 4, pos + 2 + len);
    pos += 2 + len;
  }
  return null;
}

function extraerChunkPng(buf: Buffer, buscado: string): Buffer | null {
  let pos = 8;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const tipo = buf.subarray(pos + 4, pos + 8).toString('ascii');
    if (tipo === buscado) return buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
  }
  return null;
}

function extraerChunkWebp(buf: Buffer, buscado: string): Buffer | null {
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const fourcc = buf.subarray(pos, pos + 4).toString('ascii');
    const size = buf.readUInt32LE(pos + 4);
    if (fourcc === buscado) return buf.subarray(pos + 8, pos + 8 + size);
    pos += 8 + size + (size % 2);
  }
  return null;
}

describe('sanitizarImagenSinMetadatos', () => {
  it('elimina APP1 (EXIF/GPS/XMP), APP13 (IPTC) y COM de un JPEG sin orientación girada', () => {
    const entrada = construirJpegPrueba([
      segmentoJpeg(0xe1, 'Exif\0\0iPhone 15 Pro GPSLatitude=4.7110'),
      segmentoJpeg(0xe1, 'http://ns.adobe.com/xap/1.0/\0<xmp>Bogota</xmp>'),
      segmentoJpeg(0xed, 'Photoshop 3.0 IPTC Author'),
      segmentoJpeg(0xfe, 'Comentario secreto del dispositivo'),
    ]);

    const res = sanitizarImagenSinMetadatos(entrada);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.formato).toEqual({ extension: 'jpg', mime: 'image/jpeg' });
    expect(extraerApp1Jpeg(res.buffer)).toBeNull();
    const textoLimpio = res.buffer.toString('latin1');
    expect(textoLimpio).not.toContain('iPhone');
    expect(textoLimpio).not.toContain('GPSLatitude');
    expect(textoLimpio).not.toContain('Bogota');
    expect(textoLimpio).not.toContain('Photoshop');
    expect(textoLimpio).not.toContain('Comentario secreto');
  });

  it('preserva Orientation 6 en JPEG vertical eliminando GPS, cámara y XMP', () => {
    const exifConGiro = Buffer.concat([
      Buffer.from('Exif\0\0', 'ascii'),
      construirTiffConOrientacionYMetadatos(6, 'iPhone 15 Pro GPS=4.7110,-74.0721'),
    ]);
    const entrada = construirJpegPrueba([
      segmentoJpegBytes(0xe1, exifConGiro),
      segmentoJpeg(0xe1, 'http://ns.adobe.com/xap/1.0/\0<xmp>Bogota</xmp>'),
    ]);

    const res = sanitizarImagenSinMetadatos(entrada);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const app1 = extraerApp1Jpeg(res.buffer);
    expect(app1).not.toBeNull();
    expect(extraerOrientacionExif(app1!)).toBe(6);
    expect(app1!.length).toBe(6 + 26); // Exif\0\0 + 26 bytes mínimos

    const textoLimpio = res.buffer.toString('latin1');
    expect(textoLimpio).not.toContain('iPhone');
    expect(textoLimpio).not.toContain('4.7110');
    expect(textoLimpio).not.toContain('Bogota');
  });

  it('preserva Orientation 6 en PNG (eXIf mínimo con CRC válido) y elimina GPS/tEXt/iTXt/tIME', () => {
    const tiff6 = construirTiffConOrientacionYMetadatos(6, 'Samsung Galaxy GPS 6.2442');
    const entrada = construirPngPrueba([
      chunkPng('eXIf', tiff6),
      chunkPng('tEXt', Buffer.from('Software\0Apple iPhone Camera', 'utf8')),
      chunkPng('iTXt', Buffer.from('XML:com.adobe.xmp\0GPSLocation=Medellin', 'utf8')),
      chunkPng('tIME', Buffer.from([0x07, 0xea, 0x0c, 0x16, 0x0c, 0x00, 0x00])),
    ]);

    const res = sanitizarImagenSinMetadatos(entrada);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const exifLimpio = extraerChunkPng(res.buffer, 'eXIf');
    expect(exifLimpio).not.toBeNull();
    expect(exifLimpio!.length).toBe(26);
    expect(extraerOrientacionExif(exifLimpio!)).toBe(6);

    const texto = res.buffer.toString('latin1');
    expect(texto).not.toContain('tEXt');
    expect(texto).not.toContain('iTXt');
    expect(texto).not.toContain('tIME');
    expect(texto).not.toContain('Samsung');
    expect(texto).not.toContain('iPhone');
    expect(texto).not.toContain('Medellin');
  });

  it('preserva Orientation 6 en WebP extendido y limpia GPS/XMP; sin giro borra EXIF por completo', () => {
    // Sin orientación girada: borra EXIF y limpia bit 0x08
    const sinGiro = sanitizarImagenSinMetadatos(construirWebpConMetadatos());
    expect(sinGiro.ok).toBe(true);
    if (!sinGiro.ok) return;
    expect(extraerChunkWebp(sinGiro.buffer, 'EXIF')).toBeNull();
    expect(sinGiro.buffer[20] & (0x08 | 0x04)).toBe(0);
    expect(sinGiro.buffer.readUInt32LE(4)).toBe(sinGiro.buffer.length - 8);

    // Con orientación 6: conserva EXIF mínimo de 26 bytes y bit 0x08, sin GPS ni XMP
    const conGiro = sanitizarImagenSinMetadatos(
      construirWebpConMetadatos(construirTiffConOrientacionYMetadatos(6, 'Pixel 9 GPS=4.71')),
    );
    expect(conGiro.ok).toBe(true);
    if (!conGiro.ok) return;
    const exifWebp = extraerChunkWebp(conGiro.buffer, 'EXIF');
    expect(exifWebp).not.toBeNull();
    expect(exifWebp!.length).toBe(26);
    expect(extraerOrientacionExif(exifWebp!)).toBe(6);
    expect(conGiro.buffer[20] & 0x08).toBe(0x08);
    expect(conGiro.buffer[20] & 0x04).toBe(0);
    expect(conGiro.buffer.toString('latin1')).not.toContain('Pixel 9');
    expect(conGiro.buffer.readUInt32LE(4)).toBe(conGiro.buffer.length - 8);
  });

  it('rechaza archivos no soportados o truncados', () => {
    expect(
      sanitizarImagenSinMetadatos(Buffer.from('<html>no soy una imagen valida</html>')).ok,
    ).toBe(false);

    expect(
      sanitizarImagenSinMetadatos(
        Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x50]), Buffer.alloc(30)]),
      ).ok,
    ).toBe(false);
  });
});
