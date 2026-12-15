import { Injectable } from '@nestjs/common';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import {
  CLAVE_EQUIPO_ID,
  CLAVE_EQUIPO_NOMBRE,
  pasoSelectorEquipo,
} from '../conversacion/pasos-comunes/selector-equipo';
import { botonesDeOpciones, ID_VER_MAS_LEGADO } from '../conversacion/pasos-comunes/opciones';
import { EquiposService } from '../equipos/equipos.service';
import { MembresiasService } from '../identidad/membresias.service';
import { NinosService } from '../ninos/ninos.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos as textosFacturacion } from '../textos/facturacion';
import { textos } from '../textos/jugadores';
import {
  CLAVE_ALTAS,
  CLAVE_AVISO_PLANTILLA,
  COMANDO_LISTO_PLANTILLA,
  pasoCargarPlantilla,
  type DuplicadoDetectadoEnAlta,
} from './pasos-plantilla';
import {
  candidatosDeEquipo,
  describirJugador,
  formatearListaJugadores,
  JugadoresService,
  type CandidatoAcademia,
} from './jugadores.service';

export const FLUJO_PLANTILLA = 'plantilla';

const PASOS = {
  equipo: 'equipo',
  ver: 'ver',
  agregarModo: 'agregar-modo',
  agregar: 'agregar',
  fusionarConfirmar: 'fusionar-confirmar',
  agregarBuscarNombre: 'agregar-buscar-nombre',
  agregarElegirCandidato: 'agregar-elegir-candidato',
  bajaElegir: 'baja-elegir',
} as const;

const OPCION_AGREGAR = 'pl:agregar';
const OPCION_BAJA = 'pl:baja';
const OPCION_CERRAR = 'pl:cerrar';
const OPCION_MODO_LISTA = 'pl:m:lista';
const OPCION_MODO_ACADEMIA = 'pl:m:academia';
const PREFIJO_BAJA = 'pl:b:';
const PREFIJO_CANDIDATO = 'pl:c:';
const PREFIJO_FUSION_ALTA = 'pl:fd:';
const OPCION_FUSION_OK = 'pl:fus:ok';
const OPCION_FUSION_NO = 'pl:fus:no';
const CLAVE_BUSQUEDA = 'busquedaAcademia';
const CLAVE_DUPLICADOS_ALTA = 'plantillaDuplicadosAlta';
const CLAVE_FUSION_ACTUAL = 'plantillaFusionActual';

@Injectable()
export class PlantillaFlujo {
  constructor(
    private readonly jugadores: JugadoresService,
    private readonly equipos: EquiposService,
    private readonly membresias: MembresiasService,
    private readonly ninos: NinosService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_PLANTILLA,
      pasoInicial: PASOS.equipo,
      pasos: [
        pasoSelectorEquipo(PASOS.equipo, this.membresias, {
          siguiente: PASOS.ver,
          pregunta: textos.preguntaEquipo,
        }),
        this.pasoVer(),
        this.pasoAgregarModo(),
        pasoCargarPlantilla(PASOS.agregar, this.jugadores, this.equipos, {
          claveEquipoId: CLAVE_EQUIPO_ID,
          // A diferencia del onboarding, acá el equipo ya existía: el rol pudo
          // cambiar entre que se abrió el flujo y se escribe.
          puedeEscribir: (ctx) =>
            ctx.usuarioId
              ? this.membresias.puedeEscribir(
                  ctx.usuarioId,
                  leerTexto(ctx.datos, CLAVE_EQUIPO_ID),
                  'editor',
                )
              : Promise.resolve(false),
          alDetectarDuplicados: async (ctx, duplicados) => {
            const academiaId = duplicados[0]?.academiaId;
            if (!academiaId || !ctx.usuarioId) return {};

            const esAdmin = await this.membresias.esAdminDeAcademia(ctx.usuarioId, academiaId);
            if (!esAdmin) return {};

            // Máximo 8 botones por mensaje y acumulación con índice estable en
            // sesión (tope 30) para que tocar un botón de un lote anterior nunca
            // apunte al duplicado de un lote posterior.
            const previos = leerDuplicadosAlta(ctx.datos);
            const disponibles = Math.max(0, 30 - previos.length);
            const visibles = duplicados.slice(0, Math.min(8, disponibles));
            const baseIndice = previos.length;

            if (visibles.length === 0) return {};

            return {
              botones: botonesDeOpciones(
                visibles.map((d, idx) => ({
                  id: `${PREFIJO_FUSION_ALTA}${baseIndice + idx}`,
                  texto: textos.cargarPlantilla.botonFusionar(d.creadoNombre),
                })),
              ),
              datos: { [CLAVE_DUPLICADOS_ALTA]: [...previos, ...visibles] },
            };
          },
          alRecibirSeleccion: (ctx, seleccionId) => {
            if (!seleccionId.startsWith(PREFIJO_FUSION_ALTA)) return Promise.resolve(null);

            const indice = Number(seleccionId.slice(PREFIJO_FUSION_ALTA.length));
            const lista = leerDuplicadosAlta(ctx.datos);
            const elegido = Number.isInteger(indice) ? lista[indice] : undefined;

            if (!elegido) return Promise.resolve(null);

            return Promise.resolve({
              tipo: 'ir',
              pasoId: PASOS.fusionarConfirmar,
              datos: { [CLAVE_FUSION_ACTUAL]: elegido },
            });
          },
          alTerminar: (_ctx, cargados) => ({
            tipo: 'finalizar',
            respuesta: {
              texto:
                cargados === 0
                  ? textos.agregar.ningunoAgregado()
                  : textos.agregar.agregados(cargados),
            },
          }),
        }),
        this.pasoFusionarConfirmar(),
        this.pasoAgregarBuscarNombre(),
        this.pasoAgregarElegirCandidato(),
        this.pasoBajaElegir(),
      ],
    };
  }

  /** Muestra la plantilla; las acciones de edición solo si el rol alcanza. */
  private pasoVer(): Paso {
    return {
      id: PASOS.ver,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
        const lista = await this.jugadores.listar(equipoId);
        const puedeEditar = ctx.usuarioId
          ? await this.membresias.puedeEscribir(ctx.usuarioId, equipoId, 'editor')
          : false;

        const cuerpo = formatearListaJugadores(lista, textos.ver.plantillaVacia());
        // Editor en una academia en solo lectura: ve la plantilla, sin editar, y sabe por qué.
        const bloqueado =
          !puedeEditar &&
          !!ctx.usuarioId &&
          (await this.membresias.puede(ctx.usuarioId, equipoId, 'editor'));
        const encabezado = textos.ver.encabezado(
          leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE),
          lista.length,
          cuerpo,
        );

        return {
          respuesta: {
            texto: bloqueado ? `${encabezado}\n\n${textosFacturacion.bloqueado()}` : encabezado,
            botones: puedeEditar
              ? [
                  { id: OPCION_AGREGAR, texto: textos.ver.botonAgregar },
                  ...(lista.length > 0 ? [{ id: OPCION_BAJA, texto: textos.ver.botonBaja }] : []),
                  { id: OPCION_CERRAR, texto: textos.ver.botonCerrar },
                ]
              : undefined,
          },
        };
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;

        if (seleccion === OPCION_AGREGAR) {
          return Promise.resolve({ tipo: 'ir', pasoId: PASOS.agregarModo });
        }

        if (seleccion === OPCION_BAJA) {
          return Promise.resolve({
            tipo: 'ir',
            pasoId: PASOS.bajaElegir,
          });
        }

        // Con respuesta explícita: un `finalizar` mudo dejaba al usuario con
        // un "ese botón ya no está disponible" al tocar "Listo".
        return Promise.resolve({
          tipo: 'finalizar',
          respuesta: { texto: textos.ver.cerrado() },
        });
      },
    };
  }

  /**
   * "Agregar" ahora tiene dos caminos: pegar una lista (lo de siempre) o
   * buscar a alguien que ya juega en otro equipo de la academia, para
   * vincularlo en vez de crear una ficha nueva sin relación (Frente A).
   */
  private pasoAgregarModo(): Paso {
    return {
      id: PASOS.agregarModo,

      entrar: () =>
        Promise.resolve({
          respuesta: {
            texto: textos.agregar.elegirModo.pregunta(),
            botones: [
              { id: OPCION_MODO_LISTA, texto: textos.agregar.elegirModo.botonLista },
              { id: OPCION_MODO_ACADEMIA, texto: textos.agregar.elegirModo.botonDeAcademia },
            ],
          },
        }),

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;

        if (seleccion === OPCION_MODO_ACADEMIA) {
          return Promise.resolve({ tipo: 'ir', pasoId: PASOS.agregarBuscarNombre });
        }

        // Cualquier otra cosa (incluido tocar "Pegar lista") va al camino de
        // siempre, que ya sabe interpretar texto libre.
        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.agregar,
          datos: { [CLAVE_ALTAS]: 0 },
        });
      },
    };
  }

  private pasoAgregarBuscarNombre(): Paso {
    return {
      id: PASOS.agregarBuscarNombre,

      entrar: () =>
        Promise.resolve({
          respuesta: { texto: textos.agregar.buscarNombre.pregunta() },
        }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const nombre = ctx.mensaje.texto?.trim();

        if (!nombre) {
          return { tipo: 'repetir', respuesta: { texto: textos.agregar.buscarNombre.pregunta() } };
        }

        const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
        const candidatos = await candidatosDeEquipo(this.equipos, this.jugadores, equipoId, nombre);

        if (candidatos.length === 0) {
          return {
            tipo: 'repetir',
            respuesta: { texto: textos.agregar.buscarNombre.sinCandidatos(nombre) },
          };
        }

        return {
          tipo: 'ir',
          pasoId: PASOS.agregarElegirCandidato,
          datos: { [CLAVE_BUSQUEDA]: nombre },
        };
      },
    };
  }

  private pasoAgregarElegirCandidato(): Paso {
    return {
      id: PASOS.agregarElegirCandidato,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const candidatos = await this.candidatosDe(ctx);
        const botones = botonesDeOpciones(
          candidatos.map((c) => ({
            id: `${PREFIJO_CANDIDATO}${c.jugadorId}`,
            // El equipo va primero: el botón se recorta a 20 caracteres
            // (`botonesDeOpciones`) y es lo que de verdad distingue entre
            // candidatos — el nombre ya lo escribió el usuario recién.
            texto: `${c.equipoNombre} — ${describirJugador({ nombre: c.nombre, dorsal: c.dorsal ?? undefined })}`,
          })),
        );

        return { respuesta: { texto: textos.agregar.elegirCandidato.pregunta(), botones } };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        // La búsqueda por academia no hace falta para descartar un botón
        // viejo o un texto suelto: se pide solo en las dos ramas que sí la
        // usan, no antes de saber cuál es.
        if (seleccion === ID_VER_MAS_LEGADO) {
          return { tipo: 'ir', pasoId: PASOS.agregarElegirCandidato };
        }

        if (!seleccion.startsWith(PREFIJO_CANDIDATO)) {
          return { tipo: 'finalizar', respuesta: { texto: textos.agregar.ningunoAgregado() } };
        }

        const candidatos = await this.candidatosDe(ctx);

        const jugadorOrigenId = seleccion.slice(PREFIJO_CANDIDATO.length);
        const candidato = candidatos.find((c) => c.jugadorId === jugadorOrigenId);

        if (!candidato) {
          return {
            tipo: 'finalizar',
            respuesta: { texto: textosComunes.noEncontre('a esa persona') },
          };
        }

        const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);

        // Se relee el permiso en el momento de escribir: el rol pudo cambiar
        // entre que se mostró el botón y se pulsó.
        const puede = ctx.usuarioId
          ? await this.membresias.puedeEscribir(ctx.usuarioId, equipoId, 'editor')
          : false;

        if (!puede) {
          return {
            tipo: 'finalizar',
            respuesta: { texto: textosComunes.sinPermisoPara('editar la plantilla') },
          };
        }

        const vinculado = await this.jugadores.vincularNuevoEquipo(
          equipoId,
          { nombre: candidato.nombre, dorsal: candidato.dorsal ?? undefined },
          jugadorOrigenId,
        );

        return {
          tipo: 'finalizar',
          respuesta: { texto: textos.agregar.vinculado(vinculado.nombre, candidato.equipoNombre) },
        };
      },
    };
  }

  /** Repite la misma búsqueda que armó la lista, para no cargar candidatos completos en `datos`. */
  private candidatosDe(ctx: ContextoFlujo): Promise<CandidatoAcademia[]> {
    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
    const nombre = leerTexto(ctx.datos, CLAVE_BUSQUEDA);

    return candidatosDeEquipo(this.equipos, this.jugadores, equipoId, nombre);
  }

  private pasoBajaElegir(): Paso {
    return {
      id: PASOS.bajaElegir,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        // Incluye a los inactivos en la academia (marcados ⛔): darlos de baja
        // en el equipo libera su dorsal sin reactivarlos ni cobrarlos.
        const lista = await this.jugadores.listarEnEquipo(leerTexto(ctx.datos, CLAVE_EQUIPO_ID));
        const botones = botonesDeOpciones(
          lista.map((j) => ({
            id: `${PREFIJO_BAJA}${j.id}`,
            texto: `${j.inactivoEnAcademia ? '⛔ ' : ''}${describirJugador(j)}`,
          })),
        );

        return {
          respuesta: { texto: textos.baja.pregunta(), botones },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_VER_MAS_LEGADO) {
          return { tipo: 'ir', pasoId: PASOS.bajaElegir };
        }

        if (!seleccion.startsWith(PREFIJO_BAJA)) {
          return { tipo: 'finalizar', respuesta: { texto: textos.baja.ningunoDeBaja() } };
        }

        const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
        const jugadorId = seleccion.slice(PREFIJO_BAJA.length);

        // Se relee el permiso en el momento de escribir: el rol pudo cambiar
        // entre que se mostró el botón y se pulsó.
        const puede = ctx.usuarioId
          ? await this.membresias.puedeEscribir(ctx.usuarioId, equipoId, 'editor')
          : false;

        if (!puede) {
          return {
            tipo: 'finalizar',
            respuesta: { texto: textosComunes.sinPermisoPara('editar la plantilla') },
          };
        }

        const listo = await this.jugadores.desactivar(equipoId, jugadorId);

        return {
          tipo: 'finalizar',
          respuesta: {
            texto: listo ? textos.baja.dadoDeBaja() : textosComunes.noEncontre('a ese jugador'),
          },
        };
      },
    };
  }

  private pasoFusionarConfirmar(): Paso {
    return {
      id: PASOS.fusionarConfirmar,

      entrar: (ctx: ContextoFlujo): Promise<Entrada> => {
        const duplicado = leerFusionActual(ctx.datos);

        if (!duplicado) {
          return Promise.resolve({
            transicion: {
              tipo: 'ir',
              pasoId: PASOS.agregar,
              datos: {
                [CLAVE_AVISO_PLANTILLA]:
                  textos.cargarPlantilla.fusionNoDisponible(COMANDO_LISTO_PLANTILLA),
              },
            },
          });
        }

        return Promise.resolve({
          respuesta: {
            texto: textos.cargarPlantilla.fusionConfirmar(
              duplicado.creadoNombre,
              duplicado.candidatoEquipoNombre,
              leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE),
              duplicado.fechaNacimiento,
            ),
            botones: [
              { id: OPCION_FUSION_OK, texto: textos.cargarPlantilla.botonConfirmarFusion },
              { id: OPCION_FUSION_NO, texto: textos.cargarPlantilla.botonCancelarFusion },
            ],
          },
        });
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const duplicado = leerFusionActual(ctx.datos);

        if (!duplicado || seleccion !== OPCION_FUSION_OK) {
          return {
            tipo: 'ir',
            pasoId: PASOS.agregar,
            datos: {
              [CLAVE_FUSION_ACTUAL]: null,
              [CLAVE_AVISO_PLANTILLA]:
                textos.cargarPlantilla.fusionCancelada(COMANDO_LISTO_PLANTILLA),
            },
          };
        }

        const esAdmin = ctx.usuarioId
          ? await this.membresias.esAdminDeAcademia(ctx.usuarioId, duplicado.academiaId)
          : false;

        if (!esAdmin) {
          return {
            tipo: 'finalizar',
            respuesta: { texto: textosComunes.soloAdmin('fusionar fichas duplicadas') },
          };
        }

        const resultado = await this.ninos.fusionar(
          duplicado.academiaId,
          duplicado.candidatoPersonaId,
          duplicado.creadoPersonaId,
          ctx.usuarioId,
        );

        const aviso =
          resultado.tipo === 'fusionado'
            ? textos.cargarPlantilla.fusionado(resultado.principal.nombre, COMANDO_LISTO_PLANTILLA)
            : textos.cargarPlantilla.fusionNoDisponible(COMANDO_LISTO_PLANTILLA);

        return {
          tipo: 'ir',
          pasoId: PASOS.agregar,
          datos: {
            [CLAVE_FUSION_ACTUAL]: null,
            [CLAVE_AVISO_PLANTILLA]: aviso,
          },
        };
      },
    };
  }
}

function esDuplicadoAlta(valor: unknown): valor is DuplicadoDetectadoEnAlta {
  if (typeof valor !== 'object' || valor === null) return false;
  const obj = valor as Record<string, unknown>;

  return (
    typeof obj.academiaId === 'string' &&
    typeof obj.creadoNombre === 'string' &&
    typeof obj.creadoPersonaId === 'string' &&
    typeof obj.candidatoPersonaId === 'string' &&
    typeof obj.candidatoEquipoNombre === 'string' &&
    (obj.fechaNacimiento === null || typeof obj.fechaNacimiento === 'string') &&
    (obj.coincidencia === 'nombre_y_fecha' || obj.coincidencia === 'solo_nombre')
  );
}

function leerDuplicadosAlta(datos: Record<string, unknown>): DuplicadoDetectadoEnAlta[] {
  const crudo = datos[CLAVE_DUPLICADOS_ALTA];

  return Array.isArray(crudo) ? crudo.filter(esDuplicadoAlta) : [];
}

function leerFusionActual(datos: Record<string, unknown>): DuplicadoDetectadoEnAlta | null {
  const crudo = datos[CLAVE_FUSION_ACTUAL];

  return esDuplicadoAlta(crudo) ? crudo : null;
}
