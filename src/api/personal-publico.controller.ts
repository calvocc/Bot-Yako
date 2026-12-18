import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PersonalService } from '../personal/personal.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import type { SesionActiva } from './sesiones.service';

function validarToken(crudo: string): string {
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(crudo)) {
    throw new NotFoundException('Invitación no encontrada');
  }
  return crudo;
}

/**
 * Enlace de incorporación de personal a una academia (`/api/v1/personal-invitaciones/:token`).
 * - `GET /:token` es público sin login para mostrar el resumen de la invitación.
 * - `POST /:token/aceptar` requiere sesión activa (admite cualquier cuenta real, incluso si entra desde cara familia).
 */
@Controller('api/v1/personal-invitaciones')
export class PersonalPublicoController {
  constructor(private readonly personal: PersonalService) {}

  @Get(':token')
  ver(@Param('token') crudo: string) {
    return this.personal.obtenerInvitacionPublica(validarToken(crudo));
  }

  @Post(':token/aceptar')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AutenticadoGuard)
  aceptar(@Sesion() sesion: SesionActiva, @Param('token') crudo: string) {
    if (sesion.equipoInvitadoId) {
      throw new ForbiddenException('Un acceso temporal de invitado no puede aceptar invitaciones');
    }
    return this.personal.aceptarPorToken(validarToken(crudo), sesion.usuarioId);
  }
}
