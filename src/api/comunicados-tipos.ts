import { z } from 'zod';
import type { tipoComunicadoEnum } from '../db/schema';
import { sumarDias } from '../partidos/fechas';
import { pesos } from '../textos/facturacion';

export type TipoComunicado = (typeof tipoComunicadoEnum.enumValues)[number];

/**
 * Los comunicados ya preestablecidos: la academia escoge y llena datos, y Yako
 * arma el mensaje. Sin texto libre no se cuela publicidad, que Meta cobra más y
 * que las familias no pidieron aquí.
 */

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** "sábado 9 de enero". Sin año: solo se aceptan fechas del próximo año. */
export function diaEscrito(iso: string): string {
  const [, mes, dia] = iso.split('-').map(Number);

  return `${DIAS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${dia} de ${MESES[mes - 1]}`;
}

/** "a las 8:15 a. m.", "a la 1:00 p. m.". */
export function aLas(hora: string): string {
  const [h, m] = hora.split(':');
  const doce = Number(h) % 12 || 12;

  return `${doce === 1 ? 'a la' : 'a las'} ${doce}:${m} ${Number(h) < 12 ? 'a. m.' : 'p. m.'}`;
}

const MOTIVOS_ENTRENO = [
  'por lluvia',
  'por disponibilidad de la cancha',
  'por partido',
  'por festivo',
] as const;
const MOTIVOS_PARTIDO = [
  'por lluvia',
  'por disponibilidad de la cancha',
  'por decisión del torneo',
] as const;
const MOTIVOS_RECESO = ['por Semana Santa', 'por vacaciones', 'por fin de temporada'] as const;
const CAMBIOS_PARTIDO = ['se aplazó', 'se canceló'] as const;
const UNIFORMES = ['de local', 'de visitante', 'de entrenamiento'] as const;
const TEMAS = [
  'inicio de temporada',
  'próximo torneo',
  'avance de los niños',
  'normas de la academia',
] as const;
const DOCUMENTOS = [
  'copia del documento de identidad',
  'certificado de EPS',
  'ficha médica',
  'autorización firmada',
] as const;
const ENTREGAS = [
  'uniforme de local',
  'uniforme de visitante',
  'uniforme de entrenamiento',
  'carné',
] as const;

/** Lo que se escoge en cada lista. El panel las pinta tal cual. */
export const LISTAS_COMUNICADOS = {
  motivosEntreno: MOTIVOS_ENTRENO,
  motivosPartido: MOTIVOS_PARTIDO,
  motivosReceso: MOTIVOS_RECESO,
  cambiosPartido: CAMBIOS_PARTIDO,
  uniformes: UNIFORMES,
  temas: TEMAS,
  documentos: DOCUMENTOS,
  entregas: ENTREGAS,
};

const de = <T extends readonly [string, ...string[]]>(lista: T, que: string) =>
  z.enum(lista, { error: `Escoge ${que} de la lista` });

const FECHA = 'La fecha debe ser de hoy en adelante, hasta dentro de un año';
const existe = (iso: string) => {
  const fecha = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(iso);
};
/** Un nombre de lugar o de torneo: nunca un enlace, un correo ni un teléfono. */
const nombre = (que: string) =>
  z
    .string({ error: `Falta ${que}` })
    .transform((t) => t.replace(/\s+/g, ' ').trim().replace(/\.+$/, ''))
    .pipe(
      z
        .string()
        .min(2, `Falta ${que}`)
        .max(60, `Escribe ${que} en máximo 60 letras`)
        .refine(
          (t) => !/https?:|www\.|\.(com|co|net|org|app)\b|@|[*_~{}]|(?:\d[\s-]?){7,}/i.test(t),
          `Escribe solo ${que}, sin enlaces ni teléfonos`,
        ),
    );
const hora = z
  .string({ error: 'Falta la hora' })
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'La hora va como 18:30');

function esquemas(hoy: string) {
  const fecha = z
    .string({ error: 'Falta la fecha' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, FECHA)
    .refine((f) => existe(f) && f >= hoy && f <= sumarDias(hoy, 365), FECHA);
  const lugar = nombre('el lugar');
  const partidoId = z.uuid('Escoge el partido');

  return {
    cambio: z.object({ fecha, hora, lugar, motivo: de(MOTIVOS_ENTRENO, 'el motivo') }),
    cancelado: z.object({ fecha, motivo: de(MOTIVOS_ENTRENO, 'el motivo') }),
    citacion: z
      .object({
        partidoId,
        hora,
        llegada: hora,
        lugar,
        uniforme: de(UNIFORMES, 'el uniforme'),
      })
      .refine((d) => d.llegada <= d.hora, 'La hora de llegada va antes que la del partido'),
    aplazado: z.object({
      partidoId,
      cambio: de(CAMBIOS_PARTIDO, 'qué pasó'),
      motivo: de(MOTIVOS_PARTIDO, 'el motivo'),
    }),
    reunion: z.object({ fecha, hora, lugar, tema: de(TEMAS, 'el tema') }),
    receso: z
      .object({ desde: fecha, vuelven: fecha, motivo: de(MOTIVOS_RECESO, 'el motivo') })
      .refine((d) => d.vuelven > d.desde, 'El regreso va después del primer día sin entrenar'),
    documento: z.object({ documento: de(DOCUMENTOS, 'el documento'), fecha }),
    torneo: z
      .object({
        torneo: nombre('el nombre del torneo'),
        desde: fecha,
        hasta: fecha,
        lugar,
        /** Por niño, en pesos; 0 = sin costo. */
        inscripcion: z
          .number({ error: 'Falta el valor de la inscripción' })
          .int('El valor va en pesos, sin decimales')
          .min(0, 'El valor no puede ser negativo')
          .max(5_000_000, 'Revisa el valor de la inscripción'),
      })
      .refine((d) => d.hasta >= d.desde, 'El torneo termina antes de empezar'),
    entrega: z.object({ entrega: de(ENTREGAS, 'qué se entrega'), fecha, hora, lugar }),
  } satisfies Record<TipoComunicado, z.ZodType>;
}

type Entradas = {
  [T in TipoComunicado]: z.output<ReturnType<typeof esquemas>[T]>;
};
/** Los de un partido guardan también cómo se llamaba, por si después cambia. */
export type DatosComunicado = {
  [T in TipoComunicado]: { tipo: T } & Entradas[T] &
    (T extends 'citacion' | 'aplazado' ? { partido: string } : unknown);
}[TipoComunicado];
export type EntradaComunicado = {
  [T in TipoComunicado]: { tipo: T } & Entradas[T];
}[TipoComunicado];

export function leerDatos(
  tipo: TipoComunicado,
  datos: unknown,
  hoy: string,
): { entrada: EntradaComunicado } | { error: string } {
  const leido = esquemas(hoy)[tipo].safeParse(datos);
  if (!leido.success) return { error: leido.error.issues[0].message };

  return { entrada: { tipo, ...leido.data } as EntradaComunicado };
}

export const NOMBRES_COMUNICADO: Record<TipoComunicado, string> = {
  cambio: 'Cambio de entrenamiento',
  cancelado: 'Entrenamiento cancelado',
  citacion: 'Citación a partido',
  aplazado: 'Partido aplazado o cancelado',
  reunion: 'Reunión de acudientes',
  receso: 'Receso',
  documento: 'Documento pendiente',
  torneo: 'Nuevo torneo',
  entrega: 'Entrega de uniformes',
};

export function tituloDe(d: DatosComunicado): string {
  if (d.tipo === 'aplazado') {
    return d.cambio === 'se canceló' ? 'Partido cancelado' : 'Partido aplazado';
  }
  if (d.tipo === 'entrega' && d.entrega === 'carné') return 'Entrega de carné';

  return NOMBRES_COMUNICADO[d.tipo];
}

const costo = (valor: number) => (valor > 0 ? pesos(valor) : 'sin costo');

/** Para todos, sin nombrar a nadie: en Yako y por Telegram. */
export function cuerpoGeneral(d: DatosComunicado, academia: string): string {
  switch (d.tipo) {
    case 'cambio':
      return `El entrenamiento cambió. Será el ${diaEscrito(d.fecha)} ${aLas(d.hora)}, en ${d.lugar}, ${d.motivo}.`;
    case 'cancelado':
      return `El entrenamiento del ${diaEscrito(d.fecha)} se canceló, ${d.motivo}.`;
    case 'citacion':
      return `El equipo tiene partido: ${partidoCompleto(d)}. Debe llegar ${aLas(d.llegada)} con uniforme ${d.uniforme}.`;
    case 'aplazado':
      return `El partido ${d.partido}, ${d.cambio} ${d.motivo}.`;
    case 'reunion':
      return `${academia} cita a los acudientes a una reunión el ${diaEscrito(d.fecha)} ${aLas(d.hora)}, en ${d.lugar}. Tema: ${d.tema}.`;
    case 'receso':
      return `Los entrenamientos paran ${d.motivo} desde el ${diaEscrito(d.desde)}. Vuelven el ${diaEscrito(d.vuelven)}.`;
    case 'documento':
      return `La inscripción tiene un documento pendiente: ${d.documento}. Entrégalo antes del ${diaEscrito(d.fecha)}.`;
    case 'torneo':
      return `El equipo va a jugar un torneo: ${torneoCompleto(d)}, en ${d.lugar}. Inscripción por niño: ${costo(d.inscripcion)}.`;
    case 'entrega':
      return `El ${d.entrega} está listo. Recógelo el ${diaEscrito(d.fecha)} ${aLas(d.hora)}, en ${d.lugar}.`;
  }
}

/** Los datos de la plantilla de WhatsApp de ese tipo, en su orden. */
export function parametrosDe(d: DatosComunicado, ninos: string, academia: string): string[] {
  const quien = `${ninos} en ${academia}`;

  switch (d.tipo) {
    case 'cambio':
      return [quien, `${diaEscrito(d.fecha)} ${aLas(d.hora)}`, d.lugar, d.motivo];
    case 'cancelado':
      return [quien, diaEscrito(d.fecha), d.motivo];
    case 'citacion':
      return [ninos, partidoCompleto(d), aLas(d.llegada), d.uniforme];
    case 'aplazado':
      return [ninos, d.partido, `${d.cambio} ${d.motivo}`];
    case 'reunion':
      return [academia, ninos, `${diaEscrito(d.fecha)} ${aLas(d.hora)}`, d.lugar, d.tema];
    case 'receso':
      return [quien, d.motivo, diaEscrito(d.desde), diaEscrito(d.vuelven)];
    case 'documento':
      return [quien, d.documento, diaEscrito(d.fecha)];
    case 'torneo':
      return [quien, torneoCompleto(d), d.lugar, costo(d.inscripcion)];
    case 'entrega':
      return [`${d.entrega} de ${quien}`, `${diaEscrito(d.fecha)} ${aLas(d.hora)}`, d.lugar];
  }
}

const partidoCompleto = (d: { partido: string; hora: string; lugar: string }) =>
  `${d.partido}, ${aLas(d.hora)}, en ${d.lugar}`;

const torneoCompleto = (d: { torneo: string; desde: string; hasta: string }) =>
  d.desde === d.hasta
    ? `${d.torneo}, el ${diaEscrito(d.desde)}`
    : `${d.torneo}, del ${diaEscrito(d.desde)} al ${diaEscrito(d.hasta)}`;
