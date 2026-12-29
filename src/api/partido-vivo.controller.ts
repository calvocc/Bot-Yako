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
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import {
  AjustarParticipantesDto,
  CambiarJugadorDto,
  CerrarPartidoDto,
  ColaboradoresQuery,
  CrearPartidoDto,
  DecidirRepetidoDto,
  EscogerColaboradorDto,
  EventoVivoDto,
  LeerPartidoDto,
  SincronizarVivoDto,
  TiempoVivoDto,
  TitularesDto,
} from './dto';
import { PartidoVivoService } from './partido-vivo.service';
import type { PasoVivo } from './sincronizar-vivo.service';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function padre(sesion: SesionActiva): SesionActiva {
  if (sesion.cara !== 'familia') throw new ForbiddenException('Entra con la cara de familia');

  return sesion;
}

/** Registrar un partido: las mismas rutas para el entrenador y el acudiente escogido. */
@Controller('api/v1/partidos/:partidoId/vivo')
@UseGuards(AutenticadoGuard)
export class PartidoVivoController {
  constructor(private readonly vivo: PartidoVivoService) {}

  @Get()
  estado(@Sesion() sesion: SesionActiva, @Param('partidoId', uuid) id: string) {
    return this.vivo.estado(sesion, id);
  }

  @Put('titulares')
  titulares(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Body() { jugadorIds }: TitularesDto,
  ) {
    return this.vivo.guardarTitulares(sesion, id, jugadorIds);
  }

  @Post('iniciar')
  @HttpCode(HttpStatus.OK)
  iniciar(@Sesion() sesion: SesionActiva, @Param('partidoId', uuid) id: string) {
    return this.vivo.iniciar(sesion, id);
  }

  @Post('despues')
  @HttpCode(HttpStatus.OK)
  despues(@Sesion() sesion: SesionActiva, @Param('partidoId', uuid) id: string) {
    return this.vivo.registrarDespues(sesion, id);
  }

  @Post('tiempos')
  @HttpCode(HttpStatus.OK)
  empezarTiempo(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Body() { numero }: TiempoVivoDto,
  ) {
    return this.vivo.empezarTiempo(sesion, id, numero);
  }

  @Post('tiempos/fin')
  @HttpCode(HttpStatus.OK)
  terminarTiempo(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Body() { numero }: TiempoVivoDto,
  ) {
    return this.vivo.terminarTiempo(sesion, id, numero);
  }

  @Patch('participantes')
  participantes(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Body() cambios: AjustarParticipantesDto,
  ) {
    return this.vivo.ajustarParticipantes(sesion, id, cambios);
  }

  @Post('eventos')
  @HttpCode(HttpStatus.OK)
  registrar(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Body() dato: EventoVivoDto,
  ) {
    return this.vivo.registrarEvento(sesion, id, dato);
  }

  /** Lo guardado sin señal: en orden, y se puede repetir sin que se duplique. */
  @Post('sincronizar')
  @HttpCode(HttpStatus.OK)
  sincronizar(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Body() { pasos }: SincronizarVivoDto,
  ) {
    return this.vivo.sincronizar(sesion, id, pasos as PasoVivo[]);
  }

  @Put('repetidos/:eventoId')
  decidirRepetido(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Param('eventoId', uuid) eventoId: string,
    @Body() { esElMismo }: DecidirRepetidoDto,
  ) {
    return this.vivo.decidirRepetido(sesion, id, eventoId, esElMismo);
  }

  @Patch('eventos/:eventoId')
  cambiarJugador(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Param('eventoId', uuid) eventoId: string,
    @Body() { jugadorId }: CambiarJugadorDto,
  ) {
    return this.vivo.cambiarJugador(sesion, id, eventoId, jugadorId);
  }

  @Delete('eventos/:eventoId')
  borrar(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Param('eventoId', uuid) eventoId: string,
  ) {
    return this.vivo.borrarEvento(sesion, id, eventoId);
  }

  @Post('cerrar')
  @HttpCode(HttpStatus.OK)
  cerrar(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', uuid) id: string,
    @Body() marcador: CerrarPartidoDto,
  ) {
    return this.vivo.cerrar(sesion, id, marcador);
  }

  @Post('reabrir')
  @HttpCode(HttpStatus.OK)
  reabrir(@Sesion() sesion: SesionActiva, @Param('partidoId', uuid) id: string) {
    return this.vivo.reabrir(sesion, id);
  }
}

/** Crear partidos y escoger quién los registra: solo el personal del equipo. */
@Controller('api/v1/equipos/:equipoId')
@UseGuards(AutenticadoGuard)
export class PartidosEquipoController {
  constructor(private readonly vivo: PartidoVivoService) {}

  @Get('nuevo-partido')
  paraCrear(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) id: string) {
    return this.vivo.paraCrear(sesion, id);
  }

  @Post('nuevo-partido/leer')
  @HttpCode(HttpStatus.OK)
  leer(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) id: string,
    @Body() { texto }: LeerPartidoDto,
  ) {
    return this.vivo.leerFrase(sesion, id, texto);
  }

  @Post('partidos')
  crear(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) id: string,
    @Body() datos: CrearPartidoDto,
  ) {
    return this.vivo.crear(sesion, id, datos);
  }

  @Get('colaboradores')
  quienRegistra(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) id: string,
    @Query() { partidoId }: ColaboradoresQuery,
  ) {
    return this.vivo.quienRegistra(sesion, id, partidoId ?? null);
  }

  @Post('colaboradores')
  @HttpCode(HttpStatus.NO_CONTENT)
  escoger(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) id: string,
    @Body() datos: EscogerColaboradorDto,
  ) {
    return this.vivo.escoger(sesion, id, datos);
  }

  @Delete('colaboradores/:colaboradorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  quitar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', uuid) id: string,
    @Param('colaboradorId', uuid) colaboradorId: string,
  ) {
    return this.vivo.quitar(sesion, id, colaboradorId);
  }
}

/** Lo que el entrenador le encargó a un acudiente. */
@Controller('api/v1/familia/registrar')
@UseGuards(AutenticadoGuard)
export class RegistrarFamiliaController {
  constructor(private readonly vivo: PartidoVivoService) {}

  @Get()
  porRegistrar(@Sesion() sesion: SesionActiva) {
    return this.vivo.porRegistrar(padre(sesion).usuarioId);
  }

  @Post('partidos/:partidoId/no-puedo')
  @HttpCode(HttpStatus.NO_CONTENT)
  noPuedoPartido(@Sesion() sesion: SesionActiva, @Param('partidoId', uuid) id: string) {
    return this.vivo.noPuedoPartido(padre(sesion), id);
  }

  @Post('equipos/:equipoId/no-puedo')
  @HttpCode(HttpStatus.NO_CONTENT)
  noPuedoTemporada(@Sesion() sesion: SesionActiva, @Param('equipoId', uuid) id: string) {
    return this.vivo.noPuedoTemporada(padre(sesion), id);
  }
}
