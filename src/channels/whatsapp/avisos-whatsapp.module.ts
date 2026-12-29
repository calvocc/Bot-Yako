import { Module } from '@nestjs/common';
import { PushModule } from '../../push/push.module';
import { AvisosWhatsappService } from './avisos-whatsapp.service';
import { BolsaWhatsappService } from './bolsa-whatsapp.service';
import { WhatsappAdapter } from './whatsapp.adapter';

/** Los avisos por WhatsApp. Quien tenga algo que avisar registra cómo se arma. */
@Module({
  imports: [PushModule],
  providers: [WhatsappAdapter, BolsaWhatsappService, AvisosWhatsappService],
  exports: [WhatsappAdapter, BolsaWhatsappService, AvisosWhatsappService],
})
export class AvisosWhatsappModule {}
