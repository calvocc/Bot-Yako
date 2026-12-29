import type { tipoAvisoStaffEnum } from '../db/schema';
import type { PermisoModulo } from '../personal/permisos';
import { diaLargo, enumerar } from './avisos-texto';

/**
 * Los avisos del personal de una academia: a quién le llega cada uno, qué se
 * puede apagar y cómo se leen. Todo sale de funciones puras.
 */

export type TipoAvisoStaff = (typeof tipoAvisoStaffEnum.enumValues)[number];
export type GrupoAviso = 'deportivo' | 'familias' | 'finanzas' | 'academia';

/** Lo que cada persona puede apagar por Telegram. En Yako los avisos quedan siempre. */
export const AJUSTES_STAFF = [
  'partido',
  'dia',
  'torneos',
  'abiertos',
  'invitaciones',
  'rojo',
  'acudientes',
  'cartera',
  'yako',
  'personal',
] as const;
export type AjusteStaff = (typeof AJUSTES_STAFF)[number];

interface Regla {
  grupo: GrupoAviso;
  /** `direccion`: los administradores. `propio`: solo la persona de quien trata. Una lista: cualquiera de esos. */
  permiso: PermisoModulo | readonly PermisoModulo[] | 'direccion' | 'propio';
  /** `null`: siempre llega por Telegram. */
  ajuste: AjusteStaff | null;
  /** Se queda en «Por resolver» hasta que alguien lo atienda. */
  pendiente?: true;
  /** No basta con tener algunos equipos. */
  todosLosEquipos?: true;
  icono: string;
  boton: string;
}

/** Quienes gastan los mensajes de WhatsApp: ven cuántos quedan y reciben el aviso. */
export const PERMISOS_MENSAJES = ['comunicados_enviar', 'cobros_cartera'] as const;

export const REGLAS: Record<TipoAvisoStaff, Regla> = {
  denuncia: {
    grupo: 'familias',
    permiso: 'ninos_editar',
    ajuste: null,
    pendiente: true,
    icono: '🚩',
    boton: 'Revisar la foto',
  },
  partido_abierto: {
    grupo: 'deportivo',
    permiso: 'equipos_editar',
    ajuste: 'abiertos',
    pendiente: true,
    icono: '⏱️',
    boton: 'Cerrar el partido',
  },
  familias_rojo: {
    grupo: 'familias',
    permiso: 'retencion',
    ajuste: 'rojo',
    pendiente: true,
    icono: '⚠️',
    boton: 'Ver las familias',
  },
  solicitud_datos: {
    grupo: 'academia',
    permiso: 'direccion',
    ajuste: null,
    pendiente: true,
    icono: '🛡️',
    boton: 'Ver la solicitud',
  },
  invitacion: {
    grupo: 'deportivo',
    permiso: 'campeonatos',
    ajuste: 'invitaciones',
    pendiente: true,
    todosLosEquipos: true,
    icono: '🏆',
    boton: 'Ver la invitación',
  },
  partido: {
    grupo: 'deportivo',
    permiso: 'equipos_ver',
    ajuste: 'partido',
    icono: '⚽',
    boton: 'Ver el partido',
  },
  dia: {
    grupo: 'deportivo',
    permiso: 'equipos_ver',
    ajuste: 'dia',
    icono: '👏',
    boton: 'Abrir los avisos',
  },
  torneo_calendario: {
    grupo: 'deportivo',
    permiso: 'equipos_ver',
    ajuste: 'torneos',
    icono: '🏆',
    boton: 'Ver los partidos',
  },
  torneo_cambio: {
    grupo: 'deportivo',
    permiso: 'equipos_ver',
    ajuste: 'torneos',
    icono: '📅',
    boton: 'Ver el partido',
  },
  torneo_resultado: {
    grupo: 'deportivo',
    permiso: 'equipos_ver',
    ajuste: 'torneos',
    icono: '✅',
    boton: 'Ver el partido',
  },
  acudiente: {
    grupo: 'familias',
    permiso: 'ninos_editar',
    ajuste: 'acudientes',
    icono: '👋',
    boton: 'Ver al niño',
  },
  personal: {
    grupo: 'academia',
    permiso: 'personal_gestionar',
    ajuste: 'personal',
    icono: '👋',
    boton: 'Ver el personal',
  },
  cartera: {
    grupo: 'finanzas',
    permiso: 'cobros_cartera',
    ajuste: 'cartera',
    icono: '💵',
    boton: 'Ver la cartera',
  },
  factura: {
    grupo: 'finanzas',
    permiso: 'facturacion_yako',
    ajuste: 'yako',
    icono: '🧾',
    boton: 'Ver la factura',
  },
  solo_lectura: {
    grupo: 'finanzas',
    permiso: 'facturacion_yako',
    ajuste: null,
    icono: '🔒',
    boton: 'Ver la factura',
  },
  pago: {
    grupo: 'finanzas',
    permiso: 'propio',
    ajuste: null,
    icono: '💵',
    boton: 'Ver mis pagos',
  },
  whatsapp_mensajes: {
    grupo: 'academia',
    permiso: PERMISOS_MENSAJES,
    ajuste: null,
    icono: '💬',
    boton: 'Ver los mensajes',
  },
  anuncios_paquete: {
    grupo: 'academia',
    permiso: 'anuncios_enviar',
    ajuste: null,
    icono: '📣',
    boton: 'Ver los anuncios',
  },
  colaborador_no_puede: {
    grupo: 'deportivo',
    permiso: 'equipos_editar',
    ajuste: null,
    icono: '🙋',
    boton: 'Escoger a otra persona',
  },
};

export const TIPOS_STAFF = Object.keys(REGLAS) as TipoAvisoStaff[];

export interface AccesoStaff {
  rol: 'admin' | 'editor' | 'viewer';
  permisos: readonly PermisoModulo[];
  todosLosEquipos: boolean;
  equipoIds: readonly string[];
}

/** Con el permiso, sin mirar todavía de qué equipo es. */
export function tienePermiso(acceso: AccesoStaff, tipo: TipoAvisoStaff): boolean {
  const { permiso, todosLosEquipos } = REGLAS[tipo];
  if (todosLosEquipos && !acceso.todosLosEquipos) return false;
  if (permiso === 'propio') return true;
  if (permiso === 'direccion') return acceso.rol === 'admin';

  return [permiso].flat().some((p) => acceso.permisos.includes(p));
}

/** `equipoIds` nulo: la novedad es de la academia, no de un equipo. */
export function leLlega(
  acceso: AccesoStaff,
  tipo: TipoAvisoStaff,
  equipoIds: readonly string[] | null,
): boolean {
  return (
    tienePermiso(acceso, tipo) &&
    (equipoIds === null ||
      acceso.todosLosEquipos ||
      equipoIds.some((id) => acceso.equipoIds.includes(id)))
  );
}

/** A quien tiene todos los equipos, los partidos le llegan juntos en el resumen del día. */
export const partidoVaEnElDia = (acceso: AccesoStaff): boolean => acceso.todosLosEquipos;

/** Los interruptores que tienen sentido para esa persona. */
export function ajustesDe(acceso: AccesoStaff): AjusteStaff[] {
  const suyos = new Set(
    TIPOS_STAFF.flatMap((tipo) => {
      if (!tienePermiso(acceso, tipo)) return [];
      if (tipo === 'partido' && partidoVaEnElDia(acceso)) return [];
      return REGLAS[tipo].ajuste ?? [];
    }),
  );

  return AJUSTES_STAFF.filter((a) => suyos.has(a));
}

// ---------------------------------------------------------------- Textos

export interface TextoAviso {
  titulo: string;
  texto: string;
}

const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

const miles = (n: number) => n.toLocaleString('es-CO');

const FECHA_CORTA = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'long',
});
const enUtc = (iso: string) => new Date(`${iso}T12:00:00Z`);
/** "5 de enero". */
export const diaCorto = (iso: string): string => FECHA_CORTA.format(enUtc(iso));

/** `14:30` → "2:30 p. m.". */
export function horaLeible(hhmm: string): string {
  const [h, m] = hhmm.split(':');
  const hora = Number(h);

  return `${hora % 12 || 12}:${m} ${hora < 12 ? 'a.' : 'p.'} m.`;
}

/** Quién hizo los goles, en el orden en que cayeron: "Goles de Tomás y Mateo (2)." */
export function golesDe(nombres: readonly string[]): string {
  const porNombre = new Map<string, number>();
  for (const n of nombres) porNombre.set(n, (porNombre.get(n) ?? 0) + 1);
  if (porNombre.size === 0) return '';
  const lista = [...porNombre].map(([n, total]) => (total > 1 ? `${n} (${total})` : n));

  return `${nombres.length === 1 ? 'Gol' : 'Goles'} de ${enumerar(lista)}.`;
}

export function resultado(equipo: string, rival: string, propio: number, contra: number): string {
  if (propio > contra) return `${equipo} le ganó a ${rival}`;
  if (propio < contra) return `${equipo} perdió con ${rival}`;

  return `${equipo} empató con ${rival}`;
}

export interface CuandoYDonde {
  fecha: string | null;
  hora: string | null;
  lugar: string | null;
}

const cuandoYDonde = ({ fecha, hora, lugar }: CuandoYDonde): string =>
  fecha
    ? `el ${diaLargo(fecha)}${hora ? ` a las ${horaLeible(hora)}` : ''}${lugar ? `, en ${lugar}` : ''}`
    : 'no tiene fecha todavía';

export const textosStaff = {
  denuncia: (equipo: string, grave: boolean): TextoAviso => ({
    titulo: grave
      ? `Reportaron un caso grave en una foto de ${equipo}`
      : `Denunciaron una foto de ${equipo}`,
    texto: grave
      ? 'Ya está oculta para todos y el equipo de Yako también lo sabe.'
      : 'Ya está oculta para todos. Falta que alguien la revise.',
  }),

  partidoAbierto: (equipo: string, rival: string, fecha: string): TextoAviso => ({
    titulo: `El partido contra ${rival} sigue abierto`,
    texto: `${equipo}, ${diaLargo(fecha)}. Ciérralo para que las familias vean el resultado.`,
  }),

  familiasRojo: (total: number, porEquipo: readonly [string, number][]): TextoAviso => ({
    titulo: total === 1 ? '1 familia pasó a rojo' : `${total} familias pasaron a rojo`,
    texto: porEquipo.map(([equipo, n]) => `${equipo}: ${n}.`).join(' '),
  }),

  solicitud: (tipo: 'supresion' | 'rectificacion' | 'revocatoria', plazo: string): TextoAviso => ({
    titulo: {
      supresion: 'Una familia pidió borrar sus datos',
      rectificacion: 'Una familia pidió corregir sus datos',
      revocatoria: 'Una familia retiró su autorización de datos',
    }[tipo],
    texto: `Tienes hasta el ${diaCorto(plazo)} para responder.`,
  }),

  invitacion: (
    torneo: string,
    motivo: 'responder' | 'elegir_equipos',
    categorias: readonly string[],
    esAdmin: boolean,
  ): TextoAviso => ({
    titulo:
      motivo === 'responder' ? `Te invitaron a ${torneo}` : `Falta elegir los equipos de ${torneo}`,
    texto: [
      ...(categorias.length > 0 ? [`Para ${enumerar(categorias)}.`] : []),
      ...(esAdmin ? [] : ['La responde un administrador de la academia.']),
    ].join(' '),
  }),

  partido: (
    equipo: string,
    rival: string,
    marcador: { propio: number; rival: number } | null,
    goleadores: readonly string[],
  ): TextoAviso =>
    marcador
      ? {
          titulo: resultado(equipo, rival, marcador.propio, marcador.rival),
          texto: golesDe(goleadores),
        }
      : { titulo: `${equipo} contra ${rival}`, texto: 'Lo están corrigiendo.' },

  dia: (
    fotos: number,
    reacciones: number,
    porEquipo: readonly { nombre: string; fotos: number }[],
  ): TextoAviso => ({
    titulo: enumerar([
      ...(fotos > 0 ? [cuantos(fotos, 'foto nueva', 'fotos nuevas')] : []),
      ...(reacciones > 0 ? [cuantos(reacciones, 'reacción', 'reacciones')] : []),
    ]),
    texto: porEquipo
      .filter((e) => e.fotos > 0)
      .map((e) => `${e.nombre}: ${cuantos(e.fotos, 'foto', 'fotos')}.`)
      .join(' '),
  }),

  calendario: (
    torneo: string,
    equipo: string,
    partidos: number,
    primero: (CuandoYDonde & { rival: string }) | null,
  ): TextoAviso =>
    primero
      ? {
          titulo: `Salió el calendario de ${torneo}`,
          texto: `${equipo}: ${cuantos(partidos, 'partido', 'partidos')}. El primero es contra ${primero.rival}, ${cuandoYDonde(primero)}.`,
        }
      : {
          titulo: `Cambiaron las llaves de ${torneo}`,
          texto: `${equipo}: los cruces quedaron en pausa hasta que salga el nuevo horario.`,
        },

  cambio: (equipo: string, rival: string, ahora: CuandoYDonde): TextoAviso => ({
    titulo: `Cambió el partido contra ${rival}`,
    texto: `${equipo}: ahora ${ahora.fecha ? 'es ' : ''}${cuandoYDonde(ahora)}.`,
  }),

  resultadoOficial: (
    equipo: string,
    rival: string,
    r: { propio: number; rival: number; penales: string | null; walkover: boolean },
  ): TextoAviso => ({
    titulo: resultado(equipo, rival, r.propio, r.rival),
    texto: `Resultado oficial${r.walkover ? ', por walkover' : ''}${r.penales ? `. Penales ${r.penales}` : ''}.`,
  }),

  acudiente: (acudiente: string, nino: string, equipos: readonly string[]): TextoAviso => ({
    titulo: `${acudiente} ya entró a Yako`,
    texto: `Acompaña a ${nino}${equipos.length > 0 ? `, de ${enumerar(equipos)}` : ''}.`,
  }),

  personal: (nombre: string, cargo: string | null): TextoAviso => ({
    titulo: `${nombre} ya entró al panel`,
    texto: cargo ? `${cargo}.` : '',
  }),

  cartera: ({ entro, atrasados }: { entro: string; atrasados: number }): TextoAviso => ({
    titulo: 'Tu cartera de la semana',
    texto: `Entraron ${entro}. ${
      atrasados === 0
        ? 'Nadie está atrasado.'
        : `Hay ${cuantos(atrasados, 'niño con pagos atrasados', 'niños con pagos atrasados')}.`
    }`,
  }),

  factura: (
    cual: 'nueva' | 'pagada' | 'recordatorio',
    f: { mes: string; total: string; vence: string },
  ): TextoAviso => ({
    titulo: {
      nueva: 'Llegó la factura de Yako',
      pagada: 'Recibimos el pago de Yako',
      recordatorio: 'La factura de Yako está por vencer',
    }[cual],
    texto: `${f.mes}: ${f.total}.${cual === 'pagada' ? '' : ` Vence el ${diaCorto(f.vence)}.`}`,
  }),

  soloLectura: (): TextoAviso => ({
    titulo: 'La academia quedó en solo lectura',
    texto:
      'Hay una factura de Yako sin pagar. Pueden consultar todo, pero no cargar nada nuevo. No se borra nada.',
  }),

  whatsapp: (s: { usados: number; total: number; quedan: number; reinicia: string }): TextoAviso =>
    s.quedan === 0
      ? {
          titulo: 'Se acabaron los mensajes de WhatsApp del mes',
          texto: `Los avisos a las familias siguen por Telegram y en Yako. Vuelven a empezar el ${diaCorto(s.reinicia)}.`,
        }
      : {
          titulo: 'Se están acabando los mensajes de WhatsApp',
          texto: `Llevan ${miles(s.usados)} de ${miles(s.total)}. Quedan ${miles(s.quedan)} hasta el ${diaCorto(s.reinicia)}.`,
        },

  paqueteAnuncios: (mensajes: number): TextoAviso => ({
    titulo: 'Ya puedes usar tu paquete de anuncios',
    texto: `Recibimos el pago: tienes ${miles(mensajes)} mensajes más. Duran hasta que los gastes.`,
  }),

  noPuede: (
    quien: string,
    equipo: string,
    partido: { rival: string; fecha: string } | null,
  ): TextoAviso =>
    partido
      ? {
          titulo: `${quien} no puede registrar el partido contra ${partido.rival}`,
          texto: `${equipo}, ${diaLargo(partido.fecha)}. Puedes escoger a otra persona.`,
        }
      : {
          titulo: `${quien} no puede registrar los partidos de ${equipo}`,
          texto: 'Puedes escoger a otra persona para la temporada.',
        },

  pago: (monto: string, periodo: string): TextoAviso => ({
    titulo: 'Te registraron un pago',
    texto: `${monto} por ${periodo}.`,
  }),
};

/** El mensaje de Telegram de casi todos: ícono, título y texto. */
export const mensajeStaff = (tipo: TipoAvisoStaff, { titulo, texto }: TextoAviso): string =>
  [`${REGLAS[tipo].icono} ${titulo}`, ...(texto ? [texto] : [])].join('\n');

export interface PartidoDelDia {
  equipo: string;
  rival: string;
  propio: number;
  contra: number;
}

/** El resumen de las 7 p. m.; vacío si no hubo nada. */
export function mensajeDelDiaStaff(d: {
  donde: string;
  esHoy: boolean;
  partidos: readonly PartidoDelDia[];
  fotos: number;
  reacciones: number;
}): string {
  const lineas = [
    ...d.partidos.map((p) => `⚽ ${p.equipo} ${p.propio}–${p.contra} ${p.rival}`),
    ...(d.fotos > 0 ? [`📷 ${cuantos(d.fotos, 'foto nueva', 'fotos nuevas')}.`] : []),
    ...(d.reacciones > 0 ? [`👏 ${cuantos(d.reacciones, 'reacción', 'reacciones')}.`] : []),
  ];

  return lineas.length === 0
    ? ''
    : [`Lo de ${d.esHoy ? 'hoy' : 'ayer'} en ${d.donde}`, ...lineas].join('\n');
}
