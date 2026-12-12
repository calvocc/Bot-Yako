/** Textos de `/pregunta` (la IA de estadísticas). */

export const textos = {
  invitacion: (equipoNombre: string): string =>
    [
      `🧠 Pregúntame lo que quieras sobre ${equipoNombre}.`,
      '',
      'Por ejemplo:',
      '• ¿En qué minutos nos están haciendo goles?',
      '• ¿Cómo le fue a Hernán en el último torneo?',
      '• ¿Quién ha jugado menos esta temporada?',
      '',
      'Escribe tu pregunta. /cancelar para salir.',
    ].join('\n'),
  sinPermiso:
    '🔒 /pregunta es para el staff del equipo (rol Editor o Admin). Pídele al admin del equipo que te lo dé.',
  seguir: 'Puedes seguir preguntando, o tocar ✅ Listo.',
  escribeLaPregunta: 'Escríbeme la pregunta con palabras, o toca ✅ Listo para salir.',
  cuota: (limite: number): string =>
    `⏳ El equipo ya hizo las ${limite} preguntas de hoy. Mañana se renuevan.`,
  error: '😕 No pude responder ahora. Prueba de nuevo en un rato.',
  gracias: (positiva: boolean): string =>
    positiva ? '🙏 ¡Gracias! Me ayuda a mejorar.' : '🙏 Gracias, lo tomo en cuenta para mejorar.',
  fin: '👋 Listo. Cuando quieras, /pregunta otra vez.',
  botonUtil: '👍',
  botonNoUtil: '👎',
  botonListo: '✅ Listo',
} as const;
