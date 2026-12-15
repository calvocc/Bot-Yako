import { validarFotoUrl } from './familia.service';
import {
  celularOculto,
  coincide,
  normalizarCelular,
  paginar,
  plano,
  promedioAsistencia,
} from './panel';
import { pestanaDe } from './panel.service';

describe('normalizarCelular', () => {
  it.each([
    ['310 123 4567', '+573101234567'],
    ['3101234567', '+573101234567'],
    ['+57 310-123-4567', '+573101234567'],
    ['573101234567', '+573101234567'],
    ['(310) 123.45.67', '+573101234567'],
    ['+1 305 555 0100', '+13055550100'],
  ])('%s → %s', (entrada, esperado) => {
    expect(normalizarCelular(entrada)).toBe(esperado);
  });

  it.each(['', '123', '6011234567', '+57 601 123 4567', 'llámame', '+0123456789'])(
    'rechaza %p',
    (entrada) => {
      expect(normalizarCelular(entrada)).toBeNull();
    },
  );
});

describe('búsqueda', () => {
  it('ignora tildes, mayúsculas, espacios y guiones', () => {
    expect(plano('Sub-11 B')).toBe('sub11b');
    expect(coincide('sub 11', 'SUB-11 B')).toBe(true);
    expect(coincide('mendez', 'Prof. Laura Méndez')).toBe(true);
    expect(coincide('norte', 'Sub-7', 'Sede Centro')).toBe(false);
  });

  it('sin búsqueda, todo coincide', () => {
    expect(coincide(undefined, 'x')).toBe(true);
    expect(coincide('  ', null)).toBe(true);
  });

  it('busca en varios campos y salta los vacíos', () => {
    expect(coincide('4567', null, 'Diana', '+573101234567')).toBe(true);
  });
});

describe('celularOculto', () => {
  it('muestra solo el inicio y el final', () => {
    expect(celularOculto('+573102342281')).toBe('+57 310 ••• 2281');
    expect(celularOculto('+13055550100')).toBe('+•••••••0100');
  });
});

describe('paginar', () => {
  const lista = Array.from({ length: 60 }, (_, i) => i);

  it('corta en páginas de 25', () => {
    const p = paginar(lista, 2);
    expect(p.items).toEqual(lista.slice(25, 50));
    expect(p).toMatchObject({ pagina: 2, total: 60, paginas: 3, porPagina: 25 });
  });

  it('una página fuera de rango da la última o la primera', () => {
    expect(paginar(lista, 99).pagina).toBe(3);
    expect(paginar(lista, 0).pagina).toBe(1);
  });

  it('una lista vacía tiene una página vacía', () => {
    expect(paginar([], 1)).toMatchObject({ items: [], pagina: 1, paginas: 1, total: 0 });
  });
});

describe('pestanaDe', () => {
  it('separa activos, salida programada e inactivos', () => {
    expect(pestanaDe({ estado: 'activo', inactivacionProgramadaPara: null })).toBe('activos');
    expect(pestanaDe({ estado: 'activo', inactivacionProgramadaPara: '2026-12-31' })).toBe(
      'salida',
    );
    expect(pestanaDe({ estado: 'inactivo', inactivacionProgramadaPara: null })).toBe('inactivos');
  });
});

describe('promedioAsistencia', () => {
  it('es null sin sesiones o sin plantilla', () => {
    expect(promedioAsistencia(0, 0, 10)).toBeNull();
    expect(promedioAsistencia(0, 4, 0)).toBeNull();
  });

  it('redondea presentes sobre sesiones × plantilla', () => {
    expect(promedioAsistencia(31, 4, 10)).toBe(78);
  });

  it('nunca pasa de 100 aunque los datos no cuadren', () => {
    expect(promedioAsistencia(15, 1, 10)).toBe(100);
  });
});

describe('validarFotoUrl', () => {
  it('acepta URLs https válidas', () => {
    expect(validarFotoUrl('https://cdn.yako.app/fotos/nino-1.jpg')).toBe(
      'https://cdn.yako.app/fotos/nino-1.jpg',
    );
  });

  it.each([
    '',
    '   ',
    'http://inseguro.com/a.jpg',
    'javascript:alert(1)',
    'data:image/png;base64,x',
  ])('rechaza %p', (url) => {
    expect(validarFotoUrl(url)).toBeNull();
  });
});
