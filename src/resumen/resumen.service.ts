import { Injectable } from '@nestjs/common';
import { esGol } from '../eventos/evento.tipos';
import { EventosService, type EventoCargado } from '../eventos/eventos.service';
import {
  calcularNotas,
  describirMvp,
  esDestacable,
  type Bono,
  type JugadorParticipante,
  type NotaJugador,
} from '../eventos/puntaje';
import { JugadoresService, type Jugador } from '../jugadores/jugadores.service';
import { golesRecibidosPorArquero, type CambioJugado } from '../partidos/alineacion';
import { AlineacionService } from '../partidos/alineacion.service';
import { describirFecha } from '../partidos/fechas';
import { marcadorDe, type Partido } from '../partidos/partido.mapper';
import { TiemposService } from '../partidos/tiempos.service';
import { textos } from '../textos/resumen';

export interface DatosResumen {
  partido: Partido;
  equipoNombre: string;
  eventos: EventoCargado[];
  /** Titulares + cambios: para que aparezcan con nota aunque no hayan tenido ningún evento. */
  participantes?: JugadorParticipante[];
  /** Bonos de cierre (valla invicta, goles recibidos): ver `ResumenService.bonosDesde`. */
  bonos?: Bono[];
}

/** Un arquero o defensa necesita al menos este porcentaje de los minutos jugados para el bono de cierre. */
const PORCENTAJE_MINIMO_BONO = 0.6;
const PUNTOS_VALLA_INVICTA = 3;
/** Se resta 1 por cada 2 goles recibidos (redondeando hacia abajo: 1 gol no cuesta nada). */
const GOLES_POR_PUNTO_PENALIZADO = 2;

/** Notas del partido, goles en contra de cada arquero que jugó y minutos jugados. */
export interface RendimientoPartido {
  partidoId: string;
  notas: NotaJugador[];
  golesRecibidos: Map<string, number>;
  /**
   * Minutos jugados por jugador; vacío sin reloj (post partido, o sin
   * titular registrada): ahí no hay forma honesta de saberlos.
   */
  minutos: Map<string, number>;
  /** Duración del partido en minutos; 0 sin reloj. */
  minutoFinal: number;
  /**
   * Goles con su minuto, titular y cambios: lo que necesita
   * `estadisticas/analitica` para saber en qué minutos pasan las cosas y
   * quién estaba en cancha. Opcional para no obligar a los datos armados a
   * mano de los tests.
   */
  cronologia?: CronologiaPartido;
}

/** Un gol del partido, visto desde el equipo: a favor o en contra. */
export interface GolCronologico {
  minuto: number | null;
  tiempo: number | null;
  aFavor: boolean;
}

export interface CronologiaPartido {
  goles: GolCronologico[];
  titulares: string[];
  cambios: CambioJugado[];
}

@Injectable()
export class ResumenService {
  constructor(
    private readonly eventos: EventosService,
    private readonly alineacion: AlineacionService,
    private readonly tiempos: TiemposService,
    private readonly jugadores: JugadoresService,
  ) {}

  async generar(partido: Partido, equipoNombre: string): Promise<string> {
    const { cargados, participantes, bonos } = await this.base(partido);

    return componerResumen({ partido, equipoNombre, eventos: cargados, participantes, bonos });
  }

  /**
   * Lo que usa el PDF del partido: los eventos (con su minuto), las notas
   * del resumen y la duración. Mismo `base()` que `generar`, así el PDF y el
   * mensaje no pueden contar cosas distintas.
   */
  async datosDelPartido(partido: Partido): Promise<{
    eventos: EventoCargado[];
    notas: NotaJugador[];
    minutoFinal: number;
    minutos: Map<string, number>;
  }> {
    const { cargados, participantes, bonos, minutoFinal, minutos } = await this.base(partido);

    return {
      eventos: cargados,
      notas: calcularNotas(cargados, participantes, bonos),
      minutoFinal,
      minutos,
    };
  }

  /**
   * Notas del partido con el mismo cálculo del resumen (eventos, nota base
   * por participar y bonos de cierre): las usa el MVP por campeonato de
   * `/tabla`, que suma los puntos brutos partido por partido.
   */
  async notasDe(partido: Partido): Promise<NotaJugador[]> {
    const { cargados, participantes, bonos } = await this.base(partido);

    return calcularNotas(cargados, participantes, bonos);
  }

  /**
   * Lo de `notasDe` más los goles que recibió cada arquero (ver
   * `golesRecibidosPorArquero`): lo usa el rendimiento de la temporada de
   * `/tabla`. Recibe la plantilla ya cargada (con inactivos) para no
   * pedirla de nuevo en cada uno de los partidos de la temporada.
   */
  async rendimientoDe(
    partido: Partido,
    plantilla?: readonly Jugador[],
  ): Promise<RendimientoPartido> {
    const { cargados, participantes, bonos, titulares, cambios, minutos, minutoFinal } =
      await this.base(partido, plantilla);
    const notas = calcularNotas(cargados, participantes, bonos);

    return {
      partidoId: partido.id,
      notas,
      minutos,
      minutoFinal: minutos.size > 0 ? minutoFinal : 0,
      cronologia: { goles: golesCronologicos(cargados), titulares, cambios },
      golesRecibidos: golesRecibidosPorArquero(
        arquerosDelPartido(participantes, notas, titulares),
        titulares,
        cambios,
        minutosGolesEnContra(cargados),
        marcadorDe(partido).rival,
      ),
    };
  }

  private async base(
    partido: Partido,
    plantillaYaCargada?: readonly Jugador[],
  ): Promise<{
    cargados: EventoCargado[];
    participantes: JugadorParticipante[];
    bonos: Bono[];
    titulares: string[];
    cambios: CambioJugado[];
    minutos: Map<string, number>;
    minutoFinal: number;
  }> {
    // La plantilla y el minuto final se piden una sola vez acá, en paralelo
    // con los eventos -- son independientes entre sí, y el minuto final hace
    // falta antes de poder pedir minutos jugados.
    const [cargados, plantilla, contexto] = await Promise.all([
      this.eventos.delPartido(partido.id),
      plantillaYaCargada ?? this.jugadores.listar(partido.equipoId, true),
      this.tiempos.contextoDeCarga(partido),
    ]);

    const minutoFinal = contexto.minuto.minuto;
    // Una sola consulta de titulares/cambios para todo lo que sale de ahí
    // (participantes, minutos jugados y quién estaba en cancha en cada
    // minuto): antes eran SELECT repetidos de cada una.
    const {
      participantes: ids,
      minutos,
      titulares,
      cambios,
    } = await this.alineacion.datosDeParticipacion(partido.id, minutoFinal);

    const porId = new Map(plantilla.map((j) => [j.id, j]));

    return {
      cargados,
      participantes: this.participantesDesde(ids, porId),
      bonos: this.bonosDesde(partido, minutoFinal, minutos, porId),
      titulares,
      cambios,
      minutos,
      minutoFinal,
    };
  }

  /**
   * Ids de participantes → nombre/dorsal/posición, lo que `calcularNotas`
   * necesita para mostrar a todos, no solo a quien tuvo algún evento.
   */
  private participantesDesde(
    ids: readonly string[],
    porId: ReadonlyMap<string, Jugador>,
  ): JugadorParticipante[] {
    // Un id sin ficha en la plantilla es un dato inconsistente (la FK lo
    // impide en la práctica); se descarta en vez de listar "Sin nombre".
    return ids
      .map((id) => porId.get(id))
      .filter((j): j is NonNullable<typeof j> => j !== undefined)
      .map((j) => ({ jugadorId: j.id, nombre: j.nombre, dorsal: j.dorsal, posicion: j.posicion }));
  }

  /**
   * Bono de cierre para arqueros/defensas que jugaron al menos el 60% de
   * los minutos: +3 por valla invicta, -1 cada 2 goles recibidos. Sin
   * minutos jugados (partido que no arrancó de verdad, o sin titulares
   * registrados) no hay a quién dárselo -- un umbral de 0 haría "elegible"
   * a cualquiera.
   */
  private bonosDesde(
    partido: Partido,
    minutoFinal: number,
    minutos: ReadonlyMap<string, number>,
    porId: ReadonlyMap<string, Jugador>,
  ): Bono[] {
    if (minutoFinal <= 0 || minutos.size === 0) return [];

    const { rival } = marcadorDe(partido);
    const puntos =
      (rival === 0 ? PUNTOS_VALLA_INVICTA : 0) - Math.floor(rival / GOLES_POR_PUNTO_PENALIZADO);

    if (puntos === 0) return [];

    const umbral = minutoFinal * PORCENTAJE_MINIMO_BONO;

    return [...minutos.entries()]
      .filter(([, jugados]) => jugados >= umbral)
      .filter(([jugadorId]) => {
        const posicion = porId.get(jugadorId)?.posicion;

        return posicion === 'arquero' || posicion === 'defensa';
      })
      .map(([jugadorId]) => ({ jugadorId, puntos }));
  }
}

/**
 * Quiénes atajaron el partido, en orden de prioridad para
 * `golesRecibidosPorArquero`: titulares primero y, entre ellos, quien más
 * atajadas tuvo (si dos arqueros arrancan y uno juega de campo, el que
 * ataja es el del arco).
 *
 * Solo cuenta a quien jugó (titular o entró por cambio): un arquero
 * suplente que vio una amarilla desde el banco tiene nota, pero no recibió
 * goles. Sin alineación registrada no hay forma de saber quién jugó, y ahí
 * se toma a los arqueros con nota.
 */
function arquerosDelPartido(
  participantes: readonly JugadorParticipante[],
  notas: readonly NotaJugador[],
  titulares: readonly string[],
): string[] {
  const atajadas = new Map(notas.map((n) => [n.jugadorId, n.atajadas + n.penalesAtajados]));
  const candidatos =
    participantes.length > 0
      ? participantes.filter((p) => p.posicion === 'arquero').map((p) => p.jugadorId)
      : notas.filter((n) => n.posicion === 'arquero').map((n) => n.jugadorId);

  return candidatos.sort(
    (a, b) =>
      Number(titulares.includes(b)) - Number(titulares.includes(a)) ||
      (atajadas.get(b) ?? 0) - (atajadas.get(a) ?? 0),
  );
}

/**
 * Minuto de cada gol en contra (`null` sin reloj). Mismo criterio del
 * trigger del marcador: un gol suma para quien lo marcó y un autogol para
 * el rival de quien lo marcó.
 */
function minutosGolesEnContra(cargados: readonly EventoCargado[]): (number | null)[] {
  return cargados
    .filter(
      (e) =>
        (e.equipoOrigen === 'rival' && esGol(e.tipo)) ||
        (e.equipoOrigen === 'propio' && e.tipo === 'autogol'),
    )
    .map((e) => e.minutoCalculado);
}

/** Mismo criterio que `minutosGolesEnContra`, con los dos lados y el tiempo. */
function golesCronologicos(cargados: readonly EventoCargado[]): GolCronologico[] {
  return cargados.flatMap((e) => {
    const esDeGol = esGol(e.tipo) || e.tipo === 'autogol';

    if (!esDeGol) return [];

    const aFavor = e.tipo === 'autogol' ? e.equipoOrigen === 'rival' : e.equipoOrigen === 'propio';

    return [{ minuto: e.minutoCalculado, tiempo: e.tiempo, aFavor }];
  });
}

/**
 * El texto que se reenvía al grupo de papás.
 *
 * Se arma aparte del servicio para poder probarlo con eventos armados a mano,
 * sin base de datos: es puro formato y es donde se cuelan los errores.
 */
export function componerResumen({
  partido,
  equipoNombre,
  eventos,
  participantes = [],
  bonos = [],
}: DatosResumen): string {
  const marcador = marcadorDe(partido);
  const encabezado = `🏆 ${equipoNombre}  ${marcador.propio} - ${marcador.rival}  ${partido.rival}`;

  const contexto = [partido.competenciaNombre, describirFecha(partido.fecha)]
    .filter(Boolean)
    .join(' · ');

  const lineas = [encabezado, contexto].filter(Boolean);

  // El detalle evento por evento ya se vio en vivo (bitácora del panel); acá
  // solo hace falta saber si hubo algo propio cargado, para decidir entre
  // mostrar notas o el mensaje de "sin eventos".
  const hayEventosPropios = eventos.some((e) => e.equipoOrigen === 'propio');

  if (!hayEventosPropios && participantes.length === 0) {
    lineas.push(textos.sinEventos());
  } else {
    // calcularMvp no hace falta acá: es solo notas[0], y llamarlo aparte
    // recorrería y ordenaría el mismo acumulado dos veces.
    const notas = calcularNotas(eventos, participantes, bonos);
    const destacado = notas[0];

    if (esDestacable(destacado)) {
      lineas.push('', textos.mvp(describirMvp(destacado)));
    }

    if (notas.length > 0) {
      lineas.push('', textos.notas.encabezado());

      for (const nota of notas) {
        lineas.push(textos.notas.linea(nota.nombre, nota.dorsal, nota.nota));
      }
    }
  }

  if (partido.estado !== 'cerrado') {
    lineas.push('', textos.partidoAbierto());
  }

  return lineas.join('\n');
}
