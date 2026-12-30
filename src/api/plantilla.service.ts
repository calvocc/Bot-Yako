import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, ne, type SQL, sql } from 'drizzle-orm';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { clavePlantillaActiva } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import { equipos, jugadores, personas } from '../db/schema';
import { EDAD_MAXIMA, EDAD_MINIMA, edadEn, esFechaReal } from '../jugadores/datos-fisicos';
import { cumpleRol } from '../identidad/roles';
import { DorsalOcupadoError, JugadoresService } from '../jugadores/jugadores.service';
import type { Posicion } from '../jugadores/posicion';
import { condicionEstaPersonaActiva, personaActivaEn } from '../jugadores/visibilidad';
import { clasificarCoincidencia, normalizarNombre } from '../ninos/duplicados';
import { NinosService } from '../ninos/ninos.service';
import { hoyLocal } from '../partidos/fechas';
import { type AccesoAcademia, AccesoService, equipoArchivado } from './acceso.service';
import { AcudientesService, type EnlaceAcudiente } from './acudientes.service';
import { leerLista, type RenglonLista } from './lista-pegada';
import { normalizarCelular } from './panel';
import type { AcudienteEntrada, AcudientePanel } from './panel.service';
import { MAX_LOTE } from './plantilla.dto';

export interface JugadorNuevo {
  nombre: string;
  dorsal?: number | null;
  posicion?: Posicion | null;
  fechaNacimiento?: string | null;
  acudiente?: AcudienteEntrada | null;
  personaId?: string | null;
  esOtro?: boolean;
}

/** Un niño de la academia que se llama igual: puede ser el que están agregando. */
export interface PosibleMismo {
  personaId: string;
  nombre: string;
  fechaNacimiento: string | null;
  /** Ya no está en la academia: agregarlo lo vuelve a activar y a cobrar. */
  retirado: boolean;
  enEsteEquipo: boolean;
  equipos: { id: string; nombre: string; dorsal: number | null }[];
  /**
   * `false`: es de un equipo que esta persona no tiene a cargo. Solo sabe que
   * existe; lo agrega quien tiene todos los equipos.
   */
  vinculable: boolean;
}

export interface JugadorGuardado {
  jugadorId: string;
  personaId: string;
  nombre: string;
  dorsal: number | null;
  acudientes: AcudientePanel[];
  invitacion: EnlaceAcudiente | null;
  /** El que venía no se anotó: el niño ya tenía los suyos. */
  acudienteOmitido: boolean;
}

export interface RenglonRevisado extends RenglonLista {
  /** El dorsal ya lo tiene alguien del equipo, u otro de la misma lista. */
  dorsalOcupadoPor: string | null;
  posiblesMismos: PosibleMismo[];
  /** El mismo nombre dos veces en la lista. */
  repetidoEnLista: boolean;
  listo: boolean;
}

/**
 * Si la ficha tiene algo de su historia en el equipo. Al fusionar dos fichas
 * del mismo equipo, una queda vacía: siempre se sigue con la otra.
 */
export const conHistoria = (id: SQL) => sql`(
  exists (select 1 from eventos x where x.jugador_id = ${id} or x.jugador_entra_id = ${id})
  or exists (select 1 from partido_titulares x where x.jugador_id = ${id})
  or exists (select 1 from entrenamiento_presentes x where x.jugador_id = ${id})
  or exists (select 1 from entrenamiento_marcas x where x.jugador_id = ${id})
  or exists (select 1 from fotos x where x.jugador_id = ${id}))`;

interface Destino {
  usuarioId: string;
  equipoId: string;
  acceso: AccesoAcademia;
}

type Ejecutor = EjecutorDb;

const dorsalOcupado = (dorsal: number, ocupadoPor: string | null) =>
  new ConflictException({
    message: ocupadoPor
      ? `El ${dorsal} es de ${ocupadoPor}. Escoge otro dorsal`
      : `El ${dorsal} ya está ocupado. Escoge otro dorsal`,
    codigo: 'dorsal_ocupado',
    dorsal,
    ocupadoPor,
  });

const esDorsalRepetido = (error: unknown): boolean => {
  const e = error as { constraint_name?: string; cause?: { constraint_name?: string } } | null;
  return (e?.cause ?? e)?.constraint_name === 'jugadores_equipo_dorsal_key';
};

/** Los jugadores de un equipo, escritos desde el panel. */
@Injectable()
export class PlantillaService {
  private readonly logger = new Logger(PlantillaService.name);

  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoService,
    private readonly jugadoresService: JugadoresService,
    private readonly acudientes: AcudientesService,
    private readonly ninos: NinosService,
    private readonly cache: CacheRapidaService,
  ) {}

  // ── Agregar ────────────────────────────────────────────────────────────

  async agregar(
    usuarioId: string,
    equipoId: string,
    entrada: JugadorNuevo,
  ): Promise<JugadorGuardado> {
    return this.guardar(await this.destino(usuarioId, equipoId), entrada);
  }

  /** Cada uno por su lado: el que falla no se lleva a los demás. */
  async agregarVarios(usuarioId: string, equipoId: string, entradas: readonly JugadorNuevo[]) {
    const destino = await this.destino(usuarioId, equipoId);
    const guardados: (JugadorGuardado & { indice: number })[] = [];
    const pendientes: { indice: number; nombre: string; error: Record<string, unknown> }[] = [];

    for (const [indice, entrada] of entradas.entries()) {
      try {
        guardados.push({ indice, ...(await this.guardar(destino, entrada)) });
      } catch (error) {
        pendientes.push({ indice, nombre: entrada.nombre, error: this.describir(error) });
      }
    }

    return { guardados, pendientes };
  }

  private describir(error: unknown): Record<string, unknown> {
    if (error instanceof HttpException && error.getStatus() < 500) {
      const cuerpo = error.getResponse();
      return typeof cuerpo === 'string' ? { message: cuerpo } : { ...cuerpo };
    }
    this.logger.error('No se pudo guardar un jugador de la lista', error as Error);

    return { message: 'No se pudo guardar. Inténtalo de nuevo' };
  }

  private async guardar(destino: Destino, entrada: JugadorNuevo): Promise<JugadorGuardado> {
    const { usuarioId, equipoId, acceso } = destino;
    const { academiaId } = acceso;
    const fecha = this.fechaValida(entrada.fechaNacimiento);
    const { acudiente } = entrada;

    if (acudiente) {
      this.exigirNinos(acceso, 'No tienes permiso para anotar acudientes');
      if (!normalizarCelular(acudiente.celular)) {
        throw new BadRequestException(`Celular no válido: ${acudiente.celular}`);
      }
    }

    // Uno que ya cumplió su último mes está retirado, aunque nadie lo haya cerrado.
    if (entrada.personaId) await this.ninos.aplicarCierres(hoyLocal(), academiaId);

    const guardado = await this.enEquipo(equipoId, async (tx) => {
      const iguales = entrada.esOtro
        ? []
        : await this.iguales(tx, acceso, equipoId, [{ nombre: entrada.nombre, fecha }]);
      const elegido = entrada.personaId
        ? iguales.find((p) => p.personaId === entrada.personaId)
        : undefined;

      if (entrada.personaId && !elegido) throw new NotFoundException('Ese niño ya no coincide');
      if (elegido && !elegido.vinculable) {
        throw new ForbiddenException(
          'Ese niño es de otro equipo: lo agrega quien tiene todos los equipos a cargo',
        );
      }
      if (!elegido && iguales.length > 0) {
        throw new ConflictException({
          message: `Ya hay un ${entrada.nombre} en tu academia. ¿Es el mismo?`,
          codigo: 'posible_mismo',
          candidatos: iguales,
        });
      }
      if (elegido?.enEsteEquipo && !elegido.retirado)
        throw new ConflictException(`${elegido.nombre} ya está aquí`);

      const fila = elegido
        ? await this.poner(tx, equipoId, elegido.personaId, {
            dorsal: entrada.dorsal ?? null,
            posicion: entrada.posicion ?? null,
            fechaNacimiento: fecha,
          })
        : await this.crearNino(tx, equipoId, entrada, fecha);
      let acudienteId: string | null = null;

      if (elegido?.retirado) {
        this.exigirNinos(acceso, 'Ese niño está retirado: la dirección tiene que reactivarlo');
        await this.ninos.activarEn(tx, academiaId, elegido.personaId, usuarioId);
      }
      if (acudiente) {
        acudienteId = await this.acudientes.anotar(
          tx,
          { academiaId, personaId: fila.personaId },
          acudiente,
          usuarioId,
        );
      }

      return { ...fila, acudienteId };
    });
    const nino = { academiaId, personaId: guardado.personaId };
    // El niño ya quedó: si el enlace falla se saca después desde su ficha.
    const invitacion = guardado.acudienteId
      ? await this.acudientes
          .invitar({ ...nino, acudienteId: guardado.acudienteId }, usuarioId)
          .catch((error: unknown) => {
            this.logger.error('No se pudo sacar la invitación del acudiente', error as Error);
            return null;
          })
      : null;

    return {
      jugadorId: guardado.jugadorId,
      personaId: guardado.personaId,
      nombre: guardado.nombre,
      dorsal: guardado.dorsal,
      acudientes: this.puedeNinos(acceso) ? await this.acudientes.lista(guardado.personaId) : [],
      invitacion,
      acudienteOmitido: Boolean(acudiente) && !guardado.acudienteId,
    };
  }

  private async crearNino(
    tx: Ejecutor,
    equipoId: string,
    entrada: JugadorNuevo,
    fecha: string | null,
  ) {
    const creado = await this.jugadoresService.crear(
      equipoId,
      entrada.nombre,
      entrada.dorsal ?? undefined,
      undefined,
      tx,
      fecha ?? undefined,
    );
    if (entrada.posicion) {
      await tx
        .update(jugadores)
        .set({ posicion: entrada.posicion })
        .where(eq(jugadores.id, creado.id));
    }

    return {
      jugadorId: creado.id,
      personaId: creado.personaId!,
      nombre: creado.nombre,
      dorsal: creado.dorsal,
    };
  }

  /**
   * Pone en el equipo a un niño que ya es de la academia. Si ya había jugado
   * ahí vuelve a su ficha, con sus partidos. Un dorsal pedido tiene que estar
   * libre; el que traía se usa solo si nadie lo tiene. Si ya está (un retirado
   * que se reactiva conserva su lugar), solo cambia lo que se pide.
   */
  async poner(
    tx: Ejecutor,
    equipoId: string,
    personaId: string,
    datos: {
      dorsal?: number | null;
      posicion?: Posicion | null;
      fechaNacimiento?: string | null;
      /** El que tenía donde estaba. */
      dorsalPreferido?: number | null;
    } = {},
  ): Promise<{ jugadorId: string; personaId: string; nombre: string; dorsal: number | null }> {
    const [persona] = await tx.select().from(personas).where(eq(personas.id, personaId));
    const fichas = await tx
      .select()
      .from(jugadores)
      .where(eq(jugadores.personaId, personaId))
      .orderBy(
        desc(jugadores.activo),
        desc(conHistoria(sql`jugadores.id`)),
        desc(jugadores.creadoEn),
      );
    const deAqui = fichas.find((f) => f.equipoId === equipoId);

    // Ya lo pusieron en otro lado: recuperar el equipo archivado no lo devuelve.
    await tx
      .update(jugadores)
      .set({ fueraPorArchivo: false })
      .where(and(eq(jugadores.personaId, personaId), eq(jugadores.fueraPorArchivo, true)));

    const libre = async (dorsal: number | null | undefined) =>
      dorsal !== null &&
      dorsal !== undefined &&
      !(await this.duenoDe(tx, equipoId, dorsal, deAqui?.id));
    let dorsal = datos.dorsal ?? null;

    if (dorsal !== null) {
      const dueno = await this.duenoDe(tx, equipoId, dorsal, deAqui?.id);
      if (dueno) throw dorsalOcupado(dorsal, dueno);
    } else if (deAqui?.activo) {
      ({ dorsal } = deAqui);
    } else {
      for (const candidato of [deAqui?.dorsal, datos.dorsalPreferido]) {
        if (await libre(candidato)) {
          dorsal = candidato ?? null;
          break;
        }
      }
    }

    const modelo = deAqui ?? fichas[0];
    const fechaNueva = persona.fechaNacimiento ? null : (datos.fechaNacimiento ?? null);
    if (fechaNueva) {
      await tx
        .update(personas)
        .set({ fechaNacimiento: fechaNueva })
        .where(eq(personas.id, personaId));
    }
    const valores = {
      nombre: persona.nombre,
      dorsal,
      posicion: datos.posicion ?? modelo?.posicion ?? null,
      fechaNacimiento: fechaNueva ?? modelo?.fechaNacimiento ?? persona.fechaNacimiento,
      pesoKg: modelo?.pesoKg ?? null,
      estaturaCm: modelo?.estaturaCm ?? null,
      activo: true,
      fueraPorArchivo: false,
    };
    const [fila] = deAqui
      ? await tx
          .update(jugadores)
          .set(valores)
          .where(eq(jugadores.id, deAqui.id))
          .returning({ id: jugadores.id })
      : await tx
          .insert(jugadores)
          .values({ equipoId, personaId, ...valores })
          .returning({ id: jugadores.id });

    // Los acudientes ven en el bot por ficha: la nueva hereda los suyos.
    await tx.execute(sql`
      insert into usuarios_jugadores (usuario_id, jugador_id)
      select distinct u.usuario_id, ${fila.id}::uuid from (
        select uj.usuario_id from usuarios_jugadores uj
          join jugadores j on j.id = uj.jugador_id where j.persona_id = ${personaId}
        union
        select ac.usuario_id from acudientes_contacto ac
          where ac.persona_id = ${personaId} and ac.usuario_id is not null
      ) u
      on conflict do nothing`);

    return { jugadorId: fila.id, personaId, nombre: persona.nombre, dorsal };
  }

  // ── Pegar una lista ────────────────────────────────────────────────────

  /** Lee la lista y dice qué falta resolver. No guarda nada. */
  async revisar(usuarioId: string, equipoId: string, texto: string) {
    const { acceso } = await this.destino(usuarioId, equipoId);
    const renglones = leerLista(texto);

    if (renglones.length === 0) {
      throw new BadRequestException('No encontré ningún nombre en la lista');
    }
    if (renglones.length > MAX_LOTE) {
      throw new BadRequestException(`Máximo ${MAX_LOTE} jugadores por lista`);
    }

    const [plantilla, iguales] = await Promise.all([
      this.db.db
        .select({ nombre: jugadores.nombre, dorsal: jugadores.dorsal })
        .from(jugadores)
        .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.activo, true))),
      this.iguales(
        this.db.db,
        acceso,
        equipoId,
        renglones.map((r) => ({ nombre: r.nombre, fecha: r.fechaNacimiento })),
      ),
    ]);
    const duenos = new Map(plantilla.map((j) => [j.dorsal, j.nombre]));
    const vistos = new Set<string>();

    return {
      puedeAcudientes: this.puedeNinos(acceso),
      jugadores: renglones.map((r): RenglonRevisado => {
        const nombre = normalizarNombre(r.nombre);
        const posiblesMismos = iguales.filter((p) =>
          clasificarCoincidencia(p, { nombre: r.nombre, fechaNacimiento: r.fechaNacimiento }),
        );
        const dorsalOcupadoPor = r.dorsal === null ? null : (duenos.get(r.dorsal) ?? null);
        const repetidoEnLista = vistos.has(nombre);
        vistos.add(nombre);
        if (r.dorsal !== null && !dorsalOcupadoPor) duenos.set(r.dorsal, r.nombre);

        return {
          ...r,
          dorsalOcupadoPor,
          posiblesMismos,
          repetidoEnLista,
          listo:
            !dorsalOcupadoPor &&
            !repetidoEnLista &&
            !r.acudienteIncompleto &&
            !r.fechaNoValida &&
            posiblesMismos.length === 0,
        };
      }),
    };
  }

  // ── Traer de otro equipo ───────────────────────────────────────────────

  /** Niños activos de la academia que no están en este equipo. */
  async disponibles(usuarioId: string, equipoId: string) {
    const { acceso } = await this.destino(usuarioId, equipoId);

    return { ninos: await this.traibles(this.db.db, acceso, equipoId) };
  }

  async traer(usuarioId: string, equipoId: string, personaIds: readonly string[]) {
    const { acceso } = await this.destino(usuarioId, equipoId);

    return this.enEquipo(equipoId, async (tx) => {
      const porId = new Map(
        (await this.traibles(tx, acceso, equipoId)).map((n) => [n.personaId, n]),
      );
      const traidos = [];
      for (const personaId of personaIds) {
        const nino = porId.get(personaId);
        // Otra persona pudo traerlo entre tanto: ya quedó donde se quería.
        if (!nino) continue;
        traidos.push(
          await this.poner(tx, equipoId, personaId, { dorsalPreferido: nino.equipos[0]?.dorsal }),
        );
      }
      if (traidos.length === 0) throw new NotFoundException('Esos niños ya no están disponibles');

      return { jugadores: traidos };
    });
  }

  /** Quien no tiene todos los equipos trae solo de los suyos. */
  private async traibles(tx: Ejecutor, acceso: AccesoAcademia, equipoId: string) {
    const ninos = await tx
      .select({ personaId: personas.id, nombre: personas.nombre })
      .from(personas)
      .where(and(eq(personas.academiaId, acceso.academiaId), condicionEstaPersonaActiva()))
      .orderBy(asc(personas.nombre));
    const donde = await this.equiposDe(
      tx,
      ninos.map((n) => n.personaId),
    );

    return ninos
      .map((n) => ({ ...n, equipos: donde.get(n.personaId) ?? [] }))
      .filter(
        (n) =>
          !n.equipos.some((e) => e.id === equipoId) &&
          (acceso.todosLosEquipos || n.equipos.some((e) => acceso.equipoIds.includes(e.id))),
      );
  }

  // ── Sacar y devolver ───────────────────────────────────────────────────

  /** Sale del equipo, no de la academia: se sigue cobrando y sus partidos quedan. */
  async sacar(usuarioId: string, equipoId: string, jugadorId: string): Promise<void> {
    await this.destino(usuarioId, equipoId);
    if (!(await this.jugadoresService.desactivar(equipoId, jugadorId))) {
      throw new NotFoundException('Jugador no encontrado');
    }
  }

  async devolver(usuarioId: string, equipoId: string, jugadorId: string) {
    await this.destino(usuarioId, equipoId);

    return this.enEquipo(equipoId, async (tx) => {
      const [ficha] = await tx
        .select({
          personaId: jugadores.personaId,
          estado: personas.estado,
          hasta: personas.inactivacionProgramadaPara,
        })
        .from(jugadores)
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, equipoId)));

      if (!ficha?.personaId || ficha.estado === 'archivado') {
        throw new NotFoundException('Jugador no encontrado');
      }
      if (!personaActivaEn(ficha.estado, ficha.hasta)) {
        throw new ConflictException({
          message: 'Está retirado de la academia: reactívalo primero en su ficha',
          codigo: 'retirado',
        });
      }

      return this.poner(tx, equipoId, ficha.personaId);
    });
  }

  /** «Ya no están en el equipo»: los que sacaron y los retirados de la academia. */
  async salieron(usuarioId: string, equipoId: string) {
    await this.destino(usuarioId, equipoId);
    const deLaPersona = sql`partition by ${jugadores.personaId}`;
    const fichas = this.db.db
      .select({
        jugadorId: sql<string>`${jugadores.id}`.as('jugador_id'),
        personaId: sql<string>`${personas.id}`.as('persona_id'),
        nombre: jugadores.nombre,
        dorsal: jugadores.dorsal,
        estado: personas.estado,
        hasta: personas.inactivacionProgramadaPara,
        fuera: sql<boolean>`(not ${jugadores.activo} or not (${condicionEstaPersonaActiva()}))`.as(
          'fuera',
        ),
        // La misma que escoge `poner`: si tiene una activa, manda esa.
        orden: sql<number>`row_number() over (${deLaPersona} order by ${jugadores.activo} desc,
          ${conHistoria(sql`jugadores.id`)} desc, ${jugadores.creadoEn} desc)`.as('orden'),
      })
      .from(jugadores)
      .innerJoin(personas, eq(personas.id, jugadores.personaId))
      .where(and(eq(jugadores.equipoId, equipoId), ne(personas.estado, 'archivado')))
      .as('fichas');
    const filas = await this.db.db
      .select({
        jugadorId: fichas.jugadorId,
        personaId: fichas.personaId,
        nombre: fichas.nombre,
        dorsal: fichas.dorsal,
        estado: fichas.estado,
        hasta: fichas.hasta,
      })
      .from(fichas)
      .where(and(eq(fichas.orden, 1), fichas.fuera))
      .orderBy(asc(fichas.nombre));

    return {
      jugadores: filas.map(({ estado, hasta, ...j }) => ({
        ...j,
        retirado: !personaActivaEn(estado, hasta),
      })),
    };
  }

  // ── Editar a un niño ───────────────────────────────────────────────────

  async edicion(usuarioId: string, academiaId: string, personaId: string) {
    const { acceso, persona, suyos } = await this.paraEditar(usuarioId, academiaId, personaId);
    const todos = await this.db.db
      .select({ id: equipos.id, nombre: equipos.nombre })
      .from(equipos)
      .where(and(eq(equipos.academiaId, academiaId), isNull(equipos.archivadoEn)))
      .orderBy(asc(equipos.nombre));
    const donde = new Set(suyos.map((e) => e.id));

    return {
      personaId,
      nombre: persona.nombre,
      fechaNacimiento: this.nacimiento(persona, suyos),
      posicion: suyos.find((e) => e.posicion)?.posicion ?? null,
      equipos: suyos.map((e) => ({
        id: e.id,
        nombre: e.nombre,
        jugadorId: e.jugadorId,
        dorsal: e.dorsal,
        editable: this.edita(acceso, e.id),
      })),
      otrosEquipos: todos.filter((e) => !donde.has(e.id) && this.edita(acceso, e.id)),
      puedeAcudientes: this.puedeNinos(acceso),
      puedeRetirar: this.puedeNinos(acceso),
    };
  }

  async editar(
    usuarioId: string,
    academiaId: string,
    personaId: string,
    cambios: {
      nombre?: string;
      posicion?: Posicion | null;
      fechaNacimiento?: string | null;
      dorsales?: { equipoId: string; dorsal: number | null }[];
    },
  ) {
    const { acceso, persona, suyos } = await this.paraEditar(usuarioId, academiaId, personaId);
    await this.acceso.validarEscrituraAcademia(
      academiaId,
      'equipo',
      suyos.map((e) => e.id),
    );
    // La que ya tenía se acepta como está, aunque hoy no pasara la revisión.
    const fecha =
      cambios.fechaNacimiento === undefined ||
      cambios.fechaNacimiento === this.nacimiento(persona, suyos)
        ? undefined
        : this.fechaValida(cambios.fechaNacimiento);
    const dorsales = cambios.dorsales ?? [];
    for (const { equipoId } of dorsales) {
      if (!suyos.some((e) => e.id === equipoId) || !this.edita(acceso, equipoId)) {
        throw new NotFoundException('Ese niño no está en ese equipo');
      }
    }

    await this.traducir(() =>
      this.db.db.transaction(async (tx) => {
        const datos = {
          ...(cambios.nombre !== undefined ? { nombre: cambios.nombre } : {}),
          ...(fecha !== undefined ? { fechaNacimiento: fecha } : {}),
        };
        if (Object.keys(datos).length > 0) {
          await tx.update(personas).set(datos).where(eq(personas.id, personaId));
          // El nombre y la fecha son del niño, no de cada equipo.
          await tx.update(jugadores).set(datos).where(eq(jugadores.personaId, personaId));
        }
        if (cambios.posicion !== undefined) {
          const editables = suyos.filter((e) => this.edita(acceso, e.id)).map((e) => e.jugadorId);
          if (editables.length > 0) {
            await tx
              .update(jugadores)
              .set({ posicion: cambios.posicion })
              .where(inArray(jugadores.id, editables));
          }
        }
        for (const { equipoId, dorsal } of dorsales) {
          const { jugadorId } = suyos.find((e) => e.id === equipoId)!;
          const dueno =
            dorsal === null ? null : await this.duenoDe(tx, equipoId, dorsal, jugadorId);
          if (dorsal !== null && dueno) throw dorsalOcupado(dorsal, dueno);
          await tx.update(jugadores).set({ dorsal }).where(eq(jugadores.id, jugadorId));
        }
      }),
    );
    for (const e of suyos) await this.cache.invalidar(clavePlantillaActiva(e.id));

    return this.edicion(usuarioId, academiaId, personaId);
  }

  /** En las fichas viejas la fecha puede estar solo en la del equipo. */
  private nacimiento(
    persona: { fechaNacimiento: string | null },
    suyos: readonly { nace: string | null }[],
  ): string | null {
    return persona.fechaNacimiento ?? suyos.find((e) => e.nace)?.nace ?? null;
  }

  /** Quien edita alguno de sus equipos, o todos. */
  private async paraEditar(usuarioId: string, academiaId: string, personaId: string) {
    const acceso = await this.acceso.exigirPermiso(usuarioId, academiaId, 'equipos_editar');
    const [persona] = await this.db.db
      .select({ nombre: personas.nombre, fechaNacimiento: personas.fechaNacimiento })
      .from(personas)
      .where(
        and(
          eq(personas.id, personaId),
          eq(personas.academiaId, academiaId),
          ne(personas.estado, 'archivado'),
        ),
      );
    const suyos = await this.db.db
      .select({
        id: equipos.id,
        nombre: equipos.nombre,
        jugadorId: jugadores.id,
        dorsal: jugadores.dorsal,
        posicion: jugadores.posicion,
        nace: jugadores.fechaNacimiento,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(
        and(
          eq(jugadores.personaId, personaId),
          eq(jugadores.activo, true),
          isNull(equipos.archivadoEn),
        ),
      )
      .orderBy(asc(equipos.nombre));

    if (!persona || (!acceso.todosLosEquipos && !suyos.some((e) => this.edita(acceso, e.id)))) {
      throw new NotFoundException('Niño no encontrado');
    }

    return { acceso, persona, suyos };
  }

  // ── Común ──────────────────────────────────────────────────────────────

  private async destino(usuarioId: string, equipoId: string): Promise<Destino> {
    const { academiaId } = await this.acceso.exigirEquipo(usuarioId, equipoId, 'editor');
    await this.acceso.validarEscrituraAcademia(academiaId, 'equipo', equipoId);
    const acceso = await this.acceso.exigirAcademia(usuarioId, academiaId, 'viewer');

    return { usuarioId, equipoId, acceso };
  }

  private edita(acceso: AccesoAcademia, equipoId: string): boolean {
    return acceso.todosLosEquipos || cumpleRol(acceso.rolPorEquipo[equipoId] ?? 'viewer', 'editor');
  }

  private puedeNinos(acceso: AccesoAcademia): boolean {
    return acceso.permisos.includes('ninos_editar');
  }

  private exigirNinos(acceso: AccesoAcademia, mensaje: string): void {
    if (!this.puedeNinos(acceso)) throw new ForbiddenException(mensaje);
  }

  /** Una escritura en la plantilla: con el equipo quieto y sin que lo archiven a la mitad. */
  private async enEquipo<T>(equipoId: string, hacer: (tx: Ejecutor) => Promise<T>): Promise<T> {
    const res = await this.traducir(() =>
      this.db.db.transaction(async (tx) => {
        const [equipo] = await tx
          .select({ archivadoEn: equipos.archivadoEn })
          .from(equipos)
          .where(eq(equipos.id, equipoId))
          .for('update');
        if (!equipo) throw new NotFoundException('Equipo no encontrado');
        if (equipo.archivadoEn) throw equipoArchivado();

        return hacer(tx);
      }),
    );
    await this.cache.invalidar(clavePlantillaActiva(equipoId));

    return res;
  }

  private async traducir<T>(hacer: () => Promise<T>): Promise<T> {
    try {
      return await hacer();
    } catch (error) {
      if (error instanceof DorsalOcupadoError) throw dorsalOcupado(error.dorsal, error.ocupadoPor);
      // El bot lo tomó entre que se miró y se guardó.
      if (esDorsalRepetido(error)) {
        throw new ConflictException({
          message: 'Ese dorsal se acaba de ocupar. Escoge otro',
          codigo: 'dorsal_ocupado',
        });
      }
      throw error;
    }
  }

  private fechaValida(fecha: string | null | undefined): string | null {
    if (!fecha) return null;
    const hoy = hoyLocal();
    const edad = esFechaReal(fecha) && fecha <= hoy ? edadEn(fecha, hoy) : -1;
    if (edad < EDAD_MINIMA || edad > EDAD_MAXIMA) {
      throw new BadRequestException(
        `Revisa la fecha de nacimiento: debe tener entre ${EDAD_MINIMA} y ${EDAD_MAXIMA} años`,
      );
    }

    return fecha;
  }

  private async duenoDe(
    tx: Ejecutor,
    equipoId: string,
    dorsal: number,
    menos?: string,
  ): Promise<string | null> {
    const [fila] = await tx
      .select({ nombre: jugadores.nombre })
      .from(jugadores)
      .where(
        and(
          eq(jugadores.equipoId, equipoId),
          eq(jugadores.activo, true),
          eq(jugadores.dorsal, dorsal),
          menos ? ne(jugadores.id, menos) : undefined,
        ),
      )
      .limit(1);

    return fila?.nombre ?? null;
  }

  /** Niños de la academia que podrían ser alguno de esos, estén o no en un equipo. */
  private async iguales(
    tx: Ejecutor,
    acceso: AccesoAcademia,
    equipoId: string,
    buscados: readonly { nombre: string; fecha: string | null }[],
  ): Promise<PosibleMismo[]> {
    const ninos = await tx
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        fechaNacimiento: personas.fechaNacimiento,
        estado: personas.estado,
        hasta: personas.inactivacionProgramadaPara,
      })
      .from(personas)
      .where(and(eq(personas.academiaId, acceso.academiaId), ne(personas.estado, 'archivado')));
    const coinciden = ninos.filter((n) =>
      buscados.some((b) =>
        clasificarCoincidencia(n, { nombre: b.nombre, fechaNacimiento: b.fecha }),
      ),
    );
    const donde = await this.equiposDe(
      tx,
      coinciden.map((n) => n.personaId),
    );

    // Los que ya pasaron por este equipo también son suyos: puede devolverlos.
    const deAqui = new Set(
      coinciden.length === 0 || acceso.todosLosEquipos
        ? []
        : (
            await tx
              .select({ personaId: jugadores.personaId })
              .from(jugadores)
              .where(
                and(
                  eq(jugadores.equipoId, equipoId),
                  inArray(
                    jugadores.personaId,
                    coinciden.map((n) => n.personaId),
                  ),
                ),
              )
          ).map((f) => f.personaId),
    );

    return coinciden.map(({ estado, hasta, ...n }) => {
      const suyos = donde.get(n.personaId) ?? [];
      const vinculable =
        acceso.todosLosEquipos ||
        deAqui.has(n.personaId) ||
        suyos.some((e) => acceso.equipoIds.includes(e.id));

      return {
        ...n,
        fechaNacimiento: vinculable ? n.fechaNacimiento : null,
        retirado: vinculable && !personaActivaEn(estado, hasta),
        enEsteEquipo: suyos.some((e) => e.id === equipoId),
        equipos: vinculable ? suyos : [],
        vinculable,
      };
    });
  }

  private async equiposDe(tx: Ejecutor, personaIds: readonly string[]) {
    const mapa = new Map<string, { id: string; nombre: string; dorsal: number | null }[]>();
    if (personaIds.length === 0) return mapa;
    const filas = await tx
      .select({
        personaId: jugadores.personaId,
        id: equipos.id,
        nombre: equipos.nombre,
        dorsal: jugadores.dorsal,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(inArray(jugadores.personaId, [...personaIds]), eq(jugadores.activo, true)))
      .orderBy(asc(equipos.nombre));
    for (const { personaId, ...e } of filas) {
      if (personaId) mapa.set(personaId, [...(mapa.get(personaId) ?? []), e]);
    }

    return mapa;
  }
}
