import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { TypedConfigService } from '../config/config.service';
import { ConversacionModule } from '../conversacion/conversacion.module';
import { FlowRegistry } from '../conversacion/flow-registry.service';
import { Router } from '../conversacion/router.service';
import { EstadisticasModule } from '../estadisticas.module';
import { RegistroAnalisis } from '../estadisticas/analisis';
import { IdentidadModule } from '../identidad/identidad.module';
import { MembresiasService } from '../identidad/membresias.service';
import { META_BASE_URL, OpenAiAdaptador } from './adaptadores/openai.adaptador';
import { AgenteService } from './agente.service';
import { ConsultasIaRepo } from './consultas-ia.repo';
import {
  CLAVE_PREGUNTA_INICIAL,
  FLUJO_PREGUNTA,
  FLUJO_PREGUNTA_FAMILIA,
  PreguntaFlujo,
} from './pregunta.flujo';
import { ProveedorIa, ProveedorIaApagado } from './proveedor-ia';
import { ReporteIaService } from './reporte.service';

/** El modelo de cada proveedor cuando `IA_MODELO` no dice otro. */
export const MODELO_POR_DEFECTO = { openai: 'gpt-4o-mini', meta: 'muse-ember-1.1' } as const;

/**
 * El adaptador que corresponde a `IA_PROVEEDOR`; apagado si falta su clave.
 * Se usa solo el elegido: cambiar de IA es cambiar la variable.
 */
export function proveedorDesdeConfig(config: TypedConfigService): ProveedorIa {
  const proveedor = config.get('IA_PROVEEDOR');
  const modelo = config.get('IA_MODELO') ?? MODELO_POR_DEFECTO[proveedor];

  switch (proveedor) {
    case 'openai': {
      const clave = config.get('OPENAI_API_KEY');

      return clave ? new OpenAiAdaptador(modelo, clave) : new ProveedorIaApagado();
    }
    case 'meta': {
      const clave = config.get('META_API_KEY');

      return clave
        ? new OpenAiAdaptador(modelo, clave, {
            proveedor: 'meta',
            baseURL: META_BASE_URL,
            esfuerzo: config.get('IA_ESFUERZO'),
          })
        : new ProveedorIaApagado();
    }
  }
}

/**
 * La IA de estadísticas. No tiene comando: lo que se escribe sin barra y
 * fuera de una conversación es una pregunta; para todo lo demás están los
 * comandos. El staff pregunta sobre todo el equipo; una familia, solo sobre
 * su hijo. Sin la clave del proveedor no se registra nada y el texto suelto
 * se sigue respondiendo como antes. También redacta el "🧠 Análisis" de la
 * ficha de `/stats` (`ReporteIaService`).
 */
@Module({
  imports: [ConversacionModule, IdentidadModule, EstadisticasModule],
  providers: [
    { provide: ProveedorIa, useFactory: proveedorDesdeConfig, inject: [TypedConfigService] },
    ConsultasIaRepo,
    AgenteService,
    PreguntaFlujo,
    ReporteIaService,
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
    private readonly reportes: ReporteIaService,
    private readonly analisis: RegistroAnalisis,
  ) {}

  onModuleInit(): void {
    if (!this.proveedor.activo) {
      this.logger.log('IA apagada: falta la clave del proveedor, el texto libre no va a la IA');
      return;
    }

    this.logger.log(`IA activa: ${this.proveedor.proveedor} / ${this.proveedor.modelo}`);
    this.registro.registrar(this.flujo.construir());
    this.registro.registrar(this.flujo.construirParaFamilias());
    this.analisis.registrar((pedido) => this.reportes.analizar(pedido));
    this.router.registrarTextoLibre(async (ctx, usuarioId) => {
      if (!usuarioId) return null;

      const datos = { [CLAVE_PREGUNTA_INICIAL]: ctx.argumento ?? '' };

      // Quien es staff en algún equipo pregunta como staff, aunque además
      // sea papá. Si no es ni staff ni familia, el texto suelto se responde
      // como siempre (orientarlo hacia /ayuda).
      if ((await this.membresias.equiposDe(usuarioId, 'editor')).length > 0) {
        return { tipo: 'delegar', flujoId: FLUJO_PREGUNTA, datos };
      }

      if ((await this.membresias.hijosDe(usuarioId)).length > 0) {
        return { tipo: 'delegar', flujoId: FLUJO_PREGUNTA_FAMILIA, datos };
      }

      return null;
    });
  }
}
