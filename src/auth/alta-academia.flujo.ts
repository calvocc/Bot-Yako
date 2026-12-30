import { Injectable } from '@nestjs/common';
import type { RespuestaBot } from '../channels/channel.types';
import { TypedConfigService } from '../config/config.service';
import type { ContextoFlujo, Entrada, Flujo, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { textos } from '../textos/alta-academia';
import { AltaAcademiaService } from './alta-academia.service';
import { AuthService } from './auth.service';
import { FLUJO_ALTA_ACADEMIA } from './codigo-ingreso';
import { respuestaAlta, respuestaPreguntaAlta } from './describir-alta';

const PASO = 'confirmar';
const SI = 'aca:si:';
const NO = 'aca:no:';

/** Confirma por Telegram la academia que alguien pidió crear en la página principal. */
@Injectable()
export class AltaAcademiaFlujo {
  constructor(
    private readonly altas: AltaAcademiaService,
    private readonly auth: AuthService,
    private readonly config: TypedConfigService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_ALTA_ACADEMIA,
      pasoInicial: PASO,
      pasos: [
        {
          id: PASO,
          entrar: (ctx) => this.entrar(ctx),
          recibir: (ctx) => this.recibir(ctx),
        },
      ],
    };
  }

  private async entrar(ctx: ContextoFlujo): Promise<Entrada> {
    const respuesta = await this.preguntar(ctx);

    return respuesta.botones ? { respuesta } : { transicion: { tipo: 'finalizar', respuesta } };
  }

  private async recibir(ctx: ContextoFlujo): Promise<Transicion> {
    const { seleccionId = '', mensajeOrigenId, canal, canalUserId } = ctx.mensaje;
    const cerrar = (respuesta: RespuestaBot): Transicion => ({
      tipo: 'finalizar',
      respuesta: { ...respuesta, editarMensajeId: mensajeOrigenId },
    });

    if (seleccionId.startsWith(SI)) {
      const res = await this.altas.confirmar(seleccionId.slice(SI.length), ctx.mensaje);
      return cerrar({ texto: respuestaAlta(res, this.correo), actualizarMenu: true });
    }
    if (seleccionId.startsWith(NO)) {
      const id = seleccionId.slice(NO.length);
      const ok = await this.auth.rechazarIntento(id, ctx.usuarioId ?? null, canal, canalUserId);
      return cerrar({ texto: ok ? textos.rechazada() : textos.vencida() });
    }

    const pregunta = await this.preguntar(ctx);

    return pregunta.botones
      ? { tipo: 'repetir', respuesta: { ...pregunta, texto: textos.repetir } }
      : { tipo: 'finalizar', respuesta: pregunta };
  }

  private async preguntar(ctx: ContextoFlujo): Promise<RespuestaBot> {
    const pregunta = await this.altas.preguntar(leerTexto(ctx.datos, 'codigoAlta'), ctx.mensaje);

    // Solo pasa en WhatsApp, que tiene su propia conversación.
    if (pregunta?.estado === 'falta_celular') return { texto: textos.vencida() };

    return respuestaPreguntaAlta(pregunta, { si: SI, no: NO }, this.correo);
  }

  private get correo(): string {
    return this.config.get('SOLICITUDES_CORREO');
  }
}
