import {
  type AccesoStaff,
  ajustesDe,
  golesDe,
  horaLeible,
  leLlega,
  mensajeDelDiaStaff,
  mensajeStaff,
  resultado,
  textosStaff,
} from './avisos-staff';

const acceso = (cambios: Partial<AccesoStaff>): AccesoStaff => ({
  rol: 'editor',
  permisos: [],
  todosLosEquipos: false,
  equipoIds: ['sub11'],
  ...cambios,
});

describe('avisos del personal', () => {
  it('manda el permiso y los equipos, no el cargo', () => {
    const profe = acceso({ permisos: ['equipos_ver', 'equipos_editar'] });
    expect(leLlega(profe, 'partido', ['sub11'])).toBe(true);
    expect(leLlega(profe, 'partido', ['sub13'])).toBe(false);
    expect(leLlega(profe, 'partido', ['sub13', 'sub11'])).toBe(true);
    expect(leLlega(profe, 'denuncia', ['sub11'])).toBe(false);
    expect(leLlega({ ...profe, todosLosEquipos: true }, 'partido', ['sub13'])).toBe(true);
  });

  it('la invitación pide todos los equipos y los datos personales son de dirección', () => {
    const permisos = ['campeonatos'] as const;
    expect(leLlega(acceso({ permisos }), 'invitacion', null)).toBe(false);
    expect(leLlega(acceso({ permisos, todosLosEquipos: true }), 'invitacion', null)).toBe(true);
    expect(leLlega(acceso({ todosLosEquipos: true }), 'solicitud_datos', null)).toBe(false);
    expect(leLlega(acceso({ rol: 'admin' }), 'solicitud_datos', null)).toBe(true);
  });

  it('solo ofrece los interruptores que le sirven a cada quien', () => {
    expect(ajustesDe(acceso({ permisos: ['equipos_ver'] }))).toEqual(['partido', 'dia', 'torneos']);
    expect(ajustesDe(acceso({ permisos: ['equipos_ver'], todosLosEquipos: true }))).toEqual([
      'dia',
      'torneos',
    ]);
    expect(ajustesDe(acceso({ permisos: ['cobros_cartera', 'facturacion_yako'] }))).toEqual([
      'cartera',
      'yako',
    ]);
    expect(ajustesDe(acceso({}))).toEqual([]);
  });

  it('cuenta los goles y el resultado', () => {
    expect(golesDe([])).toBe('');
    expect(golesDe(['Tomás'])).toBe('Gol de Tomás.');
    expect(golesDe(['Tomás', 'Mateo', 'Tomás'])).toBe('Goles de Tomás (2) y Mateo.');
    expect(resultado('Sub-11', 'Norte', 2, 1)).toBe('Sub-11 le ganó a Norte');
    expect(resultado('Sub-11', 'Norte', 1, 1)).toBe('Sub-11 empató con Norte');
    expect(resultado('Sub-11', 'Norte', 0, 1)).toBe('Sub-11 perdió con Norte');
  });

  it('dice la hora y el día como se hablan', () => {
    expect(horaLeible('00:05')).toBe('12:05 a. m.');
    expect(horaLeible('12:00')).toBe('12:00 p. m.');
    const lugar = { fecha: '2026-12-19', hora: '10:00', lugar: 'Sede Norte, Cancha 1' };
    expect(textosStaff.cambio('Sub-11', 'Academia Sur', lugar).texto).toBe(
      'Sub-11: ahora es el sábado 19 de diciembre a las 10:00 a. m., en Sede Norte, Cancha 1.',
    );
    expect(
      textosStaff.cambio('Sub-11', 'Academia Sur', { fecha: null, hora: null, lugar: null }).texto,
    ).toBe('Sub-11: ahora no tiene fecha todavía.');
  });

  it('las familias en rojo van por equipo y sin nombres', () => {
    const texto = textosStaff.familiasRojo(2, [
      ['Sub-11', 1],
      ['Sub-9', 1],
    ]);
    expect(mensajeStaff('familias_rojo', texto)).toBe(
      '⚠️ 2 familias pasaron a rojo\nSub-11: 1. Sub-9: 1.',
    );
  });

  it('el mensaje del día junta partidos, fotos y reacciones; sin nada, no dice nada', () => {
    const vacio = { donde: 'Semillas', esHoy: true, partidos: [], fotos: 0, reacciones: 0 };
    expect(mensajeDelDiaStaff(vacio)).toBe('');
    expect(
      mensajeDelDiaStaff({
        ...vacio,
        partidos: [{ equipo: 'Sub-11', rival: 'Norte', propio: 3, contra: 1 }],
        fotos: 1,
        reacciones: 21,
      }),
    ).toBe('Lo de hoy en Semillas\n⚽ Sub-11 3–1 Norte\n📷 1 foto nueva.\n👏 21 reacciones.');
  });
});
