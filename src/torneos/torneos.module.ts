import { Module } from '@nestjs/common';
import { TorneosService } from './torneos.service';

/** Campeonatos (Fase 4). La API los expone desde `ApiModule`. */
@Module({
  providers: [TorneosService],
  exports: [TorneosService],
})
export class TorneosModule {}
