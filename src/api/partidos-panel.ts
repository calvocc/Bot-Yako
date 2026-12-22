import { esGol } from '../eventos/evento.tipos';
import type { EventoCargado } from '../eventos/eventos.service';
import { esDestacable, tuvoJugadas, type NotaJugador } from '../eventos/puntaje';
import { tirosTotales } from '../estadisticas/analitica';
import { esGolAFavor, esGolEnContra, quien } from '../estadisticas/pdf';
import {
  estadisticasDestacadasMvp,
  jugadasDestacadas,
  SIGLA_POSICION,
  type EstadisticaCartaMvp,
  type JugadaDestacada,
} from '../resumen/carta-mvp';

/**
 * Partidos del equipo para el panel: la lista (próximo, pendientes y jugados)
 * y la ficha de un partido con los mismos números que el PDF del bot
 * (`documentoPartido`). Todo es lectura y sale de funciones puras, para que
 * la versión para padres se pueda recortar sin volver a consultar.
 */

export type EstadoPartidoPanel = 'pendiente' | 'en_progreso' | 'cerrado';
export type ResultadoPartido = 'G' | 'E' | 'P';

/** Lo que vive en el torneo cuando el partido sale de un calendario publicado. */
export interface TorneoDelPartido {
  id: string;
  nombre: string;
  /** "Grupo A · Fecha 2", "Semifinal (ida)". */
  etapa: string;
  /** `hh:mm`, o `null` si el organizador no puso hora. */
  hora: string | null;
  sede: string | null;
  cancha: string | null;
  /** El torneo todavía no le puso fecha (la del partido es provisional). */
  sinFecha: boolean;
}

export interface PartidoPanel {
  id: string;
  equipo: { id: string; nombre: string };
  /** `yyyy-mm-dd`. */
  fecha: string;
  rival: string;
  estado: EstadoPartidoPanel;
  competencia: { id: string; nombre: string } | null;
  /** El confirmado al cerrar, si existe; si no, el que suman los eventos. */
  marcadorPropio: number;
  marcadorRival: number;
  /** Solo en los cerrados. */
  resultado: ResultadoPartido | null;
  torneo: TorneoDelPartido | null;
}

export interface CompetenciaDeLista {
  /** `null` = amistosos (sin competencia). */
  id: string | null;
  nombre: string;
  partidos: number;
}

export interface BalancePartidos {
  ganados: number;
  empatados: number;
  perdidos: number;
  golesFavor: number;
  golesContra: number;
}

export interface ListaPartidos {
  proximo: PartidoPanel | null;
  pendientes: PartidoPanel[];
  jugados: PartidoPanel[];
  balance: BalancePartidos;
}

export function resultadoDe(propio: number, rival: number): ResultadoPartido {
  if (propio > rival) return 'G';
  if (propio < rival) return 'P';
  return 'E';
}

/** Una fila de la consulta, ya con el marcador que se muestra y el resultado. */
export function armarPartidoPanel(fila: {
  id: string;
  equipoId: string;
  equipoNombre: string;
  fecha: string;
  rival: string;
  estado: EstadoPartidoPanel;
  competenciaId: string | null;
  competenciaNombre: string | null;
  marcadorPropio: number;
  marcadorRival: number;
  marcadorPropioConfirmado: number | null;
  marcadorRivalConfirmado: number | null;
  torneo: TorneoDelPartido | null;
}): PartidoPanel {
  const propio = fila.marcadorPropioConfirmado ?? fila.marcadorPropio;
  const rival = fila.marcadorRivalConfirmado ?? fila.marcadorRival;

  return {
    id: fila.id,
    equipo: { id: fila.equipoId, nombre: fila.equipoNombre },
    fecha: fila.fecha,
    rival: fila.rival,
    estado: fila.estado,
    competencia:
      fila.competenciaId !== null
        ? { id: fila.competenciaId, nombre: fila.competenciaNombre ?? 'Competencia' }
        : null,
    marcadorPropio: propio,
    marcadorRival: rival,
    resultado: fila.estado === 'cerrado' ? resultadoDe(propio, rival) : null,
    torneo: fila.torneo,
  };
}

const horaDe = (p: PartidoPanel) => p.torneo?.hora ?? '99:99';

/**
 * Pendientes por fecha y hora (en juego primero), jugados del más reciente al
 * más viejo, el próximo (el primero en juego, o el primer pendiente con fecha
 * de hoy en adelante) y el balance de los jugados.
 */
export function clasificarPartidos(partidos: readonly PartidoPanel[], hoy: string): ListaPartidos {
  const pendientes = partidos
    .filter((p) => p.estado !== 'cerrado')
    .sort(
      (a, b) =>
        Number(b.estado === 'en_progreso') - Number(a.estado === 'en_progreso') ||
        Number(a.torneo?.sinFecha ?? false) - Number(b.torneo?.sinFecha ?? false) ||
        a.fecha.localeCompare(b.fecha) ||
        horaDe(a).localeCompare(horaDe(b)),
    );
  const jugados = partidos
    .filter((p) => p.estado === 'cerrado')
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || horaDe(b).localeCompare(horaDe(a)));
  const proximo =
    pendientes.find((p) => p.estado === 'en_progreso') ??
    pendientes.find((p) => !p.torneo?.sinFecha && p.fecha >= hoy) ??
    null;
  const balance: BalancePartidos = {
    ganados: 0,
    empatados: 0,
    perdidos: 0,
    golesFavor: 0,
    golesContra: 0,
  };

  for (const p of jugados) {
    balance.golesFavor += p.marcadorPropio;
    balance.golesContra += p.marcadorRival;
    if (p.resultado === 'G') balance.ganados++;
    else if (p.resultado === 'P') balance.perdidos++;
    else balance.empatados++;
  }

  return { proximo, pendientes, jugados, balance };
}

/** Las competencias de la lista, la que más partidos tiene primero; amistosos aparte. */
export function competenciasDeLista(partidos: readonly PartidoPanel[]): CompetenciaDeLista[] {
  const porId = new Map<string | null, CompetenciaDeLista>();

  for (const p of partidos) {
    const id = p.competencia?.id ?? null;
    const actual = porId.get(id) ?? {
      id,
      nombre: p.competencia?.nombre ?? 'Amistosos',
      partidos: 0,
    };
    actual.partidos += 1;
    porId.set(id, actual);
  }

  return [...porId.values()].sort(
    (a, b) =>
      Number(a.id === null) - Number(b.id === null) ||
      b.partidos - a.partidos ||
      a.nombre.localeCompare(b.nombre, 'es'),
  );
}

// ---------------------------------------------------------------- Ficha

export type TipoEventoFicha =
  | 'gol'
  | 'gol_rival'
  | 'autogol'
  | 'autogol_rival'
  | 'asistencia'
  | 'amarilla'
  | 'roja'
  | 'cambio'
  | 'penal_atajado';

export interface EventoFicha {
  minuto: number | null;
  tiempo: number | null;
  tipo: TipoEventoFicha;
  /** "#10 Tomás", el rival o "Autogol Tomás". */
  texto: string;
  /** Solo en un cambio: quien entra. */
  entra: string | null;
  /** El jugador del equipo que protagoniza el evento (`null` en los del rival). */
  jugadorId: string | null;
  entraId: string | null;
}

export interface GolFicha {
  minuto: number;
  tiempo: number | null;
  /** A favor del equipo (incluye autogoles del rival). */
  propio: boolean;
  texto: string;
  /** Quien lo hizo, si fue del equipo (en un autogol, quien lo hizo en contra). */
  jugadorId: string | null;
}

export interface FiguraFicha {
  jugadorId: string;
  nombre: string;
  dorsal: number | null;
  /** ARQ, DEF, MED, DEL o JUG. */
  posicion: string;
  nota: number;
  goles: number;
  asistencias: number;
  minutos: number | null;
  /** Las cuatro de la Carta MVP. */
  destacadas: EstadisticaCartaMvp[];
}

export interface FilaPlantel {
  puesto: number;
  jugadorId: string;
  nombre: string;
  dorsal: number | null;
  minutos: number | null;
  goles: number;
  asistencias: number;
  recuperaciones: number;
  atajadas: number;
  amarillas: number;
  rojas: number;
  nota: number;
}

export interface CifraFicha {
  rotulo: string;
  valor: number;
}

export interface FichaPartido {
  partido: PartidoPanel;
  /** Goles por tiempo; vacío si los eventos no cuadran con el marcador o es a un tiempo. */
  tiempos: { numero: number; propio: number; rival: number }[];
  cantidadTiempos: number;
  minutosPorTiempo: number;
  /** Duración real en minutos; 0 sin reloj. */
  duracion: number;
  convocados: number;
  goles: GolFicha[];
  figura: FiguraFicha | null;
  numeros: {
    tiros: { alArco: number; total: number } | null;
    atajadas: { atajadas: number; alArco: number } | null;
  };
  juego: CifraFicha[];
  defensa: CifraFicha[];
  tarjetas: EventoFicha[];
  eventos: EventoFicha[];
  plantel: FilaPlantel[];
}

function tipoEventoFicha(e: EventoCargado): TipoEventoFicha | null {
  if (e.tipo === 'autogol') return e.equipoOrigen === 'propio' ? 'autogol' : 'autogol_rival';
  if (esGol(e.tipo)) return e.equipoOrigen === 'propio' ? 'gol' : 'gol_rival';
  if (e.equipoOrigen !== 'propio') return null;

  switch (e.tipo) {
    case 'asistencia':
      return 'asistencia';
    case 'tarjeta_amarilla':
      return 'amarilla';
    case 'tarjeta_roja':
      return 'roja';
    case 'cambio':
      return 'cambio';
    case 'penal_atajado':
      return 'penal_atajado';
    default:
      return null;
  }
}

function entraDe(e: EventoCargado): string | null {
  if (!e.jugadorEntraNombre) return null;
  const nombre = e.jugadorEntraNombre.trim().split(/\s+/)[0] ?? e.jugadorEntraNombre;
  const capital =
    nombre.charAt(0).toLocaleUpperCase('es') + nombre.slice(1).toLocaleLowerCase('es');

  return `${e.jugadorEntraDorsal !== null ? `#${e.jugadorEntraDorsal} ` : ''}${capital}`;
}

const porMinuto = (a: { minuto: number | null }, b: { minuto: number | null }) =>
  (a.minuto ?? Number.MAX_SAFE_INTEGER) - (b.minuto ?? Number.MAX_SAFE_INTEGER);

/**
 * La ficha completa de un partido cerrado, con los mismos cálculos que
 * `documentoPartido` (el PDF que manda el bot): goles por tiempo solo si los
 * eventos cuadran con el marcador, figura con `esDestacable`, tiros y
 * atajadas del equipo, barras de juego y defensa, tarjetas y plantel por nota.
 */
export function armarFichaPartido(datos: {
  partido: PartidoPanel;
  cantidadTiempos: number;
  minutosPorTiempo: number;
  eventos: readonly EventoCargado[];
  notas: readonly NotaJugador[];
  minutoFinal: number;
  minutos: ReadonlyMap<string, number>;
}): FichaPartido {
  const { partido, eventos, notas } = datos;
  const aFavor = eventos.filter(esGolAFavor);
  const enContra = eventos.filter(esGolEnContra);
  const cuadra =
    aFavor.length === partido.marcadorPropio &&
    enContra.length === partido.marcadorRival &&
    [...aFavor, ...enContra].every((e) => e.tiempo !== null);
  const tiempos =
    cuadra && datos.cantidadTiempos > 1
      ? Array.from({ length: datos.cantidadTiempos }, (_, i) => ({
          numero: i + 1,
          propio: aFavor.filter((e) => e.tiempo === i + 1).length,
          rival: enContra.filter((e) => e.tiempo === i + 1).length,
        }))
      : [];
  const goles: GolFicha[] = [...aFavor, ...enContra]
    .filter((e) => e.minutoCalculado !== null)
    .map((e) => ({
      minuto: e.minutoCalculado ?? 0,
      tiempo: e.tiempo,
      propio: esGolAFavor(e),
      texto: quien(e, partido.rival),
      jugadorId: e.equipoOrigen === 'propio' ? e.jugadorId : null,
    }))
    .sort(porMinuto);
  const propios = eventos.filter((e) => e.equipoOrigen === 'propio');
  const cuenta = (tipo: string) => propios.filter((e) => e.tipo === tipo).length;
  const alArco = cuenta('tiro_al_arco');
  const tiros = tirosTotales({ tirosAlArco: alArco, tirosAfuera: cuenta('tiro_afuera') });
  const atajadas = cuenta('atajada') + cuenta('penal_atajado');
  const conReloj = datos.minutos.size > 0;
  const figura = notas[0];
  const eventosFicha: EventoFicha[] = eventos
    .flatMap((e): EventoFicha[] => {
      const tipo = tipoEventoFicha(e);
      if (!tipo) return [];

      return [
        {
          minuto: e.minutoCalculado,
          tiempo: e.tiempo,
          tipo,
          texto: quien(e, partido.rival),
          entra: tipo === 'cambio' ? entraDe(e) : null,
          jugadorId: e.equipoOrigen === 'propio' ? e.jugadorId : null,
          entraId: tipo === 'cambio' ? e.jugadorEntraId : null,
        },
      ];
    })
    .sort(porMinuto);

  return {
    partido,
    tiempos,
    cantidadTiempos: datos.cantidadTiempos,
    minutosPorTiempo: datos.minutosPorTiempo,
    duracion: conReloj ? datos.minutoFinal : 0,
    convocados: notas.length,
    goles,
    figura: esDestacable(figura)
      ? {
          jugadorId: figura.jugadorId,
          nombre: figura.nombre,
          dorsal: figura.dorsal,
          posicion: figura.posicion ? SIGLA_POSICION[figura.posicion] : 'JUG',
          nota: figura.nota,
          goles: figura.goles,
          asistencias: figura.asistencias,
          minutos: conReloj ? (datos.minutos.get(figura.jugadorId) ?? 0) : null,
          destacadas: estadisticasDestacadasMvp(figura),
        }
      : null,
    numeros: {
      tiros: tiros > 0 ? { alArco, total: tiros } : null,
      atajadas: atajadas > 0 ? { atajadas, alArco: atajadas + partido.marcadorRival } : null,
    },
    juego: [
      { rotulo: 'Regates', valor: cuenta('regate') },
      { rotulo: 'Pases', valor: cuenta('pase') },
      { rotulo: 'Faltas recibidas', valor: cuenta('falta_recibida') },
    ],
    defensa: [
      { rotulo: 'Recuperaciones', valor: cuenta('recuperacion') },
      { rotulo: 'Rechazos', valor: cuenta('rechazo') },
      { rotulo: 'Bloqueos', valor: cuenta('bloqueo') },
      { rotulo: 'Salidas', valor: cuenta('salida_centro') },
      { rotulo: 'Faltas cometidas', valor: cuenta('falta_cometida') },
    ],
    tarjetas: eventosFicha.filter((e) => e.tipo === 'amarilla' || e.tipo === 'roja'),
    eventos: eventosFicha,
    plantel: notas.map((n, i) => ({
      puesto: i + 1,
      jugadorId: n.jugadorId,
      nombre: n.nombre,
      dorsal: n.dorsal,
      minutos: conReloj ? (datos.minutos.get(n.jugadorId) ?? 0) : null,
      goles: n.goles,
      asistencias: n.asistencias,
      recuperaciones: n.recuperaciones,
      atajadas: n.atajadas + n.penalesAtajados,
      amarillas: n.amarillas,
      rojas: n.rojas,
      nota: n.nota,
    })),
  };
}

// ------------------------------------------------------- Ficha para padres

export interface LineaHijo {
  minutos: number | null;
  goles: number;
  asistencias: number;
  amarillas: number;
  rojas: number;
  nota: number | null;
  /** Fue la figura del partido. */
  figura: boolean;
}

export interface FichaPartidoFamilia {
  partido: PartidoPanel;
  tiempos: FichaPartido['tiempos'];
  duracion: number;
  /** Los goles del partido; los de otros niños, sin nombre ("Gol del equipo"). */
  goles: {
    minuto: number;
    tiempo: number | null;
    propio: boolean;
    delHijo: boolean;
    texto: string;
  }[];
  /** `null` si el niño no jugó ese partido. */
  hijo: LineaHijo | null;
}

/**
 * Ley 1581: a un padre se le muestra el partido del equipo y lo de su hijo,
 * nunca el nombre, los minutos ni los eventos de otros niños. Se arma desde
 * la ficha completa quitando todo lo que identifique a otro jugador.
 */
export function recortarFichaParaFamilia(
  ficha: FichaPartido,
  jugadorIds: ReadonlySet<string>,
): FichaPartidoFamilia {
  const fila = ficha.plantel.find((f) => jugadorIds.has(f.jugadorId));

  return {
    partido: ficha.partido,
    tiempos: ficha.tiempos,
    duracion: ficha.duracion,
    goles: ficha.goles.map((g) => {
      const delHijo = g.jugadorId !== null && jugadorIds.has(g.jugadorId);
      const texto = delHijo
        ? g.texto
        : g.propio
          ? 'Gol del equipo'
          : g.jugadorId !== null
            ? 'Autogol'
            : ficha.partido.rival;

      return { minuto: g.minuto, tiempo: g.tiempo, propio: g.propio, delHijo, texto };
    }),
    hijo: fila
      ? {
          minutos: fila.minutos,
          goles: fila.goles,
          asistencias: fila.asistencias,
          amarillas: fila.amarillas,
          rojas: fila.rojas,
          nota: fila.nota,
          figura: ficha.figura !== null && jugadorIds.has(ficha.figura.jugadorId),
        }
      : null,
  };
}

// ------------------------------------------------------- Vista del jugador

/** Lo que el niño hizo en un partido. */
export interface LineaJugador {
  /** `false`: no fue convocado o no entró. Entonces todo lo demás va vacío. */
  jugo: boolean;
  /** `null` si el partido se cargó sin reloj. */
  minutos: number | null;
  nota: number | null;
  goles: number;
  asistencias: number;
  amarillas: number;
  rojas: number;
  /** Fue la figura del partido. */
  figura: boolean;
  /** Todo lo que hizo, de lo más a lo menos destacado. */
  jugadas: JugadaDestacada[];
}

/** La línea de un jugador; con reloj, el que no entró ni hizo nada no jugó. */
export function lineaDeJugador(
  datos: { notas: readonly NotaJugador[]; minutos: ReadonlyMap<string, number> },
  jugadorIds: ReadonlySet<string>,
): LineaJugador {
  const nota = datos.notas.find((n) => jugadorIds.has(n.jugadorId));
  const conReloj = datos.minutos.size > 0;
  const minutos = nota ? (datos.minutos.get(nota.jugadorId) ?? 0) : 0;

  if (!nota || (conReloj && minutos === 0 && !tuvoJugadas(nota))) {
    return {
      jugo: false,
      minutos: null,
      nota: null,
      goles: 0,
      asistencias: 0,
      amarillas: 0,
      rojas: 0,
      figura: false,
      jugadas: [],
    };
  }

  return {
    jugo: true,
    minutos: conReloj ? minutos : null,
    nota: nota.nota,
    goles: nota.goles,
    asistencias: nota.asistencias,
    amarillas: nota.amarillas,
    rojas: nota.rojas,
    figura: datos.notas[0] === nota && esDestacable(nota),
    jugadas: jugadasDestacadas(nota),
  };
}

export interface FichaPartidoJugador {
  partido: PartidoPanel;
  yo: LineaJugador;
  goles: { minuto: number; tiempo: number | null; propio: boolean; mio: boolean; texto: string }[];
}

/**
 * La ficha del partido para el niño: lo suyo y los goles, sin decir quién hizo
 * los de sus compañeros. "Con pase tuyo" sale solo cuando no hay duda de a
 * qué gol corresponde: uno del equipo en el mismo minuto que su asistencia.
 */
export function recortarFichaParaJugador(
  ficha: FichaPartido,
  yo: LineaJugador,
  jugadorIds: ReadonlySet<string>,
): FichaPartidoJugador {
  const esMio = (g: GolFicha) => g.jugadorId !== null && jugadorIds.has(g.jugadorId);
  const mismoMomento = (
    a: { minuto: number | null; tiempo: number | null },
    b: { minuto: number | null; tiempo: number | null },
  ) => a.minuto === b.minuto && a.tiempo === b.tiempo;
  const conPaseMio = new Set(
    ficha.eventos
      .filter((e) => e.tipo === 'asistencia' && e.jugadorId && jugadorIds.has(e.jugadorId))
      .flatMap((e) => {
        const candidatos = ficha.goles.filter((g) => g.propio && !esMio(g) && mismoMomento(g, e));
        return candidatos.length === 1 ? candidatos : [];
      }),
  );

  return {
    partido: ficha.partido,
    yo,
    goles: ficha.goles.map((g) => {
      const mio = esMio(g);
      let texto = 'Gol del rival';
      if (g.propio) {
        if (mio) texto = 'Gol tuyo';
        else texto = conPaseMio.has(g) ? 'Gol del equipo, con pase tuyo' : 'Gol del equipo';
      } else if (mio) texto = 'Autogol';

      return { minuto: g.minuto, tiempo: g.tiempo, propio: g.propio, mio, texto };
    }),
  };
}
