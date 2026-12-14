import { Injectable } from '@nestjs/common';
import type { Boton } from '../channels/channel.types';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { botonesDeOpciones } from '../conversacion/pasos-comunes/opciones';
import { MembresiasService } from '../identidad/membresias.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/ninos';
import { NinosService, type NinoAcademia, type ResultadoCambio } from './ninos.service';

export const FLUJO_NINOS = 'ninos';

const PASOS = { academia: 'academia', lista: 'lista', detalle: 'detalle' } as const;

const CLAVE_ACADEMIA_ID = 'ninosAcademiaId';
const CLAVE_ACADEMIA_NOMBRE = 'ninosAcademiaNombre';
const CLAVE_PERSONA_ID = 'ninosPersonaId';

// `nn:` + uuid entra holgado en los 64 bytes de un botón de Telegram.
const PREFIJO_ACADEMIA = 'nn:a:';
const PREFIJO_NINO = 'nn:p:';
const ID_INACTIVAR = 'nn:inactivar';
const ID_CANCELAR = 'nn:cancelar';
const ID_ACTIVAR = 'nn:activar';
const ID_LISTA = 'nn:lista';
const PREFIJO_PAGINA = 'nn:pg:';
const CLAVE_PAGINA = 'ninosPagina';

/**
 * Niños por página. Telegram rechaza más de 100 botones en un mensaje y una
 * academia puede tener 150: se pagina con margen para los de navegación.
 */
export const NINOS_POR_PAGINA = 40;
const ID_LISTO = 'nn:listo';

const BOTONES_DESPUES: Boton[] = [
  { id: ID_LISTA, texto: textos.botonLista },
  { id: ID_LISTO, texto: textos.botonListo },
];

/**
 * `/ninos` (solo admin): el estado de cada niño en la academia, que decide qué
 * se ve en el bot y qué se factura. Inactivar se programa para el cierre del
 * mes (ver `NinosService`).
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
      pasos: [this.pasoAcademia(), this.pasoLista(), this.pasoDetalle()],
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
              textos.resumen(academia, activos, programados, lista.length - activos),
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
              { id: ID_LISTO, texto: textos.botonListo },
            ],
          },
        };
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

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
        const nino = await this.ninos.obtener(
          leerTexto(ctx.datos, CLAVE_ACADEMIA_ID),
          leerTexto(ctx.datos, CLAVE_PERSONA_ID),
        );

        if (!nino) return { transicion: finalizar(textos.noEncontrado()) };

        return {
          respuesta: {
            texto: textos.detalle(
              nino.nombre,
              nino.estado,
              nino.inactivacionProgramadaPara,
              nino.equipos,
            ),
            botones: [accionDe(nino), ...BOTONES_DESPUES],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === ID_LISTA) return { tipo: 'ir', pasoId: PASOS.lista };
        if (![ID_INACTIVAR, ID_CANCELAR, ID_ACTIVAR].includes(seleccion)) {
          return finalizar(textos.fin());
        }

        const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
        const personaId = leerTexto(ctx.datos, CLAVE_PERSONA_ID);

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
}

/**
 * Rótulo de cada niño. Si dos se llaman igual (Mateo en Sub-9 y en Sub-13)
 * se agrega el equipo, para distinguirlos antes de entrar.
 */
function etiquetasDe(lista: readonly NinoAcademia[]): Map<string, string> {
  const repetidos = new Map<string, number>();

  for (const n of lista) {
    const clave = n.nombre.trim().toLowerCase();
    repetidos.set(clave, (repetidos.get(clave) ?? 0) + 1);
  }

  return new Map(
    lista.map((n) => [
      n.personaId,
      (repetidos.get(n.nombre.trim().toLowerCase()) ?? 0) > 1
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
