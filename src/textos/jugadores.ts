/** Textos de `/plantilla` (ver, agregar, dar de baja). */
export const textos = {
  preguntaEquipo: '¿De cuál equipo quieres ver la plantilla?',

  ver: {
    plantillaVacia: () => 'Esta plantilla está vacía.',
    encabezado: (equipoNombre: string, cantidad: number, cuerpo: string) =>
      `📋 Plantilla de ${equipoNombre} (${cantidad}):\n\n${cuerpo}`,
    botonAgregar: 'Agregar',
    botonBaja: 'Dar de baja',
    botonCerrar: 'Listo',
    cerrado: () => 'Listo 👍',
  },

  agregar: {
    ningunoAgregado: () => 'No agregué a nadie.',
    agregados: (cantidad: number) =>
      `Listo, agregué ${cantidad} jugador${cantidad === 1 ? '' : 'es'}. ✅`,

    elegirModo: {
      pregunta: () => '¿Cómo lo agregas?',
      botonLista: '📋 Pegar lista',
      // Máximo 20 caracteres: es el límite de un botón en WhatsApp
      // (MAX_CARACTERES_ROTULO_BOTON) — uno más largo se ve truncado ahí.
      botonDeAcademia: '🔗 Ya en otro equipo',
    },

    buscarNombre: {
      pregunta: () => '¿Cómo se llama? Lo busco en los otros equipos de la academia.',
      sinCandidatos: (nombre: string) =>
        `No encontré a nadie llamado "${nombre}" en otro equipo de la academia. Usa "Pegar lista" para agregarlo como jugador nuevo.`,
    },

    elegirCandidato: {
      pregunta: () => 'Elige quién es:',
    },

    vinculado: (nombre: string, equipoOrigenNombre: string) =>
      `🔗 ${nombre} quedó vinculado a esta plantilla — ya jugaba en ${equipoOrigenNombre}. Sus estadísticas de los dos equipos se suman en el total de la academia.`,
  },

  baja: {
    pregunta: () => '¿A quién das de baja? Sus estadísticas de partidos ya jugados se conservan.',
    ningunoDeBaja: () => 'No di de baja a nadie.',
    dadoDeBaja: () => 'Jugador dado de baja ✅',
  },

  editar: {
    preguntaEquipo: '¿De cuál equipo es el jugador?',
    elegirJugador: () => '¿A quién editas?',
    ningunoEncontrado: () => 'No encontré a ese jugador.',

    menu: (jugador: string) => `✏️ Editando a ${jugador}. ¿Qué quieres cargar?`,
    botonNombre: 'Nombre',
    botonDorsal: 'Dorsal',
    botonPosicion: 'Posición',
    botonFechaNacimiento: 'Fecha de nacimiento',
    botonPeso: 'Peso',
    botonEstatura: 'Estatura',
    botonListo: 'Listo',
    listo: () => 'Listo 👍',

    nombre: {
      pregunta: () => '¿Cuál es el nombre correcto?',
      invalido: () =>
        'Ese nombre no me sirve. Escribe el nombre (no puede quedar vacío ni ser solo un número).',
    },

    dorsal: {
      pregunta: () => 'Nuevo dorsal (un número entre 0 y 99), o "ninguno" si no debería tener:',
      invalido: () => 'Ese dorsal no me cuadra. Escribe un número entre 0 y 99, o "ninguno".',
      ocupado: (mensaje: string) => `${mensaje}. Elige otro, o "ninguno".`,
      noGuardado: () => 'No pude guardar el dorsal. Intenta de nuevo.',
    },

    posicion: {
      pregunta: () => '¿En qué posición juega?',
    },

    fechaNacimiento: {
      pregunta: () => 'Fecha de nacimiento (dd/mm/aaaa):',
      invalida: () =>
        'No entendí esa fecha. Escríbela como dd/mm/aaaa, con el año -- y que dé una edad entre 4 y 20 años.',
    },

    peso: {
      pregunta: () => 'Peso en kilos (por ejemplo: 35):',
      invalido: () => 'Ese peso no me cuadra. Escribe un número entre 10 y 120 (kilos).',
    },

    estatura: {
      pregunta: () => 'Estatura en centímetros (por ejemplo: 135):',
      invalida: () => 'Esa estatura no me cuadra. Escribe un número entero entre 80 y 210 (cm).',
    },

    guardado: () => 'Guardado ✅',
  },

  cargarPlantilla: {
    instrucciones: (comandoListo: string) =>
      [
        'Ahora carga la plantilla. Escribe *nombre y dorsal*, así:',
        '',
        'Jacob, 10',
        '',
        'Puedes mandar varios de una vez, uno por línea.',
        `Cuando termines, escribe ${comandoListo}.`,
      ].join('\n'),
    esComando: (comandoListo: string) =>
      `Para terminar escribe ${comandoListo}. Para agregar a alguien, "Jacob, 10".`,
    noEntendido: (comandoListo: string) =>
      `No entendí eso. Escribe algo como "Jacob, 10", o ${comandoListo} para terminar.`,
    posibleDuplicado: (nombre: string, equipoNombre: string) =>
      `${nombre} también está en la plantilla de ${equipoNombre}. Si es la misma persona, la próxima vez usa "Agregar" → "Ya en otro equipo" para unir sus estadísticas.`,
    yaEnPlantilla: (nombre: string) =>
      `${nombre} ya estaba en la plantilla; no lo agregué de nuevo.`,
    inactivoEnAcademia: (nombre: string) =>
      `${nombre} está inactivo en la academia: un admin lo puede activar con /ninos.`,
    reactivado: (nombre: string) =>
      `${nombre} estaba de baja: lo reactivé en vez de crear una ficha repetida.`,
    resumenAlta: (van: number, comandoListo: string) =>
      `Van ${van} jugador${van === 1 ? '' : 'es'}. Sigue o escribe ${comandoListo}.`,
    listaLista: (cargados: number, siguiente: string) =>
      cargados === 0
        ? `Sin jugadores por ahora. Puedes cargarlos después con /plantilla.\n\n${siguiente}`
        : `Plantilla lista con ${cargados} jugador${cargados === 1 ? '' : 'es'}. ✅\n\n${siguiente}`,
  },
};
