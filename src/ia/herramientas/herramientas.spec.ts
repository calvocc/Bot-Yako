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

  it('resumen_equipo por torneo, con lo que no se registra', async () => {
    const resumen = (await herramientas().ejecutar('resumen_equipo', { ambito: 'liga' })) as Record<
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

  it('ficha_jugador con +/-, cifras por 60 y desglose por torneo, sin su nombre', async () => {
    const ficha = (await herramientas().ejecutar('ficha_jugador', {
      jugador: 'J19',
      ambito: 'temporada',
    })) as Record<string, unknown>;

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

  it('un alias que no existe o un torneo que no existe vuelven como error legible', async () => {
    const h = herramientas();

    expect(await h.ejecutar('ficha_jugador', { jugador: 'J99', ambito: 'temporada' })).toEqual({
      error: expect.stringContaining('J99') as unknown,
    });
    expect(await h.ejecutar('resumen_equipo', { ambito: 'Mundial' })).toEqual({
      error: expect.stringContaining('Liga del Atlántico, Copa Verano') as unknown,
    });
    expect(await h.ejecutar('borrar_todo', {})).toEqual({ error: expect.any(String) as unknown });
  });

  it('goles_por_tramo y último partido', async () => {
    const tramos = (await herramientas().ejecutar('goles_por_tramo', {
      ambito: 'ultimo_partido',
    })) as Record<string, unknown>;

    expect(tramos).toMatchObject({
      ambito: 'último partido',
      porTiempo: [
        { tiempo: 1, aFavor: 1, enContra: 0 },
        { tiempo: 2, aFavor: 0, enContra: 2 },
      ],
    });
  });

  it('minutos_plantel marca a quien no jugó', async () => {
    expect(await herramientas().ejecutar('minutos_plantel', { ambito: 'temporada' })).toMatchObject(
      {
        sinJugar: ['J4'],
        promedioMinutos: 150,
        minutosPosiblesPorJugador: 150,
      },
    );
  });

  it('historial_rival agrupa por rival sin importar mayúsculas', async () => {
    expect(await herramientas().ejecutar('historial_rival', { rival: 'tigres' })).toMatchObject({
      nombre: 'Tigres',
      partidos: 2,
      ganados: 1,
      empatados: 1,
    });
    expect(await herramientas().ejecutar('historial_rival', { rival: 'Pumas' })).toMatchObject({
      partidos: 0,
    });
  });
});

describe('HerramientasEquipo: alertas_equipo', () => {
  it('da las alertas de la temporada con alias, sin nombres', async () => {
    const resultado = await herramientas().ejecutar('alertas_equipo', {});

    expect(resultado).toMatchObject({
      alertas: [
        { tipo: 'sin_minutos', jugadores: [{ jugador: 'J4' }] },
        { tipo: 'registro_incompleto' },
      ],
    });
    expect(JSON.stringify(resultado)).not.toMatch(/Tomás|"t"/);
  });
});

describe('HerramientasEquipo: partidos_jugador', () => {
  it('da partido por partido lo que hizo, del más reciente al más viejo', async () => {
    const resultado = (await herramientas().ejecutar('partidos_jugador', {
      jugador: 'J10',
      ambito: 'temporada',
    })) as { partidos: Record<string, unknown>[] } & Record<string, unknown>;

    expect(resultado).toMatchObject({ jugador: 'J10', jugados: 3, delEquipo: 3, conGol: 3 });
    expect(resultado.partidos.map((p) => [p.fecha, p.rival, p.goles])).toEqual([
      ['2026-10-05', 'Leones', 1],
      ['2026-09-21', 'Tigres', 2],
      ['2026-09-14', 'Tigres', 2],
    ]);
    expect(resultado.partidos[0]).toMatchObject({
      torneo: 'Copa Verano',
      marcador: '1-2',
      minutos: 50,
      tirosAlArco: 2,
    });
    // Las jugadas en 0 no se mandan.
    expect(resultado.partidos[0]).not.toHaveProperty('asistencias');
    expect(JSON.stringify(resultado)).not.toMatch(/Hernán|Jacob|Tomás/);
  });

  it('los goles partido a partido suman lo mismo que la ficha', async () => {
    const h = herramientas();
    const partidos = (await h.ejecutar('partidos_jugador', {
      jugador: 'J10',
      ambito: 'temporada',
    })) as { partidos: { goles?: number }[] };
    const ficha = (await h.ejecutar('ficha_jugador', { jugador: 'J10', ambito: 'temporada' })) as {
      totales: { goles: number };
    };

    expect(partidos.partidos.reduce((s, p) => s + (p.goles ?? 0), 0)).toBe(ficha.totales.goles);
  });

  it('en un partido sin reloj, los minutos van en null pero los goles cuentan', async () => {
    const datos = temporadaDePrueba();
    const porPartido = datos.porPartido.map((p) =>
      p.partidoId === 'p1' ? { ...p, minutoFinal: 0, minutos: new Map<string, number>() } : p,
    );
    const h = new HerramientasEquipo({ ...datos, porPartido }, new Seudonimos(datos.plantilla));
    const resultado = (await h.ejecutar('partidos_jugador', {
      jugador: 'J10',
      ambito: 'temporada',
    })) as { partidos: Record<string, unknown>[] };

    expect(resultado.partidos[2]).toMatchObject({ fecha: '2026-09-14', minutos: null, goles: 2 });
  });
});

describe('HerramientasEquipo: evolucion_marcador', () => {
  it('cuenta los partidos que empezó ganando y cómo terminaron, con la lista', async () => {
    const resultado = (await herramientas().ejecutar('evolucion_marcador', {
      ambito: 'temporada',
    })) as Record<string, unknown>;

    // p3: 1-0 al 10' y perdió 1-2; p2: 1-0 y empató 2-2; p1: ganó 3-1 de punta a punta.
    expect(resultado).toMatchObject({
      partidosAnalizados: 3,
      empezoGanando: { partidos: 3, ganados: 1, empatados: 1, perdidos: 1 },
      empezoPerdiendo: { partidos: 0 },
      empezoGanandoYPerdio: [{ fecha: '2026-10-05', rival: 'Leones', marcador: '1-2' }],
      empezoGanandoYEmpato: [{ fecha: '2026-09-21', rival: 'Tigres' }],
      remontadas: [],
    });
    expect(resultado.estuvoGanandoYNoGano).toHaveLength(2);
    expect(resultado).not.toHaveProperty('noAnalizados');
  });

  it('sin minutos y con goles de los dos lados, el partido queda afuera y se avisa', async () => {
    const datos = temporadaDePrueba();
    const porPartido = datos.porPartido.map((p) =>
      p.partidoId === 'p3'
        ? {
            ...p,
            cronologia: {
              ...p.cronologia!,
              goles: p.cronologia!.goles.map((g) => ({ ...g, minuto: null, tiempo: null })),
            },
          }
        : p,
    );
    const h = new HerramientasEquipo({ ...datos, porPartido }, new Seudonimos(datos.plantilla));
    const resultado = (await h.ejecutar('evolucion_marcador', { ambito: 'temporada' })) as Record<
      string,
      unknown
    >;

    expect(resultado).toMatchObject({ partidosAnalizados: 2, empezoGanandoYPerdio: [] });
    expect(resultado.noAnalizados).toContain('1 sin minuto');
  });
});

describe('HerramientasEquipo: ranking_jugada', () => {
  it('las cantidades van ordenadas por total, con el ritmo cada 60 como dato', async () => {
    const resultado = (await herramientas().ejecutar('ranking_jugada', {
      jugada: 'goles',
      ambito: 'temporada',
    })) as Record<string, unknown>;

    expect(resultado).toMatchObject({
      ambito: 'temporada',
      jugada: 'goles',
      orden: 'por total en todos los partidos',
      puestos: [
        { puesto: 1, jugador: 'J10', total: 5, minutosConReloj: 150, cada60: 2 },
        { puesto: 2, jugador: 'J19', total: 1, minutosConReloj: 150 },
      ],
    });
    expect(resultado).not.toHaveProperty('unidad');
    expect(JSON.stringify(resultado)).not.toMatch(/Hernán|Jacob|ajustad/);
  });

  it('precisión y definición siguen con el % ajustado por tiros', async () => {
    const resultado = (await herramientas().ejecutar('ranking_jugada', {
      jugada: 'precision',
      ambito: 'temporada',
    })) as Record<string, unknown>;

    expect(resultado).toMatchObject({ jugada: 'precision', unidad: '%' });
    expect(resultado.metodo).toContain('promedio bayesiano');
    expect((resultado.puestos as Record<string, unknown>[])[0]).toHaveProperty('ajustado');
  });

  it('con partidos sin reloj, el total los cuenta y el cada 60 no', async () => {
    const datos = temporadaDePrueba();
    // p1 se cargó sin reloj: Jacob hizo 2 goles y 1 asistencia ahí.
    const porPartido = datos.porPartido.map((p) =>
      p.partidoId === 'p1'
        ? { ...p, minutoFinal: 0, minutos: new Map(), cronologia: undefined }
        : p,
    );
    const h = new HerramientasEquipo({ ...datos, porPartido }, new Seudonimos(datos.plantilla));

    for (const [jugada, total] of [
      ['goles', 5],
      ['asistencias', 1],
      ['tiros_al_arco', 7],
    ] as const) {
      const resultado = (await h.ejecutar('ranking_jugada', {
        jugada,
        ambito: 'temporada',
      })) as { puestos: Record<string, unknown>[]; partidosSinReloj: string };
      const jacob = resultado.puestos.find((p) => p.jugador === 'J10');

      expect(jacob).toMatchObject({ total, partidos: 3 });
      expect(jacob!.minutosConReloj).toBeLessThan(150);
      expect(resultado.partidosSinReloj).toContain('1 partidos se cargaron sin reloj');
    }
  });

  it('una jugada que no existe vuelve como error con la lista', async () => {
    expect(
      await herramientas().ejecutar('ranking_jugada', { jugada: 'cabezazos', ambito: 'temporada' }),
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

  it('ve los rankings del equipo, como en /stats, y el puesto de su hijo aunque no entre', async () => {
    const h = deFamilia();

    expect(h.definiciones.map((d) => d.nombre)).toContain('ranking_jugada');
    expect(
      await h.ejecutar('ranking_jugada', { jugada: 'goles', ambito: 'temporada', cantidad: 1 }),
    ).toMatchObject({
      puestos: [{ puesto: 1, jugador: 'J10' }],
      puestoDelHijo: { puesto: 2, jugador: 'J19' },
    });
  });

  it('el partido a partido de otro chico vuelve como error', async () => {
    const h = deFamilia();

    expect(await h.ejecutar('partidos_jugador', { jugador: 'J10', ambito: 'temporada' })).toEqual({
      error: expect.stringContaining('Solo puedes consultar a J19') as unknown,
    });
    expect(
      await h.ejecutar('partidos_jugador', { jugador: 'J19', ambito: 'temporada' }),
    ).toMatchObject({ jugador: 'J19', jugados: 3 });
  });

  it('la ficha de otro chico vuelve como error, aunque la IA la pida', async () => {
    const h = deFamilia();

    expect(await h.ejecutar('ficha_jugador', { jugador: 'J10', ambito: 'temporada' })).toEqual({
      error: expect.stringContaining('Solo puedes consultar a J19') as unknown,
    });
    expect(
      await h.ejecutar('ficha_jugador', { jugador: 'J19', ambito: 'temporada' }),
    ).toMatchObject({
      jugador: 'J19',
    });
  });

  it('una herramienta de plantel pedida igual no se ejecuta', async () => {
    for (const nombre of ['minutos_plantel', 'alertas_equipo']) {
      expect(await deFamilia().ejecutar(nombre, { ambito: 'temporada' })).toEqual({
        error: 'Esa consulta es solo para el staff del equipo.',
      });
    }
    expect(deFamilia().definiciones.map((d) => d.nombre)).not.toContain('alertas_equipo');
  });

  describe('otra temporada', () => {
    function conOtras() {
      const datos = temporadaDePrueba();
      const cargar = jest.fn().mockResolvedValue(temporadaDePrueba());

      return {
        h: new HerramientasEquipo(datos, new Seudonimos(datos.plantilla), undefined, {
          actual: 2026,
          cargar,
        }),
        cargar,
      };
    }

    it('con temporada carga ese año una sola vez y lo nombra en el ámbito', async () => {
      const { h, cargar } = conOtras();

      expect(
        await h.ejecutar('resumen_equipo', { ambito: 'temporada', temporada: 2025 }),
      ).toMatchObject({ ambito: 'temporada 2025' });
      expect(
        await h.ejecutar('lista_partidos', { ambito: 'liga', temporada: '2025' }),
      ).toMatchObject({
        ambito: 'Liga del Atlántico 2025',
      });
      expect(cargar).toHaveBeenCalledTimes(1);
      expect(cargar).toHaveBeenCalledWith(2025);
    });

    it('el año actual no se vuelve a cargar', async () => {
      const { h, cargar } = conOtras();

      expect(
        await h.ejecutar('resumen_equipo', { ambito: 'temporada', temporada: 2026 }),
      ).toMatchObject({ ambito: 'temporada' });
      expect(cargar).not.toHaveBeenCalled();
    });

    it('sin cargador, otro año es un error claro', async () => {
      expect(
        await herramientas().ejecutar('resumen_equipo', { ambito: 'temporada', temporada: 2025 }),
      ).toEqual({ error: 'Solo hay datos de la temporada actual.' });
    });
  });
});
