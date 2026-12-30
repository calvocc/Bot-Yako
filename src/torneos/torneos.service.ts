import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { soloAcademias } from '../academias/tipo';
import { TypedConfigService } from '../config/config.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  equipos,
  organizadorCobrosTorneo,
  organizadores,
  partidos,
  torneoCategorias,
  torneoCodigos,
  torneoCodigosCanjes,
  torneoFases,
  torneoGrupos,
  torneoGruposEquipos,
  torneoInscripciones,
  torneoInscripcionesPagos,
  torneoInvitaciones,
  torneoPartidos,
  torneoPlantillas,
  torneos,
  torneoSedesCanchas,
  usuariosOrganizadores,
  usuariosTorneos,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { generarCodigo, normalizarCodigo } from '../invitaciones/invitaciones.service';
import { MembresiasService } from '../identidad/membresias.service';
import { hoyLocal } from '../partidos/fechas';
import {
  fechasDisponibles,
  normalizarDiasJuego,
  type OrigenFechas,
} from './calendario/disponibilidad';
import { textos } from '../textos/torneos';
import { anularCobroTorneoEn, parametrosAliadosDe, reevaluarCobroTorneoEn } from './aliados/cobros';
import { type Compartir, compartirInvitacion } from './compartir';
import { clasificarInvitacion, inscripcionActiva } from './invitaciones-academia';
import {
  avisoDeInscritos,
  calcularEsquema,
  COPAS,
  type EquipoReparto,
  erroresDeReparto,
  type Esquema,
  type Formato,
  formatoDesdePlantilla,
  formatoSchema,
  nombreCopa,
  plantillaDesdeFormato,
  plantillaSchema,
  type ReglasPlantilla,
  repartir,
  type Sugerencia,
  sugerirFormato,
} from './formato';

/** Roles del torneo, de menor a mayor (§3). El de organizador se deriva. */
export type RolTorneo = 'planillero' | 'staff' | 'organizador';
const NIVEL: Record<RolTorneo, number> = { planillero: 0, staff: 1, organizador: 2 };

export type Torneo = typeof torneos.$inferSelect;
type EstadoInscripcion = (typeof torneoInscripciones.$inferSelect)['estado'];
export type AccionEnLote = 'confirmar' | 'quitar_confirmacion' | 'no_participa' | 'pagar';
export type MotivoSaltada =
  'sin_cambio' | 'falta_pago' | 'cupo_completo' | 'al_dia' | 'no_participa';
/** Lista de uuids para `in (...)` en SQL crudo. */
const listaSql = (ids: string[]) =>
  sql`(${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )})`;

export interface Dueno {
  academiaId?: string | null;
  organizadorId?: string | null;
}

export interface DatosTorneo {
  nombre?: string;
  descripcion?: string | null;
  fechaInicio?: string | null;
  fechaFin?: string | null;
  diasJuego?: string[] | null;
  reglamento?: string | null;
  premiacion?: string | null;
  instruccionesPago?: string | null;
  inscripcionAbierta?: boolean;
  paginaPublica?: boolean;
  mostrarJugadoresPublico?: boolean;
  estado?: 'borrador' | 'inscripcion' | 'cancelado';
  /** Plantilla con la que arrancan en el paso 3 las categorías sin formato. */
  plantillaId?: string | null;
}

export interface DatosCategoria {
  nombre?: string;
  anioNacimientoDesde?: number | null;
  anioNacimientoHasta?: number | null;
  cupo?: number | null;
  valorInscripcion?: number;
  cantidadTiempos?: number;
  minutosPorTiempo?: number;
  soloAlDia?: boolean;
  inscripcionCerrada?: boolean;
  pasoActual?: number;
}

export interface EquipoInvitado {
  nombreEquipo: string;
  academiaId?: string | null;
  /**
   * Un equipo de Yako de la academia organizadora: entra vinculado y sin
   * invitación que responder (la organizadora no se invita a sí misma).
   */
  equipoId?: string | null;
  categoriaIds: string[];
  contactoNombre?: string | null;
  contactoCelular?: string | null;
  contactoCorreo?: string | null;
}

export interface InvitacionCreada {
  id: string;
  nombreEquipo: string;
  enlace: string;
  compartir: Compartir;
}

export interface FilaInscripcion {
  id: string;
  categoriaId: string;
  nombreEquipo: string;
  academiaId: string | null;
  equipoId: string | null;
  origen: string;
  estado: EstadoInscripcion;
  siembra: number | null;
  valorInscripcion: number;
  pagado: number;
  saldo: number;
  confirmadaEn: Date | null;
  invitacion: {
    id: string;
    estado: string;
    contactoNombre: string | null;
    contactoCelular: string | null;
    contactoCorreo: string | null;
    enlace: string;
  } | null;
}

export interface OpcionConEsquema {
  plantilla: string;
  titulo: string;
  formato: Formato;
  partidos: number;
  fechas: number;
  minimoPartidosPorEquipo: number;
  cabe: boolean | null;
  motivo: string | null;
  esquema: Esquema;
}

const ESTADOS_SIN_CUPO: EstadoInscripcion[] = ['no_participa', 'retirada', 'descalificada'];

/** Un PATCH sin ningún campo: no hay nada que escribir (Drizzle falla con un `set` vacío). */
const sinCambios = (datos: object): boolean => Object.values(datos).every((v) => v === undefined);

/**
 * Campeonatos, pasos 1 y 2 (`docs/plan-torneos-saas.md` §5 y §12), más la
 * sugerencia de formato y las plantillas. Los permisos se resuelven acá:
 * organizador = admin de la academia organizadora o miembro de la cuenta
 * de organizador; staff y planillero = `usuarios_torneos`.
 */
@Injectable()
export class TorneosService {
  private readonly logger = new Logger(TorneosService.name);

  constructor(
    private readonly db: DbService,
    private readonly membresias: MembresiasService,
    private readonly config: TypedConfigService,
    @Optional() private readonly notificador?: NotificadorService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  // ---------- Permisos ----------

  private async esMiembroOrganizador(usuarioId: string, organizadorId: string): Promise<boolean> {
    const [fila] = await this.db.db
      .select({ u: usuariosOrganizadores.usuarioId })
      .from(usuariosOrganizadores)
      .where(
        and(
          eq(usuariosOrganizadores.usuarioId, usuarioId),
          eq(usuariosOrganizadores.organizadorId, organizadorId),
        ),
      )
      .limit(1);
    return !!fila;
  }

  /** ¿Puede administrar lo de este dueño (academia u organizador)? */
  async exigirDueno(usuarioId: string, dueno: Dueno, escritura: boolean): Promise<void> {
    if (!!dueno.academiaId === !!dueno.organizadorId) {
      throw new BadRequestException('Indica la academia o la cuenta de organizador, solo una');
    }
    if (dueno.academiaId) {
      if (!(await this.membresias.esAdminDeAcademia(usuarioId, dueno.academiaId))) {
        throw new NotFoundException('Academia no encontrada');
      }
      if (escritura) {
        const bloqueo = await this.membresias.bloqueoInvitada(dueno.academiaId, 'general');
        if (bloqueo) {
          throw new ForbiddenException({
            message: bloqueo.mensaje,
            codigo: bloqueo.codigo,
            etapa: bloqueo.etapa,
          });
        }
        if (await this.membresias.academiaEnSoloLectura(dueno.academiaId)) {
          throw new ForbiddenException(
            'La academia está en solo lectura hasta pagar la factura de Yako',
          );
        }
      }
      return;
    }
    const organizadorId = dueno.organizadorId as string;
    if (!(await this.esMiembroOrganizador(usuarioId, organizadorId))) {
      throw new NotFoundException('Cuenta de organizador no encontrada');
    }
    if (escritura) {
      const [org] = await this.db.db
        .select({ estado: organizadores.estado })
        .from(organizadores)
        .where(eq(organizadores.id, organizadorId));
      if (org?.estado === 'solo_lectura') {
        throw new ForbiddenException('La cuenta de organizador está en solo lectura');
      }
    }
  }

  async rolEnTorneo(usuarioId: string, torneo: Torneo): Promise<RolTorneo | null> {
    if (
      torneo.academiaOrganizadoraId &&
      (await this.membresias.esAdminDeAcademia(usuarioId, torneo.academiaOrganizadoraId))
    ) {
      return 'organizador';
    }
    if (
      torneo.organizadorId &&
      (await this.esMiembroOrganizador(usuarioId, torneo.organizadorId))
    ) {
      return 'organizador';
    }
    const [fila] = await this.db.db
      .select({ rol: usuariosTorneos.rol })
      .from(usuariosTorneos)
      .where(and(eq(usuariosTorneos.usuarioId, usuarioId), eq(usuariosTorneos.torneoId, torneo.id)))
      .limit(1);
    return fila?.rol ?? null;
  }

  /**
   * Exige un rol mínimo en el torneo. Sin rol responde 404 (no revela que
   * existe); con rol menor, 403. Para escribir, además, que el dueño no esté
   * en solo lectura y que el torneo no esté cancelado ni finalizado.
   */
  async exigir(
    usuarioId: string,
    torneoId: string,
    minimo: RolTorneo,
    escritura = false,
  ): Promise<{ torneo: Torneo; rol: RolTorneo }> {
    const [torneo] = await this.db.db.select().from(torneos).where(eq(torneos.id, torneoId));
    const rol = torneo ? await this.rolEnTorneo(usuarioId, torneo) : null;
    if (!torneo || !rol) throw new NotFoundException('Torneo no encontrado');
    if (NIVEL[rol] < NIVEL[minimo]) throw new ForbiddenException('No tienes permiso para esto');
    if (escritura) {
      await this.exigirDuenoActivo(torneo);
      if (torneo.estado === 'cancelado' || torneo.estado === 'finalizado') {
        throw new ConflictException('El torneo está cancelado o finalizado');
      }
    }
    return { torneo, rol };
  }

  /** 403 si la academia o la cuenta de organizador dueña del torneo está en solo lectura. */
  private async exigirDuenoActivo(
    torneo: Pick<Torneo, 'academiaOrganizadoraId' | 'organizadorId'>,
    tx: EjecutorDb = this.db.db,
  ): Promise<void> {
    if (torneo.academiaOrganizadoraId) {
      const bloqueo = await this.membresias.bloqueoInvitada(
        torneo.academiaOrganizadoraId,
        'general',
      );
      if (bloqueo) {
        throw new ForbiddenException({
          message: bloqueo.mensaje,
          codigo: bloqueo.codigo,
          etapa: bloqueo.etapa,
        });
      }
      if (await this.membresias.academiaEnSoloLectura(torneo.academiaOrganizadoraId)) {
        throw new ForbiddenException(
          'La academia organizadora está en solo lectura hasta pagar la factura de Yako',
        );
      }
      return;
    }
    if (torneo.organizadorId) {
      const [org] = await tx
        .select({ estado: organizadores.estado })
        .from(organizadores)
        .where(eq(organizadores.id, torneo.organizadorId));
      if (org?.estado === 'solo_lectura') {
        throw new ForbiddenException('La cuenta de organizador está en solo lectura');
      }
    }
  }

  // ---------- Paso 1: torneo, sedes y canchas, categorías ----------

  async listar(usuarioId: string) {
    const admin = await this.membresias.academiasQueAdministra(usuarioId);
    const orgs = await this.db.db
      .select({ id: usuariosOrganizadores.organizadorId })
      .from(usuariosOrganizadores)
      .where(eq(usuariosOrganizadores.usuarioId, usuarioId));
    const staff = await this.db.db
      .select({ id: usuariosTorneos.torneoId, rol: usuariosTorneos.rol })
      .from(usuariosTorneos)
      .where(eq(usuariosTorneos.usuarioId, usuarioId));

    const condiciones = [
      admin.length
        ? inArray(
            torneos.academiaOrganizadoraId,
            admin.map((a) => a.academiaId),
          )
        : undefined,
      orgs.length
        ? inArray(
            torneos.organizadorId,
            orgs.map((o) => o.id),
          )
        : undefined,
      staff.length
        ? inArray(
            torneos.id,
            staff.map((s) => s.id),
          )
        : undefined,
    ].filter((c) => c !== undefined);
    if (!condiciones.length) return [];

    const filas = await this.db.db
      .select()
      .from(torneos)
      .where(or(...condiciones))
      .orderBy(desc(torneos.creadoEn));
    // El rol sale de las tres consultas de arriba, sin volver a la base por torneo.
    const academiasAdmin = new Set(admin.map((a) => a.academiaId));
    const orgsMiembro = new Set(orgs.map((o) => o.id));
    const rolStaff = new Map(staff.map((s) => [s.id, s.rol]));
    return filas.map((t) => ({
      ...this.vistaTorneo(t),
      rol:
        (t.academiaOrganizadoraId && academiasAdmin.has(t.academiaOrganizadoraId)) ||
        (t.organizadorId && orgsMiembro.has(t.organizadorId))
          ? ('organizador' as const)
          : (rolStaff.get(t.id) ?? null),
    }));
  }

  private vistaTorneo(t: Torneo) {
    return {
      id: t.id,
      nombre: t.nombre,
      descripcion: t.descripcion,
      academiaOrganizadoraId: t.academiaOrganizadoraId,
      organizadorId: t.organizadorId,
      fechaInicio: t.fechaInicio,
      fechaFin: t.fechaFin,
      diasJuego: t.diasJuego,
      reglamento: t.reglamento,
      premiacion: t.premiacion,
      instruccionesPago: t.instruccionesPago,
      inscripcionAbierta: t.inscripcionAbierta,
      paginaPublica: t.paginaPublica,
      mostrarJugadoresPublico: t.mostrarJugadoresPublico,
      slugPublico: t.slugPublico,
      estado: t.estado,
      copiadoDeTorneoId: t.copiadoDeTorneoId,
      plantillaId: t.plantillaId,
      creadoEn: t.creadoEn,
    };
  }

  private validarFechas(inicio?: string | null, fin?: string | null): void {
    if (inicio && fin && fin < inicio) {
      throw new BadRequestException('La fecha de fin no puede ser antes de la de inicio');
    }
  }

  async crear(
    usuarioId: string,
    dueno: Dueno,
    datos: DatosTorneo & { nombre: string },
    desdeTorneoId?: string,
    desdePlantillaId?: string,
  ) {
    if (desdeTorneoId && desdePlantillaId) {
      throw new BadRequestException('Elige un torneo anterior o una plantilla, no los dos');
    }
    await this.exigirDueno(usuarioId, dueno, true);
    this.validarFechas(datos.fechaInicio, datos.fechaFin);
    const origen = desdeTorneoId
      ? (await this.exigir(usuarioId, desdeTorneoId, 'organizador')).torneo
      : null;
    // La plantilla elegida, o la del torneo copiado si sigue siendo del mismo dueño.
    const plantillaId = desdePlantillaId
      ? await this.plantillaDelDueno(usuarioId, desdePlantillaId, dueno)
      : origen?.plantillaId
        ? await this.plantillaDelDueno(usuarioId, origen.plantillaId, dueno).catch(() => null)
        : null;

    return this.db.db.transaction(async (tx) => {
      const [torneo] = await tx
        .insert(torneos)
        .values({
          nombre: datos.nombre.trim(),
          descripcion: datos.descripcion ?? origen?.descripcion ?? null,
          academiaOrganizadoraId: dueno.academiaId ?? null,
          organizadorId: dueno.organizadorId ?? null,
          fechaInicio: datos.fechaInicio ?? null,
          fechaFin: datos.fechaFin ?? null,
          // Vacío o sin enviar: se copian los del torneo de origen, como el reglamento.
          diasJuego: normalizarDiasJuego(datos.diasJuego) ?? origen?.diasJuego ?? null,
          reglamento: datos.reglamento ?? origen?.reglamento ?? null,
          premiacion: datos.premiacion ?? origen?.premiacion ?? null,
          instruccionesPago: datos.instruccionesPago ?? origen?.instruccionesPago ?? null,
          inscripcionAbierta: datos.inscripcionAbierta ?? false,
          copiadoDeTorneoId: origen?.id ?? null,
          plantillaId,
          slugPublico: randomBytes(9).toString('base64url'),
          creadoPor: usuarioId,
        })
        .returning();

      if (dueno.organizadorId) {
        const monto = this.config.get('TORNEO_PRECIO_ORGANIZADOR');
        await tx
          .insert(organizadorCobrosTorneo)
          .values({
            organizadorId: dueno.organizadorId,
            torneoId: torneo.id,
            monto,
            estado: monto === 0 ? 'gratis' : 'pendiente',
            motivoGratis: monto === 0 ? 'precio_cero' : null,
          })
          .onConflictDoNothing();
      }

      if (origen) await this.copiarDesde(tx, origen.id, torneo.id);
      return this.vistaTorneo(torneo);
    });
  }

  /**
   * Copia de un torneo anterior: sedes y canchas, categorías con su valor y
   * el formato de cada una. Nunca fechas, equipos ni resultados; el torneo
   * anterior no cambia.
   */
  private async copiarDesde(tx: EjecutorDb, origenId: string, destinoId: string): Promise<void> {
    const canchas = await tx
      .select()
      .from(torneoSedesCanchas)
      .where(eq(torneoSedesCanchas.torneoId, origenId));
    if (canchas.length) {
      await tx.insert(torneoSedesCanchas).values(
        canchas.map((c) => ({
          torneoId: destinoId,
          sede: c.sede,
          direccion: c.direccion,
          cancha: c.cancha,
          disponibilidad: c.disponibilidad,
          orden: c.orden,
        })),
      );
    }
    const categorias = await tx
      .select()
      .from(torneoCategorias)
      .where(eq(torneoCategorias.torneoId, origenId))
      .orderBy(
        asc(torneoCategorias.orden),
        asc(torneoCategorias.creadoEn),
        asc(torneoCategorias.id),
      );
    // En una transacción todas comparten `creado_en`: el orden va explícito.
    for (const [i, c] of categorias.entries()) {
      const [nueva] = await tx
        .insert(torneoCategorias)
        .values({
          torneoId: destinoId,
          nombre: c.nombre,
          anioNacimientoDesde: c.anioNacimientoDesde,
          anioNacimientoHasta: c.anioNacimientoHasta,
          cupo: c.cupo,
          valorInscripcion: c.valorInscripcion,
          cantidadTiempos: c.cantidadTiempos,
          minutosPorTiempo: c.minutosPorTiempo,
          soloAlDia: c.soloAlDia,
          orden: i,
        })
        .returning({ id: torneoCategorias.id });
      const fases = await tx.select().from(torneoFases).where(eq(torneoFases.categoriaId, c.id));
      if (fases.length) {
        await tx.insert(torneoFases).values(
          fases.map((f) => ({
            categoriaId: nueva.id,
            orden: f.orden,
            tipo: f.tipo,
            copaOrden: f.copaOrden,
            copaNombre: f.copaNombre,
            // Los equipos no se copian: tampoco el reparto ni la foto de inscritos.
            config: { ...(f.config as object), reparto: undefined, inscritos: undefined },
          })),
        );
      }
    }
  }

  async detalle(usuarioId: string, torneoId: string) {
    const { torneo, rol } = await this.exigir(usuarioId, torneoId, 'planillero');
    const [categorias, canchas, conteos] = await Promise.all([
      this.db.db
        .select()
        .from(torneoCategorias)
        .where(eq(torneoCategorias.torneoId, torneoId))
        .orderBy(asc(torneoCategorias.orden), asc(torneoCategorias.creadoEn)),
      this.db.db
        .select()
        .from(torneoSedesCanchas)
        .where(eq(torneoSedesCanchas.torneoId, torneoId))
        .orderBy(asc(torneoSedesCanchas.orden), asc(torneoSedesCanchas.sede)),
      this.db.db
        .select({
          categoriaId: torneoInscripciones.categoriaId,
          estado: torneoInscripciones.estado,
          n: count(),
        })
        .from(torneoInscripciones)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
        .where(eq(torneoCategorias.torneoId, torneoId))
        .groupBy(torneoInscripciones.categoriaId, torneoInscripciones.estado),
    ]);
    const cuantos = (cid: string, estado: EstadoInscripcion) =>
      conteos.find((c) => c.categoriaId === cid && c.estado === estado)?.n ?? 0;

    return {
      torneo: this.vistaTorneo(torneo),
      rol,
      sedesCanchas: canchas.map((c) => ({
        id: c.id,
        sede: c.sede,
        direccion: c.direccion,
        cancha: c.cancha,
        disponibilidad: c.disponibilidad,
      })),
      categorias: categorias.map((c) => ({
        ...this.vistaCategoria(c),
        confirmados: cuantos(c.id, 'confirmada'),
        pendientes: cuantos(c.id, 'pendiente'),
      })),
    };
  }

  private vistaCategoria(c: typeof torneoCategorias.$inferSelect) {
    return {
      id: c.id,
      nombre: c.nombre,
      anioNacimientoDesde: c.anioNacimientoDesde,
      anioNacimientoHasta: c.anioNacimientoHasta,
      cupo: c.cupo,
      valorInscripcion: c.valorInscripcion,
      cantidadTiempos: c.cantidadTiempos,
      minutosPorTiempo: c.minutosPorTiempo,
      pasoActual: c.pasoActual,
      inscripcionCerrada: c.inscripcionCerrada,
      soloAlDia: c.soloAlDia,
    };
  }

  async actualizar(usuarioId: string, torneoId: string, datos: DatosTorneo) {
    const { torneo } = await this.exigir(usuarioId, torneoId, 'organizador', true);
    if (datos.plantillaId) {
      await this.plantillaDelDueno(usuarioId, datos.plantillaId, {
        academiaId: torneo.academiaOrganizadoraId,
        organizadorId: torneo.organizadorId,
      });
    }
    this.validarFechas(
      datos.fechaInicio === undefined ? torneo.fechaInicio : datos.fechaInicio,
      datos.fechaFin === undefined ? torneo.fechaFin : datos.fechaFin,
    );
    const empezo = torneo.estado !== 'borrador' && torneo.estado !== 'inscripcion';
    if (empezo && (datos.estado === 'borrador' || datos.estado === 'inscripcion')) {
      throw new ConflictException('El torneo ya empezó');
    }
    const fila = await this.db.db.transaction(async (tx) => {
      const [actualizado] = await tx
        .update(torneos)
        .set({
          ...datos,
          nombre: datos.nombre?.trim(),
          diasJuego:
            datos.diasJuego === undefined ? undefined : normalizarDiasJuego(datos.diasJuego),
          actualizadoEn: new Date(),
        })
        .where(eq(torneos.id, torneoId))
        .returning();

      // Al cancelar se anula el cobro de Yako y, si se pagó con créditos, se devuelven.
      if (actualizado.estado === 'cancelado' && actualizado.organizadorId) {
        await anularCobroTorneoEn(tx, torneoId, usuarioId);
      }

      return actualizado;
    });
    return this.vistaTorneo(fila);
  }

  async agregarCanchas(
    usuarioId: string,
    torneoId: string,
    sede: string,
    canchas: string[],
    direccion?: string | null,
  ) {
    await this.exigir(usuarioId, torneoId, 'staff', true);
    const nombres = [...new Set(canchas.map((c) => c.trim()).filter(Boolean))];
    if (!nombres.length) throw new BadRequestException('Agrega al menos una cancha');
    const filas = await this.db.db
      .insert(torneoSedesCanchas)
      .values(
        nombres.map((cancha, i) => ({
          torneoId,
          sede: sede.trim(),
          direccion: direccion ?? null,
          cancha,
          orden: i,
        })),
      )
      .onConflictDoNothing()
      .returning();
    return filas.map((c) => ({ id: c.id, sede: c.sede, direccion: c.direccion, cancha: c.cancha }));
  }

  async quitarCancha(usuarioId: string, torneoId: string, canchaId: string): Promise<void> {
    await this.exigir(usuarioId, torneoId, 'staff', true);
    const borradas = await this.db.db
      .delete(torneoSedesCanchas)
      .where(and(eq(torneoSedesCanchas.id, canchaId), eq(torneoSedesCanchas.torneoId, torneoId)))
      .returning({ id: torneoSedesCanchas.id });
    if (!borradas.length) throw new NotFoundException('Cancha no encontrada');
  }

  async categoria(torneoId: string, categoriaId: string) {
    const [c] = await this.db.db
      .select()
      .from(torneoCategorias)
      .where(and(eq(torneoCategorias.id, categoriaId), eq(torneoCategorias.torneoId, torneoId)));
    if (!c) throw new NotFoundException('Categoría no encontrada');
    return c;
  }

  private validarCategoria(datos: DatosCategoria): void {
    const { anioNacimientoDesde: d, anioNacimientoHasta: h } = datos;
    if (d != null && h != null && h < d) {
      throw new BadRequestException('El rango de años de nacimiento está al revés');
    }
  }

  async crearCategoria(
    usuarioId: string,
    torneoId: string,
    datos: DatosCategoria & { nombre: string },
  ) {
    const { rol } = await this.exigir(usuarioId, torneoId, 'staff', true);
    if (datos.valorInscripcion && rol !== 'organizador') {
      throw new ForbiddenException('El valor de la inscripción lo fija el organizador');
    }
    this.validarCategoria(datos);
    try {
      const [c] = await this.db.db
        .insert(torneoCategorias)
        .values({
          ...datos,
          pasoActual: 1,
          torneoId,
          nombre: datos.nombre.trim(),
          // Al final de la lista, también después de copiar un torneo.
          orden: sql`(select coalesce(max(${torneoCategorias.orden}) + 1, 0)
            from ${torneoCategorias} where ${torneoCategorias.torneoId} = ${torneoId})`,
        })
        .returning();
      return this.vistaCategoria(c);
    } catch (e) {
      throw this.duplicado(e, 'Ya hay una categoría con ese nombre en el torneo');
    }
  }

  async actualizarCategoria(
    usuarioId: string,
    torneoId: string,
    categoriaId: string,
    datos: DatosCategoria,
  ) {
    const { rol } = await this.exigir(usuarioId, torneoId, 'staff', true);
    const actual = await this.categoria(torneoId, categoriaId);
    if (
      datos.valorInscripcion !== undefined &&
      datos.valorInscripcion !== actual.valorInscripcion &&
      rol !== 'organizador'
    ) {
      throw new ForbiddenException('El valor de la inscripción lo fija el organizador');
    }
    this.validarCategoria({
      anioNacimientoDesde:
        datos.anioNacimientoDesde === undefined
          ? actual.anioNacimientoDesde
          : datos.anioNacimientoDesde,
      anioNacimientoHasta:
        datos.anioNacimientoHasta === undefined
          ? actual.anioNacimientoHasta
          : datos.anioNacimientoHasta,
    });
    if (sinCambios(datos)) return this.vistaCategoria(actual);
    try {
      const [c] = await this.db.db
        .update(torneoCategorias)
        .set({ ...datos, nombre: datos.nombre?.trim() })
        .where(eq(torneoCategorias.id, categoriaId))
        .returning();
      return this.vistaCategoria(c);
    } catch (e) {
      throw this.duplicado(e, 'Ya hay una categoría con ese nombre en el torneo');
    }
  }

  private duplicado(e: unknown, mensaje: string): unknown {
    const causa = (e as { cause?: { code?: string } })?.cause ?? (e as { code?: string });
    return causa?.code === '23505' ? new ConflictException(mensaje) : e;
  }

  // ---------- Paso 2: invitaciones e inscripciones ----------

  private enlaceInvitacion(token: string): string {
    const origen = this.config.get('PANEL_ORIGEN')?.trim().replace(/\/+$/, '') ?? '';
    return `${origen}/torneos/invitacion/${token}`;
  }

  async invitar(usuarioId: string, torneoId: string, lista: EquipoInvitado[]) {
    const { torneo } = await this.exigir(usuarioId, torneoId, 'staff', true);
    const categorias = await this.db.db
      .select()
      .from(torneoCategorias)
      .where(eq(torneoCategorias.torneoId, torneoId));
    const porId = new Map(categorias.map((c) => [c.id, c]));

    for (const e of lista) {
      if (!e.categoriaIds.length) {
        throw new BadRequestException(`Elige al menos una categoría para ${e.nombreEquipo}`);
      }
      for (const cid of e.categoriaIds) {
        const c = porId.get(cid);
        if (!c) throw new NotFoundException('Categoría no encontrada');
        if (c.inscripcionCerrada) {
          throw new ConflictException(`La inscripción de ${c.nombre} está cerrada`);
        }
      }
    }

    const academiaIds = [...new Set(lista.flatMap((e) => (e.academiaId ? [e.academiaId] : [])))];
    if (academiaIds.length) {
      const existentes = await this.db.db
        .select({ id: academias.id })
        .from(academias)
        .where(and(inArray(academias.id, academiaIds), soloAcademias()));
      if (existentes.length !== academiaIds.length) {
        throw new NotFoundException('Academia no encontrada');
      }
    }

    const propios = new Map<string, { id: string; academiaId: string }>();
    for (const e of lista) {
      if (e.equipoId && !propios.has(e.equipoId)) {
        propios.set(e.equipoId, await this.equipoPropio(usuarioId, torneo, e.equipoId));
      }
    }

    const sedes = await this.sedesDe(torneoId);
    const creadas = await this.db.db.transaction(async (tx) => {
      const salida: InvitacionCreada[] = [];
      for (const e of lista) {
        const propio = e.equipoId ? propios.get(e.equipoId)! : null;
        const ahora = new Date();
        const [inv] = await tx
          .insert(torneoInvitaciones)
          .values({
            torneoId,
            nombreEquipo: e.nombreEquipo.trim(),
            academiaId: propio?.academiaId ?? e.academiaId ?? null,
            contactoNombre: e.contactoNombre ?? null,
            contactoCelular: e.contactoCelular ?? null,
            contactoCorreo: e.contactoCorreo ?? null,
            token: randomBytes(24).toString('base64url'),
            creadoPor: usuarioId,
            ...(propio ? { estado: 'aceptada' as const, vistaEn: ahora, respondidaEn: ahora } : {}),
          })
          .returning();
        const cats = [...new Set(e.categoriaIds)].map((cid) => porId.get(cid)!);
        for (const c of cats) {
          // Un equipo propio queda confirmado si la categoría lo admite (cupo y
          // pago al día); si no, queda pendiente como cualquier inscripción.
          let confirmar = false;
          if (propio) {
            await tx.execute(sql`select id from torneo_categorias where id = ${c.id} for update`);
            const [{ n }] = await tx
              .select({ n: count() })
              .from(torneoInscripciones)
              .where(
                and(
                  eq(torneoInscripciones.categoriaId, c.id),
                  eq(torneoInscripciones.estado, 'confirmada'),
                ),
              );
            confirmar = (c.cupo == null || n < c.cupo) && !(c.soloAlDia && c.valorInscripcion > 0);
          }
          const filas = await tx
            .insert(torneoInscripciones)
            .values({
              categoriaId: c.id,
              invitacionId: inv.id,
              nombreEquipo: inv.nombreEquipo,
              academiaId: inv.academiaId,
              equipoId: propio?.id ?? null,
              origen: 'invitacion' as const,
              valorInscripcion: c.valorInscripcion,
              ...(confirmar
                ? { estado: 'confirmada' as const, confirmadaPor: usuarioId, confirmadaEn: ahora }
                : {}),
            })
            .onConflictDoNothing()
            .returning({ id: torneoInscripciones.id });
          if (!filas.length) {
            throw new ConflictException(`Ese equipo ya está inscrito en ${c.nombre}`);
          }
        }
        salida.push(this.invitacionCreada(torneo, inv, cats, sedes));
      }
      return salida;
    });

    // Al invitar al primer equipo, el torneo pasa a inscripción.
    if (torneo.estado === 'borrador') {
      await this.db.db
        .update(torneos)
        .set({ estado: 'inscripcion', actualizadoEn: new Date() })
        .where(eq(torneos.id, torneoId));
    }
    for (const academiaId of academiaIds) {
      await this.eventosDominio?.emitirNovedadStaff({ academiaId });
    }
    return creadas;
  }

  /**
   * Un equipo de Yako de la academia que organiza el torneo, que el usuario
   * administra. Es la única forma de inscribir un equipo vinculado sin que
   * nadie responda una invitación.
   */
  async equipoPropio(
    usuarioId: string,
    torneo: { academiaOrganizadoraId: string | null },
    equipoId: string,
    tx: EjecutorDb = this.db.db,
  ): Promise<{ id: string; nombre: string; academiaId: string }> {
    const academiaId = torneo.academiaOrganizadoraId;
    if (!academiaId) {
      throw new BadRequestException('Solo una academia organizadora inscribe sus propios equipos');
    }
    const [equipo] = await tx
      .select({ id: equipos.id, nombre: equipos.nombre, academiaId: equipos.academiaId })
      .from(equipos)
      .where(
        and(
          eq(equipos.id, equipoId),
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
        ),
      );
    if (!equipo || !(await this.membresias.esAdminDeAcademia(usuarioId, academiaId))) {
      throw new NotFoundException('Equipo no encontrado');
    }
    return equipo;
  }

  private async sedesDe(torneoId: string): Promise<string[]> {
    const filas = await this.db.db
      .selectDistinct({ sede: torneoSedesCanchas.sede })
      .from(torneoSedesCanchas)
      .where(eq(torneoSedesCanchas.torneoId, torneoId));
    return filas.map((f) => f.sede).sort();
  }

  private invitacionCreada(
    torneo: Torneo,
    inv: typeof torneoInvitaciones.$inferSelect,
    categorias: { nombre: string; valorInscripcion: number }[],
    sedes: string[],
  ): InvitacionCreada {
    const enlace = this.enlaceInvitacion(inv.token);
    return {
      id: inv.id,
      nombreEquipo: inv.nombreEquipo,
      enlace,
      compartir: compartirInvitacion(
        {
          torneo: torneo.nombre,
          descripcion: torneo.descripcion,
          fechaInicio: torneo.fechaInicio,
          fechaFin: torneo.fechaFin,
          sedes,
          premiacion: torneo.premiacion,
          instruccionesPago: torneo.instruccionesPago,
          equipo: inv.nombreEquipo,
          contacto: inv.contactoNombre,
          categorias,
          enlace,
        },
        inv.contactoCelular,
        inv.contactoCorreo,
      ),
    };
  }

  private async categoriasDeInvitacion(invitacionId: string) {
    return this.db.db
      .select({
        id: torneoCategorias.id,
        nombre: torneoCategorias.nombre,
        valorInscripcion: torneoInscripciones.valorInscripcion,
      })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .where(eq(torneoInscripciones.invitacionId, invitacionId))
      .orderBy(asc(torneoCategorias.orden), asc(torneoCategorias.nombre));
  }

  /**
   * Invitaciones a torneos de otros organizadores que todavía le piden algo a
   * la academia: responder, o elegir el equipo de Yako en una categoría. Solo
   * para administradores, porque lleva el enlace personal. Solo lee.
   */
  async invitacionesDeAcademia(usuarioId: string, academiaId: string) {
    if (!(await this.membresias.esAdminDeAcademia(usuarioId, academiaId))) {
      throw new ForbiddenException('Solo un administrador de la academia ve sus invitaciones');
    }
    return { invitaciones: await this.invitacionesPorAtender(academiaId) };
  }

  /** Las que aún le piden algo a la academia. No aplica permisos: quien lo use, sí. */
  async invitacionesPorAtender(academiaId: string) {
    const filas = await this.db.db
      .select({
        id: torneoInvitaciones.id,
        estado: torneoInvitaciones.estado,
        nombreEquipo: torneoInvitaciones.nombreEquipo,
        token: torneoInvitaciones.token,
        torneoId: torneos.id,
        torneoNombre: torneos.nombre,
        torneoEstado: torneos.estado,
        fechaInicio: torneos.fechaInicio,
        fechaFin: torneos.fechaFin,
        academiaOrganizadora: academias.nombre,
        organizador: organizadores.nombre,
      })
      .from(torneoInvitaciones)
      .innerJoin(torneos, eq(torneos.id, torneoInvitaciones.torneoId))
      .leftJoin(academias, eq(academias.id, torneos.academiaOrganizadoraId))
      .leftJoin(organizadores, eq(organizadores.id, torneos.organizadorId))
      .where(
        and(
          eq(torneoInvitaciones.academiaId, academiaId),
          ne(torneoInvitaciones.estado, 'rechazada'),
          notInArray(torneos.estado, ['cancelado', 'finalizado']),
          or(
            isNull(torneos.academiaOrganizadoraId),
            ne(torneos.academiaOrganizadoraId, academiaId),
          ),
        ),
      )
      .orderBy(sql`${torneos.fechaInicio} asc nulls last`, asc(torneos.nombre));
    if (filas.length === 0) return [];

    const inscripciones = await this.db.db
      .select({
        invitacionId: torneoInscripciones.invitacionId,
        estado: torneoInscripciones.estado,
        equipoId: torneoInscripciones.equipoId,
        categoria: torneoCategorias.nombre,
        equipo: equipos.nombre,
      })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .leftJoin(equipos, eq(equipos.id, torneoInscripciones.equipoId))
      .where(
        inArray(
          torneoInscripciones.invitacionId,
          filas.map((f) => f.id),
        ),
      )
      .orderBy(asc(torneoCategorias.orden), asc(torneoCategorias.nombre));

    return filas.flatMap((f) => {
      const propias = inscripciones.filter((i) => i.invitacionId === f.id);
      const motivo = clasificarInvitacion(f.estado, propias);
      if (!motivo) return [];
      return [
        {
          id: f.id,
          estado: f.estado,
          motivo,
          nombreEquipo: f.nombreEquipo,
          enlace: this.enlaceInvitacion(f.token),
          torneo: {
            id: f.torneoId,
            nombre: f.torneoNombre,
            organizador: f.academiaOrganizadora ?? f.organizador ?? null,
            fechaInicio: f.fechaInicio,
            fechaFin: f.fechaFin,
            estado: f.torneoEstado,
          },
          categorias: propias
            .filter((i) => inscripcionActiva(i.estado))
            .map((i) => ({ nombre: i.categoria, equipo: i.equipo ?? null })),
        },
      ];
    });
  }

  async actualizarInvitacion(
    usuarioId: string,
    torneoId: string,
    invitacionId: string,
    datos: Partial<Omit<EquipoInvitado, 'categoriaIds'>>,
  ): Promise<InvitacionCreada> {
    const { torneo } = await this.exigir(usuarioId, torneoId, 'staff', true);
    const donde = and(
      eq(torneoInvitaciones.id, invitacionId),
      eq(torneoInvitaciones.torneoId, torneoId),
    );
    const [inv] = sinCambios(datos)
      ? await this.db.db.select().from(torneoInvitaciones).where(donde)
      : await this.db.db
          .update(torneoInvitaciones)
          .set({ ...datos, nombreEquipo: datos.nombreEquipo?.trim() })
          .where(donde)
          .returning();
    if (!inv) throw new NotFoundException('Invitación no encontrada');
    if (datos.nombreEquipo) {
      await this.db.db
        .update(torneoInscripciones)
        .set({ nombreEquipo: inv.nombreEquipo })
        .where(eq(torneoInscripciones.invitacionId, inv.id));
    }
    return this.invitacionCreada(
      torneo,
      inv,
      await this.categoriasDeInvitacion(inv.id),
      await this.sedesDe(torneoId),
    );
  }

  async compartir(usuarioId: string, torneoId: string, invitacionId: string) {
    const { torneo } = await this.exigir(usuarioId, torneoId, 'staff');
    const [inv] = await this.db.db
      .select()
      .from(torneoInvitaciones)
      .where(
        and(eq(torneoInvitaciones.id, invitacionId), eq(torneoInvitaciones.torneoId, torneoId)),
      );
    if (!inv) throw new NotFoundException('Invitación no encontrada');
    return this.invitacionCreada(
      torneo,
      inv,
      await this.categoriasDeInvitacion(inv.id),
      await this.sedesDe(torneoId),
    );
  }

  /** Lo que ve quien abre el enlace personal. Marca la invitación como vista. */
  async verInvitacion(token: string) {
    const [inv] = await this.db.db
      .select()
      .from(torneoInvitaciones)
      .where(eq(torneoInvitaciones.token, token));
    if (!inv) throw new NotFoundException('Invitación no encontrada');
    const [torneo] = await this.db.db.select().from(torneos).where(eq(torneos.id, inv.torneoId));
    if (inv.estado === 'enviada') {
      await this.db.db
        .update(torneoInvitaciones)
        .set({ estado: 'vista', vistaEn: new Date() })
        .where(eq(torneoInvitaciones.id, inv.id));
    }
    const organizador = torneo.academiaOrganizadoraId
      ? (
          await this.db.db
            .select({ nombre: academias.nombre })
            .from(academias)
            .where(eq(academias.id, torneo.academiaOrganizadoraId))
        )[0]?.nombre
      : (
          await this.db.db
            .select({ nombre: organizadores.nombre })
            .from(organizadores)
            .where(eq(organizadores.id, torneo.organizadorId as string))
        )[0]?.nombre;
    return {
      estado: inv.estado === 'enviada' ? 'vista' : inv.estado,
      equipo: inv.nombreEquipo,
      torneo: {
        nombre: torneo.nombre,
        organizador: organizador ?? null,
        descripcion: torneo.descripcion,
        fechaInicio: torneo.fechaInicio,
        fechaFin: torneo.fechaFin,
        reglamento: torneo.reglamento,
        premiacion: torneo.premiacion,
        instruccionesPago: torneo.instruccionesPago,
        estado: torneo.estado,
        sedes: await this.sedesDe(torneo.id),
      },
      categorias: (await this.categoriasDeInvitacion(inv.id)).map((c) => ({
        nombre: c.nombre,
        valorInscripcion: c.valorInscripcion,
      })),
    };
  }

  async responderInvitacion(token: string, aceptar: boolean) {
    const [inv] = await this.db.db
      .select({ id: torneoInvitaciones.id, torneoId: torneoInvitaciones.torneoId })
      .from(torneoInvitaciones)
      .where(eq(torneoInvitaciones.token, token));
    if (!inv) throw new NotFoundException('Invitación no encontrada');
    const [torneo] = await this.db.db
      .select({ estado: torneos.estado })
      .from(torneos)
      .where(eq(torneos.id, inv.torneoId));
    if (torneo.estado !== 'borrador' && torneo.estado !== 'inscripcion') {
      throw new ConflictException('La inscripción de este torneo ya cerró');
    }
    // Rechazar deja las inscripciones pendientes como "no participa". Aceptar
    // (también después de rechazar) las devuelve a pendiente en las categorías
    // que siguen abiertas; no confirma: eso lo hace el organizador o su staff.
    await this.db.db.transaction(async (tx) => {
      await tx
        .update(torneoInvitaciones)
        .set({ estado: aceptar ? 'aceptada' : 'rechazada', respondidaEn: new Date() })
        .where(eq(torneoInvitaciones.id, inv.id));
      if (aceptar) {
        await tx
          .update(torneoInscripciones)
          .set({ estado: 'pendiente' })
          .where(
            and(
              eq(torneoInscripciones.invitacionId, inv.id),
              eq(torneoInscripciones.estado, 'no_participa'),
              sql`${torneoInscripciones.categoriaId} in (
                select ${torneoCategorias.id} from ${torneoCategorias}
                where ${torneoCategorias.inscripcionCerrada} = false)`,
            ),
          );
      } else {
        await tx
          .update(torneoInscripciones)
          .set({ estado: 'no_participa' })
          .where(
            and(
              eq(torneoInscripciones.invitacionId, inv.id),
              eq(torneoInscripciones.estado, 'pendiente'),
            ),
          );
      }
    });
    return { estado: aceptar ? 'aceptada' : 'rechazada' };
  }

  async inscripciones(usuarioId: string, torneoId: string, categoriaId?: string) {
    await this.exigir(usuarioId, torneoId, 'staff');
    const pagado = sql<number>`coalesce((
      select sum(${torneoInscripcionesPagos.valor}) from ${torneoInscripcionesPagos}
      where ${torneoInscripcionesPagos.inscripcionId} = ${torneoInscripciones.id}
        and ${torneoInscripcionesPagos.anuladoEn} is null), 0)::int`;
    const filas = await this.db.db
      .select({
        i: torneoInscripciones,
        pagado,
        inv: {
          id: torneoInvitaciones.id,
          estado: torneoInvitaciones.estado,
          contactoNombre: torneoInvitaciones.contactoNombre,
          contactoCelular: torneoInvitaciones.contactoCelular,
          contactoCorreo: torneoInvitaciones.contactoCorreo,
          token: torneoInvitaciones.token,
        },
      })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .leftJoin(torneoInvitaciones, eq(torneoInvitaciones.id, torneoInscripciones.invitacionId))
      .where(
        and(
          eq(torneoCategorias.torneoId, torneoId),
          categoriaId ? eq(torneoInscripciones.categoriaId, categoriaId) : undefined,
        ),
      )
      .orderBy(asc(torneoCategorias.orden), asc(torneoInscripciones.creadoEn));

    return filas.map(({ i, pagado: p, inv }): FilaInscripcion => ({
      id: i.id,
      categoriaId: i.categoriaId,
      nombreEquipo: i.nombreEquipo,
      academiaId: i.academiaId,
      equipoId: i.equipoId,
      origen: i.origen,
      estado: i.estado,
      siembra: i.siembra,
      valorInscripcion: i.valorInscripcion,
      pagado: Number(p),
      saldo: Math.max(0, i.valorInscripcion - Number(p)),
      confirmadaEn: i.confirmadaEn,
      invitacion: inv?.id
        ? {
            id: inv.id,
            estado: inv.estado,
            contactoNombre: inv.contactoNombre,
            contactoCelular: inv.contactoCelular,
            contactoCorreo: inv.contactoCorreo,
            enlace: this.enlaceInvitacion(inv.token),
          }
        : null,
    }));
  }

  private async inscripcion(torneoId: string, inscripcionId: string, tx: EjecutorDb = this.db.db) {
    const [fila] = await tx
      .select({ i: torneoInscripciones, c: torneoCategorias })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .where(
        and(eq(torneoInscripciones.id, inscripcionId), eq(torneoCategorias.torneoId, torneoId)),
      );
    if (!fila) throw new NotFoundException('Inscripción no encontrada');
    return fila;
  }

  private async pagadoDe(inscripcionId: string, tx: EjecutorDb = this.db.db): Promise<number> {
    const [fila] = await tx
      .select({ total: sql<number>`coalesce(sum(${torneoInscripcionesPagos.valor}), 0)::int` })
      .from(torneoInscripcionesPagos)
      .where(
        and(
          eq(torneoInscripcionesPagos.inscripcionId, inscripcionId),
          isNull(torneoInscripcionesPagos.anuladoEn),
        ),
      );
    return Number(fila?.total ?? 0);
  }

  /** Confirmar, no participa, retirar… (botón de la lista del paso 2). */
  async cambiarInscripcion(
    usuarioId: string,
    torneoId: string,
    inscripcionId: string,
    datos: { estado?: EstadoInscripcion; siembra?: number | null },
  ) {
    const { torneo } = await this.exigir(usuarioId, torneoId, 'staff', true);
    return this.db.db.transaction(async (tx) => {
      const { c: cat } = await this.inscripcion(torneoId, inscripcionId, tx);
      // Bloquea la categoría (dos confirmaciones a la vez no pasan el cupo) y
      // la inscripción, y solo después lee lo que valida.
      await tx.execute(sql`select id from torneo_categorias where id = ${cat.id} for update`);
      await tx.execute(
        sql`select id from torneo_inscripciones where id = ${inscripcionId} for update`,
      );
      const { i, c } = await this.inscripcion(torneoId, inscripcionId, tx);
      if (sinCambios(datos)) {
        return {
          id: i.id,
          estado: i.estado,
          siembra: i.siembra,
          confirmadaEn: i.confirmadaEn,
          cuentaParaCupo: !ESTADOS_SIN_CUPO.includes(i.estado),
        };
      }

      if (datos.estado === 'confirmada' && i.estado !== 'confirmada') {
        if (c.soloAlDia && (await this.pagadoDe(i.id, tx)) < i.valorInscripcion) {
          throw new ConflictException(
            'Esta categoría solo confirma equipos al día: falta el pago de la inscripción',
          );
        }
        if (c.cupo != null) {
          const [{ n }] = await tx
            .select({ n: count() })
            .from(torneoInscripciones)
            .where(
              and(
                eq(torneoInscripciones.categoriaId, c.id),
                eq(torneoInscripciones.estado, 'confirmada'),
              ),
            );
          if (n >= c.cupo) {
            throw new ConflictException(`La categoría ${c.nombre} ya tiene su cupo completo`);
          }
        }
      }

      const [fila] = await tx
        .update(torneoInscripciones)
        .set({
          estado: datos.estado,
          siembra: datos.siembra,
          ...(datos.estado === 'confirmada' && i.estado !== 'confirmada'
            ? { confirmadaPor: usuarioId, confirmadaEn: new Date() }
            : {}),
          ...(datos.estado && datos.estado !== 'confirmada'
            ? { confirmadaPor: null, confirmadaEn: null }
            : {}),
        })
        .where(eq(torneoInscripciones.id, i.id))
        .returning();
      // Confirmar un equipo puede volver gratis el torneo de un organizador aliado.
      if (torneo.organizadorId && fila.estado !== i.estado) {
        await reevaluarCobroTorneoEn(tx, torneoId, parametrosAliadosDe(this.config));
      }
      return {
        id: fila.id,
        estado: fila.estado,
        siembra: fila.siembra,
        confirmadaEn: fila.confirmadaEn,
        cuentaParaCupo: !ESTADOS_SIN_CUPO.includes(fila.estado),
      };
    });
  }

  /**
   * Una acción para varias inscripciones a la vez (selección masiva del paso 2),
   * en una sola transacción. No falla por un equipo: lo que no se puede hacer
   * queda en `saltadas` con su motivo (falta el pago, cupo completo, ya estaba…).
   * Pagar registra el saldo de cada equipo como un abono y solo lo hace el
   * organizador, igual que el pago uno a uno.
   */
  async inscripcionesEnLote(
    usuarioId: string,
    torneoId: string,
    datos: {
      inscripcionIds: string[];
      accion: AccionEnLote;
      pago?: {
        medio: 'efectivo' | 'transferencia' | 'otro';
        pagadoEn?: string;
        nota?: string | null;
      };
    },
  ) {
    const ids = [...new Set(datos.inscripcionIds)];
    const { torneo } = await this.exigir(
      usuarioId,
      torneoId,
      datos.accion === 'pagar' ? 'organizador' : 'staff',
      true,
    );
    if (datos.accion === 'pagar' && !datos.pago) {
      throw new BadRequestException('Para pagar en lote envía el medio del pago');
    }

    return this.db.db.transaction(async (tx) => {
      const leer = () =>
        tx
          .select({ i: torneoInscripciones, c: torneoCategorias })
          .from(torneoInscripciones)
          .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
          .where(and(inArray(torneoInscripciones.id, ids), eq(torneoCategorias.torneoId, torneoId)))
          .orderBy(asc(torneoInscripciones.creadoEn), asc(torneoInscripciones.id));

      const previas = await leer();
      if (previas.length !== ids.length) {
        throw new NotFoundException('Alguna inscripción no es de este torneo');
      }
      // Mismo orden de bloqueo que el cambio uno a uno: categorías y luego
      // inscripciones, siempre por id para no cruzarse con otro lote.
      const categoriaIds = [...new Set(previas.map((f) => f.c.id))].sort();
      await tx.execute(
        sql`select id from torneo_categorias where id in ${listaSql(categoriaIds)} order by id for update`,
      );
      await tx.execute(
        sql`select id from torneo_inscripciones where id in ${listaSql([...ids].sort())} order by id for update`,
      );
      const filas = await leer();

      const pagadoPor = new Map<string, number>();
      if (datos.accion === 'confirmar' || datos.accion === 'pagar') {
        const pagos = await tx
          .select({
            id: torneoInscripcionesPagos.inscripcionId,
            total: sql<number>`coalesce(sum(${torneoInscripcionesPagos.valor}), 0)::int`,
          })
          .from(torneoInscripcionesPagos)
          .where(
            and(
              inArray(torneoInscripcionesPagos.inscripcionId, ids),
              isNull(torneoInscripcionesPagos.anuladoEn),
            ),
          )
          .groupBy(torneoInscripcionesPagos.inscripcionId);
        for (const p of pagos) pagadoPor.set(p.id, Number(p.total));
      }

      const confirmadasPor = new Map<string, number>();
      if (datos.accion === 'confirmar') {
        const cuentas = await tx
          .select({ id: torneoInscripciones.categoriaId, n: count() })
          .from(torneoInscripciones)
          .where(
            and(
              inArray(torneoInscripciones.categoriaId, categoriaIds),
              eq(torneoInscripciones.estado, 'confirmada'),
            ),
          )
          .groupBy(torneoInscripciones.categoriaId);
        for (const c of cuentas) confirmadasPor.set(c.id, Number(c.n));
      }

      const aplicadas: string[] = [];
      const saltadas: { id: string; nombreEquipo: string; motivo: MotivoSaltada }[] = [];
      let totalPagado = 0;
      let cambioEstado = false;
      const ahora = new Date();
      const saltar = (f: (typeof filas)[number], motivo: MotivoSaltada) =>
        saltadas.push({ id: f.i.id, nombreEquipo: f.i.nombreEquipo, motivo });

      for (const f of filas) {
        const { i, c } = f;
        const pagado = pagadoPor.get(i.id) ?? 0;
        switch (datos.accion) {
          case 'confirmar': {
            if (i.estado === 'confirmada') {
              saltar(f, 'sin_cambio');
              break;
            }
            if (c.soloAlDia && pagado < i.valorInscripcion) {
              saltar(f, 'falta_pago');
              break;
            }
            const n = confirmadasPor.get(c.id) ?? 0;
            if (c.cupo != null && n >= c.cupo) {
              saltar(f, 'cupo_completo');
              break;
            }
            await tx
              .update(torneoInscripciones)
              .set({ estado: 'confirmada', confirmadaPor: usuarioId, confirmadaEn: ahora })
              .where(eq(torneoInscripciones.id, i.id));
            confirmadasPor.set(c.id, n + 1);
            aplicadas.push(i.id);
            cambioEstado = true;
            break;
          }
          case 'quitar_confirmacion':
          case 'no_participa': {
            const nuevo: EstadoInscripcion =
              datos.accion === 'no_participa' ? 'no_participa' : 'pendiente';
            if (
              datos.accion === 'quitar_confirmacion'
                ? i.estado !== 'confirmada'
                : i.estado === nuevo
            ) {
              saltar(f, 'sin_cambio');
              break;
            }
            await tx
              .update(torneoInscripciones)
              .set({ estado: nuevo, confirmadaPor: null, confirmadaEn: null })
              .where(eq(torneoInscripciones.id, i.id));
            aplicadas.push(i.id);
            cambioEstado = true;
            break;
          }
          case 'pagar': {
            if (ESTADOS_SIN_CUPO.includes(i.estado)) {
              saltar(f, 'no_participa');
              break;
            }
            const saldo = i.valorInscripcion - pagado;
            if (saldo <= 0) {
              saltar(f, 'al_dia');
              break;
            }
            await tx.insert(torneoInscripcionesPagos).values({
              inscripcionId: i.id,
              valor: saldo,
              medio: datos.pago!.medio,
              nota: datos.pago!.nota?.trim() || null,
              pagadoEn: datos.pago!.pagadoEn ?? hoyLocal(),
              registradoPor: usuarioId,
            });
            totalPagado += saldo;
            aplicadas.push(i.id);
            break;
          }
        }
      }

      // Confirmar o retirar equipos puede volver gratis el torneo de un organizador aliado.
      if (torneo.organizadorId && cambioEstado) {
        await reevaluarCobroTorneoEn(tx, torneoId, parametrosAliadosDe(this.config));
      }
      return { accion: datos.accion, aplicadas, saltadas, totalPagado };
    });
  }

  /** Abono a la inscripción (pago manual). Solo el organizador cobra. */
  async registrarPago(
    usuarioId: string,
    torneoId: string,
    inscripcionId: string,
    pago: {
      valor: number;
      medio: 'efectivo' | 'transferencia' | 'otro';
      pagadoEn?: string;
      nota?: string | null;
    },
  ) {
    await this.exigir(usuarioId, torneoId, 'organizador', true);
    return this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`select id from torneo_inscripciones where id = ${inscripcionId} for update`,
      );
      const { i } = await this.inscripcion(torneoId, inscripcionId, tx);
      const pagado = await this.pagadoDe(i.id, tx);
      const saldo = i.valorInscripcion - pagado;
      if (saldo <= 0) throw new ConflictException('La inscripción ya está paga');
      if (pago.valor > saldo) {
        throw new BadRequestException(`El abono supera el saldo (${saldo})`);
      }
      const [fila] = await tx
        .insert(torneoInscripcionesPagos)
        .values({
          inscripcionId: i.id,
          valor: pago.valor,
          medio: pago.medio,
          nota: pago.nota ?? null,
          pagadoEn: pago.pagadoEn ?? hoyLocal(),
          registradoPor: usuarioId,
        })
        .returning();
      return {
        id: fila.id,
        valor: fila.valor,
        pagadoEn: fila.pagadoEn,
        pagado: pagado + fila.valor,
        saldo: saldo - fila.valor,
      };
    });
  }

  async pagos(usuarioId: string, torneoId: string, inscripcionId: string) {
    await this.exigir(usuarioId, torneoId, 'staff');
    const { i } = await this.inscripcion(torneoId, inscripcionId);
    return this.db.db
      .select({
        id: torneoInscripcionesPagos.id,
        valor: torneoInscripcionesPagos.valor,
        medio: torneoInscripcionesPagos.medio,
        nota: torneoInscripcionesPagos.nota,
        pagadoEn: torneoInscripcionesPagos.pagadoEn,
        anuladoEn: torneoInscripcionesPagos.anuladoEn,
      })
      .from(torneoInscripcionesPagos)
      .where(eq(torneoInscripcionesPagos.inscripcionId, i.id))
      .orderBy(asc(torneoInscripcionesPagos.creadoEn));
  }

  async anularPago(usuarioId: string, torneoId: string, inscripcionId: string, pagoId: string) {
    await this.exigir(usuarioId, torneoId, 'organizador', true);
    await this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`select id from torneo_inscripciones where id = ${inscripcionId} for update`,
      );
      const { i } = await this.inscripcion(torneoId, inscripcionId, tx);
      const [fila] = await tx
        .update(torneoInscripcionesPagos)
        .set({ anuladoEn: new Date() })
        .where(
          and(
            eq(torneoInscripcionesPagos.id, pagoId),
            eq(torneoInscripcionesPagos.inscripcionId, i.id),
            isNull(torneoInscripcionesPagos.anuladoEn),
          ),
        )
        .returning({ id: torneoInscripcionesPagos.id });
      if (!fila) throw new NotFoundException('Pago no encontrado');
    });
  }

  // ---------- Códigos: enlace abierto, staff y planillero ----------

  async crearCodigo(
    usuarioId: string,
    torneoId: string,
    datos: {
      proposito: 'equipo' | 'staff' | 'planillero';
      categoriaId?: string | null;
      usosMaximos?: number;
    },
  ) {
    const { torneo } = await this.exigir(usuarioId, torneoId, 'organizador', true);
    if (datos.categoriaId) await this.categoria(torneoId, datos.categoriaId);
    if (datos.proposito === 'equipo' && !torneo.inscripcionAbierta) {
      await this.db.db
        .update(torneos)
        .set({ inscripcionAbierta: true, actualizadoEn: new Date() })
        .where(eq(torneos.id, torneoId));
    }
    for (let intento = 0; intento < 5; intento++) {
      const [fila] = await this.db.db
        .insert(torneoCodigos)
        .values({
          torneoId,
          codigo: generarCodigo(),
          proposito: datos.proposito,
          categoriaId: datos.categoriaId ?? null,
          usosMaximos: datos.usosMaximos ?? (datos.proposito === 'equipo' ? 100 : 1),
          creadoPor: usuarioId,
        })
        .onConflictDoNothing()
        .returning();
      if (fila) {
        return {
          id: fila.id,
          codigo: fila.codigo,
          proposito: fila.proposito,
          categoriaId: fila.categoriaId,
          usosMaximos: fila.usosMaximos,
        };
      }
    }
    throw new ConflictException('No se pudo generar un código libre, intenta de nuevo');
  }

  /**
   * Canje de un código. Staff y planillero quedan en `usuarios_torneos`.
   * Con el enlace abierto (`equipo`), el admin inscribe un equipo de su
   * academia: queda pendiente hasta que el organizador lo confirme.
   */
  async canjear(
    usuarioId: string,
    codigoCrudo: string,
    equipo?: { equipoId: string; categoriaIds?: string[] },
  ) {
    const codigo = normalizarCodigo(codigoCrudo);
    return this.db.db.transaction(async (tx) => {
      const [c] = await tx
        .select()
        .from(torneoCodigos)
        .where(eq(torneoCodigos.codigo, codigo))
        .for('update');
      const vencido = c && (c.revocadoEn || (c.expiraEn && c.expiraEn < new Date()));
      if (!c || vencido) throw new NotFoundException('El código no existe o ya no sirve');
      const [{ usados }] = await tx
        .select({ usados: count() })
        .from(torneoCodigosCanjes)
        .where(eq(torneoCodigosCanjes.codigoId, c.id));
      if (usados >= c.usosMaximos) throw new ConflictException('El código ya se usó');
      const [torneo] = await tx.select().from(torneos).where(eq(torneos.id, c.torneoId));
      if (torneo.estado === 'cancelado' || torneo.estado === 'finalizado') {
        throw new ConflictException('El torneo está cancelado o finalizado');
      }
      await this.exigirDuenoActivo(torneo, tx);

      if (c.proposito !== 'equipo') {
        await tx
          .insert(usuariosTorneos)
          .values({ usuarioId, torneoId: c.torneoId, rol: c.proposito })
          .onConflictDoUpdate({
            target: [usuariosTorneos.usuarioId, usuariosTorneos.torneoId],
            // Nunca baja a alguien de staff a planillero.
            set: {
              rol: sql`case when ${usuariosTorneos.rol} = 'staff' then 'staff'::rol_torneo else excluded.rol end`,
            },
          });
        await tx
          .insert(torneoCodigosCanjes)
          .values({ codigoId: c.id, usuarioId })
          .onConflictDoNothing();
        return { torneoId: c.torneoId, torneo: torneo.nombre, rol: c.proposito, inscripciones: [] };
      }

      if (torneo.estado !== 'borrador' && torneo.estado !== 'inscripcion') {
        throw new ConflictException('La inscripción de este torneo ya cerró');
      }
      if (!torneo.inscripcionAbierta) throw new ConflictException('El enlace abierto está apagado');
      if (!equipo) throw new BadRequestException('Elige el equipo que inscribes');
      const [eq_] = await tx
        .select({ id: equipos.id, nombre: equipos.nombre, academiaId: equipos.academiaId })
        .from(equipos)
        .where(and(eq(equipos.id, equipo.equipoId), isNull(equipos.archivadoEn)));
      if (!eq_ || !(await this.membresias.esAdminDeAcademia(usuarioId, eq_.academiaId))) {
        throw new NotFoundException('Equipo no encontrado');
      }
      const categoriaIds = c.categoriaId
        ? [c.categoriaId]
        : [...new Set(equipo.categoriaIds ?? [])];
      if (!categoriaIds.length) throw new BadRequestException('Elige al menos una categoría');
      const cats = await tx
        .select()
        .from(torneoCategorias)
        .where(
          and(
            inArray(torneoCategorias.id, categoriaIds),
            eq(torneoCategorias.torneoId, c.torneoId),
          ),
        );
      if (cats.length !== categoriaIds.length)
        throw new NotFoundException('Categoría no encontrada');
      const cerrada = cats.find((x) => x.inscripcionCerrada);
      if (cerrada) throw new ConflictException(`La inscripción de ${cerrada.nombre} está cerrada`);

      const nuevas = await tx
        .insert(torneoInscripciones)
        .values(
          cats.map((x) => ({
            categoriaId: x.id,
            nombreEquipo: eq_.nombre,
            academiaId: eq_.academiaId,
            equipoId: eq_.id,
            origen: 'enlace_abierto' as const,
            valorInscripcion: x.valorInscripcion,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: torneoInscripciones.id, categoriaId: torneoInscripciones.categoriaId });
      if (!nuevas.length) throw new ConflictException('Ese equipo ya está inscrito');
      // Un uso por equipo inscrito: `usos_maximos` cuenta equipos.
      await tx
        .insert(torneoCodigosCanjes)
        .values({ codigoId: c.id, usuarioId, equipoId: eq_.id })
        .onConflictDoNothing();
      return { torneoId: c.torneoId, torneo: torneo.nombre, rol: null, inscripciones: nuevas };
    });
  }

  // ---------- Paso 3: sugerencia, formato y plantillas ----------

  /** Los confirmados de la categoría, en orden estable (siembra, confirmación, id). */
  async confirmados(categoriaId: string, tx: EjecutorDb = this.db.db): Promise<EquipoReparto[]> {
    return tx
      .select({
        id: torneoInscripciones.id,
        nombre: torneoInscripciones.nombreEquipo,
        academiaId: torneoInscripciones.academiaId,
        siembra: torneoInscripciones.siembra,
      })
      .from(torneoInscripciones)
      .where(
        and(
          eq(torneoInscripciones.categoriaId, categoriaId),
          eq(torneoInscripciones.estado, 'confirmada'),
        ),
      )
      .orderBy(
        asc(torneoInscripciones.siembra),
        asc(torneoInscripciones.confirmadaEn),
        asc(torneoInscripciones.id),
      );
  }

  /** El esquema con los equipos reales: reparto (manual o sorteado) y siembra. */
  static esquemaCon(formato: Formato, equipos: readonly EquipoReparto[], semilla?: number) {
    const r = repartir(formato, equipos, semilla ?? formato.sorteo);
    const nombres = r.orden.map((e) => e.nombre);
    const grupos = formato.inicio === 'grupos' ? r.grupos.map((g) => g.map((e) => e.nombre)) : [];
    return { esquema: calcularEsquema(formato, nombres, grupos), reparto: r };
  }

  async sugerencia(
    usuarioId: string,
    torneoId: string,
    categoriaId: string,
    opciones: { fechas?: number; partidosPorFecha?: number; sorteo?: number },
  ): Promise<{
    equipos: number;
    fechasDisponibles: number | null;
    /** De dónde sale `fechasDisponibles`: indicadas a mano, días de juego marcados o una por semana. */
    origenFechas: OrigenFechas | null;
    aviso: string | null;
    opciones: OpcionConEsquema[];
  }> {
    const { torneo } = await this.exigir(usuarioId, torneoId, 'staff');
    await this.categoria(torneoId, categoriaId);
    const equipos = await this.confirmados(categoriaId);
    const calculadas = fechasDisponibles(torneo.fechaInicio, torneo.fechaFin, torneo.diasJuego);
    const fechas = opciones.fechas ?? calculadas.fechas;
    const origenFechas: OrigenFechas | null =
      opciones.fechas !== undefined ? 'manual' : calculadas.origen;
    const s: Sugerencia = sugerirFormato(equipos.length, {
      fechas,
      partidosPorFecha: opciones.partidosPorFecha ?? null,
    });
    return {
      equipos: equipos.length,
      fechasDisponibles: fechas,
      origenFechas,
      aviso: s.aviso,
      opciones: s.opciones.map((o) => ({
        ...o,
        esquema: TorneosService.esquemaCon(o.formato, equipos, opciones.sorteo ?? 0).esquema,
      })),
    };
  }

  /**
   * Guarda el formato de la categoría como fases en borrador: una de grupos
   * (si empieza en grupos) y una de llaves por copa. Se puede cambiar todo
   * mientras ninguna fase haya empezado. La deja en el paso 3.
   */
  async guardarFormato(
    usuarioId: string,
    torneoId: string,
    categoriaId: string,
    entrada: unknown,
    sorteo?: number,
  ) {
    await this.exigir(usuarioId, torneoId, 'staff', true);
    await this.categoria(torneoId, categoriaId);
    const formato = this.parsear(formatoSchema, entrada);
    if (sorteo !== undefined) formato.sorteo = sorteo;
    return this.escribirFases(categoriaId, formato, undefined, usuarioId);
  }

  private parsear<T>(
    schema: {
      safeParse: (
        x: unknown,
      ) =>
        | { success: true; data: T }
        | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
    },
    entrada: unknown,
  ): T {
    const r = schema.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException(
        r.error.issues.map((i) => `${i.path.map(String).join('.') || 'config'}: ${i.message}`),
      );
    }
    return r.data;
  }

  /**
   * Con `ejecutor` dentro de una transacción, corre en ella (como savepoint):
   * así `crearPlantilla` aplica a varias categorías todo o nada.
   */
  private async escribirFases(
    categoriaId: string,
    entrada: Formato,
    ejecutor: EjecutorDb = this.db.db,
    actorId: string | null = null,
  ) {
    let esquema!: Esquema;
    let formato = entrada;
    const avisosPendientes: { torneoId: string; equipoId: string; texto: string }[] = [];

    await ejecutor.transaction(async (tx) => {
      await tx.execute(sql`select id from torneo_categorias where id = ${categoriaId} for update`);
      const fasesActuales = await tx
        .select()
        .from(torneoFases)
        .where(eq(torneoFases.categoriaId, categoriaId))
        .orderBy(asc(torneoFases.orden));

      const faseEmpezada = async (faseId: string, estado: string): Promise<boolean> => {
        if (estado === 'cerrada') return true;
        const [tpIniciado] = await tx
          .select({ id: torneoPartidos.id })
          .from(torneoPartidos)
          .where(
            and(
              eq(torneoPartidos.faseId, faseId),
              sql`${torneoPartidos.estado} not in ('pendiente_equipos', 'programado')`,
            ),
          )
          .limit(1);
        if (tpIniciado) return true;
        const [pEquipoIniciado] = await tx
          .select({ id: partidos.id })
          .from(partidos)
          .innerJoin(torneoPartidos, eq(torneoPartidos.id, partidos.torneoPartidoId))
          .where(and(eq(torneoPartidos.faseId, faseId), ne(partidos.estado, 'pendiente')))
          .limit(1);
        return Boolean(pEquipoIniciado);
      };

      const borrarFasesPendientes = async (faseIds: string[]) => {
        if (!faseIds.length) return;
        const tpIds = (
          await tx
            .select({ id: torneoPartidos.id })
            .from(torneoPartidos)
            .where(inArray(torneoPartidos.faseId, faseIds))
        ).map((r) => r.id);
        if (tpIds.length) {
          await tx
            .delete(partidos)
            .where(and(inArray(partidos.torneoPartidoId, tpIds), eq(partidos.estado, 'pendiente')));
        }
        await tx.delete(torneoFases).where(inArray(torneoFases.id, faseIds));
      };

      const empezadasIds = new Set<string>();
      for (const f of fasesActuales) {
        if (await faseEmpezada(f.id, f.estado)) empezadasIds.add(f.id);
      }

      if (empezadasIds.size > 0) {
        const faseGrupos = fasesActuales.find((f) => f.tipo === 'grupos');
        const llavesActuales = fasesActuales.filter((f) => f.tipo === 'llaves');
        const algunaLlaveEmpezada = llavesActuales.some((f) => empezadasIds.has(f.id));

        if (!faseGrupos || algunaLlaveEmpezada) {
          throw new ConflictException(
            'Ya comenzaron los partidos de llaves: solo se pueden editar las fases que no han empezado',
          );
        }

        const formatoPrevio = formatoSchema.parse(faseGrupos.config);
        const gruposPrevios = formatoPrevio.reparto?.length ?? formatoPrevio.grupos;
        // Si el cliente no envía `reparto` (como hace el panel), se interpreta como sin cambios
        // respecto al reparto guardado; si sí lo envía, se valida que coincida con el guardado.
        const repartoEnviado = formato.reparto;
        const cambioReparto =
          repartoEnviado !== undefined &&
          JSON.stringify(repartoEnviado) !== JSON.stringify(formatoPrevio.reparto ?? null);
        const gruposEfectivos = repartoEnviado?.length ?? formato.grupos;
        const cambioGrupos =
          formato.inicio !== formatoPrevio.inicio ||
          gruposEfectivos !== gruposPrevios ||
          formato.vuelta !== formatoPrevio.vuelta ||
          JSON.stringify(formato.puntos) !== JSON.stringify(formatoPrevio.puntos) ||
          JSON.stringify(formato.desempates) !== JSON.stringify(formatoPrevio.desempates) ||
          cambioReparto;
        if (cambioGrupos) {
          throw new ConflictException(
            'La fase de grupos ya comenzó: no se pueden cambiar los grupos, el reparto, los puntos ni los desempates; sí puedes editar las reglas de las llaves futuras',
          );
        }

        if (faseGrupos.estado === 'cerrada') {
          const cambioClasificacion =
            formato.pasan !== formatoPrevio.pasan ||
            formato.mejores !== formatoPrevio.mejores ||
            formato.resto !== formatoPrevio.resto ||
            JSON.stringify(formato.destinos) !== JSON.stringify(formatoPrevio.destinos);
          if (cambioClasificacion) {
            throw new ConflictException(
              'Los grupos ya están cerrados: solo puedes ajustar las reglas de las llaves no empezadas (ida/vuelta, penales, tercer puesto y nombres de copas)',
            );
          }
        }

        // Conserva la fase de grupos intacta (incluyendo su reparto y grupos guardados).
        const formatoActualizado: Formato = {
          ...formatoPrevio,
          grupos: gruposPrevios,
          pasan: formato.pasan,
          mejores: Math.min(formato.mejores, gruposPrevios),
          resto: formato.resto,
          destinos: formato.destinos,
          cruce: formato.cruce,
          empateLlaves: formato.empateLlaves,
          tercerPuesto: formato.tercerPuesto,
          nombresCopas: formato.nombresCopas,
          walkover: formato.walkover,
        };

        // Calcula el esquema con los grupos reales guardados en BD (no con los confirmados de hoy).
        const gruposDb = await tx
          .select()
          .from(torneoGrupos)
          .where(eq(torneoGrupos.faseId, faseGrupos.id))
          .orderBy(asc(torneoGrupos.orden));
        if (gruposDb.length > 0) {
          const grupoIds = gruposDb.map((g) => g.id);
          const [miembros, inscs] = await Promise.all([
            tx
              .select()
              .from(torneoGruposEquipos)
              .where(inArray(torneoGruposEquipos.grupoId, grupoIds))
              .orderBy(asc(torneoGruposEquipos.orden)),
            tx
              .select({ id: torneoInscripciones.id, nombre: torneoInscripciones.nombreEquipo })
              .from(torneoInscripciones)
              .where(eq(torneoInscripciones.categoriaId, categoriaId)),
          ]);
          const nombrePorId = new Map(inscs.map((i) => [i.id, i.nombre]));
          const gruposNombres = gruposDb.map((g) =>
            miembros
              .filter((m) => m.grupoId === g.id)
              .map((m) => nombrePorId.get(m.inscripcionId) ?? m.inscripcionId),
          );
          esquema = calcularEsquema(formatoActualizado, gruposNombres.flat(), gruposNombres);
        } else {
          const equiposCat = await this.confirmados(categoriaId, tx);
          esquema = TorneosService.esquemaCon(formatoActualizado, equiposCat).esquema;
        }
        formato = formatoActualizado;

        await tx
          .update(torneoFases)
          .set({ config: formatoActualizado })
          .where(eq(torneoFases.id, faseGrupos.id));

        const cambioEstructuraLlaves =
          formatoActualizado.pasan !== formatoPrevio.pasan ||
          formatoActualizado.mejores !== formatoPrevio.mejores ||
          formatoActualizado.resto !== formatoPrevio.resto ||
          JSON.stringify(formatoActualizado.destinos) !== JSON.stringify(formatoPrevio.destinos) ||
          formatoActualizado.cruce !== formatoPrevio.cruce ||
          formatoActualizado.tercerPuesto !== formatoPrevio.tercerPuesto;

        // Si el cambio no altera la estructura del cuadro (p. ej. nombres de copas, empateLlaves
        // o walkover), actualiza config y nombres en sitio sin borrar las llaves ni sus horarios.
        if (!cambioEstructuraLlaves && llavesActuales.length === esquema.copas.length) {
          for (let i = 0; i < llavesActuales.length; i++) {
            const faseLlave = llavesActuales[i];
            const copaKey = COPAS[(faseLlave.copaOrden ?? i + 1) - 1] ?? COPAS[i] ?? 'C1';
            const copaNombre = esquema.copas[i]?.nombre ?? nombreCopa(formatoActualizado, copaKey);
            await tx
              .update(torneoFases)
              .set({ config: formatoActualizado, copaNombre })
              .where(eq(torneoFases.id, faseLlave.id));
          }
          return;
        }

        // Cambio estructural: recopila avisos para los equipos que ya tenían partidos publicados.
        const llavesPublicadasIds = llavesActuales
          .filter((f) => f.estado !== 'borrador')
          .map((f) => f.id);
        if (llavesPublicadasIds.length > 0) {
          const afectados = await tx
            .select({
              localId: torneoPartidos.localId,
              visitanteId: torneoPartidos.visitanteId,
            })
            .from(torneoPartidos)
            .where(inArray(torneoPartidos.faseId, llavesPublicadasIds));
          const inscAfectadas = [
            ...new Set(
              afectados.flatMap((p) =>
                [p.localId, p.visitanteId].filter((x): x is string => Boolean(x)),
              ),
            ),
          ];
          if (inscAfectadas.length > 0) {
            const [[infoCat], equiposAfectados] = await Promise.all([
              tx
                .select({
                  categoria: torneoCategorias.nombre,
                  torneo: torneos.nombre,
                  torneoId: torneos.id,
                })
                .from(torneoCategorias)
                .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
                .where(eq(torneoCategorias.id, categoriaId))
                .limit(1),
              tx
                .select({
                  equipoId: torneoInscripciones.equipoId,
                  nombre: torneoInscripciones.nombreEquipo,
                })
                .from(torneoInscripciones)
                .where(inArray(torneoInscripciones.id, inscAfectadas)),
            ]);
            if (infoCat) {
              const vistos = new Set<string>();
              for (const eqAfectado of equiposAfectados) {
                if (!eqAfectado.equipoId || vistos.has(eqAfectado.equipoId)) continue;
                vistos.add(eqAfectado.equipoId);
                avisosPendientes.push({
                  torneoId: infoCat.torneoId,
                  equipoId: eqAfectado.equipoId,
                  texto: textos.avisos.llavesReprogramadas(
                    infoCat.torneo,
                    eqAfectado.nombre,
                    infoCat.categoria,
                  ),
                });
              }
            }
          }
        }

        await borrarFasesPendientes(llavesActuales.map((f) => f.id));

        const nuevasLlaves: (typeof torneoFases.$inferInsert)[] = esquema.copas.map((copa, i) => ({
          categoriaId,
          orden: i + 2,
          tipo: 'llaves',
          copaOrden: i + 1,
          copaNombre: copa.nombre,
          config: formatoActualizado,
        }));
        if (nuevasLlaves.length) await tx.insert(torneoFases).values(nuevasLlaves);
        return;
      }

      const equipos = await this.confirmados(categoriaId, tx);
      const ids = equipos.map((e) => e.id);
      if (formato.inicio !== 'grupos') formato = { ...formato, reparto: undefined };
      if (formato.reparto?.length) {
        const errores = erroresDeReparto(formato.reparto, ids);
        if (errores.length) throw new BadRequestException(errores);
        // El reparto manual manda sobre la cantidad de grupos.
        const grupos = formato.reparto.length;
        formato = { ...formato, grupos, mejores: Math.min(formato.mejores, grupos) };
      }
      // Foto de los confirmados al guardar: `GET .../fases` avisa si cambian.
      formato = { ...formato, inscritos: ids };
      esquema = TorneosService.esquemaCon(formato, equipos).esquema;

      await borrarFasesPendientes(fasesActuales.map((f) => f.id));
      const filas: (typeof torneoFases.$inferInsert)[] = [];
      if (formato.inicio === 'grupos') {
        filas.push({ categoriaId, orden: 1, tipo: 'grupos', config: formato });
      }
      esquema.copas.forEach((copa, i) => {
        filas.push({
          categoriaId,
          orden: filas.length + 1,
          tipo: 'llaves',
          copaOrden: formato.inicio === 'grupos' ? i + 1 : null,
          copaNombre: formato.inicio === 'grupos' ? copa.nombre : null,
          config: formato,
        });
      });
      // Eliminación directa con menos de 2 confirmados todavía no arma llaves,
      // pero el formato se guarda igual, en una fase de llaves en borrador.
      if (!filas.length) filas.push({ categoriaId, orden: 1, tipo: 'llaves', config: formato });
      await tx.insert(torneoFases).values(filas);
      await tx
        .update(torneoCategorias)
        .set({ pasoActual: sql`greatest(${torneoCategorias.pasoActual}, 3)` })
        .where(eq(torneoCategorias.id, categoriaId));
    });

    await this.eventosDominio?.emitirNovedadStaff({
      torneo: avisosPendientes.map(({ torneoId, equipoId }) => ({
        tipo: 'torneo_calendario',
        equipoId,
        referencia: torneoId,
        llaves: true,
      })),
      actorId,
    });
    if (avisosPendientes.length > 0 && this.notificador) {
      for (const aviso of avisosPendientes) {
        try {
          const personas = await this.notificador.personasDelEquipo(aviso.equipoId);
          await this.notificador.avisarTutoresVarios(
            personas.map((personaId) => ({ personaId, texto: aviso.texto })),
          );
        } catch (error) {
          this.logger.warn(
            `No salió el aviso de llaves reprogramadas al equipo ${aviso.equipoId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }

    return { formato, esquema };
  }

  async formato(usuarioId: string, torneoId: string, categoriaId: string, sorteo?: number) {
    await this.exigir(usuarioId, torneoId, 'planillero');
    await this.categoria(torneoId, categoriaId);
    const [fase] = await this.db.db
      .select({ config: torneoFases.config })
      .from(torneoFases)
      .where(eq(torneoFases.categoriaId, categoriaId))
      .orderBy(asc(torneoFases.orden))
      .limit(1);
    if (!fase) return { formato: null, esquema: null, reparto: null, aviso: null };
    const formato = formatoSchema.parse(fase.config);
    const equipos = await this.confirmados(categoriaId);
    const { esquema, reparto } = TorneosService.esquemaCon(formato, equipos, sorteo);
    return {
      formato,
      esquema,
      reparto: {
        estado: reparto.estado,
        grupos:
          formato.inicio === 'grupos'
            ? reparto.grupos.map((g) => g.map((e) => ({ id: e.id, nombre: e.nombre })))
            : [],
      },
      aviso: avisoDeInscritos(
        formato,
        equipos.map((e) => e.id),
      ),
    };
  }

  private async plantilla(usuarioId: string, plantillaId: string, escritura: boolean) {
    const [p] = await this.db.db
      .select()
      .from(torneoPlantillas)
      .where(eq(torneoPlantillas.id, plantillaId));
    if (!p) throw new NotFoundException('Plantilla no encontrada');
    try {
      await this.exigirDueno(
        usuarioId,
        { academiaId: p.academiaId, organizadorId: p.organizadorId },
        escritura,
      );
    } catch (e) {
      if (e instanceof NotFoundException) throw new NotFoundException('Plantilla no encontrada');
      throw e;
    }
    return p;
  }

  /** La plantilla, solo si es del mismo dueño que el torneo; si no, 404 como `aplicarPlantilla`. */
  private async plantillaDelDueno(
    usuarioId: string,
    plantillaId: string,
    dueno: Dueno,
  ): Promise<string> {
    const p = await this.plantilla(usuarioId, plantillaId, false);
    const delDueno = dueno.academiaId
      ? p.academiaId === dueno.academiaId
      : !!dueno.organizadorId && p.organizadorId === dueno.organizadorId;
    if (!delDueno) throw new NotFoundException('Plantilla no encontrada');
    return p.id;
  }

  private vistaPlantilla(p: typeof torneoPlantillas.$inferSelect) {
    return {
      id: p.id,
      academiaId: p.academiaId,
      organizadorId: p.organizadorId,
      nombre: p.nombre,
      config: p.config as ReglasPlantilla,
      vecesUsada: p.vecesUsada,
      actualizadoEn: p.actualizadoEn,
    };
  }

  async plantillas(usuarioId: string, dueno: Dueno) {
    await this.exigirDueno(usuarioId, dueno, false);
    const filas = await this.db.db
      .select()
      .from(torneoPlantillas)
      .where(
        dueno.academiaId
          ? eq(torneoPlantillas.academiaId, dueno.academiaId)
          : eq(torneoPlantillas.organizadorId, dueno.organizadorId as string),
      )
      .orderBy(desc(torneoPlantillas.actualizadoEn));
    return filas.map((p) => this.vistaPlantilla(p));
  }

  /**
   * Guarda una plantilla: con `config` (reglas) o desde el formato de una
   * categoría (`torneoId` + `categoriaId`). Se guardan las reglas, no los
   * equipos. Con `aplicarA`, la aplica además a otras categorías del torneo.
   */
  async crearPlantilla(
    usuarioId: string,
    dueno: Dueno,
    datos: {
      nombre: string;
      config?: unknown;
      torneoId?: string;
      categoriaId?: string;
      aplicarA?: string[];
    },
  ) {
    await this.exigirDueno(usuarioId, dueno, true);
    let reglas: ReglasPlantilla;
    if (datos.config !== undefined) {
      reglas = this.parsear(plantillaSchema, datos.config);
    } else if (datos.torneoId && datos.categoriaId) {
      await this.exigir(usuarioId, datos.torneoId, 'staff');
      const actual = await this.formato(usuarioId, datos.torneoId, datos.categoriaId);
      if (!actual.formato || !actual.esquema) {
        throw new BadRequestException('Esa categoría todavía no tiene formato');
      }
      reglas = plantillaDesdeFormato(actual.formato, actual.esquema.equipos);
    } else {
      throw new BadRequestException('Envía las reglas o la categoría de la que sale la plantilla');
    }
    // Se valida todo antes de escribir, y plantilla y aplicación van en una
    // sola transacción: si una categoría falla, no queda nada a medias.
    const aplicarA = [...new Set(datos.aplicarA ?? [])];
    if (aplicarA.length) {
      if (!datos.torneoId) {
        throw new BadRequestException('Para aplicar la plantilla indica el torneo');
      }
      const { torneo } = await this.exigir(usuarioId, datos.torneoId, 'staff', true);
      const mismoDueno = dueno.academiaId
        ? torneo.academiaOrganizadoraId === dueno.academiaId
        : torneo.organizadorId === dueno.organizadorId;
      if (!mismoDueno) {
        throw new BadRequestException('La plantilla y el torneo deben ser del mismo dueño');
      }
      for (const cid of aplicarA) await this.categoria(datos.torneoId, cid);
    }
    const final = await this.db.db.transaction(async (tx) => {
      const [p] = await tx
        .insert(torneoPlantillas)
        .values({
          academiaId: dueno.academiaId ?? null,
          organizadorId: dueno.organizadorId ?? null,
          nombre: datos.nombre.trim(),
          config: reglas,
          creadoPor: usuarioId,
        })
        .returning();
      for (const cid of aplicarA) await this.aplicarReglas(tx, cid, p);
      const [despues] = await tx
        .select()
        .from(torneoPlantillas)
        .where(eq(torneoPlantillas.id, p.id));
      return despues;
    });
    return { ...this.vistaPlantilla(final), aplicadaA: aplicarA };
  }

  async actualizarPlantilla(
    usuarioId: string,
    plantillaId: string,
    datos: { nombre?: string; config?: unknown },
  ) {
    await this.plantilla(usuarioId, plantillaId, true);
    const [p] = await this.db.db
      .update(torneoPlantillas)
      .set({
        nombre: datos.nombre?.trim(),
        config:
          datos.config === undefined ? undefined : this.parsear(plantillaSchema, datos.config),
        actualizadoEn: new Date(),
      })
      .where(eq(torneoPlantillas.id, plantillaId))
      .returning();
    return this.vistaPlantilla(p);
  }

  async borrarPlantilla(usuarioId: string, plantillaId: string): Promise<void> {
    await this.plantilla(usuarioId, plantillaId, true);
    await this.db.db.delete(torneoPlantillas).where(eq(torneoPlantillas.id, plantillaId));
  }

  /** Aplica una plantilla a una categoría con sus equipos confirmados y la deja en el paso 3. */
  async aplicarPlantilla(
    usuarioId: string,
    torneoId: string,
    categoriaId: string,
    plantillaId: string,
  ) {
    const { torneo } = await this.exigir(usuarioId, torneoId, 'staff', true);
    await this.categoria(torneoId, categoriaId);
    const [p] = await this.db.db
      .select()
      .from(torneoPlantillas)
      .where(eq(torneoPlantillas.id, plantillaId));
    // Solo las plantillas del mismo dueño del torneo.
    const delDueno =
      p &&
      ((p.academiaId && p.academiaId === torneo.academiaOrganizadoraId) ||
        (p.organizadorId && p.organizadorId === torneo.organizadorId));
    if (!delDueno) throw new NotFoundException('Plantilla no encontrada');

    return this.db.db.transaction((tx) => this.aplicarReglas(tx, categoriaId, p));
  }

  private async aplicarReglas(
    tx: EjecutorDb,
    categoriaId: string,
    p: typeof torneoPlantillas.$inferSelect,
  ) {
    const reglas = this.parsear(plantillaSchema, p.config);
    const n = (await this.confirmados(categoriaId, tx)).length;
    const resultado = await this.escribirFases(categoriaId, formatoDesdePlantilla(reglas, n), tx);
    await tx
      .update(torneoPlantillas)
      .set({ vecesUsada: sql`${torneoPlantillas.vecesUsada} + 1` })
      .where(eq(torneoPlantillas.id, p.id));
    return resultado;
  }

  /** Organizador/staff/planillero del torneo o miembro/admin de una academia/equipo inscrito. */
  async exigirAccesoConsulta(
    usuarioId: string,
    torneoId: string,
  ): Promise<{ id: string; nombre: string; rol: RolTorneo | null }> {
    const [torneo] = await this.db.db
      .select()
      .from(torneos)
      .where(eq(torneos.id, torneoId))
      .limit(1);
    if (!torneo) throw new NotFoundException('Torneo no encontrado');

    const rol = await this.rolEnTorneo(usuarioId, torneo);
    if (rol) return { id: torneo.id, nombre: torneo.nombre, rol };

    const [equiposUsuario, academiasAdmin] = await Promise.all([
      this.membresias.equiposDe(usuarioId),
      this.membresias.academiasQueAdministra(usuarioId),
    ]);
    const equipoIds = equiposUsuario.map((e) => e.equipoId);
    const academiaIds = [
      ...new Set([
        ...equiposUsuario.map((e) => e.academiaId),
        ...academiasAdmin.map((a) => a.academiaId),
      ]),
    ];

    if (equipoIds.length > 0 || academiaIds.length > 0) {
      const [participa] = await this.db.db
        .select({ id: torneoInscripciones.id })
        .from(torneoInscripciones)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
        .where(
          and(
            eq(torneoCategorias.torneoId, torneoId),
            inArray(torneoInscripciones.estado, ['confirmada', 'pendiente']),
            equipoIds.length > 0 && academiaIds.length > 0
              ? sql`(${inArray(torneoInscripciones.equipoId, equipoIds)} or ${inArray(torneoInscripciones.academiaId, academiaIds)})`
              : equipoIds.length > 0
                ? inArray(torneoInscripciones.equipoId, equipoIds)
                : inArray(torneoInscripciones.academiaId, academiaIds),
          ),
        )
        .limit(1);
      if (participa) return { id: torneo.id, nombre: torneo.nombre, rol: null };
    }

    throw new NotFoundException('Torneo no encontrado');
  }
}
