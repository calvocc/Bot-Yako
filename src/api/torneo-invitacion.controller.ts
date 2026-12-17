import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { TorneosService } from '../torneos/torneos.service';
import { ResponderInvitacionDto } from './torneos.dto';

/** El token del enlace personal: 24 bytes en base64url. */
function token(crudo: string): string {
  if (!/^[A-Za-z0-9_-]{32}$/.test(crudo)) throw new NotFoundException('Invitación no encontrada');
  return crudo;
}

/**
 * Enlace personal de la invitación a un torneo (`/api/v1/torneo-invitaciones/:token`).
 * Sin guard: lo abre el contacto del equipo invitado, que puede no tener
 * cuenta. Solo muestra lo del paso 1 y deja aceptar o rechazar; confirmar
 * lo hace siempre el organizador o su staff.
 */
@Controller('api/v1/torneo-invitaciones')
export class TorneoInvitacionController {
  constructor(private readonly torneos: TorneosService) {}

  @Get(':token')
  ver(@Param('token') crudo: string) {
    return this.torneos.verInvitacion(token(crudo));
  }

  @Post(':token/responder')
  @HttpCode(HttpStatus.OK)
  responder(@Param('token') crudo: string, @Body() cuerpo: ResponderInvitacionDto) {
    return this.torneos.responderInvitacion(token(crudo), cuerpo.aceptar);
  }
}
