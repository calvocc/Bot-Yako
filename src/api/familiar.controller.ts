import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ComunidadFotosService, type VisorDeNino } from '../comunidad/comunidad-fotos.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { DenunciarFotoDto } from './comunidad-fotos.dto';
import {
  EnlaceJugadorDto,
  EntrarFamiliarDto,
  InvitarFamiliarDto,
  MuroQuery,
  QuitarFamiliarDto,
  ReaccionDto,
} from './dto';
import { Familiar, FamiliarGuard } from './familiar.guard';
import { type FamiliarActivo, FamiliaresInvitadosService } from './familiares-invitados.service';
import { enviarFoto } from './fotos.controller';
import { MuroService } from './muro.service';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

/** Los familiares que la familia invita a seguir a su hijo. */
@Controller('api/v1/familia/hijos/:personaId/familiares')
@UseGuards(AutenticadoGuard)
export class FamiliaresFamiliaController {
  constructor(private readonly familiares: FamiliaresInvitadosService) {}

  @Get()
  listar(@Sesion() sesion: SesionActiva, @Param('personaId', uuid) personaId: string) {
    return this.familiares.listar(padre(sesion), personaId);
  }

  @Post()
  invitar(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: InvitarFamiliarDto,
  ) {
    return this.familiares.invitar(padre(sesion), personaId, {
      nombre: cuerpo.nombre,
      parentesco: cuerpo.parentesco,
    });
  }

  @Post(':invitadoId/enlace')
  renovarEnlace(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('invitadoId', uuid) invitadoId: string,
  ) {
    return this.familiares.renovarEnlace(padre(sesion), personaId, invitadoId);
  }

  @Delete(':invitadoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async quitar(
    @Sesion() sesion: SesionActiva,
    @Param('personaId', uuid) personaId: string,
    @Param('invitadoId', uuid) invitadoId: string,
  ): Promise<void> {
    await this.familiares.quitar(padre(sesion), personaId, invitadoId);
  }
}

/** Los mismos familiares, vistos por la academia: puede quitarlos, pero no invitar. */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class FamiliaresAcademiaController {
  constructor(
    private readonly familiares: FamiliaresInvitadosService,
    private readonly acceso: AccesoService,
  ) {}

  @Get('equipos/:equipoId/muro/familiares')
  async deEquipo(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) equipoId: string) {
    staff(sesion);
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'viewer');

    return { familiares: await this.familiares.deEquipo(equipoId) };
  }

  /** `POST` y no `DELETE`: lleva el motivo que verá la familia. */
  @Post('academias/:academiaId/ninos/:personaId/familiares/:invitadoId/quitar')
  @HttpCode(HttpStatus.NO_CONTENT)
  async quitar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Param('invitadoId', uuid) invitadoId: string,
    @Body() cuerpo: QuitarFamiliarDto,
  ): Promise<void> {
    const usuarioId = staff(sesion);
    // Protege a los niños: se puede aunque la academia esté en solo lectura por no pagar.
    await this.acceso.exigirAccesoNino(usuarioId, academiaId, personaId, 'ninos_editar');
    await this.familiares.quitarPorAcademia({
      academiaId,
      personaId,
      invitadoId,
      usuarioId,
      motivo: cuerpo.motivo,
    });
  }
}

/** La puerta del familiar invitado: sin guard, porque aún no hay sesión. */
@Controller('api/v1/auth/familiar')
export class FamiliarAuthController {
  constructor(private readonly familiares: FamiliaresInvitadosService) {}

  /** Quién lo invita y a seguir a quién, sin gastar el enlace. */
  @Post('vista')
  @HttpCode(HttpStatus.OK)
  vista(@Body() cuerpo: EnlaceJugadorDto) {
    return this.familiares.vistaPrevia(cuerpo.token);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  canjear(@Body() cuerpo: EntrarFamiliarDto) {
    return this.familiares.canjear(cuerpo.token);
  }
}

/**
 * Lo que ve un familiar invitado (`/api/v1/familiar/*`): el muro de su niño, el
 * marcador y las fotos del equipo. A quién sigue sale de su sesión. No hay ruta
 * para el muro de otro niño, ni para fichas, estadísticas o pagos.
 */
@Controller('api/v1/familiar')
@UseGuards(FamiliarGuard)
export class FamiliarController {
  constructor(
    private readonly familiares: FamiliaresInvitadosService,
    private readonly muro: MuroService,
    private readonly fotos: ComunidadFotosService,
  ) {}

  @Get('yo')
  yo(@Familiar() familiar: FamiliarActivo) {
    return this.familiares.yo(familiar);
  }

  @Get('equipos/:equipoId/muro')
  async verMuro(
    @Familiar() familiar: FamiliarActivo,
    @Param('equipoId', uuid) equipoId: string,
    @Query() query: MuroQuery,
  ) {
    await this.familiares.exigirEquipo(familiar.personaId, equipoId);
    return this.muro.deEquipo(equipoId, visor(familiar), query.antesDe);
  }

  @Get('equipos/:equipoId/muro/partidos/:partidoId')
  async partido(
    @Familiar() familiar: FamiliarActivo,
    @Param('equipoId', uuid) equipoId: string,
    @Param('partidoId', uuid) partidoId: string,
  ) {
    await this.familiares.exigirEquipo(familiar.personaId, equipoId);
    return this.muro.partido(equipoId, partidoId, visor(familiar));
  }

  @Put('equipos/:equipoId/muro/publicaciones/:publicacionId/reaccion')
  async reaccionar(
    @Familiar() familiar: FamiliarActivo,
    @Param('equipoId', uuid) equipoId: string,
    @Param('publicacionId', uuid) publicacionId: string,
    @Body() cuerpo: ReaccionDto,
  ) {
    await this.familiares.exigirEquipo(familiar.personaId, equipoId);
    return this.muro.reaccionar(equipoId, publicacionId, cuerpo.tipo, visor(familiar));
  }

  @Get('partidos/:partidoId/fotos')
  fotosPartido(@Familiar() familiar: FamiliarActivo, @Param('partidoId', uuid) partidoId: string) {
    return this.fotos.listarFotosDePartidoDeNino(visor(familiar), partidoId);
  }

  @Get('fotos/:fotoId')
  async foto(
    @Familiar() familiar: FamiliarActivo,
    @Param('fotoId', uuid) fotoId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    enviarFoto(respuesta, await this.fotos.obtenerBinarioFotoDeNino(familiar.personaId, fotoId));
  }

  @Put('fotos/:fotoId/reaccion')
  reaccionarFoto(
    @Familiar() familiar: FamiliarActivo,
    @Param('fotoId', uuid) fotoId: string,
    @Body() cuerpo: ReaccionDto,
  ) {
    return this.fotos.reaccionarFotoDeNino(visor(familiar), fotoId, cuerpo.tipo);
  }

  @Post('fotos/:fotoId/denunciar')
  @HttpCode(HttpStatus.CREATED)
  denunciarFoto(
    @Familiar() familiar: FamiliarActivo,
    @Param('fotoId', uuid) fotoId: string,
    @Body() cuerpo: DenunciarFotoDto,
  ) {
    return this.fotos.denunciarFotoDeNino(visor(familiar), fotoId, {
      motivo: cuerpo.motivo,
      detalle: cuerpo.detalle,
    });
  }

  @Post('salir')
  @HttpCode(HttpStatus.NO_CONTENT)
  async salir(@Familiar() familiar: FamiliarActivo): Promise<void> {
    await this.familiares.salir(familiar.invitadoId);
  }
}

const visor = ({ invitadoId, personaId }: FamiliarActivo) =>
  ({ cara: 'invitado', invitadoId, personaId }) satisfies VisorDeNino;

function padre(sesion: SesionActiva): string {
  if (sesion.cara !== 'familia') throw new ForbiddenException('Entra con la cara de familia');

  return sesion.usuarioId;
}

/** El invitado temporal de la academia tampoco entra acá. */
function staff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }

  return sesion.usuarioId;
}
