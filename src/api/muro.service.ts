import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, type SQL, sql } from 'drizzle-orm';
import {
  ComunidadFotosService,
  type FotoComunidadVista,
  prefijoFotosDe,
  type ConteoReacciones,
  contarReacciones,
  reaccionPropia,
} from '../comunidad/comunidad-fotos.service';
import {
  EVENTO_VISIBLE,
  PublicacionesService,
  SUBIDAS_DE_NIVEL,
} from '../comunidad/publicaciones.service';
import { resumirHechos, textoDeGol } from '../comunidad/resumen';
import { DbService } from '../db/db.service';
import {
  academiaPersonal,
  acudientesContacto,
  equipos,
  familiaresInvitados,
  fotos,
  jugadores,
  partidos,
  personas,
  publicaciones,
  reacciones,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../db/schema';
import { esDestacable, type NotaJugador } from '../eventos/puntaje';
import type { TipoEvento } from '../eventos/evento.tipos';
import { hijosEnFamilias } from '../familias/hijos-en-familias';
import { conMuroPropio } from '../familias/plan-vigente';
import { claveNivel, type Nivel } from '../insignias/niveles';
import { nombreCortoEnEquipo } from '../insignias/nombres';
import { hoyLocal } from '../partidos/fechas';
import { PartidosService } from '../partidos/partidos.service';
import { nombreArchivoCartaMvp, renderizarCartaMvp } from '../resumen/carta-mvp';
import { ResumenService } from '../resumen/resumen.service';
import { esEquipoDeFamilias } from '../academias/tipo';
import { type AutorizacionMuro, AutorizacionesService } from '../retencion/autorizaciones.service';
import type { TipoReaccion } from './dto';
import { FamiliaService } from './familia.service';
import type { PartidoPanel, ResultadoPartido } from './partidos-panel';
import { PartidosPanelService } from './partidos-panel.service';

export const PUBLICACIONES_POR_PAGINA = 10;

/** Quién mira el muro. Quien llama ya comprobó que el equipo es suyo. */
export type Mirada =
  | { cara: 'staff'; usuarioId: string }
  | { cara: 'familia'; usuarioId: string; personaId: string }
  | { cara: 'jugador'; personaId: string }
  | { cara: 'invitado'; invitadoId: string; personaId: string };

export interface JugadorMuro {
  jugadorId: string;
  /** "Tomás H.". */
  nombre: string;
  dorsal: number | null;
  /** El hijo de quien mira, o el propio niño. */
  esPropio: boolean;
  /** `false`: las demás familias no lo ven. */
  aparece: boolean;
}

export interface PartidoMuro {
  id: string;
  fecha: string;
  rival: string;
  /** El torneo o la competencia; `null` = amistoso. */
  competencia: string | null;
  /** Reabierto para corregirlo: sin marcador ni resúmenes hasta que se cierre. */
  enCorreccion: boolean;
  /** También `null` para el familiar invitado si la familia apagó el muro. */
  marcadorPropio: number | null;
  marcadorRival: number | null;
  resultado: ResultadoPartido | null;
}

export interface PublicacionMuro {
  id: string;
  tipo: 'partido' | 'jugador_partido' | 'jugador_logros';
  fecha: string;
  partido: PartidoMuro | null;
  /** Solo los goles a favor; quien no se puede ver sale como "Gol del equipo". */
  goles: { minuto: number | null; texto: string }[];
  /** Lo del propio niño en ese partido, dentro de la tarjeta del equipo. */
  propio: string[] | null;
  jugador: JugadorMuro | null;
  /** "1 gol", "4 recuperaciones", "1 amarilla". */
  resumen: string[];
  nivel: { nivel: Nivel; numero: number } | null;
  logros: string[];
  miReaccion: TipoReaccion | null;
  conteo: ConteoReacciones;
  /** Quiénes fueron: solo para la familia del niño. */
  reaccionaron: { nombre: string; tipo: TipoReaccion }[] | null;
  /** Fotos visibles del partido (en `partido`) o del hijo en ese partido (en `jugador_partido`). */
  fotos: FotoComunidadVista[];
}

interface AutorReaccion {
  usuarioId: string | null;
  personaId: string | null;
  nombre: string | null;
  /** El nombre del familiar invitado. */
  invitado: string | null;
}

export interface ReaccionRecibida {
  /** Para contar una sola vez a quien reaccionó varias veces. No sale de la API. */
  autor: string;
  nombre: string | null;
  tipo: TipoReaccion;
  creadoEn: Date;
}

interface Ficha extends JugadorMuro {
  personaId: string | null;
  nombreCompleto: string;
  activo: boolean;
  autorizacion: AutorizacionMuro;
}

interface Contexto {
  equipo: { id: string; nombre: string; academiaId: string };
  mirada: Mirada;
  fichas: Map<string, Ficha>;
  /** De quién se puede decir el nombre. */
  nombres: Map<string, string>;
  /** `false`: el hijo no aparece, así que solo se ve lo suyo. */
  abierto: boolean;
  /** `false`: con el plan Gratis de un equipo de familias se ve el del equipo y no el de su hijo. */
  muroDelHijo: boolean;
}

type FilaPublicacion = typeof publicaciones.$inferSelect;
type Conteos = Partial<Record<TipoEvento, number>>;

const PIDE_PLAN = 'El muro de tu hijo es de los planes Jugador y Equipo';

const SIN_RESPUESTA: AutorizacionMuro = { estado: 'falta', origen: null, desde: null };

/**
 * El muro del equipo (docs/yako-comunidad.md). Las reglas de quién ve a quién
 * se aplican acá, en cada lectura: un niño sin autorización no sale con nombre
 * ante otras familias, y él y la suya tampoco ven a los demás. Nunca lleva
 * minutos, notas, puntos ni cuántas reacciones hay.
 *
 * El familiar invitado (`cara: 'invitado'`) ve a UN niño y, del equipo, solo el
 * marcador y las fotos: los demás no salen ni con el nombre, y si la familia
 * apaga el muro tampoco ve los marcadores.
 */
@Injectable()
export class MuroService {
  constructor(
    private readonly db: DbService,
    private readonly publicaciones: PublicacionesService,
    private readonly partidosPanel: PartidosPanelService,
    private readonly autorizaciones: AutorizacionesService,
    private readonly resumen: ResumenService,
    private readonly partidos: PartidosService,
    private readonly familia: FamiliaService,
    @Optional() private readonly fotosComunidad?: ComunidadFotosService,
  ) {}

  /** El equipo donde está el hijo de esta familia, de academia o de familias; 404 si no es suyo. */
  async academiaDelHijo(usuarioId: string, personaId: string, equipoId?: string): Promise<string> {
    const [suyo] = await hijosEnFamilias(this.db.db, [usuarioId], { personaId, equipoId });
    if (suyo) return suyo.academiaId;
    const { academiaId, equipoIds } = await this.familia.equiposDeHijo(usuarioId, personaId);
    if (equipoId && !equipoIds.includes(equipoId)) {
      throw new NotFoundException('Equipo no encontrado');
    }

    return academiaId;
  }

  /** El muro del equipo; sin autorización, solo lo del propio niño. */
  async deEquipo(equipoId: string, mirada: Mirada, antesDe?: string) {
    const ctx = await this.conHistoria(equipoId, mirada);
    const visibles = [...ctx.nombres.keys()];
    const pagina = await this.pagina(
      ctx,
      ctx.abierto
        ? or(
            eq(publicaciones.tipo, 'partido'),
            and(
              eq(publicaciones.tipo, 'jugador_logros'),
              inArray(publicaciones.jugadorId, visibles),
            ),
          )
        : ctx.muroDelHijo
          ? inArray(publicaciones.jugadorId, visibles)
          : sql`false`,
      antesDe,
    );
    const vacio = pagina.publicaciones.length === 0 && !antesDe;

    return {
      ...this.encabezado(ctx),
      ...pagina,
      // El muro vacío dice cuál es el próximo partido. Si ya se juega trae el marcador.
      proximoPartido:
        vacio && !sinEquipo(ctx) ? (await this.partidosPanel.deHijo([equipoId])).proximo : null,
    };
  }

  /** Un partido con lo que hizo cada niño que se puede ver, el propio primero. */
  async partido(equipoId: string, partidoId: string, mirada: Mirada) {
    const ctx = await this.conHistoria(equipoId, mirada);
    if (sinEquipo(ctx)) throw new NotFoundException('Partido no encontrado');
    const filas = await this.db.db
      .select()
      .from(publicaciones)
      .where(
        and(
          eq(publicaciones.equipoId, equipoId),
          eq(publicaciones.partidoId, partidoId),
          isNull(publicaciones.ocultaEn),
        ),
      );
    const armadas = await this.armar(
      ctx,
      filas.filter((f) => this.seVe(ctx, f)),
    );
    const publicacion = armadas.find((p) => p.tipo === 'partido');
    if (!publicacion) throw new NotFoundException('Partido no encontrado');

    const alFinal = Number.MAX_SAFE_INTEGER;
    const figura = publicacion.partido?.enCorreccion ? null : await this.figuraDe(ctx, partidoId);

    return {
      ...this.encabezado(ctx),
      publicacion,
      figura: figura && {
        jugador: figura.jugador,
        unica: figura.unica,
        /** La ficha lleva la nota, que solo ve su familia. */
        conFicha: figura.jugador.esPropio && ctx.muroDelHijo,
      },
      resumenes: publicacion.partido?.enCorreccion
        ? []
        : armadas
            .flatMap((p) => (p.jugador ? [{ ...p, jugador: p.jugador }] : []))
            .sort(
              ({ jugador: a }, { jugador: b }) =>
                Number(b.esPropio) - Number(a.esPropio) ||
                (a.dorsal ?? alFinal) - (b.dorsal ?? alFinal) ||
                a.nombre.localeCompare(b.nombre, 'es'),
            ),
    };
  }

  /** La ficha para compartir, solo de su propio hijo: lleva la nota. */
  async fichaFigura(equipoId: string, partidoId: string, mirada: Mirada) {
    const ctx = await this.contexto(equipoId, mirada);
    const figura = await this.figuraDe(ctx, partidoId);
    if (!figura?.jugador.esPropio) throw new NotFoundException('Ficha no encontrada');
    if (!ctx.muroDelHijo) throw new ForbiddenException(PIDE_PLAN);
    const { partido, mvp, unica } = figura;

    return {
      nombre: nombreArchivoCartaMvp(mvp.nombre),
      contenido: renderizarCartaMvp({
        mvp,
        equipoNombre: ctx.equipo.nombre,
        rival: partido.rival,
        marcadorPropio: partido.marcadorPropioConfirmado ?? partido.marcadorPropio,
        marcadorRival: partido.marcadorRivalConfirmado ?? partido.marcadorRival,
        fecha: partido.fecha,
        competenciaNombre: partido.competenciaNombre,
        titulo: unica ? 'Su partido' : undefined,
      }),
    };
  }

  /** El mejor de un partido cerrado, si se puede decir su nombre a quien mira. */
  private async figuraDe(ctx: Contexto, partidoId: string) {
    const partido = await this.partidos.obtener(partidoId);
    if (partido?.equipoId !== ctx.equipo.id || partido.estado !== 'cerrado') return null;
    const { notas } = await this.resumen.cierreDelPartido(partido, ctx.equipo.nombre);
    const mvp: NotaJugador | undefined = notas[0];
    if (!esDestacable(mvp)) return null;
    const ficha = ctx.fichas.get(mvp.jugadorId);
    if (!ficha || !ctx.nombres.has(ficha.jugadorId)) return null;

    return {
      partido,
      mvp,
      jugador: vistaJugador(ficha),
      unica: await this.soloAnotaronAUno(ctx, partidoId),
    };
  }

  /** En un equipo de familias puede que solo una haya anotado: no hubo con quién comparar. */
  private async soloAnotaronAUno(ctx: Contexto, partidoId: string): Promise<boolean> {
    if (!(await esEquipoDeFamilias(this.db.db, ctx.equipo.id))) return false;
    const conJugadas = await this.db.db.execute<{ jugador_id: string }>(
      sql`select distinct e.jugador_id from eventos e where e.partido_id = ${partidoId} and ${EVENTO_VISIBLE}`,
    );

    return [...conJugadas].length <= 1;
  }

  /** El muro de un niño. Si no se puede ver, 404: ni siquiera se dice que existe. */
  async deJugador(equipoId: string, jugadorId: string, mirada: Mirada, antesDe?: string) {
    const ctx = await this.conHistoria(equipoId, mirada);
    const ficha = ctx.fichas.get(jugadorId);
    if (!ficha || !ctx.nombres.has(jugadorId)) throw new NotFoundException('Niño no encontrado');
    if (!ctx.muroDelHijo) throw new ForbiddenException(PIDE_PLAN);

    return {
      ...this.encabezado(ctx),
      jugador: vistaJugador(ficha),
      ...(await this.pagina(ctx, eq(publicaciones.jugadorId, jugadorId), antesDe)),
    };
  }

  /** Pone, cambia o quita (`null`) la reacción de quien mira. */
  async reaccionar(
    equipoId: string,
    publicacionId: string,
    tipo: TipoReaccion | null,
    mirada: Mirada,
  ): Promise<{ miReaccion: TipoReaccion | null }> {
    const ctx = await this.contexto(equipoId, mirada);
    const [encontrada] = await this.db.db
      .select({ fila: publicaciones, estadoPartido: partidos.estado })
      .from(publicaciones)
      .leftJoin(partidos, eq(partidos.id, publicaciones.partidoId))
      .where(
        and(
          eq(publicaciones.id, publicacionId),
          eq(publicaciones.equipoId, equipoId),
          isNull(publicaciones.ocultaEn),
        ),
      )
      .limit(1);
    const fila = encontrada?.fila;
    const permitida = fila && (fila.tipo === 'partido' ? ctx.abierto : this.seVe(ctx, fila));
    if (!permitida) throw new NotFoundException('Publicación no encontrada');
    if (fila.partidoId && encontrada.estadoPartido !== 'cerrado') {
      throw new ConflictException('El partido está en corrección. Podrás reaccionar cuando cierre');
    }

    if (tipo === null) {
      await this.db.db
        .delete(reacciones)
        .where(and(eq(reacciones.publicacionId, publicacionId), reaccionPropia(mirada)));
    } else {
      const autor = autorDeReaccion(mirada);
      await this.db.db
        .insert(reacciones)
        .values({
          publicacionId,
          tipo,
          ...autor.valores,
        })
        .onConflictDoUpdate({
          target: [reacciones.publicacionId, autor.columna],
          set: { tipo },
        });
    }

    return { miReaccion: tipo };
  }

  /** Para la academia: quién aparece, quién falta y quién dijo que no. */
  async autorizacionesDe(equipoId: string, usuarioId: string) {
    const ctx = await this.contexto(equipoId, { cara: 'staff', usuarioId });

    return {
      equipo: { id: ctx.equipo.id, nombre: ctx.equipo.nombre },
      conteo: contar(ctx),
      ninos: activas(ctx)
        .map((f) => ({
          personaId: f.personaId,
          jugadorId: f.jugadorId,
          nombre: f.nombreCompleto,
          dorsal: f.dorsal,
          ...f.autorizacion,
        }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    };
  }

  private encabezado(ctx: Contexto) {
    const propia = [...ctx.fichas.values()].find((f) => f.esPropio && f.activo);

    return {
      equipo: { id: ctx.equipo.id, nombre: ctx.equipo.nombre },
      abierto: ctx.abierto,
      muroDelHijo: ctx.muroDelHijo,
      /** El hijo de quien mira, o el propio niño. */
      propio: propia ? vistaJugador(propia) : null,
      autorizacion: ctx.mirada.cara === 'familia' ? (propia?.autorizacion ?? null) : null,
      autorizaciones: ctx.mirada.cara === 'staff' ? contar(ctx) : null,
    };
  }

  private async conHistoria(equipoId: string, mirada: Mirada): Promise<Contexto> {
    const [ctx] = await Promise.all([
      this.contexto(equipoId, mirada),
      this.publicaciones.asegurarHistoria(equipoId),
    ]);

    return ctx;
  }

  private async contexto(equipoId: string, mirada: Mirada): Promise<Contexto> {
    const [[equipo], filas] = await Promise.all([
      this.db.db
        .select({ id: equipos.id, nombre: equipos.nombre, academiaId: equipos.academiaId })
        .from(equipos)
        .where(eq(equipos.id, equipoId))
        .limit(1),
      this.db.db
        .select({
          jugadorId: jugadores.id,
          personaId: jugadores.personaId,
          nombre: jugadores.nombre,
          dorsal: jugadores.dorsal,
          activo: jugadores.activo,
          estado: personas.estado,
        })
        .from(jugadores)
        .leftJoin(personas, eq(personas.id, jugadores.personaId))
        .where(eq(jugadores.equipoId, equipoId)),
    ]);
    if (!equipo) throw new NotFoundException('Equipo no encontrado');

    const estados = await this.autorizaciones.estadoMuro(
      equipo.academiaId,
      filas.flatMap((f) => f.personaId ?? []),
    );
    const propiaId = mirada.cara === 'staff' ? null : mirada.personaId;
    const muroDelHijo =
      propiaId === null ||
      (await conMuroPropio(this.db.db, equipoId, [propiaId], hoyLocal())).has(propiaId);
    const fichas = new Map(
      filas.map((f): [string, Ficha] => {
        const autorizacion = (f.personaId && estados.get(f.personaId)) || SIN_RESPUESTA;
        // Quien ya no está en el equipo deja de salir: su familia no tendría dónde quitarlo.
        const activo = f.activo && f.estado === 'activo';

        return [
          f.jugadorId,
          {
            jugadorId: f.jugadorId,
            personaId: f.personaId,
            nombre: nombreCortoEnEquipo(f.nombre),
            nombreCompleto: f.nombre,
            dorsal: f.dorsal,
            esPropio: propiaId !== null && f.personaId === propiaId,
            aparece: activo && autorizacion.estado === 'autorizada',
            activo,
            autorizacion,
          },
        ];
      }),
    );
    const todas = [...fichas.values()];
    const abierto = mirada.cara === 'staff' || todas.some((f) => f.esPropio && f.aparece);

    return {
      equipo,
      mirada,
      fichas,
      abierto,
      muroDelHijo,
      nombres: new Map(
        todas
          .filter(
            (f) =>
              mirada.cara === 'staff' ||
              f.esPropio ||
              (mirada.cara !== 'invitado' && abierto && f.aparece),
          )
          .map((f) => [f.jugadorId, f.nombre]),
      ),
    };
  }

  /** El partido se ve siempre (con su marcador); lo de un niño, según las reglas. */
  private seVe(ctx: Contexto, fila: FilaPublicacion): boolean {
    return fila.jugadorId === null || ctx.nombres.has(fila.jugadorId);
  }

  private async pagina(ctx: Contexto, filtro: SQL | undefined, antesDe?: string) {
    const filas = await this.db.db
      .select()
      .from(publicaciones)
      .where(
        and(
          eq(publicaciones.equipoId, ctx.equipo.id),
          isNull(publicaciones.ocultaEn),
          filtro,
          antesDe
            ? sql`(${publicaciones.fecha}, ${publicaciones.creadoEn}, ${publicaciones.id}) < (
                select a.fecha, a.creado_en, a.id from publicaciones a where a.id = ${antesDe} and a.equipo_id = ${ctx.equipo.id})`
            : undefined,
        ),
      )
      .orderBy(
        sql`${publicaciones.fecha} desc, ${publicaciones.creadoEn} desc, ${publicaciones.id} desc`,
      )
      .limit(PUBLICACIONES_POR_PAGINA + 1);
    const pagina = filas.slice(0, PUBLICACIONES_POR_PAGINA);

    return {
      publicaciones: await this.armar(ctx, pagina),
      /** Se manda en `antesDe` para ver las anteriores; `null` si no hay más. */
      siguiente: filas.length > pagina.length ? (pagina.at(-1)?.id ?? null) : null,
    };
  }

  /** Lee el contenido de cada publicación y deja afuera la que ya no tenga nada. */
  private async armar(
    ctx: Contexto,
    filas: readonly FilaPublicacion[],
  ): Promise<PublicacionMuro[]> {
    if (filas.length === 0) return [];
    const partidoIds = [...new Set(filas.flatMap((f) => f.partidoId ?? []))];
    const propias = new Set(
      [...ctx.fichas.values()].filter((f) => f.esPropio).map((f) => f.jugadorId),
    );
    const [partidos, hechos, ganado, mias, cuantas, reaccionaron, fotosPorPartido] =
      await Promise.all([
        this.partidosPanel.porIds(ctx.equipo.id, partidoIds),
        this.hechosDe(partidoIds),
        this.ganadoEn(filas.filter((f) => f.tipo === 'jugador_logros')),
        this.misReacciones(ctx.mirada, filas),
        contarReacciones(
          this.db.db,
          reacciones.publicacionId,
          filas.map((f) => f.id),
        ),
        ctx.mirada.cara === 'familia' && ctx.abierto
          ? this.quienesReaccionaron(
              ctx,
              ctx.mirada.usuarioId,
              filas.filter((f) => f.jugadorId !== null && propias.has(f.jugadorId)),
            )
          : null,
        this.fotosComunidad && partidoIds.length > 0
          ? this.fotosComunidad.listarFotosVisiblesPorPartidos(
              ctx.equipo.academiaId,
              partidoIds,
              prefijoFotosDe(ctx.mirada.cara),
              ctx.mirada.cara === 'familia'
                ? {
                    cara: 'familia',
                    usuarioId: ctx.mirada.usuarioId,
                    personasPropias: new Set([ctx.mirada.personaId]),
                  }
                : ctx.mirada,
            )
          : Promise.resolve(new Map<string, FotoComunidadVista[]>()),
      ]);
    const porId = new Map(partidos.map((p) => [p.id, p]));

    return filas.flatMap((fila): PublicacionMuro[] => {
      const panel = fila.partidoId ? porId.get(fila.partidoId) : undefined;
      if (fila.partidoId && !panel) return [];
      const partido = panel ? vistaPartido(panel, !sinEquipo(ctx)) : null;
      const ficha = fila.jugadorId ? ctx.fichas.get(fila.jugadorId) : undefined;
      const { goles, conteos } = hechos.get(fila.partidoId ?? '') ?? SIN_HECHOS;
      const cerrado = partido !== null && !partido.enCorreccion;
      const resumen = ficha && cerrado ? resumirHechos(conteos.get(ficha.jugadorId)) : [];
      const { nivel, logros } = ganado.get(fila.id) ?? { nivel: null, logros: [] };
      const propio =
        fila.tipo === 'partido' && cerrado
          ? [...propias].flatMap((id) => resumirHechos(conteos.get(id)))
          : [];

      if (fila.tipo === 'jugador_partido' && cerrado && resumen.length === 0) return [];
      if (fila.tipo === 'jugador_logros' && !nivel && logros.length === 0) return [];

      return [
        {
          id: fila.id,
          tipo: fila.tipo,
          fecha: fila.fecha,
          partido,
          goles:
            // Al invitado no se le cuentan los goles de los demás; los del suyo van en `propio`.
            fila.tipo === 'partido' && cerrado && ctx.mirada.cara !== 'invitado'
              ? goles.map((g) => ({ minuto: g.minuto, texto: textoDeGol(g, ctx.nombres) }))
              : [],
          propio: propio.length > 0 ? propio : null,
          jugador: ficha ? vistaJugador(ficha) : null,
          resumen,
          nivel,
          logros,
          miReaccion: mias.get(fila.id) ?? null,
          conteo: cuantas.get(fila.id) ?? {},
          reaccionaron:
            reaccionaron && fila.jugadorId && propias.has(fila.jugadorId)
              ? (reaccionaron.get(fila.id) ?? [])
              : null,
          fotos:
            fila.tipo === 'partido' && fila.partidoId && ctx.abierto
              ? (fotosPorPartido.get(fila.partidoId) ?? [])
              : fila.tipo === 'jugador_partido' && fila.partidoId && fila.jugadorId
                ? (fotosPorPartido.get(fila.partidoId) ?? []).filter(
                    (f) => f.jugadorId === fila.jugadorId,
                  )
                : [],
        },
      ];
    });
  }

  /** Lo que hizo cada niño y los goles, por partido. No aplica permisos: quien lo use, sí. */
  async hechosDe(partidoIds: readonly string[]): Promise<Map<string, HechosPartido>> {
    const porPartido = new Map<string, HechosPartido>();
    if (partidoIds.length === 0) return porPartido;
    const de = (id: string): HechosPartido => {
      const previo = porPartido.get(id) ?? { goles: [], conteos: new Map<string, Conteos>() };
      porPartido.set(id, previo);
      return previo;
    };
    const ids = lista(partidoIds);
    const [conteos, goles] = await Promise.all([
      this.db.db.execute<{
        partido_id: string;
        jugador_id: string;
        tipo: TipoEvento;
        total: number;
      }>(sql`
        select e.partido_id, e.jugador_id, e.tipo, count(*)::int as total
        from eventos e
        where e.partido_id in (${ids}) and ${EVENTO_VISIBLE}
        group by e.partido_id, e.jugador_id, e.tipo
      `),
      this.db.db.execute<{
        partido_id: string;
        jugador_id: string | null;
        tipo: TipoEvento;
        minuto: number | null;
      }>(sql`
        select e.partido_id, e.jugador_id, e.tipo, e.minuto_calculado as minuto
        from eventos e
        where e.partido_id in (${ids}) and e.eliminado_en is null and (
          (e.equipo_origen = 'propio' and e.tipo in ('gol', 'gol_penal', 'gol_tiro_libre'))
          or (e.equipo_origen = 'rival' and e.tipo = 'autogol'))
        order by e.tiempo nulls last, e.minuto_calculado nulls last, e.creado_en
      `),
    ]);

    for (const c of conteos) {
      const { conteos: deTodos } = de(c.partido_id);
      deTodos.set(c.jugador_id, { ...deTodos.get(c.jugador_id), [c.tipo]: c.total });
    }
    for (const g of goles) {
      de(g.partido_id).goles.push({ tipo: g.tipo, jugadorId: g.jugador_id, minuto: g.minuto });
    }

    return porPartido;
  }

  /** El nivel más alto y las insignias que ganó ese día. */
  private async ganadoEn(filas: readonly FilaPublicacion[]) {
    const ganado = new Map<string, { nivel: PublicacionMuro['nivel']; logros: string[] }>();
    if (filas.length === 0) return ganado;
    const leidas = await this.db.db.execute<{
      id: string;
      nivel: number | null;
      logros: string[];
    }>(sql`
      select pu.id,
        (select max(s.nivel)::int from ${SUBIDAS_DE_NIVEL} s
          where s.jugador_id = pu.jugador_id and s.fecha = pu.fecha) as nivel,
        coalesce((select array_agg(l.logro order by l.logro) from insignias_logros l
          where l.jugador_id = pu.jugador_id and l.fecha = pu.fecha), '{}') as logros
      from publicaciones pu where pu.id in (${lista(filas.map((f) => f.id))})
    `);

    for (const f of leidas) {
      ganado.set(f.id, {
        nivel: f.nivel ? { nivel: claveNivel(f.nivel), numero: f.nivel } : null,
        logros: f.logros,
      });
    }

    return ganado;
  }

  private async misReacciones(mirada: Mirada, filas: readonly FilaPublicacion[]) {
    const mias = await this.db.db
      .select({ publicacionId: reacciones.publicacionId, tipo: reacciones.tipo })
      .from(reacciones)
      .where(
        and(
          inArray(
            reacciones.publicacionId,
            filas.map((f) => f.id),
          ),
          reaccionPropia(mirada),
        ),
      );

    return new Map(
      mias.flatMap((r): [string, TipoReaccion][] =>
        r.publicacionId ? [[r.publicacionId, r.tipo]] : [],
      ),
    );
  }

  /**
   * Quién reaccionó a lo de su hijo. Solo salen el cuerpo técnico y las
   * familias y los niños que siguen apareciendo en el muro, y los familiares que
   * su propia familia invitó y no han perdido el acceso.
   */
  private async quienesReaccionaron(
    ctx: Contexto,
    usuarioId: string,
    filas: readonly FilaPublicacion[],
  ) {
    const porPublicacion = new Map<string, { nombre: string; tipo: TipoReaccion }[]>();
    if (filas.length === 0) return porPublicacion;
    const todas = await this.db.db
      .select({
        publicacionId: reacciones.publicacionId,
        usuarioId: reacciones.usuarioId,
        personaId: reacciones.personaId,
        tipo: reacciones.tipo,
        nombre: usuarios.nombre,
        invitado: familiaresInvitados.nombre,
      })
      .from(reacciones)
      .leftJoin(usuarios, eq(usuarios.id, reacciones.usuarioId))
      .leftJoin(
        familiaresInvitados,
        and(
          eq(familiaresInvitados.id, reacciones.invitadoId),
          isNull(familiaresInvitados.revocadoEn),
        ),
      )
      .where(
        inArray(
          reacciones.publicacionId,
          filas.map((f) => f.id),
        ),
      )
      .orderBy(asc(reacciones.creadoEn));
    const nombreDe = await this.nombrador(ctx, todas);

    for (const r of todas) {
      if (!r.publicacionId || r.usuarioId === usuarioId) continue;
      const nombre = nombreDe(r);
      if (!nombre) continue;
      const previas = porPublicacion.get(r.publicacionId) ?? [];
      porPublicacion.set(r.publicacionId, [...previas, { nombre, tipo: r.tipo }]);
    }

    return porPublicacion;
  }

  /**
   * Lo que recibió el hijo (o el niño) en su equipo en ese rato, en sus
   * publicaciones y en las fotos de su familia. No cuenta lo que puso quien
   * mira ni el propio niño. Los nombres, solo para su familia y con el muro abierto.
   */
  async reaccionesRecibidas(
    equipoId: string,
    mirada: Extract<Mirada, { cara: 'familia' | 'jugador' }>,
    desde: Date,
    hasta: Date,
  ): Promise<ReaccionRecibida[]> {
    const ctx = await this.contexto(equipoId, mirada);
    const propias = activas(ctx)
      .filter((f) => f.esPropio)
      .map((f) => f.jugadorId);
    if (propias.length === 0) return [];
    const filas = await this.db.db
      .select({
        usuarioId: reacciones.usuarioId,
        personaId: reacciones.personaId,
        invitadoId: reacciones.invitadoId,
        tipo: reacciones.tipo,
        creadoEn: reacciones.creadoEn,
        nombre: usuarios.nombre,
        invitado: familiaresInvitados.nombre,
        parentesco: familiaresInvitados.parentesco,
      })
      .from(reacciones)
      .leftJoin(publicaciones, eq(publicaciones.id, reacciones.publicacionId))
      .leftJoin(fotos, eq(fotos.id, reacciones.fotoId))
      .leftJoin(usuarios, eq(usuarios.id, reacciones.usuarioId))
      .leftJoin(familiaresInvitados, eq(familiaresInvitados.id, reacciones.invitadoId))
      .where(
        and(
          gt(reacciones.creadoEn, desde),
          lte(reacciones.creadoEn, hasta),
          isNull(familiaresInvitados.revocadoEn),
          or(
            and(inArray(publicaciones.jugadorId, propias), isNull(publicaciones.ocultaEn)),
            and(inArray(fotos.jugadorId, propias), eq(fotos.estado, 'visible')),
          ),
        ),
      )
      .orderBy(asc(reacciones.creadoEn));
    const ajenas = filas.filter(
      (r) =>
        r.personaId !== mirada.personaId &&
        !(mirada.cara === 'familia' && r.usuarioId === mirada.usuarioId),
    );
    const conNombres = mirada.cara === 'familia' && ctx.abierto;
    const nombreDe = conNombres ? await this.nombrador(ctx, ajenas) : () => null;

    return ajenas.map((r) => ({
      autor: r.usuarioId ?? r.personaId ?? r.invitadoId ?? '',
      nombre:
        r.invitadoId && r.parentesco && r.parentesco !== 'Otro' && conNombres
          ? `${r.invitado} (${r.parentesco.toLowerCase()})`
          : nombreDe(r),
      tipo: r.tipo,
      creadoEn: r.creadoEn,
    }));
  }

  /** Cómo se llama ante la familia cada quien que reaccionó; `null` si no se puede decir. */
  private async nombrador(ctx: Contexto, autores: readonly AutorReaccion[]) {
    const adultos = [...new Set(autores.flatMap((r) => r.usuarioId ?? []))];
    const [staff, familias] = await Promise.all([
      this.cuerpoTecnico(ctx.equipo.academiaId, adultos),
      this.familiasDe(ctx, adultos),
    ]);
    const ninos = new Map(
      [...ctx.fichas.values()].flatMap((f): [string, string][] =>
        f.personaId && ctx.nombres.has(f.jugadorId) ? [[f.personaId, f.nombre]] : [],
      ),
    );

    return (r: AutorReaccion): string | null => {
      if (r.personaId) return ninos.get(r.personaId) ?? null;
      if (!r.usuarioId) return r.invitado;
      return (staff.has(r.usuarioId) ? r.nombre : familias.get(r.usuarioId)) ?? null;
    };
  }

  private async cuerpoTecnico(
    academiaId: string,
    usuarioIds: readonly string[],
  ): Promise<Set<string>> {
    if (usuarioIds.length === 0) return new Set();
    const [conFicha, porEquipo] = await Promise.all([
      this.db.db
        .select({ id: academiaPersonal.usuarioId, estado: academiaPersonal.estado })
        .from(academiaPersonal)
        .where(
          and(
            eq(academiaPersonal.academiaId, academiaId),
            inArray(academiaPersonal.usuarioId, [...usuarioIds]),
          ),
        ),
      this.db.db
        .selectDistinct({ id: usuariosEquipos.usuarioId })
        .from(usuariosEquipos)
        .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
        .where(
          and(
            eq(equipos.academiaId, academiaId),
            inArray(usuariosEquipos.usuarioId, [...usuarioIds]),
          ),
        ),
    ]);
    // Como en `AccesoService.academiasDe`: si tiene ficha, manda la ficha.
    const sinAcceso = new Set(conFicha.filter((f) => f.estado !== 'activo').map((f) => f.id));

    return new Set(
      [...conFicha, ...porEquipo].flatMap((f) => (f.id && !sinAcceso.has(f.id) ? [f.id] : [])),
    );
  }

  /** "Familia de Mateo S.": dice de quién es, sin dar el nombre del adulto. */
  private async familiasDe(
    ctx: Contexto,
    usuarioIds: readonly string[],
  ): Promise<Map<string, string>> {
    if (usuarioIds.length === 0 || ctx.nombres.size === 0) return new Map();
    const visibles = [...ctx.nombres.keys()];
    const [porFicha, porContacto, enFamilias] = await Promise.all([
      this.db.db
        .select({ usuarioId: usuariosJugadores.usuarioId, jugadorId: usuariosJugadores.jugadorId })
        .from(usuariosJugadores)
        .where(
          and(
            inArray(usuariosJugadores.usuarioId, [...usuarioIds]),
            inArray(usuariosJugadores.jugadorId, visibles),
          ),
        ),
      this.db.db
        .select({ usuarioId: acudientesContacto.usuarioId, jugadorId: jugadores.id })
        .from(acudientesContacto)
        .innerJoin(jugadores, eq(jugadores.personaId, acudientesContacto.personaId))
        .where(
          and(
            isNotNull(acudientesContacto.usuarioId),
            inArray(acudientesContacto.usuarioId, [...usuarioIds]),
            inArray(jugadores.id, visibles),
          ),
        ),
      hijosEnFamilias(this.db.db, usuarioIds, { equipoId: ctx.equipo.id }),
    ]);

    // Con dos hijos en el equipo salen los dos, siempre en el mismo orden.
    const hijos = new Map<string, Set<string>>();
    for (const { usuarioId, jugadorId } of [...porFicha, ...porContacto, ...enFamilias]) {
      const nombre = ctx.nombres.get(jugadorId);
      if (!usuarioId || !nombre) continue;
      hijos.set(usuarioId, (hijos.get(usuarioId) ?? new Set()).add(nombre));
    }
    const enumerar = new Intl.ListFormat('es');

    return new Map(
      [...hijos].map(([usuarioId, nombres]) => [
        usuarioId,
        `Familia de ${enumerar.format([...nombres].sort((a, b) => a.localeCompare(b, 'es')))}`,
      ]),
    );
  }
}

interface HechosPartido {
  goles: { tipo: TipoEvento; jugadorId: string | null; minuto: number | null }[];
  conteos: Map<string, Conteos>;
}

const SIN_HECHOS: HechosPartido = { goles: [], conteos: new Map() };

const lista = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/** El invitado de una familia que apagó el muro: del equipo no ve ni el marcador. */
const sinEquipo = (ctx: Contexto): boolean => ctx.mirada.cara === 'invitado' && !ctx.abierto;

function autorDeReaccion(mirada: Mirada) {
  if (mirada.cara === 'invitado') {
    return { valores: { invitadoId: mirada.invitadoId }, columna: reacciones.invitadoId };
  }
  if (mirada.cara === 'jugador') {
    return { valores: { personaId: mirada.personaId }, columna: reacciones.personaId };
  }
  return { valores: { usuarioId: mirada.usuarioId }, columna: reacciones.usuarioId };
}

function vistaJugador({ jugadorId, nombre, dorsal, esPropio, aparece }: Ficha): JugadorMuro {
  return { jugadorId, nombre, dorsal, esPropio, aparece };
}

function vistaPartido(p: PartidoPanel, conMarcador: boolean): PartidoMuro {
  const enCorreccion = p.estado !== 'cerrado';
  const callado = enCorreccion || !conMarcador;

  return {
    id: p.id,
    fecha: p.fecha,
    rival: p.rival,
    competencia: p.torneo?.nombre ?? p.competencia?.nombre ?? null,
    enCorreccion,
    marcadorPropio: callado ? null : p.marcadorPropio,
    marcadorRival: callado ? null : p.marcadorRival,
    resultado: callado ? null : p.resultado,
  };
}

const activas = (ctx: Contexto): Ficha[] => [...ctx.fichas.values()].filter((f) => f.activo);

function contar(ctx: Contexto) {
  const con = (estado: AutorizacionMuro['estado']) =>
    activas(ctx).filter((f) => f.autorizacion.estado === estado).length;

  return {
    total: activas(ctx).length,
    aparecen: con('autorizada'),
    faltan: con('falta'),
    rechazadas: con('rechazada'),
  };
}
