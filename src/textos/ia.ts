/** Textos de las preguntas a la IA (texto libre, sin comando). */

export const textos = {
  sinPermiso:
    '🔒 Las preguntas a la IA son para el staff del equipo (rol Editor o Admin). Pídele al admin del equipo que te lo dé.',
  ayuda:
    '🧠 Y sin comando: escríbeme una pregunta sobre el equipo, como "¿en qué minutos nos hacen goles?".',
  seguir: 'Puedes seguir preguntando, o tocar ✅ Listo.',
  escribeLaPregunta: 'Escríbeme la pregunta con palabras, o toca ✅ Listo para salir.',
  cuota: (limite: number): string =>
    `⏳ El equipo ya hizo las ${limite} preguntas de hoy. Mañana se renuevan.`,
  error: '😕 No pude responder ahora. Prueba de nuevo en un rato.',
  gracias: (positiva: boolean): string =>
    positiva ? '🙏 ¡Gracias! Me ayuda a mejorar.' : '🙏 Gracias, lo tomo en cuenta para mejorar.',
  fin: '👋 Listo. Cuando quieras, escríbeme otra pregunta.',
  botonUtil: '👍',
  botonNoUtil: '👎',
  botonListo: '✅ Listo',
} as const;
