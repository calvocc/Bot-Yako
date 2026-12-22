/** Textos de `/nuevopartido`, `/reabrir` y `/partidos`. */
export const textos = {
  nuevoPartido: {
    preguntaEquipo: '¿De qué equipo es el partido?',
    preguntaRival: () => '🆚 Vamos a crear un partido. ¿Contra quién juegan?',
    necesitoRival: () => 'Necesito el nombre del rival.',

    preguntaFecha: () => '¿Qué día se juega? Toca una opción o escribe la fecha (12-10).',
    botonHoy: 'Hoy',
    botonAyer: 'Ayer',
    botonManana: 'Mañana',
    fechaNoEntendida: () => 'No entendí la fecha. Escríbela así: 12-10 (o "hoy").',

    preguntaCompetencia: () => '¿En qué competencia?',
    botonNuevaCompetencia: 'Nueva competencia',
    botonSinCompetencia: 'Sin competencia',
    tocaOpcionOEscribeNombre: () => 'Toca una opción o escribe el nombre:',
    preguntaCompetenciaLibre: () => '¿Cómo se llama la competencia?',
    necesitoNombreCompetencia: () => 'Escribe el nombre de la competencia.',

    preguntaFormato: (formatoEquipo: string) =>
      `¿Formato del partido? El del equipo es ${formatoEquipo}.`,
    botonFormatoHabitual: 'El de siempre',
    botonFormatoOtro: 'Otro para este',

    /** Lo que ya se leyó del mensaje, antes de preguntar lo que falta. */
    anotado: (datos: string[]) => `📝 Anoté: ${datos.join(' · ')}.`,
    noEntendi: () => 'No alcancé a leer los datos en tu mensaje; vamos paso a paso.',
    sinCuota: () => '⏳ Ya se usaron las consultas a la IA disponibles; vamos paso a paso.',
    iaCaida: () => 'No pude leer tu mensaje ahora; vamos paso a paso.',

    confirmar: (datos: {
      equipo: string;
      rival: string;
      fecha: string;
      competencia: string;
      competenciaNueva: boolean;
      formato: string;
      formatoHabitual: boolean;
    }) =>
      [
        '¿Creo este partido?',
        '',
        `🆚 ${datos.equipo} vs ${datos.rival}`,
        `📅 ${datos.fecha}`,
        `🏆 ${datos.competencia || 'Sin competencia'}${datos.competenciaNueva ? ' (nueva)' : ''}`,
        `⏱️ ${datos.formato}${datos.formatoHabitual ? ' (el de siempre)' : ''}`,
      ].join('\n'),
    tocaParaConfirmar: () => 'Toca ✅ para crearlo, o el dato que quieras cambiar.',
    botonCrear: '✅ Crear partido',
    botonCambiarEquipo: 'Cambiar equipo',
    botonCambiarRival: 'Cambiar rival',
    botonCambiarFecha: 'Cambiar fecha',
    botonCambiarCompetencia: 'Cambiar competencia',
    botonCambiarFormato: 'Cambiar formato',
    botonNoCrear: '❌ No crear',
    noCreado: () => '👌 Listo, no creé nada.',

    creado: (detalle: string, formato: string) =>
      [
        'Partido creado ✅',
        detalle,
        `Formato: ${formato}`,
        '',
        'Cuando arranque, usa /cargar.',
      ].join('\n'),
  },

  reabrir: {
    preguntaEquipo: '¿De qué equipo?',
    sinPartidosCerrados: () => 'Ese equipo no tiene partidos cerrados.',
    preguntaCual: () => '¿Cuál quieres reabrir?',
    tocaUnPartido: () => 'Toca uno de los partidos:',
    yaLoReabrieron: () => 'Alguien lo reabrió antes que tú; ya se le puede cargar.',
    reabierto: (equipoNombre: string, rival: string, fecha: string) =>
      `Partido reabierto ✅ ${equipoNombre} vs ${rival} — ${fecha}`,
    botonEditar: 'Editar partido',
    botonFinalizar: 'Finalizar',
  },

  listar: {
    botonCrearPartido: 'Crear partido',
    sinPartidos: () => '  Sin partidos todavía.',
  },
};
