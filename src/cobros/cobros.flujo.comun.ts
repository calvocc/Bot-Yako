import type { Boton } from '../channels/channel.types';
import type { Transicion } from '../conversacion/flow.types';
import { textos } from '../textos/cobros';
import type { MedioPago } from './cobros.service';

/** Piezas compartidas por los pasos de `/cobros` (configuración, pagos y cobros puntuales). */

export const FLUJO_COBROS = 'cobros';

export const PASOS = {
  academia: 'academia',
  menu: 'menu',
  editar: 'editar',
  equipos: 'equipos',
  ninos: 'ninos',
  cuentas: 'cuentas',
  fecha: 'fecha',
  anular: 'anular',
  monto: 'monto',
  medio: 'medio',
  puntualConcepto: 'puntual_concepto',
  puntualDescripcion: 'puntual_descripcion',
  puntualValor: 'puntual_valor',
  puntualVence: 'puntual_vence',
  puntualDestino: 'puntual_destino',
  puntualConfirmar: 'puntual_confirmar',
} as const;

export const CLAVE = {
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
  fecha: 'cbFecha',
  monto: 'cbMonto',
  concepto: 'cbConcepto',
  descripcion: 'cbDescripcion',
  valor: 'cbValor',
  venceEn: 'cbVenceEn',
  destino: 'cbDestino',
  destinoId: 'cbDestinoId',
  destinoNombre: 'cbDestinoNombre',
  comprobante: 'cbComprobante',
} as const;

/** Para qué se elige un niño o un equipo de la lista. */
export type ModoLista = 'pago' | 'descuento' | 'valor' | 'puntual';

export const ID = {
  pago: 'cb:pago',
  valor: 'cb:valor',
  vencimiento: 'cb:vence',
  pronto: 'cb:pronto',
  instrucciones: 'cb:instr',
  equipos: 'cb:equipos',
  descuentos: 'cb:desc',
  puntual: 'cb:puntual',
  yako: 'cb:yako',
  activar: 'cb:activar',
  pausar: 'cb:pausar',
  listo: 'cb:listo',
  volver: 'cb:volver',
  completo: 'cb:completo',
  anular: 'cb:anular',
  hoy: 'cb:hoy',
  ayer: 'cb:ayer',
  noCobrar: 'cb:nocobrar',
  reemitir: 'cb:reemitir',
  sinDetalle: 'cb:sindetalle',
  destinoNino: 'cb:dn',
  destinoEquipo: 'cb:de',
  destinoAcademia: 'cb:da',
} as const;

// Prefijo + uuid entra holgado en los 64 bytes de un botón de Telegram.
export const PREFIJO = {
  academia: 'cb:a:',
  equipo: 'cb:e:',
  nino: 'cb:n:',
  cuenta: 'cb:c:',
  pagina: 'cb:pg:',
  medio: 'cb:m:',
  concepto: 'cb:k:',
  crear: 'cb:crear:',
} as const;

export const MEDIOS: MedioPago[] = ['efectivo', 'transferencia', 'otro'];

/** Niños por página: Telegram rechaza más de 100 botones en un mensaje. */
export const NINOS_POR_PAGINA_COBROS = 40;

export const BOTON_VOLVER: Boton = { id: ID.volver, texto: textos.botonVolver };

export function irMenu(
  academia: { academiaId: string; nombre: string },
  aviso: string,
): Transicion {
  return {
    tipo: 'ir',
    pasoId: PASOS.menu,
    datos: {
      [CLAVE.academiaId]: academia.academiaId,
      [CLAVE.academiaNombre]: academia.nombre,
      [CLAVE.aviso]: aviso,
      [CLAVE.comprobante]: '',
    },
  };
}

export function avisar(aviso: string): Transicion {
  return {
    tipo: 'ir',
    pasoId: PASOS.menu,
    datos: { [CLAVE.aviso]: aviso, [CLAVE.comprobante]: '' },
  };
}

export function irNinos(modo: Exclude<ModoLista, 'valor'>): Transicion {
  return { tipo: 'ir', pasoId: PASOS.ninos, datos: { [CLAVE.modo]: modo, [CLAVE.pagina]: 0 } };
}

export function irEquipos(modo: 'valor' | 'puntual'): Transicion {
  return { tipo: 'ir', pasoId: PASOS.equipos, datos: { [CLAVE.modo]: modo, [CLAVE.aviso]: '' } };
}

export function noEntendido(): Transicion {
  return noEntendidoCon(textos.noEntendido);
}

export function noEntendidoCon(texto: string): Transicion {
  return { tipo: 'repetir', respuesta: { texto, botones: [BOTON_VOLVER] } };
}

export function finalizar(texto: string): Transicion {
  return { tipo: 'finalizar', respuesta: { texto } };
}

export function recortar(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo - 1)}…`;
}
