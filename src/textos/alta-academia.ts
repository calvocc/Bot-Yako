import { nombreDePila } from '../api/acudiente-invitacion';

const enAparato = (dispositivo: string | null): string[] =>
  dispositivo ? ['', `Al confirmar entras a Yako en: ${dispositivo}`] : [];

/** Los escribió alguien en la página: que no rompan el formato del mensaje. */
export const plano = (texto: string): string => texto.replace(/[*_~`[\]]/g, '');

/** Lo que se le dice en el chat a quien pidió crear su academia en la página. */
export const textos = {
  botonCrear: 'Sí, crearla',
  botonEntrar: 'Sí, entrar',
  botonNo: 'No fui yo',

  confirmar: (d: {
    nombre: string;
    academia: string;
    ciudad: string;
    diasPrueba: number;
    dispositivo: string | null;
  }): string =>
    [
      `Hola, ${plano(nombreDePila(d.nombre))}. ¿Creamos *${plano(d.academia)}* en ${d.ciudad}?`,
      '',
      `Quedas a cargo de la dirección, con ${d.diasPrueba} días sin pagar.`,
      ...enAparato(d.dispositivo),
    ].join('\n'),

  yaDirige: (academia: string, dispositivo: string | null): string =>
    [
      `Ya diriges *${plano(academia)}* en Yako. ¿Quieres entrar?`,
      '',
      'Los días sin pagar son una vez por persona. Si necesitas otra academia, te ayudamos.',
      ...enAparato(dispositivo),
    ].join('\n'),

  creada: (academia: string): string =>
    `✅ *${plano(academia)} ya está en Yako.*\n\nVuelve a la página: ya estás adentro.`,
  entraste: (): string => '✅ Listo. Vuelve a la página: Yako ya se está abriendo.',

  pruebaUsada: (correo: string): string =>
    `Con esta cuenta ya usaste los días sin pagar, y son una vez por persona. Escríbenos a ${correo} y te ayudamos a crear otra academia.`,
  rechazada: (): string => '🚫 No creamos nada y nadie entró a tu cuenta.',
  vencida: (): string => '⏳ Ese código ya venció o se usó. Vuelve a la página y créala otra vez.',
  repetir: 'Toca uno de los dos botones:',
};
