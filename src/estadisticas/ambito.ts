import { Injectable } from '@nestjs/common';
import { JugadoresService, type Jugador } from '../jugadores/jugadores.service';
import type { Partido } from '../partidos/partido.mapper';
import { PartidosService } from '../partidos/partidos.service';
import { ResumenService, type RendimientoPartido } from '../resumen/resumen.service';
import { rendimientoDelAmbito, type FilaRendimiento } from './rendimiento';

/**
 * Sobre qué partidos se calculan las estadísticas de `/stats`: toda la
 * temporada, un campeonato (o el grupo "sin competencia", `null`) o un
 * partido puntual. Siempre partidos cerrados de la temporada.
 */
export type Ambito =
  | { tipo: 'temporada' }
  | { tipo: 'campeonato'; competenciaId: string | null }
  | { tipo: 'partido'; partidoId: string };

/** Un campeonato con partidos cerrados en la temporada (`id: null` = sin competencia). */
export interface CompetenciaJugada {
  id: string | null;
  nombre: string;
  partidos: number;
}

export interface DatosAmbito {
  partidos: Partido[];
  plantilla: Jugador[];
  porPartido: RendimientoPartido[];
  filas: FilaRendimiento[];
}

/** Partidos cuyo rendimiento se calcula a la vez (cada uno hace varias consultas). */
const PARTIDOS_EN_PARALELO = 4;

/**
 * Un solo motor para todas las opciones de `/stats`: los partidos cerrados
 * del ámbito, el rendimiento de cada uno (notas, goles recibidos, minutos)
 * y las filas por jugador ya sumadas. Equipo, jugadores, campeonatos y
 * rankings por jugada salen de acá, así ningún número cuenta partidos
 * distintos a otro.
 */
@Injectable()
export class AmbitoService {
  constructor(
    private readonly partidos: PartidosService,
    private readonly jugadores: JugadoresService,
    private readonly resumen: ResumenService,
  ) {}

  /** Años con partidos cerrados del equipo, del más nuevo al más viejo. */
  temporadasCon(equipoId: string): Promise<number[]> {
    return this.partidos.temporadasConPartidos(equipoId);
  }

  /** Años con partidos cerrados en varios equipos, del más nuevo al más viejo. */
  temporadasConEquipos(equipoIds: readonly string[]): Promise<number[]> {
    return this.partidos.temporadasConPartidosEquipos(equipoIds);
  }

  /** Años con partidos cerrados en la academia, del más nuevo al más viejo. */
  temporadasDeAcademia(academiaId: string): Promise<number[]> {
    return this.partidos.temporadasConPartidosAcademia(academiaId);
  }

  /** Cerrados de la temporada que caen en el ámbito, del más reciente al más viejo. */
  async partidosDe(equipoId: string, temporada: number, ambito: Ambito): Promise<Partido[]> {
    const cerrados = await this.partidos.cerradosDeTemporada(equipoId, temporada);

    return filtrarPorAmbito(cerrados, ambito);
  }

  /** `sin`: partidos que no entran en la cuenta. */
  async datosDe(
    equipoId: string,
    temporada: number,
    ambito: Ambito,
    sin: ReadonlySet<string> = new Set(),
  ): Promise<DatosAmbito> {
    const [todos, plantilla] = await Promise.all([
      this.partidosDe(equipoId, temporada, ambito),
      this.jugadores.listar(equipoId, true),
    ]);
    const partidos = todos.filter((p) => !sin.has(p.id));
    const porPartido: RendimientoPartido[] = [];

    // De a pocos: una temporada larga no acapara el pool de conexiones.
    for (let i = 0; i < partidos.length; i += PARTIDOS_EN_PARALELO) {
      porPartido.push(
        ...(await Promise.all(
          partidos
            .slice(i, i + PARTIDOS_EN_PARALELO)
            .map((partido) => this.resumen.rendimientoDe(partido, plantilla)),
        )),
      );
    }

    return { partidos, plantilla, porPartido, filas: rendimientoDelAmbito(plantilla, porPartido) };
  }
}

export function filtrarPorAmbito(partidos: readonly Partido[], ambito: Ambito): Partido[] {
  switch (ambito.tipo) {
    case 'temporada':
      return [...partidos];
    case 'campeonato':
      return partidos.filter((p) => p.competenciaId === ambito.competenciaId);
    case 'partido':
      return partidos.filter((p) => p.id === ambito.partidoId);
  }
}

/**
 * Los campeonatos que el equipo jugó en esos partidos, del que más partidos
 * tiene al que menos; los partidos sin competencia, en un grupo aparte.
 */
export function competenciasDe(partidos: readonly Partido[]): CompetenciaJugada[] {
  const porId = new Map<string | null, CompetenciaJugada>();

  for (const partido of partidos) {
    const actual = porId.get(partido.competenciaId) ?? {
      id: partido.competenciaId,
      nombre: partido.competenciaNombre ?? 'Sin competencia',
      partidos: 0,
    };

    actual.partidos += 1;
    porId.set(partido.competenciaId, actual);
  }

  return [...porId.values()].sort(
    (a, b) => b.partidos - a.partidos || a.nombre.localeCompare(b.nombre, 'es'),
  );
}

/** Cómo le fue a un jugador en uno de los campeonatos del ámbito. */
export interface TorneoJugador {
  nombre: string;
  /** Partidos que jugó en ese campeonato, de `total` cerrados del equipo. */
  partidos: number;
  total: number;
  /** Solo si alguno de sus partidos tuvo reloj. */
  minutos: number | null;
  goles: number;
  asistencias: number;
  recuperaciones: number;
  promedio: number | null;
}

/**
 * El desglose por campeonato de un jugador, con las mismas cuentas que el
 * resto de `/stats` (cada campeonato es un ámbito propio). Solo los
 * campeonatos donde jugó, en el orden de `competenciasDe`.
 */
export function torneosDeJugador(
  datos: Pick<DatosAmbito, 'partidos' | 'plantilla' | 'porPartido'>,
  jugadorId: string,
): TorneoJugador[] {
  return competenciasDe(datos.partidos).flatMap((competencia) => {
    const ids = new Set(
      datos.partidos.filter((p) => p.competenciaId === competencia.id).map((p) => p.id),
    );
    const fila = rendimientoDelAmbito(
      datos.plantilla,
      datos.porPartido.filter((p) => ids.has(p.partidoId)),
    ).find((f) => f.jugadorId === jugadorId);

    if (!fila || fila.partidos === 0) return [];

    return [
      {
        nombre: competencia.nombre,
        partidos: fila.partidos,
        total: competencia.partidos,
        minutos: fila.partidosConReloj > 0 ? fila.minutos : null,
        goles: fila.goles,
        asistencias: fila.asistencias,
        recuperaciones: fila.recuperaciones,
        promedio: fila.promedio,
      },
    ];
  });
}
