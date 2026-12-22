import { Module, type OnModuleInit } from '@nestjs/common';
import { EventosDominioModule } from '../core/eventos-dominio/eventos-dominio.module';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { FacturacionModule } from '../facturacion.module';
import { InsigniasModule } from '../insignias/insignias.module';
import { TareasDiarias } from '../tareas/tareas-diarias';
import { PublicacionesService } from './publicaciones.service';

/**
 * El muro del equipo (docs/yako-comunidad.md). Importa `InsigniasModule` para
 * registrarse después: al cerrar un partido y en la tarea diaria, los niveles
 * y las insignias ya están guardados cuando se publica.
 */
@Module({
  imports: [EventosDominioModule, FacturacionModule, InsigniasModule],
  providers: [PublicacionesService],
  exports: [PublicacionesService],
})
export class ComunidadModule implements OnModuleInit {
  constructor(
    private readonly tareas: TareasDiarias,
    private readonly eventosDominio: EventosDominio,
    private readonly publicaciones: PublicacionesService,
  ) {}

  onModuleInit(): void {
    this.tareas.registrar('comunidad_publicaciones', () => this.publicaciones.sincronizar());
    this.eventosDominio.alCerrarPartido(async (ev) => {
      await this.publicaciones.procesarPartidoCerrado(ev.partidoId);
    });
  }
}
