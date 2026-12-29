import { Module } from '@nestjs/common';
import { CanalesService } from './canales.service';
import { EnviadorPush } from './enviador-push';
import { PushService } from './push.service';

/** Los avisos que suenan en el navegador o en la app instalada, y por dónde los quiere cada quien. */
@Module({
  providers: [CanalesService, EnviadorPush, PushService],
  exports: [CanalesService, EnviadorPush, PushService],
})
export class PushModule {}
