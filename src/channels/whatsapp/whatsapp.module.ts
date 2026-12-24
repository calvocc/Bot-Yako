import { Module } from '@nestjs/common';
import { ApiModule } from '../../api/api.module';
import { IngresoWhatsappService } from '../../auth/ingreso-whatsapp.service';
import { ConversacionModule } from '../../conversacion/conversacion.module';
import { IaModule } from '../../ia/ia.module';
import { IdentidadModule } from '../../identidad/identidad.module';
import { PersonalModule } from '../../personal/personal.module';
import { AvisosWhatsappModule } from './avisos-whatsapp.module';
import { ConsultasWhatsappService } from './consultas-whatsapp.service';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappService } from './whatsapp.service';

/** WhatsApp para las familias. No usa el `Router`: ningún comando del bot se abre por aquí. */
@Module({
  imports: [
    ApiModule,
    AvisosWhatsappModule,
    ConversacionModule,
    IaModule,
    IdentidadModule,
    PersonalModule,
  ],
  controllers: [WhatsappController],
  providers: [WhatsappService, IngresoWhatsappService, ConsultasWhatsappService],
})
export class WhatsappModule {}
