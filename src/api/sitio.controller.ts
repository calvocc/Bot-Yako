import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { SolicitudSitioDto } from './sitio.dto';
import { SitioService } from './sitio.service';

/** Las páginas públicas de Yako (`/api/v1/sitio`): sin sesión y sin datos de nadie. */
@Controller('api/v1/sitio')
export class SitioController {
  constructor(private readonly sitio: SitioService) {}

  @Get('plan')
  plan() {
    return this.sitio.plan();
  }

  @Post('solicitudes')
  @HttpCode(HttpStatus.ACCEPTED)
  solicitar(@Body() cuerpo: SolicitudSitioDto) {
    return this.sitio.solicitar(cuerpo);
  }
}
