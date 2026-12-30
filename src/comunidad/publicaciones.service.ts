import { Injectable } from '@nestjs/common';
import { eq, type SQL, sql } from 'drizzle-orm';
import { equipoDeAcademia } from '../academias/tipo';
import { DbService, type EjecutorDb } from '../db/db.service';
import { partidos, publicaciones } from '../db/schema';
import { ZONA_HORARIA } from '../partidos/fechas';
import { EVENTO_SIN_PUBLICAR } from './resumen';

/** El muro arranca con lo que ya estaba registrado en 2026. */
export const MURO_DESDE = '2026-01-01';

/** Un evento que sale en el muro. Pide `eventos` como `e`. */
export const EVENTO_VISIBLE: SQL = sql`(e.eliminado_en is null and e.equipo_origen = 'propio'
  and e.jugador_id is not null and e.tipo <> ${EVENTO_SIN_PUBLICAR})`;

/**
 * Subidas de nivel con su día. No cuentan Promesa (el punto de partida de
 * todos) ni el nivel que el niño ya traía de otro equipo, que se guarda
 * también en la ficha nueva.
 */
export const SUBIDAS_DE_NIVEL: SQL = sql`(
  select n.jugador_id, n.nivel, n.alcanzado_en,
    (n.alcanzado_en at time zone ${sql.raw(`'${ZONA_HORARIA}'`)})::date as fecha
  from insignias_niveles n
  join jugadores jn on jn.id = n.jugador_id
  where n.nivel > 1 and not exists (
    select 1 from insignias_niveles otro
    join jugadores jo on jo.id = otro.jugador_id
    where jo.persona_id = jn.persona_id and jo.id <> jn.id
      and otro.temporada = n.temporada and otro.nivel >= n.nivel
      and otro.alcanzado_en < n.alcanzado_en
  )
)`;

/**
 * Crea las publicaciones del muro a partir de lo que ya está en la base.
 * Repetirlo no duplica nada (índices únicos) y solo escribe en
 * `publicaciones`: partidos, eventos, niveles e insignias no se tocan. No
 * avisa a nadie.
 */
@Injectable()
export class PublicacionesService {
  constructor(private readonly db: DbService) {}

  /** Al cerrar un partido: su equipo entero, por los niveles e insignias que trajo. */
  async procesarPartidoCerrado(partidoId: string): Promise<number> {
    const [partido] = await this.db.db
      .select({ equipoId: partidos.equipoId })
      .from(partidos)
      .where(eq(partidos.id, partidoId))
      .limit(1);

    return partido ? this.sincronizar(partido.equipoId) : 0;
  }

  /** La primera vez que alguien abre el muro de un equipo, trae su historia. */
  async asegurarHistoria(equipoId: string): Promise<void> {
    const [alguna] = await this.db.db
      .select({ id: publicaciones.id })
      .from(publicaciones)
      .where(eq(publicaciones.equipoId, equipoId))
      .limit(1);

    if (!alguna) await this.sincronizar(equipoId);
  }

  /** Un equipo, o todos (tarea diaria). Devuelve cuántas son nuevas. */
  async sincronizar(equipoId?: string): Promise<number> {
    return this.db.db.transaction(async (tx) => {
      // Dos familias que abren el muro a la vez crearían las mismas filas y se trabarían.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('yako_muro', 0))`);
      const nuevas = [
        await this.crearDePartidos(tx, equipoId),
        await this.crearDeJugadores(tx, equipoId),
        await this.crearDeLogros(tx, equipoId),
      ];
      await this.ocultarVacias(tx, equipoId);

      return nuevas.reduce((suma, n) => suma + n, 0);
    });
  }

  private async crearDePartidos(tx: EjecutorDb, equipoId?: string): Promise<number> {
    return contarNuevas(
      await tx.execute<{ nueva: boolean }>(sql`
        insert into publicaciones (tipo, equipo_id, partido_id, fecha)
        select 'partido', p.equipo_id, p.id, p.fecha
        from partidos p
        where p.estado = 'cerrado' and p.fecha >= ${MURO_DESDE} and ${delEquipo('p', equipoId)}
        on conflict (partido_id) where tipo = 'partido'
        do update set fecha = excluded.fecha where publicaciones.fecha <> excluded.fecha
        returning (xmax = 0) as nueva
      `),
    );
  }

  private async crearDeJugadores(tx: EjecutorDb, equipoId?: string): Promise<number> {
    return contarNuevas(
      await tx.execute<{ nueva: boolean }>(sql`
        insert into publicaciones (tipo, equipo_id, partido_id, jugador_id, fecha)
        select distinct 'jugador_partido'::tipo_publicacion, p.equipo_id, p.id, j.id, p.fecha
        from partidos p
        join eventos e on e.partido_id = p.id and ${EVENTO_VISIBLE}
        join jugadores j on j.id = e.jugador_id and j.equipo_id = p.equipo_id
        left join personas pe on pe.id = j.persona_id
        where p.estado = 'cerrado' and p.fecha >= ${MURO_DESDE} and ${delEquipo('p', equipoId)}
          and pe.estado is distinct from 'archivado'
        on conflict (partido_id, jugador_id) where tipo = 'jugador_partido'
        do update set fecha = excluded.fecha, oculta_en = null
          where publicaciones.fecha <> excluded.fecha or publicaciones.oculta_en is not null
        returning (xmax = 0) as nueva
      `),
    );
  }

  /** Una por niño y por día, con todo lo que ganó ese día. */
  private async crearDeLogros(tx: EjecutorDb, equipoId?: string): Promise<number> {
    return contarNuevas(
      await tx.execute<{ nueva: boolean }>(sql`
        insert into publicaciones (tipo, equipo_id, jugador_id, fecha)
        select 'jugador_logros', j.equipo_id, j.id, g.fecha
        from (
          select l.jugador_id, l.fecha from insignias_logros l
          union
          select s.jugador_id, s.fecha from ${SUBIDAS_DE_NIVEL} s
        ) g
        join jugadores j on j.id = g.jugador_id
        left join personas pe on pe.id = j.persona_id
        where g.fecha >= ${MURO_DESDE} and ${delEquipo('j', equipoId)}
          and pe.estado is distinct from 'archivado'
        on conflict (jugador_id, fecha) where tipo = 'jugador_logros'
        do update set oculta_en = null where publicaciones.oculta_en is not null
        returning (xmax = 0) as nueva
      `),
    );
  }

  /**
   * Lo que una corrección dejó sin nada que mostrar. Se oculta en vez de
   * borrarse para no perder las reacciones si vuelve a tener. Un partido
   * reabierto no se toca hasta que se cierre otra vez.
   */
  private async ocultarVacias(tx: EjecutorDb, equipoId?: string): Promise<void> {
    await tx.execute(sql`
      update publicaciones pu set oculta_en = now()
      from jugadores j left join personas pe on pe.id = j.persona_id
      where j.id = pu.jugador_id and pu.oculta_en is null and ${delEquipo('pu', equipoId)} and (
        pe.estado = 'archivado'
        or (pu.tipo = 'jugador_partido'
          and exists (select 1 from partidos p where p.id = pu.partido_id and p.estado = 'cerrado')
          and not exists (select 1 from eventos e
            where e.partido_id = pu.partido_id and e.jugador_id = pu.jugador_id
              and ${EVENTO_VISIBLE}))
        or (pu.tipo = 'jugador_logros'
          and not exists (select 1 from insignias_logros l
            where l.jugador_id = pu.jugador_id and l.fecha = pu.fecha)
          and not exists (select 1 from ${SUBIDAS_DE_NIVEL} s
            where s.jugador_id = pu.jugador_id and s.fecha = pu.fecha))
      )
    `);
  }
}

const delEquipo = (alias: 'p' | 'j' | 'pu', equipoId?: string): SQL =>
  equipoId
    ? sql`${sql.raw(alias)}.equipo_id = ${equipoId}`
    : equipoDeAcademia(sql.raw(`${alias}.equipo_id`));

const contarNuevas = (filas: Iterable<{ nueva: boolean }>): number =>
  [...filas].filter((f) => f.nueva).length;
