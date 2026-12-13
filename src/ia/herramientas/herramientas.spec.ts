import { Seudonimos } from '../seudonimos';
import { temporadaDePrueba } from '../testing/temporada-de-prueba';
import { HerramientasEquipo } from './herramientas';

function herramientas(): HerramientasEquipo {
  const datos = temporadaDePrueba();

  return new HerramientasEquipo(datos, new Seudonimos(datos.plantilla));
}

describe('HerramientasEquipo', () => {
  it('da el plantel y los torneos para el prompt, sin nombres', () => {
    const h = herramientas();

    expect(h.plantel().map((j) => j.alias)).toEqual(['J19', 'J10', 'J4']);
    expect(JSON.stringify(h.plantel())).not.toMatch(/Hernán|Jacob|Tomás/);
    expect(h.torneos()).toEqual(['Liga del Atlántico', 'Copa Verano']);
  });

  it('resumen_equipo por torneo, con lo que no se registra', () => {
    const resumen = herramientas().ejecutar('resumen_equipo', { ambito: 'liga' }) as Record<
      string,
      unknown
    >;

    expect(resumen).toMatchObject({
      ambito: 'Liga del Atlántico',
      partidos: 2,
      ganados: 1,
      empatados: 1,
      golesFavor: 5,
      golesContra: 3,
      jugadas: { goles: 5, tirosAlArco: 5, tirosAfuera: 1 },
    });
    expect(resumen.datosNoConfiables).toEqual(
      expect.arrayContaining([expect.stringContaining('regates: no se registró ninguna')]),
    );
  });

  it('ficha_jugador con +/-, cifras por 60 y desglose por torneo, sin su nombre', () => {
    const ficha = herramientas().ejecutar('ficha_jugador', {
      jugador: 'J19',
      ambito: 'temporada',
    }) as Record<string, unknown>;

    expect(ficha).toMatchObject({
      jugador: 'J19',
      partidos: { jugados: 3, delEquipo: 3 },
      minutos: 150,
      totales: { recuperaciones: 7, faltasCometidas: 2 },
      cadaSesentaMinutos: { minutos: 150, recuperaciones: 2.8 },
      masMenos: { conEl: { aFavor: 6, enContra: 5 }, partidos: 3 },
    });
    expect((ficha.porTorneo as unknown[]).length).toBe(2);
    expect(JSON.stringify(ficha)).not.toMatch(/Hernán/);
  });

  it('un alias que no existe o un torneo que no existe vuelven como error legible', () => {
    const h = herramientas();

    expect(h.ejecutar('ficha_jugador', { jugador: 'J99', ambito: 'temporada' })).toEqual({
      error: expect.stringContaining('J99') as unknown,
    });
    expect(h.ejecutar('resumen_equipo', { ambito: 'Mundial' })).toEqual({
      error: expect.stringContaining('Liga del Atlántico, Copa Verano') as unknown,
    });
    expect(h.ejecutar('borrar_todo', {})).toEqual({ error: expect.any(String) as unknown });
  });

  it('goles_por_tramo y último partido', () => {
    const tramos = herramientas().ejecutar('goles_por_tramo', {
      ambito: 'ultimo_partido',
    }) as Record<string, unknown>;

    expect(tramos).toMatchObject({
      ambito: 'último partido',
      porTiempo: [
        { tiempo: 1, aFavor: 1, enContra: 0 },
        { tiempo: 2, aFavor: 0, enContra: 2 },
      ],
    });
  });

  it('minutos_plantel marca a quien no jugó', () => {
    expect(herramientas().ejecutar('minutos_plantel', { ambito: 'temporada' })).toMatchObject({
      sinJugar: ['J4'],
      promedioMinutos: 150,
      minutosPosiblesPorJugador: 150,
    });
  });

  it('historial_rival agrupa por rival sin importar mayúsculas', () => {
    expect(herramientas().ejecutar('historial_rival', { rival: 'tigres' })).toMatchObject({
      nombre: 'Tigres',
      partidos: 2,
      ganados: 1,
      empatados: 1,
    });
    expect(herramientas().ejecutar('historial_rival', { rival: 'Pumas' })).toMatchObject({
      partidos: 0,
    });
  });
});

describe('HerramientasEquipo: alertas_equipo', () => {
  it('da las alertas de la temporada con alias, sin nombres', () => {
    const resultado = herramientas().ejecutar('alertas_equipo', {});

    expect(resultado).toMatchObject({
      alertas: [
        { tipo: 'sin_minutos', jugadores: [{ jugador: 'J4' }] },
        { tipo: 'registro_incompleto' },
      ],
    });
    expect(JSON.stringify(resultado)).not.toMatch(/Tomás|"t"/);
  });
});

describe('HerramientasEquipo: ranking_jugada', () => {
  it('rankea con alias, explica el método y avisa la muestra mínima', () => {
    const resultado = herramientas().ejecutar('ranking_jugada', {
      jugada: 'goles',
      ambito: 'temporada',
    }) as Record<string, unknown>;

    expect(resultado).toMatchObject({
      ambito: 'temporada',
      jugada: 'goles',
      unidad: 'cada 60 minutos',
      minimoParaRankear: '120 minutos',
      puestos: [
        { puesto: 1, jugador: 'J10', total: 5, minutos: 150, crudo: 2 },
        { puesto: 2, jugador: 'J19', total: 1, minutos: 150 },
      ],
    });
    expect(resultado.metodo).toContain('promedio bayesiano');
    expect(JSON.stringify(resultado)).not.toMatch(/Hernán|Jacob/);
  });

  it('una jugada que no existe vuelve como error con la lista', () => {
    expect(
      herramientas().ejecutar('ranking_jugada', { jugada: 'cabezazos', ambito: 'temporada' }),
    ).toEqual({
      error: expect.stringContaining('precision, definicion') as unknown,
    });
  });
});

describe('HerramientasEquipo para una familia', () => {
  function deFamilia(): HerramientasEquipo {
    const datos = temporadaDePrueba();
    const hernan = datos.plantilla.find((j) => j.dorsal === 19)!;

    return new HerramientasEquipo(datos, new Seudonimos(datos.plantilla), hernan.id);
  }

  it('solo ve a su hijo en el plantel y no se le ofrecen herramientas de plantel', () => {
    const h = deFamilia();

    expect(h.plantel().map((j) => j.alias)).toEqual(['J19']);
    expect(h.definiciones.map((d) => d.nombre)).not.toContain('minutos_plantel');
    expect(h.definiciones.map((d) => d.nombre)).toContain('ficha_jugador');
  });

  it('ve los rankings del equipo, como en /stats, y el puesto de su hijo aunque no entre', () => {
    const h = deFamilia();

    expect(h.definiciones.map((d) => d.nombre)).toContain('ranking_jugada');
    expect(
      h.ejecutar('ranking_jugada', { jugada: 'goles', ambito: 'temporada', cantidad: 1 }),
    ).toMatchObject({
      puestos: [{ puesto: 1, jugador: 'J10' }],
      puestoDelHijo: { puesto: 2, jugador: 'J19' },
    });
  });

  it('la ficha de otro chico vuelve como error, aunque la IA la pida', () => {
    const h = deFamilia();

    expect(h.ejecutar('ficha_jugador', { jugador: 'J10', ambito: 'temporada' })).toEqual({
      error: expect.stringContaining('Solo puedes consultar a J19') as unknown,
    });
    expect(h.ejecutar('ficha_jugador', { jugador: 'J19', ambito: 'temporada' })).toMatchObject({
      jugador: 'J19',
    });
  });

  it('una herramienta de plantel pedida igual no se ejecuta', () => {
    for (const nombre of ['minutos_plantel', 'alertas_equipo']) {
      expect(deFamilia().ejecutar(nombre, { ambito: 'temporada' })).toEqual({
        error: 'Esa consulta es solo para el staff del equipo.',
      });
    }
    expect(deFamilia().definiciones.map((d) => d.nombre)).not.toContain('alertas_equipo');
  });
});
