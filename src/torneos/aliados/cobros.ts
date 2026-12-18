import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { TypedConfigService } from '../../config/config.service';
import type { EjecutorDb } from '../../db/db.service';
import {
  cuentasAcademia,
  organizadorCobrosTorneo,
  organizadorCreditosMovimientos,
  organizadores,
  torneoCategorias,
  torneoInscripciones,
  torneoReferidos,
  torneos,
} from '../../db/schema';
import {
  esAcademiaClienteYako,
  evaluarTorneoAliado,
  referidoDentroDeVentana,
  type EstadoCobroTorneo,
  type MotivoGratisTorneo,
  type ParametrosAliados,
} from './reglas';

/**
 * Operaciones del cobro por torneo de un organizador aliado que se ejecutan
 * dentro de una transacción ajena (crear/cancelar torneo, confirmar
 * inscripciones, activar Yako). Sin inyección: las usan `TorneosService`,
 * `AcademiaInvitadaService` y `AliadosService` sin depender unos de otros.
 */

/** Parámetros del programa de aliados, leídos del `.env`. */
export function parametrosAliadosDe(config: TypedConfigService): ParametrosAliados {
  return {
    precioTorneo: config.get('TORNEO_PRECIO_ORGANIZADOR'),
    minAcademiasClienteGratis: config.get('TORNEO_GRATIS_MIN_CLIENTES'),
    minReferidasActivadasGratis: config.get('TORNEO_GRATIS_MIN_REFERIDAS'),
    creditosPorReferida: config.get('TORNEO_CREDITOS_POR_REFERIDA'),
    creditosCostoTorneo: config.get('TORNEO_CREDITOS_COSTO'),
    ventanaReferidosDias: config.get('TORNEO_VENTANA_REFERIDOS_DIAS'),
  };
}

/** Academias cliente de Yako con al menos una inscripción confirmada en el torneo. */
export async function contarAcademiasClienteEn(tx: EjecutorDb, torneoId: string): Promise<number> {
  const filas = await tx
    .select({ academiaId: torneoInscripciones.academiaId, estadoCuenta: cuentasAcademia.estado })
    .from(torneoInscripciones)
    .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
    .leftJoin(cuentasAcademia, eq(cuentasAcademia.academiaId, torneoInscripciones.academiaId))
    .where(
      and(eq(torneoCategorias.torneoId, torneoId), eq(torneoInscripciones.estado, 'confirmada')),
    );
  const unicas = new Set<string>();
  for (const f of filas) {
    if (f.academiaId && esAcademiaClienteYako(f.estadoCuenta)) unicas.add(f.academiaId);
  }
  return unicas.size;
}

/** Academias referidas desde el torneo que activaron Yako dentro de la ventana. */
export async function contarReferidasActivadasEn(
  tx: EjecutorDb,
  torneoId: string,
  ventanaDias: number,
): Promise<number> {
  const filas = await tx
    .select({ creadoEn: torneoReferidos.creadoEn, activadaEn: torneoReferidos.activadaEn })
    .from(torneoReferidos)
    .where(and(eq(torneoReferidos.torneoId, torneoId), eq(torneoReferidos.estado, 'activada')));
  return filas.filter(
    (f) => f.activadaEn && referidoDentroDeVentana(f.creadoEn, f.activadaEn, ventanaDias),
  ).length;
}

/**
 * Pasa a `gratis` el cobro pendiente de un torneo de organizador si ya cumple
 * la regla (academias cliente confirmadas o referidas activadas en ventana).
 * Se llama cada vez que cambia algo que la afecta, así el estado no depende de
 * que alguien abra el panel del aliado. Devuelve el estado resultante, o null
 * si el torneo no tiene cobro (es de una academia).
 */
export async function reevaluarCobroTorneoEn(
  tx: EjecutorDb,
  torneoId: string,
  params: ParametrosAliados,
): Promise<{ estado: EstadoCobroTorneo; motivoGratis: string | null } | null> {
  const [cobro] = await tx
    .select({
      id: organizadorCobrosTorneo.id,
      monto: organizadorCobrosTorneo.monto,
      estado: organizadorCobrosTorneo.estado,
      motivoGratis: organizadorCobrosTorneo.motivoGratis,
      estadoTorneo: torneos.estado,
    })
    .from(organizadorCobrosTorneo)
    .innerJoin(torneos, eq(torneos.id, organizadorCobrosTorneo.torneoId))
    .where(eq(organizadorCobrosTorneo.torneoId, torneoId))
    .for('update', { of: organizadorCobrosTorneo });
  if (!cobro) return null;
  if (cobro.estado !== 'pendiente' || cobro.estadoTorneo === 'cancelado') {
    return { estado: cobro.estado, motivoGratis: cobro.motivoGratis };
  }

  const [clientes, referidas] = await Promise.all([
    contarAcademiasClienteEn(tx, torneoId),
    contarReferidasActivadasEn(tx, torneoId, params.ventanaReferidosDias),
  ]);
  const evaluacion = evaluarTorneoAliado({
    montoTorneo: cobro.monto,
    estadoCobro: cobro.estado,
    academiasClienteConfirmadas: clientes,
    referidasActivadasEnVentana: referidas,
    creditosDisponibles: 0,
    parametros: params,
  });
  if (!evaluacion.motivoGratis) return { estado: 'pendiente', motivoGratis: null };

  await tx
    .update(organizadorCobrosTorneo)
    .set({ estado: 'gratis', motivoGratis: evaluacion.motivoGratis, actualizadoEn: new Date() })
    .where(eq(organizadorCobrosTorneo.id, cobro.id));
  return { estado: 'gratis', motivoGratis: evaluacion.motivoGratis satisfies MotivoGratisTorneo };
}

/** Reevalúa los torneos de organizador donde la academia tiene inscripciones confirmadas. */
export async function reevaluarCobrosDeAcademiaEn(
  tx: EjecutorDb,
  academiaId: string,
  params: ParametrosAliados,
): Promise<void> {
  const filas = await tx
    .selectDistinct({ torneoId: torneos.id })
    .from(torneoInscripciones)
    .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
    .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
    .where(
      and(
        eq(torneoInscripciones.academiaId, academiaId),
        eq(torneoInscripciones.estado, 'confirmada'),
        isNotNull(torneos.organizadorId),
      ),
    );
  for (const f of filas) await reevaluarCobroTorneoEn(tx, f.torneoId, params);
}

/**
 * Al cancelar un torneo de organizador: anula el cobro pendiente y, si se había
 * pagado con créditos, los devuelve al organizador con un movimiento positivo.
 * Un pago manual (transferencia) no se toca: su devolución va por fuera.
 * Devuelve los créditos devueltos.
 */
export async function anularCobroTorneoEn(
  tx: EjecutorDb,
  torneoId: string,
  usuarioId: string | null,
): Promise<number> {
  const [cobro] = await tx
    .select()
    .from(organizadorCobrosTorneo)
    .where(eq(organizadorCobrosTorneo.torneoId, torneoId))
    .for('update');
  if (!cobro) return 0;

  if (cobro.estado === 'pendiente') {
    await tx
      .update(organizadorCobrosTorneo)
      .set({ estado: 'anulado', actualizadoEn: new Date() })
      .where(eq(organizadorCobrosTorneo.id, cobro.id));
    return 0;
  }
  if (cobro.estado !== 'pagado_creditos' || cobro.creditosUsados <= 0) return 0;

  const [torneo] = await tx
    .select({ nombre: torneos.nombre })
    .from(torneos)
    .where(eq(torneos.id, torneoId));
  await tx
    .update(organizadorCobrosTorneo)
    .set({ estado: 'anulado', actualizadoEn: new Date() })
    .where(eq(organizadorCobrosTorneo.id, cobro.id));
  await tx
    .update(organizadores)
    .set({ creditos: sql`${organizadores.creditos} + ${cobro.creditosUsados}` })
    .where(eq(organizadores.id, cobro.organizadorId));
  await tx.insert(organizadorCreditosMovimientos).values({
    organizadorId: cobro.organizadorId,
    delta: cobro.creditosUsados,
    motivo: 'ajuste_manual',
    torneoId,
    nota: `Devolución por cancelación del torneo ${torneo?.nombre ?? ''}`.trim(),
    creadoPor: usuarioId,
  });
  return cobro.creditosUsados;
}
