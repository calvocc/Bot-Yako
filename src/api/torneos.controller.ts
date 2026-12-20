import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { nombreDeArchivo } from '../pdf/documento';
import { renderizarPdf } from '../pdf/render';
import { AliadosService } from '../torneos/aliados.service';
import { CalendarioService } from '../torneos/calendario.service';
import { AcademiaInvitadaService } from '../torneos/invitada.service';
import { LlavesService } from '../torneos/llaves.service';
import { ResultadosService } from '../torneos/resultados.service';
import { TorneosService } from '../torneos/torneos.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import type { SesionActiva } from './sesiones.service';
import {
  ActualizarCategoriaTorneoDto,
  ActualizarInvitacionDto,
  ActualizarPlantillaDto,
  ActualizarTorneoDto,
  AgregarCanchasDto,
  AplicarPlantillaDto,
  AprobarTorneoPartidoDto,
  CalendarioQuery,
  CambiarInscripcionDto,
  InscripcionesEnLoteDto,
  CanjearCodigoTorneoDto,
  CrearCategoriaTorneoDto,
  CrearCodigoTorneoDto,
  CrearPlantillaDto,
  CrearTorneoDto,
  DisponibilidadCanchaDto,
  DuenoQuery,
  GenerarCalendarioDto,
  GuardarFormatoDto,
  InscripcionesQuery,
  InvitarEquiposDto,
  VincularEquipoPropioDto,
  MoverPartidoDto,
  PagoInscripcionDto,
  PlanillaTorneoPartidoDto,
  PublicarCalendarioDto,
  ReclamarTorneoPartidoDto,
  SugerenciaQuery,
  WalkoverTorneoPartidoDto,
} from './torneos.dto';

const uuid = new ParseUUIDPipe();

/** Los torneos se manejan con la cara de academia (o de organizador, más adelante). */
function usuario(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }
  return sesion.usuarioId;
}

/**
 * Campeonatos (`docs/plan-torneos-saas.md` §12), pasos 1 y 2 más la
 * sugerencia de formato y las plantillas. Rol mínimo:
 * - organizador: el torneo, el valor de la inscripción, pagos y códigos;
 * - staff: categorías, canchas, invitaciones, confirmar y el formato.
 */
@Controller('api/v1')
@UseGuards(AutenticadoGuard)
export class TorneosController {
  constructor(
    private readonly torneos: TorneosService,
    private readonly calendarios: CalendarioService,
    private readonly resultados: ResultadosService,
    private readonly llaves: LlavesService,
    private readonly invitada: AcademiaInvitadaService,
    private readonly aliados: AliadosService,
  ) {}

  @Get('torneos')
  listar(@Sesion() sesion: SesionActiva) {
    return this.torneos.listar(usuario(sesion));
  }

  @Post('torneos')
  crear(@Sesion() sesion: SesionActiva, @Body() cuerpo: CrearTorneoDto) {
    const { academiaId, organizadorId, desdeTorneoId, desdePlantillaId, ...datos } = cuerpo;
    return this.torneos.crear(
      usuario(sesion),
      { academiaId, organizadorId },
      datos,
      desdeTorneoId,
      desdePlantillaId,
    );
  }

  /** Invitaciones de otros organizadores que la academia aún debe responder o completar. */
  @Get('academias/:academiaId/torneos/invitaciones')
  invitacionesDeAcademia(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    return this.torneos.invitacionesDeAcademia(usuario(sesion), academiaId);
  }

  @Get('torneos/:id')
  detalle(@Sesion() sesion: SesionActiva, @Param('id', uuid) id: string) {
    return this.torneos.detalle(usuario(sesion), id);
  }

  @Patch('torneos/:id')
  actualizar(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Body() cuerpo: ActualizarTorneoDto,
  ) {
    return this.torneos.actualizar(usuario(sesion), id, cuerpo);
  }

  @Post('torneos/:id/sedes-canchas')
  agregarCanchas(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Body() cuerpo: AgregarCanchasDto,
  ) {
    return this.torneos.agregarCanchas(
      usuario(sesion),
      id,
      cuerpo.sede,
      cuerpo.canchas,
      cuerpo.direccion,
    );
  }

  @Delete('torneos/:id/sedes-canchas/:canchaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  quitarCancha(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('canchaId', uuid) canchaId: string,
  ) {
    return this.torneos.quitarCancha(usuario(sesion), id, canchaId);
  }

  @Patch('torneos/:id/sedes-canchas/:canchaId')
  disponibilidad(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('canchaId', uuid) canchaId: string,
    @Body() cuerpo: DisponibilidadCanchaDto,
  ) {
    return this.calendarios.actualizarDisponibilidad(
      usuario(sesion),
      id,
      canchaId,
      cuerpo.disponibilidad,
    );
  }

  @Post('torneos/:id/calendario/generar')
  @HttpCode(HttpStatus.OK)
  generarCalendario(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Body() cuerpo: GenerarCalendarioDto,
  ) {
    return this.calendarios.generar(usuario(sesion), id, cuerpo);
  }

  @Get('torneos/:id/calendario')
  calendario(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Query() query: CalendarioQuery,
  ) {
    return this.calendarios.calendario(usuario(sesion), id, query.fecha);
  }

  @Patch('torneos/:id/partidos/:pid')
  moverPartido(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('pid', uuid) pid: string,
    @Body() cuerpo: MoverPartidoDto,
  ) {
    return this.calendarios.moverPartido(usuario(sesion), id, pid, cuerpo);
  }

  @Post('torneos/:id/calendario/publicar')
  @HttpCode(HttpStatus.OK)
  publicarCalendario(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Body() cuerpo: PublicarCalendarioDto,
  ) {
    return this.calendarios.publicar(usuario(sesion), id, cuerpo.categoriaIds);
  }

  @Post('torneos/:id/categorias')
  crearCategoria(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Body() cuerpo: CrearCategoriaTorneoDto,
  ) {
    return this.torneos.crearCategoria(usuario(sesion), id, cuerpo);
  }

  @Patch('torneos/:id/categorias/:cid')
  actualizarCategoria(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('cid', uuid) cid: string,
    @Body() cuerpo: ActualizarCategoriaTorneoDto,
  ) {
    return this.torneos.actualizarCategoria(usuario(sesion), id, cid, cuerpo);
  }

  @Post('torneos/:id/invitaciones')
  invitar(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Body() cuerpo: InvitarEquiposDto,
  ) {
    return this.torneos.invitar(usuario(sesion), id, cuerpo.equipos);
  }

  @Patch('torneos/:id/invitaciones/:inv')
  actualizarInvitacion(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('inv', uuid) inv: string,
    @Body() cuerpo: ActualizarInvitacionDto,
  ) {
    return this.torneos.actualizarInvitacion(usuario(sesion), id, inv, cuerpo);
  }

  @Get('torneos/:id/invitaciones/:inv/compartir')
  compartir(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('inv', uuid) inv: string,
  ) {
    return this.torneos.compartir(usuario(sesion), id, inv);
  }

  @Get('torneos/:id/inscripciones')
  inscripciones(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Query() query: InscripcionesQuery,
  ) {
    return this.torneos.inscripciones(usuario(sesion), id, query.categoriaId);
  }

  @Post('torneos/:id/inscripciones/lote')
  @HttpCode(HttpStatus.OK)
  inscripcionesEnLote(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Body() cuerpo: InscripcionesEnLoteDto,
  ) {
    return this.torneos.inscripcionesEnLote(usuario(sesion), id, cuerpo);
  }

  @Patch('torneos/:id/inscripciones/:iid')
  cambiarInscripcion(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
    @Body() cuerpo: CambiarInscripcionDto,
  ) {
    return this.torneos.cambiarInscripcion(usuario(sesion), id, iid, cuerpo);
  }

  /** La academia organizadora vincula uno de sus equipos a una inscripción suya sin equipo. */
  @Put('torneos/:id/inscripciones/:iid/equipo')
  vincularEquipoPropio(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
    @Body() cuerpo: VincularEquipoPropioDto,
  ) {
    return this.calendarios.vincularEquipoPropio(usuario(sesion), id, iid, cuerpo.equipoId);
  }

  @Get('torneos/:id/inscripciones/:iid/pagos')
  pagos(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
  ) {
    return this.torneos.pagos(usuario(sesion), id, iid);
  }

  @Post('torneos/:id/inscripciones/:iid/pagos')
  registrarPago(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
    @Body() cuerpo: PagoInscripcionDto,
  ) {
    return this.torneos.registrarPago(usuario(sesion), id, iid, cuerpo);
  }

  @Delete('torneos/:id/inscripciones/:iid/pagos/:pagoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  anularPago(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
    @Param('pagoId', uuid) pagoId: string,
  ) {
    return this.torneos.anularPago(usuario(sesion), id, iid, pagoId);
  }

  @Get('torneos/:id/inscripciones/:iid/pagos/:pagoId/comprobante')
  async comprobantePago(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
    @Param('pagoId', uuid) pagoId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const doc = await this.aliados.comprobantePagoInscripcion(usuario(sesion), id, iid, pagoId);
    if (!doc) throw new NotFoundException('Comprobante de inscripción no encontrado');

    const pdf = await renderizarPdf(doc);
    respuesta.setHeader('Content-Type', 'application/pdf');
    respuesta.setHeader('Content-Disposition', `inline; filename="${nombreDeArchivo(doc)}"`);
    respuesta.send(pdf);
  }

  @Post('torneos/:id/codigos')
  crearCodigo(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Body() cuerpo: CrearCodigoTorneoDto,
  ) {
    return this.torneos.crearCodigo(usuario(sesion), id, cuerpo);
  }

  @Post('torneos/canjear')
  @HttpCode(HttpStatus.OK)
  canjear(@Sesion() sesion: SesionActiva, @Body() cuerpo: CanjearCodigoTorneoDto) {
    const uid = usuario(sesion);
    if (cuerpo.equipoId && cuerpo.nuevaAcademia) {
      throw new BadRequestException(
        'Elige inscribir un equipo existente o crear una academia invitada, no ambos',
      );
    }
    if (cuerpo.nuevaAcademia) {
      return this.invitada.unirsePorCodigo(uid, {
        codigo: cuerpo.codigo,
        nombreAcademia: cuerpo.nuevaAcademia.nombreAcademia,
        nombreEquipo: cuerpo.nuevaAcademia.nombreEquipo,
        cantidadTiempos: cuerpo.nuevaAcademia.cantidadTiempos,
        minutosPorTiempo: cuerpo.nuevaAcademia.minutosPorTiempo,
        categoriaIds: cuerpo.categoriaIds,
      });
    }
    return this.torneos.canjear(
      uid,
      cuerpo.codigo,
      cuerpo.equipoId
        ? { equipoId: cuerpo.equipoId, categoriaIds: cuerpo.categoriaIds }
        : undefined,
    );
  }

  @Get('torneos/:id/categorias/:cid/sugerencia')
  sugerencia(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('cid', uuid) cid: string,
    @Query() query: SugerenciaQuery,
  ) {
    return this.torneos.sugerencia(usuario(sesion), id, cid, query);
  }

  @Get('torneos/:id/categorias/:cid/fases')
  formato(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('cid', uuid) cid: string,
    @Query() query: SugerenciaQuery,
  ) {
    return this.torneos.formato(usuario(sesion), id, cid, query.sorteo);
  }

  @Put('torneos/:id/categorias/:cid/fases')
  guardarFormato(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('cid', uuid) cid: string,
    @Body() cuerpo: GuardarFormatoDto,
  ) {
    return this.torneos.guardarFormato(usuario(sesion), id, cid, cuerpo.formato, cuerpo.sorteo);
  }

  @Post('torneos/:id/categorias/:cid/aplicar-plantilla')
  aplicarPlantilla(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('cid', uuid) cid: string,
    @Body() cuerpo: AplicarPlantillaDto,
  ) {
    return this.torneos.aplicarPlantilla(usuario(sesion), id, cid, cuerpo.plantillaId);
  }

  @Get('torneo-plantillas')
  plantillas(@Sesion() sesion: SesionActiva, @Query() query: DuenoQuery) {
    return this.torneos.plantillas(usuario(sesion), query);
  }

  @Post('torneo-plantillas')
  crearPlantilla(@Sesion() sesion: SesionActiva, @Body() cuerpo: CrearPlantillaDto) {
    const { academiaId, organizadorId, ...datos } = cuerpo;
    return this.torneos.crearPlantilla(usuario(sesion), { academiaId, organizadorId }, datos);
  }

  @Patch('torneo-plantillas/:tid')
  actualizarPlantilla(
    @Sesion() sesion: SesionActiva,
    @Param('tid', uuid) tid: string,
    @Body() cuerpo: ActualizarPlantillaDto,
  ) {
    return this.torneos.actualizarPlantilla(usuario(sesion), tid, cuerpo);
  }

  @Delete('torneo-plantillas/:tid')
  @HttpCode(HttpStatus.NO_CONTENT)
  borrarPlantilla(@Sesion() sesion: SesionActiva, @Param('tid', uuid) tid: string) {
    return this.torneos.borrarPlantilla(usuario(sesion), tid);
  }

  // ---------- Entrega 4A-3: planillas, aprobación, reclamos y estadísticas ----------

  @Get('torneos/:id/por-aprobar')
  porAprobar(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Query() query: InscripcionesQuery,
  ) {
    return this.resultados.porAprobar(usuario(sesion), id, query.categoriaId);
  }

  @Post('torneo-partidos/:pid/planilla')
  @HttpCode(HttpStatus.OK)
  cargarPlanilla(
    @Sesion() sesion: SesionActiva,
    @Param('pid', uuid) pid: string,
    @Body() cuerpo: PlanillaTorneoPartidoDto,
  ) {
    return this.resultados.cargarPlanilla(usuario(sesion), pid, cuerpo);
  }

  @Post('torneo-partidos/:pid/aprobar')
  @HttpCode(HttpStatus.OK)
  aprobarPartido(
    @Sesion() sesion: SesionActiva,
    @Param('pid', uuid) pid: string,
    @Body() cuerpo: AprobarTorneoPartidoDto,
  ) {
    return this.resultados.aprobar(usuario(sesion), pid, cuerpo);
  }

  @Post('torneo-partidos/:pid/walkover')
  @HttpCode(HttpStatus.OK)
  walkoverPartido(
    @Sesion() sesion: SesionActiva,
    @Param('pid', uuid) pid: string,
    @Body() cuerpo: WalkoverTorneoPartidoDto,
  ) {
    return this.resultados.walkover(usuario(sesion), pid, cuerpo);
  }

  @Post('torneo-partidos/:pid/reclamos')
  @HttpCode(HttpStatus.OK)
  reclamarPartido(
    @Sesion() sesion: SesionActiva,
    @Param('pid', uuid) pid: string,
    @Body() cuerpo: ReclamarTorneoPartidoDto,
  ) {
    return this.resultados.reclamar(usuario(sesion), pid, cuerpo.motivo);
  }

  @Get('torneos/:id/tabla')
  tabla(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Query() query: InscripcionesQuery,
  ) {
    return this.resultados.tabla(usuario(sesion), id, query.categoriaId);
  }

  @Get('torneos/:id/goleadores')
  goleadores(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Query() query: InscripcionesQuery,
  ) {
    return this.resultados.goleadores(usuario(sesion), id, query.categoriaId);
  }

  @Get('torneos/:id/valla')
  valla(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Query() query: InscripcionesQuery,
  ) {
    return this.resultados.valla(usuario(sesion), id, query.categoriaId);
  }

  // ---------- Entrega 4B: cierre de grupos, llaves y avance automático ----------

  @Post('torneos/:id/categorias/:cid/cerrar-grupos')
  @HttpCode(HttpStatus.OK)
  cerrarGrupos(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Param('cid', uuid) cid: string,
  ) {
    return this.llaves.cerrarGrupos(usuario(sesion), id, cid);
  }

  @Get('torneos/:id/llaves')
  consultarLlaves(
    @Sesion() sesion: SesionActiva,
    @Param('id', uuid) id: string,
    @Query() query: InscripcionesQuery,
  ) {
    return this.llaves.consultarLlaves(usuario(sesion), id, query.categoriaId);
  }
}
