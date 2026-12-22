import { Injectable } from '@nestjs/common';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import { botonesDeOpciones } from '../conversacion/pasos-comunes/opciones';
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
import { leerNumero, leerTexto } from '../conversacion/flow.types';
import { type Competencia, CompetenciasService } from '../competencias/competencias.service';
import {
  describirFormato,
  EquiposService,
  LIMITES_FORMATO,
  parsearFormato,
  type FormatoPartido,
} from '../equipos/equipos.service';
import { MembresiasService } from '../identidad/membresias.service';
import { textos as textosFacturacion } from '../textos/facturacion';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/partidos';
import {
  describirFecha,
  describirFechaConDia,
  hoyLocal,
  parsearFecha,
  parsearFechaHablada,
  sumarDias,
} from './fechas';
import { PartidosService } from './partidos.service';
import {
  competenciaParecida,
  equipoNombradoEn,
  palabrasDe,
  RegistroInterprete,
  type PartidoInterpretado,
} from './pedido-partido';

export const FLUJO_NUEVO_PARTIDO = 'nuevo-partido';

/** Lo que la persona escribió al pedir el partido, para que la IA lo lea. */
export const CLAVE_PEDIDO = 'pedido';

const PASOS = {
  equipo: 'equipo',
  interpretar: 'interpretar',
  rival: 'rival',
  fecha: 'fecha',
  competencia: 'competencia',
  competenciaLibre: 'competencia-libre',
  formato: 'formato',
  formatoCustom: 'formato-custom',
  confirmar: 'confirmar',
} as const;

const CLAVE_RIVAL = 'rival';
const CLAVE_FECHA = 'fecha';
const CLAVE_COMPETENCIA_ID = 'competenciaId';
const CLAVE_COMPETENCIA_NOMBRE = 'competenciaNombre';
const CLAVE_TIEMPOS = 'cantidadTiempos';
const CLAVE_MINUTOS = 'minutosPorTiempo';

/**
 * El partido salió de un mensaje leído por la IA: se saltan los pasos que ya
 * tienen su dato y se confirma antes de crearlo.
 */
const CLAVE_CONFIRMA = 'confirma';
/** Se muestra una vez, antes de la próxima pregunta. */
const CLAVE_AVISO = 'aviso';

const PREFIJO_FECHA = 'fe:';
const PREFIJO_COMPETENCIA = 'co:';
const ID_COMPETENCIA_OTRA = 'co:otra';
const ID_COMPETENCIA_NINGUNA = 'co:ninguna';
const ID_FORMATO_HABITUAL = 'fmt:habitual';
const ID_FORMATO_OTRO = 'fmt:otro';
const ID_CREAR = 'cf:crear';
const ID_NO_CREAR = 'cf:no';
const PREFIJO_CAMBIAR = 'cf:cambiar:';

@Injectable()
export class NuevoPartidoFlujo {
  constructor(
    private readonly partidos: PartidosService,
    private readonly equipos: EquiposService,
    private readonly competencias: CompetenciasService,
    private readonly membresias: MembresiasService,
    private readonly interprete: RegistroInterprete,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_NUEVO_PARTIDO,
      pasoInicial: PASOS.equipo,
      pasos: [
        this.pasoEquipo(),
        this.pasoInterpretar(),
        this.pasoRival(),
        this.pasoFecha(),
        this.pasoCompetencia(),
        this.pasoCompetenciaLibre(),
        this.pasoFormato(),
        this.pasoFormatoCustom(),
        this.pasoConfirmar(),
      ],
    };
  }

  /** El selector de siempre, pero si el mensaje ya nombró el equipo no lo pregunta. */
  private pasoEquipo(): Paso {
    const selector = pasoSelectorEquipo(PASOS.equipo, this.membresias, {
      siguiente: PASOS.interpretar,
      rolMinimo: 'editor',
      pregunta: textos.nuevoPartido.preguntaEquipo,
    });

    return {
      ...selector,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const pedido = leerTexto(ctx.datos, CLAVE_PEDIDO);

        if (!pedido || !ctx.usuarioId) return selector.entrar(ctx);

        const equipos = await this.membresias.equiposDe(ctx.usuarioId, 'editor');
        const nombrado = equipoNombradoEn(equipos, pedido);

        if (!nombrado) return selector.entrar(ctx);

        // Nombró un equipo en solo lectura: se dice, en vez de seguir con otro.
        const puede = (await this.membresias.equiposParaEscribir(ctx.usuarioId, 'editor')).some(
          (e) => e.equipoId === nombrado.equipoId,
        );

        if (!puede) {
          return {
            transicion: { tipo: 'finalizar', respuesta: { texto: textosFacturacion.bloqueado() } },
          };
        }

        return {
          transicion: {
            tipo: 'ir',
            pasoId: PASOS.interpretar,
            datos: {
              [CLAVE_EQUIPO_ID]: nombrado.equipoId,
              [CLAVE_EQUIPO_NOMBRE]: nombrado.equipoNombre,
            },
          },
        };
      },
    };
  }

  /**
   * Nunca le escribe a nadie: lee el mensaje con la IA (si lo hubo y hay IA)
   * y sigue. Sin IA, sin cuota o si falla, quedan las preguntas de siempre.
   */
  private pasoInterpretar(): Paso {
    return {
      id: PASOS.interpretar,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const pedido = leerTexto(ctx.datos, CLAVE_PEDIDO).trim();
        const seguir = (datos: DatosFlujo): Entrada => ({
          transicion: {
            tipo: 'ir',
            pasoId: siguientePaso({ ...ctx.datos, ...datos }, PASOS.rival),
            datos,
          },
        });

        if (!pedido) return seguir(await this.competenciaTrasCambiarEquipo(ctx));
        if (!this.interprete.disponible) return seguir({ [CLAVE_PEDIDO]: '' });

        const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
        const resultado = await this.interprete.interpretar({
          equipoId,
          usuarioId: ctx.usuarioId,
          texto: pedido,
        });

        if (resultado.tipo !== 'leido') {
          return seguir({
            [CLAVE_PEDIDO]: '',
            [CLAVE_AVISO]:
              resultado.tipo === 'cuota'
                ? textos.nuevoPartido.sinCuota()
                : textos.nuevoPartido.iaCaida(),
          });
        }

        return seguir(await this.datosDe(ctx, resultado.partido));
      },
    };
  }

  /** De lo que se leyó a los datos del flujo; lo que no sirve queda sin dato y se pregunta. */
  private async datosDe(ctx: ContextoFlujo, leido: PartidoInterpretado): Promise<DatosFlujo> {
    const fecha = leido.fecha ? parsearFechaHablada(leido.fecha, hoyLocal(), leido.yaSeJugo) : null;
    const competencia = leido.competencia
      ? await this.competenciaSinCrear(ctx, leido.competencia)
      : {};
    const anotado = [
      leido.rival ? `vs ${leido.rival}` : null,
      fecha ? describirFechaConDia(fecha) : null,
      leerTexto(competencia, CLAVE_COMPETENCIA_NOMBRE) || null,
      leido.tiempos || leido.minutos
        ? describirFormato(
            await this.formatoElegido({
              ...ctx.datos,
              [CLAVE_TIEMPOS]: leido.tiempos,
              [CLAVE_MINUTOS]: leido.minutos,
            }),
          )
        : null,
    ].filter((dato) => dato !== null);

    if (anotado.length === 0) {
      return { [CLAVE_PEDIDO]: '', [CLAVE_AVISO]: textos.nuevoPartido.noEntendi() };
    }

    return {
      [CLAVE_PEDIDO]: '',
      [CLAVE_CONFIRMA]: true,
      [CLAVE_AVISO]: textos.nuevoPartido.anotado(anotado),
      [CLAVE_RIVAL]: leido.rival ?? '',
      [CLAVE_FECHA]: fecha ?? '',
      [CLAVE_TIEMPOS]: leido.tiempos,
      [CLAVE_MINUTOS]: leido.minutos,
      ...competencia,
    };
  }

  /**
   * La competencia escrita, sin crear nada todavía: la que ya existe (con su
   * id) o el nombre nuevo, que recién se crea al confirmar. "Amistoso" sin una
   * competencia con ese nombre es un partido sin competencia.
   */
  private async competenciaSinCrear(ctx: ContextoFlujo, nombre: string): Promise<DatosFlujo> {
    const existente = competenciaParecida(await this.competenciasDelEquipo(ctx), nombre);

    if (existente) {
      return {
        [CLAVE_COMPETENCIA_ID]: existente.id,
        [CLAVE_COMPETENCIA_NOMBRE]: existente.nombre,
      };
    }

    return palabrasDe(nombre).join(' ') === 'amistoso'
      ? { [CLAVE_COMPETENCIA_ID]: null, [CLAVE_COMPETENCIA_NOMBRE]: '' }
      : { [CLAVE_COMPETENCIA_ID]: undefined, [CLAVE_COMPETENCIA_NOMBRE]: nombre };
  }

  /** Una competencia es de la academia: si el equipo nuevo es de otra, no sirve. */
  private async competenciaTrasCambiarEquipo(ctx: ContextoFlujo): Promise<DatosFlujo> {
    const elegida = ctx.datos[CLAVE_COMPETENCIA_ID];

    if (typeof elegida !== 'string') return {};

    const sirve = (await this.competenciasDelEquipo(ctx)).some((c) => c.id === elegida);

    return sirve
      ? {}
      : { [CLAVE_COMPETENCIA_ID]: undefined, [CLAVE_COMPETENCIA_NOMBRE]: undefined };
  }

  private async competenciasDelEquipo(ctx: ContextoFlujo): Promise<Competencia[]> {
    const equipo = await this.equipos.obtener(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));

    return equipo ? this.competencias.deLaAcademia(equipo.academiaId) : [];
  }

  private pasoRival(): Paso {
    return {
      id: PASOS.rival,

      entrar: (ctx: ContextoFlujo) =>
        Promise.resolve({
          respuesta: conAviso(ctx, { texto: textos.nuevoPartido.preguntaRival() }),
        }),

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const rival = ctx.mensaje.texto?.trim();

        if (!rival) {
          return Promise.resolve({
            tipo: 'repetir',
            respuesta: { texto: textos.nuevoPartido.necesitoRival() },
          });
        }

        return Promise.resolve({
          tipo: 'ir',
          pasoId: siguientePaso({ ...ctx.datos, [CLAVE_RIVAL]: rival }, PASOS.fecha),
          datos: { [CLAVE_RIVAL]: rival },
        });
      },
    };
  }

  private pasoFecha(): Paso {
    const hoy = () => hoyLocal();

    return {
      id: PASOS.fecha,

      entrar: (ctx: ContextoFlujo) => {
        const dia = hoy();

        return Promise.resolve({
          respuesta: conAviso(ctx, {
            texto: textos.nuevoPartido.preguntaFecha(),
            botones: [
              { id: `${PREFIJO_FECHA}${dia}`, texto: textos.nuevoPartido.botonHoy },
              { id: `${PREFIJO_FECHA}${sumarDias(dia, -1)}`, texto: textos.nuevoPartido.botonAyer },
              {
                id: `${PREFIJO_FECHA}${sumarDias(dia, 1)}`,
                texto: textos.nuevoPartido.botonManana,
              },
            ],
          }),
        });
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;
        const fecha = seleccion?.startsWith(PREFIJO_FECHA)
          ? seleccion.slice(PREFIJO_FECHA.length)
          : // "El sábado" solo se acepta si después se confirma qué día se entendió.
            (ctx.datos[CLAVE_CONFIRMA] === true ? parsearFechaHablada : parsearFecha)(
              ctx.mensaje.texto ?? '',
              hoy(),
            );

        if (!fecha) {
          return Promise.resolve({
            tipo: 'repetir',
            respuesta: { texto: textos.nuevoPartido.fechaNoEntendida() },
          });
        }

        return Promise.resolve({
          tipo: 'ir',
          pasoId: siguientePaso({ ...ctx.datos, [CLAVE_FECHA]: fecha }, PASOS.competencia),
          datos: { [CLAVE_FECHA]: fecha },
        });
      },
    };
  }

  /**
   * Ya no hay un listado por defecto (Liga/Torneo/Amistoso): mostrarlo llevaba
   * a que cada papá escribiera su propia variante de un torneo que el equipo
   * ya había cargado antes, y las estadísticas terminaban repartidas entre
   * "DBS" y "Torneo DBS". Se ofrece solo lo que la academia ya jugó —una
   * competencia es de la academia, no del equipo, porque dos categorías
   * pueden compartir el mismo torneo— más la opción de crear una nueva.
   *
   * Los botones llevan el id real de la competencia, no un índice posicional:
   * a diferencia del esquema anterior, no hay ventana de carrera que corra la
   * lista entre la pregunta y la respuesta.
   */
  private pasoCompetencia(): Paso {
    const botones = (lista: Competencia[]) => {
      return [
        ...botonesDeOpciones(
          lista.map((c) => ({ id: `${PREFIJO_COMPETENCIA}${c.id}`, texto: c.nombre })),
        ),
        { id: ID_COMPETENCIA_OTRA, texto: textos.nuevoPartido.botonNuevaCompetencia },
        { id: ID_COMPETENCIA_NINGUNA, texto: textos.nuevoPartido.botonSinCompetencia },
      ];
    };

    return {
      id: PASOS.competencia,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const lista = await this.competenciasDelEquipo(ctx);

        return {
          respuesta: conAviso(ctx, {
            texto: textos.nuevoPartido.preguntaCompetencia(),
            botones: botones(lista),
          }),
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;

        if (seleccion === ID_COMPETENCIA_OTRA) {
          return { tipo: 'ir', pasoId: PASOS.competenciaLibre };
        }

        if (seleccion === ID_COMPETENCIA_NINGUNA) {
          return irConCompetencia(ctx, {
            [CLAVE_COMPETENCIA_ID]: null,
            [CLAVE_COMPETENCIA_NOMBRE]: '',
          });
        }

        const lista = await this.competenciasDelEquipo(ctx);

        if (seleccion?.startsWith(PREFIJO_COMPETENCIA)) {
          const elegida = lista.find((c) => c.id === seleccion.slice(PREFIJO_COMPETENCIA.length));

          if (elegida) {
            return irConCompetencia(ctx, {
              [CLAVE_COMPETENCIA_ID]: elegida.id,
              [CLAVE_COMPETENCIA_NOMBRE]: elegida.nombre,
            });
          }
        } else {
          // Escribir el nombre también sirve, igual que en el resto del bot:
          // si coincide con una que ya existe la reusa, si no la crea.
          const escrito = ctx.mensaje.texto?.trim();

          if (escrito) return this.elegirCompetencia(ctx, escrito);
        }

        return {
          tipo: 'repetir',
          respuesta: {
            texto: textos.nuevoPartido.tocaOpcionOEscribeNombre(),
            botones: botones(lista),
          },
        };
      },
    };
  }

  private pasoCompetenciaLibre(): Paso {
    return {
      id: PASOS.competenciaLibre,

      entrar: () =>
        Promise.resolve({ respuesta: { texto: textos.nuevoPartido.preguntaCompetenciaLibre() } }),

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const nombre = ctx.mensaje.texto?.trim();

        if (!nombre) {
          return Promise.resolve({
            tipo: 'repetir',
            respuesta: { texto: textos.nuevoPartido.necesitoNombreCompetencia() },
          });
        }

        return this.elegirCompetencia(ctx, nombre);
      },
    };
  }

  /** Busca o crea la competencia por nombre, y avanza con ella elegida. */
  private async elegirCompetencia(ctx: ContextoFlujo, nombre: string): Promise<Transicion> {
    if (ctx.datos[CLAVE_CONFIRMA] === true) {
      return irConCompetencia(ctx, await this.competenciaSinCrear(ctx, nombre));
    }

    const equipo = await this.equipos.obtener(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));

    if (!equipo) {
      return {
        tipo: 'finalizar',
        respuesta: { texto: textosComunes.noEncontre('el equipo', 'Vuelve a empezar.') },
      };
    }

    const competencia = await this.competencias.obtenerOCrear(
      equipo.academiaId,
      nombre,
      ctx.usuarioId ?? '',
    );

    return irConCompetencia(ctx, {
      [CLAVE_COMPETENCIA_ID]: competencia.id,
      [CLAVE_COMPETENCIA_NOMBRE]: competencia.nombre,
    });
  }

  private pasoFormato(): Paso {
    return {
      id: PASOS.formato,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const habitual = await this.formatoHabitual(ctx.datos);

        return {
          respuesta: {
            texto: textos.nuevoPartido.preguntaFormato(describirFormato(habitual)),
            botones: [
              { id: ID_FORMATO_HABITUAL, texto: textos.nuevoPartido.botonFormatoHabitual },
              { id: ID_FORMATO_OTRO, texto: textos.nuevoPartido.botonFormatoOtro },
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;

        if (seleccion === ID_FORMATO_OTRO) return { tipo: 'ir', pasoId: PASOS.formatoCustom };

        if (seleccion === ID_FORMATO_HABITUAL) {
          return this.usarFormato(ctx, null);
        }

        // También se acepta escrito, que es más rápido que buscar el botón.
        const escrito = parsearFormato(ctx.mensaje.texto ?? '');

        return escrito
          ? this.usarFormato(ctx, escrito)
          : { tipo: 'ir', pasoId: PASOS.formatoCustom };
      },
    };
  }

  private pasoFormatoCustom(): Paso {
    return {
      id: PASOS.formatoCustom,

      entrar: () =>
        Promise.resolve({
          respuesta: { texto: textosComunes.preguntaFormatoCustom(LIMITES_FORMATO) },
        }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const formato = parsearFormato(ctx.mensaje.texto ?? '');

        if (!formato) {
          return { tipo: 'repetir', respuesta: { texto: textosComunes.formatoNoEntendido() } };
        }

        return this.usarFormato(ctx, formato);
      },
    };
  }

  /** Confirma el dato (si viene de un mensaje leído) o crea de una, como siempre. */
  private async usarFormato(
    ctx: ContextoFlujo,
    formato: FormatoPartido | null,
  ): Promise<Transicion> {
    if (ctx.datos[CLAVE_CONFIRMA] === true) {
      const datos = {
        [CLAVE_TIEMPOS]: formato?.cantidadTiempos,
        [CLAVE_MINUTOS]: formato?.minutosPorTiempo,
      };

      return { tipo: 'ir', pasoId: siguientePaso({ ...ctx.datos, ...datos }, ''), datos };
    }

    return this.crear(ctx, formato ?? (await this.formatoHabitual(ctx.datos)));
  }

  /** El formato leído del mensaje; lo que no dijo ("tiempos de 20") es lo del equipo. */
  private async formatoElegido(datos: DatosFlujo): Promise<FormatoPartido> {
    const habitual = await this.formatoHabitual({ [CLAVE_EQUIPO_ID]: datos[CLAVE_EQUIPO_ID] });

    return {
      cantidadTiempos: leerNumero(datos, CLAVE_TIEMPOS, habitual.cantidadTiempos),
      minutosPorTiempo: leerNumero(datos, CLAVE_MINUTOS, habitual.minutosPorTiempo),
    };
  }

  /** La IA pudo leer mal: nada se guarda sin que la persona vea los datos y los apruebe. */
  private pasoConfirmar(): Paso {
    const t = textos.nuevoPartido;

    const botones = async (ctx: ContextoFlujo): Promise<Boton[]> => {
      const equipos = ctx.usuarioId
        ? await this.membresias.equiposParaEscribir(ctx.usuarioId, 'editor')
        : [];
      const cambiar = (pasoId: string, texto: string) => ({
        id: `${PREFIJO_CAMBIAR}${pasoId}`,
        texto,
      });

      return [
        { id: ID_CREAR, texto: t.botonCrear },
        ...(equipos.length > 1 ? [cambiar(PASOS.equipo, t.botonCambiarEquipo)] : []),
        cambiar(PASOS.rival, t.botonCambiarRival),
        cambiar(PASOS.fecha, t.botonCambiarFecha),
        cambiar(PASOS.competencia, t.botonCambiarCompetencia),
        cambiar(PASOS.formato, t.botonCambiarFormato),
        { id: ID_NO_CREAR, texto: t.botonNoCrear },
      ];
    };

    return {
      id: PASOS.confirmar,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const { datos } = ctx;
        const formato = await this.formatoElegido(datos);
        const habitual = await this.formatoHabitual(datos);
        const competencia = leerTexto(datos, CLAVE_COMPETENCIA_NOMBRE);

        // El aviso repetiría lo mismo que ya muestra la confirmación.
        ctx.datos = { ...datos, [CLAVE_AVISO]: '' };

        return {
          respuesta: {
            texto: t.confirmar({
              equipo: leerTexto(datos, CLAVE_EQUIPO_NOMBRE, 'Tu equipo'),
              rival: leerTexto(datos, CLAVE_RIVAL),
              fecha: describirFechaConDia(leerTexto(datos, CLAVE_FECHA)),
              competencia,
              competenciaNueva:
                competencia !== '' && typeof datos[CLAVE_COMPETENCIA_ID] !== 'string',
              formato: describirFormato(formato),
              formatoHabitual: describirFormato(formato) === describirFormato(habitual),
            }),
            botones: await botones(ctx),
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;
        const escrito = palabrasDe(ctx.mensaje.texto ?? '').join(' ');

        if (seleccion === ID_CREAR || /^(si|dale|listo|ok|crear|crealo)$/.test(escrito)) {
          return this.crear(ctx, await this.formatoElegido(ctx.datos));
        }

        if (seleccion === ID_NO_CREAR || escrito === 'no') {
          return { tipo: 'finalizar', respuesta: { texto: t.noCreado() } };
        }

        if (seleccion?.startsWith(PREFIJO_CAMBIAR)) {
          const pasoId = seleccion.slice(PREFIJO_CAMBIAR.length);

          if (CAMBIABLES.has(pasoId)) return { tipo: 'ir', pasoId };
        }

        return {
          tipo: 'repetir',
          respuesta: { texto: t.tocaParaConfirmar(), botones: await botones(ctx) },
        };
      },
    };
  }

  /**
   * El formato del equipo, con respaldo en los datos del flujo.
   *
   * Se relee del equipo en vez de arrastrarlo desde el primer paso: si el admin
   * lo cambió mientras tanto, lo correcto es el nuevo.
   */
  private async formatoHabitual(datos: DatosFlujo): Promise<FormatoPartido> {
    const equipo = await this.equipos.obtener(leerTexto(datos, CLAVE_EQUIPO_ID));

    if (equipo) {
      return {
        cantidadTiempos: equipo.cantidadTiemposDefault,
        minutosPorTiempo: equipo.minutosPorTiempoDefault,
      };
    }

    return {
      cantidadTiempos: leerNumero(datos, CLAVE_TIEMPOS, 2),
      minutosPorTiempo: leerNumero(datos, CLAVE_MINUTOS, 25),
    };
  }

  private async crear(ctx: ContextoFlujo, formato: FormatoPartido): Promise<Transicion> {
    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);

    // Entre elegir el equipo y confirmar el formato pueden pasar minutos, y la
    // sesión dura una hora: el permiso se vuelve a comprobar antes de escribir.
    const puede = ctx.usuarioId
      ? await this.membresias.puedeEscribir(ctx.usuarioId, equipoId, 'editor')
      : false;

    if (!puede) {
      return {
        tipo: 'finalizar',
        respuesta: { texto: textosComunes.permisoRevocado('editor', 'no creé nada') },
      };
    }

    // `null` significa "Sin competencia", elegida a propósito; sin tocar el
    // paso aún no debería poder llegar acá, pero por si acaso se lee con cuidado.
    const competenciaIdRaw = ctx.datos[CLAVE_COMPETENCIA_ID];
    const competenciaNombre = leerTexto(ctx.datos, CLAVE_COMPETENCIA_NOMBRE);
    const competenciaId =
      typeof competenciaIdRaw === 'string'
        ? competenciaIdRaw
        : await this.crearCompetencia(ctx, competenciaNombre);
    const fecha = leerTexto(ctx.datos, CLAVE_FECHA, hoyLocal());
    const equipoNombre = leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE, 'Tu equipo');

    const partido = await this.partidos.crear({
      equipoId,
      rival: leerTexto(ctx.datos, CLAVE_RIVAL),
      fecha,
      competenciaId,
      formato,
      creadoPor: ctx.usuarioId ?? '',
    });

    const detalle = [
      `${equipoNombre} vs ${partido.rival}`,
      competenciaNombre || null,
      describirFecha(fecha),
    ]
      .filter(Boolean)
      .join(' — ');

    return {
      tipo: 'finalizar',
      respuesta: { texto: textos.nuevoPartido.creado(detalle, describirFormato(formato)) },
    };
  }

  /** Un nombre sin id es una competencia nueva que se acaba de confirmar. */
  private async crearCompetencia(ctx: ContextoFlujo, nombre: string): Promise<string | null> {
    if (!nombre) return null;

    const equipo = await this.equipos.obtener(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));

    if (!equipo) return null;

    return (await this.competencias.obtenerOCrear(equipo.academiaId, nombre, ctx.usuarioId ?? ''))
      .id;
  }
}

const CAMBIABLES = new Set<string>([
  PASOS.equipo,
  PASOS.rival,
  PASOS.fecha,
  PASOS.competencia,
  PASOS.formato,
]);

/**
 * A dónde se va con los datos que hay. Preguntando todo a mano, al paso que
 * sigue; con un mensaje ya leído, al primer dato que falte, y sin faltantes a
 * confirmar. El formato no se pregunta: si no lo dijeron, es el del equipo.
 */
function siguientePaso(datos: DatosFlujo, enOrden: string): string {
  if (datos[CLAVE_CONFIRMA] !== true) return enOrden;
  if (!leerTexto(datos, CLAVE_RIVAL)) return PASOS.rival;
  if (!leerTexto(datos, CLAVE_FECHA)) return PASOS.fecha;

  // `null` es "sin competencia", elegida; sin id ni nombre, falta preguntarla.
  const faltaCompetencia =
    datos[CLAVE_COMPETENCIA_ID] === undefined && !leerTexto(datos, CLAVE_COMPETENCIA_NOMBRE);

  return faltaCompetencia ? PASOS.competencia : PASOS.confirmar;
}

function irConCompetencia(ctx: ContextoFlujo, competencia: DatosFlujo): Transicion {
  return {
    tipo: 'ir',
    pasoId: siguientePaso({ ...ctx.datos, ...competencia }, PASOS.formato),
    datos: competencia,
  };
}

/** Antepone el aviso pendiente (lo que se anotó, o que la IA no pudo) y lo gasta. */
function conAviso(ctx: ContextoFlujo, respuesta: RespuestaBot): RespuestaBot {
  const aviso = leerTexto(ctx.datos, CLAVE_AVISO);

  if (!aviso) return respuesta;

  ctx.datos = { ...ctx.datos, [CLAVE_AVISO]: '' };

  return { ...respuesta, texto: `${aviso}\n\n${respuesta.texto}` };
}
