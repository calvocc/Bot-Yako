import { Module, type OnModuleInit } from '@nestjs/common';
import { AvisosWhatsappModule } from './channels/whatsapp/avisos-whatsapp.module';
import { AvisosWhatsappService } from './channels/whatsapp/avisos-whatsapp.service';
import { CarteraFlujo, FLUJO_CARTERA } from './cobros/cartera.flujo';
import { CobrosFlujo, FLUJO_COBROS } from './cobros/cobros.flujo';
import { CobrosService } from './cobros/cobros.service';
import {
  COMANDO_COMPROBANTE,
  COMANDO_PAZ_Y_SALVO,
  ComprobantesService,
} from './cobros/comprobantes.service';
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
  imports: [AvisosWhatsappModule, ConversacionModule, OrganizacionModule, FacturacionModule],
  providers: [CobrosService, ComprobantesService, CobrosFlujo, CarteraFlujo],
  exports: [CobrosService, ComprobantesService],
})
export class CobrosModule implements OnModuleInit {
  constructor(
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly tareas: TareasDiarias,
    private readonly cobros: CobrosService,
    private readonly comprobantes: ComprobantesService,
    private readonly flujo: CobrosFlujo,
    private readonly cartera: CarteraFlujo,
    private readonly whatsapp: AvisosWhatsappService,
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

        if (hijos.length === 0) return { texto: textos.sinHijos };

        const botones = await this.comprobantes.botonesMisPagos(hijos);

        return { texto: textos.misPagos(hijos), ...(botones.length > 0 ? { botones } : {}) };
      },
    });

    // Internos, solo por botón: dibujan el PDF sin cortar el flujo en curso.
    this.router.registrarComando(COMANDO_COMPROBANTE, {
      tipo: 'respuesta',
      conservaFlujo: true,
      ejecutar: (ctx, usuarioId) => this.comprobantes.comprobante(ctx.argumento, usuarioId),
    });
    this.router.registrarComando(COMANDO_PAZ_Y_SALVO, {
      tipo: 'respuesta',
      conservaFlujo: true,
      ejecutar: (ctx, usuarioId) => this.comprobantes.pazYSalvo(ctx.argumento, usuarioId),
    });

    this.whatsapp.registrar(
      ['cobro_nuevo', 'cobro_recordatorio', 'pago'],
      (usuarioId, referencias, tipo) => this.cobros.armarWhatsapp(usuarioId, referencias, tipo),
    );

    // En orden: primero salen las mensualidades del día, después los recordatorios.
    this.tareas.registrar('mensualidades', (hoy) => this.cobros.generarMensualidades(hoy));
    this.tareas.registrar('recordatorios_cobro', (hoy) => this.cobros.enviarRecordatorios(hoy));
  }
}
