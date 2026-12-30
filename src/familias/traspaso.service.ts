import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { AccesoService } from '../api/acceso.service';
import { AcudientesService } from '../api/acudientes.service';
import { PlantillaService } from '../api/plantilla.service';
import type { SesionActiva } from '../api/sesiones.service';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { clavePlantillaActiva } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  equipos,
  equiposFamilia,
  eventos,
  familiasEquipo,
  jugadores,
  partidos,
  partidosTraidos,
  partidoTiempos,
  partidoTitulares,
  personas,
  traspasosEquipo,
  traspasosNinos,
  usuarios,
} from '../db/schema';
import { EquiposService, NombreDeEquipoRepetidoError } from '../equipos/equipos.service';
import { EventosService } from '../eventos/eventos.service';
import { NotificadorService } from '../facturacion/notificador.service';
import { JugadoresService } from '../jugadores/jugadores.service';
import { clasificarCoincidencia } from '../ninos/duplicados';
import { NinosService } from '../ninos/ninos.service';
import { hoyLocal } from '../partidos/fechas';
import { PushService } from '../push/push.service';
import { AccesoFamiliasService } from './acceso-familias.service';
import { esGol, idDeCopia, jugadaQuePasa } from './traspaso';

type FilaTraspaso = typeof traspasosEquipo.$inferSelect;

/** Lo que dice la dirección de cada niño: es uno que ya tiene, o entra como nuevo. */
export interface NinoPorRecibir {
  jugadorId: string;
  personaId?: string | null;
}

/** Un equipo de familias que pasa a su academia. Aquí siempre se copia, nunca se mueve. */
@Injectable()
export class TraspasoService {
  private readonly logger = new Logger(TraspasoService.name);

  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoFamiliasService,
    private readonly accesoAcademia: AccesoService,
    private readonly plantilla: PlantillaService,
    private readonly acudientes: AcudientesService,
    private readonly equipos: EquiposService,
    private readonly jugadores: JugadoresService,
    private readonly ninos: NinosService,
    private readonly eventos: EventosService,
    private readonly cache: CacheRapidaService,
    private readonly push: PushService,
    private readonly notificador: NotificadorService,
  ) {}

  // --- Las familias -----------------------------------------------------

  async deFamilia(sesion: SesionActiva, equipoId: string) {
    const permiso = await this.acceso.exigir(sesion, equipoId);
    const [traspaso, familias] = await Promise.all([
      this.vigente(this.db.db, equipoId),
      this.cuantasFamilias(equipoId),
    ]);
    const suyos = [...permiso.hijos];
    const [[academia], hijos] = await Promise.all([
      traspaso?.academiaId
        ? this.db.db
            .select({ nombre: academias.nombre })
            .from(academias)
            .where(eq(academias.id, traspaso.academiaId))
        : [],
      traspaso && suyos.length > 0
        ? this.db.db
            .select({
              jugadorId: jugadores.id,
              nombre: jugadores.nombre,
              permitido: traspasosNinos.permitido,
            })
            .from(jugadores)
            .leftJoin(
              traspasosNinos,
              and(
                eq(traspasosNinos.jugadorId, jugadores.id),
                eq(traspasosNinos.traspasoId, traspaso.id),
              ),
            )
            .where(inArray(jugadores.id, suyos))
            .orderBy(asc(jugadores.nombre))
        : [],
    ]);

    return {
      equipo: permiso.nombre,
      soyDueno: permiso.dueno,
      familias,
      estado: traspaso?.estado ?? null,
      // Solo el dueño lo comparte, y sirve hasta que una academia lo pide.
      token: permiso.dueno ? (traspaso?.token ?? null) : null,
      academia: academia?.nombre ?? null,
      hijos,
    };
  }

  /** «Invita a tu academia». Si ya había enlace, es el mismo. */
  async invitar(sesion: SesionActiva, equipoId: string) {
    await this.acceso.exigir(sesion, equipoId, { dueno: true, escritura: true });
    await this.db.db
      .insert(traspasosEquipo)
      .values({
        equipoId,
        token: randomBytes(18).toString('base64url'),
        creadoPor: sesion.usuarioId,
      })
      .onConflictDoNothing();

    return this.deFamilia(sesion, equipoId);
  }

  /** El enlace deja de servir. Lo que una academia ya recibió se queda allá. */
  async cancelar(sesion: SesionActiva, equipoId: string): Promise<void> {
    await this.acceso.exigir(sesion, equipoId, { dueno: true });
    await this.db.db
      .update(traspasosEquipo)
      .set({ estado: 'cancelado' })
      .where(and(eq(traspasosEquipo.equipoId, equipoId), ne(traspasosEquipo.estado, 'cancelado')));
  }

  /** Vale lo último que dijo cualquiera de sus acudientes. */
  async responder(
    sesion: SesionActiva,
    equipoId: string,
    jugadorId: string,
    permitido: boolean,
  ): Promise<void> {
    const permiso = await this.acceso.exigir(sesion, equipoId);
    if (!permiso.hijos.has(jugadorId)) throw new NotFoundException('Niño no encontrado');
    await this.db.db.transaction(async (tx) => {
      const traspaso = await this.vigente(tx, equipoId, true);
      if (!traspaso?.academiaId) {
        throw new ConflictException('Ninguna academia ha pedido este equipo todavía');
      }
      const dato = { permitido, decididoPor: sesion.usuarioId, decididoEn: new Date() };
      await tx
        .insert(traspasosNinos)
        .values({ traspasoId: traspaso.id, jugadorId, ...dato })
        .onConflictDoUpdate({
          target: [traspasosNinos.traspasoId, traspasosNinos.jugadorId],
          set: dato,
        });
    });
  }

  // --- La academia ------------------------------------------------------

  /** Los que pidió o recibió la academia, para volver a ellos sin el enlace. */
  async lista(sesion: SesionActiva, academiaId: string) {
    await this.exigirDireccion(sesion, academiaId, false);

    return this.db.db
      .select({
        token: traspasosEquipo.token,
        estado: traspasosEquipo.estado,
        equipo: equipos.nombre,
        equipoDestinoId: traspasosEquipo.equipoDestinoId,
        pedidoEn: traspasosEquipo.pedidoEn,
        recibidoEn: traspasosEquipo.recibidoEn,
      })
      .from(traspasosEquipo)
      .innerJoin(equipos, eq(equipos.id, traspasosEquipo.equipoId))
      .where(
        and(
          eq(traspasosEquipo.academiaId, academiaId),
          inArray(traspasosEquipo.estado, ['pedido', 'recibido']),
        ),
      )
      .orderBy(desc(traspasosEquipo.pedidoEn));
  }

  /** Antes de que las familias respondan, solo cantidades: ningún nombre de niño. */
  async deAcademia(sesion: SesionActiva, academiaId: string, token: string) {
    await this.exigirDireccion(sesion, academiaId, false);
    const traspaso = await this.porToken(this.db.db, token, academiaId);
    const { equipoId } = traspaso;
    const [[equipo], [{ total }], [{ cerrados }], familias, conPermiso, conocidos] =
      await Promise.all([
        this.db.db
          .select({ nombre: equipos.nombre, comparte: usuarios.nombre })
          .from(equiposFamilia)
          .innerJoin(equipos, eq(equipos.id, equiposFamilia.equipoId))
          .innerJoin(usuarios, eq(usuarios.id, equiposFamilia.duenoId))
          .where(eq(equiposFamilia.equipoId, equipoId)),
        this.db.db
          .select({ total: count() })
          .from(jugadores)
          .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.activo, true))),
        this.db.db
          .select({ cerrados: count() })
          .from(partidos)
          .where(and(eq(partidos.equipoId, equipoId), eq(partidos.estado, 'cerrado'))),
        this.cuantasFamilias(equipoId),
        this.conPermiso(this.db.db, traspaso),
        this.db.db
          .select({
            personaId: personas.id,
            nombre: personas.nombre,
            fechaNacimiento: personas.fechaNacimiento,
          })
          .from(personas)
          .where(and(eq(personas.academiaId, academiaId), ne(personas.estado, 'archivado'))),
      ]);
    const donde = await this.equiposDe(academiaId);

    return {
      estado: traspaso.estado,
      equipo: equipo.nombre,
      comparte: equipo.comparte,
      equipoDestinoId: traspaso.equipoDestinoId,
      total,
      partidos: cerrados,
      familias,
      ninos: conPermiso.map((n) => ({
        jugadorId: n.jugadorId,
        nombre: n.nombre,
        dorsal: n.dorsal,
        familias: n.familias.map((f) => f.nombre),
        yaEsta: n.jugadorDestinoId !== null,
        posibles: n.jugadorDestinoId
          ? []
          : conocidos
              .filter((c) => clasificarCoincidencia(c, { nombre: n.nombre, fechaNacimiento: null }))
              .map((c) => ({
                personaId: c.personaId,
                nombre: c.nombre,
                equipos: donde.get(c.personaId) ?? [],
              })),
      })),
    };
  }

  /**
   * La dirección quiere el equipo: se le pregunta a cada familia. Si ya lo había recibido
   * y el dueño sacó otro enlace, sigue el mismo traspaso para no traer todo dos veces.
   */
  async pedir(sesion: SesionActiva, academiaId: string, token: string) {
    await this.exigirDireccion(sesion, academiaId);
    const nuevo = await this.db.db.transaction(async (tx) => {
      const traspaso = await this.porToken(tx, token, academiaId, true);
      if (traspaso.estado !== 'abierto') return null;
      const [anterior] = await tx
        .select()
        .from(traspasosEquipo)
        .where(
          and(
            eq(traspasosEquipo.equipoId, traspaso.equipoId),
            eq(traspasosEquipo.academiaId, academiaId),
            eq(traspasosEquipo.estado, 'cancelado'),
            isNotNull(traspasosEquipo.recibidoEn),
          ),
        )
        .orderBy(desc(traspasosEquipo.recibidoEn))
        .limit(1);
      if (anterior) {
        await tx.delete(traspasosEquipo).where(eq(traspasosEquipo.id, traspaso.id));
        await tx
          .update(traspasosEquipo)
          .set({
            token,
            estado: 'recibido',
            pedidoPor: sesion.usuarioId,
            pedidoEn: new Date(),
          })
          .where(eq(traspasosEquipo.id, anterior.id));

        return anterior;
      }
      await tx
        .update(traspasosEquipo)
        .set({
          estado: 'pedido',
          academiaId,
          pedidoPor: sesion.usuarioId,
          pedidoEn: new Date(),
        })
        .where(eq(traspasosEquipo.id, traspaso.id));

      return traspaso;
    });
    if (nuevo) await this.avisarFamilias(nuevo, academiaId);

    return this.deAcademia(sesion, academiaId, token);
  }

  /** «Ahora no»: el enlace vuelve a quedar abierto y se borra lo que respondieron. */
  async soltar(sesion: SesionActiva, academiaId: string, token: string): Promise<void> {
    await this.exigirDireccion(sesion, academiaId);
    await this.db.db.transaction(async (tx) => {
      const traspaso = await this.porToken(tx, token, academiaId, true);
      if (traspaso.estado === 'recibido') throw new ConflictException('Ese equipo ya lo recibiste');
      if (traspaso.estado !== 'pedido') return;
      await tx.delete(traspasosNinos).where(eq(traspasosNinos.traspasoId, traspaso.id));
      await tx
        .update(traspasosEquipo)
        .set({ estado: 'abierto', academiaId: null, pedidoPor: null, pedidoEn: null })
        .where(eq(traspasosEquipo.id, traspaso.id));
    });
  }

  /** Trae el equipo, o lo que falte si ya lo había traído. */
  async recibir(
    sesion: SesionActiva,
    academiaId: string,
    token: string,
    { nombre, ninos }: { nombre?: string; ninos: readonly NinoPorRecibir[] },
  ) {
    await this.exigirDireccion(sesion, academiaId);
    // Uno que ya cumplió su último mes está retirado, aunque nadie lo haya cerrado.
    await this.ninos.aplicarCierres(hoyLocal(), academiaId);
    const res = await this.conNombreLibre(nombre, () =>
      this.db.db.transaction(async (tx) => {
        const traspaso = await this.porToken(tx, token, academiaId, true);
        if (traspaso.estado === 'abierto') throw new ConflictException('Primero pide el equipo');
        const [origen] = await tx
          .select({
            nombre: equipos.nombre,
            cantidadTiempos: equipos.cantidadTiemposDefault,
            minutosPorTiempo: equipos.minutosPorTiempoDefault,
          })
          .from(equipos)
          .where(eq(equipos.id, traspaso.equipoId));
        const permitidos = await this.conPermiso(tx, traspaso);
        if (permitidos.length === 0) {
          throw new ConflictException('Todavía no hay familias con permiso');
        }
        const equipoId =
          traspaso.equipoDestinoId ??
          (
            await this.equipos.crear(
              academiaId,
              nombre ?? origen.nombre,
              origen,
              sesion.usuarioId,
              {},
              tx,
            )
          ).id;
        const { mapa, porInvitar } = await this.traerNinos(tx, {
          traspaso,
          academiaId,
          equipoId,
          usuarioId: sesion.usuarioId,
          permitidos,
          elegidos: ninos,
        });
        const tocados = await this.traerPartidos(tx, traspaso, equipoId, mapa);
        await tx
          .update(traspasosEquipo)
          .set({
            estado: 'recibido',
            equipoDestinoId: equipoId,
            recibidoPor: sesion.usuarioId,
            recibidoEn: new Date(),
          })
          .where(eq(traspasosEquipo.id, traspaso.id));

        return { equipoId, ninos: mapa.size, partidos: tocados, porInvitar };
      }),
    );
    await this.cache.invalidar(clavePlantillaActiva(res.equipoId));
    for (const id of res.partidos) await this.eventos.olvidarCache(id);

    return { ...res, partidos: res.partidos.length };
  }

  // --- Copiar -----------------------------------------------------------

  private async traerNinos(
    tx: EjecutorDb,
    entrada: {
      traspaso: FilaTraspaso;
      academiaId: string;
      equipoId: string;
      usuarioId: string;
      permitidos: Awaited<ReturnType<TraspasoService['conPermiso']>>;
      elegidos: readonly NinoPorRecibir[];
    },
  ) {
    const { traspaso, academiaId, equipoId, usuarioId, permitidos, elegidos } = entrada;
    const respuesta = new Map(elegidos.map((e) => [e.jugadorId, e]));
    const escogidas = elegidos.flatMap((e) => (e.personaId ? [e.personaId] : []));
    if (respuesta.size !== elegidos.length || new Set(escogidas).size !== escogidas.length) {
      throw new BadRequestException('Revisa los niños: hay uno repetido');
    }
    const conocidos = await tx
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        fechaNacimiento: personas.fechaNacimiento,
        estado: personas.estado,
      })
      .from(personas)
      .where(and(eq(personas.academiaId, academiaId), ne(personas.estado, 'archivado')));
    // También los que llegaron antes y ya no tienen permiso: su ficha sigue siendo de ellos.
    const yaLlegaron = await tx
      .select({ jugadorId: traspasosNinos.jugadorId, personaId: traspasosNinos.personaDestinoId })
      .from(traspasosNinos)
      .where(eq(traspasosNinos.traspasoId, traspaso.id));
    const mapa = new Map<string, string>();
    const porInvitar: { nino: string; familia: string }[] = [];

    for (const n of permitidos) {
      let ficha: { jugadorId: string; personaId: string } | null =
        n.jugadorDestinoId && n.personaDestinoId
          ? { jugadorId: n.jugadorDestinoId, personaId: n.personaDestinoId }
          : null;
      let esNuevo = false;

      if (!ficha) {
        const elegido = respuesta.get(n.jugadorId);
        const persona = conocidos.find((c) => c.personaId === elegido?.personaId);
        if (
          persona &&
          yaLlegaron.some((y) => y.personaId === persona.personaId && y.jugadorId !== n.jugadorId)
        ) {
          throw new BadRequestException(`${persona.nombre} ya llegó con otro niño de este equipo`);
        }
        if (elegido?.personaId && !persona) {
          throw new NotFoundException('Ese niño ya no está en tu academia');
        }
        const parecido = conocidos.some((c) =>
          clasificarCoincidencia(c, { nombre: n.nombre, fechaNacimiento: null }),
        );
        if (!elegido && parecido) {
          throw new ConflictException({
            message: `Ya hay un ${n.nombre} en tu academia. ¿Es el mismo?`,
            codigo: 'posible_mismo',
            jugadorId: n.jugadorId,
          });
        }
        if (persona) {
          if (persona.estado !== 'activo') {
            await this.ninos.activarEn(tx, academiaId, persona.personaId, usuarioId);
          }
          ficha = await this.plantilla.poner(tx, equipoId, persona.personaId, {
            dorsalPreferido: n.dorsal,
            posicion: n.posicion,
          });
        } else {
          ficha = await this.crearNino(tx, equipoId, n);
          esNuevo = true;
        }
        await tx
          .update(traspasosNinos)
          .set({
            personaId: n.personaId,
            personaDestinoId: ficha.personaId,
            jugadorDestinoId: ficha.jugadorId,
          })
          .where(
            and(
              eq(traspasosNinos.traspasoId, traspaso.id),
              eq(traspasosNinos.jugadorId, n.jugadorId),
            ),
          );
      }
      mapa.set(n.jugadorId, ficha.jugadorId);
      for (const familia of n.familias) {
        const conectada = await this.acudientes.conectarFamilia(
          tx,
          { academiaId, personaId: ficha.personaId, esNuevo },
          familia,
          usuarioId,
        );
        if (!conectada) porInvitar.push({ nino: n.nombre, familia: familia.nombre });
      }
    }

    return { mapa, porInvitar };
  }

  private async crearNino(
    tx: EjecutorDb,
    equipoId: string,
    n: { nombre: string; dorsal: number | null; posicion: typeof jugadores.$inferSelect.posicion },
  ) {
    const [ocupado] =
      n.dorsal === null
        ? []
        : await tx
            .select({ id: jugadores.id })
            .from(jugadores)
            .where(
              and(
                eq(jugadores.equipoId, equipoId),
                eq(jugadores.activo, true),
                eq(jugadores.dorsal, n.dorsal),
              ),
            );
    const creado = await this.jugadores.crear(
      equipoId,
      n.nombre,
      ocupado ? undefined : (n.dorsal ?? undefined),
      undefined,
      tx,
    );
    if (n.posicion) {
      await tx.update(jugadores).set({ posicion: n.posicion }).where(eq(jugadores.id, creado.id));
    }

    return { jugadorId: creado.id, personaId: creado.personaId! };
  }

  /** Solo los cerrados. Lo que la academia corrigió después no se vuelve a escribir. */
  private async traerPartidos(
    tx: EjecutorDb,
    traspaso: FilaTraspaso,
    equipoId: string,
    ninos: ReadonlyMap<string, string>,
  ): Promise<string[]> {
    const lista = await tx
      .select()
      .from(partidos)
      .where(and(eq(partidos.equipoId, traspaso.equipoId), eq(partidos.estado, 'cerrado')))
      .orderBy(asc(partidos.fecha), asc(partidos.creadoEn));
    if (lista.length === 0) return [];
    const ids = lista.map((p) => p.id);
    const copia = (id: string) => idDeCopia(equipoId, id);
    const [tiempos, titulares, jugadas] = await Promise.all([
      tx.select().from(partidoTiempos).where(inArray(partidoTiempos.partidoId, ids)),
      tx.select().from(partidoTitulares).where(inArray(partidoTitulares.partidoId, ids)),
      tx
        .select()
        .from(eventos)
        .where(and(inArray(eventos.partidoId, ids), isNull(eventos.eliminadoEn)))
        .orderBy(asc(eventos.creadoEn)),
    ]);

    const nuevos = await tx
      .insert(partidos)
      .values(
        lista.map((p) => ({
          ...p,
          id: copia(p.id),
          equipoId,
          competenciaId: null,
          torneoPartidoId: null,
          equipoRivalId: null,
          // Los suma la base con cada gol que se copia.
          marcadorPropio: 0,
          marcadorRival: 0,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: partidos.id });
    const recien = new Set(nuevos.map((n) => n.id));
    if (recien.size > 0) {
      await tx
        .insert(partidosTraidos)
        .values([...recien].map((partidoId) => ({ partidoId, traspasoId: traspaso.id })))
        .onConflictDoNothing();
    }
    const susTiempos = tiempos.filter((t) => recien.has(copia(t.partidoId)));
    if (susTiempos.length > 0) {
      await tx
        .insert(partidoTiempos)
        .values(susTiempos.map((t) => ({ ...t, id: randomUUID(), partidoId: copia(t.partidoId) })));
    }
    const jugaron = titulares.flatMap((t) => {
      const jugadorId = ninos.get(t.jugadorId);

      return jugadorId ? [{ ...t, id: copia(t.id), partidoId: copia(t.partidoId), jugadorId }] : [];
    });
    if (jugaron.length > 0) await tx.insert(partidoTitulares).values(jugaron).onConflictDoNothing();

    // Un partido que ya estaba conserva su marcador: no se le suman goles nuevos.
    const golesViejos = jugadas
      .filter((e) => esGol(e.tipo) && !recien.has(copia(e.partidoId)))
      .map((e) => copia(e.id));
    const golesPuestos = new Set(
      golesViejos.length === 0
        ? []
        : (
            await tx
              .select({ id: eventos.id })
              .from(eventos)
              .where(inArray(eventos.id, golesViejos))
          ).map((g) => g.id),
    );
    const golesDeMas = new Set(golesViejos.filter((id) => !golesPuestos.has(id)));
    const pasan = jugadas.flatMap((e) => {
      if (golesDeMas.has(copia(e.id))) return [];

      const quienes = jugadaQuePasa(e, ninos);

      return quienes ? [{ ...e, ...quienes, id: copia(e.id), partidoId: copia(e.partidoId) }] : [];
    });
    if (pasan.length > 0) await this.guardarJugadas(tx, pasan);

    return lista.map((p) => copia(p.id));
  }

  private async guardarJugadas(
    tx: EjecutorDb,
    pasan: readonly (typeof eventos.$inferInsert & { id: string })[],
  ): Promise<void> {
    const TANDA = 500;
    const puestas = new Set<string>();
    for (let i = 0; i < pasan.length; i += TANDA) {
      const filas = await tx
        .insert(eventos)
        .values(pasan.slice(i, i + TANDA))
        .onConflictDoNothing()
        .returning({ id: eventos.id });
      for (const f of filas) puestas.add(f.id);
    }
    // Un «Gol del equipo» que ya estaba y ahora sí tiene permiso recibe a su niño.
    const porNino = new Map<string, string[]>();
    for (const e of pasan) {
      if (puestas.has(e.id) || !e.jugadorId) continue;
      porNino.set(e.jugadorId, [...(porNino.get(e.jugadorId) ?? []), e.id]);
    }
    for (const [jugadorId, ids] of porNino) {
      await tx
        .update(eventos)
        .set({ jugadorId })
        .where(
          and(inArray(eventos.id, ids), isNull(eventos.jugadorId), isNull(eventos.eliminadoEn)),
        );
    }
  }

  // --- Comunes ----------------------------------------------------------

  private async exigirDireccion(
    sesion: SesionActiva,
    academiaId: string,
    escritura = true,
  ): Promise<void> {
    if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
      throw new ForbiddenException('Entra con la cara de academia');
    }
    const acceso = await this.accesoAcademia.exigirPermiso(
      sesion.usuarioId,
      academiaId,
      'equipos_editar',
      { escritura, ambito: 'general' },
    );
    if (!acceso.todosLosEquipos || !acceso.permisos.includes('ninos_editar')) {
      throw new ForbiddenException('Esto lo hace la dirección de la academia');
    }
  }

  private async vigente(
    ejecutor: EjecutorDb,
    equipoId: string,
    bloquear = false,
  ): Promise<FilaTraspaso | undefined> {
    const consulta = ejecutor
      .select()
      .from(traspasosEquipo)
      .where(and(eq(traspasosEquipo.equipoId, equipoId), ne(traspasosEquipo.estado, 'cancelado')));

    return (await (bloquear ? consulta.for('update') : consulta))[0];
  }

  private async porToken(
    ejecutor: EjecutorDb,
    token: string,
    academiaId: string,
    bloquear = false,
  ): Promise<FilaTraspaso> {
    const consulta = ejecutor
      .select()
      .from(traspasosEquipo)
      .where(and(eq(traspasosEquipo.token, token), ne(traspasosEquipo.estado, 'cancelado')));
    const [fila] = await (bloquear ? consulta.for('update') : consulta);
    if (!fila) throw new NotFoundException('Ese enlace ya no sirve. Pide uno nuevo');
    if (fila.academiaId && fila.academiaId !== academiaId) {
      throw new ConflictException('Otra academia ya pidió este equipo');
    }
    const [equipo] = await ejecutor
      .select({ unidoA: equiposFamilia.unidoA })
      .from(equiposFamilia)
      .innerJoin(equipos, eq(equipos.id, equiposFamilia.equipoId))
      .where(and(eq(equiposFamilia.equipoId, fila.equipoId), isNull(equipos.archivadoEn)));
    if (!equipo || equipo.unidoA) {
      throw new NotFoundException('Ese equipo se juntó con otro. Pide el enlace nuevo');
    }

    return fila;
  }

  /** Los niños cuya familia dijo que sí y sigue en el equipo. */
  private async conPermiso(ejecutor: EjecutorDb, traspaso: FilaTraspaso) {
    const filas = await ejecutor
      .select({
        jugadorId: jugadores.id,
        personaId: jugadores.personaId,
        nombre: jugadores.nombre,
        dorsal: jugadores.dorsal,
        posicion: jugadores.posicion,
        jugadorDestinoId: traspasosNinos.jugadorDestinoId,
        personaDestinoId: traspasosNinos.personaDestinoId,
        usuarioId: familiasEquipo.usuarioId,
        familia: usuarios.nombre,
        celular: familiasEquipo.celular,
        celularVerificado: familiasEquipo.celularVerificado,
      })
      .from(traspasosNinos)
      .innerJoin(jugadores, eq(jugadores.id, traspasosNinos.jugadorId))
      .innerJoin(
        familiasEquipo,
        and(eq(familiasEquipo.jugadorId, jugadores.id), eq(familiasEquipo.estado, 'confirmada')),
      )
      .innerJoin(usuarios, eq(usuarios.id, familiasEquipo.usuarioId))
      .where(
        and(
          eq(traspasosNinos.traspasoId, traspaso.id),
          eq(traspasosNinos.permitido, true),
          eq(jugadores.activo, true),
        ),
      )
      .orderBy(asc(jugadores.nombre), asc(jugadores.id), asc(familiasEquipo.creadaEn));
    const porNino = new Map<string, ReturnType<typeof ninoDe>>();
    for (const f of filas) {
      const nino = porNino.get(f.jugadorId) ?? ninoDe(f);
      nino.familias.push({
        usuarioId: f.usuarioId,
        nombre: f.familia,
        celular: f.celular,
        celularVerificado: f.celularVerificado,
      });
      porNino.set(f.jugadorId, nino);
    }

    return [...porNino.values()];
  }

  private async cuantasFamilias(equipoId: string): Promise<number> {
    const [{ total }] = await this.db.db
      .select({ total: sql<number>`count(distinct ${familiasEquipo.usuarioId})::int` })
      .from(familiasEquipo)
      .where(and(eq(familiasEquipo.equipoId, equipoId), eq(familiasEquipo.estado, 'confirmada')));

    return total;
  }

  private async equiposDe(academiaId: string): Promise<Map<string, string[]>> {
    const filas = await this.db.db
      .select({ personaId: jugadores.personaId, nombre: equipos.nombre })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(eq(equipos.academiaId, academiaId), eq(jugadores.activo, true)))
      .orderBy(asc(equipos.nombre));
    const mapa = new Map<string, string[]>();
    for (const { personaId, nombre } of filas) {
      if (personaId) mapa.set(personaId, [...(mapa.get(personaId) ?? []), nombre]);
    }

    return mapa;
  }

  /** Si el aviso falla el equipo igual quedó pedido: la pregunta también está en la página. */
  private async avisarFamilias(traspaso: FilaTraspaso, academiaId: string): Promise<void> {
    try {
      const [[academia], [equipo], familias] = await Promise.all([
        this.db.db
          .select({ nombre: academias.nombre })
          .from(academias)
          .where(eq(academias.id, academiaId)),
        this.db.db
          .select({ nombre: equipos.nombre })
          .from(equipos)
          .where(eq(equipos.id, traspaso.equipoId)),
        this.db.db
          .selectDistinct({ usuarioId: familiasEquipo.usuarioId })
          .from(familiasEquipo)
          .where(
            and(
              eq(familiasEquipo.equipoId, traspaso.equipoId),
              eq(familiasEquipo.estado, 'confirmada'),
            ),
          ),
      ]);
      const texto = `${academia.nombre} quiere recibir a ${equipo.nombre}. Entra a tu equipo en Yako y dinos si pasamos también lo de tu hijo. Lo tuyo se queda contigo.`;
      const destinos = familias.map((f) => f.usuarioId);
      await this.push.encolar(
        'familia',
        destinos.map((usuarioId) => ({
          quien: { usuarioId },
          referencia: `traspaso:${traspaso.id}:${academiaId}`,
          texto,
        })),
      );
      await this.notificador.avisarUsuarios(destinos, texto);
    } catch (error) {
      this.logger.error(
        `Aviso del traspaso ${traspaso.id}: ${error instanceof Error ? error.message : 'error'}`,
      );
    }
  }

  private async conNombreLibre<T>(nombre: string | undefined, hacer: () => Promise<T>): Promise<T> {
    try {
      return await hacer();
    } catch (error) {
      const e = error as { constraint_name?: string; cause?: { constraint_name?: string } };
      const choca = (e.cause ?? e)?.constraint_name === 'equipos_academia_nombre_key';
      if (!(error instanceof NombreDeEquipoRepetidoError) && !choca) throw error;
      throw new ConflictException({
        message: nombre
          ? `Ya hay un equipo llamado ${nombre}`
          : 'Ya tienes un equipo con ese nombre. Escoge otro',
        codigo: 'nombre_repetido',
      });
    }
  }
}

interface FilaNino {
  jugadorId: string;
  personaId: string | null;
  nombre: string;
  dorsal: number | null;
  posicion: typeof jugadores.$inferSelect.posicion;
  jugadorDestinoId: string | null;
  personaDestinoId: string | null;
}

const ninoDe = (f: FilaNino) => ({
  jugadorId: f.jugadorId,
  personaId: f.personaId,
  nombre: f.nombre,
  dorsal: f.dorsal,
  posicion: f.posicion,
  jugadorDestinoId: f.jugadorDestinoId,
  personaDestinoId: f.personaDestinoId,
  familias: [] as {
    usuarioId: string;
    nombre: string;
    celular: string | null;
    celularVerificado: boolean;
  }[],
});
