export interface Anotado {
  nombre: string;
  nino: string;
  academia: string;
}

const enAparato = (dispositivo: string | null): string[] =>
  dispositivo ? ['', `Al confirmar entras a Yako en: ${dispositivo}`] : [];

/** Lo que Yako responde a las familias por WhatsApp. */
export const textos = {
  botonSi: 'Sí, soy yo',
  botonNoFui: 'No fui yo',
  botonNoSoy: 'No soy yo',
  botonAbrir: 'Abrir Yako',

  confirmarIngreso: (d: { dispositivo: string | null; acceso: string }): string =>
    [
      '🔐 *¿Quieres entrar a Yako?*',
      ...(d.dispositivo ? [`Aparato: ${d.dispositivo}`] : []),
      `Acceso: ${d.acceso}`,
      '',
      'Si no fuiste tú, toca «No fui yo» y nadie entra.',
    ].join('\n'),

  entraste: (): string => '✅ Listo. Vuelve a la página: Yako ya se está abriendo.',
  rechazado: (): string => '🚫 Nadie entró a tu cuenta.',
  vencido: (): string => '⏳ Ese código ya venció o se usó. Abre Yako y pide entrar otra vez.',

  confirmarPersona: (anotados: readonly Anotado[], dispositivo: string | null): string => {
    const [uno] = anotados;
    const pregunta =
      anotados.length === 1
        ? [`¿Eres ${uno.nombre}, acudiente de *${uno.nino}* en ${uno.academia}?`]
        : [
            'Este celular está anotado así. ¿Eres tú?',
            '',
            ...anotados.map((a) => `• ${a.nombre}, acudiente de *${a.nino}* en ${a.academia}`),
          ];

    return [...pregunta, ...enAparato(dispositivo)].join('\n');
  },

  conectado: (ninos: readonly string[], entro: boolean): string =>
    [
      `✅ *Listo. Ya puedes seguir a ${lista(ninos)}.*`,
      '',
      entro
        ? 'Vuelve a la página: Yako ya se está abriendo.'
        : 'Abre Yako y pide entrar otra vez para verlo.',
    ].join('\n'),

  noEra: (): string =>
    'Gracias por avisar. No conectamos nada. Si la academia anotó mal este celular, cuéntales para que lo corrijan.',

  pedirCelular: (): string =>
    'Para saber quién eres necesitamos el celular que anotó la academia. Toca el botón para compartir el tuyo.',
  contactoAjeno: (): string =>
    'Ese contacto no nos sirve: tiene que ser tu propio número. Compártelo con el botón.',

  noAnotado: (): string =>
    'Ninguna academia tiene anotado este celular. Pídele a la tuya que lo ponga en la ficha de tu hijo, o que te mande el enlace de invitación.',

  usaTelegram: (): string =>
    'Este celular ya tiene una cuenta en Yako que no podemos abrir por WhatsApp. Entra con Telegram, como siempre.',

  invitacionYaNoSirve: (): string =>
    '⏳ Este enlace ya no sirve. Pídele a la academia que te mande otro.',

  bloqueada: (): string =>
    '🚫 Esta cuenta está bloqueada por un reporte grave que Yako está revisando.',

  ayuda: (): string =>
    '👋 Soy Yako. Por aquí entras a ver a tu hijo: abre la página, elige WhatsApp y envía el mensaje que aparece escrito.',

  error: (): string => 'Algo falló de nuestro lado. Inténtalo otra vez en un momento.',
};

function lista(nombres: readonly string[]): string {
  const unicos = [...new Set(nombres)];

  return unicos.length < 2
    ? (unicos[0] ?? '')
    : `${unicos.slice(0, -1).join(', ')} y ${unicos[unicos.length - 1]}`;
}
