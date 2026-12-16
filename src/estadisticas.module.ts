import { Module, type OnModuleInit } from '@nestjs/common';
import { ConversacionModule } from './conversacion/conversacion.module';
import { EntrenamientosModule } from './entrenamientos.module';
import { FlowRegistry } from './conversacion/flow-registry.service';
import { Router } from './conversacion/router.service';
import { EstadisticasHandler } from './estadisticas/estadisticas.handler';
import { EstadisticasService } from './estadisticas/estadisticas.service';
import { AlertasFlujo, FLUJO_ALERTAS } from './estadisticas/alertas.flujo';
import { RegistroAlertasRetencion } from './estadisticas/alertas-retencion.registro';
import { AmbitoService } from './estadisticas/ambito';
import { RegistroAnalisis } from './estadisticas/analisis';
import { FLUJO_STATS_PARTIDOS, StatsPartidosFlujo } from './estadisticas/stats-partidos.flujo';
import { StatsFlujo } from './estadisticas/stats.flujo';
import { IdentidadModule } from './identidad/identidad.module';
import { OrganizacionModule } from './organizacion.module';
import { PartidosModule } from './partidos.module';
import { AlmacenPdf, AlmacenPdfPostgres } from './pdf/almacen-pdf';
import { COMANDO_PDF, PdfService } from './pdf/pdf.service';

/**
 * `/stats` (RF-6): el centro de estadísticas (`StatsFlujo`), la búsqueda
 * por nombre y `📅 Partidos` de la ficha.
 *
 * Los eventos y el marcador se siguen consultando con SQL crudo contra las
 * vistas `estadisticas_*` en vez de pasar por `EventosService`, pero los
 * minutos por partido de la ficha (`/stats`) sí usan `PartidosModule`
 * (`PartidosService`, `TiemposService` y `AlineacionService`). Además depende
 * de `OrganizacionModule` (para `JugadoresService`) e `IdentidadModule`
 * (`MembresiasService`, para resolver los equipos del usuario).
 */
@Module({
  imports: [
    ConversacionModule,
    IdentidadModule,
    OrganizacionModule,
    PartidosModule,
    EntrenamientosModule,
  ],
  providers: [
    EstadisticasService,
    EstadisticasHandler,
    StatsPartidosFlujo,
    AmbitoService,
    StatsFlujo,
    AlertasFlujo,
    RegistroAlertasRetencion,
    RegistroAnalisis,
    PdfService,
    { provide: AlmacenPdf, useClass: AlmacenPdfPostgres },
  ],
  // La IA (`src/ia`) y la API del panel (`src/api`) leen los mismos datos que `/stats`.
  exports: [AmbitoService, EstadisticasService, RegistroAnalisis, RegistroAlertasRetencion],
})
export class EstadisticasModule implements OnModuleInit {
  constructor(
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly handler: EstadisticasHandler,
    private readonly partidosFlujo: StatsPartidosFlujo,
    private readonly statsFlujo: StatsFlujo,
    private readonly pdf: PdfService,
    private readonly alertasFlujo: AlertasFlujo,
  ) {}

  onModuleInit(): void {
    this.registro.registrar(this.partidosFlujo.construir());
    this.registro.registrar(this.statsFlujo.construir());
    this.registro.registrar(this.alertasFlujo.construir());

    this.router.registrarComando('alertas', { tipo: 'flujo', flujoId: FLUJO_ALERTAS });

    this.router.registrarComando('stats', {
      tipo: 'respuesta',
      ejecutar: (ctx, usuarioId) => this.handler.stats(ctx.argumento, usuarioId),
    });

    // Ya no está en el catálogo (ni en el menú ni en /ayuda): queda solo
    // para quien lo escriba de memoria o toque un botón `cmd:tabla:` de un
    // mensaje viejo, y abre `/stats`.
    this.router.registrarComando('tabla', {
      tipo: 'respuesta',
      ejecutar: () => Promise.resolve(this.handler.tabla()),
    });

    // Atajo interno, solo alcanzable por el botón `📅 Partidos` de la ficha
    // (no va en el catálogo de /ayuda): entra al flujo con el jugador ya
    // elegido, igual que `continuarcarga` tras /reabrir.
    this.router.registrarComando('statspartidos', {
      tipo: 'flujo',
      flujoId: FLUJO_STATS_PARTIDOS,
      datosIniciales: (ctx) => ({ statsJugadorId: ctx.argumento ?? '' }),
    });

    // Interno, solo por el botón "📄 PDF" (`cmd:pdf:<id>`): manda el archivo
    // sin cortar el flujo en curso, así los botones de debajo siguen andando.
    this.router.registrarComando(COMANDO_PDF, {
      tipo: 'respuesta',
      conservaFlujo: true,
      ejecutar: (ctx) => this.pdf.responder(ctx.argumento),
    });
  }
}
