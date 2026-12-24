import { Injectable } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import { TypedConfigService } from '../config/config.service';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { mensajeDeCanje } from '../invitaciones/mensajes-canje';
import { PersonalService } from '../personal/personal.service';
import { textos as todos } from '../textos/invitaciones';
import { FLUJO_INVITACION_ACUDIENTE, nombreDePila } from './acudiente-invitacion';
import { AcudientesService } from './acudientes.service';

const textos = todos.acudiente;
const PASO = 'confirmar';
const SI = 'acu:si:';
const NO = 'acu:no:';

/**
 * El acudiente, o alguien del equipo de trabajo, abrió su enlace en Telegram. Nada se conecta hasta que confirma:
 * el enlace se puede haber reenviado, y al confirmar también entra la página
 * que espera, así que se le dice en qué aparato.
 */
@Injectable()
export class InvitacionAcudienteFlujo {
  constructor(
    private readonly acudientes: AcudientesService,
    private readonly personal: PersonalService,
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
        const [invitacion, personal, intento] = await Promise.all([
          this.acudientes.porConfirmar(codigo),
          this.personal.porConfirmar(codigo),
          ingreso ? this.auth.buscarPendientePorCodigo(ingreso, ctx.mensaje.canal) : null,
        ]);

        const quien = invitacion ?? personal;
        const dispositivo = intento?.dispositivo ?? null;

        if (!quien) {
          return { transicion: { tipo: 'finalizar', respuesta: { texto: textos.noSirve() } } };
        }

        return {
          respuesta: {
            texto: invitacion
              ? textos.confirmar({ ...invitacion, dispositivo })
              : todos.personal.confirmar({
                  ...quien,
                  cargo: personal?.cargo ?? null,
                  dispositivo,
                }),
            botones: botones(codigo, nombreDePila(quien.nombre)),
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
          await Promise.all([this.acudientes.rechazar(codigo), this.personal.rechazar(codigo)]);
          const intento = ingreso ? await this.auth.buscarPendientePorCodigo(ingreso, canal) : null;
          if (intento) {
            await this.auth.rechazarIntento(intento.id, ctx.usuarioId, canal, canalUserId);
          }
          return cerrar({ texto: textos.noEra() });
        }

        if (seleccionId === `${SI}${codigo}`) {
          const esPersonal = (await this.personal.porConfirmar(codigo)) !== null;
          const res = esPersonal
            ? await this.personal.canjearPorCodigo(codigo, ctx.usuarioId)
            : await this.acudientes.canjear({ codigo }, ctx.usuarioId);

          const yaEstaba =
            res.estado === 'ya_vinculado_acudiente' || res.estado === 'ya_vinculado_personal';

          if (!yaEstaba && res.estado !== 'ok_acudiente' && res.estado !== 'ok_personal') {
            return cerrar({ texto: textos.noSirve() });
          }

          // Si la página ya no espera (5 minutos), igual queda conectado y entra por su cuenta.
          if (ingreso) await this.auth.aprobarPorCodigo(ingreso, ctx.usuarioId, canal, canalUserId);
          if (yaEstaba) return cerrar(mensajeDeCanje(res));

          const abrir = this.botonAbrir(esPersonal ? '/ingresar' : '/familia');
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
  private botonAbrir(ruta: string): Boton | null {
    const origen = this.config.get('PANEL_ORIGEN')?.trim().replace(/\/+$/, '');

    return origen?.startsWith('https://')
      ? { id: 'acu:abrir', texto: textos.botonAbrir, url: `${origen}${ruta}` }
      : null;
  }
}

function botones(codigo: string, pila: string): Boton[] {
  return [
    { id: `${SI}${codigo}`, texto: pila ? textos.botonSi(pila) : 'Sí, soy yo' },
    { id: `${NO}${codigo}`, texto: textos.botonNo },
  ];
}
