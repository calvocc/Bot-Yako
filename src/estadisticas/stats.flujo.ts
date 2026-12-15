import { Injectable } from '@nestjs/common';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import type {
  ContextoFlujo,
  DatosFlujo,
  Flujo,
  Paso,
  Transicion,
} from '../conversacion/flow.types';
import { leerNumero, leerTexto } from '../conversacion/flow.types';
import { botonesDeOpciones } from '../conversacion/pasos-comunes/opciones';
import {
  CLAVE_EQUIPO_ID,
  CLAVE_EQUIPO_NOMBRE,
  pasoSelectorEquipo,
} from '../conversacion/pasos-comunes/selector-equipo';
import { MembresiasService } from '../identidad/membresias.service';
import { EntrenamientosService } from '../entrenamientos/entrenamientos.service';
import { describirJugador, JugadoresService } from '../jugadores/jugadores.service';
import { describirMarcador, marcadorDe, type Partido } from '../partidos/partido.mapper';
import { PdfService } from '../pdf/pdf.service';
import { ResumenService } from '../resumen/resumen.service';
import { textos } from '../textos/estadisticas';
import {
  AmbitoService,
  competenciasDe,
  torneosDeJugador,
  type Ambito,
  type DatosAmbito,
} from './ambito';
import { RegistroAnalisis, type PedidoAnalisis } from './analisis';
import { temporadaActual } from './estadisticas.service';
import {
  documentoEntrenamientos,
  documentoEquipo,
  documentoFicha,
  documentoMinutos,
  documentoPartido,
  documentoPartidosRival,
  documentoRanking,
  documentoRankingAjustado,
  documentoRendimiento,
  documentoRivales,
  paginaDeAnalisis,
  type CampeonatoPdf,
} from './pdf';
import type { CifraPdf, DocumentoPdf } from '../pdf/documento';
import { textosAnalisis } from '../textos/estadisticas';
import {
  destacados,
  JUGADAS,
  minutosPosibles,
  mvpDe,
  ordenarPorPromedio,
  rankingAjustadoDe,
  rankingDe,
  rankingMinutos,
  rendimientoDelAmbito,
  resultadosDe,
  rivalesDe,
  totalDe,
  type FilaRendimiento,
} from './rendimiento';

export const FLUJO_STATS = 'stats';

export const PASOS_STATS = {
  equipo: 'equipo',
  menu: 'menu',
  ambito: 'ambito',
  competencia: 'competencia',
  partido: 'partido',
  jugada: 'jugada',
  resultado: 'resultado',
  jugador: 'jugador',
  rival: 'rival',
  temporada: 'temporada',
} as const;

type Opcion =
  'equipo' | 'jugadores' | 'campeonatos' | 'jugada' | 'rivales' | 'minutos' | 'entrenamientos';

const OPCIONES: readonly { id: Opcion; rotulo: string }[] = [
  { id: 'equipo', rotulo: '🏷️ Equipo' },
  { id: 'jugadores', rotulo: '👥 Jugadores' },
  { id: 'campeonatos', rotulo: '🏆 Campeonatos' },
  { id: 'jugada', rotulo: '🎯 Por jugada' },
  { id: 'rivales', rotulo: '🆚 Rivales' },
  { id: 'minutos', rotulo: '⏱️ Minutos' },
  { id: 'entrenamientos', rotulo: '📅 Entrenamientos' },
];

const CLAVE_OPCION = 'statsOpcion';
const CLAVE_AMBITO = 'statsAmbito';
const CLAVE_COMPETENCIA = 'statsCompetencia';
const CLAVE_PARTIDO = 'statsPartido';
const CLAVE_JUGADA = 'statsJugada';
const CLAVE_JUGADOR = 'statsJugador';
/** Posición del rival en la lista de "🆚 Rivales" (un nombre no entra seguro en 64 bytes). */
const CLAVE_RIVAL = 'statsRival';
/** Año que se está viendo; sin él, la temporada actual. Sobrevive a volver al menú. */
const CLAVE_TEMPORADA = 'statsTemporada';

/** Solo estas opciones ofrecen "⚽ Un partido": rivales o minutos de un partido no dicen nada. */
const CON_AMBITO_PARTIDO: readonly Opcion[] = ['equipo', 'jugadores', 'jugada'];

/** El grupo de partidos sin competencia, en un botón (`null` no viaja en un id). */
const SIN_COMPETENCIA = 'ninguna';

// Ids de botón: `st:` + uuid entran holgados en los 64 bytes de Telegram.
const PREFIJO_OPCION = 'st:o:';
const PREFIJO_AMBITO = 'st:a:';
const PREFIJO_COMPETENCIA = 'st:c:';
const PREFIJO_PARTIDO = 'st:p:';
const PREFIJO_JUGADA = 'st:g:';
const PREFIJO_JUGADOR = 'st:j:';
const PREFIJO_RIVAL = 'st:r:';
const PREFIJO_TEMPORADA = 'st:t:';
const ID_OTRA_TEMPORADA = 'st:temporada';
const ID_MENU = 'st:menu';
const ID_VOLVER = 'st:volver';
const ID_OTRA_JUGADA = 'st:otra';
const ID_ANALISIS = 'st:analisis';
const ID_FICHA = 'st:ficha';

const BOTON_MENU: Boton = { id: ID_MENU, texto: '↩️ Menú' };
const BOTON_OTRA_TEMPORADA: Boton = { id: ID_OTRA_TEMPORADA, texto: textos.botonOtraTemporada };

/** Limpia la elección anterior al volver al menú: cada recorrido arranca de cero. */
const SIN_ELECCION: DatosFlujo = {
  [CLAVE_OPCION]: '',
  [CLAVE_AMBITO]: '',
  [CLAVE_COMPETENCIA]: '',
  [CLAVE_PARTIDO]: '',
  [CLAVE_JUGADA]: '',
  [CLAVE_JUGADOR]: '',
  [CLAVE_RIVAL]: '',
};

/**
 * `/stats` sin nombre: el centro de estadísticas (RF-6). Equipo (si hay más
 * de uno) → qué ver (equipo, jugadores, campeonatos, por jugada) → sobre qué
 * partidos (la temporada, un campeonato o un partido) → el resultado.
 *
 * Es un flujo con sesión y no botones sin estado: equipo + campeonato +
 * partido no entran juntos en los 64 bytes de `callback_data`. Todos los
 * números salen de `AmbitoService`, sobre los partidos cerrados del ámbito.
 */
@Injectable()
export class StatsFlujo {
  constructor(
    private readonly membresias: MembresiasService,
    private readonly ambitos: AmbitoService,
    private readonly resumen: ResumenService,
    private readonly jugadores: JugadoresService,
    private readonly entrenamientos: EntrenamientosService,
    private readonly pdf: PdfService,
    private readonly analisis: RegistroAnalisis,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_STATS,
      pasoInicial: PASOS_STATS.equipo,
      pasos: [
        pasoSelectorEquipo(PASOS_STATS.equipo, this.membresias, {
          siguiente: PASOS_STATS.menu,
          rolMinimo: 'viewer',
          pregunta: textos.eligeEquipo(),
        }),
        this.pasoMenu(),
        this.pasoAmbito(),
        this.pasoCompetencia(),
        this.pasoPartido(),
        this.pasoJugada(),
        this.pasoResultado(),
        this.pasoJugador(),
        this.pasoRival(),
        this.pasoTemporada(),
      ],
    };
  }

  // --- Menú -------------------------------------------------------------

  private pasoMenu(): Paso {
    const preguntar = async (ctx: ContextoFlujo, aviso?: string): Promise<RespuestaBot> => {
      const temporada = temporadaDe(ctx);
      const otras = (await this.temporadasConDatos(ctx)).filter((t) => t !== temporada);

      return {
        texto: [aviso, textos.menu(equipoNombre(ctx), temporada, temporada < temporadaActual())]
          .filter(Boolean)
          .join('\n\n'),
        botones: [
          ...OPCIONES.map((o) => ({ id: `${PREFIJO_OPCION}${o.id}`, texto: o.rotulo })),
          ...(otras.length > 0 ? [BOTON_OTRA_TEMPORADA] : []),
        ],
      };
    };

    return {
      id: PASOS_STATS.menu,
      soloBotones: true,

      entrar: async (ctx) => ({ respuesta: await preguntar(ctx) }),

      recibir: async (ctx) => {
        if (ctx.mensaje.seleccionId === ID_OTRA_TEMPORADA) return ir(PASOS_STATS.temporada);

        const opcion = OPCIONES.find(
          (o) => ctx.mensaje.seleccionId === `${PREFIJO_OPCION}${o.id}`,
        )?.id;

        if (!opcion) {
          return {
            tipo: 'repetir' as const,
            respuesta: await preguntar(ctx, textos.noReconocido()),
          };
        }

        // "Entrenamientos" no depende de partidos: es la temporada, directo.
        if (opcion === 'entrenamientos') {
          return ir(PASOS_STATS.resultado, { ...SIN_ELECCION, [CLAVE_OPCION]: opcion });
        }

        // "Campeonatos" ya sabe su ámbito: directo a elegir cuál.
        if (opcion === 'campeonatos') {
          return ir(PASOS_STATS.competencia, {
            ...SIN_ELECCION,
            [CLAVE_OPCION]: opcion,
            [CLAVE_AMBITO]: 'campeonato',
          });
        }

        return ir(PASOS_STATS.ambito, { ...SIN_ELECCION, [CLAVE_OPCION]: opcion });
      },
    };
  }

  // --- Temporada: el año que se está viendo ---------------------------------

  /**
   * "🗓️ Otra temporada": un botón por año con partidos cerrados, más el
   * actual aunque todavía esté vacío (para volver). Elegir vuelve al menú.
   */
  private pasoTemporada(): Paso {
    const preguntar = async (ctx: ContextoFlujo, aviso?: string): Promise<RespuestaBot> => ({
      texto: [aviso, textos.eligeTemporada(equipoNombre(ctx))].filter(Boolean).join('\n\n'),
      botones: [
        ...(await this.temporadasElegibles(ctx)).map((t) => ({
          id: `${PREFIJO_TEMPORADA}${t}`,
          texto: t === temporadaDe(ctx) ? `✅ ${t}` : String(t),
        })),
        BOTON_MENU,
      ],
    });

    return {
      id: PASOS_STATS.temporada,
      soloBotones: true,

      entrar: async (ctx) => ({ respuesta: await preguntar(ctx) }),

      recibir: async (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_MENU) return ir(PASOS_STATS.menu, SIN_ELECCION);

        const anio = Number(seleccion.slice(PREFIJO_TEMPORADA.length));

        if (
          seleccion.startsWith(PREFIJO_TEMPORADA) &&
          (await this.temporadasElegibles(ctx)).includes(anio)
        ) {
          return ir(PASOS_STATS.menu, { ...SIN_ELECCION, [CLAVE_TEMPORADA]: anio });
        }

        return { tipo: 'repetir' as const, respuesta: await preguntar(ctx, textos.noReconocido()) };
      },
    };
  }

  // --- Ámbito: temporada, un campeonato o un partido ----------------------

  private pasoAmbito(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => {
      const partidos = await this.cerradosDeLaTemporada(ctx);

      if (partidos.length === 0) {
        return this.respuestaSinPartidos(ctx);
      }

      const botones: Boton[] = [{ id: `${PREFIJO_AMBITO}temporada`, texto: '📅 Temporada' }];

      // Con todos los partidos sin competencia, "un campeonato" sería lo mismo
      // que la temporada: no se ofrece.
      if (competenciasDe(partidos).some((c) => c.id !== null)) {
        botones.push({ id: `${PREFIJO_AMBITO}campeonato`, texto: '🏆 Un campeonato' });
      }

      if (CON_AMBITO_PARTIDO.includes(leerTexto(ctx.datos, CLAVE_OPCION) as Opcion)) {
        botones.push({ id: `${PREFIJO_AMBITO}partido`, texto: '⚽ Un partido' });
      }

      botones.push(BOTON_MENU);

      return { texto: textos.eligeAmbito(rotuloOpcion(ctx)), botones };
    };

    return {
      id: PASOS_STATS.ambito,
      soloBotones: true,

      entrar: async (ctx) => ({ respuesta: await preguntar(ctx) }),

      recibir: async (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_MENU) return ir(PASOS_STATS.menu, SIN_ELECCION);
        if (seleccion === `${PREFIJO_AMBITO}temporada`) {
          return this.trasElegirAmbito(ctx, { [CLAVE_AMBITO]: 'temporada' });
        }
        if (seleccion === `${PREFIJO_AMBITO}campeonato`) {
          return ir(PASOS_STATS.competencia, { [CLAVE_AMBITO]: 'campeonato' });
        }
        if (seleccion === `${PREFIJO_AMBITO}partido`) {
          return ir(PASOS_STATS.partido, { [CLAVE_AMBITO]: 'partido' });
        }

        return { tipo: 'repetir', respuesta: await preguntar(ctx) };
      },
    };
  }

  private pasoCompetencia(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => {
      const competencias = competenciasDe(await this.cerradosDeLaTemporada(ctx));

      if (competencias.length === 0) {
        return this.respuestaSinPartidos(ctx);
      }

      return {
        texto: textos.eligeCompetencia(),
        botones: [
          ...botonesDeOpciones(
            competencias.map((c) => ({
              id: `${PREFIJO_COMPETENCIA}${c.id ?? SIN_COMPETENCIA}`,
              texto: c.nombre,
            })),
          ),
          BOTON_MENU,
        ],
      };
    };

    return {
      id: PASOS_STATS.competencia,
      soloBotones: true,

      entrar: async (ctx) => ({ respuesta: await preguntar(ctx) }),

      recibir: async (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_MENU) return ir(PASOS_STATS.menu, SIN_ELECCION);

        if (seleccion.startsWith(PREFIJO_COMPETENCIA)) {
          const elegida = seleccion.slice(PREFIJO_COMPETENCIA.length);
          const existe = competenciasDe(await this.cerradosDeLaTemporada(ctx)).some(
            (c) => (c.id ?? SIN_COMPETENCIA) === elegida,
          );

          if (existe) return this.trasElegirAmbito(ctx, { [CLAVE_COMPETENCIA]: elegida });
        }

        return { tipo: 'repetir', respuesta: await preguntar(ctx) };
      },
    };
  }

  private pasoPartido(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => {
      const partidos = await this.cerradosDeLaTemporada(ctx);

      if (partidos.length === 0) return this.respuestaSinPartidos(ctx);

      return {
        texto: textos.eligePartido(),
        botones: [
          ...botonesDeOpciones(
            partidos.map((p) => ({
              id: `${PREFIJO_PARTIDO}${p.id}`,
              texto: textos.botonPartido(p.fecha, p.rival, describirMarcador(p)),
            })),
          ),
          BOTON_MENU,
        ],
      };
    };

    return {
      id: PASOS_STATS.partido,
      soloBotones: true,

      entrar: async (ctx) => ({ respuesta: await preguntar(ctx) }),

      recibir: async (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_MENU) return ir(PASOS_STATS.menu, SIN_ELECCION);

        if (seleccion.startsWith(PREFIJO_PARTIDO)) {
          const partidoId = seleccion.slice(PREFIJO_PARTIDO.length);
          const partidos = await this.cerradosDeLaTemporada(ctx);

          if (partidos.some((p) => p.id === partidoId)) {
            return this.trasElegirAmbito(ctx, { [CLAVE_PARTIDO]: partidoId });
          }
        }

        return { tipo: 'repetir', respuesta: await preguntar(ctx) };
      },
    };
  }

  /** Con el ámbito resuelto: "Por jugada" todavía pregunta cuál; el resto ya muestra. */
  private trasElegirAmbito(ctx: ContextoFlujo, datos: DatosFlujo): Transicion {
    return leerTexto(ctx.datos, CLAVE_OPCION) === 'jugada'
      ? ir(PASOS_STATS.jugada, datos)
      : ir(PASOS_STATS.resultado, datos);
  }

  private pasoJugada(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => ({
      texto: textos.eligeJugada(await this.etiqueta(ctx)),
      botones: [
        ...JUGADAS.map((j) => ({ id: `${PREFIJO_JUGADA}${j.id}`, texto: j.rotulo })),
        BOTON_MENU,
      ],
      // Dos por fila, como el panel de carga en vivo y en su mismo orden.
      columnas: 2,
    });

    return {
      id: PASOS_STATS.jugada,
      soloBotones: true,

      entrar: async (ctx) => ({ respuesta: await preguntar(ctx) }),

      recibir: async (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_MENU) return ir(PASOS_STATS.menu, SIN_ELECCION);

        const jugada = JUGADAS.find((j) => seleccion === `${PREFIJO_JUGADA}${j.id}`);

        if (jugada) return ir(PASOS_STATS.resultado, { [CLAVE_JUGADA]: jugada.id });

        return { tipo: 'repetir', respuesta: await preguntar(ctx) };
      },
    };
  }

  // --- Resultado ----------------------------------------------------------

  private pasoResultado(): Paso {
    return {
      id: PASOS_STATS.resultado,
      soloBotones: true,

      entrar: async (ctx) => ({ respuesta: await this.resultado(ctx) }),

      recibir: async (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_MENU) return ir(PASOS_STATS.menu, SIN_ELECCION);
        if (seleccion === ID_OTRA_JUGADA) return ir(PASOS_STATS.jugada);

        // Atajos del resultado de "Equipo"/"Campeonatos" a otra opción, en el
        // mismo ámbito: no hace falta volver a elegirlo.
        if (seleccion === `${PREFIJO_OPCION}jugadores`) {
          return ir(PASOS_STATS.resultado, { [CLAVE_OPCION]: 'jugadores' });
        }
        if (seleccion === `${PREFIJO_OPCION}jugada`) {
          return ir(PASOS_STATS.jugada, { [CLAVE_OPCION]: 'jugada' });
        }

        if (seleccion.startsWith(PREFIJO_RIVAL)) {
          return ir(PASOS_STATS.rival, { [CLAVE_RIVAL]: seleccion.slice(PREFIJO_RIVAL.length) });
        }

        if (seleccion.startsWith(PREFIJO_JUGADOR)) {
          return ir(PASOS_STATS.jugador, {
            [CLAVE_JUGADOR]: seleccion.slice(PREFIJO_JUGADOR.length),
          });
        }

        return { tipo: 'repetir', respuesta: await this.resultado(ctx) };
      },
    };
  }

  private async resultado(ctx: ContextoFlujo): Promise<RespuestaBot> {
    const opcion = leerTexto(ctx.datos, CLAVE_OPCION) as Opcion;

    if (opcion === 'entrenamientos') return this.resultadoEntrenamientos(ctx);

    const ambito = ambitoDe(ctx);
    const datos = await this.datos(ctx);
    const etiqueta = this.etiquetaCon(ctx, ambito, datos.partidos);

    if (datos.partidos.length === 0) {
      return this.respuestaSinPartidos(ctx);
    }

    switch (opcion) {
      case 'jugadores':
        return this.resultadoJugadores(ctx, datos, etiqueta);
      case 'jugada':
        return this.resultadoJugada(ctx, datos, etiqueta);
      case 'rivales':
        return this.resultadoRivales(ctx, datos, etiqueta);
      case 'minutos':
        return this.resultadoMinutos(ctx, datos, etiqueta);
      default:
        return this.resultadoEquipo(ctx, ambito, datos, etiqueta);
    }
  }

  /**
   * "🏷️ Equipo" y "🏆 Campeonatos". En un partido, el resumen de ese partido
   * (el mismo que se reenvía al grupo). En la temporada, además, un bloque
   * por campeonato con su goleador y MVP.
   */
  private async resultadoEquipo(
    ctx: ContextoFlujo,
    ambito: Ambito,
    datos: DatosAmbito,
    etiqueta: string,
  ): Promise<RespuestaBot> {
    const botones: Boton[] = [
      { id: `${PREFIJO_OPCION}jugadores`, texto: '👥 Jugadores' },
      { id: `${PREFIJO_OPCION}jugada`, texto: '🎯 Por jugada' },
      BOTON_MENU,
    ];

    if (ambito.tipo === 'partido') {
      const partido = datos.partidos[0];
      const [texto, delPartido] = await Promise.all([
        this.resumen.generar(partido, equipoNombre(ctx)),
        this.resumen.datosDelPartido(partido),
      ]);

      return this.pdf.conBoton(
        { texto, botones },
        documentoPartido({
          equipoNombre: equipoNombre(ctx),
          partido,
          ambito: etiqueta,
          ...delPartido,
        }),
      );
    }

    const resultados = resultadosDe(datos.partidos);
    const lineas = textos.fichaEquipo({
      equipoNombre: equipoNombre(ctx),
      ambito: etiqueta,
      partidosJugados: resultados.partidos,
      ganados: resultados.ganados,
      empatados: resultados.empatados,
      perdidos: resultados.perdidos,
      golesFavor: resultados.golesFavor,
      golesContra: resultados.golesContra,
    });

    const competencias = competenciasDe(datos.partidos);
    // En la temporada, un bloque por campeonato; en un campeonato, el suyo
    // (sin el título "POR CAMPEONATO", que ahí sobra).
    const grupos = ambito.tipo === 'temporada' ? competencias : competencias.slice(0, 1);

    if (ambito.tipo === 'temporada' && grupos.length > 0)
      lineas.push(textos.tituloCampeonatos(), '');

    const campeonatos: CampeonatoPdf[] = [];

    for (const grupo of grupos) {
      const ids = new Set(
        datos.partidos.filter((p) => p.competenciaId === grupo.id).map((p) => p.id),
      );
      const filas = rendimientoDelAmbito(
        datos.plantilla,
        datos.porPartido.filter((p) => ids.has(p.partidoId)),
      );
      const delGrupo = resultadosDe(datos.partidos.filter((p) => ids.has(p.id)));
      const goleador = destacados(filas).goleador;
      const mvp = mvpDe(filas);

      lineas.push(
        ...textos.bloqueCampeonato({
          nombre: grupo.nombre,
          partidosJugados: delGrupo.partidos,
          ganados: delGrupo.ganados,
          empatados: delGrupo.empatados,
          perdidos: delGrupo.perdidos,
          golesFavor: delGrupo.golesFavor,
          goleador: goleador ? { nombre: goleador.nombre, goles: goleador.goles } : null,
          mvp: mvp ? { nombre: mvp.nombre, puntos: mvp.puntos } : null,
        }),
      );
      campeonatos.push({
        nombre: grupo.nombre,
        resultados: delGrupo,
        goleador: goleador ? { nombre: goleador.nombre, goles: goleador.goles } : null,
        mvp: mvp ? { nombre: mvp.nombre } : null,
      });
    }

    const total = (campo: Parameters<typeof totalDe>[1]) => totalDe(datos.filas, campo);

    lineas.push(
      ...textos.aportesEquipo({
        goles: total('goles'),
        asistencias: total('asistencias'),
        tirosAlArco: total('tirosAlArco'),
        tirosAfuera: total('tirosAfuera'),
        regates: total('regates'),
        recuperaciones: total('recuperaciones'),
        rechazos: total('rechazos'),
        bloqueos: total('bloqueos'),
      }),
      ...textos.porteriaEquipo({
        atajadas: total('atajadas'),
        penalesAtajados: total('penalesAtajados'),
        salidasCentro: total('salidasCentro'),
      }),
      ...textos.disciplinaEquipo({
        amarillas: total('amarillas'),
        rojas: total('rojas'),
        autogoles: total('autogoles'),
      }),
    );

    const texto = lineas.join('\n');

    return this.pdf.conBoton(
      { texto, botones },
      documentoEquipo({
        equipoNombre: equipoNombre(ctx),
        ambito: etiqueta,
        titulo: leerTexto(ctx.datos, CLAVE_OPCION) === 'campeonatos' ? 'Campeonatos' : 'Equipo',
        resultados,
        campeonatos,
        filas: ordenarPorPromedio(datos.filas),
        totales: {
          goles: total('goles'),
          asistencias: total('asistencias'),
          tirosAlArco: total('tirosAlArco'),
          tirosAfuera: total('tirosAfuera'),
          regates: total('regates'),
          recuperaciones: total('recuperaciones'),
          rechazos: total('rechazos'),
          bloqueos: total('bloqueos'),
          salidasCentro: total('salidasCentro'),
          atajadas: total('atajadas'),
          penalesAtajados: total('penalesAtajados'),
          amarillas: total('amarillas'),
          rojas: total('rojas'),
          autogoles: total('autogoles'),
        },
      }),
    );
  }

  /** "👥 Jugadores": destacados y listado con promedio, y un botón por quien jugó. */
  private resultadoJugadores(
    ctx: ContextoFlujo,
    datos: DatosAmbito,
    etiqueta: string,
  ): Promise<RespuestaBot> {
    const ordenadas = ordenarPorPromedio(datos.filas);
    const texto = textos.rendimientoEquipo({
      equipoNombre: equipoNombre(ctx),
      ambito: etiqueta,
      golesContra: resultadosDe(datos.partidos).golesContra,
      destacados: destacados(datos.filas),
      filas: ordenadas,
    });
    const respuesta: RespuestaBot = {
      texto,
      botones: [
        ...botonesDeOpciones(
          ordenadas
            .filter((f) => f.partidos > 0)
            .map((f) => ({
              id: `${PREFIJO_JUGADOR}${f.jugadorId}`,
              texto: describirJugador({ nombre: f.nombre, dorsal: f.dorsal ?? undefined }),
            })),
        ),
        BOTON_MENU,
      ],
    };

    return this.pdf.conBoton(
      respuesta,
      documentoRendimiento({
        equipoNombre: equipoNombre(ctx),
        ambito: etiqueta,
        resultados: resultadosDe(datos.partidos),
        filas: ordenadas,
      }),
    );
  }

  private resultadoJugada(
    ctx: ContextoFlujo,
    datos: DatosAmbito,
    etiqueta: string,
  ): Promise<RespuestaBot> {
    const jugada = JUGADAS.find((j) => j.id === leerTexto(ctx.datos, CLAVE_JUGADA)) ?? JUGADAS[0];
    const botones = [{ id: ID_OTRA_JUGADA, texto: '🎯 Otra jugada' }, BOTON_MENU];

    if (jugada.ajustada) {
      const ranking = rankingAjustadoDe(datos, jugada.ajustada);
      const total = datos.filas.reduce((suma, f) => suma + jugada.valor(f), 0);

      return this.pdf.conBoton(
        {
          texto: textos.rankingAjustado({
            rotulo: jugada.rotulo,
            equipoNombre: equipoNombre(ctx),
            ambito: etiqueta,
            ranking,
          }),
          botones,
        },
        documentoRankingAjustado(jugada.rotulo, equipoNombre(ctx), etiqueta, total, ranking),
      );
    }

    const filas = rankingDe(datos.filas, jugada).map(({ fila, valor }) => ({
      nombre: fila.nombre,
      dorsal: fila.dorsal,
      valor,
    }));

    return this.pdf.conBoton(
      {
        texto: textos.rankingJugada({
          rotulo: jugada.rotulo,
          equipoNombre: equipoNombre(ctx),
          ambito: etiqueta,
          filas,
        }),
        botones,
      },
      documentoRanking(jugada.rotulo, equipoNombre(ctx), etiqueta, filas),
    );
  }

  /** "🆚 Rivales": un renglón por rival y un botón por rival para ver sus partidos. */
  private resultadoRivales(
    ctx: ContextoFlujo,
    datos: DatosAmbito,
    etiqueta: string,
  ): Promise<RespuestaBot> {
    const rivales = rivalesDe(datos.partidos);
    const respuesta: RespuestaBot = {
      texto: textos.listaRivales({ equipoNombre: equipoNombre(ctx), ambito: etiqueta, rivales }),
      botones: [
        ...botonesDeOpciones(
          rivales.map((rival, i) => ({ id: `${PREFIJO_RIVAL}${i}`, texto: rival.nombre })),
        ),
        BOTON_MENU,
      ],
    };

    return this.pdf.conBoton(respuesta, documentoRivales(equipoNombre(ctx), etiqueta, rivales));
  }

  /** "⏱️ Minutos": ranking sobre los partidos con reloj del ámbito. */
  private resultadoMinutos(
    ctx: ContextoFlujo,
    datos: DatosAmbito,
    etiqueta: string,
  ): Promise<RespuestaBot> {
    const posibles = minutosPosibles(datos.porPartido);
    const filas =
      posibles.conReloj === 0
        ? []
        : rankingMinutos(datos.filas, posibles.minutos).map(({ fila, porcentaje }) => ({
            nombre: fila.nombre,
            dorsal: fila.dorsal,
            minutos: fila.minutos,
            porcentaje,
          }));
    const texto = textos.rankingMinutos({
      equipoNombre: equipoNombre(ctx),
      ambito: etiqueta,
      posibles: posibles.minutos,
      conReloj: posibles.conReloj,
      sinReloj: posibles.sinReloj,
      filas,
    });
    // El PDF lleva el ranking en tabla: del texto quedan los avisos.
    const resumen = texto
      .split('\n')
      .slice(1)
      .filter((l) => l !== '' && !/ min · \d+%$/.test(l));

    return this.pdf.conBoton(
      { texto, botones: [BOTON_MENU] },
      documentoMinutos({
        equipoNombre: equipoNombre(ctx),
        ambito: etiqueta,
        posibles: posibles.minutos,
        avisos: resumen,
        filas,
      }),
    );
  }

  /**
   * "📅 Entrenamientos": asistencia de la temporada de la plantilla activa,
   * de mayor a menor; empate, por dorsal.
   */
  private async resultadoEntrenamientos(ctx: ContextoFlujo): Promise<RespuestaBot> {
    const temporada = temporadaDe(ctx);
    const [asistencia, plantilla] = await Promise.all([
      this.entrenamientos.asistenciaPorJugador(equipoId(ctx), temporada),
      this.jugadores.listar(equipoId(ctx)),
    ]);
    const filas = plantilla
      .map((j) => ({
        nombre: j.nombre,
        dorsal: j.dorsal ?? null,
        presentes: asistencia.presentes.get(j.id) ?? 0,
      }))
      .sort(
        (a, b) =>
          b.presentes - a.presentes ||
          (a.dorsal ?? Number.MAX_SAFE_INTEGER) - (b.dorsal ?? Number.MAX_SAFE_INTEGER) ||
          a.nombre.localeCompare(b.nombre, 'es'),
      );

    const texto = textos.asistenciaEntrenamientos({
      equipoNombre: equipoNombre(ctx),
      temporada,
      sesiones: asistencia.sesiones,
      filas,
    });

    return this.pdf.conBoton(
      { texto, botones: [BOTON_MENU] },
      documentoEntrenamientos({
        equipoNombre: equipoNombre(ctx),
        temporada,
        sesiones: asistencia.sesiones,
        filas,
      }),
    );
  }

  // --- Partidos contra un rival ---------------------------------------------

  private pasoRival(): Paso {
    return {
      id: PASOS_STATS.rival,
      soloBotones: true,

      entrar: async (ctx) => {
        const respuesta = await this.partidosDelRival(ctx);

        // La lista cambió entre que se mostró y se tocó: se redibuja.
        return respuesta ? { respuesta } : { transicion: ir(PASOS_STATS.resultado) };
      },

      recibir: async (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_MENU) return ir(PASOS_STATS.menu, SIN_ELECCION);
        if (seleccion === ID_VOLVER) return ir(PASOS_STATS.resultado);

        const respuesta = await this.partidosDelRival(ctx);

        return respuesta ? { tipo: 'repetir', respuesta } : ir(PASOS_STATS.resultado);
      },
    };
  }

  private async partidosDelRival(ctx: ContextoFlujo): Promise<RespuestaBot | null> {
    const partidos = await this.ambitos.partidosDe(equipoId(ctx), temporadaDe(ctx), ambitoDe(ctx));
    const rival = rivalesDe(partidos)[Number(leerTexto(ctx.datos, CLAVE_RIVAL, '-1'))];

    if (!rival) return null;

    const lista = rival.lista.map((p) => ({
      fecha: p.fecha,
      ...marcadorDe(p),
      competencia: p.competenciaNombre,
    }));
    const texto = textos.partidosContraRival({
      equipoNombre: equipoNombre(ctx),
      rival: rival.nombre,
      partidos: lista,
    });

    return this.pdf.conBoton(
      { texto, botones: [{ id: ID_VOLVER, texto: '◀ Volver' }, BOTON_MENU] },
      documentoPartidosRival({
        equipoNombre: equipoNombre(ctx),
        ambito: this.etiquetaCon(ctx, ambitoDe(ctx), partidos),
        rival: rival.nombre,
        partidos: lista,
      }),
    );
  }

  // --- Ficha de un jugador en el ámbito -----------------------------------

  private pasoJugador(): Paso {
    return {
      id: PASOS_STATS.jugador,
      soloBotones: true,

      entrar: async (ctx) => ({ respuesta: await this.ficha(ctx) }),

      recibir: async (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_MENU) return ir(PASOS_STATS.menu, SIN_ELECCION);
        if (seleccion === ID_VOLVER) return ir(PASOS_STATS.resultado);
        if (seleccion === ID_ANALISIS) {
          return { tipo: 'repetir', respuesta: await this.analisisDeLaFicha(ctx) };
        }

        return { tipo: 'repetir', respuesta: await this.ficha(ctx) };
      },
    };
  }

  private async ficha(ctx: ContextoFlujo): Promise<RespuestaBot> {
    const ambito = ambitoDe(ctx);
    const datos = await this.datos(ctx);
    const fila = datos.filas.find((f) => f.jugadorId === leerTexto(ctx.datos, CLAVE_JUGADOR));
    const botones: Boton[] = [{ id: ID_VOLVER, texto: '◀ Volver' }, BOTON_MENU];

    if (!fila || fila.partidos === 0) {
      return { texto: textos.noReconocido(), botones };
    }

    if (ambito.tipo === 'partido') {
      const partido = datos.partidos[0];
      const deEsePartido = datos.porPartido[0];

      const minutos = deEsePartido.minutoFinal > 0 ? fila.minutos : null;
      const texto = textos.detallePartidoJugador({
        ...camposFicha(fila),
        nombre: fila.nombre,
        dorsal: fila.dorsal,
        fecha: partido.fecha,
        rival: partido.rival,
        minutos,
      });

      return this.pdf.conBoton(
        { texto, botones },
        documentoFicha({
          equipoNombre: equipoNombre(ctx),
          ambito: textos.etiquetaAmbito({
            tipo: 'partido',
            rival: partido.rival,
            fecha: partido.fecha,
          }),
          nombre: fila.nombre,
          dorsal: fila.dorsal,
          campos: camposFicha(fila),
          cifras: minutos === null ? [] : [{ valor: String(minutos), rotulo: 'Minutos' }],
        }),
      );
    }

    const { texto, documento } = this.fichaDelAmbito(ctx, ambito, datos, fila);

    if (this.analisis.disponible && (await this.pedidoDeAnalisis(ctx, fila.jugadorId))) {
      botones.unshift({ id: ID_ANALISIS, texto: textosAnalisis.boton });
    }

    return this.pdf.conBoton({ texto, botones }, documento);
  }

  /** La ficha de temporada o de un campeonato: el mensaje y su PDF. */
  private fichaDelAmbito(
    ctx: ContextoFlujo,
    ambito: Ambito,
    datos: DatosAmbito,
    fila: FilaRendimiento,
    coachIa?: string,
  ): { texto: string; documento: DocumentoPdf } {
    const etiqueta = this.etiquetaCon(ctx, ambito, datos.partidos);
    const texto = textos.lineaJugador({
      ...camposFicha(fila),
      nombre: fila.nombre,
      dorsal: fila.dorsal,
      equipoNombre: equipoNombre(ctx),
      temporada: temporadaDe(ctx),
      ambito: etiqueta,
      partidosJugados: fila.partidos,
      minutos: fila.minutos,
      partidosConReloj: fila.partidosConReloj,
    });
    const cifras: CifraPdf[] = [
      {
        valor: String(fila.partidos),
        rotulo: 'Partidos',
        detalle: `de ${datos.partidos.length}`,
      },
    ];

    if (fila.partidosConReloj > 0) cifras.push({ valor: String(fila.minutos), rotulo: 'Minutos' });
    if (fila.promedio !== null)
      cifras.push({ valor: fila.promedio.toFixed(1), rotulo: 'Nota promedio' });

    return {
      texto,
      documento: documentoFicha({
        equipoNombre: equipoNombre(ctx),
        ambito: etiqueta,
        nombre: fila.nombre,
        dorsal: fila.dorsal,
        campos: camposFicha(fila),
        cifras,
        torneos: ambito.tipo === 'temporada' ? torneosDeJugador(datos, fila.jugadorId) : [],
        coachIa,
      }),
    };
  }

  /**
   * Quién puede pedir el análisis de este jugador: el staff del equipo
   * (Editor o Admin) a cualquiera, la familia solo a su hijo. Un Viewer que
   * no es familia del chico no lo ve. Se vuelve a verificar al tocarlo.
   */
  private async pedidoDeAnalisis(
    ctx: ContextoFlujo,
    jugadorId: string,
  ): Promise<PedidoAnalisis | null> {
    const ambito = ambitoDe(ctx);

    if (!ctx.usuarioId || ambito.tipo === 'partido') return null;

    const equipo = equipoId(ctx);
    const base = {
      equipoId: equipo,
      equipoNombre: equipoNombre(ctx),
      jugadorId,
      ambito,
      temporada: temporadaDe(ctx),
      usuarioId: ctx.usuarioId,
    };

    if (
      (await this.membresias.equiposDe(ctx.usuarioId, 'editor')).some((e) => e.equipoId === equipo)
    ) {
      return { ...base, audiencia: 'staff' };
    }

    const hijos = await this.membresias.hijosDe(ctx.usuarioId);

    return hijos.some((h) => h.jugadorId === jugadorId && h.equipoId === equipo)
      ? { ...base, audiencia: 'familia' }
      : null;
  }

  /** "🧠 Análisis": lo redacta la IA desde los datos; va en el mensaje y como pág. 2 del PDF. */
  private async analisisDeLaFicha(ctx: ContextoFlujo): Promise<RespuestaBot> {
    const botones: Boton[] = [{ id: ID_FICHA, texto: '◀ Ficha' }, BOTON_MENU];
    const pedido = await this.pedidoDeAnalisis(ctx, leerTexto(ctx.datos, CLAVE_JUGADOR));

    if (!pedido || !this.analisis.disponible) return { texto: textosAnalisis.sinPermiso, botones };

    const ambito = ambitoDe(ctx);
    const datos = await this.datos(ctx);
    const fila = datos.filas.find((f) => f.jugadorId === pedido.jugadorId);

    if (!fila || fila.partidos === 0) return { texto: textos.noReconocido(), botones };

    const resultado = await this.analisis.analizar(pedido);

    if (resultado.tipo === 'cuota')
      return { texto: textosAnalisis.cuota(resultado.limite), botones };
    if (resultado.tipo === 'error') return { texto: textosAnalisis.error(), botones };

    const etiqueta = this.etiquetaCon(ctx, ambito, datos.partidos);
    // Los datos del jugador, tal como los ve el entrenador, y debajo el análisis.
    const { texto: ficha, documento } = this.fichaDelAmbito(
      ctx,
      ambito,
      datos,
      fila,
      resultado.analisis.resumen,
    );

    return this.pdf.conBoton(
      {
        texto: [
          ficha,
          textosAnalisis.mensaje({
            nombre: fila.nombre,
            ambito: etiqueta,
            analisis: resultado.analisis,
          }),
        ].join('\n\n'),
        botones,
      },
      {
        ...documento,
        titulo: `🧠 Análisis de ${fila.nombre} — ${equipoNombre(ctx)}`,
        bloques: [
          ...documento.bloques,
          ...paginaDeAnalisis({
            equipoNombre: equipoNombre(ctx),
            ambito: etiqueta,
            esTemporada: ambito.tipo === 'temporada',
            nombre: fila.nombre,
            analisis: resultado.analisis,
            comparacion: resultado.comparacion,
          }),
        ],
      },
    );
  }

  // --- Datos ----------------------------------------------------------------

  private temporadasConDatos(ctx: ContextoFlujo): Promise<number[]> {
    return this.ambitos.temporadasCon(equipoId(ctx));
  }

  /** Las que se pueden elegir: las que tienen datos y, siempre, la actual. */
  private async temporadasElegibles(ctx: ContextoFlujo): Promise<number[]> {
    const actual = temporadaActual();
    const conDatos = await this.temporadasConDatos(ctx);

    return [actual, ...conDatos.filter((t) => t !== actual)].sort((a, b) => b - a);
  }

  /** "Sin partidos cerrados" del año que se ve, con la pista de otro año si lo hay. */
  private async respuestaSinPartidos(ctx: ContextoFlujo): Promise<RespuestaBot> {
    const temporada = temporadaDe(ctx);
    const otra = (await this.temporadasConDatos(ctx)).find((t) => t !== temporada);

    return {
      texto: textos.sinPartidosCerrados(equipoNombre(ctx), temporada, otra),
      botones: otra === undefined ? [BOTON_MENU] : [BOTON_OTRA_TEMPORADA, BOTON_MENU],
    };
  }

  private cerradosDeLaTemporada(ctx: ContextoFlujo): Promise<Partido[]> {
    return this.ambitos.partidosDe(equipoId(ctx), temporadaDe(ctx), { tipo: 'temporada' });
  }

  private datos(ctx: ContextoFlujo): Promise<DatosAmbito> {
    return this.ambitos.datosDe(equipoId(ctx), temporadaDe(ctx), ambitoDe(ctx));
  }

  private async etiqueta(ctx: ContextoFlujo): Promise<string> {
    const ambito = ambitoDe(ctx);
    const partidos = await this.ambitos.partidosDe(equipoId(ctx), temporadaDe(ctx), ambito);

    return this.etiquetaCon(ctx, ambito, partidos);
  }

  /** "Temporada 2026", "Liga del Atlántico · 2026" o "vs Tigres · 14/09/2026". */
  private etiquetaCon(ctx: ContextoFlujo, ambito: Ambito, partidos: readonly Partido[]): string {
    const temporada = temporadaDe(ctx);

    if (ambito.tipo === 'campeonato') {
      const nombre = competenciasDe(partidos)[0]?.nombre ?? 'Sin competencia';

      return textos.etiquetaAmbito({ tipo: 'campeonato', nombre, temporada });
    }

    if (ambito.tipo === 'partido' && partidos[0]) {
      return textos.etiquetaAmbito({
        tipo: 'partido',
        rival: partidos[0].rival,
        fecha: partidos[0].fecha,
      });
    }

    return textos.etiquetaAmbito({ tipo: 'temporada', temporada });
  }
}

function ir(pasoId: string, datos?: DatosFlujo): Transicion {
  return { tipo: 'ir', pasoId, datos };
}

/** El año elegido en "🗓️ Otra temporada"; sin elección, la actual. */
function temporadaDe(ctx: ContextoFlujo): number {
  const anio = leerNumero(ctx.datos, CLAVE_TEMPORADA, 0);

  return anio > 0 ? anio : temporadaActual();
}

function equipoId(ctx: ContextoFlujo): string {
  return leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
}

function equipoNombre(ctx: ContextoFlujo): string {
  return leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Tu equipo');
}

function rotuloOpcion(ctx: ContextoFlujo): string {
  const opcion = leerTexto(ctx.datos, CLAVE_OPCION);

  return OPCIONES.find((o) => o.id === opcion)?.rotulo ?? '📊 Estadísticas';
}

/** El ámbito elegido, desde la sesión; sin elección, la temporada. */
function ambitoDe(ctx: ContextoFlujo): Ambito {
  switch (leerTexto(ctx.datos, CLAVE_AMBITO)) {
    case 'campeonato': {
      const competencia = leerTexto(ctx.datos, CLAVE_COMPETENCIA);

      return {
        tipo: 'campeonato',
        competenciaId: competencia === SIN_COMPETENCIA ? null : competencia,
      };
    }
    case 'partido':
      return { tipo: 'partido', partidoId: leerTexto(ctx.datos, CLAVE_PARTIDO) };
    default:
      return { tipo: 'temporada' };
  }
}

/** Lo que las fichas de `textos` necesitan de una fila del ámbito. */
function camposFicha(fila: FilaRendimiento) {
  return {
    goles: fila.goles,
    asistencias: fila.asistencias,
    tirosAlArco: fila.tirosAlArco,
    tirosAfuera: fila.tirosAfuera,
    regates: fila.regates,
    faltasRecibidas: fila.faltasRecibidas,
    pases: fila.pases,
    recuperaciones: fila.recuperaciones,
    rechazos: fila.rechazos,
    bloqueos: fila.bloqueos,
    salidasCentro: fila.salidasCentro,
    atajadas: fila.atajadas,
    penalesAtajados: fila.penalesAtajados,
    amarillas: fila.amarillas,
    rojas: fila.rojas,
    autogoles: fila.autogoles,
    faltasCometidas: fila.faltasCometidas,
    esArquero: fila.esArquero,
  };
}
