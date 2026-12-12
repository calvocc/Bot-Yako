import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { TypedConfigService } from '../config/config.service';
import { ConversacionModule } from '../conversacion/conversacion.module';
import { FlowRegistry } from '../conversacion/flow-registry.service';
import { Router } from '../conversacion/router.service';
import { EstadisticasModule } from '../estadisticas.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { MembresiasService } from '../identidad/membresias.service';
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
 * La IA de estadísticas. No tiene comando: lo que el staff escribe sin barra
 * y fuera de una conversación es una pregunta; para todo lo demás están los
 * comandos. Sin la clave del proveedor no se registra nada y el texto suelto
 * se sigue respondiendo como antes.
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
    private readonly membresias: MembresiasService,
  ) {}

  onModuleInit(): void {
    if (!this.proveedor.activo) {
      this.logger.log('IA apagada: falta la clave del proveedor, el texto libre no va a la IA');
      return;
    }

    this.logger.log(`IA activa: ${this.proveedor.proveedor} / ${this.proveedor.modelo}`);
    this.registro.registrar(this.flujo.construir());
    this.router.registrarTextoLibre(async (ctx, usuarioId) => {
      // Por ahora solo staff: a quien no lo es, el texto suelto se le
      // responde como siempre (orientarlo hacia /ayuda).
      if (!usuarioId) return null;
      if ((await this.membresias.equiposDe(usuarioId, 'editor')).length === 0) return null;

      return {
        tipo: 'delegar',
        flujoId: FLUJO_PREGUNTA,
        datos: { [CLAVE_PREGUNTA_INICIAL]: ctx.argumento ?? '' },
      };
    });
  }
}
