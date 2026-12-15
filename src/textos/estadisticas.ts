/** Textos de `/stats`. */

import type { Alerta } from '../estadisticas/alertas';
import type { AnalisisJugador } from '../estadisticas/analisis';
import type { Destacados, FilaRendimiento, RankingDeJugada } from '../estadisticas/rendimiento';

/** Lo que los bloques de la ficha necesitan: común a `lineaJugador` y `totalPersona`. */
interface CamposFicha {
  partidosJugados: number;
  minutos?: number;
  partidosConReloj?: number;
  goles: number;
  asistencias: number;
  tirosAlArco: number;
  tirosAfuera: number;
  regates: number;
  faltasRecibidas: number;
  pases: number;
  recuperaciones: number;
  rechazos: number;
  bloqueos?: number;
  salidasCentro?: number;
  atajadas: number;
  penalesAtajados: number;
  amarillas: number;
  rojas: number;
  autogoles: number;
  faltasCometidas: number;
  esArquero: boolean;
}

export const textos = {
  /** `/stats` sin nombre con 2+ equipos: primero se elige el equipo. */
  eligeEquipo: () => '🏷️ ¿De qué equipo quieres ver estadísticas?\n\nToca uno 👇',
  /** Jugador elegido con un botón pero sin fila en la vista de la temporada. */
  sinEstadisticas: (nombre: string, temporada: number) =>
    `📊 ${nombre} — temporada ${temporada}\nTodavía no tiene estadísticas cargadas.`,

  /** El jugador no participó en ningún cerrado: no hay lista de partidos. */
  sinPartidosJugador: (nombre: string, equipoNombre: string) =>
    `📅 ${nombre} todavía no jugó ningún partido cerrado con ${equipoNombre}.`,

  /**
   * `📅 Partidos` de la ficha: solo la invitación a tocar, sin lista en el
   * texto —cada botón ya lleva fecha, rival y minutos del partido.
   */
  listaPartidosJugador: (nombre: string, dorsal: number | null, equipoNombre: string) => {
    const dorsalTexto = dorsal !== null ? ` #${dorsal}` : '';

    return `📅 Partidos de ${nombre}${dorsalTexto} — ${equipoNombre}\n\nToca un partido para ver el detalle 👇`;
  },

  /**
   * Detalle de un partido del jugador: misma ficha que `lineaJugador` con
   * PJ=1 y los minutos de ese partido (o aviso sin reloj). El ritmo sobre
   * un partido dice si aportó uno o más goles en ese partido.
   */
  detallePartidoJugador: (datos: {
    nombre: string;
    dorsal: number | null;
    fecha: string;
    rival: string;
    minutos: number | null;
    goles: number;
    asistencias: number;
    tirosAlArco: number;
    tirosAfuera: number;
    regates: number;
    faltasRecibidas: number;
    pases: number;
    recuperaciones: number;
    rechazos: number;
    bloqueos?: number;
    salidasCentro?: number;
    atajadas: number;
    penalesAtajados: number;
    amarillas: number;
    rojas: number;
    autogoles: number;
    faltasCometidas: number;
    esArquero: boolean;
  }): string => {
    const dorsal = datos.dorsal !== null ? ` #${datos.dorsal}` : '';
    const ficha: CamposFicha = {
      ...datos,
      partidosJugados: 1,
      minutos: datos.minutos ?? 0,
      partidosConReloj: datos.minutos === null ? 0 : 1,
    };

    return [
      `⚽ ${datos.nombre}${dorsal} — ${fechaLarga(datos.fecha)} · vs ${datos.rival}`,
      '',
      ...bloqueParticipacion(ficha),
      ...bloqueAtaque(ficha, 'en el partido'),
      ...bloqueDefensa(ficha),
      ...bloquePorteria(ficha),
      ...bloqueDisciplina(ficha),
    ].join('\n');
  },

  /**
   * Ficha completa de un jugador: grupos por categoría en lenguaje simple,
   * sin promedios técnicos. Los grupos de defensa y portería se omiten en
   * cero para que la ficha siga compacta en el teléfono; disciplina siempre
   * se muestra. `minutos`/`partidosConReloj` son ausentes en el bloque
   * Total, que agrega filas ya traídas sin recalcular minutos por equipo.
   */
  lineaJugador: (datos: {
    nombre: string;
    dorsal: number | null;
    equipoNombre: string;
    temporada: number;
    /** Reemplaza "Temporada N" en el encabezado: "Liga del Atlántico · 2026". */
    ambito?: string;
    partidosJugados: number;
    minutos?: number;
    partidosConReloj?: number;
    goles: number;
    asistencias: number;
    tirosAlArco: number;
    tirosAfuera: number;
    regates: number;
    faltasRecibidas: number;
    pases: number;
    recuperaciones: number;
    rechazos: number;
    bloqueos?: number;
    salidasCentro?: number;
    atajadas: number;
    penalesAtajados: number;
    amarillas: number;
    rojas: number;
    autogoles: number;
    faltasCometidas: number;
    esArquero: boolean;
  }): string => {
    const dorsal = datos.dorsal !== null ? ` #${datos.dorsal}` : '';

    return [
      `📊 ${datos.nombre}${dorsal} — ${datos.equipoNombre} · ${datos.ambito ?? `Temporada ${datos.temporada}`}`,
      '',
      ...bloqueParticipacion(datos),
      ...bloqueAtaque(datos, 'en total'),
      ...bloqueDefensa(datos),
      ...bloquePorteria(datos),
      ...bloqueDisciplina(datos),
    ].join('\n');
  },

  /**
   * Un bloque "Total" por persona: misma ficha que `lineaJugador` pero sin
   * minutos (agrega filas ya traídas) y con encabezado propio.
   */
  totalPersona: (datos: {
    nombre: string;
    temporada: number;
    equipos: number;
    partidosJugados: number;
    goles: number;
    asistencias: number;
    tirosAlArco: number;
    tirosAfuera: number;
    regates: number;
    faltasRecibidas: number;
    pases: number;
    recuperaciones: number;
    rechazos: number;
    bloqueos?: number;
    salidasCentro?: number;
    atajadas: number;
    penalesAtajados: number;
    amarillas: number;
    rojas: number;
    autogoles: number;
    faltasCometidas: number;
    esArquero: boolean;
  }): string => {
    return [
      `🧮 Total en la academia — ${datos.nombre} · temporada ${datos.temporada} (${datos.equipos} equipos)`,
      '',
      ...bloqueParticipacion(datos),
      ...bloqueAtaque(datos, 'en total'),
      ...bloqueDefensa(datos),
      ...bloquePorteria(datos),
      ...bloqueDisciplina(datos),
    ].join('\n');
  },

  /** Sin partidos cerrados en el año que se ve; `otra`: un año que sí tiene, para la pista. */
  sinPartidosCerrados: (equipoNombre: string, temporada: number, otra?: number) =>
    [
      `📋 ${equipoNombre} — temporada ${temporada}\nSin partidos cerrados todavía.`,
      otra === undefined ? '' : `Toca 🗓️ Otra temporada para ver la ${otra}.`,
    ]
      .filter(Boolean)
      .join('\n\n'),

  /** Menú de `/stats`, ya con el equipo elegido; `anterior`: se está viendo un año pasado. */
  menu: (equipoNombre: string, temporada: number, anterior = false) =>
    [
      `📊 Estadísticas — ${equipoNombre} · Temporada ${temporada}`,
      anterior ? `🗓️ Estás viendo una temporada anterior.` : '',
      '¿Qué quieres ver?',
    ]
      .filter(Boolean)
      .join('\n\n'),

  botonOtraTemporada: '🗓️ Otra temporada',

  eligeTemporada: (equipoNombre: string) => `🗓️ ${equipoNombre}\n\n¿Qué temporada quieres ver?`,

  eligeAmbito: (opcion: string) => `${opcion}\n\n¿De qué partidos?`,
  eligeCompetencia: () => '🏆 ¿Qué campeonato?',
  eligePartido: () => '⚽ ¿Qué partido?',
  eligeJugada: (ambito: string) => `🎯 Por jugada — ${ambito}\n\n¿Qué jugada quieres ver?`,
  noReconocido: () => 'No reconocí eso. Toca uno de los botones 👇',

  /** "Temporada 2026", "Liga del Atlántico · 2026", "vs Tigres · 14/09/2026". */
  etiquetaAmbito: (
    ambito:
      | { tipo: 'temporada'; temporada: number }
      | { tipo: 'campeonato'; nombre: string; temporada: number }
      | { tipo: 'partido'; rival: string; fecha: string },
  ): string => {
    switch (ambito.tipo) {
      case 'temporada':
        return `Temporada ${ambito.temporada}`;
      case 'campeonato':
        return `${ambito.nombre} · ${ambito.temporada}`;
      case 'partido':
        return `vs ${ambito.rival} · ${fechaLarga(ambito.fecha)}`;
    }
  },

  /** Rótulo del botón de un partido para elegirlo: "14/09 Tigres 2-1". */
  botonPartido: (fecha: string, rival: string, marcador: string): string => {
    const [, mes, dia] = fecha.split('-');

    return `${dia}/${mes} ${rival} ${marcador}`;
  },

  /** "🆚 Rivales": un renglón por rival, de más a menos partidos. */
  listaRivales: (datos: {
    equipoNombre: string;
    ambito: string;
    rivales: {
      nombre: string;
      partidos: number;
      ganados: number;
      empatados: number;
      perdidos: number;
      golesFavor: number;
      golesContra: number;
    }[];
  }): string =>
    [
      `🆚 Rivales — ${datos.equipoNombre} · ${datos.ambito}`,
      '',
      ...datos.rivales.map(
        (r) =>
          `${r.nombre} · ${plural(r.partidos, 'partido', 'partidos')} · 🟢${r.ganados} 🟡${r.empatados} 🔴${r.perdidos} · ${r.golesFavor}-${r.golesContra}`,
      ),
      '',
      'Toca un rival para ver sus partidos 👇',
    ].join('\n'),

  /** Los partidos contra un rival, del más reciente al más viejo. */
  partidosContraRival: (datos: {
    equipoNombre: string;
    rival: string;
    partidos: { fecha: string; propio: number; rival: number; competencia: string | null }[];
  }): string =>
    [
      `🆚 ${datos.equipoNombre} vs ${datos.rival}`,
      '',
      ...datos.partidos.map((p) => {
        const icono = p.propio > p.rival ? '🟢' : p.propio === p.rival ? '🟡' : '🔴';
        const competencia = p.competencia ? ` · ${p.competencia}` : '';

        return `${icono} ${fechaLarga(p.fecha)} · ${p.propio}-${p.rival}${competencia}`;
      }),
    ].join('\n'),

  /**
   * "⏱️ Minutos": ranking con el % de los minutos posibles. Los partidos sin
   * reloj (post partido) no tienen minutos: se avisa cuántos quedaron afuera.
   */
  rankingMinutos: (datos: {
    equipoNombre: string;
    ambito: string;
    posibles: number;
    conReloj: number;
    sinReloj: number;
    filas: { nombre: string; dorsal: number | null; minutos: number; porcentaje: number }[];
  }): string => {
    const lineas = [`⏱️ Minutos — ${datos.equipoNombre} · ${datos.ambito}`, ''];

    if (datos.conReloj === 0) {
      lineas.push('Ningún partido de este periodo tuvo reloj: no hay minutos registrados.');
    } else {
      lineas.push(
        `${plural(datos.conReloj, 'partido', 'partidos')} con reloj · ${datos.posibles} min posibles`,
        '',
        ...datos.filas.map(
          (f, i) =>
            `${marcaDePuesto(i + 1)} ${nombreConDorsal(f)} · ${f.minutos} min · ${f.porcentaje}%`,
        ),
      );
    }

    if (datos.sinReloj > 0) {
      lineas.push(
        '',
        `ℹ️ ${plural(datos.sinReloj, 'partido cargado', 'partidos cargados')} post partido, sin reloj: no suman minutos.`,
      );
    }

    return lineas.join('\n');
  },

  /** "📅 Entrenamientos": asistencia de la temporada por jugador. */
  asistenciaEntrenamientos: (datos: {
    equipoNombre: string;
    temporada: number;
    sesiones: number;
    filas: { nombre: string; dorsal: number | null; presentes: number }[];
  }): string => {
    const lineas = [`📅 Entrenamientos — ${datos.equipoNombre} · Temporada ${datos.temporada}`, ''];

    if (datos.sesiones === 0) {
      lineas.push('Todavía no hay entrenamientos registrados esta temporada.');

      return lineas.join('\n');
    }

    const porcentaje = (presentes: number) => Math.round((presentes / datos.sesiones) * 100);
    const promedio =
      datos.filas.length > 0
        ? Math.round(
            datos.filas.reduce((suma, f) => suma + porcentaje(f.presentes), 0) / datos.filas.length,
          )
        : 0;

    lineas.push(
      `${plural(datos.sesiones, 'sesión', 'sesiones')} · asistencia promedio ${promedio}%`,
      '',
      ...datos.filas.map(
        (f, i) =>
          `${marcaDePuesto(i + 1)} ${nombreConDorsal(f)} · ${f.presentes}/${datos.sesiones} · ${porcentaje(f.presentes)}%`,
      ),
    );

    return lineas.join('\n');
  },

  /** Ranking de una jugada: podio con medallas, el resto numerado. */
  rankingJugada: (datos: {
    rotulo: string;
    equipoNombre: string;
    ambito: string;
    filas: { nombre: string; dorsal: number | null; valor: number }[];
  }): string => {
    const lineas = [`${datos.rotulo} — ${datos.equipoNombre} · ${datos.ambito}`, ''];

    if (datos.filas.length === 0) {
      lineas.push('Nadie tiene esta jugada cargada todavía.');
    }

    for (const [i, fila] of datos.filas.entries()) {
      lineas.push(`${marcaDePuesto(i + 1)} ${nombreConDorsal(fila)} · ${fila.valor}`);
    }

    return lineas.join('\n');
  },

  /**
   * "🎯 Por jugada" ajustado por minutos (o por tiros): el valor que ordena,
   * qué hizo y en cuánto, los que no llegan al mínimo aparte y cómo se
   * calcula, en una línea.
   */
  rankingAjustado: (datos: {
    rotulo: string;
    equipoNombre: string;
    ambito: string;
    ranking: RankingDeJugada;
  }): string => {
    const { ranking } = datos;
    const lineas = [
      `${datos.rotulo} — ${datos.equipoNombre} · ${datos.ambito}`,
      medidaDelRanking(ranking.medida),
      '',
    ];

    if (ranking.filas.length === 0 && ranking.pocaMuestra.length === 0) {
      lineas.push('Nadie tiene esta jugada cargada todavía.');
      return lineas.join('\n');
    }

    for (const [i, fila] of ranking.filas.entries()) {
      lineas.push(
        `${marcaDePuesto(i + 1)} ${nombreConDorsal(fila)} · ${valorDelRanking(ranking.medida, fila.valor)} (${detalleDelRanking(ranking.medida, fila)})`,
      );
    }

    if (ranking.pocaMuestra.length > 0) {
      lineas.push('', `⏳ ${tituloPocaMuestra(ranking)}`);

      for (const fila of ranking.pocaMuestra) {
        lineas.push(`• ${nombreConDorsal(fila)} · ${detalleDelRanking(ranking.medida, fila)}`);
      }
    }

    lineas.push('', `ℹ️ ${notaDelRanking(ranking)}`);

    return lineas.join('\n');
  },

  /**
   * Ficha del equipo: resultados y goles en lenguaje simple. Los bloques de
   * campeonatos, aportes, portería y disciplina los agrega el handler
   * después, en el mismo mensaje.
   */
  fichaEquipo: (datos: {
    equipoNombre: string;
    /** "Temporada 2026" o el campeonato: ver `etiquetaAmbito`. */
    ambito: string;
    partidosJugados: number;
    ganados: number;
    empatados: number;
    perdidos: number;
    golesFavor: number;
    golesContra: number;
  }): string[] => {
    const diferencia = datos.golesFavor - datos.golesContra;
    const promedio =
      datos.partidosJugados > 0 ? (datos.golesFavor / datos.partidosJugados).toFixed(1) : '—';

    return [
      `📋 ${datos.equipoNombre} — ${datos.ambito}`,
      '',
      '🏟️ RESULTADOS',
      `${plural(datos.partidosJugados, 'partido', 'partidos')} · 🟢 ${plural(datos.ganados, 'ganado', 'ganados')} · 🟡 ${plural(datos.empatados, 'empate', 'empates')} · 🔴 ${plural(datos.perdidos, 'perdido', 'perdidos')}`,
      '',
      '⚽ GOLES',
      `${plural(datos.golesFavor, 'gol', 'goles')} a favor · ${datos.golesContra} en contra · 📊 Diferencia: ${diferencia > 0 ? `+${diferencia}` : `${diferencia}`}`,
      `📈 Promedio: ${promedio} goles por partido`,
      '',
    ];
  },

  tituloCampeonatos: () => '🏆 POR CAMPEONATO',

  /**
   * Un bloque por competencia (o el grupo "Sin competencia"). El MVP es el
   * jugador con más puntos brutos sumados en ese campeonato; si nadie sumó
   * en positivo no hay a quién destacar y la línea se omite.
   */
  bloqueCampeonato: (datos: {
    nombre: string;
    partidosJugados: number;
    ganados: number;
    empatados: number;
    perdidos: number;
    golesFavor: number;
    goleador: { nombre: string; goles: number } | null;
    mvp: { nombre: string; puntos: number } | null;
  }): string[] => {
    const lineas = [
      `🏆 ${datos.nombre}`,
      `${plural(datos.partidosJugados, 'partido', 'partidos')} · 🟢 ${datos.ganados}G · 🟡 ${datos.empatados}E · 🔴 ${datos.perdidos}P`,
      `⚽ ${plural(datos.golesFavor, 'gol', 'goles')} a favor`,
    ];

    if (datos.goleador) {
      lineas.push(
        `🥇 Goleador: ${datos.goleador.nombre} (${plural(datos.goleador.goles, 'gol', 'goles')})`,
      );
    }

    if (datos.mvp) {
      lineas.push(`⭐ MVP: ${datos.mvp.nombre} (${puntosTexto(datos.mvp.puntos)} pts)`);
    }

    return [...lineas, ''];
  },

  /**
   * Suma del equipo en la temporada (bloques APORTES/PORTERÍA/DISCIPLINA de
   * `/tabla`): los tiros combinan arco + afuera, como en la ficha del
   * jugador.
   */
  aportesEquipo: (datos: {
    goles: number;
    asistencias: number;
    tirosAlArco: number;
    tirosAfuera: number;
    regates: number;
    recuperaciones: number;
    rechazos: number;
    bloqueos?: number;
  }): string[] => {
    const defensa = [
      `🔄 ${plural(datos.recuperaciones, 'recuperación', 'recuperaciones')}`,
      `🧹 ${plural(datos.rechazos, 'rechazo', 'rechazos')}`,
      ...(datos.bloqueos ? [`🧱 ${plural(datos.bloqueos, 'bloqueo', 'bloqueos')}`] : []),
    ].join(' · ');

    return [
      '👥 APORTES DEL EQUIPO',
      `⚽ ${plural(datos.goles, 'gol', 'goles')} · 🅰️ ${plural(datos.asistencias, 'asistencia', 'asistencias')}`,
      `🎯 ${plural(datos.tirosAlArco + datos.tirosAfuera, 'tiro', 'tiros')} · 🤹 ${plural(datos.regates, 'regate', 'regates')}`,
      defensa,
      '',
    ];
  },

  /** Solo si hubo intervenciones: en cero este grupo no informa nada. */
  porteriaEquipo: (datos: {
    atajadas: number;
    penalesAtajados: number;
    salidasCentro?: number;
  }): string[] => {
    const salidas = datos.salidasCentro ?? 0;

    if (datos.atajadas === 0 && datos.penalesAtajados === 0 && salidas === 0) return [];

    const partes = [
      `🧤 ${plural(datos.atajadas, 'atajada', 'atajadas')}`,
      `🥅 ${plural(datos.penalesAtajados, 'penal atajado', 'penales atajados')}`,
      ...(salidas > 0 ? [`🧤 ${plural(salidas, 'salida', 'salidas')}`] : []),
    ];

    return ['🧤 PORTERÍA', partes.join(' · '), ''];
  },

  /**
   * "👥 Jugadores" de `/stats`: destacados del ámbito, goles
   * recibidos por los arqueros y el listado de todo el equipo con su
   * promedio (0–10, el de la nota por partido) y un mini resumen.
   */
  rendimientoEquipo: (datos: {
    equipoNombre: string;
    /** "Temporada 2026", el campeonato o el partido: ver `etiquetaAmbito`. */
    ambito: string;
    golesContra: number;
    destacados: Destacados;
    filas: FilaRendimiento[];
  }): string => {
    const { goleador, mejorPromedio, peorPromedio, masAmonestado, arqueros } = datos.destacados;
    const lineas = [
      `📈 Rendimiento — ${datos.equipoNombre} · ${datos.ambito}`,
      '',
      '⭐ DESTACADOS',
      goleador
        ? `🥇 Goleador: ${nombreConDorsal(goleador)} (${plural(goleador.goles, 'gol', 'goles')})`
        : '🥇 Goleador: nadie anotó todavía',
    ];

    if (mejorPromedio) {
      lineas.push(
        `📈 Mejor promedio: ${nombreConDorsal(mejorPromedio)} — ${promedioDe(mejorPromedio)}`,
      );
    }

    if (peorPromedio) {
      lineas.push(
        `📉 Promedio más bajo: ${nombreConDorsal(peorPromedio)} — ${promedioDe(peorPromedio)}`,
      );
    }

    lineas.push(
      masAmonestado
        ? `🟨 Más amonestado: ${nombreConDorsal(masAmonestado)} (${tarjetas(masAmonestado)})`
        : '🟨 Más amonestado: nadie vio tarjeta 👏',
      '',
      `🧤 PORTERÍA — ${plural(datos.golesContra, 'gol recibido', 'goles recibidos')}`,
    );

    if (arqueros.length === 0) {
      lineas.push(
        'Sin arquero registrado en los partidos (asígnale la posición con /editarjugador).',
      );
    }

    for (const arquero of arqueros) {
      const recibidos = arquero.golesRecibidos ?? 0;
      const porPartido =
        arquero.partidosAtajados > 0 ? (recibidos / arquero.partidosAtajados).toFixed(1) : '—';

      lineas.push(
        `${nombreConDorsal(arquero)}: ${plural(recibidos, 'gol', 'goles')} en ${plural(arquero.partidosAtajados, 'partido', 'partidos')} (${porPartido} por partido)`,
      );
    }

    lineas.push('', '👥 JUGADORES');

    // Posición, dorsal, nombre y promedio en la primera línea; el mini
    // resumen debajo, colgado con `└` para que se lea como parte del mismo
    // jugador (unos espacios no alinean: Telegram usa fuente proporcional). Las filas ya vienen de mayor a menor
    // promedio: el podio lleva medalla y el resto su número. Quien todavía
    // no tiene nota no tiene puesto en el ranking y va sin posición.
    let puesto = 0;

    for (const fila of datos.filas) {
      const promedio = fila.promedio !== null ? `⭐ ${fila.promedio.toFixed(1)}` : '⭐ —';
      const posicion = fila.promedio !== null ? `${marcaDePuesto(++puesto)} ` : '';

      lineas.push(`${posicion}${nombreConDorsal(fila)} · ${promedio}`, `   └ ${miniResumen(fila)}`);
    }

    return lineas.join('\n');
  },

  /** Siempre visible: un "0 amarillas · 0 rojas" también informa. */
  disciplinaEquipo: (datos: { amarillas: number; rojas: number; autogoles: number }): string[] => [
    '🟨 DISCIPLINA',
    `🟨 ${plural(datos.amarillas, 'amarilla', 'amarillas')} · 🟥 ${plural(datos.rojas, 'roja', 'rojas')} · 🙃 ${plural(datos.autogoles, 'autogol', 'autogoles')}`,
  ],
};

const MEDALLAS = ['🥇', '🥈', '🥉'];

/** `🥇`/`🥈`/`🥉` para el podio, `4.`, `5.`… para el resto. */
export function marcaDePuesto(puesto: number): string {
  return MEDALLAS[puesto - 1] ?? `${puesto}.`;
}

/** `#10 Jacob` / `Jacob`: el dorsal primero, en todo el mensaje de rendimiento. */
export function nombreConDorsal(fila: { nombre: string; dorsal: number | null }): string {
  return fila.dorsal !== null ? `#${fila.dorsal} ${fila.nombre}` : fila.nombre;
}

/** `7.4 en 6 partidos`. */
function promedioDe(fila: FilaRendimiento): string {
  return `${(fila.promedio ?? 0).toFixed(1)} en ${plural(fila.partidos, 'partido', 'partidos')}`;
}

/** `2 amarillas · 1 roja`, omitiendo la que esté en cero. */
function tarjetas(fila: { amarillas: number; rojas: number }): string {
  return [
    fila.amarillas > 0 ? plural(fila.amarillas, 'amarilla', 'amarillas') : undefined,
    fila.rojas > 0 ? plural(fila.rojas, 'roja', 'rojas') : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Lo importante del jugador en una línea: partidos y solo los números que
 * no están en cero, para que el listado de todo el equipo siga entrando en
 * la pantalla del teléfono.
 */
function miniResumen(fila: FilaRendimiento): string {
  if (fila.partidos === 0) return 'sin partidos todavía';

  const partes = [plural(fila.partidos, 'partido', 'partidos')];

  if (fila.goles > 0) partes.push(`⚽ ${fila.goles}`);
  if (fila.asistencias > 0) partes.push(`🅰️ ${fila.asistencias}`);
  if (fila.golesRecibidos !== null) {
    partes.push(plural(fila.golesRecibidos, 'gol recibido', 'goles recibidos'));
  }
  if (fila.atajadas > 0) partes.push(`🧤 ${fila.atajadas}`);
  if (fila.penalesAtajados > 0) {
    partes.push(`🥅 ${plural(fila.penalesAtajados, 'penal atajado', 'penales atajados')}`);
  }
  if (fila.recuperaciones > 0) partes.push(`🔄 ${fila.recuperaciones}`);
  if (fila.amarillas > 0) partes.push(`🟨 ${fila.amarillas}`);
  if (fila.rojas > 0) partes.push(`🟥 ${fila.rojas}`);

  return partes.join(' · ');
}

/** `12 pts` / `12.5 pts`: sin decimal colgando cuando la suma es exacta. */
function puntosTexto(puntos: number): string {
  return Number.isInteger(puntos) ? `${puntos}` : puntos.toFixed(1);
}

/** `2026-09-14` → `14/09/2026`: fecha larga del encabezado del detalle. */
function fechaLarga(fecha: string): string {
  const [anio, mes, dia] = fecha.split('-');

  return dia && mes && anio ? `${dia}/${mes}/${anio}` : fecha;
}

/**
 * `1 partido` / `3 partidos`: el singular solo cuando es exactamente 1
 * (el 0 va en plural, como en "0 goles").
 */
function plural(cantidad: number, singular: string, pluralPalabra: string): string {
  return cantidad === 1 ? `1 ${singular}` : `${cantidad} ${pluralPalabra}`;
}

function bloqueParticipacion(datos: CamposFicha): string[] {
  const lineas = ['🏟️ PARTICIPACIÓN', plural(datos.partidosJugados, 'partido', 'partidos')];

  // El bloque Total agrega filas ya traídas y no trae minutos: ahí no se
  // menciona el reloj en vez de afirmar algo ("sin registro") que no se
  // midió. `pases` y `faltasCometidas` se siguen guardando pero no se
  // muestran: la ficha enseña lo que se lee de un vistazo.
  if (datos.minutos !== undefined || datos.partidosConReloj !== undefined) {
    const conReloj = datos.partidosConReloj ?? 0;

    lineas.push(
      conReloj > 0
        ? `⏱️ ${datos.minutos ?? 0} min registrados en ${plural(conReloj, 'partido', 'partidos')}`
        : '⏱️ sin registro de minutos',
    );
  }

  return [...lineas, ''];
}

function bloqueAtaque(datos: CamposFicha, ambito: 'en total' | 'en el partido'): string[] {
  const aportes = datos.goles + datos.asistencias;

  return [
    '⚽ ATAQUE',
    `⚽ ${plural(datos.goles, 'gol', 'goles')} · 🅰️ ${plural(datos.asistencias, 'asistencia', 'asistencias')}`,
    `🔥 ${plural(aportes, 'aporte', 'aportes')} de gol ${ambito}`,
    ...lineaRitmo(datos, aportes),
    `🎯 ${plural(datos.tirosAlArco + datos.tirosAfuera, 'tiro', 'tiros')} · 🤹 ${plural(datos.regates, 'regate', 'regates')} · 🤕 ${plural(datos.faltasRecibidas, 'falta recibida', 'faltas recibidas')}`,
    '',
  ];
}

/**
 * Ritmo de aporte en palabras, sin decimales: cada cuántos partidos cae un
 * gol en el que participó directamente. Sin aportes no hay ritmo que contar.
 */
function lineaRitmo(datos: CamposFicha, aportes: number): string[] {
  if (aportes === 0 || datos.partidosJugados === 0) return [];

  const cada = datos.partidosJugados / aportes;

  if (cada >= 2) {
    return [`📈 Participó directamente en un gol cada ${Math.round(cada)} partidos`];
  }

  if (cada >= 1) return ['📈 Un aporte de gol por partido'];

  return ['📈 Más de un aporte de gol por partido'];
}

function bloqueDefensa(datos: CamposFicha): string[] {
  const bloqueos = datos.bloqueos ?? 0;

  if (datos.recuperaciones === 0 && datos.rechazos === 0 && bloqueos === 0) return [];

  const partes = [
    `🔄 ${plural(datos.recuperaciones, 'recuperación', 'recuperaciones')}`,
    `🧹 ${plural(datos.rechazos, 'rechazo', 'rechazos')}`,
    ...(bloqueos > 0 ? [`🧱 ${plural(bloqueos, 'bloqueo', 'bloqueos')}`] : []),
  ];

  return ['🛡️ DEFENSA', partes.join(' · '), ''];
}

/**
 * Solo si es arquero o tuvo intervenciones: en la ficha de un jugador de
 * campo sin atajadas este grupo confundiría más de lo que informa.
 */
function bloquePorteria(datos: CamposFicha): string[] {
  const salidas = datos.salidasCentro ?? 0;

  if (!datos.esArquero && datos.atajadas === 0 && datos.penalesAtajados === 0 && salidas === 0) {
    return [];
  }

  const partes = [
    `🧤 ${plural(datos.atajadas, 'atajada', 'atajadas')}`,
    `🥅 ${plural(datos.penalesAtajados, 'penal atajado', 'penales atajados')}`,
    ...(salidas > 0 ? [`🧤 ${plural(salidas, 'salida', 'salidas')}`] : []),
  ];

  return ['🧤 PORTERÍA', partes.join(' · '), ''];
}

/** Disciplina siempre visible: un "0 amarillas · 0 rojas" también informa. */
function bloqueDisciplina(datos: CamposFicha): string[] {
  return [
    '🟨 DISCIPLINA',
    `🟨 ${plural(datos.amarillas, 'amarilla', 'amarillas')} · 🟥 ${plural(datos.rojas, 'roja', 'rojas')} · 🙃 ${plural(datos.autogoles, 'autogol', 'autogoles')}`,
  ];
}

/** Textos de `/alertas`: reglas fijas, sin IA. */
export const textosAlertas = {
  eligeEquipo: '🔔 ¿De qué equipo quieres ver las alertas?',
  sinPermiso:
    '🔒 Las alertas son para el staff del equipo (rol Editor o Admin). Pídele al admin del equipo que te lo dé.',
  reporte: (equipoNombre: string, temporada: number, alertas: readonly Alerta[]): string => {
    if (alertas.length === 0) {
      return [
        `✅ Sin alertas en ${equipoNombre} (temporada ${temporada}).`,
        'Los minutos están repartidos, los goles en contra no se concentran en un tramo y el registro está completo.',
      ].join('\n');
    }

    const grupos: [string, string[]][] = [
      ['⏱️ MINUTOS', []],
      ['⚽ GOLES EN CONTRA', []],
      ['📉 RESULTADOS', []],
      ['📝 REGISTRO', []],
    ];
    const [minutos, goles, resultados, registro] = grupos.map(([, lineas]) => lineas);

    for (const alerta of alertas) {
      switch (alerta.tipo) {
        case 'sin_minutos':
          minutos.push(
            `• Sin jugar en ${plural(alerta.partidosDelEquipo, 'partido', 'partidos')}: ${alerta.jugadores.map(nombreConDorsal).join(', ')}`,
          );
          break;
        case 'pocos_minutos':
          minutos.push(
            `• Menos de la mitad del promedio (${alerta.promedio}'): ${alerta.jugadores.map((j) => `${nombreConDorsal(j)} (${j.minutos}')`).join(', ')}`,
          );
          break;
        case 'goles_en_tramo':
          goles.push(
            `• ${alerta.enContra} de ${alerta.total} llegaron entre el ${alerta.desde + 1}' y el ${alerta.hasta}'.`,
          );
          break;
        case 'goles_tras_anotar':
          goles.push(
            `• ${plural(alerta.cantidad, 'gol', 'goles')} en contra a 3' o menos de un gol nuestro.`,
          );
          break;
        case 'racha_sin_ganar':
          resultados.push(`• ${alerta.partidos} partidos seguidos sin ganar.`);
          break;
        case 'registro_incompleto':
          registro.push(
            `• No se están anotando bien: ${alerta.jugadas.join(', ')}. Sus números no son confiables.`,
          );
          break;
      }
    }

    return [
      `🔔 Alertas de ${equipoNombre} (temporada ${temporada})`,
      ...grupos
        .filter(([, lineas]) => lineas.length > 0)
        .flatMap(([titulo, lineas]) => ['', titulo, ...lineas]),
    ].join('\n');
  },
};

/** Debajo del título del ranking ajustado. */
export function medidaDelRanking(medida: RankingDeJugada['medida']): string {
  switch (medida) {
    case 'cada60':
      return 'Cada 60 minutos, ajustado por minutos jugados';
    case 'porcentaje':
      return 'Sobre sus tiros, ajustado por cantidad de tiros';
    case 'porPartido':
      return 'Por partido, ajustado por partidos jugados (no hay partidos con reloj)';
  }
}

export function valorDelRanking(medida: RankingDeJugada['medida'], valor: number): string {
  return medida === 'porcentaje' ? `${Math.round(valor)}%` : valor.toFixed(1);
}

/** "9 en 320'", "11 de 14 tiros", "9 en 8 PJ". */
export function detalleDelRanking(
  medida: RankingDeJugada['medida'],
  fila: { conteo: number; muestra: number },
): string {
  switch (medida) {
    case 'cada60':
      return `${fila.conteo} en ${fila.muestra}'`;
    case 'porcentaje':
      return `${fila.conteo} de ${fila.muestra} ${fila.muestra === 1 ? 'tiro' : 'tiros'}`;
    case 'porPartido':
      return `${fila.conteo} en ${fila.muestra} PJ`;
  }
}

export function tituloPocaMuestra(ranking: RankingDeJugada): string {
  switch (ranking.medida) {
    case 'cada60':
      return `CON POCOS MINUTOS (menos de ${ranking.minimo}'): todavía no entran`;
    case 'porcentaje':
      return `CON POCOS TIROS (menos de ${ranking.minimo}): todavía no entran`;
    case 'porPartido':
      return `CON POCOS PARTIDOS (menos de ${ranking.minimo}): todavía no entran`;
  }
}

export function notaDelRanking(ranking: RankingDeJugada): string {
  const promedio = valorDelRanking(ranking.medida, ranking.promedioEquipo);

  switch (ranking.medida) {
    case 'cada60':
      return `Solo cuentan los partidos con reloj. A cada uno se le suman ${ranking.peso}' con el promedio del equipo (${promedio} cada 60'), así una racha corta no queda arriba.`;
    case 'porcentaje':
      return `A cada uno se le suman ${ranking.peso} tiros con el promedio del equipo (${promedio}), así 1 de 1 no queda arriba.`;
    case 'porPartido':
      return `A cada uno se le suman ${ranking.peso} partidos con el promedio del equipo (${promedio} por partido), así un partido suelto no queda arriba.`;
  }
}

/** El "🧠 Análisis" de la ficha (redactado por la IA desde los datos de Yako). */
export const textosAnalisis = {
  boton: '🧠 Análisis',
  sinPermiso:
    '🔒 El análisis es para la familia del jugador y el staff del equipo (rol Editor o Admin).',
  cuota: (limite: number) =>
    `⏳ Ya se usaron las ${limite} consultas a la IA de hoy. Mañana puedes pedir el análisis de nuevo.`,
  error: () => '😕 No pude armar el análisis ahora. Prueba de nuevo en un rato.',
  /** El mensaje de Telegram; el PDF trae lo mismo, más la tabla cada 60'. */
  mensaje: (datos: { nombre: string; ambito: string; analisis: AnalisisJugador }): string =>
    [
      `🧠 Análisis de ${datos.nombre} — ${datos.ambito}`,
      '',
      datos.analisis.resumen,
      '',
      '💪 LO QUE HIZO BIEN',
      ...datos.analisis.fortalezas.map(
        (f) => `• ${f.cifra} ${f.unidad.toLocaleLowerCase('es')}: ${f.texto}`,
      ),
      '',
      '🌱 PARA SEGUIR CRECIENDO',
      datos.analisis.mejorar,
      '',
      `🎯 META: ${datos.analisis.meta}`,
      '',
      '🤖 Generado con IA desde los datos de Yako.',
    ].join('\n'),
  /** Bajo la tabla cada 60', o en su lugar si no hay minutos suficientes. */
  notaCadaSesenta: (nombre: string, conTabla: boolean, minimo: number) =>
    conTabla
      ? `Las cifras cada 60 minutos solo se muestran con ${minimo} minutos jugados o más. Se compara a ${nombre} consigo mismo, nunca con sus compañeros.`
      : `Todavía no hay minutos con reloj suficientes para comparar cada 60 minutos (hacen falta ${minimo} en cada parte). Se compara a ${nombre} consigo mismo, nunca con sus compañeros.`,
};
