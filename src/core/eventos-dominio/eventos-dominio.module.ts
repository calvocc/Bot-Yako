import { Global, Module } from '@nestjs/common';
import { EventosDominio } from './eventos-dominio.service';

@Global()
@Module({
  providers: [EventosDominio],
  exports: [EventosDominio],
})
export class EventosDominioModule {}
