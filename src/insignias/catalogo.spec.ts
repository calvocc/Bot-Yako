import {
  aplicarTopeBono,
  contarGanadoresSimulacion,
  esSemanaBloqueada,
  insigniaParaFamilia,
  lunesDeSemana,
  proximasSemanas,
  resolverSemana,
  retosParaNino,
  slugClaveInsignia,
  type RetoCatalogoMinimo,
} from './catalogo';

describe('catalogo de retos e insignias (Entrega B)', () => {
  it('respeta el tope del 20 % sobre el total de puntos de la temporada', () => {
    // Base 400 -> máximo bono = 100 (100 / 500 = 20 %)
    expect(aplicarTopeBono(400, 30)).toBe(30);
    expect(aplicarTopeBono(400, 100)).toBe(100);
    expect(aplicarTopeBono(400, 250)).toBe(100);
    expect(aplicarTopeBono(0, 50)).toBe(0);
  });

  it('calcula lunes de semana y bloquea la semana en curso o pasadas', () => {
    expect(lunesDeSemana('2026-12-30')).toBe('2026-12-28'); // miércoles -> lunes
    expect(lunesDeSemana('2027-01-03')).toBe('2026-12-28'); // domingo -> lunes
    expect(proximasSemanas('2026-12-30', 4)).toEqual([
      '2026-12-28',
      '2027-01-04',
      '2027-01-11',
      '2027-01-18',
    ]);
    expect(esSemanaBloqueada('2026-12-28', '2026-12-30')).toBe(true);
    expect(esSemanaBloqueada('2026-12-21', '2026-12-30')).toBe(true);
    expect(esSemanaBloqueada('2027-01-04', '2026-12-30')).toBe(false);
  });

  it('completa una semana sin programar con los retos que llevan más tiempo sin salir', () => {
    const biblioteca: RetoCatalogoMinimo[] = [
      { id: 'r1', nombre: '50 toques', posiciones: [], esDestacado: true, archivadoEn: null },
      {
        id: 'r2',
        nombre: 'Saques largos',
        posiciones: ['arquero'],
        esDestacado: false,
        archivadoEn: null,
      },
      {
        id: 'r3',
        nombre: 'Cierre lateral',
        posiciones: ['defensa'],
        esDestacado: false,
        archivadoEn: null,
      },
      {
        id: 'r4',
        nombre: 'Pase filtrado',
        posiciones: ['medio'],
        esDestacado: false,
        archivadoEn: null,
      },
      {
        id: 'r5',
        nombre: 'Definición 1v1',
        posiciones: ['delantero'],
        esDestacado: false,
        archivadoEn: null,
      },
      {
        id: 'r6',
        nombre: 'Viejo archivado',
        posiciones: [],
        esDestacado: true,
        archivadoEn: new Date(),
      },
    ];

    const resuelta = resolverSemana({
      semana: '2027-01-04',
      programada: null,
      biblioteca,
      ultimoUso: new Map(),
    });

    expect(resuelta.autocompletada).toBe(true);
    expect(resuelta.retoSemanaId).toBe('r1');
    expect(resuelta.retoArqueroId).toBe('r2');
    expect(resuelta.retoDefensaId).toBe('r3');
    expect(resuelta.retoMedioId).toBe('r4');
    expect(resuelta.retoDelanteroId).toBe('r5');
  });

  it('entrega solo el reto de la semana a un niño sin Plus o sin posición, y separa el ranking', () => {
    const semana = {
      semana: '2027-01-04',
      retoSemanaId: 'r-sem',
      retoArqueroId: 'r-arq',
      retoDefensaId: 'r-def',
      retoMedioId: 'r-med',
      retoDelanteroId: 'r-del',
      insigniaSorpresaClave: null,
      autocompletada: false,
    };

    // Sin Plus: solo reto de la semana (cuenta en ranking)
    expect(retosParaNino({ semana, posicion: 'defensa', tienePlus: false })).toEqual([
      { retoId: 'r-sem', esDeLaSemana: true, cuentaEnRanking: true },
    ]);

    // Con Plus pero sin posición: solo reto de la semana
    expect(retosParaNino({ semana, posicion: null, tienePlus: true })).toEqual([
      { retoId: 'r-sem', esDeLaSemana: true, cuentaEnRanking: true },
    ]);

    // Con Plus y con posición: reto de la semana (ranking) + posición (NO ranking)
    expect(retosParaNino({ semana, posicion: 'defensa', tienePlus: true })).toEqual([
      { retoId: 'r-sem', esDeLaSemana: true, cuentaEnRanking: true },
      { retoId: 'r-def', esDeLaSemana: false, cuentaEnRanking: false },
    ]);
  });

  it('oculta la condición y nombre de una insignia sorpresa antes de ganarla', () => {
    const oculta = insigniaParaFamilia({
      clave: 'doblete',
      nombre: 'Doblete',
      icono: 'balon',
      sorpresa: true,
      ganada: false,
      metrica: 'goles',
      cantidad: 2,
    });
    expect(oculta.oculta).toBe(true);
    expect(oculta.nombre).not.toContain('Doblete');
    expect(oculta.clave).toBe('sorpresa');

    const ganada = insigniaParaFamilia({
      clave: 'doblete',
      nombre: 'Doblete',
      icono: 'balon',
      sorpresa: true,
      ganada: true,
      metrica: 'goles',
      cantidad: 2,
    });
    expect(ganada.oculta).toBe(false);
    expect(ganada.nombre).toBe('Doblete');
  });

  it('simula cuántos jugadores habrían ganado una insignia el mes pasado', () => {
    const filas = [
      { jugadorId: 'j1', partidoId: 'p1', fecha: '2026-11-05', posicion: 'defensa', cantidad: 3 },
      { jugadorId: 'j1', partidoId: 'p2', fecha: '2026-11-12', posicion: 'defensa', cantidad: 2 },
      { jugadorId: 'j2', partidoId: 'p1', fecha: '2026-11-05', posicion: 'delantero', cantidad: 4 },
    ];

    expect(
      contarGanadoresSimulacion({
        filas,
        posiciones: ['defensa'],
        cantidad: 3,
        ventana: 'partido',
      }),
    ).toBe(1);

    expect(
      contarGanadoresSimulacion({
        filas,
        posiciones: [],
        cantidad: 5,
        ventana: 'mes',
      }),
    ).toBe(1);

    expect(slugClaveInsignia('Cerrojo de Hierro!')).toBe('cerrojo_de_hierro');
  });
});
