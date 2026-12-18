import { Module, type OnModuleInit } from '@nestjs/common';
import { ConversacionModule } from '../conversacion/conversacion.module';
import { Router } from '../conversacion/router.service';
import { FacturacionModule } from '../facturacion.module';
import { RetencionModule } from '../retencion.module';
import { PrivacidadService } from './privacidad.service';

export const COMANDO_PRIVACIDAD = 'privacidad';

/**
 * Privacidad y Ley 1581 de 2012 (Habeas Data): exportación de datos,
 * solicitudes de rectificación/supresión/revocatoria, anonimización segura
 * y comando `/privacidad` en mensajería.
 */
@Module({
  imports: [ConversacionModule, FacturacionModule, RetencionModule],
  providers: [PrivacidadService],
  exports: [PrivacidadService],
})
export class PrivacidadModule implements OnModuleInit {
  constructor(
    private readonly router: Router,
    private readonly privacidad: PrivacidadService,
  ) {}

  onModuleInit(): void {
    this.router.registrarComando(COMANDO_PRIVACIDAD, {
      tipo: 'respuesta',
      conservaFlujo: true,
      ejecutar: (_ctx, usuarioId) => this.privacidad.responderComandoPrivacidad(usuarioId),
    });
  }
}
