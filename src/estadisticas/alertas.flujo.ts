import { Injectable, Optional } from '@nestjs/common';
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
import { textosRetencion } from '../textos/retencion';
import { alertasDe } from './alertas';
import { RegistroAlertasRetencion } from './alertas-retencion.registro';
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
    @Optional() private readonly retencion?: RegistroAlertasRetencion,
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
    const equipoId = leerTexto(ctx.datos, CLAVE_EQUIPO_ID);
    const [datos, retencionEquipo] = await Promise.all([
      this.ambitos.datosDe(equipoId, temporada, { tipo: 'temporada' }),
      this.retencion && ctx.usuarioId
        ? this.retencion.obtener(equipoId, ctx.usuarioId)
        : Promise.resolve([]),
    ]);

    const reporte = textosAlertas.reporte(
      leerTexto(ctx.datos, CLAVE_EQUIPO_NOMBRE),
      temporada,
      alertasDe(datos),
    );
    const bloqueRetencion = textosRetencion.bloqueAlertasBot(retencionEquipo);
    const texto = bloqueRetencion ? `${reporte}\n\n${bloqueRetencion}` : reporte;

    return {
      transicion: {
        tipo: 'finalizar',
        respuesta: {
          texto,
          botones: [botonComando('stats', '📊 Ver stats')],
        },
      },
    };
  }
}
