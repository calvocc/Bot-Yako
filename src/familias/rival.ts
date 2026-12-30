import { competenciaParecida } from '../partidos/pedido-partido';

/** «Halcones» y «Halcones FC»: dos papás no escriben igual contra quién juegan. */
export const mismoRival = (a: string, b: string): boolean =>
  competenciaParecida([{ nombre: a }], b) !== null ||
  competenciaParecida([{ nombre: b }], a) !== null;
