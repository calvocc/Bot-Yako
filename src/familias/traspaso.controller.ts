import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AutenticadoGuard, Sesion } from '../api/autenticado.guard';
import type { SesionActiva } from '../api/sesiones.service';
import { PermisoTraspasoDto, RecibirEquipoDto } from './familias.dto';
import { TraspasoService } from './traspaso.service';

const id = () => new ParseUUIDPipe();

/** La academia recibe el equipo que armaron las familias. */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class TraspasoController {
  constructor(private readonly traspaso: TraspasoService) {}

  // --- Las familias -----------------------------------------------------

  @Get('familias/equipos/:equipoId/traspaso')
  deFamilia(@Sesion() sesion: SesionActiva, @Param('equipoId', id()) equipoId: string) {
    return this.traspaso.deFamilia(sesion, equipoId);
  }

  @Post('familias/equipos/:equipoId/traspaso')
  @HttpCode(HttpStatus.OK)
  invitar(@Sesion() sesion: SesionActiva, @Param('equipoId', id()) equipoId: string) {
    return this.traspaso.invitar(sesion, equipoId);
  }

  @Delete('familias/equipos/:equipoId/traspaso')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancelar(@Sesion() sesion: SesionActiva, @Param('equipoId', id()) equipoId: string) {
    return this.traspaso.cancelar(sesion, equipoId);
  }

  @Put('familias/equipos/:equipoId/traspaso/ninos/:jugadorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  responder(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('jugadorId', id()) jugadorId: string,
    @Body() { permitido }: PermisoTraspasoDto,
  ) {
    return this.traspaso.responder(sesion, equipoId, jugadorId, permitido);
  }

  // --- La academia ------------------------------------------------------

  @Get('academias/:academiaId/traspasos')
  lista(@Sesion() sesion: SesionActiva, @Param('academiaId', id()) academiaId: string) {
    return this.traspaso.lista(sesion, academiaId);
  }

  @Get('academias/:academiaId/traspasos/:token')
  deAcademia(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', id()) academiaId: string,
    @Param('token') token: string,
  ) {
    return this.traspaso.deAcademia(sesion, academiaId, token);
  }

  @Post('academias/:academiaId/traspasos/:token/pedir')
  @HttpCode(HttpStatus.OK)
  pedir(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', id()) academiaId: string,
    @Param('token') token: string,
  ) {
    return this.traspaso.pedir(sesion, academiaId, token);
  }

  @Post('academias/:academiaId/traspasos/:token/recibir')
  @HttpCode(HttpStatus.OK)
  recibir(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', id()) academiaId: string,
    @Param('token') token: string,
    @Body() datos: RecibirEquipoDto,
  ) {
    return this.traspaso.recibir(sesion, academiaId, token, datos);
  }

  @Delete('academias/:academiaId/traspasos/:token')
  @HttpCode(HttpStatus.NO_CONTENT)
  soltar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', id()) academiaId: string,
    @Param('token') token: string,
  ) {
    return this.traspaso.soltar(sesion, academiaId, token);
  }
}
