import {
  HERNAN,
  JACOB,
  TOMAS,
  notaDePrueba,
  temporadaDePrueba,
} from '../ia/testing/temporada-de-prueba';
import type { RendimientoPartido } from '../resumen/resumen.service';
import { textosAlertas } from '../textos/estadisticas';
import { alertasDe } from './alertas';
import { rendimientoDelAmbito } from './rendimiento';
import { partidoDePrueba } from './testing/datos-pdf';

/**
 * Cuatro derrotas seguidas: Hernán juega todo, Jacob casi nada, y los goles
 * en contra caen entre el 41' y el 50', varios justo después de anotar.
 */
function temporadaComplicada() {
  const plantilla = [HERNAN, JACOB, TOMAS];
  const partidos = ['p4', 'p3', 'p2', 'p1'].map((id) =>
    partidoDePrueba({ id, marcadorPropio: 1, marcadorRival: 3 }),
  );
  const porPartido: RendimientoPartido[] = partidos.map((p) => ({
    partidoId: p.id,
    notas: [
      notaDePrueba('h', {
        tirosAlArco: 1,
        pases: 3,
        regates: 1,
        recuperaciones: 2,
        rechazos: 1,
        faltasCometidas: 1,
        atajadas: 1,
      }),
      notaDePrueba('j'),
      notaDePrueba('t'),
    ],
    golesRecibidos: new Map(),
    minutos: new Map([
      ['h', 50],
      ['j', 5],
      ['t', 45],
    ]),
    minutoFinal: 50,
    cronologia: {
      titulares: ['h', 't'],
      cambios: [],
      goles: [
        { minuto: 20, tiempo: 1, aFavor: false },
        { minuto: 42, tiempo: 2, aFavor: true },
        { minuto: 44, tiempo: 2, aFavor: false },
        { minuto: 49, tiempo: 2, aFavor: false },
      ],
    },
  }));

  return { partidos, plantilla, porPartido, filas: rendimientoDelAmbito(plantilla, porPartido) };
}

describe('alertasDe', () => {
  it('con la temporada de prueba: Tomás sin jugar y las jugadas que no se anotan', () => {
    expect(alertasDe(temporadaDePrueba())).toEqual([
      {
        tipo: 'sin_minutos',
        jugadores: [{ jugadorId: 't', nombre: 'Tomás', dorsal: 4 }],
        partidosDelEquipo: 3,
      },
      {
        tipo: 'registro_incompleto',
        jugadas: ['pases', 'regates', 'rechazos', 'faltas', 'atajadas'],
      },
    ]);
  });

  it('pocos minutos, goles en un tramo, tras anotar y racha', () => {
    const alertas = alertasDe(temporadaComplicada());

    expect(alertas).toEqual([
      {
        tipo: 'pocos_minutos',
        jugadores: [{ jugadorId: 'j', nombre: 'Jacob', dorsal: 10, minutos: 20 }],
        promedio: 133,
        partidosConReloj: 4,
      },
      { tipo: 'goles_en_tramo', desde: 40, hasta: 50, enContra: 8, total: 12 },
      { tipo: 'goles_tras_anotar', cantidad: 4 },
      { tipo: 'racha_sin_ganar', partidos: 4 },
    ]);
  });

  it('con pocos partidos no avisa nada: un mal día no es un patrón', () => {
    const datos = temporadaComplicada();
    const unoSolo = {
      ...datos,
      partidos: datos.partidos.slice(0, 1),
      porPartido: datos.porPartido.slice(0, 1),
    };

    expect(
      alertasDe({ ...unoSolo, filas: rendimientoDelAmbito(datos.plantilla, unoSolo.porPartido) }),
    ).toEqual([]);
  });
});

describe('textosAlertas.reporte', () => {
  it('agrupa por tema y nombra a cada chico con su dorsal', () => {
    const texto = textosAlertas.reporte('Sub-11', 2026, [
      ...alertasDe(temporadaDePrueba()),
      ...alertasDe(temporadaComplicada()),
    ]);

    expect(texto).toContain('🔔 Alertas de Sub-11 (temporada 2026)');
    expect(texto).toContain('⏱️ MINUTOS\n• Sin jugar en 3 partidos: #4 Tomás');
    expect(texto).toContain("• Menos de la mitad del promedio (133'): #10 Jacob (20')");
    expect(texto).toContain("• 8 de 12 llegaron entre el 41' y el 50'.");
    expect(texto).toContain("• 4 goles en contra a 3' o menos de un gol nuestro.");
    expect(texto).toContain('• 4 partidos seguidos sin ganar.');
    expect(texto).toContain('📝 REGISTRO\n• No se están anotando bien: pases, regates');
  });

  it('sin alertas lo dice en positivo', () => {
    expect(textosAlertas.reporte('Sub-11', 2026, [])).toContain('✅ Sin alertas en Sub-11');
  });
});
