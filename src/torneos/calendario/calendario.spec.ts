import { type Formato, formatoSchema } from '../formato';
import {
  agendar,
  choques,
  diasDeJuego,
  disponibilidadSchema,
  fechasDisponibles,
  normalizarDiasJuego,
  type PartidoPlan,
  planDePartidos,
} from '.';

const f = (o: Record<string, unknown>): Formato => formatoSchema.parse(o);
const ids = (n: number) => Array.from({ length: n }, (_, i) => `e${i + 1}`);
const enGrupos = (todos: string[], g: number) =>
  Array.from({ length: g }, (_, i) => todos.filter((_, k) => k % g === i));

describe('planDePartidos', () => {
  it.each([
    [4, false, 6],
    [5, false, 10],
    [4, true, 12],
  ])('liga de %i (ida y vuelta: %s): %i partidos, todos con equipos', (n, iv, total) => {
    const o = f({ inicio: 'grupos', grupos: 1, pasan: 0, vuelta: iv ? 'ida_vuelta' : 'ida' });
    const plan = planDePartidos(o, ids(n), [ids(n)]);
    expect(plan.fases).toEqual([{ tipo: 'grupos', copaOrden: null, copaNombre: null }]);
    expect(plan.partidos).toHaveLength(total);
    expect(plan.partidos.every((p) => p.localId && p.visitanteId && p.grupo === 0)).toBe(true);
    expect(new Set(plan.partidos.map((p) => p.numero)).size).toBe(total);
  });

  it('grupos y semis: las llaves llevan etiquetas y punteros al siguiente', () => {
    const o = f({ inicio: 'grupos', grupos: 2, pasan: 2, tercerPuesto: true });
    const todos = ids(8);
    const plan = planDePartidos(o, todos, enGrupos(todos, 2));
    expect(plan.fases.map((x) => x.tipo)).toEqual(['grupos', 'llaves']);
    expect(plan.grupos.map((g) => g.nombre)).toEqual(['Grupo A', 'Grupo B']);
    const llaves = plan.partidos.filter((p) => p.fase === 1);
    expect(llaves).toHaveLength(4); // 2 semis, final y tercer puesto
    const semis = llaves.filter((p) => p.ronda === 1);
    expect(semis.every((p) => p.etiquetaLocal && !p.localId)).toBe(true);
    const final = llaves.find((p) => p.ronda === 2 && !p.tercerPuesto) as PartidoPlan;
    expect(semis.map((s) => s.siguiente)).toEqual([
      { clave: final.clave, lado: 'local' },
      { clave: final.clave, lado: 'visitante' },
    ]);
    const tercero = llaves.find((p) => p.tercerPuesto) as PartidoPlan;
    expect(tercero.etiquetaLocal).toBe('Perdedor semi 1');
    expect(tercero.fechaTorneo).toBe(final.fechaTorneo);
    // Las llaves van después de las fechas de grupos (grupos de 4: 3 fechas).
    expect(Math.min(...semis.map((s) => s.fechaTorneo))).toBe(4);
  });

  it('ida y vuelta en llaves: dos partidos por cruce menos la final', () => {
    const o = f({ inicio: 'directo', cruce: 'ida_vuelta' });
    const plan = planDePartidos(o, ids(4), [ids(4)]);
    const semis = plan.partidos.filter((p) => p.ronda === 1);
    expect(semis).toHaveLength(4);
    const [ida, vuelta] = semis.filter((p) => p.llave === semis[0].llave);
    expect(vuelta.vuelta).toBe(true);
    expect([vuelta.localId, vuelta.visitanteId]).toEqual([ida.visitanteId, ida.localId]);
    expect(vuelta.fechaTorneo).toBe(ida.fechaTorneo + 1);
    // El puntero va en la vuelta.
    expect(ida.siguiente).toBeNull();
    expect(vuelta.siguiente).not.toBeNull();
    expect(plan.partidos.filter((p) => p.ronda === 2 && !p.tercerPuesto)).toHaveLength(1);
  });

  it('eliminación directa con byes: el que pasa directo ya está en la ronda 2', () => {
    const o = f({ inicio: 'directo' });
    const plan = planDePartidos(o, ids(6), [ids(6)]);
    expect(plan.partidos.filter((p) => p.ronda === 1)).toHaveLength(2);
    const ronda2 = plan.partidos.filter((p) => p.ronda === 2);
    // e1 y e2 tienen bye: ya están en la semifinal.
    const conocidos = ronda2.flatMap((p) => [p.localId, p.visitanteId]).filter(Boolean);
    expect(conocidos.sort()).toEqual(['e1', 'e2']);
  });

  it('eliminación directa con menos de 2 equipos deja la fase sin partidos', () => {
    const plan = planDePartidos(f({ inicio: 'directo' }), ['e1'], [['e1']]);
    expect(plan.fases).toHaveLength(1);
    expect(plan.partidos).toHaveLength(0);
  });
});

describe('disponibilidad', () => {
  it('valida días y horas', () => {
    expect(
      disponibilidadSchema.safeParse([{ dia: 'sabado', desde: '08:00', hasta: '12:00' }]).success,
    ).toBe(true);
    expect(
      disponibilidadSchema.safeParse([{ dia: 'sabado', desde: '12:00', hasta: '08:00' }]).success,
    ).toBe(false);
    expect(
      disponibilidadSchema.safeParse([{ dia: 'feriado', desde: '08:00', hasta: '09:00' }]).success,
    ).toBe(false);
  });

  it('días de juego: solo los que tienen cancha', () => {
    // 2026-03-07 es sábado.
    const canchas = [
      { id: 'c1', disponibilidad: [{ dia: 'sabado' as const, desde: '08:00', hasta: '10:00' }] },
    ];
    expect(diasDeJuego('2026-03-01', '2026-03-21', canchas)).toEqual([
      '2026-03-07',
      '2026-03-14',
      '2026-03-21',
    ]);
  });
});

describe('agendar', () => {
  const canchas = [
    { id: 'c1', disponibilidad: [{ dia: 'sabado' as const, desde: '08:00', hasta: '10:00' }] },
    { id: 'c2', disponibilidad: [{ dia: 'sabado' as const, desde: '08:00', hasta: '09:00' }] },
  ];
  const opciones = { desde: '2026-03-07', hasta: '2026-03-14', canchas };
  const p = (id: string, fechaTorneo: number, l: string, v: string) => ({
    id,
    fechaTorneo,
    localId: l,
    visitanteId: v,
    duracion: 60,
  });

  it('reparte por fecha del torneo, primero las horas tempranas', () => {
    const r = agendar(
      [p('a', 1, 'e1', 'e2'), p('b', 1, 'e3', 'e4'), p('c', 2, 'e1', 'e3')],
      opciones,
    );
    expect(r.get('a')).toEqual({ fecha: '2026-03-07', hora: '08:00', canchaId: 'c1' });
    expect(r.get('b')).toEqual({ fecha: '2026-03-07', hora: '08:00', canchaId: 'c2' });
    expect(r.get('c')).toEqual({ fecha: '2026-03-14', hora: '08:00', canchaId: 'c1' });
  });

  it('un equipo no juega dos a la vez y lo que no cabe queda sin programar', () => {
    const r = agendar(
      [
        p('a', 1, 'e1', 'e2'),
        p('b', 1, 'e1', 'e3'),
        p('c', 1, 'e5', 'e6'),
        p('d', 1, 'e7', 'e8'),
        p('x', 3, 'e1', 'e2'),
      ],
      opciones,
    );
    expect(r.get('a')?.hora).toBe('08:00');
    expect(r.get('b')?.hora).toBe('09:00'); // e1 ya juega a las 8
    expect(r.get('c')).toEqual({ fecha: '2026-03-07', hora: '08:00', canchaId: 'c2' });
    expect(r.get('d')).toBeNull(); // 3 turnos en el día
    expect(r.get('x')).toBeNull(); // no hay tercera fecha
  });

  it('no pisa lo que ya ocupa la grilla', () => {
    const ocupados = [
      {
        id: 'o',
        fecha: '2026-03-07',
        hora: '08:00',
        canchaId: 'c1',
        localId: 'z1',
        visitanteId: 'z2',
        duracion: 60,
      },
    ];
    const r = agendar([p('a', 1, 'e1', 'e2')], { ...opciones, ocupados });
    expect(r.get('a')).toEqual({ fecha: '2026-03-07', hora: '08:00', canchaId: 'c2' });
  });
});

describe('choques', () => {
  const base = { duracion: 60, localId: null, visitanteId: null, canchaId: null };
  it('marca equipo y cancha a la vez, y no los que no se pisan', () => {
    const r = choques([
      {
        ...base,
        id: 'a',
        fecha: '2026-03-07',
        hora: '08:00',
        canchaId: 'c1',
        localId: 'e1',
        visitanteId: 'e2',
      },
      {
        ...base,
        id: 'b',
        fecha: '2026-03-07',
        hora: '08:30',
        canchaId: 'c1',
        localId: 'e3',
        visitanteId: 'e1',
      },
      {
        ...base,
        id: 'c',
        fecha: '2026-03-07',
        hora: '09:30',
        canchaId: 'c1',
        localId: 'e1',
        visitanteId: 'e4',
      },
      { ...base, id: 'd', fecha: null, hora: null, localId: 'e1', visitanteId: 'e2' },
    ]);
    expect(r).toEqual([
      { tipo: 'cancha', id: 'c1', fecha: '2026-03-07', partidos: ['a', 'b'] },
      { tipo: 'equipo', id: 'e1', fecha: '2026-03-07', partidos: ['a', 'b'] },
    ]);
  });
});

describe('fechasDisponibles', () => {
  it('con días marcados cuenta cada día del rango que cae en ellos', () => {
    // 6 al 9 de marzo de 2027: sábado, domingo, lunes y martes.
    expect(
      fechasDisponibles('2027-03-06', '2027-03-09', ['sabado', 'domingo', 'lunes', 'martes']),
    ).toEqual({ fechas: 4, origen: 'dias_juego' });
    // Liga de sábados de marzo a mayo: 13 sábados.
    expect(fechasDisponibles('2027-03-06', '2027-05-29', ['sabado'])).toEqual({
      fechas: 13,
      origen: 'dias_juego',
    });
    // Ningún día marcado cae en el rango.
    expect(fechasDisponibles('2027-03-08', '2027-03-09', ['sabado'])).toEqual({
      fechas: 0,
      origen: 'dias_juego',
    });
  });

  it('sin días marcados, una fecha por semana (como antes)', () => {
    expect(fechasDisponibles('2027-03-06', '2027-03-09', null)).toEqual({
      fechas: 1,
      origen: 'semanal',
    });
    expect(fechasDisponibles('2027-03-06', '2027-03-20', [])).toEqual({
      fechas: 3,
      origen: 'semanal',
    });
  });

  it('sin rango válido no hay fechas', () => {
    expect(fechasDisponibles(null, '2027-03-09', ['sabado'])).toEqual({
      fechas: null,
      origen: null,
    });
    expect(fechasDisponibles('2027-03-09', '2027-03-06', null)).toEqual({
      fechas: null,
      origen: null,
    });
  });

  it('normaliza los días: sin repetir, en orden de la semana, null si no queda ninguno', () => {
    expect(normalizarDiasJuego(['sabado', 'lunes', 'sabado'])).toEqual(['lunes', 'sabado']);
    expect(normalizarDiasJuego([])).toBeNull();
    expect(normalizarDiasJuego(null)).toBeNull();
  });
});

describe('agendar con varias fechas por día', () => {
  const canchas = [
    { id: 'c1', disponibilidad: [{ dia: 'sabado' as const, desde: '08:00', hasta: '12:00' }] },
  ];
  const p = (id: string, fechaTorneo: number, l: string, v: string) => ({
    id,
    fechaTorneo,
    localId: l,
    visitanteId: v,
    duracion: 60,
  });

  it('con 2 fechas por día, el mismo equipo juega dos partidos el sábado sin pisarse', () => {
    const r = agendar([p('a', 1, 'e1', 'e2'), p('b', 2, 'e1', 'e3'), p('c', 3, 'e2', 'e3')], {
      desde: '2026-03-07',
      hasta: '2026-03-14',
      canchas,
      fechasPorDia: 2,
    });
    expect(r.get('a')).toEqual({ fecha: '2026-03-07', hora: '08:00', canchaId: 'c1' });
    expect(r.get('b')).toEqual({ fecha: '2026-03-07', hora: '09:00', canchaId: 'c1' });
    expect(r.get('c')).toEqual({ fecha: '2026-03-14', hora: '08:00', canchaId: 'c1' });
  });

  it('por defecto, una fecha por día', () => {
    const r = agendar([p('a', 1, 'e1', 'e2'), p('b', 2, 'e1', 'e3')], {
      desde: '2026-03-07',
      hasta: '2026-03-14',
      canchas,
    });
    expect(r.get('b')?.fecha).toBe('2026-03-14');
  });
});
