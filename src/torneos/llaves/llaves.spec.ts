import { formatoSchema } from '../formato/config';
import type { FilaTablaTorneo } from '../resultados/tabla';
import {
  asignarCrucesDeCopa,
  extraerLetraGrupo,
  resolverClasificadosGrupos,
  resolverLlave,
  type GrupoConTabla,
  type PartidoLlaveSnapshot,
} from './index';

const fila = (
  inscripcionId: string,
  nombre: string,
  posicion: number,
  pts: number,
  dg: number,
  gf: number,
  pj = 3,
): FilaTablaTorneo => ({
  posicion,
  inscripcionId,
  nombre,
  pj,
  g: Math.floor(pts / 3),
  e: pts % 3,
  p: Math.max(0, pj - Math.floor(pts / 3) - (pts % 3)),
  gf,
  gc: gf - dg,
  dg,
  pts,
  amarillas: 0,
  rojas: 0,
  destino: posicion <= 2 ? 'C1' : 'eliminado',
});

describe('torneos/llaves — funciones puras (4B)', () => {
  it('extrae letras de grupos correctamente (múltiples vs tabla única)', () => {
    expect(extraerLetraGrupo('Grupo A', 1, 3)).toBe('A');
    expect(extraerLetraGrupo('Grupo C', 3, 3)).toBe('C');
    expect(extraerLetraGrupo('Tabla', 1, 1)).toBe('');
  });

  it('resuelve clasificados directos, mejores terceros (con grupos desparejos) y separa mismo grupo', () => {
    const formato = formatoSchema.parse({
      inicio: 'grupos',
      grupos: 3,
      pasan: 2,
      mejores: 2,
      resto: 'copas',
      destinos: { '3': 'C2', '4': 'C2' },
    });

    // 3 grupos: A (4 equipos, 3 PJ), B (4 equipos, 3 PJ), C (3 equipos, 2 PJ -> grupo desparejo).
    const grupos: GrupoConTabla[] = [
      {
        grupoId: 'gA',
        letra: 'A',
        nombre: 'Grupo A',
        filas: [
          fila('a1', 'A1', 1, 9, 6, 8, 3),
          fila('a2', 'A2', 2, 6, 2, 5, 3),
          fila('a3', 'A3', 3, 4, 1, 4, 3), // 1.33 pts/pj
          fila('a4', 'A4', 4, 0, -9, 1, 3),
        ],
      },
      {
        grupoId: 'gB',
        letra: 'B',
        nombre: 'Grupo B',
        filas: [
          fila('b1', 'B1', 1, 7, 4, 6, 3),
          fila('b2', 'B2', 2, 5, 1, 4, 3),
          fila('b3', 'B3', 3, 3, -1, 3, 3), // 1.00 pts/pj
          fila('b4', 'B4', 4, 1, -4, 2, 3),
        ],
      },
      {
        grupoId: 'gC',
        letra: 'C',
        nombre: 'Grupo C',
        filas: [
          fila('c1', 'C1', 1, 6, 5, 6, 2),
          fila('c2', 'C2', 2, 3, 0, 3, 2),
          fila('c3', 'C3', 3, 3, 0, 2, 2), // 1.50 pts/pj -> Mejor 3.º 1 aunque tenga 3 pts en 2 PJ
        ],
      },
    ];

    const res = resolverClasificadosGrupos(grupos, formato);
    expect(res.porEtiqueta.get('1.º A')).toBe('a1');
    expect(res.porEtiqueta.get('2.º B')).toBe('b2');
    // Por promedio por partido: C3 (1.50) > A3 (1.33) > B3 (1.00).
    expect(res.porEtiqueta.get('Mejor 3.º 1')).toBe('c3');
    expect(res.porEtiqueta.get('Mejor 3.º 2')).toBe('a3');
    expect(res.porEtiqueta.get('Otro 3.º 1')).toBe('b3');

    // Si en cuartos cayera 1.º A vs Mejor 3.º 2 (a3, también del Grupo A) y 1.º C vs Mejor 3.º 1 (c3, del Grupo C),
    // `asignarCrucesDeCopa` los intercambia para evitar choques del mismo grupo.
    const cruces = asignarCrucesDeCopa(
      [
        { id: 'q1', etiquetaLocal: '1.º A', etiquetaVisitante: 'Mejor 3.º 2' },
        { id: 'q2', etiquetaLocal: '1.º C', etiquetaVisitante: 'Mejor 3.º 1' },
      ],
      res,
    );
    expect(cruces).toEqual([
      { id: 'q1', localId: 'a1', visitanteId: 'c3' },
      { id: 'q2', localId: 'c1', visitanteId: 'a3' },
    ]);
  });

  it('resuelve llaves a partido único (marcador, walkover y penales)', () => {
    const base: PartidoLlaveSnapshot = {
      id: 'p1',
      llave: 1,
      vuelta: false,
      localId: 'e1',
      visitanteId: 'e2',
      estado: 'confirmado',
      golesLocal: 2,
      golesVisitante: 1,
      penalesLocal: null,
      penalesVisitante: null,
    };

    expect(resolverLlave([base])).toMatchObject({
      estado: 'definida',
      ganadorId: 'e1',
      perdedorId: 'e2',
      por: 'marcador',
    });

    expect(resolverLlave([{ ...base, golesLocal: 1, golesVisitante: 1 }])).toEqual({
      estado: 'requiere_penales',
      globalLocal: 1,
      globalVisitante: 1,
    });

    expect(
      resolverLlave([
        { ...base, golesLocal: 1, golesVisitante: 1, penalesLocal: 3, penalesVisitante: 4 },
      ]),
    ).toMatchObject({
      estado: 'definida',
      ganadorId: 'e2',
      perdedorId: 'e1',
      por: 'penales',
    });

    expect(
      resolverLlave([{ ...base, estado: 'walkover', golesLocal: 0, golesVisitante: 3 }]),
    ).toMatchObject({
      estado: 'definida',
      ganadorId: 'e2',
      perdedorId: 'e1',
      por: 'walkover',
    });
  });

  it('resuelve llaves ida y vuelta (global, gol de visitante y penales en la vuelta)', () => {
    const ida: PartidoLlaveSnapshot = {
      id: 'p1-ida',
      llave: 1,
      vuelta: false,
      localId: 'A',
      visitanteId: 'B',
      estado: 'confirmado',
      golesLocal: 2,
      golesVisitante: 1, // B hizo 1 gol de visitante
      penalesLocal: null,
      penalesVisitante: null,
    };
    const vuelta: PartidoLlaveSnapshot = {
      id: 'p1-vuelta',
      llave: 1,
      vuelta: true,
      localId: 'B',
      visitanteId: 'A',
      estado: 'confirmado',
      golesLocal: 1,
      golesVisitante: 0, // A hizo 0 goles de visitante -> global 2-2
      penalesLocal: null,
      penalesVisitante: null,
    };

    // Sin la vuelta aprobada sigue pendiente.
    expect(resolverLlave([ida, { ...vuelta, estado: 'programado' }])).toEqual({
      estado: 'pendiente',
    });

    // Global 2-2 con `penales`: exige penales en la vuelta.
    expect(resolverLlave([ida, vuelta], 'penales')).toEqual({
      estado: 'requiere_penales',
      globalLocal: 2,
      globalVisitante: 2,
    });

    // Global 2-2 con `gol_visitante`: gana B (1 gol de visita vs 0 de A).
    expect(resolverLlave([ida, vuelta], 'gol_visitante')).toMatchObject({
      estado: 'definida',
      ganadorId: 'B',
      perdedorId: 'A',
      por: 'gol_visitante',
    });

    // Global 2-2 con penales en la vuelta (A gana 5-4 en penales).
    expect(
      resolverLlave([ida, { ...vuelta, penalesLocal: 4, penalesVisitante: 5 }], 'penales'),
    ).toMatchObject({
      estado: 'definida',
      ganadorId: 'A',
      perdedorId: 'B',
      por: 'penales',
    });
  });

  it('resuelve walkover en ida y vuelta aunque empate el marcador global (sin pedir penales)', () => {
    // Ida A 0-3 B (confirmado); vuelta B 0-3 A (walkover) -> global 3-3 -> gana A por walkover.
    const ida: PartidoLlaveSnapshot = {
      id: 'wo-ida',
      llave: 2,
      vuelta: false,
      localId: 'A',
      visitanteId: 'B',
      estado: 'confirmado',
      golesLocal: 0,
      golesVisitante: 3,
      penalesLocal: null,
      penalesVisitante: null,
    };
    const vueltaWalkover: PartidoLlaveSnapshot = {
      id: 'wo-vuelta',
      llave: 2,
      vuelta: true,
      localId: 'B',
      visitanteId: 'A',
      estado: 'walkover',
      golesLocal: 0,
      golesVisitante: 3,
      penalesLocal: null,
      penalesVisitante: null,
    };

    expect(resolverLlave([ida, vueltaWalkover], 'penales')).toMatchObject({
      estado: 'definida',
      ganadorId: 'A',
      perdedorId: 'B',
      globalLocal: 3,
      globalVisitante: 3,
      por: 'walkover',
    });

    // También cuando el walkover ocurrió en la ida (A 3-0 B) y la vuelta terminó B 3-0 A.
    const idaWalkover: PartidoLlaveSnapshot = {
      ...ida,
      estado: 'walkover',
      golesLocal: 3,
      golesVisitante: 0,
    };
    const vueltaConfirmada: PartidoLlaveSnapshot = {
      ...vueltaWalkover,
      estado: 'confirmado',
      golesLocal: 3,
      golesVisitante: 0,
    };
    expect(resolverLlave([idaWalkover, vueltaConfirmada], 'penales')).toMatchObject({
      estado: 'definida',
      ganadorId: 'A',
      perdedorId: 'B',
      globalLocal: 3,
      globalVisitante: 3,
      por: 'walkover',
    });
  });

  it('desempata por sorteo determinístico según la semilla sin favorecer siempre al Grupo A', () => {
    const gruposEmpatados: GrupoConTabla[] = [
      {
        grupoId: 'gA',
        letra: 'A',
        nombre: 'Grupo A',
        filas: [fila('a1', 'A1', 1, 6, 4, 5, 2), fila('a2', 'A2', 2, 3, 0, 2, 2)],
      },
      {
        grupoId: 'gB',
        letra: 'B',
        nombre: 'Grupo B',
        filas: [fila('b1', 'B1', 1, 6, 4, 5, 2), fila('b2', 'B2', 2, 3, 0, 2, 2)],
      },
    ];

    const ganadores = new Set<string | undefined>();
    for (let semilla = 0; semilla < 20; semilla++) {
      const formato = formatoSchema.parse({
        inicio: 'grupos',
        grupos: 2,
        pasan: 1,
        mejores: 1,
        sorteo: semilla,
        desempates: ['puntos', 'diferencia_gol', 'goles_favor', 'sorteo'],
      });
      const res = resolverClasificadosGrupos(gruposEmpatados, formato);
      ganadores.add(res.porEtiqueta.get('Mejor 2.º 1'));
      // Reproducible para la misma semilla.
      expect(
        resolverClasificadosGrupos(gruposEmpatados, formato).porEtiqueta.get('Mejor 2.º 1'),
      ).toBe(res.porEtiqueta.get('Mejor 2.º 1'));
    }
    // Con distintas semillas ambos grupos tienen oportunidad de ganar el sorteo.
    expect(ganadores.has('a2')).toBe(true);
    expect(ganadores.has('b2')).toBe(true);
  });
});
