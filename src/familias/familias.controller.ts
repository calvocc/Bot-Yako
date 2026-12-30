import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AutenticadoGuard, Sesion } from '../api/autenticado.guard';
import { PartidoVivoService } from '../api/partido-vivo.service';
import type { SesionActiva } from '../api/sesiones.service';
import {
  CodigoActivoDto,
  CrearEquipoFamiliaDto,
  EditarNinoFamiliaDto,
  FormatoFamiliaDto,
  JuntarEquiposDto,
  NinoFamiliaDto,
  PartidoFamiliaDto,
  PlanFamiliaDto,
  SolicitudFamiliaDto,
  SumarDto,
} from './familias.dto';
import { FamiliasService } from './familias.service';
import { JuntarEquiposService } from './juntar-equipos.service';

const id = () => new ParseUUIDPipe();

/** Los equipos que arman las familias (`/api/v1/familias`): con cualquier cuenta de Yako. */
@Controller('api/v1/familias')
@UseGuards(AutenticadoGuard)
export class FamiliasController {
  constructor(
    private readonly familias: FamiliasService,
    private readonly juntarEquipos: JuntarEquiposService,
    private readonly vivo: PartidoVivoService,
  ) {}

  @Get('equipos')
  misEquipos(@Sesion() sesion: SesionActiva) {
    return this.familias.misEquipos(sesion);
  }

  @Post('equipos')
  crear(@Sesion() sesion: SesionActiva, @Body() datos: CrearEquipoFamiliaDto) {
    return this.familias.crear(sesion, datos);
  }

  @Get('equipos/:equipoId')
  equipo(@Sesion() sesion: SesionActiva, @Param('equipoId', id()) equipoId: string) {
    return this.familias.equipo(sesion, equipoId);
  }

  @Patch('equipos/:equipoId')
  async editar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Body() datos: FormatoFamiliaDto,
  ) {
    await this.familias.editarEquipo(sesion, equipoId, datos);

    return this.familias.equipo(sesion, equipoId);
  }

  // --- La lista ---------------------------------------------------------

  @Post('equipos/:equipoId/ninos')
  agregarNino(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Body() datos: NinoFamiliaDto,
  ) {
    return this.familias.agregarNino(sesion, equipoId, datos);
  }

  @Patch('equipos/:equipoId/ninos/:jugadorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  editarNino(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('jugadorId', id()) jugadorId: string,
    @Body() datos: EditarNinoFamiliaDto,
  ) {
    return this.familias.editarNino(sesion, equipoId, jugadorId, datos);
  }

  /** Su familia lo saca y no queda ni el nombre; el dueño saca a los que no tienen familia. */
  @Delete('equipos/:equipoId/ninos/:jugadorId')
  @HttpCode(HttpStatus.NO_CONTENT)
  sacarNino(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('jugadorId', id()) jugadorId: string,
  ) {
    return this.familias.sacarNino(sesion, equipoId, jugadorId);
  }

  @Get('equipos/:equipoId/ninos/:jugadorId/cifras')
  cifras(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('jugadorId', id()) jugadorId: string,
  ) {
    return this.familias.cifras(sesion, equipoId, jugadorId);
  }

  /** El dueño quita a la familia que confirmó por error. El niño sigue en la lista. */
  @Delete('equipos/:equipoId/ninos/:jugadorId/familia')
  @HttpCode(HttpStatus.NO_CONTENT)
  quitarFamilia(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('jugadorId', id()) jugadorId: string,
  ) {
    return this.familias.quitarFamilia(sesion, equipoId, { jugadorId });
  }

  @Put('equipos/:equipoId/plan')
  @HttpCode(HttpStatus.NO_CONTENT)
  cambiarPlan(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Body() { jugadorId, plan }: PlanFamiliaDto,
  ) {
    return this.familias.cambiarPlan(sesion, equipoId, jugadorId, plan);
  }

  // --- El código --------------------------------------------------------

  @Get('equipos/:equipoId/codigo')
  codigo(@Sesion() sesion: SesionActiva, @Param('equipoId', id()) equipoId: string) {
    return this.familias.codigo(sesion, equipoId);
  }

  @Post('equipos/:equipoId/codigo')
  cambiarCodigo(@Sesion() sesion: SesionActiva, @Param('equipoId', id()) equipoId: string) {
    return this.familias.cambiarCodigo(sesion, equipoId);
  }

  @Put('equipos/:equipoId/codigo')
  activarCodigo(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Body() { activo }: CodigoActivoDto,
  ) {
    return this.familias.activarCodigo(sesion, equipoId, activo);
  }

  /** «¿Cuál es tu hijo?». */
  @Get('codigo/:codigo')
  paraElegir(@Sesion() sesion: SesionActiva, @Param('codigo') codigo: string) {
    return this.familias.paraElegir(sesion, codigo);
  }

  // --- Entrar y confirmar -----------------------------------------------

  @Post('solicitudes')
  solicitar(@Sesion() sesion: SesionActiva, @Body() datos: SolicitudFamiliaDto) {
    return this.familias.solicitar(sesion, datos);
  }

  @Delete('solicitudes/:solicitudId')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancelar(@Sesion() sesion: SesionActiva, @Param('solicitudId', id()) solicitudId: string) {
    return this.familias.cancelar(sesion, solicitudId);
  }

  /** Salir del equipo. Lo que anotó se queda. */
  @Delete('equipos/:equipoId/ninos/:jugadorId/mi-familia')
  @HttpCode(HttpStatus.NO_CONTENT)
  salir(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('jugadorId', id()) jugadorId: string,
  ) {
    return this.familias.salir(sesion, equipoId, jugadorId);
  }

  @Get('equipos/:equipoId/solicitudes')
  porConfirmar(@Sesion() sesion: SesionActiva, @Param('equipoId', id()) equipoId: string) {
    return this.familias.porConfirmar(sesion, equipoId);
  }

  @Post('equipos/:equipoId/solicitudes/:solicitudId/confirmar')
  @HttpCode(HttpStatus.NO_CONTENT)
  confirmar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('solicitudId', id()) solicitudId: string,
  ) {
    return this.familias.decidir(sesion, equipoId, solicitudId, true);
  }

  @Post('equipos/:equipoId/solicitudes/:solicitudId/rechazar')
  @HttpCode(HttpStatus.NO_CONTENT)
  rechazar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('solicitudId', id()) solicitudId: string,
  ) {
    return this.familias.decidir(sesion, equipoId, solicitudId, false);
  }

  // --- Partidos y match -------------------------------------------------

  @Get('equipos/:equipoId/partidos')
  partidos(@Sesion() sesion: SesionActiva, @Param('equipoId', id()) equipoId: string) {
    return this.familias.partidos(sesion, equipoId);
  }

  @Post('equipos/:equipoId/partidos')
  crearPartido(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Body() datos: PartidoFamiliaDto,
  ) {
    return this.familias.crearPartido(sesion, equipoId, datos);
  }

  /** «Coinciden 6 · Solo tú 2 · Solo Diana 3». Anotar va por `/partidos/{id}/vivo`. */
  @Get('partidos/:partidoId/match')
  match(@Sesion() sesion: SesionActiva, @Param('partidoId', id()) partidoId: string) {
    return this.vivo.match(sesion, partidoId);
  }

  @Post('partidos/:partidoId/match')
  @HttpCode(HttpStatus.OK)
  sumar(
    @Sesion() sesion: SesionActiva,
    @Param('partidoId', id()) partidoId: string,
    @Body() { eventoIds }: SumarDto,
  ) {
    return this.vivo.sumar(sesion, partidoId, eventoIds);
  }

  // --- Dos equipos que eran el mismo ------------------------------------

  @Get('equipos/:equipoId/juntar/:solicitudId')
  paraJuntar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('solicitudId', id()) solicitudId: string,
  ) {
    return this.juntarEquipos.propuesta(sesion, equipoId, solicitudId);
  }

  @Post('equipos/:equipoId/juntar/:solicitudId')
  @HttpCode(HttpStatus.NO_CONTENT)
  juntar(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('solicitudId', id()) solicitudId: string,
    @Body() parejas: JuntarEquiposDto,
  ) {
    return this.juntarEquipos.juntar(sesion, equipoId, solicitudId, parejas);
  }

  @Delete('equipos/:equipoId/juntar/:solicitudId')
  @HttpCode(HttpStatus.NO_CONTENT)
  distintos(
    @Sesion() sesion: SesionActiva,
    @Param('equipoId', id()) equipoId: string,
    @Param('solicitudId', id()) solicitudId: string,
  ) {
    return this.juntarEquipos.distintos(sesion, equipoId, solicitudId);
  }
}
