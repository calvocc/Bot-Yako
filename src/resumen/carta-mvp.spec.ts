import { join } from 'node:path';
import * as fontkit from 'fontkit';
import type { NotaJugador } from '../eventos/puntaje';
import {
  ALTO_CARTA_MVP,
  ANCHO_CARTA_MVP,
  armarSvgCartaMvp,
  estadisticasDestacadasMvp,
  nombreArchivoCartaMvp,
  renderizarCartaMvp,
} from './carta-mvp';

function mvpBase(cambios: Partial<NotaJugador> = {}): NotaJugador {
  return {
    jugadorId: 'j1',
    nombre: 'josé riaño',
    dorsal: 10,
    posicion: 'mediocampista',
    puntosBrutos: 3.4,
    nota: 9.4,
    minutos: 50,
    goles: 2,
    asistencias: 1,
    amarillas: 0,
    rojas: 0,
    autogoles: 0,
    recuperaciones: 6,
    rechazos: 2,
    bloqueos: 3,
    salidasCentro: 0,
    regates: 4,
    tirosAlArco: 4,
    tirosAfuera: 1,
    pases: 12,
    faltasRecibidas: 2,
    faltasCometidas: 0,
    atajadas: 0,
    penalesAtajados: 0,
    golesPenal: 0,
    golesTiroLibre: 0,
    ...cambios,
  };
}

describe('carta-mvp', () => {
  it('selecciona las 4 estadísticas más destacadas priorizando impacto deportivo', () => {
    const stats = estadisticasDestacadasMvp(mvpBase());

    expect(stats).toEqual([
      { rotulo: 'Goles', valor: '2' },
      { rotulo: 'Recuperaciones', valor: '6' },
      { rotulo: 'Asistencia', valor: '1' },
      { rotulo: 'Bloqueos', valor: '3' },
    ]);
  });

  it('para un arquero destaca penales atajados, atajadas y salidas', () => {
    const stats = estadisticasDestacadasMvp(
      mvpBase({
        posicion: 'arquero',
        goles: 0,
        asistencias: 0,
        recuperaciones: 0,
        rechazos: 0,
        bloqueos: 0,
        regates: 0,
        tirosAlArco: 0,
        pases: 0,
        faltasRecibidas: 0,
        atajadas: 5,
        penalesAtajados: 1,
        salidasCentro: 3,
      }),
    );

    expect(stats).toEqual([
      { rotulo: 'Atajadas', valor: '5' },
      { rotulo: 'Pen. atajado', valor: '1' },
      { rotulo: 'Salidas', valor: '3' },
      { rotulo: 'Minutos', valor: "50'" },
    ]);
  });

  it('arma el SVG 1080x1350 con Title Case, fecha DD/MM/YYYY, nota, dorsal y rival', () => {
    const svg = armarSvgCartaMvp({
      mvp: mvpBase(),
      equipoNombre: 'Ringo Amaya Sub-11',
      rival: 'Deportivo Norte',
      marcadorPropio: 3,
      marcadorRival: 1,
      fecha: '2026-12-11',
      competenciaNombre: 'COLOMBIA SOCCER CUP',
    });

    expect(svg).toContain(`width="${ANCHO_CARTA_MVP}" height="${ALTO_CARTA_MVP}"`);
    expect(svg).toContain('>9,4<');
    expect(svg).toContain('#10');
    expect(svg).toContain('José Riaño');
    expect(svg).toContain('11/12/2026');
    expect(svg).toContain('Colombia Soccer Cup');
    expect(svg).toContain('3 – 1');
    expect(svg).toContain('Deportivo Norte');
    expect(svg).toContain('Figura del partido');
    expect(svg).toContain('Mediocampista');
    expect(svg).toContain('yako.futbol');
  });

  it('recorta los nombres largos y sin dorsal solo muestra la posición', () => {
    const svg = armarSvgCartaMvp({
      mvp: mvpBase({ nombre: 'maximiliano fernández de la hoz', dorsal: null, nota: 10 }),
      equipoNombre: '2014 Blanco Competencia',
      rival: 'Escuela Deportiva Los Andes del Norte',
      marcadorPropio: 11,
      marcadorRival: 10,
      fecha: '2026-12-11',
      competenciaNombre: 'Campeonato Metropolitano de Fútbol Base',
    });

    expect(svg).toContain('Campeonato Metropolitano de… · 11/12/2026');
    expect(svg).toContain('>2014 Blanco<');
    expect(svg).toContain('>Competencia<');
    expect(svg).toContain('>Escuela<');
    expect(svg).toContain('…<');
    expect(svg).toContain('>10<');
    expect(svg).not.toContain('>#');
  });

  it('renderiza un PNG válido de 1080x1350 px', () => {
    const png = renderizarCartaMvp({
      mvp: mvpBase(),
      equipoNombre: 'Sub-11',
      rival: 'Tigres',
      marcadorPropio: 3,
      marcadorRival: 1,
      fecha: '2026-12-11',
      competenciaNombre: 'Colombia Soccer Cup',
    });

    // Cabecera PNG estándar + dimensiones IHDR (bytes 16..24 en big-endian).
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1350);
  });

  it('la letra que pide el SVG es la que traen los archivos', () => {
    const svg = armarSvgCartaMvp({
      mvp: mvpBase(),
      equipoNombre: 'Sub-11',
      rival: 'Tigres',
      marcadorPropio: 3,
      marcadorRival: 1,
      fecha: '2026-12-11',
    });
    const pedida = /font-family="([^,"]+)/.exec(svg)?.[1];

    for (const peso of ['SemiBold', 'Bold', 'ExtraBold']) {
      const fuente = fontkit.openSync(
        join(__dirname, '..', '..', 'assets', 'fonts', `Montserrat-${peso}.woff`),
      ) as { familyName: string };

      // Si no coincide, resvg dibuja con la de respaldo sin avisar.
      expect(fuente.familyName.startsWith(pedida ?? '?')).toBe(true);
    }
  });

  it('arma un nombre de archivo seguro en Title Case', () => {
    expect(nombreArchivoCartaMvp('josé riaño')).toBe('Yako - MVP - José Riaño.png');
  });
});
