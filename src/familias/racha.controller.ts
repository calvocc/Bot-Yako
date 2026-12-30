import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AutenticadoGuard, Sesion } from '../api/autenticado.guard';
import type { SesionActiva } from '../api/sesiones.service';
import { CompletarRetoDto, ConfigurarRachaDto, MarcarDiaRachaDto } from './racha.dto';
import { RachaService } from './racha.service';

const id = () => new ParseUUIDPipe();

/**
 * Racha deportiva y retos semanales seguros por niño (`/api/v1/familias/ninos/:personaId`).
 * Funciona tanto para niños en equipos de familias como para hijos en una academia.
 */
@Controller('api/v1/familias/ninos/:personaId')
@UseGuards(AutenticadoGuard)
export class RachaController {
  constructor(private readonly racha: RachaService) {}

  @Get('racha')
  obtener(@Sesion() sesion: SesionActiva, @Param('personaId', id()) personaId: string) {
    return this.racha.obtener(sesion, personaId);
  }

  @Put('racha/config')
  configurar(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', id()) personaId: string,
    @Body() dto: ConfigurarRachaDto,
  ) {
    return this.racha.configurar(sesion, personaId, dto);
  }

  @Put('racha/dias/:fecha')
  marcarDia(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', id()) personaId: string,
    @Param('fecha') fecha: string,
    @Body() dto: MarcarDiaRachaDto,
  ) {
    return this.racha.marcarDia(sesion, personaId, fecha, dto);
  }

  @Post('retos/:retoId/completar')
  completarReto(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', id()) personaId: string,
    @Param('retoId', id()) retoId: string,
    @Body() dto: CompletarRetoDto,
  ) {
    return this.racha.completarReto(sesion, personaId, retoId, dto);
  }
}
