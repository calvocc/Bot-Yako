import { nombreDeArchivo, type BloquePdf, type DocumentoPdf } from '../pdf/documento';
import { formatearFechaEncabezado, renderizarPdf } from '../pdf/render';
import {
  aTitleCase,
  documentoEntrenamientos,
  documentoEquipo,
  documentoFicha,
  documentoFichas,
  documentoMinutos,
  documentoPartido,
  documentoPartidosRival,
  documentoRanking,
  documentoRankingAjustado,
  documentoRendimiento,
  paginaDeAnalisis,
  type CamposFichaPdf,
} from './pdf';
import { EVENTOS_PARTIDO, NOTAS_PARTIDO, PLANTEL, partidoDePrueba } from './testing/datos-pdf';

const RESULTADOS = {
  partidos: 8,
  ganados: 5,
  empatados: 2,
  perdidos: 1,
  golesFavor: 24,
  golesContra: 12,
};

const tipos = (d: DocumentoPdf) => d.bloques.map((b) => b.tipo);

function bloque<T extends BloquePdf['tipo']>(
  d: DocumentoPdf,
  tipo: T,
): Extract<BloquePdf, { tipo: T }> {
  const encontrado = d.bloques.find((b) => b.tipo === tipo);

  if (!encontrado) throw new Error(`sin bloque ${tipo}`);

  return encontrado as Extract<BloquePdf, { tipo: T }>;
}

async function seRenderiza(documento: DocumentoPdf): Promise<void> {
  const pdf = await renderizarPdf(documento, new Date('2026-12-10T12:00:00Z'));

  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
}

const CAMPOS: CamposFichaPdf = {
  goles: 9,
  asistencias: 3,
  tirosAlArco: 14,
  tirosAfuera: 6,
  regates: 6,
  faltasRecibidas: 3,
  pases: 11,
  recuperaciones: 2,
  rechazos: 0,
  atajadas: 0,
  penalesAtajados: 0,
  amarillas: 1,
  rojas: 0,
  autogoles: 0,
  faltasCometidas: 1,
  esArquero: false,
};

describe('PDF de estadísticas', () => {
  it('Rendimiento: récord en la portada, tablero, líderes, figura, portería y plantel', async () => {
    const documento = documentoRendimiento({
      equipoNombre: 'Sub-11',
      ambito: 'Temporada 2026',
      resultados: RESULTADOS,
      filas: PLANTEL,
    });

    expect(nombreDeArchivo(documento)).toBe('Yako - Rendimiento - Sub-11 - Temporada 2026.pdf');
    expect(documento.portada?.destacado?.valor).toBe('5-2-1');
    expect(tipos(documento)).toEqual(['tablero', 'lideres', 'figura', 'seccion', 'tabla']);
    expect(bloque(documento, 'figura').nombre).toBe('Jacob');
    expect(bloque(documento, 'lideres').items[0]).toMatchObject({
      nombre: 'Jacob',
      valor: '9',
    });

    const tabla = bloque(documento, 'tabla');

    // Quien no jugó queda sin puesto ni números.
    expect(tabla.filas.at(-1)).toEqual(['', '#20 Nuevo', '0', '–', '–', '–', '–', '–', '–', '–']);
    await seRenderiza(documento);
  });

  it('Equipo: un bloque por campeonato, aportes y disciplina', async () => {
    const documento = documentoEquipo({
      equipoNombre: 'Sub-11',
      ambito: 'Temporada 2026',
      titulo: 'Equipo',
      resultados: RESULTADOS,
      campeonatos: [
        {
          nombre: 'Liga del Atlántico',
          resultados: { ...RESULTADOS, partidos: 5 },
          goleador: { nombre: 'Jacob', goles: 6 },
          mvp: { nombre: 'Andrés Muñoz' },
        },
      ],
      filas: PLANTEL,
      totales: {
        goles: 24,
        asistencias: 10,
        tirosAlArco: 40,
        tirosAfuera: 20,
        regates: 15,
        recuperaciones: 30,
        rechazos: 12,
        atajadas: 21,
        penalesAtajados: 1,
        amarillas: 4,
        rojas: 1,
        autogoles: 0,
      },
    });

    const texto = JSON.stringify(documento);

    expect(texto).toContain('Liga del Atlántico');
    expect(texto).toContain('Jacob');
    expect(tipos(documento)).toContain('tarjetas');
    // Cierra con el plantel de mejor a peor, como en Rendimiento.
    expect(documento.bloques.at(-1)).toMatchObject({ tipo: 'tabla', titulo: 'Plantel' });
    expect(bloque(documento, 'tabla').filas.length).toBeGreaterThan(0);
    await seRenderiza(documento);
  });

  it('Partido: marcador por tiempo, línea de goles, figura y tarjetas', async () => {
    const documento = documentoPartido({
      equipoNombre: 'Sub-11',
      partido: partidoDePrueba(),
      ambito: 'vs Tigres · 14/09/2026',
      eventos: EVENTOS_PARTIDO,
      notas: NOTAS_PARTIDO,
      minutoFinal: 50,
      minutos: new Map([['j-Jacob', 50]]),
    });

    expect(documento.titulo).toBe('⚽ Sub-11 3-1 Tigres');
    expect(documento.portada?.marcador?.tiempos).toEqual([
      { rotulo: 'Tiempo 1', propio: 2, rival: 0 },
      { rotulo: 'Tiempo 2', propio: 1, rival: 1 },
    ]);

    const linea = bloque(documento, 'lineaDeTiempo');

    expect(linea.cortes).toEqual([25]);
    expect(linea.goles.map((g) => [g.minuto, g.propio])).toEqual([
      [8, true],
      [19, true],
      [34, false],
      [44, true],
    ]);
    expect(bloque(documento, 'figura')).toMatchObject({ nombre: 'Jacob', nota: '8.5' });
    // El plantel del partido, con minutos porque hubo reloj.
    expect(documento.bloques.at(-1)).toMatchObject({
      tipo: 'tabla',
      titulo: 'Plantel',
      filas: [
        ['🥇', '#10 Jacob', '50', '2', '0', '0', '0', '0', '0', '8.5'],
        ['🥈', '#7 Andrés Muñoz', '0', '1', '1', '1', '0', '0', '0', '7.4'],
      ],
    });
    expect(bloque(documento, 'tarjetas').items).toEqual([
      { tipo: 'amarilla', valor: "31'", rotulo: '#7 Andrés' },
    ]);
    await seRenderiza(documento);
  });

  it('Partido sin reloj ni eventos: solo el marcador, sin tiempos ni línea de goles', async () => {
    const documento = documentoPartido({
      equipoNombre: 'Sub-11',
      partido: partidoDePrueba({ marcadorPropio: 2, marcadorRival: 2 }),
      ambito: 'vs Tigres · 14/09/2026',
      eventos: [],
      notas: [],
      minutoFinal: 0,
      minutos: new Map(),
    });

    expect(documento.portada?.marcador?.tiempos).toEqual([]);
    expect(documento.bloques).toEqual([]);
    await seRenderiza(documento);
  });

  it('Ficha: nombre gigante con dorsal, anillos de ataque y barras', async () => {
    const documento = documentoFicha({
      equipoNombre: 'Sub-11',
      ambito: 'Temporada 2026',
      nombre: 'Jacob',
      dorsal: 10,
      campos: CAMPOS,
      cifras: [{ valor: '8', rotulo: 'Partidos' }],
    });

    expect(documento.titulo).toBe('📊 Jacob #10 — Sub-11');
    expect(documento.portada).toMatchObject({ titulo: 'Jacob', dorsal: '10' });
    expect(bloque(documento, 'anillos').items.map((a) => a.valor)).toEqual(['9', '3', '12', '70%']);
    await seRenderiza(documento);
  });

  it('Ficha de temporada: "de N" junto a los partidos y la tabla por torneo', async () => {
    const torneo = {
      partidos: 5,
      total: 6,
      minutos: 210,
      goles: 6,
      asistencias: 2,
      recuperaciones: 1,
      promedio: 8.1,
    };
    const ficha = (torneos: { nombre: string }[]) =>
      documentoFicha({
        equipoNombre: 'Sub-11',
        ambito: 'Temporada 2026',
        nombre: 'Jacob',
        dorsal: 10,
        campos: CAMPOS,
        cifras: [{ valor: '8', rotulo: 'Partidos', detalle: 'de 10' }],
        torneos: torneos.map((t) => ({ ...torneo, ...t })),
      });

    const dos = ficha([{ nombre: 'Liga del Atlántico' }, { nombre: 'Copa Verano' }]);

    expect(dos.bloques.at(-1)).toMatchObject({
      tipo: 'tabla',
      titulo: 'Por torneo',
      filas: [
        ['Liga del Atlántico', '5 de 6', '210', '6', '2', '1', '8.1'],
        ['Copa Verano', '5 de 6', '210', '6', '2', '1', '8.1'],
      ],
    });
    // Con un solo torneo repetiría la ficha: no va.
    expect(tipos(ficha([{ nombre: 'Liga del Atlántico' }]))).not.toContain('tabla');
    await seRenderiza(dos);
  });

  it('Análisis: página 2 con resumen, fortalezas, meta y la tabla cada 60', async () => {
    const analisis = {
      resumen: 'Jacob jugó los 3 partidos de la Copa Verano (150 minutos).',
      fortalezas: [
        { cifra: '2.3', unidad: "GOLES CADA 60'", texto: 'Su mejor ritmo goleador.' },
        { cifra: '3', unidad: 'APORTES DE GOL', texto: '2 goles y 1 asistencia.' },
        { cifra: '+0.5', unidad: 'RECUPERACIONES', texto: 'Presiona cuando perdemos la pelota.' },
      ],
      mejorar: 'Animarse a probar desde fuera del área.',
      meta: 'Llegar a 3 tiros al arco cada 60 minutos en el próximo torneo.',
    };
    const pagina = (filas: { jugada: string; antes: number; ahora: number; cambio: number }[]) =>
      paginaDeAnalisis({
        equipoNombre: 'Sub-11',
        ambito: 'Copa Verano · 2026',
        esTemporada: false,
        nombre: 'Jacob Pérez',
        analisis,
        comparacion: { anterior: 'Liga', actual: 'Copa Verano', filas },
      });
    const conTabla = pagina([
      { jugada: 'Goles', antes: 1.4, ahora: 2.3, cambio: 0.9 },
      { jugada: 'Tiros', antes: 3, ahora: 2.6, cambio: -0.4 },
    ]);

    expect(conTabla.map((b) => b.tipo)).toEqual([
      'pagina',
      'parrafo',
      'fortalezas',
      'crecer',
      'tabla',
      'nota',
    ]);
    expect(conTabla[0]).toMatchObject({ titulo: 'Jacob', pieIa: true });
    expect(conTabla[1]).toMatchObject({ titulo: 'El torneo de Jacob' });
    expect(conTabla[4]).toMatchObject({
      filas: [
        ['Goles', '1.4', '2.3', '+0.9'],
        ['Tiros', '3.0', '2.6', '−0.4'],
      ],
    });

    // Sin minutos suficientes, el reporte va igual: la tabla pasa a ser una nota.
    const sinTabla = pagina([]);

    expect(sinTabla.map((b) => b.tipo)).not.toContain('tabla');
    const nota = sinTabla.at(-1);

    expect(nota?.tipo === 'nota' && nota.texto).toContain('Todavía no hay minutos');

    const ficha = documentoFicha({
      equipoNombre: 'Sub-11',
      ambito: 'Copa Verano · 2026',
      nombre: 'Jacob Pérez',
      dorsal: 10,
      campos: CAMPOS,
      cifras: [],
    });
    const pdf = await renderizarPdf({ ...ficha, bloques: [...ficha.bloques, ...conTabla] });

    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
    await seRenderiza({ ...ficha, bloques: [...ficha.bloques, ...sinTabla] });
  });

  it('Varias fichas: la primera da la portada y las siguientes van como secciones', () => {
    const una = documentoFicha({
      equipoNombre: 'Sub-11',
      ambito: 'Temporada 2026',
      nombre: 'Jacob',
      dorsal: 10,
      campos: CAMPOS,
      cifras: [],
    });
    const otra = documentoFicha({
      equipoNombre: 'Sub-13',
      ambito: 'Temporada 2026',
      nombre: 'Jacob',
      dorsal: 9,
      campos: CAMPOS,
      cifras: [],
    });
    const junta = documentoFichas([una, otra]);

    expect(junta.portada).toEqual(una.portada);
    expect(junta.encabezado).toBe('Yako');
    expect(junta.bloques).toHaveLength(una.bloques.length + 1 + otra.bloques.length);
    expect(junta.bloques[una.bloques.length]).toMatchObject({
      tipo: 'seccion',
      titulo: '📊 Jacob #9 — Sub-13 · Temporada 2026',
    });
  });

  it('Ranking, minutos, entrenamientos y partidos contra un rival se renderizan', async () => {
    const documentos = [
      documentoRanking('⚽ Goles', 'Sub-11', 'Temporada 2026', [
        { nombre: 'Jacob', dorsal: 10, valor: 9 },
        { nombre: 'Andrés Muñoz', dorsal: 7, valor: 2 },
      ]),
      documentoMinutos({
        equipoNombre: 'Sub-11',
        ambito: 'Temporada 2026',
        posibles: 300,
        avisos: ['2 partidos sin reloj no cuentan.'],
        filas: [{ nombre: 'Jacob', dorsal: 10, minutos: 280, porcentaje: 93 }],
      }),
      documentoEntrenamientos({
        equipoNombre: 'Sub-11',
        temporada: 2026,
        sesiones: 12,
        filas: [
          { nombre: 'Jacob', dorsal: 10, presentes: 11 },
          { nombre: 'Tomás', dorsal: 1, presentes: 0 },
        ],
      }),
      documentoPartidosRival({
        equipoNombre: 'Sub-11',
        ambito: 'Temporada 2026',
        rival: 'Tigres',
        partidos: [
          { fecha: '2026-09-14', propio: 3, rival: 1, competencia: 'Liga del Atlántico' },
          { fecha: '2026-05-02', propio: 0, rival: 2, competencia: null },
        ],
      }),
    ];

    for (const documento of documentos) {
      expect(documento.portada).toBeDefined();
      await seRenderiza(documento);
    }
  });

  it('Ranking ajustado: podio, tabla con la cifra ajustada, poca muestra y la nota', async () => {
    const documento = documentoRankingAjustado('⚽ Goles', 'Sub-11', 'Temporada 2026', 12, {
      medida: 'cada60',
      promedioEquipo: 0.9,
      peso: 120,
      minimo: 120,
      filas: [
        { nombre: 'Jacob', dorsal: 10, valor: 1.6, conteo: 9, muestra: 320 },
        { nombre: 'Andrés Muñoz', dorsal: 7, valor: 1.1, conteo: 2, muestra: 150 },
      ],
      pocaMuestra: [{ nombre: 'Nuevo', dorsal: 20, valor: 6, conteo: 1, muestra: 10 }],
    });

    expect(documento.portada).toMatchObject({
      titulo: 'Goles',
      destacado: { valor: '12', rotulo: 'En total' },
    });
    expect(documento.bloques.map((b) => b.tipo)).toEqual(['lideres', 'tabla', 'seccion', 'nota']);
    const tabla = documento.bloques[1];
    expect(tabla.tipo === 'tabla' && tabla.filas[0]).toEqual([
      '🥇',
      '#10 Jacob',
      '1.6',
      '9',
      "320'",
    ]);
    const pocos = documento.bloques[2];
    expect(pocos.tipo === 'seccion' && pocos.lineas[0]).toContain("1 en 10'");
    await seRenderiza(documento);
  });

  it('Ranking ajustado vacío: avisa que nadie tiene la jugada', async () => {
    const documento = documentoRankingAjustado('🎯 Precisión', 'Sub-11', 'Temporada 2026', 0, {
      medida: 'porcentaje',
      promedioEquipo: 0,
      peso: 5,
      minimo: 5,
      filas: [],
      pocaMuestra: [],
    });

    expect(documento.bloques).toEqual([
      { tipo: 'seccion', lineas: ['Nadie tiene esta jugada cargada todavía.'] },
    ]);
    await seRenderiza(documento);
  });

  it('aTitleCase normaliza nombres y torneos respetando acentos y conectores en español', () => {
    expect(aTitleCase('josé riaño')).toBe('José Riaño');
    expect(aTitleCase('COLOMBIA SOCCER CUP')).toBe('Colombia Soccer Cup');
    expect(aTitleCase('liga del atlántico')).toBe('Liga del Atlántico');
    expect(aTitleCase('sub-11')).toBe('Sub-11');
  });

  it('Ficha: unifica Tiros, incluye Bloqueos y Salidas en Defensa y renderiza bloque Coach IA', async () => {
    const documento = documentoFicha({
      equipoNombre: 'Sub-11',
      ambito: 'Temporada 2026',
      nombre: 'josé riaño',
      dorsal: 10,
      campos: { ...CAMPOS, tirosAlArco: 14, tirosAfuera: 6, bloqueos: 4, salidasCentro: 2 },
      cifras: [{ valor: '8', rotulo: 'Partidos' }],
      coachIa:
        'José tuvo un gran torneo con 9 goles y 4 bloqueos. Sigue liderando el ataque y aportando en recuperación.',
    });

    expect(documento.portada?.titulo).toBe('José Riaño');

    const anilloTiros = bloque(documento, 'anillos').items.find(
      (a) => a.rotulo === 'Tiros al arco',
    );
    const barras = bloque(documento, 'barras');
    const barraTiros = barras.grupos[0].items.find((i) => i.rotulo === 'Tiros');

    expect(anilloTiros?.detalle).toBe('14 de 20');
    expect(barraTiros?.valor).toBe(20);
    expect(barras.grupos[1].items).toEqual(
      expect.arrayContaining([
        { rotulo: 'Bloqueos', valor: 4 },
        { rotulo: 'Salidas', valor: 2 },
      ]),
    );
    const bloqueCoach = bloque(documento, 'coachIa');

    expect(bloqueCoach.titulo).toBe('Coach IA');
    expect(bloqueCoach.texto).toContain('José tuvo un gran torneo');
    await seRenderiza(documento);
  });

  it('formatearFechaEncabezado usa zona horaria Colombia (America/Bogota) en formato DD/MM/YYYY', () => {
    // 2026-12-12 02:00 UTC son las 21:00 del 11/12/2026 en Colombia.
    expect(formatearFechaEncabezado(new Date('2026-12-12T02:00:00Z'))).toBe('11/12/2026');
  });

  it('Ficha: renderiza correctamente un bloque Coach IA extenso truncado a 3 renglones con elipsis', async () => {
    const documento = documentoFicha({
      equipoNombre: 'Sub-11',
      ambito: 'Temporada 2026',
      nombre: 'josé riaño',
      dorsal: 10,
      campos: CAMPOS,
      cifras: [{ valor: '8', rotulo: 'Partidos' }],
      coachIa:
        'José tuvo un torneo sobresaliente participando en casi todas las acciones ofensivas del equipo y aportando mucha intensidad sin balón en cada recuperación de mitad de cancha. Su lectura de juego mejoró notablemente partido a partido, conectando con sus compañeros con pases precisos y rematando con convicción cada vez que pisó el área rival. Como próximo paso conviene sostener la calma en el último toque.',
    });

    await seRenderiza(documento);
  });
});
