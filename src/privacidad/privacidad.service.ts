import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { extraerClaveR2, R2Service, urlFotoParaPanel } from '../almacenamiento';
import { borrarDatosRachaPersona } from '../familias/racha-datos';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import { TypedConfigService } from '../config/config.service';
import { botonComando } from '../conversacion/comandos';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService } from '../db/db.service';
import {
  academias,
  accesosJugador,
  acudientesContacto,
  avisos,
  autorizacionesAcudiente,
  cuentasCobro,
  denunciasFoto,
  encuestasSalida,
  entrenamientoPresentes,
  entrenamientos,
  equipos,
  familiaresInvitados,
  fotoPersonas,
  fotos,
  identidadesUsuario,
  insigniasLogros,
  insigniasNiveles,
  jugadores,
  partidos,
  personas,
  publicaciones,
  reacciones,
  respuestasFamilia,
  solicitudesPrivacidad,
  terminosAceptados,
  usuarios,
  usuariosJugadores,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { AutorizacionesService, TIPOS_AUTORIZACION } from '../retencion/autorizaciones.service';
import { COMANDO_AUTORIZAR_1581, compactarUuid } from '../retencion/encuestas.service';
import {
  ETIQUETA_ESTADO_SOLICITUD,
  generarRadicadoPrivacidad,
  PLAZO_LEGAL_DIAS_HABILES,
  puedeResolverSolicitud,
  sumarDiasHabiles,
  VERSION_POLITICA_PRIVACIDAD,
  VERSION_TERMINOS_USO,
  type EstadoSolicitudPrivacidad,
  type TipoSolicitudPrivacidad,
} from './reglas-privacidad';

export interface SolicitudPrivacidadVista {
  id: string;
  radicado: string;
  academiaId: string;
  academiaNombre: string;
  usuarioId: string;
  usuarioNombre: string;
  personaId: string | null;
  personaNombre: string | null;
  tipo: TipoSolicitudPrivacidad;
  motivo: string;
  estado: EstadoSolicitudPrivacidad;
  plazoLegalEn: string;
  respuesta: string | null;
  anonimizado: boolean;
  resueltoPorNombre: string | null;
  resueltoEn: string | null;
  creadoEn: string;
}

export interface ResumenSolicitudesAcademia {
  resumen: {
    pendientes: number;
    enRevision: number;
    atendidas: number;
    rechazadas: number;
  };
  solicitudes: SolicitudPrivacidadVista[];
}

export interface ExportacionDatosFamilia {
  generadoEn: string;
  normativa: string;
  versionPolitica: string;
  versionTerminos: string;
  titular: {
    id: string;
    nombre: string;
    creadoEn: string;
    canales: { canal: string; creadoEn: string }[];
    reaccionesMuro: { tipo: string; creadoEn: string }[];
  };
  hijos: {
    personaId: string;
    nombre: string;
    academiaNombre: string;
    fechaNacimiento: string | null;
    estado: string;
    fotoUrl: string | null;
    fotoAutorizadaEn: string | null;
    equipos: {
      nombre: string;
      dorsal: number | null;
      posicion: string | null;
      activo: boolean;
    }[];
    contactosRegistrados: {
      nombre: string;
      parentesco: string | null;
      celular: string | null;
    }[];
    autorizaciones: {
      tipo: string;
      otorgada: boolean;
      canal: string;
      versionTexto: string;
      otorgadaEn: string;
      revocadaEn: string | null;
      /** El acudiente que la firmó en papel, si la registró la academia. */
      firmadaPor: string | null;
    }[];
    /** Lo que el muro del equipo publicó de él y sus reacciones. */
    muro: {
      publicaciones: { tipo: string; fecha: string; rival: string | null; oculta: boolean }[];
      reacciones: { tipo: string; creadoEn: string }[];
    };
    /** Aparatos con los que el niño entró a su propia vista. */
    accesosJugador: {
      dispositivo: string | null;
      conectadoEn: string;
      ultimoUsoEn: string | null;
      revocadoEn: string | null;
    }[];
    /** Los familiares a los que su familia dejó seguirlo. */
    familiaresInvitados: {
      nombre: string;
      parentesco: string;
      invitadoEn: string;
      ultimaEntradaEn: string | null;
      retiradoEn: string | null;
      motivoAcademia: string | null;
    }[];
    asistencias: {
      sesionesRegistradas: number;
      ultimaFecha: string | null;
    };
    cuentasCobro: {
      concepto: string;
      anio: number;
      mes: number;
      valor: number;
      pagado: number;
      estado: string;
      venceEn: string;
    }[];
    respuestasEncuestas: {
      valorCodigo: string;
      textoLibre: string | null;
      canalRespuesta: string;
      respondidaEn: string;
    }[];
    fotosComunidad: {
      fotoId: string;
      partidoId: string;
      estado: string;
      creadoEn: string;
    }[];
    denunciasFoto: {
      motivo: string;
      estado: string;
      creadoEn: string;
    }[];
  }[];
  fotosComunidadSubidas: {
    fotoId: string;
    partidoId: string;
    estado: string;
    creadoEn: string;
  }[];
  denunciasFotoRealizadas: {
    motivo: string;
    estado: string;
    creadoEn: string;
  }[];
  solicitudesPrivacidad: SolicitudPrivacidadVista[];
}

const vistaReaccion = (r: { tipo: string; creadoEn: Date }) => ({
  tipo: r.tipo,
  creadoEn: r.creadoEn.toISOString(),
});

@Injectable()
export class PrivacidadService {
  constructor(
    private readonly db: DbService,
    private readonly autorizaciones: AutorizacionesService,
    @Optional() private readonly notificador?: NotificadorService,
    @Optional() private readonly config?: TypedConfigService,
    @Optional() private readonly r2?: R2Service,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  /**
   * Derecho de acceso (Ley 1581 de 2012, art. 8): arma una exportación completa y
   * legible con todos los datos personales que Yako guarda del acudiente y sus hijos.
   */
  async exportarDatosFamilia(usuarioId: string): Promise<ExportacionDatosFamilia> {
    const [usuarioRow] = await this.db.db
      .select({ id: usuarios.id, nombre: usuarios.nombre, creadoEn: usuarios.creadoEn })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .limit(1);

    if (!usuarioRow) throw new NotFoundException('Usuario no encontrado');

    const [canales, hijosBase, solicitudes, misReacciones, fotosSubidasUsuario, denunciasUsuario] =
      await Promise.all([
        this.db.db
          .select({ canal: identidadesUsuario.canal, creadoEn: identidadesUsuario.creadoEn })
          .from(identidadesUsuario)
          .where(eq(identidadesUsuario.usuarioId, usuarioId)),
        this.autorizaciones.hijosDelUsuario(usuarioId),
        this.listarSolicitudesUsuario(usuarioId),
        this.db.db
          .select({ tipo: reacciones.tipo, creadoEn: reacciones.creadoEn })
          .from(reacciones)
          .where(eq(reacciones.usuarioId, usuarioId))
          .orderBy(desc(reacciones.creadoEn)),
        this.db.db
          .select({
            id: fotos.id,
            partidoId: fotos.partidoId,
            estado: fotos.estado,
            creadoEn: fotos.creadoEn,
          })
          .from(fotos)
          .where(eq(fotos.subidaPor, usuarioId))
          .orderBy(desc(fotos.creadoEn)),
        this.db.db
          .select({
            motivo: denunciasFoto.motivo,
            estado: denunciasFoto.estado,
            creadoEn: denunciasFoto.creadoEn,
          })
          .from(denunciasFoto)
          .where(eq(denunciasFoto.usuarioId, usuarioId))
          .orderBy(desc(denunciasFoto.creadoEn)),
      ]);

    const personaIds = hijosBase.map((h) => h.personaId);
    const [
      personasRows,
      jugadoresRows,
      contactosRows,
      autorizacionesRows,
      cuentasRows,
      respuestasRows,
      accesosRows,
      familiaresRows,
      publicacionesRows,
      reaccionesRows,
      fotosHijosRows,
      denunciasHijosRows,
    ] =
      personaIds.length > 0
        ? await Promise.all([
            this.db.db
              .select({
                id: personas.id,
                nombre: personas.nombre,
                fechaNacimiento: personas.fechaNacimiento,
                estado: personas.estado,
                fotoUrl: personas.fotoUrl,
                fotoAutorizadaEn: personas.fotoAutorizadaEn,
              })
              .from(personas)
              .where(inArray(personas.id, personaIds)),
            this.db.db
              .select({
                jugadorId: jugadores.id,
                personaId: jugadores.personaId,
                equipoNombre: equipos.nombre,
                dorsal: jugadores.dorsal,
                posicion: jugadores.posicion,
                activo: jugadores.activo,
              })
              .from(jugadores)
              .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
              .where(inArray(jugadores.personaId, personaIds)),
            this.db.db
              .select({
                personaId: acudientesContacto.personaId,
                usuarioId: acudientesContacto.usuarioId,
                nombre: acudientesContacto.nombre,
                parentesco: acudientesContacto.parentesco,
                celular: acudientesContacto.celular,
              })
              .from(acudientesContacto)
              .where(inArray(acudientesContacto.personaId, personaIds)),
            this.db.db
              .select({
                personaId: autorizacionesAcudiente.personaId,
                tipo: autorizacionesAcudiente.tipo,
                otorgada: autorizacionesAcudiente.otorgada,
                canal: autorizacionesAcudiente.canal,
                versionTexto: autorizacionesAcudiente.versionTexto,
                otorgadaEn: autorizacionesAcudiente.otorgadaEn,
                revocadaEn: autorizacionesAcudiente.revocadaEn,
                firmadaPor: autorizacionesAcudiente.firmadaPor,
              })
              .from(autorizacionesAcudiente)
              .where(inArray(autorizacionesAcudiente.personaId, personaIds))
              .orderBy(desc(autorizacionesAcudiente.otorgadaEn)),
            this.db.db
              .select({
                personaId: cuentasCobro.personaId,
                concepto: cuentasCobro.concepto,
                anio: cuentasCobro.anio,
                mes: cuentasCobro.mes,
                valor: cuentasCobro.valor,
                pagado: cuentasCobro.pagado,
                estado: cuentasCobro.estado,
                venceEn: cuentasCobro.venceEn,
              })
              .from(cuentasCobro)
              .where(inArray(cuentasCobro.personaId, personaIds))
              .orderBy(desc(cuentasCobro.anio), desc(cuentasCobro.mes)),
            this.db.db
              .select({
                personaId: respuestasFamilia.personaId,
                valorCodigo: respuestasFamilia.valorCodigo,
                textoLibre: respuestasFamilia.textoLibre,
                canalRespuesta: respuestasFamilia.canalRespuesta,
                respondidaEn: respuestasFamilia.respondidaEn,
              })
              .from(respuestasFamilia)
              .where(inArray(respuestasFamilia.personaId, personaIds))
              .orderBy(desc(respuestasFamilia.respondidaEn)),
            this.db.db
              .select({
                personaId: accesosJugador.personaId,
                dispositivo: accesosJugador.dispositivo,
                canjeadoEn: accesosJugador.canjeadoEn,
                ultimoUsoEn: accesosJugador.ultimoUsoEn,
                revocadoEn: accesosJugador.revocadoEn,
              })
              .from(accesosJugador)
              .where(inArray(accesosJugador.personaId, personaIds))
              .orderBy(desc(accesosJugador.creadoEn)),
            this.db.db
              .select({
                personaId: familiaresInvitados.personaId,
                nombre: familiaresInvitados.nombre,
                parentesco: familiaresInvitados.parentesco,
                creadoEn: familiaresInvitados.creadoEn,
                ultimoUsoEn: familiaresInvitados.ultimoUsoEn,
                revocadoEn: familiaresInvitados.revocadoEn,
                motivoAcademia: familiaresInvitados.motivoAcademia,
              })
              .from(familiaresInvitados)
              .where(inArray(familiaresInvitados.personaId, personaIds))
              .orderBy(desc(familiaresInvitados.creadoEn)),
            this.db.db
              .select({
                personaId: jugadores.personaId,
                tipo: publicaciones.tipo,
                fecha: publicaciones.fecha,
                rival: partidos.rival,
                ocultaEn: publicaciones.ocultaEn,
              })
              .from(publicaciones)
              .innerJoin(jugadores, eq(jugadores.id, publicaciones.jugadorId))
              .leftJoin(partidos, eq(partidos.id, publicaciones.partidoId))
              .where(inArray(jugadores.personaId, personaIds))
              .orderBy(desc(publicaciones.fecha)),
            this.db.db
              .select({
                personaId: reacciones.personaId,
                tipo: reacciones.tipo,
                creadoEn: reacciones.creadoEn,
              })
              .from(reacciones)
              .where(inArray(reacciones.personaId, personaIds))
              .orderBy(desc(reacciones.creadoEn)),
            this.db.db
              .select({
                personaId: fotoPersonas.personaId,
                fotoId: fotos.id,
                partidoId: fotos.partidoId,
                estado: fotos.estado,
                creadoEn: fotos.creadoEn,
              })
              .from(fotoPersonas)
              .innerJoin(fotos, eq(fotos.id, fotoPersonas.fotoId))
              .where(inArray(fotoPersonas.personaId, personaIds))
              .orderBy(desc(fotos.creadoEn)),
            this.db.db
              .select({
                personaId: denunciasFoto.personaId,
                motivo: denunciasFoto.motivo,
                estado: denunciasFoto.estado,
                creadoEn: denunciasFoto.creadoEn,
              })
              .from(denunciasFoto)
              .where(inArray(denunciasFoto.personaId, personaIds))
              .orderBy(desc(denunciasFoto.creadoEn)),
          ])
        : [[], [], [], [], [], [], [], [], [], [], [], []];

    const jugadorIds = jugadoresRows.map((j) => j.jugadorId);
    const presentesRows =
      jugadorIds.length > 0
        ? await this.db.db
            .select({
              jugadorId: entrenamientoPresentes.jugadorId,
              fecha: entrenamientos.fecha,
            })
            .from(entrenamientoPresentes)
            .innerJoin(
              entrenamientos,
              eq(entrenamientos.id, entrenamientoPresentes.entrenamientoId),
            )
            .where(inArray(entrenamientoPresentes.jugadorId, jugadorIds))
        : [];

    const personaPorId = new Map(personasRows.map((p) => [p.id, p]));
    const jugadorAPersona = new Map(
      jugadoresRows
        .filter((j): j is typeof j & { personaId: string } => j.personaId !== null)
        .map((j) => [j.jugadorId, j.personaId]),
    );

    const asistenciaPorPersona = new Map<string, { count: number; ultima: string | null }>();
    for (const p of presentesRows) {
      const pid = jugadorAPersona.get(p.jugadorId);
      if (!pid) continue;
      const actual = asistenciaPorPersona.get(pid) ?? { count: 0, ultima: null };
      actual.count += 1;
      if (!actual.ultima || p.fecha > actual.ultima) actual.ultima = p.fecha;
      asistenciaPorPersona.set(pid, actual);
    }

    return {
      generadoEn: new Date().toISOString(),
      normativa: 'Ley 1581 de 2012 y Decreto 1377 de 2013 (Colombia)',
      versionPolitica: VERSION_POLITICA_PRIVACIDAD,
      versionTerminos: VERSION_TERMINOS_USO,
      titular: {
        id: usuarioRow.id,
        nombre: usuarioRow.nombre,
        creadoEn: usuarioRow.creadoEn.toISOString(),
        canales: canales.map((c) => ({
          canal: c.canal,
          creadoEn: c.creadoEn.toISOString(),
        })),
        reaccionesMuro: misReacciones.map(vistaReaccion),
      },
      hijos: hijosBase.map((h) => {
        const persona = personaPorId.get(h.personaId);
        const asis = asistenciaPorPersona.get(h.personaId);
        return {
          personaId: h.personaId,
          nombre: persona?.nombre ?? h.nombre,
          academiaNombre: h.academiaNombre,
          fechaNacimiento: persona?.fechaNacimiento ?? null,
          estado: persona?.estado ?? 'activo',
          fotoUrl: urlFotoParaPanel(h.personaId, persona?.fotoUrl),
          fotoAutorizadaEn: persona?.fotoAutorizadaEn
            ? persona.fotoAutorizadaEn.toISOString()
            : null,
          equipos: jugadoresRows
            .filter((j) => j.personaId === h.personaId)
            .map((j) => ({
              nombre: j.equipoNombre,
              dorsal: j.dorsal,
              posicion: j.posicion,
              activo: j.activo,
            })),
          contactosRegistrados: contactosRows
            .filter((c) => c.personaId === h.personaId)
            .map((c) => ({
              nombre: c.nombre,
              parentesco: c.parentesco,
              // Nunca exponemos el teléfono de otro acudiente distinto al solicitante.
              celular: c.usuarioId === usuarioId ? c.celular : null,
            })),
          autorizaciones: autorizacionesRows
            .filter((a) => a.personaId === h.personaId)
            .map((a) => ({
              tipo: a.tipo,
              otorgada: a.otorgada,
              canal: a.canal,
              versionTexto: a.versionTexto,
              otorgadaEn: a.otorgadaEn.toISOString(),
              revocadaEn: a.revocadaEn ? a.revocadaEn.toISOString() : null,
              firmadaPor: a.firmadaPor,
            })),
          muro: {
            publicaciones: publicacionesRows
              .filter((p) => p.personaId === h.personaId)
              .map((p) => ({
                tipo: p.tipo,
                fecha: p.fecha,
                rival: p.rival,
                oculta: p.ocultaEn !== null,
              })),
            reacciones: reaccionesRows
              .filter((r) => r.personaId === h.personaId)
              .map(vistaReaccion),
          },
          accesosJugador: accesosRows.flatMap((a) =>
            a.personaId === h.personaId && a.canjeadoEn
              ? [
                  {
                    dispositivo: a.dispositivo,
                    conectadoEn: a.canjeadoEn.toISOString(),
                    ultimoUsoEn: a.ultimoUsoEn?.toISOString() ?? null,
                    revocadoEn: a.revocadoEn?.toISOString() ?? null,
                  },
                ]
              : [],
          ),
          familiaresInvitados: familiaresRows
            .filter((f) => f.personaId === h.personaId)
            .map((f) => ({
              nombre: f.nombre,
              parentesco: f.parentesco,
              invitadoEn: f.creadoEn.toISOString(),
              ultimaEntradaEn: f.ultimoUsoEn?.toISOString() ?? null,
              retiradoEn: f.revocadoEn?.toISOString() ?? null,
              motivoAcademia: f.motivoAcademia,
            })),
          asistencias: {
            sesionesRegistradas: asis?.count ?? 0,
            ultimaFecha: asis?.ultima ?? null,
          },
          cuentasCobro: cuentasRows
            .filter((c) => c.personaId === h.personaId)
            .map((c) => ({
              concepto: c.concepto,
              anio: c.anio,
              mes: c.mes,
              valor: c.valor,
              pagado: c.pagado,
              estado: c.estado,
              venceEn: c.venceEn,
            })),
          respuestasEncuestas: respuestasRows
            .filter((r) => r.personaId === h.personaId)
            .map((r) => ({
              valorCodigo: r.valorCodigo,
              textoLibre: r.textoLibre,
              canalRespuesta: r.canalRespuesta,
              respondidaEn: r.respondidaEn.toISOString(),
            })),
          fotosComunidad: fotosHijosRows
            .filter((f) => f.personaId === h.personaId)
            .map((f) => ({
              fotoId: f.fotoId,
              partidoId: f.partidoId,
              estado: f.estado,
              creadoEn: f.creadoEn.toISOString(),
            })),
          denunciasFoto: denunciasHijosRows
            .filter((d) => d.personaId === h.personaId)
            .map((d) => ({
              motivo: d.motivo,
              estado: d.estado,
              creadoEn: d.creadoEn.toISOString(),
            })),
        };
      }),
      fotosComunidadSubidas: fotosSubidasUsuario.map((f) => ({
        fotoId: f.id,
        partidoId: f.partidoId,
        estado: f.estado,
        creadoEn: f.creadoEn.toISOString(),
      })),
      denunciasFotoRealizadas: denunciasUsuario.map((d) => ({
        motivo: d.motivo,
        estado: d.estado,
        creadoEn: d.creadoEn.toISOString(),
      })),
      solicitudesPrivacidad: solicitudes,
    };
  }

  /** De esas academias, las que ya aceptaron los términos vigentes. */
  async conTerminos(academiaIds: readonly string[]): Promise<Set<string>> {
    if (academiaIds.length === 0) return new Set();
    const filas = await this.db.db
      .select({ academiaId: terminosAceptados.academiaId })
      .from(terminosAceptados)
      .where(
        and(
          inArray(terminosAceptados.academiaId, [...academiaIds]),
          eq(terminosAceptados.version, VERSION_TERMINOS_USO),
        ),
      );

    return new Set(filas.map((f) => f.academiaId));
  }

  async aceptoTerminos(academiaId: string): Promise<boolean> {
    return (await this.conTerminos([academiaId])).has(academiaId);
  }

  /** Vale la primera vez: aceptar de nuevo no cambia quién ni cuándo. */
  async aceptarTerminos(academiaId: string, usuarioId: string, version: string): Promise<void> {
    if (version !== VERSION_TERMINOS_USO) {
      throw new ConflictException('Los términos cambiaron. Léelos otra vez.');
    }
    await this.db.db
      .insert(terminosAceptados)
      .values({ academiaId, usuarioId, version })
      .onConflictDoNothing();
  }

  /** Lista las solicitudes de privacidad radicadas por un acudiente. */
  async listarSolicitudesUsuario(usuarioId: string): Promise<SolicitudPrivacidadVista[]> {
    const filas = await this.db.db
      .select()
      .from(solicitudesPrivacidad)
      .where(eq(solicitudesPrivacidad.usuarioId, usuarioId))
      .orderBy(desc(solicitudesPrivacidad.creadoEn));

    return this.enriquecerSolicitudes(filas);
  }

  /**
   * Radica una nueva solicitud de supresión, rectificación o revocatoria (Ley 1581).
   * Si el tipo es `revocatoria` sobre un menor, revoca además de inmediato sus
   * autorizaciones vigentes y limpia la foto del menor.
   */
  async crearSolicitudUsuario(entrada: {
    usuarioId: string;
    personaId?: string;
    academiaId?: string;
    tipo: TipoSolicitudPrivacidad;
    motivo: string;
  }): Promise<SolicitudPrivacidadVista> {
    const motivo = entrada.motivo.trim();
    if (motivo.length < 10) {
      throw new BadRequestException('Describe el motivo de tu solicitud (mínimo 10 caracteres)');
    }

    const hijos = await this.autorizaciones.hijosDelUsuario(entrada.usuarioId);
    let academiaId = entrada.academiaId ?? null;
    let personaId: string | null = null;

    if (entrada.personaId) {
      const hijo = hijos.find((h) => h.personaId === entrada.personaId);
      if (!hijo) {
        throw new NotFoundException('Hijo no encontrado en tu cuenta');
      }
      academiaId = hijo.academiaId;
      personaId = hijo.personaId;
    } else {
      const academiasUsuario = [...new Set(hijos.map((h) => h.academiaId))];
      if (academiaId) {
        if (!academiasUsuario.includes(academiaId)) {
          throw new NotFoundException('Academia no encontrada en tu cuenta');
        }
      } else if (academiasUsuario.length > 0) {
        academiaId = academiasUsuario[0];
      } else {
        throw new BadRequestException(
          'No tienes hijos vinculados a una academia para radicar esta solicitud',
        );
      }
    }

    // Evitar duplicados abiertos sobre el mismo objeto y tipo
    const abiertas = await this.db.db
      .select({ id: solicitudesPrivacidad.id, radicado: solicitudesPrivacidad.radicado })
      .from(solicitudesPrivacidad)
      .where(
        and(
          eq(solicitudesPrivacidad.usuarioId, entrada.usuarioId),
          eq(solicitudesPrivacidad.academiaId, academiaId),
          eq(solicitudesPrivacidad.tipo, entrada.tipo),
          personaId
            ? eq(solicitudesPrivacidad.personaId, personaId)
            : isNull(solicitudesPrivacidad.personaId),
          inArray(solicitudesPrivacidad.estado, ['pendiente', 'en_revision']),
        ),
      )
      .limit(1);

    if (abiertas.length > 0) {
      throw new ConflictException(
        `Ya tienes una solicitud abierta de este tipo (radicado ${abiertas[0].radicado})`,
      );
    }

    const ahora = new Date();
    const plazoLegalEn = sumarDiasHabiles(ahora, PLAZO_LEGAL_DIAS_HABILES);
    const radicado = await this.radicadoLibre();

    const [creada] = await this.db.db
      .insert(solicitudesPrivacidad)
      .values({
        radicado,
        academiaId,
        usuarioId: entrada.usuarioId,
        personaId,
        tipo: entrada.tipo,
        motivo: motivo.slice(0, 1000),
        estado: 'pendiente',
        plazoLegalEn,
      })
      .returning();

    // Una revocatoria sobre un menor quita de inmediato todas sus autorizaciones (y la foto)
    if (entrada.tipo === 'revocatoria' && personaId) {
      await Promise.all(
        TIPOS_AUTORIZACION.map((tipo) =>
          this.autorizaciones.actualizarParaUsuario({
            usuarioId: entrada.usuarioId,
            personaId,
            autorizado: false,
            canal: 'panel',
            tipo,
          }),
        ),
      );
    }

    const [vista] = await this.enriquecerSolicitudes([creada]);

    await this.eventosDominio?.emitirNovedadStaff({ academiaId });

    return vista;
  }

  /** Lista todas las solicitudes de privacidad de una academia con su resumen. */
  async listarSolicitudesAcademia(academiaId: string): Promise<ResumenSolicitudesAcademia> {
    const filas = await this.db.db
      .select()
      .from(solicitudesPrivacidad)
      .where(eq(solicitudesPrivacidad.academiaId, academiaId))
      .orderBy(desc(solicitudesPrivacidad.creadoEn));

    const solicitudes = await this.enriquecerSolicitudes(filas);
    const ordenEstado: Record<EstadoSolicitudPrivacidad, number> = {
      pendiente: 0,
      en_revision: 1,
      atendida: 2,
      rechazada: 3,
    };
    solicitudes.sort((a, b) => {
      const diff = ordenEstado[a.estado] - ordenEstado[b.estado];
      if (diff !== 0) return diff;
      return b.creadoEn.localeCompare(a.creadoEn);
    });

    return {
      resumen: {
        pendientes: solicitudes.filter((s) => s.estado === 'pendiente').length,
        enRevision: solicitudes.filter((s) => s.estado === 'en_revision').length,
        atendidas: solicitudes.filter((s) => s.estado === 'atendida').length,
        rechazadas: solicitudes.filter((s) => s.estado === 'rechazada').length,
      },
      solicitudes,
    };
  }

  /**
   * Gestiona una solicitud de privacidad desde el panel del director.
   * Si `estado === 'atendida'` y `anonimizarMenor === true`, anonimiza los datos
   * personales identificables del menor en una transacción atómica sin eliminar
   * partidos, eventos ni facturas históricas (Regla §0).
   */
  async resolverSolicitudAcademia(entrada: {
    academiaId: string;
    solicitudId: string;
    actorId: string;
    estado: Exclude<EstadoSolicitudPrivacidad, 'pendiente'>;
    respuesta: string;
    anonimizarMenor?: boolean;
  }): Promise<SolicitudPrivacidadVista> {
    const respuesta = entrada.respuesta.trim();
    if (respuesta.length < 5) {
      throw new BadRequestException(
        'Escribe una respuesta clara para la familia (mínimo 5 caracteres)',
      );
    }

    const [actual] = await this.db.db
      .select()
      .from(solicitudesPrivacidad)
      .where(
        and(
          eq(solicitudesPrivacidad.id, entrada.solicitudId),
          eq(solicitudesPrivacidad.academiaId, entrada.academiaId),
        ),
      )
      .limit(1);

    if (!actual) throw new NotFoundException('Solicitud de privacidad no encontrada');
    if (!puedeResolverSolicitud(actual.estado)) {
      throw new ConflictException(
        `Esta solicitud ya está cerrada (${ETIQUETA_ESTADO_SOLICITUD[actual.estado]})`,
      );
    }

    const debeAnonimizar = entrada.estado === 'atendida' && Boolean(entrada.anonimizarMenor);
    if (debeAnonimizar && !actual.personaId) {
      throw new BadRequestException(
        'Solo se puede anonimizar un menor cuando la solicitud corresponde a un niño específico',
      );
    }

    const ahora = new Date();
    const clavesPerfilAEliminar: string[] = [];
    const fotosComunidadAPurgar: { fotoId: string; claveR2: string }[] = [];
    const [actualizada] = await this.db.db.transaction(async (tx) => {
      if (debeAnonimizar && actual.personaId) {
        const pid = actual.personaId;

        const [personaActual] = await tx
          .select({ fotoUrl: personas.fotoUrl })
          .from(personas)
          .where(and(eq(personas.id, pid), eq(personas.academiaId, entrada.academiaId)))
          .limit(1);
        const clavePerfil = extraerClaveR2(personaActual?.fotoUrl);
        if (clavePerfil) clavesPerfilAEliminar.push(clavePerfil);

        await tx
          .update(personas)
          .set({
            nombre: 'Menor retirado',
            fechaNacimiento: null,
            fotoUrl: null,
            fotoAutorizadaEn: null,
            estado: 'archivado',
            inactivacionProgramadaPara: null,
          })
          .where(and(eq(personas.id, pid), eq(personas.academiaId, entrada.academiaId)));

        await borrarDatosRachaPersona(tx, pid);

        const fichasJugador = await tx
          .select({ id: jugadores.id })
          .from(jugadores)
          .where(eq(jugadores.personaId, pid));

        if (fichasJugador.length > 0) {
          const jids = fichasJugador.map((j) => j.id);
          await tx
            .update(jugadores)
            .set({
              nombre: 'Jugador retirado',
              fechaNacimiento: null,
              activo: false,
            })
            .where(inArray(jugadores.id, jids));

          await tx.delete(usuariosJugadores).where(inArray(usuariosJugadores.jugadorId, jids));
          await tx.delete(insigniasNiveles).where(inArray(insigniasNiveles.jugadorId, jids));
          await tx.delete(insigniasLogros).where(inArray(insigniasLogros.jugadorId, jids));
          await tx.delete(publicaciones).where(inArray(publicaciones.jugadorId, jids));
        }

        await tx.delete(acudientesContacto).where(eq(acudientesContacto.personaId, pid));
        await tx.delete(accesosJugador).where(eq(accesosJugador.personaId, pid));
        await tx.delete(avisos).where(eq(avisos.personaId, pid));
        // Se lleva sus reacciones; sus denuncias quedan sin autor.
        await tx.delete(familiaresInvitados).where(eq(familiaresInvitados.personaId, pid));
        await tx.delete(reacciones).where(eq(reacciones.personaId, pid));

        // Comunidad (Entrega 2):
        // - Desmarcar al menor en `foto_personas` y desvincular `denuncias_foto.persona_id`.
        // - Retirar permanentemente TODAS las fotos donde aparecía o estaba enlazado
        //   (aunque haya otros niños marcados) para que jamás vuelvan a ser visibles.
        // - Nunca eliminar la fila de `fotos` (conserva las denuncias y la reincidencia del autor);
        //   borrar el objeto de R2 salvo cuando existe denuncia de caso grave (evidencia legal).
        const fotosConElMenor = await tx
          .select({ fotoId: fotoPersonas.fotoId })
          .from(fotoPersonas)
          .where(eq(fotoPersonas.personaId, pid));
        const fotosMarcadasIds = fotosConElMenor.map((f) => f.fotoId);

        await tx.delete(fotoPersonas).where(eq(fotoPersonas.personaId, pid));
        await tx
          .update(denunciasFoto)
          .set({ personaId: null })
          .where(eq(denunciasFoto.personaId, pid));

        if (fichasJugador.length > 0 || fotosMarcadasIds.length > 0) {
          const jids = fichasJugador.map((j) => j.id);
          const idsPorJugador =
            jids.length > 0
              ? (
                  await tx
                    .select({ id: fotos.id })
                    .from(fotos)
                    .where(
                      and(eq(fotos.academiaId, entrada.academiaId), inArray(fotos.jugadorId, jids)),
                    )
                ).map((x) => x.id)
              : [];
          const idsAfectadas = [...new Set([...fotosMarcadasIds, ...idsPorJugador])];

          if (idsAfectadas.length > 0) {
            const [filasAfectadas, casosGraves] = await Promise.all([
              tx
                .select({
                  id: fotos.id,
                  claveR2: fotos.claveR2,
                  retiradaEn: fotos.retiradaEn,
                })
                .from(fotos)
                .where(
                  and(eq(fotos.academiaId, entrada.academiaId), inArray(fotos.id, idsAfectadas)),
                ),
              tx
                .select({ fotoId: denunciasFoto.fotoId })
                .from(denunciasFoto)
                .where(
                  and(
                    inArray(denunciasFoto.fotoId, idsAfectadas),
                    eq(denunciasFoto.esCasoGrave, true),
                  ),
                ),
            ]);
            const protegidasPorCasoGrave = new Set(casosGraves.map((g) => g.fotoId));

            for (const c of filasAfectadas) {
              if (protegidasPorCasoGrave.has(c.id)) {
                await tx
                  .update(fotos)
                  .set({
                    estado: 'retirada',
                    retiradaEn: c.retiradaEn ?? ahora,
                    jugadorId: null,
                  })
                  .where(eq(fotos.id, c.id));
              } else {
                // Conservar `claveR2` hasta que R2 confirme el borrado: si R2 falla ahora,
                // la foto queda oculta (`retirada`) y `purgarEvidenciasVencidas` reintentará.
                if (c.claveR2) fotosComunidadAPurgar.push({ fotoId: c.id, claveR2: c.claveR2 });
                await tx
                  .update(fotos)
                  .set({
                    estado: 'retirada',
                    retiradaEn: c.retiradaEn ?? ahora,
                    evidenciaHasta: ahora,
                    evidenciaPurgadaEn: c.claveR2 ? null : ahora,
                    jugadorId: null,
                  })
                  .where(eq(fotos.id, c.id));
              }
            }
          }
        }
        await tx
          .update(autorizacionesAcudiente)
          .set({ firmadaPor: null })
          .where(eq(autorizacionesAcudiente.personaId, pid));

        await tx
          .update(autorizacionesAcudiente)
          .set({ revocadaEn: ahora })
          .where(
            and(
              eq(autorizacionesAcudiente.academiaId, entrada.academiaId),
              eq(autorizacionesAcudiente.personaId, pid),
              isNull(autorizacionesAcudiente.revocadaEn),
            ),
          );

        // Limpiar texto libre de respuestas/encuestas del menor sin borrar métricas agregadas
        await tx
          .update(respuestasFamilia)
          .set({ textoLibre: null })
          .where(
            and(
              eq(respuestasFamilia.academiaId, entrada.academiaId),
              eq(respuestasFamilia.personaId, pid),
            ),
          );

        await tx
          .update(encuestasSalida)
          .set({ motivoOtro: null })
          .where(
            and(
              eq(encuestasSalida.academiaId, entrada.academiaId),
              eq(encuestasSalida.personaId, pid),
            ),
          );
      }

      const esCierre = entrada.estado === 'atendida' || entrada.estado === 'rechazada';
      return tx
        .update(solicitudesPrivacidad)
        .set({
          estado: entrada.estado,
          respuesta: respuesta.slice(0, 1500),
          anonimizado: actual.anonimizado || debeAnonimizar,
          resueltoPor: esCierre ? entrada.actorId : actual.resueltoPor,
          resueltoEn: esCierre ? ahora : actual.resueltoEn,
        })
        .where(eq(solicitudesPrivacidad.id, actual.id))
        .returning();
    });

    for (const clave of clavesPerfilAEliminar) {
      await this.r2?.eliminar(clave);
    }

    for (const f of fotosComunidadAPurgar) {
      const eliminada = await this.r2?.eliminar(f.claveR2);
      if (eliminada) {
        await this.db.db
          .update(fotos)
          .set({ claveR2: '', evidenciaPurgadaEn: ahora })
          .where(eq(fotos.id, f.fotoId));
      }
    }

    const [vista] = await this.enriquecerSolicitudes([actualizada]);

    // Notificar al acudiente sobre la actualización de su solicitud
    if (this.notificador) {
      const estadoTxt = ETIQUETA_ESTADO_SOLICITUD[entrada.estado];
      void this.notificador.avisarUsuarios(
        [actual.usuarioId],
        `🛡️ Actualización de tu solicitud Ley 1581 (${actual.radicado})\nEstado: ${estadoTxt}\nRespuesta de la academia: ${respuesta.slice(0, 400)}`,
      );
    }

    return vista;
  }

  /** Respuesta del comando `/privacidad` en Telegram/WhatsApp. */
  async responderComandoPrivacidad(usuarioId: string | undefined): Promise<RespuestaBot> {
    const origen = this.origenPanel();
    const enlaces = origen
      ? [
          `• Política de privacidad: ${origen}/privacidad`,
          `• Términos de uso: ${origen}/terminos`,
          `• Exportar o solicitar supresión: ${origen}/familia/seguridad`,
        ]
      : ['• Consulta tu Política de Privacidad y exporta tus datos desde el panel web de Yako.'];

    if (!usuarioId) {
      return {
        texto: [
          '🛡️ *Privacidad y Protección de Datos (Ley 1581 de 2012)*',
          '',
          'En Yako cada academia es responsable del tratamiento de los datos de sus menores y Yako actúa como encargado tecnológico. Nunca vendemos datos ni almacenamos tarjetas.',
          '',
          ...enlaces,
        ].join('\n'),
      };
    }

    const estados = await this.autorizaciones.estadoParaUsuario(usuarioId);
    const lineasHijos =
      estados.length > 0
        ? [
            '',
            '*Autorizaciones de datos y encuestas:*',
            ...estados.map(
              (h) =>
                `• ${h.nombre} (${h.academiaNombre}): ${h.autorizado ? '✅ Autorizada' : '⏸️ No autorizada'}`,
            ),
          ]
        : [
            '',
            'Todavía no tienes hijos vinculados en esta cuenta. Si eres acudiente, pídele el código a tu academia y usa /unirme.',
          ];

    const botones: Boton[] = estados.slice(0, 4).map((h) => {
      const compacto = compactarUuid(h.personaId);
      const nombreCorto = h.nombre.split(/\s+/)[0].slice(0, 10);
      return h.autorizado
        ? botonComando(COMANDO_AUTORIZAR_1581, `Revocar ${nombreCorto}`, `${compacto}:0`)
        : botonComando(COMANDO_AUTORIZAR_1581, `Autorizar ${nombreCorto}`, `${compacto}:1`);
    });

    return {
      texto: [
        '🛡️ *Privacidad y tus derechos (Ley 1581 de 2012)*',
        '',
        'Puedes conocer, actualizar, rectificar, exportar o solicitar la supresión de tus datos y los de tus hijos en cualquier momento.',
        ...lineasHijos,
        '',
        ...enlaces,
      ].join('\n'),
      ...(botones.length > 0 ? { botones } : {}),
    };
  }

  private origenPanel(): string | null {
    const crudo = this.config?.get('PANEL_ORIGEN')?.trim();
    return crudo ? crudo.replace(/\/+$/, '') : null;
  }

  private async radicadoLibre(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const candidato = generarRadicadoPrivacidad();
      const [existe] = await this.db.db
        .select({ id: solicitudesPrivacidad.id })
        .from(solicitudesPrivacidad)
        .where(eq(solicitudesPrivacidad.radicado, candidato))
        .limit(1);
      if (!existe) return candidato;
    }
    throw new Error('No se pudo generar un radicado único de privacidad');
  }

  private async enriquecerSolicitudes(
    filas: (typeof solicitudesPrivacidad.$inferSelect)[],
  ): Promise<SolicitudPrivacidadVista[]> {
    if (filas.length === 0) return [];

    const academiaIds = [...new Set(filas.map((f) => f.academiaId))];
    const usuarioIds = [
      ...new Set(
        filas
          .flatMap((f) => [f.usuarioId, f.resueltoPor])
          .filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const personaIds = [
      ...new Set(
        filas.map((f) => f.personaId).filter((id): id is string => typeof id === 'string'),
      ),
    ];

    const [acads, usrs, pers] = await Promise.all([
      this.db.db
        .select({ id: academias.id, nombre: academias.nombre })
        .from(academias)
        .where(inArray(academias.id, academiaIds)),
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
    ]);

    const acadMap = new Map(acads.map((a) => [a.id, a.nombre]));
    const usrMap = new Map(usrs.map((u) => [u.id, u.nombre]));
    const perMap = new Map(pers.map((p) => [p.id, p.nombre]));

    return filas.map((f) => ({
      id: f.id,
      radicado: f.radicado,
      academiaId: f.academiaId,
      academiaNombre: acadMap.get(f.academiaId) ?? 'Academia',
      usuarioId: f.usuarioId,
      usuarioNombre: usrMap.get(f.usuarioId) ?? 'Acudiente',
      personaId: f.personaId,
      personaNombre: f.personaId ? (perMap.get(f.personaId) ?? 'Menor retirado') : null,
      tipo: f.tipo,
      motivo: f.motivo,
      estado: f.estado,
      plazoLegalEn: f.plazoLegalEn.toISOString(),
      respuesta: f.respuesta,
      anonimizado: f.anonimizado,
      resueltoPorNombre: f.resueltoPor ? (usrMap.get(f.resueltoPor) ?? null) : null,
      resueltoEn: f.resueltoEn ? f.resueltoEn.toISOString() : null,
      creadoEn: f.creadoEn.toISOString(),
    }));
  }
}
