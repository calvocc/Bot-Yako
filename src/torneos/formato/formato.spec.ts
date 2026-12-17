import {
  calcularEsquema,
  fechasDeLiga,
  type Formato,
  formatoDesdePlantilla,
  formatoSchema,
  generarLiga,
  plantillaDesdeFormato,
  plantillaSchema,
  repartirEnGrupos,
  sortear,
  sugerirFormato,
  tamanosDeGrupos,
} from '.';

const f = (o: Partial<Formato> & Pick<Formato, 'inicio'>): Formato => formatoSchema.parse(o);
const COPAS_16 = f({ inicio: 'grupos', grupos: 4, pasan: 2, resto: 'copas' });

describe('generarLiga (método del círculo)', () => {
  it.each([2, 3, 4, 5, 6, 7, 10])('con %i equipos, todos se cruzan una sola vez', (n) => {
    const equipos = Array.from({ length: n }, (_, i) => i);
    const fechas = generarLiga(equipos);
    expect(fechas).toHaveLength(fechasDeLiga(n));

    const cruces = new Set<string>();
    for (const fecha of fechas) {
      const juegan = fecha.partidos.flatMap((p) => [p.local, p.visitante]);
      // Nadie juega dos veces la misma fecha.
      expect(new Set(juegan).size).toBe(juegan.length);
      if (n % 2) expect(fecha.descansa).not.toBeNull();
      else expect(fecha.descansa).toBeNull();
      for (const p of fecha.partidos) {
        const clave = [p.local, p.visitante].sort().join('-');
        expect(cruces.has(clave)).toBe(false);
        cruces.add(clave);
      }
    }
    expect(cruces.size).toBe((n * (n - 1)) / 2);
  });

  it('con número impar, cada equipo descansa una sola fecha', () => {
    const fechas = generarLiga(['A', 'B', 'C', 'D', 'E']);
    expect(fechas.map((x) => x.descansa).sort()).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('ida y vuelta repite los cruces con la localía invertida', () => {
    const fechas = generarLiga(['A', 'B', 'C', 'D'], true);
    expect(fechas).toHaveLength(6);
    expect(fechas[3].partidos[0]).toEqual({
      local: fechas[0].partidos[0].visitante,
      visitante: fechas[0].partidos[0].local,
    });
  });

  it('con menos de 2 equipos no hay fechas', () => {
    expect(generarLiga(['A'])).toEqual([]);
  });
});

describe('grupos', () => {
  it('si no da exacto, los primeros grupos llevan uno más', () => {
    expect(tamanosDeGrupos(16, 3)).toEqual([6, 5, 5]);
    expect(tamanosDeGrupos(16, 4)).toEqual([4, 4, 4, 4]);
    // Nunca un grupo de un solo equipo.
    expect(tamanosDeGrupos(5, 4)).toEqual([3, 2]);
  });

  it('reparte en serpentina', () => {
    expect(repartirEnGrupos([1, 2, 3, 4, 5, 6, 7, 8], [4, 4])).toEqual([
      [1, 4, 5, 8],
      [2, 3, 6, 7],
    ]);
    expect(repartirEnGrupos([1, 2, 3, 4, 5], [3, 2])).toEqual([
      [1, 4, 5],
      [2, 3],
    ]);
  });

  it('el sorteo es reproducible con la misma semilla', () => {
    const equipos = Array.from({ length: 16 }, (_, i) => `E${i}`);
    expect(sortear(equipos, 7)).toEqual(sortear(equipos, 7));
    expect(sortear(equipos, 7)).not.toEqual(sortear(equipos, 8));
    expect([...sortear(equipos, 3)].sort()).toEqual([...equipos].sort());
  });
});

describe('calcularEsquema (las cifras del paso 3 con 16 equipos)', () => {
  it.each<[string, Formato, number, number]>([
    ['grupos y copas por puesto', COPAS_16, 40, 6],
    ['grupos y eliminación', f({ inicio: 'grupos', grupos: 4, pasan: 2 }), 32, 6],
    ['eliminación directa', f({ inicio: 'directo' }), 16, 4],
    ['liga', f({ inicio: 'grupos', grupos: 1 }), 120, 15],
    ['liga con final', f({ inicio: 'grupos', grupos: 1, pasan: 2 }), 121, 16],
    ['liga con semifinal', f({ inicio: 'grupos', grupos: 1, pasan: 4 }), 124, 17],
  ])('%s', (_, formato, partidos, fechas) => {
    const e = calcularEsquema(formato, 16);
    expect([e.partidos, e.fechas]).toEqual([partidos, fechas]);
  });

  it('copas por puesto: nadie queda eliminado y cada copa tiene su cuadro', () => {
    const e = calcularEsquema(COPAS_16, 16);
    expect(e.copas.map((c) => [c.nombre, c.equipos, c.partidos])).toEqual([
      ['Copa 1', 8, 8],
      ['Copa 2', 4, 4],
      ['Copa 3', 4, 4],
    ]);
    expect(e.grupos[0].puestos.map((p) => p.destino)).toEqual(['C1', 'C1', 'C2', 'C3']);
    expect(e.minimoPartidosPorEquipo).toBe(4);

    const copa1 = e.copas[0];
    expect(copa1.rondas.map((r) => r.nombre)).toEqual(['CUARTOS', 'SEMIFINAL', 'FINAL']);
    expect(copa1.rondas[0].cruces[0]).toMatchObject({
      numero: 1,
      a: '1.º A',
      b: '2.º D',
      fecha: 4,
    });
    expect(copa1.rondas[1].cruces[0]).toMatchObject({ a: 'Ganador P1', b: 'Ganador P2', fecha: 5 });
    expect(copa1.rondas[2].cruces.map((c) => c.tercerPuesto ?? false)).toEqual([false, true]);
  });

  it('usa los nombres propios de las copas y los destinos elegidos', () => {
    const e = calcularEsquema(
      f({
        inicio: 'grupos',
        grupos: 4,
        pasan: 2,
        resto: 'copas',
        destinos: { '3': 'C2', '4': 'C2' },
        nombresCopas: { C1: 'Copa Campeones', C2: 'Copa Amistad' },
      }),
      16,
    );
    expect(e.copas.map((c) => [c.nombre, c.equipos])).toEqual([
      ['Copa Campeones', 8],
      ['Copa Amistad', 8],
    ]);
  });

  it('una copa sin potencia de 2: los mejores sembrados pasan directo', () => {
    const e = calcularEsquema(f({ inicio: 'directo', tercerPuesto: false }), 6);
    const primera = e.copas[0].rondas[0];
    expect(primera.nombre).toBe('CUARTOS');
    expect(primera.cruces.filter((c) => c.b === null)).toHaveLength(2);
    expect(primera.cruces.filter((c) => c.b === null).every((c) => c.fecha === null)).toBe(true);
    expect(e.partidos).toBe(5);
    // El que pasó directo aparece con su nombre en la semifinal.
    expect(e.copas[0].rondas[1].cruces[0].a).toBe('Equipo 1');
  });

  it('pone los equipos en los grupos y respeta el número de pasan', () => {
    const nombres = Array.from({ length: 10 }, (_, i) => `E${i + 1}`);
    const e = calcularEsquema(f({ inicio: 'grupos', grupos: 3, pasan: 9 }), nombres);
    expect(e.grupos.map((g) => g.tamano)).toEqual([4, 3, 3]);
    expect(e.grupos[0].equipos).toEqual(['E1', 'E6', 'E7', 'E10']);
    // Pasan como mucho los del grupo más pequeño.
    expect(e.copas[0].equipos).toBe(9);
  });

  it('ida y vuelta en grupos y en llaves (la final es única)', () => {
    const e = calcularEsquema(
      f({
        inicio: 'grupos',
        grupos: 2,
        pasan: 2,
        vuelta: 'ida_vuelta',
        cruce: 'ida_vuelta',
        tercerPuesto: false,
      }),
      8,
    );
    expect(e.partidosGrupos).toBe(24);
    expect(e.fechasGrupos).toBe(6);
    // Semis ida y vuelta (4) + final única (1).
    expect(e.partidos).toBe(29);
    expect(e.fechas).toBe(9);
  });
});

describe('plantillas', () => {
  it('guardan el tamaño de grupo y se aplican a otra cantidad de equipos', () => {
    const reglas = plantillaDesdeFormato(COPAS_16, 16);
    expect(reglas.tamGrupo).toBe(4);
    expect(plantillaSchema.parse(reglas)).toEqual(reglas);
    expect(formatoDesdePlantilla(reglas, 12).grupos).toBe(3);
    expect(formatoDesdePlantilla(reglas, 3).grupos).toBe(1);
  });

  it('el esquema zod rechaza configuraciones inválidas', () => {
    expect(formatoSchema.safeParse({ inicio: 'grupos', grupos: 0 }).success).toBe(false);
    expect(formatoSchema.safeParse({ inicio: 'mixto' }).success).toBe(false);
    expect(formatoSchema.safeParse({ inicio: 'grupos', destinos: { '3': 'C9' } }).success).toBe(
      false,
    );
  });
});

describe('sugerirFormato (§5.0)', () => {
  const plantillas = (n: number, fechas?: number) =>
    sugerirFormato(n, { fechas }).opciones.map((o) => [o.plantilla, o.titulo]);

  it('6 equipos: liga ida y vuelta, o solo ida con final', () => {
    expect(plantillas(6)).toEqual([
      ['liga', 'Liga ida y vuelta'],
      ['liga', 'Liga solo ida, con final entre 1.º y 2.º'],
    ]);
  });

  it('10 equipos: liga solo ida, o 2 grupos con semifinal y final', () => {
    expect(plantillas(10)).toEqual([
      ['liga', 'Liga solo ida'],
      ['grupos_eliminacion', '2 grupos, semifinal y final'],
    ]);
  });

  it('16 equipos: 4 grupos de 4 y copas por puesto, nadie eliminado', () => {
    const s = sugerirFormato(16, { fechas: 8 });
    expect(s.opciones[0]).toMatchObject({
      plantilla: 'grupos_copas',
      partidos: 40,
      fechas: 6,
      cabe: true,
      minimoPartidosPorEquipo: 4,
    });
    expect(s.opciones).toHaveLength(3);
    expect(s.aviso).toBeNull();
  });

  it('24 equipos: grupos de 4, con eliminación directa como alternativa', () => {
    const s = sugerirFormato(24);
    expect(s.opciones[0].formato.grupos).toBe(6);
    expect(s.opciones[0].cabe).toBeNull();
    expect(s.opciones[2].plantilla).toBe('eliminacion_directa');
  });

  it('con muchos equipos no pasa de 16 grupos (el tope del formato)', () => {
    for (const n of [68, 72, 80, 81, 100, 256]) {
      const s = sugerirFormato(n);
      expect(s.opciones.length).toBeGreaterThan(0);
      for (const o of s.opciones) expect(o.formato.grupos).toBeLessThanOrEqual(16);
    }
    expect(sugerirFormato(68).opciones[0].formato.grupos).toBe(16);
  });

  it('grupos de 5 cuando no da exacto en 4', () => {
    expect(sugerirFormato(15).opciones[0].formato.grupos).toBe(3);
    expect(sugerirFormato(11).opciones[0].formato.grupos).toBe(3);
  });

  it('si no cabe, baja a la siguiente y explica por qué', () => {
    const s = sugerirFormato(6, { fechas: 6 });
    expect(s.opciones[0].titulo).toBe('Liga solo ida, con final entre 1.º y 2.º');
    expect(s.opciones[1]).toMatchObject({ cabe: false, motivo: 'Necesita 10 fechas y tienes 6.' });
    expect(s.aviso).toContain('Necesita 10 fechas');
  });

  it('avisa si nada cabe, y también mira cuántos partidos caben por fecha', () => {
    expect(sugerirFormato(6, { fechas: 2 }).aviso).toContain('Ninguna opción cabe');
    const s = sugerirFormato(16, { fechas: 8, partidosPorFecha: 4 });
    expect(s.opciones[0].motivo).toBeNull();
    expect(s.opciones[0].partidos).toBeLessThanOrEqual(32);
  });

  it('con menos de 2 equipos no sugiere nada', () => {
    expect(sugerirFormato(1).opciones).toEqual([]);
  });
});
