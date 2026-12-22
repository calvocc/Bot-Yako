import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { CobrosModule } from '../cobros.module';
import { TypedConfigService } from '../config/config.service';
import { ConversacionModule } from '../conversacion/conversacion.module';
import { FlowRegistry } from '../conversacion/flow-registry.service';
import { Router } from '../conversacion/router.service';
import { EntrenamientosModule } from '../entrenamientos.module';
import { EstadisticasModule } from '../estadisticas.module';
import { RegistroAnalisis } from '../estadisticas/analisis';
import { FacturacionModule } from '../facturacion.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { MembresiasService } from '../identidad/membresias.service';
import { OrganizacionModule } from '../organizacion.module';
import { FLUJO_NUEVO_PARTIDO, CLAVE_PEDIDO } from '../partidos/nuevo-partido.flujo';
import { esPedidoDePartido, RegistroInterprete } from '../partidos/pedido-partido';
import { PartidosModule } from '../partidos.module';
import { RetencionModule } from '../retencion.module';
import { META_BASE_URL, OpenAiAdaptador } from './adaptadores/openai.adaptador';
import { AgenteService } from './agente.service';
import { AgenteAcademiaService } from './agente-academia.service';
import { ConsultasIaRepo } from './consultas-ia.repo';
import { InterpretePartidoService } from './interprete-partido.service';
import { FLUJO_PREGUNTA_ACADEMIA, PreguntaAcademiaFlujo } from './pregunta-academia.flujo';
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
 * La IA de estadísticas y dirección de academia. El texto libre pregunta sobre
 * un equipo (o sobre toda la academia si el admin tiene varios equipos y elige
 * esa opción), `/academia` abre directo el asistente de dirección (finanzas,
 * cartera, retención, entrenadores y equipos), y las familias preguntan sobre
 * su hijo. El staff también crea partidos escribiéndolos. Además redacta el "🧠 Análisis" de la ficha de `/stats`.
 */
@Module({
  imports: [
    ConversacionModule,
    IdentidadModule,
    OrganizacionModule,
    PartidosModule,
    EstadisticasModule,
    EntrenamientosModule,
    FacturacionModule,
    CobrosModule,
    RetencionModule,
  ],
  providers: [
    { provide: ProveedorIa, useFactory: proveedorDesdeConfig, inject: [TypedConfigService] },
    ConsultasIaRepo,
    AgenteService,
    AgenteAcademiaService,
    PreguntaFlujo,
    PreguntaAcademiaFlujo,
    ReporteIaService,
    InterpretePartidoService,
  ],
  exports: [AgenteService, AgenteAcademiaService],
})
export class IaModule implements OnModuleInit {
  private readonly logger = new Logger(IaModule.name);

  constructor(
    private readonly proveedor: ProveedorIa,
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly flujo: PreguntaFlujo,
    private readonly flujoAcademia: PreguntaAcademiaFlujo,
    private readonly membresias: MembresiasService,
    private readonly reportes: ReporteIaService,
    private readonly analisis: RegistroAnalisis,
    private readonly interprete: InterpretePartidoService,
    private readonly pedidosDePartido: RegistroInterprete,
  ) {}

  onModuleInit(): void {
    if (!this.proveedor.activo) {
      this.logger.log('IA apagada: falta la clave del proveedor, el texto libre no va a la IA');
      return;
    }

    this.logger.log(`IA activa: ${this.proveedor.proveedor} / ${this.proveedor.modelo}`);
    this.registro.registrar(this.flujo.construir());
    this.registro.registrar(this.flujo.construirParaFamilias());
    this.registro.registrar(this.flujoAcademia.construir());
    this.router.registrarComando('academia', {
      tipo: 'flujo',
      flujoId: FLUJO_PREGUNTA_ACADEMIA,
      datosIniciales: (ctx) => ({ [CLAVE_PREGUNTA_INICIAL]: ctx.argumento ?? '' }),
    });
    this.analisis.registrar((pedido) => this.reportes.analizar(pedido));
    this.pedidosDePartido.registrar((pedido) => this.interprete.interpretar(pedido));
    this.router.registrarTextoLibre(async (ctx, usuarioId) => {
      if (!usuarioId) return null;

      const datos = { [CLAVE_PREGUNTA_INICIAL]: ctx.argumento ?? '' };

      // Quien es staff en algún equipo pregunta como staff, aunque además
      // sea papá. Si no es ni staff ni familia, el texto suelto se responde
      // como siempre (orientarlo hacia /ayuda).
      if ((await this.membresias.equiposDe(usuarioId, 'editor')).length > 0) {
        // "partido el sábado contra Halcones" no es una pregunta: abre
        // /nuevopartido con lo que ya escribió.
        if (esPedidoDePartido(ctx.argumento ?? '')) {
          return {
            tipo: 'delegar',
            flujoId: FLUJO_NUEVO_PARTIDO,
            datos: { [CLAVE_PEDIDO]: ctx.argumento ?? '' },
          };
        }

        return { tipo: 'delegar', flujoId: FLUJO_PREGUNTA, datos };
      }

      if ((await this.membresias.hijosDe(usuarioId)).length > 0) {
        return { tipo: 'delegar', flujoId: FLUJO_PREGUNTA_FAMILIA, datos };
      }

      return null;
    });
  }
}
