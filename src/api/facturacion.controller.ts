import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { FacturacionService } from '../facturacion/facturacion.service';
import { AcademiaInvitadaService } from '../torneos/invitada.service';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import type { SesionActiva } from './sesiones.service';

const uuid = new ParseUUIDPipe();

function adminStaff(sesion: SesionActiva): string {
  if (sesion.cara !== 'academia' || sesion.equipoInvitadoId) {
    throw new ForbiddenException('Entra con una cuenta de academia');
  }

  return sesion.usuarioId;
}

/**
 * Facturación de Yako a la academia (`/api/v1/academias/:academiaId/facturacion`)
 * y ciclo de academia invitada (Fase 4C: estado invitado y activar Yako).
 */
@Controller('api/v1/academias/:academiaId')
@UseGuards(AutenticadoGuard)
export class FacturacionApiController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly facturacion: FacturacionService,
    private readonly invitada: AcademiaInvitadaService,
  ) {}

  @Get('facturacion')
  async resumen(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'facturacion_yako');

    const [cuenta, estimado, facturas, parametros, invitada] = await Promise.all([
      this.facturacion.estadoDe(academiaId),
      this.facturacion.estimado(academiaId),
      this.facturacion.facturasDe(academiaId, 12),
      this.facturacion.parametros(),
      this.invitada.estadoDe(academiaId),
    ]);

    return {
      cuenta,
      estimado,
      facturas,
      instruccionesPago: parametros.instruccionesPago,
      invitada,
    };
  }

  @Get('facturacion/facturas/:facturaId')
  async detalle(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('facturaId', uuid) facturaId: string,
  ) {
    await this.acceso.exigirPermiso(adminStaff(sesion), academiaId, 'facturacion_yako');

    const resultado = await this.facturacion.factura(academiaId, facturaId);
    if (!resultado) throw new NotFoundException('Factura no encontrada');

    return resultado;
  }

  @Get('estado-invitada')
  async estadoInvitada(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
  ) {
    await this.acceso.exigirAcademia(adminStaff(sesion), academiaId, 'viewer');
    const estado = await this.invitada.estadoDe(academiaId);
    if (!estado) return { esInvitada: false };
    return estado;
  }

  @Post('activar-yako')
  @HttpCode(HttpStatus.OK)
  async activarYako(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    const usuarioId = adminStaff(sesion);
    await this.acceso.exigirPermiso(usuarioId, academiaId, 'facturacion_yako');
    return this.invitada.activarYako(usuarioId, academiaId);
  }
}
