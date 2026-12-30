import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import { soloAcademias } from '../academias/tipo';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  cuentasAcademia,
  cuentasCobro,
  facturas,
  facturasDetalle,
  pagosYako,
  personas,
  personasPeriodosActivos,
} from '../db/schema';
import { claveSoloLectura } from '../identidad/membresias.service';
import { NinosService } from '../ninos/ninos.service';
import { hoyLocal } from '../partidos/fechas';
import {
  diasHasta,
  estadoCuenta,
  fechaVencimiento,
  periodoFacturable,
  type EstadoCuenta,
} from './cuenta';
import { leerParametros, type ParametrosFacturacion } from './cuentas.repo';
import {
  ninosFacturables,
  periodoAnterior,
  periodoDe,
  primerDia,
  ultimoDia,
  type NinoConRangos,
  type Periodo,
} from './periodos';
import { calcularFacturaAcademia, type DesgloseTramo } from './tarifas';

export interface FacturaResumen {
  id: string;
  anio: number;
  mes: number;
  cantidadNinos: number;
  precioUnitario: number;
  total: number;
  venceEn: string;
  estado: 'pendiente' | 'pagada' | 'anulada';
}

export interface Estimado {
  periodo: Periodo;
  cantidad: number;
  precio: number;
  total: number;
  /** Modalidad aplicada al cálculo del período. */
  modalidad: 'especial' | 'reparto' | 'tramos';
  /** Desglose por tramos progresivos (cuando aplica). */
  tramos: readonly DesgloseTramo[];
  /** Cantidad de niños facturados mediante reparto sobre lo cobrado a familias. */
  ninosEnReparto: number;
  /** Total correspondiente a los niños facturados por reparto. */
  totalReparto: number;
  /** El mes en curso se va a facturar (no es gracia ni cuenta exenta). */
  cobrable: boolean;
}

export type ResultadoPago =
  | { tipo: 'registrado'; academiaId: string; estado: EstadoCuenta }
  | { tipo: 'no_existe' }
  | { tipo: 'ya_pagada' }
  | { tipo: 'anulada' }
  | { tipo: 'monto_insuficiente'; total: number }
  | { tipo: 'referencia_repetida' }
  | { tipo: 'datos_invalidos' };

interface FacturaPagada {
  anio: number;
  mes: number;
  total: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Cuenta {
  academiaId: string;
  nombre: string;
  estado: EstadoCuenta;
  graciaHasta: string | null;
  precioPorNino: number | null;
}

/**
 * Facturación de Yako a cada academia: mes vencido, por niño activo al
 * menos un día del mes. Las reglas viven en `periodos.ts` y `cuenta.ts`;
 * acá solo se leen y escriben las filas.
 *
 * Todo es idempotente para que la tarea diaria se pueda correr de nuevo sin
 * duplicar facturas ni romper estados.
 */
@Injectable()
export class FacturacionService {
  private readonly logger = new Logger(FacturacionService.name);

  constructor(
    private readonly db: DbService,
    private readonly ninos: NinosService,
    @Optional() private readonly cache?: CacheRapidaService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  /**
   * Lee los valores `valor_yako > 0` realmente emitidos en mensualidades no anuladas
   * del período (un monto por niño activo). Así el reparto se liquida sobre lo que
   * efectivamente se cobró a las familias y no según cambios de última hora.
   */
  private async cobrosYakoPeriodoDe(
    academiaIds: readonly string[],
    periodo: Periodo,
  ): Promise<Map<string, number[]>> {
    if (academiaIds.length === 0) return new Map();
    const filas = await this.db.db
      .select({
        academiaId: cuentasCobro.academiaId,
        personaId: cuentasCobro.personaId,
        valorYako: cuentasCobro.valorYako,
      })
      .from(cuentasCobro)
      .where(
        and(
          inArray(cuentasCobro.academiaId, [...academiaIds]),
          eq(cuentasCobro.concepto, 'mensualidad'),
          eq(cuentasCobro.anio, periodo.anio),
          eq(cuentasCobro.mes, periodo.mes),
          ne(cuentasCobro.estado, 'anulada'),
          gt(cuentasCobro.valorYako, 0),
        ),
      );

    // Un valor por niño en caso de existir más de una fila histórica no anulada.
    const porAcademia = new Map<string, Map<string, number>>();
    for (const f of filas) {
      let ninos = porAcademia.get(f.academiaId);
      if (!ninos) {
        ninos = new Map<string, number>();
        porAcademia.set(f.academiaId, ninos);
      }
      ninos.set(f.personaId, f.valorYako);
    }

    const resultado = new Map<string, number[]>();
    for (const [academiaId, ninos] of porAcademia.entries()) {
      resultado.set(academiaId, [...ninos.values()]);
    }
    return resultado;
  }

  parametros(): Promise<ParametrosFacturacion> {
    return leerParametros(this.db.db);
  }

  /** Estado actual guardado. Sin fila de cuenta se trata como exenta: nunca se bloquea por error. */
  async estadoDe(
    academiaId: string,
  ): Promise<{ estado: EstadoCuenta; graciaHasta: string | null }> {
    const [cuenta] = await this.db.db
      .select({ estado: cuentasAcademia.estado, graciaHasta: cuentasAcademia.graciaHasta })
      .from(cuentasAcademia)
      .where(eq(cuentasAcademia.academiaId, academiaId))
      .limit(1);

    return cuenta ?? { estado: 'exenta', graciaHasta: null };
  }

  /** Academias (de las dadas) que hoy están en solo lectura. */
  async academiasEnSoloLectura(academiaIds: readonly string[]): Promise<Set<string>> {
    if (academiaIds.length === 0) return new Set();

    const filas = await this.db.db
      .select({ academiaId: cuentasAcademia.academiaId })
      .from(cuentasAcademia)
      .where(
        and(
          inArray(cuentasAcademia.academiaId, [...academiaIds]),
          eq(cuentasAcademia.estado, 'solo_lectura'),
        ),
      );

    return new Set(filas.map((f) => f.academiaId));
  }

  /** Lo que lleva el mes en curso, para que el admin sepa qué le va a llegar. */
  async estimado(academiaId: string, hoy: string = hoyLocal()): Promise<Estimado> {
    // Si el cron del día todavía no corrió, las inactivaciones del mes
    // pasado siguen abiertas y contarían en este mes.
    await this.ninos.aplicarCierres(hoy, academiaId);

    const periodo = periodoDe(hoy);
    const [cuenta, parametros, cobrosMapa] = await Promise.all([
      this.cuenta(academiaId),
      this.parametros(),
      this.cobrosYakoPeriodoDe([academiaId], periodo),
    ]);
    const cantidad = (await this.facturables(academiaId, periodo, hoy)).length;
    const cobrable = cuenta ? periodoFacturable(periodo, cuenta) : false;
    const calculo = calcularFacturaAcademia({
      cantidadNinos: cantidad,
      precioBase: parametros.precioPorNino,
      precioEspecial: cuenta?.precioPorNino ?? null,
      cobrosFamiliaPeriodo: cobrosMapa.get(academiaId) ?? [],
      porcentajeYako: parametros.porcentajeReparto,
    });

    return {
      periodo,
      cantidad,
      precio: calculo.precioUnitario,
      total: calculo.total,
      modalidad: calculo.modalidad,
      tramos: calculo.tramos,
      ninosEnReparto: calculo.ninosEnReparto,
      totalReparto: calculo.totalReparto,
      cobrable,
    };
  }

  async facturasDe(academiaId: string, limite = 6): Promise<FacturaResumen[]> {
    return this.db.db
      .select(columnasFactura)
      .from(facturas)
      .where(eq(facturas.academiaId, academiaId))
      .orderBy(desc(facturas.anio), desc(facturas.mes))
      .limit(limite);
  }

  async factura(
    academiaId: string,
    facturaId: string,
  ): Promise<{
    factura: FacturaResumen;
    detalle: { nombre: string; diasActivos: number }[];
  } | null> {
    const [factura] = await this.db.db
      .select(columnasFactura)
      .from(facturas)
      .where(and(eq(facturas.id, facturaId), eq(facturas.academiaId, academiaId)))
      .limit(1);

    if (!factura) return null;

    const detalle = await this.db.db
      .select({ nombre: facturasDetalle.nombre, diasActivos: facturasDetalle.diasActivos })
      .from(facturasDetalle)
      .where(eq(facturasDetalle.facturaId, facturaId))
      .orderBy(asc(facturasDetalle.nombre));

    return { factura, detalle };
  }

  /**
   * Cierre de mes: factura `periodo` (por defecto, el mes anterior a `hoy`)
   * a cada academia que corresponda. Primero aplica las inactivaciones
   * programadas para que los períodos activos estén cerrados.
   *
   * Devuelve las facturas creadas en esta corrida (las que ya existían no
   * se repiten). Un mes que todavía no terminó no se factura.
   */
  async cerrarPeriodo(
    periodo?: Periodo,
    hoy: string = hoyLocal(),
    academiaId?: string,
  ): Promise<number> {
    const objetivo = periodo ?? periodoAnterior(periodoDe(hoy));

    if (ultimoDia(objetivo) >= hoy) return 0;

    await this.ninos.aplicarCierres(hoy, academiaId);

    const parametros = await this.parametros();
    const cuentas = (await this.cuentas(academiaId)).filter((c) => periodoFacturable(objetivo, c));

    if (cuentas.length === 0) return 0;

    // El cron corre todos los días: las ya facturadas se descartan con una
    // sola consulta, sin recalcular sus niños.
    const yaFacturadas = new Set(
      (
        await this.db.db
          .select({ academiaId: facturas.academiaId })
          .from(facturas)
          .where(
            and(
              eq(facturas.anio, objetivo.anio),
              eq(facturas.mes, objetivo.mes),
              inArray(
                facturas.academiaId,
                cuentas.map((c) => c.academiaId),
              ),
            ),
          )
      ).map((f) => f.academiaId),
    );
    const cobrosMapa = await this.cobrosYakoPeriodoDe(
      cuentas.map((c) => c.academiaId),
      objetivo,
    );
    let creadas = 0;

    for (const cuenta of cuentas) {
      if (yaFacturadas.has(cuenta.academiaId)) continue;

      try {
        // El mes ya terminó: se mira completo aunque el cierre corra tarde.
        const ninos = await this.facturables(cuenta.academiaId, objetivo, ultimoDia(objetivo));

        if (ninos.length === 0) continue;

        const calculo = calcularFacturaAcademia({
          cantidadNinos: ninos.length,
          precioBase: parametros.precioPorNino,
          precioEspecial: cuenta.precioPorNino,
          cobrosFamiliaPeriodo: cobrosMapa.get(cuenta.academiaId) ?? [],
          porcentajeYako: parametros.porcentajeReparto,
        });
        const venceEn = fechaVencimiento(objetivo, parametros);

        const factura = await this.db.db.transaction(async (tx) => {
          const [nueva] = await tx
            .insert(facturas)
            .values({
              academiaId: cuenta.academiaId,
              anio: objetivo.anio,
              mes: objetivo.mes,
              cantidadNinos: ninos.length,
              precioUnitario: calculo.precioUnitario,
              total: calculo.total,
              venceEn,
            })
            .onConflictDoNothing()
            .returning({ id: facturas.id, total: facturas.total });

          if (!nueva) return null;

          await tx.insert(facturasDetalle).values(
            ninos.map((n) => ({
              facturaId: nueva.id,
              personaId: n.personaId,
              nombre: n.nombre,
              diasActivos: n.diasActivos,
            })),
          );

          return nueva;
        });

        if (!factura) continue;

        creadas++;
        await this.eventosDominio?.emitirNovedadStaff({ academiaId: cuenta.academiaId });
      } catch (error) {
        this.logger.error(
          `Error cerrando factura de academia ${cuenta.academiaId} (${objetivo.anio}-${objetivo.mes}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return creadas;
  }

  /**
   * Recalcula el estado de cada cuenta según sus facturas pendientes y
   * avisa: recordatorio 3 días antes y el día del vencimiento (una vez por
   * día, aunque la tarea se reintente), y al pasar a solo lectura (una sola
   * vez, por el cambio de estado). Los avisos salen después de confirmar.
   */
  async actualizarEstados(hoy: string = hoyLocal(), academiaId?: string): Promise<void> {
    const reglas = await this.parametros();

    for (const { academiaId: id } of await this.cuentas(academiaId)) {
      const { hayAviso, cambioEstado } = await this.db.db.transaction(async (tx) => {
        const recalculo = await this.recalcularEn(tx, id, hoy, reglas);

        if (!recalculo) return { hayAviso: false, cambioEstado: false };

        const { antes, nuevo } = recalculo;
        let hayAviso = nuevo === 'solo_lectura' && antes !== 'solo_lectura';

        for (const factura of recalculo.pendientes) {
          const dias = diasHasta(hoy, factura.venceEn);

          if ((dias !== 3 && dias !== 0) || factura.ultimoRecordatorioEn === hoy) continue;

          await tx
            .update(facturas)
            .set({ ultimoRecordatorioEn: hoy })
            .where(eq(facturas.id, factura.id));
          hayAviso = true;
        }

        return { hayAviso, cambioEstado: nuevo !== antes };
      });

      if (cambioEstado) {
        await this.cache?.invalidar(claveSoloLectura(id));
      }

      if (hayAviso) await this.eventosDominio?.emitirNovedadStaff({ academiaId: id });
    }
  }

  /**
   * Pago manual (transferencia) o de pasarela. La referencia es única: el
   * mismo comprobante no se registra dos veces. El pago y el nuevo estado de
   * la cuenta se guardan en la misma transacción, con la cuenta bloqueada:
   * si era la deuda que la bloqueaba, sale de solo lectura en el acto y el
   * cron no la puede devolver a solo lectura con datos viejos.
   */
  async registrarPago(entrada: {
    facturaId: string;
    monto: number;
    referencia: string;
    medio?: 'manual' | 'wompi';
    usuarioId?: string;
    hoy?: string;
  }): Promise<ResultadoPago> {
    const hoy = entrada.hoy ?? hoyLocal();
    const referencia = entrada.referencia.trim();

    if (!referencia || !Number.isInteger(entrada.monto) || entrada.monto <= 0) {
      return { tipo: 'datos_invalidos' };
    }

    if (!UUID.test(entrada.facturaId)) return { tipo: 'no_existe' };

    const reglas = await this.parametros();

    const resultado = await this.db.db.transaction(
      async (tx): Promise<ResultadoPago & { nombre?: string; factura?: FacturaPagada }> => {
        const [factura] = await tx
          .select({
            academiaId: facturas.academiaId,
            estado: facturas.estado,
            total: facturas.total,
            anio: facturas.anio,
            mes: facturas.mes,
          })
          .from(facturas)
          .where(eq(facturas.id, entrada.facturaId))
          .for('update')
          .limit(1);

        if (!factura) return { tipo: 'no_existe' };
        if (factura.estado === 'pagada') return { tipo: 'ya_pagada' };
        if (factura.estado === 'anulada') return { tipo: 'anulada' };
        if (entrada.monto < factura.total) {
          return { tipo: 'monto_insuficiente', total: factura.total };
        }

        const [pago] = await tx
          .insert(pagosYako)
          .values({
            facturaId: entrada.facturaId,
            monto: entrada.monto,
            medio: entrada.medio ?? 'manual',
            referencia,
            registradoPor: entrada.usuarioId ?? null,
          })
          .onConflictDoNothing()
          .returning({ id: pagosYako.id });

        if (!pago) return { tipo: 'referencia_repetida' };

        await tx
          .update(facturas)
          .set({ estado: 'pagada', pagadaEn: new Date() })
          .where(eq(facturas.id, entrada.facturaId));

        const recalculo = await this.recalcularEn(tx, factura.academiaId, hoy, reglas);

        return {
          tipo: 'registrado',
          academiaId: factura.academiaId,
          estado: recalculo?.nuevo ?? 'exenta',
        };
      },
    );

    if (resultado.tipo !== 'registrado') return resultado;

    await this.cache?.invalidar(claveSoloLectura(resultado.academiaId));

    await this.eventosDominio?.emitirNovedadStaff({ academiaId: resultado.academiaId });

    return resultado;
  }

  /**
   * Relee la cuenta con `FOR UPDATE`, sus facturas pendientes y guarda el
   * estado que corresponde, todo dentro de `tx`. Dos recálculos de la misma
   * academia (el pago y el cron) quedan en fila en vez de pisarse.
   */
  private async recalcularEn(
    tx: EjecutorDb,
    academiaId: string,
    hoy: string,
    reglas: ParametrosFacturacion,
  ) {
    const [cuenta] = await tx
      .select({
        estado: cuentasAcademia.estado,
        graciaHasta: cuentasAcademia.graciaHasta,
      })
      .from(cuentasAcademia)
      .where(eq(cuentasAcademia.academiaId, academiaId))
      .for('update')
      .limit(1);

    if (!cuenta) return null;

    const [academia] = await tx
      .select({ nombre: academias.nombre })
      .from(academias)
      .where(eq(academias.id, academiaId))
      .limit(1);
    const pendientes = await this.pendientes(tx, academiaId);
    const nuevo = estadoCuenta({
      exenta: cuenta.estado === 'exenta',
      invitada: cuenta.estado === 'invitada',
      graciaHasta: cuenta.graciaHasta,
      pendientes,
      hoy,
      reglas,
    });

    if (nuevo !== cuenta.estado) {
      await tx
        .update(cuentasAcademia)
        .set({ estado: nuevo, actualizadoEn: new Date() })
        .where(eq(cuentasAcademia.academiaId, academiaId));
      this.logger.log(`Cuenta ${academiaId}: ${cuenta.estado} → ${nuevo}`);
    }

    return { antes: cuenta.estado, nuevo, nombre: academia?.nombre ?? '', pendientes };
  }

  private async pendientes(ejecutor: EjecutorDb, academiaId: string) {
    return ejecutor
      .select({
        id: facturas.id,
        venceEn: facturas.venceEn,
        total: facturas.total,
        ultimoRecordatorioEn: facturas.ultimoRecordatorioEn,
      })
      .from(facturas)
      .where(and(eq(facturas.academiaId, academiaId), eq(facturas.estado, 'pendiente')))
      .orderBy(asc(facturas.venceEn));
  }

  private async cuenta(academiaId: string): Promise<Cuenta | null> {
    const [fila] = await this.consultaCuentas().where(eq(cuentasAcademia.academiaId, academiaId));
    return fila ?? null;
  }

  /** Todas las cuentas, o solo la de una academia (para correr el cierre de una sola). */
  private async cuentas(academiaId?: string): Promise<Cuenta[]> {
    return academiaId
      ? this.consultaCuentas().where(eq(cuentasAcademia.academiaId, academiaId))
      : this.consultaCuentas();
  }

  private consultaCuentas() {
    return this.db.db
      .select({
        academiaId: cuentasAcademia.academiaId,
        nombre: academias.nombre,
        estado: cuentasAcademia.estado,
        graciaHasta: cuentasAcademia.graciaHasta,
        precioPorNino: cuentasAcademia.precioPorNino,
      })
      .from(cuentasAcademia)
      .innerJoin(academias, and(eq(academias.id, cuentasAcademia.academiaId), soloAcademias()))
      .$dynamic();
  }

  /** Niños de la academia activos ≥1 día del período, con su nombre actual. */
  private async facturables(academiaId: string, periodo: Periodo, hoy: string) {
    const filas = await this.db.db
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        desde: personasPeriodosActivos.desde,
        hasta: personasPeriodosActivos.hasta,
      })
      .from(personasPeriodosActivos)
      .innerJoin(personas, eq(personas.id, personasPeriodosActivos.personaId))
      .where(
        and(
          eq(personas.academiaId, academiaId),
          lte(personasPeriodosActivos.desde, ultimoDia(periodo)),
          or(
            isNull(personasPeriodosActivos.hasta),
            gte(personasPeriodosActivos.hasta, primerDia(periodo)),
          ),
        ),
      );

    const nombres = new Map(filas.map((f) => [f.personaId, f.nombre]));
    const porPersona = new Map<string, NinoConRangos>();

    for (const f of filas) {
      const nino = porPersona.get(f.personaId) ?? { personaId: f.personaId, rangos: [] };
      porPersona.set(f.personaId, {
        ...nino,
        rangos: [...nino.rangos, { desde: f.desde, hasta: f.hasta }],
      });
    }

    return ninosFacturables([...porPersona.values()], periodo, hoy).map((n) => ({
      ...n,
      nombre: nombres.get(n.personaId) ?? '',
    }));
  }
}

const columnasFactura = {
  id: facturas.id,
  anio: facturas.anio,
  mes: facturas.mes,
  cantidadNinos: facturas.cantidadNinos,
  precioUnitario: facturas.precioUnitario,
  total: facturas.total,
  venceEn: facturas.venceEn,
  estado: facturas.estado,
};
