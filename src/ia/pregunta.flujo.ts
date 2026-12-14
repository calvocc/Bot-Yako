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
import { MembresiasService, type HijoDelUsuario } from '../identidad/membresias.service';
import { textos } from '../textos/ia';
import { AgenteService, type IntercambioIa } from './agente.service';
import { ConsultasIaRepo } from './consultas-ia.repo';

export const FLUJO_PREGUNTA = 'pregunta';
export const PASOS_PREGUNTA = {
  equipo: 'pregunta.equipo',
  conversar: 'pregunta.conversar',
} as const;

/** La misma conversación, pero de una familia y solo sobre su hijo. */
export const FLUJO_PREGUNTA_FAMILIA = 'pregunta-familia';
export const PASOS_PREGUNTA_FAMILIA = {
  hijo: 'pregunta-familia.hijo',
  conversar: 'pregunta-familia.conversar',
} as const;

const CLAVE_JUGADOR_ID = 'jugadorId';
const PREFIJO_HIJO = 'hijo:';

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

  construirParaFamilias(): Flujo {
    return {
      id: FLUJO_PREGUNTA_FAMILIA,
      pasoInicial: PASOS_PREGUNTA_FAMILIA.hijo,
      pasos: [
        {
          id: PASOS_PREGUNTA_FAMILIA.hijo,
          entrar: (ctx) => this.entrarAHijo(ctx),
          recibir: (ctx) => this.elegirHijo(ctx),
        },
        {
          id: PASOS_PREGUNTA_FAMILIA.conversar,
          entrar: (ctx) => this.entrar(ctx),
          recibir: (ctx) => this.recibir(ctx),
        },
      ],
    };
  }

  /** Con un solo hijo no se pregunta nada; con varios, de cuál es la pregunta. */
  private async entrarAHijo(ctx: ContextoFlujo): Promise<Entrada> {
    const hijos = await this.hijosDe(ctx);

    if (hijos.length === 0) {
      return { transicion: { tipo: 'finalizar', respuesta: { texto: textos.sinPermiso } } };
    }

    if (hijos.length === 1) return { transicion: irAHijo(hijos[0]) };

    return { respuesta: { texto: textos.deQuienEsLaPregunta, botones: hijos.map(botonDeHijo) } };
  }

  private async elegirHijo(ctx: ContextoFlujo): Promise<Transicion> {
    const hijos = await this.hijosDe(ctx);
    const seleccion = ctx.mensaje.seleccionId;
    const hijo = seleccion?.startsWith(PREFIJO_HIJO)
      ? hijos.find((h) => h.jugadorId === seleccion.slice(PREFIJO_HIJO.length))
      : undefined;

    if (!hijo) {
      return {
        tipo: 'repetir',
        respuesta: { texto: textos.deQuienEsLaPregunta, botones: hijos.map(botonDeHijo) },
      };
    }

    return irAHijo(hijo);
  }

  private hijosDe(ctx: ContextoFlujo): Promise<HijoDelUsuario[]> {
    return ctx.usuarioId ? this.membresias.hijosDe(ctx.usuarioId) : Promise.resolve([]);
  }

  construir(): Flujo {
    return {
      id: FLUJO_PREGUNTA,
      pasoInicial: PASOS_PREGUNTA.equipo,
      pasos: [
        pasoSelectorEquipo(PASOS_PREGUNTA.equipo, this.membresias, {
          siguiente: PASOS_PREGUNTA.conversar,
          rolMinimo: 'editor',
          // Solo lee: sigue andando en solo lectura.
          escribe: false,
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

    return { transicion: await this.responder(ctx, pregunta) };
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

    return this.responder(ctx, pregunta);
  }

  private async responder(ctx: ContextoFlujo, pregunta: string): Promise<Transicion> {
    const { datos } = ctx;
    const equipoId = leerTexto(datos, CLAVE_EQUIPO_ID);
    const jugadorId = leerTexto(datos, CLAVE_JUGADOR_ID);

    // El vínculo se vuelve a mirar en cada pregunta: si el admin lo quitó a
    // mitad de la conversación, se corta acá y no en la próxima.
    if (jugadorId) {
      const hijos = await this.hijosDe(ctx);

      if (!hijos.some((h) => h.jugadorId === jugadorId && h.equipoId === equipoId)) {
        return { tipo: 'finalizar', respuesta: { texto: textos.sinPermiso } };
      }
    }

    const resultado = await this.agente.preguntar({
      equipoId,
      equipoNombre: leerTexto(datos, CLAVE_EQUIPO_NOMBRE),
      pregunta,
      usuarioId: ctx.usuarioId,
      ...(jugadorId ? { familia: { jugadorId } } : {}),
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

function irAHijo(hijo: HijoDelUsuario): Transicion {
  return {
    tipo: 'ir',
    pasoId: PASOS_PREGUNTA_FAMILIA.conversar,
    datos: {
      [CLAVE_EQUIPO_ID]: hijo.equipoId,
      [CLAVE_EQUIPO_NOMBRE]: hijo.equipoNombre,
      [CLAVE_JUGADOR_ID]: hijo.jugadorId,
    },
  };
}

function botonDeHijo(hijo: HijoDelUsuario): Boton {
  const nombre = hijo.jugadorNombre.split(/\s+/)[0] ?? hijo.jugadorNombre;

  return { id: `${PREFIJO_HIJO}${hijo.jugadorId}`, texto: `${nombre} · ${hijo.equipoNombre}` };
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
