import { Module, type OnModuleInit } from '@nestjs/common';
import { CarteraFlujo, FLUJO_CARTERA } from './cobros/cartera.flujo';
import { CobrosFlujo, FLUJO_COBROS } from './cobros/cobros.flujo';
import { CobrosService } from './cobros/cobros.service';
import { ConversacionModule } from './conversacion/conversacion.module';
import { FlowRegistry } from './conversacion/flow-registry.service';
import { Router } from './conversacion/router.service';
import { FacturacionModule } from './facturacion.module';
import { TareasDiarias } from './tareas/tareas-diarias';
import { OrganizacionModule } from './organizacion.module';
import { textos } from './textos/cobros';

/**
 * Cobros de las academias a las familias (Fase 1B): `/cobros`, `/cartera`,
 * `/mispagos`, y en la tarea diaria la mensualidad de cada mes y los
 * recordatorios a los papás.
 */
@Module({
  imports: [ConversacionModule, OrganizacionModule, FacturacionModule],
  providers: [CobrosService, CobrosFlujo, CarteraFlujo],
  exports: [CobrosService],
})
export class CobrosModule implements OnModuleInit {
  constructor(
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly tareas: TareasDiarias,
    private readonly cobros: CobrosService,
    private readonly flujo: CobrosFlujo,
    private readonly cartera: CarteraFlujo,
  ) {}

  onModuleInit(): void {
    this.registro.registrar(this.flujo.construir());
    this.registro.registrar(this.cartera.construir());
    this.router.registrarComando('cobros', { tipo: 'flujo', flujoId: FLUJO_COBROS });
    this.router.registrarComando('cartera', { tipo: 'flujo', flujoId: FLUJO_CARTERA });

    this.router.registrarComando('mispagos', {
      tipo: 'respuesta',
      ejecutar: async (_ctx, usuarioId) => {
        const hijos = usuarioId ? await this.cobros.cuentasDeUsuario(usuarioId) : [];

        return { texto: hijos.length === 0 ? textos.sinHijos : textos.misPagos(hijos) };
      },
    });

    // En orden: primero salen las mensualidades del día, después los recordatorios.
    this.tareas.registrar('mensualidades', (hoy) => this.cobros.generarMensualidades(hoy));
    this.tareas.registrar('recordatorios_cobro', (hoy) => this.cobros.enviarRecordatorios(hoy));
  }
}
