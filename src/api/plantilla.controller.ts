import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { EquiposPanelService } from './equipos-panel.service';
import {
  AgregarJugadorDto,
  ArchivarEquipoDto,
  CrearEquipoDto,
  EditarEquipoDto,
  EditarNinoDto,
  LoteJugadoresDto,
  RevisarListaDto,
  TraerJugadoresDto,
} from './plantilla.dto';
import { PlantillaService } from './plantilla.service';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function staff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }
  return sesion.usuarioId;
}

/**
 * Armar la academia desde el panel. Los equipos los maneja quien los tiene
 * todos a cargo (`equipos_editar`); los jugadores, quien edita ese equipo. La
 * regla está en cada servicio.
 */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class PlantillaController {
  constructor(
    private readonly equipos: EquiposPanelService,
    private readonly plantilla: PlantillaService,
  ) {}

  @Get('academias/:academiaId/opciones-equipo')
  opciones(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    return this.equipos.opciones(staff(sesion), academiaId);
  }

  @Post('academias/:academiaId/equipos')
  crearEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: CrearEquipoDto,
  ) {
    return this.equipos.crear(staff(sesion), academiaId, cuerpo);
  }

  @Get('academias/:academiaId/equipos/archivados')
  archivados(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    return this.equipos.archivados(staff(sesion), academiaId);
  }

  @Get('academias/:academiaId/equipos/:equipoId/configuracion')
  configuracion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
  ) {
    return this.equipos.configuracion(staff(sesion), academiaId, equipoId);
  }

  @Patch('academias/:academiaId/equipos/:equipoId/configuracion')
  editarEquipo(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: EditarEquipoDto,
  ) {
    return this.equipos.editar(staff(sesion), academiaId, equipoId, cuerpo);
  }

  @Get('academias/:academiaId/equipos/:equipoId/archivar')
  paraArchivar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
  ) {
    return this.equipos.paraArchivar(staff(sesion), academiaId, equipoId);
  }

  @Post('academias/:academiaId/equipos/:equipoId/archivar')
  @HttpCode(200)
  archivar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: ArchivarEquipoDto,
  ) {
    return this.equipos.archivar(staff(sesion), academiaId, equipoId, cuerpo);
  }

  @Post('academias/:academiaId/equipos/:equipoId/recuperar')
  @HttpCode(200)
  recuperar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('equipoId', uuid) equipoId: string,
  ) {
    return this.equipos.recuperar(staff(sesion), academiaId, equipoId);
  }

  @Post('equipos/:equipoId/jugadores')
  agregar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: AgregarJugadorDto,
  ) {
    return this.plantilla.agregar(staff(sesion), equipoId, cuerpo);
  }

  @Post('equipos/:equipoId/jugadores/revisar')
  @HttpCode(200)
  revisar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: RevisarListaDto,
  ) {
    return this.plantilla.revisar(staff(sesion), equipoId, cuerpo.texto);
  }

  @Post('equipos/:equipoId/jugadores/lote')
  @HttpCode(200)
  agregarVarios(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: LoteJugadoresDto,
  ) {
    return this.plantilla.agregarVarios(staff(sesion), equipoId, cuerpo.jugadores);
  }

  @Get('equipos/:equipoId/jugadores/disponibles')
  disponibles(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) equipoId: string) {
    return this.plantilla.disponibles(staff(sesion), equipoId);
  }

  @Post('equipos/:equipoId/jugadores/traer')
  @HttpCode(200)
  traer(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Body() cuerpo: TraerJugadoresDto,
  ) {
    return this.plantilla.traer(staff(sesion), equipoId, cuerpo.personaIds);
  }

  @Get('equipos/:equipoId/jugadores/salieron')
  salieron(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) equipoId: string) {
    return this.plantilla.salieron(staff(sesion), equipoId);
  }

  @Delete('equipos/:equipoId/jugadores/:jugadorId')
  @HttpCode(204)
  async sacar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param('jugadorId', uuid) jugadorId: string,
  ): Promise<void> {
    await this.plantilla.sacar(staff(sesion), equipoId, jugadorId);
  }

  @Post('equipos/:equipoId/jugadores/:jugadorId/devolver')
  @HttpCode(200)
  devolver(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) equipoId: string,
    @Param('jugadorId', uuid) jugadorId: string,
  ) {
    return this.plantilla.devolver(staff(sesion), equipoId, jugadorId);
  }

  @Get('academias/:academiaId/ninos/:personaId/edicion')
  edicion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
  ) {
    return this.plantilla.edicion(staff(sesion), academiaId, personaId);
  }

  @Patch('academias/:academiaId/ninos/:personaId')
  editarNino(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personaId', uuid) personaId: string,
    @Body() cuerpo: EditarNinoDto,
  ) {
    return this.plantilla.editar(staff(sesion), academiaId, personaId, cuerpo);
  }
}
