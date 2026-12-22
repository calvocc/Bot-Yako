import {
  describirFecha,
  describirFechaConDia,
  inicioDelDiaLocal,
  parsearFecha,
  parsearFechaHablada,
  sumarDias,
} from './fechas';

const HOY = '2026-09-06';

describe('parsearFecha', () => {
  it('entiende las palabras de todos los días', () => {
    expect(parsearFecha('hoy', HOY)).toBe(HOY);
    expect(parsearFecha('  AYER ', HOY)).toBe('2026-09-05');
    expect(parsearFecha('mañana', HOY)).toBe('2026-09-07');
  });

  it('acepta día y mes en cualquier separador', () => {
    expect(parsearFecha('12-10', HOY)).toBe('2026-10-12');
    expect(parsearFecha('12/10', HOY)).toBe('2026-10-12');
    expect(parsearFecha('3 . 9', HOY)).toBe('2026-09-03');
  });

  it('elige el año más cercano al cruzar diciembre', () => {
    // Escrito el 28 de diciembre, "05-01" es enero del año que viene.
    expect(parsearFecha('05-01', '2026-12-28')).toBe('2027-01-05');
    // Y escrito el 2 de enero, "28-12" es diciembre del año pasado.
    expect(parsearFecha('28-12', '2027-01-02')).toBe('2026-12-28');
  });

  it('respeta el año cuando viene escrito', () => {
    expect(parsearFecha('12-10-2024', HOY)).toBe('2024-10-12');
    expect(parsearFecha('12-10-24', HOY)).toBe('2024-10-12');
  });

  it('rechaza lo que no es una fecha', () => {
    expect(parsearFecha('el domingo', HOY)).toBeNull();
    expect(parsearFecha('31-02', HOY)).toBeNull();
    expect(parsearFecha('12-13', HOY)).toBeNull();
    expect(parsearFecha('', HOY)).toBeNull();
  });
});

describe('describirFecha', () => {
  it('usa palabras para los días cercanos', () => {
    expect(describirFecha(HOY, HOY)).toBe('hoy');
    expect(describirFecha(sumarDias(HOY, -1), HOY)).toBe('ayer');
  });

  it('agrega el año solo cuando es otro', () => {
    expect(describirFecha('2026-10-12', HOY)).toBe('12 oct');
    expect(describirFecha('2025-10-12', HOY)).toBe('12 oct 2025');
  });
});

describe('inicioDelDiaLocal', () => {
  it('es la medianoche de Colombia, no la del servidor (UTC)', () => {
    // 12/12 a las 10 p. m. en Bogotá: el día empezó el 12 a las 00:00 (-05:00).
    expect(inicioDelDiaLocal(new Date('2026-12-13T03:00:00Z')).toISOString()).toBe(
      '2026-12-12T05:00:00.000Z',
    );
    expect(inicioDelDiaLocal(new Date('2026-12-13T06:00:00Z')).toISOString()).toBe(
      '2026-12-13T05:00:00.000Z',
    );
  });
});

describe('parsearFechaHablada', () => {
  // Martes.
  const MARTES = '2026-12-22';
  const leer = (texto: string, pasado = false) => parsearFechaHablada(texto, MARTES, pasado);

  it.each([
    ['el sábado', '2026-12-26'],
    ['Sabado', '2026-12-26'],
    ['este sábado en la mañana', '2026-12-26'],
    ['el próximo domingo a las 9:30 am', '2026-12-27'],
    ['mañana', '2026-12-23'],
    ['mañana por la mañana', '2026-12-23'],
    ['hoy a las 4', '2026-12-22'],
    ['pasado mañana', '2026-12-24'],
    ['antier', '2026-12-20'],
    ['15 de enero', '2027-01-15'],
    ['15 de enero de 2028', '2028-01-15'],
    ['el 3 feb', '2027-02-03'],
    ['sábado 26', '2026-12-26'],
    ['sábado 26 de diciembre', '2026-12-26'],
    ['el 2', '2027-01-02'],
    ['12/01', '2027-01-12'],
    ['sábado pasado', '2026-12-19'],
    ['el próximo martes', '2026-12-29'],
  ])('%s → %s', (texto, esperado) => {
    expect(leer(texto)).toBe(esperado);
  });

  it('si el partido ya se jugó, el día es el anterior', () => {
    expect(leer('el sábado', true)).toBe('2026-12-19');
    expect(leer('el 20', true)).toBe('2026-12-20');
  });

  it.each([
    'el martes',
    'en ocho días',
    'sábado en ocho',
    'el sábado de la otra semana',
    'sábado 27',
    'domingo 26 de diciembre',
    '31 de febrero',
    'el fin de semana',
    'pronto',
    '',
  ])('lo ambiguo o contradictorio se pregunta: %s', (texto) => {
    expect(leer(texto)).toBeNull();
  });
});

describe('describirFechaConDia', () => {
  it('siempre dice el día de la semana', () => {
    expect(describirFechaConDia('2026-12-26', '2026-12-22')).toBe('sábado 26 dic');
    expect(describirFechaConDia('2026-12-23', '2026-12-22')).toBe('mañana, miércoles 23 dic');
    expect(describirFechaConDia('2027-01-02', '2026-12-22')).toBe('sábado 2 ene 2027');
  });
});
