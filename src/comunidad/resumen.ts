import type { TipoEvento } from '../eventos/evento.tipos';

/**
 * Lo que hizo un niño en un partido, como sale en el muro. Primero los aportes
 * y al final faltas, tarjetas y autogoles, todo en el mismo tono. Nunca lleva
 * minutos, nota ni puntos: eso solo lo ven su familia y el cuerpo técnico.
 */

const APORTES_Y_FALTAS = [
  { tipos: ['gol', 'gol_penal', 'gol_tiro_libre'], uno: 'gol', varios: 'goles' },
  { tipos: ['asistencia'], uno: 'asistencia', varios: 'asistencias' },
  { tipos: ['penal_atajado'], uno: 'penal atajado', varios: 'penales atajados' },
  { tipos: ['atajada'], uno: 'atajada', varios: 'atajadas' },
  { tipos: ['recuperacion'], uno: 'recuperación', varios: 'recuperaciones' },
  { tipos: ['rechazo'], uno: 'rechazo', varios: 'rechazos' },
  { tipos: ['bloqueo'], uno: 'bloqueo', varios: 'bloqueos' },
  { tipos: ['salida_centro'], uno: 'centro cortado', varios: 'centros cortados' },
  { tipos: ['regate'], uno: 'regate', varios: 'regates' },
  { tipos: ['tiro_al_arco'], uno: 'tiro al arco', varios: 'tiros al arco' },
  { tipos: ['tiro_afuera'], uno: 'tiro afuera', varios: 'tiros afuera' },
  { tipos: ['pase'], uno: 'pase', varios: 'pases' },
  { tipos: ['falta_recibida'], uno: 'falta recibida', varios: 'faltas recibidas' },
  { tipos: ['falta_cometida'], uno: 'falta', varios: 'faltas' },
  { tipos: ['tarjeta_amarilla'], uno: 'amarilla', varios: 'amarillas' },
  { tipos: ['tarjeta_roja'], uno: 'roja', varios: 'rojas' },
  { tipos: ['autogol'], uno: 'autogol', varios: 'autogoles' },
] as const satisfies readonly { tipos: readonly TipoEvento[]; uno: string; varios: string }[];

/** Entrar o salir no es algo para publicar. */
export const EVENTO_SIN_PUBLICAR = 'cambio' satisfies TipoEvento;

/** `['1 gol', '4 recuperaciones', '1 amarilla']`; vacío si no hay nada que mostrar. */
export function resumirHechos(
  conteos: Readonly<Partial<Record<TipoEvento, number>>> | undefined,
): string[] {
  if (!conteos) return [];

  return APORTES_Y_FALTAS.flatMap(({ tipos, uno, varios }) => {
    const total = tipos.reduce((suma, tipo) => suma + (conteos[tipo] ?? 0), 0);

    return total > 0 ? [`${total} ${total === 1 ? uno : varios}`] : [];
  });
}

const NO_ES_APORTE: readonly TipoEvento[] = [
  'falta_recibida',
  'falta_cometida',
  'tarjeta_amarilla',
  'tarjeta_roja',
  'autogol',
];

/** Solo lo que sumó, para contárselo al propio niño ("Hiciste 1 gol…"). */
export function resumirAportes(
  conteos: Readonly<Partial<Record<TipoEvento, number>>> | undefined,
): string[] {
  return resumirHechos({
    ...conteos,
    ...Object.fromEntries(NO_ES_APORTE.map((tipo) => [tipo, 0])),
  });
}

export const GOL_DEL_EQUIPO = 'Gol del equipo';

/** De quién es un gol a favor; sin permiso (o sin ficha) nunca dice el nombre. */
export function textoDeGol(
  gol: { tipo: TipoEvento; jugadorId: string | null },
  nombres: ReadonlyMap<string, string>,
): string {
  if (gol.tipo === 'autogol') return 'Autogol del rival';

  return (gol.jugadorId !== null && nombres.get(gol.jugadorId)) || GOL_DEL_EQUIPO;
}
