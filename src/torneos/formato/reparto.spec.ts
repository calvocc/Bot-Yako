import {
  avisoDeInscritos,
  calcularEsquema,
  choquesDeAcademia,
  type EquipoReparto,
  erroresDeReparto,
  type Formato,
  formatoSchema,
  mejoresParaCompletar,
  ordenDeLlave,
  ordenarParaSorteo,
  repartir,
  separarAcademias,
  sugerirFormato,
} from '.';

const f = (o: Record<string, unknown>): Formato => formatoSchema.parse(o);
const eq = (
  i: number,
  academia: string | null = null,
  siembra: number | null = null,
): EquipoReparto => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  nombre: `E${i}`,
  academiaId: academia,
  siembra,
});
const primeraRonda = (o: Formato, n: number) =>
  calcularEsquema(o, n).copas[0].rondas[0].cruces.map((c) => [c.a, c.b]);

describe('mejores siguientes (mejores terceros)', () => {
  it('12 equipos en 3 grupos, pasan 2 + 2 mejores terceros: cuartos de final', () => {
    const o = f({ inicio: 'grupos', grupos: 3, pasan: 2, mejores: 2 });
    const e = calcularEsquema(o, 12);
    const c1 = e.copas[0];
    expect(c1.equipos).toBe(8);
    expect(c1.rondas[0].nombre).toBe('CUARTOS');
    expect(c1.rondas[0].cruces.flatMap((c) => [c.a, c.b])).toEqual(
      expect.arrayContaining(['Mejor 3.º 1', 'Mejor 3.º 2']),
    );
    expect(e.grupos[0].puestos[2]).toMatchObject({ puesto: 3, mejores: 2 });
  });

  it('24 equipos en 6 grupos, pasan 2 + 4 mejores: octavos', () => {
    const o = f({ inicio: 'grupos', grupos: 6, pasan: 2, mejores: 4 });
    const c1 = calcularEsquema(o, 24).copas[0];
    expect(c1.equipos).toBe(16);
    expect(c1.rondas[0].nombre).toBe('OCTAVOS');
  });

  it('con copas, los demás de ese puesto van a su copa', () => {
    const o = f({ inicio: 'grupos', grupos: 3, pasan: 2, mejores: 2, resto: 'copas' });
    const e = calcularEsquema(o, 12);
    expect(e.copas[1].rondas[0].cruces.flatMap((c) => [c.a, c.b])).toContain('Otro 3.º 1');
  });

  it('la sugerencia lo propone solo', () => {
    expect(mejoresParaCompletar(3, 2)).toBe(2);
    expect(mejoresParaCompletar(6, 2)).toBe(4);
    expect(mejoresParaCompletar(4, 2)).toBe(0);
    expect(mejoresParaCompletar(5, 2)).toBe(0); // harían falta 6 > 5 grupos
    const s = sugerirFormato(12);
    expect(s.opciones.some((op) => op.formato.mejores === 2)).toBe(true);
  });

  it('no deja más mejores que grupos', () => {
    expect(formatoSchema.safeParse({ inicio: 'grupos', grupos: 2, mejores: 3 }).success).toBe(
      false,
    );
  });
});

describe('siembra de llaves', () => {
  it.each([
    [4, [1, 4, 2, 3]],
    [8, [1, 8, 4, 5, 2, 7, 3, 6]],
  ])('orden estándar para %i', (p, orden) => {
    expect(ordenDeLlave(p)).toEqual(orden);
  });

  it('para 16, el 1 y el 2 solo se cruzan en la final y cada par suma 17', () => {
    const o = ordenDeLlave(16);
    expect(o).toHaveLength(16);
    expect(new Set(o).size).toBe(16);
    for (let i = 0; i < 16; i += 2) expect(o[i] + o[i + 1]).toBe(17);
    expect(o.indexOf(1) < 8).not.toBe(o.indexOf(2) < 8);
  });

  it('eliminación directa: 1.º contra el último', () => {
    const o = f({ inicio: 'directo' });
    const nombres = Array.from({ length: 8 }, (_, i) => `S${i + 1}`);
    const cruces = calcularEsquema(o, nombres).copas[0].rondas[0].cruces;
    expect(cruces.map((c) => [c.a, c.b])).toEqual([
      ['S1', 'S8'],
      ['S4', 'S5'],
      ['S2', 'S7'],
      ['S3', 'S6'],
    ]);
  });

  it('los byes caen en los mejores sembrados', () => {
    const o = f({ inicio: 'directo' });
    const nombres = Array.from({ length: 6 }, (_, i) => `S${i + 1}`);
    const cruces = calcularEsquema(o, nombres).copas[0].rondas[0].cruces;
    const byes = cruces.filter((c) => c.b === null).map((c) => c.a);
    expect(byes.sort()).toEqual(['S1', 'S2']);
  });

  it.each([
    [2, 2, 8],
    [4, 2, 16],
    [8, 2, 32],
    [4, 1, 16],
  ])('con %i grupos y pasan %i, ningún cruce inicial es del mismo grupo', (g, pasan, n) => {
    const o = f({ inicio: 'grupos', grupos: g, pasan });
    for (const [a, b] of primeraRonda(o, n)) {
      if (!b) continue;
      expect(a?.slice(-1)).not.toBe(b.slice(-1));
    }
  });
});

describe('reparto en grupos', () => {
  it('los sembrados van primero, en su orden; el resto se sortea', () => {
    const equipos = [eq(1), eq(2, null, 2), eq(3), eq(4, null, 1), eq(5)];
    const o1 = ordenarParaSorteo(equipos, 7).map((e) => e.nombre);
    expect(o1.slice(0, 2)).toEqual(['E4', 'E2']);
    expect(ordenarParaSorteo(equipos, 7).map((e) => e.nombre)).toEqual(o1);
  });

  it('separa equipos de la misma academia cuando hay grupos suficientes', () => {
    const grupos = [
      [eq(1, 'a'), eq(2, 'a'), eq(3, 'b')],
      [eq(4, 'c'), eq(5, 'd'), eq(6, 'e')],
    ];
    expect(choquesDeAcademia(grupos)).toBe(1);
    const r = separarAcademias(grupos);
    expect(choquesDeAcademia(r)).toBe(0);
    // Los cabezas de grupo no se mueven.
    expect(r[0][0].nombre).toBe('E1');
    expect(r[1][0].nombre).toBe('E4');
    expect(r.flat()).toHaveLength(6);
  });

  it('con más equipos de una academia que grupos, deja lo mejor posible', () => {
    const grupos = [
      [eq(1, 'a'), eq(2, 'a')],
      [eq(3, 'a'), eq(4, 'b')],
    ];
    const r = separarAcademias(grupos);
    expect(choquesDeAcademia(r)).toBe(1);
  });

  it('el reparto automático se repite igual con la misma semilla', () => {
    const o = f({ inicio: 'grupos', grupos: 2, sorteo: 42 });
    const equipos = Array.from({ length: 8 }, (_, i) => eq(i + 1, i < 2 ? 'x' : null));
    const a = repartir(o, equipos);
    const b = repartir(o, equipos);
    expect(a.grupos.map((g) => g.map((e) => e.id))).toEqual(
      b.grupos.map((g) => g.map((e) => e.id)),
    );
    expect(choquesDeAcademia(a.grupos)).toBe(0);
    expect(a.estado).toBe('automatico');
  });

  it('usa el reparto manual si cuadra; si no, lo marca desactualizado', () => {
    const equipos = [eq(1), eq(2), eq(3), eq(4)];
    const manual = [
      [equipos[0].id, equipos[3].id],
      [equipos[1].id, equipos[2].id],
    ];
    const o = f({ inicio: 'grupos', grupos: 2, reparto: manual });
    const r = repartir(o, equipos);
    expect(r.estado).toBe('manual');
    expect(r.grupos[0].map((e) => e.nombre)).toEqual(['E1', 'E4']);
    expect(repartir(o, [...equipos, eq(5)]).estado).toBe('manual_desactualizado');
  });

  it('valida el reparto manual', () => {
    const ids = [eq(1).id, eq(2).id, eq(3).id, eq(4).id];
    expect(erroresDeReparto([ids.slice(0, 2), ids.slice(2)], ids)).toEqual([]);
    expect(erroresDeReparto([ids.slice(0, 2), [ids[2], ids[2]]], ids).length).toBeGreaterThan(0);
    expect(erroresDeReparto([ids.slice(0, 3), [eq(9).id]], ids).length).toBeGreaterThan(0);
    expect(erroresDeReparto([ids], ids, 2)).toHaveLength(1);
  });

  it('avisa cuando cambian los confirmados desde que se guardó', () => {
    const ids = [eq(1).id, eq(2).id, eq(3).id];
    const o = f({ inicio: 'grupos', grupos: 1, inscritos: ids });
    expect(avisoDeInscritos(o, ids)).toBeNull();
    const aviso = avisoDeInscritos(o, [ids[0], ids[1], eq(4).id, eq(5).id]);
    expect(aviso).toMatchObject({ entraron: 2, salieron: 1 });
    expect(aviso?.mensaje).toContain('se recalcula');
    const conManual = f({ inicio: 'grupos', grupos: 1, inscritos: ids, reparto: [ids] });
    expect(avisoDeInscritos(conManual, ids.slice(0, 2))?.mensaje).toContain('desactualizado');
  });
});

describe('reglas de tabla', () => {
  it('desempates y walkover por defecto', () => {
    const o = f({ inicio: 'grupos' });
    expect(o.desempates).toEqual([
      'puntos',
      'diferencia_gol',
      'goles_favor',
      'duelo_directo',
      'menos_tarjetas',
      'sorteo',
    ]);
    expect(o.walkover).toEqual({ ganador: 3, perdedor: 0 });
    expect(
      formatoSchema.safeParse({ inicio: 'grupos', walkover: { ganador: 0, perdedor: 0 } }).success,
    ).toBe(false);
    expect(
      formatoSchema.safeParse({ inicio: 'grupos', desempates: ['puntos', 'puntos'] }).success,
    ).toBe(false);
  });
});
