import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { SesionActiva } from '../api/sesiones.service';
import { cuandoEscribir } from '../comunidad/avisos-texto';
import { TypedConfigService } from '../config/config.service';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { clavePlantillaActiva } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import { borrarDatosRachaPersona } from './racha-datos';
import {
  academias,
  altasFamilia,
  equipos,
  equiposFamilia,
  eventos,
  familiasEquipo,
  jugadores,
  partidos,
  partidoTitulares,
  personas,
  planesNino,
  referidosFamilia,
  usuarios,
} from '../db/schema';
import type { FormatoPartido } from '../equipos/equipos.service';
import { IdentidadService } from '../identidad/identidad.service';
import { nombreCortoEnEquipo } from '../insignias/nombres';
import { DorsalOcupadoError, JugadoresService } from '../jugadores/jugadores.service';
import type { Posicion } from '../jugadores/posicion';
import { hoyLocal } from '../partidos/fechas';
import { leerParametrosPlanesFamilia } from './parametros-planes';
import { VERSION_TERMINOS_USO } from '../privacidad/reglas-privacidad';
import {
  AccesoFamiliasService,
  exigirSinJuntar,
  nombreVisible,
  type PlanFamilia,
  sinSuNombre,
} from './acceso-familias.service';
import { AvisosFamiliasService } from './avisos-familias.service';
import { generarCodigoEquipo, normalizarCodigoEquipo } from './codigo-equipo';
import type { EditarNinoFamiliaDto, PartidoFamiliaDto, SolicitudFamiliaDto } from './familias.dto';
import { IntentosCodigoService } from './intentos-codigo.service';
import { mismoRival } from './rival';

/** Dos por niño, como en las academias. */
const MAX_FAMILIAS_POR_NINO = 2;
export const MAX_EQUIPOS_POR_PERSONA = 5;
export const MAX_NINOS = 40;
const MAX_PENDIENTES = 5;
const HORA_MS = 3_600_000;
/** La familia ve por este tiempo que le dijeron que no. */
const DIAS_RECHAZADA = 30;
const NINO_RETIRADO = 'Jugador retirado';

export interface EquipoNuevo {
  equipo: string;
  tiempos: number;
  minutos: number;
  nino: string;
  dorsal?: number | null;
  terminos: string;
  celular?: string | null;
  celularVerificado?: boolean;
}

type Fila = typeof familiasEquipo.$inferSelect;

/** Los equipos que arman las familias, sin academia: la lista, el código y quién entra. */
@Injectable()
export class FamiliasService {
  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoFamiliasService,
    private readonly avisos: AvisosFamiliasService,
    private readonly jugadores: JugadoresService,
    private readonly identidad: IdentidadService,
    private readonly config: TypedConfigService,
    private readonly cache: CacheRapidaService,
    private readonly intentos: IntentosCodigoService,
  ) {}

  /** Lo que muestran las páginas: leído desde `/admin/planes` (con respaldo en `.env`). */
  async planes() {
    const params = await leerParametrosPlanesFamilia(this.db.db, this.config);
    return {
      partidosCompletosGratis: params.partidosCompletosGratis,
      jugador: {
        mes: params.jugadorMes,
        anio: params.jugadorAnio,
      },
      equipo: {
        mes: params.equipoMes,
        anio: params.equipoAnio,
      },
    };
  }

  // --- Crear ------------------------------------------------------------

  async crear(sesion: SesionActiva, datos: EquipoNuevo): Promise<{ id: string; nombre: string }> {
    await this.exigirPersona(sesion);
    exigirTerminosVigentes(datos.terminos);

    return this.db.db.transaction((tx) => this.crearEn(tx, sesion.usuarioId, datos));
  }

  /** El equipo, su código y el hijo de quien lo crea nacen juntos. */
  async crearEn(
    tx: EjecutorDb,
    usuarioId: string,
    datos: EquipoNuevo,
  ): Promise<{ id: string; nombre: string }> {
    await tx
      .select({ id: usuarios.id })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .for('update');
    const [{ total }] = await tx
      .select({ total: count() })
      .from(equiposFamilia)
      .innerJoin(equipos, eq(equipos.id, equiposFamilia.equipoId))
      .where(
        and(
          eq(equiposFamilia.duenoId, usuarioId),
          isNull(equiposFamilia.unidoA),
          isNull(equipos.archivadoEn),
        ),
      );
    if (total >= MAX_EQUIPOS_POR_PERSONA) {
      throw new ConflictException(`Puedes tener hasta ${MAX_EQUIPOS_POR_PERSONA} equipos`);
    }

    const [academia] = await tx
      .insert(academias)
      .values({ nombre: datos.equipo, tipo: 'familia' })
      .returning({ id: academias.id });
    const [equipo] = await tx
      .insert(equipos)
      .values({
        academiaId: academia.id,
        nombre: datos.equipo,
        cantidadTiemposDefault: datos.tiempos,
        minutosPorTiempoDefault: datos.minutos,
      })
      .returning({ id: equipos.id, nombre: equipos.nombre });
    await this.conCodigoLibre(datos.equipo, async (codigo) => {
      const [fila] = await tx
        .insert(equiposFamilia)
        .values({ equipoId: equipo.id, duenoId: usuarioId, codigo })
        .onConflictDoNothing({ target: equiposFamilia.codigo })
        .returning({ id: equiposFamilia.equipoId });

      return Boolean(fila);
    });
    const hijo = await this.jugadores.crear(
      equipo.id,
      datos.nino,
      datos.dorsal ?? undefined,
      undefined,
      tx,
    );
    await tx.insert(familiasEquipo).values({
      equipoId: equipo.id,
      usuarioId,
      jugadorId: hijo.id,
      plan: 'equipo',
      estado: 'confirmada',
      celular: datos.celular ?? null,
      celularVerificado: datos.celularVerificado ?? false,
      ninoNombre: datos.nino,
      dorsal: datos.dorsal ?? null,
      mostrarAlEquipo: true,
      versionTerminos: datos.terminos,
      decididaPor: usuarioId,
      decididaEn: new Date(),
    });
    await this.empezarPlan(tx, hijo.personaId, 'equipo', usuarioId);

    return equipo;
  }

  private async conCodigoLibre(
    nombre: string,
    guardar: (codigo: string) => Promise<boolean>,
  ): Promise<void> {
    for (let i = 0; i < 5; i++) if (await guardar(generarCodigoEquipo(nombre))) return;
    throw new ConflictException('No pudimos crear el código. Intenta otra vez.');
  }

  /**
   * Los días gratis son una vez por niño: la segunda familia conserva los que quedan, y
   * el plan que ya tenía. Devuelve el que quedó.
   */
  private async empezarPlan(
    tx: EjecutorDb,
    personaId: string | null | undefined,
    plan: PlanFamilia,
    usuarioId: string,
  ): Promise<PlanFamilia> {
    if (!personaId) return plan;
    const hoy = hoyLocal();
    await tx
      .insert(planesNino)
      .values({
        personaId,
        plan,
        gratisDesde: hoy,
        gratisHasta: hoy,
        actualizadoPor: usuarioId,
      })
      .onConflictDoNothing();
    const [fila] = await tx
      .select({ plan: planesNino.plan })
      .from(planesNino)
      .where(eq(planesNino.personaId, personaId));

    return fila?.plan === 'equipo' ? 'equipo' : 'jugador';
  }

  // --- Mis equipos ------------------------------------------------------

  async misEquipos(sesion: SesionActiva) {
    if (sesion.invitadoId) return { equipos: [], solicitudes: [] };
    const { usuarioId } = sesion;
    const [suyos, filas] = await Promise.all([
      this.db.db
        .select({ id: equiposFamilia.equipoId })
        .from(equiposFamilia)
        .where(eq(equiposFamilia.duenoId, usuarioId)),
      this.db.db
        .select({
          id: familiasEquipo.id,
          equipoId: familiasEquipo.equipoId,
          estado: familiasEquipo.estado,
          nino: familiasEquipo.ninoNombre,
          creadaEn: familiasEquipo.creadaEn,
          decididaEn: familiasEquipo.decididaEn,
          equipo: equipos.nombre,
          dueno: usuarios.nombre,
        })
        .from(familiasEquipo)
        .innerJoin(equipos, eq(equipos.id, familiasEquipo.equipoId))
        .innerJoin(equiposFamilia, eq(equiposFamilia.equipoId, equipos.id))
        .innerJoin(usuarios, eq(usuarios.id, equiposFamilia.duenoId))
        .where(
          and(
            eq(familiasEquipo.usuarioId, usuarioId),
            or(
              inArray(familiasEquipo.estado, ['pendiente', 'confirmada']),
              and(
                eq(familiasEquipo.estado, 'rechazada'),
                gt(familiasEquipo.decididaEn, new Date(Date.now() - DIAS_RECHAZADA * 24 * HORA_MS)),
              ),
            ),
          ),
        )
        .orderBy(asc(familiasEquipo.creadaEn)),
    ]);
    const ids = new Set([
      ...suyos.map((e) => e.id),
      ...filas.filter((f) => f.estado === 'confirmada').map((f) => f.equipoId),
    ]);
    const lista = await Promise.all([...ids].map((id) => this.resumenDe(usuarioId, id)));

    return {
      equipos: lista
        .flatMap((e) => (e ? [e] : []))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      solicitudes: filas
        .filter((f) => f.estado !== 'confirmada')
        .map((f) => ({
          id: f.id,
          equipo: f.equipo,
          dueno: f.dueno,
          nino: f.nino,
          estado: f.estado as 'pendiente' | 'rechazada',
          creadaEn: f.creadaEn.toISOString(),
        })),
    };
  }

  private async resumenDe(usuarioId: string, equipoId: string) {
    const permiso = await this.acceso.permisoDe(usuarioId, equipoId);
    if (!permiso) return null;
    const [lista, porConfirmar, nuevo, sigueEn] = await Promise.all([
      this.jugadores.listar(equipoId),
      permiso.dueno && !permiso.unidoA ? this.cuantasPorConfirmar(equipoId) : 0,
      permiso.unidoA
        ? this.db.db
            .select({ nombre: equipos.nombre })
            .from(equipos)
            .where(eq(equipos.id, permiso.unidoA))
        : [],
      this.acceso.sigueEn(usuarioId, permiso),
    ]);

    return {
      id: equipoId,
      nombre: permiso.nombre,
      soyDueno: permiso.dueno,
      plan: permiso.plan,
      hijos: lista
        .filter((j) => permiso.hijos.has(j.id))
        .map((j) => ({ id: j.id, nombre: j.nombre, dorsal: j.dorsal })),
      porConfirmar,
      /** Se juntó con este: allá se sigue anotando. */
      unidoA: permiso.unidoA ? { id: permiso.unidoA, nombre: nuevo[0]?.nombre ?? '' } : null,
      /** Donde ya la confirmaron. Vacío: mientras tanto sigue mirando este. */
      sigueEn,
    };
  }

  private async cuantasPorConfirmar(equipoId: string): Promise<number> {
    const [{ total }] = await this.db.db
      .select({ total: count() })
      .from(familiasEquipo)
      .where(and(eq(familiasEquipo.equipoId, equipoId), eq(familiasEquipo.estado, 'pendiente')));

    return total;
  }

  /** La pantalla del equipo. Con plan Jugador solo trae a su hijo y cuántos son. */
  async equipo(sesion: SesionActiva, equipoId: string) {
    const permiso = await this.acceso.exigir(sesion, equipoId);
    const [[formato], lista, familias, ocultos, porConfirmar, porJuntar, planes, sigueEn] =
      await Promise.all([
        this.db.db
          .select({
            tiempos: equipos.cantidadTiemposDefault,
            minutos: equipos.minutosPorTiempoDefault,
          })
          .from(equipos)
          .where(eq(equipos.id, equipoId)),
        this.jugadores.listar(equipoId),
        this.familiasDe(equipoId),
        this.acceso.sinNombre(equipoId),
        permiso.dueno ? this.cuantasPorConfirmar(equipoId) : 0,
        permiso.dueno ? this.porJuntar(equipoId) : [],
        this.planesDe([...permiso.hijos]),
        this.acceso.sigueEn(sesion.usuarioId, permiso),
      ]);
    const verTodo = permiso.dueno || permiso.plan === 'equipo';

    return {
      id: equipoId,
      nombre: permiso.nombre,
      formato,
      soyDueno: permiso.dueno,
      plan: permiso.plan,
      unidoA: permiso.unidoA,
      sigueEn,
      ninosEnTotal: lista.length,
      familiasEnYako: new Set(familias.map((f) => f.usuarioId)).size,
      ninos: lista
        .filter((j) => verTodo || permiso.hijos.has(j.id))
        .map((j) => {
          const suyas = familias.filter((f) => f.jugadorId === j.id);
          const mia = suyas.find((f) => f.usuarioId === sesion.usuarioId);

          return {
            id: j.id,
            personaId: permiso.hijos.has(j.id) ? j.personaId : null,
            nombre: nombreVisible(permiso, ocultos, j),
            dorsal: j.dorsal,
            posicion: j.posicion,
            esMio: permiso.hijos.has(j.id),
            /** Quienes lo acompañan, con su nombre de pila. Vacío: falta su familia. */
            familias: suyas
              .filter((f) => f.usuarioId !== sesion.usuarioId)
              .map((f) => ({ id: f.id, nombre: nombreDePila(f.nombre) })),
            mostrarAlEquipo: mia?.mostrarAlEquipo ?? null,
            /** Solo de sus hijos: cada niño tiene el suyo. */
            plan: planes.get(j.id)?.plan ?? null,
            gratisHasta: planes.get(j.id)?.hasta ?? null,
          };
        }),
      porConfirmar,
      porJuntar,
    };
  }

  private familiasDe(equipoId: string) {
    return this.db.db
      .select({
        id: familiasEquipo.id,
        jugadorId: familiasEquipo.jugadorId,
        usuarioId: familiasEquipo.usuarioId,
        mostrarAlEquipo: familiasEquipo.mostrarAlEquipo,
        nombre: usuarios.nombre,
      })
      .from(familiasEquipo)
      .innerJoin(usuarios, eq(usuarios.id, familiasEquipo.usuarioId))
      .where(and(eq(familiasEquipo.equipoId, equipoId), eq(familiasEquipo.estado, 'confirmada')))
      .orderBy(asc(familiasEquipo.creadaEn));
  }

  private async planesDe(
    ids: readonly string[],
  ): Promise<Map<string, { plan: PlanFamilia; hasta: string }>> {
    if (ids.length === 0) return new Map();
    const filas = await this.db.db
      .select({ id: jugadores.id, plan: planesNino.plan, hasta: planesNino.gratisHasta })
      .from(jugadores)
      .innerJoin(planesNino, eq(planesNino.personaId, jugadores.personaId))
      .where(inArray(jugadores.id, [...ids]));

    return new Map(
      filas.map((f) => [
        f.id,
        { plan: f.plan === 'equipo' ? 'equipo' : 'jugador', hasta: f.hasta },
      ]),
    );
  }

  /** Los que otra familia creó por aparte y ofreció juntar con este. */
  private async porJuntar(equipoId: string) {
    return this.db.db
      .select({ solicitudId: familiasEquipo.id, equipo: equipos.nombre, familia: usuarios.nombre })
      .from(familiasEquipo)
      .innerJoin(equipos, eq(equipos.id, familiasEquipo.traeEquipoId))
      .innerJoin(usuarios, eq(usuarios.id, familiasEquipo.usuarioId))
      .where(and(eq(familiasEquipo.equipoId, equipoId), eq(familiasEquipo.estado, 'confirmada')));
  }

  async editarEquipo(
    sesion: SesionActiva,
    equipoId: string,
    { equipo, tiempos, minutos }: { equipo: string; tiempos: number; minutos: number },
  ): Promise<void> {
    const { academiaId } = await this.acceso.exigir(sesion, equipoId, {
      dueno: true,
      escritura: true,
    });
    await this.db.db.transaction(async (tx) => {
      await tx.update(academias).set({ nombre: equipo }).where(eq(academias.id, academiaId));
      await tx
        .update(equipos)
        .set({
          nombre: equipo,
          cantidadTiemposDefault: tiempos,
          minutosPorTiempoDefault: minutos,
        })
        .where(eq(equipos.id, equipoId));
    });
  }

  // --- La lista ---------------------------------------------------------

  async agregarNino(
    sesion: SesionActiva,
    equipoId: string,
    { nombre, dorsal }: { nombre: string; dorsal?: number | null },
  ): Promise<{ id: string }> {
    await this.acceso.exigir(sesion, equipoId, { dueno: true, escritura: true });
    const { id } = await this.db.db.transaction(async (tx) => {
      await this.exigirCupo(tx, equipoId);

      return this.crearNino(tx, equipoId, nombre, dorsal ?? null);
    });
    await this.cache.invalidar(clavePlantillaActiva(equipoId));

    return { id };
  }

  private async exigirCupo(tx: EjecutorDb, equipoId: string): Promise<void> {
    // Los que tocan la lista pasan de a uno.
    await tx
      .select({ id: equiposFamilia.equipoId })
      .from(equiposFamilia)
      .where(eq(equiposFamilia.equipoId, equipoId))
      .for('update');
    const [{ total }] = await tx
      .select({ total: count() })
      .from(jugadores)
      .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.activo, true)));
    if (total >= MAX_NINOS) throw new ConflictException(`Un equipo tiene hasta ${MAX_NINOS} niños`);
  }

  private async crearNino(tx: EjecutorDb, equipoId: string, nombre: string, dorsal: number | null) {
    try {
      return await this.jugadores.crear(equipoId, nombre, dorsal ?? undefined, undefined, tx);
    } catch (error) {
      if (error instanceof DorsalOcupadoError) throw dorsalOcupado(error.dorsal);
      throw error;
    }
  }

  /** El dueño arregla los que no tienen familia; con familia, el nombre es de ella. */
  async editarNino(
    sesion: SesionActiva,
    equipoId: string,
    jugadorId: string,
    cambios: EditarNinoFamiliaDto,
  ): Promise<void> {
    const permiso = await this.acceso.exigir(sesion, equipoId, { escritura: true });
    const esSuyo = permiso.hijos.has(jugadorId);
    if (!esSuyo && !permiso.dueno) throw new NotFoundException('Niño no encontrado');
    if (!esSuyo && cambios.mostrarAlEquipo !== undefined) {
      throw new ForbiddenException('Eso lo decide su familia');
    }
    await this.db.db.transaction(async (tx) => {
      await this.bloquear(tx, equipoId);
      const nino = await this.ninoDe(tx, equipoId, jugadorId);
      if (!esSuyo && cambios.nombre && cambios.nombre !== nino.nombre) {
        const [familia] = await tx
          .select({ id: familiasEquipo.id })
          .from(familiasEquipo)
          .where(
            and(eq(familiasEquipo.jugadorId, jugadorId), eq(familiasEquipo.estado, 'confirmada')),
          )
          .limit(1);
        if (familia) throw new ForbiddenException('Su nombre lo cambia su familia');
      }
      await this.guardarNino(tx, equipoId, nino, cambios);
      if (cambios.mostrarAlEquipo !== undefined) {
        await tx
          .update(familiasEquipo)
          .set({ mostrarAlEquipo: cambios.mostrarAlEquipo })
          .where(
            and(
              eq(familiasEquipo.jugadorId, jugadorId),
              eq(familiasEquipo.usuarioId, sesion.usuarioId),
              eq(familiasEquipo.estado, 'confirmada'),
            ),
          );
      }
    });
    await this.cache.invalidar(clavePlantillaActiva(equipoId));
  }

  private async bloquear(tx: EjecutorDb, equipoId: string): Promise<void> {
    await tx
      .select({ id: equiposFamilia.equipoId })
      .from(equiposFamilia)
      .where(eq(equiposFamilia.equipoId, equipoId))
      .for('update');
  }

  private async ninoDe(tx: EjecutorDb, equipoId: string, jugadorId: string) {
    const [nino] = await tx
      .select({
        id: jugadores.id,
        nombre: jugadores.nombre,
        dorsal: jugadores.dorsal,
        personaId: jugadores.personaId,
      })
      .from(jugadores)
      .where(
        and(
          eq(jugadores.id, jugadorId),
          eq(jugadores.equipoId, equipoId),
          eq(jugadores.activo, true),
        ),
      );
    if (!nino) throw new NotFoundException('Ese niño ya no está en el equipo');

    return nino;
  }

  private async guardarNino(
    tx: EjecutorDb,
    equipoId: string,
    nino: { id: string; dorsal: number | null; personaId: string | null },
    {
      nombre,
      dorsal,
      posicion,
    }: { nombre?: string; dorsal?: number | null; posicion?: Posicion | null },
  ): Promise<void> {
    if (typeof dorsal === 'number' && dorsal !== nino.dorsal) {
      const [otro] = await tx
        .select({ id: jugadores.id })
        .from(jugadores)
        .where(
          and(
            eq(jugadores.equipoId, equipoId),
            eq(jugadores.activo, true),
            eq(jugadores.dorsal, dorsal),
            ne(jugadores.id, nino.id),
          ),
        );
      if (otro) throw dorsalOcupado(dorsal);
    }
    const cambios = {
      ...(nombre ? { nombre } : {}),
      ...(dorsal !== undefined ? { dorsal } : {}),
      ...(posicion !== undefined ? { posicion } : {}),
    };
    if (Object.keys(cambios).length === 0) return;
    await tx.update(jugadores).set(cambios).where(eq(jugadores.id, nino.id));
    if (nombre && nino.personaId) {
      await tx.update(personas).set({ nombre }).where(eq(personas.id, nino.personaId));
    }
  }

  /**
   * Su familia lo saca: del niño no queda ni el nombre. Sus goles siguen en el marcador
   * como «Gol del equipo» y lo demás suyo se quita. El dueño saca a los que no tienen
   * familia, y lo que ya jugaron se conserva.
   */
  async sacarNino(sesion: SesionActiva, equipoId: string, jugadorId: string): Promise<void> {
    const permiso = await this.acceso.exigir(sesion, equipoId);
    const esSuyo = permiso.hijos.has(jugadorId);
    if (!esSuyo && !permiso.dueno) throw new NotFoundException('Niño no encontrado');
    if (!esSuyo) exigirSinJuntar(permiso);
    const tocados = [equipoId];
    await this.db.db.transaction(async (tx) => {
      await this.bloquear(tx, equipoId);
      const nino = await this.ninoDe(tx, equipoId, jugadorId);
      if (!esSuyo) {
        const [familia] = await tx
          .select({ id: familiasEquipo.id })
          .from(familiasEquipo)
          .where(vigentesDe(jugadorId))
          .limit(1);
        if (familia) {
          throw new ConflictException('Ese niño ya tiene familia en Yako. Quítala primero.');
        }
        await tx.update(jugadores).set({ activo: false }).where(eq(jugadores.id, jugadorId));
        return;
      }
      await this.borrarRastro(tx, { ...nino, equipoId }, sesion.usuarioId);
      for (const copia of await this.enEquiposJuntados(tx, equipoId, jugadorId, sesion.usuarioId)) {
        await this.borrarRastro(tx, copia, sesion.usuarioId);
        tocados.push(copia.equipoId);
      }
    });
    for (const id of tocados) await this.cache.invalidar(clavePlantillaActiva(id));
  }

  /**
   * El mismo niño en los equipos que se juntaron con este, si ninguna otra familia lo
   * tiene. Sigue toda la cadena: el otro pudo juntarse antes, o después, con un tercero.
   */
  private async enEquiposJuntados(
    tx: EjecutorDb,
    equipoId: string,
    jugadorId: string,
    usuarioId: string,
  ) {
    const elMismo = new Set([jugadorId]);
    const vistos = new Set<string>();
    for (let faltan = [equipoId]; faltan.length > 0;) {
      const filas = await tx
        .select({
          de: equiposFamilia.equipoId,
          a: equiposFamilia.unidoA,
          ninos: equiposFamilia.ninosUnidos,
        })
        .from(equiposFamilia)
        .where(
          or(inArray(equiposFamilia.unidoA, faltan), inArray(equiposFamilia.equipoId, faltan)),
        );
      for (const id of faltan) vistos.add(id);
      for (const { ninos } of filas) {
        for (const [suyo, nuestro] of Object.entries(ninos ?? {})) {
          if (elMismo.has(suyo) || elMismo.has(nuestro)) elMismo.add(suyo).add(nuestro);
        }
      }
      faltan = [...new Set(filas.flatMap((f) => [f.de, f.a ?? f.de]))].filter(
        (id) => !vistos.has(id),
      );
    }
    elMismo.delete(jugadorId);
    const ids = [...elMismo];
    if (ids.length === 0) return [];
    const [copias, familias] = await Promise.all([
      tx
        .select({
          id: jugadores.id,
          nombre: jugadores.nombre,
          personaId: jugadores.personaId,
          equipoId: jugadores.equipoId,
        })
        .from(jugadores)
        .where(inArray(jugadores.id, ids)),
      tx
        .select({ jugadorId: familiasEquipo.jugadorId, usuarioId: familiasEquipo.usuarioId })
        .from(familiasEquipo)
        .where(
          and(inArray(familiasEquipo.jugadorId, ids), eq(familiasEquipo.estado, 'confirmada')),
        ),
    ]);

    return copias.filter((c) => {
      const suyas = familias.filter((f) => f.jugadorId === c.id);

      return suyas.length === 0 || suyas.some((f) => f.usuarioId === usuarioId);
    });
  }

  private async borrarRastro(
    tx: EjecutorDb,
    nino: { id: string; nombre: string; personaId: string | null; equipoId: string },
    usuarioId: string,
  ): Promise<void> {
    // Los que cuentan y los que otra persona repitió: ninguno lo nombra.
    await tx
      .update(eventos)
      .set({ jugadorId: null })
      .where(
        and(
          eq(eventos.jugadorId, nino.id),
          eq(eventos.equipoOrigen, 'propio'),
          inArray(eventos.tipo, ['gol', 'gol_penal', 'gol_tiro_libre', 'autogol']),
        ),
      );
    await tx
      .update(eventos)
      .set({ eliminadoEn: new Date(), eliminadoPor: usuarioId })
      .where(and(eq(eventos.jugadorId, nino.id), isNull(eventos.eliminadoEn)));
    await tx.delete(partidoTitulares).where(eq(partidoTitulares.jugadorId, nino.id));
    await tx
      .update(jugadores)
      .set({ nombre: NINO_RETIRADO, dorsal: null, posicion: null, activo: false })
      .where(eq(jugadores.id, nino.id));
    if (nino.personaId) {
      await tx
        .update(personas)
        .set({ nombre: NINO_RETIRADO })
        .where(eq(personas.id, nino.personaId));
      await borrarDatosRachaPersona(tx, nino.personaId);
    }
    await tx
      .update(familiasEquipo)
      .set({
        estado: 'retirada',
        avisarDesde: null,
        decididaPor: usuarioId,
        decididaEn: new Date(),
      })
      .where(vigentesDe(nino.id));
    // También en lo rechazado o cancelado, y en lo que pidió antes de que estuviera en la lista.
    await tx
      .update(familiasEquipo)
      .set({ ninoNombre: NINO_RETIRADO, dorsal: null, posicion: null })
      .where(
        or(
          eq(familiasEquipo.jugadorId, nino.id),
          and(
            eq(familiasEquipo.equipoId, nino.equipoId),
            isNull(familiasEquipo.jugadorId),
            sql`lower(${familiasEquipo.ninoNombre}) = lower(${nino.nombre})`,
          ),
        ),
      );
  }

  // --- El código --------------------------------------------------------

  async codigo(sesion: SesionActiva, equipoId: string) {
    const permiso = await this.acceso.exigir(sesion, equipoId, { escritura: true });
    const [fila] = await this.db.db
      .select({ codigo: equiposFamilia.codigo, activo: equiposFamilia.codigoActivo })
      .from(equiposFamilia)
      .where(eq(equiposFamilia.equipoId, equipoId));

    // Apagado, solo lo ve quien lo puede prender.
    return {
      codigo: fila.activo || permiso.dueno ? fila.codigo : null,
      activo: fila.activo,
      equipo: permiso.nombre,
      soyDueno: permiso.dueno,
    };
  }

  /** El anterior deja de servir. Quienes ya entraron o pidieron entrar siguen igual. */
  async cambiarCodigo(sesion: SesionActiva, equipoId: string) {
    const { nombre } = await this.acceso.exigir(sesion, equipoId, { dueno: true, escritura: true });
    await this.conCodigoLibre(nombre, async (codigo) => {
      const [ocupado] = await this.db.db
        .select({ id: equiposFamilia.equipoId })
        .from(equiposFamilia)
        .where(eq(equiposFamilia.codigo, codigo));
      if (ocupado) return false;
      await this.db.db
        .update(equiposFamilia)
        .set({ codigo, codigoActivo: true })
        .where(eq(equiposFamilia.equipoId, equipoId));

      return true;
    });

    return this.codigo(sesion, equipoId);
  }

  async activarCodigo(sesion: SesionActiva, equipoId: string, activo: boolean) {
    await this.acceso.exigir(sesion, equipoId, { dueno: true, escritura: true });
    await this.db.db
      .update(equiposFamilia)
      .set({ codigoActivo: activo })
      .where(eq(equiposFamilia.equipoId, equipoId));

    return this.codigo(sesion, equipoId);
  }

  /** Quien prueba códigos que no existen termina esperando, tenga cuenta o no. */
  private async equipoDelCodigo(
    texto: string,
    usuarioId: string | null,
    ejecutor: EjecutorDb = this.db.db,
  ) {
    const codigo = normalizarCodigoEquipo(texto);
    if (!codigo) throw codigoMalo();
    const equipo = await this.intentos.contando(codigo, usuarioId, () =>
      this.conEseCodigo(codigo, ejecutor),
    );
    if (!equipo) throw codigoMalo();

    return equipo;
  }

  private async conEseCodigo(codigo: string, ejecutor: EjecutorDb) {
    const [fila] = await ejecutor
      .select({
        id: equipos.id,
        nombre: equipos.nombre,
        codigo: equiposFamilia.codigo,
        duenoId: equiposFamilia.duenoId,
        dueno: usuarios.nombre,
      })
      .from(equiposFamilia)
      .innerJoin(equipos, eq(equipos.id, equiposFamilia.equipoId))
      .innerJoin(usuarios, eq(usuarios.id, equiposFamilia.duenoId))
      .where(
        and(
          eq(equiposFamilia.codigo, codigo),
          eq(equiposFamilia.codigoActivo, true),
          isNull(equiposFamilia.unidoA),
          isNull(equipos.archivadoEn),
        ),
      );

    return fila ?? null;
  }

  /** Antes de tener cuenta: solo de qué equipo es y quién invita. Ningún niño. */
  async invitacion(texto: string) {
    const equipo = await this.equipoDelCodigo(texto, null);

    return {
      codigo: equipo.codigo,
      equipo: equipo.nombre,
      invita: equipo.dueno,
      planes: await this.planes(),
    };
  }

  /**
   * «¿Cuál es tu hijo?». Con cuenta y con el código, porque trae nombres de niños: el
   * de pila y la inicial, y sin los que ya tienen a sus dos acudientes.
   */
  async paraElegir(sesion: SesionActiva, texto: string) {
    await this.exigirPersona(sesion);
    const { usuarioId } = sesion;
    const equipo = await this.equipoDelCodigo(texto, usuarioId);
    const [lista, vigentes, ocultos, otros] = await Promise.all([
      this.jugadores.listar(equipo.id),
      this.db.db
        .select({
          jugadorId: familiasEquipo.jugadorId,
          usuarioId: familiasEquipo.usuarioId,
          estado: familiasEquipo.estado,
        })
        .from(familiasEquipo)
        .where(
          and(
            eq(familiasEquipo.equipoId, equipo.id),
            inArray(familiasEquipo.estado, ['pendiente', 'confirmada']),
          ),
        ),
      this.acceso.sinNombre(equipo.id),
      this.db.db
        .select({ id: equipos.id, nombre: equipos.nombre })
        .from(equiposFamilia)
        .innerJoin(equipos, eq(equipos.id, equiposFamilia.equipoId))
        .where(
          and(
            eq(equiposFamilia.duenoId, usuarioId),
            isNull(equiposFamilia.unidoA),
            isNull(equipos.archivadoEn),
            ne(equipos.id, equipo.id),
          ),
        ),
    ]);
    const mias = vigentes.filter((v) => v.usuarioId === usuarioId);
    const conMio = new Set(mias.map((v) => v.jugadorId));
    const conPlan = await this.planesDe(lista.map((j) => j.id));

    return {
      codigo: equipo.codigo,
      equipo: { id: equipo.id, nombre: equipo.nombre },
      invita: equipo.dueno,
      planes: await this.planes(),
      /** Ya entró o ya pidió entrar con otro hijo. */
      yaEstoy: mias.some((v) => v.estado === 'confirmada') || equipo.duenoId === usuarioId,
      ninos: lista
        .filter(
          (j) =>
            !conMio.has(j.id) &&
            vigentes.filter((v) => v.jugadorId === j.id && v.estado === 'confirmada').length <
              MAX_FAMILIAS_POR_NINO &&
            // Sin nombre ni número no hay cómo reconocerlo.
            !(ocultos.has(j.id) && j.dorsal === null),
        )
        .map((j) => ({
          id: j.id,
          nombre: ocultos.has(j.id) ? sinSuNombre(j.dorsal) : nombreCortoEnEquipo(j.nombre),
          dorsal: j.dorsal,
          /** El que ya le puso otra familia: cubre a sus dos acudientes. */
          plan: conPlan.get(j.id)?.plan ?? null,
        })),
      misOtrosEquipos: otros,
    };
  }

  // --- Entrar -----------------------------------------------------------

  /** Queda esperando a que el dueño diga que sí es la familia de ese niño. */
  async solicitar(
    sesion: SesionActiva,
    datos: SolicitudFamiliaDto,
    ahora = new Date(),
  ): Promise<{ id: string; estado: 'pendiente' | 'confirmada'; equipoId: string }> {
    await this.exigirPersona(sesion);
    exigirTerminosVigentes(datos.terminos);
    const { usuarioId } = sesion;
    const suyo = await this.celularDe(usuarioId);
    // El de su WhatsApp vale más que el que escriba.
    const celular =
      datos.celular && !suyo?.verificado ? { numero: datos.celular, verificado: false } : suyo;
    const res = await this.db.db.transaction(async (tx) => {
      const equipo = await this.equipoDelCodigo(datos.codigo, usuarioId, tx);
      await this.bloquear(tx, equipo.id);
      const mias = await tx
        .select()
        .from(familiasEquipo)
        .where(
          and(
            eq(familiasEquipo.usuarioId, usuarioId),
            inArray(familiasEquipo.estado, ['pendiente', 'confirmada']),
          ),
        );
      if (mias.filter((m) => m.estado === 'pendiente').length >= MAX_PENDIENTES) {
        throw new ConflictException('Tienes varias solicitudes esperando. Cancela alguna primero.');
      }
      const aqui = mias.filter((m) => m.equipoId === equipo.id);
      if (
        aqui.some((m) =>
          datos.jugadorId
            ? m.jugadorId === datos.jugadorId
            : !m.jugadorId && m.ninoNombre === datos.nino,
        )
      ) {
        throw new ConflictException('Ya pediste entrar con ese niño');
      }
      if (datos.jugadorId) {
        await this.ninoDe(tx, equipo.id, datos.jugadorId);
        await this.exigirLugar(tx, datos.jugadorId);
      }
      const [fila] = await tx
        .insert(familiasEquipo)
        .values({
          equipoId: equipo.id,
          usuarioId,
          jugadorId: datos.jugadorId ?? null,
          plan: datos.plan,
          celular: celular?.numero ?? null,
          celularVerificado: celular?.verificado ?? false,
          ninoNombre: datos.nino,
          dorsal: datos.dorsal ?? null,
          posicion: datos.posicion ?? null,
          mostrarAlEquipo: datos.mostrarAlEquipo,
          versionTerminos: datos.terminos,
          traeEquipoId: datos.traeEquipoId
            ? await this.exigirOtroMio(tx, usuarioId, datos.traeEquipoId, equipo.id)
            : null,
          creadaEn: ahora,
        })
        .returning();
      // El dueño que suma a otro hijo no se confirma a sí mismo aparte.
      if (equipo.duenoId === usuarioId) {
        await this.confirmarEn(tx, fila, usuarioId, ahora);
        return { id: fila.id, estado: 'confirmada' as const, equipoId: equipo.id };
      }
      await tx
        .update(familiasEquipo)
        .set({ avisarDesde: cuandoEscribir(ahora) })
        .where(eq(familiasEquipo.id, fila.id));

      return { id: fila.id, estado: 'pendiente' as const, equipoId: equipo.id };
    });
    await this.cache.invalidar(clavePlantillaActiva(res.equipoId));
    if (res.estado === 'pendiente') this.avisos.enviarYa();

    return res;
  }

  private async exigirOtroMio(
    tx: EjecutorDb,
    usuarioId: string,
    traeId: string,
    equipoId: string,
  ): Promise<string> {
    const [suyo] = await tx
      .select({ id: equiposFamilia.equipoId })
      .from(equiposFamilia)
      .where(
        and(
          eq(equiposFamilia.equipoId, traeId),
          eq(equiposFamilia.duenoId, usuarioId),
          isNull(equiposFamilia.unidoA),
        ),
      );
    if (!suyo || traeId === equipoId) {
      throw new BadRequestException('Solo puedes juntar un equipo que tú creaste');
    }

    return traeId;
  }

  private async exigirLugar(tx: EjecutorDb, jugadorId: string): Promise<void> {
    const [{ total }] = await tx
      .select({ total: count() })
      .from(familiasEquipo)
      .where(and(eq(familiasEquipo.jugadorId, jugadorId), eq(familiasEquipo.estado, 'confirmada')));
    if (total >= MAX_FAMILIAS_POR_NINO) {
      throw new ConflictException('Ese niño ya tiene a sus dos acudientes en Yako');
    }
  }

  /** Cancela la que espera, o sale del equipo. Lo que anotó se queda. */
  async cancelar(sesion: SesionActiva, solicitudId: string): Promise<void> {
    if (sesion.invitadoId) throw new NotFoundException('Esa solicitud ya no está');
    const [fila] = await this.db.db
      .update(familiasEquipo)
      .set({
        estado: sql`case ${familiasEquipo.estado} when 'pendiente' then 'cancelada' else 'retirada' end`,
        avisarDesde: null,
        decididaPor: sesion.usuarioId,
        decididaEn: new Date(),
      })
      .where(
        and(
          eq(familiasEquipo.id, solicitudId),
          eq(familiasEquipo.usuarioId, sesion.usuarioId),
          inArray(familiasEquipo.estado, ['pendiente', 'confirmada']),
        ),
      )
      .returning({ id: familiasEquipo.id });
    if (!fila) throw new NotFoundException('Esa solicitud ya no está');
  }

  async salir(sesion: SesionActiva, equipoId: string, jugadorId: string): Promise<void> {
    const [fila] = await this.db.db
      .select({ id: familiasEquipo.id })
      .from(familiasEquipo)
      .where(
        and(
          eq(familiasEquipo.equipoId, equipoId),
          eq(familiasEquipo.jugadorId, jugadorId),
          eq(familiasEquipo.usuarioId, sesion.usuarioId),
          eq(familiasEquipo.estado, 'confirmada'),
        ),
      );
    if (!fila) throw new NotFoundException('Ese niño ya no está contigo en el equipo');
    await this.cancelar(sesion, fila.id);
  }

  // --- El dueño confirma ------------------------------------------------

  async porConfirmar(sesion: SesionActiva, equipoId: string) {
    const { unidoA } = await this.acceso.exigir(sesion, equipoId, { dueno: true });
    if (unidoA) return [];
    const ocultos = await this.acceso.sinNombre(equipoId);
    const filas = await this.db.db
      .select({
        id: familiasEquipo.id,
        nombre: usuarios.nombre,
        celular: familiasEquipo.celular,
        celularVerificado: familiasEquipo.celularVerificado,
        mostrar: familiasEquipo.mostrarAlEquipo,
        nino: familiasEquipo.ninoNombre,
        dorsal: familiasEquipo.dorsal,
        plan: familiasEquipo.plan,
        creadaEn: familiasEquipo.creadaEn,
        jugadorId: jugadores.id,
        jugador: jugadores.nombre,
        jugadorDorsal: jugadores.dorsal,
        trae: equipos.nombre,
      })
      .from(familiasEquipo)
      .innerJoin(usuarios, eq(usuarios.id, familiasEquipo.usuarioId))
      .leftJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
      .leftJoin(equipos, eq(equipos.id, familiasEquipo.traeEquipoId))
      .where(and(eq(familiasEquipo.equipoId, equipoId), eq(familiasEquipo.estado, 'pendiente')))
      .orderBy(asc(familiasEquipo.creadaEn));

    return filas.map((f) => ({
      id: f.id,
      nombre: f.nombre,
      celularTermina: f.celular?.slice(-4) ?? null,
      /** Si no, lo escribió a mano: el dueño no debe confirmar solo por eso. */
      celularVerificado: f.celularVerificado,
      /** Vacío: está en la lista y su familia no deja mostrar el nombre. */
      nino: f.jugadorId && !f.mostrar ? null : f.nino,
      dorsal: f.dorsal,
      plan: f.plan,
      creadaEn: f.creadaEn.toISOString(),
      /** El de la lista que dijo que es. Vacío: no lo encontró y se agrega al confirmar. */
      esEl: f.jugadorId
        ? {
            id: f.jugadorId,
            nombre: ocultos.has(f.jugadorId) ? sinSuNombre(f.jugadorDorsal) : (f.jugador ?? ''),
            dorsal: f.jugadorDorsal,
          }
        : null,
      trae: f.trae,
    }));
  }

  async decidir(
    sesion: SesionActiva,
    equipoId: string,
    solicitudId: string,
    esSuFamilia: boolean,
    ahora = new Date(),
  ): Promise<void> {
    await this.acceso.exigir(sesion, equipoId, { dueno: true, escritura: true });
    await this.db.db.transaction(async (tx) => {
      await this.bloquear(tx, equipoId);
      const [fila] = await tx
        .select()
        .from(familiasEquipo)
        .where(
          and(
            eq(familiasEquipo.id, solicitudId),
            eq(familiasEquipo.equipoId, equipoId),
            eq(familiasEquipo.estado, 'pendiente'),
          ),
        )
        .for('update');
      if (!fila) throw new NotFoundException('Esa solicitud ya no está');
      if (esSuFamilia) await this.confirmarEn(tx, fila, sesion.usuarioId, ahora);
      else {
        await tx
          .update(familiasEquipo)
          .set({ estado: 'rechazada', decididaPor: sesion.usuarioId, decididaEn: ahora })
          .where(eq(familiasEquipo.id, fila.id));
      }
      await tx
        .update(familiasEquipo)
        .set({ avisarDesde: cuandoEscribir(ahora), avisoVistoEn: null })
        .where(eq(familiasEquipo.id, fila.id));
    });
    await this.cache.invalidar(clavePlantillaActiva(equipoId));
    this.avisos.enviarYa();
  }

  private async confirmarEn(
    tx: EjecutorDb,
    fila: Fila,
    usuarioId: string,
    ahora: Date,
  ): Promise<void> {
    let { jugadorId } = fila;
    const datos = { nombre: fila.ninoNombre, posicion: fila.posicion ?? undefined };
    const libre = await this.dorsalLibre(tx, fila.equipoId, fila.dorsal, jugadorId);
    if (jugadorId) {
      const nino = await this.ninoDe(tx, fila.equipoId, jugadorId);
      const [{ total }] = await tx
        .select({ total: count() })
        .from(familiasEquipo)
        .where(
          and(eq(familiasEquipo.jugadorId, jugadorId), eq(familiasEquipo.estado, 'confirmada')),
        );
      await this.exigirLugar(tx, jugadorId);
      // El segundo acudiente no le cambia los datos que ya puso el primero.
      if (total === 0) {
        await this.guardarNino(tx, fila.equipoId, nino, {
          ...datos,
          ...(libre === null ? {} : { dorsal: libre }),
        });
      }
    } else {
      await this.exigirCupo(tx, fila.equipoId);
      const nuevo = await this.crearNino(tx, fila.equipoId, fila.ninoNombre, libre);
      jugadorId = nuevo.id;
      if (fila.posicion) {
        await tx
          .update(jugadores)
          .set({ posicion: fila.posicion })
          .where(eq(jugadores.id, nuevo.id));
      }
    }
    const { personaId } = await this.ninoDe(tx, fila.equipoId, jugadorId);
    const plan = await this.empezarPlan(tx, personaId, fila.plan, fila.usuarioId);
    if (personaId && usuarioId !== fila.usuarioId) {
      // Solo cuenta como referido si este niño aún no tenía ninguna familia confirmada
      // (evita que el segundo acudiente del propio hijo cuente como referido).
      const [yaConfirmado] = await tx
        .select({ id: familiasEquipo.id })
        .from(familiasEquipo)
        .where(
          and(eq(familiasEquipo.jugadorId, jugadorId), eq(familiasEquipo.estado, 'confirmada')),
        )
        .limit(1);
      if (!yaConfirmado) {
        await tx
          .insert(referidosFamilia)
          .values({
            referidorUsuarioId: usuarioId,
            referidoPersonaId: personaId,
            referidoUsuarioId: fila.usuarioId,
          })
          .onConflictDoNothing();
      }
    }
    await tx
      .update(familiasEquipo)
      .set({ estado: 'confirmada', jugadorId, plan, decididaPor: usuarioId, decididaEn: ahora })
      .where(eq(familiasEquipo.id, fila.id));
  }

  /** El número que pidió, si nadie más lo tiene. */
  private async dorsalLibre(
    tx: EjecutorDb,
    equipoId: string,
    dorsal: number | null,
    jugadorId: string | null,
  ): Promise<number | null> {
    if (dorsal === null) return null;
    const [otro] = await tx
      .select({ id: jugadores.id })
      .from(jugadores)
      .where(
        and(
          eq(jugadores.equipoId, equipoId),
          eq(jugadores.activo, true),
          eq(jugadores.dorsal, dorsal),
          jugadorId ? ne(jugadores.id, jugadorId) : undefined,
        ),
      );

    return otro ? null : dorsal;
  }

  /** Confirmó a quien no era: deja de ver todo en el siguiente toque. El otro acudiente sigue. */
  async quitarFamilia(sesion: SesionActiva, equipoId: string, familiaId: string): Promise<void> {
    await this.acceso.exigir(sesion, equipoId, { dueno: true });
    const quitadas = await this.db.db
      .update(familiasEquipo)
      .set({
        estado: 'retirada',
        avisarDesde: null,
        decididaPor: sesion.usuarioId,
        decididaEn: new Date(),
      })
      .where(
        and(
          eq(familiasEquipo.id, familiaId),
          eq(familiasEquipo.equipoId, equipoId),
          eq(familiasEquipo.estado, 'confirmada'),
          ne(familiasEquipo.usuarioId, sesion.usuarioId),
        ),
      )
      .returning({ id: familiasEquipo.id });
    if (quitadas.length === 0) throw new NotFoundException('Esa familia ya no está');
  }

  // --- El plan ----------------------------------------------------------

  async cambiarPlan(
    sesion: SesionActiva,
    equipoId: string,
    jugadorId: string,
    plan: PlanFamilia,
  ): Promise<void> {
    const permiso = await this.acceso.exigir(sesion, equipoId, { escritura: true });
    if (!permiso.hijos.has(jugadorId)) throw new NotFoundException('Niño no encontrado');
    const { personaId } = await this.ninoDe(this.db.db, equipoId, jugadorId);
    if (!personaId) throw new NotFoundException('Niño no encontrado');

    const [actual] = await this.db.db
      .select({ plan: planesNino.plan, vigenteHasta: planesNino.vigenteHasta })
      .from(planesNino)
      .where(eq(planesNino.personaId, personaId))
      .limit(1);
    const hoy = hoyLocal();
    if (actual?.vigenteHasta && actual.vigenteHasta >= hoy && actual.plan !== 'gratis') {
      throw new ForbiddenException(
        'Ya tienes un plan pagado vigente. Para cambiar de plan, hazlo desde Plan y pagos.',
      );
    }
    if (plan === 'equipo') {
      throw new ForbiddenException(
        'El plan Equipo se activa con un pago aprobado desde Plan y pagos.',
      );
    }

    await this.db.db
      .update(planesNino)
      .set({ plan, actualizadoPor: sesion.usuarioId, actualizadoEn: new Date() })
      .where(eq(planesNino.personaId, personaId));
  }

  // --- Partidos ---------------------------------------------------------

  async partidos(sesion: SesionActiva, equipoId: string) {
    await this.acceso.exigir(sesion, equipoId);
    const filas = await this.db.db
      .select()
      .from(partidos)
      .where(eq(partidos.equipoId, equipoId))
      .orderBy(desc(partidos.fecha), desc(partidos.creadoEn))
      .limit(200);

    return filas.map((p) => ({
      id: p.id,
      rival: p.rival,
      fecha: p.fecha,
      estado: p.estado,
      modo: p.modoCarga,
      marcador: p.modoCarga
        ? {
            propio: p.marcadorPropioConfirmado ?? p.marcadorPropio,
            rival: p.marcadorRivalConfirmado ?? p.marcadorRival,
          }
        : null,
    }));
  }

  /** Cualquier familia lo crea, y todas anotan sobre ese mismo. */
  async crearPartido(
    sesion: SesionActiva,
    equipoId: string,
    datos: PartidoFamiliaDto,
  ): Promise<{ id: string }> {
    await this.acceso.exigir(sesion, equipoId, { escritura: true });
    const formato = await this.formatoDe(equipoId);

    return this.db.db.transaction(async (tx) => {
      // Dos papás pueden crearlo al tiempo en la cancha: el segundo ve el del primero.
      await this.bloquear(tx, equipoId);
      const eseDia = await tx
        .select({ id: partidos.id, rival: partidos.rival })
        .from(partidos)
        .where(and(eq(partidos.equipoId, equipoId), eq(partidos.fecha, datos.fecha)));
      const igual = datos.esOtro ? null : eseDia.find((p) => mismoRival(p.rival, datos.rival));
      if (igual) {
        throw new ConflictException({
          message: `Ya hay un partido contra ${igual.rival} ese día`,
          codigo: 'ya_existe',
          partidoId: igual.id,
        });
      }
      const [creado] = await tx
        .insert(partidos)
        .values({
          equipoId,
          rival: datos.rival,
          fecha: datos.fecha,
          cantidadTiempos: datos.tiempos ?? formato.cantidadTiempos,
          minutosPorTiempo: datos.minutos ?? formato.minutosPorTiempo,
          creadoPor: sesion.usuarioId,
        })
        .returning({ id: partidos.id });

      return creado;
    });
  }

  private async formatoDe(equipoId: string): Promise<FormatoPartido> {
    const [fila] = await this.db.db
      .select({
        cantidadTiempos: equipos.cantidadTiemposDefault,
        minutosPorTiempo: equipos.minutosPorTiempoDefault,
      })
      .from(equipos)
      .where(eq(equipos.id, equipoId));

    return fila;
  }

  /** Lo de un niño, partido por partido. En cifras: aquí nadie se compara por puntos. */
  async cifras(sesion: SesionActiva, equipoId: string, jugadorId: string) {
    const permiso = await this.acceso.exigir(sesion, equipoId);
    if (permiso.plan === 'jugador' && !permiso.hijos.has(jugadorId)) {
      throw new NotFoundException('Niño no encontrado');
    }
    const [nino, ocultos, filas, jugados] = await Promise.all([
      this.ninoDe(this.db.db, equipoId, jugadorId),
      this.acceso.sinNombre(equipoId),
      this.db.db
        .select({ partidoId: eventos.partidoId, tipo: eventos.tipo, total: count() })
        .from(eventos)
        .innerJoin(partidos, eq(partidos.id, eventos.partidoId))
        .where(
          and(
            eq(partidos.equipoId, equipoId),
            eq(eventos.jugadorId, jugadorId),
            isNull(eventos.eliminadoEn),
          ),
        )
        .groupBy(eventos.partidoId, eventos.tipo),
      this.db.db
        .select({ id: partidos.id, rival: partidos.rival, fecha: partidos.fecha })
        .from(partidos)
        .innerJoin(
          partidoTitulares,
          and(
            eq(partidoTitulares.partidoId, partidos.id),
            eq(partidoTitulares.jugadorId, jugadorId),
          ),
        )
        .where(and(eq(partidos.equipoId, equipoId), isNotNull(partidos.modoCarga)))
        .orderBy(desc(partidos.fecha), desc(partidos.creadoEn)),
    ]);
    const totales: Record<string, number> = {};
    for (const f of filas) totales[f.tipo] = (totales[f.tipo] ?? 0) + f.total;

    return {
      nino: { id: nino.id, nombre: nombreVisible(permiso, ocultos, nino), dorsal: nino.dorsal },
      partidosJugados: jugados.length,
      totales,
      partidos: jugados.map((p) => ({
        ...p,
        cifras: Object.fromEntries(
          filas.filter((f) => f.partidoId === p.id).map((f) => [f.tipo, f.total]),
        ),
      })),
    };
  }

  // --- Comunes ----------------------------------------------------------

  private async exigirPersona(sesion: SesionActiva): Promise<void> {
    if (sesion.invitadoId || sesion.equipoInvitadoId) {
      throw new ForbiddenException('Un acceso de invitado no puede hacer esto');
    }
    if (await this.identidad.estaBloqueadoGrave(sesion.usuarioId)) {
      throw new ForbiddenException('Tu cuenta está bloqueada mientras Yako revisa un reporte');
    }
  }

  /** El de su WhatsApp; si entró por otro lado, el que escribió al registrarse o en otra solicitud. */
  private async celularDe(
    usuarioId: string,
  ): Promise<{ numero: string; verificado: boolean } | null> {
    const [[alta], [otra]] = await Promise.all([
      this.db.db
        .select({ numero: altasFamilia.celular, verificado: altasFamilia.celularVerificado })
        .from(altasFamilia)
        .where(and(eq(altasFamilia.usuarioId, usuarioId), isNotNull(altasFamilia.celular)))
        .orderBy(desc(altasFamilia.celularVerificado), desc(altasFamilia.creadaEn))
        .limit(1),
      this.db.db
        .select({ numero: familiasEquipo.celular, verificado: familiasEquipo.celularVerificado })
        .from(familiasEquipo)
        .where(and(eq(familiasEquipo.usuarioId, usuarioId), isNotNull(familiasEquipo.celular)))
        .orderBy(desc(familiasEquipo.celularVerificado), desc(familiasEquipo.creadaEn))
        .limit(1),
    ]);
    const suyo = [alta, otra].find((c) => c?.verificado) ?? alta ?? otra;

    return suyo?.numero ? { numero: suyo.numero, verificado: suyo.verificado } : null;
  }
}

export function exigirTerminosVigentes(version: string): void {
  if (version !== VERSION_TERMINOS_USO) {
    throw new ConflictException('Los términos cambiaron. Léelos otra vez.');
  }
}

const vigentesDe = (jugadorId: string) =>
  and(
    eq(familiasEquipo.jugadorId, jugadorId),
    inArray(familiasEquipo.estado, ['pendiente', 'confirmada']),
  );

const nombreDePila = (nombre: string): string => nombre.trim().split(/\s+/)[0] ?? '';

const codigoMalo = () =>
  new NotFoundException('Ese código no existe o ya lo cambiaron. Pídelo otra vez.');

const dorsalOcupado = (dorsal: number) =>
  new ConflictException({ message: `Ya hay otro con el ${dorsal}`, codigo: 'dorsal_ocupado' });
