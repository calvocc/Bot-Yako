import { calcularSaldo, mesSiguiente, nivelDe } from './bolsa-whatsapp.service';
import { esBaja, pideAvisos } from './consultas-texto';
import { type ClavePlantilla, dato, PLANTILLAS, textoDePlantilla } from './plantillas';
import { mapearEstados } from './whatsapp.mapper';

describe('la bolsa de mensajes', () => {
  const base = { activo: true, ninos: 40, porNino: 50, usados: 1240, hoy: '2026-12-23' };

  it('son los niños activos por el valor configurado, y vuelve a empezar el día 1', () => {
    expect(calcularSaldo(base)).toMatchObject({ total: 2000, quedan: 760, reinicia: '2027-01-01' });
    expect(calcularSaldo({ ...base, ninos: 10 })).toMatchObject({ total: 500, quedan: 0 });
    expect(mesSiguiente('2026-09-30')).toBe('2026-10-01');
  });

  it('avisa al 80 % y al acabarse, no a quien no la usa', () => {
    expect(nivelDe({ total: 100, usados: 79 })).toBeNull();
    expect(nivelDe({ total: 100, usados: 80 })).toBe('casi');
    expect(nivelDe({ total: 100, usados: 100 })).toBe('agotado');
    expect(nivelDe({ total: 0, usados: 0 })).toBeNull();
  });
});

describe('las plantillas', () => {
  it.each(Object.values(PLANTILLAS))('$nombre cumple lo que pide Meta', (p) => {
    const huecos = p.cuerpo.match(/\{\{\d\}\}/g) ?? [];
    expect(huecos).toEqual(p.ejemplo.map((_, i) => `{{${i + 1}}}`));
    expect(p.cuerpo).not.toMatch(/^\{\{|\}\}$|\}\}\s*\{\{/);
    const palabras = p.cuerpo.replace(/\{\{\d\}\}/g, '').match(/[\p{L}\d]+/gu) ?? [];
    expect(palabras.length).toBeGreaterThanOrEqual(huecos.length * 3);
    expect(p.boton.length).toBeLessThanOrEqual(25);
    expect(p.cuerpo.length + 160 * huecos.length).toBeLessThanOrEqual(1024);
    expect(p.nombre).toMatch(/^[a-z_]+$/);
  });

  it('se leen como se aprobaron, sin la frase del botón', () => {
    const leer = (clave: ClavePlantilla) => textoDePlantilla(clave, PLANTILLAS[clave].ejemplo);
    expect(leer('partido')).toBe(
      'El partido del equipo de Tomás terminó: Semillas FC 3–1 Tigres. La nota de Tomás fue 7,8 de 10 y su promedio de la temporada es 7,4.',
    );
    expect(leer('partido_sin_nota')).toBe(
      'El partido del equipo de Tomás terminó: Semillas FC 3–1 Tigres. Este es el resultado final.',
    );
    expect(leer('comunicado_cambio')).toBe(
      'El entrenamiento de Tomás en Semillas FC cambió. Será el sábado 9 de enero a las 10:00 a. m., en Cancha El Tunal, por lluvia.',
    );
  });

  it('un dato va en una sola línea, sin cortar palabras ni quedar vacío', () => {
    expect(dato(' Hola\n\n a    todos\t ')).toBe('Hola a todos');
    expect(dato('  \n')).toBe('-');
    expect(dato('Nos vemos el sábado', 14)).toBe('Nos vemos el…');
    expect(dato('x'.repeat(900))).toHaveLength(160);
  });
});

describe('lo que escribe la familia', () => {
  it('apaga los avisos, sin confundirse con una pregunta', () => {
    for (const t of ['No más avisos', 'PARAR', 'stop.', 'baja', 'no quiero más mensajes por favor'])
      expect([t, esBaja(t)]).toEqual([t, true]);
    for (const t of ['¿Quién dio de baja a Liam?', 'quiero avisos', 'más avisos', 'no'])
      expect([t, esBaja(t)]).toEqual([t, false]);
    expect(['avisos', 'Activar avisos', 'quiero recibir avisos'].every(pideAvisos)).toBe(true);
    expect(pideAvisos('no más avisos')).toBe(false);
  });
});

it('lee los estados de entrega solo de nuestro número', () => {
  const cuerpo = (numero: string) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: numero },
              statuses: [
                { id: 'a', status: 'delivered', pricing: { billable: false } },
                { id: 'b', status: 'failed', errors: [{ code: 131047 }] },
                { id: 'c', status: 'otro' },
              ],
            },
          },
        ],
      },
    ],
  });
  expect(mapearEstados(cuerpo('55'), '55')).toEqual([
    { mensajeId: 'a', estado: 'entregado', cobrado: false, codigo: null },
    { mensajeId: 'b', estado: 'fallido', cobrado: true, codigo: 131047 },
  ]);
  expect(mapearEstados(cuerpo('66'), '55')).toEqual([]);
});
