import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { MUNICIPIOS } from '../academias/municipios';
import { AltaAcademiaDto } from '../auth/alta-academia.dto';
import { AltaAcademiaService } from '../auth/alta-academia.service';
import { HEADER_AUTH_SECRETO } from '../auth/codigo-ingreso';
import { SolicitudSitioDto } from './sitio.dto';
import { SitioService } from './sitio.service';

/** Las páginas públicas de Yako (`/api/v1/sitio`): sin sesión y sin datos de nadie. */
@Controller('api/v1/sitio')
export class SitioController {
  constructor(
    private readonly sitio: SitioService,
    private readonly altas: AltaAcademiaService,
  ) {}

  @Get('plan')
  plan() {
    return this.sitio.plan();
  }

  @Get('municipios')
  @Header('Cache-Control', 'public, max-age=86400')
  municipios() {
    return { municipios: MUNICIPIOS };
  }

  @Post('solicitudes')
  @HttpCode(HttpStatus.ACCEPTED)
  solicitar(@Body() cuerpo: SolicitudSitioDto) {
    return this.sitio.solicitar(cuerpo);
  }

  /**
   * Pide crear una academia: nada nace hasta confirmar en el chat. El intento se
   * consulta y se canjea con las rutas de `/auth/intento`.
   */
  @Post('academias')
  @Header('Cache-Control', 'no-store')
  crear(@Body() cuerpo: AltaAcademiaDto, @Headers('user-agent') userAgent?: string) {
    return this.altas.iniciar(cuerpo, userAgent ?? null);
  }

  /** Si al confirmar se creó, o si esa persona ya dirigía una. */
  @Get('academias/:intentoId')
  @Header('Cache-Control', 'no-store')
  resultado(
    @Param('intentoId', new ParseUUIDPipe()) intentoId: string,
    @Headers(HEADER_AUTH_SECRETO) secreto?: string,
  ) {
    return this.altas.resultado(intentoId, secreto ?? '');
  }

  /** Corrige los datos o cambia de chat: ese intento ya no se puede confirmar. */
  @Delete('academias/:intentoId')
  @Header('Cache-Control', 'no-store')
  anular(
    @Param('intentoId', new ParseUUIDPipe()) intentoId: string,
    @Headers(HEADER_AUTH_SECRETO) secreto?: string,
  ) {
    return this.altas.anular(intentoId, secreto ?? '');
  }
}
