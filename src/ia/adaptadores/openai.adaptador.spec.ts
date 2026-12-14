import {
  OpenAiAdaptador,
  parsearArgumentos,
  RESERVA_RAZONAMIENTO,
  type ClienteChatOpenAi,
} from './openai.adaptador';

type Crear = jest.Mock<Promise<unknown>, [Record<string, unknown>]>;

function cliente(respuesta: unknown): { cliente: ClienteChatOpenAi; create: Crear } {
  const create: Crear = jest
    .fn<Promise<unknown>, [Record<string, unknown>]>()
    .mockResolvedValue(respuesta);

  return { cliente: { chat: { completions: { create } } } as unknown as ClienteChatOpenAi, create };
}

describe('OpenAiAdaptador', () => {
  it('traduce el pedido a Chat Completions y la respuesta de vuelta', async () => {
    const { cliente: c, create } = cliente({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'resumen_equipo', arguments: '{"ambito":"temporada"}' },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 120, completion_tokens: 15 },
    });
    const adaptador = new OpenAiAdaptador('gpt-4o-mini', 'sk-prueba', { cliente: c });

    const respuesta = await adaptador.responder({
      sistema: 'reglas',
      maxTokens: 500,
      herramientas: [
        {
          nombre: 'resumen_equipo',
          descripcion: 'Resultados',
          parametros: { type: 'object', properties: {} },
        },
      ],
      mensajes: [
        { rol: 'usuario', texto: '¿Cómo vamos?' },
        {
          rol: 'asistente',
          llamadas: [
            { id: 'call_0', nombre: 'lista_partidos', argumentos: { ambito: 'temporada' } },
          ],
        },
        { rol: 'herramienta', llamadaId: 'call_0', resultado: '{"partidos":[]}' },
      ],
    });

    expect(respuesta).toEqual({
      texto: undefined,
      llamadas: [{ id: 'call_1', nombre: 'resumen_equipo', argumentos: { ambito: 'temporada' } }],
      uso: { entrada: 120, salida: 15 },
    });

    const enviado = create.mock.calls[0][0];

    expect(enviado).toMatchObject({
      model: 'gpt-4o-mini',
      max_completion_tokens: 500,
      messages: [
        { role: 'system', content: 'reglas' },
        { role: 'user', content: '¿Cómo vamos?' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_0',
              type: 'function',
              function: { name: 'lista_partidos', arguments: '{"ambito":"temporada"}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call_0', content: '{"partidos":[]}' },
      ],
      tools: [{ type: 'function', function: { name: 'resumen_equipo' } }],
    });
  });

  it('sin herramientas no manda `tools`', async () => {
    const { cliente: c, create } = cliente({
      choices: [{ message: { content: 'Hola' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });

    const respuesta = await new OpenAiAdaptador('gpt-4o-mini', 'k', { cliente: c }).responder({
      sistema: 's',
      maxTokens: 10,
      herramientas: [],
      mensajes: [{ rol: 'usuario', texto: 'x' }],
    });

    expect(respuesta.texto).toBe('Hola');
    expect(create.mock.calls[0][0]).not.toHaveProperty('tools');
    expect(create.mock.calls[0][0]).not.toHaveProperty('reasoning_effort');
  });

  it('con Meta (Muse) manda `max_tokens` y el resto igual que a OpenAI', async () => {
    const { cliente: c, create } = cliente({
      choices: [{ message: { content: '{"ok":true}' } }],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
    });
    const adaptador = new OpenAiAdaptador('muse-ember-1.1', 'k', {
      proveedor: 'meta',
      cliente: c,
    });

    const respuesta = await adaptador.responder({
      sistema: 's',
      maxTokens: 700,
      formato: 'json',
      herramientas: [
        {
          nombre: 'resumen_equipo',
          descripcion: 'd',
          parametros: { type: 'object', properties: {} },
        },
      ],
      mensajes: [{ rol: 'usuario', texto: 'x' }],
    });

    const enviado = create.mock.calls[0][0];

    expect(adaptador.proveedor).toBe('meta');
    expect(respuesta.texto).toBe('{"ok":true}');
    expect(enviado).toMatchObject({
      model: 'muse-ember-1.1',
      max_tokens: 700 + RESERVA_RAZONAMIENTO,
      reasoning_effort: 'low',
      response_format: { type: 'json_object' },
      tools: [{ type: 'function', function: { name: 'resumen_equipo' } }],
    });
    expect(enviado).not.toHaveProperty('max_completion_tokens');
  });
});

describe('parsearArgumentos', () => {
  it('tolera JSON roto o que no es un objeto', () => {
    expect(parsearArgumentos('{"a":1}')).toEqual({ a: 1 });
    expect(parsearArgumentos('{roto')).toEqual({});
    expect(parsearArgumentos('[1]')).toEqual({});
  });
});
