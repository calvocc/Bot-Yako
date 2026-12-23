import {
  Body,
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
import { AcudientesService } from './acudientes.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import type { SesionActiva } from './sesiones.service';

/** 24 bytes en base64url. */
function token(crudo: string): string {
  if (!/^[A-Za-z0-9_-]{32}$/.test(crudo)) throw new NotFoundException('Invitación no encontrada');
  return crudo;
}

/**
 * El enlace que recibe un acudiente (`/api/v1/acudiente-invitaciones/:token`).
 * - `GET /:token` y `POST /:token/ingreso` van sin sesión: todavía no tiene cuenta.
 *   El intento se consulta y se canjea con las rutas de `/auth/intento`.
 * - `POST /:token/aceptar` es para quien ya entró: suma al niño a su cuenta.
 */
@Controller('api/v1/acudiente-invitaciones')
export class AcudientePublicoController {
  constructor(private readonly acudientes: AcudientesService) {}

  @Get(':token')
  ver(@Param('token') crudo: string, @Res({ passthrough: true }) respuesta: Response) {
    respuesta.setHeader('Cache-Control', 'no-store');
    return this.acudientes.ver(token(crudo));
  }

  @Post(':token/ingreso')
  @HttpCode(HttpStatus.CREATED)
  ingreso(
    @Param('token') crudo: string,
    @Body() cuerpo: CanalIngresoDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) respuesta: Response,
  ) {
    respuesta.setHeader('Cache-Control', 'no-store');
    return this.acudientes.abrirIngreso(token(crudo), userAgent ?? null, cuerpo.canal);
  }

  @Post(':token/aceptar')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AutenticadoGuard)
  aceptar(@Sesion() sesion: SesionActiva, @Param('token') crudo: string) {
    if (sesion.equipoInvitadoId) {
      throw new ForbiddenException('Un acceso temporal de invitado no puede aceptar invitaciones');
    }
    return this.acudientes.aceptar(token(crudo), sesion.usuarioId);
  }
}
