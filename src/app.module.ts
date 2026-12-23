import { Module } from '@nestjs/common';
import { AlmacenamientoModule } from './almacenamiento/almacenamiento.module';
import { ApiModule } from './api/api.module';
import { TelegramModule } from './channels/telegram/telegram.module';
import { WhatsappModule } from './channels/whatsapp/whatsapp.module';
import { CobrosModule } from './cobros.module';
import { ComunidadModule } from './comunidad/comunidad.module';
import { ConfigModule } from './config/config.module';
import { ConversacionModule } from './conversacion/conversacion.module';
import { EventosDominioModule } from './core/eventos-dominio/eventos-dominio.module';
import { HealthModule } from './core/health/health.module';
import { RedisModule } from './core/redis/redis.module';
import { DbModule } from './db/db.module';
import { EntrenamientosModule } from './entrenamientos.module';
import { EstadisticasModule } from './estadisticas.module';
import { FacturacionModule } from './facturacion.module';
import { IaModule } from './ia/ia.module';
import { IdentidadModule } from './identidad/identidad.module';
import { InsigniasModule } from './insignias/insignias.module';
import { OrganizacionModule } from './organizacion.module';
import { PartidosModule } from './partidos.module';
import { RetencionModule } from './retencion.module';

@Module({
  imports: [
    ConfigModule,
    AlmacenamientoModule,
    DbModule,
    RedisModule,
    EventosDominioModule,
    HealthModule,
    ConversacionModule,
    IdentidadModule,
    OrganizacionModule,
    PartidosModule,
    EstadisticasModule,
    EntrenamientosModule,
    IaModule,
    FacturacionModule,
    CobrosModule,
    RetencionModule,
    InsigniasModule,
    ComunidadModule,
    ApiModule,
    WhatsappModule,
    // Va último a propósito: al arrancar publica el menú de comandos, y para
    // entonces los demás módulos ya registraron los suyos.
    TelegramModule,
  ],
})
export class AppModule {}
