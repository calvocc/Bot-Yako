import { Module } from '@nestjs/common';
import { CobrosModule } from '../cobros.module';
import { EntrenamientosModule } from '../entrenamientos.module';
import { EstadisticasModule } from '../estadisticas.module';
import { FacturacionModule } from '../facturacion.module';
import { IaModule } from '../ia/ia.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { OrganizacionModule } from '../organizacion.module';
import { AcademiaController } from './academia.controller';
import { AccesoService } from './acceso.service';
import { AutenticadoGuard } from './autenticado.guard';
import { CobrosApiController } from './cobros.controller';
import { ComunicadosService } from './comunicados.service';
import { FacturacionApiController } from './facturacion.controller';
import { FamiliaController } from './familia.controller';
import { FamiliaService } from './familia.service';
import { IaAcademiaController } from './ia.controller';
import { InvitadosAuthController } from './invitados-auth.controller';
import { InvitadosService } from './invitados.service';
import { OpenApiController } from './openapi.controller';
import { PanelService } from './panel.service';
import { SesionesService } from './sesiones.service';
import { YoController } from './yo.controller';

/**
 * API del panel web (`/api/v1`, Fase 2). Se apoya en los servicios del bot:
 * no duplica reglas. El panel (Next.js) habla solo con esta API, nunca con
 * la base.
 */
@Module({
  imports: [
    IdentidadModule,
    OrganizacionModule,
    FacturacionModule,
    CobrosModule,
    EstadisticasModule,
    EntrenamientosModule,
    IaModule,
  ],
  controllers: [
    YoController,
    AcademiaController,
    CobrosApiController,
    FacturacionApiController,
    FamiliaController,
    IaAcademiaController,
    InvitadosAuthController,
    OpenApiController,
  ],
  providers: [
    SesionesService,
    AccesoService,
    PanelService,
    ComunicadosService,
    InvitadosService,
    FamiliaService,
    AutenticadoGuard,
  ],
  exports: [SesionesService],
})
export class ApiModule {}
