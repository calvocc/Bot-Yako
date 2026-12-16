import { Injectable } from '@nestjs/common';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { textos } from '../textos/auth';
import { AuthService } from './auth.service';
import { FLUJO_AUTORIZAR_INGRESO } from './codigo-ingreso';

export const CLAVE_CODIGO_INGRESO = 'codigoIngreso';
const CLAVE_INTENTO_ID = 'intentoId';
const CLAVE_DISPOSITIVO = 'dispositivo';
const CLAVE_RESUMEN_ACCESO = 'resumenAcceso';

const PASOS = {
  validar: 'validar',
  confirmar: 'confirmar',
} as const;

const PREFIJO_AUTORIZAR = 'auth:ok:';
const PREFIJO_RECHAZAR = 'auth:no:';

/**
 * Flujo de confirmación en Telegram para el ingreso sin contraseña al panel web.
 *
 * Se abre cuando el usuario entra con `t.me/<Bot>?start=login_<CODIGO>` (o
 * escribe `/start login_<CODIGO>`). Nunca aprueba automáticamente al tocar el
 * enlace: muestra el dispositivo que solicitó entrar y pide confirmar con botón
 * ("✅ Sí, soy yo" / "❌ No fui yo") para impedir secuestro de sesión con
 * enlaces reenviados.
 */
@Injectable()
export class AutorizarIngresoFlujo {
  constructor(private readonly auth: AuthService) {}

  construir(): Flujo {
    return {
      id: FLUJO_AUTORIZAR_INGRESO,
      pasoInicial: PASOS.validar,
      pasos: [this.pasoValidar(), this.pasoConfirmar()],
    };
  }

  private pasoValidar(): Paso {
    return {
      id: PASOS.validar,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        if (!ctx.usuarioId) {
          return {
            transicion: { tipo: 'finalizar', respuesta: { texto: textos.sinAccesoAlPanel() } },
          };
        }

        const codigo = leerTexto(ctx.datos, CLAVE_CODIGO_INGRESO);
        const intento = codigo
          ? await this.auth.buscarPendientePorCodigo(codigo, ctx.mensaje.canal)
          : null;

        if (!intento) {
          return {
            transicion: {
              tipo: 'finalizar',
              respuesta: { texto: textos.intentoInvalidoOVencido() },
            },
          };
        }

        const acceso = await this.auth.describirAccesoDe(ctx.usuarioId);

        if (!acceso) {
          return {
            transicion: {
              tipo: 'finalizar',
              respuesta: { texto: textos.sinAccesoAlPanel() },
            },
          };
        }

        return {
          transicion: {
            tipo: 'ir',
            pasoId: PASOS.confirmar,
            datos: {
              [CLAVE_INTENTO_ID]: intento.id,
              [CLAVE_DISPOSITIVO]: intento.dispositivo ?? '',
              [CLAVE_RESUMEN_ACCESO]: acceso.resumen,
            },
          },
        };
      },
    };
  }

  private pasoConfirmar(): Paso {
    return {
      id: PASOS.confirmar,

      entrar: (ctx: ContextoFlujo): Promise<Entrada> => {
        const intentoId = leerTexto(ctx.datos, CLAVE_INTENTO_ID);
        const dispositivo = leerTexto(ctx.datos, CLAVE_DISPOSITIVO) || null;
        const resumenAcceso = leerTexto(ctx.datos, CLAVE_RESUMEN_ACCESO);

        return Promise.resolve({
          respuesta: {
            texto: textos.solicitudIngreso({ dispositivo, resumenAcceso }),
            botones: botonesConfirmacion(intentoId),
          },
        });
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        if (!ctx.usuarioId) {
          return { tipo: 'finalizar', respuesta: { texto: textos.sinAccesoAlPanel() } };
        }

        const intentoId = leerTexto(ctx.datos, CLAVE_INTENTO_ID);
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion === `${PREFIJO_AUTORIZAR}${intentoId}`) {
          const aprobado = await this.auth.aprobarIntento(
            intentoId,
            ctx.usuarioId,
            ctx.mensaje.canal,
            ctx.mensaje.canalUserId,
          );

          if (!aprobado) {
            return {
              tipo: 'finalizar',
              respuesta: {
                texto: textos.intentoInvalidoOVencido(),
                editarMensajeId: ctx.mensaje.mensajeOrigenId,
              },
            };
          }

          return {
            tipo: 'finalizar',
            respuesta: {
              texto: textos.ingresoAutorizado(),
              editarMensajeId: ctx.mensaje.mensajeOrigenId,
            },
          };
        }

        if (seleccion === `${PREFIJO_RECHAZAR}${intentoId}`) {
          const rechazado = await this.auth.rechazarIntento(
            intentoId,
            ctx.usuarioId,
            ctx.mensaje.canal,
            ctx.mensaje.canalUserId,
          );

          return {
            tipo: 'finalizar',
            respuesta: {
              texto: rechazado ? textos.ingresoRechazado() : textos.intentoInvalidoOVencido(),
              editarMensajeId: ctx.mensaje.mensajeOrigenId,
            },
          };
        }

        return {
          tipo: 'repetir',
          respuesta: {
            texto: textos.tocaUnoDeLosBotones(),
            botones: botonesConfirmacion(intentoId),
          },
        };
      },
    };
  }
}

function botonesConfirmacion(intentoId: string) {
  return [
    { id: `${PREFIJO_AUTORIZAR}${intentoId}`, texto: textos.botonAutorizar },
    { id: `${PREFIJO_RECHAZAR}${intentoId}`, texto: textos.botonRechazar },
  ];
}
