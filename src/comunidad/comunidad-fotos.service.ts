import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  construirClaveFotoComunidad,
  type ObjetoR2,
  R2Service,
  sanitizarImagenSinMetadatos,
} from '../almacenamiento';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import {
  academiaPersonal,
  acudientesContacto,
  comunidadBloqueosGraves,
  denunciasFoto,
  equipos,
  fotoPersonas,
  fotos,
  jugadores,
  partidos,
  personas,
  reacciones,
  sesiones,
  usuarios,
  usuariosJugadores,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import type { AccesoAcademia } from '../api/acceso.service';
import type { TipoReaccion } from '../api/dto';
import type { SesionActiva } from '../api/sesiones.service';
import {
  type AccionResolucionDenuncia,
  calcularEvidenciaHasta,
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

export interface FotoPersonaMarcada {
  personaId: string;
  nombre: string;
}

export interface FotoComunidadVista {
  id: string;
  partidoId: string;
  equipoId: string;
  jugadorId: string | null;
  subidaPorId: string;
  subidaPorNombre: string;
  subidaPorRol: 'familia' | 'entrenador';
  personasMarcadas: FotoPersonaMarcada[];
  url: string;
  /** Reacción propia del usuario o niño que consulta (sin conteo visible). */
  miReaccion: TipoReaccion | null;
  creadoEn: string;
}

export type VisorFotos =
  { cara: 'staff' | 'familia'; usuarioId: string } | { cara: 'jugador'; personaId: string };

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
  fotos: FotoComunidadVista[];
  puedeSubir: boolean;
  motivoNoPuedeSubir: string | null;
  hijosEnEquipo: HijoElegibleEnEquipo[];
  ninosElegibles: NinoElegibleFoto[];
}

export interface RespuestaFotosPartidoJugador {
  partidoId: string;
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
  /** Visible únicamente para la academia; jamás se muestra al autor de la foto. */
  denunciadaPorTipo: 'usuario' | 'jugador' | 'anonimizado';
  denunciadaPorNombre: string;
  motivo: MotivoDenunciaFoto;
  motivoEtiqueta: string;
  detalle: string | null;
  esCasoGrave: boolean;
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
    permiso: 'ninos_editar',
  ): Promise<AccesoAcademia>;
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

/**
 * Servicio del módulo Comunidad — Entrega 2:
 * Fotos por partido (R2 privado + sanitización EXIF/GPS en servidor),
 * autorización `foto_comunidad` (Ley 1581), denuncias con ocultamiento
 * inmediato, reincidencia y escalamiento de casos graves.
 *
 * También expone helpers de lectura (`contarFotosVisiblesPorPartidos`,
 * `listarFotosVisiblesPorPartidos`, `listarFotosVisiblesPorJugador`) para
 * integrarse con el muro de Entrega 1 sin acoplamientos circulares.
 */
@Injectable()
export class ComunidadFotosService {
  constructor(
    private readonly db: DbService,
    private readonly autorizaciones: AutorizacionesService,
    @Optional() private readonly r2?: R2Service,
    @Optional() private readonly notificador?: NotificadorService,
    @Optional() private readonly config?: TypedConfigService,
  ) {}

  private diasEvidencia(): number {
    return this.config?.get('COMUNIDAD_EVIDENCIA_DIAS') ?? DIAS_EVIDENCIA_POR_DEFECTO;
  }

  /** Contexto del partido y su academia/equipo. */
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

  /**
   * Hijos del acudiente `usuarioId` que pertenecen al `equipoId` indicado
   * (resuelto por `acudientes_contacto` y `usuarios_jugadores`).
   */
  private async hijosDeUsuarioEnEquipo(
    usuarioId: string,
    equipoId: string,
  ): Promise<HijoElegibleEnEquipo[]> {
    const [porContacto, porJugador] = await Promise.all([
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
    ]);

    const porJugadorId = new Map<string, HijoElegibleEnEquipo>();
    for (const fila of [...porContacto, ...porJugador]) {
      if (!porJugadorId.has(fila.jugadorId)) {
        porJugadorId.set(fila.jugadorId, fila);
      }
    }
    return [...porJugadorId.values()];
  }

  /** Equipos activos a los que pertenece un menor (`personaId`). */
  private async equiposDePersona(personaId: string): Promise<Set<string>> {
    const filas = await this.db.db
      .select({ equipoId: jugadores.equipoId })
      .from(jugadores)
      .where(and(eq(jugadores.personaId, personaId), eq(jugadores.activo, true)));
    return new Set(filas.map((f) => f.equipoId));
  }

  /** Evalúa la reincidencia de `usuarioId` contando sus fotos retiradas en `academiaId`. */
  async reincidenciaDeUsuario(
    academiaId: string,
    usuarioId: string,
    ahora: Date = new Date(),
  ): Promise<EstadoReincidencia> {
    const retiradas = await this.db.db
      .select({ retiradaEn: fotos.retiradaEn, creadoEn: fotos.creadoEn })
      .from(fotos)
      .where(
        and(
          eq(fotos.academiaId, academiaId),
          eq(fotos.subidaPor, usuarioId),
          eq(fotos.estado, 'retirada'),
        ),
      );

    return evaluarReincidencia(retiradas, ahora);
  }

  /** Verifica acceso de un adulto al equipo del partido y determina si puede subir fotos. */
  private async resolverAccesoAdultoEnPartido(
    sesion: SesionActiva,
    partido: PartidoContexto,
    acceso: AccesoVerificadorComunidad,
  ): Promise<{
    rolSubida: 'familia' | 'entrenador' | null;
    motivoNoPuedeSubir: string | null;
    hijosEnEquipo: HijoElegibleEnEquipo[];
  }> {
    // Invitados temporales de academia (sesión de solo lectura sobre un equipo)
    if (sesion.equipoInvitadoId) {
      if (sesion.equipoInvitadoId !== partido.equipoId) {
        throw new ForbiddenException('No tienes acceso a este equipo');
      }
      return {
        rolSubida: null,
        motivoNoPuedeSubir: 'Los enlaces temporales de invitado son de solo lectura',
        hijosEnEquipo: [],
      };
    }

    if (sesion.cara === 'familia') {
      const hijosEnEquipo = await this.hijosDeUsuarioEnEquipo(sesion.usuarioId, partido.equipoId);
      if (hijosEnEquipo.length === 0) {
        throw new ForbiddenException('No tienes un hijo activo en este equipo');
      }
      if (!puedeSubirFotoEnEstadoPartido(partido.estado)) {
        return {
          rolSubida: null,
          motivoNoPuedeSubir: 'Solo se pueden subir fotos en partidos en curso o finalizados',
          hijosEnEquipo,
        };
      }
      const reincidencia = await this.reincidenciaDeUsuario(partido.academiaId, sesion.usuarioId);
      if (!reincidencia.puedeSubir) {
        return {
          rolSubida: null,
          motivoNoPuedeSubir: reincidencia.motivoBloqueo,
          hijosEnEquipo,
        };
      }
      return { rolSubida: 'familia', motivoNoPuedeSubir: null, hijosEnEquipo };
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
        rolSubida: null,
        motivoNoPuedeSubir:
          'Solo el entrenador asignado al equipo y las familias pueden subir fotos por ahora',
        hijosEnEquipo: [],
      };
    }

    if (!puedeSubirFotoEnEstadoPartido(partido.estado)) {
      return {
        rolSubida: null,
        motivoNoPuedeSubir: 'Solo se pueden subir fotos en partidos en curso o finalizados',
        hijosEnEquipo: [],
      };
    }

    const reincidencia = await this.reincidenciaDeUsuario(partido.academiaId, sesion.usuarioId);
    if (!reincidencia.puedeSubir) {
      return {
        rolSubida: null,
        motivoNoPuedeSubir: reincidencia.motivoBloqueo,
        hijosEnEquipo: [],
      };
    }

    return { rolSubida: 'entrenador', motivoNoPuedeSubir: null, hijosEnEquipo: [] };
  }

  /** Lista niños activos del equipo con su estado de autorización `foto_comunidad`. */
  private async listarNinosElegibles(
    academiaId: string,
    equipoId: string,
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
    const autorizados = await this.autorizaciones.personasAutorizadas(
      academiaId,
      personaIds,
      'foto_comunidad',
    );

    return filas.map((f) => ({
      personaId: f.personaId,
      jugadorId: f.jugadorId,
      nombre: f.nombre,
      dorsal: f.dorsal,
      autorizadoFotoComunidad: autorizados.has(f.personaId),
    }));
  }

  /**
   * Hidrata fotos visibles filtrando en vivo por autorización `foto_comunidad`:
   * si cualquier niño marcado en una foto revocó la autorización, la foto se
   * oculta de inmediato en todas las vistas.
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
    prefijoUrl: '/api/v1/comunidad/fotos' | '/api/jugador/fotos',
    visor?: VisorFotos,
  ): Promise<FotoComunidadVista[]> {
    if (filas.length === 0) return [];

    const fotoIds = filas.map((f) => f.id);
    const autorIds = [...new Set(filas.map((f) => f.subidaPor))];

    const [marcados, autores, misReaccionesRows] = await Promise.all([
      this.db.db
        .select({
          fotoId: fotoPersonas.fotoId,
          personaId: fotoPersonas.personaId,
          nombre: personas.nombre,
        })
        .from(fotoPersonas)
        .innerJoin(personas, eq(personas.id, fotoPersonas.personaId))
        .where(inArray(fotoPersonas.fotoId, fotoIds)),
      this.db.db
        .select({ id: usuarios.id, nombre: usuarios.nombre })
        .from(usuarios)
        .where(inArray(usuarios.id, autorIds)),
      visor
        ? this.db.db
            .select({ fotoId: reacciones.fotoId, tipo: reacciones.tipo })
            .from(reacciones)
            .where(
              and(
                inArray(reacciones.fotoId, fotoIds),
                visor.cara === 'jugador'
                  ? eq(reacciones.personaId, visor.personaId)
                  : eq(reacciones.usuarioId, visor.usuarioId),
              ),
            )
        : Promise.resolve([]),
    ]);

    const todasPersonasIds = [...new Set(marcados.map((m) => m.personaId))];
    const autorizados = await this.autorizaciones.personasAutorizadas(
      academiaId,
      todasPersonasIds,
      'foto_comunidad',
    );

    const marcadosPorFoto = new Map<string, FotoPersonaMarcada[]>();
    for (const m of marcados) {
      const lista = marcadosPorFoto.get(m.fotoId) ?? [];
      lista.push({ personaId: m.personaId, nombre: m.nombre });
      marcadosPorFoto.set(m.fotoId, lista);
    }
    const nombreAutor = new Map(autores.map((a) => [a.id, a.nombre]));
    const miReaccionPorFoto = new Map<string, TipoReaccion>();
    for (const r of misReaccionesRows) {
      if (r.fotoId) miReaccionPorFoto.set(r.fotoId, r.tipo);
    }

    const resultado: FotoComunidadVista[] = [];
    for (const f of filas) {
      const personasFoto = marcadosPorFoto.get(f.id) ?? [];
      const visible = esFotoVisibleParaAudiencia(
        { estado: f.estado, personasIds: personasFoto.map((p) => p.personaId) },
        autorizados,
      );
      if (!visible) continue;

      resultado.push({
        id: f.id,
        partidoId: f.partidoId,
        equipoId: f.equipoId,
        jugadorId: f.jugadorId,
        subidaPorId: f.subidaPor,
        subidaPorNombre: nombreAutor.get(f.subidaPor) ?? 'Usuario',
        subidaPorRol: f.jugadorId ? 'familia' : 'entrenador',
        personasMarcadas: personasFoto,
        url: `${prefijoUrl}/${f.id}`,
        miReaccion: miReaccionPorFoto.get(f.id) ?? null,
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
    const { rolSubida, motivoNoPuedeSubir, hijosEnEquipo } =
      await this.resolverAccesoAdultoEnPartido(sesion, partido, acceso);

    const [filas, ninosElegibles] = await Promise.all([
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
      rolSubida
        ? this.listarNinosElegibles(partido.academiaId, partido.equipoId)
        : Promise.resolve([]),
    ]);

    const fotosVisibles = await this.hidratarFotosVisibles(
      partido.academiaId,
      filas,
      '/api/v1/comunidad/fotos',
      sesion.equipoInvitadoId
        ? undefined
        : {
            cara: sesion.cara === 'familia' ? 'familia' : 'staff',
            usuarioId: sesion.usuarioId,
          },
    );

    return {
      partidoId: partido.id,
      equipoId: partido.equipoId,
      estadoPartido: partido.estado,
      fotos: fotosVisibles,
      puedeSubir: rolSubida !== null,
      motivoNoPuedeSubir,
      hijosEnEquipo,
      ninosElegibles,
    };
  }

  /** Lista fotos visibles de un partido para el niño en `/api/v1/jugador`. */
  async listarFotosDePartidoParaJugador(
    personaId: string,
    partidoId: string,
  ): Promise<RespuestaFotosPartidoJugador> {
    const partido = await this.buscarPartido(partidoId);
    const equiposNino = await this.equiposDePersona(personaId);
    if (!equiposNino.has(partido.equipoId)) {
      throw new NotFoundException('Partido no encontrado');
    }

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

    const fotosVisibles = await this.hidratarFotosVisibles(
      partido.academiaId,
      filas,
      '/api/jugador/fotos',
      { cara: 'jugador', personaId },
    );

    return { partidoId: partido.id, fotos: fotosVisibles };
  }

  /**
   * Sube una foto ligada a un partido (`en_progreso` o `cerrado`):
   * - Verifica permiso (familia del equipo o entrenador asignado al equipo) y reincidencia.
   * - Valida que todos los niños marcados pertenezcan al equipo y tengan `foto_comunidad` vigente.
   * - Elimina siempre metadatos EXIF/GPS/dispositivo en servidor antes de subir a R2 privado.
   */
  async subirFotoDePartido(
    sesion: SesionActiva,
    partidoId: string,
    entrada: {
      buffer: Buffer;
      personasIds: readonly string[];
      jugadorId?: string | null;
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

    // Resolver `jugadorId` según rol: familia enlaza a su hijo; entrenador siempre null.
    let jugadorIdFinal: string | null = null;
    if (rolSubida === 'familia') {
      if (entrada.jugadorId) {
        const coincide = hijosEnEquipo.find((h) => h.jugadorId === entrada.jugadorId);
        if (!coincide) {
          throw new BadRequestException(
            'El jugador indicado no corresponde a uno de tus hijos activos en este equipo',
          );
        }
        jugadorIdFinal = coincide.jugadorId;
      } else if (hijosEnEquipo.length === 1) {
        jugadorIdFinal = hijosEnEquipo[0].jugadorId;
      } else {
        throw new BadRequestException(
          'Tienes más de un hijo en este equipo: indica a cuál hijo enlazar la foto (jugadorId)',
        );
      }
    }

    // Validar niños marcados en la foto (si se marcaron)
    const personasUnicas = [...new Set(entrada.personasIds.map((id) => id.trim()).filter(Boolean))];
    if (personasUnicas.length > 0) {
      const delEquipo = await this.db.db
        .select({ personaId: personas.id, nombre: personas.nombre })
        .from(jugadores)
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .where(
          and(
            eq(jugadores.equipoId, partido.equipoId),
            eq(jugadores.activo, true),
            eq(personas.estado, 'activo'),
            inArray(personas.id, personasUnicas),
          ),
        );

      const mapaEquipo = new Map(delEquipo.map((p) => [p.personaId, p.nombre]));
      const ajenos = personasUnicas.filter((id) => !mapaEquipo.has(id));
      if (ajenos.length > 0) {
        throw new BadRequestException(
          'Solo puedes marcar niños activos que pertenecen al equipo del partido',
        );
      }

      const autorizados = await this.autorizaciones.personasAutorizadas(
        partido.academiaId,
        personasUnicas,
        'foto_comunidad',
      );
      const sinAutorizacion = personasUnicas
        .filter((id) => !autorizados.has(id))
        .map((id) => mapaEquipo.get(id) ?? 'un niño');

      if (sinAutorizacion.length > 0) {
        throw new BadRequestException(
          `No se puede publicar la foto porque no tienen autorización de fotos en Comunidad: ${sinAutorizacion.join(', ')}`,
        );
      }
    }

    // Validar imagen y eliminar metadatos EXIF/GPS/dispositivo en servidor (obligatorio §4.3).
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

        if (personasUnicas.length > 0) {
          await tx
            .insert(fotoPersonas)
            .values(personasUnicas.map((personaId) => ({ fotoId: fila.id, personaId })));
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
    );
    if (!vista) {
      throw new ConflictException(
        'La autorización de uno de los niños cambió durante la subida; intenta de nuevo',
      );
    }
    return vista;
  }

  /** Verifica visibilidad de una foto y entrega sus bytes desde R2 privado (adulto). */
  async obtenerBinarioFotoParaAdulto(
    sesion: SesionActiva,
    fotoId: string,
    acceso: AccesoVerificadorComunidad,
  ): Promise<ObjetoR2> {
    const foto = await this.buscarFotoConPartido(fotoId);
    await this.resolverAccesoAdultoEnPartido(sesion, foto.partido, acceso);

    const visible = await this.esFotoActualmenteVisible(foto.academiaId, foto.id, foto.estado);
    if (!visible) throw new NotFoundException('Foto no disponible');

    const objeto = await this.r2?.obtener(foto.claveR2);
    if (!objeto) throw new NotFoundException('Archivo de foto no encontrado');
    return objeto;
  }

  /** Verifica visibilidad de una foto y entrega sus bytes desde R2 privado (niño `/jugador`). */
  async obtenerBinarioFotoParaJugador(personaId: string, fotoId: string): Promise<ObjetoR2> {
    const foto = await this.buscarFotoConPartido(fotoId);
    const equiposNino = await this.equiposDePersona(personaId);
    if (!equiposNino.has(foto.equipoId)) {
      throw new NotFoundException('Foto no encontrada');
    }

    const visible = await this.esFotoActualmenteVisible(foto.academiaId, foto.id, foto.estado);
    if (!visible) throw new NotFoundException('Foto no disponible');

    const objeto = await this.r2?.obtener(foto.claveR2);
    if (!objeto) throw new NotFoundException('Archivo de foto no encontrado');
    return objeto;
  }

  /**
   * Pone, cambia o quita (`null`) la reacción de un adulto sobre una foto visible.
   * Una reacción por persona, sin conteo visible (Entrega 2 + tabla `reacciones`).
   */
  async reaccionarFotoAdulto(
    sesion: SesionActiva,
    fotoId: string,
    tipo: TipoReaccion | null,
    acceso: AccesoVerificadorComunidad,
  ): Promise<{ miReaccion: TipoReaccion | null }> {
    if (sesion.equipoInvitadoId) {
      throw new ForbiddenException('Los enlaces temporales de invitado son de solo lectura');
    }

    const foto = await this.buscarFotoConPartido(fotoId);
    await this.resolverAccesoAdultoEnPartido(sesion, foto.partido, acceso);

    const visible = await this.esFotoActualmenteVisible(foto.academiaId, foto.id, foto.estado);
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

  /** Pone, cambia o quita (`null`) la reacción de un niño sobre una foto visible de su equipo. */
  async reaccionarFotoJugador(
    personaId: string,
    fotoId: string,
    tipo: TipoReaccion | null,
  ): Promise<{ miReaccion: TipoReaccion | null }> {
    const foto = await this.buscarFotoConPartido(fotoId);
    const equiposNino = await this.equiposDePersona(personaId);
    if (!equiposNino.has(foto.equipoId)) {
      throw new NotFoundException('Foto no encontrada');
    }

    const visible = await this.esFotoActualmenteVisible(foto.academiaId, foto.id, foto.estado);
    if (!visible) throw new NotFoundException('Foto no disponible');

    if (tipo === null) {
      await this.db.db
        .delete(reacciones)
        .where(and(eq(reacciones.fotoId, foto.id), eq(reacciones.personaId, personaId)));
    } else {
      await this.db.db
        .insert(reacciones)
        .values({ fotoId: foto.id, personaId, tipo })
        .onConflictDoUpdate({
          target: [reacciones.fotoId, reacciones.personaId],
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
      .where(eq(fotos.id, fotoId))
      .limit(1);

    if (!fila) throw new NotFoundException('Foto no encontrada');

    return {
      id: fila.id,
      academiaId: fila.academiaId,
      equipoId: fila.equipoId,
      partidoId: fila.partidoId,
      jugadorId: fila.jugadorId,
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
    academiaId: string,
    fotoId: string,
    estado: EstadoFoto,
  ): Promise<boolean> {
    if (estado !== 'visible') return false;
    const marcados = await this.db.db
      .select({ personaId: fotoPersonas.personaId })
      .from(fotoPersonas)
      .where(eq(fotoPersonas.fotoId, fotoId));
    const personaIds = marcados.map((m) => m.personaId);
    const autorizados = await this.autorizaciones.personasAutorizadas(
      academiaId,
      personaIds,
      'foto_comunidad',
    );
    return esFotoVisibleParaAudiencia({ estado, personasIds: personaIds }, autorizados);
  }

  /**
   * Denuncia radicada por un adulto con acceso al equipo del partido.
   * Oculta la foto de inmediato (`en_revision` o `retirada` si es caso grave).
   */
  async denunciarFotoAdulto(
    sesion: SesionActiva,
    fotoId: string,
    entrada: { motivo: MotivoDenunciaFoto; detalle?: string | null },
    acceso: AccesoVerificadorComunidad,
  ): Promise<{ denunciaId: string; fotoEstado: EstadoFoto; esCasoGrave: boolean }> {
    const foto = await this.buscarFotoConPartido(fotoId);
    await this.resolverAccesoAdultoEnPartido(sesion, foto.partido, acceso);

    return this.registrarDenuncia(foto, {
      usuarioId: sesion.usuarioId,
      personaId: null,
      motivo: entrada.motivo,
      detalle: entrada.detalle?.trim() || null,
    });
  }

  /**
   * Denuncia radicada por un niño desde `/api/v1/jugador`.
   * Oculta la foto de inmediato (`en_revision` o `retirada` si es caso grave).
   */
  async denunciarFotoJugador(
    personaId: string,
    fotoId: string,
    entrada: { motivo: MotivoDenunciaFoto; detalle?: string | null },
  ): Promise<{ denunciaId: string; fotoEstado: EstadoFoto; esCasoGrave: boolean }> {
    const foto = await this.buscarFotoConPartido(fotoId);
    const equiposNino = await this.equiposDePersona(personaId);
    if (!equiposNino.has(foto.equipoId)) {
      throw new NotFoundException('Foto no encontrada');
    }

    return this.registrarDenuncia(foto, {
      usuarioId: null,
      personaId,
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
      estado: EstadoFoto;
      partido: PartidoContexto;
    },
    entrada: {
      usuarioId: string | null;
      personaId: string | null;
      motivo: MotivoDenunciaFoto;
      detalle: string | null;
    },
  ): Promise<{ denunciaId: string; fotoEstado: EstadoFoto; esCasoGrave: boolean }> {
    if (foto.estado === 'retirada') {
      throw new ConflictException('Esta foto ya fue retirada');
    }

    const ahora = new Date();
    const esCasoGrave = entrada.motivo === 'caso_grave';
    const evidenciaHasta = esCasoGrave ? calcularEvidenciaHasta(ahora, this.diasEvidencia()) : null;

    const resultado = await this.db.db.transaction(async (tx) => {
      const [denuncia] = await tx
        .insert(denunciasFoto)
        .values({
          academiaId: foto.academiaId,
          fotoId: foto.id,
          usuarioId: entrada.usuarioId,
          personaId: entrada.personaId,
          motivo: entrada.motivo,
          detalle: entrada.detalle ? entrada.detalle.slice(0, 500) : null,
          esCasoGrave,
          estado: 'pendiente',
        })
        .returning({ id: denunciasFoto.id });

      const nuevoEstadoFoto: EstadoFoto = esCasoGrave ? 'retirada' : 'en_revision';
      await tx
        .update(fotos)
        .set({
          estado: nuevoEstadoFoto,
          ...(esCasoGrave ? { retiradaEn: ahora, evidenciaHasta } : {}),
        })
        .where(eq(fotos.id, foto.id));

      if (esCasoGrave) {
        await this.aplicarBloqueoGraveEnTx(tx, {
          usuarioBloqueadoId: foto.subidaPor,
          academiaId: foto.academiaId,
          denunciaId: denuncia.id,
          motivo: `Reporte grave sobre foto ${foto.id}: ${entrada.detalle ?? ETIQUETA_MOTIVO_DENUNCIA[entrada.motivo]}`,
          creadoPor: entrada.usuarioId,
          ahora,
        });
      }

      return { denunciaId: denuncia.id, fotoEstado: nuevoEstadoFoto, esCasoGrave };
    });

    // Notificar a los admins de la academia (y a Yako si es caso grave). Nunca al autor de quién denunció.
    if (this.notificador) {
      const [autor] = await this.db.db
        .select({ nombre: usuarios.nombre })
        .from(usuarios)
        .where(eq(usuarios.id, foto.subidaPor))
        .limit(1);
      const autorNombre = autor?.nombre ?? 'Usuario';
      const motivoTxt = ETIQUETA_MOTIVO_DENUNCIA[entrada.motivo];

      if (esCasoGrave) {
        void this.notificador.avisarEquipoYako(
          `🚨 CASO GRAVE EN COMUNIDAD (denuncia ${resultado.denunciaId})\n` +
            `Academia: ${foto.academiaId} · Equipo: ${foto.partido.equipoNombre} vs ${foto.partido.rival}\n` +
            `Foto ID: ${foto.id} (retirada y conservada como evidencia hasta ${evidenciaHasta?.toISOString().slice(0, 10)})\n` +
            `Autor bloqueado preventivamente: ${autorNombre} (${foto.subidaPor})\n` +
            `Motivo: ${motivoTxt}${entrada.detalle ? ` — ${entrada.detalle}` : ''}\n` +
            `Requiere revisión urgente y reporte a autoridades si corresponde.`,
        );
        void this.notificador.avisarAdmins(
          foto.academiaId,
          `🚨 Se reportó un caso grave en una foto del partido vs ${foto.partido.rival} (${foto.partido.equipoNombre}). ` +
            `La foto fue ocultada como evidencia, la cuenta fue bloqueada preventivamente y el equipo de Yako fue notificado.`,
        );
      } else {
        void this.notificador.avisarAdmins(
          foto.academiaId,
          `🚩 Nueva denuncia de foto en ${foto.partido.equipoNombre} (vs ${foto.partido.rival}).\n` +
            `Subida por: ${autorNombre}\n` +
            `Motivo: ${motivoTxt}${entrada.detalle ? ` — ${entrada.detalle}` : ''}\n` +
            `La foto ya quedó oculta para todos mientras la revisas en el panel.`,
        );
      }
    }

    return resultado;
  }

  /**
   * Bloquea la cuenta del autor por caso grave:
   * - Registra bloqueo activo en `comunidad_bloqueos_graves` (impide nuevas sesiones).
   * - Revoca todas sus sesiones activas de inmediato.
   * - Si tiene ficha en `academia_personal` en esa academia, la pasa a `suspendido`.
   */
  private async aplicarBloqueoGraveEnTx(
    tx: Parameters<Parameters<DbService['db']['transaction']>[0]>[0],
    entrada: {
      usuarioBloqueadoId: string;
      academiaId: string;
      denunciaId: string;
      motivo: string;
      creadoPor: string | null;
      ahora: Date;
    },
  ): Promise<void> {
    await tx.insert(comunidadBloqueosGraves).values({
      usuarioId: entrada.usuarioBloqueadoId,
      academiaId: entrada.academiaId,
      denunciaId: entrada.denunciaId,
      motivo: entrada.motivo.slice(0, 1000),
      creadoPor: entrada.creadoPor,
      creadoEn: entrada.ahora,
    });

    await tx
      .update(sesiones)
      .set({ revocadaEn: entrada.ahora })
      .where(and(eq(sesiones.usuarioId, entrada.usuarioBloqueadoId), isNull(sesiones.revocadaEn)));

    await tx
      .update(academiaPersonal)
      .set({ estado: 'suspendido', actualizadoEn: entrada.ahora })
      .where(
        and(
          eq(academiaPersonal.academiaId, entrada.academiaId),
          eq(academiaPersonal.usuarioId, entrada.usuarioBloqueadoId),
        ),
      );
  }

  /** Lista denuncias de la academia (solo personal con permiso `ninos_editar`). */
  async listarDenunciasAcademia(
    sesion: SesionActiva,
    academiaId: string,
    acceso: AccesoVerificadorComunidad,
    estado?: EstadoDenunciaFoto,
  ): Promise<{ denuncias: DenunciaFotoVista[] }> {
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

    const [usrs, pers, retiradasAutores] = await Promise.all([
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
        .select({
          subidaPor: fotos.subidaPor,
          retiradaEn: fotos.retiradaEn,
          creadoEn: fotos.creadoEn,
        })
        .from(fotos)
        .where(
          and(
            eq(fotos.academiaId, academiaId),
            eq(fotos.estado, 'retirada'),
            inArray(fotos.subidaPor, autoresIds),
          ),
        ),
    ]);

    const usrMap = new Map(usrs.map((u) => [u.id, u.nombre]));
    const perMap = new Map(pers.map((p) => [p.id, p.nombre]));
    const retiradasPorAutor = new Map<string, { retiradaEn: Date | null; creadoEn: Date }[]>();
    for (const r of retiradasAutores) {
      const lista = retiradasPorAutor.get(r.subidaPor) ?? [];
      lista.push({ retiradaEn: r.retiradaEn, creadoEn: r.creadoEn });
      retiradasPorAutor.set(r.subidaPor, lista);
    }

    const ahora = new Date();
    const denuncias: DenunciaFotoVista[] = filas.map((f) => {
      const reinc = evaluarReincidencia(retiradasPorAutor.get(f.subidaPor) ?? [], ahora);
      const denunciadaPorTipo: DenunciaFotoVista['denunciadaPorTipo'] = f.usuarioId
        ? 'usuario'
        : f.personaId
          ? 'jugador'
          : 'anonimizado';
      const denunciadaPorNombre = f.usuarioId
        ? (usrMap.get(f.usuarioId) ?? 'Usuario')
        : f.personaId
          ? (perMap.get(f.personaId) ?? 'Jugador')
          : 'Denunciante anonimizado';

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
        motivo: f.motivo,
        motivoEtiqueta: ETIQUETA_MOTIVO_DENUNCIA[f.motivo],
        detalle: f.detalle,
        esCasoGrave: f.esCasoGrave,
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

  /**
   * Permite únicamente a la academia (permiso `ninos_editar`) ver los bytes de
   * una foto denunciada (aunque esté `en_revision` o `retirada` como evidencia).
   */
  async obtenerBinarioFotoDenuncia(
    sesion: SesionActiva,
    academiaId: string,
    denunciaId: string,
    acceso: AccesoVerificadorComunidad,
  ): Promise<ObjetoR2> {
    if (sesion.cara !== 'academia') {
      throw new ForbiddenException('Entra con la cara de academia para revisar denuncias');
    }
    await acceso.exigirPermiso(sesion.usuarioId, academiaId, 'ninos_editar');

    const [fila] = await this.db.db
      .select({ claveR2: fotos.claveR2 })
      .from(denunciasFoto)
      .innerJoin(fotos, eq(fotos.id, denunciasFoto.fotoId))
      .where(and(eq(denunciasFoto.id, denunciaId), eq(denunciasFoto.academiaId, academiaId)))
      .limit(1);

    if (!fila) throw new NotFoundException('Denuncia no encontrada');

    const objeto = await this.r2?.obtener(fila.claveR2);
    if (!objeto) throw new NotFoundException('Archivo de foto no encontrado');
    return objeto;
  }

  /**
   * Resuelve una denuncia de foto: `restaurar`, `retirar` o `escalar_caso_grave`.
   * - `restaurar`: bloqueado si `esCasoGrave`; devuelve la foto a `visible` si no
   *   quedan otras denuncias pendientes sobre ella.
   * - `retirar`: conserva la foto oculta en R2 hasta `evidenciaHasta`, evalúa
   *   reincidencia y envía aviso al autor sin revelar quién denunció.
   * - `escalar_caso_grave`: bloquea la cuenta del autor, retira la foto como
   *   evidencia y avisa al equipo de Yako.
   */
  async resolverDenunciaAcademia(
    sesion: SesionActiva,
    academiaId: string,
    denunciaId: string,
    entrada: { accion: AccionResolucionDenuncia; nota?: string | null },
    acceso: AccesoVerificadorComunidad,
  ): Promise<{
    denunciaId: string;
    estado: EstadoDenunciaFoto;
    fotoEstado: EstadoFoto;
    esCasoGrave: boolean;
    evidenciaHasta: string | null;
    reincidenciaAutor: {
      retiradasCount: number;
      nivel: 0 | 1 | 2 | 3;
      bloqueadoPermanente: boolean;
      suspendidoHasta: string | null;
    };
  }> {
    if (sesion.cara !== 'academia') {
      throw new ForbiddenException('Entra con la cara de academia para resolver denuncias');
    }
    await acceso.exigirPermiso(sesion.usuarioId, academiaId, 'ninos_editar');

    const ahora = new Date();
    const notaLimpia = entrada.nota?.trim().slice(0, 500) || null;
    const diasEvidencia = this.diasEvidencia();

    const resultado = await this.db.db.transaction(async (tx) => {
      // Bloquear fila para evitar resoluciones concurrentes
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

      if (actual.es_caso_grave && entrada.accion === 'restaurar') {
        throw new ForbiddenException(
          'Un caso grave no puede restaurarse desde la academia; requiere revisión de Yako',
        );
      }

      const [foto] = await tx
        .select({
          id: fotos.id,
          subidaPor: fotos.subidaPor,
          estado: fotos.estado,
          evidenciaHasta: fotos.evidenciaHasta,
        })
        .from(fotos)
        .where(eq(fotos.id, actual.foto_id))
        .limit(1);
      if (!foto) throw new NotFoundException('Foto no encontrada');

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

        const retiradas = await tx
          .select({ retiradaEn: fotos.retiradaEn, creadoEn: fotos.creadoEn })
          .from(fotos)
          .where(
            and(
              eq(fotos.academiaId, academiaId),
              eq(fotos.subidaPor, foto.subidaPor),
              eq(fotos.estado, 'retirada'),
            ),
          );
        const reinc = evaluarReincidencia(retiradas, ahora);

        return {
          denunciaId: actual.id,
          fotoId: foto.id,
          subidaPor: foto.subidaPor,
          motivo: actual.motivo,
          estado: 'restaurada' as EstadoDenunciaFoto,
          fotoEstado: nuevoEstadoFoto,
          esCasoGrave: false,
          evidenciaHasta: null,
          reincidencia: reinc,
        };
      }

      // `retirar` o `escalar_caso_grave`
      const esCasoGrave = actual.es_caso_grave || entrada.accion === 'escalar_caso_grave';
      const evidenciaHasta = foto.evidenciaHasta ?? calcularEvidenciaHasta(ahora, diasEvidencia);

      await tx
        .update(denunciasFoto)
        .set({
          estado: 'retirada',
          esCasoGrave,
          resolucionNota: notaLimpia,
          resueltaPor: sesion.usuarioId,
          resueltaEn: ahora,
        })
        .where(
          and(eq(denunciasFoto.fotoId, actual.foto_id), eq(denunciasFoto.estado, 'pendiente')),
        );

      await tx
        .update(fotos)
        .set({
          estado: 'retirada',
          retiradaEn: ahora,
          evidenciaHasta,
        })
        .where(eq(fotos.id, foto.id));

      if (esCasoGrave) {
        const [yaBloqueado] = await tx
          .select({ id: comunidadBloqueosGraves.id })
          .from(comunidadBloqueosGraves)
          .where(
            and(
              eq(comunidadBloqueosGraves.usuarioId, foto.subidaPor),
              isNull(comunidadBloqueosGraves.levantadoEn),
            ),
          )
          .limit(1);
        if (!yaBloqueado) {
          await this.aplicarBloqueoGraveEnTx(tx, {
            usuarioBloqueadoId: foto.subidaPor,
            academiaId,
            denunciaId: actual.id,
            motivo: `Caso grave escalado por academia sobre foto ${foto.id}${notaLimpia ? `: ${notaLimpia}` : ''}`,
            creadoPor: sesion.usuarioId,
            ahora,
          });
        }
      }

      const retiradas = await tx
        .select({ retiradaEn: fotos.retiradaEn, creadoEn: fotos.creadoEn })
        .from(fotos)
        .where(
          and(
            eq(fotos.academiaId, academiaId),
            eq(fotos.subidaPor, foto.subidaPor),
            eq(fotos.estado, 'retirada'),
          ),
        );
      const reinc = evaluarReincidencia(retiradas, ahora);

      return {
        denunciaId: actual.id,
        fotoId: foto.id,
        subidaPor: foto.subidaPor,
        motivo: actual.motivo,
        estado: 'retirada' as EstadoDenunciaFoto,
        fotoEstado: 'retirada' as EstadoFoto,
        esCasoGrave,
        evidenciaHasta: evidenciaHasta.toISOString(),
        reincidencia: reinc,
      };
    });

    // Notificaciones post-commit
    if (this.notificador) {
      if (resultado.esCasoGrave) {
        void this.notificador.avisarEquipoYako(
          `🚨 CASO GRAVE ESCALADO POR ACADEMIA (denuncia ${resultado.denunciaId})\n` +
            `Academia: ${academiaId} · Foto ID: ${resultado.fotoId}\n` +
            `Usuario bloqueado: ${resultado.subidaPor}\n` +
            `Evidencia retenida hasta: ${resultado.evidenciaHasta?.slice(0, 10) ?? 'N/D'}\n` +
            `${notaLimpia ? `Nota de la academia: ${notaLimpia}` : ''}`,
        );
      } else if (resultado.estado === 'retirada') {
        void this.notificador.avisarUsuarios(
          [resultado.subidaPor],
          textoAvisoRetiroAutor({
            motivo: resultado.motivo,
            notaAcademia: notaLimpia,
            reincidencia: resultado.reincidencia,
          }),
        );
      }
    }

    return {
      denunciaId: resultado.denunciaId,
      estado: resultado.estado,
      fotoEstado: resultado.fotoEstado,
      esCasoGrave: resultado.esCasoGrave,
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

  // ---------------------------------------------------------------------------
  // Helpers de lectura listos para Entrega 1 (Muro) y lista de Partidos
  // ---------------------------------------------------------------------------

  /**
   * Cuenta fotos realmente visibles (estado `visible` y con todos sus niños
   * autorizados con `foto_comunidad`) por partido.
   */
  async contarFotosVisiblesPorPartidos(
    academiaId: string,
    partidoIds: readonly string[],
  ): Promise<Map<string, number>> {
    const conteo = new Map<string, number>();
    if (partidoIds.length === 0) return conteo;

    const porPartido = await this.listarFotosVisiblesPorPartidos(academiaId, partidoIds);
    for (const [pid, lista] of porPartido.entries()) {
      conteo.set(pid, lista.length);
    }
    return conteo;
  }

  /**
   * Agrupa las fotos visibles de un lote de partidos (pensado para que el muro
   * de Entrega 1 hidrate las publicaciones de partido sin N+1).
   */
  async listarFotosVisiblesPorPartidos(
    academiaId: string,
    partidoIds: readonly string[],
    prefijoUrl: '/api/v1/comunidad/fotos' | '/api/jugador/fotos' = '/api/v1/comunidad/fotos',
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

  /**
   * Fotos visibles enlazadas al muro de un jugador (las subidas por sus papás;
   * las del entrenador tienen `jugadorId = null` y viven solo en el partido/equipo).
   */
  async listarFotosVisiblesPorJugador(
    academiaId: string,
    jugadorId: string,
    prefijoUrl: '/api/v1/comunidad/fotos' | '/api/jugador/fotos' = '/api/v1/comunidad/fotos',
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
