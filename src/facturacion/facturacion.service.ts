import { Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  academias,
  cuentasAcademia,
  facturas,
  facturasDetalle,
  pagosYako,
  personas,
  personasPeriodosActivos,
} from '../db/schema';
import { NinosService } from '../ninos/ninos.service';
import { hoyLocal } from '../partidos/fechas';
import { textos } from '../textos';
import {
  diasHasta,
  estadoCuenta,
  fechaVencimiento,
  periodoFacturable,
  type EstadoCuenta,
} from './cuenta';
import { leerParametros, type ParametrosFacturacion } from './cuentas.repo';
import { NotificadorService } from './notificador.service';
import {
  ninosFacturables,
  periodoAnterior,
  periodoDe,
  primerDia,
  ultimoDia,
  type NinoConRangos,
  type Periodo,
} from './periodos';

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
  /** El mes en curso se va a facturar (no es gracia ni cuenta exenta). */
  cobrable: boolean;
}

export type ResultadoPago =
  | { tipo: 'registrado'; academiaId: string; estado: EstadoCuenta }
  | { tipo: 'no_existe' }
  | { tipo: 'ya_pagada' }
  | { tipo: 'anulada' }
  | { tipo: 'monto_insuficiente'; total: number }
  | { tipo: 'referencia_repetida' };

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
    private readonly notificador: NotificadorService,
  ) {}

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
    const periodo = periodoDe(hoy);
    const [cuenta, parametros] = await Promise.all([this.cuenta(academiaId), this.parametros()]);
    const precio = cuenta?.precioPorNino ?? parametros.precioPorNino;
    const cantidad = (await this.facturables(academiaId, periodo, hoy)).length;
    const cobrable = cuenta ? periodoFacturable(periodo, cuenta) : false;

    return { periodo, cantidad, precio, total: cantidad * precio, cobrable };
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
   * Cierre de mes: factura `periodo` (normalmente el mes anterior a `hoy`)
   * a cada academia que corresponda. Primero aplica las inactivaciones
   * programadas para que los períodos activos estén cerrados.
   *
   * Devuelve las facturas creadas en esta corrida (las que ya existían no
   * se repiten).
   */
  async cerrarPeriodo(
    periodo: Periodo = periodoAnterior(periodoDe(hoyLocal())),
    hoy: string = hoyLocal(),
    academiaId?: string,
  ): Promise<number> {
    await this.ninos.aplicarCierres(hoy, academiaId);

    const parametros = await this.parametros();
    const cuentas = await this.cuentas(academiaId);
    let creadas = 0;

    for (const cuenta of cuentas) {
      if (!periodoFacturable(periodo, cuenta)) continue;

      // El mes ya terminó: se mira completo aunque el cierre corra tarde.
      const ninos = await this.facturables(cuenta.academiaId, periodo, ultimoDia(periodo));

      if (ninos.length === 0) continue;

      const precio = cuenta.precioPorNino ?? parametros.precioPorNino;
      const venceEn = fechaVencimiento(periodo, parametros);

      const factura = await this.db.db.transaction(async (tx) => {
        const [nueva] = await tx
          .insert(facturas)
          .values({
            academiaId: cuenta.academiaId,
            anio: periodo.anio,
            mes: periodo.mes,
            cantidadNinos: ninos.length,
            precioUnitario: precio,
            total: ninos.length * precio,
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
      await this.notificador.avisarAdmins(
        cuenta.academiaId,
        textos.facturacion.facturaGenerada(
          cuenta.nombre,
          periodo.anio,
          periodo.mes,
          ninos.length,
          factura.total,
          venceEn,
        ),
      );
    }

    return creadas;
  }

  /**
   * Recalcula el estado de cada cuenta según sus facturas pendientes y
   * avisa: recordatorio 3 días antes y el día del vencimiento, y al pasar a
   * solo lectura (una sola vez, por el cambio de estado).
   */
  async actualizarEstados(hoy: string = hoyLocal(), academiaId?: string): Promise<void> {
    const reglas = await this.parametros();

    for (const cuenta of await this.cuentas(academiaId)) {
      const pendientes = await this.pendientes(cuenta.academiaId);
      const nuevo = await this.guardarEstado(cuenta, pendientes, hoy, reglas);

      if (nuevo === 'solo_lectura' && cuenta.estado !== 'solo_lectura') {
        await this.notificador.avisarAdmins(
          cuenta.academiaId,
          textos.facturacion.pasoASoloLectura(cuenta.nombre),
        );
      }

      for (const factura of pendientes) {
        const dias = diasHasta(hoy, factura.venceEn);

        if (dias === 3 || dias === 0) {
          await this.notificador.avisarAdmins(
            cuenta.academiaId,
            textos.facturacion.recordatorio(cuenta.nombre, factura.total, factura.venceEn, dias),
          );
        }
      }
    }
  }

  /**
   * Pago manual (transferencia) o de pasarela. La referencia es única: el
   * mismo comprobante no se registra dos veces. Al pagar se recalcula el
   * estado en el acto: si era la deuda que la bloqueaba, sale de solo lectura.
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

    const resultado = await this.db.db.transaction(async (tx): Promise<ResultadoPago> => {
      const [factura] = await tx
        .select({
          academiaId: facturas.academiaId,
          estado: facturas.estado,
          total: facturas.total,
        })
        .from(facturas)
        .where(eq(facturas.id, entrada.facturaId))
        .for('update')
        .limit(1);

      if (!factura) return { tipo: 'no_existe' };
      if (factura.estado === 'pagada') return { tipo: 'ya_pagada' };
      if (factura.estado === 'anulada') return { tipo: 'anulada' };
      if (entrada.monto < factura.total)
        return { tipo: 'monto_insuficiente', total: factura.total };

      const [pago] = await tx
        .insert(pagosYako)
        .values({
          facturaId: entrada.facturaId,
          monto: entrada.monto,
          medio: entrada.medio ?? 'manual',
          referencia: entrada.referencia,
          registradoPor: entrada.usuarioId ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: pagosYako.id });

      if (!pago) return { tipo: 'referencia_repetida' };

      await tx
        .update(facturas)
        .set({ estado: 'pagada', pagadaEn: new Date() })
        .where(eq(facturas.id, entrada.facturaId));

      return { tipo: 'registrado', academiaId: factura.academiaId, estado: 'al_dia' };
    });

    if (resultado.tipo !== 'registrado') return resultado;

    const cuenta = await this.cuenta(resultado.academiaId);

    if (!cuenta) return resultado;

    const estado = await this.guardarEstado(
      cuenta,
      await this.pendientes(cuenta.academiaId),
      hoy,
      await this.parametros(),
    );
    const factura = await this.factura(resultado.academiaId, entrada.facturaId);

    if (factura) {
      await this.notificador.avisarAdmins(
        resultado.academiaId,
        textos.facturacion.pagoRegistrado(
          cuenta.nombre,
          factura.factura.anio,
          factura.factura.mes,
          factura.factura.total,
        ),
      );
    }

    return { ...resultado, estado };
  }

  private async guardarEstado(
    cuenta: Cuenta,
    pendientes: readonly { venceEn: string }[],
    hoy: string,
    reglas: ParametrosFacturacion,
  ): Promise<EstadoCuenta> {
    const nuevo = estadoCuenta({
      exenta: cuenta.estado === 'exenta',
      graciaHasta: cuenta.graciaHasta,
      pendientes,
      hoy,
      reglas,
    });

    if (nuevo !== cuenta.estado) {
      await this.db.db
        .update(cuentasAcademia)
        .set({ estado: nuevo, actualizadoEn: new Date() })
        .where(eq(cuentasAcademia.academiaId, cuenta.academiaId));
      this.logger.log(`Cuenta ${cuenta.academiaId}: ${cuenta.estado} → ${nuevo}`);
    }

    return nuevo;
  }

  private async pendientes(academiaId: string) {
    return this.db.db
      .select({ venceEn: facturas.venceEn, total: facturas.total })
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
      .innerJoin(academias, eq(academias.id, cuentasAcademia.academiaId))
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
