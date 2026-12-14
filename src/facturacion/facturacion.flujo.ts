import { Injectable } from '@nestjs/common';
import type { Boton } from '../channels/channel.types';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { botonesDeOpciones } from '../conversacion/pasos-comunes/opciones';
import { MembresiasService } from '../identidad/membresias.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/facturacion';
import { FacturacionService } from './facturacion.service';

export const FLUJO_FACTURACION = 'facturacion';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PASOS = { academia: 'academia', resumen: 'resumen', detalle: 'detalle' } as const;

const CLAVE_ACADEMIA_ID = 'facAcademiaId';
const CLAVE_ACADEMIA_NOMBRE = 'facAcademiaNombre';
const CLAVE_FACTURA_ID = 'facFacturaId';

const PREFIJO_ACADEMIA = 'fa:a:';
const PREFIJO_FACTURA = 'fa:f:';
const ID_VOLVER = 'fa:volver';
const ID_LISTO = 'fa:listo';

/**
 * `/facturacion` (solo admin): estado de la cuenta con Yako, lo que lleva el
 * mes en curso, las facturas anteriores con su detalle y cómo pagar. Nunca se
 * bloquea por solo lectura: es justamente por donde se sale de ella.
 */
@Injectable()
export class FacturacionFlujo {
  constructor(
    private readonly facturacion: FacturacionService,
    private readonly membresias: MembresiasService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_FACTURACION,
      pasoInicial: PASOS.academia,
      pasos: [this.pasoAcademia(), this.pasoResumen(), this.pasoDetalle()],
    };
  }

  private pasoAcademia(): Paso {
    const academiasDe = (ctx: ContextoFlujo) =>
      ctx.usuarioId ? this.membresias.academiasQueAdministra(ctx.usuarioId) : Promise.resolve([]);

    return {
      id: PASOS.academia,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const academias = await academiasDe(ctx);

        if (academias.length === 0) {
          return { transicion: finalizar(textosComunes.soloAdmin(textos.accion)) };
        }

        if (academias.length === 1) return { transicion: irAResumen(academias[0]) };

        return {
          respuesta: {
            texto: textos.preguntaAcademia,
            botones: botonesDeOpciones(
              academias.map((a) => ({ id: `${PREFIJO_ACADEMIA}${a.academiaId}`, texto: a.nombre })),
            ),
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const elegida = (await academiasDe(ctx)).find(
          (a) => `${PREFIJO_ACADEMIA}${a.academiaId}` === seleccion,
        );

        return elegida ? irAResumen(elegida) : finalizar(fin);
      },
    };
  }

  private pasoResumen(): Paso {
    return {
      id: PASOS.resumen,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const academiaId = leerTexto(ctx.datos, CLAVE_ACADEMIA_ID);
        const [cuenta, estimado, facturas, parametros] = await Promise.all([
          this.facturacion.estadoDe(academiaId),
          this.facturacion.estimado(academiaId),
          this.facturacion.facturasDe(academiaId),
          this.facturacion.parametros(),
        ]);

        const estado =
          cuenta.estado === 'gracia'
            ? textos.estado.gracia(cuenta.graciaHasta)
            : textos.estado[cuenta.estado]();
        const lineas = facturas.map((f) =>
          textos.lineaFactura(f.anio, f.mes, f.total, f.estado, f.venceEn),
        );
        const debe = facturas.some((f) => f.estado === 'pendiente');

        const texto = [
          textos.resumen(
            leerTexto(ctx.datos, CLAVE_ACADEMIA_NOMBRE),
            estado,
            textos.estimado(
              estimado.periodo.anio,
              estimado.periodo.mes,
              estimado.cantidad,
              estimado.precio,
              estimado.cobrable,
            ),
            lineas.length ? [textos.tituloFacturas, ...lineas].join('\n') : '',
          ),
          ...(debe ? ['', textos.comoPagar(parametros.instruccionesPago)] : []),
        ].join('\n');

        const botones: Boton[] = [
          ...botonesDeOpciones(
            facturas.map((f) => ({
              id: `${PREFIJO_FACTURA}${f.id}`,
              texto: textos.botonDetalle(f.anio, f.mes),
            })),
          ),
          { id: ID_LISTO, texto: textos.botonListo },
        ];

        return { respuesta: { texto, botones } };
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (!seleccion.startsWith(PREFIJO_FACTURA)) return Promise.resolve(finalizar(fin));

        const facturaId = seleccion.slice(PREFIJO_FACTURA.length);

        // Un botón viejo o manipulado no llega a la base: Postgres rechaza
        // un uuid mal formado con un error en vez de "no existe".
        if (!UUID.test(facturaId)) return Promise.resolve(finalizar(fin));

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.detalle,
          datos: { [CLAVE_FACTURA_ID]: facturaId },
        });
      },
    };
  }

  private pasoDetalle(): Paso {
    return {
      id: PASOS.detalle,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        // La factura se busca dentro de la academia elegida: un id ajeno no muestra nada.
        const encontrada = await this.facturacion.factura(
          leerTexto(ctx.datos, CLAVE_ACADEMIA_ID),
          leerTexto(ctx.datos, CLAVE_FACTURA_ID),
        );

        if (!encontrada) return { transicion: { tipo: 'ir', pasoId: PASOS.resumen } };

        const { factura, detalle } = encontrada;

        return {
          respuesta: {
            texto: textos.detalle(
              factura.anio,
              factura.mes,
              detalle,
              factura.precioUnitario,
              factura.total,
            ),
            botones: [
              { id: ID_VOLVER, texto: textos.botonVolver },
              { id: ID_LISTO, texto: textos.botonListo },
            ],
          },
        };
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> =>
        Promise.resolve(
          ctx.mensaje.seleccionId === ID_VOLVER
            ? { tipo: 'ir', pasoId: PASOS.resumen }
            : finalizar(fin),
        ),
    };
  }
}

const fin = textos.fin;

function irAResumen(academia: { academiaId: string; nombre: string }): Transicion {
  return {
    tipo: 'ir',
    pasoId: PASOS.resumen,
    datos: { [CLAVE_ACADEMIA_ID]: academia.academiaId, [CLAVE_ACADEMIA_NOMBRE]: academia.nombre },
  };
}

function finalizar(texto: string): Transicion {
  return { tipo: 'finalizar', respuesta: { texto } };
}
