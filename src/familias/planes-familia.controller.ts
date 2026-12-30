import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AutenticadoGuard, Sesion } from '../api/autenticado.guard';
import type { SesionActiva } from '../api/sesiones.service';
import { ReportarPagoFamiliaDto } from './planes-familia.dto';
import { PlanesFamiliaService } from './planes-familia.service';

const id = () => new ParseUUIDPipe();

/** Tarifas públicas de planes familiares (leídas desde `.env`, sin autenticación). */
@Controller('api/v1/familias/planes-publicos')
export class PlanesPublicosFamiliaController {
  constructor(private readonly planes: PlanesFamiliaService) {}

  @Get()
  tarifas() {
    return this.planes.tarifasPublicas();
  }
}

/** Plan efectivo, pagos Nequi y progreso de referidos por niño (`/api/v1/familias/ninos/:personaId`). */
@Controller('api/v1/familias/ninos/:personaId')
@UseGuards(AutenticadoGuard)
export class PlanesFamiliaController {
  constructor(private readonly planes: PlanesFamiliaService) {}

  @Get('plan')
  obtenerPlan(@Sesion() sesion: SesionActiva, @Param('personaId', id()) personaId: string) {
    return this.planes.obtenerPlanNino(sesion, personaId);
  }

  @Get('historia-unida')
  obtenerHistoriaUnida(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', id()) personaId: string,
  ) {
    return this.planes.obtenerHistoriaUnida(sesion, personaId);
  }

  @Post('pagos')
  reportarPago(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', id()) personaId: string,
    @Body() dto: ReportarPagoFamiliaDto,
  ) {
    return this.planes.reportarPagoNequi(sesion, personaId, dto);
  }
}
