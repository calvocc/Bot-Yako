import type { RespuestaBot } from '../channels/channel.types';
import { textos } from '../textos/alta-academia';
import { textos as whatsapp } from '../textos/whatsapp';
import type { PreguntaAlta, ResultadoAlta } from './alta-academia.service';

/** La pregunta con sus dos botones; sin botones, no hay nada que confirmar. */
export function respuestaPreguntaAlta(
  p: Exclude<PreguntaAlta, { estado: 'falta_celular' }> | null,
  /** `telegram`: para que quien ya entra por allá no termine con dos cuentas. */
  prefijo: { si: string; no: string; telegram?: string },
  correo: string,
): RespuestaBot {
  if (p?.estado !== 'pregunta' && p?.estado !== 'ya_dirige') {
    return { texto: respuestaAlta(p ?? { estado: 'no_existe' }, correo) };
  }

  const telegram = p.estado === 'pregunta' && p.esNuevo ? prefijo.telegram : undefined;

  return {
    texto:
      p.estado === 'pregunta'
        ? textos.confirmar({ ...p, usaTelegram: Boolean(telegram) })
        : textos.yaDirige(p.academia, p.dispositivo),
    botones: [
      {
        id: `${prefijo.si}${p.intentoId}`,
        texto: p.estado === 'pregunta' ? textos.botonCrear : textos.botonEntrar,
      },
      ...(telegram ? [{ id: `${telegram}${p.intentoId}`, texto: textos.botonUsaTelegram }] : []),
      { id: `${prefijo.no}${p.intentoId}`, texto: textos.botonNo },
    ],
  };
}

export function respuestaAlta(res: ResultadoAlta, correo: string): string {
  switch (res.estado) {
    case 'creada':
      return textos.creada(res.academia.nombre);
    case 'ya_dirige':
      return textos.entraste();
    case 'prueba_usada':
      return textos.pruebaUsada(correo);
    case 'usa_telegram':
      return whatsapp.usaTelegram();
    case 'no_existe':
      return textos.vencida();
  }
}
