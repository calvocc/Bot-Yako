import { Module, Optional, type OnModuleInit } from '@nestjs/common';
import { ConversacionModule } from '../conversacion/conversacion.module';
import { FlowRegistry } from '../conversacion/flow-registry.service';
import { Router } from '../conversacion/router.service';
import { EventosDominioModule } from '../core/eventos-dominio/eventos-dominio.module';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { FacturacionModule } from '../facturacion.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { TareasDiarias } from '../tareas/tareas-diarias';
import { AliadosService } from './aliados.service';
import { AprobarTorneoFlujo, FLUJO_TORNEO_APROBAR } from './aprobar.flujo';
import { CalendarioService } from './calendario.service';
import { AcademiaInvitadaService } from './invitada.service';
import { LlavesService } from './llaves.service';
import { TorneoPublicoService } from './publico.service';
import { ResultadosService } from './resultados.service';
import { TorneosService } from './torneos.service';

/**
 * Campeonatos (Fase 4). La API los expone desde `ApiModule`, escucha el cierre
 * de partidos vía `EventosDominio` para llenar `torneo_planillas`, registra
 * `/torneoaprobar` en el bot y el recordatorio diario en `TareasDiarias`.
 */
@Module({
  imports: [EventosDominioModule, ConversacionModule, IdentidadModule, FacturacionModule],
  providers: [
    TorneosService,
    AliadosService,
    CalendarioService,
    LlavesService,
    ResultadosService,
    TorneoPublicoService,
    AcademiaInvitadaService,
    AprobarTorneoFlujo,
  ],
  exports: [
    TorneosService,
    AliadosService,
    CalendarioService,
    LlavesService,
    ResultadosService,
    TorneoPublicoService,
    AcademiaInvitadaService,
  ],
})
export class TorneosModule implements OnModuleInit {
  constructor(
    private readonly resultados: ResultadosService,
    private readonly publico: TorneoPublicoService,
    private readonly aprobarFlujo: AprobarTorneoFlujo,
    @Optional() private readonly eventosDominio?: EventosDominio,
    @Optional() private readonly registro?: FlowRegistry,
    @Optional() private readonly router?: Router,
    @Optional() private readonly tareas?: TareasDiarias,
  ) {}

  onModuleInit(): void {
    this.eventosDominio?.alCerrarPartido(async (ev) => {
      await this.resultados.procesarPartidoCerrado(ev);
    });
    this.registro?.registrar(this.aprobarFlujo.construir());
    this.router?.registrarComando('torneoaprobar', {
      tipo: 'flujo',
      flujoId: FLUJO_TORNEO_APROBAR,
    });
    this.tareas?.registrarUnaVezAlDia('torneos_por_aprobar', () =>
      this.publico.recordarPartidosPorAprobar(),
    );
  }
}
