import {
  consultaDeTexto,
  esBaja,
  esBajaAnuncios,
  esCortesia,
  esSaludo,
  mencionados,
} from './consultas-texto';

describe('lo que se entiende sin la IA', () => {
  it.each([
    ['¿Cuándo juega Liam?', 'proximo'],
    ['A qué hora es el partido', 'proximo'],
    ['próximo partido', 'proximo'],
    ['Último resultado', 'ultimo'],
    ['¿Cuánto debo?', 'pagos'],
    ['ya pagué la mensualidad?', 'pagos'],
    ['¿Contra quién jugó el último partido?', null],
    ['¿Qué debo practicar para el próximo partido?', null],
    ['¿Cuántos goles lleva?', null],
  ])('%s → %s', (texto, esperado) => {
    expect(consultaDeTexto(texto)).toBe(esperado);
  });

  it('«no más anuncios» no es lo mismo que «no más avisos»', () => {
    const anuncios = ['No más anuncios', 'no quiero más publicidad', 'quitar los anuncios'];
    expect(anuncios.map((t) => [esBajaAnuncios(t), esBaja(t)])).toEqual(
      anuncios.map(() => [true, false]),
    );
    expect(['No más avisos', 'parar', '¿qué anuncios hay?'].some(esBajaAnuncios)).toBe(false);
  });

  it('reconoce saludos y cortesías, pero no una pregunta que empieza con hola', () => {
    expect(['Hola!', 'buenas tardes', 'MENÚ', 'Hola, buenas tardes'].every(esSaludo)).toBe(true);
    expect(esSaludo('Hola, ¿cuántos goles lleva?')).toBe(false);
    expect(['Gracias 🙏', 'ok', '👍'].every(esCortesia)).toBe(true);
    expect(['', '?', 'gracias, ¿y cuántos goles?'].some(esCortesia)).toBe(false);
  });

  it('encuentra a quién nombra, sin confundir partes de una palabra', () => {
    const ninos = [{ nombre: 'Sara Ríos' }, { nombre: 'Líam Ríos' }];
    expect(mencionados('¿Cómo va liam?', ninos)).toEqual([ninos[1]]);
    expect(mencionados('¿Se comparara?', ninos)).toEqual([]);
  });
});
