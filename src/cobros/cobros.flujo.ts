import { Injectable } from '@nestjs/common';
import type { Boton } from '../channels/channel.types';
import type {
  ContextoFlujo,
  DatosFlujo,
  Entrada,
  Flujo,
  Paso,
  Transicion,
} from '../conversacion/flow.types';
import { leerNumero, leerTexto } from '../conversacion/flow.types';
import { MembresiasService } from '../identidad/membresias.service';
import { textos } from '../textos/cobros';
import { textos as textosComunes } from '../textos/comunes';
import { textos as textosFacturacion } from '../textos/facturacion';
import { leerDescuento, leerMonto } from './calculo';
import { CobrosService, type MedioPago, type ResultadoConfiguracion } from './cobros.service';

export const FLUJO_COBROS = 'cobros';

const PASOS = {
  academia: 'academia',
  menu: 'menu',
  editar: 'editar',
  equipos: 'equipos',
  ninos: 'ninos',
  cuentas: 'cuentas',
  monto: 'monto',
  medio: 'medio',
} as const;

const CLAVE = {
  academiaId: 'cbAcademiaId',
  academiaNombre: 'cbAcademiaNombre',
  aviso: 'cbAviso',
  campo: 'cbCampo',
  equipoId: 'cbEquipoId',
  equipoNombre: 'cbEquipoNombre',
  personaId: 'cbPersonaId',
  personaNombre: 'cbPersonaNombre',
  modo: 'cbModo',
  pagina: 'cbPagina',
  cuentaId: 'cbCuentaId',
  monto: 'cbMonto',
} as const;

type Campo = 'valor' | 'vencimiento' | 'pronto' | 'instrucciones' | 'equipo' | 'descuento';

const ID = {
  pago: 'cb:pago',
  valor: 'cb:valor',
  vencimiento: 'cb:vence',
  pronto: 'cb:pronto',
  instrucciones: 'cb:instr',
  equipos: 'cb:equipos',
  descuentos: 'cb:desc',
  activar: 'cb:activar',
  pausar: 'cb:pausar',
  listo: 'cb:listo',
  volver: 'cb:volver',
  completo: 'cb:completo',
  anular: 'cb:anular',
} as const;

// Prefijo + uuid entra holgado en los 64 bytes de un botón de Telegram.
const PREFIJO = {
  academia: 'cb:a:',
  equipo: 'cb:e:',
  nino: 'cb:n:',
  cuenta: 'cb:c:',
  pagina: 'cb:pg:',
  medio: 'cb:m:',
} as const;

const MEDIOS: MedioPago[] = ['efectivo', 'transferencia', 'otro'];

/** Niños por página: Telegram rechaza más de 100 botones en un mensaje. */
export const NINOS_POR_PAGINA_COBROS = 40;

const BOTON_VOLVER: Boton = { id: ID.volver, texto: textos.botonVolver };

/**
 * `/cobros` (solo admin): configura la mensualidad, el vencimiento, el
 * descuento por pronto pago, el valor por equipo y las becas, enciende los
 * cobros y registra los pagos de las familias (abonos incluidos).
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
        this.pasoMonto(),
        this.pasoMedio(),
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
              { id: ID.pago, texto: textos.botonPago },
              { id: ID.valor, texto: textos.botonValor },
              { id: ID.vencimiento, texto: textos.botonVencimiento },
              { id: ID.pronto, texto: textos.botonProntoPago },
              { id: ID.equipos, texto: textos.botonEquipos },
              { id: ID.descuentos, texto: textos.botonDescuentos },
              { id: ID.instrucciones, texto: textos.botonInstrucciones },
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
            return { tipo: 'ir', pasoId: PASOS.equipos };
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
          if (campo === 'equipo') return { tipo: 'ir', pasoId: PASOS.equipos };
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

        return {
          respuesta: {
            texto: aviso ? `${aviso}\n\n${textos.preguntaEquipo}` : textos.preguntaEquipo,
            botones: [
              ...lista.map((e) => ({
                id: `${PREFIJO.equipo}${e.equipoId}`,
                texto: textos.botonEquipo(e.nombre, e.valor),
              })),
              BOTON_VOLVER,
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (!seleccion.startsWith(PREFIJO.equipo)) return avisar('');

        const equipo = (
          await this.cobros.valoresEquipo(leerTexto(ctx.datos, CLAVE.academiaId))
        ).find((e) => `${PREFIJO.equipo}${e.equipoId}` === seleccion);

        if (!equipo) return avisar('');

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

  /** Lista paginada de niños: los que deben (para un pago) o los activos (para un descuento). */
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

        if (!seleccion.startsWith(PREFIJO.nino)) return avisar('');

        const elegido = await this.ninoElegido(ctx, seleccion.slice(PREFIJO.nino.length));

        if (!elegido) return avisar('');

        const datos: DatosFlujo = {
          [CLAVE.personaId]: elegido.personaId,
          [CLAVE.personaNombre]: elegido.nombre,
        };

        return leerTexto(ctx.datos, CLAVE.modo) === 'pago'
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
              pasoId: PASOS.monto,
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

        return { tipo: 'ir', pasoId: PASOS.monto, datos: { [CLAVE.cuentaId]: cuenta.id } };
      },
    };
  }

  private pasoMonto(): Paso {
    return {
      id: PASOS.monto,

      entrar: async (ctx: ContextoFlujo): Promise<Entrada> => {
        const cuenta = await this.cuentaElegida(ctx);

        if (!cuenta || cuenta.estado.pagada) return { transicion: avisar(textos.pagoNoPendiente) };

        const { saldo, pagado, enProntoPago } = cuenta.estado;

        return {
          respuesta: {
            texto: textos.preguntaMonto(leerTexto(ctx.datos, CLAVE.personaNombre), cuenta, {
              valor: cuenta.valor,
              pagado,
              saldo,
              prontoPago: cuenta.prontoPagoHasta,
              enPronto: enProntoPago,
            }),
            botones: [
              { id: ID.completo, texto: textos.botonPagoCompleto(saldo) },
              ...(pagado === 0 ? [{ id: ID.anular, texto: textos.botonAnular }] : []),
              BOTON_VOLVER,
            ],
          },
        };
      },

      recibir: async (ctx: ContextoFlujo): Promise<Transicion> => {
        const seleccion = ctx.mensaje.seleccionId;
        const cuenta = await this.cuentaElegida(ctx);

        if (!cuenta || cuenta.estado.pagada) return avisar(textos.pagoNoPendiente);
        if (seleccion === ID.volver) return irNinos('pago');

        if (seleccion === ID.anular) {
          const denegado = await this.denegado(ctx);
          if (denegado) return denegado;

          const r = await this.cobros.anular(
            leerTexto(ctx.datos, CLAVE.academiaId),
            cuenta.id,
            ctx.usuarioId ?? null,
          );

          return avisar(r.tipo === 'anulada' ? textos.anulada : textos.noSeAnula);
        }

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
          usuarioId: ctx.usuarioId ?? null,
        });

        switch (r.tipo) {
          case 'registrado':
            return avisar(
              textos.pagoRegistrado(leerTexto(ctx.datos, CLAVE.personaNombre), monto, r.estado),
            );
          case 'excede':
            return avisar(textos.montoExcede(r.saldo));
          default:
            return avisar(textos.pagoNoPendiente);
        }
      },
    };
  }

  // --- auxiliares ---

  private academias(ctx: ContextoFlujo) {
    return ctx.usuarioId
      ? this.membresias.academiasParaEscribir(ctx.usuarioId)
      : Promise.resolve([]);
  }

  private async sinAcademias(ctx: ContextoFlujo): Promise<Transicion> {
    const administra = ctx.usuarioId
      ? await this.membresias.academiasQueAdministra(ctx.usuarioId)
      : [];

    return finalizar(
      administra.length > 0
        ? textosFacturacion.bloqueado()
        : textosComunes.soloAdmin(textos.accion),
    );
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

    return (await this.cobros.ninosActivos(academiaId)).map((n) => ({
      personaId: n.personaId,
      nombre: n.nombre,
      texto: textos.botonNinoDescuento(n.nombre, n.descuento),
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

  private async pendientes(ctx: ContextoFlujo) {
    return (
      await this.cobros.pendientesDe(
        leerTexto(ctx.datos, CLAVE.academiaId),
        leerTexto(ctx.datos, CLAVE.personaId),
      )
    ).filter((c) => !c.estado.pagada);
  }

  private async cuentaElegida(ctx: ContextoFlujo) {
    const id = leerTexto(ctx.datos, CLAVE.cuentaId);
    return (await this.pendientes(ctx)).find((c) => c.id === id) ?? null;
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

function irMenu(academia: { academiaId: string; nombre: string }, aviso: string): Transicion {
  return {
    tipo: 'ir',
    pasoId: PASOS.menu,
    datos: {
      [CLAVE.academiaId]: academia.academiaId,
      [CLAVE.academiaNombre]: academia.nombre,
      [CLAVE.aviso]: aviso,
    },
  };
}

function avisar(aviso: string): Transicion {
  return { tipo: 'ir', pasoId: PASOS.menu, datos: { [CLAVE.aviso]: aviso } };
}

function irNinos(modo: 'pago' | 'descuento'): Transicion {
  return { tipo: 'ir', pasoId: PASOS.ninos, datos: { [CLAVE.modo]: modo, [CLAVE.pagina]: 0 } };
}

function noEntendido(): Transicion {
  return noEntendidoCon(textos.noEntendido);
}

function noEntendidoCon(texto: string): Transicion {
  return { tipo: 'repetir', respuesta: { texto, botones: [BOTON_VOLVER] } };
}

function finalizar(texto: string): Transicion {
  return { tipo: 'finalizar', respuesta: { texto } };
}

function recortar(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo - 1)}…`;
}
