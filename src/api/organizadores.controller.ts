import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AliadosService } from '../torneos/aliados.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import type { SesionActiva } from './sesiones.service';
import { CrearOrganizadorDto } from './torneos.dto';

const uuid = new ParseUUIDPipe();

function usuarioCuenta(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }
  return sesion.usuarioId;
}

/**
 * Organizadores aliados y cobro por torneo (`/api/v1/organizadores/*`, Fase 4D):
 * creación de cuenta de organizador sin academia, panel de aliado (progreso hacia
 * torneo gratis, referidas y créditos) y canje de créditos en un torneo pendiente.
 */
@Controller('api/v1/organizadores')
@UseGuards(AutenticadoGuard)
export class OrganizadoresController {
  constructor(private readonly aliados: AliadosService) {}

  @Post()
  crear(@Sesion() sesion: SesionActiva, @Body() cuerpo: CrearOrganizadorDto) {
    return this.aliados.crearOrganizador(usuarioCuenta(sesion), cuerpo);
  }

  @Get(':id/aliado')
  panelAliado(@Sesion() sesion: SesionActiva, @Param('id', uuid) id: string) {
    return this.aliados.panelAliado(usuarioCuenta(sesion), id);
  }

  @Post(':id/torneos/:torneoId/canjear-creditos')
  @HttpCode(HttpStatus.OK)
  canjearCreditos(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('torneoId', uuid) torneoId: string,
  ) {
    return this.aliados.canjearCreditosEnTorneo(usuarioCuenta(sesion), id, torneoId);
  }
}
