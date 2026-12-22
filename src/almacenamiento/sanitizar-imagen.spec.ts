import { sanitizarImagenSinMetadatos } from './sanitizar-imagen';

/** Construye un JPEG mínimo válido con segmentos opcionales (EXIF, GPS, IPTC, COM). */
function construirJpegPrueba(segmentosExtra: Buffer[] = []): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  // APP0 JFIF puro sin miniatura (14 bytes de payload)
  const jfifPayload = Buffer.from([
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  const app0 = Buffer.concat([
    Buffer.from([0xff, 0xe0, 0x00, jfifPayload.length + 2]),
    jfifPayload,
  ]);
  // DQT mínimo
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x05, 0x00, 0x10, 0x10]);
  // SOF0 mínimo
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
  ]);
  // SOS + datos de entropía con byte-stuffing 0xFF 0x00
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xab, 0xff, 0x00, 0xcd,
  ]);
  const eoi = Buffer.from([0xff, 0xd9]);

  return Buffer.concat([soi, app0, ...segmentosExtra, dqt, sof0, sos, eoi]);
}

function segmentoJpeg(marcador: number, texto: string): Buffer {
  const payload = Buffer.from(texto, 'utf8');
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marcador;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function chunkPng(tipo: string, datos: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(datos.length, 0);
  const crc = Buffer.alloc(4, 0x01); // CRC dummy válido para prueba de estructura de chunks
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

function construirWebpConMetadatos(): Buffer {
  // VP8X con flags EXIF (0x08) + XMP (0x04) + ALPHA (0x10)
  const vp8xPayload = Buffer.alloc(10, 0x00);
  vp8xPayload[0] = 0x10 | 0x08 | 0x04;
  const vp8x = chunkWebp('VP8X', vp8xPayload);
  const vp8 = chunkWebp('VP8 ', Buffer.alloc(24, 0x22));
  const exif = chunkWebp('EXIF', Buffer.from('Exif\0\0iPhone 15 Pro GPS 4.7110,-74.0721', 'utf8'));
  const xmp = chunkWebp('XMP ', Buffer.from('<x:xmpmeta>CameraModel=Pixel 9</x:xmpmeta>', 'utf8'));
  const cuerpo = Buffer.concat([vp8x, vp8, exif, xmp]);
  const cabecera = Buffer.alloc(12);
  cabecera.write('RIFF', 0, 'ascii');
  cabecera.writeUInt32LE(4 + cuerpo.length, 4);
  cabecera.write('WEBP', 8, 'ascii');
  return Buffer.concat([cabecera, cuerpo]);
}

describe('sanitizarImagenSinMetadatos', () => {
  it('elimina APP1 (EXIF/GPS/XMP), APP13 (IPTC) y COM de un JPEG conservando la imagen', () => {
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
    expect(res.buffer[0]).toBe(0xff);
    expect(res.buffer[1]).toBe(0xd8);
    expect(res.buffer[res.buffer.length - 2]).toBe(0xff);
    expect(res.buffer[res.buffer.length - 1]).toBe(0xd9);

    const textoLimpio = res.buffer.toString('latin1');
    expect(textoLimpio).not.toContain('Exif');
    expect(textoLimpio).not.toContain('iPhone');
    expect(textoLimpio).not.toContain('GPSLatitude');
    expect(textoLimpio).not.toContain('Bogota');
    expect(textoLimpio).not.toContain('Photoshop');
    expect(textoLimpio).not.toContain('Comentario secreto');
    expect(res.buffer.length).toBeLessThan(entrada.length);
  });

  it('elimina eXIf, tEXt, iTXt y tIME de un PNG conservando IHDR, IDAT e IEND', () => {
    const entrada = construirPngPrueba([
      chunkPng('eXIf', Buffer.from('Exif\0\0Samsung Galaxy GPS 6.2442,-75.5812', 'utf8')),
      chunkPng('tEXt', Buffer.from('Software\0Apple iPhone Camera', 'utf8')),
      chunkPng('iTXt', Buffer.from('XML:com.adobe.xmp\0GPSLocation=Medellin', 'utf8')),
      chunkPng('tIME', Buffer.from([0x07, 0xea, 0x0c, 0x16, 0x0c, 0x00, 0x00])),
    ]);

    const res = sanitizarImagenSinMetadatos(entrada);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.formato).toEqual({ extension: 'png', mime: 'image/png' });
    const texto = res.buffer.toString('latin1');
    expect(texto).toContain('IHDR');
    expect(texto).toContain('IDAT');
    expect(texto).toContain('IEND');
    expect(texto).not.toContain('eXIf');
    expect(texto).not.toContain('tEXt');
    expect(texto).not.toContain('iTXt');
    expect(texto).not.toContain('tIME');
    expect(texto).not.toContain('Samsung');
    expect(texto).not.toContain('iPhone');
    expect(texto).not.toContain('Medellin');
  });

  it('elimina chunks EXIF y XMP de un WebP extendido y limpia los flags de VP8X', () => {
    const entrada = construirWebpConMetadatos();

    const res = sanitizarImagenSinMetadatos(entrada);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.formato).toEqual({ extension: 'webp', mime: 'image/webp' });
    const texto = res.buffer.toString('latin1');
    expect(texto).toContain('VP8X');
    expect(texto).toContain('VP8 ');
    expect(texto).not.toContain('EXIF');
    expect(texto).not.toContain('XMP ');
    expect(texto).not.toContain('iPhone');
    expect(texto).not.toContain('Pixel 9');

    // El byte de flags de VP8X (offset 12 + 8 = 20) conserva ALPHA (0x10) pero sin EXIF/XMP.
    expect(res.buffer[20] & 0x10).toBe(0x10);
    expect(res.buffer[20] & (0x08 | 0x04)).toBe(0);
    // Cabecera RIFF actualizada exactamente al tamaño real.
    expect(res.buffer.readUInt32LE(4)).toBe(res.buffer.length - 8);
  });

  it('rechaza archivos no soportados o truncados', () => {
    const texto = sanitizarImagenSinMetadatos(Buffer.from('<html>no soy una imagen valida</html>'));
    expect(texto.ok).toBe(false);

    const jpegTruncado = sanitizarImagenSinMetadatos(
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x50]), Buffer.alloc(30)]),
    );
    expect(jpegTruncado.ok).toBe(false);
  });
});
