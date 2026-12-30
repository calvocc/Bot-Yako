import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  construirClaveFotoComunidad,
  type ObjetoR2,
  R2Service,
  sanitizarImagenSinMetadatos,
} from '../almacenamiento';
import type { AccesoAcademia } from '../api/acceso.service';
import { esEquipoDeFamilias } from '../academias/tipo';
import type { TipoReaccion } from '../api/dto';
import type { SesionActiva } from '../api/sesiones.service';
import { TypedConfigService } from '../config/config.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  academiaPersonal,
  academiaPersonalEquipos,
  acudientesContacto,
  autorizacionesAcudiente,
  comunidadBloqueosGraves,
  denunciasFoto,
  equipos,
  familiaresInvitados,
  fotoPersonas,
  fotos,
  invitadosAcceso,
  jugadores,
  partidos,
  personas,
  reacciones,
  sesiones,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { MembresiasService } from '../identidad/membresias.service';
import { nombreCortoEnEquipo } from '../insignias/nombres';
import { hijosEnFamilias } from '../familias/hijos-en-familias';
import { conMuroPropio } from '../familias/plan-vigente';
import { hoyLocal } from '../partidos/fechas';
import { normalizarPermisos, rolEfectivoDePersonal } from '../personal/permisos';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import type { AmbitoEscrituraAcademia } from '../torneos/invitada';
import {
  type AccionResolucionDenuncia,
  calcularEvidenciaHasta,
  DIAS_EVIDENCIA_GRAVE_POR_DEFECTO,
  DIAS_EVIDENCIA_POR_DEFECTO,
  esFotoVisibleParaAudiencia,
  type EstadoDenunciaFoto,
  type EstadoFoto,
  type EstadoReincidencia,
  ETIQUETA_MOTIVO_DENUNCIA,
  evaluarReincidencia,
  type MotivoDenunciaFoto,
  puedeStaffSubirFotoEnEquipo,
  puedeSubirFotoEnEstadoPartido,
  textoAvisoRetiroAutor,
} from './reglas-fotos';

const SUBIR_PIDE_PLAN = 'Para subir fotos al muro de tu hijo necesitas el plan Jugador o Equipo';

export interface FotoPersonaMarcada {
  personaId: string;
  nombre: string;
}

export interface FotoComunidadVista {
  id: string;
  partidoId: string;
  equipoId: string;
  /** El niño al que está enlazada. `null` ante un familiar invitado si es otro niño. */
  jugadorId: string | null;
  /** `null` ante un familiar invitado: no sabe quién la subió. */
  subidaPorId: string | null;
  subidaPorNombre: string;
  subidaPorRol: 'familia' | 'entrenador';
  personasMarcadas: FotoPersonaMarcada[];
  url: string;
  /** Reacción propia del usuario o niño que consulta. */
  miReaccion: TipoReaccion | null;
  conteo: ConteoReacciones;
  creadoEn: string;
}

/** Cuántas personas tocaron cada una, contando a quien mira. Solo trae las que tienen alguna. */
export type ConteoReacciones = Partial<Record<TipoReaccion, number>>;

export type VisorFotos =
  | { cara: 'staff'; usuarioId: string }
  | {
      cara: 'familia';
      usuarioId: string;
      /** Sus hijos en el equipo: con el muro apagado, sus fotos las sigue viendo su familia. */
      personasPropias: ReadonlySet<string>;
    }
  | VisorDeNino;

/** Quien mira sin ser usuario: el propio niño, o un familiar invitado que lo sigue. */
export type VisorDeNino =
  | { cara: 'jugador'; personaId: string }
  | { cara: 'invitado'; invitadoId: string; personaId: string };

/** Para quién se cuentan las fotos de una lista de partidos. */
export type QuienCuentaFotos =
  | { cara: 'staff'; usuarioId: string }
  | { cara: 'familia'; usuarioId: string }
  | { cara: 'jugador'; personaId: string };

/** De dónde baja la imagen cada quien: cada vista entra con su propia sesión. */
export type PrefijoFotos =
  '/api/v1/comunidad/fotos' | '/api/v1/jugador/fotos' | '/api/v1/familiar/fotos';

export const prefijoFotosDe = (cara: VisorFotos['cara']): PrefijoFotos =>
  cara === 'jugador'
    ? '/api/v1/jugador/fotos'
    : cara === 'invitado'
      ? '/api/v1/familiar/fotos'
      : '/api/v1/comunidad/fotos';

/** La reacción de quien mira, sea usuario, niño o familiar invitado. */
export function reaccionPropia(
  visor: VisorDeNino | { cara: 'staff' | 'familia'; usuarioId: string },
): SQL {
  if (visor.cara === 'invitado') return eq(reacciones.invitadoId, visor.invitadoId);
  if (visor.cara === 'jugador') return eq(reacciones.personaId, visor.personaId);
  return eq(reacciones.usuarioId, visor.usuarioId);
}

/**
 * Cuántas reacciones tiene cada publicación o foto. Lo ven todos, sin nombres. No
 * cuenta la del familiar invitado que perdió el acceso: tampoco sale en la lista.
 */
export async function contarReacciones(
  db: EjecutorDb,
  columna: typeof reacciones.publicacionId | typeof reacciones.fotoId,
  ids: readonly string[],
): Promise<Map<string, ConteoReacciones>> {
  const porId = new Map<string, ConteoReacciones>();
  if (ids.length === 0) return porId;
  const filas = await db
    .select({ id: columna, tipo: reacciones.tipo, total: count() })
    .from(reacciones)
    .leftJoin(familiaresInvitados, eq(familiaresInvitados.id, reacciones.invitadoId))
    .where(and(inArray(columna, [...ids]), isNull(familiaresInvitados.revocadoEn)))
    .groupBy(columna, reacciones.tipo);

  for (const { id, tipo, total } of filas) {
    if (id) porId.set(id, { ...porId.get(id), [tipo]: total });
  }

  return porId;
}

export interface HijoElegibleEnEquipo {
  jugadorId: string;
  personaId: string;
  nombre: string;
}

export interface NinoElegibleFoto {
  personaId: string;
  jugadorId: string;
  nombre: string;
  dorsal: number | null;
  autorizadoFotoComunidad: boolean;
}

export interface RespuestaFotosPartidoAdulto {
  partidoId: string;
  equipoId: string;
  estadoPartido: string;
  abierto: boolean;
  fotos: FotoComunidadVista[];
  puedeSubir: boolean;
  motivoNoPuedeSubir: string | null;
  /** `recibeFotos`: en un equipo de familias, solo el hijo que tiene plan. */
  hijosEnEquipo: (HijoElegibleEnEquipo & { recibeFotos: boolean })[];
  ninosElegibles: NinoElegibleFoto[];
}

export interface RespuestaFotosPartidoDeNino {
  partidoId: string;
  abierto: boolean;
  fotos: FotoComunidadVista[];
}

export interface DenunciaFotoVista {
  id: string;
  academiaId: string;
  fotoId: string;
  partidoId: string;
  equipoId: string;
  equipoNombre: string;
  rival: string;
  fechaPartido: string;
  fotoEstado: EstadoFoto;
  fotoUrl: string;
  subidaPorId: string;
  subidaPorNombre: string;
  /** Visible solo para administradores ajenos a la foto; confidencial si el visor subió la foto. */
  denunciadaPorTipo: 'usuario' | 'jugador' | 'invitado' | 'anonimizado' | 'confidencial';
  denunciadaPorNombre: string;
  /** `false` si quien consulta es el autor de la foto (no puede absolverse a sí mismo). */
  puedeResolver: boolean;
  motivo: MotivoDenunciaFoto;
  motivoEtiqueta: string;
  detalle: string | null;
  esCasoGrave: boolean;
  /** ID del bloqueo grave activo asociado a esta denuncia o autor en la academia (si existe). */
  bloqueoId: string | null;
  estado: EstadoDenunciaFoto;
  resolucionNota: string | null;
  resueltaPorNombre: string | null;
  resueltaEn: string | null;
  evidenciaHasta: string | null;
  reincidenciaAutor: {
    retiradasCount: number;
    nivel: 0 | 1 | 2 | 3;
    bloqueadoPermanente: boolean;
    suspendidoHasta: string | null;
  };
  creadoEn: string;
}

export interface AccesoVerificadorComunidad {
  academiasDe(usuarioId: string): Promise<AccesoAcademia[]>;
  exigirPermiso(
    usuarioId: string,
    academiaId: string,
    permiso: 'ninos_editar' | 'equipos_editar',
    opciones?: {
      escritura?: boolean;
      ambito?: AmbitoEscrituraAcademia;
      equipoIds?: string | readonly string[];
    },
  ): Promise<AccesoAcademia>;
}

/** Exactamente uno de los tres. */
type AutorDenuncia =
  | { usuarioId: string; personaId?: undefined; invitadoId?: undefined }
  | { personaId: string; usuarioId?: undefined; invitadoId?: undefined }
  | { invitadoId: string; usuarioId?: undefined; personaId?: undefined };

/**
 * Los familiares invitados de un niño cuentan como uno solo, también los que ya
 * quitaron: si no, bastaría con invitar a otro para volver a ocultar la foto.
 */
function denunciaDe(autor: AutorDenuncia): SQL {
  if (autor.usuarioId !== undefined) return eq(denunciasFoto.usuarioId, autor.usuarioId);
  if (autor.personaId !== undefined) return eq(denunciasFoto.personaId, autor.personaId);
  return sql`${denunciasFoto.invitadoId} in (
    select f.id from familiares_invitados f
    where f.persona_id = (
      select i.persona_id from familiares_invitados i where i.id = ${autor.invitadoId}))`;
}

interface PartidoContexto {
  id: string;
  equipoId: string;
  equipoNombre: string;
  academiaId: string;
  estado: string;
  rival: string;
  fecha: string;
}

const idsDePersonas = (hijos: readonly HijoElegibleEnEquipo[]): Set<string> =>
  new Set(hijos.map((h) => h.personaId));

const visorDeSesion = (sesion: SesionActiva, hijos: readonly HijoElegibleEnEquipo[]): VisorFotos =>
  sesion.cara === 'familia'
    ? { cara: 'familia', usuarioId: sesion.usuarioId, personasPropias: idsDePersonas(hijos) }
    : { cara: 'staff', usuarioId: sesion.usuarioId };

function personasDelVisor(visor?: VisorFotos): ReadonlySet<string> | undefined {
  if (visor?.cara === 'familia') return visor.personasPropias;
  return visor?.cara === 'jugador' || visor?.cara === 'invitado'
    ? new Set([visor.personaId])
    : undefined;
}

/**
 * Servicio del módulo Comunidad — Entrega 2:
 * Fotos por partido (R2 privado + sanitización EXIF/GPS preservando Orientation),
 * autorización `foto_comunidad` (Ley 1581), regla `muro_equipo` y nombres cortos,
 * denuncias con ocultamiento inmediato, reincidencia, escalamiento reversible de
 * casos graves y purga diaria de evidencia vencida.
 */
@Injectable()
export class ComunidadFotosService {
  private readonly logger = new Logger(ComunidadFotosService.name);

  constructor(
    private readonly db: DbService,
    private readonly autorizaciones: AutorizacionesService,
    private readonly membresias: MembresiasService,
    @Optional() private readonly r2?: R2Service,
    @Optional() private readonly notificador?: NotificadorService,
    @Optional() private readonly config?: TypedConfigService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  private diasEvidencia(): number {
    return this.config?.get('COMUNIDAD_EVIDENCIA_DIAS') ?? DIAS_EVIDENCIA_POR_DEFECTO;
  }

  private diasEvidenciaGrave(): number {
    return this.config?.get('COMUNIDAD_EVIDENCIA_GRAVE_DIAS') ?? DIAS_EVIDENCIA_GRAVE_POR_DEFECTO;
  }

  /** Envuelve avisos asíncronos para que un fallo transitorio nunca tumbe el proceso. */
  private notificarSeguro(promesa: Promise<unknown>, contexto: string): void {
    void promesa.catch((error: unknown) => {
      this.logger.warn(
        `No se pudo enviar aviso (${contexto}): ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  /** Rechaza sesiones de enlaces temporales de invitado (1–7 días): nunca entran a Comunidad. */
  private exigirNoInvitadoTemporal(sesion: SesionActiva): void {
    if (sesion.equipoInvitadoId || sesion.invitadoId) {
      throw new ForbiddenException('Los enlaces temporales de invitado no tienen acceso al muro');
    }
  }

  private async buscarPartido(partidoId: string): Promise<PartidoContexto> {
    const [fila] = await this.db.db
      .select({
        id: partidos.id,
        equipoId: partidos.equipoId,
        equipoNombre: equipos.nombre,
        academiaId: equipos.academiaId,
        estado: partidos.estado,
        rival: partidos.rival,
        fecha: partidos.fecha,
      })
      .from(partidos)
      .innerJoin(equipos, eq(equipos.id, partidos.equipoId))
      .where(eq(partidos.id, partidoId))
      .limit(1);

    if (!fila) throw new NotFoundException('Partido no encontrado');
    return fila;
  }

  private async hijosDeUsuarioEnEquipo(
    usuarioId: string,
    equipoId: string,
  ): Promise<HijoElegibleEnEquipo[]> {
    const [porContacto, porJugador, enFamilias] = await Promise.all([
      this.db.db
        .select({
          jugadorId: jugadores.id,
          personaId: personas.id,
          nombre: personas.nombre,
        })
        .from(acudientesContacto)
        .innerJoin(personas, eq(personas.id, acudientesContacto.personaId))
        .innerJoin(jugadores, eq(jugadores.personaId, personas.id))
        .where(
          and(
            eq(acudientesContacto.usuarioId, usuarioId),
            eq(jugadores.equipoId, equipoId),
            eq(jugadores.activo, true),
            eq(personas.estado, 'activo'),
          ),
        ),
      this.db.db
        .select({
          jugadorId: jugadores.id,
          personaId: personas.id,
          nombre: personas.nombre,
        })
        .from(usuariosJugadores)
        .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .where(
          and(
            eq(usuariosJugadores.usuarioId, usuarioId),
            eq(jugadores.equipoId, equipoId),
            eq(jugadores.activo, true),
            eq(personas.estado, 'activo'),
          ),
        ),
      hijosEnFamilias(this.db.db, [usuarioId], { equipoId }),
    ]);

    const porJugadorId = new Map<string, HijoElegibleEnEquipo>();
    for (const fila of [...porContacto, ...porJugador, ...enFamilias]) {
      if (!porJugadorId.has(fila.jugadorId)) {
        const { jugadorId, personaId, nombre } = fila;
        porJugadorId.set(jugadorId, { jugadorId, personaId, nombre });
      }
    }
    return [...porJugadorId.values()];
  }

  private async fichasDePersonaEnEquipo(personaId: string, equipoId: string): Promise<string[]> {
    const filas = await this.db.db
      .select({ id: jugadores.id })
      .from(jugadores)
      .where(
        and(
          eq(jugadores.personaId, personaId),
          eq(jugadores.equipoId, equipoId),
          eq(jugadores.activo, true),
        ),
      );
    return filas.map((f) => f.id);
  }

  /**
   * Evalúa la reincidencia de `usuarioId` contando sus fotos retiradas por
   * denuncia (las retiradas por anonimización Ley 1581 sin denuncia no castigan al autor).
   */
  async reincidenciaDeUsuario(
    academiaId: string,
    usuarioId: string,
    ahora: Date = new Date(),
    tx: EjecutorDb = this.db.db,
  ): Promise<EstadoReincidencia> {
    const retiradas = await tx
      .selectDistinct({
        id: fotos.id,
        retiradaEn: fotos.retiradaEn,
        creadoEn: fotos.creadoEn,
      })
      .from(fotos)
      .innerJoin(denunciasFoto, eq(denunciasFoto.fotoId, fotos.id))
      .where(
        and(
          eq(fotos.academiaId, academiaId),
          eq(fotos.subidaPor, usuarioId),
          eq(fotos.estado, 'retirada'),
          eq(denunciasFoto.estado, 'retirada'),
        ),
      );

    return evaluarReincidencia(retiradas, ahora);
  }

  /** Por qué no puede subir fotos en esa academia, aunque su rol sí lo deje; `null` si puede. */
  async impedimentoParaSubir(academiaId: string, usuarioId: string): Promise<string | null> {
    const reincidencia = await this.reincidenciaDeUsuario(academiaId, usuarioId);
    if (!reincidencia.puedeSubir) {
      return reincidencia.motivoBloqueo ?? 'No puedes subir fotos por ahora';
    }

    return (await this.membresias.academiaEnSoloLectura(academiaId))
      ? 'La academia está en solo lectura hasta pagar la factura de Yako'
      : null;
  }

  /** Verifica acceso de un adulto al equipo del partido, regla `muro_equipo` y si puede subir. */
  private async resolverAccesoAdultoEnPartido(
    sesion: SesionActiva,
    partido: PartidoContexto,
    acceso: AccesoVerificadorComunidad,
  ): Promise<{
    abierto: boolean;
    rolSubida: 'familia' | 'entrenador' | null;
    motivoNoPuedeSubir: string | null;
    hijosEnEquipo: HijoElegibleEnEquipo[];
    esStaff: boolean;
  }> {
    this.exigirNoInvitadoTemporal(sesion);

    if (sesion.cara === 'familia') {
      const hijosEnEquipo = await this.hijosDeUsuarioEnEquipo(sesion.usuarioId, partido.equipoId);
      if (hijosEnEquipo.length === 0) {
        throw new ForbiddenException('No tienes un hijo activo en este equipo');
      }

      const estadosMuro = await this.autorizaciones.estadoMuro(
        partido.academiaId,
        hijosEnEquipo.map((h) => h.personaId),
      );
      const abierto = hijosEnEquipo.some(
        (h) => estadosMuro.get(h.personaId)?.estado === 'autorizada',
      );

      if (!abierto) {
        return {
          abierto: false,
          rolSubida: null,
          motivoNoPuedeSubir:
            'Autoriza que tu hijo aparezca en el muro del equipo para ver y subir fotos',
          hijosEnEquipo,
          esStaff: false,
        };
      }
      if (!puedeSubirFotoEnEstadoPartido(partido.estado)) {
        return {
          abierto: true,
          rolSubida: null,
          motivoNoPuedeSubir: 'Solo se pueden subir fotos en partidos en curso o finalizados',
          hijosEnEquipo,
          esStaff: false,
        };
      }
      const conPlan = await conMuroPropio(
        this.db.db,
        partido.equipoId,
        hijosEnEquipo.map((h) => h.personaId),
        hoyLocal(),
      );
      const impedimento =
        conPlan.size === 0
          ? SUBIR_PIDE_PLAN
          : await this.impedimentoParaSubir(partido.academiaId, sesion.usuarioId);
      if (impedimento) {
        return {
          abierto: true,
          rolSubida: null,
          motivoNoPuedeSubir: impedimento,
          hijosEnEquipo,
          esStaff: false,
        };
      }
      return {
        abierto: true,
        rolSubida: 'familia',
        motivoNoPuedeSubir: null,
        hijosEnEquipo,
        esStaff: false,
      };
    }

    // Cara academia: verificar pertenencia a la academia y acceso al equipo
    const academias = await acceso.academiasDe(sesion.usuarioId);
    const acc = academias.find((a) => a.academiaId === partido.academiaId);
    if (!acc) throw new ForbiddenException('No tienes acceso a esta academia');

    const puedeVerEquipo =
      acc.todosLosEquipos ||
      acc.equipoIds.includes(partido.equipoId) ||
      Boolean(acc.rolPorEquipo[partido.equipoId]);
    if (!puedeVerEquipo) {
      throw new ForbiddenException('No tienes acceso a este equipo');
    }

    const esEntrenador = puedeStaffSubirFotoEnEquipo({
      permisos: acc.permisos,
      rolPorEquipo: acc.rolPorEquipo,
      equipoId: partido.equipoId,
    });

    if (!esEntrenador) {
      return {
        abierto: true,
        rolSubida: null,
        motivoNoPuedeSubir:
          'Solo el entrenador asignado al equipo y las familias pueden subir fotos por ahora',
        hijosEnEquipo: [],
        esStaff: true,
      };
    }

    if (!puedeSubirFotoEnEstadoPartido(partido.estado)) {
      return {
        abierto: true,
        rolSubida: null,
        motivoNoPuedeSubir: 'Solo se pueden subir fotos en partidos en curso o finalizados',
        hijosEnEquipo: [],
        esStaff: true,
      };
    }

    const impedimento = await this.impedimentoParaSubir(partido.academiaId, sesion.usuarioId);
    if (impedimento) {
      return {
        abierto: true,
        rolSubida: null,
        motivoNoPuedeSubir: impedimento,
        hijosEnEquipo: [],
        esStaff: true,
      };
    }

    return {
      abierto: true,
      rolSubida: 'entrenador',
      motivoNoPuedeSubir: null,
      hijosEnEquipo: [],
      esStaff: true,
    };
  }

  /**
   * Lista niños activos del equipo con su estado de autorización `foto_comunidad`.
   * Ante familias, usa `nombreCortoEnEquipo` y solo incluye niños con `muro_equipo`
   * autorizado (o sus propios hijos), evitando exponer datos de otros niños.
   */
  private async listarNinosElegibles(
    academiaId: string,
    equipoId: string,
    opciones: { esStaff: boolean; personasPropias?: ReadonlySet<string> },
  ): Promise<NinoElegibleFoto[]> {
    const filas = await this.db.db
      .select({
        jugadorId: jugadores.id,
        personaId: personas.id,
        nombre: personas.nombre,
        dorsal: jugadores.dorsal,
      })
      .from(jugadores)
      .innerJoin(personas, eq(personas.id, jugadores.personaId))
      .where(
        and(
          eq(jugadores.equipoId, equipoId),
          eq(jugadores.activo, true),
          eq(personas.estado, 'activo'),
        ),
      )
      .orderBy(personas.nombre);

    const personaIds = filas.map((f) => f.personaId);
    const [autorizadosFoto, estadosMuro] = await Promise.all([
      this.autorizaciones.personasAutorizadas(academiaId, personaIds, 'foto_comunidad'),
      this.autorizaciones.estadoMuro(academiaId, personaIds),
    ]);

    return filas.flatMap((f): NinoElegibleFoto[] => {
      const esPropio = opciones.personasPropias?.has(f.personaId) ?? false;
      const tieneMuro = estadosMuro.get(f.personaId)?.estado === 'autorizada';
      if (!opciones.esStaff && !esPropio && !tieneMuro) {
        return [];
      }
      return [
        {
          personaId: f.personaId,
          jugadorId: f.jugadorId,
          nombre: opciones.esStaff ? f.nombre : nombreCortoEnEquipo(f.nombre),
          dorsal: f.dorsal,
          autorizadoFotoComunidad: autorizadosFoto.has(f.personaId) && tieneMuro,
        },
      ];
    });
  }

  /**
   * Un menor puede aparecer en fotos de Comunidad únicamente si tiene vigentes
   * AMBOS permisos Ley 1581: `foto_comunidad` Y `muro_equipo`. Apagar cualquiera
   * de los dos oculta de inmediato las fotos donde esté marcado o enlazado.
   *
   * `propias` son los hijos de quien mira (o el propio niño): a ellos no se les pide
   * `muro_equipo`, porque apagarlo los oculta de los demás, no de su familia.
   */
  private async personasAutorizadasParaFotos(
    academiaId: string,
    personaIds: readonly string[],
    opciones: { propias?: ReadonlySet<string>; tx?: EjecutorDb } = {},
  ): Promise<Set<string>> {
    if (personaIds.length === 0) return new Set();

    const { propias, tx } = opciones;
    const ejecutor = tx ?? this.db.db;
    const [conFoto, estadosMuro] = await Promise.all([
      ejecutor
        .select({ personaId: autorizacionesAcudiente.personaId })
        .from(autorizacionesAcudiente)
        .where(
          and(
            eq(autorizacionesAcudiente.academiaId, academiaId),
            inArray(autorizacionesAcudiente.personaId, [...personaIds]),
            eq(autorizacionesAcudiente.tipo, 'foto_comunidad'),
            eq(autorizacionesAcudiente.otorgada, true),
            isNull(autorizacionesAcudiente.revocadaEn),
          ),
        ),
      this.autorizaciones.estadoMuro(academiaId, personaIds, tx),
    ]);

    const resultado = new Set<string>();
    for (const fila of conFoto) {
      if (
        propias?.has(fila.personaId) ||
        estadosMuro.get(fila.personaId)?.estado === 'autorizada'
      ) {
        resultado.add(fila.personaId);
      }
    }
    return resultado;
  }

  /**
   * Las que puede ver esa persona, con los permisos de este momento. Revisa a TODOS
   * los niños marcados en `foto_personas` y al de `foto.jugadorId`: si cualquiera revocó
   * `foto_comunidad` o apagó `muro_equipo`, la foto no sale. La galería y las cantidades
   * de las listas pasan por aquí, para que siempre digan lo mismo.
   */
  private async soloVisibles<
    F extends { id: string; jugadorId: string | null; estado: EstadoFoto },
  >(academiaId: string, filas: readonly F[], visor?: VisorFotos) {
    const jugadorIds = [...new Set(filas.flatMap((f) => f.jugadorId ?? []))];
    const [marcados, enlazados] = await Promise.all([
      filas.length > 0
        ? this.db.db
            .select({
              fotoId: fotoPersonas.fotoId,
              personaId: fotoPersonas.personaId,
              nombre: personas.nombre,
            })
            .from(fotoPersonas)
            .innerJoin(personas, eq(personas.id, fotoPersonas.personaId))
            .where(
              inArray(
                fotoPersonas.fotoId,
                filas.map((f) => f.id),
              ),
            )
        : Promise.resolve([]),
      jugadorIds.length > 0
        ? this.db.db
            .select({
              jugadorId: jugadores.id,
              personaId: jugadores.personaId,
              nombre: jugadores.nombre,
            })
            .from(jugadores)
            .where(inArray(jugadores.id, jugadorIds))
        : Promise.resolve([]),
    ]);
    const personaPorJugador = new Map(
      enlazados.flatMap((j) => (j.personaId ? [[j.jugadorId, j.personaId] as const] : [])),
    );
    const autorizados = await this.personasAutorizadasParaFotos(
      academiaId,
      [...new Set([...marcados.map((m) => m.personaId), ...personaPorJugador.values()])],
      { propias: personasDelVisor(visor) },
    );
    const personasPorFoto = new Map<string, string[]>();
    for (const m of marcados) {
      personasPorFoto.set(m.fotoId, [...(personasPorFoto.get(m.fotoId) ?? []), m.personaId]);
    }

    return {
      visibles: filas.filter((f) => {
        const delHijo = f.jugadorId ? personaPorJugador.get(f.jugadorId) : undefined;

        return esFotoVisibleParaAudiencia(
          {
            estado: f.estado,
            personasIds: [...(personasPorFoto.get(f.id) ?? []), ...(delHijo ? [delHijo] : [])],
          },
          autorizados,
        );
      }),
      marcados,
      enlazados,
      personaPorJugador,
    };
  }

  /**
   * Arma las fotos que puede ver esa persona:
   * - Ante familias y niños, muestra `nombreCortoEnEquipo` en `personasMarcadas`.
   * - Un familiar invitado no recibe nada de otros niños: ni nombres, ni fichas, ni
   *   de qué familia es la foto.
   */
  private async hidratarFotosVisibles(
    academiaId: string,
    filas: {
      id: string;
      partidoId: string;
      equipoId: string;
      jugadorId: string | null;
      subidaPor: string;
      estado: EstadoFoto;
      creadoEn: Date;
    }[],
    prefijoUrl: PrefijoFotos,
    visor?: VisorFotos,
  ): Promise<FotoComunidadVista[]> {
    if (filas.length === 0) return [];

    const fotoIds = filas.map((f) => f.id);
    const autorIds = [...new Set(filas.map((f) => f.subidaPor))];

    const [permitidas, autores, misReaccionesRows, conteos] = await Promise.all([
      this.soloVisibles(academiaId, filas, visor),
      this.db.db
        .select({ id: usuarios.id, nombre: usuarios.nombre })
        .from(usuarios)
        .where(inArray(usuarios.id, autorIds)),
      visor
        ? this.db.db
            .select({ fotoId: reacciones.fotoId, tipo: reacciones.tipo })
            .from(reacciones)
            .where(and(inArray(reacciones.fotoId, fotoIds), reaccionPropia(visor)))
        : Promise.resolve([]),
      contarReacciones(this.db.db, reacciones.fotoId, fotoIds),
    ]);

    const { visibles, marcados, enlazados, personaPorJugador } = permitidas;
    const nombreHijoPorJugador = new Map(enlazados.map((j) => [j.jugadorId, j.nombre]));

    const usarNombreCorto = visor?.cara !== 'staff';
    const soloSuyo = visor?.cara === 'invitado' ? visor.personaId : null;
    const marcadosPorFoto = new Map<string, FotoPersonaMarcada[]>();
    for (const m of marcados) {
      const lista = marcadosPorFoto.get(m.fotoId) ?? [];
      lista.push({
        personaId: m.personaId,
        nombre: usarNombreCorto ? nombreCortoEnEquipo(m.nombre) : m.nombre,
      });
      marcadosPorFoto.set(m.fotoId, lista);
    }
    const nombreAutor = new Map(autores.map((a) => [a.id, a.nombre]));
    const miReaccionPorFoto = new Map<string, TipoReaccion>();
    for (const r of misReaccionesRows) {
      if (r.fotoId) miReaccionPorFoto.set(r.fotoId, r.tipo);
    }

    const resultado: FotoComunidadVista[] = [];
    for (const f of visibles) {
      const personasFoto = marcadosPorFoto.get(f.id) ?? [];

      const esDeOtro =
        soloSuyo !== null &&
        f.jugadorId !== null &&
        personaPorJugador.get(f.jugadorId) !== soloSuyo;
      const nombreHijo = f.jugadorId ? nombreHijoPorJugador.get(f.jugadorId) : undefined;
      // Regla §2 del muro: ante familias y niños, las fotos de otras familias nunca revelan el nombre del adulto.
      const subidaPorNombre = esDeOtro
        ? 'Una familia del equipo'
        : f.jugadorId && usarNombreCorto
          ? nombreHijo
            ? `Familia de ${nombreCortoEnEquipo(nombreHijo)}`
            : 'Familia del equipo'
          : (nombreAutor.get(f.subidaPor) ?? (f.jugadorId ? 'Usuario' : 'Entrenador'));

      resultado.push({
        id: f.id,
        partidoId: f.partidoId,
        equipoId: f.equipoId,
        jugadorId: esDeOtro ? null : f.jugadorId,
        subidaPorId: soloSuyo === null ? f.subidaPor : null,
        subidaPorNombre,
        subidaPorRol: f.jugadorId ? 'familia' : 'entrenador',
        personasMarcadas:
          soloSuyo === null ? personasFoto : personasFoto.filter((m) => m.personaId === soloSuyo),
        url: `${prefijoUrl}/${f.id}`,
        miReaccion: miReaccionPorFoto.get(f.id) ?? null,
        conteo: conteos.get(f.id) ?? {},
        creadoEn: f.creadoEn.toISOString(),
      });
    }

    return resultado;
  }

  /** Lista fotos visibles de un partido para un adulto (familia o staff) + metadatos de subida. */
  async listarFotosDePartidoParaAdulto(
    sesion: SesionActiva,
    partidoId: string,
    acceso: AccesoVerificadorComunidad,
  ): Promise<RespuestaFotosPartidoAdulto> {
    const partido = await this.buscarPartido(partidoId);
    const { abierto, rolSubida, motivoNoPuedeSubir, hijosEnEquipo, esStaff } =
      await this.resolverAccesoAdultoEnPartido(sesion, partido, acceso);

    const hijosJugadorIds = new Set(hijosEnEquipo.map((h) => h.jugadorId));
    const personasPropias = new Set(hijosEnEquipo.map((h) => h.personaId));

    const [filas, ninosElegibles, conMuro] = await Promise.all([
      this.db.db
        .select({
          id: fotos.id,
          partidoId: fotos.partidoId,
          equipoId: fotos.equipoId,
          jugadorId: fotos.jugadorId,
          subidaPor: fotos.subidaPor,
          estado: fotos.estado,
          creadoEn: fotos.creadoEn,
        })
        .from(fotos)
        .where(and(eq(fotos.partidoId, partidoId), eq(fotos.estado, 'visible')))
        .orderBy(desc(fotos.creadoEn)),
      abierto && rolSubida
        ? this.listarNinosElegibles(partido.academiaId, partido.equipoId, {
            esStaff,
            personasPropias,
          })
        : Promise.resolve([]),
      conMuroPropio(this.db.db, partido.equipoId, [...personasPropias], hoyLocal()),
    ]);

    const filasPermitidas = abierto
      ? filas
      : filas.filter((f) => f.jugadorId !== null && hijosJugadorIds.has(f.jugadorId));

    const fotosVisibles = await this.hidratarFotosVisibles(
      partido.academiaId,
      filasPermitidas,
      '/api/v1/comunidad/fotos',
      visorDeSesion(sesion, hijosEnEquipo),
    );

    return {
      partidoId: partido.id,
      equipoId: partido.equipoId,
      estadoPartido: partido.estado,
      abierto,
      fotos: fotosVisibles,
      puedeSubir: rolSubida !== null,
      motivoNoPuedeSubir,
      hijosEnEquipo: hijosEnEquipo.map((h) => ({
        ...h,
        recibeFotos: conMuro.has(h.personaId),
      })),
      ninosElegibles,
    };
  }

  /** Fotos visibles de un partido para el niño o para un familiar invitado que lo sigue. */
  async listarFotosDePartidoDeNino(
    visor: VisorDeNino,
    partidoId: string,
  ): Promise<RespuestaFotosPartidoDeNino> {
    const partido = await this.buscarPartido(partidoId);
    const { personaId } = visor;
    const fichasPropias = await this.fichasDePersonaEnEquipo(personaId, partido.equipoId);
    if (fichasPropias.length === 0) {
      throw new NotFoundException('Partido no encontrado');
    }

    const estadosMuro = await this.autorizaciones.estadoMuro(partido.academiaId, [personaId]);
    const abierto = estadosMuro.get(personaId)?.estado === 'autorizada';
    const propiasSet = new Set(fichasPropias);

    const filas = await this.db.db
      .select({
        id: fotos.id,
        partidoId: fotos.partidoId,
        equipoId: fotos.equipoId,
        jugadorId: fotos.jugadorId,
        subidaPor: fotos.subidaPor,
        estado: fotos.estado,
        creadoEn: fotos.creadoEn,
      })
      .from(fotos)
      .where(and(eq(fotos.partidoId, partidoId), eq(fotos.estado, 'visible')))
      .orderBy(desc(fotos.creadoEn));

    const filasPermitidas = abierto
      ? filas
      : filas.filter((f) => f.jugadorId !== null && propiasSet.has(f.jugadorId));

    const fotosVisibles = await this.hidratarFotosVisibles(
      partido.academiaId,
      filasPermitidas,
      prefijoFotosDe(visor.cara),
      visor,
    );

    return { partidoId: partido.id, abierto, fotos: fotosVisibles };
  }

  /**
   * Sube una foto ligada a un partido (`en_progreso` o `cerrado`):
   * - Verifica permisos (familia con `muro_equipo` o entrenador asignado), escritura
   *   (rechaza academias en solo lectura / bloqueadas) y reincidencia.
   * - Exige al menos 1 niño marcado O confirmación explícita `sinNinos=true`.
   * - Incluye siempre al niño de `jugadorId` en la validación de `foto_comunidad`.
   * - Verifica `foto_comunidad` dentro de la transacción para que ningún 409 deje filas/R2.
   * - Elimina metadatos sensibles en servidor preservando solo `Orientation` (2..8).
   */
  async subirFotoDePartido(
    sesion: SesionActiva,
    partidoId: string,
    entrada: {
      buffer: Buffer;
      personasIds: readonly string[];
      jugadorId?: string | null;
      sinNinos?: boolean;
    },
    acceso: AccesoVerificadorComunidad,
  ): Promise<FotoComunidadVista> {
    if (!this.r2?.activo) {
      throw new ServiceUnavailableException(
        'La subida de fotos no está habilitada en este servidor todavía',
      );
    }

    const partido = await this.buscarPartido(partidoId);
    const { rolSubida, motivoNoPuedeSubir, hijosEnEquipo } =
      await this.resolverAccesoAdultoEnPartido(sesion, partido, acceso);

    if (!rolSubida) {
      if (!puedeSubirFotoEnEstadoPartido(partido.estado)) {
        throw new BadRequestException(
          motivoNoPuedeSubir ?? 'Solo se pueden subir fotos en partidos en curso o finalizados',
        );
      }
      throw new ForbiddenException(
        motivoNoPuedeSubir ?? 'No tienes permiso para subir fotos en este partido',
      );
    }

    // Validar escritura (solo lectura / academia invitada bloqueada).
    if (rolSubida === 'entrenador') {
      await acceso.exigirPermiso(sesion.usuarioId, partido.academiaId, 'equipos_editar', {
        escritura: true,
        ambito: 'equipo',
        equipoIds: [partido.equipoId],
      });
    } else if (await this.membresias.academiaEnSoloLectura(partido.academiaId)) {
      throw new ForbiddenException(
        'La academia está en solo lectura hasta pagar la factura de Yako',
      );
    }

    // Resolver `jugadorId` según rol: familia enlaza a su hijo; entrenador siempre null.
    let jugadorIdFinal: string | null = null;
    let personaHijoEnlazado: { personaId: string; nombre: string } | null = null;
    if (rolSubida === 'familia') {
      if (entrada.jugadorId) {
        const coincide = hijosEnEquipo.find((h) => h.jugadorId === entrada.jugadorId);
        if (!coincide) {
          throw new BadRequestException(
            'El jugador indicado no corresponde a uno de tus hijos activos en este equipo',
          );
        }
        jugadorIdFinal = coincide.jugadorId;
        personaHijoEnlazado = { personaId: coincide.personaId, nombre: coincide.nombre };
      } else if (hijosEnEquipo.length === 1) {
        jugadorIdFinal = hijosEnEquipo[0].jugadorId;
        personaHijoEnlazado = {
          personaId: hijosEnEquipo[0].personaId,
          nombre: hijosEnEquipo[0].nombre,
        };
      } else {
        throw new BadRequestException(
          'Tienes más de un hijo en este equipo: indica a cuál hijo enlazar la foto (jugadorId)',
        );
      }
      // Con dos hijos y un solo plan, la foto va al muro del que lo tiene.
      const suyo = [personaHijoEnlazado.personaId];
      if ((await conMuroPropio(this.db.db, partido.equipoId, suyo, hoyLocal())).size === 0) {
        throw new ForbiddenException(SUBIR_PIDE_PLAN);
      }
    }

    // Exigir al menos 1 niño marcado o confirmación explícita `sinNinos=true`.
    const personasMarcadasUnicas = [
      ...new Set(entrada.personasIds.map((id) => id.trim()).filter(Boolean)),
    ];
    if (personasMarcadasUnicas.length === 0 && !entrada.sinNinos) {
      throw new BadRequestException(
        'Marca al menos un niño del equipo que aparece en la foto, o confirma explícitamente que no aparece ningún niño (sinNinos=true)',
      );
    }

    // Personas que deben tener `foto_comunidad` vigente: las marcadas + siempre el hijo enlazado.
    const personasAValidar = [...personasMarcadasUnicas];
    if (personaHijoEnlazado && !personasAValidar.includes(personaHijoEnlazado.personaId)) {
      personasAValidar.push(personaHijoEnlazado.personaId);
    }

    const mapaNombres = new Map<string, string>();
    if (personaHijoEnlazado) {
      mapaNombres.set(personaHijoEnlazado.personaId, personaHijoEnlazado.nombre);
    }

    if (personasMarcadasUnicas.length > 0) {
      const delEquipo = await this.db.db
        .select({ personaId: personas.id, nombre: personas.nombre })
        .from(jugadores)
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .where(
          and(
            eq(jugadores.equipoId, partido.equipoId),
            eq(jugadores.activo, true),
            eq(personas.estado, 'activo'),
            inArray(personas.id, personasMarcadasUnicas),
          ),
        );

      for (const p of delEquipo) mapaNombres.set(p.personaId, p.nombre);
      const ajenos = personasMarcadasUnicas.filter((id) => !mapaNombres.has(id));
      if (ajenos.length > 0) {
        throw new BadRequestException(
          'Solo puedes marcar niños activos que pertenecen al equipo del partido',
        );
      }
    }

    if (personasAValidar.length > 0) {
      // Ante familias, nunca exponer nombres de compañeros que no autorizaron `muro_equipo`.
      if (rolSubida === 'familia') {
        const propiosIds = new Set(hijosEnEquipo.map((h) => h.personaId));
        const terceros = personasMarcadasUnicas.filter((id) => !propiosIds.has(id));
        if (terceros.length > 0) {
          const estadosMuro = await this.autorizaciones.estadoMuro(partido.academiaId, terceros);
          if (terceros.some((id) => estadosMuro.get(id)?.estado !== 'autorizada')) {
            throw new BadRequestException(
              'No se puede publicar la foto porque uno de los niños marcados no tiene autorización para aparecer en Comunidad',
            );
          }
        }
      }

      const autorizados = await this.personasAutorizadasParaFotos(
        partido.academiaId,
        personasAValidar,
      );
      const sinAutorizacion = personasAValidar
        .filter((id) => !autorizados.has(id))
        .map((id) => {
          const nombre = mapaNombres.get(id) ?? 'un niño';
          return rolSubida === 'entrenador' ? nombre : nombreCortoEnEquipo(nombre);
        });
      if (sinAutorizacion.length > 0) {
        throw new BadRequestException(
          `No se puede publicar la foto porque no tienen autorización de fotos en Comunidad: ${sinAutorizacion.join(', ')}`,
        );
      }
    }

    // Validar imagen y eliminar metadatos sensibles preservando Orientation (2..8).
    const sanitizada = sanitizarImagenSinMetadatos(entrada.buffer);
    if (!sanitizada.ok) {
      throw new BadRequestException(sanitizada.motivo);
    }

    const claveR2 = construirClaveFotoComunidad(
      partido.academiaId,
      partido.id,
      sanitizada.formato.extension,
    );

    await this.r2.subir(claveR2, sanitizada.buffer, sanitizada.formato.mime);

    let creada: {
      id: string;
      partidoId: string;
      equipoId: string;
      jugadorId: string | null;
      subidaPor: string;
      estado: EstadoFoto;
      creadoEn: Date;
    };
    try {
      creada = await this.db.db.transaction(async (tx) => {
        // Re-validar `foto_comunidad` + `muro_equipo` dentro de la transacción (evita filas huérfanas).
        if (personasAValidar.length > 0) {
          const vigentesSet = await this.personasAutorizadasParaFotos(
            partido.academiaId,
            personasAValidar,
            { tx },
          );
          if (personasAValidar.some((id) => !vigentesSet.has(id))) {
            throw new ConflictException(
              'La autorización de uno de los niños cambió durante la subida; intenta de nuevo',
            );
          }
        }

        const [fila] = await tx
          .insert(fotos)
          .values({
            academiaId: partido.academiaId,
            equipoId: partido.equipoId,
            partidoId: partido.id,
            jugadorId: jugadorIdFinal,
            subidaPor: sesion.usuarioId,
            claveR2,
            mimeType: sanitizada.formato.mime,
            estado: 'visible',
          })
          .returning({
            id: fotos.id,
            partidoId: fotos.partidoId,
            equipoId: fotos.equipoId,
            jugadorId: fotos.jugadorId,
            subidaPor: fotos.subidaPor,
            estado: fotos.estado,
            creadoEn: fotos.creadoEn,
          });

        if (personasMarcadasUnicas.length > 0) {
          await tx
            .insert(fotoPersonas)
            .values(personasMarcadasUnicas.map((personaId) => ({ fotoId: fila.id, personaId })));
        }
        return fila;
      });
    } catch (error) {
      await this.r2.eliminar(claveR2);
      throw error;
    }

    const [vista] = await this.hidratarFotosVisibles(
      partido.academiaId,
      [creada],
      '/api/v1/comunidad/fotos',
      visorDeSesion(sesion, hijosEnEquipo),
    );
    if (!vista) {
      // Carrera posterior al commit: limpiar fila y objeto R2 antes de devolver 409.
      await this.db.db.delete(fotos).where(eq(fotos.id, creada.id));
      await this.r2.eliminar(claveR2);
      throw new ConflictException(
        'La autorización de uno de los niños cambió durante la subida; intenta de nuevo',
      );
    }
    return vista;
  }

  /** Verifica acceso, regla `muro_equipo` y `foto_comunidad`, y entrega bytes desde R2 (adulto). */
  async obtenerBinarioFotoParaAdulto(
    sesion: SesionActiva,
    fotoId: string,
    acceso: AccesoVerificadorComunidad,
  ): Promise<ObjetoR2> {
    const foto = await this.buscarFotoConPartido(fotoId);
    const { abierto, hijosEnEquipo } = await this.resolverAccesoAdultoEnPartido(
      sesion,
      foto.partido,
      acceso,
    );
    if (
      !abierto &&
      (!foto.jugadorId || !hijosEnEquipo.some((h) => h.jugadorId === foto.jugadorId))
    ) {
      throw new NotFoundException('Foto no disponible');
    }

    const visible = await this.esFotoActualmenteVisible(foto, idsDePersonas(hijosEnEquipo));
    if (!visible || !foto.claveR2) throw new NotFoundException('Foto no disponible');

    const objeto = await this.r2?.obtener(foto.claveR2);
    if (!objeto) throw new NotFoundException('Archivo de foto no encontrado');
    return objeto;
  }

  /** La foto, si es del equipo del niño y su muro deja verla (con el muro apagado, solo las suyas). */
  private async fotoAlAlcanceDe(personaId: string, fotoId: string) {
    const foto = await this.buscarFotoConPartido(fotoId);
    const fichasPropias = await this.fichasDePersonaEnEquipo(personaId, foto.equipoId);
    if (fichasPropias.length === 0) {
      throw new NotFoundException('Foto no encontrada');
    }

    const estadosMuro = await this.autorizaciones.estadoMuro(foto.academiaId, [personaId]);
    const abierto = estadosMuro.get(personaId)?.estado === 'autorizada';
    if (!abierto && (!foto.jugadorId || !fichasPropias.includes(foto.jugadorId))) {
      throw new NotFoundException('Foto no disponible');
    }

    return foto;
  }

  /** Verifica acceso, regla `muro_equipo` y `foto_comunidad`, y entrega bytes desde R2 (niño e invitado). */
  async obtenerBinarioFotoDeNino(personaId: string, fotoId: string): Promise<ObjetoR2> {
    const foto = await this.fotoAlAlcanceDe(personaId, fotoId);

    const visible = await this.esFotoActualmenteVisible(foto, new Set([personaId]));
    if (!visible || !foto.claveR2) throw new NotFoundException('Foto no disponible');

    const objeto = await this.r2?.obtener(foto.claveR2);
    if (!objeto) throw new NotFoundException('Archivo de foto no encontrado');
    return objeto;
  }

  /**
   * Pone, cambia o quita (`null`) la reacción de un adulto sobre una foto visible.
   * Respeta la regla `muro_equipo` y rechaza enlaces temporales de invitado.
   */
  async reaccionarFotoAdulto(
    sesion: SesionActiva,
    fotoId: string,
    tipo: TipoReaccion | null,
    acceso: AccesoVerificadorComunidad,
  ): Promise<{ miReaccion: TipoReaccion | null }> {
    const foto = await this.buscarFotoConPartido(fotoId);
    const { abierto, hijosEnEquipo } = await this.resolverAccesoAdultoEnPartido(
      sesion,
      foto.partido,
      acceso,
    );
    if (
      !abierto &&
      (!foto.jugadorId || !hijosEnEquipo.some((h) => h.jugadorId === foto.jugadorId))
    ) {
      throw new NotFoundException('Foto no disponible');
    }

    const visible = await this.esFotoActualmenteVisible(foto, idsDePersonas(hijosEnEquipo));
    if (!visible) throw new NotFoundException('Foto no disponible');

    if (tipo === null) {
      await this.db.db
        .delete(reacciones)
        .where(and(eq(reacciones.fotoId, foto.id), eq(reacciones.usuarioId, sesion.usuarioId)));
    } else {
      await this.db.db
        .insert(reacciones)
        .values({ fotoId: foto.id, usuarioId: sesion.usuarioId, tipo })
        .onConflictDoUpdate({
          target: [reacciones.fotoId, reacciones.usuarioId],
          set: { tipo },
        });
    }

    return { miReaccion: tipo };
  }

  /** Pone, cambia o quita (`null`) la reacción del niño o de su familiar sobre una foto visible. */
  async reaccionarFotoDeNino(
    visor: VisorDeNino,
    fotoId: string,
    tipo: TipoReaccion | null,
  ): Promise<{ miReaccion: TipoReaccion | null }> {
    const { personaId } = visor;
    const foto = await this.fotoAlAlcanceDe(personaId, fotoId);

    const visible = await this.esFotoActualmenteVisible(foto, new Set([personaId]));
    if (!visible) throw new NotFoundException('Foto no disponible');

    if (tipo === null) {
      await this.db.db
        .delete(reacciones)
        .where(and(eq(reacciones.fotoId, foto.id), reaccionPropia(visor)));
    } else {
      await this.db.db
        .insert(reacciones)
        .values({
          fotoId: foto.id,
          tipo,
          ...(visor.cara === 'invitado' ? { invitadoId: visor.invitadoId } : { personaId }),
        })
        .onConflictDoUpdate({
          target: [
            reacciones.fotoId,
            visor.cara === 'invitado' ? reacciones.invitadoId : reacciones.personaId,
          ],
          set: { tipo },
        });
    }

    return { miReaccion: tipo };
  }

  private async buscarFotoConPartido(fotoId: string): Promise<{
    id: string;
    academiaId: string;
    equipoId: string;
    partidoId: string;
    jugadorId: string | null;
    personaIdJugador: string | null;
    subidaPor: string;
    claveR2: string;
    estado: EstadoFoto;
    partido: PartidoContexto;
  }> {
    const [fila] = await this.db.db
      .select({
        id: fotos.id,
        academiaId: fotos.academiaId,
        equipoId: fotos.equipoId,
        partidoId: fotos.partidoId,
        jugadorId: fotos.jugadorId,
        personaIdJugador: jugadores.personaId,
        subidaPor: fotos.subidaPor,
        claveR2: fotos.claveR2,
        estado: fotos.estado,
        equipoNombre: equipos.nombre,
        estadoPartido: partidos.estado,
        rival: partidos.rival,
        fecha: partidos.fecha,
      })
      .from(fotos)
      .innerJoin(partidos, eq(partidos.id, fotos.partidoId))
      .innerJoin(equipos, eq(equipos.id, fotos.equipoId))
      .leftJoin(jugadores, eq(jugadores.id, fotos.jugadorId))
      .where(eq(fotos.id, fotoId))
      .limit(1);

    if (!fila) throw new NotFoundException('Foto no encontrada');

    return {
      id: fila.id,
      academiaId: fila.academiaId,
      equipoId: fila.equipoId,
      partidoId: fila.partidoId,
      jugadorId: fila.jugadorId,
      personaIdJugador: fila.personaIdJugador,
      subidaPor: fila.subidaPor,
      claveR2: fila.claveR2,
      estado: fila.estado,
      partido: {
        id: fila.partidoId,
        equipoId: fila.equipoId,
        equipoNombre: fila.equipoNombre,
        academiaId: fila.academiaId,
        estado: fila.estadoPartido,
        rival: fila.rival,
        fecha: fila.fecha,
      },
    };
  }

  private async esFotoActualmenteVisible(
    foto: {
      academiaId: string;
      id: string;
      estado: EstadoFoto;
      personaIdJugador: string | null;
    },
    propias: ReadonlySet<string>,
  ): Promise<boolean> {
    if (foto.estado !== 'visible') return false;
    const marcados = await this.db.db
      .select({ personaId: fotoPersonas.personaId })
      .from(fotoPersonas)
      .where(eq(fotoPersonas.fotoId, foto.id));
    const personaIds = marcados.map((m) => m.personaId);
    if (foto.personaIdJugador && !personaIds.includes(foto.personaIdJugador)) {
      personaIds.push(foto.personaIdJugador);
    }
    const autorizados = await this.personasAutorizadasParaFotos(foto.academiaId, personaIds, {
      propias,
    });
    return esFotoVisibleParaAudiencia(
      { estado: foto.estado, personasIds: personaIds },
      autorizados,
    );
  }

  /**
   * Denuncia radicada por un adulto (nunca invitado temporal).
   * - Oculta la foto de inmediato (`en_revision`).
   * - Si `motivo === 'caso_grave'`: oculta la foto y avisa de inmediato a Yako y a los admins,
   *   pero el bloqueo de cuenta lo confirma un administrador o Yako (evita bloqueos unilaterales).
   * - Máximo 1 denuncia por persona y foto (evita re-ocultar indefinidamente fotos ya restauradas).
   */
  async denunciarFotoAdulto(
    sesion: SesionActiva,
    fotoId: string,
    entrada: { motivo: MotivoDenunciaFoto; detalle?: string | null },
    acceso: AccesoVerificadorComunidad,
  ): Promise<{ denunciaId: string; fotoEstado: EstadoFoto; esCasoGrave: boolean }> {
    const foto = await this.buscarFotoConPartido(fotoId);
    const { abierto, hijosEnEquipo } = await this.resolverAccesoAdultoEnPartido(
      sesion,
      foto.partido,
      acceso,
    );
    if (
      !abierto &&
      (!foto.jugadorId || !hijosEnEquipo.some((h) => h.jugadorId === foto.jugadorId))
    ) {
      throw new NotFoundException('Foto no disponible');
    }

    return this.registrarDenuncia(foto, {
      usuarioId: sesion.usuarioId,
      motivo: entrada.motivo,
      detalle: entrada.detalle?.trim() || null,
    });
  }

  /** Denuncia radicada por un niño o por un familiar invitado desde su propia vista. */
  async denunciarFotoDeNino(
    visor: VisorDeNino,
    fotoId: string,
    entrada: { motivo: MotivoDenunciaFoto; detalle?: string | null },
  ): Promise<{ denunciaId: string; fotoEstado: EstadoFoto; esCasoGrave: boolean }> {
    const foto = await this.fotoAlAlcanceDe(visor.personaId, fotoId);

    return this.registrarDenuncia(foto, {
      ...(visor.cara === 'invitado'
        ? { invitadoId: visor.invitadoId }
        : { personaId: visor.personaId }),
      motivo: entrada.motivo,
      detalle: entrada.detalle?.trim() || null,
    });
  }

  private async registrarDenuncia(
    foto: {
      id: string;
      academiaId: string;
      equipoId: string;
      subidaPor: string;
      partido: PartidoContexto;
    },
    entrada: AutorDenuncia & {
      motivo: MotivoDenunciaFoto;
      detalle: string | null;
    },
  ): Promise<{ denunciaId: string; fotoEstado: EstadoFoto; esCasoGrave: boolean }> {
    const esCasoGrave = entrada.motivo === 'caso_grave';

    const resultado = await this.db.db.transaction(async (tx) => {
      // Bloquear siempre la fila de `fotos` primero (evita carreras con retiro/restauración).
      const bloqueadas = await tx.execute<{ id: string; estado: EstadoFoto }>(
        sql`select id, estado from fotos where id = ${foto.id} for update`,
      );
      const fotoActual = bloqueadas[0];
      if (!fotoActual) throw new NotFoundException('Foto no encontrada');
      if (fotoActual.estado === 'retirada') {
        throw new ConflictException('Esta foto ya fue retirada');
      }

      // Límite: 1 denuncia por persona y foto (evita re-ocultar fotos ya restauradas).
      const previa = await tx
        .select({ id: denunciasFoto.id })
        .from(denunciasFoto)
        .where(and(eq(denunciasFoto.fotoId, foto.id), denunciaDe(entrada)))
        .limit(1);
      if (previa.length > 0) {
        throw new ConflictException(
          entrada.invitadoId
            ? 'Un familiar de este niño ya denunció esta foto'
            : 'Ya denunciaste esta foto anteriormente',
        );
      }

      const [denuncia] = await tx
        .insert(denunciasFoto)
        .values({
          academiaId: foto.academiaId,
          fotoId: foto.id,
          usuarioId: entrada.usuarioId,
          personaId: entrada.personaId,
          invitadoId: entrada.invitadoId,
          motivo: entrada.motivo,
          detalle: entrada.detalle ? entrada.detalle.slice(0, 500) : null,
          esCasoGrave,
          estado: 'pendiente',
        })
        .returning({ id: denunciasFoto.id });

      await tx.update(fotos).set({ estado: 'en_revision' }).where(eq(fotos.id, foto.id));

      return { denunciaId: denuncia.id, fotoEstado: 'en_revision' as EstadoFoto, esCasoGrave };
    });

    await this.eventosDominio?.emitirNovedadStaff({ academiaId: foto.academiaId });
    if (this.notificador && esCasoGrave) {
      const [autor] = await this.db.db
        .select({ nombre: usuarios.nombre })
        .from(usuarios)
        .where(eq(usuarios.id, foto.subidaPor))
        .limit(1);
      const autorNombre = autor?.nombre ?? 'Usuario';
      const motivoTxt = ETIQUETA_MOTIVO_DENUNCIA[entrada.motivo];

      this.notificarSeguro(
        this.notificador.avisarEquipoYako(
          `🚨 REPORTE GRAVE EN COMUNIDAD (denuncia ${resultado.denunciaId})\n` +
            `Academia: ${foto.academiaId} · Equipo: ${foto.partido.equipoNombre} vs ${foto.partido.rival}\n` +
            `Foto ID: ${foto.id} (oculta en revisión)\n` +
            `Subida por: ${autorNombre} (${foto.subidaPor})\n` +
            `Motivo: ${motivoTxt}${entrada.detalle ? ` — ${entrada.detalle}` : ''}\n` +
            `Requiere revisión urgente para confirmar bloqueo de cuenta y reporte a autoridades.`,
        ),
        'reporte grave a Yako',
      );
    } else if (this.notificador && (await esEquipoDeFamilias(this.db.db, foto.equipoId))) {
      // Ahí no hay academia que la revise. Sin nombres ni el detalle: eso se ve al entrar.
      this.notificarSeguro(
        this.notificador.avisarEquipoYako(
          `📷 Denunciaron una foto en un equipo de familias (denuncia ${resultado.denunciaId})\n` +
            `Motivo: ${ETIQUETA_MOTIVO_DENUNCIA[entrada.motivo]}\n` +
            `Queda oculta hasta que Yako decida si vuelve o se retira.`,
        ),
        'denuncia de equipo de familias a Yako',
      );
    }

    return resultado;
  }

  /**
   * Aplica bloqueo grave confirmado:
   * - Registra bloqueo activo en `comunidad_bloqueos_graves` (bloquea sesiones, bot y
   *   `AccesoService.academiasDe` en todas las academias sin mutar fichas ajenas ni legacy).
   * - Revoca todas sus sesiones activas (incluidas las de invitado) y enlaces creados.
   * - Suspende únicamente la ficha `activo` de `academia_personal` en ESTA academia
   *   (guardando su `id` en `personal_suspendido_id` para restaurar solo esa al levantar)
   *   y limpia sus `usuarios_equipos` en esta academia si tenía dicha ficha.
   */
  private async aplicarBloqueoGraveEnTx(
    tx: EjecutorDb,
    entrada: {
      usuarioBloqueadoId: string;
      academiaId: string;
      denunciaId: string;
      motivo: string;
      creadoPor: string | null;
      ahora: Date;
    },
  ): Promise<string> {
    const [fichaSuspendida] = await tx
      .update(academiaPersonal)
      .set({ estado: 'suspendido', actualizadoEn: entrada.ahora })
      .where(
        and(
          eq(academiaPersonal.usuarioId, entrada.usuarioBloqueadoId),
          eq(academiaPersonal.academiaId, entrada.academiaId),
          eq(academiaPersonal.estado, 'activo'),
        ),
      )
      .returning({ id: academiaPersonal.id });

    const [creado] = await tx
      .insert(comunidadBloqueosGraves)
      .values({
        usuarioId: entrada.usuarioBloqueadoId,
        academiaId: entrada.academiaId,
        denunciaId: entrada.denunciaId,
        personalSuspendidoId: fichaSuspendida?.id ?? null,
        motivo: entrada.motivo.slice(0, 1000),
        creadoPor: entrada.creadoPor,
        creadoEn: entrada.ahora,
      })
      .returning({ id: comunidadBloqueosGraves.id });

    await tx
      .update(sesiones)
      .set({ revocadaEn: entrada.ahora })
      .where(and(eq(sesiones.usuarioId, entrada.usuarioBloqueadoId), isNull(sesiones.revocadaEn)));

    await tx
      .update(invitadosAcceso)
      .set({ revocadoEn: entrada.ahora })
      .where(
        and(
          eq(invitadosAcceso.creadoPor, entrada.usuarioBloqueadoId),
          isNull(invitadosAcceso.revocadoEn),
        ),
      );

    // Solo limpiar `usuarios_equipos` de esta academia si había ficha activa suspendida
    // (evita destruir equipos de otras academias o de usuarios legacy sin `academia_personal`;
    // `AccesoService.academiasDe`, `SesionesService` y el bot bloquean globalmente mientras
    // el registro en `comunidad_bloqueos_graves` esté activo).
    if (fichaSuspendida) {
      const equiposAcademia = await tx
        .select({ id: equipos.id })
        .from(equipos)
        .where(eq(equipos.academiaId, entrada.academiaId));
      const eqIds = equiposAcademia.map((e) => e.id);
      if (eqIds.length > 0) {
        await tx
          .delete(usuariosEquipos)
          .where(
            and(
              eq(usuariosEquipos.usuarioId, entrada.usuarioBloqueadoId),
              inArray(usuariosEquipos.equipoId, eqIds),
            ),
          );
      }
    }

    return creado.id;
  }

  /**
   * Lista para el equipo interno de Yako las denuncias de caso grave y los
   * bloqueos graves activos (incluyendo `bloqueoId` para poder gestionarlos).
   */
  async listarCasosGravesParaYako(): Promise<{
    denuncias: {
      id: string;
      academiaId: string;
      fotoId: string;
      fotoEstado: EstadoFoto;
      subidaPorId: string;
      motivo: MotivoDenunciaFoto;
      detalle: string | null;
      estado: EstadoDenunciaFoto;
      bloqueoId: string | null;
      creadoEn: string;
    }[];
    bloqueosActivos: {
      bloqueoId: string;
      usuarioId: string;
      academiaId: string;
      denunciaId: string | null;
      personalSuspendidoId: string | null;
      motivo: string;
      creadoEn: string;
    }[];
  }> {
    const [denunciasRows, bloqueosRows] = await Promise.all([
      this.db.db
        .select({
          id: denunciasFoto.id,
          academiaId: denunciasFoto.academiaId,
          fotoId: denunciasFoto.fotoId,
          fotoEstado: fotos.estado,
          subidaPorId: fotos.subidaPor,
          motivo: denunciasFoto.motivo,
          detalle: denunciasFoto.detalle,
          estado: denunciasFoto.estado,
          creadoEn: denunciasFoto.creadoEn,
        })
        .from(denunciasFoto)
        .innerJoin(fotos, eq(fotos.id, denunciasFoto.fotoId))
        .where(eq(denunciasFoto.esCasoGrave, true))
        .orderBy(desc(denunciasFoto.creadoEn)),
      this.db.db
        .select({
          bloqueoId: comunidadBloqueosGraves.id,
          usuarioId: comunidadBloqueosGraves.usuarioId,
          academiaId: comunidadBloqueosGraves.academiaId,
          denunciaId: comunidadBloqueosGraves.denunciaId,
          personalSuspendidoId: comunidadBloqueosGraves.personalSuspendidoId,
          motivo: comunidadBloqueosGraves.motivo,
          creadoEn: comunidadBloqueosGraves.creadoEn,
        })
        .from(comunidadBloqueosGraves)
        .where(isNull(comunidadBloqueosGraves.levantadoEn))
        .orderBy(desc(comunidadBloqueosGraves.creadoEn)),
    ]);

    const bloqueoPorDenuncia = new Map<string, string>();
    const bloqueoPorClave = new Map<string, string>();
    for (const b of bloqueosRows) {
      if (b.denunciaId) bloqueoPorDenuncia.set(b.denunciaId, b.bloqueoId);
      bloqueoPorClave.set(`${b.academiaId}:${b.usuarioId}`, b.bloqueoId);
    }

    return {
      denuncias: denunciasRows.map((d) => ({
        id: d.id,
        academiaId: d.academiaId,
        fotoId: d.fotoId,
        fotoEstado: d.fotoEstado,
        subidaPorId: d.subidaPorId,
        motivo: d.motivo,
        detalle: d.detalle,
        estado: d.estado,
        bloqueoId:
          bloqueoPorDenuncia.get(d.id) ??
          bloqueoPorClave.get(`${d.academiaId}:${d.subidaPorId}`) ??
          null,
        creadoEn: d.creadoEn.toISOString(),
      })),
      bloqueosActivos: bloqueosRows.map((b) => ({
        bloqueoId: b.bloqueoId,
        usuarioId: b.usuarioId,
        academiaId: b.academiaId,
        denunciaId: b.denunciaId,
        personalSuspendidoId: b.personalSuspendidoId,
        motivo: b.motivo,
        creadoEn: b.creadoEn.toISOString(),
      })),
    };
  }

  /**
   * Acción exclusiva de Yako: descarta una denuncia marcada `caso_grave` por error
   * (la cierra como `restaurada` y devuelve la foto a `visible` si no tiene otras
   * denuncias pendientes).
   */
  async descartarCasoGravePorYako(
    denunciaId: string,
    nota?: string | null,
  ): Promise<{ denunciaId: string; estado: EstadoDenunciaFoto; fotoEstado: EstadoFoto }> {
    const ahora = new Date();
    const notaLimpia = nota?.trim().slice(0, 500) || 'Caso grave descartado tras revisión de Yako';

    return this.db.db.transaction(async (tx) => {
      const [ref] = await tx
        .select({ fotoId: denunciasFoto.fotoId })
        .from(denunciasFoto)
        .where(eq(denunciasFoto.id, denunciaId))
        .limit(1);
      if (!ref) throw new NotFoundException('Denuncia no encontrada');

      const fotosBloqueadas = await tx.execute<{ id: string; estado: EstadoFoto }>(
        sql`select id, estado from fotos where id = ${ref.fotoId} for update`,
      );
      const foto = fotosBloqueadas[0];
      if (!foto) throw new NotFoundException('Foto no encontrada');

      const bloqueadas = await tx.execute<{
        id: string;
        foto_id: string;
        es_caso_grave: boolean;
        estado: EstadoDenunciaFoto;
      }>(
        sql`select id, foto_id, es_caso_grave, estado
            from denuncias_foto
            where id = ${denunciaId}
            for update`,
      );
      const actual = bloqueadas[0];
      if (!actual) throw new NotFoundException('Denuncia no encontrada');
      if (!actual.es_caso_grave) {
        throw new BadRequestException('Esta denuncia no está marcada como caso grave');
      }
      if (actual.estado !== 'pendiente') {
        throw new ConflictException('Esta denuncia ya fue resuelta');
      }

      await tx
        .update(denunciasFoto)
        .set({
          estado: 'restaurada',
          resolucionNota: notaLimpia,
          resueltaEn: ahora,
        })
        .where(eq(denunciasFoto.id, actual.id));

      const [otraPendiente] = await tx
        .select({ id: denunciasFoto.id })
        .from(denunciasFoto)
        .where(and(eq(denunciasFoto.fotoId, actual.foto_id), eq(denunciasFoto.estado, 'pendiente')))
        .limit(1);

      let nuevoEstadoFoto: EstadoFoto = foto.estado;
      if (!otraPendiente && foto.estado === 'en_revision') {
        nuevoEstadoFoto = 'visible';
        await tx.update(fotos).set({ estado: 'visible' }).where(eq(fotos.id, foto.id));
      }
      if (!otraPendiente) await this.vencerRetiradaSinPlazo(tx, foto.id, ahora);

      return {
        denunciaId: actual.id,
        estado: 'restaurada' as EstadoDenunciaFoto,
        fotoEstado: nuevoEstadoFoto,
      };
    });
  }

  /**
   * Una foto retirada por anonimización se guarda sin plazo mientras tenga un caso grave.
   * Al descartarse la última denuncia deja de ser evidencia: vence ya y la purga la borra.
   */
  private async vencerRetiradaSinPlazo(tx: EjecutorDb, fotoId: string, ahora: Date): Promise<void> {
    await tx
      .update(fotos)
      .set({ evidenciaHasta: ahora })
      .where(
        and(
          eq(fotos.id, fotoId),
          eq(fotos.estado, 'retirada'),
          isNull(fotos.evidenciaHasta),
          isNull(fotos.evidenciaPurgadaEn),
        ),
      );
  }

  /**
   * Acción exclusiva de Yako: levanta un bloqueo grave previamente confirmado.
   * Si este bloqueo había suspendido una
   * ficha `academia_personal` propia de esa academia, reactiva únicamente esa ficha
   * y restaura sus `usuarios_equipos` desde `academia_personal_equipos`.
   */
  async levantarBloqueoGravePorYako(
    bloqueoId: string,
  ): Promise<{ bloqueoId: string; usuarioId: string; academiaId: string; levantadoEn: string }> {
    const ahora = new Date();

    return this.db.db.transaction(async (tx) => {
      const bloqueados = await tx.execute<{
        id: string;
        usuario_id: string;
        academia_id: string;
        personal_suspendido_id: string | null;
        levantado_en: Date | string | null;
      }>(
        sql`select id, usuario_id, academia_id, personal_suspendido_id, levantado_en
            from comunidad_bloqueos_graves
            where id = ${bloqueoId}
            for update`,
      );
      const actual = bloqueados[0];
      if (!actual) throw new NotFoundException('Bloqueo no encontrado');
      if (actual.levantado_en) {
        throw new ConflictException('Este bloqueo ya fue levantado');
      }

      await tx
        .update(comunidadBloqueosGraves)
        .set({ levantadoEn: ahora })
        .where(eq(comunidadBloqueosGraves.id, actual.id));

      // Se restaura aunque quede otro bloqueo activo: ese ya corta el acceso en todas las
      // academias, y al levantarlo solo devolvería su propia ficha, no esta.
      if (actual.personal_suspendido_id) {
        const [ficha] = await tx
          .select()
          .from(academiaPersonal)
          .where(
            and(
              eq(academiaPersonal.id, actual.personal_suspendido_id),
              eq(academiaPersonal.academiaId, actual.academia_id),
              eq(academiaPersonal.estado, 'suspendido'),
            ),
          )
          .limit(1);

        if (ficha) {
          await tx
            .update(academiaPersonal)
            .set({ estado: 'activo', actualizadoEn: ahora })
            .where(eq(academiaPersonal.id, ficha.id));

          const asignaciones = await tx
            .select({
              equipoId: academiaPersonalEquipos.equipoId,
              rolEquipo: academiaPersonalEquipos.rolEquipo,
            })
            .from(academiaPersonalEquipos)
            .where(eq(academiaPersonalEquipos.personalId, ficha.id));

          const permisos = normalizarPermisos(Array.isArray(ficha.permisos) ? ficha.permisos : []);
          const rolGlobal = rolEfectivoDePersonal(ficha.rolBase, permisos, ficha.todosLosEquipos);

          let equiposARestaurar: { equipoId: string; rol: 'admin' | 'editor' | 'viewer' }[];
          if (ficha.todosLosEquipos) {
            const todosEq = await tx
              .select({ id: equipos.id })
              .from(equipos)
              .where(eq(equipos.academiaId, ficha.academiaId));
            const rolPorEq = new Map(asignaciones.map((a) => [a.equipoId, a.rolEquipo]));
            equiposARestaurar = todosEq.map((e) => ({
              equipoId: e.id,
              rol: rolPorEq.get(e.id) ?? rolGlobal,
            }));
          } else {
            equiposARestaurar = asignaciones.map((a) => ({
              equipoId: a.equipoId,
              rol: a.rolEquipo,
            }));
          }

          await this.membresias.sincronizarEquiposEnAcademia(
            actual.usuario_id,
            ficha.academiaId,
            equiposARestaurar,
            tx,
          );
        }
      }

      return {
        bloqueoId: actual.id,
        usuarioId: actual.usuario_id,
        academiaId: actual.academia_id,
        levantadoEn: ahora.toISOString(),
      };
    });
  }

  /** Lista denuncias de la academia (nunca invitado temporal; oculta denunciante si visor es el autor). */
  async listarDenunciasAcademia(
    sesion: SesionActiva,
    academiaId: string,
    acceso: AccesoVerificadorComunidad,
    estado?: EstadoDenunciaFoto,
  ): Promise<{ denuncias: DenunciaFotoVista[] }> {
    this.exigirNoInvitadoTemporal(sesion);
    if (sesion.cara !== 'academia') {
      throw new ForbiddenException('Entra con la cara de academia para revisar denuncias');
    }
    await acceso.exigirPermiso(sesion.usuarioId, academiaId, 'ninos_editar');

    const condiciones = [eq(denunciasFoto.academiaId, academiaId)];
    if (estado) condiciones.push(eq(denunciasFoto.estado, estado));

    const filas = await this.db.db
      .select({
        id: denunciasFoto.id,
        academiaId: denunciasFoto.academiaId,
        fotoId: denunciasFoto.fotoId,
        usuarioId: denunciasFoto.usuarioId,
        personaId: denunciasFoto.personaId,
        invitadoId: denunciasFoto.invitadoId,
        invitadoNombre: familiaresInvitados.nombre,
        motivo: denunciasFoto.motivo,
        detalle: denunciasFoto.detalle,
        esCasoGrave: denunciasFoto.esCasoGrave,
        estado: denunciasFoto.estado,
        resolucionNota: denunciasFoto.resolucionNota,
        resueltaPor: denunciasFoto.resueltaPor,
        resueltaEn: denunciasFoto.resueltaEn,
        creadoEn: denunciasFoto.creadoEn,
        fotoEstado: fotos.estado,
        subidaPor: fotos.subidaPor,
        evidenciaHasta: fotos.evidenciaHasta,
        partidoId: fotos.partidoId,
        equipoId: fotos.equipoId,
        equipoNombre: equipos.nombre,
        rival: partidos.rival,
        fechaPartido: partidos.fecha,
      })
      .from(denunciasFoto)
      .innerJoin(fotos, eq(fotos.id, denunciasFoto.fotoId))
      .innerJoin(partidos, eq(partidos.id, fotos.partidoId))
      .innerJoin(equipos, eq(equipos.id, fotos.equipoId))
      .leftJoin(familiaresInvitados, eq(familiaresInvitados.id, denunciasFoto.invitadoId))
      .where(and(...condiciones))
      .orderBy(desc(denunciasFoto.creadoEn));

    if (filas.length === 0) return { denuncias: [] };

    const usuarioIds = [
      ...new Set(
        filas
          .flatMap((f) => [f.subidaPor, f.usuarioId, f.resueltaPor])
          .filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const personaIds = [
      ...new Set(
        filas.map((f) => f.personaId).filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const autoresIds = [...new Set(filas.map((f) => f.subidaPor))];

    const [usrs, pers, retiradasAutores, bloqueosAcademia] = await Promise.all([
      usuarioIds.length > 0
        ? this.db.db
            .select({ id: usuarios.id, nombre: usuarios.nombre })
            .from(usuarios)
            .where(inArray(usuarios.id, usuarioIds))
        : Promise.resolve([]),
      personaIds.length > 0
        ? this.db.db
            .select({ id: personas.id, nombre: personas.nombre })
            .from(personas)
            .where(inArray(personas.id, personaIds))
        : Promise.resolve([]),
      this.db.db
        .selectDistinct({
          fotoId: fotos.id,
          subidaPor: fotos.subidaPor,
          retiradaEn: fotos.retiradaEn,
          creadoEn: fotos.creadoEn,
        })
        .from(fotos)
        .innerJoin(denunciasFoto, eq(denunciasFoto.fotoId, fotos.id))
        .where(
          and(
            eq(fotos.academiaId, academiaId),
            eq(fotos.estado, 'retirada'),
            eq(denunciasFoto.estado, 'retirada'),
            inArray(fotos.subidaPor, autoresIds),
          ),
        ),
      this.db.db
        .select({
          id: comunidadBloqueosGraves.id,
          usuarioId: comunidadBloqueosGraves.usuarioId,
          denunciaId: comunidadBloqueosGraves.denunciaId,
        })
        .from(comunidadBloqueosGraves)
        .where(
          and(
            eq(comunidadBloqueosGraves.academiaId, academiaId),
            isNull(comunidadBloqueosGraves.levantadoEn),
            inArray(comunidadBloqueosGraves.usuarioId, autoresIds),
          ),
        ),
    ]);

    const usrMap = new Map(usrs.map((u) => [u.id, u.nombre]));
    const perMap = new Map(pers.map((p) => [p.id, p.nombre]));
    const bloqueoPorDenuncia = new Map<string, string>();
    const bloqueoPorAutor = new Map<string, string>();
    for (const b of bloqueosAcademia) {
      if (b.denunciaId) bloqueoPorDenuncia.set(b.denunciaId, b.id);
      bloqueoPorAutor.set(b.usuarioId, b.id);
    }
    const retiradasPorAutor = new Map<string, { retiradaEn: Date | null; creadoEn: Date }[]>();
    for (const r of retiradasAutores) {
      const lista = retiradasPorAutor.get(r.subidaPor) ?? [];
      lista.push({ retiradaEn: r.retiradaEn, creadoEn: r.creadoEn });
      retiradasPorAutor.set(r.subidaPor, lista);
    }

    const ahora = new Date();
    const denuncias: DenunciaFotoVista[] = filas.map((f) => {
      const reinc = evaluarReincidencia(retiradasPorAutor.get(f.subidaPor) ?? [], ahora);
      const esFotoPropia = f.subidaPor === sesion.usuarioId;

      const denunciadaPorTipo: DenunciaFotoVista['denunciadaPorTipo'] = esFotoPropia
        ? 'confidencial'
        : f.usuarioId
          ? 'usuario'
          : f.personaId
            ? 'jugador'
            : f.invitadoId
              ? 'invitado'
              : 'anonimizado';
      const denunciadaPorNombre = esFotoPropia
        ? 'Confidencial'
        : f.usuarioId
          ? (usrMap.get(f.usuarioId) ?? 'Usuario')
          : f.personaId
            ? (perMap.get(f.personaId) ?? 'Jugador')
            : (f.invitadoNombre ?? 'Denunciante anonimizado');

      return {
        id: f.id,
        academiaId: f.academiaId,
        fotoId: f.fotoId,
        partidoId: f.partidoId,
        equipoId: f.equipoId,
        equipoNombre: f.equipoNombre,
        rival: f.rival,
        fechaPartido: f.fechaPartido,
        fotoEstado: f.fotoEstado,
        fotoUrl: `/api/v1/academias/${academiaId}/comunidad/denuncias/${f.id}/foto`,
        subidaPorId: f.subidaPor,
        subidaPorNombre: usrMap.get(f.subidaPor) ?? 'Usuario',
        denunciadaPorTipo,
        denunciadaPorNombre,
        puedeResolver: !esFotoPropia,
        motivo: f.motivo,
        motivoEtiqueta: ETIQUETA_MOTIVO_DENUNCIA[f.motivo],
        detalle: f.detalle,
        esCasoGrave: f.esCasoGrave,
        bloqueoId: f.esCasoGrave
          ? (bloqueoPorDenuncia.get(f.id) ?? bloqueoPorAutor.get(f.subidaPor) ?? null)
          : null,
        estado: f.estado,
        resolucionNota: f.resolucionNota,
        resueltaPorNombre: f.resueltaPor ? (usrMap.get(f.resueltaPor) ?? null) : null,
        resueltaEn: f.resueltaEn ? f.resueltaEn.toISOString() : null,
        evidenciaHasta: f.evidenciaHasta ? f.evidenciaHasta.toISOString() : null,
        reincidenciaAutor: {
          retiradasCount: reinc.retiradasCount,
          nivel: reinc.nivel,
          bloqueadoPermanente: reinc.bloqueadoPermanente,
          suspendidoHasta: reinc.suspendidoHasta ? reinc.suspendidoHasta.toISOString() : null,
        },
        creadoEn: f.creadoEn.toISOString(),
      };
    });

    return { denuncias };
  }

  /** Entrega bytes de la foto denunciada o evidencia (solo academia con `ninos_editar`, nunca invitado). */
  async obtenerBinarioFotoDenuncia(
    sesion: SesionActiva,
    academiaId: string,
    denunciaId: string,
    acceso: AccesoVerificadorComunidad,
  ): Promise<ObjetoR2> {
    this.exigirNoInvitadoTemporal(sesion);
    if (sesion.cara !== 'academia') {
      throw new ForbiddenException('Entra con la cara de academia para revisar denuncias');
    }
    await acceso.exigirPermiso(sesion.usuarioId, academiaId, 'ninos_editar');

    return this.binarioDeDenuncia(academiaId, denunciaId);
  }

  private async binarioDeDenuncia(academiaId: string, denunciaId: string): Promise<ObjetoR2> {
    const [fila] = await this.db.db
      .select({ claveR2: fotos.claveR2, evidenciaPurgadaEn: fotos.evidenciaPurgadaEn })
      .from(denunciasFoto)
      .innerJoin(fotos, eq(fotos.id, denunciasFoto.fotoId))
      .where(and(eq(denunciasFoto.id, denunciaId), eq(denunciasFoto.academiaId, academiaId)))
      .limit(1);

    if (!fila) throw new NotFoundException('Denuncia no encontrada');
    if (!fila.claveR2 || fila.evidenciaPurgadaEn) {
      throw new NotFoundException('El archivo de evidencia de esta foto ya fue purgado');
    }

    const objeto = await this.r2?.obtener(fila.claveR2);
    if (!objeto) throw new NotFoundException('Archivo de foto no encontrado');
    return objeto;
  }

  // --- Equipos de familias: no tienen academia, así que revisa Yako ------

  /** Las denuncias de los equipos de familias. Nunca dice quién denunció. */
  async listarDenunciasDeFamilias(estado: EstadoDenunciaFoto = 'pendiente') {
    const filas = await this.db.db
      .select({
        id: denunciasFoto.id,
        equipo: equipos.nombre,
        rival: partidos.rival,
        fechaPartido: partidos.fecha,
        subidaPor: usuarios.nombre,
        motivo: denunciasFoto.motivo,
        detalle: denunciasFoto.detalle,
        esCasoGrave: denunciasFoto.esCasoGrave,
        estado: denunciasFoto.estado,
        resolucionNota: denunciasFoto.resolucionNota,
        fotoEstado: fotos.estado,
        creadoEn: denunciasFoto.creadoEn,
        resueltaEn: denunciasFoto.resueltaEn,
      })
      .from(denunciasFoto)
      .innerJoin(
        academias,
        and(eq(academias.id, denunciasFoto.academiaId), eq(academias.tipo, 'familia')),
      )
      .innerJoin(fotos, eq(fotos.id, denunciasFoto.fotoId))
      .innerJoin(partidos, eq(partidos.id, fotos.partidoId))
      .innerJoin(equipos, eq(equipos.id, fotos.equipoId))
      .innerJoin(usuarios, eq(usuarios.id, fotos.subidaPor))
      .where(eq(denunciasFoto.estado, estado))
      .orderBy(desc(denunciasFoto.esCasoGrave), desc(denunciasFoto.creadoEn))
      .limit(100);

    return {
      denuncias: filas.map((f) => ({
        ...f,
        motivoEtiqueta: ETIQUETA_MOTIVO_DENUNCIA[f.motivo],
        creadoEn: f.creadoEn.toISOString(),
        resueltaEn: f.resueltaEn?.toISOString() ?? null,
      })),
    };
  }

  async binarioDenunciaDeFamilias(denunciaId: string): Promise<ObjetoR2> {
    return this.binarioDeDenuncia(await this.academiaDeDenunciaFamiliar(denunciaId), denunciaId);
  }

  async resolverDenunciaDeFamilias(
    sesion: SesionActiva,
    denunciaId: string,
    entrada: { accion: AccionResolucionDenuncia; nota?: string | null },
  ) {
    const academiaId = await this.academiaDeDenunciaFamiliar(denunciaId);

    return this.resolverDenuncia(sesion, academiaId, denunciaId, entrada, true);
  }

  private async academiaDeDenunciaFamiliar(denunciaId: string): Promise<string> {
    const [fila] = await this.db.db
      .select({ academiaId: denunciasFoto.academiaId })
      .from(denunciasFoto)
      .innerJoin(academias, eq(academias.id, denunciasFoto.academiaId))
      .where(and(eq(denunciasFoto.id, denunciaId), eq(academias.tipo, 'familia')));
    if (!fila) throw new NotFoundException('Denuncia no encontrada');

    return fila.academiaId;
  }

  /**
   * Resuelve una denuncia de foto: `restaurar`, `retirar` o `escalar_caso_grave`.
   * - Bloquea primero `fotos` (`FOR UPDATE`) y luego `denuncias_foto` (`FOR UPDATE`),
   *   serializando restauraciones y retiros concurrentes sin deadlocks.
   * - Impide que el autor de la foto resuelva sus propias denuncias.
   * - Nunca sobrescribe ni cierra una denuncia marcada `es_caso_grave = true` al retirar una normal.
   */
  async resolverDenunciaAcademia(
    sesion: SesionActiva,
    academiaId: string,
    denunciaId: string,
    entrada: { accion: AccionResolucionDenuncia; nota?: string | null },
    acceso: AccesoVerificadorComunidad,
  ) {
    this.exigirNoInvitadoTemporal(sesion);
    if (sesion.cara !== 'academia') {
      throw new ForbiddenException('Entra con la cara de academia para resolver denuncias');
    }
    await acceso.exigirPermiso(sesion.usuarioId, academiaId, 'ninos_editar');

    return this.resolverDenuncia(sesion, academiaId, denunciaId, entrada, false);
  }

  /** `porYako`: quien revisa es Yako, que sí puede devolver una foto de un caso grave. */
  private async resolverDenuncia(
    sesion: SesionActiva,
    academiaId: string,
    denunciaId: string,
    entrada: { accion: AccionResolucionDenuncia; nota?: string | null },
    porYako: boolean,
  ): Promise<{
    denunciaId: string;
    estado: EstadoDenunciaFoto;
    fotoEstado: EstadoFoto;
    esCasoGrave: boolean;
    bloqueoId: string | null;
    evidenciaHasta: string | null;
    reincidenciaAutor: {
      retiradasCount: number;
      nivel: 0 | 1 | 2 | 3;
      bloqueadoPermanente: boolean;
      suspendidoHasta: string | null;
    };
  }> {
    const ahora = new Date();
    const notaLimpia = entrada.nota?.trim().slice(0, 500) || null;
    const diasEvidencia = this.diasEvidencia();
    const diasEvidenciaGrave = this.diasEvidenciaGrave();

    const resultado = await this.db.db.transaction(async (tx) => {
      // 1. Obtener foto_id para bloquear primero `fotos` (orden global: fotos -> denuncias_foto)
      const [ref] = await tx
        .select({ fotoId: denunciasFoto.fotoId })
        .from(denunciasFoto)
        .where(and(eq(denunciasFoto.id, denunciaId), eq(denunciasFoto.academiaId, academiaId)))
        .limit(1);
      if (!ref) throw new NotFoundException('Denuncia no encontrada');

      const fotosBloqueadas = await tx.execute<{
        id: string;
        subida_por: string;
        estado: EstadoFoto;
        evidencia_hasta: Date | string | null;
      }>(
        sql`select id, subida_por, estado, evidencia_hasta
            from fotos
            where id = ${ref.fotoId} and academia_id = ${academiaId}
            for update`,
      );
      const foto = fotosBloqueadas[0];
      if (!foto) throw new NotFoundException('Foto no encontrada');

      // 2. El autor de la foto nunca puede resolver denuncias sobre su propia foto
      if (foto.subida_por === sesion.usuarioId) {
        throw new ForbiddenException(
          'No puedes resolver una denuncia sobre una foto que tú subiste. Debe revisarla otro administrador o Yako.',
        );
      }

      const bloqueadas = await tx.execute<{
        id: string;
        foto_id: string;
        motivo: MotivoDenunciaFoto;
        es_caso_grave: boolean;
        estado: EstadoDenunciaFoto;
      }>(
        sql`select id, foto_id, motivo, es_caso_grave, estado
            from denuncias_foto
            where id = ${denunciaId} and academia_id = ${academiaId}
            for update`,
      );
      const actual = bloqueadas[0];
      if (!actual) throw new NotFoundException('Denuncia no encontrada');

      if (actual.estado !== 'pendiente') {
        throw new ConflictException('Esta denuncia ya fue resuelta');
      }

      if (!porYako && actual.es_caso_grave && entrada.accion === 'restaurar') {
        throw new ForbiddenException(
          'Un caso grave no puede restaurarse desde la academia; requiere revisión de Yako',
        );
      }

      if (entrada.accion === 'restaurar') {
        await tx
          .update(denunciasFoto)
          .set({
            estado: 'restaurada',
            resolucionNota: notaLimpia,
            resueltaPor: sesion.usuarioId,
            resueltaEn: ahora,
          })
          .where(eq(denunciasFoto.id, actual.id));

        const [otraPendiente] = await tx
          .select({ id: denunciasFoto.id })
          .from(denunciasFoto)
          .where(
            and(eq(denunciasFoto.fotoId, actual.foto_id), eq(denunciasFoto.estado, 'pendiente')),
          )
          .limit(1);

        let nuevoEstadoFoto: EstadoFoto = foto.estado;
        if (!otraPendiente && foto.estado === 'en_revision') {
          nuevoEstadoFoto = 'visible';
          await tx.update(fotos).set({ estado: 'visible' }).where(eq(fotos.id, foto.id));
        }
        if (!otraPendiente) await this.vencerRetiradaSinPlazo(tx, foto.id, ahora);

        const reinc = await this.reincidenciaDeUsuario(academiaId, foto.subida_por, ahora, tx);

        return {
          denunciaId: actual.id,
          fotoId: foto.id,
          subidaPor: foto.subida_por,
          motivo: actual.motivo,
          estado: 'restaurada' as EstadoDenunciaFoto,
          fotoEstado: nuevoEstadoFoto,
          esCasoGrave: false,
          bloqueadoPorCasoGrave: false,
          bloqueoId: null,
          evidenciaHasta: null,
          reincidencia: reinc,
        };
      }

      // `retirar` o `escalar_caso_grave`
      const pendientesFoto = await tx
        .select({ id: denunciasFoto.id, esCasoGrave: denunciasFoto.esCasoGrave })
        .from(denunciasFoto)
        .where(
          and(eq(denunciasFoto.fotoId, actual.foto_id), eq(denunciasFoto.estado, 'pendiente')),
        );
      const hayOtraGravePendiente = pendientesFoto.some((d) => d.id !== actual.id && d.esCasoGrave);
      // Solo `escalar_caso_grave` confirma y bloquea cuenta; `retirar` sobre un reporte
      // `caso_grave` retira la foto conservando la evidencia grave sin bloquear unilateralmente.
      const bloquearPorCasoGrave = entrada.accion === 'escalar_caso_grave';
      const requierePlazoGrave =
        bloquearPorCasoGrave || actual.es_caso_grave || hayOtraGravePendiente;

      const fechaNuevaEvidencia = calcularEvidenciaHasta(
        ahora,
        requierePlazoGrave ? diasEvidenciaGrave : diasEvidencia,
      );
      // Nunca acortar un plazo de evidencia ya extendido (`tx.execute` devuelve timestamps como texto).
      const evidenciaPrevia = foto.evidencia_hasta ? new Date(foto.evidencia_hasta) : null;
      const evidenciaHasta =
        evidenciaPrevia &&
        !Number.isNaN(evidenciaPrevia.getTime()) &&
        evidenciaPrevia.getTime() > fechaNuevaEvidencia.getTime()
          ? evidenciaPrevia
          : fechaNuevaEvidencia;

      if (bloquearPorCasoGrave) {
        // Escalar: cierra la denuncia actual (y cualquier otra pendiente) preservando `es_caso_grave = true`
        await tx
          .update(denunciasFoto)
          .set({
            estado: 'retirada',
            esCasoGrave: true,
            resolucionNota: notaLimpia,
            resueltaPor: sesion.usuarioId,
            resueltaEn: ahora,
          })
          .where(
            and(eq(denunciasFoto.fotoId, actual.foto_id), eq(denunciasFoto.estado, 'pendiente')),
          );
      } else {
        // Retiro normal: cierra la denuncia actual (manteniendo su flag `es_caso_grave` intacto)
        // y cualquier otra pendiente NO grave; jamás cierra ni pisa otra denuncia grave paralela.
        await tx
          .update(denunciasFoto)
          .set({
            estado: 'retirada',
            resolucionNota: notaLimpia,
            resueltaPor: sesion.usuarioId,
            resueltaEn: ahora,
          })
          .where(
            and(
              eq(denunciasFoto.fotoId, actual.foto_id),
              eq(denunciasFoto.estado, 'pendiente'),
              actual.es_caso_grave
                ? sql`(${denunciasFoto.id} = ${actual.id} or ${denunciasFoto.esCasoGrave} = false)`
                : eq(denunciasFoto.esCasoGrave, false),
            ),
          );
      }

      await tx
        .update(fotos)
        .set({
          estado: 'retirada',
          retiradaEn: ahora,
          evidenciaHasta,
        })
        .where(eq(fotos.id, foto.id));

      let bloqueoId: string | null = null;
      if (bloquearPorCasoGrave) {
        // Cada academia mantiene su propio registro de bloqueo grave independiente.
        const [yaBloqueadoEnAcademia] = await tx
          .select({ id: comunidadBloqueosGraves.id })
          .from(comunidadBloqueosGraves)
          .where(
            and(
              eq(comunidadBloqueosGraves.usuarioId, foto.subida_por),
              eq(comunidadBloqueosGraves.academiaId, academiaId),
              isNull(comunidadBloqueosGraves.levantadoEn),
            ),
          )
          .limit(1);
        bloqueoId =
          yaBloqueadoEnAcademia?.id ??
          (await this.aplicarBloqueoGraveEnTx(tx, {
            usuarioBloqueadoId: foto.subida_por,
            academiaId,
            denunciaId: actual.id,
            motivo: `Caso grave confirmado sobre foto ${foto.id}${notaLimpia ? `: ${notaLimpia}` : ''}`,
            creadoPor: sesion.usuarioId,
            ahora,
          }));
      }

      const reinc = await this.reincidenciaDeUsuario(academiaId, foto.subida_por, ahora, tx);

      return {
        denunciaId: actual.id,
        fotoId: foto.id,
        subidaPor: foto.subida_por,
        motivo: actual.motivo,
        estado: 'retirada' as EstadoDenunciaFoto,
        fotoEstado: 'retirada' as EstadoFoto,
        esCasoGrave: bloquearPorCasoGrave || actual.es_caso_grave,
        bloqueadoPorCasoGrave: bloquearPorCasoGrave,
        bloqueoId,
        evidenciaHasta: evidenciaHasta.toISOString(),
        reincidencia: reinc,
      };
    });

    if (this.notificador) {
      if (resultado.bloqueadoPorCasoGrave) {
        this.notificarSeguro(
          this.notificador.avisarEquipoYako(
            `🚨 CASO GRAVE CONFIRMADO POR ${porYako ? 'YAKO' : 'ACADEMIA'} (denuncia ${resultado.denunciaId})\n` +
              `Academia: ${academiaId} · Foto ID: ${resultado.fotoId}\n` +
              `Usuario bloqueado: ${resultado.subidaPor} (bloqueo ${resultado.bloqueoId ?? 'activo'})\n` +
              `Evidencia retenida hasta: ${resultado.evidenciaHasta?.slice(0, 10) ?? 'N/D'}\n` +
              `${notaLimpia ? `Nota: ${notaLimpia}` : ''}`,
          ),
          'caso grave confirmado a Yako',
        );
      } else if (resultado.estado === 'retirada') {
        if (resultado.esCasoGrave) {
          this.notificarSeguro(
            this.notificador.avisarEquipoYako(
              `⚠️ REPORTE GRAVE RETIRADO SIN BLOQUEO DE CUENTA (denuncia ${resultado.denunciaId})\n` +
                `Academia: ${academiaId} · Foto ID: ${resultado.fotoId}\n` +
                `Evidencia retenida hasta: ${resultado.evidenciaHasta?.slice(0, 10) ?? 'N/D'}\n` +
                `${notaLimpia ? `Nota: ${notaLimpia}` : ''}`,
            ),
            'retiro de reporte grave a Yako',
          );
        }
        this.notificarSeguro(
          this.notificador.avisarUsuarios(
            [resultado.subidaPor],
            textoAvisoRetiroAutor({
              motivo: resultado.motivo,
              notaAcademia: notaLimpia,
              reincidencia: resultado.reincidencia,
              porYako,
            }),
          ),
          'aviso de retiro al autor',
        );
      }
    }

    return {
      denunciaId: resultado.denunciaId,
      estado: resultado.estado,
      fotoEstado: resultado.fotoEstado,
      esCasoGrave: resultado.esCasoGrave,
      bloqueoId: resultado.bloqueoId,
      evidenciaHasta: resultado.evidenciaHasta,
      reincidenciaAutor: {
        retiradasCount: resultado.reincidencia.retiradasCount,
        nivel: resultado.reincidencia.nivel,
        bloqueadoPermanente: resultado.reincidencia.bloqueadoPermanente,
        suspendidoHasta: resultado.reincidencia.suspendidoHasta
          ? resultado.reincidencia.suspendidoHasta.toISOString()
          : null,
      },
    };
  }

  /**
   * Tarea diaria: elimina de R2 las fotos retiradas cuya retención de evidencia
   * venció (`evidencia_hasta <= ahora`), conservando la fila en BD para mantener
   * la trazabilidad de denuncias y el conteo histórico de reincidencia.
   */
  async purgarEvidenciasVencidas(ahora: Date = new Date()): Promise<number> {
    if (!this.r2?.activo) return 0;

    const vencidas = await this.db.db
      .select({ id: fotos.id, claveR2: fotos.claveR2 })
      .from(fotos)
      .where(
        and(
          eq(fotos.estado, 'retirada'),
          isNotNull(fotos.evidenciaHasta),
          lte(fotos.evidenciaHasta, ahora),
          isNull(fotos.evidenciaPurgadaEn),
          ne(fotos.claveR2, ''),
        ),
      );

    if (vencidas.length === 0) return 0;

    let purgadas = 0;
    for (const f of vencidas) {
      const eliminada = await this.r2.eliminar(f.claveR2);
      if (!eliminada) continue;
      await this.db.db
        .update(fotos)
        .set({ claveR2: '', evidenciaPurgadaEn: ahora })
        .where(eq(fotos.id, f.id));
      purgadas += 1;
    }

    return purgadas;
  }

  // ---------------------------------------------------------------------------
  // Helpers de lectura para el Muro (Entrega 1) y lista de Partidos
  // ---------------------------------------------------------------------------

  /**
   * Les pone a esos partidos cuántas fotos encontraría esa persona al abrirlos: las
   * mismas de la galería. Con el muro apagado, la familia y el niño cuentan las suyas.
   */
  async conCantidadDeFotos<P extends { id: string; equipo: { id: string } }>(
    lista: readonly P[],
    quien: QuienCuentaFotos,
  ): Promise<(P & { fotos: number })[]> {
    const equipoIds = [...new Set(lista.map((p) => p.equipo.id))];
    const conteos = await Promise.all(
      equipoIds.map((equipoId) =>
        this.contarEnEquipo(
          equipoId,
          lista.filter((p) => p.equipo.id === equipoId).map((p) => p.id),
          quien,
        ),
      ),
    );
    const porPartido = new Map(conteos.flatMap((c) => [...c]));

    return lista.map((p) => ({ ...p, fotos: porPartido.get(p.id) ?? 0 }));
  }

  private async contarEnEquipo(
    equipoId: string,
    partidoIds: readonly string[],
    quien: QuienCuentaFotos,
  ): Promise<Map<string, number>> {
    const conteo = new Map<string, number>();
    const filas = await this.db.db
      .select({
        id: fotos.id,
        academiaId: fotos.academiaId,
        partidoId: fotos.partidoId,
        jugadorId: fotos.jugadorId,
        estado: fotos.estado,
      })
      .from(fotos)
      .where(and(inArray(fotos.partidoId, [...partidoIds]), eq(fotos.estado, 'visible')));
    if (filas.length === 0) return conteo;

    const [{ academiaId }] = filas;
    let visor: VisorFotos;
    let suyas = filas;
    if (quien.cara === 'staff') {
      visor = quien;
    } else {
      const fichas =
        quien.cara === 'familia'
          ? await this.hijosDeUsuarioEnEquipo(quien.usuarioId, equipoId)
          : (await this.fichasDePersonaEnEquipo(quien.personaId, equipoId)).map((jugadorId) => ({
              jugadorId,
              personaId: quien.personaId,
            }));
      const propias = new Set(fichas.map((f) => f.personaId));
      const jugadorIds = new Set(fichas.map((f) => f.jugadorId));
      const muro = await this.autorizaciones.estadoMuro(academiaId, [...propias]);
      const abierto = [...muro.values()].some((m) => m.estado === 'autorizada');
      if (!abierto) {
        suyas = filas.filter((f) => f.jugadorId !== null && jugadorIds.has(f.jugadorId));
      }
      visor = quien.cara === 'familia' ? { ...quien, personasPropias: propias } : quien;
    }
    const { visibles } = await this.soloVisibles(academiaId, suyas, visor);
    for (const f of visibles) conteo.set(f.partidoId, (conteo.get(f.partidoId) ?? 0) + 1);

    return conteo;
  }

  async listarFotosVisiblesPorPartidos(
    academiaId: string,
    partidoIds: readonly string[],
    prefijoUrl: PrefijoFotos = '/api/v1/comunidad/fotos',
    visor?: VisorFotos,
  ): Promise<Map<string, FotoComunidadVista[]>> {
    const resultado = new Map<string, FotoComunidadVista[]>();
    if (partidoIds.length === 0) return resultado;

    const filas = await this.db.db
      .select({
        id: fotos.id,
        partidoId: fotos.partidoId,
        equipoId: fotos.equipoId,
        jugadorId: fotos.jugadorId,
        subidaPor: fotos.subidaPor,
        estado: fotos.estado,
        creadoEn: fotos.creadoEn,
      })
      .from(fotos)
      .where(
        and(
          eq(fotos.academiaId, academiaId),
          inArray(fotos.partidoId, [...partidoIds]),
          eq(fotos.estado, 'visible'),
        ),
      )
      .orderBy(desc(fotos.creadoEn));

    const visibles = await this.hidratarFotosVisibles(academiaId, filas, prefijoUrl, visor);
    for (const v of visibles) {
      const lista = resultado.get(v.partidoId) ?? [];
      lista.push(v);
      resultado.set(v.partidoId, lista);
    }
    return resultado;
  }

  async listarFotosVisiblesPorJugador(
    academiaId: string,
    jugadorId: string,
    prefijoUrl: PrefijoFotos = '/api/v1/comunidad/fotos',
    visor?: VisorFotos,
  ): Promise<FotoComunidadVista[]> {
    const filas = await this.db.db
      .select({
        id: fotos.id,
        partidoId: fotos.partidoId,
        equipoId: fotos.equipoId,
        jugadorId: fotos.jugadorId,
        subidaPor: fotos.subidaPor,
        estado: fotos.estado,
        creadoEn: fotos.creadoEn,
      })
      .from(fotos)
      .where(
        and(
          eq(fotos.academiaId, academiaId),
          eq(fotos.jugadorId, jugadorId),
          eq(fotos.estado, 'visible'),
        ),
      )
      .orderBy(desc(fotos.creadoEn));

    return this.hidratarFotosVisibles(academiaId, filas, prefijoUrl, visor);
  }
}
