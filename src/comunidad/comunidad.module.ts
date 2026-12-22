import { Module, type OnModuleInit } from '@nestjs/common';
import { AlmacenamientoModule } from '../almacenamiento';
import { EventosDominioModule } from '../core/eventos-dominio/eventos-dominio.module';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { FacturacionModule } from '../facturacion.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { InsigniasModule } from '../insignias/insignias.module';
import { RetencionModule } from '../retencion.module';
import { TareasDiarias } from '../tareas/tareas-diarias';
import { ComunidadFotosService } from './comunidad-fotos.service';
import { PublicacionesService } from './publicaciones.service';

/**
 * El muro del equipo y las fotos de Comunidad (docs/yako-comunidad.md).
 * Importa `InsigniasModule` para registrarse después: al cerrar un partido y
 * en la tarea diaria, los niveles y las insignias ya están guardados cuando se publica.
 */
@Module({
  imports: [
    AlmacenamientoModule,
    EventosDominioModule,
    FacturacionModule,
    IdentidadModule,
    InsigniasModule,
    RetencionModule,
  ],
  providers: [PublicacionesService, ComunidadFotosService],
  exports: [PublicacionesService, ComunidadFotosService],
})
export class ComunidadModule implements OnModuleInit {
  constructor(
    private readonly tareas: TareasDiarias,
    private readonly eventosDominio: EventosDominio,
    private readonly publicaciones: PublicacionesService,
    private readonly comunidadFotos: ComunidadFotosService,
  ) {}

  onModuleInit(): void {
    this.tareas.registrar('comunidad_publicaciones', () => this.publicaciones.sincronizar());
    this.tareas.registrar('comunidad_purgar_evidencias', () =>
      this.comunidadFotos.purgarEvidenciasVencidas(),
    );
    this.eventosDominio.alCerrarPartido(async (ev) => {
      await this.publicaciones.procesarPartidoCerrado(ev.partidoId);
    });
  }
}
