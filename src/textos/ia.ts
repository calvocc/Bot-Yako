/** Textos de las preguntas a la IA (texto libre, sin comando). */

export const textos = {
  sinPermiso:
    '🔒 Ya no tienes acceso a esas preguntas. Si crees que es un error, habla con el admin del equipo.',
  sinPermisoAcademia:
    '🔒 Las consultas de IA sobre toda la academia son solo para administradores.',
  elegirAcademia: '🏟️ ¿Sobre qué academia quieres consultar?',
  elegirEquipoOAcademia: '🧠 ¿Sobre qué equipo o sobre toda la academia es tu pregunta?',
  botonTodaLaAcademia: (nombre: string): string => `🏟️ Toda la academia (${nombre})`,
  escribeLaPreguntaAcademia:
    '🧠 Pregúntame sobre tu academia: finanzas y cartera, retención de familias, cómo trabajan tus entrenadores, comparación de equipos o consejos administrativos.\n\nToca ✅ Listo para salir.',
  cuotaAcademia: (limite: number): string =>
    `⏳ La academia ya hizo las ${limite} preguntas de dirección de hoy. Mañana se renuevan.`,
  cuotaInvitadaSemanal: (limite: number): string =>
    `⏳ En el plan invitado tienes hasta ${limite} preguntas a la IA por semana. Activa Yako en el panel para habilitar más consultas.`,
  cuotaInvitadaCerrada:
    '🔒 Tu torneo terminó y la IA no está disponible en solo lectura. Activa Yako en el panel para seguir consultándola.',
  deQuienEsLaPregunta: '🧠 ¿Sobre quién es la pregunta?',
  ayudaFamilia:
    '🧠 Y sin comando: escríbeme una pregunta sobre tu hijo o hija, como "¿cómo le fue en el último torneo?".',
  ayuda:
    '🧠 Y sin comando: escríbeme una pregunta sobre el equipo, como "¿en qué minutos nos hacen goles?", o pídeme un partido: "partido el sábado contra Halcones, 2 tiempos de 25".',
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
