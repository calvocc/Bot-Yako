import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { and, asc, desc, eq, exists, gte, inArray, isNotNull, ne, or } from 'drizzle-orm';
import {
  construirClaveFotoMenor,
  extraerClaveR2,
  type ObjetoR2,
  PREFIJO_FOTO_R2,
  R2Service,
  urlFotoParaPanel,
  validarImagenFoto,
} from '../almacenamiento';
import { CobrosService, type CuentaConEstado } from '../cobros/cobros.service';
import { DbService } from '../db/db.service';
import {
  academias,
  acudientesContacto,
  configuracionCobros,
  cuentasCobro,
  equipos,
  jugadores,
  pagosCobro,
  partidos,
  personas,
  usuariosJugadores,
} from '../db/schema';
import { EntrenamientosService } from '../entrenamientos/entrenamientos.service';
import { AmbitoService } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import type { Posicion } from '../jugadores/posicion';
import { hoyLocal } from '../partidos/fechas';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { EncuestasService } from '../retencion/encuestas.service';
import { AccesoService } from './acceso.service';
import type { SesionActiva } from './sesiones.service';

export interface HijoFamiliaResumen {
  personaId: string;
  nombre: string;
  academiaId: string;
  academiaNombre: string;
  fechaNacimiento: string | null;
  fotoUrl: string | null;
  equipos: { id: string; nombre: string }[];
  proximoPartido: { fecha: string; rival: string; equipoNombre: string } | null;
  proximoEntrenamiento: { fecha: string; equipoNombre: string } | null;
  pagos: {
    saldoPendiente: number;
    prontoPagoDisponible: number;
    prontoPagoHasta: string | null;
    vencido: boolean;
  };
}

export interface FichaHijoFamilia {
  personaId: string;
  nombre: string;
  academiaNombre: string;
  fechaNacimiento: string | null;
  fotoUrl: string | null;
  fotoAutorizadaEn: string | null;
  subidaDirectaFoto: boolean;
  temporadasDisponibles: number[];
  equipos: {
    equipoId: string;
    equipoNombre: string;
    jugadorId: string;
    dorsal: number | null;
    posicion: string | null;
    partidos: number;
    minutos: number;
    goles: number;
    asistencias: number;
    promedio: number | null;
    asistencia: { presentes: number; total: number; porcentaje: number | null };
  }[];
  ultimosPartidos: {
    partidoId: string;
    fecha: string;
    rival: string;
    equipoNombre: string;
    marcadorPropio: number;
    marcadorRival: number;
    minutos: number | null;
    nota: number | null;
  }[];
}

export interface PagosHijoFamilia {
  personaId: string;
  nombre: string;
  academiaNombre: string;
  pendientes: CuentaConEstado[];
  ultimosPagos: {
    pagoId: string;
    numero: number | null;
    fecha: string;
    monto: number;
    medio: string;
    concepto: string;
    anio: number;
    mes: number;
  }[];
}

/** Un niño con sus fichas activas, una por equipo. */
export interface NinoConFichas {
  personaId: string;
  nombre: string;
  estado: 'activo' | 'inactivo' | 'archivado';
  academiaId: string;
  academiaNombre: string;
  fechaNacimiento: string | null;
  fotoUrl: string | null;
  fotoAutorizadaEn: Date | null;
  equipos: { id: string; nombre: string }[];
  fichas: {
    personaId: string | null;
    jugadorId: string;
    equipoId: string;
    equipoNombre: string;
    dorsal: number | null;
    posicion: Posicion | null;
  }[];
}

/** Valida que la URL de foto sea HTTPS segura (sin esquemas `javascript:` ni `data:`). */
export function validarFotoUrl(url: string): string | null {
  const limpia = url.trim();

  if (!limpia || limpia.length > 500) return null;

  try {
    const parsed = new URL(limpia);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Consultas del panel para padres (`/api/v1/familia/*`). Un padre/acudiente
 * solo ve a sus hijos vinculados (por `usuarios_jugadores` o por
 * `acudientes_contacto.usuario_id`), nunca la cartera de la academia ni otros niños.
 */
export type ConsultaInvitadasSinCobros = (
  academiaIds: readonly string[],
  hoy: string,
) => Promise<Set<string>>;

@Injectable()
export class FamiliaService {
  private invitadasSinCobros?: ConsultaInvitadasSinCobros;

  constructor(
    private readonly db: DbService,
    private readonly cobros: CobrosService,
    private readonly ambitos: AmbitoService,
    private readonly entrenamientos: EntrenamientosService,
    @Optional() private readonly encuestas?: EncuestasService,
    @Optional() private readonly r2?: R2Service,
    @Optional() private readonly autorizaciones?: AutorizacionesService,
    @Optional() private readonly acceso?: AccesoService,
  ) {}

  registrarConsultaInvitadasSinCobros(fn: ConsultaInvitadasSinCobros): void {
    this.invitadasSinCobros = fn;
  }

  async hijos(usuarioId: string, hoy: string = hoyLocal()): Promise<HijoFamiliaResumen[]> {
    const vinculos = await this.hijosVinculados(usuarioId);

    if (vinculos.length === 0) return [];

    const sinCobros = this.invitadasSinCobros
      ? await this.invitadasSinCobros(
          vinculos.map((h) => h.academiaId),
          hoy,
        )
      : new Set<string>();

    const resultado: HijoFamiliaResumen[] = [];

    for (const hijo of vinculos) {
      const equipoIds = hijo.equipos.map((e) => e.id);
      const nombreEquipo = new Map(hijo.equipos.map((e) => [e.id, e.nombre]));
      const ocultarPagos = sinCobros.has(hijo.academiaId);

      const [proximoPartido, proximoEntreno, pendientes] = await Promise.all([
        equipoIds.length > 0
          ? this.db.db
              .select({
                fecha: partidos.fecha,
                rival: partidos.rival,
                equipoId: partidos.equipoId,
              })
              .from(partidos)
              .where(
                and(
                  inArray(partidos.equipoId, equipoIds),
                  ne(partidos.estado, 'cerrado'),
                  gte(partidos.fecha, hoy),
                ),
              )
              .orderBy(asc(partidos.fecha))
              .limit(1)
              .then((filas) => filas[0] ?? null)
          : Promise.resolve(null),
        this.proximoEntrenamientoDe(hijo.equipos, hoy),
        ocultarPagos
          ? Promise.resolve([])
          : this.cobros.pendientesDe(hijo.academiaId, hijo.personaId, hoy),
      ]);

      const abiertas = pendientes.flatMap((c) =>
        c.estado.pagada ? [] : [{ cuenta: c, estado: c.estado }],
      );
      const saldoPendiente = abiertas.reduce((s, { estado }) => s + estado.saldo, 0);
      const conPronto = abiertas.filter(({ estado }) => estado.enProntoPago);
      const prontoPagoDisponible = conPronto.reduce(
        (s, { cuenta, estado }) => s + Math.max(0, cuenta.valor - estado.pagado - estado.saldo),
        0,
      );
      const prontoPagoHasta =
        conPronto
          .map(({ cuenta }) => cuenta.prontoPagoHasta)
          .filter((f): f is string => Boolean(f))
          .sort()[0] ?? null;

      resultado.push({
        personaId: hijo.personaId,
        nombre: hijo.nombre,
        academiaId: hijo.academiaId,
        academiaNombre: hijo.academiaNombre,
        fechaNacimiento: hijo.fechaNacimiento,
        fotoUrl: urlFotoParaPanel(hijo.personaId, hijo.fotoUrl),
        equipos: hijo.equipos,
        proximoPartido: proximoPartido
          ? {
              fecha: proximoPartido.fecha,
              rival: proximoPartido.rival,
              equipoNombre: nombreEquipo.get(proximoPartido.equipoId) ?? '',
            }
          : null,
        proximoEntrenamiento: proximoEntreno,
        pagos: {
          saldoPendiente,
          prontoPagoDisponible,
          prontoPagoHasta,
          vencido: abiertas.some(({ estado }) => estado.vencida),
        },
      });
    }

    return resultado;
  }

  async fichaHijo(
    usuarioId: string,
    personaId: string,
    temporada: number = temporadaActual(),
  ): Promise<FichaHijoFamilia> {
    const hijo = (await this.hijosVinculados(usuarioId, personaId))[0];

    if (!hijo) throw new NotFoundException('Hijo no encontrado');

    void this.encuestas?.registrarActividadFamilia({
      academiaId: hijo.academiaId,
      usuarioId,
      personaId: hijo.personaId,
      tipo: 'ficha_panel',
    });

    const temporadasDisponibles = await this.ambitos.temporadasConEquipos(
      hijo.fichas.map((f) => f.equipoId),
    );
    const equiposFicha: FichaHijoFamilia['equipos'] = [];
    const ultimosPartidos: FichaHijoFamilia['ultimosPartidos'] = [];

    for (const ficha of hijo.fichas) {
      const [datos, asistencia] = await Promise.all([
        this.ambitos.datosDe(ficha.equipoId, temporada, { tipo: 'temporada' }),
        this.entrenamientos.asistenciaDeJugador(ficha.equipoId, ficha.jugadorId),
      ]);
      const fila = datos.filas.find((f) => f.jugadorId === ficha.jugadorId);
      const presentes = asistencia.filter((a) => a.presente).length;
      const total = asistencia.length;

      equiposFicha.push({
        equipoId: ficha.equipoId,
        equipoNombre: ficha.equipoNombre,
        jugadorId: ficha.jugadorId,
        dorsal: ficha.dorsal,
        posicion: ficha.posicion,
        partidos: fila?.partidos ?? 0,
        minutos: fila?.minutos ?? 0,
        goles: fila?.goles ?? 0,
        asistencias: fila?.asistencias ?? 0,
        promedio: fila?.promedio ?? null,
        asistencia: {
          presentes,
          total,
          porcentaje: total > 0 ? Math.round((presentes / total) * 100) : null,
        },
      });

      const rendimientoPorPartido = new Map(datos.porPartido.map((r) => [r.partidoId, r]));

      for (const partido of datos.partidos) {
        const rend = rendimientoPorPartido.get(partido.id);
        const notaJugador = rend?.notas.find((n) => n.jugadorId === ficha.jugadorId);
        const minutosJugados = rend?.minutos.get(ficha.jugadorId) ?? 0;
        if (!notaJugador && minutosJugados === 0) continue;

        ultimosPartidos.push({
          partidoId: partido.id,
          fecha: partido.fecha,
          rival: partido.rival,
          equipoNombre: ficha.equipoNombre,
          marcadorPropio: partido.marcadorPropioConfirmado ?? partido.marcadorPropio,
          marcadorRival: partido.marcadorRivalConfirmado ?? partido.marcadorRival,
          minutos: minutosJugados,
          nota: notaJugador?.nota ?? null,
        });
      }
    }

    ultimosPartidos.sort((a, b) => b.fecha.localeCompare(a.fecha));

    return {
      personaId: hijo.personaId,
      nombre: hijo.nombre,
      academiaNombre: hijo.academiaNombre,
      fechaNacimiento: hijo.fechaNacimiento,
      fotoUrl: urlFotoParaPanel(hijo.personaId, hijo.fotoUrl),
      fotoAutorizadaEn: hijo.fotoAutorizadaEn ? hijo.fotoAutorizadaEn.toISOString() : null,
      subidaDirectaFoto: this.r2?.activo ?? false,
      temporadasDisponibles,
      equipos: equiposFicha,
      ultimosPartidos: ultimosPartidos.slice(0, 8),
    };
  }

  /**
   * Las academias de estos niños que cobran con Yako, con sus instrucciones de
   * pago. Cuenta también la que apagó los cobros pero ya había generado alguno.
   */
  async cobrosDe(
    ninos: readonly NinoConFichas[],
    hoy: string = hoyLocal(),
  ): Promise<Map<string, string | null>> {
    const ids = [...new Set(ninos.map((n) => n.academiaId))];

    if (ids.length === 0) return new Map();

    const [sinCobros, filas] = await Promise.all([
      this.invitadasSinCobros?.(ids, hoy) ?? new Set<string>(),
      this.db.db
        .select({
          academiaId: academias.id,
          instruccionesPago: configuracionCobros.instruccionesPago,
        })
        .from(academias)
        .leftJoin(configuracionCobros, eq(configuracionCobros.academiaId, academias.id))
        .where(
          and(
            inArray(academias.id, ids),
            or(
              isNotNull(configuracionCobros.cobrosDesde),
              exists(
                this.db.db
                  .select({ id: cuentasCobro.id })
                  .from(cuentasCobro)
                  .where(eq(cuentasCobro.academiaId, academias.id)),
              ),
            ),
          ),
        ),
    ]);

    return new Map(
      filas
        .filter((f) => !sinCobros.has(f.academiaId))
        .map((f) => [f.academiaId, f.instruccionesPago]),
    );
  }

  async pagos(usuarioId: string, hoy: string = hoyLocal()): Promise<PagosHijoFamilia[]> {
    // Incluye inactivos (no archivados) para que los padres vean saldos pendientes
    // e historial de pagos de un hijo recién retirado.
    const vinculos = await this.hijosVinculados(usuarioId, undefined, true);

    if (vinculos.length === 0) return [];

    const sinCobros = this.invitadasSinCobros
      ? await this.invitadasSinCobros(
          vinculos.map((h) => h.academiaId),
          hoy,
        )
      : new Set<string>();

    const resultado: PagosHijoFamilia[] = [];

    for (const hijo of vinculos) {
      if (sinCobros.has(hijo.academiaId)) continue;
      const [pendientes, pagos] = await Promise.all([
        this.cobros.pendientesDe(hijo.academiaId, hijo.personaId, hoy),
        this.db.db
          .select({
            pagoId: pagosCobro.id,
            numero: pagosCobro.numero,
            fecha: pagosCobro.fecha,
            monto: pagosCobro.monto,
            medio: pagosCobro.medio,
            concepto: cuentasCobro.concepto,
            anio: cuentasCobro.anio,
            mes: cuentasCobro.mes,
          })
          .from(pagosCobro)
          .innerJoin(cuentasCobro, eq(cuentasCobro.id, pagosCobro.cuentaId))
          .where(eq(cuentasCobro.personaId, hijo.personaId))
          .orderBy(desc(pagosCobro.fecha), desc(pagosCobro.creadoEn))
          .limit(10),
      ]);

      if (hijo.estado !== 'activo' && pendientes.length === 0 && pagos.length === 0) continue;

      resultado.push({
        personaId: hijo.personaId,
        nombre: hijo.nombre,
        academiaNombre: hijo.academiaNombre,
        pendientes,
        ultimosPagos: pagos,
      });
    }

    const academiasVistas = new Set(
      vinculos.map((h) => h.academiaId).filter((id) => !sinCobros.has(id)),
    );
    for (const academiaId of academiasVistas) {
      void this.encuestas?.registrarActividadFamilia({
        academiaId,
        usuarioId,
        tipo: 'pagos_panel',
      });
    }

    return resultado;
  }

  async actualizarFoto(
    usuarioId: string,
    personaId: string,
    fotoUrl: string | null,
    autorizado: boolean,
  ): Promise<{ personaId: string; fotoUrl: string | null; fotoAutorizadaEn: string | null }> {
    const hijo = (await this.hijosVinculados(usuarioId, personaId))[0];

    if (!hijo) throw new NotFoundException('Hijo no encontrado');

    void this.encuestas?.registrarActividadFamilia({
      academiaId: hijo.academiaId,
      usuarioId,
      personaId: hijo.personaId,
      tipo: 'ficha_panel',
    });

    const claveAnterior = extraerClaveR2(hijo.fotoUrl);

    if (fotoUrl === null) {
      await this.db.db
        .update(personas)
        .set({ fotoUrl: null, fotoAutorizadaEn: null })
        .where(eq(personas.id, personaId));

      if (claveAnterior) await this.r2?.eliminar(claveAnterior);
      await this.autorizaciones?.actualizarParaUsuario({
        usuarioId,
        personaId,
        autorizado: false,
        canal: 'panel',
        tipo: 'foto_menor',
      });

      return { personaId, fotoUrl: null, fotoAutorizadaEn: null };
    }

    if (!autorizado) {
      throw new BadRequestException(
        'Se requiere autorización expresa del acudiente para guardar la foto del menor',
      );
    }

    const valida = validarFotoUrl(fotoUrl);
    if (!valida)
      throw new BadRequestException('La URL de la foto debe ser una dirección HTTPS válida');

    const ahora = new Date();
    await this.db.db
      .update(personas)
      .set({ fotoUrl: valida, fotoAutorizadaEn: ahora })
      .where(eq(personas.id, personaId));

    await this.autorizaciones?.actualizarParaUsuario({
      usuarioId,
      personaId,
      autorizado: true,
      canal: 'panel',
      tipo: 'foto_menor',
    });

    if (claveAnterior) await this.r2?.eliminar(claveAnterior);

    return { personaId, fotoUrl: valida, fotoAutorizadaEn: ahora.toISOString() };
  }

  /**
   * Sube una imagen binaria (JPG, PNG o WebP) a Cloudflare R2 en un bucket
   * privado, registra autorización Ley 1581 (`foto_menor`) y elimina el objeto
   * anterior en R2 si existía.
   */
  async subirFotoArchivo(
    usuarioId: string,
    personaId: string,
    contenido: Buffer,
    autorizado: boolean,
  ): Promise<{ personaId: string; fotoUrl: string; fotoAutorizadaEn: string }> {
    if (!this.r2?.activo) {
      throw new ServiceUnavailableException(
        'El almacenamiento de fotos no está configurado en este servidor',
      );
    }

    if (!autorizado) {
      throw new BadRequestException(
        'Se requiere autorización expresa del acudiente para guardar la foto del menor',
      );
    }

    const hijo = (await this.hijosVinculados(usuarioId, personaId))[0];
    if (!hijo) throw new NotFoundException('Hijo no encontrado');

    const validacion = validarImagenFoto(contenido);
    if (!validacion.ok) {
      throw new BadRequestException(validacion.motivo);
    }

    const claveNueva = construirClaveFotoMenor(
      hijo.academiaId,
      personaId,
      validacion.formato.extension,
    );
    const valorGuardado = `${PREFIJO_FOTO_R2}${claveNueva}`;
    const claveAnterior = extraerClaveR2(hijo.fotoUrl);

    await this.r2.subir(claveNueva, contenido, validacion.formato.mime);

    const ahora = new Date();
    try {
      await this.db.db
        .update(personas)
        .set({ fotoUrl: valorGuardado, fotoAutorizadaEn: ahora })
        .where(eq(personas.id, personaId));

      await this.autorizaciones?.actualizarParaUsuario({
        usuarioId,
        personaId,
        autorizado: true,
        canal: 'panel',
        tipo: 'foto_menor',
      });
    } catch (error) {
      await this.r2.eliminar(claveNueva);
      throw error;
    }

    if (claveAnterior && claveAnterior !== claveNueva) {
      await this.r2.eliminar(claveAnterior);
    }

    void this.encuestas?.registrarActividadFamilia({
      academiaId: hijo.academiaId,
      usuarioId,
      personaId: hijo.personaId,
      tipo: 'ficha_panel',
    });

    const fotoUrlPublica = urlFotoParaPanel(personaId, valorGuardado);
    if (!fotoUrlPublica) {
      throw new ServiceUnavailableException('No se pudo generar la ruta de la foto');
    }

    return {
      personaId,
      fotoUrl: fotoUrlPublica,
      fotoAutorizadaEn: ahora.toISOString(),
    };
  }

  /**
   * Devuelve los bytes de una foto almacenada en R2 únicamente si la sesión
   * tiene permiso sobre el menor (acudiente vinculado, invitado de su equipo o
   * miembro autorizado de la academia con visibilidad sobre alguno de sus equipos).
   */
  async obtenerFotoAutorizada(sesion: SesionActiva, personaId: string): Promise<ObjetoR2> {
    const [persona] = await this.db.db
      .select({
        id: personas.id,
        academiaId: personas.academiaId,
        estado: personas.estado,
        fotoUrl: personas.fotoUrl,
      })
      .from(personas)
      .where(eq(personas.id, personaId))
      .limit(1);

    if (!persona || persona.estado === 'archivado')
      throw new NotFoundException('Foto no encontrada');

    let permitido = false;

    if (sesion.equipoInvitadoId && !sesion.seccionesInvitado?.includes('plantilla')) {
      permitido = false;
    } else if (sesion.equipoInvitadoId) {
      const [ficha] = await this.db.db
        .select({ id: jugadores.id })
        .from(jugadores)
        .where(
          and(
            eq(jugadores.personaId, personaId),
            eq(jugadores.equipoId, sesion.equipoInvitadoId),
            eq(jugadores.activo, true),
          ),
        )
        .limit(1);
      permitido = Boolean(ficha);
    } else if (sesion.cara === 'familia') {
      const hijos = await this.hijosVinculados(sesion.usuarioId, personaId, true);
      permitido = hijos.length > 0;
    } else if (sesion.cara === 'academia' && persona.academiaId && this.acceso) {
      try {
        const acc = await this.acceso.exigirAcademia(
          sesion.usuarioId,
          persona.academiaId,
          'viewer',
        );
        if (acc.todosLosEquipos) {
          permitido = true;
        } else if (acc.equipoIds.length > 0) {
          const [ficha] = await this.db.db
            .select({ id: jugadores.id })
            .from(jugadores)
            .where(
              and(
                eq(jugadores.personaId, personaId),
                inArray(jugadores.equipoId, acc.equipoIds),
                eq(jugadores.activo, true),
              ),
            )
            .limit(1);
          permitido = Boolean(ficha);
        }
      } catch {
        permitido = false;
      }
    }

    if (!permitido) {
      throw new ForbiddenException('No tienes acceso a esta foto');
    }

    return this.leerFoto(persona.fotoUrl);
  }

  /** Los bytes de una foto guardada en R2. Quien llama ya validó el permiso. */
  async leerFoto(fotoUrl: string | null): Promise<ObjetoR2> {
    const clave = extraerClaveR2(fotoUrl);
    if (!clave || !this.r2?.activo) {
      throw new NotFoundException('Foto no encontrada');
    }

    const objeto = await this.r2.obtener(clave);
    if (!objeto) throw new NotFoundException('Foto no encontrada');

    return objeto;
  }

  private async proximoEntrenamientoDe(
    equiposHijo: readonly { id: string; nombre: string }[],
    hoy: string,
  ): Promise<{ fecha: string; equipoNombre: string } | null> {
    let mejor: { fecha: string; equipoNombre: string } | null = null;

    for (const eqHijo of equiposHijo) {
      const fecha = await this.entrenamientos.proximaFechaRecurrente(eqHijo.id, hoy);
      if (fecha && (!mejor || fecha < mejor.fecha)) {
        mejor = { fecha, equipoNombre: eqHijo.nombre };
      }
    }

    return mejor;
  }

  /**
   * Los equipos activos y las fichas de jugador de un hijo vinculado, para
   * los partidos del portal; 404 si no es hijo de este usuario.
   */
  async equiposDeHijo(
    usuarioId: string,
    personaId: string,
  ): Promise<{ academiaId: string; equipoIds: string[]; jugadorIds: Set<string> }> {
    const hijo = (await this.hijosVinculados(usuarioId, personaId))[0];

    if (!hijo) throw new NotFoundException('Hijo no encontrado');

    return {
      academiaId: hijo.academiaId,
      equipoIds: hijo.equipos.map((e) => e.id),
      jugadorIds: new Set(hijo.fichas.map((f) => f.jugadorId)),
    };
  }

  private async hijosVinculados(
    usuarioId: string,
    personaFiltro?: string,
    incluirInactivos = false,
  ) {
    const [porFicha, porAcudiente] = await Promise.all([
      this.db.db
        .selectDistinct({ personaId: jugadores.personaId })
        .from(usuariosJugadores)
        .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
        .where(eq(usuariosJugadores.usuarioId, usuarioId)),
      this.db.db
        .selectDistinct({ personaId: acudientesContacto.personaId })
        .from(acudientesContacto)
        .where(eq(acudientesContacto.usuarioId, usuarioId)),
    ]);

    const ids = [
      ...new Set([
        ...porFicha.map((f) => f.personaId).filter((id): id is string => Boolean(id)),
        ...porAcudiente.map((f) => f.personaId),
      ]),
    ].filter((id) => !personaFiltro || id === personaFiltro);

    return this.cargarNinos(ids, incluirInactivos);
  }

  /** Los hijos activos de un acudiente, con sus equipos y fichas. */
  ninosDe(usuarioId: string): Promise<NinoConFichas[]> {
    return this.hijosVinculados(usuarioId);
  }

  /** El niño con sus equipos, para su propia vista; `null` si ya no está activo. */
  async ninoActivo(personaId: string): Promise<NinoConFichas | null> {
    return (await this.cargarNinos([personaId], false))[0] ?? null;
  }

  private async cargarNinos(
    ids: readonly string[],
    incluirInactivos: boolean,
  ): Promise<NinoConFichas[]> {
    if (ids.length === 0) return [];

    const filasPersonas = await this.db.db
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        estado: personas.estado,
        academiaId: personas.academiaId,
        academiaNombre: academias.nombre,
        fechaNacimiento: personas.fechaNacimiento,
        fotoUrl: personas.fotoUrl,
        fotoAutorizadaEn: personas.fotoAutorizadaEn,
      })
      .from(personas)
      .innerJoin(academias, eq(academias.id, personas.academiaId))
      .where(
        and(
          inArray(personas.id, [...ids]),
          incluirInactivos
            ? inArray(personas.estado, ['activo', 'inactivo'])
            : eq(personas.estado, 'activo'),
        ),
      )
      .orderBy(asc(personas.nombre));

    if (filasPersonas.length === 0) return [];

    const activasIds = filasPersonas.map((p) => p.personaId);
    const fichas = await this.db.db
      .select({
        personaId: jugadores.personaId,
        jugadorId: jugadores.id,
        equipoId: equipos.id,
        equipoNombre: equipos.nombre,
        dorsal: jugadores.dorsal,
        posicion: jugadores.posicion,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(inArray(jugadores.personaId, activasIds), eq(jugadores.activo, true)))
      .orderBy(asc(equipos.nombre));

    const fichasPorPersona = new Map<string, typeof fichas>();
    for (const f of fichas) {
      if (!f.personaId) continue;
      const lista = fichasPorPersona.get(f.personaId) ?? [];
      lista.push(f);
      fichasPorPersona.set(f.personaId, lista);
    }

    return filasPersonas.flatMap((p) => {
      if (!p.academiaId) return [];
      const susFichas = fichasPorPersona.get(p.personaId) ?? [];
      const equiposUnicos = [
        ...new Map(
          susFichas.map((f) => [f.equipoId, { id: f.equipoId, nombre: f.equipoNombre }]),
        ).values(),
      ];
      return [{ ...p, academiaId: p.academiaId, equipos: equiposUnicos, fichas: susFichas }];
    });
  }
}
