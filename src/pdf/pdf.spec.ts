import { documentoDesdeTexto, nombreDeArchivo, type DocumentoPdf } from './documento';
import { renderizarPdf } from './render';
import { pdfDePrueba, pdfSinAlmacen } from './testing/pdf-de-prueba';

const FICHA = [
  '📊 Jacob #10 — Sub-11 · Liga del Atlántico · 2026',
  '',
  '🏟️ PARTICIPACIÓN — 5 partidos',
  '⏱️ 210 min (4 con reloj)',
  '',
  '⚽ ATAQUE',
  '5 goles · 🅰️ 2 asistencias',
  '',
  'Ñandú: un renglón suelto',
].join('\n');

describe('documentoDesdeTexto', () => {
  it('toma el título, corta el subtítulo y arma secciones por párrafo', () => {
    const documento = documentoDesdeTexto(FICHA, { encabezado: 'Yako · Sub-11' });

    expect(documento.titulo).toBe('📊 Jacob #10 — Sub-11');
    expect(documento.subtitulo).toBe('Liga del Atlántico · 2026');
    expect(documento.bloques).toEqual([
      {
        tipo: 'seccion',
        titulo: '🏟️ PARTICIPACIÓN — 5 partidos',
        lineas: ['⏱️ 210 min (4 con reloj)'],
      },
      { tipo: 'seccion', titulo: '⚽ ATAQUE', lineas: ['5 goles · 🅰️ 2 asistencias'] },
      { tipo: 'seccion', lineas: ['Ñandú: un renglón suelto'] },
    ]);
  });

  it('con subtítulo dado no lo repite en el título, y en dos columnas arma una grilla', () => {
    const documento = documentoDesdeTexto(FICHA, {
      encabezado: 'Yako · Sub-11',
      subtitulo: 'Liga del Atlántico · 2026',
      dosColumnas: true,
    });

    expect(documento.titulo).toBe('📊 Jacob #10 — Sub-11');
    expect(documento.bloques).toHaveLength(1);
    expect(documento.bloques[0]).toMatchObject({ tipo: 'grilla' });
  });
});

describe('nombreDeArchivo', () => {
  it('sin emojis, con los separadores como guiones y el guion de "Sub-11" intacto', () => {
    expect(
      nombreDeArchivo({
        encabezado: 'Yako',
        titulo: '📈 Rendimiento — Sub-11',
        subtitulo: 'Liga del Atlántico · 2026',
        bloques: [],
      }),
    ).toBe('Yako - Rendimiento - Sub-11 - Liga del Atlántico - 2026.pdf');
  });
});

describe('renderizarPdf', () => {
  const filas = Array.from({ length: 80 }, (_, i) => [
    i < 3 ? ['🥇', '🥈', '🥉'][i] : `${i + 1}.`,
    `#${i + 1} Jugadorñ Pérez`,
    String(i),
    i % 2 ? '🟨' : '🟥',
  ]);
  const documento: DocumentoPdf = {
    encabezado: 'Yako · Sub-11',
    titulo: '📈 Rendimiento — Sub-11',
    subtitulo: 'Temporada 2026',
    bloques: [
      { tipo: 'seccion', titulo: '⭐ DESTACADOS', lineas: ['🥇 Goleador: #10 Jacob · 9 goles'] },
      {
        tipo: 'grilla',
        secciones: [
          { titulo: '🛡️ DEFENSA', lineas: ['3 recuperaciones'] },
          { titulo: '🟨 DISCIPLINA', lineas: ['1 amarilla · 0 rojas'] },
        ],
      },
      {
        tipo: 'tabla',
        titulo: '👥 JUGADORES',
        columnas: [
          { titulo: 'Pto' },
          { titulo: 'Jugador', ancho: 3, alinear: 'left' },
          { titulo: 'PJ' },
          { titulo: '🟨' },
        ],
        filas,
      },
    ],
  };

  it('dibuja un PDF de varias páginas con acentos, emojis y tablas largas', async () => {
    const pdf = await renderizarPdf(documento, new Date('2026-12-10T12:00:00Z'));
    const crudo = pdf.toString('latin1');

    expect(crudo.startsWith('%PDF')).toBe(true);
    // 80 filas no entran en una hoja: la tabla sigue en otra.
    expect((crudo.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});

describe('PdfService', () => {
  const documento: DocumentoPdf = {
    encabezado: 'Yako · Sub-11',
    titulo: '⚽ Goles — Sub-11',
    subtitulo: 'Temporada 2026',
    bloques: [{ tipo: 'seccion', lineas: ['🥇 #10 Jacob · 3'] }],
  };
  const menu = { id: 'st:menu', texto: '↩️ Menú' };

  it('pone "📄 PDF" antes de "↩️ Menú" y guarda el documento con los botones', async () => {
    const { pdf, guardados } = pdfDePrueba();
    const r = await pdf.conBoton(
      { texto: 'ranking', botones: [{ id: 'st:otra', texto: '🎯 Otra jugada' }, menu] },
      documento,
    );

    expect(r.botones?.map((b) => b.texto)).toEqual(['🎯 Otra jugada', '📄 PDF', '↩️ Menú']);

    const id = r.botones?.[1].id ?? '';

    expect(Buffer.byteLength(id)).toBeLessThanOrEqual(64);
    expect(guardados.size).toBe(1);

    const archivo = await pdf.responder(id.slice('cmd:pdf:'.length));

    expect(archivo.texto).toBe('📄 ⚽ Goles — Sub-11 · Temporada 2026');
    expect(archivo.documento?.nombre).toBe('Yako - Goles - Sub-11 - Temporada 2026.pdf');
    expect(archivo.botones).toEqual([{ id: 'st:otra', texto: '🎯 Otra jugada' }, menu]);
  });

  it('sin "↩️ Menú" lo agrega al final', async () => {
    const { pdf } = pdfDePrueba();
    const r = await pdf.conBoton({ texto: 'ficha' }, documento);

    expect(r.botones?.map((b) => b.texto)).toEqual(['📄 PDF']);
  });

  it('si no se puede guardar, la pantalla sale tal cual, sin el botón', async () => {
    const respuesta = { texto: 'ranking', botones: [menu] };

    expect(await pdfSinAlmacen().conBoton(respuesta, documento)).toBe(respuesta);
  });

  it('un botón vencido avisa en vez de fallar', async () => {
    const { pdf } = pdfDePrueba();

    expect((await pdf.responder('noexiste')).texto).toContain('ya no está disponible');
    expect((await pdf.responder(undefined)).documento).toBeUndefined();
  });
});
