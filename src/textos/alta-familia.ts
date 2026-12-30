import { nombreDePila } from '../api/acudiente-invitacion';
import { plano } from './alta-academia';

/** Lo que se le dice en el chat a quien crea su equipo, o entra a uno con un código. */
export const textos = {
  botonCrear: 'Sí, crearlo',
  botonEntrar: 'Sí, entrar',
  botonUsaTelegram: 'Ya uso Telegram',
  botonNo: 'No fui yo',

  confirmar: (d: {
    tipo: 'equipo' | 'codigo';
    nombre: string;
    equipo: string;
    partidosCompletosGratis: number;
    dispositivo: string | null;
    usaTelegram: boolean;
  }): string =>
    [
      d.tipo === 'equipo'
        ? `Hola, ${plano(nombreDePila(d.nombre))}. ¿Creamos el equipo *${plano(d.equipo)}*?`
        : `Hola, ${plano(nombreDePila(d.nombre))}. ¿Entras a Yako para seguir a tu hijo en *${plano(d.equipo)}*?`,
      '',
      d.partidosCompletosGratis >= 1
        ? 'Es gratis siempre, con tu primer partido completo abierto.'
        : 'Es gratis siempre.',
      ...(d.usaTelegram
        ? ['', `Si ya entras a Yako con Telegram, toca «${textos.botonUsaTelegram}».`]
        : []),
      ...(d.dispositivo ? ['', `Al confirmar entras a Yako en: ${d.dispositivo}`] : []),
    ].join('\n'),

  creado: (equipo: string): string =>
    `✅ *${plano(equipo)} ya está en Yako.*\n\nVuelve a la página: ya estás adentro.`,
  entraste: (): string => '✅ Listo. Vuelve a la página para decirnos cuál es tu hijo.',
  pedirCelular: (): string =>
    'Para seguir necesitamos saber si ya tienes cuenta. Compártenos tu celular con el botón.',
  sigueEnTelegram: (): string =>
    'No creamos nada. Vuelve a la página y confirma con Telegram: así todo queda en la misma cuenta.',
  rechazada: (): string => '🚫 No creamos nada y nadie entró a tu cuenta.',
  vencida: (): string => '⏳ Ese código ya venció o se usó. Vuelve a la página y hazlo otra vez.',
  muchosEquipos: (maximo: number): string =>
    `Ya tienes ${maximo} equipos, que es lo máximo por persona.`,
  repetir: 'Toca uno de los dos botones:',

  // Avisos: sin el nombre de ningún niño, porque salen en la pantalla bloqueada.
  pidenEntrar: (equipo: string): string =>
    `👋 Una familia quiere entrar a *${plano(equipo)}*. Entra a Yako y confirma si la conoces.`,
  confirmada: (equipo: string): string =>
    `✅ Ya estás en *${plano(equipo)}*. Entra a Yako para ver los partidos de tu hijo.`,
  rechazadaPorElDueno: (equipo: string): string =>
    `No pudieron confirmar tu solicitud en *${plano(equipo)}*. Habla con quien te mandó el código.`,

  enLaCampana: {
    solicitud: (equipo: string) => ({
      titulo: 'Una familia quiere entrar',
      texto: `${equipo}. Confirma si la conoces.`,
    }),
    confirmada: (equipo: string) => ({
      titulo: 'Ya te confirmaron',
      texto: `Entraste a ${equipo}.`,
    }),
    rechazada: (equipo: string) => ({
      titulo: 'No te confirmaron',
      texto: `${equipo}. Habla con quien te mandó el código.`,
    }),
  },
};
