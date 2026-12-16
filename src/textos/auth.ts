/** Textos del flujo de autorización de ingreso al panel web desde Telegram. */
export const textos = {
  botonAutorizar: '✅ Sí, soy yo',
  botonRechazar: '❌ No fui yo',

  solicitudIngreso: (datos: { dispositivo: string | null; resumenAcceso: string }): string => {
    const lineas = ['🔐 *Solicitud de ingreso al panel web de Yako*'];

    if (datos.dispositivo) {
      lineas.push(`Dispositivo: ${datos.dispositivo}`);
    }

    lineas.push(`Acceso disponible: ${datos.resumenAcceso}`);
    lineas.push('', '¿Fuiste tú quien pidió entrar? Toca *Sí, soy yo* para autorizar.');

    return lineas.join('\n');
  },

  ingresoAutorizado: (): string =>
    '✅ Acceso autorizado.\n\nYa puedes volver al navegador: el panel abrirá automáticamente.',

  ingresoRechazado: (): string => '🚫 Acceso rechazado. Nadie entró a tu cuenta.',

  intentoInvalidoOVencido: (): string =>
    '⏳ Ese enlace de ingreso ya venció o fue usado.\n\nPide uno nuevo desde el panel web.',

  sinAccesoAlPanel: (): string =>
    'Todavía no estás vinculado a ninguna academia ni a ningún jugador.\n\n' +
    'Primero crea tu academia con /start o únete con un código de invitación con /unirme.',

  tocaUnoDeLosBotones: (): string =>
    'Toca uno de los botones para autorizar o rechazar el ingreso, o escribe /cancelar.',
};
