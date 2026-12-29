import { Injectable } from '@nestjs/common';
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { DbService, type EjecutorDb } from '../db/db.service';
import { jugadores, partidoColaboradores } from '../db/schema';
import { condicionJugadorVisible, esAcudiente } from '../jugadores/visibilidad';
import { hoyLocal, sumarDias } from './fechas';

/** Los que alguien de temporada ve por delante y por detrás de hoy, si siguen abiertos. */
const DIAS_ADELANTE = 30;
const DIAS_ATRAS = 7;
const MAX_POR_REGISTRAR = 10;

export interface Candidato {
  usuarioId: string;
  nombre: string;
  parentesco: string | null;
  celular: string | null;
  hijos: string[];
}

export interface Colaborador {
  id: string;
  usuarioId: string;
  nombre: string;
  /** Nulo: toda la temporada. */
  partidoId: string | null;
  temporada: number;
  noPuedeEn: Date | null;
}

export interface PartidoPorRegistrar {
  partidoId: string;
  equipoId: string;
  equipoNombre: string;
  rival: string;
  fecha: string;
  competencia: string | null;
  estado: 'pendiente' | 'en_progreso';
  marcador: { propio: number; rival: number };
}

type PartidoBasico = { id: string; equipoId: string; fecha: string };

export const temporadaDe = (fecha: string): number => Number(fecha.slice(0, 4));

/** Sin bloqueo grave: a esa cuenta Yako le cortó el acceso. */
const sinBloqueo = (usuario: ReturnType<typeof sql>) =>
  sql`not exists (select 1 from comunidad_bloqueos_graves bg
    where bg.usuario_id = ${usuario} and bg.levantado_en is null)`;

/** Su hijo sigue activo en ese equipo. */
const conHijoEn = (usuario: ReturnType<typeof sql>, equipo: ReturnType<typeof sql>) =>
  sql`exists (select 1 from ${jugadores} where ${jugadores.equipoId} = ${equipo}
    and ${condicionJugadorVisible()} and ${esAcudiente(usuario, sql`${jugadores.personaId}`)})`;

/**
 * Los acudientes que el entrenador escoge para registrar partidos. Valen para
 * un partido o para la temporada, y solo mientras su hijo siga en el equipo.
 */
@Injectable()
export class ColaboradoresService {
  constructor(private readonly db: DbService) {}

  /** Los acudientes del equipo que ya entraron a Yako. */
  async candidatos(
    equipoId: string,
    usuarioId?: string,
    tx: EjecutorDb = this.db.db,
  ): Promise<Candidato[]> {
    const filas = await tx.execute<{
      usuario_id: string;
      nombre: string | null;
      parentesco: string | null;
      celular: string | null;
      hijo: string;
    }>(sql`
      select a.usuario_id, coalesce(a.nombre, u.nombre) as nombre, a.parentesco, a.celular,
        ${jugadores.nombre} as hijo
      from ${jugadores}
      join (
        select persona_id, usuario_id, nombre, parentesco, celular, 0 as orden
          from acudientes_contacto where usuario_id is not null
        union all
        select jv.persona_id, uj.usuario_id, null, null, null, 1
          from usuarios_jugadores uj join jugadores jv on jv.id = uj.jugador_id
      ) a on a.persona_id = ${jugadores.personaId}
      join usuarios u on u.id = a.usuario_id
      where ${jugadores.equipoId} = ${equipoId} and ${condicionJugadorVisible()}
        and ${sinBloqueo(sql`a.usuario_id`)}
        ${usuarioId ? sql`and a.usuario_id = ${usuarioId}` : sql``}
      order by a.orden, 2, hijo`);
    const porUsuario = new Map<string, Candidato>();
    for (const f of filas) {
      const previo = porUsuario.get(f.usuario_id);
      if (!previo) {
        porUsuario.set(f.usuario_id, {
          usuarioId: f.usuario_id,
          nombre: f.nombre ?? 'Acudiente',
          parentesco: f.parentesco,
          celular: f.celular,
          hijos: [f.hijo],
        });
      } else if (!previo.hijos.includes(f.hijo)) previo.hijos.push(f.hijo);
    }

    return [...porUsuario.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  /** Los fijos de la temporada y, si se pide, los de un partido. */
  async deEquipo(
    equipoId: string,
    temporada: number,
    partidoId: string | null = null,
  ): Promise<Colaborador[]> {
    const filas = await this.db.db.execute<{
      id: string;
      usuario_id: string;
      nombre: string;
      partido_id: string | null;
      temporada: number;
      no_puede_en: string | null;
    }>(sql`
      select c.id, c.usuario_id, c.partido_id, c.temporada, c.no_puede_en,
        coalesce((select ac.nombre from acudientes_contacto ac
            join jugadores j on j.persona_id = ac.persona_id and j.equipo_id = c.equipo_id
            where ac.usuario_id = c.usuario_id order by ac.creado_en limit 1),
          u.nombre, 'Acudiente') as nombre
      from partido_colaboradores c join usuarios u on u.id = c.usuario_id
      where c.equipo_id = ${equipoId} and c.retirado_en is null
        and (c.partido_id = ${partidoId}::uuid
          or (c.partido_id is null and c.temporada = ${temporada}))
        and ${conHijoEn(sql`c.usuario_id`, sql`c.equipo_id`)}
      order by nombre, c.creado_en`);

    return filas.map((f) => ({
      id: f.id,
      usuarioId: f.usuario_id,
      nombre: f.nombre,
      partidoId: f.partido_id,
      temporada: f.temporada,
      noPuedeEn: f.no_puede_en ? new Date(f.no_puede_en) : null,
    }));
  }

  /** ¿Puede registrar ese partido hoy? Se pregunta en cada petición. */
  async puedeRegistrar(usuarioId: string, partido: PartidoBasico): Promise<boolean> {
    const [fila] = await this.db.db.execute<{ puede: boolean }>(sql`
      select ${this.encargadoDe(usuarioId, partido)}
        and ${sinBloqueo(sql`${usuarioId}::uuid`)}
        and ${conHijoEn(sql`${usuarioId}::uuid`, sql`${partido.equipoId}::uuid`)} as puede`);

    return fila.puede;
  }

  /** De esas personas, cuáles son sus hijos. */
  async hijosDe(usuarioId: string, personaIds: readonly string[]): Promise<Set<string>> {
    if (personaIds.length === 0) return new Set();
    const filas = await this.db.db.execute<{ id: string }>(sql`
      select pe.id from personas pe
      where pe.id in ${personaIds} and ${esAcudiente(sql`${usuarioId}::uuid`, sql`pe.id`)}`);

    return new Set(filas.map((f) => f.id));
  }

  /** Lo escogieron alguna vez para ese partido, aunque ya no esté. */
  async fueEscogido(usuarioId: string, { id, equipoId, fecha }: PartidoBasico): Promise<boolean> {
    const [fila] = await this.db.db.execute<{ fue: boolean }>(sql`
      select exists (select 1 from partido_colaboradores c
        where c.usuario_id = ${usuarioId} and c.equipo_id = ${equipoId}
          and (c.partido_id = ${id}
            or (c.partido_id is null and c.temporada = ${temporadaDe(fecha)}))) as fue`);

    return fila.fue;
  }

  /**
   * `null` si no es un acudiente de ese equipo; `nuevo` si hay que avisarle:
   * volver a escoger a quien ya estaba no cambia nada.
   */
  async escoger(
    datos: {
      equipoId: string;
      usuarioId: string;
      partido: PartidoBasico | null;
      temporada: number;
      escogidoPor: string;
    },
    tx: EjecutorDb = this.db.db,
  ): Promise<{ nuevo: boolean } | null> {
    const { equipoId, usuarioId, partido, temporada, escogidoPor } = datos;
    if ((await this.candidatos(equipoId, usuarioId, tx)).length === 0) return null;
    const c = partidoColaboradores;
    const filas = await tx
      .insert(c)
      .values({ equipoId, usuarioId, partidoId: partido?.id ?? null, temporada, escogidoPor })
      .onConflictDoUpdate({
        ...(partido
          ? {
              target: [c.partidoId, c.usuarioId],
              targetWhere: sql`partido_id is not null and retirado_en is null`,
            }
          : {
              target: [c.equipoId, c.usuarioId, c.temporada],
              targetWhere: sql`partido_id is null and retirado_en is null`,
            }),
        set: { noPuedeEn: null, escogidoPor },
        setWhere: sql`${c.noPuedeEn} is not null`,
      })
      .returning({ id: c.id });

    return { nuevo: filas.length > 0 };
  }

  /** Deja de poder registrar; lo que ya registró se queda. */
  async quitar(equipoId: string, colaboradorId: string): Promise<boolean> {
    const [suya] = await this.db.db.execute<{ solo_falta: boolean }>(sql`
      select c.no_puede_en is not null and exists (select 1 from partido_colaboradores fija
          where fija.usuario_id = c.usuario_id and fija.equipo_id = c.equipo_id
            and fija.partido_id is null and fija.retirado_en is null
            and fija.no_puede_en is null) as solo_falta
      from partido_colaboradores c
      where c.id = ${colaboradorId} and c.equipo_id = ${equipoId}
        and c.partido_id is not null and c.retirado_en is null`);
    // Es de la temporada y avisó que a este falta: sin esa fila volvería a entrar.
    if (suya?.solo_falta) return true;
    const filas = await this.db.db
      .update(partidoColaboradores)
      .set({ retiradoEn: new Date() })
      .where(
        and(
          eq(partidoColaboradores.id, colaboradorId),
          eq(partidoColaboradores.equipoId, equipoId),
          isNull(partidoColaboradores.retiradoEn),
        ),
      )
      .returning({ id: partidoColaboradores.id });

    return filas.length > 0;
  }

  /**
   * «No puedo». Quien está para la temporada puede faltar a un partido: queda
   * una fila de ese partido y sigue en los demás.
   */
  async noPuedePartido(usuarioId: string, partido: PartidoBasico): Promise<boolean> {
    const filas = await this.db.db.execute(sql`
      insert into partido_colaboradores
        (equipo_id, usuario_id, partido_id, temporada, escogido_por, no_puede_en)
      select c.equipo_id, c.usuario_id, ${partido.id}::uuid, c.temporada, c.escogido_por, now()
      from partido_colaboradores c
      where c.usuario_id = ${usuarioId} and c.equipo_id = ${partido.equipoId}
        and (c.partido_id = ${partido.id}
          or (c.partido_id is null and c.temporada = ${temporadaDe(partido.fecha)}))
        and c.retirado_en is null and c.no_puede_en is null
      order by c.partido_id nulls last limit 1
      on conflict (partido_id, usuario_id)
        where partido_id is not null and retirado_en is null
        do update set no_puede_en = now() where partido_colaboradores.no_puede_en is null
      returning id`);

    return filas.length > 0;
  }

  async noPuedeTemporada(usuarioId: string, equipoId: string): Promise<boolean> {
    const c = partidoColaboradores;
    const filas = await this.db.db
      .update(c)
      .set({ noPuedeEn: new Date() })
      .where(
        and(
          eq(c.usuarioId, usuarioId),
          eq(c.equipoId, equipoId),
          // En diciembre ya puede estar para la que viene.
          gte(c.temporada, temporadaDe(hoyLocal())),
          isNull(c.partidoId),
          isNull(c.retiradoEn),
          isNull(c.noPuedeEn),
        ),
      )
      .returning({ id: c.id });

    return filas.length > 0;
  }

  /** Los partidos sin cerrar que le encargaron, del más próximo al más lejano. */
  async porRegistrar(usuarioId: string, hoy = hoyLocal()): Promise<PartidoPorRegistrar[]> {
    const filas = await this.db.db.execute<{
      id: string;
      equipo_id: string;
      equipo: string;
      rival: string;
      fecha: string;
      competencia: string | null;
      estado: 'pendiente' | 'en_progreso';
      propio: number;
      contra: number;
    }>(sql`
      select p.id, p.equipo_id, e.nombre as equipo, p.rival, p.fecha::text as fecha,
        co.nombre as competencia, p.estado, p.marcador_propio as propio, p.marcador_rival as contra
      from partidos p
      join equipos e on e.id = p.equipo_id
      left join competencias co on co.id = p.competencia_id
      where p.estado <> 'cerrado'
        and p.equipo_id in (select equipo_id from partido_colaboradores
          where usuario_id = ${usuarioId} and retirado_en is null)
        and p.fecha between ${sumarDias(hoy, -DIAS_ATRAS)}::date
          and ${sumarDias(hoy, DIAS_ADELANTE)}::date
        and ${encargado(sql`${usuarioId}::uuid`, sql`p.id`, sql`p.equipo_id`, sql`extract(year from p.fecha)`)}
        and ${sinBloqueo(sql`${usuarioId}::uuid`)}
        and ${conHijoEn(sql`${usuarioId}::uuid`, sql`p.equipo_id`)}
      order by (p.estado = 'en_progreso') desc, p.fecha, p.creado_en
      limit ${MAX_POR_REGISTRAR}`);

    return filas.map((f) => ({
      partidoId: f.id,
      equipoId: f.equipo_id,
      equipoNombre: f.equipo,
      rival: f.rival,
      fecha: f.fecha,
      competencia: f.competencia,
      estado: f.estado,
      marcador: { propio: f.propio, rival: f.contra },
    }));
  }

  /** Los equipos en los que está para toda la temporada. */
  async temporadasDe(usuarioId: string): Promise<{ equipoId: string; equipoNombre: string }[]> {
    const filas = await this.db.db.execute<{ id: string; nombre: string }>(sql`
      select distinct e.id, e.nombre from partido_colaboradores c join equipos e on e.id = c.equipo_id
      where c.usuario_id = ${usuarioId} and c.partido_id is null and c.retirado_en is null
        and c.no_puede_en is null and c.temporada >= ${temporadaDe(hoyLocal())}
        and ${sinBloqueo(sql`c.usuario_id`)} and ${conHijoEn(sql`c.usuario_id`, sql`c.equipo_id`)}
      order by e.nombre`);

    return filas.map((f) => ({ equipoId: f.id, equipoNombre: f.nombre }));
  }

  private encargadoDe(usuarioId: string, { id, equipoId, fecha }: PartidoBasico) {
    return encargado(
      sql`${usuarioId}::uuid`,
      sql`${id}::uuid`,
      sql`${equipoId}::uuid`,
      sql`${temporadaDe(fecha)}::int`,
    );
  }
}

/** Está escogido, de ese partido o de la temporada, y no avisó que ese no puede. */
function encargado(
  usuario: ReturnType<typeof sql>,
  partido: ReturnType<typeof sql>,
  equipo: ReturnType<typeof sql>,
  temporada: ReturnType<typeof sql>,
) {
  return sql`exists (select 1 from partido_colaboradores c1
      where c1.usuario_id = ${usuario} and c1.equipo_id = ${equipo}
        and c1.retirado_en is null and c1.no_puede_en is null
        and (c1.partido_id = ${partido}
          or (c1.partido_id is null and c1.temporada = ${temporada})))
    and not exists (select 1 from partido_colaboradores c2
      where c2.usuario_id = ${usuario} and c2.partido_id = ${partido}
        and c2.retirado_en is null and c2.no_puede_en is not null)`;
}
