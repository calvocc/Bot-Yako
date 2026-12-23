import type { TypedConfigService } from '../../config/config.service';
import { WhatsappAdapter } from './whatsapp.adapter';

const valores: Record<string, string> = {
  WHATSAPP_API_URL: 'https://meta.prueba/',
  WHATSAPP_API_VERSION: 'v27.0',
  WHATSAPP_PHONE_NUMBER_ID: '55',
  WHATSAPP_ACCESS_TOKEN: 'clave-secreta',
};

describe('WhatsappAdapter', () => {
  const adaptador = new WhatsappAdapter({
    get: (clave: string) => valores[clave],
  } as unknown as TypedConfigService);
  const pedidos: { url: string; cuerpo: Record<string, unknown> }[] = [];
  let respuesta: () => Response;

  beforeEach(() => {
    pedidos.length = 0;
    respuesta = () => Response.json({ messages: [{ id: 'wamid.9' }] });
    jest.spyOn(global, 'fetch').mockImplementation((url, init) => {
      pedidos.push({
        url: url as string,
        cuerpo: JSON.parse(init?.body as string) as Record<string, unknown>,
      });
      return Promise.resolve(respuesta());
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('manda botones a un celular', async () => {
    const enviado = await adaptador.enviar(
      { canal: 'whatsapp', chatId: '573101234567' },
      { texto: '¿Eres tú?', botones: [{ id: 'si', texto: 'Sí' }] },
    );

    expect(enviado).toEqual({ mensajeId: 'wamid.9' });
    expect(pedidos).toEqual([
      {
        url: 'https://meta.prueba/v27.0/55/messages',
        cuerpo: {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: '573101234567',
          type: 'interactive',
          interactive: {
            type: 'button',
            body: { text: '¿Eres tú?' },
            action: { buttons: [{ type: 'reply', reply: { id: 'si', title: 'Sí' } }] },
          },
        },
      },
    ]);
  });

  it('a quien oculta el celular le escribe por su user_id, y se lo pide con el botón', async () => {
    await adaptador.enviar(
      { canal: 'whatsapp', chatId: 'CO.1' },
      { texto: 'Compártelo', pedirCelular: true },
    );

    expect(pedidos[0].cuerpo).toMatchObject({
      recipient: 'CO.1',
      interactive: { type: 'request_contact_info', action: { name: 'request_contact_info' } },
    });
    expect(pedidos[0].cuerpo).not.toHaveProperty('to');
  });

  it('un fallo de Meta no deja ver la clave ni el celular', async () => {
    respuesta = () =>
      Response.json(
        { error: { code: 131030, message: 'El 573101234567 no está en la lista' } },
        { status: 400 },
      );
    const error = await adaptador
      .enviar({ canal: 'whatsapp', chatId: '573101234567' }, { texto: 'Hola' })
      .catch((e: Error) => e.message);

    expect(error).toBe('WhatsApp respondió 400 (código 131030, -)');
  });
});
