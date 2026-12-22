import { Module, type OnModuleInit } from '@nestjs/common';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { EventosDominioModule } from '../core/eventos-dominio/eventos-dominio.module';
import { EntrenamientosModule } from '../entrenamientos.module';
import { EstadisticasModule } from '../estadisticas.module';
import { FacturacionModule } from '../facturacion.module';
import { RetencionModule } from '../retencion.module';
import { TareasDiarias } from '../tareas/tareas-diarias';
import { describirSubidas, InsigniasService } from './insignias.service';

/**
 * Niveles e insignias de los jugadores. Se actualizan solos al cerrar un
 * partido, al guardar una asistencia y una vez al día.
 */
@Module({
  imports: [
    EventosDominioModule,
    EstadisticasModule,
    EntrenamientosModule,
    FacturacionModule,
    RetencionModule,
  ],
  providers: [InsigniasService],
  exports: [InsigniasService],
})
export class InsigniasModule implements OnModuleInit {
  constructor(
    private readonly tareas: TareasDiarias,
    private readonly eventosDominio: EventosDominio,
    private readonly insignias: InsigniasService,
  ) {}

  onModuleInit(): void {
    this.tareas.registrar('insignias_niveles', (hoy) => this.insignias.recalcularTodos(hoy));
    this.eventosDominio.alCerrarPartido(async (ev) => {
      const aviso = describirSubidas(await this.insignias.procesarPartidoCerrado(ev.partidoId));
      if (aviso) ev.avisos?.push(aviso);
    });
    this.eventosDominio.alGuardarAsistencia(async (ev) => {
      await this.insignias.procesarAsistencia(ev.entrenamientoId);
    });
  }
}
