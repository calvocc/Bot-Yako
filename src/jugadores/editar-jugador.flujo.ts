import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MAX_BYTES_FOTO } from '../almacenamiento';
import { ChannelRegistry } from '../channels/channel.registry';
import {
  ArchivoDemasiadoGrandeError,
  type Boton,
  type RespuestaBot,
} from '../channels/channel.types';
import { botonesDeOpciones } from '../conversacion/pasos-comunes/opciones';
import { CLAVE_EQUIPO_ID, pasoSelectorEquipo } from '../conversacion/pasos-comunes/selector-equipo';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { EquiposService } from '../equipos/equipos.service';
import { MembresiasService } from '../identidad/membresias.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/jugadores';
import {
  parsearDorsal,
  parsearEstatura,
  parsearFechaNacimiento,
  parsearPeso,
} from './datos-fisicos';
import {
  candidatosDeEquipo,
  describirJugador,
  DorsalOcupadoError,
  FotoJugadorError,
  JugadoresService,
  parsearNombreJugador,
  type Jugador,
} from './jugadores.service';
import { esPosicion, ETIQUETA_POSICION, POSICIONES } from './posicion';

export const FLUJO_EDITAR_JUGADOR = 'editar-jugador';

const PASOS = {
  equipo: 'equipo',
  jugador: 'jugador',
  menu: 'menu',
  nombre: 'nombre',
  dorsal: 'dorsal',
  posicion: 'posicion',
  fechaNacimiento: 'fecha-nacimiento',
  peso: 'peso',
  estatura: 'estatura',
  foto: 'foto',
} as const;

const PREFIJO_JUGADOR = 'ej:j:';
const PREFIJO_POSICION = 'ej:p:';
const OPCION_NOMBRE = 'ej:m:nombre';
const OPCION_DORSAL = 'ej:m:dorsal';
const OPCION_POSICION = 'ej:m:posicion';
const OPCION_FECHA = 'ej:m:fecha';
const OPCION_PESO = 'ej:m:peso';
const OPCION_ESTATURA = 'ej:m:estatura';
const OPCION_FOTO = 'ej:m:foto';
const OPCION_LISTO = 'ej:m:listo';
const ACCION_FOTO_QUITAR = 'ej:f:quitar';
const ACCION_FOTO_VOLVER = 'ej:f:volver';

/**
 * "ninguno"/"ninguna", explícito: deja al jugador sin dorsal.
 *
 * A propósito no incluye el texto vacío: un mensaje sin `texto` también
 * puede ser la entrega tardía de un tap de botón viejo (`seleccionId` sin
 * `texto`), y tratar ESO como "ninguno" borraría el dorsal de alguien sin
 * que nadie haya escrito nada. Vacío se rechaza como cualquier otra entrada
 * no reconocida, igual que en `pasoNombre`/`pasoFechaNacimiento`/`pasoPeso`.
 */
function pideDejarSinDorsal(texto: string): boolean {
  const limpio = texto.trim().toLowerCase();

  return limpio === 'ninguno' || limpio === 'ninguna';
}

const CLAVE_JUGADOR_ID = 'jugadorId';
/** Nota efímera que el menú muestra una vez y descarta ("Guardado ✅"). */
const CLAVE_AVISO = 'aviso';

const BOTONES_POSICION: Boton[] = POSICIONES.map((p) => ({
  id: `${PREFIJO_POSICION}${p}`,
  texto: ETIQUETA_POSICION[p],
}));

/**
 * `/editarjugador`: nombre, dorsal, posición y datos básicos (fecha de
 * nacimiento, peso, estatura), en un menú al que se vuelve después de cada
 * dato -- mismo patrón conversacional que `PlantillaFlujo` (selector de
 * equipo → elegir jugador → acción), con `rolMinimo: 'editor'` porque acá, a
 * diferencia de `/plantilla`, no hay nada que un viewer venga a solo mirar.
 */
@Injectable()
export class EditarJugadorFlujo {
  private readonly logger = new Logger(EditarJugadorFlujo.name);

  constructor(
    private readonly jugadores: JugadoresService,
    private readonly equipos: EquiposService,
    private readonly membresias: MembresiasService,
    private readonly moduleRef: ModuleRef,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_EDITAR_JUGADOR,
      pasoInicial: PASOS.equipo,
      pasos: [
        pasoSelectorEquipo(PASOS.equipo, this.membresias, {
          siguiente: PASOS.jugador,
          rolMinimo: 'editor',
          pregunta: textos.editar.preguntaEquipo,
        }),
        this.pasoJugador(),
        this.pasoMenu(),
        this.pasoNombre(),
        this.pasoDorsal(),
        this.pasoPosicion(),
        this.pasoFechaNacimiento(),
        this.pasoPeso(),
        this.pasoEstatura(),
        this.pasoFoto(),
      ],
    };
  }

  // --- Elegir jugador -----------------------------------------------------

  private pasoJugador(): Paso {
    const preguntar = async (ctx: ContextoFlujo): Promise<RespuestaBot> => {
      const plantilla = await this.jugadores.listar(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));
      const botones = botonesDeOpciones(
        plantilla.map((j) => ({ id: `${PREFIJO_JUGADOR}${j.id}`, texto: describirJugador(j) })),
      );

      return { texto: textos.editar.elegirJugador(), botones };
    };

    return {
      id: PASOS.jugador,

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
          pasoId: PASOS.menu,
          datos: { [CLAVE_JUGADOR_ID]: seleccion.slice(PREFIJO_JUGADOR.length) },
        };
      },
    };
  }

  // --- Menú de edición ------------------------------------------------------

  private pasoMenu(): Paso {
    const botones: Boton[] = [
      { id: OPCION_NOMBRE, texto: textos.editar.botonNombre },
      { id: OPCION_DORSAL, texto: textos.editar.botonDorsal },
      { id: OPCION_POSICION, texto: textos.editar.botonPosicion },
      { id: OPCION_FECHA, texto: textos.editar.botonFechaNacimiento },
      { id: OPCION_PESO, texto: textos.editar.botonPeso },
      { id: OPCION_ESTATURA, texto: textos.editar.botonEstatura },
      { id: OPCION_FOTO, texto: textos.editar.botonFoto },
      { id: OPCION_LISTO, texto: textos.editar.botonListo },
    ];

    const preguntar = (ctx: ContextoFlujo, jugador: Jugador): RespuestaBot => {
      const aviso = leerTexto(ctx.datos, CLAVE_AVISO);
      const texto = [aviso, textos.editar.menu(describirJugador(jugador))].filter(Boolean);

      return { texto: texto.join('\n'), botones };
    };

    return {
      id: PASOS.menu,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const jugador = await this.jugadorDe(ctx);

        if (!jugador) return { transicion: this.jugadorPerdido() };

        const respuesta = preguntar(ctx, jugador);

        ctx.datos[CLAVE_AVISO] = '';

        return { respuesta };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const jugador = await this.jugadorDe(ctx);

        if (!jugador) return this.jugadorPerdido();

        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === OPCION_NOMBRE) return { tipo: 'ir', pasoId: PASOS.nombre };
        if (seleccion === OPCION_DORSAL) return { tipo: 'ir', pasoId: PASOS.dorsal };
        if (seleccion === OPCION_POSICION) return { tipo: 'ir', pasoId: PASOS.posicion };
        if (seleccion === OPCION_FECHA) return { tipo: 'ir', pasoId: PASOS.fechaNacimiento };
        if (seleccion === OPCION_PESO) return { tipo: 'ir', pasoId: PASOS.peso };
        if (seleccion === OPCION_ESTATURA) return { tipo: 'ir', pasoId: PASOS.estatura };
        if (seleccion === OPCION_FOTO) return { tipo: 'ir', pasoId: PASOS.foto };

        if (seleccion === OPCION_LISTO) {
          return { tipo: 'finalizar', respuesta: { texto: textos.editar.listo() } };
        }

        return { tipo: 'repetir', respuesta: preguntar(ctx, jugador) };
      },
    };
  }

  // --- Nombre y dorsal: texto libre validado -------------------------------

  private pasoNombre(): Paso {
    const preguntar = (): RespuestaBot => ({ texto: textos.editar.nombre.pregunta() });

    return {
      id: PASOS.nombre,

      entrar: () => Promise.resolve({ respuesta: preguntar() }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const nombre = parsearNombreJugador(ctx.mensaje.texto ?? '');

        if (nombre === null) {
          return { tipo: 'repetir', respuesta: { texto: textos.editar.nombre.invalido() } };
        }

        if (!(await this.puedeEditar(ctx))) return this.sinPermiso();

        await this.jugadores.actualizarNombre(
          leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
          leerTexto(ctx.datos, CLAVE_JUGADOR_ID),
          nombre,
        );

        return this.alMenuConAviso();
      },
    };
  }

  private pasoDorsal(): Paso {
    const preguntar = (): RespuestaBot => ({ texto: textos.editar.dorsal.pregunta() });

    return {
      id: PASOS.dorsal,

      entrar: () => Promise.resolve({ respuesta: preguntar() }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const escrito = ctx.mensaje.texto ?? '';
        const sinDorsal = pideDejarSinDorsal(escrito);
        const dorsal = sinDorsal ? null : parsearDorsal(escrito);

        if (!sinDorsal && dorsal === null) {
          return { tipo: 'repetir', respuesta: { texto: textos.editar.dorsal.invalido() } };
        }

        if (!(await this.puedeEditar(ctx))) return this.sinPermiso();

        try {
          await this.jugadores.actualizarDorsal(
            leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
            leerTexto(ctx.datos, CLAVE_JUGADOR_ID),
            dorsal,
          );
        } catch (error) {
          // No solo `DorsalOcupadoError`: si dos ediciones chocan justo
          // entre el chequeo y la escritura (mismo dorsal libre, casi al
          // mismo tiempo), lo que llega es el error crudo del índice único
          // de la base, no la excepción propia. Sin este fallback, ese
          // error se propagaba sin manejar en vez de pedir reintentar.
          const mensaje =
            error instanceof DorsalOcupadoError
              ? textos.editar.dorsal.ocupado(error.message)
              : textos.editar.dorsal.noGuardado();

          return { tipo: 'repetir', respuesta: { texto: mensaje } };
        }

        return this.alMenuConAviso();
      },
    };
  }

  // --- Posición: cuatro botones, sin texto libre ---------------------------

  private pasoPosicion(): Paso {
    const preguntar = (): RespuestaBot => ({
      texto: textos.editar.posicion.pregunta(),
      botones: BOTONES_POSICION,
    });

    return {
      id: PASOS.posicion,

      entrar: () => Promise.resolve({ respuesta: preguntar() }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = (ctx.mensaje.seleccionId ?? '').slice(PREFIJO_POSICION.length);

        if (!esPosicion(seleccion)) {
          return { tipo: 'repetir', respuesta: preguntar() };
        }

        if (!(await this.puedeEditar(ctx))) return this.sinPermiso();

        await this.jugadores.actualizarPosicion(
          leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
          leerTexto(ctx.datos, CLAVE_JUGADOR_ID),
          seleccion,
        );

        return this.alMenuConAviso();
      },
    };
  }

  // --- Fecha de nacimiento, peso, estatura: texto libre validado -----------

  private pasoFechaNacimiento(): Paso {
    const preguntar = (): RespuestaBot => ({ texto: textos.editar.fechaNacimiento.pregunta() });

    return {
      id: PASOS.fechaNacimiento,

      entrar: () => Promise.resolve({ respuesta: preguntar() }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const fechaNacimiento = parsearFechaNacimiento(ctx.mensaje.texto ?? '');

        if (fechaNacimiento === null) {
          return {
            tipo: 'repetir',
            respuesta: { texto: textos.editar.fechaNacimiento.invalida() },
          };
        }

        if (!(await this.puedeEditar(ctx))) return this.sinPermiso();

        const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
        const jugadorId = leerTexto(ctx.datos, CLAVE_JUGADOR_ID);
        const jugador = await this.jugadorDe(ctx);

        await this.jugadores.actualizarDatosFisicos(equipoId, jugadorId, { fechaNacimiento });

        let avisoExtra = '';
        if (jugador) {
          const candidatos = await candidatosDeEquipo(
            this.equipos,
            this.jugadores,
            equipoId,
            jugador.nombre,
            fechaNacimiento,
          );
          const duplicadoExacto = candidatos.find(
            (c) =>
              c.coincidencia === 'nombre_y_fecha' &&
              (!jugador.personaId || !c.personaId || c.personaId !== jugador.personaId),
          );

          if (duplicadoExacto) {
            avisoExtra = `\n${textos.editar.posibleDuplicadoFecha(jugador.nombre, duplicadoExacto.equipoNombre)}`;
          }
        }

        return this.alMenuConAviso(avisoExtra);
      },
    };
  }

  private pasoPeso(): Paso {
    const preguntar = (): RespuestaBot => ({ texto: textos.editar.peso.pregunta() });

    return {
      id: PASOS.peso,

      entrar: () => Promise.resolve({ respuesta: preguntar() }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const pesoKg = parsearPeso(ctx.mensaje.texto ?? '');

        if (pesoKg === null) {
          return { tipo: 'repetir', respuesta: { texto: textos.editar.peso.invalido() } };
        }

        if (!(await this.puedeEditar(ctx))) return this.sinPermiso();

        await this.jugadores.actualizarDatosFisicos(
          leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
          leerTexto(ctx.datos, CLAVE_JUGADOR_ID),
          { pesoKg },
        );

        return this.alMenuConAviso();
      },
    };
  }

  private pasoEstatura(): Paso {
    const preguntar = (): RespuestaBot => ({ texto: textos.editar.estatura.pregunta() });

    return {
      id: PASOS.estatura,

      entrar: () => Promise.resolve({ respuesta: preguntar() }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const estaturaCm = parsearEstatura(ctx.mensaje.texto ?? '');

        if (estaturaCm === null) {
          return { tipo: 'repetir', respuesta: { texto: textos.editar.estatura.invalida() } };
        }

        if (!(await this.puedeEditar(ctx))) return this.sinPermiso();

        await this.jugadores.actualizarDatosFisicos(
          leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
          leerTexto(ctx.datos, CLAVE_JUGADOR_ID),
          { estaturaCm },
        );

        return this.alMenuConAviso();
      },
    };
  }

  // --- Foto del jugador: imagen adjunta al bucket privado R2 ---------------

  private pasoFoto(): Paso {
    const botonesFoto: Boton[] = [
      { id: ACCION_FOTO_QUITAR, texto: textos.editar.foto.botonQuitar },
      { id: ACCION_FOTO_VOLVER, texto: textos.editar.foto.botonVolver },
    ];

    const preguntar = (texto: string = textos.editar.foto.pregunta()): RespuestaBot => ({
      texto,
      botones: botonesFoto,
    });

    return {
      id: PASOS.foto,

      entrar: (): Promise<Entrada> => {
        if (!this.jugadores.almacenamientoFotosActivo) {
          return Promise.resolve({
            transicion: {
              tipo: 'ir',
              pasoId: PASOS.menu,
              datos: { [CLAVE_AVISO]: textos.editar.foto.noConfigurado() },
            },
          });
        }
        return Promise.resolve({ respuesta: preguntar() });
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const textoLimpio = (ctx.mensaje.texto ?? '').trim().toLowerCase();

        if (seleccion === ACCION_FOTO_VOLVER || textoLimpio === 'volver') {
          return { tipo: 'ir', pasoId: PASOS.menu };
        }

        if (
          seleccion === ACCION_FOTO_QUITAR ||
          textoLimpio === 'quitar' ||
          textoLimpio === 'ninguna'
        ) {
          if (!(await this.puedeEditar(ctx))) return this.sinPermiso();
          await this.jugadores.quitarFoto(
            leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
            leerTexto(ctx.datos, CLAVE_JUGADOR_ID),
          );
          return {
            tipo: 'ir',
            pasoId: PASOS.menu,
            datos: { [CLAVE_AVISO]: textos.editar.foto.eliminada() },
          };
        }

        const adjunto = ctx.mensaje.imagenAdjunta;
        if (!adjunto) {
          return { tipo: 'repetir', respuesta: preguntar(textos.editar.foto.sinImagen()) };
        }

        if (!(await this.puedeEditar(ctx))) return this.sinPermiso();

        const canales = this.obtenerCanales();
        const adaptador = canales?.obtener(ctx.mensaje.canal);
        if (!adaptador?.descargarArchivo) {
          return {
            tipo: 'repetir',
            respuesta: preguntar(
              textos.editar.foto.invalida('este canal aún no permite descargar fotos'),
            ),
          };
        }

        try {
          const bytes = await adaptador.descargarArchivo(adjunto.archivoId, MAX_BYTES_FOTO);
          await this.jugadores.actualizarFoto(
            leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
            leerTexto(ctx.datos, CLAVE_JUGADOR_ID),
            bytes,
          );
        } catch (error) {
          if (error instanceof FotoJugadorError || error instanceof ArchivoDemasiadoGrandeError) {
            return {
              tipo: 'repetir',
              respuesta: preguntar(textos.editar.foto.invalida(error.message)),
            };
          }
          this.logger.warn(
            `Error procesando foto de jugador en /editarjugador: ${
              error instanceof Error ? error.name : 'desconocido'
            }`,
          );
          return {
            tipo: 'repetir',
            respuesta: preguntar(
              textos.editar.foto.invalida(
                'no pudimos descargar o guardar la imagen en este momento',
              ),
            ),
          };
        }

        return this.alMenuConAviso();
      },
    };
  }

  private obtenerCanales(): ChannelRegistry | null {
    try {
      return this.moduleRef.get(ChannelRegistry, { strict: false });
    } catch {
      return null;
    }
  }

  // --- Comunes --------------------------------------------------------------

  private alMenuConAviso(extra = ''): Transicion {
    return {
      tipo: 'ir',
      pasoId: PASOS.menu,
      datos: { [CLAVE_AVISO]: `${textos.editar.guardado()}${extra}` },
    };
  }

  private async jugadorDe(ctx: ContextoFlujo): Promise<Jugador | null> {
    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
    const jugadorId = leerTexto(ctx.datos, CLAVE_JUGADOR_ID);
    const plantilla = await this.jugadores.listar(equipoId, true);

    return plantilla.find((j) => j.id === jugadorId) ?? null;
  }

  private jugadorPerdido(): Transicion {
    return { tipo: 'finalizar', respuesta: { texto: textos.editar.ningunoEncontrado() } };
  }

  /**
   * Revalida el rol antes de escribir (RF-7.2): el rol pudo cambiar entre
   * que se mostró el menú y se contestó, mismo criterio que el resto de los
   * flujos que editan la plantilla.
   */
  private async puedeEditar(ctx: ContextoFlujo): Promise<boolean> {
    return ctx.usuarioId
      ? this.membresias.puedeEscribir(
          ctx.usuarioId,
          leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
          'editor',
        )
      : false;
  }

  private sinPermiso(): Transicion {
    return {
      tipo: 'finalizar',
      respuesta: { texto: textosComunes.sinPermisoPara('editar jugadores') },
    };
  }
}
