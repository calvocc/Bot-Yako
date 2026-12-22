import { competenciaParecida, equipoNombradoEn, esPedidoDePartido } from './pedido-partido';

describe('esPedidoDePartido', () => {
  it.each([
    'partido el sábado contra Halcones, 2 tiempos de 25',
    'Partido mañana vs Deportivo Norte',
    'crea un partido contra Halcones',
    'Créame un amistoso para el domingo',
    '¿Puedes agendar el partido del sábado?',
    'Hola, tenemos partido el 15 de enero contra La Cantera el viernes',
    'nuevo partido contra Boca',
  ])('es un pedido: %s', (texto) => {
    expect(esPedidoDePartido(texto)).toBe(true);
  });

  it.each([
    '¿Cómo nos fue en el partido contra Halcones?',
    'partido contra Halcones, quién hizo los goles',
    'partido del sábado contra Halcones?',
    'crea un análisis del partido contra Halcones',
    'anota gol en el partido contra Halcones',
    '¿En qué minutos nos hacen goles?',
    'cómo va J10 esta temporada',
    'partido',
    '',
  ])('no es un pedido: %s', (texto) => {
    expect(esPedidoDePartido(texto)).toBe(false);
  });
});

describe('equipoNombradoEn', () => {
  const equipos = ['2015', '2015 Azul', '2015 Blanco', 'Sub-11'].map((equipoNombre) => ({
    equipoNombre,
  }));
  const nombre = (texto: string) => equipoNombradoEn(equipos, texto)?.equipoNombre ?? null;

  it('encuentra el equipo aunque lo escriban distinto, y gana el nombre más largo', () => {
    expect(nombre('partido de la sub 11 el sábado')).toBe('Sub-11');
    expect(nombre('partido de la SUB11 contra Halcones')).toBe('Sub-11');
    expect(nombre('partido 2015 azul contra Halcones')).toBe('2015 Azul');
    expect(nombre('partido de la 2015 contra Halcones')).toBe('2015');
  });

  it('el nombre después de "contra" es el rival', () => {
    expect(nombre('partido contra Sub-11 mañana')).toBeNull();
    expect(nombre('partido contra la 2015 azul')).toBeNull();
    expect(nombre('partido de la 2015 azul contra la 2015 blanco')).toBe('2015 Azul');
  });

  it('si puede ser más de uno, no elige', () => {
    expect(nombre('partido de 2015 azul y 2015 blanco')).toBeNull();
    expect(
      equipoNombradoEn([{ equipoNombre: 'Sub-11' }, { equipoNombre: 'Sub 11' }], 'la sub-11'),
    ).toBeNull();
  });
});

describe('competenciaParecida', () => {
  const lista = ['Torneo DBS', 'Copa Norte', 'Liga Norte', 'Copa Pibes 2026'].map((nombre) => ({
    nombre,
  }));
  const parecida = (texto: string) => competenciaParecida(lista, texto)?.nombre ?? null;

  it('reconoce la que ya existe aunque falte o sobre una palabra genérica', () => {
    expect(parecida('dbs')).toBe('Torneo DBS');
    expect(parecida('Copa DBS torneo')).toBe('Torneo DBS');
    expect(parecida('la copa norte')).toBe('Copa Norte');
  });

  it('no adivina entre dos ni junta ediciones distintas', () => {
    expect(parecida('norte')).toBeNull();
    expect(parecida('Copa Pibes 2027')).toBeNull();
    expect(parecida('Relámpago')).toBeNull();
    expect(parecida('la')).toBeNull();
  });
});
