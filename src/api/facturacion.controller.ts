import {
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { FacturacionService } from '../facturacion/facturacion.service';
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
 * Facturación de Yako a la academia (`/api/v1/academias/:academiaId/facturacion`).
 * Solo lectura: funciona incluso cuando la cuenta está en `solo_lectura` para
 * que el admin pueda ver cuánto debe y cómo ponerse al día.
 */
@Controller('api/v1/academias/:academiaId/facturacion')
@UseGuards(AutenticadoGuard)
export class FacturacionApiController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly facturacion: FacturacionService,
  ) {}

  @Get()
  async resumen(@Sesion() sesion: SesionActiva, @Param('academiaId', uuid) academiaId: string) {
    await this.acceso.exigirAcademia(adminStaff(sesion), academiaId, 'admin');

    const [cuenta, estimado, facturas, parametros] = await Promise.all([
      this.facturacion.estadoDe(academiaId),
      this.facturacion.estimado(academiaId),
      this.facturacion.facturasDe(academiaId, 12),
      this.facturacion.parametros(),
    ]);

    return {
      cuenta,
      estimado,
      facturas,
      instruccionesPago: parametros.instruccionesPago,
    };
  }

  @Get('facturas/:facturaId')
  async detalle(
    @Sesion() sesion: SesionActiva,
    @Param('academiaId', uuid) academiaId: string,
    @Param('facturaId', uuid) facturaId: string,
  ) {
    await this.acceso.exigirAcademia(adminStaff(sesion), academiaId, 'admin');

    const resultado = await this.facturacion.factura(academiaId, facturaId);
    if (!resultado) throw new NotFoundException('Factura no encontrada');

    return resultado;
  }
}
