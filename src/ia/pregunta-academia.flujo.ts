import { Injectable } from '@nestjs/common';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import type {
  ContextoFlujo,
  DatosFlujo,
  Entrada,
  Flujo,
  Transicion,
} from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { MembresiasService } from '../identidad/membresias.service';
import { esPedidoDePartido } from '../partidos/pedido-partido';
import { textos } from '../textos/ia';
import type { IntercambioIa } from './agente.service';
import { AgenteAcademiaService } from './agente-academia.service';
import { CLAVE_PREGUNTA_INICIAL } from './pregunta.flujo';

export const FLUJO_PREGUNTA_ACADEMIA = 'pregunta-academia';
export const PASOS_PREGUNTA_ACADEMIA = {
  academia: 'pregunta-academia.academia',
  conversar: 'pregunta-academia.conversar',
} as const;

export const CLAVE_ACADEMIA_ID = 'iaAcademiaId';
export const CLAVE_ACADEMIA_NOMBRE = 'iaAcademiaNombre';
const CLAVE_ANTERIORES = 'iaAcademiaAnteriores';
const PREFIJO_ACADEMIA = 'iaacad:';
const PREFIJO_CALIFICAR = 'calacad:';
const BOTON_LISTO = 'iaacad:fin';
const LARGO_MAXIMO = 3500;

interface AcademiaAdmin {
  academiaId: string;
  academiaNombre: string;
}

/**
 * Conversación de IA a nivel academia (solo admin): `/academia [pregunta]` o
 * elegida desde el selector de `PreguntaFlujo`. Solo lectura: sigue andando en
 * `solo_lectura`.
 */
@Injectable()
export class PreguntaAcademiaFlujo {
  constructor(
    private readonly membresias: MembresiasService,
    private readonly agente: AgenteAcademiaService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_PREGUNTA_ACADEMIA,
      pasoInicial: PASOS_PREGUNTA_ACADEMIA.academia,
      pasos: [
        {
          id: PASOS_PREGUNTA_ACADEMIA.academia,
          entrar: (ctx) => this.entrarAAcademia(ctx),
          recibir: (ctx) => this.elegirAcademia(ctx),
        },
        {
          id: PASOS_PREGUNTA_ACADEMIA.conversar,
          cedeTexto: esPedidoDePartido,
          entrar: (ctx) => this.entrar(ctx),
          recibir: (ctx) => this.recibir(ctx),
        },
      ],
    };
  }

  private async entrarAAcademia(ctx: ContextoFlujo): Promise<Entrada> {
    const academias = await this.academiasDe(ctx);
    if (academias.length === 0) {
      return {
        transicion: { tipo: 'finalizar', respuesta: { texto: textos.sinPermisoAcademia } },
      };
    }

    const preelegida = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
    if (preelegida) {
      const encontrada = academias.find((a) => a.academiaId === preelegida);
      if (encontrada) return { transicion: irAAcademia(encontrada) };
    }

    if (academias.length === 1) return { transicion: irAAcademia(academias[0]) };

    return {
      respuesta: {
        texto: textos.elegirAcademia,
        botones: academias.map((a) => ({
          id: `${PREFIJO_ACADEMIA}${a.academiaId}`,
          texto: `🏟️ ${a.academiaNombre}`,
        })),
      },
    };
  }

  private async elegirAcademia(ctx: ContextoFlujo): Promise<Transicion> {
    const academias = await this.academiasDe(ctx);
    const seleccion = ctx.mensaje.seleccionId ?? '';
    const elegida = seleccion.startsWith(PREFIJO_ACADEMIA)
      ? academias.find((a) => a.academiaId === seleccion.slice(PREFIJO_ACADEMIA.length))
      : undefined;

    if (!elegida) {
      return {
        tipo: 'repetir',
        respuesta: {
          texto: textos.elegirAcademia,
          botones: academias.map((a) => ({
            id: `${PREFIJO_ACADEMIA}${a.academiaId}`,
            texto: `🏟️ ${a.academiaNombre}`,
          })),
        },
      };
    }

    return irAAcademia(elegida);
  }

  private async entrar(ctx: ContextoFlujo): Promise<Entrada> {
    const pregunta = leerTexto(ctx.datos, CLAVE_PREGUNTA_INICIAL).trim();
    if (!pregunta) {
      return { respuesta: { texto: textos.escribeLaPreguntaAcademia, botones: [listo()] } };
    }

    return { transicion: await this.responder(ctx, pregunta) };
  }

  private async recibir(ctx: ContextoFlujo): Promise<Transicion> {
    const seleccion = ctx.mensaje.seleccionId ?? '';

    if (seleccion === BOTON_LISTO) return { tipo: 'finalizar', respuesta: { texto: textos.fin } };

    if (seleccion.startsWith(PREFIJO_CALIFICAR)) {
      const [id, valor] = seleccion.slice(PREFIJO_CALIFICAR.length).split(':');
      const positiva = valor === '1';

      await this.agente.calificar(id, leerTexto(ctx.datos, CLAVE_ACADEMIA_ID), positiva ? 1 : -1);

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
    const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
    const academias = await this.academiasDe(ctx);

    if (!academias.some((a) => a.academiaId === academiaId)) {
      return { tipo: 'finalizar', respuesta: { texto: textos.sinPermisoAcademia } };
    }

    const resultado = await this.agente.preguntar({
      academiaId,
      pregunta,
      usuarioId: ctx.usuarioId,
      anteriores: leerAnteriores(ctx.datos),
    });

    if (resultado.tipo === 'cuota') {
      const texto =
        resultado.limite === 0
          ? textos.cuotaInvitadaCerrada
          : resultado.motivoInvitada === 'plan_invitado'
            ? textos.cuotaInvitadaSemanal(resultado.limite)
            : textos.cuotaAcademia(resultado.limite);
      return { tipo: 'finalizar', respuesta: { texto } };
    }

    if (resultado.tipo === 'error') {
      return { tipo: 'repetir', respuesta: { texto: textos.error, botones: [listo()] } };
    }

    const anteriores: IntercambioIa[] = [
      ...leerAnteriores(ctx.datos),
      { pregunta: resultado.preguntaAnonima ?? '', respuesta: resultado.respuestaAnonima ?? '' },
    ].slice(-2);

    return {
      tipo: 'repetir',
      respuesta: respuestaConBotones(resultado.texto, resultado.consultaId),
      datos: { [CLAVE_PREGUNTA_INICIAL]: '', [CLAVE_ANTERIORES]: anteriores },
    };
  }

  private async academiasDe(ctx: ContextoFlujo): Promise<AcademiaAdmin[]> {
    if (!ctx.usuarioId) return [];

    const equipos = await this.membresias.equiposDe(ctx.usuarioId, 'admin');
    const porId = new Map<string, AcademiaAdmin>();

    for (const eq of equipos) {
      if (!porId.has(eq.academiaId)) {
        porId.set(eq.academiaId, {
          academiaId: eq.academiaId,
          academiaNombre: eq.academiaNombre,
        });
      }
    }

    return [...porId.values()].sort((a, b) => a.academiaNombre.localeCompare(b.academiaNombre));
  }
}

function irAAcademia(academia: AcademiaAdmin): Transicion {
  return {
    tipo: 'ir',
    pasoId: PASOS_PREGUNTA_ACADEMIA.conversar,
    datos: {
      [CLAVE_ACADEMIA_ID]: academia.academiaId,
      [CLAVE_ACADEMIA_NOMBRE]: academia.academiaNombre,
    },
  };
}

function respuestaConBotones(texto: string, consultaId: string): RespuestaBot {
  const recortado = texto.length > LARGO_MAXIMO ? `${texto.slice(0, LARGO_MAXIMO - 1)}…` : texto;
  const botones: Boton[] = [
    { id: `${PREFIJO_CALIFICAR}${consultaId}:1`, texto: textos.botonUtil },
    { id: `${PREFIJO_CALIFICAR}${consultaId}:-1`, texto: textos.botonNoUtil },
    listo(),
  ];

  return { texto: `${recortado}\n\n${textos.seguir}`, botones };
}

function listo(): Boton {
  return { id: BOTON_LISTO, texto: textos.botonListo };
}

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
