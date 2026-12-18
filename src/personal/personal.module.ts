import { Module } from '@nestjs/common';
import { IdentidadModule } from '../identidad/identidad.module';
import { PersonalService } from './personal.service';

@Module({
  imports: [IdentidadModule],
  providers: [PersonalService],
  exports: [PersonalService],
})
export class PersonalModule {}
