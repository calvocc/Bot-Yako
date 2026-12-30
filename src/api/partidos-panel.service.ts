import { Injectable, NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import { documentoPartido } from '../estadisticas/pdf';
import { hoyLocal } from '../partidos/fechas';
import { PartidosService } from '../partidos/partidos.service';
import type { DocumentoPdf } from '../pdf/documento';
import { ResumenService } from '../resumen/resumen.service';
import { textos } from '../textos/estadisticas';
import { etapaDeTorneo } from '../torneos/calendario/etapa';
import {
  armarFichaPartido,
  armarPartidoPanel,
  clasificarPartidos,
  competenciasDeLista,
  lineaDeJugador,
  recortarFichaParaFamilia,
  recortarFichaParaJugador,
  type BalancePartidos,
  type CompetenciaDeLista,
  type EstadoPartidoPanel,
  type FichaPartido,
  type FichaPartidoFamilia,
  type FichaPartidoJugador,
  type PartidoPanel,
} from './partidos-panel';

/** `competenciaId` del filtro para los partidos sin competencia. */
export const FILTRO_AMISTOSOS = 'amistosos';

export interface PartidosEquipoRespuesta {
  temporada: number;
  temporadasDisponibles: number[];
  competencias: CompetenciaDeLista[];
  proximo: PartidoPanel | null;
  pendientes: PartidoPanel[];
  jugados: PartidoPanel[];
  balance: BalancePartidos;
}

interface FilaPartido extends Record<string, unknown> {
  id: string;
  equipo_id: string;
  equipo_nombre: string;
  fecha: string;
  rival: string;
  estado: EstadoPartidoPanel;
  competencia_id: string | null;
  competencia_nombre: string | null;
  marcador_propio: number;
  marcador_rival: number;
  propio_confirmado: number | null;
  rival_confirmado: number | null;
  torneo_id: string | null;
  torneo_nombre: string | null;
  torneo_fecha: string | null;
  hora: string | null;
  tipo: 'grupos' | 'llaves' | null;
  copa_nombre: string | null;
  copas: number;
  grupo: string | null;
  ronda: number | null;
  rondas: number | null;
  vuelta: boolean | null;
  ida_vuelta: boolean;
  tercer_puesto: boolean;
  sede: string | null;
  cancha: string | null;
}

/** Hasta cuántos días adelante mira "Próximos partidos" del Inicio. */
const DIAS_PROXIMOS_MAX = 60;

/**
 * Partidos del panel: la lista del equipo con los datos del torneo, la ficha
 * de un partido (mismo motor que el PDF del bot), el PDF, los bloques del
 * Inicio de la academia y la versión recortada para padres. Solo lectura.
 */
@Injectable()
export class PartidosPanelService {
  constructor(
    private readonly db: DbService,
    private readonly ambitos: AmbitoService,
    private readonly partidos: PartidosService,
    private readonly resumen: ResumenService,
  ) {}

  /** La pestaña PARTIDOS: próximo, pendientes y jugados de la temporada, con filtros. */
  async deEquipo(
    equipoId: string,
    filtros: { temporada?: number; competenciaId?: string } = {},
    hoy: string = hoyLocal(),
  ): Promise<PartidosEquipoRespuesta> {
    const temporada = filtros.temporada ?? temporadaActual();
    const [todos, temporadasDisponibles] = await Promise.all([
      this.listar(
        [equipoId],
        sql`(p.estado <> 'cerrado' or extract(year from p.fecha)::int = ${temporada})`,
      ),
      this.ambitos.temporadasCon(equipoId),
    ]);
    const filtrados = filtrarPorCompetencia(todos, filtros.competenciaId);

    return {
      temporada,
      temporadasDisponibles,
      competencias: competenciasDeLista(todos),
      ...clasificarPartidos(filtrados, hoy),
    };
  }

  /** La ficha completa de un partido jugado (o en juego) del equipo. */
  async fichaDeEquipo(equipoId: string, partidoId: string): Promise<FichaPartido> {
    const { fila, partido } = await this.jugadoDe([equipoId], partidoId);
    const datos = await this.resumen.datosDelPartido(partido);

    return armarFichaPartido({
      partido: fila,
      cantidadTiempos: partido.cantidadTiempos,
      minutosPorTiempo: partido.minutosPorTiempo,
      ...datos,
    });
  }

  /** El mismo PDF que manda el bot desde `/stats` → partido → Equipo. */
  async pdfDeEquipo(equipoId: string, partidoId: string): Promise<DocumentoPdf> {
    const { fila, partido } = await this.jugadoDe([equipoId], partidoId);
    const datos = await this.resumen.datosDelPartido(partido);

    return documentoPartido({
      equipoNombre: fila.equipo.nombre,
      partido,
      ambito: textos.etiquetaAmbito({
        tipo: 'partido',
        rival: partido.rival,
        fecha: partido.fecha,
      }),
      ...datos,
    });
  }

  /** Inicio de la academia: pendientes de los próximos `dias` en los equipos visibles. */
  async proximosDeAcademia(
    academiaId: string,
    equiposVisibles: readonly string[] | null,
    dias = 14,
    hoy: string = hoyLocal(),
  ): Promise<PartidoPanel[]> {
    const ids = await this.equiposDe(academiaId, equiposVisibles);
    if (ids.length === 0) return [];
    const tope = Math.min(Math.max(dias, 1), DIAS_PROXIMOS_MAX);
    const lista = await this.listar(
      ids,
      sql`p.estado <> 'cerrado' and p.fecha >= ${hoy}::date and p.fecha <= ${hoy}::date + ${tope}::int`,
    );

    return clasificarPartidos(lista, hoy).pendientes;
  }

  /** Inicio de la academia: los últimos resultados de los equipos visibles. */
  async recientesDeAcademia(
    academiaId: string,
    equiposVisibles: readonly string[] | null,
    limite = 6,
  ): Promise<PartidoPanel[]> {
    const ids = await this.equiposDe(academiaId, equiposVisibles);
    if (ids.length === 0) return [];
    const lista = await this.listar(
      ids,
      sql`p.estado = 'cerrado'`,
      Math.min(Math.max(limite, 1), 20),
    );

    return clasificarPartidos(lista, hoyLocal()).jugados;
  }

  /** Portal de padres: los partidos de los equipos activos del hijo. */
  async deHijo(
    equipoIds: readonly string[],
    temporada: number = temporadaActual(),
    hoy: string = hoyLocal(),
  ): Promise<Omit<PartidosEquipoRespuesta, 'competencias'>> {
    if (equipoIds.length === 0) {
      return {
        temporada,
        temporadasDisponibles: [],
        proximo: null,
        pendientes: [],
        jugados: [],
        balance: { ganados: 0, empatados: 0, perdidos: 0, golesFavor: 0, golesContra: 0 },
      };
    }
    const [lista, temporadasDisponibles] = await Promise.all([
      this.listar(
        equipoIds,
        sql`(p.estado <> 'cerrado' or extract(year from p.fecha)::int = ${temporada})`,
      ),
      this.ambitos.temporadasConEquipos(equipoIds),
    ]);

    return { temporada, temporadasDisponibles, ...clasificarPartidos(lista, hoy) };
  }

  /** Esos partidos de un equipo, para el muro. */
  async porIds(equipoId: string, partidoIds: readonly string[]): Promise<PartidoPanel[]> {
    if (partidoIds.length === 0) return [];
    const ids = sql.join(
      partidoIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );

    return this.listar([equipoId], sql`p.id in (${ids})`);
  }

  /** Portal de padres: la ficha recortada (sin otros niños) de un partido del equipo del hijo. */
  async fichaDeHijo(
    equipoIds: readonly string[],
    jugadorIds: ReadonlySet<string>,
    partidoId: string,
  ): Promise<FichaPartidoFamilia> {
    const { fila, partido } = await this.jugadoDe(equipoIds, partidoId);
    const datos = await this.resumen.datosDelPartido(partido);
    const ficha = armarFichaPartido({
      partido: fila,
      cantidadTiempos: partido.cantidadTiempos,
      minutosPorTiempo: partido.minutosPorTiempo,
      ...datos,
    });

    return recortarFichaParaFamilia(ficha, jugadorIds);
  }

  /** Vista del jugador: lo suyo en un partido de su equipo, sin otros niños. */
  async fichaDeJugador(
    equipoIds: readonly string[],
    jugadorIds: ReadonlySet<string>,
    partidoId: string,
  ): Promise<FichaPartidoJugador> {
    const { fila, partido } = await this.jugadoDe(equipoIds, partidoId);
    const datos = await this.resumen.datosDelPartido(partido);
    const ficha = armarFichaPartido({
      partido: fila,
      cantidadTiempos: partido.cantidadTiempos,
      minutosPorTiempo: partido.minutosPorTiempo,
      ...datos,
    });

    return recortarFichaParaJugador(ficha, lineaDeJugador(datos, jugadorIds), jugadorIds);
  }

  /** El partido, si es de uno de esos equipos y ya empezó; si no, 404. */
  private async jugadoDe(equipoIds: readonly string[], partidoId: string) {
    if (equipoIds.length === 0) throw new NotFoundException('Partido no encontrado');
    const [fila] = await this.listar(equipoIds, sql`p.id = ${partidoId}`);
    if (!fila) throw new NotFoundException('Partido no encontrado');
    if (fila.estado === 'pendiente') throw new NotFoundException('El partido todavía no se juega');
    const partido = await this.partidos.obtener(partidoId);
    if (!partido) throw new NotFoundException('Partido no encontrado');

    return { fila, partido };
  }

  private async equiposDe(
    academiaId: string,
    equiposVisibles: readonly string[] | null,
  ): Promise<string[]> {
    const filas = await this.db.db.execute<{ id: string }>(
      sql`select id from equipos where academia_id = ${academiaId} and archivado_en is null`,
    );
    const ids = filas.map((f) => f.id);

    return equiposVisibles ? ids.filter((id) => equiposVisibles.includes(id)) : ids;
  }

  /** Los partidos de esos equipos que cumplen `condicion`, con competencia y torneo. */
  private async listar(
    equipoIds: readonly string[],
    condicion: SQL,
    limite?: number,
  ): Promise<PartidoPanel[]> {
    const ids = sql.join(
      equipoIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const filas = await this.db.db.execute<FilaPartido>(sql`
      select p.id, p.equipo_id, e.nombre as equipo_nombre, p.fecha::text as fecha, p.rival,
        p.estado, p.competencia_id, co.nombre as competencia_nombre,
        p.marcador_propio, p.marcador_rival,
        p.marcador_propio_confirmado as propio_confirmado,
        p.marcador_rival_confirmado as rival_confirmado,
        t.id as torneo_id, t.nombre as torneo_nombre, tp.fecha::text as torneo_fecha,
        tp.hora::text as hora, f.tipo, f.copa_nombre,
        (select count(*)::int from torneo_fases y
          where y.categoria_id = f.categoria_id and y.tipo = 'llaves') as copas,
        g.nombre as grupo, tp.ronda,
        (select max(x.ronda)::int from torneo_partidos x where x.fase_id = tp.fase_id) as rondas,
        tp.vuelta,
        coalesce((select bool_or(x.vuelta) from torneo_partidos x
          where x.fase_id = tp.fase_id and x.llave = tp.llave), false) as ida_vuelta,
        coalesce(tp.etiqueta_local = 'Perdedor semi 1', false) as tercer_puesto,
        c.sede, c.cancha
      from partidos p
      join equipos e on e.id = p.equipo_id
      left join competencias co on co.id = p.competencia_id
      left join torneo_partidos tp on tp.id = p.torneo_partido_id
      left join torneo_fases f on f.id = tp.fase_id
      left join torneo_categorias tc on tc.id = f.categoria_id
      left join torneos t on t.id = tc.torneo_id
      left join torneo_grupos g on g.id = tp.grupo_id
      left join torneo_sedes_canchas c on c.id = tp.cancha_id
      where p.equipo_id in (${ids}) and ${condicion}
      order by p.fecha desc, tp.hora desc nulls last, p.creado_en desc
      ${limite ? sql`limit ${limite}` : sql``}
    `);

    return filas.map((f) =>
      armarPartidoPanel({
        id: f.id,
        equipoId: f.equipo_id,
        equipoNombre: f.equipo_nombre,
        fecha: f.fecha,
        rival: f.rival,
        estado: f.estado,
        competenciaId: f.competencia_id,
        competenciaNombre: f.competencia_nombre,
        marcadorPropio: f.marcador_propio,
        marcadorRival: f.marcador_rival,
        marcadorPropioConfirmado: f.propio_confirmado,
        marcadorRivalConfirmado: f.rival_confirmado,
        torneo:
          f.torneo_id && f.torneo_nombre && f.tipo && f.ronda !== null
            ? {
                id: f.torneo_id,
                nombre: f.torneo_nombre,
                etapa: etapaDeTorneo({
                  tipo: f.tipo,
                  copaNombre: f.copas > 1 ? f.copa_nombre : null,
                  grupo: f.grupo,
                  ronda: f.ronda,
                  rondas: f.rondas ?? f.ronda,
                  tercerPuesto: f.tercer_puesto,
                  vuelta: f.vuelta ?? false,
                  idaVuelta: f.ida_vuelta,
                }),
                hora: f.hora ? f.hora.slice(0, 5) : null,
                sede: f.sede,
                cancha: f.cancha,
                sinFecha: f.torneo_fecha === null,
              }
            : null,
      }),
    );
  }
}

/** `competenciaId`: una competencia, `amistosos` (sin competencia) o nada (todas). */
export function filtrarPorCompetencia(
  partidos: readonly PartidoPanel[],
  competenciaId: string | undefined,
): PartidoPanel[] {
  if (!competenciaId) return [...partidos];
  if (competenciaId === FILTRO_AMISTOSOS) return partidos.filter((p) => p.competencia === null);

  return partidos.filter((p) => p.competencia?.id === competenciaId);
}
