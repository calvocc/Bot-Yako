import { Injectable } from '@nestjs/common';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import { botonComando } from '../conversacion/comandos';
import type {
  ContextoFlujo,
  DatosFlujo,
  Entrada,
  Flujo,
  Transicion,
} from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import {
  CLAVE_EQUIPO_ID,
  CLAVE_EQUIPO_NOMBRE,
  pasoSelectorEquipo,
} from '../conversacion/pasos-comunes/selector-equipo';
import { MembresiasService } from '../identidad/membresias.service';
import { textos } from '../textos/ia';
import { AgenteService, type IntercambioIa } from './agente.service';
import { ConsultasIaRepo } from './consultas-ia.repo';

export const FLUJO_PREGUNTA = 'pregunta';
export const PASOS_PREGUNTA = {
  equipo: 'pregunta.equipo',
  conversar: 'pregunta.conversar',
} as const;

/** El texto suelto que abrió la conversación: se responde apenas hay equipo. */
export const CLAVE_PREGUNTA_INICIAL = 'preguntaInicial';
const CLAVE_ANTERIORES = 'preguntaAnteriores';

const PREFIJO_CALIFICAR = 'cal:';
const BOTON_LISTO = 'pregunta:fin';
/** Telegram corta en 4096; se deja margen. */
const LARGO_MAXIMO = 3500;

/**
 * Una conversación con la IA sobre el equipo. La abre cualquier texto sin
 * barra fuera de otra conversación (no hay comando). Después de cada
 * respuesta se queda esperando la siguiente pregunta (con memoria de las
 * dos últimas), hasta ✅ Listo o /cancelar.
 *
 * Por ahora solo para staff (editor o más): un papá llega al equipo como
 * viewer y la IA vería a todo el plantel. Las familias, limitadas a su
 * hijo, vienen después.
 */
@Injectable()
export class PreguntaFlujo {
  constructor(
    private readonly membresias: MembresiasService,
    private readonly agente: AgenteService,
    private readonly consultas: ConsultasIaRepo,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_PREGUNTA,
      pasoInicial: PASOS_PREGUNTA.equipo,
      pasos: [
        pasoSelectorEquipo(PASOS_PREGUNTA.equipo, this.membresias, {
          siguiente: PASOS_PREGUNTA.conversar,
          rolMinimo: 'editor',
          sinEquipos: textos.sinPermiso,
        }),
        {
          id: PASOS_PREGUNTA.conversar,
          entrar: (ctx) => this.entrar(ctx),
          recibir: (ctx) => this.recibir(ctx),
        },
      ],
    };
  }

  private async entrar(ctx: ContextoFlujo): Promise<Entrada> {
    const pregunta = leerTexto(ctx.datos, CLAVE_PREGUNTA_INICIAL).trim();

    if (!pregunta) {
      return { respuesta: { texto: textos.escribeLaPregunta, botones: [listo()] } };
    }

    return { transicion: await this.responder(ctx.datos, pregunta) };
  }

  private async recibir(ctx: ContextoFlujo): Promise<Transicion> {
    const seleccion = ctx.mensaje.seleccionId;

    if (seleccion === BOTON_LISTO) return { tipo: 'finalizar', respuesta: { texto: textos.fin } };

    if (seleccion?.startsWith(PREFIJO_CALIFICAR)) {
      const [id, valor] = seleccion.slice(PREFIJO_CALIFICAR.length).split(':');
      const positiva = valor === '1';

      await this.consultas.calificar(id, leerTexto(ctx.datos, CLAVE_EQUIPO_ID), positiva ? 1 : -1);

      return { tipo: 'repetir', respuesta: { texto: textos.gracias(positiva) } };
    }

    const pregunta = ctx.mensaje.texto?.trim();

    if (!pregunta) {
      return {
        tipo: 'repetir',
        respuesta: { texto: textos.escribeLaPregunta, botones: [listo()] },
      };
    }

    return this.responder(ctx.datos, pregunta);
  }

  private async responder(datos: DatosFlujo, pregunta: string): Promise<Transicion> {
    const resultado = await this.agente.preguntar({
      equipoId: leerTexto(datos, CLAVE_EQUIPO_ID),
      equipoNombre: leerTexto(datos, CLAVE_EQUIPO_NOMBRE),
      pregunta,
      anteriores: leerAnteriores(datos),
    });

    if (resultado.tipo === 'cuota') {
      return { tipo: 'finalizar', respuesta: { texto: textos.cuota(resultado.limite) } };
    }

    if (resultado.tipo === 'error') {
      return { tipo: 'repetir', respuesta: { texto: textos.error, botones: [listo()] } };
    }

    const anteriores: IntercambioIa[] = [
      ...leerAnteriores(datos),
      { pregunta: resultado.preguntaAnonima ?? '', respuesta: resultado.respuestaAnonima ?? '' },
    ].slice(-2);

    return {
      tipo: 'repetir',
      respuesta: respuestaConBotones(resultado.texto, resultado.consultaId),
      datos: { [CLAVE_PREGUNTA_INICIAL]: '', [CLAVE_ANTERIORES]: anteriores },
    };
  }
}

function respuestaConBotones(texto: string, consultaId: string): RespuestaBot {
  const recortado = texto.length > LARGO_MAXIMO ? `${texto.slice(0, LARGO_MAXIMO - 1)}…` : texto;
  const botones: Boton[] = [
    { id: `${PREFIJO_CALIFICAR}${consultaId}:1`, texto: textos.botonUtil },
    { id: `${PREFIJO_CALIFICAR}${consultaId}:-1`, texto: textos.botonNoUtil },
    botonComando('stats', '📊 Ver stats'),
    listo(),
  ];

  return { texto: `${recortado}\n\n${textos.seguir}`, botones };
}

function listo(): Boton {
  return { id: BOTON_LISTO, texto: textos.botonListo };
}

/** Lo guardado en la sesión vuelve como `unknown`: se valida antes de usarlo. */
function leerAnteriores(datos: DatosFlujo): IntercambioIa[] {
  const valor = datos[CLAVE_ANTERIORES];

  if (!Array.isArray(valor)) return [];

  return valor.filter(
    (i): i is IntercambioIa =>
      typeof i === 'object' &&
      i !== null &&
      typeof (i as IntercambioIa).pregunta === 'string' &&
      typeof (i as IntercambioIa).respuesta === 'string',
  );
}
