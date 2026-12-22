import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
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
import { hoyLocal } from '../partidos/fechas';
import { nombreDeArchivo } from '../pdf/documento';
import { renderizarPdf } from '../pdf/render';
import type { PeriodoLiquidacion } from '../personal/calculo-pagos';
import { PagosPersonalService } from '../personal/pagos-personal.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import {
  ActualizarBorradorLiquidacionDto,
  AgregarAjusteLiquidacionDto,
  AnularPagoPersonalDto,
  GuardarEsquemaPagoDto,
  PeriodoPagosPersonalQuery,
  PreliquidarPeriodoDto,
  RegistrarPagoPersonalDto,
} from './pagos-personal.dto';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function staffAcademia(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con la cara de academia');
  }
  return sesion.usuarioId;
}

/**
 * Gestión de pagos a entrenadores y personal del staff (`/api/v1/academias/:academiaId/pagos-personal/*`)
 * y vista privada `mis-pagos` para cada miembro del staff.
 */
@Controller('api/v1/academias/:academiaId')
@UseGuards(AutenticadoGuard)
export class PagosPersonalController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly pagos: PagosPersonalService,
  ) {}

  @Get('pagos-personal')
  async resumen(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query() query: PeriodoPagosPersonalQuery,
  ) {
    await this.acceso.exigirPermiso(staffAcademia(sesion), academiaId, 'pagos_personal');
    const hoy = hoyLocal();
    const anio = query.anio ?? Number(hoy.slice(0, 4));
    const mes = query.mes ?? Number(hoy.slice(5, 7));
    const periodo: PeriodoLiquidacion = query.periodo ?? 0;

    return this.pagos.resumenPeriodo(academiaId, anio, mes, periodo);
  }

  @Put('pagos-personal/esquemas/:personalId')
  async guardarEsquema(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('personalId', uuid) personalId: string,
    @Body() cuerpo: GuardarEsquemaPagoDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    const esquema = await this.pagos.guardarEsquema(academiaId, personalId, cuerpo, usuarioId);
    return { esquema };
  }

  @Post('pagos-personal/preliquidar')
  async preliquidar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: PreliquidarPeriodoDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    return this.pagos.generarPreliquidaciones(academiaId, cuerpo, usuarioId);
  }

  @Get('pagos-personal/liquidaciones/:liquidacionId')
  async detalleLiquidacion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('liquidacionId', uuid) liquidacionId: string,
  ) {
    await this.acceso.exigirPermiso(staffAcademia(sesion), academiaId, 'pagos_personal');
    const liquidacion = await this.pagos.detalleLiquidacion(academiaId, liquidacionId);
    return { liquidacion };
  }

  @Patch('pagos-personal/liquidaciones/:liquidacionId')
  async actualizarBorrador(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('liquidacionId', uuid) liquidacionId: string,
    @Body() cuerpo: ActualizarBorradorLiquidacionDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    const liquidacion = await this.pagos.actualizarBorrador(academiaId, liquidacionId, cuerpo);
    return { liquidacion };
  }

  @Post('pagos-personal/liquidaciones/:liquidacionId/ajustes')
  async agregarAjuste(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('liquidacionId', uuid) liquidacionId: string,
    @Body() cuerpo: AgregarAjusteLiquidacionDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    const liquidacion = await this.pagos.agregarAjuste(
      academiaId,
      liquidacionId,
      cuerpo,
      usuarioId,
    );
    return { liquidacion };
  }

  @Delete('pagos-personal/liquidaciones/:liquidacionId/ajustes/:ajusteId')
  async eliminarAjuste(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('liquidacionId', uuid) liquidacionId: string,
    @Param('ajusteId', uuid) ajusteId: string,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    const liquidacion = await this.pagos.eliminarAjuste(academiaId, liquidacionId, ajusteId);
    return { liquidacion };
  }

  @Post('pagos-personal/liquidaciones/:liquidacionId/aprobar')
  async aprobar(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('liquidacionId', uuid) liquidacionId: string,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    const liquidacion = await this.pagos.aprobarLiquidacion(academiaId, liquidacionId, usuarioId);
    return { liquidacion };
  }

  @Post('pagos-personal/liquidaciones/:liquidacionId/anular')
  async anularLiquidacion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('liquidacionId', uuid) liquidacionId: string,
    @Body() cuerpo: AnularPagoPersonalDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    return this.pagos.anularLiquidacion(academiaId, liquidacionId, cuerpo.motivo, usuarioId);
  }

  @Post('pagos-personal/liquidaciones/:liquidacionId/pagos')
  async registrarPago(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('liquidacionId', uuid) liquidacionId: string,
    @Body() cuerpo: RegistrarPagoPersonalDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    return this.pagos.registrarPago(academiaId, liquidacionId, cuerpo, usuarioId);
  }

  @Post('pagos-personal/pagos/:pagoId/anular')
  async anularPago(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('pagoId', uuid) pagoId: string,
    @Body() cuerpo: AnularPagoPersonalDto,
  ) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'pagos_personal', { escritura: true });
    const liquidacion = await this.pagos.anularPago(academiaId, pagoId, cuerpo.motivo, usuarioId);
    return { liquidacion };
  }

  @Get('pagos-personal/pagos/:pagoId/comprobante')
  async comprobante(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('pagoId', uuid) pagoId: string,
    @Res() respuesta: Response,
  ): Promise<void> {
    const usuarioId = staffAcademia(sesion);
    const acc = await this.acceso.exigirAcademia(usuarioId, academiaId, 'viewer');
    const esGestorPagos = acc.permisos.includes('pagos_personal');

    const doc = await this.pagos.documentoComprobante(academiaId, pagoId, {
      usuarioId,
      esGestorPagos,
    });
    const pdf = await renderizarPdf(doc);

    respuesta.setHeader('Content-Type', 'application/pdf');
    respuesta.setHeader('Content-Disposition', `inline; filename="${nombreDeArchivo(doc)}"`);
    respuesta.setHeader('Cache-Control', 'private, no-store');
    respuesta.send(pdf);
  }

  @Get('mis-pagos')
  async misPagos(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    const usuarioId = staffAcademia(sesion);
    await this.acceso.exigirAcademia(usuarioId, academiaId, 'viewer');
    return this.pagos.misPagos(academiaId, usuarioId);
  }
}
