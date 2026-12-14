import OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import {
  ProveedorIa,
  type LlamadaHerramienta,
  type MensajeIa,
  type PedidoIa,
  type RespuestaIa,
} from '../proveedor-ia';

/** Lo que el adaptador necesita del cliente: así los tests no van a la red. */
export interface ClienteChatOpenAi {
  chat: { completions: Pick<OpenAI['chat']['completions'], 'create'> };
}

/** Lo que tarda como mucho una vuelta; `/pregunta` hace varias. */
const TIMEOUT_MS = 30_000;

/** La Meta Model API (Muse) habla el mismo Chat Completions que OpenAI. */
export const META_BASE_URL = 'https://api.meta.ai/v1';

/** Los proveedores que hablan Chat Completions y usan este adaptador. */
export type ProveedorCompatible = 'openai' | 'meta';

/** Cuánto piensa un modelo de razonamiento (Muse) antes de responder. */
export type EsfuerzoRazonamiento = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * Muse razona y lo que piensa cuenta dentro del tope de salida: sin este
 * margen, el razonamiento se come los tokens de la respuesta y llega vacía.
 */
export const RESERVA_RAZONAMIENTO = 4000;

export interface OpcionesAdaptador {
  /** Queda en `consultas_ia.proveedor`. Por defecto, `openai`. */
  proveedor?: ProveedorCompatible;
  /** Otro servidor compatible (Meta); sin esto, el de OpenAI. */
  baseURL?: string;
  /** Solo Meta: sin esto, Muse piensa al máximo (lento y gasta el tope). */
  esfuerzo?: EsfuerzoRazonamiento;
  /** Para los tests: así no van a la red. */
  cliente?: ClienteChatOpenAi;
}

/**
 * OpenAI (GPT-4o-mini y compañía) o Meta (Muse) con la API de Chat
 * Completions y tool calling. Solo traduce: el bucle de herramientas vive en
 * `AgenteService`.
 */
export class OpenAiAdaptador extends ProveedorIa {
  readonly proveedor: ProveedorCompatible;
  readonly activo = true;
  private readonly cliente: ClienteChatOpenAi;
  private readonly esfuerzo: EsfuerzoRazonamiento;

  constructor(
    readonly modelo: string,
    apiKey: string,
    { proveedor = 'openai', baseURL, esfuerzo = 'low', cliente }: OpcionesAdaptador = {},
  ) {
    super();
    this.proveedor = proveedor;
    this.esfuerzo = esfuerzo;
    this.cliente = cliente ?? new OpenAI({ apiKey, baseURL, timeout: TIMEOUT_MS, maxRetries: 1 });
  }

  async responder(pedido: PedidoIa): Promise<RespuestaIa> {
    const respuesta = await this.cliente.chat.completions.create({
      model: this.modelo,
      // OpenAI pide `max_completion_tokens`; Meta, el clásico `max_tokens`, con
      // margen para razonar y el esfuerzo acotado.
      ...(this.proveedor === 'openai'
        ? { max_completion_tokens: pedido.maxTokens }
        : {
            max_tokens: pedido.maxTokens + RESERVA_RAZONAMIENTO,
            reasoning_effort: this.esfuerzo,
          }),
      messages: [{ role: 'system', content: pedido.sistema }, ...pedido.mensajes.map(aOpenAi)],
      ...(pedido.formato === 'json' ? { response_format: { type: 'json_object' as const } } : {}),
      ...(pedido.herramientas.length > 0
        ? {
            tools: pedido.herramientas.map((h): ChatCompletionTool => ({
              type: 'function',
              function: {
                name: h.nombre,
                description: h.descripcion,
                parameters: { ...h.parametros },
              },
            })),
          }
        : {}),
    });

    const mensaje = respuesta.choices[0]?.message;
    const llamadas: LlamadaHerramienta[] = (mensaje?.tool_calls ?? []).flatMap((llamada) =>
      llamada.type === 'function'
        ? [
            {
              id: llamada.id,
              nombre: llamada.function.name,
              argumentos: parsearArgumentos(llamada.function.arguments),
            },
          ]
        : [],
    );

    return {
      texto: mensaje?.content ?? undefined,
      llamadas,
      uso: {
        entrada: respuesta.usage?.prompt_tokens ?? 0,
        salida: respuesta.usage?.completion_tokens ?? 0,
      },
    };
  }
}

function aOpenAi(mensaje: MensajeIa): ChatCompletionMessageParam {
  switch (mensaje.rol) {
    case 'usuario':
      return { role: 'user', content: mensaje.texto };
    case 'asistente':
      return {
        role: 'assistant',
        content: mensaje.texto ?? null,
        ...(mensaje.llamadas?.length
          ? {
              tool_calls: mensaje.llamadas.map((l) => ({
                id: l.id,
                type: 'function' as const,
                function: { name: l.nombre, arguments: JSON.stringify(l.argumentos) },
              })),
            }
          : {}),
      };
    case 'herramienta':
      return { role: 'tool', tool_call_id: mensaje.llamadaId, content: mensaje.resultado };
  }
}

/** El modelo puede mandar JSON roto: mejor una herramienta sin argumentos que una excepción. */
export function parsearArgumentos(texto: string): Record<string, unknown> {
  try {
    const valor: unknown = JSON.parse(texto);

    return valor && typeof valor === 'object' && !Array.isArray(valor)
      ? (valor as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
