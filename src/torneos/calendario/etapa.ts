const NOMBRE_RONDA = ['Final', 'Semifinal', 'Cuartos', 'Octavos', 'Dieciseisavos'];

/** "Grupo A · Fecha 2", "Copa Oro · Semifinal (ida)", "Tercer puesto". */
export function etapaDeTorneo(e: {
  tipo: 'grupos' | 'llaves';
  /** Solo cuando la categoría tiene más de una copa. */
  copaNombre: string | null;
  grupo: string | null;
  ronda: number;
  /** Cuántas rondas tiene la fase de llaves. */
  rondas: number;
  tercerPuesto: boolean;
  vuelta: boolean;
  idaVuelta: boolean;
}): string {
  if (e.tipo === 'grupos') return `${e.grupo ?? 'Grupos'} · Fecha ${e.ronda}`;
  const ronda = e.tercerPuesto
    ? 'Tercer puesto'
    : (NOMBRE_RONDA[e.rondas - e.ronda] ?? `Ronda ${e.ronda}`);
  const pierna = e.idaVuelta ? (e.vuelta ? ' (vuelta)' : ' (ida)') : '';
  return `${e.copaNombre ? `${e.copaNombre} · ` : ''}${ronda}${pierna}`;
}
