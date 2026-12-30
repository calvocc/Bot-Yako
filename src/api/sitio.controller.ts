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
import { AltaFamiliaService } from '../familias/alta-familia.service';
import { AltaConCodigoDto, AltaEquipoFamiliaDto } from '../familias/familias.dto';
import { FamiliasService } from '../familias/familias.service';
import { SolicitudSitioDto } from './sitio.dto';
import { SitioService } from './sitio.service';

/** Las páginas públicas de Yako (`/api/v1/sitio`): sin sesión y sin datos de nadie. */
@Controller('api/v1/sitio')
export class SitioController {
  constructor(
    private readonly sitio: SitioService,
    private readonly altas: AltaAcademiaService,
    private readonly altasFamilia: AltaFamiliaService,
    private readonly familias: FamiliasService,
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

  // --- Familias ---------------------------------------------------------

  /** Días gratis y precios de los planes de familia. */
  @Get('familias/plan')
  planesDeFamilia() {
    return this.familias.planes();
  }

  /** De qué equipo es el código y quién invita. Ningún niño. */
  @Get('equipos/:codigo')
  @Header('Cache-Control', 'no-store')
  invitacion(@Param('codigo') codigo: string) {
    return this.familias.invitacion(codigo);
  }

  @Post('familias')
  @Header('Cache-Control', 'no-store')
  crearEquipo(@Body() cuerpo: AltaEquipoFamiliaDto, @Headers('user-agent') userAgent?: string) {
    return this.altasFamilia.crearEquipo(cuerpo, userAgent ?? null);
  }

  @Post('familias/codigo')
  @Header('Cache-Control', 'no-store')
  entrarConCodigo(@Body() cuerpo: AltaConCodigoDto, @Headers('user-agent') userAgent?: string) {
    return this.altasFamilia.entrarConCodigo(cuerpo, userAgent ?? null);
  }

  @Get('familias/:intentoId')
  @Header('Cache-Control', 'no-store')
  resultadoFamilia(
    @Param('intentoId', new ParseUUIDPipe()) intentoId: string,
    @Headers(HEADER_AUTH_SECRETO) secreto?: string,
  ) {
    return this.altasFamilia.resultado(intentoId, secreto ?? '');
  }

  @Delete('familias/:intentoId')
  @Header('Cache-Control', 'no-store')
  anularFamilia(
    @Param('intentoId', new ParseUUIDPipe()) intentoId: string,
    @Headers(HEADER_AUTH_SECRETO) secreto?: string,
  ) {
    return this.altasFamilia.anular(intentoId, secreto ?? '');
  }
}
