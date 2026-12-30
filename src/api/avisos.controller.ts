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
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AvisosFamiliasService } from '../familias/avisos-familias.service';
import type { JugadorActivo } from './accesos-jugador.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { AvisosService, TOPE_CAMPANA } from './avisos.service';
import { AvisosStaffService } from './avisos-staff.service';
import {
  AjusteAvisoStaffDto,
  AjustesAvisosDto,
  AvisosStaffQuery,
  AvisosVistosDto,
  MuroQuery,
} from './dto';
import { Jugador, JugadorGuard } from './jugador.guard';
import type { SesionActiva } from './sesiones.service';

/** Los avisos de Comunidad del acudiente, y qué quiere recibir por Telegram. */
@Controller('api/v1/familia/avisos')
@UseGuards(AutenticadoGuard)
export class AvisosFamiliaController {
  constructor(
    private readonly avisos: AvisosService,
    private readonly equiposFamilia: AvisosFamiliasService,
  ) {}

  @Get()
  async listar(@Sesion() sesion: SesionActiva, @Query() query: MuroQuery) {
    const usuarioId = padre(sesion);
    const [pagina, equipos] = await Promise.all([
      this.avisos.listar({ usuarioId }, query.antesDe),
      // Son pocos: van todos con la primera página.
      query.antesDe ? [] : this.equiposFamilia.enLaCampana(usuarioId),
    ]);

    return { ...pagina, equipos };
  }

  /** El número de la campana. */
  @Get('sin-ver')
  async sinVer(@Sesion() sesion: SesionActiva) {
    const usuarioId = padre(sesion);
    const [{ sinVer }, equipos] = await Promise.all([
      this.avisos.sinVer({ usuarioId }),
      this.equiposFamilia.enLaCampana(usuarioId),
    ]);

    return { sinVer: Math.min(TOPE_CAMPANA, sinVer + equipos.filter((e) => e.nuevo).length) };
  }

  @Post('vistos')
  @HttpCode(HttpStatus.NO_CONTENT)
  async vistos(@Sesion() sesion: SesionActiva, @Body() cuerpo: AvisosVistosDto): Promise<void> {
    const usuarioId = padre(sesion);
    const hasta = new Date(cuerpo.hasta);
    await Promise.all([
      this.avisos.marcarVistos({ usuarioId }, hasta),
      this.equiposFamilia.marcarVistos(usuarioId, hasta),
    ]);
  }

  @Get('ajustes')
  ajustes(@Sesion() sesion: SesionActiva) {
    return this.avisos.ajustes(padre(sesion));
  }

  @Put('ajustes')
  guardarAjustes(@Sesion() sesion: SesionActiva, @Body() cuerpo: AjustesAvisosDto) {
    return this.avisos.guardarAjustes(padre(sesion), cuerpo);
  }
}

/** Los avisos del niño: los ve en Yako, sin Telegram y sin quién reaccionó. */
@Controller('api/v1/jugador/avisos')
@UseGuards(JugadorGuard)
export class AvisosJugadorController {
  constructor(private readonly avisos: AvisosService) {}

  @Get()
  listar(@Jugador() jugador: JugadorActivo, @Query() query: MuroQuery) {
    return this.avisos.listar({ personaId: jugador.personaId }, query.antesDe);
  }

  @Get('sin-ver')
  sinVer(@Jugador() jugador: JugadorActivo) {
    return this.avisos.sinVer({ personaId: jugador.personaId });
  }

  @Post('vistos')
  @HttpCode(HttpStatus.NO_CONTENT)
  vistos(@Jugador() jugador: JugadorActivo, @Body() cuerpo: AvisosVistosDto): Promise<void> {
    return this.avisos.marcarVistos({ personaId: jugador.personaId }, new Date(cuerpo.hasta));
  }
}

/** Los avisos del personal: cada quien ve lo de sus equipos y sus permisos. */
@Controller('api/v1/academias/:academiaId/avisos')
@UseGuards(AutenticadoGuard)
export class AvisosStaffController {
  constructor(private readonly avisos: AvisosStaffService) {}

  @Get()
  listar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', ParseUUIDPipe) academiaId: string,
    @Query() query: AvisosStaffQuery,
  ) {
    return this.avisos.listar(staff(sesion), academiaId, query);
  }

  /** El número de la campana. */
  @Get('sin-ver')
  sinVer(@Sesion() sesion: SesionActiva, @Param('academiaId', ParseUUIDPipe) academiaId: string) {
    return this.avisos.sinVer(staff(sesion), academiaId);
  }

  @Post('vistos')
  @HttpCode(HttpStatus.NO_CONTENT)
  vistos(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', ParseUUIDPipe) academiaId: string,
    @Body() cuerpo: AvisosVistosDto,
  ): Promise<void> {
    return this.avisos.marcarVistos(staff(sesion), academiaId, new Date(cuerpo.hasta));
  }

  @Get('ajustes')
  ajustes(@Sesion() sesion: SesionActiva, @Param('academiaId', ParseUUIDPipe) academiaId: string) {
    return this.avisos.ajustes(staff(sesion), academiaId);
  }

  @Put('ajustes')
  guardarAjuste(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', ParseUUIDPipe) academiaId: string,
    @Body() { id, activo }: AjusteAvisoStaffDto,
  ) {
    return this.avisos.guardarAjuste(staff(sesion), academiaId, id, activo);
  }
}

function staff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia para ver esto');
  }

  return sesion.usuarioId;
}

function padre(sesion: SesionActiva): string {
  if (sesion.cara !== 'familia') {
    throw new ForbiddenException('Entra como acudiente para ver esto');
  }

  return sesion.usuarioId;
}
