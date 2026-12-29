import { Injectable } from '@nestjs/common';
import type { Boton } from '../channels/channel.types';
import type { ContextoFlujo, Entrada, Flujo, Paso, Transicion } from '../conversacion/flow.types';
import { leerTexto } from '../conversacion/flow.types';
import { botonesDeOpciones } from '../conversacion/pasos-comunes/opciones';
import { MembresiasService } from '../identidad/membresias.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/facturacion';
import { FacturacionService } from './facturacion.service';
import { type PaquetePorActivar, PaquetesAnunciosService } from './paquetes-anuncios.service';

export const FLUJO_FACTURACION = 'facturacion';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PASOS = {
  academia: 'academia',
  resumen: 'resumen',
  detalle: 'detalle',
  paquetes: 'paquetes',
  activar: 'activar',
} as const;

const CLAVE_ACADEMIA_ID = 'facAcademiaId';
const CLAVE_ACADEMIA_NOMBRE = 'facAcademiaNombre';
const CLAVE_FACTURA_ID = 'facFacturaId';

const CLAVE_PAQUETE_ID = 'facPaqueteId';
const CLAVE_PROPIA = 'facPropia';

const PREFIJO_ACADEMIA = 'fa:a:';
const PREFIJO_FACTURA = 'fa:f:';
const PREFIJO_PAQUETE = 'fa:p:';
const ID_PROPIA = 'fa:propia';
const ID_ACTIVAR = 'fa:activar';
const ID_VOLVER = 'fa:volver';
const ID_LISTO = 'fa:listo';

/**
 * `/facturacion` (solo admin): estado de la cuenta con Yako, lo que lleva el
 * mes en curso, las facturas anteriores con su detalle y cómo pagar. Nunca se
 * bloquea por solo lectura: es justamente por donde se sale de ella.
 *
 * En el chat interno de Yako sirve además para activar los paquetes de anuncios
 * que ya pagaron.
 */
@Injectable()
export class FacturacionFlujo {
  constructor(
    private readonly facturacion: FacturacionService,
    private readonly membresias: MembresiasService,
    private readonly paquetes: PaquetesAnunciosService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_FACTURACION,
      pasoInicial: PASOS.academia,
      pasos: [
        this.pasoAcademia(),
        this.pasoResumen(),
        this.pasoDetalle(),
        this.pasoPaquetes(),
        this.pasoActivar(),
      ],
    };
  }

  private pasoAcademia(): Paso {
    const academiasDe = (ctx: ContextoFlujo) =>
      ctx.usuarioId ? this.membresias.academiasQueAdministra(ctx.usuarioId) : Promise.resolve([]);

    return {
      id: PASOS.academia,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        if (this.esYako(ctx) && !ctx.datos[CLAVE_PROPIA]) {
          return { transicion: { tipo: 'ir', pasoId: PASOS.paquetes } };
        }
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

  private esYako(ctx: ContextoFlujo): boolean {
    return ctx.mensaje.canal === 'telegram' && this.paquetes.esChatDeYako(ctx.mensaje.chatId);
  }

  private pasoPaquetes(): Paso {
    return {
      id: PASOS.paquetes,

      entrar: async (): Promise<Entrada> => {
        const pendientes = await this.paquetes.porActivar();

        return {
          respuesta: {
            texto: textos.paquetesPorActivar(pendientes.length),
            botones: [
              ...botonesDeOpciones(
                pendientes.map((p) => ({
                  id: `${PREFIJO_PAQUETE}${p.id}`,
                  texto: textos.botonPaquete(p),
                })),
              ),
              { id: ID_PROPIA, texto: textos.botonFacturacionPropia },
              { id: ID_LISTO, texto: textos.botonListo },
            ],
          },
        };
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        if (seleccion === ID_PROPIA) {
          return Promise.resolve({
            tipo: 'ir',
            pasoId: PASOS.academia,
            datos: { [CLAVE_PROPIA]: true },
          });
        }
        if (!seleccion.startsWith(PREFIJO_PAQUETE)) return Promise.resolve(finalizar(fin));

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.activar,
          datos: { [CLAVE_PAQUETE_ID]: seleccion.slice(PREFIJO_PAQUETE.length) },
        });
      },
    };
  }

  private pasoActivar(): Paso {
    /** Se busca entre los pendientes: uno ya activado no se activa dos veces. */
    const elegido = async (ctx: ContextoFlujo): Promise<PaquetePorActivar | undefined> =>
      this.esYako(ctx)
        ? (await this.paquetes.porActivar()).find(
            (p) => p.id === leerTexto(ctx.datos, CLAVE_PAQUETE_ID),
          )
        : undefined;

    return {
      id: PASOS.activar,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const paquete = await elegido(ctx);
        if (!paquete) return { transicion: finalizar(textos.paqueteYaNoEsta) };

        return {
          respuesta: {
            texto: textos.confirmarPaquete(paquete, paquete.comprobanteEn !== null),
            botones: [
              { id: ID_ACTIVAR, texto: textos.botonActivar },
              { id: ID_VOLVER, texto: textos.botonVolver },
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        if (ctx.mensaje.seleccionId !== ID_ACTIVAR) return { tipo: 'ir', pasoId: PASOS.paquetes };
        const paquete = await elegido(ctx);
        const listo = paquete && (await this.paquetes.activar(paquete.id, ctx.usuarioId ?? null));

        return finalizar(listo ? textos.paqueteActivado(paquete) : textos.paqueteYaNoEsta);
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
              estimado.total,
              estimado.tramos,
              { ninos: estimado.ninosEnReparto, total: estimado.totalReparto },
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
