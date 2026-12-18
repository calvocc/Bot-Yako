import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { PersonalService } from '../personal/personal.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import {
  ActualizarPersonalDto,
  AsignarEntrenadoresEquipoDto,
  CambiarEstadoPersonalDto,
  CrearPersonalDto,
} from './personal.dto';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe({ version: '4' });

function staffAcademia(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }
  return sesion.usuarioId;
}

/**
 * Gestión de entrenadores y personal del staff de una academia (`/api/v1/academias/:academiaId/personal`).
 * Exige el permiso granular `personal_gestionar`.
 */
@Controller('api/v1/academias/:academiaId')
@UseGuards(AutenticadoGuard)
export class PersonalController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly personal: PersonalService,
  ) {}

  @Get('personal')
  async listar(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirPermiso(staffAcademia(sesion), academiaId, 'personal_gestionar');
    return this.personal.listar(academiaId);
  }

  @Post('personal')
  async crear(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearPersonalDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'personal_gestionar', {
      escritura: true,
    });
    const miembro = await this.personal.crear(academiaId, cuerpo, usuarioId);
    return { miembro };
  }

  @Patch('personal/:personalId')
  async actualizar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personalId', uuid) personalId: string,
    @Body() cuerpo: ActualizarPersonalDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'personal_gestionar', {
      escritura: true,
    });
    const miembro = await this.personal.actualizar(academiaId, personalId, cuerpo, usuarioId);
    return { miembro };
  }

  @Patch('personal/:personalId/estado')
  async cambiarEstado(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personalId', uuid) personalId: string,
    @Body() cuerpo: CambiarEstadoPersonalDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'personal_gestionar', {
      escritura: true,
    });
    const miembro = await this.personal.cambiarEstado(
      academiaId,
      personalId,
      cuerpo.estado,
      usuarioId,
    );
    return { miembro };
  }

  @Delete('personal/:personalId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personalId', uuid) personalId: string,
  ): Promise<void> {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'personal_gestionar', {
      escritura: true,
    });
    await this.personal.eliminar(academiaId, personalId, usuarioId);
  }

  @Post('personal/:personalId/invitacion')
  async regenerarInvitacion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personalId', uuid) personalId: string,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'personal_gestionar', {
      escritura: true,
    });
    const invitacion = await this.personal.regenerarInvitacion(academiaId, personalId, usuarioId);
    return { invitacion };
  }

  @Put('equipos/:equipoId/personal')
  async asignarEntrenadoresAEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: AsignarEntrenadoresEquipoDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'personal_gestionar', {
      escritura: true,
      ambito: 'equipo',
      equipoIds: equipoId,
    });
    return this.personal.asignarEntrenadoresAEquipo(
      academiaId,
      equipoId,
      cuerpo.personalIds,
      usuarioId,
    );
  }
}
