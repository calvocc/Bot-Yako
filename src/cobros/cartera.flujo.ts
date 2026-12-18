import { Injectable } from '@nestjs/common';
import type { ContextoFlujo, Entrada, Flujo, Transicion } from '../conversacion/flow.types';
import { botonComando } from '../conversacion/comandos';
import { MembresiasService } from '../identidad/membresias.service';
import { textos } from '../textos/cobros';
import { textos as textosComunes } from '../textos/comunes';
import { CobrosService } from './cobros.service';
import { COMANDO_PAZ_Y_SALVO } from './comprobantes.service';

export const FLUJO_CARTERA = 'cartera';

const PREFIJO_ACADEMIA = 'ct:a:';

/** Niños listados en la cartera: un mensaje de Telegram no pasa de 4096 caracteres. */
export const MAXIMO_CARTERA = 50;

/**
 * `/cartera` (solo admin): quién debe, cuánto y desde cuándo, y cómo se pagó
 * el mes en curso. Solo lee: sigue andando en solo lectura.
 */
@Injectable()
export class CarteraFlujo {
  constructor(
    private readonly cobros: CobrosService,
    private readonly membresias: MembresiasService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_CARTERA,
      pasoInicial: 'academia',
      pasos: [
        {
          id: 'academia',

          entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
            const academias = await this.academias(ctx);

            if (academias.length === 0) {
              return {
                transicion: finalizar(textosComunes.soloAdmin(textos.accionCartera)),
              };
            }

            if (academias.length === 1) {
              return { transicion: await this.mostrar(academias[0]) };
            }

            return {
              respuesta: {
                texto: textos.preguntaAcademia,
                botones: academias.map((a) => ({
                  id: `${PREFIJO_ACADEMIA}${a.academiaId}`,
                  texto: a.nombre,
                })),
              },
            };
          },

          recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
            const seleccion = ctx.mensaje.seleccionId ?? '';
            const elegida = (await this.academias(ctx)).find(
              (a) => `${PREFIJO_ACADEMIA}${a.academiaId}` === seleccion,
            );

            return elegida ? this.mostrar(elegida) : finalizar(textos.fin);
          },
        },
      ],
    };
  }

  private academias(ctx: ContextoFlujo) {
    return ctx.usuarioId
      ? this.membresias.academiasQueAdministra(ctx.usuarioId)
      : Promise.resolve([]);
  }

  private async mostrar(academia: { academiaId: string; nombre: string }): Promise<Transicion> {
    const bloqueo = await this.membresias.bloqueoInvitada(academia.academiaId, 'cobros');
    if (bloqueo) return finalizar(bloqueo.mensaje);

    const cartera = await this.cobros.cartera(academia.academiaId);

    return {
      tipo: 'finalizar',
      respuesta: {
        texto: textos.cartera(academia.nombre, cartera, MAXIMO_CARTERA),
        botones: [
          botonComando(COMANDO_PAZ_Y_SALVO, textos.botonPazYSalvo, `a.${academia.academiaId}`),
        ],
      },
    };
  }
}

function finalizar(texto: string): Transicion {
  return { tipo: 'finalizar', respuesta: { texto } };
}
