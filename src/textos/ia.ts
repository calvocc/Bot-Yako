/** Textos de las preguntas a la IA (texto libre, sin comando). */

export const textos = {
  sinPermiso:
    '🔒 Ya no tienes acceso a esas preguntas. Si crees que es un error, habla con el admin del equipo.',
  deQuienEsLaPregunta: '🧠 ¿Sobre quién es la pregunta?',
  ayudaFamilia:
    '🧠 Y sin comando: escríbeme una pregunta sobre tu hijo o hija, como "¿cómo le fue en el último torneo?".',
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
