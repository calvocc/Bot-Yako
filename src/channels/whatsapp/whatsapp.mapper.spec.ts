import { mapearWebhook, type WebhookWhatsApp } from './whatsapp.mapper';

const envio = (mensajes: object[], contactos: object[] = [], numero = '1'): WebhookWhatsApp => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      changes: [
        {
          field: 'messages',
          value: { metadata: { phone_number_id: numero }, contacts: contactos, messages: mensajes },
        },
      ],
    },
  ],
});
const base = { id: 'wamid.1', timestamp: '1766500000', from_user_id: 'CO.1' };

describe('mapearWebhook', () => {
  it('la identidad es el user_id y el celular va aparte', () => {
    const [m] = mapearWebhook(
      envio(
        [{ ...base, from: '573101234567', type: 'text', text: { body: 'Hola' } }],
        [{ profile: { name: 'Ana' }, wa_id: '573101234567', user_id: 'CO.1' }],
      ),
      '1',
    );

    expect(m).toMatchObject({
      canal: 'whatsapp',
      canalUserId: 'CO.1',
      chatId: '573101234567',
      celular: '+573101234567',
      nombre: 'Ana',
      texto: 'Hola',
    });
    expect(m.recibidoEn.getTime()).toBe(1766500000000);
  });

  it('sin celular se responde al user_id', () => {
    const [m] = mapearWebhook(envio([{ ...base, type: 'text', text: { body: 'Hola' } }]), '1');

    expect(m).toMatchObject({ canalUserId: 'CO.1', chatId: 'CO.1', celular: null });
  });

  it('lee botones y listas', () => {
    const ids = mapearWebhook(
      envio([
        { ...base, type: 'interactive', interactive: { button_reply: { id: 'a' } } },
        { ...base, type: 'interactive', interactive: { list_reply: { id: 'b' } } },
      ]),
      '1',
    ).map((m) => m.seleccionId);

    expect(ids).toEqual(['a', 'b']);
  });

  it('solo confía en el contacto compartido con el botón oficial', () => {
    const contacto = (origin: string) => ({
      ...base,
      type: 'contacts',
      contacts: [{ origin, phones: [{ phone: '+57 310 123 4567', wa_id: '573101234567' }] }],
    });
    const [propio, ajeno] = mapearWebhook(
      envio([contacto('contact_request'), contacto('other')]),
      '1',
    );

    expect(propio.contacto).toEqual({ celular: '+573101234567' });
    expect(ajeno.contacto).toEqual({ celular: null });
  });

  it('no toma el celular de otra persona del mismo envío', () => {
    const [m] = mapearWebhook(
      envio([{ ...base, type: 'text' }], [{ wa_id: '573009999999', user_id: 'CO.2' }]),
      '1',
    );

    expect(m.celular).toBeNull();
  });

  it('ignora otro número, estados de entrega y cuerpos raros', () => {
    expect(mapearWebhook(envio([base], [], '2'), '1')).toEqual([]);
    expect(
      mapearWebhook(
        {
          object: 'whatsapp_business_account',
          entry: [
            { changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1' } } }] },
          ],
        },
        '1',
      ),
    ).toEqual([]);
    expect(mapearWebhook({}, '1')).toEqual([]);
    expect(mapearWebhook(undefined as never, '1')).toEqual([]);
  });
});
