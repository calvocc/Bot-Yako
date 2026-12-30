import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { CrearAcademiaDto } from '../auth/alta-academia.dto';
import { AltaAcademiaService } from '../auth/alta-academia.service';
import type { Response } from 'express';
import { CobrosService } from '../cobros/cobros.service';
import { ComunidadFotosService } from '../comunidad/comunidad-fotos.service';
import { BolsaWhatsappService } from '../channels/whatsapp/bolsa-whatsapp.service';
import { PERMISOS_MENSAJES } from '../comunidad/avisos-staff';
import { NinosService, type ResultadoCambio } from '../ninos/ninos.service';
import { nombreDeArchivo } from '../pdf/documento';
import { renderizarPdf } from '../pdf/render';
import { AcudientesService } from './acudientes.service';
import { type AccesoAcademia, AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { ComunicadosService } from './comunicados.service';
import {
  ActualizarEntrenamientoDto,
  AcudienteDto,
  AgregarAcudienteDto,
  AsignarEquipoDto,
  BuscarEquiposQuery,
  CrearCategoriaDto,
  CrearComunicadoDto,
  CrearInvitadoDto,
  CrearSedeDto,
  DestinoComunicadoDto,
  FusionarNinosDto,
  GuardarAcudientesDto,
  InvitarAcudienteDto,
  ListarNinosQuery,
  PartidosEquipoQuery,
  ProximosPartidosQuery,
  RecientesPartidosQuery,
  TemporadaQuery,
} from './dto';
import { fichaSinCifras, plantillaSinCifras } from './invitado-secciones';
import { InvitadosService } from './invitados.service';
import { PanelService } from './panel.service';
import { PartidosPanelService } from './partidos-panel.service';
import type { SesionActiva } from './sesiones.service';

// Sin versión, igual que `@IsUUID()` en los DTO.
const uuid = new ParseUUIDPipe();

/** Quien no tiene todos los equipos solo les escribe a los suyos. */
export function exigirDestino(
  acceso: AccesoAcademia,
  { alcance, equipoId }: DestinoComunicadoDto,
): void {
  if (acceso.todosLosEquipos) return;
  if (alcance !== 'equipo' || !equipoId || !acceso.equipoIds.includes(equipoId)) {
    throw new ForbiddenException('Solo puedes enviar comunicados a tus equipos asignados');
  }
}

/** Un enlace temporal que no incluye «cifras» no recibe notas, minutos ni estadísticas. */
function sinCifras(sesion: SesionActiva): boolean {
  return !!sesion.equipoInvitadoId && !sesion.seccionesInvitado?.includes('cifras');
}

/**
 * El usuario de una sesión de staff de la academia. Una sesión de familia o de
 * invitado temporal no entra a rutas administrativas/generales de la academia.
 */
export function staff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }

  return sesion.usuarioId;
}

function resolverCambioNino(
  resultado: ResultadoCambio,
): Exclude<ResultadoCambio, { tipo: 'no_encontrado' }> {
  if (resultado.tipo === 'no_encontrado') {
    throw new NotFoundException('Niño no encontrado');
  }

  return resultado;
}

/**
 * Panel de la academia (`/api/v1`). Reglas de acceso:
 * - Equipos, asistencia, jugadores, estadísticas, partidos, alertas y entrenamientos:
 *   cualquier rol; el admin ve todos los equipos, los demás solo los suyos y
 *   los invitados temporales solo su equipo en lectura.
 * - Niños, acudientes, duplicados, cartera e invitados: solo admin.
 * - Escribir: rol requerido y academia al día (no `solo_lectura`).
 */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class AcademiaController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly panel: PanelService,
    private readonly acudientesService: AcudientesService,
    private readonly cobros: CobrosService,
    private readonly ninosService: NinosService,
    private readonly comunicadosService: ComunicadosService,
    private readonly bolsa: BolsaWhatsappService,
    private readonly fotosComunidad: ComunidadFotosService,
    private readonly invitadosService: InvitadosService,
    private readonly partidosPanel: PartidosPanelService,
    private readonly altas: AltaAcademiaService,
  ) {}

  /** Una academia nueva para quien ya entró. Queda a cargo de la dirección. */
  @Post('academias')
  crearAcademia(@Sesion() sesion: SesionActiva, @Body() cuerpo: CrearAcademiaDto) {
    return this.altas.crearConSesion(sesion, cuerpo);
  }

  /** Lo que le falta a una academia recién creada, y hasta cuándo va su prueba. */
  @Get('academias/:academiaId/primeros-pasos')
  async primerosPasos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'admin');

    return this.panel.primerosPasos(academiaId);
  }

  @Get('academias/:academiaId/temporadas')
  async temporadasAcademia(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    const acceso = await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');
    const temporadas = await this.panel.temporadasDeAcademia(
      academiaId,
      acceso.todosLosEquipos ? null : acceso.equipoIds,
    );

    return { temporadas };
  }

  @Get('academias/:academiaId/equipos')
  async equipos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() query: BuscarEquiposQuery,
  ) {
    const acceso = await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return {
      equipos: await this.panel.equipos(
        academiaId,
        acceso.todosLosEquipos ? null : acceso.equipoIds,
        query.q,
      ),
    };
  }

  @Patch('academias/:academiaId/equipos/:equipoId')
  async asignarEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: AsignarEquipoDto,
  ) {
    await this.acceso.exigirPermiso(staff(sesion), academiaId, 'sedes_gestionar', {
      escritura: true,
      ambito: 'equipo',
      equipoIds: equipoId,
    });
    await this.panel.asignarEquipo(academiaId, equipoId, cuerpo);

    const [equipo] = await this.panel.equipos(academiaId, [equipoId]);
    return { equipo };
  }

  @Get('equipos/:equipoId/asistencia')
  async asistencia(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) equipoId: string) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'entrenos' });

    return this.panel.asistencia(equipoId);
  }

  @Get('equipos/:equipoId/jugadores')
  async jugadoresEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Query() query: TemporadaQuery,
  ) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'plantilla' });

    const [jugadores, temporadasDisponibles] = await Promise.all([
      this.panel.jugadoresDeEquipo(equipoId, query.temporada),
      this.panel.temporadasDeEquipo(equipoId),
    ]);

    return {
      jugadores: sinCifras(sesion) ? plantillaSinCifras(jugadores) : jugadores,
      temporadasDisponibles,
    };
  }

  @Get('equipos/:equipoId/estadisticas')
  async estadisticasEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Query() query: TemporadaQuery,
  ) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'cifras' });

    return this.panel.estadisticasEquipo(equipoId, query.temporada);
  }

  @Get('academias/:academiaId/partidos/proximos')
  async proximosPartidos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() query: ProximosPartidosQuery,
  ) {
    const acceso = await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return {
      partidos: await this.partidosPanel.proximosDeAcademia(
        academiaId,
        acceso.todosLosEquipos ? null : acceso.equipoIds,
        query.dias,
      ),
    };
  }

  @Get('academias/:academiaId/partidos/recientes')
  async recientesPartidos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() query: RecientesPartidosQuery,
  ) {
    const acceso = await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return {
      partidos: await this.partidosPanel.recientesDeAcademia(
        academiaId,
        acceso.todosLosEquipos ? null : acceso.equipoIds,
        query.limite,
      ),
    };
  }

  @Get('equipos/:equipoId/partidos')
  async partidosEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Query() query: PartidosEquipoQuery,
  ) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'partidos' });

    const partidos = await this.partidosPanel.deEquipo(equipoId, query);
    // Un enlace temporal no entra a las fotos: tampoco sabe cuántas hay.
    if (sesion.invitadoId || sesion.equipoInvitadoId) return partidos;

    return {
      ...partidos,
      jugados: await this.fotosComunidad.conCantidadDeFotos(partidos.jugados, {
        cara: 'staff',
        usuarioId: sesion.usuarioId,
      }),
    };
  }

  @Get('equipos/:equipoId/partidos/:partidoId')
  async fichaPartido(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param('partidoId', uuid) partidoId: string,
  ) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'partidos' });

    const ficha = await this.partidosPanel.fichaDeEquipo(equipoId, partidoId);

    return { ficha: sinCifras(sesion) ? fichaSinCifras(ficha) : ficha };
  }

  /**
   * El mismo PDF del partido que manda el bot desde `/stats`. Es la ficha con las
   * notas: un enlace temporal necesita «partidos» y «cifras».
   */
  @Get('equipos/:equipoId/partidos/:partidoId/pdf')
  async pdfPartido(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param('partidoId', uuid) partidoId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'partidos' });
    if (sinCifras(sesion)) {
      throw new ForbiddenException('Este enlace no incluye esta parte del equipo');
    }
    const doc = await this.partidosPanel.pdfDeEquipo(equipoId, partidoId);
    const pdf = await renderizarPdf(doc);

    respuesta.setHeader('Content-Type', 'application/pdf');
    const nombre = nombreDeArchivo(doc);
    // El rival es texto libre: una letra fuera de latin1 ("Łódź") rompe
    // `setHeader`, así que va un respaldo ASCII y el nombre real en `filename*`.
    const ascii = nombre
      .normalize('NFD')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/["\\]/g, '');
    const utf8 = encodeURIComponent(nombre).replace(
      /['()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );

    respuesta.setHeader(
      'Content-Disposition',
      `inline; filename="${ascii}"; filename*=UTF-8''${utf8}`,
    );
    respuesta.send(pdf);
  }

  @Get('equipos/:equipoId/alertas')
  async alertasEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Query() query: TemporadaQuery,
  ) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'alertas' });

    return this.panel.alertasEquipo(equipoId, query.temporada);
  }

  @Get('equipos/:equipoId/entrenamientos')
  async entrenamientosEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
  ) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'entrenos' });

    return { entrenamientos: await this.panel.entrenamientosEquipo(equipoId) };
  }

  @Patch('equipos/:equipoId/entrenamientos/:entrenamientoId')
  async actualizarEntrenamiento(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param('entrenamientoId', uuid) entrenamientoId: string,
    @Body() cuerpo: ActualizarEntrenamientoDto,
  ) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'editor', { escritura: true });

    return {
      entrenamiento: await this.panel.actualizarEntrenamiento(equipoId, entrenamientoId, cuerpo),
    };
  }

  @Get('academias/:academiaId/ninos')
  async ninos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() query: ListarNinosQuery,
  ) {
    const acceso = await this.acceso.exigirPermiso(staff(sesion), academiaId, 'ninos_ver');

    return this.panel.directorio(academiaId, {
      q: query.q,
      pestana: query.pestana,
      equipoId: query.equipo,
      categoriaId: query.categoria,
      pagos: query.pagos,
      sinAcudiente: query.sinAcudiente === '1' || query.sinAcudiente === 'true',
      pagina: query.pagina,
      equipoIdsPermitidos: acceso.todosLosEquipos ? null : acceso.equipoIds,
    });
  }

  // Rutas estáticas antes de `ninos/:personaId` para que `:personaId` no capture "duplicados"/"fusionar".
  @Get('academias/:academiaId/ninos/duplicados')
  async duplicadosNinos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    await this.acceso.exigirPermiso(staff(sesion), academiaId, 'ninos_editar');

    return { duplicados: await this.ninosService.listarDuplicados(academiaId) };
  }

  @Post('academias/:academiaId/ninos/fusionar')
  async fusionarNinos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: FusionarNinosDto,
  ) {
    const usuarioId = staff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'ninos_editar', { escritura: true });

    const resultado = await this.ninosService.fusionar(
      academiaId,
      cuerpo.principalId,
      cuerpo.duplicadoId,
      usuarioId,
    );

    if (resultado.tipo === 'misma_persona') {
      throw new BadRequestException('No se puede fusionar un niño consigo mismo');
    }
    if (resultado.tipo === 'no_encontrado') {
      throw new NotFoundException('Alguno de los niños no pertenece a la academia');
    }
    if (resultado.tipo === 'ya_archivado') {
      throw new ConflictException('Uno de los niños ya fue archivado anteriormente');
    }

    return { fusion: resultado };
  }

  @Get('academias/:academiaId/ninos/:personaId')
  async nino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    await this.acceso.exigirAccesoNino(staff(sesion), academiaId, personaId, 'ninos_ver', false);

    return { nino: await this.panel.ficha(academiaId, personaId) };
  }

  @Post('academias/:academiaId/ninos/:personaId/activar')
  async activarNino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    const usuarioId = staff(sesion);
    await this.acceso.exigirEscrituraNino(usuarioId, academiaId, personaId);

    const resultado = resolverCambioNino(
      await this.ninosService.activar(academiaId, personaId, usuarioId),
    );
    return { resultado, nino: await this.panel.ficha(academiaId, personaId) };
  }

  @Post('academias/:academiaId/ninos/:personaId/inactivar')
  async inactivarNino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    const usuarioId = staff(sesion);
    await this.acceso.exigirEscrituraNino(usuarioId, academiaId, personaId);

    const resultado = resolverCambioNino(
      await this.ninosService.programarInactivacion(academiaId, personaId, usuarioId),
    );
    return { resultado, nino: await this.panel.ficha(academiaId, personaId) };
  }

  @Post('academias/:academiaId/ninos/:personaId/cancelar-inactivacion')
  async cancelarInactivacionNino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    const usuarioId = staff(sesion);
    await this.acceso.exigirEscrituraNino(usuarioId, academiaId, personaId);

    const resultado = resolverCambioNino(
      await this.ninosService.cancelarInactivacion(academiaId, personaId, usuarioId),
    );
    return { resultado, nino: await this.panel.ficha(academiaId, personaId) };
  }

  @Get('academias/:academiaId/ninos/:personaId/historial')
  async historialNino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    await this.acceso.exigirAccesoNino(staff(sesion), academiaId, personaId, 'ninos_ver', false);

    return { historial: await this.panel.historialNino(academiaId, personaId) };
  }

  @Put('academias/:academiaId/ninos/:personaId/acudientes')
  async acudientes(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: GuardarAcudientesDto,
  ) {
    await this.acceso.exigirEscrituraNino(staff(sesion), academiaId, personaId);

    return {
      acudientes: await this.panel.guardarAcudientes(
        academiaId,
        personaId,
        cuerpo.acudientes,
        sesion.usuarioId,
      ),
    };
  }

  /** Anota un acudiente y saca de una vez su enlace para entrar. */
  @Post('academias/:academiaId/ninos/:personaId/acudientes')
  async agregarAcudiente(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: AgregarAcudienteDto,
  ) {
    const usuarioId = staff(sesion);
    await this.acceso.exigirEscrituraNino(usuarioId, academiaId, personaId);

    return this.acudientesService.agregar({ academiaId, personaId }, cuerpo, usuarioId);
  }

  @Patch('academias/:academiaId/ninos/:personaId/acudientes/:acudienteId')
  async editarAcudiente(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Param('acudienteId', uuid) acudienteId: string,
    @Body() cuerpo: AcudienteDto,
  ) {
    await this.acceso.exigirEscrituraNino(staff(sesion), academiaId, personaId);

    return {
      acudientes: await this.acudientesService.editar(
        { academiaId, personaId, acudienteId },
        cuerpo,
      ),
    };
  }

  /** El que recibe lo que la academia envía solo al principal. */
  @Post('academias/:academiaId/ninos/:personaId/acudientes/:acudienteId/principal')
  @HttpCode(HttpStatus.OK)
  async hacerPrincipal(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Param('acudienteId', uuid) acudienteId: string,
  ) {
    await this.acceso.exigirEscrituraNino(staff(sesion), academiaId, personaId);

    return {
      acudientes: await this.acudientesService.hacerPrincipal({
        academiaId,
        personaId,
        acudienteId,
      }),
    };
  }

  @Delete('academias/:academiaId/ninos/:personaId/acudientes/:acudienteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async quitarAcudiente(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Param('acudienteId', uuid) acudienteId: string,
  ): Promise<void> {
    await this.acceso.exigirEscrituraNino(staff(sesion), academiaId, personaId);
    await this.acudientesService.quitar({ academiaId, personaId, acudienteId });
  }

  /** El enlace vigente del acudiente, o uno nuevo si no hay o se pide. */
  @Post('academias/:academiaId/ninos/:personaId/acudientes/:acudienteId/invitacion')
  @HttpCode(HttpStatus.OK)
  async invitarAcudiente(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Param('acudienteId', uuid) acudienteId: string,
    @Body() cuerpo: InvitarAcudienteDto,
  ) {
    const usuarioId = staff(sesion);
    await this.acceso.exigirEscrituraNino(usuarioId, academiaId, personaId);

    return {
      invitacion: await this.acudientesService.invitar(
        { academiaId, personaId, acudienteId },
        usuarioId,
        cuerpo.nuevo,
      ),
    };
  }

  @Get('academias/:academiaId/cartera')
  async cartera(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirPermiso(staff(sesion), academiaId, 'cobros_cartera');

    return this.cobros.cartera(academiaId);
  }

  @Get('academias/:academiaId/sedes')
  async sedes(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return { sedes: await this.panel.sedes(academiaId) };
  }

  @Post('academias/:academiaId/sedes')
  async crearSede(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearSedeDto,
  ) {
    await this.acceso.exigirPermiso(staff(sesion), academiaId, 'sedes_gestionar', {
      escritura: true,
    });

    return { sede: await this.panel.crearSede(academiaId, cuerpo.nombre, cuerpo.direccion) };
  }

  @Get('academias/:academiaId/categorias')
  async categorias(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return { categorias: await this.panel.categorias(academiaId) };
  }

  @Post('academias/:academiaId/categorias')
  async crearCategoria(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearCategoriaDto,
  ) {
    await this.acceso.exigirPermiso(staff(sesion), academiaId, 'sedes_gestionar', {
      escritura: true,
    });

    return {
      categoria: await this.panel.crearCategoria(academiaId, cuerpo.nombre, cuerpo.orden),
    };
  }

  @Get('academias/:academiaId/entrenadores')
  async entrenadores(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return { entrenadores: await this.panel.entrenadores(academiaId) };
  }

  @Get('academias/:academiaId/comunicados')
  async comunicados(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    const acceso = await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return {
      comunicados: await this.comunicadosService.listar(
        academiaId,
        acceso.todosLosEquipos ? null : acceso.equipoIds,
      ),
    };
  }

  @Post('academias/:academiaId/comunicados')
  async crearComunicado(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearComunicadoDto,
  ) {
    const usuarioId = staff(sesion);
    const acceso = await this.acceso.exigirPermiso(usuarioId, academiaId, 'comunicados_enviar', {
      escritura: true,
    });
    exigirDestino(acceso, cuerpo);

    return this.comunicadosService.crear(academiaId, cuerpo, usuarioId);
  }

  /** Lo que se escoge al armar uno: listas, sedes, próximos partidos y torneos. */
  @Get('academias/:academiaId/comunicados/opciones')
  async opcionesComunicado(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    const acceso = await this.acceso.exigirPermiso(staff(sesion), academiaId, 'comunicados_enviar');

    return this.comunicadosService.opciones(
      academiaId,
      acceso.todosLosEquipos ? null : acceso.equipoIds,
    );
  }

  /** A cuántos les llegaría, y cuántos mensajes de WhatsApp gasta. */
  @Get('academias/:academiaId/comunicados/alcance')
  async alcanceComunicado(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() destino: DestinoComunicadoDto,
  ) {
    const acceso = await this.acceso.exigirPermiso(staff(sesion), academiaId, 'comunicados_enviar');
    exigirDestino(acceso, destino);

    return this.comunicadosService.alcance(academiaId, destino);
  }

  /** Los mensajes de WhatsApp del mes: para quien los gasta. */
  @Get('academias/:academiaId/whatsapp/mensajes')
  async mensajesWhatsapp(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    const acceso = await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');
    if (!PERMISOS_MENSAJES.some((p) => acceso.permisos.includes(p))) {
      throw new ForbiddenException('No tienes permiso para este módulo');
    }

    return this.bolsa.saldoConEspera(academiaId);
  }

  @Get('academias/:academiaId/invitados')
  async invitados(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    const acceso = await this.acceso.exigirPermiso(staff(sesion), academiaId, 'equipos_editar');

    return {
      invitados: await this.invitadosService.listar(
        academiaId,
        acceso.todosLosEquipos ? null : acceso.equipoIds,
      ),
    };
  }

  @Post('academias/:academiaId/invitados')
  async crearInvitado(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearInvitadoDto,
  ) {
    const usuarioId = staff(sesion);
    const acceso = await this.acceso.exigirPermiso(usuarioId, academiaId, 'equipos_editar', {
      escritura: true,
      ambito: 'equipo',
      equipoIds: cuerpo.equipoId,
    });
    if (!acceso.todosLosEquipos && !acceso.equipoIds.includes(cuerpo.equipoId)) {
      throw new ForbiddenException(
        'Solo puedes crear enlaces temporales para tus equipos asignados',
      );
    }

    return this.invitadosService.crear(academiaId, cuerpo, usuarioId);
  }

  @Delete('academias/:academiaId/invitados/:invitadoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revocarInvitado(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('invitadoId', uuid) invitadoId: string,
  ): Promise<void> {
    const acceso = await this.acceso.exigirPermiso(staff(sesion), academiaId, 'equipos_editar', {
      escritura: true,
    });
    await this.invitadosService.revocar(
      academiaId,
      invitadoId,
      acceso.todosLosEquipos ? null : acceso.equipoIds,
    );
  }
}
