import { Injectable } from '@nestjs/common';
import type {
  ContextoFlujo,
  DatosFlujo,
  Entrada,
  Flujo,
  Paso,
  Transicion,
} from '../conversacion/flow.types';
import { botonComando } from '../conversacion/comandos';
import { leerNumero, leerTexto } from '../conversacion/flow.types';
import { MembresiasService } from '../identidad/membresias.service';
import { hoyLocal } from '../partidos/fechas';
import { textos } from '../textos/cobros';
import { textos as textosComunes } from '../textos/comunes';
import { textos as textosFacturacion } from '../textos/facturacion';
import { leerDescuento, leerFechaPago, leerMonto } from './calculo';
import { irConfirmar, pasosCobroPuntual } from './cobro-puntual.pasos';
import {
  BOTON_VOLVER,
  CLAVE,
  FLUJO_COBROS,
  ID,
  MEDIOS,
  type ModoLista,
  NINOS_POR_PAGINA_COBROS,
  PASOS,
  PREFIJO,
  avisar,
  finalizar,
  irEquipos,
  irMenu,
  irNinos,
  noEntendido,
  noEntendidoCon,
  recortar,
} from './cobros.flujo.comun';
import { CobrosService, type ResultadoConfiguracion } from './cobros.service';
import { COMANDO_COMPROBANTE } from './comprobantes.service';

export { FLUJO_COBROS, NINOS_POR_PAGINA_COBROS } from './cobros.flujo.comun';

type Campo = 'valor' | 'vencimiento' | 'pronto' | 'instrucciones' | 'equipo' | 'descuento';

/**
 * `/cobros` (solo admin): configura la mensualidad, el vencimiento, el
 * descuento por pronto pago, el valor por equipo y las becas, enciende los
 * cobros, crea cobros puntuales y registra los pagos de las familias (abonos
 * incluidos, con el día real del pago). También anula o corrige un cobro.
 */
@Injectable()
export class CobrosFlujo {
  constructor(
    private readonly cobros: CobrosService,
    private readonly membresias: MembresiasService,
  ) {}

  construir(): Flujo {
    return {
      id: FLUJO_COBROS,
      pasoInicial: PASOS.academia,
      pasos: [
        this.pasoAcademia(),
        this.pasoMenu(),
        this.pasoEditar(),
        this.pasoEquipos(),
        this.pasoNinos(),
        this.pasoCuentas(),
        this.pasoFecha(),
        this.pasoAnular(),
        this.pasoMonto(),
        this.pasoMedio(),
        ...pasosCobroPuntual({ cobros: this.cobros, denegado: (ctx) => this.denegado(ctx) }),
      ],
    };
  }

  private pasoAcademia(): Paso {
    return {
      id: PASOS.academia,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const academias = await this.academias(ctx);

        if (academias.length === 0) return { transicion: await this.sinAcademias(ctx) };

        if (academias.length === 1) {
          return { transicion: irMenu(academias[0], '') };
        }

        return {
          respuesta: {
            texto: textos.preguntaAcademia,
            botones: academias.map((a) => ({
              id: `${PREFIJO.academia}${a.academiaId}`,
              texto: a.nombre,
            })),
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const elegida = (await this.academias(ctx)).find(
          (a) => `${PREFIJO.academia}${a.academiaId}` === seleccion,
        );

        return elegida ? irMenu(elegida, '') : finalizar(textos.fin);
      },
    };
  }

  private pasoMenu(): Paso {
    return {
      id: PASOS.menu,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const config = await this.cobros.configuracion(leerTexto(ctx.datos, CLAVE.academiaId));

        return {
          respuesta: {
            texto: textos.menu(
              leerTexto(ctx.datos, CLAVE.academiaNombre),
              config,
              leerTexto(ctx.datos, CLAVE.aviso),
            ),
            botones: [
              // Justo después de registrar un pago: su comprobante en PDF.
              ...(leerTexto(ctx.datos, CLAVE.comprobante)
                ? [
                    botonComando(
                      COMANDO_COMPROBANTE,
                      textos.botonComprobanteRecien,
                      leerTexto(ctx.datos, CLAVE.comprobante),
                    ),
                  ]
                : []),
              { id: ID.pago, texto: textos.botonPago },
              { id: ID.valor, texto: textos.botonValor },
              { id: ID.vencimiento, texto: textos.botonVencimiento },
              { id: ID.pronto, texto: textos.botonProntoPago },
              { id: ID.equipos, texto: textos.botonEquipos },
              { id: ID.descuentos, texto: textos.botonDescuentos },
              { id: ID.puntual, texto: textos.botonCobroPuntual },
              { id: ID.instrucciones, texto: textos.botonInstrucciones },
              // Una academia exenta no le paga a Yako: no hay nada que sumar.
              ...(config.sumarValorYako || config.valorYako > 0
                ? [
                    {
                      id: ID.yako,
                      texto: config.sumarValorYako ? textos.botonQuitarYako : textos.botonSumarYako,
                    },
                  ]
                : []),
              config.cobrosDesde
                ? { id: ID.pausar, texto: textos.botonPausar }
                : { id: ID.activar, texto: textos.botonActivar },
              { id: ID.listo, texto: textos.botonListo },
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const campos: Record<string, Campo> = {
          [ID.valor]: 'valor',
          [ID.vencimiento]: 'vencimiento',
          [ID.pronto]: 'pronto',
          [ID.instrucciones]: 'instrucciones',
        };

        if (campos[seleccion]) {
          return { tipo: 'ir', pasoId: PASOS.editar, datos: { [CLAVE.campo]: campos[seleccion] } };
        }

        switch (seleccion) {
          case ID.pago:
            return irNinos('pago');
          case ID.descuentos:
            return irNinos('descuento');
          case ID.equipos:
            return irEquipos('valor');
          case ID.puntual:
            return { tipo: 'ir', pasoId: PASOS.puntualConcepto };
          case ID.yako: {
            const denegado = await this.denegado(ctx);
            if (denegado) return denegado;

            const academiaId = leerTexto(ctx.datos, CLAVE.academiaId);
            const config = await this.cobros.configuracion(academiaId);
            const sumar = !config.sumarValorYako;

            // Un botón viejo de cuando la academia no era exenta.
            if (sumar && config.valorYako === 0) return avisar(textos.yakoExenta);

            await this.cobros.configurar(
              academiaId,
              { campo: 'valor_yako', sumar },
              ctx.usuarioId ?? null,
            );
            if (sumar) {
              const actualizada = await this.cobros.configuracion(academiaId);
              return avisar(textos.yakoSumado(actualizada.valorYako));
            }
            return avisar(textos.yakoQuitado);
          }
          case ID.activar:
          case ID.pausar: {
            const denegado = await this.denegado(ctx);
            if (denegado) return denegado;

            const academiaId = leerTexto(ctx.datos, CLAVE.academiaId);

            if (seleccion === ID.pausar) {
              await this.cobros.pausar(academiaId, ctx.usuarioId ?? null);
              return avisar(textos.pausado);
            }

            const r = await this.cobros.activar(academiaId, ctx.usuarioId ?? null);

            return avisar(
              r.tipo === 'activado'
                ? textos.activado(r.desde, r.generadas)
                : r.tipo === 'ya_activo'
                  ? textos.yaActivo(r.desde)
                  : textos.sinValor,
            );
          }
          default:
            return finalizar(textos.fin);
        }
      },
    };
  }

  /** Pide un valor escrito: un dato de la configuración, el de un equipo o el descuento de un niño. */
  private pasoEditar(): Paso {
    return {
      id: PASOS.editar,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const campo = leerTexto(ctx.datos, CLAVE.campo) as Campo;
        let pregunta: string;

        switch (campo) {
          case 'valor':
            pregunta = textos.preguntaValor;
            break;
          case 'vencimiento':
            pregunta = textos.preguntaVencimiento;
            break;
          case 'pronto':
            pregunta = textos.preguntaProntoPago;
            break;
          case 'instrucciones':
            pregunta = textos.preguntaInstrucciones;
            break;
          case 'equipo':
            pregunta = textos.preguntaValorEquipo(leerTexto(ctx.datos, CLAVE.equipoNombre));
            break;
          case 'descuento': {
            const nino = await this.cobros.ninoActivo(
              leerTexto(ctx.datos, CLAVE.academiaId),
              leerTexto(ctx.datos, CLAVE.personaId),
            );

            if (!nino) return { transicion: avisar(textos.sinNinos) };

            pregunta = textos.preguntaDescuento(nino.nombre, nino.descuento);
            break;
          }
          default:
            return { transicion: avisar('') };
        }

        return { respuesta: { texto: pregunta, botones: [BOTON_VOLVER] } };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const campo = leerTexto(ctx.datos, CLAVE.campo) as Campo;

        if (ctx.mensaje.seleccionId) {
          if (campo === 'equipo') return irEquipos('valor');
          if (campo === 'descuento') return irNinos('descuento');
          return avisar('');
        }

        const denegado = await this.denegado(ctx);
        if (denegado) return denegado;

        const texto = (ctx.mensaje.texto ?? '').trim();
        const academiaId = leerTexto(ctx.datos, CLAVE.academiaId);
        const usuarioId = ctx.usuarioId ?? null;

        switch (campo) {
          case 'valor': {
            const valor = leerMonto(texto);
            // 0 llega al servicio, que explica por qué no vale.
            if (valor === null) return noEntendido();
            return this.resultado(
              await this.cobros.configurar(academiaId, { campo: 'valor', valor }, usuarioId),
            );
          }
          case 'vencimiento': {
            const dia = /^\d{1,2}$/.test(texto) ? Number(texto) : NaN;
            if (Number.isNaN(dia)) return noEntendido();
            return this.resultado(
              await this.cobros.configurar(academiaId, { campo: 'vencimiento', dia }, usuarioId),
            );
          }
          case 'pronto': {
            const prontoPago = leerProntoPago(texto);
            if (prontoPago === undefined) return noEntendido();
            return this.resultado(
              await this.cobros.configurar(
                academiaId,
                { campo: 'pronto_pago', prontoPago },
                usuarioId,
              ),
            );
          }
          case 'instrucciones': {
            if (!texto) return noEntendido();
            const valor = texto.toLowerCase() === 'borrar' ? null : texto.slice(0, 500);
            return this.resultado(
              await this.cobros.configurar(
                academiaId,
                { campo: 'instrucciones', texto: valor },
                usuarioId,
              ),
            );
          }
          case 'equipo': {
            const valor = texto.toLowerCase() === 'general' ? null : leerMonto(texto);
            if (valor === null && texto.toLowerCase() !== 'general') return noEntendido();
            const ok = await this.cobros.guardarValorEquipo(
              academiaId,
              leerTexto(ctx.datos, CLAVE.equipoId),
              valor,
            );
            return ok
              ? {
                  tipo: 'ir',
                  pasoId: PASOS.equipos,
                  datos: { [CLAVE.aviso]: textos.valorEquipoGuardado },
                }
              : noEntendido();
          }
          case 'descuento': {
            const descuento = leerDescuento(texto);
            if (descuento === undefined) return noEntendido();
            const ok = await this.cobros.guardarDescuento(
              academiaId,
              leerTexto(ctx.datos, CLAVE.personaId),
              descuento,
              usuarioId,
            );
            return ok
              ? avisar(
                  textos.descuentoGuardado(leerTexto(ctx.datos, CLAVE.personaNombre), descuento),
                )
              : noEntendido();
          }
          default:
            return avisar('');
        }
      },
    };
  }

  private pasoEquipos(): Paso {
    return {
      id: PASOS.equipos,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const lista = await this.cobros.valoresEquipo(leerTexto(ctx.datos, CLAVE.academiaId));
        const aviso = leerTexto(ctx.datos, CLAVE.aviso);
        const puntual = leerTexto(ctx.datos, CLAVE.modo) === 'puntual';

        if (lista.length === 0) {
          return { respuesta: { texto: textos.sinEquipos, botones: [BOTON_VOLVER] } };
        }

        return {
          respuesta: {
            texto: aviso ? `${aviso}\n\n${textos.preguntaEquipo}` : textos.preguntaEquipo,
            botones: [
              ...lista.map((e) => ({
                id: `${PREFIJO.equipo}${e.equipoId}`,
                texto: puntual ? e.nombre : textos.botonEquipo(e.nombre, e.valor),
              })),
              BOTON_VOLVER,
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const puntual = leerTexto(ctx.datos, CLAVE.modo) === 'puntual';

        if (!seleccion.startsWith(PREFIJO.equipo)) {
          return puntual ? { tipo: 'ir', pasoId: PASOS.puntualDestino } : avisar('');
        }

        const equipo = (
          await this.cobros.valoresEquipo(leerTexto(ctx.datos, CLAVE.academiaId))
        ).find((e) => `${PREFIJO.equipo}${e.equipoId}` === seleccion);

        if (!equipo) return avisar('');
        if (puntual) return irConfirmar('equipo', equipo.equipoId, equipo.nombre);

        return {
          tipo: 'ir',
          pasoId: PASOS.editar,
          datos: {
            [CLAVE.campo]: 'equipo',
            [CLAVE.equipoId]: equipo.equipoId,
            [CLAVE.equipoNombre]: equipo.nombre,
            [CLAVE.aviso]: '',
          },
        };
      },
    };
  }

  /**
   * Lista paginada de niños: los que deben (para un pago) o los activos
   * (para un descuento o un cobro puntual).
   */
  private pasoNinos(): Paso {
    return {
      id: PASOS.ninos,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const opciones = await this.opcionesNinos(ctx);

        if (opciones.length === 0) {
          return {
            transicion: avisar(
              leerTexto(ctx.datos, CLAVE.modo) === 'pago' ? textos.sinDeudas : textos.sinNinos,
            ),
          };
        }

        const paginas = Math.ceil(opciones.length / NINOS_POR_PAGINA_COBROS);
        const pagina = Math.min(leerNumero(ctx.datos, CLAVE.pagina), paginas - 1);
        const desde = pagina * NINOS_POR_PAGINA_COBROS;

        return {
          respuesta: {
            texto:
              leerTexto(ctx.datos, CLAVE.modo) === 'pago'
                ? textos.preguntaNinoPago
                : textos.preguntaNino,
            botones: [
              ...opciones.slice(desde, desde + NINOS_POR_PAGINA_COBROS).map((o) => ({
                id: `${PREFIJO.nino}${o.personaId}`,
                texto: recortar(o.texto, 40),
              })),
              ...(pagina > 0
                ? [{ id: `${PREFIJO.pagina}${pagina - 1}`, texto: textos.botonAnteriores }]
                : []),
              ...(pagina < paginas - 1
                ? [{ id: `${PREFIJO.pagina}${pagina + 1}`, texto: textos.botonSiguientes }]
                : []),
              BOTON_VOLVER,
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (seleccion.startsWith(PREFIJO.pagina)) {
          return {
            tipo: 'ir',
            pasoId: PASOS.ninos,
            datos: { [CLAVE.pagina]: Number(seleccion.slice(PREFIJO.pagina.length)) || 0 },
          };
        }

        const modo = leerTexto(ctx.datos, CLAVE.modo) as ModoLista;

        if (!seleccion.startsWith(PREFIJO.nino)) {
          return modo === 'puntual' ? { tipo: 'ir', pasoId: PASOS.puntualDestino } : avisar('');
        }

        const elegido = await this.ninoElegido(ctx, seleccion.slice(PREFIJO.nino.length));

        if (!elegido) return avisar('');
        if (modo === 'puntual') return irConfirmar('nino', elegido.personaId, elegido.nombre);

        const datos: DatosFlujo = {
          [CLAVE.personaId]: elegido.personaId,
          [CLAVE.personaNombre]: elegido.nombre,
        };

        return modo === 'pago'
          ? { tipo: 'ir', pasoId: PASOS.cuentas, datos }
          : { tipo: 'ir', pasoId: PASOS.editar, datos: { ...datos, [CLAVE.campo]: 'descuento' } };
      },
    };
  }

  private pasoCuentas(): Paso {
    return {
      id: PASOS.cuentas,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const cuentas = await this.pendientes(ctx);

        if (cuentas.length === 0) return { transicion: avisar(textos.pagoNoPendiente) };

        if (cuentas.length === 1) {
          return {
            transicion: {
              tipo: 'ir',
              pasoId: PASOS.fecha,
              datos: { [CLAVE.cuentaId]: cuentas[0].id },
            },
          };
        }

        return {
          respuesta: {
            texto: textos.preguntaCuenta(leerTexto(ctx.datos, CLAVE.personaNombre)),
            botones: [
              ...cuentas.map((c) => ({
                id: `${PREFIJO.cuenta}${c.id}`,
                texto: textos.botonCuenta(c, c.estado.pagada ? 0 : c.estado.saldo),
              })),
              BOTON_VOLVER,
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const cuenta = (await this.pendientes(ctx)).find(
          (c) => `${PREFIJO.cuenta}${c.id}` === seleccion,
        );

        if (!cuenta) return irNinos('pago');

        return { tipo: 'ir', pasoId: PASOS.fecha, datos: { [CLAVE.cuentaId]: cuenta.id } };
      },
    };
  }

  /** Qué día pagó la familia (o anular el cobro, si no tiene abonos). */
  private pasoFecha(): Paso {
    return {
      id: PASOS.fecha,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const cuenta = await this.cuentaElegida(ctx);

        if (!cuenta || cuenta.estado.pagada) return { transicion: avisar(textos.pagoNoPendiente) };

        return {
          respuesta: {
            texto: textos.preguntaFechaPago(leerTexto(ctx.datos, CLAVE.personaNombre), {
              ...cuenta,
              pagado: cuenta.estado.pagado,
            }),
            botones: [
              { id: ID.hoy, texto: textos.botonHoy },
              { id: ID.ayer, texto: textos.botonAyer },
              ...(cuenta.estado.pagado === 0 ? [{ id: ID.anular, texto: textos.botonAnular }] : []),
              BOTON_VOLVER,
            ],
          },
        };
      },

      recibir: (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;
        const hoy = hoyLocal();

        if (seleccion === ID.anular) return Promise.resolve({ tipo: 'ir', pasoId: PASOS.anular });
        if (seleccion === ID.volver) return Promise.resolve(irNinos('pago'));

        const fecha =
          seleccion === ID.hoy
            ? hoy
            : seleccion === ID.ayer
              ? leerFechaPago('ayer', hoy)
              : leerFechaPago(ctx.mensaje.texto ?? '', hoy);

        if (!fecha) return Promise.resolve(noEntendidoCon(textos.fechaInvalida));

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.monto,
          datos: { [CLAVE.fecha]: fecha },
        });
      },
    };
  }

  /** No cobrar, o (en una mensualidad) corregir y volver a generar. */
  private pasoAnular(): Paso {
    return {
      id: PASOS.anular,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const cuenta = await this.cuentaElegida(ctx);

        if (!cuenta || cuenta.estado.pagada || cuenta.estado.pagado > 0) {
          return { transicion: avisar(cuenta ? textos.noSeAnula : textos.pagoNoPendiente) };
        }

        return {
          respuesta: {
            texto: textos.preguntaAnular(cuenta, leerTexto(ctx.datos, CLAVE.personaNombre)),
            botones: [
              { id: ID.noCobrar, texto: textos.botonNoCobrar },
              ...(cuenta.concepto === 'mensualidad'
                ? [{ id: ID.reemitir, texto: textos.botonReemitir }]
                : []),
              BOTON_VOLVER,
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;

        if (seleccion !== ID.noCobrar && seleccion !== ID.reemitir) {
          return { tipo: 'ir', pasoId: PASOS.fecha };
        }

        const denegado = await this.denegado(ctx);
        if (denegado) return denegado;

        const academiaId = leerTexto(ctx.datos, CLAVE.academiaId);
        const cuentaId = leerTexto(ctx.datos, CLAVE.cuentaId);
        const usuarioId = ctx.usuarioId ?? null;

        if (seleccion === ID.noCobrar) {
          const r = await this.cobros.anular(academiaId, cuentaId, usuarioId);
          return avisar(
            r.tipo === 'anulada'
              ? textos.anulada
              : r.tipo === 'tiene_pagos'
                ? textos.noSeAnula
                : textos.pagoNoPendiente,
          );
        }

        const r = await this.cobros.reemitir(academiaId, cuentaId, usuarioId);

        switch (r.tipo) {
          case 'reemitida':
            return avisar(textos.reemitida(r.valor, r.venceEn));
          case 'sin_cobro':
            return avisar(textos.reemitidaSinCobro);
          case 'tiene_pagos':
            return avisar(textos.noSeAnula);
          default:
            return avisar(textos.pagoNoPendiente);
        }
      },
    };
  }

  /** Cuánto pagó: el saldo es el del día del pago (con descuento si fue a tiempo). */
  private pasoMonto(): Paso {
    return {
      id: PASOS.monto,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const fecha = leerTexto(ctx.datos, CLAVE.fecha);
        const cuenta = await this.cuentaElegida(ctx, fecha);

        if (!cuenta || cuenta.estado.pagada) return { transicion: avisar(textos.pagoNoPendiente) };

        const { saldo, pagado, enProntoPago } = cuenta.estado;

        return {
          respuesta: {
            texto: textos.preguntaMonto(leerTexto(ctx.datos, CLAVE.personaNombre), cuenta, {
              fecha,
              pagado,
              saldo,
              prontoPago: cuenta.prontoPagoHasta,
              enPronto: enProntoPago,
            }),
            botones: [{ id: ID.completo, texto: textos.botonPagoCompleto(saldo) }, BOTON_VOLVER],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;
        const cuenta = await this.cuentaElegida(ctx, leerTexto(ctx.datos, CLAVE.fecha));

        if (!cuenta || cuenta.estado.pagada) return avisar(textos.pagoNoPendiente);
        if (seleccion === ID.volver) return { tipo: 'ir', pasoId: PASOS.fecha };

        const monto =
          seleccion === ID.completo ? cuenta.estado.saldo : leerMonto(ctx.mensaje.texto ?? '');

        if (!monto) return noEntendido();

        if (monto > cuenta.estado.saldo) {
          return {
            tipo: 'repetir',
            respuesta: { texto: textos.montoExcede(cuenta.estado.saldo), botones: [BOTON_VOLVER] },
          };
        }

        return { tipo: 'ir', pasoId: PASOS.medio, datos: { [CLAVE.monto]: monto } };
      },
    };
  }

  private pasoMedio(): Paso {
    return {
      id: PASOS.medio,

      entrar: (ctx: ContextoFlujo): Promise<Entrada> =>
        Promise.resolve({
          respuesta: {
            texto: textos.preguntaMedio(leerNumero(ctx.datos, CLAVE.monto)),
            botones: [
              ...MEDIOS.map((m) => ({ id: `${PREFIJO.medio}${m}`, texto: textos.medios[m] })),
              BOTON_VOLVER,
            ],
          },
        }),

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const medio = MEDIOS.find((m) => `${PREFIJO.medio}${m}` === seleccion);

        if (!medio) return { tipo: 'ir', pasoId: PASOS.monto };

        const denegado = await this.denegado(ctx);
        if (denegado) return denegado;

        const monto = leerNumero(ctx.datos, CLAVE.monto);
        const r = await this.cobros.registrarPago({
          academiaId: leerTexto(ctx.datos, CLAVE.academiaId),
          cuentaId: leerTexto(ctx.datos, CLAVE.cuentaId),
          monto,
          medio,
          fecha: leerTexto(ctx.datos, CLAVE.fecha) || undefined,
          usuarioId: ctx.usuarioId ?? null,
        });

        switch (r.tipo) {
          case 'registrado':
            // Vuelve al menú con el botón del comprobante de este pago.
            return {
              tipo: 'ir',
              pasoId: PASOS.menu,
              datos: {
                [CLAVE.aviso]: textos.pagoRegistrado(
                  leerTexto(ctx.datos, CLAVE.personaNombre),
                  monto,
                  r.estado,
                ),
                [CLAVE.comprobante]: r.pagoId,
              },
            };
          case 'excede':
            return avisar(textos.montoExcede(r.saldo));
          case 'fecha_invalida':
            return avisar(textos.fechaInvalida);
          default:
            return avisar(textos.pagoNoPendiente);
        }
      },
    };
  }

  // --- auxiliares ---

  private academias(ctx: ContextoFlujo) {
    return ctx.usuarioId
      ? this.membresias.academiasParaEscribir(ctx.usuarioId, 'cobros')
      : Promise.resolve([]);
  }

  private async sinAcademias(ctx: ContextoFlujo): Promise<Transicion> {
    const administra = ctx.usuarioId
      ? await this.membresias.academiasQueAdministra(ctx.usuarioId)
      : [];

    if (administra.length > 0) {
      const bloqueo = await this.membresias.bloqueoInvitada(administra[0].academiaId, 'cobros');
      if (bloqueo) return finalizar(bloqueo.mensaje);
      return finalizar(textosFacturacion.bloqueado());
    }

    return finalizar(textosComunes.soloAdmin(textos.accion));
  }

  /**
   * Antes de escribir se vuelve a mirar el permiso: pudieron quitarle el rol
   * o la academia pudo pasar a solo lectura con la conversación abierta.
   */
  private async denegado(ctx: ContextoFlujo): Promise<Transicion | null> {
    const academiaId = leerTexto(ctx.datos, CLAVE.academiaId);
    const puede = (await this.academias(ctx)).some((a) => a.academiaId === academiaId);

    return puede ? null : this.sinAcademias(ctx);
  }

  private async opcionesNinos(ctx: ContextoFlujo) {
    const academiaId = leerTexto(ctx.datos, CLAVE.academiaId);

    if (leerTexto(ctx.datos, CLAVE.modo) === 'pago') {
      return (await this.cobros.cartera(academiaId)).pendientes.map((p) => ({
        personaId: p.personaId,
        nombre: p.nombre,
        texto: textos.botonNinoDeuda(p.nombre, p.saldo),
      }));
    }

    const puntual = leerTexto(ctx.datos, CLAVE.modo) === 'puntual';

    return (await this.cobros.ninosActivos(academiaId)).map((n) => ({
      personaId: n.personaId,
      nombre: n.nombre,
      texto: puntual ? n.nombre : textos.botonNinoDescuento(n.nombre, n.descuento),
    }));
  }

  /**
   * Valida el niño tocado con una consulta puntual: el que debe (para un
   * pago) o el activo (para un descuento), sin recalcular toda la cartera.
   */
  private async ninoElegido(
    ctx: ContextoFlujo,
    personaId: string,
  ): Promise<{ personaId: string; nombre: string } | null> {
    const academiaId = leerTexto(ctx.datos, CLAVE.academiaId);

    if (leerTexto(ctx.datos, CLAVE.modo) === 'pago') {
      const [cuenta] = (await this.cobros.pendientesDe(academiaId, personaId)).filter(
        (c) => !c.estado.pagada,
      );
      return cuenta ? { personaId, nombre: cuenta.nombre } : null;
    }

    const nino = await this.cobros.ninoActivo(academiaId, personaId);
    return nino ? { personaId, nombre: nino.nombre } : null;
  }

  /** Cuentas pendientes del niño elegido, con el saldo de `fecha` (por defecto hoy). */
  private async pendientes(ctx: ContextoFlujo, fecha?: string) {
    return (
      await this.cobros.pendientesDe(
        leerTexto(ctx.datos, CLAVE.academiaId),
        leerTexto(ctx.datos, CLAVE.personaId),
        fecha || undefined,
      )
    ).filter((c) => !c.estado.pagada);
  }

  private async cuentaElegida(ctx: ContextoFlujo, fecha?: string) {
    const id = leerTexto(ctx.datos, CLAVE.cuentaId);
    return (await this.pendientes(ctx, fecha)).find((c) => c.id === id) ?? null;
  }

  private resultado(r: ResultadoConfiguracion): Transicion {
    return r.tipo === 'guardado'
      ? avisar(textos.guardado)
      : noEntendidoCon(textos.invalido[r.motivo]);
  }
}

/** "10% 5", "10 5" → 10% hasta el día 5; "no" → sin descuento; `undefined` si no se entiende. */
export function leerProntoPago(
  texto: string,
): { porcentaje: number; hastaDia: number } | null | undefined {
  const limpio = texto.trim().toLowerCase();

  if (limpio === 'no' || limpio === 'quitar' || limpio === 'ninguno') return null;

  const partes = /^(\d{1,2})\s*%?\s+(?:hasta(?: el)?(?: día| dia)?\s*)?(\d{1,2})$/.exec(limpio);

  return partes ? { porcentaje: Number(partes[1]), hastaDia: Number(partes[2]) } : undefined;
}
