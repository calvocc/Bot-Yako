/** Los que no se ven aunque ocupen un lugar: vienen al pegar una lista desde otro chat. */
const INVISIBLES = /[\p{Cf}\u3164\u2800]/gu;

/** Un nombre como se guarda: sin caracteres invisibles ni espacios de más. */
export function limpiarNombre(texto: string): string {
  return texto.replace(INVISIBLES, '').trim().replace(/\s+/g, ' ');
}
