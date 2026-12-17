import { Injectable } from '@nestjs/common';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { describirFecha } from '../partidos/fechas';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/torneos';
import { ResultadosService } from './resultados.service';

export const FLUJO_TORNEO_APROBAR = 'torneoaprobar';

const PASOS = {
  revisar: 'revisar',
} as const;

const CLAVE_INDICE = 'torneoAprobarIdx';
const PREFIJO_APROBAR = 'tapr:ok:';
const PREFIJO_WO = 'tapr:wo:';
const BOTON_SIGUIENTE = 'tapr:sig';
const BOTON_SALIR = 'tapr:salir';

interface PendienteAprobacion {
  torneoNombre: string;
  partido: Awaited<
    ReturnType<ResultadosService['pendientesDeUsuario']>
  >[number]['partidos'][number];
}

const ETIQUETA_FUENTE = {
  local: 'Local',
  visitante: 'Visitante',
  planillero: 'Planillero',
} as const;

const BOTON_FUENTE = {
  local: 'Local',
  visitante: 'Visita',
  planillero: 'Planilla',
} as const;

/**
 * `/torneoaprobar` (organizador y staff del torneo):
 * muestra uno por uno los partidos por aprobar o en reclamo con sus planillas
 * lado a lado y botones para aprobar una versión o declarar walkover con un toque.
 */
@Injectable()
export class AprobarTorneoFlujo {
  constructor(private readonly resultados: ResultadosService) {}

  construir(): Flujo {
    return {
      id: FLUJO_TORNEO_APROBAR,
      pasoInicial: PASOS.revisar,
      pasos: [this.pasoRevisar()],
    };
  }

  private async aplanarPendientes(usuarioId: string): Promise<PendienteAprobacion[]> {
    const porTorneo = await this.resultados.pendientesDeUsuario(usuarioId);
    return porTorneo.flatMap((t) =>
      t.partidos.map((partido) => ({ torneoNombre: t.torneoNombre, partido })),
    );
  }

  private construirRespuestaItem(
    item: PendienteAprobacion,
    idx: number,
    total: number,
    prefijo?: string,
  ): RespuestaBot {
    const { partido, torneoNombre } = item;
    const fecha = partido.fecha ? describirFecha(partido.fecha) : null;
    const cuando = textos.avisos.cuando(
      fecha,
      partido.hora,
      partido.cancha ? `${partido.cancha.sede}, ${partido.cancha.cancha}` : null,
    );
    const lineas: string[] = [];
    if (prefijo) lineas.push(prefijo, '');
    lineas.push(
      `🏆 *${torneoNombre}* (${idx + 1}/${total})`,
      `${partido.categoria.nombre} · ${partido.etapa}`,
      `*${partido.local.nombre} vs ${partido.visitante.nombre}*`,
      `📅 ${cuando}`,
    );

    if (partido.estado === 'en_reclamo' && partido.reclamo) {
      lineas.push(
        `⚠️ *Reclamo${partido.reclamo.equipo ? ` de ${partido.reclamo.equipo}` : ''}:* ${partido.reclamo.motivo}`,
      );
    }

    if (partido.planillas.length === 0) {
      lineas.push('Sin planillas cargadas todavía.');
    } else {
      const estadoComp =
        partido.comparacion.estado === 'coinciden'
          ? '✅ Las planillas coinciden'
          : partido.comparacion.estado === 'difieren'
            ? '⚠️ Las versiones no coinciden'
            : '📋 Una planilla recibida';
      lineas.push('', estadoComp);
      for (const pl of partido.planillas) {
        const marcador =
          pl.golesLocal !== null && pl.golesVisitante !== null
            ? `${pl.golesLocal}-${pl.golesVisitante}`
            : 'sin marcador';
        lineas.push(
          `• ${ETIQUETA_FUENTE[pl.fuente]}: *${marcador}*${pl.autor ? ` (${pl.autor})` : ''}`,
        );
      }
    }

    const botones: Boton[] = [];
    for (const pl of partido.planillas) {
      if (pl.golesLocal === null || pl.golesVisitante === null) continue;
      botones.push({
        id: `${PREFIJO_APROBAR}${partido.id}:${pl.fuente}`,
        texto: `✅ ${BOTON_FUENTE[pl.fuente]} ${pl.golesLocal}-${pl.golesVisitante}`,
      });
    }
    botones.push(
      { id: `${PREFIJO_WO}${partido.id}:local`, texto: '⚖️ WO Local' },
      { id: `${PREFIJO_WO}${partido.id}:visitante`, texto: '⚖️ WO Visita' },
    );
    if (total > 1) {
      botones.push({ id: BOTON_SIGUIENTE, texto: '⏭️ Siguiente' });
    }
    botones.push({ id: BOTON_SALIR, texto: 'Salir' });

    return { texto: lineas.join('\n'), botones };
  }

  private pasoRevisar(): Paso {
    return {
      id: PASOS.revisar,
      soloBotones: true,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        if (!ctx.usuarioId) {
          return {
            transicion: {
              tipo: 'finalizar',
              respuesta: { texto: textosComunes.primeroUsaStart() },
            },
          };
        }
        const pendientes = await this.aplanarPendientes(ctx.usuarioId);
        if (pendientes.length === 0) {
          return {
            transicion: {
              tipo: 'finalizar',
              respuesta: { texto: textos.aprobar.sinPendientes() },
            },
          };
        }
        const idxBruto = typeof ctx.datos[CLAVE_INDICE] === 'number' ? ctx.datos[CLAVE_INDICE] : 0;
        const idx = idxBruto % pendientes.length;
        return { respuesta: this.construirRespuestaItem(pendientes[idx], idx, pendientes.length) };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        if (!ctx.usuarioId) {
          return { tipo: 'finalizar', respuesta: { texto: textosComunes.primeroUsaStart() } };
        }
        const sel = ctx.mensaje.seleccionId ?? '';
        if (sel === BOTON_SALIR) {
          return { tipo: 'finalizar', respuesta: { texto: textos.aprobar.salio() } };
        }

        const pendientes = await this.aplanarPendientes(ctx.usuarioId);
        if (pendientes.length === 0) {
          return { tipo: 'finalizar', respuesta: { texto: textos.aprobar.sinPendientes() } };
        }
        const idxBruto = typeof ctx.datos[CLAVE_INDICE] === 'number' ? ctx.datos[CLAVE_INDICE] : 0;
        const idx = idxBruto % pendientes.length;

        if (sel === BOTON_SIGUIENTE) {
          const sig = (idx + 1) % pendientes.length;
          return {
            tipo: 'repetir',
            datos: { [CLAVE_INDICE]: sig },
            respuesta: this.construirRespuestaItem(pendientes[sig], sig, pendientes.length),
          };
        }

        try {
          if (sel.startsWith(PREFIJO_APROBAR)) {
            const resto = sel.slice(PREFIJO_APROBAR.length);
            const sep = resto.lastIndexOf(':');
            const partidoId = sep > 0 ? resto.slice(0, sep) : '';
            const fuente = sep > 0 ? resto.slice(sep + 1) : '';
            if (fuente !== 'local' && fuente !== 'visitante' && fuente !== 'planillero') {
              return {
                tipo: 'repetir',
                respuesta: this.construirRespuestaItem(
                  pendientes[idx],
                  idx,
                  pendientes.length,
                  'No entendí la planilla elegida.',
                ),
              };
            }
            const actual = pendientes.find((p) => p.partido.id === partidoId);
            if (!actual) {
              return {
                tipo: 'repetir',
                datos: { [CLAVE_INDICE]: 0 },
                respuesta: this.construirRespuestaItem(
                  pendientes[0],
                  0,
                  pendientes.length,
                  'ℹ️ Ese partido ya fue aprobado por otro miembro del equipo.',
                ),
              };
            }
            const res = await this.resultados.aprobar(ctx.usuarioId, actual.partido.id, { fuente });
            const restantes = await this.aplanarPendientes(ctx.usuarioId);
            const resumen = textos.aprobar.aprobado(
              actual.partido.local.nombre,
              actual.partido.visitante.nombre,
              res.golesLocal ?? 0,
              res.golesVisitante ?? 0,
            );
            if (restantes.length === 0) {
              return {
                tipo: 'finalizar',
                respuesta: { texto: `${resumen}\n\n${textos.aprobar.todosListos()}` },
              };
            }
            return {
              tipo: 'repetir',
              datos: { [CLAVE_INDICE]: 0 },
              respuesta: this.construirRespuestaItem(restantes[0], 0, restantes.length, resumen),
            };
          }

          if (sel.startsWith(PREFIJO_WO)) {
            const resto = sel.slice(PREFIJO_WO.length);
            const sep = resto.lastIndexOf(':');
            const partidoId = sep > 0 ? resto.slice(0, sep) : '';
            const ganador = sep > 0 ? resto.slice(sep + 1) : '';
            if (ganador !== 'local' && ganador !== 'visitante') {
              return {
                tipo: 'repetir',
                respuesta: this.construirRespuestaItem(
                  pendientes[idx],
                  idx,
                  pendientes.length,
                  'No entendí el ganador del walkover.',
                ),
              };
            }
            const actual = pendientes.find((p) => p.partido.id === partidoId);
            if (!actual) {
              return {
                tipo: 'repetir',
                datos: { [CLAVE_INDICE]: 0 },
                respuesta: this.construirRespuestaItem(
                  pendientes[0],
                  0,
                  pendientes.length,
                  'ℹ️ Ese partido ya fue aprobado por otro miembro del equipo.',
                ),
              };
            }
            const res = await this.resultados.walkover(ctx.usuarioId, actual.partido.id, {
              ganador,
            });
            const restantes = await this.aplanarPendientes(ctx.usuarioId);
            const resumen = textos.aprobar.walkover(
              actual.partido.local.nombre,
              actual.partido.visitante.nombre,
              res.golesLocal ?? 0,
              res.golesVisitante ?? 0,
            );
            if (restantes.length === 0) {
              return {
                tipo: 'finalizar',
                respuesta: { texto: `${resumen}\n\n${textos.aprobar.todosListos()}` },
              };
            }
            return {
              tipo: 'repetir',
              datos: { [CLAVE_INDICE]: 0 },
              respuesta: this.construirRespuestaItem(restantes[0], 0, restantes.length, resumen),
            };
          }
        } catch (error) {
          return {
            tipo: 'repetir',
            respuesta: {
              texto: error instanceof Error ? error.message : 'No se pudo aprobar el resultado.',
            },
          };
        }

        return {
          tipo: 'repetir',
          respuesta: { texto: 'Toca uno de los botones para aprobar, declarar walkover o salir.' },
        };
      },
    };
  }
}
