import { calcularLogros } from './logros';
import {
  calcularNivel,
  entrenamientosQueFaltan,
  MINIMO_POSIBLE,
  minimoPosible,
  nombreNivel,
  partidosQueFaltan,
  puntosPosibles,
  UMBRALES_POR_DEFECTO,
  umbralesValidos,
} from './niveles';
import { iniciales, nombreCortoEnEquipo } from './nombres';
import {
  calcularPuntos,
  contarRachas,
  mesesPerfectos,
  type EntrenamientoJugador,
  type PartidoJugado,
} from './puntos';
import { leerValores, mismosValores, VALORES_YAKO, valoresSchema, type Valores } from './valores';

const HOY_MES = '2026-13';

/** Fechas de la temporada en esos días de la semana (0 = domingo). */
const fechasDe = (dias: number[], desde = '2025-12-31') =>
  entrenamientosQueFaltan({ hoy: desde, fin: '2026-12-31', diasSemana: dias, fechasHechas: [] });

/** Faltas irregulares pero siempre las mismas, para ese porcentaje de asistencia. */
const asistiendo = (fechas: string[], porcentaje: number): EntrenamientoJugador[] => {
  let semilla = 7;

  return fechas.map((fecha) => {
    semilla = (semilla * 1103515245 + 12345) % 2147483648;
    return { fecha, presente: (semilla / 2147483648) * 100 < porcentaje };
  });
};

const partido = (datos: Partial<PartidoJugado> = {}): PartidoJugado => ({
  partidoId: 'p',
  fecha: '2026-03-07',
  minutos: 60,
  nota: 6,
  goles: 0,
  asistencias: 0,
  atajadas: 0,
  penalesAtajados: 0,
  salidasCentro: 0,
  recuperaciones: 0,
  rechazos: 0,
  bloqueos: 0,
  regates: 0,
  pases: 0,
  tirosAlArco: 0,
  amarillas: 0,
  rojas: 0,
  vallaInvicta: false,
  figura: false,
  deTorneo: false,
  ...datos,
});

const Y = VALORES_YAKO;

const nivelCon = (
  dias: number[],
  asistencia: number,
  totalPartidos: number,
  jugados: PartidoJugado[],
) => {
  const fechas = fechasDe(dias);
  const puntos = calcularPuntos(asistiendo(fechas, asistencia), jugados, HOY_MES, Y);
  const posibles = puntosPosibles(fechas, Array<number>(totalPartidos).fill(60), Y);

  return calcularNivel(puntos.total, posibles, UMBRALES_POR_DEFECTO).nivel;
};

describe('puntos de la temporada', () => {
  it('suma entrenamientos, rachas de 4 y meses perfectos', () => {
    const marzo = ['02', '04', '09', '11', '16'].map((d) => ({
      fecha: `2026-03-${d}`,
      presente: true,
    }));
    const puntos = calcularPuntos(marzo, [], '2026-04', Y);

    expect(puntos.compromiso).toBe(5 * 10 + 20 + 30);
    expect(puntos.mesesPerfectos).toEqual(['2026-03']);
    expect(puntos.total).toBe(100);
  });

  it('una falta corta la racha y el mes en curso todavía no es perfecto', () => {
    const e = (dia: string, presente = true) => ({ fecha: `2026-03-${dia}`, presente });

    expect(contarRachas([e('01'), e('02'), e('03'), e('04', false), e('05'), e('06')])).toBe(0);
    const completo = [e('01'), e('02'), e('03'), e('04')];
    expect(mesesPerfectos(completo, '2026-03')).toEqual([]);
    expect(mesesPerfectos(completo, '2026-04')).toEqual(['2026-03']);
    expect(mesesPerfectos(completo.slice(1), '2026-04')).toEqual([]);
  });

  it('el rendimiento nunca pasa del 30 % del total', () => {
    const puntos = calcularPuntos(
      [],
      [partido({ nota: 10, goles: 6, asistencias: 4, figura: true })],
      HOY_MES,
      Y,
    );

    expect(puntos.partido).toBe(32);
    expect(puntos.rendimiento).toBe(13);
    expect(puntos.rendimiento / puntos.total).toBeLessThanOrEqual(0.3);
  });

  it('sin reloj no hay puntos por minutos', () => {
    expect(calcularPuntos([], [partido({ minutos: 0 })], HOY_MES, Y).partido).toBe(20);
  });

  it('una roja resta 10, pierde el juego limpio y el total nunca es negativo', () => {
    const conRoja = calcularPuntos([], [partido({ minutos: 0, rojas: 1 })], HOY_MES, Y);
    expect(conRoja).toMatchObject({ partido: 15, descuento: 10, total: 5 });

    const varias = calcularPuntos([], [partido({ minutos: 0, rojas: 3 })], HOY_MES, Y);
    expect(varias.total).toBe(0);
  });
});

describe('niveles', () => {
  const sinGoles = (n: number) => Array.from({ length: n }, () => partido());

  it.each([
    ['2 entrenamientos por semana', [2, 4]],
    ['4 entrenamientos por semana', [1, 2, 4, 5]],
  ])('la constancia manda igual con %s', (_nombre, dias) => {
    // Con un par de jugadas por partido, que ya cuentan en el máximo.
    const jugados = (n: number) => Array.from({ length: n }, () => partido({ rechazos: 2 }));

    expect(nivelCon(dias, 90, 20, jugados(18))).toBe(5);
    expect(nivelCon(dias, 75, 20, jugados(15))).toBe(4);
    expect(nivelCon(dias, 55, 20, jugados(11))).toBe(3);
    expect(nivelCon(dias, 30, 20, jugados(6))).toBe(2);
  });

  it('el máximo incluye las acciones: solo jugar siempre no da Leyenda', () => {
    const conAcciones = Array.from({ length: 20 }, () => partido({ rechazos: 5 }));
    const temporada = Array<number>(20).fill(60);
    const nivel = (jugados: PartidoJugado[]) =>
      calcularNivel(
        calcularPuntos([], jugados, HOY_MES, Y).total,
        puntosPosibles([], temporada, Y),
        UMBRALES_POR_DEFECTO,
      ).nivel;

    // 20 partidos de 32 puntos son el 70 % del máximo.
    expect(puntosPosibles([], temporada, Y)).toBe(Math.round(640 / 0.7));
    expect(nivel(sinGoles(20))).toBe(4);
    expect(nivel(conAcciones)).toBe(5);
    expect(puntosPosibles([], temporada, { ...Y, topeAcciones: 0 })).toBe(640);
  });

  it('a quien solo juega se le proyectan partidos, no entrenamientos', () => {
    const base = {
      hoy: '2026-06-30',
      fin: '2026-12-31',
      diasSemana: [],
      fechasEntrenamiento: [],
      fechasPartido: fechasDe([6], '2026-03-01').filter((f) => f <= '2026-06-30'),
      programados: 2,
    };
    const faltan = partidosQueFaltan(base) ?? 0;

    expect(faltan).toBeGreaterThanOrEqual(22);
    expect(faltan).toBeLessThanOrEqual(26);
    expect(partidosQueFaltan({ ...base, programados: 99 })).toBe(0);
    expect(partidosQueFaltan({ ...base, hoy: '2027-01-05' })).toBe(0);
    expect(partidosQueFaltan({ ...base, diasSemana: [2] })).toBeNull();
    expect(partidosQueFaltan({ ...base, fechasEntrenamiento: ['2026-04-01'] })).toBeNull();
    expect(partidosQueFaltan({ ...base, fechasPartido: ['2026-06-27'] })).toBeNull();
  });

  it('un goleador que va a la mitad no pasa de Crack', () => {
    const crack = Array.from({ length: 15 }, () =>
      partido({ nota: 9.5, goles: 3, asistencias: 1, figura: true }),
    );

    expect(nivelCon([2, 4], 50, 30, crack)).toBe(3);
  });

  it('quien entra a mitad de año se mide desde que llegó', () => {
    const fechas = fechasDe([2, 4], '2026-07-01');
    const puntos = calcularPuntos(asistiendo(fechas, 95), [], HOY_MES, Y);

    expect(
      calcularNivel(puntos.total, puntosPosibles(fechas, [], Y), UMBRALES_POR_DEFECTO).nivel,
    ).toBe(5);
  });

  it('un par de entrenamientos al final del año no dan Leyenda', () => {
    expect(puntosPosibles(['2026-12-29', '2026-12-31'], [], Y)).toBe(MINIMO_POSIBLE);
    expect(calcularNivel(20, MINIMO_POSIBLE, UMBRALES_POR_DEFECTO).nivel).toBe(1);
  });

  it('dice lo que falta y el avance; el máximo no tiene siguiente', () => {
    const avance = calcularNivel(1529, 2076, UMBRALES_POR_DEFECTO);
    expect(avance).toEqual({
      nivel: 4,
      metas: [0, 312, 727, 1142, 1557],
      faltan: 28,
      avance: 93,
    });
    expect(calcularNivel(1600, 2076, UMBRALES_POR_DEFECTO)).toMatchObject({
      nivel: 5,
      faltan: null,
      avance: 100,
    });
  });

  it('nadie baja de un nivel ya ganado', () => {
    expect(calcularNivel(500, 2076, UMBRALES_POR_DEFECTO, 4)).toMatchObject({
      nivel: 4,
      avance: 0,
      faltan: 1057,
    });
  });

  it('valida que cada nivel pida más que el anterior', () => {
    expect(umbralesValidos(UMBRALES_POR_DEFECTO)).toBe(true);
    expect(umbralesValidos({ ...UMBRALES_POR_DEFECTO, oro: 15 })).toBe(false);
    expect(umbralesValidos({ ...UMBRALES_POR_DEFECTO, diamante: 101 })).toBe(false);
  });

  it('los entrenamientos que faltan: por la regla, por el ritmo o dos por semana', () => {
    const base = { hoy: '2026-12-01', fin: '2026-12-31' };

    expect(entrenamientosQueFaltan({ ...base, diasSemana: [2], fechasHechas: [] })).toEqual([
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ]);
    expect(entrenamientosQueFaltan({ ...base, diasSemana: [], fechasHechas: [] })).toHaveLength(8);
    const unoPorSemana = fechasDe([3], '2026-05-01').filter((f) => f <= base.hoy);
    expect(
      entrenamientosQueFaltan({ ...base, diasSemana: [], fechasHechas: unoPorSemana }),
    ).toHaveLength(4);
    // Cambió de días y la regla vieja sigue activa: 4 días en papel, 1 real.
    expect(
      entrenamientosQueFaltan({ ...base, diasSemana: [1, 2, 3, 4], fechasHechas: unoPorSemana }),
    ).toHaveLength(4);
    expect(
      entrenamientosQueFaltan({
        hoy: '2027-01-05',
        fin: '2026-12-31',
        diasSemana: [2],
        fechasHechas: [],
      }),
    ).toEqual([]);
  });
});

describe('valores de la academia', () => {
  const con = (cambios: Partial<Valores>): Valores => ({ ...VALORES_YAKO, ...cambios });
  /** Entrenamientos de sobra para que el tope no estorbe. */
  const entrenos = asistiendo(fechasDe([2, 4]), 100);
  const rinde = (p: Partial<PartidoJugado>, v: Valores = Y) =>
    calcularPuntos(entrenos, [partido(p)], HOY_MES, v).rendimiento;

  it('las acciones de cada línea dan puntos, y la nota no las repite ni las borra', () => {
    // Su equipo recibió goles: nota baja y sin valla, pero lo que hizo cuenta.
    expect(rinde({ nota: 5.2, recuperaciones: 3, rechazos: 4, bloqueos: 1 })).toBe(28);
    expect(rinde({ nota: 9, goles: 2, tirosAlArco: 3 })).toBe(13);
    expect(rinde({ asistencias: 1, regates: 2, pases: 6 })).toBe(15);
    expect(rinde({ atajadas: 5, penalesAtajados: 1, salidasCentro: 1 })).toBe(21);
    expect(rinde({ vallaInvicta: true, figura: true })).toBe(15);
  });

  it('con los valores de antes da exactamente el cálculo de antes', () => {
    const accionesEnCero = { atajada: 0, salidaCentro: 0, recuperacion: 0, rechazo: 0, bloqueo: 0 };
    const antes = con({
      ...accionesEnCero,
      regate: 0,
      pase: 0,
      tiroAlArco: 0,
      gol: 3,
      asistencia: 3,
      penalAtajado: 5,
      nota: 5,
    });
    const jugado = {
      nota: 7.3,
      goles: 2,
      asistencias: 1,
      penalesAtajados: 1,
      vallaInvicta: true,
      figura: true,
      rechazos: 6,
      pases: 9,
    };

    // (7,3 − 6) × 5 + 3 × 3 + 5 + 5 + 10
    expect(rinde(jugado, antes)).toBe(36);
  });

  it('en 0 deja de contar, y la nota se puede activar', () => {
    expect(rinde({ rechazos: 4 }, con({ rechazo: 0 }))).toBe(0);
    expect(rinde({ nota: 7.5 }, con({ nota: 5 }))).toBe(8);
    expect(rinde({ nota: 4 }, con({ nota: 5 }))).toBe(0);
  });

  it('cuenta las acciones aunque no den puntos', () => {
    const { acciones } = calcularPuntos(
      [],
      [partido({ pases: 2, goles: 1 }), partido({ pases: 3 })],
      HOY_MES,
      con({ pase: 0 }),
    );
    expect(acciones).toMatchObject({ pase: 5, gol: 1, rechazo: 0 });
  });

  it('el tope es el porcentaje del total que diga la academia', () => {
    const muchos = [partido({ minutos: 0, goles: 99 })];
    const total = (topeAcciones: number) =>
      calcularPuntos([], muchos, HOY_MES, con({ topeAcciones }));

    expect(total(0)).toMatchObject({ partido: 20, rendimiento: 0 });
    expect(total(50)).toMatchObject({ rendimiento: 20, total: 40 });
    expect(total(60)).toMatchObject({ rendimiento: 30, total: 50 });
  });

  it('las amarillas restan si la academia quiere', () => {
    const p = [partido({ minutos: 0, amarillas: 2 })];
    expect(calcularPuntos([], p, HOY_MES, Y).descuento).toBe(0);
    expect(calcularPuntos([], p, HOY_MES, con({ amarilla: 3 })).descuento).toBe(6);
  });

  it('subir todo a la misma escala no regala ni quita niveles', () => {
    const doble = Object.fromEntries(
      Object.entries(Y).map(([k, v]) => [k, k === 'topeAcciones' ? v : v * 2]),
    ) as Valores;
    const fechas = fechasDe([2, 4]);
    const nivel = (v: Valores) =>
      calcularNivel(
        calcularPuntos(asistiendo(fechas, 60), [partido({ rechazos: 2 })], HOY_MES, v).total,
        puntosPosibles(fechas, [60, 60], v),
        UMBRALES_POR_DEFECTO,
      ).nivel;

    expect(minimoPosible(Y)).toBe(MINIMO_POSIBLE);
    expect(minimoPosible(doble)).toBe(2 * MINIMO_POSIBLE);
    expect(nivel(doble)).toBe(nivel(Y));
  });

  it('con valores mínimos el avance sigue siendo un número', () => {
    const casiNada = Object.fromEntries(
      Object.keys(Y).map((k) => [k, k === 'jugar' ? 1 : 0]),
    ) as Valores;
    const posibles = puntosPosibles([], [], casiNada);

    for (const ganado of [1, 2, 3, 4]) {
      const { avance, faltan } = calcularNivel(0, posibles, UMBRALES_POR_DEFECTO, ganado);
      expect(avance).toBe(0);
      expect(faltan).toBeGreaterThanOrEqual(0);
    }
  });

  it('valida los valores y completa lo que falte con los de Yako', () => {
    const valido = (v: unknown) => valoresSchema.safeParse(v).success;

    expect(valido(Y)).toBe(true);
    expect(valido(con({ gol: 101 }))).toBe(false);
    expect(valido(con({ gol: 1.5 }))).toBe(false);
    expect(valido(con({ topeAcciones: 61 }))).toBe(false);
    expect(valido(con({ entrenamiento: 0, jugar: 0 }))).toBe(false);
    expect(valido({ ...Y, gool: 3 })).toBe(false);
    expect(valido({ gol: 3 })).toBe(false);

    expect(leerValores(null)).toEqual(Y);
    expect(leerValores({ gol: 9 })).toEqual(con({ gol: 9 }));
    expect(leerValores({ gol: 'x' })).toEqual(Y);
    expect(mismosValores(Y, con({}))).toBe(true);
    expect(mismosValores(Y, con({ pase: 2 }))).toBe(false);
  });

  it('los nombres de los niveles', () => {
    expect([1, 2, 3, 4, 5].map(nombreNivel)).toEqual([
      'Promesa',
      'Talento',
      'Crack',
      'Estrella',
      'Leyenda',
    ]);
  });
});

describe('insignias sueltas', () => {
  const calcular = (partidos: PartidoJugado[], entrenamientos: EntrenamientoJugador[] = []) =>
    calcularLogros({ partidos, entrenamientos, mesEnCurso: HOY_MES, campeonEl: null });

  it('la familia que registra gana un grado con 1, 5 y 10 partidos', () => {
    const registrados = Array.from({ length: 10 }, (_, i) => ({
      partidoId: `p${i + 1}`,
      fecha: `2026-03-${String(i + 1).padStart(2, '0')}`,
    }));
    const con = (cuantos: number) =>
      calcularLogros({
        partidos: [],
        entrenamientos: [],
        mesEnCurso: HOY_MES,
        campeonEl: null,
        registrados: registrados.slice(0, cuantos),
      }).map((l) => [l.logro, l.partidoId]);
    const primero = ['familia_colaboradora_1', 'p1'];

    expect(con(0)).toEqual([]);
    expect(con(4)).toEqual([primero]);
    expect(con(10)).toEqual([
      primero,
      ['familia_colaboradora_2', 'p5'],
      ['familia_colaboradora_3', 'p10'],
    ]);
  });

  it('guarda la primera vez de cada una, con su partido', () => {
    const logros = calcular([
      partido({ partidoId: 'b', fecha: '2026-04-01', goles: 3, figura: true }),
      partido({ partidoId: 'a', fecha: '2026-03-01', goles: 1, deTorneo: true }),
      partido({ partidoId: 'c', fecha: '2026-05-01', atajadas: 5 }),
    ]);

    expect(logros).toEqual([
      { logro: 'primer_gol', fecha: '2026-03-01', partidoId: 'a' },
      { logro: 'hat_trick', fecha: '2026-04-01', partidoId: 'b' },
      { logro: 'muro', fecha: '2026-05-01', partidoId: 'c' },
      { logro: 'figura', fecha: '2026-04-01', partidoId: 'b' },
      { logro: 'debut_torneo', fecha: '2026-03-01', partidoId: 'a' },
    ]);
  });

  it('racha de 10, mes perfecto y juego limpio', () => {
    const entrenos = Array.from({ length: 11 }, (_, i) => ({
      fecha: `2026-03-${String(i + 1).padStart(2, '0')}`,
      presente: true,
    }));
    const limpios = Array.from({ length: 11 }, (_, i) =>
      partido({
        partidoId: `p${i}`,
        fecha: `2026-06-${String(i + 1).padStart(2, '0')}`,
        amarillas: i === 0 ? 1 : 0,
      }),
    );

    expect(calcular(limpios, entrenos)).toEqual([
      { logro: 'racha_10', fecha: '2026-03-10', partidoId: null },
      { logro: 'mes_perfecto', fecha: '2026-03-11', partidoId: null },
      { logro: 'juego_limpio', fecha: '2026-06-11', partidoId: 'p10' },
    ]);
  });
});

it('nombre corto e iniciales', () => {
  expect(nombreCortoEnEquipo('Tomás Herrera Díaz')).toBe('Tomás H.');
  expect(nombreCortoEnEquipo('Tomás')).toBe('Tomás');
  expect(iniciales(' ángela  ruiz ')).toBe('Á. R.');
});
