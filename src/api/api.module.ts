import { Module, type OnModuleInit } from '@nestjs/common';
import { CobrosModule } from '../cobros.module';
import { ConversacionModule } from '../conversacion/conversacion.module';
import { FlowRegistry } from '../conversacion/flow-registry.service';
import { Router } from '../conversacion/router.service';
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
import { FLUJO_INVITADO, InvitadoFlujo } from './invitado.flujo';
import { InvitadosAuthController } from './invitados-auth.controller';
import { InvitadosService } from './invitados.service';
import { OpenApiController } from './openapi.controller';
import { PanelService } from './panel.service';
import { SesionesService } from './sesiones.service';
import { YoController } from './yo.controller';

/**
 * API del panel web (`/api/v1`, Fase 2). Se apoya en los servicios del bot:
 * no duplica reglas. El panel (Next.js) habla solo con esta API, nunca con
 * la base. También registra el comando `/invitado` en el bot para gestionar
 * enlaces temporales desde Telegram.
 */
@Module({
  imports: [
    ConversacionModule,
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
    InvitadoFlujo,
    FamiliaService,
    AutenticadoGuard,
  ],
  exports: [SesionesService, InvitadosService],
})
export class ApiModule implements OnModuleInit {
  constructor(
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly invitadoFlujo: InvitadoFlujo,
  ) {}

  onModuleInit(): void {
    this.registro.registrar(this.invitadoFlujo.construir());
    this.router.registrarComando('invitado', { tipo: 'flujo', flujoId: FLUJO_INVITADO });
  }
}
