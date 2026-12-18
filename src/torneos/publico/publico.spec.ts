import {
  enlacePublicoTorneo,
  filtrarFiguraPublica,
  filtrarGoleadoresPublicos,
  filtrarVallaPublica,
  nombrePublicoMenor,
  torneoEsPublico,
} from './privacidad';

describe('torneos/publico (Ley 1581 y visibilidad)', () => {
  it('determina correctamente cuándo la página pública está disponible', () => {
    expect(torneoEsPublico({ paginaPublica: true, estado: 'inscripcion' })).toBe(true);
    expect(torneoEsPublico({ paginaPublica: true, estado: 'en_curso' })).toBe(true);
    expect(torneoEsPublico({ paginaPublica: true, estado: 'finalizado' })).toBe(true);
    expect(torneoEsPublico({ paginaPublica: true, estado: 'borrador' })).toBe(false);
    expect(torneoEsPublico({ paginaPublica: true, estado: 'cancelado' })).toBe(false);
    expect(torneoEsPublico({ paginaPublica: false, estado: 'en_curso' })).toBe(false);
  });

  it('acorta nombres de menores a nombre corto e inicial del apellido', () => {
    expect(nombrePublicoMenor('Juan Pérez')).toBe('Juan P.');
    expect(nombrePublicoMenor('Juan Carlos Pérez Gómez')).toBe('Juan P.');
    expect(nombrePublicoMenor('María José Torres')).toBe('María J.');
    expect(nombrePublicoMenor('Juan P.')).toBe('Juan P.');
    expect(nombrePublicoMenor('Juan p')).toBe('Juan P.');
    expect(nombrePublicoMenor('Mateo')).toBe('Mateo');
    expect(nombrePublicoMenor('   ')).toBe('Jugador');
  });

  it('oculta goleadores, figuras y arquero cuando mostrarJugadores es false y anonimiza cuando es true', () => {
    const goleadores = [
      {
        nombre: 'Santiago Rodríguez',
        equipo: 'Halcones 2015',
        inscripcionId: 'i1',
        goles: 5,
        partidos: 3,
      },
    ];
    expect(filtrarGoleadoresPublicos(goleadores, false)).toEqual([]);
    expect(filtrarGoleadoresPublicos(goleadores, true)).toEqual([
      {
        ...goleadores[0],
        nombre: 'Santiago R.',
      },
    ]);

    const figura = {
      nombre: 'Camila Mendoza',
      equipo: 'Tigres 2015',
      goles: 3,
      ronda: 2,
    };
    expect(filtrarFiguraPublica(figura, false)).toBeNull();
    expect(filtrarFiguraPublica(figura, true)).toEqual({
      ...figura,
      nombre: 'Camila M.',
    });

    const valla = [{ equipo: 'Halcones 2015', arquero: 'Lucas Ramírez', golesRecibidos: 1 }];
    expect(filtrarVallaPublica(valla, false)).toEqual([
      { equipo: 'Halcones 2015', arquero: null, golesRecibidos: 1 },
    ]);
    expect(filtrarVallaPublica(valla, true)).toEqual([
      { equipo: 'Halcones 2015', arquero: 'Lucas R.', golesRecibidos: 1 },
    ]);
  });

  it('construye la URL pública del torneo respetando el origen sin barra final', () => {
    expect(enlacePublicoTorneo('https://panel.yako.app/', 'copa-norte-2027')).toBe(
      'https://panel.yako.app/torneos/copa-norte-2027',
    );
    expect(enlacePublicoTorneo(null, 'copa-norte-2027')).toBeNull();
  });
});
