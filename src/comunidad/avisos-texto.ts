import { hoyLocal, sumarDias, ZONA_HORARIA } from '../partidos/fechas';

/**
 * Lo que dicen los avisos de Comunidad, en Yako y por Telegram. Todo sale de
 * funciones puras. Nunca lleva minutos, nota ni puntos.
 */

/** Se deja de escribir a las 9 p. m. y se vuelve a las 8 a. m. */
export const HORA_SILENCIO = 21;
export const HORA_DESPERTAR = 8;
/** A esta hora sale el resumen del día. */
export const HORA_RESUMEN = 19;

export interface HijoEnPartido {
  nombre: string;
  hechos: string[];
  /** El nivel al que subió con ese partido. */
  nivel: string | null;
  logros: string[];
}

export type ContenidoAviso =
  | {
      tipo: 'partido';
      equipo: string;
      rival: string;
      /** `null` mientras el entrenador lo corrige. */
      marcador: { propio: number; rival: number } | null;
      hijos: HijoEnPartido[];
    }
  | { tipo: 'fotos'; rival: string; total: number; hijos: { nombre: string; sale: number }[] }
  | { tipo: 'reacciones'; total: number; hijos: ReaccionesDeHijo[] }
  | {
      tipo: 'registrar';
      equipo: string;
      /** `null`: todos los de la temporada. */
      partido: { rival: string; fecha: string } | null;
    };

/** Lo que se le ofrece del muro a quien recibe el aviso de un partido. */
export type InvitacionMuro = 'subir' | 'ver' | 'autorizar';

const EN_EL_MURO = 'El resumen ya está en el muro del equipo.';
/** Con «subir», el mensaje lleva también el botón. */
export const TEXTO_INVITACION: Record<InvitacionMuro, string> = {
  subir: `${EN_EL_MURO} ¿Tomaste fotos? Súbelas y comparte los mejores momentos con todos.`,
  ver: EN_EL_MURO,
  autorizar: 'Autoriza el muro para ver el resumen del equipo y subir fotos.',
};
export const BOTON_SUBIR_FOTOS = 'Subir fotos';

/** Lo último que ve en el chat quien cierra el partido, si puede subir fotos. */
export const INVITACION_AL_CERRAR = [
  '📸 ¿Tomaste fotos del partido?',
  'Súbelas y comparte los mejores momentos con las familias. Salen en el muro del equipo, junto al resumen.',
].join('\n');

export interface ReaccionesDeHijo {
  nombre: string;
  /** Cuántas personas, no cuántas reacciones. */
  total: number;
  nombres: string[];
}

const HORA = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA_HORARIA,
  hour: '2-digit',
  hourCycle: 'h23',
});
export const horaLocal = (instante: Date): number => Number(HORA.format(instante));

/** `ZONA_HORARIA` no tiene horario de verano. */
export const aLasEnPunto = (dia: string, hora: number): Date =>
  new Date(`${dia}T${String(hora).padStart(2, '0')}:00:00-05:00`);

export function esDeNoche(instante: Date): boolean {
  const hora = horaLocal(instante);

  return hora >= HORA_SILENCIO || hora < HORA_DESPERTAR;
}

/** Ya mismo, o a las 8 a. m. si es de noche. */
export function cuandoEscribir(instante: Date): Date {
  if (!esDeNoche(instante)) return instante;
  const hoy = hoyLocal(instante);

  return aLasEnPunto(
    horaLocal(instante) >= HORA_SILENCIO ? sumarDias(hoy, 1) : hoy,
    HORA_DESPERTAR,
  );
}

/** El día que toca resumir y sus 24 horas; `null` si todavía no son las 7 p. m. */
export function diaPorResumir(ahora: Date): { fecha: string; desde: Date; hasta: Date } | null {
  const hora = horaLocal(ahora);
  // Hasta las 8 a. m. se pone al día si anoche no corrió.
  if (hora < HORA_RESUMEN && hora > HORA_DESPERTAR) return null;
  const hoy = hoyLocal(ahora);
  const fecha = hora >= HORA_RESUMEN ? hoy : sumarDias(hoy, -1);

  return {
    fecha,
    desde: aLasEnPunto(sumarDias(fecha, -1), HORA_RESUMEN),
    hasta: aLasEnPunto(fecha, HORA_RESUMEN),
  };
}

const FECHA_LARGA = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
/** "sábado 19 de diciembre". */
export const diaLargo = (iso: string): string =>
  FECHA_LARGA.format(new Date(`${iso}T12:00:00Z`)).replace(',', '');

/** `['a', 'b', 'c']` → "a, b y c". */
export function enumerar(partes: readonly string[]): string {
  if (partes.length < 2) return partes[0] ?? '';

  return `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
}

const cuantas = (n: number, una: string, varias: string) => `${n} ${n === 1 ? una : varias}`;

const insignias = (logros: readonly string[]) =>
  `${logros.length === 1 ? 'la insignia' : 'las insignias'} ${enumerar(logros)}`;

function quienes({ total, nombres }: ReaccionesDeHijo): string {
  if (nombres.length === 0) return '';
  const caben = nombres.slice(0, total <= 3 ? 3 : 2);
  const faltan = total - caben.length;

  return enumerar(faltan > 0 ? [...caben, `${faltan} más`] : caben);
}

const personasQueReaccionaron = (total: number) =>
  `${cuantas(total, 'persona', 'personas')} ${total === 1 ? 'reaccionó' : 'reaccionaron'}`;

/** Cómo se lee en la lista de Yako. */
export function textoEnYako(
  c: ContenidoAviso,
  cara: 'familia' | 'jugador',
): { titulo: string; texto: string } {
  const nino = cara === 'jugador';

  if (c.tipo === 'fotos') {
    return {
      titulo: `${cuantas(c.total, 'foto nueva', 'fotos nuevas')} contra ${c.rival}`,
      texto: quienSale(c.hijos, nino),
    };
  }

  if (c.tipo === 'reacciones') {
    const [unico] = c.hijos;
    const de = nino ? 'lo tuyo' : c.hijos.length > 1 ? 'lo de tus hijos' : `lo de ${unico.nombre}`;
    const nombres = quienes(unico);

    return {
      titulo: `${personasQueReaccionaron(c.total)} a ${de}`,
      texto: nino
        ? 'Mira qué emoji pusieron.'
        : c.hijos.length > 1
          ? c.hijos.map((h) => `${h.nombre}: ${h.total}.`).join(' ')
          : nombres && `${nombres}.`,
    };
  }

  if (c.tipo === 'registrar') {
    return c.partido
      ? {
          titulo: `Te escogieron para registrar ${c.equipo} – ${c.partido.rival}`,
          texto: `Es el ${diaLargo(c.partido.fecha)}. Lo registras desde tu celular.`,
        }
      : {
          titulo: `Te escogieron para registrar los partidos de ${c.equipo}`,
          texto: 'Es para toda la temporada. Cada partido te sale en Inicio.',
        };
  }

  if (!c.marcador) {
    return {
      titulo: nino ? `El partido contra ${c.rival}` : `${c.equipo} contra ${c.rival}`,
      texto: 'El entrenador lo está corrigiendo.',
    };
  }

  return {
    titulo: titular(c.equipo, c.rival, c.marcador, nino),
    texto: c.hijos
      .map((h) => (nino ? hizoElNino(h) : hizoElHijo(h)))
      .filter(Boolean)
      .join(' '),
  };
}

function titular(
  equipo: string,
  rival: string,
  { propio, rival: contra }: { propio: number; rival: number },
  nino: boolean,
): string {
  if (propio > contra) return nino ? `Le ganaron a ${rival}` : `${equipo} le ganó a ${rival}`;
  if (propio < contra) return nino ? `Perdieron con ${rival}` : `${equipo} perdió con ${rival}`;

  return nino ? `Empataron con ${rival}` : `${equipo} empató con ${rival}`;
}

function hizoElHijo(h: HijoEnPartido): string {
  const gano = [
    ...(h.nivel ? [`subió a ${h.nivel}`] : []),
    ...(h.logros.length > 0 ? [`ganó ${insignias(h.logros)}`] : []),
  ];
  if (h.hechos.length === 0) return gano.length > 0 ? `${h.nombre} ${enumerar(gano)}.` : '';

  return [`${h.nombre}: ${enumerar(h.hechos)}.`, ...gano.map((g) => `${mayuscula(g)}.`)].join(' ');
}

function hizoElNino(h: HijoEnPartido): string {
  return [
    ...(h.hechos.length > 0 ? [`Hiciste ${enumerar(h.hechos)}.`] : []),
    ...(h.nivel ? [`¡Subiste a ${h.nivel}!`] : []),
    ...(h.logros.length > 0 ? [`¡Ganaste ${insignias(h.logros)}!`] : []),
  ].join(' ');
}

function quienSale(hijos: readonly { nombre: string; sale: number }[], nino: boolean): string {
  return hijos
    .filter((h) => h.sale > 0)
    .map((h) => (nino ? `Sales en ${h.sale}.` : `${h.nombre} sale en ${h.sale}.`))
    .join(' ');
}

/** El mensaje de un partido. `anoche`: terminó tarde y sale a la mañana siguiente. */
export function mensajeDePartido(
  c: Extract<ContenidoAviso, { tipo: 'partido' }>,
  opciones: { anoche: boolean; corregido: boolean; muro?: InvitacionMuro | null },
): string {
  if (!c.marcador) return '';
  const varios = c.hijos.length > 1;
  const lineas = [
    `⚽ ${opciones.anoche ? 'Anoche: ' : ''}${c.equipo} ${c.marcador.propio}–${c.marcador.rival} ${c.rival}`,
    ...c.hijos.flatMap((h) => (h.hechos.length > 0 ? [`${h.nombre}: ${enumerar(h.hechos)}.`] : [])),
    ...c.hijos.flatMap((h) => {
      const gano = [
        ...(h.nivel ? [`subió a ${h.nivel}`] : []),
        ...(h.logros.length > 0 ? [`ganó ${insignias(h.logros)}`] : []),
      ];

      return gano.map((g) => `🏅 ${varios ? `${h.nombre} ${g}` : mayuscula(g)}.`);
    }),
    ...(opciones.muro ? ['', TEXTO_INVITACION[opciones.muro]] : []),
    ...(opciones.corregido ? ['El entrenador corrigió este partido.'] : []),
  ];

  return lineas.join('\n');
}

/** El mensaje a quien el entrenador escogió para registrar. */
export function mensajeDeRegistrar(c: Extract<ContenidoAviso, { tipo: 'registrar' }>): string {
  const { titulo, texto } = textoEnYako(c, 'familia');

  return `📋 ${titulo}\n${texto}`;
}

/** Fotos y reacciones juntas, en un solo mensaje; vacío si no hubo nada. */
export function mensajeDelDia(contenidos: readonly ContenidoAviso[], esHoy: boolean): string {
  const lineas = contenidos.flatMap((c) => {
    const { titulo, texto } = textoEnYako(c, 'familia');
    if (c.tipo === 'fotos') return [`📷 ${titulo}.${texto && ` ${texto}`}`];
    if (c.tipo === 'reacciones') return [`👏 ${titulo}${texto ? `: ${texto}` : '.'}`];
    return [];
  });
  if (lineas.length === 0) return '';

  return [`Lo de ${esHoy ? 'hoy' : 'ayer'} en el muro`, ...lineas].join('\n');
}

const mayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
