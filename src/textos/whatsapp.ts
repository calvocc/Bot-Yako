import type { LineaHijo, PartidoPanel } from '../api/partidos-panel';
import { conArticulo } from '../cobros/calculo';
import { describirFecha, describirFechaConDia } from '../partidos/fechas';
import { pesos } from './facturacion';

export interface Nino {
  nombre: string;
  academia: string;
}

const deQuien = (n: Nino) => `*${n.nombre}* · ${n.academia}`;

const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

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
    'Ninguna academia tiene anotado este celular. Pídele a la tuya que lo ponga en la ficha de tu hijo, o que te mande el enlace de invitación. Si trabajas en ella, abre tu invitación o entra con Telegram y conecta tu WhatsApp en Seguridad.',

  usaTelegram: (): string =>
    'Este celular ya tiene una cuenta en Yako que no podemos abrir por este WhatsApp. Entra como siempre, con Telegram o tu huella, y conéctalo en Seguridad.',

  invitacionYaNoSirve: (): string =>
    '⏳ Este enlace ya no sirve. Pídele a la academia que te mande otro.',

  bloqueada: (): string =>
    '🚫 Esta cuenta está bloqueada por un reporte grave que Yako está revisando.',

  ayuda: (): string =>
    '👋 Soy Yako. Por aquí entras a ver a tu hijo: abre la página, elige WhatsApp y envía el mensaje que aparece escrito.',

  /** A quien trabaja en la academia y no tiene hijos en ella. */
  ayudaPersonal: (): string =>
    '👋 Soy Yako. Por aquí entras al panel: abre la página, elige WhatsApp y envía el mensaje que aparece escrito.',

  // ---- Permiso para los avisos ----

  botonSiAvisos: 'Sí, avísame',
  botonNoAvisos: 'Ahora no',

  /** Si cambia, sube `VERSION_PERMISO`: se guarda cuál vio cada persona. */
  pedirAvisos: (academias: readonly string[]): string =>
    [
      `🔔 *¿Quieres que Yako te avise por aquí de los partidos, los cobros y los comunicados de ${lista(academias)}?*`,
      '',
      'Los puedes apagar cuando quieras escribiendo «no más avisos».',
    ].join('\n'),

  avisosPrendidos: (): string =>
    '🔔 Listo. Te avisaremos por aquí. Para apagarlos escribe «no más avisos».',
  avisosApagados: (): string =>
    '🔕 Listo. No te enviaremos avisos por WhatsApp. Si cambias de opinión, escribe «avisos».',
  yaTieneAvisos: (): string =>
    '🔔 Ya tienes los avisos prendidos. Para apagarlos escribe «no más avisos».',
  // ---- Permiso para la publicidad ----

  botonSiAnuncios: 'Sí, recibir anuncios',
  botonNoAnuncios: 'No, gracias',

  /** Si cambia, sube `VERSION_ANUNCIOS`. */
  pedirAnuncios: (academias: readonly string[]): string =>
    `¿También quieres recibir anuncios de ${lista(academias)}, como campamentos y promociones? Puedes quitarlos cuando quieras.`,
  anunciosPrendidos: (): string =>
    'Listo, también te llegarán los anuncios. Para quitarlos escribe «no más anuncios».',
  anunciosNo: (): string =>
    'Listo, no te llegarán anuncios. Los avisos de partidos, cobros y comunicados siguen igual.',
  anunciosApagados: (): string =>
    'Listo, ya no te llegan anuncios. Los avisos de partidos, cobros y comunicados siguen igual.',

  avisoYaNoEsta: (): string => 'Ese aviso ya no está disponible.',

  // ---- Consultas de una familia ya conectada ----

  consulta: {
    proximo: 'Próximo partido',
    ultimo: 'Último resultado',
    pagos: 'Mis pagos',
  },
  botonMenu: 'Ver opciones',

  menu: (ninos: readonly Nino[], conIa: boolean, ofrecerAvisos = false): string =>
    [
      '⚽ *¿Qué quieres ver?*',
      ...ninos.map((n) => (ninos.length > 1 ? `• ${deQuien(n)}` : deQuien(n))),
      ...(conIa
        ? ['', 'También puedes escribirme una pregunta, como «¿cuántos goles lleva este año?».']
        : []),
      ...(ofrecerAvisos ? ['', '🔔 Para que te avisemos por aquí, escribe «avisos».'] : []),
    ].join('\n'),

  deQuien: (consulta?: string): string =>
    consulta ? `*${consulta}*\n¿De quién?` : '¿Sobre quién es la pregunta?',

  proximo: (nino: Nino, p: PartidoPanel | null, hoy: string): string => {
    if (!p) return `${deQuien(nino)}\n\n📅 Todavía no hay un próximo partido programado.`;

    const dia = describirFechaConDia(p.fecha, hoy);
    const lugar = [p.torneo?.sede, p.torneo?.cancha].filter(Boolean).join(', ');

    return [
      deQuien(nino),
      '',
      p.estado === 'en_progreso' ? '🔴 *Partido en juego*' : '📅 *Próximo partido*',
      `${p.equipo.nombre} vs ${p.rival}`,
      `🗓️ ${dia.charAt(0).toLocaleUpperCase('es')}${dia.slice(1)}${p.torneo?.hora ? `, ${p.torneo.hora}` : ''}`,
      ...(lugar ? [`📍 ${lugar}`] : []),
      ...(p.torneo
        ? [`🏆 ${p.torneo.nombre} · ${p.torneo.etapa}`]
        : p.competencia
          ? [`🏆 ${p.competencia.nombre}`]
          : []),
      ...(p.torneo?.hora ? [] : ['', 'La hora no está en Yako: confírmala con la academia.']),
    ].join('\n');
  },

  sinResultados: (nino: Nino): string =>
    `${deQuien(nino)}\n\n🏟️ Todavía no hay partidos terminados.`,

  ultimo: (nino: Nino, p: PartidoPanel, hijo: LineaHijo | null): string => {
    const suyo = hijo
      ? [
          ...(hijo.minutos === null ? [] : [`⏱️ ${hijo.minutos} min`]),
          ...(hijo.goles > 0 ? [`⚽ ${cuantos(hijo.goles, 'gol', 'goles')}`] : []),
          ...(hijo.asistencias > 0
            ? [`🅰️ ${cuantos(hijo.asistencias, 'asistencia', 'asistencias')}`]
            : []),
          ...(hijo.nota === null ? [] : [`⭐ ${hijo.nota.toFixed(1).replace('.', ',')}`]),
        ]
      : [];

    return [
      deQuien(nino),
      '',
      '🏟️ *Último resultado*',
      `${p.equipo.nombre} *${p.marcadorPropio} – ${p.marcadorRival}* ${p.rival}`,
      `🗓️ ${describirFechaConDia(p.fecha)}${p.torneo || p.competencia ? ` · ${p.torneo?.nombre ?? p.competencia?.nombre}` : ''}`,
      ...(suyo.length > 0 ? ['', `${nino.nombre}: ${suyo.join(' · ')}`] : []),
      ...(hijo?.figura ? ['🌟 Fue la figura del partido.'] : []),
    ].join('\n');
  },

  alDia: (nino: Nino, ultimo: { monto: number; fecha: string } | null): string =>
    [
      deQuien(nino),
      '',
      '✅ No hay cobros pendientes.',
      ...(ultimo
        ? [`Último pago: ${pesos(ultimo.monto)}, ${conArticulo(describirFecha(ultimo.fecha))}.`]
        : []),
    ].join('\n'),

  sinCobros: (): string =>
    'Los pagos de tu academia no se llevan en Yako. Pregúntales directamente a ellos.',

  cuotaIa: (limite: number): string =>
    `⏳ Ya hiciste las ${limite} preguntas de hoy. Mañana puedes seguir. Escribe «menú» para ver lo demás.`,
  iaNoPudo: (): string => '😕 No pude responder esa pregunta ahora. Prueba de nuevo en un rato.',

  descanso: (): string =>
    '⏳ Hemos hablado mucho por ahora. Espera un rato y escríbeme otra vez, o entra a la página de Yako.',

  error: (): string => 'Algo falló de nuestro lado. Inténtalo otra vez en un momento.',
};

function lista(nombres: readonly string[]): string {
  const unicos = [...new Set(nombres)];

  return unicos.length < 2
    ? (unicos[0] ?? '')
    : `${unicos.slice(0, -1).join(', ')} y ${unicos[unicos.length - 1]}`;
}
