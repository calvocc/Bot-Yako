/** "Tomás Herrera Díaz" → "Tomás H.", para la lista del equipo de las familias. */
export function nombreCortoEnEquipo(nombre: string): string {
  const [primero = '', segundo] = palabras(nombre);

  return segundo ? `${primero} ${inicial(segundo)}` : primero;
}

/** "Tomás Herrera Díaz" → "T. H.": lo que se ve sin permiso del acudiente. */
export function iniciales(nombre: string): string {
  return palabras(nombre).slice(0, 2).map(inicial).join(' ');
}

const palabras = (nombre: string): string[] => nombre.trim().split(/\s+/).filter(Boolean);
const inicial = (palabra: string): string => `${[...palabra][0].toUpperCase()}.`;
