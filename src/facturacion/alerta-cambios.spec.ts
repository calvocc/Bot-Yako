import {
  debeNotificarAlerta,
  detectarCambiosRepetidos,
  type RegistroCambioEstado,
} from './alerta-cambios';

function registro(
  parcial: Partial<RegistroCambioEstado> & {
    accion: RegistroCambioEstado['accion'];
    fecha: string;
    creadoEnMs: number;
  },
): RegistroCambioEstado {
  return {
    academiaId: 'ac-1',
    academiaNombre: 'Academia Norte',
    personaId: 'p-1',
    personaNombre: 'Juan',
    ...parcial,
  };
}

describe('detectarCambiosRepetidos', () => {
  it('no alerta por el ciclo normal de alta, baja y un regreso', () => {
    const registros = [
      registro({ accion: 'activar', fecha: '2027-01-05', creadoEnMs: 1 }), // alta inicial (no cuenta)
      registro({ accion: 'programar_inactivacion', fecha: '2027-01-25', creadoEnMs: 2 }), // 1
      registro({ accion: 'inactivar', fecha: '2027-01-31', creadoEnMs: 3 }), // sistema (no cuenta)
      registro({ accion: 'activar', fecha: '2027-02-03', creadoEnMs: 4 }), // 2 (regreso)
    ];

    expect(detectarCambiosRepetidos(registros, '2027-03-01')).toEqual([]);
  });

  it('alerta cuando un niño acumula 3 o más cambios manuales en 90 días', () => {
    const registros = [
      registro({ accion: 'activar', fecha: '2027-01-03', creadoEnMs: 1 }), // alta
      registro({ accion: 'programar_inactivacion', fecha: '2027-01-25', creadoEnMs: 2 }), // 1
      registro({ accion: 'inactivar', fecha: '2027-01-31', creadoEnMs: 3 }), // sistema
      registro({ accion: 'activar', fecha: '2027-02-02', creadoEnMs: 4 }), // 2
      registro({ accion: 'programar_inactivacion', fecha: '2027-02-27', creadoEnMs: 5 }), // 3
    ];

    expect(detectarCambiosRepetidos(registros, '2027-03-01')).toEqual([
      {
        academiaId: 'ac-1',
        academiaNombre: 'Academia Norte',
        ninos: [{ personaId: 'p-1', nombre: 'Juan', cambios: 3 }],
        totalCambios: 3,
      },
    ]);
  });

  it('ignora cambios anteriores a la ventana de 90 días pero respeta el alta histórica', () => {
    const registros = [
      registro({ accion: 'activar', fecha: '2026-06-01', creadoEnMs: 1 }), // alta histórica
      registro({ accion: 'programar_inactivacion', fecha: '2026-10-15', creadoEnMs: 2 }), // fuera de ventana
      registro({ accion: 'activar', fecha: '2027-01-10', creadoEnMs: 3 }), // 1 en ventana
      registro({ accion: 'programar_inactivacion', fecha: '2027-01-28', creadoEnMs: 4 }), // 2 en ventana
      registro({ accion: 'cancelar_inactivacion', fecha: '2027-01-29', creadoEnMs: 5 }), // 3 en ventana
    ];

    const alertas = detectarCambiosRepetidos(registros, '2027-03-01');
    expect(alertas).toHaveLength(1);
    expect(alertas[0].ninos).toEqual([{ personaId: 'p-1', nombre: 'Juan', cambios: 3 }]);
  });

  it('agrupa y ordena múltiples academias y niños de mayor a menor cantidad de cambios', () => {
    const registros = [
      registro({
        academiaId: 'ac-1',
        academiaNombre: 'Alfa',
        personaId: 'p-1',
        personaNombre: 'Lucas',
        accion: 'activar',
        fecha: '2026-12-01',
        creadoEnMs: 1,
      }),
      registro({
        academiaId: 'ac-1',
        academiaNombre: 'Alfa',
        personaId: 'p-1',
        personaNombre: 'Lucas',
        accion: 'programar_inactivacion',
        fecha: '2027-01-20',
        creadoEnMs: 2,
      }),
      registro({
        academiaId: 'ac-1',
        academiaNombre: 'Alfa',
        personaId: 'p-1',
        personaNombre: 'Lucas',
        accion: 'cancelar_inactivacion',
        fecha: '2027-01-21',
        creadoEnMs: 3,
      }),
      registro({
        academiaId: 'ac-1',
        academiaNombre: 'Alfa',
        personaId: 'p-1',
        personaNombre: 'Lucas',
        accion: 'programar_inactivacion',
        fecha: '2027-01-25',
        creadoEnMs: 4,
      }),
      registro({
        academiaId: 'ac-2',
        academiaNombre: 'Beta',
        personaId: 'p-2',
        personaNombre: 'Mateo',
        accion: 'activar',
        fecha: '2026-12-01',
        creadoEnMs: 1,
      }),
      registro({
        academiaId: 'ac-2',
        academiaNombre: 'Beta',
        personaId: 'p-2',
        personaNombre: 'Mateo',
        accion: 'programar_inactivacion',
        fecha: '2027-01-10',
        creadoEnMs: 2,
      }),
      registro({
        academiaId: 'ac-2',
        academiaNombre: 'Beta',
        personaId: 'p-2',
        personaNombre: 'Mateo',
        accion: 'cancelar_inactivacion',
        fecha: '2027-01-11',
        creadoEnMs: 3,
      }),
      registro({
        academiaId: 'ac-2',
        academiaNombre: 'Beta',
        personaId: 'p-2',
        personaNombre: 'Mateo',
        accion: 'programar_inactivacion',
        fecha: '2027-01-12',
        creadoEnMs: 4,
      }),
      registro({
        academiaId: 'ac-2',
        academiaNombre: 'Beta',
        personaId: 'p-2',
        personaNombre: 'Mateo',
        accion: 'cancelar_inactivacion',
        fecha: '2027-01-13',
        creadoEnMs: 5,
      }),
    ];

    const alertas = detectarCambiosRepetidos(registros, '2027-03-01');
    expect(alertas.map((a) => a.academiaId)).toEqual(['ac-2', 'ac-1']);
    expect(alertas[0].totalCambios).toBe(4);
    expect(alertas[1].totalCambios).toBe(3);
  });
});

describe('debeNotificarAlerta', () => {
  it('notifica si no hay alerta previa', () => {
    expect(debeNotificarAlerta({ totalCambios: 3 }, null, '2027-03-01')).toBe(true);
  });

  it('evita spam dentro de 30 días si no aumentaron los cambios', () => {
    expect(
      debeNotificarAlerta(
        { totalCambios: 3 },
        { fecha: '2027-03-01', totalCambios: 3 },
        '2027-03-10',
      ),
    ).toBe(false);
  });

  it('re-notifica dentro de 30 días si aumentaron los cambios', () => {
    expect(
      debeNotificarAlerta(
        { totalCambios: 5 },
        { fecha: '2027-03-01', totalCambios: 3 },
        '2027-03-10',
      ),
    ).toBe(true);
  });

  it('re-notifica al pasar los 30 días de enfriamiento aunque los cambios sigan iguales', () => {
    expect(
      debeNotificarAlerta(
        { totalCambios: 3 },
        { fecha: '2027-03-01', totalCambios: 3 },
        '2027-03-31',
      ),
    ).toBe(true);
  });
});
