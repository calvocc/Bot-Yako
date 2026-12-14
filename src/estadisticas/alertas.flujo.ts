import { Injectable } from '@nestjs/common';
import { botonComando } from '../conversacion/comandos';
import type { ContextoFlujo, Entrada, Flujo } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import {
  CLAVE_EQUIPO_ID,
  CLAVE_EQUIPO_NOMBRE,
  pasoSelectorEquipo,
} from '../conversacion/pasos-comunes/selector-equipo';
import { MembresiasService } from '../identidad/membresias.service';
import { textosAlertas } from '../textos/estadisticas';
import { alertasDe } from './alertas';
import { AmbitoService } from './ambito';
import { temporadaActual } from './estadisticas.service';

export const FLUJO_ALERTAS = 'alertas';
const PASOS = { equipo: 'alertas.equipo', ver: 'alertas.ver' } as const;

/**
 * `/alertas`: lo que conviene mirar en el equipo, por reglas fijas (minutos,
 * goles en contra, rachas, registro). Sin IA: funciona aunque no haya clave.
 * Solo staff, porque nombra a chicos con pocos minutos.
 */
@Injectable()
export class AlertasFlujo {
  constructor(
    private readonly membresias: MembresiasService,
    private readonly ambitos: AmbitoService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_ALERTAS,
      pasoInicial: PASOS.equipo,
      pasos: [
        pasoSelectorEquipo(PASOS.equipo, this.membresias, {
          siguiente: PASOS.ver,
          rolMinimo: 'editor',
          // Solo lee: sigue andando en solo lectura.
          escribe: false,
          pregunta: textosAlertas.eligeEquipo,
          sinEquipos: textosAlertas.sinPermiso,
        }),
        {
          id: PASOS.ver,
          entrar: (ctx) => this.ver(ctx),
        },
      ],
    };
  }

  private async ver(ctx: ContextoFlujo): Promise<Entrada> {
    const temporada = temporadaActual(new Date());
    const datos = await this.ambitos.datosDe(leerTexto(ctx.datos, CLAVE_EQUIPO_ID), temporada, {
      tipo: 'temporada',
    });

    return {
      transicion: {
        tipo: 'finalizar',
        respuesta: {
          texto: textosAlertas.reporte(
            leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE),
            temporada,
            alertasDe(datos),
          ),
          botones: [botonComando('stats', '📊 Ver stats')],
        },
      },
    };
  }
}
