import { ConflictException, Injectable } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { FLUJO_ALTA_FAMILIA } from '../auth/codigo-ingreso';
import type { RespuestaBot } from '../channels/channel.types';
import type { ContextoFlujo, Entrada, Flujo, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { textos } from '../textos/alta-familia';
import { textos as whatsapp } from '../textos/whatsapp';
import {
  AltaFamiliaService,
  type PreguntaFamilia,
  type ResultadoFamilia,
} from './alta-familia.service';
import { MAX_EQUIPOS_POR_PERSONA } from './familias.service';

const PASO = 'confirmar';
const SI = 'fam:si:';
const NO = 'fam:no:';

/** Confirma por Telegram el equipo, o la entrada con código, que pidió en la página. */
@Injectable()
export class AltaFamiliaFlujo {
  constructor(
    private readonly altas: AltaFamiliaService,
    private readonly auth: AuthService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_ALTA_FAMILIA,
      pasoInicial: PASO,
      pasos: [{ id: PASO, entrar: (c) => this.entrar(c), recibir: (c) => this.recibir(c) }],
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
      const id = seleccionId.slice(SI.length);
      return cerrar({
        texto: await textoAlConfirmar(this.altas.confirmar(id, ctx.mensaje)),
        actualizarMenu: true,
      });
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

    return respuestaPreguntaFamilia(pregunta, { si: SI, no: NO });
  }
}

/** La pregunta con sus botones; sin botones, no hay nada que confirmar. */
export function respuestaPreguntaFamilia(
  p: PreguntaFamilia | null,
  prefijo: { si: string; no: string; telegram?: string },
): RespuestaBot {
  if (p?.estado !== 'pregunta') {
    return { texto: p?.estado === 'usa_telegram' ? whatsapp.usaTelegram() : textos.vencida() };
  }
  const telegram = p.esNuevo ? prefijo.telegram : undefined;

  return {
    texto: textos.confirmar({ ...p, usaTelegram: Boolean(telegram) }),
    botones: [
      {
        id: `${prefijo.si}${p.intentoId}`,
        texto: p.tipo === 'equipo' ? textos.botonCrear : textos.botonEntrar,
      },
      ...(telegram ? [{ id: `${telegram}${p.intentoId}`, texto: textos.botonUsaTelegram }] : []),
      { id: `${prefijo.no}${p.intentoId}`, texto: textos.botonNo },
    ],
  };
}

export async function textoAlConfirmar(confirmacion: Promise<ResultadoFamilia>): Promise<string> {
  try {
    const res = await confirmacion;
    if (res.estado === 'creado') return textos.creado(res.equipo);
    if (res.estado === 'entro') return textos.entraste();

    return res.estado === 'usa_telegram' ? whatsapp.usaTelegram() : textos.vencida();
  } catch (error) {
    // El único choque al confirmar: ya tiene todos los equipos que puede.
    if (error instanceof ConflictException) return textos.muchosEquipos(MAX_EQUIPOS_POR_PERSONA);
    throw error;
  }
}
