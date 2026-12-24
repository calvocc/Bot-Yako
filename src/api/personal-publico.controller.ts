import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CanalIngresoDto } from '../auth/auth.dto';
import { AuthService } from '../auth/auth.service';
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
 * - `POST /:token/ingreso` abre el ingreso por Telegram o WhatsApp: el chat confirma y de una entra.
 *   El intento se consulta y se canjea con las rutas de `/auth/intento`.
 * - `POST /:token/aceptar` requiere sesión activa (admite cualquier cuenta real, incluso si entra desde cara familia).
 */
@Controller('api/v1/personal-invitaciones')
export class PersonalPublicoController {
  constructor(
    private readonly personal: PersonalService,
    private readonly auth: AuthService,
  ) {}

  @Get(':token')
  ver(@Param('token') crudo: string) {
    return this.personal.obtenerInvitacionPublica(validarToken(crudo));
  }

  @Post(':token/ingreso')
  @HttpCode(HttpStatus.CREATED)
  async ingreso(
    @Param('token') crudo: string,
    @Body() cuerpo: CanalIngresoDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) respuesta: Response,
  ) {
    respuesta.setHeader('Cache-Control', 'no-store');
    const { estado, codigo } = await this.personal.obtenerInvitacionPublica(validarToken(crudo));

    if (estado !== 'vigente') throw new ConflictException('Este enlace ya no sirve');

    return this.auth.crearIntentoConInvitacion(codigo, userAgent ?? null, cuerpo.canal);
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
