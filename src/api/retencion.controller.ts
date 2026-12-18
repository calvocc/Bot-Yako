import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { ColorSemaforo } from '../retencion/calculo-riesgo';
import { RetencionService } from '../retencion/retencion.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { ConfigurarRetencionDto, RegistrarSeguimientoRetencionDto } from './dto';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLORES_VALIDOS = new Set<ColorSemaforo>(['verde', 'amarillo', 'rojo']);

function adminStaff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con una cuenta de academia');
  }
  return sesion.usuarioId;
}

/**
 * Retención y satisfacción de familias (`/api/v1/academias/:academiaId/retencion/*`):
 * resumen del semáforo, alertas estructurales, lista y detalle por familia,
 * registro de seguimientos ("Hablé con la familia") y configuración.
 */
@Controller('api/v1/academias/:academiaId/retencion')
@UseGuards(AutenticadoGuard)
export class RetencionApiController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly retencion: RetencionService,
  ) {}

  @Get('resumen')
  async resumen(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'retencion');
    return this.retencion.resumenAcademia(academiaId);
  }

  @Get('familias')
  async listarFamilias(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Query('color') color?: string,
    @Query('equipoId') equipoId?: string,
    @Query('sedeId') sedeId?: string,
  ) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'retencion');

    let colorFiltro: ColorSemaforo | undefined;
    if (color !== undefined && color !== '') {
      if (!COLORES_VALIDOS.has(color as ColorSemaforo)) {
        throw new BadRequestException('Color inválido (usa verde, amarillo o rojo)');
      }
      colorFiltro = color as ColorSemaforo;
    }

    if (equipoId && !UUID_RE.test(equipoId)) {
      throw new BadRequestException('equipoId debe ser un UUID válido');
    }
    if (sedeId && !UUID_RE.test(sedeId)) {
      throw new BadRequestException('sedeId debe ser un UUID válido');
    }

    const familias = await this.retencion.listarFamilias(academiaId, {
      color: colorFiltro,
      equipoId: equipoId || undefined,
      sedeId: sedeId || undefined,
    });

    return { familias };
  }

  @Get('familias/:semaforoId')
  async detalleFamilia(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('semaforoId', uuid) semaforoId: string,
  ) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'retencion');
    return this.retencion.detalleFamilia(academiaId, semaforoId, true);
  }

  @Post('familias/:semaforoId/seguimientos')
  async registrarSeguimiento(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('semaforoId', uuid) semaforoId: string,
    @Body() cuerpo: RegistrarSeguimientoRetencionDto,
  ) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'retencion', {
      escritura: true,
      ambito: 'retencion',
    });

    return this.retencion.registrarSeguimiento(academiaId, semaforoId, usuarioId, cuerpo.nota);
  }

  @Post('recalcular')
  async recalcular(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'retencion', {
      escritura: true,
      ambito: 'retencion',
    });

    return this.retencion.recalcularAcademia(academiaId, undefined, { enviarAvisos: false });
  }

  @Get('configuracion')
  async obtenerConfiguracion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'retencion');
    const configuracion = await this.retencion.obtenerConfiguracion(academiaId);
    return { configuracion };
  }

  @Put('configuracion')
  async actualizarConfiguracion(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Body() cuerpo: ConfigurarRetencionDto,
  ) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'retencion', {
      escritura: true,
      ambito: 'retencion',
    });

    const configuracion = await this.retencion.actualizarConfiguracion(
      academiaId,
      cuerpo,
      usuarioId,
    );
    return { configuracion };
  }
}
