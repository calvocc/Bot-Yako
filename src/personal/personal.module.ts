import { Module } from '@nestjs/common';
import { FacturacionModule } from '../facturacion.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { PagosPersonalService } from './pagos-personal.service';
import { PersonalService } from './personal.service';

@Module({
  imports: [IdentidadModule, FacturacionModule],
  providers: [PersonalService, PagosPersonalService],
  exports: [PersonalService, PagosPersonalService],
})
export class PersonalModule {}
