import { Injectable, Logger, Optional } from '@nestjs/common';
import type { MensajeAdicional, RespuestaBot } from '../channels/channel.types';
import { botonesDeOpciones } from '../conversacion/pasos-comunes/opciones';
import {
  pasoSeleccionMultiple,
  type OpcionesSeleccionMultiple,
} from '../conversacion/pasos-comunes/seleccion-multiple';
import {
  CLAVE_EQUIPO_ID,
  CLAVE_EQUIPO_NOMBRE,
  pasoSelectorEquipo,
} from '../conversacion/pasos-comunes/selector-equipo';
import type {
  ContextoFlujo,
  DatosFlujo,
  Entrada,
  Flujo,
  Paso,
  Transicion,
} from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { EquiposService } from '../equipos/equipos.service';
import { IdentidadService } from '../identidad/identidad.service';
import { MembresiasService } from '../identidad/membresias.service';
import {
  candidatosDeEquipo,
  describirJugador,
  type Jugador,
  type JugadorParseado,
  JugadoresService,
  parsearJugador,
} from '../jugadores/jugadores.service';
import { textos as textosJugadores } from '../textos/jugadores';
import { AlineacionService } from '../partidos/alineacion.service';
import {
  CachePartidoVivoService,
  type EstadoPartidoVivo,
} from '../partidos/cache-partido-vivo.service';
import { describirFecha } from '../partidos/fechas';
import { calcularMinuto, describirMinuto } from '../partidos/minuto';
import { describirMarcador, marcadorDe, type Partido } from '../partidos/partido.mapper';
import { PartidosService } from '../partidos/partidos.service';
import { TiemposService, type ResultadoFinTiempo } from '../partidos/tiempos.service';
import { nombreArchivoCartaMvp, renderizarCartaMvp } from '../resumen/carta-mvp';
import { ResumenService } from '../resumen/resumen.service';
import { describirMvp, esDestacable } from './puntaje';
import {
  PASOS_CORREGIR,
  pasosCorregir,
  SOLO_ADMIN_CORREGIR,
  type GanchosCorregir,
} from './corregir.flujo';
import { segundosDesde } from './dedup';
import { admiteEquipoRival, esGol, esTipoDeEvento, type TipoEvento } from './evento.tipos';
import { ColaEventosEnVivoService } from './cola-eventos-vivo.service';
import { EventosService, type SolicitudEvento } from './eventos.service';
import {
  type GanchosPostPartido,
  pasoGoleadoresPost,
  pasoGoleadoresPostLibre,
  pasoTarjetasPost,
  pasoTarjetasPostColor,
  pasoTarjetasPostLibre,
} from './post-partido.flujo';
import {
  avisoDeDuplicado,
  botonesDeOrigen,
  etiquetaBotonJugador,
  ID_AGREGAR_ASISTENCIA,
  ID_CAMBIAR_JUGADOR,
  ID_DESHACER,
  ID_ES_OTRO,
  ID_FINALIZAR_PARTIDO,
  ID_FINALIZAR_TIEMPO,
  ID_GOL_PENAL,
  ID_GOL_TIRO_LIBRE,
  ID_JUGADOR_OTRO,
  ID_JUGADOR_SIN_IDENTIFICAR,
  ID_NO,
  ID_RESUMEN,
  ID_CORREGIR,
  esCorregible,
  ID_SI,
  ID_SIN_ASISTENCIA,
  ID_YA_ESTABA,
  lineaDeBitacora,
  origenDesdeBoton,
  panelEnVivo,
  PREFIJO_EVENTO,
  PREFIJO_JUGADOR,
  recortar,
} from './mensajes';

export const FLUJO_CARGAR = 'cargar';

/** A qué vino el usuario: el mismo flujo atiende /cargar, /finalizar y /deshacer. */
export type DestinoCarga = 'cargar' | 'finalizar' | 'deshacer';
export const CLAVE_DESTINO = 'destino';

/**
 * Ids de paso y claves que un atajo externo necesita para entrar directo a
 * `modo`/`finPartido` sin repasar `equipo`/`partido` -- ver
 * `PartidosHandler.continuarCarga`, que arma esos `datos` a mano cuando
 * "Editar partido"/"Finalizar" tras /reabrir ya saben equipo y partido. No
 * hace falta exportar la clave del panel: sin ella, `panelId()` cae solo al
 * `mensajeOrigenId` del propio botón que disparó el atajo -- el mismo
 * respaldo que ya usa para un mensaje escrito. El resto de `PASOS` y las
 * demás claves se quedan privados: nada más fuera de este archivo necesita
 * entrar a mitad del flujo.
 */
export const PASO_MODO_CARGA = 'modo';
export const PASO_FIN_PARTIDO_CARGA = 'fin-partido';
export const CLAVE_PARTIDO_ID_CARGA = 'partidoId';

const PASOS = {
  equipo: 'equipo',
  partido: 'partido',
  modo: PASO_MODO_CARGA,
  titulares: 'titulares',
  participantesPost: 'participantes-post',
  panel: 'panel',
  origen: 'origen',
  jugador: 'jugador',
  jugadorLibre: 'jugador-libre',
  asistenciaGol: 'asistencia-gol',
  cambiarJugador: 'cambiar-jugador',
  cambioSale: 'cambio-sale',
  cambioEntra: 'cambio-entra',
  confirmarJugadorAcademia: 'confirmar-jugador-academia',
  duplicado: 'duplicado',
  finTiempo: 'fin-tiempo',
  finPartido: PASO_FIN_PARTIDO_CARGA,
  goleadoresPost: 'goleadores-post',
  goleadoresPostLibre: 'goleadores-post-libre',
  tarjetasPost: 'tarjetas-post',
  tarjetasPostLibre: 'tarjetas-post-libre',
  tarjetasPostColor: 'tarjetas-post-color',
} as const;

const CLAVE_PARTIDO_ID = CLAVE_PARTIDO_ID_CARGA;
const CLAVE_PANEL = 'panelId';
const CLAVE_TIPO = 'tipoEvento';
const CLAVE_ORIGEN = 'origenEvento';
const CLAVE_JUGADOR_PENDIENTE = 'jugadorPendiente';
/** Solo durante un cambio: el id de quien sale, mientras se elige quien entra. */
const CLAVE_JUGADOR_SALE = 'jugadorSale';
/** El id de quien entra, cuando un cambio queda pendiente por posible duplicado. */
const CLAVE_JUGADOR_ENTRA_PENDIENTE = 'jugadorEntraPendiente';
/** El "➕ ... quedó agregado a la plantilla" que un alta deja pendiente de
 * mostrar si el evento resulta un posible duplicado. */
const CLAVE_NOTA_PENDIENTE = 'notaPendiente';
/** Mientras se confirma si un nombre nuevo es la misma persona que ya juega
 * en otro equipo de la academia: el nombre/dorsal escritos y el candidato. */
const CLAVE_PENDIENTE_NOMBRE = 'jugadorNombrePendiente';
const CLAVE_PENDIENTE_DORSAL = 'jugadorDorsalPendiente';
const CLAVE_CANDIDATO_ID = 'candidatoJugadorId';
const CLAVE_CANDIDATO_EQUIPO = 'candidatoEquipoNombre';
/** Nota efímera que el panel muestra una vez y descarta. */
const CLAVE_AVISO = 'aviso';
/** Líneas de bitácora todavía sin enviar, en camino al panel. */
const CLAVE_BITACORA = 'bitacora';
/** Confirmación temporal del gol propio mientras se ofrece agregar asistencia. */
const CLAVE_CONFIRMACION_GOL = 'confirmacionGol';
/** Último evento auto-asignado al arquero, disponible para reasignar con `[Cambiar jugador]`. */
const CLAVE_EVENTO_REASIGNABLE = 'eventoReasignableId';
/** Preserva si un evento pendiente de confirmar duplicado fue auto-asignado al arquero. */
const CLAVE_AUTO_ASIGNADO_PENDIENTE = 'autoAsignadoPendiente';

/** Eventos de arquero que se asignan directo si hay un único arquero en cancha. */
const EVENTOS_ARQUERO_AUTO: ReadonlySet<TipoEvento> = new Set<TipoEvento>([
  'atajada',
  'penal_atajado',
  'salida_centro',
]);

const PREFIJO_PARTIDO = 'pt:';
const ID_MODO_VIVO = 'md:vivo';
const ID_MODO_POST = 'md:post';
const ID_IR_A_TITULARES = 'md:titular';
const ID_POST_CORREGIR = 'pp:corregir';
const ID_POST_LISTO = 'pp:listo';

/** Lo que el panel tiene que contar cuando se vuelve a él desde un sub-paso. */
interface Novedad {
  aviso?: string;
  bitacora?: string[];
  eventoReasignableId?: string;
}

const BOTONES_MODO = [
  { id: ID_MODO_VIVO, texto: '🔴 En vivo' },
  { id: ID_MODO_POST, texto: '📝 Post partido' },
];

/**
 * Sin titular todavía no se puede ofrecer "En vivo" (es la única forma de
 * medir minutos jugados), pero "Post partido" no la necesita para nada —
 * carga goleadores y tarjetas sueltos, sin reloj. En vez de esconder el
 * camino a "En vivo" sin dar ninguna salida, este botón lleva directo a
 * elegirla; confirmada, se vuelve a este mismo paso, que ya ofrece las dos
 * opciones.
 */
const BOTONES_MODO_SIN_TITULAR = [
  { id: ID_IR_A_TITULARES, texto: '👥 Elegir titular' },
  { id: ID_MODO_POST, texto: '📝 Post partido' },
];

/**
 * Reentrada a un post partido. "✏️ Corregir" (quién jugó, borrar un
 * evento) solo en un partido reabierto: "Corregir todo" vuelve a cargar
 * goleadores y tarjetas, pero conserva a quiénes jugaron.
 */
function botonesPostReentrada(partido: Partido) {
  return [
    { id: ID_POST_CORREGIR, texto: 'Corregir todo' },
    ...(esCorregible(partido) ? [{ id: ID_CORREGIR, texto: '✏️ Corregir' }] : []),
    { id: ID_POST_LISTO, texto: 'Nada más' },
  ];
}

/**
 * Carga de eventos durante el partido (§4 y §5 del flujo).
 *
 * Cada interacción manda un mensaje nuevo — nunca se edita el anterior. La
 * bitácora de cada evento (una línea, la que un papá reenvía al grupo sin
 * esperar al resumen) se antepone al texto del propio panel en ese mismo
 * mensaje nuevo, así un evento sigue dejando un solo mensaje y no dos.
 */
@Injectable()
export class CargarFlujo {
  private readonly logger = new Logger(CargarFlujo.name);

  constructor(
    private readonly partidos: PartidosService,
    private readonly tiempos: TiemposService,
    private readonly eventos: EventosService,
    private readonly jugadores: JugadoresService,
    private readonly equipos: EquiposService,
    private readonly alineacion: AlineacionService,
    private readonly membresias: MembresiasService,
    private readonly resumen: ResumenService,
    @Optional() private readonly cachePartido?: CachePartidoVivoService,
    @Optional() private readonly colaEventos?: ColaEventosEnVivoService,
    @Optional() private readonly identidad?: IdentidadService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_CARGAR,
      pasoInicial: PASOS.equipo,
      pasos: [
        pasoSelectorEquipo(PASOS.equipo, this.membresias, {
          siguiente: PASOS.partido,
          rolMinimo: 'editor',
          pregunta: '¿De qué equipo?',
        }),
        this.pasoPartido(),
        this.pasoModo(),
        this.pasoTitulares(),
        this.pasoParticipantesPost(),
        this.pasoPanel(),
        this.pasoOrigen(),
        this.pasoJugador(),
        this.pasoJugadorLibre(),
        this.pasoAsistenciaGol(),
        this.pasoCambiarJugador(),
        this.pasoCambioSale(),
        this.pasoCambioEntra(),
        this.pasoConfirmarJugadorAcademia(),
        this.pasoDuplicado(),
        this.pasoFinTiempo(),
        this.pasoFinPartido(),
        pasoGoleadoresPost(
          PASOS.goleadoresPost,
          PASOS.goleadoresPostLibre,
          PASOS.tarjetasPost,
          this.jugadores,
          this.eventos,
          this.ganchosPostPartido(),
        ),
        pasoGoleadoresPostLibre(
          PASOS.goleadoresPostLibre,
          PASOS.goleadoresPost,
          this.jugadores,
          this.eventos,
          this.ganchosPostPartido(),
        ),
        pasoTarjetasPost(
          PASOS.tarjetasPost,
          PASOS.tarjetasPostLibre,
          PASOS.tarjetasPostColor,
          PASOS.finPartido,
          this.jugadores,
          this.ganchosPostPartido(),
        ),
        pasoTarjetasPostLibre(
          PASOS.tarjetasPostLibre,
          PASOS.tarjetasPostColor,
          this.jugadores,
          this.ganchosPostPartido(),
        ),
        pasoTarjetasPostColor(
          PASOS.tarjetasPostColor,
          PASOS.tarjetasPost,
          this.eventos,
          this.ganchosPostPartido(),
        ),
        ...pasosCorregir({
          eventos: this.eventos,
          alineacion: this.alineacion,
          jugadores: this.jugadores,
          ganchos: this.ganchosCorregir(),
        }),
      ],
    };
  }

  // --- Elegir el partido ------------------------------------------------

  private pasoPartido(): Paso {
    const botones = (abiertos: Partido[]) =>
      abiertos.map((p) => ({
        id: `${PREFIJO_PARTIDO}${p.id}`,
        texto: recortar(`${recortar(p.rival, 12)} · ${describirFecha(p.fecha)}`, 20),
      }));

    return {
      id: PASOS.partido,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const abiertos = await this.partidos.abiertosDe(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));

        if (abiertos.length === 0) {
          return {
            transicion: {
              tipo: 'finalizar',
              respuesta: {
                texto: 'Este equipo no tiene partidos abiertos. Crea uno con /nuevopartido.',
              },
            },
          };
        }

        // Con un solo partido abierto no hay nada que elegir, y un domingo ese
        // es el caso normal.
        if (abiertos.length === 1) {
          return { transicion: this.trasElegirPartido(ctx, abiertos[0]) };
        }

        return { respuesta: { texto: '¿A qué partido?', botones: botones(abiertos) } };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const abiertos = await this.partidos.abiertosDe(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const elegido = abiertos.find((p) => `${PREFIJO_PARTIDO}${p.id}` === seleccion);

        if (!elegido) {
          return {
            tipo: 'repetir',
            respuesta: { texto: 'Toca uno de los partidos:', botones: botones(abiertos) },
          };
        }

        return this.trasElegirPartido(ctx, elegido);
      },
    };
  }

  /** Cada comando entra por el mismo camino y sale hacia un paso distinto. */
  private trasElegirPartido(ctx: ContextoFlujo, partido: Partido): Transicion {
    const datos: DatosFlujo = {
      [CLAVE_PARTIDO_ID]: partido.id,
      [CLAVE_PANEL]: this.panelId(ctx),
    };

    switch (this.destino(ctx)) {
      case 'finalizar':
        return { tipo: 'ir', pasoId: PASOS.finPartido, datos };
      case 'deshacer':
        return { tipo: 'ir', pasoId: PASOS.panel, datos };
      default:
        return { tipo: 'ir', pasoId: PASOS.modo, datos };
    }
  }

  // --- Bifurcación por modo (§4) ----------------------------------------

  private pasoModo(): Paso {
    const preguntarModo = (hayTitulares: boolean): RespuestaBot => ({
      texto: '¿Vas a cargar en vivo o ya terminó el partido?',
      botones: hayTitulares ? BOTONES_MODO : BOTONES_MODO_SIN_TITULAR,
    });

    // 4c: reentrada a un partido ya cargado como post partido (RF-4.2). Se
    // muestra el resumen actual antes de dejar tocar nada: así no se pisa
    // por accidente algo que ya se cargó bien.
    const preguntarReentrada = async (
      ctx: ContextoFlujo,
      partido: Partido,
    ): Promise<RespuestaBot> => {
      const resumen = await this.resumen.generar(
        partido,
        leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Tu equipo'),
      );

      return {
        texto: [
          resumen,
          '',
          '¿Agregas o corriges algo? "Corregir todo" empieza de nuevo: goleadores y tarjetas.',
        ].join('\n'),
        botones: botonesPostReentrada(partido),
      };
    };

    return {
      id: PASOS.modo,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        await this.drenarColaDePartido(ctx);
        const partido = await this.partidoDe(ctx);

        if (!partido) return { transicion: this.partidoPerdido() };

        // 4d: cerrado.
        if (partido.estado === 'cerrado') {
          return { transicion: this.finalizarCon(this.textoPartidoCerrado()) };
        }

        if (partido.modoCarga === 'post_partido') {
          return { respuesta: await preguntarReentrada(ctx, partido) };
        }

        // 4b: ya está en vivo; no se vuelve a preguntar.
        if (partido.modoCarga === 'en_vivo') {
          return { transicion: this.irAlPanel(ctx, { aviso: await this.avisoEnCurso(partido) }) };
        }

        // 4a: sin modo definido. "Post partido" no necesita titular (carga
        // goleadores y tarjetas sueltos, sin reloj); "En vivo" sí, así que sin
        // titular ese botón se reemplaza por uno que lleva a elegirla.
        return { respuesta: preguntarModo(await this.alineacion.hayTitulares(partido.id)) };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const partido = await this.partidoDe(ctx);

        if (!partido) return this.partidoPerdido();

        if (partido.estado === 'cerrado') {
          return this.finalizarCon(this.textoPartidoCerrado());
        }

        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (partido.modoCarga === 'post_partido') {
          if (seleccion === ID_POST_LISTO) return this.finalizarCon('Listo, no cambié nada.');

          if (seleccion === ID_CORREGIR && esCorregible(partido)) {
            if (!(await this.esAdmin(ctx))) {
              const reentrada = await preguntarReentrada(ctx, partido);

              return {
                tipo: 'repetir',
                respuesta: { ...reentrada, texto: `${SOLO_ADMIN_CORREGIR}\n\n${reentrada.texto}` },
              };
            }

            return { tipo: 'ir', pasoId: PASOS_CORREGIR.menu, datos: this.datosPanel(ctx) };
          }

          if (seleccion !== ID_POST_CORREGIR) {
            return { tipo: 'repetir', respuesta: await preguntarReentrada(ctx, partido) };
          }

          if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

          await this.eventos.borrarEventosPostPartido(partido.id, ctx.usuarioId ?? '');

          // Si ya hay participantes elegidos (lo normal, desde que este paso
          // existe) se respetan y se va directo a corregir goleadores y
          // tarjetas. Un partido legado que nunca pasó por `participantesPost`
          // no tiene a quién respetar, así que primero hay que elegirlos.
          const yaHayParticipantes = await this.alineacion.hayTitulares(partido.id);

          return {
            tipo: 'ir',
            pasoId: yaHayParticipantes ? PASOS.goleadoresPost : PASOS.participantesPost,
            datos: this.datosPanel(ctx),
          };
        }

        if (seleccion === ID_MODO_POST) {
          if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

          const inicio = await this.tiempos.iniciarPostPartido(partido.id, ctx.usuarioId ?? '');

          if (inicio.tipo === 'no_existe') return this.partidoPerdido();

          if (inicio.tipo === 'cerrado' || inicio.tipo === 'ya_tiene_modo') {
            return this.finalizarCon(
              'Alguien cambió el partido mientras decidías; vuelve a intentar con /cargar.',
            );
          }

          // Sin esto, un partido cargado enteramente post partido solo suma
          // estadísticas para quien anotó o vio una tarjeta -- el resto de la
          // plantilla que jugó igual queda afuera del resumen y de /stats.
          return { tipo: 'ir', pasoId: PASOS.participantesPost, datos: this.datosPanel(ctx) };
        }

        if (seleccion === ID_IR_A_TITULARES) {
          if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

          return { tipo: 'ir', pasoId: PASOS.titulares, datos: this.datosPanel(ctx) };
        }

        if (seleccion !== ID_MODO_VIVO) {
          return {
            tipo: 'repetir',
            respuesta: preguntarModo(await this.alineacion.hayTitulares(partido.id)),
          };
        }

        if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

        // El botón "En vivo" solo se ofrece habiendo titular, pero puede que
        // el mensaje ya estuviera en pantalla de antes: `iniciarPartidoEnVivo`
        // revalida y, si ya no hay titular (no debería pasar), manda de vuelta
        // a elegirla en vez de arrancar en falso. Si dos personas tocan "En
        // vivo" a la vez, la que confirme después ve "ya_en_vivo" al llamar a
        // `iniciarEnVivo` y su elección se descarta sin drama — el mismo
        // criterio que ya usa el resto del partido.
        return this.iniciarPartidoEnVivo(ctx);
      },
    };
  }

  /**
   * Las opciones que comparten `pasoTitulares` y `pasoParticipantesPost`:
   * las dos son "elige de la plantilla a quiénes marco como parte de este
   * partido", solo cambia qué hacen con la elección al confirmar.
   *
   * Escribir "10, 7, 4" en vez de tocar quince botones — mismo criterio que
   * `resolverPorNombre` usa en el resto del bot: dorsal primero, nombre
   * exacto (sin mayúsculas) como respaldo. Se vuelve a pedir la plantilla en
   * cada visita (mismo patrón que `candidatosDe` en `plantilla.flujo.ts`:
   * recalcular en vez de guardar estado extra) porque hace falta el dato
   * real de cada jugador, no la etiqueta ya renderizada del botón.
   */
  private opcionesElegirDeLaPlantilla(
    pregunta: string,
  ): Pick<
    OpcionesSeleccionMultiple,
    | 'pregunta'
    | 'minimo'
    | 'sinOpciones'
    | 'obtenerOpciones'
    | 'interpretarTexto'
    | 'avisoTextoNoReconocido'
  > {
    return {
      pregunta,
      minimo: 1,
      sinOpciones: 'Este equipo no tiene jugadores cargados. Agrégalos con /plantilla primero.',
      obtenerOpciones: async (ctx) => {
        const plantilla = await this.jugadores.listar(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));

        return plantilla.map((j) => ({
          id: `${PREFIJO_JUGADOR}${j.id}`,
          texto: describirJugador(j),
        }));
      },
      interpretarTexto: async (ctx, texto) => {
        const plantilla = await this.jugadores.listar(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));
        const resultado = idsPorDorsalONombre(texto, plantilla);

        if (!resultado) return null;

        return {
          ids: resultado.ids.map((id) => `${PREFIJO_JUGADOR}${id}`),
          sinReconocer: resultado.sinReconocer,
        };
      },
      avisoTextoNoReconocido:
        'No reconocí a nadie ahí. Escribe los dorsales separados por coma (10, 7, 4) o toca los botones.',
    };
  }

  /** Elige la titular sin arrancar el partido; ver `pasoModo`. */
  private pasoTitulares(): Paso {
    return pasoSeleccionMultiple(PASOS.titulares, {
      ...this.opcionesElegirDeLaPlantilla(
        'Elige la titular. Toca a cada jugador, "Todos" si juega el plantel completo, o escribe los dorsales separados por coma (10, 7, 4). "Listo" cuando termines.',
      ),
      alConfirmar: async (ctx, elegidos) => {
        const partido = await this.partidoDe(ctx);

        if (!partido) return this.partidoPerdido();
        if (partido.estado === 'cerrado') return this.finalizarCon(this.textoPartidoCerrado());
        if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

        const titularesIds = elegidos.map((id) => id.slice(PREFIJO_JUGADOR.length));

        // Solo se guarda la titular; el partido arranca recién cuando se
        // elige el modo en el paso `modo`: elegir titular no debe arrancar
        // el partido por sí sola.
        await this.alineacion.guardarTitulares(partido.id, ctx.usuarioId ?? '', titularesIds);

        return { tipo: 'ir', pasoId: PASOS.modo, datos: this.datosPanel(ctx) };
      },
    });
  }

  /**
   * Quiénes jugaron un partido cargado post partido (RF-4.1).
   *
   * Post partido no tiene reloj ni cambios, así que a diferencia de
   * `pasoTitulares` esto no es "la titular" sino "todos los que jugaron en
   * algún momento" — pero se guarda en la misma tabla (`partido_titulares`,
   * vía `guardarTitulares`): es justo lo que `ResumenService` y las vistas
   * de `/stats` ya leen para saber quién participó, y sin esto un partido
   * cargado enteramente post partido solo sumaba estadísticas para quien
   * anotó o vio una tarjeta -- el resto de la plantilla que jugó quedaba
   * afuera. El mínimo de 1 (default de `pasoSeleccionMultiple`) es lo que
   * impide cargar goleadores y tarjetas sin nadie marcado como participante.
   */
  private pasoParticipantesPost(): Paso {
    return pasoSeleccionMultiple(PASOS.participantesPost, {
      ...this.opcionesElegirDeLaPlantilla(
        '¿Quiénes jugaron este partido? Toca a cada jugador, "Todos" si jugó el plantel completo, o escribe los dorsales separados por coma (10, 7, 4). "Listo" cuando termines.',
      ),
      // A diferencia de la titular, acá vale la pena el lugar que le saca a
      // un jugador visible: cargar post partido es más propenso a un toque
      // de más, y sin "Ninguno" corregirlo es destildar de a uno.
      mostrarNinguno: true,
      alConfirmar: async (ctx, elegidos) => {
        const partido = await this.partidoDe(ctx);

        if (!partido) return this.partidoPerdido();
        if (partido.estado === 'cerrado') return this.finalizarCon(this.textoPartidoCerrado());
        if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

        const idsJugadores = elegidos.map((id) => id.slice(PREFIJO_JUGADOR.length));

        await this.alineacion.guardarTitulares(partido.id, ctx.usuarioId ?? '', idsJugadores);

        return { tipo: 'ir', pasoId: PASOS.goleadoresPost, datos: this.datosPanel(ctx) };
      },
    });
  }

  private async iniciarPartidoEnVivo(ctx: ContextoFlujo): Promise<Transicion> {
    const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);
    const inicio = await this.tiempos.iniciarEnVivo(partidoId, ctx.usuarioId ?? '');

    if (inicio.tipo === 'no_existe') return this.partidoPerdido();

    if (inicio.tipo === 'cerrado') {
      return this.finalizarCon(
        'Alguien cerró el partido mientras elegías la titular; ya no se puede cargar.',
      );
    }

    // No debería pasar: el paso `modo` ya exige que haya titular antes de
    // ofrecer "En vivo". Defensivo, no un camino real.
    if (inicio.tipo === 'sin_titulares') {
      return { tipo: 'ir', pasoId: PASOS.titulares, datos: this.datosPanel(ctx) };
    }

    const aviso =
      inicio.tipo === 'iniciado'
        ? '▶️ Arrancó el Tiempo 1.'
        : await this.avisoEnCurso(inicio.partido);

    return this.irAlPanel(ctx, { aviso });
  }

  private async avisoEnCurso(partido: Partido): Promise<string> {
    const quien = await this.partidos.nombreDe(partido.iniciadoPor);

    return quien
      ? `Este partido ya está en vivo (lo inició ${quien}).`
      : 'Este partido ya está en vivo.';
  }

  // --- Panel de carga (§5) ----------------------------------------------

  private pasoPanel(): Paso {
    return {
      id: PASOS.panel,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        // `/deshacer` entra directo acá: deshace y muestra el panel resultante.
        // Se limpia el destino para que volver al panel no lo repita.
        if (this.destino(ctx) === 'deshacer') {
          ctx.datos[CLAVE_DESTINO] = 'cargar';

          const resultado = await this.deshacer(ctx);

          if ('fin' in resultado) return { transicion: resultado.fin };

          this.acumular(ctx, resultado);
        }

        const respuesta = await this.dibujarPanel(ctx);

        return respuesta ? { respuesta } : { transicion: this.partidoPerdido() };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const accion = await this.despacharAccionDePanel(ctx, seleccion);

        if (accion) return accion;

        if (seleccion === ID_CAMBIAR_JUGADOR) {
          const eventoId = leerTexto(ctx.datos, CLAVE_EVENTO_REASIGNABLE);

          if (!eventoId) return this.irAlPanel(ctx, {});

          return {
            tipo: 'ir',
            pasoId: PASOS.cambiarJugador,
            datos: { ...this.datosPanel(ctx), [CLAVE_EVENTO_REASIGNABLE]: eventoId },
          };
        }

        return this.irAlPanel(ctx, {});
      },
    };
  }

  /** Despacha botones de evento o control del panel (usado por `panel` y `asistenciaGol`). */
  private async despacharAccionDePanel(
    ctx: ContextoFlujo,
    seleccion: string,
  ): Promise<Transicion | null> {
    if (seleccion.startsWith(PREFIJO_EVENTO)) {
      return this.arrancarEvento(ctx, seleccion.slice(PREFIJO_EVENTO.length));
    }

    if (seleccion === ID_FINALIZAR_TIEMPO) {
      return { tipo: 'ir', pasoId: PASOS.finTiempo, datos: this.datosPanel(ctx) };
    }

    if (seleccion === ID_FINALIZAR_PARTIDO) {
      return { tipo: 'ir', pasoId: PASOS.finPartido, datos: this.datosPanel(ctx) };
    }

    if (seleccion === ID_DESHACER) {
      const resultado = await this.deshacer(ctx);

      return 'fin' in resultado ? resultado.fin : this.irAlPanel(ctx, resultado);
    }

    if (seleccion === ID_CORREGIR) {
      await this.drenarColaDePartido(ctx);
      const partido = await this.partidoDe(ctx);

      // Un callback viejo o armado a mano en un partido que nunca se
      // reabrió no entra: el botón solo se muestra en uno reabierto.
      if (!partido || !esCorregible(partido)) return this.irAlPanel(ctx, {});
      if (!(await this.esAdmin(ctx))) return this.irAlPanel(ctx, { aviso: SOLO_ADMIN_CORREGIR });

      return { tipo: 'ir', pasoId: PASOS_CORREGIR.menu, datos: this.datosPanel(ctx) };
    }

    if (seleccion === ID_RESUMEN) {
      return this.irAlPanel(ctx, { bitacora: [await this.textoResumen(ctx)] });
    }

    return null;
  }

  /** Toca un botón de evento: asegura que haya reloj y pregunta lo que falte. */
  private async arrancarEvento(ctx: ContextoFlujo, crudo: string): Promise<Transicion> {
    if (!esTipoDeEvento(crudo)) return this.irAlPanel(ctx, {});

    // Puede arrancar el reloj (RF-3.8), así que revalida antes de escribir.
    if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

    const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);
    const estadoCache = await this.cachePartido?.obtenerEstado(partidoId);
    let aviso = '';

    // Si la caché ya sabe que el partido está en progreso y con tiempo en curso,
    // evitamos abrir una transacción `FOR UPDATE` en cada toque de evento; la
    // guarda de partido cerrado se mantiene intacta al persistir el evento.
    if (!(
      estadoCache &&
      estadoCache.partido.estado === 'en_progreso' &&
      estadoCache.partido.tiempoEstado === 'en_curso'
    )) {
      const resultado = await this.tiempos.asegurarTiempoEnCurso(partidoId, ctx.usuarioId ?? '');

      if (resultado.tipo === 'no_existe') return this.partidoPerdido();

      if (resultado.tipo === 'cerrado') {
        return this.finalizarCon(
          'El partido se cerró mientras cargabas. Pídele a un admin /reabrir.',
        );
      }

      // RF-3.8: durante un partido nadie se acuerda de tocar "Iniciar Tiempo 2"
      // antes de cargar el gol que acaba de pasar.
      aviso =
        resultado.tipo === 'en_curso' && resultado.recienIniciado
          ? `▶️ Se inició el Tiempo ${resultado.partido.tiempoActual} automáticamente.`
          : '';
    }

    const datos: DatosFlujo = {
      ...this.datosPanel(ctx),
      [CLAVE_TIPO]: crudo,
      [CLAVE_AVISO]: aviso,
      // Se limpia acá y no al volver al panel: es lo único que hace que un
      // evento normal después de un cambio no herede "quién sale" del cambio
      // anterior. `pasoCambioSale` lo vuelve a poner si corresponde.
      [CLAVE_JUGADOR_SALE]: '',
    };

    if (crudo === 'cambio') {
      return { tipo: 'ir', pasoId: PASOS.cambioSale, datos };
    }

    if (admiteEquipoRival(crudo)) {
      return { tipo: 'ir', pasoId: PASOS.origen, datos };
    }

    // Atajo 3: si el evento es de arquero y solo hay 1 arquero en cancha,
    // se registra directo a él y se ofrece `[Cambiar jugador]` en el panel
    // por si fue un defensa quien la sacó.
    if (EVENTOS_ARQUERO_AUTO.has(crudo)) {
      const { enCancha } = await this.particionEnCancha(ctx);
      const arqueros = enCancha.filter((j) => j.posicion === 'arquero');

      if (arqueros.length === 1) {
        ctx.datos[CLAVE_TIPO] = crudo;
        ctx.datos[CLAVE_ORIGEN] = 'propio';
        ctx.datos[CLAVE_AVISO] = aviso;
        ctx.datos[CLAVE_JUGADOR_SALE] = '';

        return this.registrar(ctx, {
          jugadorId: arqueros[0].id,
          equipoOrigen: 'propio',
          autoAsignado: true,
        });
      }
    }

    return { tipo: 'ir', pasoId: PASOS.jugador, datos: { ...datos, [CLAVE_ORIGEN]: 'propio' } };
  }

  // --- ¿De qué equipo? --------------------------------------------------

  private pasoOrigen(): Paso {
    const pregunta = (ctx: ContextoFlujo, partido: Partido): RespuestaBot => ({
      texto: this.conAviso(ctx, '¿De qué equipo?'),
      botones: botonesDeOrigen(
        leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Nosotros'),
        partido.rival,
      ),
    });

    return {
      id: PASOS.origen,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const estado = await this.obtenerEstadoVivo(leerTexto(ctx.datos, CLAVE_PARTIDO_ID));

        return estado
          ? { respuesta: pregunta(ctx, estado.partido) }
          : { transicion: this.partidoPerdido() };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const estado = await this.obtenerEstadoVivo(leerTexto(ctx.datos, CLAVE_PARTIDO_ID));

        if (!estado) return this.partidoPerdido();

        const origen = origenDesdeBoton(ctx.mensaje.seleccionId ?? '');

        if (!origen) return { tipo: 'repetir', respuesta: pregunta(ctx, estado.partido) };

        // El rival no tiene plantilla cargada: no hay a quién elegir.
        if (origen === 'rival') {
          return this.registrar(ctx, { equipoOrigen: 'rival', jugadorId: null });
        }

        return {
          tipo: 'ir',
          pasoId: PASOS.jugador,
          datos: { ...this.datosPanel(ctx), [CLAVE_ORIGEN]: 'propio' },
        };
      },
    };
  }

  // --- ¿Quién? ----------------------------------------------------------

  private pasoJugador(): Paso {
    // Un gol sin ficha se registra igual, porque si no el marcador no cuadra.
    // Una tarjeta sin jugador no le suma a nadie y solo ensucia el historial.
    const admiteSinFicha = (ctx: ContextoFlujo): boolean => {
      const tipo = leerTexto(ctx.datos, CLAVE_TIPO);

      return esTipoDeEvento(tipo) && admiteEquipoRival(tipo);
    };

    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => {
      const tipo = leerTexto(ctx.datos, CLAVE_TIPO);
      const origen = leerTexto(ctx.datos, CLAVE_ORIGEN);
      const esGolPropio = esTipoDeEvento(tipo) && esGol(tipo) && origen !== 'rival';
      const { enCancha } = await this.particionEnCancha(ctx);
      const botones = [];

      // Atajo 1: al tocar `⚽ Gol`, la primera fila ofrece los subtipos
      // `[Penal]` y `[Tiro libre]`; tocar directo al jugador guarda `gol` normal.
      if (esGolPropio) {
        botones.push(
          { id: ID_GOL_PENAL, texto: tipo === 'gol_penal' ? '✅ Penal' : 'Penal' },
          {
            id: ID_GOL_TIRO_LIBRE,
            texto: tipo === 'gol_tiro_libre' ? '✅ Tiro libre' : 'Tiro libre',
          },
        );
      }

      botones.push(
        ...botonesDeOpciones(
          enCancha.map((j) => ({
            id: `${PREFIJO_JUGADOR}${j.id}`,
            texto: etiquetaBotonJugador(j),
          })),
        ),
      );

      botones.push({ id: ID_JUGADOR_OTRO, texto: 'Otro jugador' });

      if (admiteSinFicha(ctx)) {
        botones.push({ id: ID_JUGADOR_SIN_IDENTIFICAR, texto: 'Sin identificar' });
      }

      const pregunta =
        tipo === 'asistencia'
          ? '¿Quién dio la asistencia?'
          : tipo === 'gol_penal'
            ? '¿Quién anotó el penal?'
            : tipo === 'gol_tiro_libre'
              ? '¿Quién anotó el tiro libre?'
              : '¿Quién?';

      return {
        texto: this.conAviso(ctx, pregunta),
        botones,
        columnas: 2 as const,
      };
    };

    return {
      id: PASOS.jugador,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => ({
        respuesta: await preguntar(ctx),
      }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const tipoActual = leerTexto(ctx.datos, CLAVE_TIPO);

        if (
          (seleccion === ID_GOL_PENAL || seleccion === ID_GOL_TIRO_LIBRE) &&
          esTipoDeEvento(tipoActual) &&
          esGol(tipoActual)
        ) {
          const elegido: TipoEvento = seleccion === ID_GOL_PENAL ? 'gol_penal' : 'gol_tiro_libre';

          ctx.datos[CLAVE_TIPO] = tipoActual === elegido ? 'gol' : elegido;

          return {
            tipo: 'repetir',
            respuesta: {
              ...(await preguntar(ctx)),
              editarMensajeId: ctx.mensaje.mensajeOrigenId,
            },
          };
        }

        if (seleccion === ID_JUGADOR_OTRO) {
          return { tipo: 'ir', pasoId: PASOS.jugadorLibre, datos: this.datosPanel(ctx) };
        }

        if (seleccion === ID_JUGADOR_SIN_IDENTIFICAR) {
          return this.registrar(ctx, { jugadorId: null });
        }

        if (seleccion.startsWith(PREFIJO_JUGADOR)) {
          return this.registrar(ctx, { jugadorId: seleccion.slice(PREFIJO_JUGADOR.length) });
        }

        // Escribir el nombre también sirve, y es más rápido que buscarlo entre
        // veinte botones.
        const escrito = ctx.mensaje.texto?.trim();

        if (escrito) return this.resolverPorNombre(ctx, escrito);

        return { tipo: 'repetir', respuesta: await preguntar(ctx) };
      },
    };
  }

  private pasoJugadorLibre(): Paso {
    return {
      id: PASOS.jugadorLibre,

      entrar: () =>
        Promise.resolve({
          respuesta: { texto: 'Escribe el nombre (y el dorsal si quieres): Jacob, 10' },
        }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const escrito = ctx.mensaje.texto?.trim();

        if (!escrito) return { tipo: 'repetir', respuesta: { texto: 'Necesito un nombre.' } };

        return this.resolverPorNombre(ctx, escrito);
      },
    };
  }

  /**
   * Atajo 2: inmediatamente después de guardar un gol propio, ofrece agregar la
   * asistencia en 1 toque o seguir sin asistencia.
   */
  private pasoAsistenciaGol(): Paso {
    const preguntar = (ctx: ContextoFlujo): RespuestaBot => ({
      texto: leerTexto(ctx.datos, CLAVE_CONFIRMACION_GOL, '⚽ Gol registrado.'),
      botones: [
        { id: ID_AGREGAR_ASISTENCIA, texto: '+ Agregar asistencia' },
        { id: ID_SIN_ASISTENCIA, texto: 'Sin asistencia' },
      ],
      columnas: 2,
    });

    return {
      id: PASOS.asistenciaGol,

      entrar: (ctx: ContextoFlujo) => Promise.resolve({ respuesta: preguntar(ctx) }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_AGREGAR_ASISTENCIA) {
          return {
            tipo: 'ir',
            pasoId: PASOS.jugador,
            datos: {
              ...this.datosPanel(ctx),
              [CLAVE_TIPO]: 'asistencia',
              [CLAVE_ORIGEN]: 'propio',
              [CLAVE_AVISO]: '',
              [CLAVE_JUGADOR_SALE]: '',
              [CLAVE_CONFIRMACION_GOL]: '',
            },
          };
        }

        if (seleccion === ID_SIN_ASISTENCIA) {
          return this.irAlPanel(ctx, { aviso: '' });
        }

        const accionPanel = await this.despacharAccionDePanel(ctx, seleccion);

        if (accionPanel) return accionPanel;

        return { tipo: 'repetir', respuesta: preguntar(ctx) };
      },
    };
  }

  /**
   * Atajo 3 (corrección): reasigna a otro jugador en cancha el último evento
   * auto-asignado al arquero (p. ej. si un defensa la sacó sobre la línea).
   */
  private pasoCambiarJugador(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => {
      const { enCancha } = await this.particionEnCancha(ctx);
      const botones = botonesDeOpciones(
        enCancha.map((j) => ({
          id: `${PREFIJO_JUGADOR}${j.id}`,
          texto: etiquetaBotonJugador(j),
        })),
      );

      botones.push({ id: ID_NO, texto: 'Cancelar' });

      return { texto: '¿A qué jugador se lo asignamos?', botones, columnas: 2 as const };
    };

    return {
      id: PASOS.cambiarJugador,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => ({
        respuesta: await preguntar(ctx),
      }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_NO) return this.irAlPanel(ctx, { aviso: '' });

        if (!seleccion.startsWith(PREFIJO_JUGADOR)) {
          return { tipo: 'repetir', respuesta: await preguntar(ctx) };
        }

        if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

        const jugadorId = seleccion.slice(PREFIJO_JUGADOR.length);
        const { enCancha } = await this.particionEnCancha(ctx);

        if (!enCancha.some((j) => j.id === jugadorId)) {
          return { tipo: 'repetir', respuesta: await preguntar(ctx) };
        }

        const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);
        const eventoId = leerTexto(ctx.datos, CLAVE_EVENTO_REASIGNABLE);

        // Barrera: garantiza que el evento optimista ya existe en Postgres antes de reasignarlo.
        await this.colaEventos?.drenar(partidoId);
        const resultado = await this.eventos.reasignarJugador(partidoId, eventoId, jugadorId);

        if (resultado.tipo === 'no_existe') return this.partidoPerdido();
        if (resultado.tipo === 'partido_cerrado') {
          return this.finalizarCon(this.textoPartidoCerrado());
        }
        if (resultado.tipo === 'jugador_invalido') {
          return { tipo: 'repetir', respuesta: await preguntar(ctx) };
        }
        if (resultado.tipo === 'ya_no_esta') {
          return this.irAlPanel(ctx, { aviso: 'Ese evento ya no está disponible para cambiar.' });
        }

        const partido = await this.partidoDe(ctx);
        const linea = lineaDeBitacora(
          resultado.evento,
          resultado.marcador,
          leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Nosotros'),
          partido?.rival ?? 'el rival',
        );

        return this.irAlPanel(ctx, {
          aviso: '',
          bitacora: [`✏️ Reasignado: ${linea}`],
        });
      },
    };
  }

  // --- Cambio: quién sale, quién entra -----------------------------------

  private pasoCambioSale(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => {
      const { enCancha } = await this.particionEnCancha(ctx);
      const botones = botonesDeOpciones(
        enCancha.map((j) => ({
          id: `${PREFIJO_JUGADOR}${j.id}`,
          texto: etiquetaBotonJugador(j),
        })),
      );

      return { texto: this.conAviso(ctx, '¿Quién sale?'), botones, columnas: 2 as const };
    };

    return {
      id: PASOS.cambioSale,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => ({
        respuesta: await preguntar(ctx),
      }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (!seleccion.startsWith(PREFIJO_JUGADOR)) {
          return { tipo: 'repetir', respuesta: await preguntar(ctx) };
        }

        return {
          tipo: 'ir',
          pasoId: PASOS.cambioEntra,
          datos: {
            ...this.datosPanel(ctx),
            [CLAVE_JUGADOR_SALE]: seleccion.slice(PREFIJO_JUGADOR.length),
          },
        };
      },
    };
  }

  private pasoCambioEntra(): Paso {
    // La banca no admite "Sin identificar": un cambio siempre necesita saber
    // quién entra.
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => {
      const { banca } = await this.particionEnCancha(ctx);
      const botones = botonesDeOpciones(
        banca.map((j) => ({
          id: `${PREFIJO_JUGADOR}${j.id}`,
          texto: etiquetaBotonJugador(j),
        })),
      );

      botones.push({ id: ID_JUGADOR_OTRO, texto: 'Otro jugador' });

      return { texto: this.conAviso(ctx, '¿Quién entra?'), botones, columnas: 2 as const };
    };

    return {
      id: PASOS.cambioEntra,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => ({
        respuesta: await preguntar(ctx),
      }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_JUGADOR_OTRO) {
          return { tipo: 'ir', pasoId: PASOS.jugadorLibre, datos: this.datosPanel(ctx) };
        }

        if (seleccion.startsWith(PREFIJO_JUGADOR)) {
          return this.registrarCambio(ctx, seleccion.slice(PREFIJO_JUGADOR.length));
        }

        const escrito = ctx.mensaje.texto?.trim();

        if (escrito) return this.resolverPorNombre(ctx, escrito);

        return { tipo: 'repetir', respuesta: await preguntar(ctx) };
      },
    };
  }

  private registrarCambio(ctx: ContextoFlujo, entraId: string, nota?: string): Promise<Transicion> {
    const saleId = leerTexto(ctx.datos, CLAVE_JUGADOR_SALE);

    return this.registrar(ctx, { jugadorId: saleId, jugadorEntraId: entraId, nota });
  }

  /**
   * Busca al jugador por nombre y, si no está en la plantilla, lo da de alta.
   *
   * Es lo que hace falta al borde de la cancha: aparece un chico que nadie
   * cargó y el evento no puede esperar a que alguien edite la plantilla.
   *
   * Con un cambio a medio cargar (`CLAVE_JUGADOR_SALE` puesto), lo que se
   * resuelve es quien entra, no un jugador cualquiera — y ahí "en cancha" se
   * respeta al revés: alguien que ya está jugando no puede "entrar" de nuevo,
   * ni siquiera el mismo que sale (eso además lo rechazaría el check de la
   * base, pero acá se avisa claro antes de intentarlo).
   */
  private async resolverPorNombre(ctx: ContextoFlujo, texto: string): Promise<Transicion> {
    // Puede terminar dando de alta un jugador o sumándolo a la cancha:
    // revalida antes de escribir nada, como el resto de los caminos de carga.
    if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
    const parseado = parsearJugador(texto);

    if (!parseado) {
      return {
        tipo: 'repetir',
        respuesta: { texto: 'No entendí el nombre. Escríbelo así: Jacob, 10' },
      };
    }

    const saleId = leerTexto(ctx.datos, CLAVE_JUGADOR_SALE);
    const { enCancha, banca, hayTitular } = await this.particionEnCancha(ctx);
    const buscado = parseado.nombre.trim().toLowerCase();
    const yaEnCancha = enCancha.find((j) => j.nombre.toLowerCase() === buscado);

    if (saleId) {
      // Quien sale sigue "en cancha" hasta que este cambio se registre, así
      // que escribir su propio nombre también cae acá: no hay forma válida
      // de que alguien que ya está jugando "entre" de nuevo.
      if (yaEnCancha) {
        return {
          tipo: 'repetir',
          respuesta: { texto: `${yaEnCancha.nombre} ya está en cancha.` },
        };
      }

      return this.resolverJugadorNuevo(ctx, equipoId, parseado, (jugador, nota) =>
        this.registrarCambio(ctx, jugador.id, nota),
      );
    }

    const enBanca = banca.find((j) => j.nombre.toLowerCase() === buscado);

    // Alguien que hoy está en la banca no puede anotar ni recibir tarjeta:
    // sin este freno, el minuto jugado que la titular existe para medir
    // dejaría de ser confiable.
    if (enBanca) {
      return {
        tipo: 'repetir',
        respuesta: { texto: `${enBanca.nombre} no está en cancha ahora mismo.` },
      };
    }

    if (yaEnCancha) return this.registrar(ctx, { jugadorId: yaEnCancha.id });

    return this.resolverJugadorNuevo(ctx, equipoId, parseado, async (jugador, nota) => {
      // Recién creado (o vinculado): si el partido ya tiene titular, se suma
      // a la cancha ahí mismo — si puede anotar, tiene que poder aparecer en
      // los próximos eventos también.
      if (hayTitular) {
        await this.alineacion.agregarSiHaceFalta(
          leerTexto(ctx.datos, CLAVE_PARTIDO_ID),
          jugador.id,
          ctx.usuarioId ?? '',
        );
      }

      return this.registrar(ctx, { jugadorId: jugador.id, nota });
    });
  }

  /**
   * Un nombre que no está en la plantilla de este equipo: busca primero entre
   * los inactivos del mismo equipo (para no duplicar a alguien dado de baja,
   * igual que siempre), y si tampoco está ahí, busca en el resto de la
   * academia antes de crear una ficha sin relación.
   *
   * Encontrar un candidato en otro equipo no fusiona nada en silencio — dos
   * chicos distintos pueden llamarse igual — así que pasa por una
   * confirmación (`pasoConfirmarJugadorAcademia`) antes de decidir. `continuar`
   * es lo que sigue una vez resuelto el jugador (registrar el evento o el
   * cambio), y es la misma función tanto si se resuelve acá de una como si
   * se resuelve después de confirmar.
   *
   * Con más de un candidato del mismo nombre en la academia no hay forma
   * segura de elegir uno solo sin preguntar por los dos a la vez —y este
   * flujo en vivo solo pregunta por uno—, así que se trata como si no
   * hubiera ninguno: se crea sin vínculo, y queda para vincular a mano
   * después con `/plantilla` → "Ya juega en otro equipo", que sí lista a
   * todos los candidatos para elegir.
   */
  private async resolverJugadorNuevo(
    ctx: ContextoFlujo,
    equipoId: string,
    parseado: JugadorParseado,
    continuar: (jugador: Jugador, nota?: string) => Promise<Transicion>,
  ): Promise<Transicion> {
    const existente = await this.jugadores.buscarEnEquipo(equipoId, parseado);

    // Un niño inactivo en la academia no juega ni suma: se activa en /ninos
    // (y ese mes se cobra). Escribir su nombre no es un atajo.
    if (existente?.inactivoEnAcademia) {
      return {
        tipo: 'repetir',
        respuesta: {
          texto: textosJugadores.cargarPlantilla.inactivoEnAcademia(describirJugador(existente)),
        },
      };
    }

    if (existente) return continuar(existente);

    const candidatos = await candidatosDeEquipo(
      this.equipos,
      this.jugadores,
      equipoId,
      parseado.nombre,
    );

    if (candidatos.length === 1) {
      const candidato = candidatos[0];

      return {
        tipo: 'ir',
        pasoId: PASOS.confirmarJugadorAcademia,
        datos: {
          ...this.datosPanel(ctx),
          [CLAVE_PENDIENTE_NOMBRE]: parseado.nombre,
          [CLAVE_PENDIENTE_DORSAL]: parseado.dorsal !== undefined ? String(parseado.dorsal) : '',
          [CLAVE_CANDIDATO_ID]: candidato.jugadorId,
          [CLAVE_CANDIDATO_EQUIPO]: candidato.equipoNombre,
        },
      };
    }

    const jugador = await this.jugadores.crearConDorsalSiLibre(equipoId, parseado);

    return continuar(jugador, `➕ ${describirJugador(jugador)} quedó agregado a la plantilla.`);
  }

  /** ¿Es la misma persona que ya juega en otro equipo de la academia? */
  private pasoConfirmarJugadorAcademia(): Paso {
    const preguntar = (ctx: ContextoFlujo): RespuestaBot => ({
      texto: `¿Es el mismo ${leerTexto(ctx.datos, CLAVE_PENDIENTE_NOMBRE)} que ya juega en ${leerTexto(ctx.datos, CLAVE_CANDIDATO_EQUIPO)}?`,
      botones: [
        { id: ID_SI, texto: 'Sí, es él' },
        { id: ID_NO, texto: 'No, es otro' },
      ],
    });

    return {
      id: PASOS.confirmarJugadorAcademia,

      entrar: (ctx: ContextoFlujo) => Promise.resolve({ respuesta: preguntar(ctx) }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion !== ID_SI && seleccion !== ID_NO) {
          return { tipo: 'repetir', respuesta: preguntar(ctx) };
        }

        if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

        const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
        const dorsalTexto = leerTexto(ctx.datos, CLAVE_PENDIENTE_DORSAL);
        const parseado: JugadorParseado = {
          nombre: leerTexto(ctx.datos, CLAVE_PENDIENTE_NOMBRE),
          dorsal: dorsalTexto ? Number(dorsalTexto) : undefined,
        };

        let jugador: Jugador;
        let nota: string;

        if (seleccion === ID_SI) {
          jugador = await this.jugadores.vincularNuevoEquipo(
            equipoId,
            parseado,
            leerTexto(ctx.datos, CLAVE_CANDIDATO_ID),
          );
          nota = textosJugadores.agregar.vinculado(
            jugador.nombre,
            leerTexto(ctx.datos, CLAVE_CANDIDATO_EQUIPO),
          );
        } else {
          jugador = await this.jugadores.crearConDorsalSiLibre(equipoId, parseado);
          nota = `➕ ${describirJugador(jugador)} quedó agregado a la plantilla.`;
        }

        const saleId = leerTexto(ctx.datos, CLAVE_JUGADOR_SALE);

        if (saleId) return this.registrarCambio(ctx, jugador.id, nota);

        const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);
        const idsEnCancha = await this.alineacion.enCanchaDe(partidoId);

        if (idsEnCancha.size > 0) {
          await this.alineacion.agregarSiHaceFalta(partidoId, jugador.id, ctx.usuarioId ?? '');
        }

        return this.registrar(ctx, { jugadorId: jugador.id, nota });
      },
    };
  }

  /**
   * Divide la plantilla entre quienes están en cancha y quienes están en la
   * banca, según la titular más los cambios ya cargados.
   *
   * Sin titular todavía —un partido legado, que arrancó antes de que este
   * gate existiera— no hay nada que filtrar: se cae a la plantilla completa
   * como "en cancha", igual que se comportaba antes de este cambio.
   */
  private async particionEnCancha(
    ctx: ContextoFlujo,
  ): Promise<{ enCancha: Jugador[]; banca: Jugador[]; hayTitular: boolean }> {
    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
    const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);

    const [plantillaCache, enCanchaCache] = await Promise.all([
      this.cachePartido?.obtenerPlantilla(equipoId) ?? Promise.resolve(null),
      this.cachePartido?.obtenerEnCancha(partidoId) ?? Promise.resolve(null),
    ]);

    const [plantilla, idsEnCancha] = await Promise.all([
      plantillaCache
        ? Promise.resolve(plantillaCache)
        : this.jugadores.listar(equipoId).then(async (lista) => {
            await this.cachePartido?.guardarPlantilla(equipoId, lista);
            return lista;
          }),
      enCanchaCache
        ? Promise.resolve(enCanchaCache)
        : this.alineacion.enCanchaDe(partidoId).then(async (ids) => {
            await this.cachePartido?.guardarEnCancha(partidoId, ids);
            return ids;
          }),
    ]);

    if (idsEnCancha.size === 0) {
      return { enCancha: plantilla, banca: [], hayTitular: false };
    }

    return {
      enCancha: plantilla.filter((j) => idsEnCancha.has(j.id)),
      banca: plantilla.filter((j) => !idsEnCancha.has(j.id)),
      hayTitular: true,
    };
  }

  // --- Registro y duplicados --------------------------------------------

  private async registrar(
    ctx: ContextoFlujo,
    opciones: {
      jugadorId: string | null;
      jugadorEntraId?: string;
      equipoOrigen?: 'propio' | 'rival';
      forzar?: boolean;
      nota?: string;
      autoAsignado?: boolean;
    },
  ): Promise<Transicion> {
    if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

    const tipo = leerTexto(ctx.datos, CLAVE_TIPO);

    if (!esTipoDeEvento(tipo)) return this.irAlPanel(ctx, {});

    const equipoOrigen =
      opciones.equipoOrigen ??
      (leerTexto(ctx.datos, CLAVE_ORIGEN) === 'rival' ? 'rival' : 'propio');
    const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);
    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
    const equipoNombre = leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Nosotros');

    const solicitud: SolicitudEvento = {
      partidoId,
      tipo,
      equipoOrigen,
      jugadorId: opciones.jugadorId,
      jugadorEntraId: opciones.jugadorEntraId ?? null,
      reportadoPor: ctx.usuarioId ?? '',
      forzar: opciones.forzar,
    };

    // Opción B: guardado optimista en segundo plano cuando hay snapshot
    // caliente del partido en vivo (0 ms de Postgres bloqueando la respuesta).
    const optimista = await this.intentarRegistroOptimista(ctx, solicitud, equipoId, equipoNombre);

    const resultado = optimista ?? (await this.eventos.registrar(solicitud));

    if (resultado.tipo === 'no_existe') return this.partidoPerdido();

    if (resultado.tipo === 'partido_cerrado') {
      return this.finalizarCon('El partido se cerró mientras cargabas; no guardé el evento.');
    }

    if (resultado.tipo === 'posible_duplicado') {
      const estado = await this.obtenerEstadoVivo(partidoId);

      return {
        tipo: 'ir',
        pasoId: PASOS.duplicado,
        datos: {
          ...this.datosPanel(ctx),
          [CLAVE_TIPO]: tipo,
          [CLAVE_ORIGEN]: equipoOrigen,
          [CLAVE_JUGADOR_PENDIENTE]: opciones.jugadorId ?? '',
          [CLAVE_JUGADOR_ENTRA_PENDIENTE]: opciones.jugadorEntraId ?? '',
          [CLAVE_NOTA_PENDIENTE]: opciones.nota ?? '',
          [CLAVE_AUTO_ASIGNADO_PENDIENTE]: opciones.autoAsignado ? '1' : '',
          [CLAVE_AVISO]: avisoDeDuplicado(
            resultado.reciente,
            segundosDesde(resultado.reciente.creadoEn),
            equipoNombre,
            estado?.partido.rival ?? 'el rival',
          ),
        },
      };
    }

    if (!optimista) {
      await this.cachePartido?.actualizarPartido(resultado.partido);
    }

    const linea = lineaDeBitacora(
      resultado.evento,
      resultado.marcador,
      equipoNombre,
      resultado.partido.rival,
    );
    const confirmacion = opciones.nota ? `${linea}\n${opciones.nota}` : linea;

    // Atajo 2: tras guardar un gol del equipo propio, ofrecer agregar la
    // asistencia directamente en la confirmación.
    if (equipoOrigen === 'propio' && esGol(resultado.evento.tipo)) {
      const avisoPrevio = leerTexto(ctx.datos, CLAVE_AVISO);

      return {
        tipo: 'ir',
        pasoId: PASOS.asistenciaGol,
        datos: {
          ...this.datosPanel(ctx),
          [CLAVE_AVISO]: '',
          [CLAVE_CONFIRMACION_GOL]: [avisoPrevio, confirmacion].filter(Boolean).join('\n'),
        },
      };
    }

    return this.irAlPanel(ctx, {
      aviso: opciones.autoAsignado ? undefined : '',
      bitacora: [confirmacion],
      eventoReasignableId: opciones.autoAsignado ? resultado.evento.id : undefined,
    });
  }

  private async intentarRegistroOptimista(
    ctx: ContextoFlujo,
    solicitud: SolicitudEvento,
    equipoId: string,
    equipoNombre: string,
  ) {
    if (!this.colaEventos?.modoAsincrono || !this.cachePartido?.activa) return null;

    const estado = await this.cachePartido.obtenerEstado(solicitud.partidoId);

    if (!estado || estado.partido.estado !== 'en_progreso') return null;

    let jugador: Jugador | null = null;
    let jugadorEntra: Jugador | null = null;

    if (solicitud.jugadorId || solicitud.jugadorEntraId) {
      const plantilla = await this.cachePartido.obtenerPlantilla(equipoId);

      if (!plantilla) return null;

      if (solicitud.jugadorId) {
        jugador = plantilla.find((j) => j.id === solicitud.jugadorId) ?? null;
        if (!jugador) return null;
      }

      if (solicitud.jugadorEntraId) {
        jugadorEntra = plantilla.find((j) => j.id === solicitud.jugadorEntraId) ?? null;
        if (!jugadorEntra) return null;
      }
    }

    const reportanteNombre =
      this.identidad?.nombreEnCache(ctx.usuarioId ?? '') ?? ctx.mensaje.nombre ?? 'Editor';

    return this.colaEventos.registrarOptimista({
      solicitud,
      estado,
      jugador: jugador
        ? {
            id: jugador.id,
            nombre: jugador.nombre,
            dorsal: jugador.dorsal,
            posicion: jugador.posicion,
          }
        : null,
      jugadorEntra: jugadorEntra
        ? { id: jugadorEntra.id, nombre: jugadorEntra.nombre, dorsal: jugadorEntra.dorsal }
        : null,
      reportanteNombre,
      equipoNombre,
      destinoAviso: { canal: ctx.mensaje.canal, chatId: ctx.mensaje.chatId },
    });
  }

  private pasoDuplicado(): Paso {
    const preguntar = (ctx: ContextoFlujo): RespuestaBot => ({
      texto: leerTexto(ctx.datos, CLAVE_AVISO),
      botones: [
        { id: ID_ES_OTRO, texto: 'Es otro' },
        { id: ID_YA_ESTABA, texto: 'Ya estaba' },
      ],
    });

    return {
      id: PASOS.duplicado,

      entrar: (ctx: ContextoFlujo) => Promise.resolve({ respuesta: preguntar(ctx) }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        // El alta pendiente (si la hubo) ya pasó, dupliquen o no: si no se
        // avisa acá, el jugador queda en la plantilla sin que nadie se entere.
        const nota = leerTexto(ctx.datos, CLAVE_NOTA_PENDIENTE);

        if (seleccion === ID_YA_ESTABA) {
          const linea = nota ? `Listo, no lo dupliqué.\n${nota}` : 'Listo, no lo dupliqué.';

          return this.irAlPanel(ctx, { aviso: '', bitacora: [linea] });
        }

        if (seleccion !== ID_ES_OTRO) {
          return { tipo: 'repetir', respuesta: preguntar(ctx) };
        }

        const pendiente = leerTexto(ctx.datos, CLAVE_JUGADOR_PENDIENTE);
        const entraPendiente = leerTexto(ctx.datos, CLAVE_JUGADOR_ENTRA_PENDIENTE);
        const autoAsignado = leerTexto(ctx.datos, CLAVE_AUTO_ASIGNADO_PENDIENTE) === '1';

        return this.registrar(ctx, {
          jugadorId: pendiente || null,
          jugadorEntraId: entraPendiente || undefined,
          forzar: true,
          nota: nota || undefined,
          autoAsignado,
        });
      },
    };
  }

  // --- Tiempos ----------------------------------------------------------

  private pasoFinTiempo(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot | null> => {
      const partido = await this.partidoDe(ctx);

      if (!partido) return null;

      const contexto = await this.tiempos.contextoDeCarga(partido);

      return {
        texto:
          partido.tiempoEstado === 'en_curso'
            ? `¿Confirmas que finalizó el Tiempo ${partido.tiempoActual}? (min ${describirMinuto(contexto.minuto)})`
            : `¿Arrancamos el Tiempo ${partido.tiempoActual + 1}?`,
        botones: [
          { id: ID_SI, texto: 'Sí' },
          { id: ID_NO, texto: 'Todavía no' },
        ],
      };
    };

    return {
      id: PASOS.finTiempo,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const respuesta = await preguntar(ctx);

        return respuesta ? { respuesta } : { transicion: this.partidoPerdido() };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_NO) return this.irAlPanel(ctx, { aviso: '' });

        if (seleccion !== ID_SI) {
          const respuesta = await preguntar(ctx);

          return respuesta ? { tipo: 'repetir', respuesta } : this.partidoPerdido();
        }

        if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

        await this.drenarColaDePartido(ctx);

        const partido = await this.partidoDe(ctx);

        if (!partido) return this.partidoPerdido();

        const usuarioId = ctx.usuarioId ?? '';
        const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);

        // Con el tiempo ya finalizado, "Sí" significa arrancar el siguiente.
        if (partido.tiempoEstado !== 'en_curso') {
          const inicio = await this.tiempos.asegurarTiempoEnCurso(partidoId, usuarioId);

          // `cerrado` y `no_existe` no son "no quedan tiempos": otro padre
          // cerró el partido (o lo borró) mientras este miraba el prompt de
          // "¿Arrancamos el Tiempo 2?", y redibujar el panel sobre eso sería
          // un motivo falso encima de un partido que ya no admite carga.
          if (inicio.tipo === 'no_existe') return this.partidoPerdido();

          if (inicio.tipo === 'cerrado') {
            return this.finalizarCon(
              'El partido se cerró mientras cargabas. Pídele a un admin /reabrir.',
            );
          }

          const aviso =
            inicio.tipo === 'sin_tiempos'
              ? 'No quedan tiempos por jugar.'
              : inicio.recienIniciado
                ? `▶️ Arrancó el Tiempo ${inicio.partido.tiempoActual}.`
                : `El Tiempo ${inicio.partido.tiempoActual} ya lo arrancó otra persona.`;

          return this.irAlPanel(ctx, { aviso });
        }

        const fin = await this.tiempos.finalizarTiempo(partidoId, usuarioId);

        if (fin.tipo === 'no_existe') return this.partidoPerdido();

        return this.irAlPanel(ctx, { aviso: this.avisoDeFinDeTiempo(fin) });
      },
    };
  }

  private avisoDeFinDeTiempo(fin: ResultadoFinTiempo): string {
    switch (fin.tipo) {
      case 'finalizado':
        return fin.esUltimo
          ? `⏸️ Tiempo ${fin.numero} finalizado (era el último).`
          : `⏸️ Tiempo ${fin.numero} finalizado.`;
      case 'ya_finalizado':
        // El lock del servicio ya decidió la carrera; acá solo se cuenta el
        // desenlace, en vez de fingir que se finalizó dos veces.
        return fin.porQuien
          ? `Ese tiempo ya lo finalizó ${fin.porQuien}.`
          : 'Ese tiempo ya estaba finalizado.';
      case 'no_iniciado':
        return 'El partido todavía no arrancó.';
      default:
        return 'El partido ya está cerrado.';
    }
  }

  // --- Cierre del partido (§6) ------------------------------------------

  private pasoFinPartido(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot | null> => {
      const partido = await this.partidoDe(ctx);

      if (!partido) return null;

      return {
        texto: [
          `¿Confirmas el marcador final? ${partido.marcadorPropio}-${partido.marcadorRival}`,
          '',
          'Si no cuadra, escríbelo tal cual: 3-1',
        ].join('\n'),
        botones: [
          { id: ID_SI, texto: 'Sí, finalizar' },
          { id: ID_NO, texto: 'No, falta algo' },
        ],
      };
    };

    return {
      id: PASOS.finPartido,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        await this.drenarColaDePartido(ctx);
        const partido = await this.partidoDe(ctx);

        if (!partido) return { transicion: this.partidoPerdido() };

        if (partido.estado === 'cerrado') {
          return { transicion: this.finalizarCon(this.textoPartidoCerrado()) };
        }

        const respuesta = await preguntar(ctx);

        return respuesta ? { respuesta } : { transicion: this.partidoPerdido() };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_NO) {
          return this.destino(ctx) === 'finalizar'
            ? this.finalizarCon('Listo, no cerré nada.')
            : this.irAlPanel(ctx, { aviso: '' });
        }

        // Escribir "3-1" corrige el marcador y confirma en un solo paso: es lo
        // que ofrece el mensaje, así que tiene que funcionar.
        const escrito = parsearMarcador(ctx.mensaje.texto);

        if (seleccion !== ID_SI && !escrito) {
          const respuesta = await preguntar(ctx);

          return respuesta ? { tipo: 'repetir', respuesta } : this.partidoPerdido();
        }

        if (!(await this.siguePudiendoCargar(ctx))) return this.sinPermiso();

        // Drenar ANTES de leer el partido asegura que cualquier gol optimista
        // aún en vuelo ya actualizó `marcadorPropio`/`marcadorRival` en Postgres.
        await this.drenarColaDePartido(ctx);

        const partido = await this.partidoDe(ctx);

        if (!partido) return this.partidoPerdido();

        const marcador = escrito ?? {
          propio: partido.marcadorPropio,
          rival: partido.marcadorRival,
        };

        const cierre = await this.partidos.cerrar(partido.id, ctx.usuarioId ?? '', marcador);

        if (cierre.tipo === 'no_existe') return this.partidoPerdido();

        if (cierre.tipo === 'ya_cerrado') {
          return this.finalizarCon(
            cierre.porQuien
              ? `${cierre.porQuien} ya lo había cerrado. Dejé su marcador: ${describirMarcador(cierre.partido)}.`
              : 'El partido ya estaba cerrado.',
          );
        }

        const equipoNombre = leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Tu equipo');
        const { resumen, notas } = await this.resumen.cierreDelPartido(
          cierre.partido,
          equipoNombre,
        );
        const adicionales: MensajeAdicional[] = [
          { texto: resumen },
          ...(cierre.avisos ?? []).map((texto) => ({ texto })),
        ];
        const mvp = notas[0];

        if (esDestacable(mvp)) {
          try {
            const marcadorFinal = marcadorDe(cierre.partido);
            const png = renderizarCartaMvp({
              mvp,
              equipoNombre,
              rival: cierre.partido.rival,
              marcadorPropio: marcadorFinal.propio,
              marcadorRival: marcadorFinal.rival,
              fecha: cierre.partido.fecha,
              competenciaNombre: cierre.partido.competenciaNombre,
            });

            adicionales.push({
              texto: `⭐ Figura del partido: ${describirMvp(mvp)}`,
              foto: {
                nombre: nombreArchivoCartaMvp(mvp.nombre),
                contenido: png,
              },
            });
          } catch (error) {
            this.logger.warn(
              `No se pudo renderizar la Carta MVP del partido ${cierre.partido.id}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }
        adicionales.push(...(cierre.alFinal ?? []));

        return {
          tipo: 'finalizar',
          respuesta: {
            texto: 'Partido cerrado ✅',
            adicionales,
          },
        };
      },
    };
  }

  // --- Deshacer ---------------------------------------------------------

  private async deshacer(ctx: ContextoFlujo): Promise<Novedad | { fin: Transicion }> {
    if (!(await this.siguePudiendoCargar(ctx))) return { fin: this.sinPermiso() };

    const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);
    const usuarioId = ctx.usuarioId ?? '';

    await this.colaEventos?.drenar(partidoId);
    const resultado = await this.eventos.deshacerUltimo(
      partidoId,
      usuarioId,
      await this.esAdmin(ctx),
    );

    switch (resultado.tipo) {
      case 'deshecho': {
        this.colaEventos?.limpiarRecientesDePartido(partidoId);
        const partido = await this.partidoDe(ctx);
        const linea = lineaDeBitacora(
          resultado.evento,
          resultado.marcador,
          leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Nosotros'),
          partido?.rival ?? 'el rival',
        );

        return { aviso: '', bitacora: [`↩️ Se eliminó: ${linea}`] };
      }
      case 'ajeno':
        return {
          aviso: `El último evento lo cargó ${resultado.evento.reportanteNombre ?? 'otra persona'}; solo un admin puede deshacerlo.`,
        };
      case 'sin_eventos':
        return { aviso: 'No hay eventos para deshacer.' };
      case 'partido_cerrado':
        return { fin: this.finalizarCon(this.textoPartidoCerrado()) };
      default:
        return { fin: this.partidoPerdido() };
    }
  }

  // --- Utilidades del panel ---------------------------------------------

  /**
   * Dibuja el panel con lo que haya quedado pendiente de contar.
   *
   * El aviso y la bitácora se consumen acá: son de un solo uso, y dejarlos en
   * los datos haría que el próximo toque volviera a anunciar un gol de hace
   * diez minutos. Cada llamada manda un mensaje nuevo (nunca edita el
   * anterior): la bitácora pendiente se antepone al propio texto del panel en
   * vez de mandarse aparte, así un evento sigue dejando un solo mensaje en el
   * chat y no dos.
   */
  private async dibujarPanel(ctx: ContextoFlujo): Promise<RespuestaBot | null> {
    const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);
    const estado = await this.obtenerEstadoVivo(partidoId);

    if (!estado) return null;

    const { partido, tiempos } = estado;
    const aviso = leerTexto(ctx.datos, CLAVE_AVISO);
    const bitacora = leerLista(ctx.datos, CLAVE_BITACORA);
    const eventoReasignableId = leerTexto(ctx.datos, CLAVE_EVENTO_REASIGNABLE);

    ctx.datos[CLAVE_AVISO] = '';
    ctx.datos[CLAVE_BITACORA] = [];

    const minuto =
      tiempos !== null
        ? calcularMinuto(tiempos, partido)
        : (await this.tiempos.contextoDeCarga(partido)).minuto;

    // Pre-calienta plantilla + en cancha en segundo plano para que incluso el
    // primer toque del partido encuentre el snapshot en memoria (0 ms).
    if (this.cachePartido?.activa && partido.estado === 'en_progreso') {
      void this.particionEnCancha(ctx).catch(() => undefined);
    }

    const panel = panelEnVivo({
      partido,
      equipoNombre: leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Tu equipo'),
      minuto,
      aviso: aviso || undefined,
      mostrarCambiarJugador: Boolean(eventoReasignableId),
    });

    const texto = bitacora.length > 0 ? [...bitacora, '', panel.texto].join('\n') : panel.texto;

    return { ...panel, texto };
  }

  private async obtenerEstadoVivo(
    partidoId: string,
  ): Promise<{ partido: Partido; tiempos: EstadoPartidoVivo['tiempos'] | null } | null> {
    const enCache = await this.cachePartido?.obtenerEstado(partidoId);

    if (enCache) return enCache;

    if (typeof this.tiempos.tiemposDe === 'function') {
      const [partido, tiempos] = await Promise.all([
        this.partidos.obtener(partidoId),
        this.tiempos.tiemposDe(partidoId),
      ]);

      if (!partido) return null;

      await this.cachePartido?.guardarEstado(partidoId, { partido, tiempos });
      return { partido, tiempos };
    }

    const partido = await this.partidos.obtener(partidoId);

    return partido ? { partido, tiempos: null } : null;
  }

  private async drenarColaDePartido(ctx: ContextoFlujo): Promise<void> {
    const partidoId = leerTexto(ctx.datos, CLAVE_PARTIDO_ID);

    if (partidoId) await this.colaEventos?.drenar(partidoId);
  }

  /**
   * Vuelve al panel desde un sub-paso.
   *
   * Es `ir` y no `repetir`: si se repitiera el sub-paso, el próximo toque
   * volvería a caer en la confirmación que el usuario acaba de responder.
   */
  private irAlPanel(ctx: ContextoFlujo, novedad: Novedad): Transicion {
    return {
      tipo: 'ir',
      pasoId: PASOS.panel,
      datos: {
        ...this.datosPanel(ctx),
        [CLAVE_AVISO]: novedad.aviso ?? leerTexto(ctx.datos, CLAVE_AVISO),
        [CLAVE_BITACORA]: [...leerLista(ctx.datos, CLAVE_BITACORA), ...(novedad.bitacora ?? [])],
        [CLAVE_CONFIRMACION_GOL]: '',
        [CLAVE_EVENTO_REASIGNABLE]: novedad.eventoReasignableId ?? '',
        [CLAVE_AUTO_ASIGNADO_PENDIENTE]: '',
      },
    };
  }

  /** Suma una novedad a los datos, para cuando ya estamos dentro del paso. */
  private acumular(ctx: ContextoFlujo, novedad: Novedad): void {
    if (novedad.aviso !== undefined) ctx.datos[CLAVE_AVISO] = novedad.aviso;

    ctx.datos[CLAVE_BITACORA] = [
      ...leerLista(ctx.datos, CLAVE_BITACORA),
      ...(novedad.bitacora ?? []),
    ];
  }

  private datosPanel(ctx: ContextoFlujo): DatosFlujo {
    return { [CLAVE_PANEL]: this.panelId(ctx) };
  }

  private conAviso(ctx: ContextoFlujo, texto: string): string {
    return [leerTexto(ctx.datos, CLAVE_AVISO), texto].filter(Boolean).join('\n');
  }

  private async partidoDe(ctx: ContextoFlujo): Promise<Partido | null> {
    return this.partidos.obtener(leerTexto(ctx.datos, CLAVE_PARTIDO_ID));
  }

  private async textoResumen(ctx: ContextoFlujo): Promise<string> {
    await this.drenarColaDePartido(ctx);
    const partido = await this.partidoDe(ctx);

    if (!partido) return 'No encontré el partido.';

    return this.resumen.generar(partido, leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Tu equipo'));
  }

  /**
   * Revalida el rol antes de escribir (RF-7.2).
   *
   * `pasoSelectorEquipo` valida `rolMinimo: 'editor'` una sola vez, al entrar
   * al flujo, y la sesión dura una hora: sin esto, a un editor que un admin
   * saca del equipo a mitad de partido el panel le sigue vivo y puede seguir
   * cargando eventos, deshaciendo o hasta cerrando el partido durante todo ese
   * tiempo. Los flujos hermanos (nuevo-partido, reabrir) revalidan igual antes
   * de escribir.
   */
  private async siguePudiendoCargar(ctx: ContextoFlujo): Promise<boolean> {
    if (!ctx.usuarioId) return false;

    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);

    return this.membresias.puedeEscribir(ctx.usuarioId, equipoId, 'editor');
  }

  /** Lo que `post-partido.flujo.ts` necesita prestado de acá. */
  private ganchosPostPartido(): GanchosPostPartido {
    return {
      datosPanel: (ctx) => this.datosPanel(ctx),
      partidoId: (ctx) => leerTexto(ctx.datos, CLAVE_PARTIDO_ID),
      siguePudiendoCargar: (ctx) => this.siguePudiendoCargar(ctx),
      sinPermiso: () => this.sinPermiso(),
      partidoPerdido: () => this.partidoPerdido(),
    };
  }

  /** Lo que `corregir.flujo.ts` necesita prestado de acá. */
  private ganchosCorregir(): GanchosCorregir {
    return {
      partidoDe: (ctx) => this.partidoDe(ctx),
      equipoId: (ctx) => leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
      equipoNombre: (ctx) => leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Tu equipo'),
      esAdmin: (ctx) => this.esAdmin(ctx),
      // `PASOS.modo` ya sabe a dónde volver: al panel en vivo o a la
      // reentrada de post partido.
      volver: (ctx) => ({ tipo: 'ir', pasoId: PASOS.modo, datos: this.datosPanel(ctx) }),
      partidoPerdido: () => this.partidoPerdido(),
      datosPanel: (ctx) => this.datosPanel(ctx),
    };
  }

  /** Corregir un partido reabierto es de admin, como reabrirlo; deshacer lo ajeno, también. */
  private async esAdmin(ctx: ContextoFlujo): Promise<boolean> {
    if (!ctx.usuarioId) return false;

    return this.membresias.puedeEscribir(
      ctx.usuarioId,
      leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
      'admin',
    );
  }

  private sinPermiso(): Transicion {
    return this.finalizarCon(
      'Ya no tienes permiso de carga en ese equipo, así que no guardé nada.',
    );
  }

  private textoPartidoCerrado(): string {
    return 'Ese partido ya está cerrado. Si hay que corregir algo, un admin puede reabrirlo con /reabrir.';
  }

  private finalizarCon(texto: string): Transicion {
    return { tipo: 'finalizar', respuesta: { texto } };
  }

  private partidoPerdido(): Transicion {
    return this.finalizarCon('No encontré ese partido. Vuelve a empezar con /cargar.');
  }

  /**
   * El mensaje que hay que editar para actualizar el panel.
   *
   * `mensajeOrigenId` trae el id del mensaje que llevaba el botón, y mientras
   * se navegue con los botones del panel es el mismo mensaje que ya viene
   * guardado en `CLAVE_PANEL`: cada respuesta lo edita a sí mismo, así que su
   * propio callback siempre apunta a él. Por eso el panel guardado manda, y
   * `mensajeOrigenId` es solo el respaldo para la primera vez que todavía no
   * hay nada guardado (o para un mensaje escrito, que no lo trae).
   *
   * Con dos partidos abiertos, la lista para elegir partido queda publicada
   * y nunca se edita; tocar uno de sus botones viejos después de que el panel
   * ya vive en otro mensaje traería el id de esa lista, no el del panel real.
   * Confiar en ese `mensajeOrigenId` ahí pisaría el panel de otro partido.
   */
  private panelId(ctx: ContextoFlujo): string | undefined {
    // `undefined` y no cadena vacía: `editarMensajeId: ''` viajaría hasta el
    // adaptador como un id que no existe.
    return leerTexto(ctx.datos, CLAVE_PANEL) || ctx.mensaje.mensajeOrigenId || undefined;
  }

  private destino(ctx: ContextoFlujo): DestinoCarga {
    const valor = leerTexto(ctx.datos, CLAVE_DESTINO, 'cargar');

    return valor === 'finalizar' || valor === 'deshacer' ? valor : 'cargar';
  }
}

/** "3-1", "3 a 1", "3:1". Solo si hay exactamente dos números. */
export function parsearMarcador(texto?: string): { propio: number; rival: number } | null {
  const numeros = texto?.match(/\d+/g);

  if (!numeros || numeros.length !== 2) return null;

  const propio = Number(numeros[0]);
  const rival = Number(numeros[1]);

  return propio > 99 || rival > 99 ? null : { propio, rival };
}

function leerLista(datos: DatosFlujo, clave: string): string[] {
  const valor = datos[clave];

  return Array.isArray(valor) ? valor.filter((v): v is string => typeof v === 'string') : [];
}

/**
 * Resuelve una lista escrita ("10, 7, 4" o "Jacob, Andrés") contra la
 * plantilla real, por dorsal primero y por nombre exacto como respaldo —
 * mismo criterio que `resolverPorNombre` usa en el resto del bot.
 *
 * Compara contra el dato estructurado del jugador (`nombre`/`dorsal`), no
 * contra la etiqueta ya renderizada del botón: parsear `"Nombre #10"` de
 * vuelta era frágil (un nombre con " #" adentro, o que `describirJugador`
 * cambiara de formato, rompía el corte en silencio).
 *
 * Los tokens que no matchean a nadie no se descartan sin más: viajan en
 * `sinReconocer` para que el llamador pueda avisar de una coincidencia
 * parcial en vez de aplicar la selección como si hubiera salido perfecta.
 */
export function idsPorDorsalONombre(
  texto: string,
  jugadores: readonly { id: string; nombre: string; dorsal: number | null }[],
): { ids: string[]; sinReconocer: string[] } | null {
  const tokens = texto
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return null;

  const ids: string[] = [];
  const sinReconocer: string[] = [];

  for (const token of tokens) {
    const buscado = token.toLowerCase();
    const dorsalBuscado = Number(token);

    const encontrado = jugadores.find(
      (j) =>
        (Number.isFinite(dorsalBuscado) && j.dorsal === dorsalBuscado) ||
        j.nombre.toLowerCase() === buscado,
    );

    if (encontrado) {
      if (!ids.includes(encontrado.id)) ids.push(encontrado.id);
    } else {
      sinReconocer.push(token);
    }
  }

  return ids.length > 0 ? { ids, sinReconocer } : null;
}
