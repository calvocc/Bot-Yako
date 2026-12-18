import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ForbiddenException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CalendarioService } from '../torneos/calendario.service';
import { AcademiaInvitadaService } from '../torneos/invitada.service';
import { TorneosService } from '../torneos/torneos.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import type { SesionActiva } from './sesiones.service';
import {
  ResponderInvitacionDto,
  UnirseInvitadaPorInvitacionDto,
  VincularEquiposDto,
} from './torneos.dto';

/** El token del enlace personal: 24 bytes en base64url. */
function token(crudo: string): string {
  if (!/^[A-Za-z0-9_-]{32}$/.test(crudo)) throw new NotFoundException('Invitación no encontrada');
  return crudo;
}

/** Elegir equipos se hace con la cara de academia. */
function admin(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }
  return sesion.usuarioId;
}

/**
 * Enlace personal de la invitación a un torneo (`/api/v1/torneo-invitaciones/:token`).
 * Sin guard: lo abre el contacto del equipo invitado, que puede no tener
 * cuenta. Solo muestra lo del paso 1 y deja aceptar o rechazar; confirmar
 * lo hace siempre el organizador o su staff.
 *
 * Elegir los equipos de Yako que juegan (`.../equipos`) sí pide sesión de
 * admin de la academia invitada: el token es la llave del torneo, la sesión
 * la de los equipos.
 */
@Controller('api/v1/torneo-invitaciones')
export class TorneoInvitacionController {
  constructor(
    private readonly torneos: TorneosService,
    private readonly calendarios: CalendarioService,
    private readonly invitada: AcademiaInvitadaService,
  ) {}

  @Get(':token')
  ver(@Param('token') crudo: string) {
    return this.torneos.verInvitacion(token(crudo));
  }

  @Post(':token/responder')
  @HttpCode(HttpStatus.OK)
  responder(@Param('token') crudo: string, @Body() cuerpo: ResponderInvitacionDto) {
    return this.torneos.responderInvitacion(token(crudo), cuerpo.aceptar);
  }

  @Get(':token/equipos')
  @UseGuards(AutenticadoGuard)
  equipos(@Sesion() sesion: SesionActiva, @Param('token') crudo: string) {
    return this.calendarios.equiposDeInvitacion(admin(sesion), token(crudo));
  }

  @Post(':token/equipos')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AutenticadoGuard)
  vincular(
    @Sesion() sesion: SesionActiva,
    @Param('token') crudo: string,
    @Body() cuerpo: VincularEquiposDto,
  ) {
    return this.calendarios.vincularEquipos(admin(sesion), token(crudo), cuerpo);
  }

  @Post(':token/unirse-invitada')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(AutenticadoGuard)
  unirseInvitada(
    @Sesion() sesion: SesionActiva,
    @Param('token') crudo: string,
    @Body() cuerpo: UnirseInvitadaPorInvitacionDto,
  ) {
    return this.invitada.unirsePorInvitacion(admin(sesion), token(crudo), cuerpo);
  }
}
