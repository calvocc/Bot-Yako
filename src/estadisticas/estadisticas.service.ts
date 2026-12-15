import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { hoyLocal } from '../partidos/fechas';

export interface EstadisticaJugador {
  jugadorId: string;
  equipoId: string;
  /** Fichas de la misma persona en otros equipos comparten este id. `null` si nunca se vinculó. */
  personaId: string | null;
  nombre: string;
  dorsal: number | null;
  temporada: number;
  /**
   * Partidos donde tuvo un evento propio, entró por cambio, o quedó
   * marcado como participante en `/cargar` post partido
   * (`partido_titulares`, ver `cargar.flujo.ts`) -- no solo los que
   * tuvieron algún evento individual (`partidos_con_evento` en la vista,
   * que no se expone acá): un jugador que jugó sin anotar ni ver tarjeta
   * también cuenta.
   */
  partidosJugados: number;
  goles: number;
  autogoles: number;
  asistencias: number;
  amarillas: number;
  rojas: number;
  recuperaciones: number;
  rechazos: number;
  bloqueos: number;
  salidasCentro: number;
  regates: number;
  tirosAlArco: number;
  faltasRecibidas: number;
  atajadas: number;
  penalesAtajados: number;
  tirosAfuera: number;
  pases: number;
  faltasCometidas: number;
}

/**
 * El año de la fecha de un partido es la temporada (mismo criterio de las
 * vistas). El año de hoy es el de Colombia, no el del servidor (UTC): el 31
 * de diciembre a las 8 p. m. todavía es la temporada que termina.
 */
export function temporadaActual(ahora: Date = new Date()): number {
  return Number(hoyLocal(ahora).slice(0, 4));
}

/**
 * `/stats <nombre>` (RF-6), contra la vista `estadisticas_jugador`. El
 * resto de `/stats` (equipo, campeonatos, rendimiento, por jugada) ya no
 * lee vistas: sale de los partidos cerrados del ámbito (`AmbitoService`).
 *
 * No hay `pgView()` de Drizzle para vistas que no definió el propio schema
 * de TypeScript, así que se consultan con SQL crudo y se mapean a mano, como
 * `partido.mapper.ts` hace con las tablas. `count(*)`/`sum(...)` vuelven
 * `bigint` desde Postgres; `Number(...)` alcanza de sobra para lo que cabe en
 * una temporada de fútbol infantil.
 */
@Injectable()
export class EstadisticasService {
  constructor(private readonly db: DbService) {}

  /**
   * Jugadores de ese equipo cuyo nombre contiene lo buscado (sin distinguir
   * mayúsculas ni acentos exactos). A diferencia de `resolverOCrear` —exacto
   * a propósito para no fusionar personas al cargar en vivo— acá el objetivo
   * es lo contrario: que "Jacob" encuentre a "Jacob Restrepo".
   */
  async deJugador(
    equipoId: string,
    nombreBuscado: string,
    temporada: number = temporadaActual(),
  ): Promise<EstadisticaJugador[]> {
    const filas = await this.db.db.execute<Record<string, unknown>>(sql`
      select *
      from estadisticas_jugador
      where equipo_id = ${equipoId}
        and temporada = ${temporada}
        and nombre ilike ${`%${nombreBuscado}%`}
      order by nombre
    `);

    return filas.map(mapearEstadisticaJugador);
  }
}

function mapearEstadisticaJugador(fila: Record<string, unknown>): EstadisticaJugador {
  return {
    jugadorId: String(fila.jugador_id),
    equipoId: String(fila.equipo_id),
    personaId: fila.persona_id as string | null,
    nombre: String(fila.nombre),
    dorsal: fila.dorsal === null ? null : Number(fila.dorsal),
    temporada: Number(fila.temporada),
    partidosJugados: Number(fila.partidos_jugados),
    goles: Number(fila.goles),
    autogoles: Number(fila.autogoles),
    asistencias: Number(fila.asistencias),
    amarillas: Number(fila.amarillas),
    rojas: Number(fila.rojas),
    recuperaciones: Number(fila.recuperaciones),
    rechazos: Number(fila.rechazos),
    bloqueos: Number(fila.bloqueos ?? 0),
    salidasCentro: Number(fila.salidas_centro ?? 0),
    regates: Number(fila.regates),
    tirosAlArco: Number(fila.tiros_al_arco),
    faltasRecibidas: Number(fila.faltas_recibidas),
    atajadas: Number(fila.atajadas),
    penalesAtajados: Number(fila.penales_atajados),
    tirosAfuera: Number(fila.tiros_afuera),
    pases: Number(fila.pases),
    faltasCometidas: Number(fila.faltas_cometidas),
  };
}
