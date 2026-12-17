import { Module } from '@nestjs/common';
import { FacturacionModule } from '../facturacion.module';
import { CalendarioService } from './calendario.service';
import { TorneosService } from './torneos.service';

/** Campeonatos (Fase 4). La API los expone desde `ApiModule`. */
@Module({
  imports: [FacturacionModule],
  providers: [TorneosService, CalendarioService],
  exports: [TorneosService, CalendarioService],
})
export class TorneosModule {}
