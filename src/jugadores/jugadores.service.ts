import { Injectable, Optional } from '@nestjs/common';
import { limpiarNombre } from '../core/limpiar-nombre';
import { and, asc, eq, getTableColumns, isNull, ne, or, sql } from 'drizzle-orm';
import {
  construirClaveFotoMenor,
  extraerClaveR2,
  PREFIJO_FOTO_R2,
  R2Service,
  validarImagenFoto,
} from '../almacenamiento';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { clavePlantillaActiva } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  equipos,
  jugadores,
  personas,
  personasCambiosEstado,
  personasPeriodosActivos,
} from '../db/schema';
import type { EquiposService } from '../equipos/equipos.service';
import {
  clasificarCoincidencia,
  normalizarNombre,
  type TipoCoincidenciaDuplicado,
} from '../ninos/duplicados';
import { hoyLocal } from '../partidos/fechas';
import { parsearFechaNacimiento } from './datos-fisicos';
import type { Posicion } from './posicion';
import { condicionJugadorVisible, personaActivaEn } from './visibilidad';

export interface Jugador {
  id: string;
  nombre: string;
  dorsal: number | null;
  /**
   * Se ve en el bot: activo en su equipo y, además, el niño está activo en
   * la academia (ver `visibilidad.ts`).
   */
  activo: boolean;
  /**
   * Activo en el equipo pero inactivo (o archivado) en la academia: solo un
   * admin lo vuelve a activar, con /ninos. Ausente = no aplica.
   */
  inactivoEnAcademia?: boolean;
  /** Cargados por /editarjugador. Solo `posicion` afecta el puntaje (ver `puntaje.ts`). */
  posicion: Posicion | null;
  fechaNacimiento: string | null;
  pesoKg: number | null;
  estaturaCm: number | null;
  /** Niño en la academia al que pertenece esta ficha. */
  personaId?: string | null;
}

/** Fila cruda de la tabla `jugadores` -- lo que hace falta para `mapearJugador`. */
type FilaJugador = Pick<
  typeof jugadores.$inferSelect,
  | 'id'
  | 'personaId'
  | 'nombre'
  | 'dorsal'
  | 'activo'
  | 'posicion'
  | 'fechaNacimiento'
  | 'pesoKg'
  | 'estaturaCm'
>;

type EstadoPersona = typeof personas.$inferSelect.estado;

function mapearJugador(
  fila: FilaJugador & {
    estadoPersona?: EstadoPersona | null;
    inactivacionProgramadaPara?: string | null;
    fechaNacimientoPersona?: string | null;
  },
): Jugador {
  const personaActiva = personaActivaEn(fila.estadoPersona, fila.inactivacionProgramadaPara);

  return {
    id: fila.id,
    personaId: fila.personaId,
    nombre: fila.nombre,
    dorsal: fila.dorsal,
    activo: fila.activo && personaActiva,
    // Con o sin baja en el equipo: si el niño está inactivo en la academia,
    // reactivarlo acá no lo haría visible (eso se hace en /ninos).
    ...(!personaActiva ? { inactivoEnAcademia: true } : {}),
    posicion: fila.posicion,
    fechaNacimiento: fila.fechaNacimiento ?? fila.fechaNacimientoPersona ?? null,
    pesoKg: fila.pesoKg,
    estaturaCm: fila.estaturaCm,
  };
}

/** Un jugador con el mismo nombre (y fecha compatible), en otro equipo de la misma academia. */
export interface CandidatoAcademia {
  jugadorId: string;
  personaId: string | null;
  nombre: string;
  dorsal: number | null;
  fechaNacimiento: string | null;
  equipoId: string;
  equipoNombre: string;
  coincidencia?: TipoCoincidenciaDuplicado;
}

export class DorsalOcupadoError extends Error {
  constructor(
    readonly dorsal: number,
    readonly ocupadoPor: string,
  ) {
    super(`El dorsal ${dorsal} ya lo tiene ${ocupadoPor}`);
  }
}

export class FotoJugadorError extends Error {
  constructor(message: string) {
    super(message);
  }
}

@Injectable()
export class JugadoresService {
  constructor(
    private readonly db: DbService,
    @Optional() private readonly cache?: CacheRapidaService,
    @Optional() private readonly r2?: R2Service,
  ) {}

  get almacenamientoFotosActivo(): boolean {
    return this.r2?.activo ?? false;
  }

  async listar(equipoId: string, incluirInactivos = false, tx?: EjecutorDb): Promise<Jugador[]> {
    const filas = await this.conEstadoPersona(tx ?? this.db.db)
      .where(eq(jugadores.equipoId, equipoId))
      .orderBy(asc(jugadores.dorsal), asc(jugadores.nombre));

    return filas.map(mapearJugador).filter((j) => incluirInactivos || j.activo);
  }

  /**
   * Fichas que todavía están en el equipo (`jugadores.activo`), aunque el
   * niño esté inactivo en la academia: son las que se pueden dar de baja en
   * /plantilla, por ejemplo para liberar un dorsal que ese niño reserva.
   */
  async listarEnEquipo(equipoId: string): Promise<Jugador[]> {
    const filas = await this.conEstadoPersona(this.db.db)
      .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.activo, true)))
      .orderBy(asc(jugadores.dorsal), asc(jugadores.nombre));

    return filas.map(mapearJugador);
  }

  /** Columnas de `jugadores` más el estado del niño en la academia. */
  private conEstadoPersona(ejecutor: EjecutorDb) {
    return ejecutor
      .select({
        ...getTableColumns(jugadores),
        estadoPersona: personas.estado,
        inactivacionProgramadaPara: personas.inactivacionProgramadaPara,
        fechaNacimientoPersona: personas.fechaNacimiento,
      })
      .from(jugadores)
      .leftJoin(personas, eq(personas.id, jugadores.personaId));
  }

  /**
   * Crea al niño en la academia (activo desde hoy, con su período abierto y
   * su registro de auditoría): toda ficha nueva sin persona recibe la suya,
   * porque la persona es lo que se factura.
   */
  private async crearPersona(
    ejecutor: EjecutorDb,
    nombre: string,
    academiaId: string | null,
    fechaNacimiento?: string,
  ): Promise<string> {
    const hoy = hoyLocal();
    const [persona] = await ejecutor
      .insert(personas)
      .values({ nombre, academiaId, fechaNacimiento: fechaNacimiento ?? null })
      .returning({ id: personas.id });

    await ejecutor.insert(personasPeriodosActivos).values({ personaId: persona.id, desde: hoy });
    await ejecutor
      .insert(personasCambiosEstado)
      .values({ personaId: persona.id, accion: 'activar', efectivoEn: hoy });

    return persona.id;
  }

  private async academiaDeEquipo(ejecutor: EjecutorDb, equipoId: string): Promise<string | null> {
    const [fila] = await ejecutor
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, equipoId))
      .limit(1);

    return fila?.academiaId ?? null;
  }

  /**
   * Da de alta un jugador.
   *
   * El dorsal duplicado se comprueba antes de insertar para poder decir *quién*
   * lo tiene: el índice único de la base también lo impide, pero su error no
   * sirve para explicárselo a nadie.
   */
  async crear(
    equipoId: string,
    nombre: string,
    dorsal?: number,
    personaId?: string,
    tx?: EjecutorDb,
    fechaNacimiento?: string,
  ): Promise<Jugador> {
    // La persona y la ficha van juntas: si la ficha falla (dorsal, carrera),
    // no puede quedar un niño activo sin equipo que se facture.
    if (!tx) {
      const creado = await this.db.db.transaction((nueva) =>
        this.crear(equipoId, nombre, dorsal, personaId, nueva, fechaNacimiento),
      );

      await this.cache?.invalidar(clavePlantillaActiva(equipoId));
      return creado;
    }

    if (dorsal !== undefined) {
      const ocupado = await this.dorsalOcupadoPor(tx, equipoId, dorsal);

      if (ocupado) throw new DorsalOcupadoError(dorsal, ocupado);
    }

    let fechaFinal = fechaNacimiento ?? null;
    const persona =
      personaId ??
      (await this.crearPersona(
        tx,
        nombre,
        await this.academiaDeEquipo(tx, equipoId),
        fechaNacimiento,
      ));

    if (personaId) {
      // Ya tiene equipo: el archivado del que salió no se lo lleva si vuelve.
      await tx
        .update(jugadores)
        .set({ fueraPorArchivo: false })
        .where(and(eq(jugadores.personaId, personaId), eq(jugadores.fueraPorArchivo, true)));
      const [p] = await tx
        .select({ fechaNacimiento: personas.fechaNacimiento })
        .from(personas)
        .where(eq(personas.id, personaId))
        .limit(1);

      if (!fechaFinal && p?.fechaNacimiento) {
        fechaFinal = p.fechaNacimiento;
      } else if (fechaFinal && p && !p.fechaNacimiento) {
        await tx
          .update(personas)
          .set({ fechaNacimiento: fechaFinal })
          .where(eq(personas.id, personaId));
      }
    }

    const [fila] = await tx
      .insert(jugadores)
      .values({
        equipoId,
        nombre,
        dorsal: dorsal ?? null,
        personaId: persona,
        fechaNacimiento: fechaFinal,
      })
      .returning();

    return mapearJugador(fila);
  }

  /**
   * Quién tiene el dorsal en el equipo, con el mismo criterio que el índice
   * único de la base (`jugadores.activo`): un niño inactivo en la academia
   * pero no dado de baja en el equipo lo sigue reservando, para que al
   * volver lo encuentre. Para liberarlo, se le da de baja en /plantilla.
   */
  private async dorsalOcupadoPor(
    ejecutor: EjecutorDb,
    equipoId: string,
    dorsal: number,
    excluirJugadorId?: string,
  ): Promise<string | null> {
    const [fila] = await ejecutor
      .select({ nombre: jugadores.nombre })
      .from(jugadores)
      .where(
        and(
          eq(jugadores.equipoId, equipoId),
          eq(jugadores.activo, true),
          eq(jugadores.dorsal, dorsal),
          excluirJugadorId ? ne(jugadores.id, excluirJugadorId) : undefined,
        ),
      )
      .limit(1);

    return fila?.nombre ?? null;
  }

  /**
   * Baja lógica. No se borra la fila porque sus eventos siguen contando para
   * las estadísticas de los partidos ya jugados.
   */
  async desactivar(equipoId: string, jugadorId: string): Promise<boolean> {
    const filas = await this.db.db
      .update(jugadores)
      .set({ activo: false })
      .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, equipoId)))
      .returning({ id: jugadores.id });

    if (filas.length > 0) await this.cache?.invalidar(clavePlantillaActiva(equipoId));

    return filas.length > 0;
  }

  async reactivar(equipoId: string, jugadorId: string): Promise<boolean> {
    const filas = await this.db.db
      .update(jugadores)
      .set({ activo: true, fueraPorArchivo: false })
      .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, equipoId)))
      .returning({ id: jugadores.id, personaId: jugadores.personaId });

    // Ya volvió a un equipo: recuperar el archivado no se lo lleva.
    if (filas[0]?.personaId) {
      await this.db.db
        .update(jugadores)
        .set({ fueraPorArchivo: false })
        .where(
          and(eq(jugadores.personaId, filas[0].personaId), eq(jugadores.fueraPorArchivo, true)),
        );
    }

    if (filas.length > 0) await this.cache?.invalidar(clavePlantillaActiva(equipoId));

    return filas.length > 0;
  }

  /**
   * Busca un jugador por nombre dentro de la plantilla de un equipo (activos
   * e inactivos), sin crear nada. Extraído de `resolverOCrear` para que el
   * llamador pueda decidir qué hacer con un "no está" antes de dar de alta —
   * en particular, ofrecer vincularlo con su ficha de otro equipo de la
   * misma academia en vez de crear un duplicado sin relación.
   */
  async buscarEnEquipo(equipoId: string, parseado: JugadorParseado): Promise<Jugador | null> {
    const plantilla = await this.listar(equipoId, true);
    const buscado = parseado.nombre.trim().toLowerCase();

    // El nombre exacto manda, pero si no matchea y el dorsal sí es de alguien
    // conocido, es la misma persona escrita distinto ("Jacob, 10" contra
    // "Jacob Restrepo" #10): usarlo evita un duplicado en la plantilla.
    return (
      plantilla.find((j) => j.nombre.toLowerCase() === buscado) ??
      (parseado.dorsal !== undefined
        ? plantilla.find((j) => j.dorsal === parseado.dorsal)
        : undefined) ??
      null
    );
  }

  /**
   * Busca un jugador por nombre exacto (activos e inactivos) en la plantilla
   * de un equipo, sin el respaldo por dorsal que sí usa `buscarEnEquipo`.
   *
   * Ese respaldo asume que un dorsal ya conocido es la misma persona escrita
   * distinto -- válido en la carga interactiva (`cargar.flujo.ts`), donde se
   * resuelve un jugador a la vez. En el alta en lote de `/plantilla` no vale:
   * ahí puede pegarse "Jacob, 10" y "Otro, 10" en el mismo lote, y esos dos
   * nombres distintos pidiendo el mismo dorsal es una colisión real, no la
   * misma persona -- confundirlos haría que `altaEnLote` tratara a "Otro"
   * como si ya existiera (con el nombre de Jacob) en vez de dejar que el
   * chequeo de dorsal de `crear()` la señale como el conflicto que es.
   */
  async buscarPorNombreEnEquipo(equipoId: string, nombre: string): Promise<Jugador | null> {
    const plantilla = await this.listar(equipoId, true);
    const buscado = nombre.trim().toLowerCase();

    return plantilla.find((j) => j.nombre.toLowerCase() === buscado) ?? null;
  }

  /**
   * Busca un jugador por nombre y, si no está en la plantilla, lo da de alta.
   *
   * Es lo que hace falta al borde de la cancha: aparece alguien que nadie
   * cargó y el evento no puede esperar a que se edite la plantilla. Compartido
   * entre la carga en vivo (`cargar.flujo.ts`) y la carga post partido, que
   * resuelven jugadores de la misma forma.
   *
   * No busca en otros equipos de la academia — eso es a propósito: crear acá
   * puede pasar en medio de cualquier carga, sin oportunidad de preguntar
   * "¿es el mismo Jacob de Sub-9?" antes de escribir. `cargar.flujo.ts` sí
   * pregunta, con `buscarEnEquipo` + `buscarEnAcademia` + `vincularNuevoEquipo`
   * por separado, antes de decidir crear uno nuevo sin vínculo.
   */
  async resolverOCrear(
    equipoId: string,
    parseado: JugadorParseado,
  ): Promise<{ jugador: Jugador; creado: boolean }> {
    const existente = await this.buscarEnEquipo(equipoId, parseado);

    if (existente) return { jugador: existente, creado: false };

    const jugador = await this.crearConDorsalSiLibre(equipoId, parseado);

    return { jugador, creado: true };
  }

  /**
   * Jugadores con el mismo nombre en otros equipos de la misma academia.
   *
   * Es la base para no duplicar personas entre equipos: antes de crear a
   * alguien que no está en la plantilla de este equipo, se busca si ya
   * existe en otro — para ofrecer vincularlo en vez de crear una ficha sin
   * relación. Solo entre jugadores activos: uno dado de baja en otro equipo
   * no es un candidato obvio a "juega acá también".
   *
   * A propósito busca en TODA la academia, no solo en equipos donde quien
   * pregunta tiene rol: la academia (no el equipo) es el límite de confianza
   * para esta acción — mismo criterio que ya usa `esAdminDeAcademia`, que
   * trata "admin de un equipo" como "admin de toda la academia" para ciertas
   * acciones. Restringir esto por equipo rompería el caso de uso principal
   * (un chico que se pasó de equipo, así que quien carga ya no tiene rol en
   * el equipo de origen). Los llamadores igual exigen rol de Editor/Admin en
   * el equipo *destino* antes de invocar esto o `vincularNuevoEquipo` — un
   * Viewer nunca llega hasta acá.
   */
  async buscarEnAcademia(
    academiaId: string,
    nombre: string,
    excluirEquipoId?: string,
    fechaNacimiento?: string | null,
  ): Promise<CandidatoAcademia[]> {
    const buscadoNormalizado = normalizarNombre(nombre);

    if (!buscadoNormalizado) return [];

    const filas = await this.db.db
      .select({
        jugadorId: jugadores.id,
        personaId: jugadores.personaId,
        nombre: jugadores.nombre,
        dorsal: jugadores.dorsal,
        fechaNacimiento: sql<
          string | null
        >`coalesce(${personas.fechaNacimiento}, ${jugadores.fechaNacimiento})`,
        equipoId: jugadores.equipoId,
        equipoNombre: equipos.nombre,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .leftJoin(personas, eq(personas.id, jugadores.personaId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          condicionJugadorVisible(),
          sql`${nombreNormalizadoSql(jugadores.nombre)} = ${buscadoNormalizado}`,
          excluirEquipoId ? ne(jugadores.equipoId, excluirEquipoId) : undefined,
        ),
      )
      .orderBy(asc(jugadores.nombre));

    const objetivo = { nombre, fechaNacimiento: fechaNacimiento ?? null };
    const coincidencias: CandidatoAcademia[] = [];

    for (const fila of filas) {
      const coincidencia = clasificarCoincidencia(objetivo, {
        nombre: fila.nombre,
        fechaNacimiento: fila.fechaNacimiento,
      });

      if (coincidencia) {
        coincidencias.push({ ...fila, coincidencia });
      }
    }

    return coincidencias.sort((a, b) => {
      if (a.coincidencia !== b.coincidencia) {
        return a.coincidencia === 'nombre_y_fecha' ? -1 : 1;
      }

      return a.nombre.localeCompare(b.nombre, 'es');
    });
  }

  /**
   * Como `buscarEnAcademia`, pero para varios nombres (con fecha de nacimiento
   * opcional) de una sola vez — una consulta para todo un lote pegado en
   * `/plantilla`, en vez de una por jugador (`altaEnLote`, en `pasos-plantilla.ts`).
   *
   * Con `incluirInactivosEnAcademia: true` incluye también niños inactivos en
   * la academia (excluyendo solo archivados), para detectar cuando se crea un
   * niño nuevo en lugar de reactivar al anterior (sección 6.4 del producto).
   */
  async buscarVariosEnAcademia(
    academiaId: string,
    buscados: readonly (string | { nombre: string; fechaNacimiento?: string | null })[],
    excluirEquipoId?: string,
    opciones?: { incluirInactivosEnAcademia?: boolean },
  ): Promise<CandidatoAcademia[]> {
    const consultas = buscados
      .map((item) =>
        typeof item === 'string'
          ? { nombre: item, fechaNacimiento: null }
          : { nombre: item.nombre, fechaNacimiento: item.fechaNacimiento ?? null },
      )
      .filter((c) => normalizarNombre(c.nombre).length > 0);

    if (consultas.length === 0) return [];

    const nombresNormalizados = [...new Set(consultas.map((c) => normalizarNombre(c.nombre)))];
    const filtroEstado = opciones?.incluirInactivosEnAcademia
      ? or(isNull(personas.estado), ne(personas.estado, 'archivado'))
      : condicionJugadorVisible();

    const filas = await this.db.db
      .select({
        jugadorId: jugadores.id,
        personaId: jugadores.personaId,
        nombre: jugadores.nombre,
        dorsal: jugadores.dorsal,
        fechaNacimiento: sql<
          string | null
        >`coalesce(${personas.fechaNacimiento}, ${jugadores.fechaNacimiento})`,
        equipoId: jugadores.equipoId,
        equipoNombre: equipos.nombre,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .leftJoin(personas, eq(personas.id, jugadores.personaId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          filtroEstado,
          sql`${nombreNormalizadoSql(jugadores.nombre)} in ${nombresNormalizados}`,
          excluirEquipoId ? ne(jugadores.equipoId, excluirEquipoId) : undefined,
        ),
      )
      .orderBy(asc(jugadores.nombre));

    const resultado: CandidatoAcademia[] = [];

    for (const fila of filas) {
      let mejor: TipoCoincidenciaDuplicado | null = null;

      for (const consulta of consultas) {
        const tipo = clasificarCoincidencia(consulta, {
          nombre: fila.nombre,
          fechaNacimiento: fila.fechaNacimiento,
        });
        if (tipo === 'nombre_y_fecha') {
          mejor = 'nombre_y_fecha';
          break;
        }
        if (tipo === 'solo_nombre') {
          mejor = 'solo_nombre';
        }
      }

      if (mejor) {
        resultado.push({ ...fila, coincidencia: mejor });
      }
    }

    return resultado;
  }

  /**
   * Da de alta a un jugador en un equipo nuevo, vinculado a la misma persona
   * que una ficha ya existente (de otro equipo de la academia).
   *
   * Si esa ficha todavía no tiene `personaId` —el caso normal, hoy nadie lo
   * usa— se le crea uno ahí mismo: recién en este momento hay confirmación de
   * que dos fichas son la misma persona, así que es el primer punto donde
   * vale la pena escribir esa relación. Todo en una transacción para que dos
   * cargas concurrentes vinculando al mismo jugador no lo dejen a medias.
   */
  async vincularNuevoEquipo(
    equipoId: string,
    parseado: JugadorParseado,
    jugadorOrigenId: string,
  ): Promise<Jugador> {
    const vinculado = await this.db.db.transaction(async (tx) => {
      const [origen] = await tx
        .select()
        .from(jugadores)
        .where(eq(jugadores.id, jugadorOrigenId))
        .for('update')
        .limit(1);

      if (!origen) {
        throw new Error(`No encontré el jugador de origen ${jugadorOrigenId} para vincular`);
      }

      let personaId = origen.personaId;

      if (!personaId) {
        personaId = await this.crearPersona(
          tx,
          origen.nombre,
          await this.academiaDeEquipo(tx, origen.equipoId),
        );
        await tx.update(jugadores).set({ personaId }).where(eq(jugadores.id, origen.id));
      }

      // Repetir el vínculo (doble tap, o confirmarlo dos veces por error) no
      // debe duplicar la ficha: si el equipo destino ya tiene una fila de
      // esta misma persona, se devuelve esa en vez de crear una segunda.
      const [yaVinculado] = await this.conEstadoPersona(tx)
        .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.personaId, personaId)))
        .limit(1);

      if (yaVinculado) {
        return mapearJugador(yaVinculado);
      }

      return this.crearConDorsalSiLibre(equipoId, parseado, personaId, tx);
    });

    await this.cache?.invalidar(clavePlantillaActiva(equipoId));
    return vinculado;
  }

  /**
   * El dorsal pedido, o ninguno si ya es de otro en este equipo — el alta no
   * puede fallar en medio de una carga por un número.
   *
   * Pública (no solo para `resolverOCrear`/`vincularNuevoEquipo` internos):
   * es el camino seguro que cualquier alta fuera de una lista pegada debería
   * usar en vez de `crear()` a secas, que sí puede tirar `DorsalOcupadoError`.
   */
  async crearConDorsalSiLibre(
    equipoId: string,
    parseado: JugadorParseado,
    personaId?: string,
    tx?: EjecutorDb,
  ): Promise<Jugador> {
    const plantilla = await this.listar(equipoId, true, tx);
    const dorsalLibre = plantilla.every((j) => j.dorsal !== parseado.dorsal);

    return this.crear(
      equipoId,
      parseado.nombre,
      dorsalLibre ? parseado.dorsal : undefined,
      personaId,
      tx,
      parseado.fechaNacimiento,
    );
  }

  /** Cargado por /editarjugador. Mismo patrón `update ... where jugadorId and equipoId` que `desactivar`. */
  async actualizarPosicion(
    equipoId: string,
    jugadorId: string,
    posicion: Posicion,
  ): Promise<boolean> {
    return this.actualizarCampos(equipoId, jugadorId, { posicion });
  }

  /**
   * Cargado por /editarjugador, uno a la vez (cada botón del menú pide un
   * solo dato). Los rangos ya los valida la base (`jugadores_peso_check`/
   * `jugadores_estatura_check`); acá se confía en que `datos-fisicos.ts` ya
   * validó antes de llegar, así que un error acá es un dato inconsistente,
   * no una entrada de usuario mal formada.
   *
   * Si cambia `fechaNacimiento`, también se sincroniza en `personas`, que es
   * la entidad usada para detectar duplicados a nivel academia.
   */
  async actualizarDatosFisicos(
    equipoId: string,
    jugadorId: string,
    datos: { fechaNacimiento?: string; pesoKg?: number; estaturaCm?: number },
  ): Promise<boolean> {
    if (datos.fechaNacimiento === undefined) {
      return this.actualizarCampos(equipoId, jugadorId, datos);
    }

    const actualizado = await this.db.db.transaction(async (tx) => {
      const [fila] = await tx
        .update(jugadores)
        .set(datos)
        .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, equipoId)))
        .returning({ personaId: jugadores.personaId });

      if (!fila) return false;

      if (fila.personaId) {
        await tx
          .update(personas)
          .set({ fechaNacimiento: datos.fechaNacimiento })
          .where(eq(personas.id, fila.personaId));
      }

      return true;
    });

    if (actualizado) await this.cache?.invalidar(clavePlantillaActiva(equipoId));

    return actualizado;
  }

  /**
   * Renombra a un jugador (/editarjugador → Nombre).
   *
   * Sin chequeo de duplicados: a diferencia del dorsal, el nombre no es
   * único en ningún nivel (ver `buscarEnAcademia`, que existe justamente
   * porque puede repetirse entre equipos, y ni siquiera bloquea dentro del
   * mismo equipo).
   */
  async actualizarNombre(equipoId: string, jugadorId: string, nombre: string): Promise<boolean> {
    const actualizado = await this.db.db.transaction(async (tx) => {
      const [fila] = await tx
        .update(jugadores)
        .set({ nombre })
        .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, equipoId)))
        .returning({ personaId: jugadores.personaId });

      if (!fila) return false;

      // El niño de la academia lleva el mismo nombre: corregir un error de
      // tipeo se ve en /ninos y en las facturas que vengan (las ya emitidas
      // guardan el nombre de ese momento).
      if (fila.personaId) {
        await tx.update(personas).set({ nombre }).where(eq(personas.id, fila.personaId));
      }

      return true;
    });

    if (actualizado) await this.cache?.invalidar(clavePlantillaActiva(equipoId));

    return actualizado;
  }

  /**
   * Cambia el dorsal de un jugador (/editarjugador → Dorsal), o lo libera
   * con `dorsal: null`.
   *
   * Mismo chequeo que `crear()`, y por eso la misma `DorsalOcupadoError`: se
   * busca quién más lo tiene, entre los activos, antes de escribir, para
   * poder decir *quién* lo tiene -- el índice único de la base también lo
   * impide, pero su error no sirve para explicárselo a nadie. Se excluye al
   * propio jugador que se edita: si no, dejarle el mismo dorsal que ya tenía
   * se rechazaría a sí mismo.
   *
   * Igual que en `crear()`, esto es "chequear y después escribir": una
   * carrera genuina (dos ediciones al mismo tiempo asignando el mismo
   * dorsal libre) puede colar el error crudo del índice único de la base en
   * vez de `DorsalOcupadoError` — quien llama debe estar listo para
   * cualquier error, no solo ese.
   */
  async actualizarDorsal(
    equipoId: string,
    jugadorId: string,
    dorsal: number | null,
  ): Promise<boolean> {
    if (dorsal !== null) {
      const ocupado = await this.dorsalOcupadoPor(this.db.db, equipoId, dorsal, jugadorId);

      if (ocupado) throw new DorsalOcupadoError(dorsal, ocupado);
    }

    return this.actualizarCampos(equipoId, jugadorId, { dorsal });
  }

  /**
   * Guarda la foto de un jugador en el bucket privado de R2 (asociada a su
   * `persona` en la academia) y elimina la foto anterior de R2 si existía.
   */
  async actualizarFoto(equipoId: string, jugadorId: string, contenido: Buffer): Promise<boolean> {
    if (!this.r2?.activo) {
      throw new FotoJugadorError(
        'El almacenamiento de fotos aún no está configurado en el servidor.',
      );
    }

    const validacion = validarImagenFoto(contenido);
    if (!validacion.ok) {
      throw new FotoJugadorError(validacion.motivo);
    }

    const [fila] = await this.db.db
      .select({
        personaId: personas.id,
        academiaId: personas.academiaId,
        fotoAnterior: personas.fotoUrl,
      })
      .from(jugadores)
      .innerJoin(personas, eq(personas.id, jugadores.personaId))
      .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, equipoId)))
      .limit(1);

    if (!fila || !fila.academiaId) return false;

    const claveNueva = construirClaveFotoMenor(
      fila.academiaId,
      fila.personaId,
      validacion.formato.extension,
    );
    const valorGuardado = `${PREFIJO_FOTO_R2}${claveNueva}`;
    const claveAnterior = extraerClaveR2(fila.fotoAnterior);

    await this.r2.subir(claveNueva, contenido, validacion.formato.mime);

    try {
      await this.db.db
        .update(personas)
        .set({ fotoUrl: valorGuardado, fotoAutorizadaEn: new Date() })
        .where(eq(personas.id, fila.personaId));
    } catch (error) {
      await this.r2.eliminar(claveNueva);
      throw error;
    }

    if (claveAnterior && claveAnterior !== claveNueva) {
      await this.r2.eliminar(claveAnterior);
    }

    return true;
  }

  /** Elimina la foto del jugador tanto de la ficha como del bucket privado R2. */
  async quitarFoto(equipoId: string, jugadorId: string): Promise<boolean> {
    const [fila] = await this.db.db
      .select({
        personaId: personas.id,
        fotoAnterior: personas.fotoUrl,
      })
      .from(jugadores)
      .innerJoin(personas, eq(personas.id, jugadores.personaId))
      .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, equipoId)))
      .limit(1);

    if (!fila) return false;

    await this.db.db
      .update(personas)
      .set({ fotoUrl: null, fotoAutorizadaEn: null })
      .where(eq(personas.id, fila.personaId));

    const claveAnterior = extraerClaveR2(fila.fotoAnterior);
    if (claveAnterior) await this.r2?.eliminar(claveAnterior);

    return true;
  }

  /** El `update ... where jugadorId and equipoId` que comparten todos los `actualizarX`. */
  private async actualizarCampos(
    equipoId: string,
    jugadorId: string,
    cambios: Partial<
      Pick<
        typeof jugadores.$inferInsert,
        'nombre' | 'dorsal' | 'posicion' | 'fechaNacimiento' | 'pesoKg' | 'estaturaCm'
      >
    >,
  ): Promise<boolean> {
    const filas = await this.db.db
      .update(jugadores)
      .set(cambios)
      .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, equipoId)))
      .returning({ id: jugadores.id });

    if (filas.length > 0) await this.cache?.invalidar(clavePlantillaActiva(equipoId));

    return filas.length > 0;
  }
}

function nombreNormalizadoSql(columna: typeof jugadores.nombre) {
  return sql`regexp_replace(translate(lower(trim(${columna})), 'áéíóúüñàèìòùâêîôûäëïöü', 'aeiouunaeiouaeiouaeiou'), '\\s+', ' ', 'g')`;
}

export interface JugadorParseado {
  nombre: string;
  dorsal?: number;
  fechaNacimiento?: string;
}

/**
 * Candidatos de un jugador nuevo en el resto de la academia, resolviendo el
 * equipo primero. Compartido entre `cargar.flujo.ts` y `plantilla.flujo.ts`,
 * que antes repetían el mismo par de llamadas (`equipos.obtener` +
 * `jugadores.buscarEnAcademia`) cada uno por su lado.
 */
export async function candidatosDeEquipo(
  equipos: Pick<EquiposService, 'obtener'>,
  jugadores: JugadoresService,
  equipoId: string,
  nombre: string,
  fechaNacimiento?: string | null,
): Promise<CandidatoAcademia[]> {
  const equipo = await equipos.obtener(equipoId);

  return equipo
    ? jugadores.buscarEnAcademia(equipo.academiaId, nombre, equipoId, fechaNacimiento)
    : [];
}

const FECHA_AL_FINAL = /^(.*?)[,\s]+(\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{4})$/;

/**
 * Interpreta una línea de plantilla: "Jacob, 10", "Jacob 10", "10 Jacob",
 * solo "Jacob", o cualquiera de ellas con fecha de nacimiento opcional al final
 * ("Jacob, 10, 12/05/2015" o "Jacob, 12/05/2015").
 *
 * El formato libre es deliberado: la plantilla se carga desde el teléfono, a
 * veces al borde de la cancha, y exigir una sintaxis exacta ahí es fricción.
 */
export function parsearJugador(linea: string, hoy?: string): JugadorParseado | null {
  let limpia = limpiarNombre(linea);

  if (!limpia) return null;

  let fechaNacimiento: string | undefined;
  const conFecha = limpia.match(FECHA_AL_FINAL);

  if (conFecha) {
    const parseada = parsearFechaNacimiento(conFecha[2], hoy);
    if (parseada) {
      fechaNacimiento = parseada;
      limpia = conFecha[1].trim().replace(/,$/, '').trim();
      if (!limpia) return null;
    }
  }

  const conFechaOpcional = (base: { nombre: string; dorsal?: number }): JugadorParseado =>
    fechaNacimiento ? { ...base, fechaNacimiento } : base;

  // "Jacob, 10" o "Jacob 10"
  const alFinal = limpia.match(/^(.+?)[,\s]+(\d{1,2})$/);
  if (alFinal) {
    return conFechaOpcional({
      nombre: alFinal[1].trim().replace(/,$/, ''),
      dorsal: Number(alFinal[2]),
    });
  }

  // "10 Jacob" o "10, Jacob"
  const alInicio = limpia.match(/^(\d{1,2})[,\s]+(.+)$/);
  if (alInicio) {
    return conFechaOpcional({ nombre: alInicio[2].trim(), dorsal: Number(alInicio[1]) });
  }

  const soloNombre = limpia.replace(/,$/, '').trim();

  // Un número solo es un dorsal sin nombre, no un nombre: "10" a secas no dice
  // quién es nadie. Tratarlo como nombre creaba un jugador literal "10".
  if (!soloNombre || /^\d+$/.test(soloNombre)) return null;

  return conFechaOpcional({ nombre: soloNombre });
}

/**
 * Nombre nuevo para /editarjugador → Nombre: solo el nombre, sin dorsal —
 * a diferencia de `parsearJugador`, acá el dorsal ya tiene su propio botón.
 * Mismo criterio contra un número a secas ("10" no es el nombre de nadie).
 */
export function parsearNombreJugador(texto: string): string | null {
  const limpio = limpiarNombre(texto);

  return !limpio || /^\d+$/.test(limpio) ? null : limpio;
}

/** Varias líneas de una vez: pegar una lista completa también funciona. */
export function parsearPlantilla(texto: string): JugadorParseado[] {
  return texto
    .split('\n')
    .map((l) => parsearJugador(l))
    .filter((j): j is JugadorParseado => j !== null);
}

/**
 * El dorsal va primero: con nombres largos, "Jacob Andrés Fernández #10" se
 * corta en los botones de Telegram antes de llegar al número, y el dorsal es
 * justo el dato más rápido de identificar a alguien (es el que está grande
 * en la camiseta).
 */
export function describirJugador(jugador: Jugador | JugadorParseado): string {
  return jugador.dorsal !== undefined && jugador.dorsal !== null
    ? `#${jugador.dorsal} ${jugador.nombre}`
    : jugador.nombre;
}

/**
 * El cuerpo de una plantilla como lista de viñetas ("• Nombre #dorsal"), o
 * el texto que corresponda cuando está vacía. Common a `/plantilla` y a
 * `/stats` sin argumento — cada uno arma su propio encabezado alrededor.
 */
export function formatearListaJugadores(
  lista: (Jugador | JugadorParseado)[],
  textoVacio: string,
): string {
  return lista.length === 0
    ? textoVacio
    : lista.map((jugador) => `• ${describirJugador(jugador)}`).join('\n');
}
