/**
 * Cuerpo compartido de un código generado (`/invitar` e `/invitarjugador`):
 * solo cambia el encabezado — quién puede usar el código y qué gana. Antes
 * era el mismo bloque de líneas retipeado en los dos, con el riesgo de que
 * una corrección (el pie, el enlace opcional) se aplicara en uno y se
 * olvidara en el otro.
 */
function bloqueCodigo(
  encabezado: string,
  datos: { dias: number; etiquetaUsos: string; codigo: string; enlace?: string },
): string {
  const lineas = [
    encabezado,
    `Válido ${datos.dias} días · ${datos.etiquetaUsos}`,
    '',
    datos.codigo,
  ];

  if (datos.enlace) {
    lineas.push('', 'O comparte este enlace:', datos.enlace);
  }

  lineas.push('', 'Quien lo reciba entra con /unirme y el código.');

  return lineas.join('\n');
}

/** Textos de `/invitar`, `/unirme` y el mensaje compartido de resultado del canje. */
export const textos = {
  invitar: {
    preguntaEquipo: '¿Para cuál equipo es la invitación?',
    preguntaRol: '🔑 ¿Qué podrá hacer quien use este código?',
    botonSoloConsultar: '👀 Solo consultar',
    botonCargarEventos: '✏️ Cargar eventos',
    repetirRol: 'Toca una de las dos opciones:',
    preguntaUsos: '¿Para cuántas personas?',
    botonUnaPersona: '👤 Una persona',
    botonTodoElGrupo: '👥 Todo el grupo',
    codigoGenerado: (datos: {
      equipo: string;
      rol: string;
      dias: number;
      etiquetaUsos: string;
      codigo: string;
      enlace?: string;
    }): string => bloqueCodigo(`🔑 Código para *${datos.equipo}* — ${datos.rol}`, datos),
  },

  unirme: {
    pedirCodigo: () => 'Pega el código del equipo al que te quieres sumar.',
  },

  mishijos: {
    sinHijos: () => 'Todavía no estás vinculado a ningún jugador. Pídele el código a su equipo.',
    listado: (lineas: string) => `👨‍👩‍👧 Tus jugadores vinculados:\n\n${lineas}`,
  },

  invitarJugador: {
    preguntaEquipo: '¿De cuál equipo es el jugador?',
    preguntaJugador: '¿Para cuál jugador es la invitación?',
    sinJugadores: () => 'Esta plantilla está vacía — primero carga jugadores con /plantilla.',
    codigoGenerado: (datos: {
      jugador: string;
      equipo: string;
      dias: number;
      etiquetaUsos: string;
      codigo: string;
      enlace?: string;
    }): string =>
      bloqueCodigo(`🔑 Código para vincularse a *${datos.jugador}* (${datos.equipo})`, datos),
  },

  invitado: {
    preguntaEquipo: '¿Para qué equipo quieres gestionar enlaces temporales de invitado?',
    menu: (equipo: string, activos: number): string =>
      activos === 0
        ? `🔗 Enlaces de invitado — ${equipo}\n\nNo hay enlaces activos en este equipo.`
        : `🔗 Enlaces de invitado — ${equipo}\n\nHay ${activos} ${activos === 1 ? 'enlace activo' : 'enlaces activos'} de solo lectura.`,
    botonCrear: '➕ Crear enlace temporal',
    botonRevocar: (activos: number): string => `🚫 Revocar enlace (${activos})`,
    botonListo: '✅ Listo',
    botonVolver: '⬅️ Volver',
    repetirAccion: 'Elige una opción con los botones:',
    pedirNombre: (equipo: string): string =>
      `¿Cómo quieres identificar este enlace para ${equipo}?\n\nEjemplo: Papá visor torneo o Scout Sub-11.`,
    nombreInvalido: 'Escribe un nombre corto entre 1 y 80 caracteres.',
    preguntaDias: (nombre: string): string =>
      `⏳ ¿Cuántos días estará activo el enlace para ${nombre}?`,
    repetirDias: 'Elige la duración con los botones (1 a 7 días):',
    etiquetaDias: (dias: number): string => (dias === 1 ? '1 día' : `${dias} días`),
    enlaceCreado: (datos: {
      equipo: string;
      nombre: string;
      dias: number;
      venceFecha: string;
      token: string;
      enlace?: string;
    }): string => {
      const lineas = [
        `🔗 Enlace temporal creado — ${datos.equipo}`,
        `Invitado: ${datos.nombre}`,
        `Vigencia: ${datos.dias === 1 ? '1 día' : `${datos.dias} días`} (hasta ${datos.venceFecha}) · Solo lectura`,
      ];

      if (datos.enlace) {
        lineas.push('', 'Comparte este enlace:', datos.enlace);
      } else {
        lineas.push('', 'Token de acceso temporal:', datos.token);
      }

      lineas.push('', 'Puedes revocarlo en cualquier momento con /invitado.');
      return lineas.join('\n');
    },
    elegirARevocar: (equipo: string, mostrados?: number, total?: number): string =>
      mostrados && total && total > mostrados
        ? `🚫 ¿Qué enlace temporal de ${equipo} quieres revocar?\n\nMostrando los ${mostrados} más recientes de ${total} activos.`
        : `🚫 ¿Qué enlace temporal de ${equipo} quieres revocar?`,
    botonInvitadoActivo: (nombre: string, venceFecha: string): string =>
      `🚫 ${nombre} (${venceFecha})`,
    revocado: (nombre: string, equipo: string): string =>
      `✅ Enlace revocado: ${nombre} (${equipo}). Cualquier sesión abierta se cerró al instante.`,
    fin: 'Listo.',
  },

  volver: 'Vuelve a la página: Yako ya se está abriendo.',

  /** Enlace para que alguien del equipo de trabajo entre con su cuenta. */
  personal: {
    preguntarTelegram: (): string =>
      '¿Ya entras a Yako con Telegram? Si es así, acepta la invitación por allá para que todo quede en la misma cuenta.',
    botonUsaTelegram: 'Sí, con Telegram',
    botonEsNuevo: 'No, soy nuevo aquí',
    seguirEnTelegram: (): string =>
      'Abre Telegram y confirma allá la invitación. Después, si quieres entrar también por WhatsApp, conéctalo en Seguridad.',
    botonAbrirTelegram: 'Abrir Telegram',
    confirmar: (d: {
      academia: string;
      nombre: string;
      cargo: string | null;
      dispositivo: string | null;
    }): string =>
      [
        `*${d.academia}* te sumó ${d.cargo ? `como ${d.cargo.toLocaleLowerCase('es')}` : 'a su equipo de trabajo'}.`,
        '',
        `¿Eres ${d.nombre}?`,
        ...(d.dispositivo ? ['', `Al confirmar también entras a Yako en: ${d.dispositivo}`] : []),
      ].join('\n'),
    listo: (pila: string, entro: boolean): string =>
      `✅ *Listo, ${pila}.* ${entro ? 'Vuelve a la página: Yako ya se está abriendo.' : 'Abre Yako y entra por aquí cuando quieras.'}`,
  },

  /** Enlace para que un acudiente anotado en la ficha conecte su cuenta. */
  acudiente: {
    confirmar: (d: {
      academia: string;
      nino: string;
      nombre: string;
      parentesco: string | null;
      dispositivo: string | null;
    }): string =>
      [
        `*${d.academia}* te invita a seguir a *${d.nino}*`,
        '',
        `${d.parentesco ? `Te anotaron como ${d.parentesco.toLowerCase()}. ` : ''}¿Eres ${d.nombre}?`,
        ...(d.dispositivo ? ['', `Al confirmar también entras a Yako en: ${d.dispositivo}`] : []),
      ].join('\n'),
    botonSi: (pila: string): string => {
      const texto = `Sí, soy ${pila}`;
      return texto.length <= 20 ? texto : 'Sí, soy yo';
    },
    botonNo: 'No soy yo',
    botonAbrir: 'Abrir Yako',
    listo: (nino: string): string =>
      `✅ *Listo. Ya puedes seguir a ${nino}.*\n\nPor aquí te avisamos cuando termine un partido. Lo cambias cuando quieras en Yako.`,
    yaLoSigues: (nino: string): string =>
      `Ya sigues a ${nino} con esta cuenta. Si el enlace es para otra persona, que lo abra desde su propio teléfono.`,
    noEra: (): string =>
      'Gracias por avisar. Este enlace es para otra persona y no quedaste con acceso a nada.',
    noSirve: (): string => '⏳ Este enlace ya no sirve. Pídele a la academia que te mande otro.',
    repetir: 'Toca uno de los dos botones:',
  },

  /**
   * Un desenlace por cada `ResultadoCanje.estado`.
   *
   * `/start` y `/unirme` canjean igual pero terminan distinto, así que
   * compartir el copy evita que se desincronicen.
   */
  canje: {
    ok: (rol: string, equipoNombre: string): string =>
      `¡Listo! Quedaste como ${rol} en "${equipoNombre}" ✅\n\nSi más adelante quieres sumarte a otro equipo, usa /unirme con el código.`,

    yaEraMiembro: (rol: string, equipoNombre: string) =>
      `Ya eras ${rol} en "${equipoNombre}", así que no cambié nada.`,
    /** El id de ruteo (`cmd:equipos`) lo arma `mensajes-canje.ts` con `botonComando`. */
    botonYaEraMiembro: () => 'Ver mis equipos',

    okJugador: (jugadorNombre: string, equipoNombre: string): string =>
      `¡Listo! Quedaste vinculado a *${jugadorNombre}* — vas a poder ver todo lo de "${equipoNombre}" ✅\n\n🛡️ *Privacidad (Ley 1581):* ¿Autorizas que la academia y Yako te envíen preguntas cortas de seguimiento y bienestar sobre *${jugadorNombre}*? Puedes cambiarlo o consultar tus derechos en cualquier momento con /privacidad.\n\nSi tienes otro hijo en la academia, usa /unirme con su código.`,
    // Sin botón propio: es el mismo "Ver qué puedo hacer" de comunes.botonAyuda().

    yaVinculadoJugador: (jugadorNombre: string, equipoNombre: string) =>
      `Ya estabas vinculado a "${jugadorNombre}" (${equipoNombre}), así que no cambié nada.`,
    /** El id de ruteo (`cmd:mishijos`) lo arma `mensajes-canje.ts` con `botonComando`. */
    botonYaVinculadoJugador: () => 'Ver mis hijos',

    okPersonal: (
      academiaNombre: string,
      cargo: string | null,
      todosLosEquipos: boolean,
      equiposCount: number,
    ): string => {
      const detalleCargo = cargo ? ` como *${cargo}*` : '';
      const detalleEquipos = todosLosEquipos
        ? 'Tienes acceso a todos los equipos de la academia.'
        : equiposCount > 0
          ? `Tienes ${equiposCount} ${equiposCount === 1 ? 'equipo asignado' : 'equipos asignados'}.`
          : 'El director te asignará tus equipos desde el panel.';
      return `¡Listo! Quedaste activo en *${academiaNombre}*${detalleCargo} ✅\n\n${detalleEquipos}`;
    },

    yaVinculadoPersonal: (academiaNombre: string) =>
      `Ya haces parte del equipo de trabajo de "${academiaNombre}", así que no cambié nada.`,

    noExiste: () => '❌ Ese código no existe. Revísalo y vuelve a intentar — se ve así: YAKO-X7F2A',
    expirada: () => '❌ Ese código ya expiró. Pídele al admin que te genere uno nuevo.',
    agotada: () =>
      '❌ Ese código ya llegó a su límite de usos. Pídele al admin que te genere otro.',
    revocada: () => '❌ Ese código fue anulado. Pídele al admin que te genere uno nuevo.',
  },
};
