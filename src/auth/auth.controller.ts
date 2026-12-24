import {
  Body,
  type CallHandler,
  Controller,
  Delete,
  type ExecutionContext,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Injectable,
  type NestInterceptor,
  Param,
  Post,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { AutenticadoGuard, Sesion } from '../api/autenticado.guard';
import { cookieSesion } from '../api/sesion';
import type { SesionActiva } from '../api/sesiones.service';
import { TypedConfigService } from '../config/config.service';
import {
  CambiarCaraDto,
  CanjearIntentoDto,
  ConectarChatDto,
  CrearIntentoDto,
  VerificarIngresoPasskeyDto,
  VerificarRegistroPasskeyDto,
} from './auth.dto';
import { AuthService } from './auth.service';
import { ChatsService } from './chats.service';
import { HEADER_AUTH_SECRETO } from './codigo-ingreso';
import { PasskeysService } from './passkeys.service';

/** Evita que proxies o navegadores almacenen tokens, secretos o retos de auth. */
@Injectable()
class SinCacheInterceptor implements NestInterceptor {
  intercept(contexto: ExecutionContext, siguiente: CallHandler): Observable<unknown> {
    const respuesta = contexto.switchToHttp().getResponse<Response>();
    respuesta.setHeader('Cache-Control', 'no-store');
    respuesta.setHeader('Pragma', 'no-cache');
    return siguiente.handle();
  }
}

/**
 * Endpoints de ingreso sin contraseña (Telegram o WhatsApp) y
 * passkeys WebAuthn (huella / Face ID) en `/api/v1/auth/*`.
 */
@Controller('api/v1/auth')
@UseInterceptors(SinCacheInterceptor)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passkeys: PasskeysService,
    private readonly chats: ChatsService,
    private readonly config: TypedConfigService,
  ) {}

  @Get('canales')
  canales() {
    return this.auth.canales();
  }

  @Post('intento')
  @HttpCode(HttpStatus.CREATED)
  crearIntento(
    @Body() cuerpo: CrearIntentoDto,
    @Headers('user-agent') userAgent: string | undefined,
  ) {
    return this.auth.crearIntento({
      canal: cuerpo.canal,
      dispositivo: cuerpo.dispositivo ?? userAgent ?? null,
    });
  }

  @Get('intento/:intentoId')
  consultarIntento(
    @Param('intentoId') intentoId: string,
    @Headers(HEADER_AUTH_SECRETO) secreto: string | undefined,
  ) {
    return this.auth.consultarIntento(intentoId, secreto ?? '');
  }

  @Post('intento/:intentoId/canjear')
  @HttpCode(HttpStatus.OK)
  async canjearIntento(
    @Param('intentoId') intentoId: string,
    @Body() cuerpo: CanjearIntentoDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) respuesta: Response,
  ) {
    const sesion = await this.auth.canjearIntento(
      intentoId,
      cuerpo.secreto,
      cuerpo.cara,
      cuerpo.dispositivo ?? userAgent ?? null,
    );

    respuesta.setHeader(
      'Set-Cookie',
      cookieSesion(sesion.token, new Date(sesion.venceEn), this.config.esProduccion),
    );

    return sesion;
  }

  @Post('cambiar-cara')
  @UseGuards(AutenticadoGuard)
  @HttpCode(HttpStatus.OK)
  async cambiarCara(
    @Sesion() sesionActual: SesionActiva,
    @Body() cuerpo: CambiarCaraDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) respuesta: Response,
  ) {
    const nueva = await this.auth.cambiarCara(sesionActual, cuerpo.cara, userAgent ?? null);

    respuesta.setHeader(
      'Set-Cookie',
      cookieSesion(nueva.token, new Date(nueva.venceEn), this.config.esProduccion),
    );

    return nueva;
  }

  @Get('chats')
  @UseGuards(AutenticadoGuard)
  listarChats(@Sesion() sesion: SesionActiva) {
    return this.chats.listar(sesion);
  }

  @Post('chats/conexion')
  @UseGuards(AutenticadoGuard)
  @HttpCode(HttpStatus.CREATED)
  conectarChat(
    @Sesion() sesion: SesionActiva,
    @Body() cuerpo: ConectarChatDto,
    @Headers('user-agent') userAgent: string | undefined,
  ) {
    return this.chats.iniciar(sesion, cuerpo.canal, userAgent ?? null);
  }

  @Get('chats/conexion/:conexionId')
  @UseGuards(AutenticadoGuard)
  consultarConexion(@Sesion() sesion: SesionActiva, @Param('conexionId') conexionId: string) {
    return this.chats.consultar(sesion, conexionId);
  }

  @Delete('chats/whatsapp')
  @UseGuards(AutenticadoGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  quitarWhatsapp(@Sesion() sesion: SesionActiva): Promise<void> {
    return this.chats.quitarWhatsapp(sesion);
  }

  @Post('passkey/registro/opciones')
  @UseGuards(AutenticadoGuard)
  @HttpCode(HttpStatus.OK)
  opcionesRegistroPasskey(@Sesion() sesion: SesionActiva) {
    return this.passkeys.opcionesRegistro(sesion);
  }

  @Post('passkey/registro/verificar')
  @UseGuards(AutenticadoGuard)
  @HttpCode(HttpStatus.CREATED)
  verificarRegistroPasskey(
    @Sesion() sesion: SesionActiva,
    @Body() cuerpo: VerificarRegistroPasskeyDto,
    @Headers('user-agent') userAgent: string | undefined,
  ) {
    return this.passkeys.verificarRegistro(sesion, {
      retoId: cuerpo.retoId,
      respuesta: cuerpo.respuesta,
      dispositivo: cuerpo.dispositivo ?? userAgent ?? null,
    });
  }

  @Post('passkey/ingreso/opciones')
  @HttpCode(HttpStatus.OK)
  opcionesIngresoPasskey() {
    return this.passkeys.opcionesIngreso();
  }

  @Post('passkey/ingreso/verificar')
  @HttpCode(HttpStatus.OK)
  async verificarIngresoPasskey(
    @Body() cuerpo: VerificarIngresoPasskeyDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) respuesta: Response,
  ) {
    const sesion = await this.passkeys.verificarIngreso({
      retoId: cuerpo.retoId,
      respuesta: cuerpo.respuesta,
      cara: cuerpo.cara,
      dispositivo: cuerpo.dispositivo ?? userAgent ?? null,
    });

    respuesta.setHeader(
      'Set-Cookie',
      cookieSesion(sesion.token, new Date(sesion.venceEn), this.config.esProduccion),
    );

    return sesion;
  }

  @Get('passkeys')
  @UseGuards(AutenticadoGuard)
  listarPasskeys(@Sesion() sesion: SesionActiva) {
    return this.passkeys.listar(sesion);
  }

  @Delete('passkeys/:passkeyId')
  @UseGuards(AutenticadoGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  eliminarPasskey(
    @Sesion() sesion: SesionActiva,
    @Param('passkeyId') passkeyId: string,
  ): Promise<void> {
    return this.passkeys.eliminar(sesion, passkeyId);
  }
}
