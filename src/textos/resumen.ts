/** Textos del resumen compartible del partido. */
export const textos = {
  sinEventos: () => 'Sin eventos cargados.',
  mvp: (descripcion: string) => `Figura del partido: ${descripcion}`,
  notas: {
    encabezado: () => '📊 Notas:',
    /** "#10 Jacob: 7.5" -- mismo formato de nombre que `describirJugador`. */
    linea: (nombre: string, dorsal: number | null, nota: number) =>
      `${dorsal !== null ? `#${dorsal} ${nombre}` : nombre}: ${nota.toFixed(1)}`,
  },
  partidoAbierto: () => '⏳ El partido todavía está abierto.',
};
