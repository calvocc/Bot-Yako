import { esEndpointPush } from './dispositivo';

describe('esEndpointPush', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QAbc',
    'https://wns2-bl2p.notify.windows.com/w/?token=abc',
  ])('acepta el servicio de un navegador: %s', (url) => {
    expect(esEndpointPush(url)).toBe(true);
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://fcm.googleapis.com@169.254.169.254/',
    'https://fcm.googleapis.com.malo.co/abc',
    'https://malopush.apple.com/abc',
    'https://localhost/abc',
    'https://10.0.0.1/abc',
    'no es una dirección',
    '',
    null,
    `https://web.push.apple.com/${'a'.repeat(1000)}`,
  ])('rechaza lo demás: %s', (url) => {
    expect(esEndpointPush(url)).toBe(false);
  });
});
