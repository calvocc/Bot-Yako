import { EVENTOS_PARTIDO, NOTAS_PARTIDO, eventoDePrueba } from '../estadisticas/testing/datos-pdf';
import {
  armarFichaPartido,
  armarPartidoPanel,
  clasificarPartidos,
  competenciasDeLista,
  lineaDeJugador,
  recortarFichaParaFamilia,
  recortarFichaParaJugador,
  resultadoDe,
  type PartidoPanel,
  type TorneoDelPartido,
} from './partidos-panel';
import { filtrarPorCompetencia } from './partidos-panel.service';

function partido(cambios: Partial<PartidoPanel> = {}): PartidoPanel {
  return {
    id: 'p1',
    equipo: { id: 'e1', nombre: 'Sub-11' },
    fecha: '2026-09-14',
    rival: 'Tigres',
    estado: 'cerrado',
    competencia: { id: 'c1', nombre: 'Liga del Atlántico' },
    marcadorPropio: 3,
    marcadorRival: 1,
    resultado: 'G',
    torneo: null,
    ...cambios,
  };
}

const TORNEO: TorneoDelPartido = {
  id: 't1',
  nombre: 'Copa Norte',
  etapa: 'Grupo A · Fecha 2',
  hora: '09:00',
  sede: 'Sede Norte',
  cancha: 'Cancha 1',
  sinFecha: false,
};

describe('resultadoDe y armarPartidoPanel', () => {
  it('G, E o P según el marcador', () => {
    expect(resultadoDe(2, 1)).toBe('G');
    expect(resultadoDe(1, 1)).toBe('E');
    expect(resultadoDe(0, 3)).toBe('P');
  });

  it('el marcador confirmado gana sobre el derivado y solo los cerrados llevan resultado', () => {
    const base = {
      id: 'p1',
      equipoId: 'e1',
      equipoNombre: 'Sub-11',
      fecha: '2026-09-14',
      rival: 'Tigres',
      competenciaId: null,
      competenciaNombre: null,
      marcadorPropio: 1,
      marcadorRival: 2,
      marcadorPropioConfirmado: 3,
      marcadorRivalConfirmado: 2,
      torneo: null,
    };

    expect(armarPartidoPanel({ ...base, estado: 'cerrado' })).toMatchObject({
      marcadorPropio: 3,
      marcadorRival: 2,
      resultado: 'G',
      competencia: null,
    });
    expect(armarPartidoPanel({ ...base, estado: 'en_progreso' }).resultado).toBeNull();
  });
});

describe('clasificarPartidos', () => {
  const lista = [
    partido({
      id: 'viejo',
      fecha: '2026-08-01',
      marcadorPropio: 0,
      marcadorRival: 0,
      resultado: 'E',
    }),
    partido({ id: 'reciente', fecha: '2026-09-10' }),
    partido({
      id: 'perdido',
      fecha: '2026-09-01',
      marcadorPropio: 1,
      marcadorRival: 2,
      resultado: 'P',
    }),
    partido({
      id: 'tarde',
      estado: 'pendiente',
      fecha: '2026-09-20',
      resultado: null,
      torneo: { ...TORNEO, hora: '15:00' },
    }),
    partido({
      id: 'temprano',
      estado: 'pendiente',
      fecha: '2026-09-20',
      resultado: null,
      torneo: TORNEO,
    }),
    partido({
      id: 'sin-fecha',
      estado: 'pendiente',
      fecha: '2026-09-15',
      resultado: null,
      torneo: { ...TORNEO, sinFecha: true },
    }),
    partido({ id: 'atrasado', estado: 'pendiente', fecha: '2026-09-12', resultado: null }),
  ];

  it('pendientes por fecha y hora (sin fecha al final) y jugados del más reciente', () => {
    const { pendientes, jugados } = clasificarPartidos(lista, '2026-09-14');

    expect(pendientes.map((p) => p.id)).toEqual(['atrasado', 'temprano', 'tarde', 'sin-fecha']);
    expect(jugados.map((p) => p.id)).toEqual(['reciente', 'perdido', 'viejo']);
  });

  it('el próximo es el primero desde hoy con fecha; uno en juego gana', () => {
    expect(clasificarPartidos(lista, '2026-09-14').proximo?.id).toBe('temprano');

    const conVivo = [...lista, partido({ id: 'vivo', estado: 'en_progreso', resultado: null })];

    expect(clasificarPartidos(conVivo, '2026-09-14').proximo?.id).toBe('vivo');
    expect(clasificarPartidos(lista.slice(0, 3), '2026-09-14').proximo).toBeNull();
  });

  it('el balance suma solo los jugados', () => {
    expect(clasificarPartidos(lista, '2026-09-14').balance).toEqual({
      ganados: 1,
      empatados: 1,
      perdidos: 1,
      golesFavor: 4,
      golesContra: 3,
    });
  });
});

describe('competencias y filtro', () => {
  const lista = [
    partido({ id: 'a' }),
    partido({ id: 'b' }),
    partido({ id: 'c', competencia: null }),
    partido({ id: 'd', competencia: { id: 'c2', nombre: 'Copa Norte' } }),
  ];

  it('la que más partidos tiene primero y los amistosos al final', () => {
    expect(competenciasDeLista(lista)).toEqual([
      { id: 'c1', nombre: 'Liga del Atlántico', partidos: 2 },
      { id: 'c2', nombre: 'Copa Norte', partidos: 1 },
      { id: null, nombre: 'Amistosos', partidos: 1 },
    ]);
  });

  it('filtra por competencia, por amistosos o nada', () => {
    expect(filtrarPorCompetencia(lista, 'c1').map((p) => p.id)).toEqual(['a', 'b']);
    expect(filtrarPorCompetencia(lista, 'amistosos').map((p) => p.id)).toEqual(['c']);
    expect(filtrarPorCompetencia(lista, undefined)).toHaveLength(4);
  });
});

describe('armarFichaPartido', () => {
  const ficha = armarFichaPartido({
    partido: partido(),
    cantidadTiempos: 2,
    minutosPorTiempo: 25,
    eventos: EVENTOS_PARTIDO,
    notas: NOTAS_PARTIDO,
    minutoFinal: 50,
    minutos: new Map([['j-Jacob', 50]]),
  });

  it('los mismos números que el PDF del partido', () => {
    expect(ficha.tiempos).toEqual([
      { numero: 1, propio: 2, rival: 0 },
      { numero: 2, propio: 1, rival: 1 },
    ]);
    expect(ficha.goles.map((g) => [g.minuto, g.propio, g.texto])).toEqual([
      [8, true, '#10 Jacob'],
      [19, true, '#7 Andrés'],
      [34, false, 'Tigres'],
      [44, true, '#10 Jacob'],
    ]);
    expect(ficha.duracion).toBe(50);
    expect(ficha.convocados).toBe(2);
    expect(ficha.numeros).toEqual({ tiros: { alArco: 1, total: 1 }, atajadas: null });
    expect(ficha.juego).toContainEqual({ rotulo: 'Regates', valor: 1 });
    expect(ficha.defensa).toContainEqual({ rotulo: 'Recuperaciones', valor: 1 });
    expect(ficha.tarjetas).toMatchObject([{ tipo: 'amarilla', minuto: 31, texto: '#7 Andrés' }]);
  });

  it('la figura con las cuatro estadísticas de la Carta MVP y minutos con reloj', () => {
    expect(ficha.figura).toMatchObject({
      jugadorId: 'j-Jacob',
      nota: 8.5,
      posicion: 'JUG',
      goles: 2,
      minutos: 50,
    });
    expect(ficha.figura?.destacadas).toHaveLength(4);
    expect(ficha.figura?.destacadas[0]).toEqual({ rotulo: 'GOLES', valor: '2' });
  });

  it('minuto a minuto: goles, asistencia, tarjeta y gol rival, sin regates ni recuperaciones', () => {
    expect(ficha.eventos.map((e) => [e.minuto, e.tipo])).toEqual([
      [8, 'gol'],
      [8, 'asistencia'],
      [19, 'gol'],
      [31, 'amarilla'],
      [34, 'gol_rival'],
      [44, 'gol'],
    ]);
  });

  it('plantel por nota; sin reloj, sin minutos ni duración', () => {
    const sinReloj = armarFichaPartido({
      partido: partido(),
      cantidadTiempos: 2,
      minutosPorTiempo: 25,
      eventos: EVENTOS_PARTIDO,
      notas: NOTAS_PARTIDO,
      minutoFinal: 0,
      minutos: new Map(),
    });

    expect(ficha.plantel.map((f) => [f.puesto, f.jugadorId, f.minutos])).toEqual([
      [1, 'j-Jacob', 50],
      [2, 'j-Andrés', 0],
    ]);
    expect(sinReloj.plantel[0].minutos).toBeNull();
    expect(sinReloj.duracion).toBe(0);
    expect(sinReloj.figura?.minutos).toBeNull();
  });

  it('sin goles por tiempo si los eventos no cuadran con el marcador confirmado', () => {
    const otra = armarFichaPartido({
      partido: partido({ marcadorPropio: 4 }),
      cantidadTiempos: 2,
      minutosPorTiempo: 25,
      eventos: EVENTOS_PARTIDO,
      notas: NOTAS_PARTIDO,
      minutoFinal: 50,
      minutos: new Map(),
    });

    expect(otra.tiempos).toEqual([]);
  });

  it('un cambio dice quién entra', () => {
    const conCambio = armarFichaPartido({
      partido: partido(),
      cantidadTiempos: 2,
      minutosPorTiempo: 25,
      eventos: [
        eventoDePrueba({
          tipo: 'cambio',
          jugadorId: 'j-Andrés',
          jugadorNombre: 'Andrés Muñoz',
          jugadorDorsal: 7,
          jugadorEntraId: 'j-Luis',
          jugadorEntraNombre: 'LUIS PEÑA',
          jugadorEntraDorsal: 14,
          minutoCalculado: 26,
        }),
      ],
      notas: [],
      minutoFinal: 50,
      minutos: new Map(),
    });

    expect(conCambio.eventos).toMatchObject([
      { tipo: 'cambio', texto: '#7 Andrés', entra: '#14 Luis', entraId: 'j-Luis' },
    ]);
  });
});

describe('recortarFichaParaFamilia', () => {
  const ficha = armarFichaPartido({
    partido: partido(),
    cantidadTiempos: 2,
    minutosPorTiempo: 25,
    eventos: EVENTOS_PARTIDO,
    notas: NOTAS_PARTIDO,
    minutoFinal: 50,
    minutos: new Map([
      ['j-Jacob', 50],
      ['j-Andrés', 30],
    ]),
  });

  it('los goles de otros niños salen sin nombre y la línea es solo la del hijo', () => {
    const recortada = recortarFichaParaFamilia(ficha, new Set(['j-Andrés']));

    expect(recortada.goles.map((g) => [g.minuto, g.texto, g.delHijo])).toEqual([
      [8, 'Gol del equipo', false],
      [19, '#7 Andrés', true],
      [34, 'Tigres', false],
      [44, 'Gol del equipo', false],
    ]);
    expect(recortada.hijo).toEqual({
      minutos: 30,
      goles: 1,
      asistencias: 1,
      amarillas: 0,
      rojas: 0,
      nota: 7.4,
      figura: false,
    });
  });

  it('no deja ningún nombre ni id de otro niño en la respuesta', () => {
    const texto = JSON.stringify(recortarFichaParaFamilia(ficha, new Set(['j-Andrés'])));

    expect(texto).not.toContain('Jacob');
    expect(texto).not.toContain('j-Jacob');
  });

  it('la figura se marca si es el hijo; sin jugar, la línea es nula', () => {
    expect(recortarFichaParaFamilia(ficha, new Set(['j-Jacob'])).hijo?.figura).toBe(true);
    expect(recortarFichaParaFamilia(ficha, new Set(['j-Otro'])).hijo).toBeNull();
  });
});

describe('vista del jugador', () => {
  const minutos = new Map([
    ['j-Jacob', 50],
    ['j-Andrés', 30],
  ]);
  const ficha = armarFichaPartido({
    partido: partido(),
    cantidadTiempos: 2,
    minutosPorTiempo: 25,
    eventos: EVENTOS_PARTIDO,
    notas: NOTAS_PARTIDO,
    minutoFinal: 50,
    minutos,
  });
  const para = (id: string) => {
    const ids = new Set([id]);
    return recortarFichaParaJugador(
      ficha,
      lineaDeJugador({ notas: NOTAS_PARTIDO, minutos }, ids),
      ids,
    );
  };

  it('trae lo suyo y los goles sin decir quién hizo los de sus compañeros', () => {
    const suya = para('j-Andrés');

    expect(suya.yo).toEqual(
      expect.objectContaining({ jugo: true, minutos: 30, nota: 7.4, goles: 1, figura: false }),
    );
    expect(suya.yo.jugadas[0]).toEqual({ campo: 'goles', nombre: 'Gol', valor: 1 });
    expect(suya.goles.filter((g) => g.mio).map((g) => g.texto)).toEqual(['Gol tuyo']);
    expect(suya.goles.find((g) => !g.propio)?.texto).toBe('Gol del rival');

    const texto = JSON.stringify(suya);
    expect(texto).not.toContain('Jacob');
    expect(texto).not.toContain('j-');
  });

  it('«con pase tuyo» solo cuando hay un único gol posible en ese minuto', () => {
    const base = {
      ...ficha,
      goles: [
        { minuto: 8, tiempo: 1, propio: true, texto: '#9 Otro', jugadorId: 'j-Otro' },
        { minuto: 20, tiempo: 1, propio: true, texto: '#9 Otro', jugadorId: 'j-Otro' },
        { minuto: 20, tiempo: 1, propio: true, texto: '#9 Otro', jugadorId: 'j-Otro' },
      ],
      eventos: [8, 20].map((minuto) => ({
        minuto,
        tiempo: 1,
        tipo: 'asistencia' as const,
        texto: '#7 Yo',
        entra: null,
        jugadorId: 'j-Yo',
        entraId: null,
      })),
    };
    const ids = new Set(['j-Yo']);
    const linea = lineaDeJugador({ notas: [], minutos: new Map() }, ids);

    expect(recortarFichaParaJugador(base, linea, ids).goles.map((g) => g.texto)).toEqual([
      'Gol del equipo, con pase tuyo',
      'Gol del equipo',
      'Gol del equipo',
    ]);
  });

  it('sin convocatoria, o en el banco sin entrar, es «no jugaste» y sin nota', () => {
    expect(para('j-Otro').yo).toEqual(expect.objectContaining({ jugo: false, nota: null }));

    const banco = {
      ...NOTAS_PARTIDO[0],
      ...Object.fromEntries(
        Object.entries(NOTAS_PARTIDO[0])
          .filter(([, v]) => typeof v === 'number')
          .map(([k]) => [k, 0]),
      ),
      jugadorId: 'j-Banco',
      amarillas: 1,
    };
    const ids = new Set(['j-Banco']);
    expect(lineaDeJugador({ notas: [banco], minutos }, ids).jugo).toBe(false);
    // Sin reloj no hay cómo saberlo: si tiene nota, jugó.
    const sinReloj = lineaDeJugador({ notas: [banco], minutos: new Map() }, ids);
    expect(sinReloj).toEqual(expect.objectContaining({ jugo: true, minutos: null }));
  });
});
