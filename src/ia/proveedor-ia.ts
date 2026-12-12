/**
 * El puerto de IA: lo único que el resto de Yako sabe de "la IA".
 *
 * Ningún tipo de acá menciona a OpenAI, Anthropic ni a ningún otro: cada
 * proveedor es un adaptador en `adaptadores/` que traduce desde y hacia
 * estos tipos. Cambiar de modelo es cambiar `IA_PROVEEDOR`/`IA_MODELO`; las
 * herramientas, los prompts y los permisos no se tocan.
 */

/** JSON Schema de los parámetros de una herramienta (el subconjunto que entienden todos). */
export interface EsquemaParametros {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface HerramientaIa {
  nombre: string;
  descripcion: string;
  parametros: EsquemaParametros;
}

export interface LlamadaHerramienta {
  /** Id que pone el proveedor; se devuelve con el resultado. */
  id: string;
  nombre: string;
  /** Ya parseados; `{}` si el modelo mandó algo que no es JSON. */
  argumentos: Record<string, unknown>;
}

export type MensajeIa =
  | { rol: 'usuario'; texto: string }
  | { rol: 'asistente'; texto?: string; llamadas?: LlamadaHerramienta[] }
  | { rol: 'herramienta'; llamadaId: string; resultado: string };

export interface PedidoIa {
  sistema: string;
  mensajes: MensajeIa[];
  herramientas: HerramientaIa[];
  maxTokens: number;
  /** `'json'`: la respuesta tiene que ser un objeto JSON (el reporte de la ficha). */
  formato?: 'texto' | 'json';
}

export interface RespuestaIa {
  texto?: string;
  llamadas: LlamadaHerramienta[];
  uso: { entrada: number; salida: number };
}

/** Token de DI: Nest inyecta el adaptador que corresponde a la configuración. */
export abstract class ProveedorIa {
  /** Para registrar qué respondió qué (`consultas_ia`), y comparar modelos. */
  abstract readonly proveedor: string;
  abstract readonly modelo: string;
  /** `false` sin clave: `/pregunta` ni se registra. */
  abstract readonly activo: boolean;

  abstract responder(pedido: PedidoIa): Promise<RespuestaIa>;
}

/** Sin clave configurada: nunca se llama, pero deja la DI resuelta. */
export class ProveedorIaApagado extends ProveedorIa {
  readonly proveedor = 'ninguno';
  readonly modelo = 'ninguno';
  readonly activo = false;

  responder(): Promise<RespuestaIa> {
    return Promise.reject(new Error('La IA no está configurada'));
  }
}
