import { leerLista, leerRenglon } from './lista-pegada';

const HOY = '2026-12-30';

describe('leerRenglon', () => {
  it('lee nombre, dorsal, acudiente y celular', () => {
    expect(leerRenglon('Jacob Rojas, 10, Diana Rojas, 300 555 0142', HOY)).toEqual({
      nombre: 'Jacob Rojas',
      dorsal: 10,
      fechaNacimiento: null,
      fechaNoValida: null,
      acudiente: { nombre: 'Diana Rojas', celular: '+573005550142' },
      acudienteIncompleto: null,
    });
  });

  it.each([
    ['Samuel Ortiz', null],
    ['Samuel Ortiz, 4', 4],
    ['Samuel Ortiz 4', 4],
    ['4 Samuel Ortiz', 4],
    ['4. Samuel Ortiz', null],
    ['3) Samuel Ortiz, 4', 4],
    ['- Samuel Ortiz\t4', 4],
    ['Samuel Ortiz, #0', 0],
  ])('«%s»: dorsal %s', (linea, dorsal) => {
    expect(leerRenglon(linea, HOY)).toMatchObject({ nombre: 'Samuel Ortiz', dorsal });
  });

  it('reconoce los campos por lo que son, en cualquier orden', () => {
    expect(leerRenglon('Jacob Rojas\t12/04/2016\tDiana Rojas\t+57 300-555-0142\t10', HOY)).toEqual({
      nombre: 'Jacob Rojas',
      dorsal: 10,
      fechaNacimiento: '2016-04-12',
      fechaNoValida: null,
      acudiente: { nombre: 'Diana Rojas', celular: '+573005550142' },
      acudienteIncompleto: null,
    });
    expect(leerRenglon('Jacob Rojas, 10, Diana Rojas 3005550142', HOY)?.acudiente).toEqual({
      nombre: 'Diana Rojas',
      celular: '+573005550142',
    });
  });

  it('no pierde un acudiente a medias', () => {
    expect(leerRenglon('Jacob, 10, Diana', HOY)?.acudienteIncompleto).toEqual({
      nombre: 'Diana',
      celular: '',
    });
    expect(leerRenglon('Jacob, 10, Diana, 30055501', HOY)?.acudienteIncompleto).toEqual({
      nombre: 'Diana',
      celular: '30055501',
    });
    expect(leerRenglon('Jacob, 10, 300 555 0142', HOY)?.acudienteIncompleto).toEqual({
      nombre: '',
      celular: '300 555 0142',
    });
  });

  it.each([
    'Jacob Rojas, 2016-04-12, Diana Rojas, 3005550142',
    'Jacob Rojas, 12/04/16, Diana Rojas, 3005550142',
    'Jacob Rojas 12/04/2016, 1023456789, Diana Rojas, 3005550142',
  ])('«%s»: ni la fecha ni el documento son el celular', (linea) => {
    expect(leerRenglon(linea, HOY)).toMatchObject({
      nombre: 'Jacob Rojas',
      fechaNacimiento: '2016-04-12',
      acudiente: { nombre: 'Diana Rojas', celular: '+573005550142' },
    });
  });

  it.each(['31/02/2016', '12/04/1950', '2030-01-01'])(
    'la fecha %s no sirve: se avisa y no queda en el nombre',
    (fecha) => {
      for (const linea of [`Jacob, ${fecha}, 10`, `Jacob ${fecha}, 10`]) {
        expect(leerRenglon(linea, HOY)).toMatchObject({
          nombre: 'Jacob',
          dorsal: 10,
          fechaNacimiento: null,
          fechaNoValida: fecha,
          acudienteIncompleto: null,
        });
      }
    },
  );

  it('un renglón sin nombre no es un jugador', () => {
    expect(leerRenglon('', HOY)).toBeNull();
    expect(leerRenglon('10', HOY)).toBeNull();
    expect(leerRenglon(' , , ', HOY)).toBeNull();
  });
});

describe('leerLista', () => {
  it('salta los renglones vacíos y el encabezado de Excel', () => {
    const lista = leerLista(
      'Nombre\tDorsal\tAcudiente\r\nEmilio Castro\t1\r\n\r\nMateo Ruiz\t10',
      HOY,
    );

    expect(lista.map((r) => r.nombre)).toEqual(['Emilio Castro', 'Mateo Ruiz']);
  });

  it('la columna de numeración no es el dorsal', () => {
    const dorsales = (texto: string) => leerLista(texto, HOY).map((r) => r.dorsal);

    expect(dorsales('N°\tNombre\tDorsal\n1\tJacob Rojas\t10\n2\tMateo Ruiz\t7')).toEqual([10, 7]);
    expect(dorsales('1\tJacob\n2\tMateo\n3\tLeo')).toEqual([null, null, null]);
    // Sin seguir la cuenta, sí son dorsales.
    expect(dorsales('10\tJacob\n7\tMateo\n3\tLeo')).toEqual([10, 7, 3]);
  });
});
