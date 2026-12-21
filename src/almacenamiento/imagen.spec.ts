import {
  construirClaveFotoMenor,
  detectarFormatoImagen,
  extraerClaveR2,
  MAX_BYTES_FOTO,
  PREFIJO_FOTO_R2,
  urlFotoParaPanel,
  validarImagenFoto,
} from './imagen';

describe('almacenamiento de fotos (validación pura)', () => {
  it('detecta JPEG, PNG y WebP por magic bytes y rechaza archivos ajenos', () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64),
    ]);
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.alloc(4),
      Buffer.from('WEBP'),
      Buffer.alloc(64),
    ]);
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );

    expect(detectarFormatoImagen(jpeg)).toEqual({ extension: 'jpg', mime: 'image/jpeg' });
    expect(detectarFormatoImagen(png)).toEqual({ extension: 'png', mime: 'image/png' });
    expect(detectarFormatoImagen(webp)).toEqual({ extension: 'webp', mime: 'image/webp' });
    expect(detectarFormatoImagen(svg)).toBeNull();
  });

  it('valida límites de tamaño mínimo y máximo (5 MB)', () => {
    const vacio = Buffer.alloc(8);
    expect(validarImagenFoto(vacio).ok).toBe(false);

    const enorme = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(MAX_BYTES_FOTO + 10),
    ]);
    expect(validarImagenFoto(enorme).ok).toBe(false);

    const valido = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(128)]);
    expect(validarImagenFoto(valido)).toEqual({
      ok: true,
      formato: { extension: 'jpg', mime: 'image/jpeg' },
    });
  });

  it('arma claves R2 seguras y traduce r2:// a ruta BFF autenticada con cache busting', () => {
    const clave = construirClaveFotoMenor('acad-1', 'per-1', 'webp');
    expect(clave).toMatch(/^fotos-menores\/acad-1\/per-1\/[0-9a-f-]+\.webp$/);

    const guardado = `${PREFIJO_FOTO_R2}${clave}`;
    expect(extraerClaveR2(guardado)).toBe(clave);
    expect(extraerClaveR2('r2://../secreto')).toBeNull();
    expect(extraerClaveR2('https://ejemplo.co/foto.jpg')).toBeNull();

    const urlPanel = urlFotoParaPanel('per-1', guardado);
    expect(urlPanel).toMatch(/^\/api\/fotos\/per-1\?v=[0-9a-f-]+$/);
    expect(urlFotoParaPanel('per-1', 'https://ejemplo.co/foto.jpg')).toBe(
      'https://ejemplo.co/foto.jpg',
    );
    expect(urlFotoParaPanel('per-1', null)).toBeNull();
  });
});
