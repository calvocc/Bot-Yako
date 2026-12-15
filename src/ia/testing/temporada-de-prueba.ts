import type { NotaJugador } from '../../eventos/puntaje';
import type { Jugador } from '../../jugadores/jugadores.service';
import type { RendimientoPartido } from '../../resumen/resumen.service';
import type { DatosAmbito } from '../../estadisticas/ambito';
import { rendimientoDelAmbito } from '../../estadisticas/rendimiento';
import { partidoDePrueba } from '../../estadisticas/testing/datos-pdf';

/** Una temporada chica para probar las herramientas de la IA: solo tests. */

const jugador = (id: string, nombre: string, dorsal: number | null): Jugador => ({
  id,
  nombre,
  dorsal,
  activo: true,
  posicion: null,
  fechaNacimiento: null,
  pesoKg: null,
  estaturaCm: null,
});

export const HERNAN = jugador('h', 'Hernán Rosas', 19);
export const JACOB = jugador('j', 'Jacob', 10);
export const TOMAS = jugador('t', 'Tomás', 4);

export function notaDePrueba(jugadorId: string, extra: Partial<NotaJugador> = {}): NotaJugador {
  return {
    jugadorId,
    nombre: jugadorId,
    dorsal: null,
    posicion: null,
    puntosBrutos: 0,
    nota: 6,
    minutos: 0,
    goles: 0,
    asistencias: 0,
    amarillas: 0,
    rojas: 0,
    autogoles: 0,
    recuperaciones: 0,
    rechazos: 0,
    bloqueos: 0,
    salidasCentro: 0,
    regates: 0,
    tirosAlArco: 0,
    tirosAfuera: 0,
    pases: 0,
    faltasRecibidas: 0,
    faltasCometidas: 0,
    atajadas: 0,
    penalesAtajados: 0,
    golesPenal: 0,
    golesTiroLibre: 0,
    ...extra,
  };
}

/** Dos partidos de Liga y uno de Copa; Tomás nunca jugó. */
export function temporadaDePrueba(): DatosAmbito {
  const partidos = [
    partidoDePrueba({
      id: 'p3',
      fecha: '2026-10-05',
      rival: 'Leones',
      competenciaId: 'c2',
      competenciaNombre: 'Copa Verano',
      marcadorPropio: 1,
      marcadorRival: 2,
    }),
    partidoDePrueba({
      id: 'p2',
      fecha: '2026-09-21',
      rival: 'Tigres',
      marcadorPropio: 2,
      marcadorRival: 2,
    }),
    partidoDePrueba({
      id: 'p1',
      fecha: '2026-09-14',
      rival: 'Tigres',
      marcadorPropio: 3,
      marcadorRival: 1,
    }),
  ];
  const plantilla = [HERNAN, JACOB, TOMAS];
  const conReloj = (
    id: string,
    notas: NotaJugador[],
    goles: { minuto: number; aFavor: boolean }[],
  ): RendimientoPartido => ({
    partidoId: id,
    notas,
    golesRecibidos: new Map(),
    minutos: new Map([
      ['h', 50],
      ['j', 50],
    ]),
    minutoFinal: 50,
    cronologia: {
      titulares: ['h', 'j'],
      cambios: [],
      goles: goles.map((g) => ({ ...g, tiempo: g.minuto > 25 ? 2 : 1 })),
    },
  });
  const porPartido = [
    conReloj(
      'p3',
      [
        notaDePrueba('h', { recuperaciones: 4, nota: 7 }),
        notaDePrueba('j', { goles: 1, tirosAlArco: 2 }),
      ],
      [
        { minuto: 10, aFavor: true },
        { minuto: 45, aFavor: false },
        { minuto: 48, aFavor: false },
      ],
    ),
    conReloj(
      'p2',
      [
        notaDePrueba('h', { recuperaciones: 2, faltasCometidas: 2 }),
        notaDePrueba('j', { goles: 2, tirosAlArco: 3, tirosAfuera: 1 }),
      ],
      [
        { minuto: 5, aFavor: true },
        { minuto: 7, aFavor: false },
        { minuto: 30, aFavor: true },
        { minuto: 46, aFavor: false },
      ],
    ),
    conReloj(
      'p1',
      [
        notaDePrueba('h', { goles: 1, recuperaciones: 1 }),
        notaDePrueba('j', { goles: 2, asistencias: 1, tirosAlArco: 2 }),
      ],
      [
        { minuto: 12, aFavor: true },
        { minuto: 20, aFavor: true },
        { minuto: 33, aFavor: false },
        { minuto: 40, aFavor: true },
      ],
    ),
  ];

  return { partidos, plantilla, porPartido, filas: rendimientoDelAmbito(plantilla, porPartido) };
}
