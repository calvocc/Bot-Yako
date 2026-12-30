import { Injectable } from '@nestjs/common';
import { celularLegible, FundarAcademiaService } from '../academias/fundar-academia.service';
import { buscarMunicipios, describirMunicipio, esMunicipio } from '../academias/municipios';
import { limpiarTexto, normalizarWhatsapp } from '../api/sitio.dto';
import { TypedConfigService } from '../config/config.service';
import { LIMITE_CARACTERES_TEXTO_BOTON } from '../channels/channel.types';
import { botonComando } from '../conversacion/comandos';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import {
  FORMATOS_SUGERIDOS,
  EquiposService,
  LIMITES_FORMATO,
  NombreDeEquipoRepetidoError,
  parsearFormato,
} from '../equipos/equipos.service';
import { MembresiasService } from '../identidad/membresias.service';
import { ETIQUETA_ROL_CORTA } from '../identidad/roles';
import { InvitacionesService } from '../invitaciones/invitaciones.service';
import { JugadoresService } from '../jugadores/jugadores.service';
import {
  CLAVE_ALTAS,
  pasoCargarPlantilla,
  respuestaPlantillaLista,
} from '../jugadores/pasos-plantilla';
import { mensajeDeCanje } from '../invitaciones/mensajes-canje';
import { textos as textosComunes } from '../textos/comunes';
import { VERSION_TERMINOS_USO } from '../privacidad/reglas-privacidad';
import { textos } from '../textos/onboarding';
import { textos as textosAlta } from '../textos/alta-academia';

export const FLUJO_ONBOARDING = 'onboarding';

const PASOS = {
  bienvenida: 'bienvenida',
  codigo: 'codigo',
  nombreAcademia: 'nombre-academia',
  ciudad: 'ciudad',
  nombrePersona: 'nombre-persona',
  celular: 'celular',
  confirmar: 'confirmar-academia',
  nombreEquipo: 'nombre-equipo',
  formato: 'formato',
  formatoCustom: 'formato-custom',
  plantilla: 'plantilla',
} as const;

const CLAVE_ACADEMIA_ID = 'academiaId';
const CLAVE_ACADEMIA_NOMBRE = 'academiaNombre';
const CLAVE_CIUDAD = 'ciudad';
const CLAVE_CIUDADES = 'ciudadesOfrecidas';
const CLAVE_YA_LA_TENIA = 'yaLaTenia';
const CLAVE_PERSONA = 'nombrePersona';
const CLAVE_CELULAR = 'celular';
const CLAVE_EQUIPO_ID = 'equipoId';
const CLAVE_EQUIPO_NOMBRE = 'equipoNombre';
const CLAVE_NOMBRE_REPETIDO = 'nombreEquipoRepetido';
const CLAVE_ERROR_CANJE = 'errorCanje';

const OPCION_CREAR = 'onb:crear';
const PREFIJO_CIUDAD = 'onb:ciu:';
const OPCION_ACEPTO = 'onb:acepto';
const OPCION_CORREGIR = 'onb:corregir';
/** Más opciones no caben cómodas en el chat: se le pide escribir más. */
const MAXIMO_CIUDADES = 8;
const OPCION_CODIGO = 'onb:codigo';
const PREFIJO_FORMATO = 'onb:fmt:';
const OPCION_FORMATO_OTRO = 'onb:fmt:otro';

const CIERRE = textos.cierre();

@Injectable()
export class OnboardingFlujo {
  constructor(
    private readonly fundacion: FundarAcademiaService,
    private readonly config: TypedConfigService,
    private readonly equipos: EquiposService,
    private readonly jugadores: JugadoresService,
    private readonly membresias: MembresiasService,
    private readonly invitaciones: InvitacionesService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_ONBOARDING,
      pasoInicial: PASOS.bienvenida,
      pasos: [
        this.pasoBienvenida(),
        this.pasoCodigo(),
        this.pasoNombreAcademia(),
        this.pasoCiudad(),
        this.pasoNombrePersona(),
        this.pasoCelular(),
        this.pasoConfirmarAcademia(),
        this.pasoNombreEquipo(),
        this.pasoFormato(),
        this.pasoFormatoCustom(),
        pasoCargarPlantilla(PASOS.plantilla, this.jugadores, this.equipos, {
          claveEquipoId: CLAVE_EQUIPO_ID,
          alTerminar: (_ctx, cargados) => ({
            tipo: 'finalizar',
            respuesta: {
              ...respuestaPlantillaLista(cargados, CIERRE),
              // Recién creó su academia y quedó admin del primer equipo: su
              // menú se queda corto hasta que se refresque.
              actualizarMenu: true,
            },
          }),
        }),
      ],
    };
  }

  /**
   * Punto de entrada. Tres caminos: ya tiene equipos, viene con un código en el
   * deep link, o hay que preguntarle qué quiere hacer.
   */
  private pasoBienvenida(): Paso {
    return {
      id: PASOS.bienvenida,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const usuarioId = ctx.usuarioId;

        if (!usuarioId) {
          return { transicion: { tipo: 'finalizar' } };
        }

        // Deep link `t.me/Bot?start=inv_XXXXXX`: se canjea directo, sin
        // hacerle repetir un código que ya venía en el enlace.
        const codigoDelEnlace = ctx.datos.codigoInvitacion;

        if (typeof codigoDelEnlace === 'string' && codigoDelEnlace) {
          return { transicion: await this.canjear(codigoDelEnlace, usuarioId, true) };
        }

        const suyos = await this.membresias.equiposDe(usuarioId);

        if (suyos.length > 0) {
          const lista = suyos
            .map((e) => `• ${e.academiaNombre} — ${e.equipoNombre} (${ETIQUETA_ROL_CORTA[e.rol]})`)
            .join('\n');

          return {
            transicion: {
              tipo: 'finalizar',
              respuesta: {
                texto: textos.holaDeNuevo(lista, CIERRE),
                botones: [botonComando('ayuda', textosComunes.botonAyuda())],
              },
            },
          };
        }

        return {
          respuesta: {
            texto: textos.bienvenida(),
            botones: [
              { id: OPCION_CODIGO, texto: textos.botonTengoInvitacion },
              { id: OPCION_CREAR, texto: textos.botonCrearAcademia },
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const eleccion = ctx.mensaje.seleccionId ?? ctx.mensaje.texto?.toLowerCase() ?? '';

        if (eleccion === OPCION_CREAR || eleccion.includes('crear')) {
          // La creó en la página y todavía no tiene equipos: sigue con esa, no con otra.
          const situacion = ctx.usuarioId
            ? await this.fundacion.situacionDe(ctx.usuarioId)
            : ({ estado: 'libre' } as const);

          if (situacion.estado === 'prueba_usada') return this.pruebaUsada();
          if (situacion.estado === 'ya_dirige') {
            return this.seguirConLaSuya(ctx, situacion.academia);
          }

          return { tipo: 'ir', pasoId: PASOS.nombreAcademia };
        }

        if (eleccion === OPCION_CODIGO || eleccion.includes('invitaci')) {
          return { tipo: 'ir', pasoId: PASOS.codigo };
        }

        return {
          tipo: 'repetir',
          respuesta: {
            texto: textos.eligeUnaOpcion(),
            botones: [
              { id: OPCION_CODIGO, texto: textos.botonTengoInvitacion },
              { id: OPCION_CREAR, texto: textos.botonCrearAcademia },
            ],
          },
        };
      },
    };
  }

  private pasoCodigo(): Paso {
    return {
      id: PASOS.codigo,

      entrar: (ctx: ContextoFlujo) => {
        // Si venimos rebotados de un enlace con código inválido, se explica el
        // motivo antes de volver a pedirlo.
        const error = leerTexto(ctx.datos, CLAVE_ERROR_CANJE);

        return Promise.resolve({
          respuesta: {
            texto: error ? textos.pedirCodigoConError(error) : textos.pedirCodigo(),
          },
        });
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const codigo = ctx.mensaje.texto?.trim();

        if (!codigo || !ctx.usuarioId) {
          return {
            tipo: 'repetir',
            respuesta: { texto: textosComunes.necesitoElCodigo() },
          };
        }

        return this.canjear(codigo, ctx.usuarioId);
      },
    };
  }

  private pasoNombreAcademia(): Paso {
    return {
      id: PASOS.nombreAcademia,

      entrar: () =>
        Promise.resolve({
          respuesta: { texto: textos.preguntaNombreAcademia() },
        }),

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const nombre = textoLimpio(ctx);

        if (nombre.length < 2 || nombre.length > 80) {
          return Promise.resolve({
            tipo: 'repetir',
            respuesta: { texto: textos.nombreAcademiaCorto() },
          });
        }

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.ciudad,
          datos: { [CLAVE_ACADEMIA_NOMBRE]: nombre },
        });
      },
    };
  }

  private pasoCiudad(): Paso {
    return {
      id: PASOS.ciudad,

      entrar: () => Promise.resolve({ respuesta: { texto: textos.preguntaCiudad() } }),

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const { seleccionId } = ctx.mensaje;
        const texto = ctx.mensaje.texto?.trim() ?? '';
        const ofrecidas = ctx.datos[CLAVE_CIUDADES];
        // Las opciones van numeradas: hay quien contesta con el número.
        const porNumero =
          Array.isArray(ofrecidas) && /^\d\.?$/.test(texto)
            ? (ofrecidas as string[])[parseInt(texto, 10) - 1]
            : undefined;
        const elegida = seleccionId?.startsWith(PREFIJO_CIUDAD)
          ? seleccionId.slice(PREFIJO_CIUDAD.length)
          : (porNumero ?? '');
        const halladas = elegida ? [] : buscarMunicipios(texto);
        const ciudad = halladas.length === 1 ? halladas[0].codigo : elegida;

        if (esMunicipio(ciudad)) {
          return Promise.resolve({
            tipo: 'ir',
            pasoId: PASOS.nombrePersona,
            datos: { [CLAVE_CIUDAD]: ciudad },
          });
        }

        const opciones = halladas.slice(0, MAXIMO_CIUDADES);

        return Promise.resolve({
          tipo: 'repetir',
          datos: { [CLAVE_CIUDADES]: opciones.map((m) => m.codigo) },
          respuesta: opciones.length
            ? {
                texto: textos.variasCiudades(
                  opciones.map((m) => describirMunicipio(m.codigo)),
                  halladas.length > opciones.length,
                ),
                botones: opciones.map((m, i) => ({
                  id: `${PREFIJO_CIUDAD}${m.codigo}`,
                  texto: `${i + 1}. ${m.nombre}`.slice(0, LIMITE_CARACTERES_TEXTO_BOTON),
                })),
              }
            : { texto: textos.ciudadNoEncontrada() },
        });
      },
    };
  }

  private pasoNombrePersona(): Paso {
    return {
      id: PASOS.nombrePersona,

      entrar: () => Promise.resolve({ respuesta: { texto: textos.preguntaNombrePersona() } }),

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const nombre = textoLimpio(ctx);

        return Promise.resolve(
          nombre.length < 2 || nombre.length > 80
            ? { tipo: 'repetir', respuesta: { texto: textos.preguntaNombrePersona() } }
            : { tipo: 'ir', pasoId: PASOS.celular, datos: { [CLAVE_PERSONA]: nombre } },
        );
      },
    };
  }

  private pasoCelular(): Paso {
    return {
      id: PASOS.celular,

      entrar: () => Promise.resolve({ respuesta: { texto: textos.preguntaCelular() } }),

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const celular = String(normalizarWhatsapp(ctx.mensaje.texto?.trim() ?? ''));

        return Promise.resolve(
          /^573\d{9}$/.test(celular)
            ? { tipo: 'ir', pasoId: PASOS.confirmar, datos: { [CLAVE_CELULAR]: celular } }
            : { tipo: 'repetir', respuesta: { texto: textos.celularNoSirve() } },
        );
      },
    };
  }

  /** Igual que en la página: nada se crea hasta que acepta los términos. */
  private pasoConfirmarAcademia(): Paso {
    const botones = [
      { id: OPCION_ACEPTO, texto: textos.botonAceptar },
      { id: OPCION_CORREGIR, texto: textos.botonCorregir },
    ];

    return {
      id: PASOS.confirmar,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => ({
        respuesta: {
          texto: textos.confirmarAcademia({
            academia: leerTexto(ctx.datos, CLAVE_ACADEMIA_NOMBRE),
            ciudad: describirMunicipio(leerTexto(ctx.datos, CLAVE_CIUDAD)),
            nombre: leerTexto(ctx.datos, CLAVE_PERSONA),
            celular: celularLegible(leerTexto(ctx.datos, CLAVE_CELULAR)),
            diasPrueba: await this.fundacion.diasDePrueba(),
            sitio: this.config.get('PANEL_ORIGEN')?.replace(/\/+$/, '') ?? 'https://yako.futbol',
          }),
          botones,
        },
      }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const { seleccionId } = ctx.mensaje;

        if (seleccionId === OPCION_CORREGIR) return { tipo: 'ir', pasoId: PASOS.nombreAcademia };
        if (seleccionId !== OPCION_ACEPTO || !ctx.usuarioId) {
          return { tipo: 'repetir', respuesta: { texto: textos.eligeUnaOpcion(), botones } };
        }

        // Pudo crearla en la página mientras tanto.
        const situacion = await this.fundacion.situacionDe(ctx.usuarioId);
        if (situacion.estado === 'ya_dirige') {
          return this.seguirConLaSuya(ctx, situacion.academia);
        }

        const academia = await this.fundacion.fundar(ctx.usuarioId, {
          academia: leerTexto(ctx.datos, CLAVE_ACADEMIA_NOMBRE),
          ciudad: leerTexto(ctx.datos, CLAVE_CIUDAD),
          nombre: leerTexto(ctx.datos, CLAVE_PERSONA),
          celular: leerTexto(ctx.datos, CLAVE_CELULAR),
          terminos: VERSION_TERMINOS_USO,
        });

        return academia ? seguirConEquipo(academia) : this.pruebaUsada();
      },
    };
  }

  /** Ya tenía una: sigue con el equipo de esa, si puede crearlo. */
  private async seguirConLaSuya(
    ctx: ContextoFlujo,
    academia: { id: string; nombre: string },
  ): Promise<Transicion> {
    const impedimento = await this.equipos.impedimentoParaCrear(ctx.usuarioId ?? '', academia.id);

    return impedimento
      ? { tipo: 'finalizar', respuesta: { texto: impedimento } }
      : seguirConEquipo(academia, true);
  }

  private pruebaUsada(): Transicion {
    return {
      tipo: 'finalizar',
      respuesta: { texto: textosAlta.pruebaUsada(this.config.get('SOLICITUDES_CORREO')) },
    };
  }

  private pasoNombreEquipo(): Paso {
    return {
      id: PASOS.nombreEquipo,

      entrar: (ctx: ContextoFlujo) => {
        // Al volver por un nombre repetido hay que decir por qué, en vez de
        // repetir el mensaje de bienvenida como si nada hubiera pasado.
        const repetido = ctx.datos[CLAVE_NOMBRE_REPETIDO];
        const nombreRepetido = typeof repetido === 'string' ? repetido : '';

        const nombreAcademia = leerTexto(ctx.datos, CLAVE_ACADEMIA_NOMBRE);
        const texto = nombreRepetido
          ? textos.nombreEquipoRepetido(nombreRepetido)
          : ctx.datos[CLAVE_YA_LA_TENIA]
            ? textos.academiaYaTuya(nombreAcademia)
            : textos.academiaCreada(nombreAcademia);

        return Promise.resolve({ respuesta: { texto } });
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const nombre = ctx.mensaje.texto?.trim();

        if (!nombre) {
          return Promise.resolve({
            tipo: 'repetir',
            respuesta: { texto: textos.preguntaNombreEquipo() },
          });
        }

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.formato,
          datos: { [CLAVE_EQUIPO_NOMBRE]: nombre, [CLAVE_NOMBRE_REPETIDO]: '' },
        });
      },
    };
  }

  private pasoFormato(): Paso {
    return {
      id: PASOS.formato,

      entrar: (ctx: ContextoFlujo) =>
        Promise.resolve({
          respuesta: {
            texto: textos.preguntaFormato(leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE)),
            botones: [
              ...FORMATOS_SUGERIDOS.map((f, i) => ({
                id: `${PREFIJO_FORMATO}${i}`,
                texto: f.etiqueta,
              })),
              { id: OPCION_FORMATO_OTRO, texto: textos.botonFormatoOtro },
            ],
          },
        }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;

        if (seleccion === OPCION_FORMATO_OTRO) {
          return { tipo: 'ir', pasoId: PASOS.formatoCustom };
        }

        const formato = seleccion?.startsWith(PREFIJO_FORMATO)
          ? FORMATOS_SUGERIDOS[Number(seleccion.slice(PREFIJO_FORMATO.length))]
          : parsearFormato(ctx.mensaje.texto ?? '');

        if (!formato) {
          return { tipo: 'ir', pasoId: PASOS.formatoCustom };
        }

        return this.crearEquipo(ctx, formato);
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
          return {
            tipo: 'repetir',
            respuesta: { texto: textosComunes.formatoNoEntendido() },
          };
        }

        return this.crearEquipo(ctx, formato);
      },
    };
  }

  private async crearEquipo(
    ctx: ContextoFlujo,
    formato: { cantidadTiempos: number; minutosPorTiempo: number },
  ): Promise<Transicion> {
    const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
    const nombre = leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE);
    const impedimento = await this.equipos.impedimentoParaCrear(ctx.usuarioId ?? '', academiaId);

    if (impedimento) return { tipo: 'finalizar', respuesta: { texto: impedimento } };

    try {
      const equipo = await this.equipos.crear(academiaId, nombre, formato, ctx.usuarioId ?? '');

      return {
        tipo: 'ir',
        pasoId: PASOS.plantilla,
        datos: { [CLAVE_EQUIPO_ID]: equipo.id, [CLAVE_ALTAS]: 0 },
      };
    } catch (error) {
      if (error instanceof NombreDeEquipoRepetidoError) {
        return {
          tipo: 'ir',
          pasoId: PASOS.nombreEquipo,
          datos: { [CLAVE_NOMBRE_REPETIDO]: nombre },
        };
      }

      throw error;
    }
  }

  /**
   * Canjea y decide la transición según de dónde vino el código.
   *
   * `desdeEnlace` importa: si llegó en el deep link, el usuario está parado en
   * `bienvenida`, cuyo `recibir` solo entiende los dos botones del menú.
   * Repetir ahí lo dejaría atrapado — le diríamos "vuelve a intentar" y luego
   * rechazaríamos el código pegado con "elige una de las dos opciones".
   */
  private async canjear(
    codigo: string,
    usuarioId: string,
    desdeEnlace = false,
  ): Promise<Transicion> {
    const resultado = await this.invitaciones.canjear(codigo, usuarioId);
    const respuesta = mensajeDeCanje(resultado);

    if (
      resultado.estado === 'ok' ||
      resultado.estado === 'ya_eras_miembro' ||
      resultado.estado === 'ok_jugador' ||
      resultado.estado === 'ya_vinculado_jugador' ||
      resultado.estado === 'ok_acudiente' ||
      resultado.estado === 'ya_vinculado_acudiente'
    ) {
      return { tipo: 'finalizar', respuesta };
    }

    // Un código malo no corta el onboarding: se vuelve a pedir, pero en el
    // paso que sí sabe recibirlo.
    return desdeEnlace
      ? { tipo: 'ir', pasoId: PASOS.codigo, datos: { [CLAVE_ERROR_CANJE]: respuesta.texto } }
      : { tipo: 'repetir', respuesta };
  }
}

const textoLimpio = (ctx: ContextoFlujo): string => String(limpiarTexto(ctx.mensaje.texto ?? ''));

/** Con la academia ya creada, aquí o en la página, sigue el primer equipo. */
function seguirConEquipo(academia: { id: string; nombre: string }, yaLaTenia = false): Transicion {
  return {
    tipo: 'ir',
    pasoId: PASOS.nombreEquipo,
    datos: {
      [CLAVE_ACADEMIA_ID]: academia.id,
      [CLAVE_ACADEMIA_NOMBRE]: academia.nombre,
      [CLAVE_YA_LA_TENIA]: yaLaTenia,
    },
  };
}
