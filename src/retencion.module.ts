import { Module, type OnModuleInit } from '@nestjs/common';
import { CobrosModule } from './cobros.module';
import { ConversacionModule } from './conversacion/conversacion.module';
import { Router } from './conversacion/router.service';
import { EventosDominioModule } from './core/eventos-dominio/eventos-dominio.module';
import { EventosDominio } from './core/eventos-dominio/eventos-dominio.service';
import { EstadisticasModule } from './estadisticas.module';
import { RegistroAlertasRetencion } from './estadisticas/alertas-retencion.registro';
import { FacturacionModule } from './facturacion.module';
import { IdentidadModule } from './identidad/identidad.module';
import { MembresiasService } from './identidad/membresias.service';
import { AutorizacionesService } from './retencion/autorizaciones.service';
import {
  COMANDO_AUTORIZAR_1581,
  COMANDO_RESPONDER_ENCUESTA,
  COMANDO_RESPONDER_SALIDA,
  EncuestasService,
} from './retencion/encuestas.service';
import { RetencionService } from './retencion/retencion.service';
import { TareasDiarias } from './tareas/tareas-diarias';

/**
 * Satisfacción de las familias y alerta de retiro (Fase 3A + 3B).
 * Registra el recálculo diario del semáforo, el disparo diario de preguntas
 * cortas, los hooks de dominio (asistencia → voz del niño, cierre de partido
 * → pocos minutos, salida → encuesta de salida) y los comandos de 1 toque en
 * mensajería, sin reescribir ningún dato previo.
 */
@Module({
  imports: [
    EventosDominioModule,
    ConversacionModule,
    IdentidadModule,
    EstadisticasModule,
    FacturacionModule,
    CobrosModule,
  ],
  providers: [RetencionService, AutorizacionesService, EncuestasService],
  exports: [RetencionService, AutorizacionesService, EncuestasService],
})
export class RetencionModule implements OnModuleInit {
  constructor(
    private readonly tareas: TareasDiarias,
    private readonly router: Router,
    private readonly eventosDominio: EventosDominio,
    private readonly retencion: RetencionService,
    private readonly encuestas: EncuestasService,
    private readonly alertasRegistro: RegistroAlertasRetencion,
    private readonly membresias: MembresiasService,
  ) {}

  onModuleInit(): void {
    // Corre después de mensualidades/recordatorios (CobrosModule) para usar la cartera fresca del día.
    this.tareas.registrar('retencion_semaforo', (hoy) =>
      this.retencion.recalcularTodasLasAcademias(hoy),
    );
    this.tareas.registrar('retencion_preguntas_diarias', (hoy) =>
      this.encuestas.correrPreguntasDiarias(hoy),
    );

    // Solo los directores (admin del equipo) ven alertas de retención en `/alertas`.
    this.alertasRegistro.registrar(async (equipoId, usuarioId) => {
      const equiposAdmin = await this.membresias.equiposDe(usuarioId, 'admin');
      const eq = equiposAdmin.find((e) => e.equipoId === equipoId);
      if (!eq) return [];
      return this.retencion.alertasRetencionDeEquipo(eq.academiaId, equipoId);
    });

    // Hooks de dominio en tiempo real (fire-and-forget seguro dentro de `EventosDominio`).
    this.eventosDominio.alGuardarAsistencia(async (ev) => {
      await this.encuestas.procesarAsistenciaGuardada(ev);
    });
    this.eventosDominio.alCerrarPartido(async (ev) => {
      await this.encuestas.procesarPartidoCerrado(ev);
    });
    this.eventosDominio.alSalirNino(async (ev) => {
      await this.encuestas.procesarSalidaNino(ev);
    });

    // Comandos internos de un toque en Telegram/WhatsApp: conservan el flujo activo.
    this.router.registrarComando(COMANDO_RESPONDER_ENCUESTA, {
      tipo: 'respuesta',
      conservaFlujo: true,
      ejecutar: (ctx, usuarioId) =>
        this.encuestas.manejarComandoRespuestaBot(ctx.argumento, usuarioId, ctx.mensaje.canal),
    });
    this.router.registrarComando(COMANDO_RESPONDER_SALIDA, {
      tipo: 'respuesta',
      conservaFlujo: true,
      ejecutar: (ctx, usuarioId) =>
        this.encuestas.manejarComandoSalidaBot(ctx.argumento, usuarioId),
    });
    this.router.registrarComando(COMANDO_AUTORIZAR_1581, {
      tipo: 'respuesta',
      conservaFlujo: true,
      ejecutar: (ctx, usuarioId) =>
        this.encuestas.manejarComandoAutorizacionBot(ctx.argumento, usuarioId, ctx.mensaje.canal),
    });
  }
}
