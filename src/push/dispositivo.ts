/** Los servicios de avisos de los navegadores. Nada más: el servidor va a esa dirección. */
const SERVICIOS = [
  'fcm.googleapis.com',
  'jmt17.google.com',
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
];

/** La dirección la manda el navegador: sin esto se podría apuntar a una de la red interna. */
export function esEndpointPush(valor: unknown): valor is string {
  if (typeof valor !== 'string' || valor.length > 1000 || !URL.canParse(valor)) return false;
  const { protocol, hostname, port, username, password } = new URL(valor);

  return (
    protocol === 'https:' &&
    port === '' &&
    username === '' &&
    password === '' &&
    SERVICIOS.some((s) => hostname === s || hostname.endsWith(`.${s}`))
  );
}
