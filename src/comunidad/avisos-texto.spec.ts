import {
  type ContenidoAviso,
  cuandoEscribir,
  diaPorResumir,
  esDeNoche,
  mensajeDelDia,
  mensajeDePartido,
  textoEnYako,
} from './avisos-texto';

const enColombia = (hora: string, dia = '2026-12-13') => new Date(`${dia}T${hora}:00-05:00`);
type Partido = Extract<ContenidoAviso, { tipo: 'partido' }>;

const tomas = {
  nombre: 'Tomás',
  hechos: ['1 gol', '4 recuperaciones', '1 amarilla'],
  nivel: 'Estrella' as string | null,
  logros: [] as string[],
};
const partido = (cambios: Partial<Partido> = {}): Partido => ({
  tipo: 'partido',
  equipo: 'Semillas',
  rival: 'Deportivo Norte',
  marcador: { propio: 3, rival: 1 },
  hijos: [tomas],
  ...cambios,
});
const normal = { anoche: false, corregido: false };

describe('las horas', () => {
  it('desde las 9 p. m. espera a las 8 a. m.', () => {
    expect(esDeNoche(enColombia('20:59'))).toBe(false);
    expect(cuandoEscribir(enColombia('20:59'))).toEqual(enColombia('20:59'));
    expect(cuandoEscribir(enColombia('21:00'))).toEqual(enColombia('08:00', '2026-12-14'));
    expect(cuandoEscribir(enColombia('01:30'))).toEqual(enColombia('08:00'));
    expect(esDeNoche(enColombia('08:00'))).toBe(false);
  });

  it('resume de 7 p. m. a 7 p. m., y hasta las 8 a. m. se pone al día', () => {
    expect(diaPorResumir(enColombia('18:59'))).toBeNull();
    expect(diaPorResumir(enColombia('09:00'))).toBeNull();
    const hoy = {
      fecha: '2026-12-13',
      desde: enColombia('19:00', '2026-12-12'),
      hasta: enColombia('19:00'),
    };
    expect(diaPorResumir(enColombia('19:00'))).toEqual(hoy);
    expect(diaPorResumir(enColombia('00:10', '2026-12-14'))).toEqual(hoy);
    expect(diaPorResumir(enColombia('08:05', '2026-12-14'))).toEqual(hoy);
  });
});

describe('el partido', () => {
  it('por Telegram', () => {
    expect(mensajeDePartido(partido(), normal)).toBe(
      '⚽ Semillas 3–1 Deportivo Norte\nTomás: 1 gol, 4 recuperaciones y 1 amarilla.\n🏅 Subió a Estrella.',
    );
  });

  it('dice si fue anoche y si se corrigió', () => {
    const c = partido({ hijos: [{ ...tomas, nivel: null }] });
    expect(mensajeDePartido(c, { anoche: true, corregido: true })).toBe(
      '⚽ Anoche: Semillas 3–1 Deportivo Norte\nTomás: 1 gol, 4 recuperaciones y 1 amarilla.\nEl entrenador corrigió este partido.',
    );
  });

  it('ofrece el muro al final, antes de decir que se corrigió', () => {
    const c = partido({ hijos: [{ ...tomas, nivel: null }] });
    const lineas = (muro: 'subir' | 'ver' | 'autorizar' | null) =>
      mensajeDePartido(c, { anoche: false, corregido: true, muro }).split('\n').slice(2);
    expect(lineas('subir')).toEqual([
      '',
      'El resumen ya está en el muro del equipo. ¿Tomaste fotos? Súbelas y comparte los mejores momentos con todos.',
      'El entrenador corrigió este partido.',
    ]);
    expect(lineas('ver')[1]).toBe('El resumen ya está en el muro del equipo.');
    expect(lineas('autorizar')[1]).toBe(
      'Autoriza el muro para ver el resumen del equipo y subir fotos.',
    );
    expect(lineas(null)).toEqual(['El entrenador corrigió este partido.']);
    // En corrección no se manda nada, tampoco la invitación.
    expect(mensajeDePartido(partido({ marcador: null }), { ...normal, muro: 'subir' })).toBe('');
  });

  it('con dos hermanos, uno por línea y con nombre en lo que ganaron', () => {
    const sara = { nombre: 'Sara', hechos: ['1 gol'], nivel: null, logros: ['Primer gol', 'Muro'] };
    expect(mensajeDePartido(partido({ hijos: [tomas, sara] }), normal).split('\n')).toEqual([
      '⚽ Semillas 3–1 Deportivo Norte',
      'Tomás: 1 gol, 4 recuperaciones y 1 amarilla.',
      'Sara: 1 gol.',
      '🏅 Tomás subió a Estrella.',
      '🏅 Sara ganó las insignias Primer gol y Muro.',
    ]);
  });

  it('si no jugó, solo el resultado; en corrección, nada', () => {
    const c = partido({ hijos: [{ ...tomas, hechos: [], nivel: null }] });
    expect(mensajeDePartido(c, normal)).toBe('⚽ Semillas 3–1 Deportivo Norte');
    expect(textoEnYako(c, 'familia').texto).toBe('');
    expect(mensajeDePartido(partido({ marcador: null }), normal)).toBe('');
  });

  it('en la lista, para la familia y para el niño', () => {
    expect(textoEnYako(partido(), 'familia')).toEqual({
      titulo: 'Semillas le ganó a Deportivo Norte',
      texto: 'Tomás: 1 gol, 4 recuperaciones y 1 amarilla. Subió a Estrella.',
    });
    expect(textoEnYako(partido({ hijos: [{ ...tomas, hechos: ['1 gol'] }] }), 'jugador')).toEqual({
      titulo: 'Le ganaron a Deportivo Norte',
      texto: 'Hiciste 1 gol. ¡Subiste a Estrella!',
    });
    const titulo = (propio: number, rival: number, cara: 'familia' | 'jugador') =>
      textoEnYako(partido({ marcador: { propio, rival } }), cara).titulo;
    expect(titulo(0, 2, 'familia')).toBe('Semillas perdió con Deportivo Norte');
    expect(titulo(0, 2, 'jugador')).toBe('Perdieron con Deportivo Norte');
    expect(titulo(1, 1, 'familia')).toBe('Semillas empató con Deportivo Norte');
    expect(textoEnYako(partido({ marcador: null }), 'familia').texto).toContain('corrigiendo');
  });
});

describe('el resumen del día', () => {
  const fotos: ContenidoAviso = {
    tipo: 'fotos',
    rival: 'Deportivo Norte',
    total: 6,
    hijos: [{ nombre: 'Tomás', sale: 2 }],
  };
  const reacciones = (total: number, nombres: string[]): ContenidoAviso => ({
    tipo: 'reacciones',
    total,
    hijos: [{ nombre: 'Tomás', total, nombres }],
  });

  it('junta fotos y reacciones en un mensaje, y sin nada no dice nada', () => {
    const c = [fotos, reacciones(5, ['Rosa (abuela)', 'Familia de Mateo S.', 'Andrés Polo'])];
    expect(mensajeDelDia(c, true)).toBe(
      'Lo de hoy en el muro\n📷 6 fotos nuevas contra Deportivo Norte. Tomás sale en 2.\n👏 5 personas reaccionaron a lo de Tomás: Rosa (abuela), Familia de Mateo S. y 3 más.',
    );
    expect(mensajeDelDia([fotos], false)).toMatch(/^Lo de ayer/);
    expect(mensajeDelDia([], true)).toBe('');
  });

  it('nombra a todos si son pocos y no inventa si no se puede decir quién', () => {
    expect(textoEnYako(reacciones(3, ['A', 'B', 'C']), 'familia').texto).toBe('A, B y C.');
    expect(textoEnYako(reacciones(1, ['A']), 'familia')).toEqual({
      titulo: '1 persona reaccionó a lo de Tomás',
      texto: 'A.',
    });
    expect(textoEnYako(reacciones(2, []), 'familia').texto).toBe('');
    expect(mensajeDelDia([reacciones(2, [])], true)).toMatch(/a lo de Tomás\.$/);
  });

  it('con dos hijos va el número de cada uno', () => {
    const c: ContenidoAviso = {
      tipo: 'reacciones',
      total: 7,
      hijos: [
        { nombre: 'Tomás', total: 5, nombres: ['A'] },
        { nombre: 'Sara', total: 2, nombres: [] },
      ],
    };
    expect(textoEnYako(c, 'familia')).toEqual({
      titulo: '7 personas reaccionaron a lo de tus hijos',
      texto: 'Tomás: 5. Sara: 2.',
    });
  });

  it('al niño no le dice quién reaccionó', () => {
    expect(textoEnYako(reacciones(5, ['Rosa']), 'jugador')).toEqual({
      titulo: '5 personas reaccionaron a lo tuyo',
      texto: 'Mira qué emoji pusieron.',
    });
    expect(textoEnYako(fotos, 'jugador').texto).toBe('Sales en 2.');
  });
});
