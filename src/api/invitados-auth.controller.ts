import { Body, Controller, Headers, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { TypedConfigService } from '../config/config.service';
import { CanjearInvitadoDto } from './dto';
import { InvitadosService } from './invitados.service';
import { cookieSesion } from './sesion';

/**
 * Canje de un enlace temporal de invitado por una sesión de solo lectura
 * limitada a un único equipo (`/api/v1/auth/invitado`). No lleva guard porque
 * precisamente es el punto de entrada de ese enlace.
 */
@Controller('api/v1/auth')
export class InvitadosAuthController {
  constructor(
    private readonly invitados: InvitadosService,
    private readonly config: TypedConfigService,
  ) {}

  @Post('invitado')
  @HttpCode(HttpStatus.OK)
  async canjear(
    @Body() cuerpo: CanjearInvitadoDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) respuesta: Response,
  ) {
    const { token, sesion, equipo } = await this.invitados.canjear(
      cuerpo.token,
      userAgent?.slice(0, 200) ?? null,
    );

    respuesta.setHeader(
      'Set-Cookie',
      cookieSesion(token, sesion.venceEn, this.config.esProduccion),
    );

    return {
      token,
      equipo,
      venceEn: sesion.venceEn.toISOString(),
    };
  }
}
