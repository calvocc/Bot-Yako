import { Module } from '@nestjs/common';
import { CobrosModule } from '../cobros.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { OrganizacionModule } from '../organizacion.module';
import { AcademiaController } from './academia.controller';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard } from './autenticado.guard';
import { PanelService } from './panel.service';
import { SesionesService } from './sesiones.service';
import { YoController } from './yo.controller';

/**
 * API del panel web (`/api/v1`, Fase 2). Se apoya en los servicios del bot:
 * no duplica reglas. El panel (Next.js) habla solo con esta API, nunca con
 * la base.
 */
@Module({
  imports: [IdentidadModule, OrganizacionModule, CobrosModule],
  controllers: [YoController, AcademiaController],
  providers: [SesionesService, AccesoService, PanelService, AutenticadoGuard],
  exports: [SesionesService],
})
export class ApiModule {}
