import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { InsigniasService } from '../insignias/insignias.service';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { ConfigurarInsigniasDto, NombreEnEquipoDto } from './dto';
import { FamiliaService } from './familia.service';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function staff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }

  return sesion.usuarioId;
}

function padre(sesion: SesionActiva): string {
  if (sesion.cara !== 'familia') throw new ForbiddenException('Entra con la cara de familia');

  return sesion.usuarioId;
}

/**
 * Niveles e insignias en el panel. La familia ve todo lo de su hijo y, del
 * equipo, solo nombre corto y nivel; el staff ve los puntos de sus equipos.
 */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class InsigniasController {
  constructor(
    private readonly insignias: InsigniasService,
    private readonly acceso: AccesoService,
    private readonly familia: FamiliaService,
    private readonly autorizaciones: AutorizacionesService,
  ) {}

  @Get('familia/hijos/:personaId/insignias')
  async deHijo(@Sesion() sesion: SesionActiva, @Param('personaId', uuid) personaId: string) {
    const { academiaId } = await this.familia.equiposDeHijo(padre(sesion), personaId);

    return this.insignias.deNino(academiaId, personaId);
  }

  @Get('familia/hijos/:personaId/equipos/:equipoId/niveles')
  async equipoDeHijo(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('equipoId', uuid) equipoId: string,
  ) {
    const { equipoIds } = await this.familia.equiposDeHijo(padre(sesion), personaId);
    if (!equipoIds.includes(equipoId)) throw new NotFoundException('Equipo no encontrado');

    return this.insignias.nivelesParaFamilia(equipoId, personaId);
  }

  @Put('familia/hijos/:personaId/nombre-en-equipo')
  async nombreEnEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: NombreEnEquipoDto,
  ) {
    const usuarioId = padre(sesion);
    await this.familia.equiposDeHijo(usuarioId, personaId);
    await this.autorizaciones.actualizarParaUsuario({
      usuarioId,
      personaId,
      autorizado: cuerpo.visible,
      canal: 'panel',
      tipo: 'nombre_en_equipo',
    });

    return { nombreVisible: cuerpo.visible };
  }

  @Get('equipos/:equipoId/niveles')
  async equipo(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) equipoId: string) {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer', { seccion: 'cifras' });

    return this.insignias.nivelesParaStaff(equipoId);
  }

  @Get('academias/:academiaId/ninos/:personaId/insignias')
  async deNino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    await this.acceso.exigirAccesoNino(staff(sesion), academiaId, personaId, 'ninos_ver');

    return this.insignias.deNino(academiaId, personaId);
  }

  @Get('academias/:academiaId/insignias/config')
  async configuracion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'viewer');

    return { configuracion: await this.insignias.configuracion(academiaId) };
  }

  @Patch('academias/:academiaId/insignias/config')
  async configurar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: ConfigurarInsigniasDto,
  ) {
    const usuarioId = staff(sesion);
    await this.acceso.exigirEscritura(usuarioId, academiaId, 'admin');

    return {
      configuracion: await this.insignias.actualizarConfiguracion(academiaId, cuerpo, usuarioId),
    };
  }

  /** Cómo quedarían los niños con esos ajustes; no guarda nada. */
  @Post('academias/:academiaId/insignias/config/simular')
  @HttpCode(200)
  async simular(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: ConfigurarInsigniasDto,
  ) {
    await this.acceso.exigirAcademia(staff(sesion), academiaId, 'admin');

    return this.insignias.simular(academiaId, cuerpo);
  }
}
