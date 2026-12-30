import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
  StreamableFile,
} from '@nestjs/common';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { AccesoService } from './acceso.service';
import type { JugadorActivo } from './accesos-jugador.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { AutorizarMuroDto, MuroQuery, ReaccionDto, RegistrarAutorizacionMuroDto } from './dto';
import { FamiliaService } from './familia.service';
import { Jugador, JugadorGuard } from './jugador.guard';
import { type Mirada, MuroService } from './muro.service';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

/** El muro para la familia. Va por hijo: con dos hijos puede ver el de uno y no el del otro. */
@Controller('api/v1/familia/hijos/:personaId')
@UseGuards(AutenticadoGuard)
export class MuroFamiliaController {
  constructor(
    private readonly muro: MuroService,
    private readonly autorizaciones: AutorizacionesService,
  ) {}

  @Put('muro/autorizacion')
  async autorizar(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: AutorizarMuroDto,
  ) {
    const usuarioId = padre(sesion);
    const academiaId = await this.muro.academiaDelHijo(usuarioId, personaId);
    await this.autorizaciones.actualizarParaUsuario({
      usuarioId,
      personaId,
      autorizado: cuerpo.autorizado,
      canal: 'panel',
      tipo: 'muro_equipo',
    });
    const estados = await this.autorizaciones.estadoMuro(academiaId, [personaId]);

    return { autorizacion: estados.get(personaId) };
  }

  @Get('equipos/:equipoId/muro')
  async equipo(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Query() query: MuroQuery,
  ) {
    const mirada = await this.mirada(sesion, personaId, equipoId);
    return this.muro.deEquipo(equipoId, mirada, query.antesDe);
  }

  @Get('equipos/:equipoId/muro/partidos/:partidoId')
  async partido(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Param('partidoId', uuid) partidoId: string,
  ) {
    const mirada = await this.mirada(sesion, personaId, equipoId);
    return this.muro.partido(equipoId, partidoId, mirada);
  }

  @Get('equipos/:equipoId/muro/partidos/:partidoId/figura')
  async figura(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Param('partidoId', uuid) partidoId: string,
  ): Promise<StreamableFile> {
    const mirada = await this.mirada(sesion, personaId, equipoId);
    const { nombre, contenido } = await this.muro.fichaFigura(equipoId, partidoId, mirada);

    return new StreamableFile(contenido, {
      type: 'image/png',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    });
  }

  @Get('equipos/:equipoId/muro/jugadores/:jugadorId')
  async jugador(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Param('jugadorId', uuid) jugadorId: string,
    @Query() query: MuroQuery,
  ) {
    const mirada = await this.mirada(sesion, personaId, equipoId);
    return this.muro.deJugador(equipoId, jugadorId, mirada, query.antesDe);
  }

  @Put('equipos/:equipoId/muro/publicaciones/:publicacionId/reaccion')
  async reaccionar(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Param('publicacionId', uuid) publicacionId: string,
    @Body() cuerpo: ReaccionDto,
  ) {
    const mirada = await this.mirada(sesion, personaId, equipoId);
    return this.muro.reaccionar(equipoId, publicacionId, cuerpo.tipo, mirada);
  }

  private async mirada(sesion: SesionActiva, personaId: string, equipoId: string): Promise<Mirada> {
    const usuarioId = padre(sesion);
    await this.muro.academiaDelHijo(usuarioId, personaId, equipoId);

    return { cara: 'familia', usuarioId, personaId };
  }
}

/** El muro para el cuerpo técnico y la academia: ven también a quien no autorizó. */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class MuroStaffController {
  constructor(
    private readonly muro: MuroService,
    private readonly acceso: AccesoService,
    private readonly autorizaciones: AutorizacionesService,
  ) {}

  @Get('equipos/:equipoId/muro')
  async equipo(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Query() query: MuroQuery,
  ) {
    return this.muro.deEquipo(equipoId, await this.mirada(sesion, equipoId), query.antesDe);
  }

  @Get('equipos/:equipoId/muro/autorizaciones')
  async listarAutorizaciones(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
  ) {
    await this.mirada(sesion, equipoId);
    return this.muro.autorizacionesDe(equipoId, sesion.usuarioId);
  }

  @Get('equipos/:equipoId/muro/partidos/:partidoId')
  async partido(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param('partidoId', uuid) partidoId: string,
  ) {
    return this.muro.partido(equipoId, partidoId, await this.mirada(sesion, equipoId));
  }

  @Get('equipos/:equipoId/muro/jugadores/:jugadorId')
  async jugador(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param('jugadorId', uuid) jugadorId: string,
    @Query() query: MuroQuery,
  ) {
    const mirada = await this.mirada(sesion, equipoId);
    return this.muro.deJugador(equipoId, jugadorId, mirada, query.antesDe);
  }

  @Put('equipos/:equipoId/muro/publicaciones/:publicacionId/reaccion')
  async reaccionar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param('publicacionId', uuid) publicacionId: string,
    @Body() cuerpo: ReaccionDto,
  ) {
    const mirada = await this.mirada(sesion, equipoId);
    return this.muro.reaccionar(equipoId, publicacionId, cuerpo.tipo, mirada);
  }

  /** La autorización que el acudiente firmó en la matrícula. */
  @Post('academias/:academiaId/ninos/:personaId/muro/autorizacion')
  @HttpCode(HttpStatus.OK)
  async registrarAutorizacion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: RegistrarAutorizacionMuroDto,
  ) {
    const usuarioId = staff(sesion);
    await this.acceso.exigirEscrituraNino(usuarioId, academiaId, personaId);

    return {
      autorizacion: await this.autorizaciones.registrarMuroFirmado({
        academiaId,
        personaId,
        registradaPor: usuarioId,
        firmadaPor: cuerpo.firmadaPor,
        fechaFirma: cuerpo.fechaFirma,
      }),
    };
  }

  /** Un invitado temporal no entra al muro: son datos de los niños entre familias. */
  private async mirada(sesion: SesionActiva, equipoId: string): Promise<Mirada> {
    const usuarioId = staff(sesion);
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer');

    return { cara: 'staff', usuarioId };
  }
}

/** El muro en la vista del niño: quién es sale de su sesión. */
@Controller('api/v1/jugador/equipos/:equipoId/muro')
@UseGuards(JugadorGuard)
export class MuroJugadorController {
  constructor(
    private readonly muro: MuroService,
    private readonly familia: FamiliaService,
  ) {}

  @Get()
  async equipo(
    @Jugador() jugador: JugadorActivo,
    @Param('equipoId', uuid) equipoId: string,
    @Query() query: MuroQuery,
  ) {
    return this.muro.deEquipo(equipoId, await this.mirada(jugador, equipoId), query.antesDe);
  }

  @Get('partidos/:partidoId')
  async partido(
    @Jugador() jugador: JugadorActivo,
    @Param('equipoId', uuid) equipoId: string,
    @Param('partidoId', uuid) partidoId: string,
  ) {
    return this.muro.partido(equipoId, partidoId, await this.mirada(jugador, equipoId));
  }

  @Get('jugadores/:jugadorId')
  async companero(
    @Jugador() jugador: JugadorActivo,
    @Param('equipoId', uuid) equipoId: string,
    @Param('jugadorId', uuid) jugadorId: string,
    @Query() query: MuroQuery,
  ) {
    const mirada = await this.mirada(jugador, equipoId);
    return this.muro.deJugador(equipoId, jugadorId, mirada, query.antesDe);
  }

  @Put('publicaciones/:publicacionId/reaccion')
  async reaccionar(
    @Jugador() jugador: JugadorActivo,
    @Param('equipoId', uuid) equipoId: string,
    @Param('publicacionId', uuid) publicacionId: string,
    @Body() cuerpo: ReaccionDto,
  ) {
    const mirada = await this.mirada(jugador, equipoId);
    return this.muro.reaccionar(equipoId, publicacionId, cuerpo.tipo, mirada);
  }

  private async mirada({ personaId }: JugadorActivo, equipoId: string): Promise<Mirada> {
    const nino = await this.familia.ninoActivo(personaId);
    if (!nino?.equipos.some((e) => e.id === equipoId)) {
      throw new NotFoundException('Equipo no encontrado');
    }

    return { cara: 'jugador', personaId };
  }
}

function padre(sesion: SesionActiva): string {
  if (sesion.cara !== 'familia') throw new ForbiddenException('Entra con la cara de familia');

  return sesion.usuarioId;
}

function staff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }

  return sesion.usuarioId;
}
