import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { TypedConfigService } from '../config/config.service';
import { ConversacionModule } from '../conversacion/conversacion.module';
import { FlowRegistry } from '../conversacion/flow-registry.service';
import { Router } from '../conversacion/router.service';
import { EstadisticasModule } from '../estadisticas.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { OpenAiAdaptador } from './adaptadores/openai.adaptador';
import { AgenteService } from './agente.service';
import { ConsultasIaRepo } from './consultas-ia.repo';
import { CLAVE_PREGUNTA_INICIAL, FLUJO_PREGUNTA, PreguntaFlujo } from './pregunta.flujo';
import { ProveedorIa, ProveedorIaApagado } from './proveedor-ia';

/** El adaptador que corresponde a `IA_PROVEEDOR`; apagado si falta su clave. */
export function proveedorDesdeConfig(config: TypedConfigService): ProveedorIa {
  const modelo = config.get('IA_MODELO');

  switch (config.get('IA_PROVEEDOR')) {
    case 'openai': {
      const clave = config.get('OPENAI_API_KEY');

      return clave ? new OpenAiAdaptador(modelo, clave) : new ProveedorIaApagado();
    }
  }
}

/**
 * `/pregunta`: la IA de estadísticas. Sin la clave del proveedor el comando
 * no se registra, así que tampoco aparece en `/ayuda` ni en el menú.
 */
@Module({
  imports: [ConversacionModule, IdentidadModule, EstadisticasModule],
  providers: [
    { provide: ProveedorIa, useFactory: proveedorDesdeConfig, inject: [TypedConfigService] },
    ConsultasIaRepo,
    AgenteService,
    PreguntaFlujo,
  ],
})
export class IaModule implements OnModuleInit {
  private readonly logger = new Logger(IaModule.name);

  constructor(
    private readonly proveedor: ProveedorIa,
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly flujo: PreguntaFlujo,
  ) {}

  onModuleInit(): void {
    if (!this.proveedor.activo) {
      this.logger.log('IA apagada: falta la clave del proveedor, /pregunta no se registra');
      return;
    }

    this.logger.log(`IA activa: ${this.proveedor.proveedor} / ${this.proveedor.modelo}`);
    this.registro.registrar(this.flujo.construir());
    this.router.registrarComando('pregunta', {
      tipo: 'flujo',
      flujoId: FLUJO_PREGUNTA,
      datosIniciales: (ctx) => ({ [CLAVE_PREGUNTA_INICIAL]: ctx.argumento ?? '' }),
    });
  }
}
