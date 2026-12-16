import { Module, type OnModuleInit } from '@nestjs/common';
import { CobrosModule } from './cobros.module';
import { EstadisticasModule } from './estadisticas.module';
import { RegistroAlertasRetencion } from './estadisticas/alertas-retencion.registro';
import { FacturacionModule } from './facturacion.module';
import { IdentidadModule } from './identidad/identidad.module';
import { MembresiasService } from './identidad/membresias.service';
import { RetencionService } from './retencion/retencion.service';
import { TareasDiarias } from './tareas/tareas-diarias';

/**
 * Satisfacción de las familias y alerta de retiro (Fase 3).
 * Registra el recálculo diario del semáforo en `POST /tareas/diarias`
 * y las alertas de retención para directores en `/alertas`
 * (sin tocar ni reescribir datos deportivos ni de cobros).
 */
@Module({
  imports: [IdentidadModule, EstadisticasModule, FacturacionModule, CobrosModule],
  providers: [RetencionService],
  exports: [RetencionService],
})
export class RetencionModule implements OnModuleInit {
  constructor(
    private readonly tareas: TareasDiarias,
    private readonly retencion: RetencionService,
    private readonly alertasRegistro: RegistroAlertasRetencion,
    private readonly membresias: MembresiasService,
  ) {}

  onModuleInit(): void {
    // Corre después de mensualidades/recordatorios (CobrosModule) para usar la cartera fresca del día.
    this.tareas.registrar('retencion_semaforo', (hoy) =>
      this.retencion.recalcularTodasLasAcademias(hoy),
    );

    // Solo los directores (admin del equipo) ven alertas de retención en `/alertas`.
    this.alertasRegistro.registrar(async (equipoId, usuarioId) => {
      const equiposAdmin = await this.membresias.equiposDe(usuarioId, 'admin');
      const eq = equiposAdmin.find((e) => e.equipoId === equipoId);
      if (!eq) return [];
      return this.retencion.alertasRetencionDeEquipo(eq.academiaId, equipoId);
    });
  }
}
