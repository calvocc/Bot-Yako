import { plantillaDeAnuncio, PLANTILLA_ANUNCIO } from './anuncio-plantilla';

const anuncio = {
  academia: 'Semillas FC',
  titulo: 'Campamento de enero.',
  texto: 'Del 10 al 14.\n\n¡Inscríbelo ya!',
  imagenes: [{ mediaId: 'm1', texto: null }],
};
const escrito = (parametros: readonly string[]) =>
  PLANTILLA_ANUNCIO.cuerpo.replace(/\{\{(\d)\}\}/g, (_, n: string) => parametros[Number(n) - 1]);

describe('plantillaDeAnuncio', () => {
  it('se lee bien: sin saltos de línea ni puntos repetidos', () => {
    expect(escrito(plantillaDeAnuncio(anuncio).parametros)).toBe(
      'Anuncio de Semillas FC: Campamento de enero. Del 10 al 14. ¡Inscríbelo ya! Toca el botón para ver los detalles en Yako.',
    );
    expect(
      escrito(plantillaDeAnuncio({ ...anuncio, texto: 'Cupos limitados' }).parametros),
    ).toMatch(/Cupos limitados\. Toca/);
  });

  it('un texto largo sale completo', () => {
    const texto = 'a'.repeat(500);
    expect(plantillaDeAnuncio({ ...anuncio, texto }).parametros[2]).toBe(`${texto}.`);
  });

  it('usa la plantilla de esa cantidad de imágenes', () => {
    expect(plantillaDeAnuncio(anuncio)).toMatchObject({ nombre: 'anuncio_imagen', imagen: 'm1' });
    const imagenes = ['m1', 'm2'].map((mediaId) => ({ mediaId, texto: `Foto ${mediaId}.` }));
    const carrusel = plantillaDeAnuncio({ ...anuncio, imagenes });
    expect(carrusel.nombre).toBe('anuncio_carrusel_2');
    expect(carrusel.imagen).toBeUndefined();
    expect(carrusel.tarjetas?.map((t) => [t.imagen, t.parametros])).toEqual([
      ['m1', ['Foto m1']],
      ['m2', ['Foto m2']],
    ]);
  });
});
