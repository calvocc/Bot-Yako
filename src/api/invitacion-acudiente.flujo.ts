import { Injectable } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import { TypedConfigService } from '../config/config.service';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { mensajeDeCanje } from '../invitaciones/mensajes-canje';
import { textos as todos } from '../textos/invitaciones';
import { FLUJO_INVITACION_ACUDIENTE, nombreDePila } from './acudiente-invitacion';
import { AcudientesService } from './acudientes.service';

const textos = todos.acudiente;
const PASO = 'confirmar';
const SI = 'acu:si:';
const NO = 'acu:no:';

/**
 * El acudiente abrió su enlace en Telegram. Nada se conecta hasta que confirma:
 * el enlace se puede haber reenviado, y al confirmar también entra la página
 * que espera, así que se le dice en qué aparato.
 */
@Injectable()
export class InvitacionAcudienteFlujo {
  constructor(
    private readonly acudientes: AcudientesService,
    private readonly auth: AuthService,
    private readonly config: TypedConfigService,
  ) {}

  construir(): Flujo {
    return { id: FLUJO_INVITACION_ACUDIENTE, pasoInicial: PASO, pasos: [this.pasoConfirmar()] };
  }

  private pasoConfirmar(): Paso {
    return {
      id: PASO,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const codigo = leerTexto(ctx.datos, 'codigoAcudiente');
        const ingreso = leerTexto(ctx.datos, 'codigoIngreso');
        const [invitacion, intento] = await Promise.all([
          this.acudientes.porConfirmar(codigo),
          ingreso ? this.auth.buscarPendientePorCodigo(ingreso, ctx.mensaje.canal) : null,
        ]);

        if (!invitacion) {
          return { transicion: { tipo: 'finalizar', respuesta: { texto: textos.noSirve() } } };
        }

        return {
          respuesta: {
            texto: textos.confirmar({ ...invitacion, dispositivo: intento?.dispositivo ?? null }),
            botones: botones(codigo, nombreDePila(invitacion.nombre)),
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const codigo = leerTexto(ctx.datos, 'codigoAcudiente');
        const ingreso = leerTexto(ctx.datos, 'codigoIngreso');
        const { canal, canalUserId, mensajeOrigenId, seleccionId } = ctx.mensaje;
        const cerrar = (respuesta: RespuestaBot): Transicion => ({
          tipo: 'finalizar',
          respuesta: { ...respuesta, editarMensajeId: mensajeOrigenId },
        });

        if (!ctx.usuarioId) return cerrar({ texto: textos.noSirve() });

        if (seleccionId === `${NO}${codigo}`) {
          await this.acudientes.rechazar(codigo);
          const intento = ingreso ? await this.auth.buscarPendientePorCodigo(ingreso, canal) : null;
          if (intento) {
            await this.auth.rechazarIntento(intento.id, ctx.usuarioId, canal, canalUserId);
          }
          return cerrar({ texto: textos.noEra() });
        }

        if (seleccionId === `${SI}${codigo}`) {
          const res = await this.acudientes.canjear({ codigo }, ctx.usuarioId);

          if (res.estado === 'ya_vinculado_acudiente') return cerrar(mensajeDeCanje(res));
          if (res.estado !== 'ok_acudiente') return cerrar({ texto: textos.noSirve() });

          // Si la página ya no espera (5 minutos), igual queda conectado y entra por su cuenta.
          if (ingreso) await this.auth.aprobarPorCodigo(ingreso, ctx.usuarioId, canal, canalUserId);

          const abrir = this.botonAbrir();
          return cerrar({ ...mensajeDeCanje(res), ...(abrir ? { botones: [abrir] } : {}) });
        }

        return {
          tipo: 'repetir',
          respuesta: { texto: textos.repetir, botones: botones(codigo, '') },
        };
      },
    };
  }

  /** Telegram solo acepta enlaces públicos. */
  private botonAbrir(): Boton | null {
    const origen = this.config.get('PANEL_ORIGEN')?.trim().replace(/\/+$/, '');

    return origen?.startsWith('https://')
      ? { id: 'acu:abrir', texto: textos.botonAbrir, url: `${origen}/familia` }
      : null;
  }
}

function botones(codigo: string, pila: string): Boton[] {
  return [
    { id: `${SI}${codigo}`, texto: pila ? textos.botonSi(pila) : 'Sí, soy yo' },
    { id: `${NO}${codigo}`, texto: textos.botonNo },
  ];
}
