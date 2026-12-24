import { Injectable } from '@nestjs/common';
import type { ContextoFlujo, Entrada, Flujo, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { textos } from '../textos/chats';
import { ChatsService } from './chats.service';
import { FLUJO_CONECTAR_CHAT } from './codigo-ingreso';
import { describirConexion } from './describir-conexion';

const PASO = 'confirmar';
const SI = 'con:si:';
const NO = 'con:no:';

/** Suma este Telegram a la cuenta que lo pidió en el panel, si lo confirma. */
@Injectable()
export class ConectarChatFlujo {
  constructor(private readonly chats: ChatsService) {}

  construir(): Flujo {
    return {
      id: FLUJO_CONECTAR_CHAT,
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
    const res = await this.chats.preguntar(leerTexto(ctx.datos, 'codigoConectar'), ctx.mensaje);
    const texto = describirConexion(res, ctx.mensaje.canal);

    return res.estado === 'pregunta'
      ? { respuesta: { texto, botones: botones(res.id) } }
      : { transicion: { tipo: 'finalizar', respuesta: { texto } } };
  }

  private async recibir(ctx: ContextoFlujo): Promise<Transicion> {
    const { seleccionId = '', mensajeOrigenId, canal } = ctx.mensaje;
    const cerrar = (texto: string): Transicion => ({
      tipo: 'finalizar',
      respuesta: { texto, editarMensajeId: mensajeOrigenId },
    });

    if (seleccionId.startsWith(SI)) {
      return cerrar(
        describirConexion(
          await this.chats.confirmar(seleccionId.slice(SI.length), ctx.mensaje),
          canal,
        ),
      );
    }
    if (seleccionId.startsWith(NO)) {
      const ok = await this.chats.rechazar(seleccionId.slice(NO.length), ctx.mensaje);
      return cerrar(ok ? textos.rechazado() : textos.vencido());
    }

    const res = await this.chats.preguntar(leerTexto(ctx.datos, 'codigoConectar'), ctx.mensaje);

    return res.estado === 'pregunta'
      ? { tipo: 'repetir', respuesta: { texto: textos.repetir, botones: botones(res.id) } }
      : { tipo: 'finalizar', respuesta: { texto: describirConexion(res, canal) } };
  }
}

function botones(id: string) {
  return [
    { id: `${SI}${id}`, texto: textos.botonSi },
    { id: `${NO}${id}`, texto: textos.botonNo },
  ];
}
