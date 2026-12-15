import { randomUUID } from 'node:crypto';
import type { ContextoFlujo, Entrada, Paso, Transicion } from '../conversacion/flow.types';
import { leerNumero, leerTexto } from '../conversacion/flow.types';
import { hoyLocal } from '../partidos/fechas';
import { textos } from '../textos/cobros';
import { leerMonto, leerVencimiento } from './calculo';
import {
  BOTON_VOLVER,
  CLAVE,
  ID,
  PASOS,
  PREFIJO,
  avisar,
  irEquipos,
  irNinos,
  noEntendido,
  noEntendidoCon,
} from './cobros.flujo.comun';
import {
  CONCEPTOS_PUNTUALES,
  type CobrosService,
  type ConceptoPuntual,
  type DestinoCobro,
  VALOR_MAXIMO_PUNTUAL,
} from './cobros.service';

/**
 * Pasos de `/cobros` → ➕ Cobro puntual: concepto, detalle, valor,
 * vencimiento, a quién (un niño, un equipo o toda la academia) y
 * confirmación. El niño y el equipo se eligen con las listas de `/cobros`
 * en modo `puntual`, que vuelven a `PASOS.puntualConfirmar`.
 */
export function pasosCobroPuntual(deps: {
  cobros: CobrosService;
  denegado: (ctx: ContextoFlujo) => Promise<Transicion | null>;
}): Paso[] {
  const { cobros, denegado } = deps;

  const concepto = (ctx: ContextoFlujo): ConceptoPuntual | null => {
    const valor = leerTexto(ctx.datos, CLAVE.concepto);
    return CONCEPTOS_PUNTUALES.find((c) => c === valor) ?? null;
  };

  const cuenta = (ctx: ContextoFlujo, c: ConceptoPuntual) => {
    const hoy = hoyLocal();
    return {
      concepto: c,
      descripcion: leerTexto(ctx.datos, CLAVE.descripcion) || null,
      anio: Number(hoy.slice(0, 4)),
      mes: Number(hoy.slice(5, 7)),
      valor: leerNumero(ctx.datos, CLAVE.valor),
      venceEn: leerTexto(ctx.datos, CLAVE.venceEn),
    };
  };

  const destino = (ctx: ContextoFlujo): DestinoCobro | null => {
    const id = leerTexto(ctx.datos, CLAVE.destinoId);

    switch (leerTexto(ctx.datos, CLAVE.destino)) {
      case 'nino':
        return { tipo: 'nino', personaId: id };
      case 'equipo':
        return { tipo: 'equipo', equipoId: id };
      case 'academia':
        return { tipo: 'academia' };
      default:
        return null;
    }
  };

  const pregunta = (texto: string, extra: { id: string; texto: string }[] = []): Entrada => ({
    respuesta: { texto, botones: [...extra, BOTON_VOLVER] },
  });

  return [
    {
      id: PASOS.puntualConcepto,
      entrar: () =>
        Promise.resolve(
          pregunta(
            textos.preguntaConcepto,
            CONCEPTOS_PUNTUALES.map((c) => ({
              id: `${PREFIJO.concepto}${c}`,
              texto: textos.conceptos[c],
            })),
          ),
        ),
      recibir: (ctx) => {
        const seleccion = ctx.mensaje.seleccionId ?? '';
        const elegido = CONCEPTOS_PUNTUALES.find((c) => `${PREFIJO.concepto}${c}` === seleccion);

        return Promise.resolve(
          elegido
            ? {
                tipo: 'ir',
                pasoId: PASOS.puntualDescripcion,
                datos: { [CLAVE.concepto]: elegido, [CLAVE.descripcion]: '' },
              }
            : avisar(''),
        );
      },
    },
    {
      id: PASOS.puntualDescripcion,
      entrar: (ctx) => {
        const c = concepto(ctx);

        if (!c) return Promise.resolve({ transicion: avisar('') });

        return Promise.resolve(
          pregunta(
            textos.preguntaDescripcion(c),
            c === 'otro' ? [] : [{ id: ID.sinDetalle, texto: textos.botonSinDetalle }],
          ),
        );
      },
      recibir: (ctx) => {
        const seleccion = ctx.mensaje.seleccionId;
        const texto = (ctx.mensaje.texto ?? '').trim();

        // Un "Sin detalle" viejo del chat no vale para "otro", que lo exige.
        const sinDetalle = seleccion === ID.sinDetalle && concepto(ctx) !== 'otro';

        if (seleccion === ID.volver) return Promise.resolve(irConcepto());
        if (!sinDetalle && !texto) return Promise.resolve(noEntendido());
        if (texto.length > 100) {
          return Promise.resolve(noEntendidoCon(textos.invalidoPuntual.descripcion));
        }

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.puntualValor,
          datos: { [CLAVE.descripcion]: sinDetalle ? '' : texto },
        });
      },
    },
    {
      id: PASOS.puntualValor,
      entrar: () => Promise.resolve(pregunta(textos.preguntaValorPuntual)),
      recibir: (ctx) => {
        if (ctx.mensaje.seleccionId) return Promise.resolve(irConcepto());

        const valor = leerMonto(ctx.mensaje.texto ?? '');

        if (valor === null) return Promise.resolve(noEntendido());
        if (valor <= 0 || valor > VALOR_MAXIMO_PUNTUAL) {
          return Promise.resolve(noEntendidoCon(textos.invalidoPuntual.valor));
        }

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.puntualVence,
          datos: { [CLAVE.valor]: valor },
        });
      },
    },
    {
      id: PASOS.puntualVence,
      entrar: () => Promise.resolve(pregunta(textos.preguntaVencePuntual)),
      recibir: (ctx) => {
        if (ctx.mensaje.seleccionId) return Promise.resolve(irConcepto());

        const venceEn = leerVencimiento(ctx.mensaje.texto ?? '', hoyLocal());

        if (!venceEn) return Promise.resolve(noEntendidoCon(textos.invalidoPuntual.vencimiento));

        return Promise.resolve({
          tipo: 'ir',
          pasoId: PASOS.puntualDestino,
          datos: { [CLAVE.venceEn]: venceEn },
        });
      },
    },
    {
      id: PASOS.puntualDestino,
      entrar: () =>
        Promise.resolve(
          pregunta(textos.preguntaDestino, [
            { id: ID.destinoNino, texto: textos.botonDestinoNino },
            { id: ID.destinoEquipo, texto: textos.botonDestinoEquipo },
            { id: ID.destinoAcademia, texto: textos.botonDestinoAcademia },
          ]),
        ),
      recibir: (ctx) => {
        switch (ctx.mensaje.seleccionId) {
          case ID.destinoNino:
            return Promise.resolve(irNinos('puntual'));
          case ID.destinoEquipo:
            return Promise.resolve(irEquipos('puntual'));
          case ID.destinoAcademia:
            return Promise.resolve(irConfirmar('academia', '', textos.paraAcademia));
          default:
            return Promise.resolve(irConcepto());
        }
      },
    },
    {
      id: PASOS.puntualConfirmar,
      entrar: async (ctx) => {
        const c = concepto(ctx);
        const d = destino(ctx);

        if (!c || !d) return { transicion: avisar('') };

        const ninos = await cobros.destinatarios(leerTexto(ctx.datos, CLAVE.academiaId), d);

        if (ninos.length === 0) return { transicion: avisar(textos.sinDestinatarios) };

        return pregunta(
          textos.confirmarPuntual(
            cuenta(ctx, c),
            leerTexto(ctx.datos, CLAVE.destinoNombre),
            ninos.length,
          ),
          // Un id por pantalla de confirmación: un doble toque o un reintento
          // del webhook trae el mismo y el servicio no duplica el lote.
          [{ id: `${PREFIJO.crear}${randomUUID()}`, texto: textos.botonCrear }],
        );
      },
      recibir: async (ctx) => {
        const c = concepto(ctx);
        const d = destino(ctx);

        const seleccion = ctx.mensaje.seleccionId ?? '';

        if (!seleccion.startsWith(PREFIJO.crear) || !c || !d) {
          return { tipo: 'ir', pasoId: PASOS.puntualDestino };
        }

        const prohibido = await denegado(ctx);
        if (prohibido) return prohibido;

        const datos = cuenta(ctx, c);
        const r = await cobros.crearCobroPuntual({
          academiaId: leerTexto(ctx.datos, CLAVE.academiaId),
          concepto: c,
          descripcion: datos.descripcion,
          valor: datos.valor,
          venceEn: datos.venceEn,
          destino: d,
          usuarioId: ctx.usuarioId ?? null,
          solicitud: seleccion.slice(PREFIJO.crear.length),
        });

        switch (r.tipo) {
          case 'creado':
            return avisar(textos.cobroCreado(r.cantidad));
          case 'ya_creado':
            return avisar(textos.cobroYaCreado);
          case 'sin_ninos':
            return avisar(textos.sinDestinatarios);
          default:
            return avisar(textos.invalidoPuntual[r.motivo]);
        }
      },
    },
  ];
}

function irConcepto(): Transicion {
  return { tipo: 'ir', pasoId: PASOS.puntualConcepto };
}

/** Desde la lista de niños o de equipos (modo `puntual`) o desde "toda la academia". */
export function irConfirmar(tipo: DestinoCobro['tipo'], id: string, nombre: string): Transicion {
  return {
    tipo: 'ir',
    pasoId: PASOS.puntualConfirmar,
    datos: { [CLAVE.destino]: tipo, [CLAVE.destinoId]: id, [CLAVE.destinoNombre]: nombre },
  };
}
