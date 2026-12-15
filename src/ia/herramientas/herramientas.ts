import type { Jugador } from '../../jugadores/jugadores.service';
import { marcadorDe, type Partido } from '../../partidos/partido.mapper';
import type { RendimientoPartido } from '../../resumen/resumen.service';
import { competenciasDe, torneosDeJugador, type DatosAmbito } from '../../estadisticas/ambito';
import { alertasDe } from '../../estadisticas/alertas';
import {
  calidadDeTiro,
  calidadRegistro,
  cifrasPorSesenta,
  confianzaPorMuestra,
  golesPorTramo,
  JUGADAS_RANKING,
  masMenos,
  evolucionMarcador,
  rankingAjustado,
  rankingPorTotal,
  type JugadaContable,
} from '../../estadisticas/analitica';
import {
  minutosPosibles,
  rendimientoDelAmbito,
  resultadosDe,
  rivalesDe,
  totalDe,
  type FilaRendimiento,
} from '../../estadisticas/rendimiento';
import type { HerramientaIa } from '../proveedor-ia';
import type { Seudonimos } from '../seudonimos';

/**
 * Las herramientas que puede pedir la IA en `/pregunta`. Todas de solo
 * lectura y sobre los datos de la temporada ya cargados (`DatosAmbito`): la
 * IA no ve la base y no elige equipo ni temporada —eso lo fija el bot con
 * la sesión de quien pregunta—, así que no puede pedir datos de otro equipo
 * aunque quisiera.
 *
 * Puras a propósito: se prueban con datos armados a mano, sin red ni base.
 */

const AMBITO = {
  type: 'string',
  description:
    'Sobre qué partidos: "temporada", "ultimo_partido", o el nombre de un torneo (tal como aparece en la lista de torneos).',
};

const TEMPORADA = {
  type: 'number',
  description:
    'Año de la temporada (por ejemplo 2025). Omítelo para la temporada actual; solo años de la lista de temporadas con datos.',
};

/** Las propiedades con ámbito, más el año opcional de la temporada. */
const conTemporada = (propiedades: Record<string, unknown>) => ({
  ...propiedades,
  temporada: TEMPORADA,
});

export const DEFINICIONES: HerramientaIa[] = [
  {
    nombre: 'resumen_equipo',
    descripcion:
      'Resultados del equipo (PG/PE/PP, goles a favor y en contra) y totales de jugadas (tiros, atajadas, recuperaciones…), con qué jugadas no se registran bien.',
    parametros: {
      type: 'object',
      properties: conTemporada({ ambito: AMBITO }),
      required: ['ambito'],
    },
  },
  {
    nombre: 'ficha_jugador',
    descripcion:
      'Todo sobre un jugador: partidos y minutos, totales, cifras cada 60 minutos, precisión de tiro, nota media, +/- (goles con él en cancha y sin él) y desglose por torneo.',
    parametros: {
      type: 'object',
      properties: conTemporada({
        jugador: { type: 'string', description: 'Alias del jugador, por ejemplo "J19".' },
        ambito: AMBITO,
      }),
      required: ['jugador', 'ambito'],
    },
  },
  {
    nombre: 'partidos_jugador',
    descripcion:
      'Partido por partido qué hizo un jugador: fecha, rival, torneo, marcador, minutos, nota y sus jugadas (goles, asistencias, tiros…). Úsala para "en qué partidos marcó / asistió…", "contra quién…", "cómo le fue en cada partido".',
    parametros: {
      type: 'object',
      properties: conTemporada({
        jugador: { type: 'string', description: 'Alias del jugador, por ejemplo "J19".' },
        ambito: AMBITO,
      }),
      required: ['jugador', 'ambito'],
    },
  },
  {
    nombre: 'ranking_jugada',
    descripcion:
      'Ranking del plantel en una jugada. Las cantidades (goles, asistencias, tiros…) van ordenadas por el total en todos los partidos, con el ritmo cada 60 minutos como dato extra; precisión y definición, por % de sus tiros ajustado hacia el promedio del equipo (1 de 1 no queda primero). Úsala para cualquier "quién es el mejor / el más… / el goleador".',
    parametros: {
      type: 'object',
      properties: conTemporada({
        jugada: {
          type: 'string',
          enum: [...JUGADAS_RANKING],
          description:
            'precision = tiros al arco / tiros; definicion = goles / tiros ("el más certero", "el que mejor define").',
        },
        ambito: AMBITO,
        cantidad: { type: 'number', description: 'Cuántos puestos devolver (por defecto 5).' },
      }),
      required: ['jugada', 'ambito'],
    },
  },
  {
    nombre: 'goles_por_tramo',
    descripcion:
      'En qué minutos el equipo marca y recibe goles: por tramos de 10 minutos, por tiempo, y cuántos goles recibió justo después de anotar.',
    parametros: {
      type: 'object',
      properties: conTemporada({ ambito: AMBITO }),
      required: ['ambito'],
    },
  },
  {
    nombre: 'evolucion_marcador',
    descripcion:
      'Cómo fue cambiando el marcador de cada partido: quién marcó primero, si el equipo empezó ganando o perdiendo y cómo terminó, remontadas y ventajas que se escaparon, con la lista de esos partidos. Úsala para "cuántos partidos empezamos ganando y perdimos", "cuántas remontadas", "qué pasa cuando nos hacen el primer gol".',
    parametros: {
      type: 'object',
      properties: conTemporada({ ambito: AMBITO }),
      required: ['ambito'],
    },
  },
  {
    nombre: 'minutos_plantel',
    descripcion:
      'Reparto de minutos y partidos jugados de cada jugador: quién juega mucho, quién poco y quién no jugó.',
    parametros: {
      type: 'object',
      properties: conTemporada({ ambito: AMBITO }),
      required: ['ambito'],
    },
  },
  {
    nombre: 'lista_partidos',
    descripcion:
      'Los partidos jugados: fecha, rival, torneo y marcador, del más reciente al más viejo.',
    parametros: {
      type: 'object',
      properties: conTemporada({ ambito: AMBITO }),
      required: ['ambito'],
    },
  },
  {
    nombre: 'alertas_equipo',
    descripcion:
      'Alertas de la temporada por reglas fijas: chicos sin minutos o con muy pocos, goles en contra concentrados en un tramo o justo después de anotar, rachas sin ganar y jugadas que no se registran.',
    parametros: { type: 'object', properties: {} },
  },
  {
    nombre: 'historial_rival',
    descripcion: 'Los partidos de la temporada contra un rival y cómo salieron.',
    parametros: {
      type: 'object',
      properties: conTemporada({ rival: { type: 'string', description: 'Nombre del rival.' } }),
      required: ['rival'],
    },
  },
];

/** Cuando algo no se puede resolver: la IA lo lee y se lo explica al usuario. */
interface ErrorHerramienta {
  error: string;
}

/** Los datos de una temporada: los del año actual llegan cargados, otro año se pide. */
export type DatosTemporada = Pick<DatosAmbito, 'partidos' | 'plantilla' | 'porPartido' | 'filas'>;

/** Para consultar otro año: el actual y cómo cargar los demás. */
export interface OtrasTemporadas {
  actual: number;
  cargar: (anio: number) => Promise<DatosTemporada>;
}

/** Los datos de un ámbito ya filtrados de los de la temporada. */
interface Recorte {
  descripcion: string;
  /** Toda la temporada (no un torneo ni un partido): la ficha suma el desglose por torneo. */
  esTemporada: boolean;
  plantilla: Jugador[];
  partidos: Partido[];
  porPartido: RendimientoPartido[];
  filas: FilaRendimiento[];
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLocaleLowerCase('es');
}

/**
 * Herramientas de gestión del plantel (minutos, alertas): una familia no
 * las ve. Los rankings sí, igual que en `/stats`.
 */
const SOLO_STAFF = new Set(['minutos_plantel', 'alertas_equipo']);

export class HerramientasEquipo {
  readonly definiciones: HerramientaIa[];

  /**
   * @param soloJugadorId Para una familia: la IA solo puede ver a ese chico.
   *   Lo hace cumplir el código, no el prompt: las herramientas de plantel no
   *   se ofrecen ni se ejecutan, y la ficha de otro chico devuelve un error.
   */
  /** Otros años ya pedidos en esta conversación: no se recalculan. */
  private readonly cargadas = new Map<number, Promise<DatosTemporada>>();

  /**
   * @param otras Sin esto, solo se puede consultar la temporada actual.
   */
  constructor(
    private readonly temporada: DatosTemporada,
    private readonly seudonimos: Seudonimos,
    private readonly soloJugadorId?: string,
    private readonly otras?: OtrasTemporadas,
  ) {
    this.definiciones = soloJugadorId
      ? DEFINICIONES.filter((d) => !SOLO_STAFF.has(d.nombre))
      : DEFINICIONES;
  }

  /** Los torneos de la temporada, para el prompt (así la IA sabe qué nombres existen). */
  torneos(): string[] {
    return competenciasDe(this.temporada.partidos).map((c) => c.nombre);
  }

  /** Plantel con alias, dorsal y posición, para el prompt. Sin nombres. */
  plantel(): { alias: string; dorsal: number | null; posicion: string | null }[] {
    const posicion = new Map(this.temporada.plantilla.map((j: Jugador) => [j.id, j.posicion]));

    return this.temporada.filas
      .filter((f) => !this.soloJugadorId || f.jugadorId === this.soloJugadorId)
      .map((f) => ({
        alias: this.seudonimos.alias(f.jugadorId),
        dorsal: f.dorsal,
        posicion: posicion.get(f.jugadorId) ?? null,
      }));
  }

  async ejecutar(nombre: string, argumentos: Record<string, unknown>): Promise<unknown> {
    const texto = (clave: string): string =>
      typeof argumentos[clave] === 'string' ? argumentos[clave] : '';

    if (this.soloJugadorId && SOLO_STAFF.has(nombre)) {
      return { error: 'Esa consulta es solo para el staff del equipo.' } satisfies ErrorHerramienta;
    }

    const elegida = await this.datosDelAnio(argumentos.temporada);

    if ('error' in elegida) return elegida;

    const { datos, anio } = elegida;

    switch (nombre) {
      case 'resumen_equipo':
        return this.conRecorte(datos, anio, texto('ambito'), (r) => this.resumenEquipo(r));
      case 'ficha_jugador':
        return this.conRecorte(datos, anio, texto('ambito'), (r) =>
          this.fichaJugador(r, texto('jugador')),
        );
      case 'partidos_jugador':
        return this.conRecorte(datos, anio, texto('ambito'), (r) =>
          this.partidosJugador(r, texto('jugador')),
        );
      case 'ranking_jugada':
        return this.conRecorte(datos, anio, texto('ambito'), (r) =>
          this.ranking(r, texto('jugada'), argumentos.cantidad),
        );
      case 'goles_por_tramo':
        return this.conRecorte(datos, anio, texto('ambito'), (r) => ({
          ambito: r.descripcion,
          ...golesPorTramo(r.porPartido),
        }));
      case 'evolucion_marcador':
        return this.conRecorte(datos, anio, texto('ambito'), (r) => this.evolucionMarcador(r));
      case 'minutos_plantel':
        return this.conRecorte(datos, anio, texto('ambito'), (r) => this.minutosPlantel(r));
      case 'lista_partidos':
        return this.conRecorte(datos, anio, texto('ambito'), (r) => ({
          ambito: r.descripcion,
          partidos: r.partidos.map(describirPartido),
        }));
      case 'historial_rival':
        return this.historialRival(datos, texto('rival'));
      case 'alertas_equipo':
        return this.alertas();
      default:
        return { error: `No existe la herramienta "${nombre}".` } satisfies ErrorHerramienta;
    }
  }

  /**
   * Los datos del año pedido: sin año (o el actual), los ya cargados; otro
   * año, se carga una vez. Un año sin partidos cerrados es un error claro.
   */
  private async datosDelAnio(
    pedido: unknown,
  ): Promise<{ datos: DatosTemporada; anio: number | null } | ErrorHerramienta> {
    const anio = typeof pedido === 'string' ? Number(pedido) : pedido;

    if (typeof anio !== 'number' || !Number.isInteger(anio) || anio === this.otras?.actual) {
      return { datos: this.temporada, anio: null };
    }

    if (!this.otras) {
      return { error: 'Solo hay datos de la temporada actual.' };
    }

    let carga = this.cargadas.get(anio);

    if (!carga) {
      carga = this.otras.cargar(anio);
      this.cargadas.set(anio, carga);
    }

    const datos = await carga;

    if (datos.partidos.length === 0) return { error: `No hay partidos cerrados en ${anio}.` };

    return { datos, anio };
  }

  private conRecorte(
    datos: DatosTemporada,
    anio: number | null,
    ambito: string,
    hacer: (recorte: Recorte) => unknown,
  ): unknown {
    const recorte = this.recortar(datos, anio, ambito);

    if ('error' in recorte) return recorte;

    if (recorte.partidos.length === 0) {
      return { ambito: recorte.descripcion, error: 'No hay partidos cerrados en este ámbito.' };
    }

    return hacer(recorte);
  }

  private recortar(
    datos: DatosTemporada,
    anio: number | null,
    ambito: string,
  ): Recorte | ErrorHerramienta {
    const { partidos, porPartido, plantilla } = datos;
    const buscado = normalizar(ambito || 'temporada');
    const conAnio = (texto: string) => (anio === null ? texto : `${texto} ${anio}`);
    const armar = (descripcion: string, elegidos: Partido[], esTemporada = false): Recorte => {
      const ids = new Set(elegidos.map((p) => p.id));
      const deEstos = porPartido.filter((p) => ids.has(p.partidoId));

      return {
        descripcion: conAnio(descripcion),
        esTemporada,
        plantilla,
        partidos: elegidos,
        porPartido: deEstos,
        filas: rendimientoDelAmbito(plantilla, deEstos),
      };
    };

    if (buscado === 'temporada') return armar('temporada', partidos, true);

    if (buscado === 'ultimo_partido' || buscado === 'ultimo partido') {
      // `partidos` llega del más reciente al más viejo.
      return armar('último partido', partidos.slice(0, 1));
    }

    const competencia = competenciasDe(partidos).find((c) => {
      const nombre = normalizar(c.nombre);

      return nombre === buscado || nombre.includes(buscado) || buscado.includes(nombre);
    });

    if (!competencia) {
      return {
        error: `No hay un torneo "${ambito}". Torneos de la ${conAnio('temporada')}: ${
          competenciasDe(partidos)
            .map((c) => c.nombre)
            .join(', ') || 'ninguno'
        }.`,
      };
    }

    return armar(
      competencia.nombre,
      partidos.filter((p) => p.competenciaId === competencia.id),
    );
  }

  private noConfiables(porPartido: readonly RendimientoPartido[]): string[] {
    return calidadRegistro(porPartido)
      .filter((c) => c.estado !== 'ok')
      .map((c) =>
        c.estado === 'sin_registro'
          ? `${c.jugada}: no se registró ninguna (seguramente no se anotan)`
          : `${c.jugada}: se registró solo en ${c.partidosConRegistro} de ${porPartido.length} partidos`,
      );
  }

  private resumenEquipo(r: Recorte): unknown {
    const total = (campo: Parameters<typeof totalDe>[1]): number => totalDe(r.filas, campo);
    const goles = total('goles');

    return {
      ambito: r.descripcion,
      ...resultadosDe(r.partidos),
      jugadas: {
        goles,
        asistencias: total('asistencias'),
        tirosAlArco: total('tirosAlArco'),
        tirosAfuera: total('tirosAfuera'),
        ...calidadDeTiro({
          goles,
          tirosAlArco: total('tirosAlArco'),
          tirosAfuera: total('tirosAfuera'),
        }),
        atajadas: total('atajadas'),
        recuperaciones: total('recuperaciones'),
        rechazos: total('rechazos'),
        bloqueos: total('bloqueos'),
        salidasCentro: total('salidasCentro'),
        regates: total('regates'),
        pases: total('pases'),
        faltasCometidas: total('faltasCometidas'),
        amarillas: total('amarillas'),
        rojas: total('rojas'),
      },
      datosNoConfiables: this.noConfiables(r.porPartido),
      confianza: confianzaPorMuestra(r.partidos.length, { media: 3, alta: 8 }),
    };
  }

  /**
   * El jugador de un alias, si se puede consultar: una familia solo ve a su
   * hijo (lo hace cumplir el código, no el prompt).
   */
  private jugadorConsultable(
    r: Recorte,
    alias: string,
  ): { jugadorId: string; fila: FilaRendimiento } | ErrorHerramienta {
    const jugadorId = this.seudonimos.idDe(alias);
    const fila = jugadorId ? r.filas.find((f) => f.jugadorId === jugadorId) : undefined;

    if (this.soloJugadorId && jugadorId !== this.soloJugadorId) {
      return {
        error: `Solo puedes consultar a ${this.seudonimos.alias(this.soloJugadorId)}: es el único jugador vinculado a esta familia.`,
      };
    }

    if (!jugadorId || !fila) {
      return { error: `No hay ningún jugador "${alias}" en el plantel. Usa un alias de la lista.` };
    }

    return { jugadorId, fila };
  }

  private fichaJugador(r: Recorte, alias: string): unknown {
    const consultable = this.jugadorConsultable(r, alias);

    if ('error' in consultable) return consultable;

    const { jugadorId, fila } = consultable;

    const { conReloj } = minutosPosibles(r.porPartido);

    return {
      jugador: alias,
      ambito: r.descripcion,
      partidos: { jugados: fila.partidos, delEquipo: r.partidos.length },
      minutos: fila.partidosConReloj > 0 ? fila.minutos : null,
      partidosConReloj: { jugados: fila.partidosConReloj, delEquipo: conReloj },
      notaMedia: unDecimal(fila.promedio),
      totales: {
        goles: fila.goles,
        asistencias: fila.asistencias,
        tirosAlArco: fila.tirosAlArco,
        tirosAfuera: fila.tirosAfuera,
        recuperaciones: fila.recuperaciones,
        rechazos: fila.rechazos,
        bloqueos: fila.bloqueos,
        regates: fila.regates,
        pases: fila.pases,
        faltasCometidas: fila.faltasCometidas,
        faltasRecibidas: fila.faltasRecibidas,
        amarillas: fila.amarillas,
        rojas: fila.rojas,
        ...(fila.esArquero
          ? {
              atajadas: fila.atajadas,
              penalesAtajados: fila.penalesAtajados,
              salidasCentro: fila.salidasCentro,
              golesRecibidos: fila.golesRecibidos,
            }
          : {}),
      },
      tiro: calidadDeTiro(fila),
      cadaSesentaMinutos: cifrasPorSesenta(r.porPartido, jugadorId),
      masMenos: masMenos(r.porPartido, jugadorId),
      ...(r.esTemporada
        ? {
            porTorneo: torneosDeJugador(
              {
                partidos: r.partidos,
                plantilla: r.plantilla,
                porPartido: r.porPartido,
              },
              jugadorId,
            ).map((t) => ({ ...t, promedio: unDecimal(t.promedio) })),
          }
        : {}),
      datosNoConfiables: this.noConfiables(r.porPartido),
      confianza: confianzaPorMuestra(fila.partidos, { media: 3, alta: 8 }),
    };
  }

  /** Qué hizo en cada partido del ámbito, del más reciente al más viejo. */
  private partidosJugador(r: Recorte, alias: string): unknown {
    const consultable = this.jugadorConsultable(r, alias);

    if ('error' in consultable) return consultable;

    const { jugadorId, fila } = consultable;
    const rendimiento = new Map(r.porPartido.map((p) => [p.partidoId, p]));
    const partidos = [...r.partidos]
      .sort((a, b) => b.fecha.localeCompare(a.fecha))
      .flatMap((partido) => {
        const rp = rendimiento.get(partido.id);
        const n = rp?.notas.find((x) => x.jugadorId === jugadorId);

        if (!rp || !n) return [];

        const jugadas: Record<string, number> = {
          goles: n.goles,
          asistencias: n.asistencias,
          tirosAlArco: n.tirosAlArco,
          tirosAfuera: n.tirosAfuera,
          recuperaciones: n.recuperaciones,
          rechazos: n.rechazos,
          bloqueos: n.bloqueos,
          regates: n.regates,
          pases: n.pases,
          amarillas: n.amarillas,
          rojas: n.rojas,
          ...(fila.esArquero ? { atajadas: n.atajadas, salidasCentro: n.salidasCentro } : {}),
        };

        return [
          {
            ...describirPartido(partido),
            minutos: rp.minutoFinal > 0 ? (rp.minutos.get(jugadorId) ?? 0) : null,
            nota: unDecimal(n.nota),
            ...Object.fromEntries(Object.entries(jugadas).filter(([, v]) => v > 0)),
          },
        ];
      });

    return {
      jugador: alias,
      ambito: r.descripcion,
      jugados: partidos.length,
      delEquipo: r.partidos.length,
      conGol: partidos.filter((p) => 'goles' in p).length,
      conAsistencia: partidos.filter((p) => 'asistencias' in p).length,
      partidos,
      nota: 'Cada partido trae solo las jugadas que hizo (las que no aparecen son 0). "minutos" es null en los partidos cargados sin reloj.',
    };
  }

  private evolucionMarcador(r: Recorte): unknown {
    const porId = new Map(r.partidos.map((p) => [p.id, p]));
    const { partidos, sinOrden, incompletos } = evolucionMarcador(
      r.porPartido,
      new Map(r.partidos.map((p) => [p.id, marcadorDe(p)])),
    );
    const lista = (cuales: typeof partidos) =>
      cuales
        .map((e) => porId.get(e.partidoId))
        .filter((p): p is Partido => p !== undefined)
        .sort((a, b) => b.fecha.localeCompare(a.fecha))
        .map(describirPartido);
    const segun = (primerGol: 'propio' | 'rival') => {
      const estos = partidos.filter((e) => e.primerGol === primerGol);

      return {
        partidos: estos.length,
        ganados: estos.filter((e) => e.final === 'ganado').length,
        empatados: estos.filter((e) => e.final === 'empatado').length,
        perdidos: estos.filter((e) => e.final === 'perdido').length,
      };
    };
    const sinSaber = sinOrden.length + incompletos.length;

    return {
      ambito: r.descripcion,
      partidosAnalizados: partidos.length,
      delEquipo: r.partidos.length,
      empezoGanando: segun('propio'),
      empezoPerdiendo: segun('rival'),
      sinGoles: partidos.filter((e) => e.primerGol === null).length,
      empezoGanandoYPerdio: lista(
        partidos.filter((e) => e.primerGol === 'propio' && e.final === 'perdido'),
      ),
      empezoGanandoYEmpato: lista(
        partidos.filter((e) => e.primerGol === 'propio' && e.final === 'empatado'),
      ),
      remontadas: lista(partidos.filter((e) => e.estuvoPerdiendo && e.final === 'ganado')),
      estuvoGanandoYNoGano: lista(partidos.filter((e) => e.estuvoGanando && e.final !== 'ganado')),
      ...(sinSaber > 0
        ? {
            noAnalizados: `${sinSaber} partidos no entran: ${sinOrden.length} sin minuto en sus goles (se cargaron sin reloj y hubo goles de los dos lados, así que no se sabe quién marcó primero) y ${incompletos.length} con goles cargados que no suman el marcador final.`,
          }
        : {}),
      metodo:
        '"Empezó ganando" = el equipo hizo el primer gol; "empezó perdiendo" = lo hizo el rival. Los goles se ordenan por tiempo y minuto. "estuvoGanandoYNoGano" incluye cualquier momento con ventaja, no solo el primer gol.',
    };
  }

  private ranking(r: Recorte, jugada: string, cantidad: unknown): unknown {
    if (!(JUGADAS_RANKING as readonly string[]).includes(jugada)) {
      return {
        error: `No hay ranking de "${jugada}". Jugadas: ${JUGADAS_RANKING.join(', ')}.`,
      } satisfies ErrorHerramienta;
    }

    const tope =
      typeof cantidad === 'number' && cantidad > 0 ? Math.min(Math.floor(cantidad), 20) : 5;

    if (jugada !== 'precision' && jugada !== 'definicion') {
      return this.rankingPorTotal(r, jugada as JugadaContable, tope);
    }

    const ranking = rankingAjustado(r.porPartido, jugada);
    const muestra =
      ranking.medida === 'cada60'
        ? 'minutos'
        : ranking.medida === 'porcentaje'
          ? 'tiros'
          : 'partidos';
    const unidad =
      ranking.medida === 'cada60'
        ? 'cada 60 minutos'
        : ranking.medida === 'porcentaje'
          ? '%'
          : 'por partido';
    const describir = (p: (typeof ranking.puestos)[number]) => ({
      jugador: this.seudonimos.alias(p.jugadorId),
      ajustado: p.ajustada,
      crudo: p.cruda,
      [jugada === 'precision' ? 'alArco' : 'goles']: p.conteo,
      [muestra]: p.muestra,
      confianza: p.confianza,
    });
    const puestos = ranking.puestos.map((p, i) => ({ puesto: i + 1, ...describir(p) }));
    // La familia ve el ranking y, si no entra en los primeros, el puesto de su hijo.
    const propio = this.soloJugadorId
      ? puestos.find((p) => p.jugador === this.seudonimos.alias(this.soloJugadorId!))
      : undefined;

    return {
      ambito: r.descripcion,
      jugada,
      unidad,
      metodo: `Ordenado por el valor "ajustado": promedio bayesiano que le suma a cada uno ${ranking.peso} ${muestra} con el promedio del equipo (${ranking.promedioEquipo} ${unidad}). Con poca muestra el ajustado queda cerca del promedio; con mucha, cerca de su cifra real ("crudo"). Solo se rankea a quien tiene ${ranking.minimo} ${muestra} o más.`,
      promedioEquipo: ranking.promedioEquipo,
      minimoParaRankear: `${ranking.minimo} ${muestra}`,
      puestos: puestos.slice(0, tope),
      ...(propio && propio.puesto > tope ? { puestoDelHijo: propio } : {}),
      deTotal: puestos.length,
      ...(ranking.pocaMuestra.length > 0
        ? { conPocaMuestraNoRankeados: ranking.pocaMuestra.map(describir) }
        : {}),
      sinMuestra: ranking.sinMuestra.map((id) => this.seudonimos.alias(id)),
      datosNoConfiables: this.noConfiables(r.porPartido),
    };
  }

  /** Goles, asistencias, tiros…: quién tiene más, en todos los partidos. */
  private rankingPorTotal(r: Recorte, jugada: JugadaContable, tope: number): unknown {
    const puestos = rankingPorTotal(r.porPartido, jugada).map((p) => ({
      puesto: p.puesto,
      jugador: this.seudonimos.alias(p.jugadorId),
      total: p.total,
      partidos: p.partidos,
      minutosConReloj: p.minutosConReloj,
      cada60: p.cada60,
      ...(p.empate ? { empate: true } : {}),
    }));
    const propio = this.soloJugadorId
      ? puestos.find((p) => p.jugador === this.seudonimos.alias(this.soloJugadorId!))
      : undefined;
    const sinReloj = r.porPartido.filter((p) => p.minutoFinal <= 0).length;

    return {
      ambito: r.descripcion,
      jugada,
      orden: 'por total en todos los partidos',
      metodo:
        'Ordenado por "total" (todos los partidos, con o sin reloj). Si dos empatan en total, comparten el puesto y va primero el de mejor ritmo. "cada60" es el ritmo cada 60 minutos en los partidos con reloj, sin ajustar: es un dato extra, no cambia el orden.',
      puestos: puestos.slice(0, tope),
      ...(propio && propio.puesto > tope ? { puestoDelHijo: propio } : {}),
      deTotal: puestos.length,
      ...(sinReloj > 0
        ? {
            partidosSinReloj: `${sinReloj} partidos se cargaron sin reloj: cuentan en "total" y en "partidos", pero no en "minutosConReloj" ni en "cada60".`,
          }
        : {}),
      datosNoConfiables: this.noConfiables(r.porPartido),
    };
  }

  private minutosPlantel(r: Recorte): unknown {
    const posibles = minutosPosibles(r.porPartido);
    const jugadores = r.filas.map((f) => ({
      jugador: this.seudonimos.alias(f.jugadorId),
      partidos: f.partidos,
      minutos: f.partidosConReloj > 0 ? f.minutos : null,
    }));
    const conMinutos = r.filas.filter((f) => f.partidosConReloj > 0);

    return {
      ambito: r.descripcion,
      partidosDelEquipo: r.partidos.length,
      partidosConReloj: posibles.conReloj,
      minutosPosiblesPorJugador: posibles.minutos,
      promedioMinutos:
        conMinutos.length > 0
          ? Math.round(conMinutos.reduce((s, f) => s + f.minutos, 0) / conMinutos.length)
          : null,
      sinJugar: jugadores.filter((j) => j.partidos === 0).map((j) => j.jugador),
      jugadores: jugadores.sort(
        (a, b) => (a.minutos ?? 0) - (b.minutos ?? 0) || a.partidos - b.partidos,
      ),
      nota:
        posibles.sinReloj > 0
          ? `${posibles.sinReloj} partidos se cargaron sin reloj: sus minutos no se conocen.`
          : undefined,
    };
  }

  /** Las mismas de `/alertas`, con alias en vez de nombres. */
  private alertas(): unknown {
    const alertas = alertasDe(this.temporada).map((alerta) =>
      'jugadores' in alerta
        ? {
            ...alerta,
            jugadores: alerta.jugadores.map(({ jugadorId, ...resto }) => ({
              jugador: this.seudonimos.alias(jugadorId),
              ...('minutos' in resto ? { minutos: resto.minutos } : {}),
            })),
          }
        : alerta,
    );

    return {
      ambito: 'temporada',
      alertas,
      nota: alertas.length === 0 ? 'Sin alertas.' : undefined,
    };
  }

  private historialRival(datos: DatosTemporada, rival: string): unknown {
    const buscado = normalizar(rival);
    const resumen = rivalesDe(datos.partidos).find((r) => {
      const nombre = normalizar(r.nombre);

      return nombre === buscado || nombre.includes(buscado) || buscado.includes(nombre);
    });

    if (!buscado || !resumen) {
      return { rival, partidos: 0, nota: 'No hay partidos contra ese rival en la temporada.' };
    }

    const { lista, ...resultados } = resumen;

    return { ...resultados, partidosJugados: lista.map(describirPartido) };
  }
}

function unDecimal(valor: number | null): number | null {
  return valor === null ? null : Math.round(valor * 10) / 10;
}

function describirPartido(p: Partido): Record<string, unknown> {
  const { propio, rival } = marcadorDe(p);

  return {
    fecha: p.fecha,
    rival: p.rival,
    torneo: p.competenciaNombre ?? 'Sin competencia',
    marcador: `${propio}-${rival}`,
    resultado: propio > rival ? 'ganado' : propio === rival ? 'empatado' : 'perdido',
  };
}
