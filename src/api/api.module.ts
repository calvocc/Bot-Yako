import { Module, type OnModuleInit } from '@nestjs/common';
import { AuthController } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { AutorizarIngresoFlujo } from '../auth/autorizar-ingreso.flujo';
import { PasskeysService } from '../auth/passkeys.service';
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
import { RetencionModule } from '../retencion.module';
import { TorneosModule } from '../torneos/torneos.module';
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
import { RetencionApiController } from './retencion.controller';
import { SesionesService } from './sesiones.service';
import { TorneoInvitacionController } from './torneo-invitacion.controller';
import { TorneosController } from './torneos.controller';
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
    RetencionModule,
    TorneosModule,
  ],
  controllers: [
    YoController,
    AuthController,
    AcademiaController,
    CobrosApiController,
    FacturacionApiController,
    FamiliaController,
    IaAcademiaController,
    RetencionApiController,
    InvitadosAuthController,
    TorneosController,
    TorneoInvitacionController,
    OpenApiController,
  ],
  providers: [
    SesionesService,
    AccesoService,
    AuthService,
    PasskeysService,
    AutorizarIngresoFlujo,
    PanelService,
    ComunicadosService,
    InvitadosService,
    InvitadoFlujo,
    FamiliaService,
    AutenticadoGuard,
  ],
  exports: [SesionesService, InvitadosService, AuthService, PasskeysService],
})
export class ApiModule implements OnModuleInit {
  constructor(
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly invitadoFlujo: InvitadoFlujo,
    private readonly autorizarIngresoFlujo: AutorizarIngresoFlujo,
  ) {}

  onModuleInit(): void {
    this.registro.registrar(this.invitadoFlujo.construir());
    this.registro.registrar(this.autorizarIngresoFlujo.construir());
    this.router.registrarComando('invitado', { tipo: 'flujo', flujoId: FLUJO_INVITADO });
  }
}
