import { nombreDePila } from '../api/acudiente-invitacion';
import type { AvisoArmado } from '../channels/whatsapp/avisos-whatsapp.service';
import { ID_CONSULTA } from '../channels/whatsapp/consultas-texto';
import { dato } from '../channels/whatsapp/plantillas';
import { enumerar } from '../comunidad/avisos-texto';
import { describirFecha } from '../partidos/fechas';
import { enFrase, textos } from '../textos/cobros';
import { pesos } from '../textos/facturacion';
import { conArticulo, diasDeAtraso, type TipoRecordatorio } from './calculo';
import type { CuentaConEstado } from './cobros.service';

/** Los avisos de cobros por WhatsApp. Lo de dos hermanos con el mismo plazo va junto. */

const fecha = (iso: string) => conArticulo(describirFecha(iso));

/** Por WhatsApp no hay comandos: en su lugar va el botón. */
const sinComando = (texto: string): string =>
  texto
    .split('\n')
    .filter((linea) => !linea.includes('/mispagos'))
    .join('\n');

const cuentaDe = (c: CuentaConEstado) => `${enFrase(c)} de ${nombreDePila(c.nombre)}`;

function armado(
  plantilla: 'cobro_nuevo' | 'cobro_recordatorio' | 'pago',
  partes: readonly { referencia: string; personaId: string; texto: string }[],
  boton: string,
  parametros: readonly string[],
): AvisoArmado {
  const personas = new Set(partes.map((p) => p.personaId));
  const personaId = personas.size === 1 ? partes[0].personaId : undefined;

  return {
    referencias: partes.map((p) => p.referencia),
    normal: {
      texto: partes.map((p) => sinComando(p.texto)).join('\n\n'),
      botones: [{ id: `${ID_CONSULTA}pagos${personaId ? `:${personaId}` : ''}`, texto: boton }],
    },
    plantilla,
    parametros: parametros.map((p) => dato(p)),
    telegram: partes.map((p) => p.texto).join('\n\n'),
    personaId,
  };
}

function agrupar<T>(lista: readonly T[], clave: (item: T) => string): T[][] {
  const grupos = new Map<string, T[]>();
  for (const item of lista) grupos.set(clave(item), [...(grupos.get(clave(item)) ?? []), item]);

  return [...grupos.values()];
}

export function armarCobrosNuevos(
  cuentas: readonly (CuentaConEstado & { corrige: boolean })[],
): AvisoArmado[] {
  return agrupar(cuentas, (c) => `${c.academiaId}:${c.venceEn}`).map((grupo) => {
    const [{ academia, venceEn }] = grupo;

    return armado(
      'cobro_nuevo',
      grupo.map((c) => ({ referencia: c.id, personaId: c.personaId, texto: textoNuevo(c) })),
      'Cómo pagar',
      [
        academia,
        enumerar(grupo.map(cuentaDe)),
        pesos(grupo.reduce((total, c) => total + c.valor, 0)),
        fecha(venceEn),
      ],
    );
  });
}

function textoNuevo(c: CuentaConEstado & { corrige: boolean }): string {
  if (c.concepto !== 'mensualidad') {
    return textos.cobroPuntualGenerado({
      nino: c.nombre,
      academia: c.academia,
      cuenta: c,
      valor: c.valor,
      venceEn: c.venceEn,
    });
  }
  const datos = {
    nino: c.nombre,
    academia: c.academia,
    periodo: { anio: c.anio, mes: c.mes },
    valor: c.valor,
    valorYako: c.valorYako,
    venceEn: c.venceEn,
    prontoPago:
      c.valorProntoPago !== null && c.prontoPagoHasta && !c.estado.pagada && c.estado.enProntoPago
        ? { hasta: c.prontoPagoHasta, valor: c.valorProntoPago }
        : null,
  };

  return c.corrige ? textos.mensualidadCorregida(datos) : textos.mensualidadGenerada(datos);
}

export function armarRecordatorios(
  cuentas: readonly (CuentaConEstado & { recordatorio: TipoRecordatorio })[],
  hoy: string,
): AvisoArmado[] {
  return agrupar(cuentas, (c) =>
    [c.academiaId, c.venceEn, c.prontoPagoHasta, c.recordatorio].join(':'),
  ).map((grupo) => {
    const [primera] = grupo;
    const varias = grupo.length > 1;
    const cuando =
      primera.recordatorio === 'pronto_pago' && primera.prontoPagoHasta
        ? `${varias ? 'tienen' : 'tiene'} descuento por pronto pago hasta ${fecha(primera.prontoPagoHasta)}`
        : primera.recordatorio === 'vence'
          ? `${varias ? 'vencen' : 'vence'} ${fecha(primera.venceEn)}`
          : `${varias ? 'tienen' : 'tiene'} ${diasDeAtraso(primera.venceEn, hoy)} días de atraso`;

    return armado(
      'cobro_recordatorio',
      grupo.map((c) => ({
        referencia: `${c.id}:${c.recordatorio}`,
        personaId: c.personaId,
        texto: textos.recordatorio(c.recordatorio, datosRecordatorio(c, hoy)),
      })),
      'Cómo pagar',
      [
        primera.academia,
        `${enumerar(grupo.map(cuentaDe))} ${cuando}`,
        pesos(grupo.reduce((total, c) => total + saldoDe(c), 0)),
      ],
    );
  });
}

const saldoDe = ({ estado }: CuentaConEstado): number => (estado.pagada ? 0 : estado.saldo);

export const datosRecordatorio = (c: CuentaConEstado, hoy: string) => ({
  nino: c.nombre,
  academia: c.academia,
  cuenta: c,
  saldo: saldoDe(c),
  sinDescuento: c.valor - c.estado.pagado,
  venceEn: c.venceEn,
  prontoPagoHasta: c.prontoPagoHasta,
  diasAtraso: diasDeAtraso(c.venceEn, hoy),
});

export function armarPagos(
  pagos: readonly { id: string; monto: number; cuenta: CuentaConEstado }[],
): AvisoArmado[] {
  return pagos.map(({ id, monto, cuenta }) =>
    armado(
      'pago',
      [
        {
          referencia: id,
          personaId: cuenta.personaId,
          texto: textos.pagoRecibido({ nino: cuenta.nombre, cuenta, monto, estado: cuenta.estado }),
        },
      ],
      'Ver mis pagos',
      [cuenta.academia, pesos(monto), cuentaDe(cuenta)],
    ),
  );
}
