import { Injectable } from '@nestjs/common';
import type { Boton } from '../channels/channel.types';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { botonesDeOpciones } from '../conversacion/pasos-comunes/opciones';
import { MembresiasService } from '../identidad/membresias.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/ninos';
import {
  detectarDuplicadosAcademia,
  normalizarNombre,
  type TipoCoincidenciaDuplicado,
} from './duplicados';
import { NinosService, type NinoAcademia, type ResultadoCambio } from './ninos.service';

export const FLUJO_NINOS = 'ninos';

const PASOS = {
  academia: 'academia',
  lista: 'lista',
  detalle: 'detalle',
  duplicados: 'duplicados',
  fusionar: 'fusionar',
} as const;

const CLAVE_ACADEMIA_ID = 'ninosAcademiaId';
const CLAVE_ACADEMIA_NOMBRE = 'ninosAcademiaNombre';
const CLAVE_PERSONA_ID = 'ninosPersonaId';
const CLAVE_PAGINA = 'ninosPagina';
const CLAVE_PARES_DUPLICADOS = 'ninosParesDuplicados';
const CLAVE_FUSION_PAR = 'ninosFusionPar';
const CLAVE_FILTRO_DUPLICADOS_PERSONA = 'ninosFiltroDuplicadosPersona';

// `nn:` + uuid entra holgado en los 64 bytes de un botón de Telegram.
const PREFIJO_ACADEMIA = 'nn:a:';
const PREFIJO_NINO = 'nn:p:';
const PREFIJO_PAGINA = 'nn:pg:';
const PREFIJO_DUPLICADO = 'nn:dp:';
const ID_INACTIVAR = 'nn:inactivar';
const ID_CANCELAR = 'nn:cancelar';
const ID_ACTIVAR = 'nn:activar';
const ID_DUPLICADOS = 'nn:dups';
const ID_FUSIONAR_DESDE_DETALLE = 'nn:fus:nino';
const ID_CONSERVAR_1 = 'nn:f:1';
const ID_CONSERVAR_2 = 'nn:f:2';
const ID_LISTA = 'nn:lista';
const ID_LISTO = 'nn:listo';

interface ParGuardado {
  primeroId: string;
  segundoId: string;
  coincidencia: TipoCoincidenciaDuplicado;
}

/**
 * Niños por página. Telegram rechaza más de 100 botones en un mensaje y una
 * academia puede tener 150: se pagina con margen para los de navegación.
 */
export const NINOS_POR_PAGINA = 40;

const BOTONES_DESPUES: Boton[] = [
  { id: ID_LISTA, texto: textos.botonLista },
  { id: ID_LISTO, texto: textos.botonListo },
];

/**
 * `/ninos` (solo admin): el estado de cada niño en la academia, que decide qué
 * se ve en el bot y qué se factura. Inactivar se programa para el cierre del
 * mes (ver `NinosService`). También detecta y permite fusionar fichas duplicadas.
 */
@Injectable()
export class NinosFlujo {
  constructor(
    private readonly ninos: NinosService,
    private readonly membresias: MembresiasService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_NINOS,
      pasoInicial: PASOS.academia,
      pasos: [
        this.pasoAcademia(),
        this.pasoLista(),
        this.pasoDetalle(),
        this.pasoDuplicados(),
        this.pasoFusionar(),
      ],
    };
  }

  private pasoAcademia(): Paso {
    return {
      id: PASOS.academia,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const academias = ctx.usuarioId
          ? await this.membresias.academiasQueAdministra(ctx.usuarioId)
          : [];

        if (academias.length === 0) {
          return { transicion: finalizar(textosComunes.soloAdmin(textos.accion)) };
        }

        if (academias.length === 1) {
          return {
            transicion: {
              tipo: 'ir',
              pasoId: PASOS.lista,
              datos: {
                [CLAVE_ACADEMIA_ID]: academias[0].academiaId,
                [CLAVE_ACADEMIA_NOMBRE]: academias[0].nombre,
              },
            },
          };
        }

        return {
          respuesta: {
            texto: textos.preguntaAcademia,
            botones: botonesDeOpciones(
              academias.map((a) => ({ id: `${PREFIJO_ACADEMIA}${a.academiaId}`, texto: a.nombre })),
            ),
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const academias = ctx.usuarioId
          ? await this.membresias.academiasQueAdministra(ctx.usuarioId)
          : [];
        const elegida = academias.find((a) => `${PREFIJO_ACADEMIA}${a.academiaId}` === seleccion);

        if (!elegida) return finalizar(textos.fin());

        return {
          tipo: 'ir',
          pasoId: PASOS.lista,
          datos: {
            [CLAVE_ACADEMIA_ID]: elegida.academiaId,
            [CLAVE_ACADEMIA_NOMBRE]: elegida.nombre,
          },
        };
      },
    };
  }

  private pasoLista(): Paso {
    return {
      id: PASOS.lista,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const academia = leerTexto(ctx.datos, CLAVE_ACADEMIA_NOMBRE);
        const lista = await this.ninos.listar(leerTexto(ctx.datos, CLAVE_ACADEMIA_ID));

        if (lista.length === 0) return { transicion: finalizar(textos.sinNinos(academia)) };

        const programados = lista.filter((n) => n.inactivacionProgramadaPara).length;
        const activos = lista.filter((n) => n.estado === 'activo').length;
        const duplicados = detectarDuplicadosAcademia(lista);
        const paginas = Math.ceil(lista.length / NINOS_POR_PAGINA);
        const pagina = Math.min(Number(ctx.datos[CLAVE_PAGINA] ?? 0) || 0, paginas - 1);
        const desde = pagina * NINOS_POR_PAGINA;
        const etiquetas = etiquetasDe(lista);

        const navegacion: Boton[] = [
          ...(pagina > 0
            ? [{ id: `${PREFIJO_PAGINA}${pagina - 1}`, texto: textos.botonAnteriores }]
            : []),
          ...(pagina < paginas - 1
            ? [{ id: `${PREFIJO_PAGINA}${pagina + 1}`, texto: textos.botonSiguientes }]
            : []),
        ];

        return {
          respuesta: {
            texto: [
              textos.resumen(
                academia,
                activos,
                programados,
                lista.length - activos,
                duplicados.length,
              ),
              ...(paginas > 1 ? ['', textos.pagina(pagina + 1, paginas)] : []),
            ].join('\n'),
            botones: [
              ...botonesDeOpciones(
                lista.slice(desde, desde + NINOS_POR_PAGINA).map((n) => ({
                  id: `${PREFIJO_NINO}${n.personaId}`,
                  texto: `${textos.icono(n.estado, Boolean(n.inactivacionProgramadaPara))} ${etiquetas.get(n.personaId)}`,
                })),
              ),
              ...navegacion,
              ...(duplicados.length > 0
                ? [{ id: ID_DUPLICADOS, texto: textos.botonDuplicados(duplicados.length) }]
                : []),
              { id: ID_LISTO, texto: textos.botonListo },
            ],
          },
        };
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_DUPLICADOS) {
          return Promise.resolve({
            tipo: 'ir',
            pasoId: PASOS.duplicados,
            datos: { [CLAVE_FILTRO_DUPLICADOS_PERSONA]: '' },
          });
        }

        if (seleccion.startsWith(PREFIJO_PAGINA)) {
          return Promise.resolve({
            tipo: 'ir',
            pasoId: PASOS.lista,
            datos: { [CLAVE_PAGINA]: Number(seleccion.slice(PREFIJO_PAGINA.length)) || 0 },
          });
        }

        if (!seleccion.startsWith(PREFIJO_NINO)) return Promise.resolve(finalizar(textos.fin()));

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.detalle,
          datos: { [CLAVE_PERSONA_ID]: seleccion.slice(PREFIJO_NINO.length) },
        });
      },
    };
  }

  private pasoDetalle(): Paso {
    return {
      id: PASOS.detalle,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
        const personaId = leerTexto(ctx.datos, CLAVE_PERSONA_ID);
        const nino = await this.ninos.obtener(academiaId, personaId);

        if (!nino) return { transicion: finalizar(textos.noEncontrado()) };

        const duplicados = await this.ninos.duplicadosDe(academiaId, personaId);

        return {
          respuesta: {
            texto: textos.detalle(
              nino.nombre,
              nino.estado,
              nino.inactivacionProgramadaPara,
              nino.equipos,
              nino.fechaNacimiento,
            ),
            botones: [
              accionDe(nino),
              ...(duplicados.length > 0
                ? [{ id: ID_FUSIONAR_DESDE_DETALLE, texto: textos.botonFusionar }]
                : []),
              ...BOTONES_DESPUES,
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_LISTA) return { tipo: 'ir', pasoId: PASOS.lista };

        const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
        const personaId = leerTexto(ctx.datos, CLAVE_PERSONA_ID);

        if (seleccion === ID_FUSIONAR_DESDE_DETALLE) {
          const duplicados = await this.ninos.duplicadosDe(academiaId, personaId);

          if (duplicados.length === 0) {
            return {
              tipo: 'ir',
              pasoId: PASOS.duplicados,
              datos: { [CLAVE_FILTRO_DUPLICADOS_PERSONA]: '' },
            };
          }

          if (duplicados.length > 1) {
            return {
              tipo: 'ir',
              pasoId: PASOS.duplicados,
              datos: { [CLAVE_FILTRO_DUPLICADOS_PERSONA]: personaId },
            };
          }

          const unico = duplicados[0];

          return {
            tipo: 'ir',
            pasoId: PASOS.fusionar,
            datos: {
              [CLAVE_FUSION_PAR]: {
                primeroId: personaId,
                segundoId: unico.candidato.personaId,
                coincidencia: unico.coincidencia,
              } satisfies ParGuardado,
            },
          };
        }

        if (![ID_INACTIVAR, ID_CANCELAR, ID_ACTIVAR].includes(seleccion)) {
          return finalizar(textos.fin());
        }

        // El permiso se vuelve a mirar al actuar: pudieron quitarle el rol de
        // admin mientras tenía la conversación abierta.
        const sigueSiendoAdmin = ctx.usuarioId
          ? await this.membresias.esAdminDeAcademia(ctx.usuarioId, academiaId)
          : false;

        if (!sigueSiendoAdmin) return finalizar(textosComunes.soloAdmin(textos.accion));

        const antes = await this.ninos.obtener(academiaId, personaId);

        if (!antes) return finalizar(textos.noEncontrado());

        const resultado =
          seleccion === ID_INACTIVAR
            ? await this.ninos.programarInactivacion(academiaId, personaId, ctx.usuarioId)
            : seleccion === ID_CANCELAR
              ? await this.ninos.cancelarInactivacion(academiaId, personaId, ctx.usuarioId)
              : await this.ninos.activar(academiaId, personaId, ctx.usuarioId);

        return {
          tipo: 'repetir',
          respuesta: {
            texto: describirResultado(antes.nombre, resultado),
            botones: BOTONES_DESPUES,
          },
        };
      },
    };
  }

  private pasoDuplicados(): Paso {
    return {
      id: PASOS.duplicados,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
        const academia = leerTexto(ctx.datos, CLAVE_ACADEMIA_NOMBRE);
        const filtroPersonaId = leerTexto(ctx.datos, CLAVE_FILTRO_DUPLICADOS_PERSONA);
        const todos = await this.ninos.listarDuplicados(academiaId);
        const pares = filtroPersonaId
          ? todos.filter(
              (p) =>
                p.primero.personaId === filtroPersonaId || p.segundo.personaId === filtroPersonaId,
            )
          : todos;

        if (pares.length === 0) {
          return {
            respuesta: {
              texto: textos.sinDuplicados(academia),
              botones: BOTONES_DESPUES,
            },
          };
        }

        const visibles = pares.slice(0, 20);
        const guardados: ParGuardado[] = visibles.map((p) => ({
          primeroId: p.primero.personaId,
          segundoId: p.segundo.personaId,
          coincidencia: p.coincidencia,
        }));
        ctx.datos[CLAVE_PARES_DUPLICADOS] = guardados;

        return {
          respuesta: {
            texto: textos.listaDuplicados(
              academia,
              visibles.map((p) => ({
                nombre: p.primero.nombre,
                equiposPrimero: p.primero.equipos,
                equiposSegundo: p.segundo.equipos,
                fechaNacimiento: p.primero.fechaNacimiento ?? p.segundo.fechaNacimiento,
                coincidencia: p.coincidencia,
              })),
            ),
            botones: [
              ...botonesDeOpciones(
                visibles.map((p, idx) => ({
                  id: `${PREFIJO_DUPLICADO}${idx}`,
                  texto: `${p.coincidencia === 'nombre_y_fecha' ? '🎯' : '❓'} ${idx + 1}. ${p.primero.nombre}`,
                })),
              ),
              ...BOTONES_DESPUES,
            ],
          },
        };
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_LISTA) return Promise.resolve({ tipo: 'ir', pasoId: PASOS.lista });
        if (!seleccion.startsWith(PREFIJO_DUPLICADO)) {
          return Promise.resolve(finalizar(textos.fin()));
        }

        const indice = Number(seleccion.slice(PREFIJO_DUPLICADO.length));
        const pares = leerParesGuardados(ctx.datos);
        const elegido = Number.isInteger(indice) ? pares[indice] : undefined;

        if (!elegido) return Promise.resolve({ tipo: 'ir', pasoId: PASOS.duplicados });

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.fusionar,
          datos: { [CLAVE_FUSION_PAR]: elegido },
        });
      },
    };
  }

  private pasoFusionar(): Paso {
    return {
      id: PASOS.fusionar,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
        const par = leerParActual(ctx.datos);

        if (!par) return { transicion: { tipo: 'ir', pasoId: PASOS.duplicados } };

        const [primero, segundo] = await Promise.all([
          this.ninos.obtener(academiaId, par.primeroId),
          this.ninos.obtener(academiaId, par.segundoId),
        ]);

        if (!primero || !segundo) {
          return {
            respuesta: { texto: textos.fusionNoDisponible(), botones: BOTONES_DESPUES },
          };
        }

        return {
          respuesta: {
            texto: textos.confirmarFusion(primero, segundo, par.coincidencia),
            botones: [
              ...botonesDeOpciones([
                { id: ID_CONSERVAR_1, texto: textos.botonConservarFicha(1, primero.nombre) },
                { id: ID_CONSERVAR_2, texto: textos.botonConservarFicha(2, segundo.nombre) },
              ]),
              ...BOTONES_DESPUES,
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_LISTA) return { tipo: 'ir', pasoId: PASOS.lista };
        if (seleccion !== ID_CONSERVAR_1 && seleccion !== ID_CONSERVAR_2) {
          return finalizar(textos.fin());
        }

        const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
        const par = leerParActual(ctx.datos);

        if (!par) return { tipo: 'ir', pasoId: PASOS.duplicados };

        const sigueSiendoAdmin = ctx.usuarioId
          ? await this.membresias.esAdminDeAcademia(ctx.usuarioId, academiaId)
          : false;

        if (!sigueSiendoAdmin) return finalizar(textosComunes.soloAdmin(textos.accion));

        const [principalId, duplicadoId] =
          seleccion === ID_CONSERVAR_1
            ? [par.primeroId, par.segundoId]
            : [par.segundoId, par.primeroId];

        const resultado = await this.ninos.fusionar(
          academiaId,
          principalId,
          duplicadoId,
          ctx.usuarioId,
        );

        return {
          tipo: 'repetir',
          respuesta: {
            texto:
              resultado.tipo === 'fusionado'
                ? textos.fusionado(resultado.principal.nombre)
                : textos.fusionNoDisponible(),
            botones: BOTONES_DESPUES,
          },
          datos: { [CLAVE_FUSION_PAR]: null },
        };
      },
    };
  }
}

function esParGuardado(valor: unknown): valor is ParGuardado {
  if (typeof valor !== 'object' || valor === null) return false;
  const obj = valor as Record<string, unknown>;

  return (
    typeof obj.primeroId === 'string' &&
    typeof obj.segundoId === 'string' &&
    (obj.coincidencia === 'nombre_y_fecha' || obj.coincidencia === 'solo_nombre')
  );
}

function leerParesGuardados(datos: Record<string, unknown>): ParGuardado[] {
  const crudo = datos[CLAVE_PARES_DUPLICADOS];

  return Array.isArray(crudo) ? crudo.filter(esParGuardado) : [];
}

function leerParActual(datos: Record<string, unknown>): ParGuardado | null {
  const crudo = datos[CLAVE_FUSION_PAR];

  return esParGuardado(crudo) ? crudo : null;
}

/**
 * Rótulo de cada niño. Si dos se llaman igual (Mateo en Sub-9 y en Sub-13)
 * se agrega el equipo, para distinguirlos antes de entrar.
 */
function etiquetasDe(lista: readonly NinoAcademia[]): Map<string, string> {
  const repetidos = new Map<string, number>();

  for (const n of lista) {
    const clave = normalizarNombre(n.nombre);
    repetidos.set(clave, (repetidos.get(clave) ?? 0) + 1);
  }

  return new Map(
    lista.map((n) => [
      n.personaId,
      (repetidos.get(normalizarNombre(n.nombre)) ?? 0) > 1
        ? `${n.nombre} (${n.equipos.join(', ') || textos.sinEquipo})`
        : n.nombre,
    ]),
  );
}

function accionDe(nino: NinoAcademia): Boton {
  if (nino.inactivacionProgramadaPara) {
    return { id: ID_CANCELAR, texto: textos.botonCancelarInactivacion };
  }

  return nino.estado === 'activo'
    ? { id: ID_INACTIVAR, texto: textos.botonInactivar }
    : { id: ID_ACTIVAR, texto: textos.botonActivar };
}

function describirResultado(nombre: string, resultado: ResultadoCambio): string {
  switch (resultado.tipo) {
    case 'activado':
      return textos.activado(nombre);
    case 'inactivacion_programada':
      return textos.inactivacionProgramada(nombre, resultado.hasta);
    case 'inactivacion_cancelada':
      return textos.inactivacionCancelada(nombre);
    case 'sin_cambios':
      return textos.sinCambios(nombre);
    case 'no_encontrado':
      return textos.noEncontrado();
  }
}

function finalizar(texto: string): Transicion {
  return { tipo: 'finalizar', respuesta: { texto } };
}
