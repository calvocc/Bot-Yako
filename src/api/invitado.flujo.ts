import { Injectable } from '@nestjs/common';
import type { Boton } from '../channels/channel.types';
import { TypedConfigService } from '../config/config.service';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import {
  CLAVE_EQUIPO_ID,
  CLAVE_EQUIPO_NOMBRE,
  pasoSelectorEquipo,
} from '../conversacion/pasos-comunes/selector-equipo';
import { MembresiasService } from '../identidad/membresias.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/invitaciones';
import {
  InvitadosService,
  MAX_DIAS_INVITADO,
  MIN_DIAS_INVITADO,
  type InvitadoPanel,
} from './invitados.service';

export const FLUJO_INVITADO = 'invitado';

const PASOS = {
  equipo: 'equipo',
  accion: 'accion',
  nombre: 'nombre',
  dias: 'dias',
  revocar: 'revocar',
} as const;

const CLAVE_NOMBRE = 'invitadoNombre';
const BOTON_CREAR = 'invt:crear';
const BOTON_REVOCAR_MENU = 'invt:revocar-menu';
const BOTON_VOLVER = 'invt:volver';
const BOTON_LISTO = 'invt:listo';
const PREFIJO_DIAS = 'invt:dias:';
const PREFIJO_REVOCAR = 'invt:rev:';

/** Opciones rápidas de duración (todas entre MIN y MAX). */
const OPCIONES_DIAS = [1, 2, 3, 5, 7] as const;

/** Arma la URL compartible del panel web si `PANEL_ORIGEN` está configurado. */
export function enlaceInvitado(origen: string | undefined, token: string): string | undefined {
  const limpio = origen?.trim().replace(/\/+$/, '');
  if (!limpio) return undefined;

  return `${limpio}/invitado?token=${encodeURIComponent(token)}`;
}

/** Formatea una fecha ISO (`2026-12-20T...`) como `20/12/2026`. */
export function fechaCortaIso(iso: string): string {
  const parteFecha = iso.slice(0, 10);
  const [anio, mes, dia] = parteFecha.split('-');
  return anio && mes && dia ? `${dia}/${mes}/${anio}` : parteFecha;
}

/**
 * `/invitado` (solo admin): crea o revoca enlaces temporales (1 a 7 días) de
 * solo lectura para un único equipo. Reutiliza `InvitadosService`, el mismo
 * servicio de `POST/DELETE /api/v1/academias/:id/invitados`.
 */
@Injectable()
export class InvitadoFlujo {
  constructor(
    private readonly invitados: InvitadosService,
    private readonly membresias: MembresiasService,
    private readonly config: TypedConfigService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_INVITADO,
      pasoInicial: PASOS.equipo,
      pasos: [
        pasoSelectorEquipo(PASOS.equipo, this.membresias, {
          siguiente: PASOS.accion,
          rolMinimo: 'admin',
          escribe: true,
          pregunta: textos.invitado.preguntaEquipo,
        }),
        this.pasoAccion(),
        this.pasoNombre(),
        this.pasoDias(),
        this.pasoRevocar(),
      ],
    };
  }

  private pasoAccion(): Paso {
    return {
      id: PASOS.accion,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const equipo = await this.equipoAdmin(ctx);
        if (!equipo) {
          return {
            transicion: {
              tipo: 'finalizar',
              respuesta: {
                texto: textosComunes.soloAdmin('gestionar enlaces de invitado en este equipo'),
              },
            },
          };
        }

        const activos = await this.activosDelEquipo(equipo.academiaId, equipo.equipoId);
        return {
          respuesta: {
            texto: textos.invitado.menu(equipo.equipoNombre, activos.length),
            botones: botonesAccion(activos.length),
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === BOTON_LISTO) {
          return { tipo: 'finalizar', respuesta: { texto: textos.invitado.fin } };
        }
        if (seleccion === BOTON_CREAR) {
          return { tipo: 'ir', pasoId: PASOS.nombre };
        }
        if (seleccion === BOTON_REVOCAR_MENU) {
          return { tipo: 'ir', pasoId: PASOS.revocar };
        }

        const equipo = await this.equipoAdmin(ctx);
        if (!equipo) {
          return {
            tipo: 'finalizar',
            respuesta: {
              texto: textosComunes.soloAdmin('gestionar enlaces de invitado en este equipo'),
            },
          };
        }

        const activos = await this.activosDelEquipo(equipo.academiaId, equipo.equipoId);
        return {
          tipo: 'repetir',
          respuesta: {
            texto: textos.invitado.repetirAccion,
            botones: botonesAccion(activos.length),
          },
        };
      },
    };
  }

  private pasoNombre(): Paso {
    return {
      id: PASOS.nombre,

      entrar: (ctx: ContextoFlujo): Promise<Entrada> =>
        Promise.resolve({
          respuesta: {
            texto: textos.invitado.pedirNombre(leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE)),
            botones: [{ id: BOTON_VOLVER, texto: textos.invitado.botonVolver }],
          },
        }),

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        if (ctx.mensaje.seleccionId === BOTON_VOLVER) {
          return Promise.resolve({ tipo: 'ir', pasoId: PASOS.accion });
        }

        const nombre = ctx.mensaje.texto?.trim() ?? '';
        if (!nombre || nombre.length > 80) {
          return Promise.resolve({
            tipo: 'repetir',
            respuesta: {
              texto: textos.invitado.nombreInvalido,
              botones: [{ id: BOTON_VOLVER, texto: textos.invitado.botonVolver }],
            },
          });
        }

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.dias,
          datos: { [CLAVE_NOMBRE]: nombre },
        });
      },
    };
  }

  private pasoDias(): Paso {
    return {
      id: PASOS.dias,

      entrar: (ctx: ContextoFlujo): Promise<Entrada> =>
        Promise.resolve({
          respuesta: {
            texto: textos.invitado.preguntaDias(leerTexto(ctx.datos, CLAVE_NOMBRE)),
            botones: botonesDias(),
          },
        }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        if (seleccion === BOTON_VOLVER) {
          return { tipo: 'ir', pasoId: PASOS.nombre };
        }

        const dias = seleccion.startsWith(PREFIJO_DIAS)
          ? Number(seleccion.slice(PREFIJO_DIAS.length))
          : Number.NaN;

        if (!Number.isInteger(dias) || dias < MIN_DIAS_INVITADO || dias > MAX_DIAS_INVITADO) {
          return {
            tipo: 'repetir',
            respuesta: { texto: textos.invitado.repetirDias, botones: botonesDias() },
          };
        }

        // Revalidar permiso admin y que no esté en solo lectura antes de escribir.
        const equipo = await this.equipoAdmin(ctx);
        if (!equipo || !ctx.usuarioId) {
          return {
            tipo: 'finalizar',
            respuesta: {
              texto: textosComunes.soloAdmin('crear enlaces de invitado en este equipo'),
            },
          };
        }

        const nombre = leerTexto(ctx.datos, CLAVE_NOMBRE);
        const { invitado, token } = await this.invitados.crear(
          equipo.academiaId,
          { equipoId: equipo.equipoId, nombre, dias },
          ctx.usuarioId,
        );
        const enlace = enlaceInvitado(this.config.get('PANEL_ORIGEN'), token);

        return {
          tipo: 'finalizar',
          respuesta: {
            texto: textos.invitado.enlaceCreado({
              equipo: equipo.equipoNombre,
              nombre: invitado.nombre,
              dias,
              venceFecha: fechaCortaIso(invitado.expiraEn),
              token,
              enlace,
            }),
          },
        };
      },
    };
  }

  private pasoRevocar(): Paso {
    return {
      id: PASOS.revocar,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const equipo = await this.equipoAdmin(ctx);
        if (!equipo) {
          return {
            transicion: {
              tipo: 'finalizar',
              respuesta: {
                texto: textosComunes.soloAdmin('revocar enlaces de invitado en este equipo'),
              },
            },
          };
        }

        const activos = await this.activosDelEquipo(equipo.academiaId, equipo.equipoId);
        if (activos.length === 0) {
          return { transicion: { tipo: 'ir', pasoId: PASOS.accion } };
        }

        return {
          respuesta: {
            texto: textos.invitado.elegirARevocar(equipo.equipoNombre),
            botones: botonesActivos(activos),
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        if (seleccion === BOTON_VOLVER) {
          return { tipo: 'ir', pasoId: PASOS.accion };
        }

        const equipo = await this.equipoAdmin(ctx);
        if (!equipo) {
          return {
            tipo: 'finalizar',
            respuesta: {
              texto: textosComunes.soloAdmin('revocar enlaces de invitado en este equipo'),
            },
          };
        }

        const activos = await this.activosDelEquipo(equipo.academiaId, equipo.equipoId);
        const invitadoId = seleccion.startsWith(PREFIJO_REVOCAR)
          ? seleccion.slice(PREFIJO_REVOCAR.length)
          : '';
        const elegido = activos.find((i) => i.id === invitadoId);

        if (!elegido) {
          return {
            tipo: 'repetir',
            respuesta: {
              texto: textos.invitado.elegirARevocar(equipo.equipoNombre),
              botones: botonesActivos(activos),
            },
          };
        }

        await this.invitados.revocar(equipo.academiaId, elegido.id);

        return {
          tipo: 'finalizar',
          respuesta: { texto: textos.invitado.revocado(elegido.nombre, equipo.equipoNombre) },
        };
      },
    };
  }

  private async equipoAdmin(
    ctx: ContextoFlujo,
  ): Promise<{ academiaId: string; equipoId: string; equipoNombre: string } | null> {
    if (!ctx.usuarioId) return null;

    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
    const equipos = await this.membresias.equiposParaEscribir(ctx.usuarioId, 'admin');
    const encontrado = equipos.find((e) => e.equipoId === equipoId);

    return encontrado
      ? {
          academiaId: encontrado.academiaId,
          equipoId: encontrado.equipoId,
          equipoNombre: encontrado.equipoNombre,
        }
      : null;
  }

  private async activosDelEquipo(academiaId: string, equipoId: string): Promise<InvitadoPanel[]> {
    const todos = await this.invitados.listar(academiaId);
    return todos.filter((i) => i.equipoId === equipoId && i.activo);
  }
}

function botonesAccion(activos: number): Boton[] {
  return [
    { id: BOTON_CREAR, texto: textos.invitado.botonCrear },
    ...(activos > 0
      ? [{ id: BOTON_REVOCAR_MENU, texto: textos.invitado.botonRevocar(activos) }]
      : []),
    { id: BOTON_LISTO, texto: textos.invitado.botonListo },
  ];
}

function botonesDias(): Boton[] {
  return [
    ...OPCIONES_DIAS.map((d) => ({
      id: `${PREFIJO_DIAS}${d}`,
      texto: textos.invitado.etiquetaDias(d),
    })),
    { id: BOTON_VOLVER, texto: textos.invitado.botonVolver },
  ];
}

function botonesActivos(activos: readonly InvitadoPanel[]): Boton[] {
  return [
    ...activos.slice(0, 15).map((inv) => ({
      id: `${PREFIJO_REVOCAR}${inv.id}`,
      texto: textos.invitado.botonInvitadoActivo(inv.nombre, fechaCortaIso(inv.expiraEn)),
    })),
    { id: BOTON_VOLVER, texto: textos.invitado.botonVolver },
  ];
}
