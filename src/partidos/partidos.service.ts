import { Injectable, Optional } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { esEquipoDeFamilias } from '../academias/tipo';
import type { MensajeAdicional } from '../channels/channel.types';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { claveEnCancha, claveEstadoPartido } from '../core/cache/claves-cache';
import {
  EventosDominio,
  type EventoPartidoCerrado,
} from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import type { FormatoPartido } from '../equipos/equipos.service';
import { competencias, equipos, partidos, usuarios } from '../db/schema';
import { mapearPartido, type Partido } from './partido.mapper';

export interface PartidoDeTorneo {
  id: string;
  fecha: string;
  hora: string | null;
  rival: string;
  estado: Partido['estado'];
  marcador: string;
  torneo: string;
  lugar: string | null;
  etapa: string;
}
import { TiemposService } from './tiempos.service';
import { hoyLocal } from './fechas';
import { etapaDeTorneo } from '../torneos/calendario/etapa';

/** Una vez cargado, un partido deja de ofrecerse en /cargar pasado este tiempo. */
const HORAS_LIMITE_CARGA = 24;

export interface NuevoPartido {
  equipoId: string;
  rival: string;
  /** `yyyy-mm-dd`. */
  fecha: string;
  competenciaId?: string | null;
  formato: FormatoPartido;
  creadoPor: string;
}

export interface MarcadorConfirmado {
  propio: number;
  rival: number;
}

export type ResultadoCierre =
  | { tipo: 'cerrado'; partido: Partido; avisos?: string[]; alFinal?: MensajeAdicional[] }
  | { tipo: 'ya_cerrado'; partido: Partido; porQuien: string | null }
  | { tipo: 'no_existe' };

export type ResultadoReapertura =
  | { tipo: 'reabierto'; partido: Partido }
  | { tipo: 'no_estaba_cerrado'; partido: Partido }
  | { tipo: 'no_existe' };

/** Cuántos partidos se listan por defecto: lo que cabe en una pantalla. */
export const PARTIDOS_POR_LISTA = 10;

@Injectable()
export class PartidosService {
  constructor(
    private readonly db: DbService,
    private readonly tiempos: TiemposService,
    @Optional() private readonly cache?: CacheRapidaService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  async crear(datos: NuevoPartido): Promise<Partido> {
    const [fila] = await this.db.db
      .insert(partidos)
      .values({
        equipoId: datos.equipoId,
        rival: datos.rival,
        fecha: datos.fecha,
        competenciaId: datos.competenciaId ?? null,
        cantidadTiempos: datos.formato.cantidadTiempos,
        minutosPorTiempo: datos.formato.minutosPorTiempo,
        creadoPor: datos.creadoPor,
      })
      .returning({ id: partidos.id });

    // Se relee con el join en vez de mapear el `.returning()` crudo: así
    // `competenciaNombre` sale resuelto igual que en cualquier otra lectura,
    // sin duplicar la lógica del join en dos sitios.
    const creado = await this.obtener(fila.id);

    if (!creado) throw new Error(`El partido ${fila.id} desapareció justo después de crearlo`);

    return creado;
  }

  async obtener(partidoId: string, tx?: EjecutorDb): Promise<Partido | null> {
    const [fila] = await this.consulta(tx).where(eq(partidos.id, partidoId)).limit(1);

    return fila ? mapearPartido(fila, fila.competenciaNombre) : null;
  }

  /**
   * Partidos a los que todavía se les puede cargar algo.
   *
   * El único riesgo real de dejar un partido ofreciéndose para siempre es un
   * *reloj corriendo* sin que nadie lo pare: el bot se cae con un tiempo
   * `en_curso`, nadie toca "Finalizar", y el minuto sigue creciendo hasta
   * reventar el `smallint` de `minuto_calculado`. Por eso el corte se mide
   * contra `tiempoIniciadoEn`, y solo aplica mientras el tiempo sigue
   * `en_curso` de verdad -- ni contra `creadoEn` ni contra `fecha`.
   *
   * Cualquier otro partido sin reloj corriendo (post partido -- nunca tiene
   * reloj --, entre tiempos, recién creado, o reabierto -- `reabrir()` deja
   * `tiempoEstado` en `finalizado`, nunca lo vuelve a `en_curso`) no corre
   * ese riesgo y se sigue ofreciendo sin importar cuánto hace que se creó o
   * se tocó por última vez: un torneo del fin de semana que se termina de
   * cargar el lunes, o un partido reabierto para corregirlo semanas después,
   * tienen que seguir apareciendo en /cargar igual.
   *
   * (Antes esto se medía contra `creadoEn`/`reabiertoEn`: un partido post
   * partido -- sin reloj, sin ese riesgo -- que llevaba más de un día sin
   * tocarse quedaba invisible en /cargar igual, sin ninguna razón real.)
   */
  async abiertosDe(equipoId: string, limite = PARTIDOS_POR_LISTA): Promise<Partido[]> {
    const limiteEn = new Date(Date.now() - HORAS_LIMITE_CARGA * 60 * 60 * 1000);

    const filas = await this.consulta()
      .where(
        and(
          eq(partidos.equipoId, equipoId),
          ne(partidos.estado, 'cerrado'),
          or(ne(partidos.tiempoEstado, 'en_curso'), gte(partidos.tiempoIniciadoEn, limiteEn)),
          // Los de torneo aparecen el día del partido, no desde que se publica el calendario.
          or(isNull(partidos.torneoPartidoId), lte(partidos.fecha, hoyLocal())),
        ),
      )
      .orderBy(desc(partidos.fecha), desc(partidos.creadoEn))
      .limit(limite);

    return filas.map((f) => mapearPartido(f, f.competenciaNombre));
  }

  /**
   * `/torneo`: las filas de torneo del equipo con lo que vive en el torneo
   * (hora, cancha, etapa). Solo existen las de calendarios publicados.
   */
  async deTorneoDe(equipoId: string): Promise<PartidoDeTorneo[]> {
    const filas = await this.db.db.execute<{
      id: string;
      fecha: string;
      rival: string;
      estado: Partido['estado'];
      marcador_propio: number;
      marcador_rival: number;
      propio_confirmado: number | null;
      rival_confirmado: number | null;
      hora: string | null;
      torneo: string;
      tipo: 'grupos' | 'llaves';
      copa_nombre: string | null;
      copas: number;
      grupo: string | null;
      ronda: number;
      rondas: number;
      vuelta: boolean;
      ida_vuelta: boolean;
      tercer_puesto: boolean;
      sede: string | null;
      cancha: string | null;
    }>(sql`
      with base as (
        select p.id, p.fecha::text as fecha, p.rival, p.estado,
          p.marcador_propio, p.marcador_rival,
          p.marcador_propio_confirmado as propio_confirmado,
          p.marcador_rival_confirmado as rival_confirmado,
          tp.hora::text as hora, t.nombre as torneo, f.tipo, f.copa_nombre,
          (select count(*)::int from torneo_fases y
            where y.categoria_id = f.categoria_id and y.tipo = 'llaves') as copas,
          g.nombre as grupo, tp.ronda,
          (select max(x.ronda)::int from torneo_partidos x where x.fase_id = tp.fase_id) as rondas,
          tp.vuelta,
          exists (select 1 from torneo_partidos x
            where x.fase_id = tp.fase_id and x.llave = tp.llave and x.vuelta) as ida_vuelta,
          coalesce(tp.etiqueta_local = 'Perdedor semi 1', false) as tercer_puesto,
          c.sede, c.cancha
        from partidos p
        join torneo_partidos tp on tp.id = p.torneo_partido_id
        join torneo_fases f on f.id = tp.fase_id
        join torneo_categorias tc on tc.id = f.categoria_id
        join torneos t on t.id = tc.torneo_id
        left join torneo_grupos g on g.id = tp.grupo_id
        left join torneo_sedes_canchas c on c.id = tp.cancha_id
        where p.equipo_id = ${equipoId}
      ),
      abiertos as (
        select * from base
        where estado <> 'cerrado'
        order by fecha asc, hora asc nulls last
        limit 40
      ),
      cerrados as (
        select * from base
        where estado = 'cerrado'
        order by fecha desc, hora desc nulls last
        limit 20
      )
      select * from (
        select * from abiertos
        union all
        select * from cerrados
      ) combinados
      order by fecha asc, hora asc nulls last
    `);
    return filas.map((f) => ({
      id: f.id,
      fecha: f.fecha,
      hora: f.hora ? f.hora.slice(0, 5) : null,
      rival: f.rival,
      estado: f.estado,
      marcador: `${f.propio_confirmado ?? f.marcador_propio}-${f.rival_confirmado ?? f.marcador_rival}`,
      torneo: f.torneo,
      lugar: f.sede && f.cancha ? `${f.sede}, ${f.cancha}` : null,
      etapa: etapaDeTorneo({
        tipo: f.tipo,
        copaNombre: f.copas > 1 ? f.copa_nombre : null,
        grupo: f.grupo,
        ronda: f.ronda,
        rondas: f.rondas,
        tercerPuesto: f.tercer_puesto,
        vuelta: f.vuelta,
        idaVuelta: f.ida_vuelta,
      }),
    }));
  }

  async recientesDe(equipoId: string, limite = PARTIDOS_POR_LISTA): Promise<Partido[]> {
    const filas = await this.consulta()
      .where(eq(partidos.equipoId, equipoId))
      .orderBy(desc(partidos.fecha), desc(partidos.creadoEn))
      .limit(limite);

    return filas.map((f) => mapearPartido(f, f.competenciaNombre));
  }

  /**
   * Partidos cerrados del equipo, para /reabrir.
   *
   * El filtro va en la query y no después en memoria: filtrar los últimos N
   * `recientesDe` por `estado === 'cerrado'` deja afuera partidos cerrados
   * que sí existen cuando los N más recientes están todos abiertos, y dice
   * "no tiene partidos cerrados" siendo falso.
   */
  async cerradosDe(equipoId: string, limite = 30): Promise<Partido[]> {
    const filas = await this.consulta()
      .where(and(eq(partidos.equipoId, equipoId), eq(partidos.estado, 'cerrado')))
      .orderBy(desc(partidos.fecha), desc(partidos.creadoEn))
      .limit(limite);

    return filas.map((f) => mapearPartido(f, f.competenciaNombre));
  }

  /**
   * Todos los cerrados de una temporada (año de la fecha, mismo criterio de
   * las vistas), sin tope: el rendimiento de `/tabla` no puede perder los
   * más viejos de una temporada larga.
   */
  async cerradosDeTemporada(equipoId: string, temporada: number): Promise<Partido[]> {
    const filas = await this.consulta()
      .where(
        and(
          eq(partidos.equipoId, equipoId),
          eq(partidos.estado, 'cerrado'),
          gte(partidos.fecha, `${temporada}-01-01`),
          lte(partidos.fecha, `${temporada}-12-31`),
        ),
      )
      .orderBy(desc(partidos.fecha), desc(partidos.creadoEn));

    return filas.map((f) => mapearPartido(f, f.competenciaNombre));
  }

  /**
   * Años con partidos cerrados del equipo (el año de la fecha es la
   * temporada), del más nuevo al más viejo: los que `/stats` y la IA pueden
   * mostrar.
   */
  async temporadasConPartidos(equipoId: string): Promise<number[]> {
    const anio = sql<number>`extract(year from ${partidos.fecha})::int`;
    const filas = await this.db.db
      .selectDistinct({ anio })
      .from(partidos)
      .where(and(eq(partidos.equipoId, equipoId), eq(partidos.estado, 'cerrado')))
      .orderBy(desc(anio));

    return filas.map((f) => Number(f.anio));
  }

  /** Años con partidos cerrados en cualquiera de los equipos indicados, del más nuevo al más viejo. */
  async temporadasConPartidosEquipos(equipoIds: readonly string[]): Promise<number[]> {
    if (equipoIds.length === 0) return [];
    const anio = sql<number>`extract(year from ${partidos.fecha})::int`;
    const filas = await this.db.db
      .selectDistinct({ anio })
      .from(partidos)
      .where(and(inArray(partidos.equipoId, [...equipoIds]), eq(partidos.estado, 'cerrado')))
      .orderBy(desc(anio));

    return filas.map((f) => Number(f.anio));
  }

  /** Años con partidos cerrados en cualquier equipo de la academia, del más nuevo al más viejo. */
  async temporadasConPartidosAcademia(academiaId: string): Promise<number[]> {
    const anio = sql<number>`extract(year from ${partidos.fecha})::int`;
    const filas = await this.db.db
      .selectDistinct({ anio })
      .from(partidos)
      .innerJoin(equipos, eq(equipos.id, partidos.equipoId))
      .where(and(eq(equipos.academiaId, academiaId), eq(partidos.estado, 'cerrado')))
      .orderBy(desc(anio));

    return filas.map((f) => Number(f.anio));
  }

  /** Columnas propias del partido más el nombre de su competencia, si tiene. */
  private consulta(tx?: EjecutorDb) {
    return (tx ?? this.db.db)
      .select({ ...getTableColumns(partidos), competenciaNombre: competencias.nombre })
      .from(partidos)
      .leftJoin(competencias, eq(partidos.competenciaId, competencias.id));
  }

  /**
   * Cierra el partido con el marcador que confirmó quien lo cerró (C5).
   *
   * El lock hace que dos confirmaciones simultáneas no cierren dos veces con
   * marcadores distintos: la segunda ve el partido ya cerrado y lo dice, en
   * vez de pisar en silencio lo que guardó la primera.
   */
  async cerrar(
    partidoId: string,
    usuarioId: string,
    /** Si es una función, recibe el partido bloqueado; si lanza, sigue abierto. */
    confirmado: MarcadorConfirmado | ((partido: Partido) => MarcadorConfirmado),
    /** Cuándo se tocó, si el celular estaba sin señal. */
    en: Date = new Date(),
  ): Promise<ResultadoCierre> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const [bloqueada] = await tx
        .select()
        .from(partidos)
        .where(eq(partidos.id, partidoId))
        .for('update')
        .limit(1);

      if (!bloqueada) return { tipo: 'no_existe' as const };

      const partido = mapearPartido(bloqueada);

      if (partido.estado === 'cerrado') {
        return {
          tipo: 'ya_cerrado' as const,
          partido,
          porQuien: await this.nombreDe(partido.cerradoPor, tx),
        };
      }

      const marcador = typeof confirmado === 'function' ? confirmado(partido) : confirmado;

      // Un tiempo que quedó corriendo se cierra con el partido; si no, el
      // minuto seguiría creciendo para siempre sobre un partido terminado.
      await this.tiempos.cerrarTiempoAbierto(tx, partidoId, usuarioId, en);

      await tx
        .update(partidos)
        .set({
          estado: 'cerrado',
          tiempoEstado: 'finalizado',
          cerradoEn: new Date(),
          cerradoPor: usuarioId,
          marcadorPropioConfirmado: marcador.propio,
          marcadorRivalConfirmado: marcador.rival,
        })
        .where(eq(partidos.id, partidoId));

      // Con join: el resumen que se genera justo después de cerrar necesita
      // el nombre de la competencia, y `update...returning()` no lo trae.
      const [fila] = await this.consulta(tx).where(eq(partidos.id, partidoId)).limit(1);

      return { tipo: 'cerrado' as const, partido: mapearPartido(fila, fila.competenciaNombre) };
    });

    if (resultado.tipo === 'cerrado') {
      await Promise.all([
        this.cache?.invalidar(claveEstadoPartido(partidoId)),
        this.cache?.invalidar(claveEnCancha(partidoId)),
      ]);
      const avisos: string[] = [];
      const alFinal: MensajeAdicional[] = [];
      await this.contarQueCerro({
        partidoId,
        equipoId: resultado.partido.equipoId,
        avisos,
        cerradoPor: usuarioId,
        alFinal,
      });

      return { ...resultado, avisos, alFinal };
    }

    return resultado;
  }

  /**
   * Llegó algo de un partido que ya estaba cerrado: se vuelve a contar todo lo
   * que depende de él, y a las familias se les corrige el aviso.
   */
  async recontarCerrado(partidoId: string): Promise<void> {
    await this.tiempos.cerrarSueltos(partidoId);
    await Promise.all([
      this.cache?.invalidar(claveEstadoPartido(partidoId)),
      this.cache?.invalidar(claveEnCancha(partidoId)),
    ]);
    const partido = await this.obtener(partidoId);
    if (partido?.estado !== 'cerrado') return;
    await this.contarQueCerro({
      partidoId,
      equipoId: partido.equipoId,
      avisos: [],
      cerradoPor: partido.cerradoPor ?? undefined,
    });
  }

  /** Encuestas, muro, niveles, torneos y avisos son de las academias. */
  private async contarQueCerro(evento: EventoPartidoCerrado): Promise<void> {
    if (!this.eventosDominio || (await esEquipoDeFamilias(this.db.db, evento.equipoId))) return;
    await this.eventosDominio.emitirPartidoCerrado(evento);
  }

  /**
   * Reabre un partido cerrado para corregirlo.
   *
   * Se borra el marcador confirmado a propósito: quedó fijado sobre datos que
   * están por cambiar, y dejarlo haría que el resumen siguiera mostrando el
   * viejo mientras los eventos dicen otra cosa. Se vuelve a confirmar al
   * cerrar de nuevo.
   */
  async reabrir(partidoId: string): Promise<ResultadoReapertura> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const [bloqueada] = await tx
        .select()
        .from(partidos)
        .where(eq(partidos.id, partidoId))
        .for('update')
        .limit(1);

      if (!bloqueada) return { tipo: 'no_existe' as const };

      const partido = mapearPartido(bloqueada);

      if (partido.estado !== 'cerrado') {
        return { tipo: 'no_estaba_cerrado' as const, partido };
      }

      await tx
        .update(partidos)
        .set({
          estado: 'en_progreso',
          cerradoEn: null,
          cerradoPor: null,
          marcadorPropioConfirmado: null,
          marcadorRivalConfirmado: null,
          reabiertoEn: new Date(),
        })
        .where(eq(partidos.id, partidoId));

      const [fila] = await this.consulta(tx).where(eq(partidos.id, partidoId)).limit(1);

      return { tipo: 'reabierto' as const, partido: mapearPartido(fila, fila.competenciaNombre) };
    });

    if (resultado.tipo === 'reabierto') {
      await this.cache?.invalidar(claveEstadoPartido(partidoId));
    }

    return resultado;
  }

  /** Nombre para mostrar de quien hizo algo: "lo inició Carlos". */
  async nombreDe(usuarioId: string | null, tx?: EjecutorDb): Promise<string | null> {
    if (!usuarioId) return null;

    const [fila] = await (tx ?? this.db.db)
      .select({ nombre: usuarios.nombre })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .limit(1);

    return fila?.nombre ?? null;
  }
}
