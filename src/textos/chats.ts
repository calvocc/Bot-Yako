/** Sumar WhatsApp o Telegram a una cuenta que ya existe. Los dos chats dicen lo mismo. */
export type NombreChat = 'WhatsApp' | 'Telegram';

export const nombreDeChat = (canal: 'telegram' | 'whatsapp'): NombreChat =>
  canal === 'whatsapp' ? 'WhatsApp' : 'Telegram';

export const textos = {
  botonSi: 'Sí, conectar',
  botonNo: 'No fui yo',

  confirmar: (d: { chat: NombreChat; cuenta: string; dispositivo: string | null }): string =>
    [
      `🔐 *¿Conectar este ${d.chat} a tu cuenta?*`,
      `Cuenta: ${d.cuenta}`,
      ...(d.dispositivo ? [`Lo pidió: ${d.dispositivo}`] : []),
      '',
      `Quien use este ${d.chat} podrá entrar con tu cuenta. Si no lo pediste tú, toca «No fui yo».`,
    ].join('\n'),

  listo: (): string => '✅ *Listo.* Desde ahora entras a Yako también por aquí.',
  rechazado: (): string => '🚫 No conectamos nada.',
  yaEstaba: (chat: NombreChat): string => `Este ${chat} ya está conectado a tu cuenta.`,
  otraCuenta: (chat: NombreChat): string =>
    chat === 'WhatsApp'
      ? 'Este WhatsApp ya entra con otra cuenta de Yako. Desconéctalo primero allá, en Seguridad.'
      : 'Este Telegram ya entra con otra cuenta de Yako. Usa el Telegram con el que quieres entrar a esta.',
  tieneOtro: (chat: NombreChat): string =>
    `Tu cuenta ya tiene otro ${chat} conectado.${chat === 'WhatsApp' ? ' Desconéctalo primero en Seguridad.' : ''}`,
  vencido: (): string => '⏳ Ese código ya venció o se usó. Pide otro en Yako, en Seguridad.',
  repetir: 'Toca uno de los dos botones:',
};
