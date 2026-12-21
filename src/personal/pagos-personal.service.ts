import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  academiaPersonal,
  academiaPersonalEquipos,
  academias,
  cuentasCobro,
  entrenamientos,
  equipos,
  pagosCobro,
  partidos,
  personalEsquemasPago,
  personalLiquidacionAjustes,
  personalLiquidaciones,
  personalPagos,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { hoyLocal } from '../partidos/fechas';
import type { DocumentoPdf } from '../pdf/documento';
import { pesos } from '../textos/facturacion';
import {
  calcularEstadoTrasPagos,
  calcularTotalesLiquidacion,
  formatoComprobanteEgreso,
  rangoPeriodoPago,
  validarEsquemaPago,
  type EstadoLiquidacionPersonal,
  type MedioPagoPersonal,
  type ModalidadPagoPersonal,
  type PeriodicidadPagoPersonal,
  type PeriodoLiquidacion,
  type TipoAjusteLiquidacion,
} from './calculo-pagos';
import { documentoComprobantePagoPersonal } from './documento-pago-personal';

export interface EsquemaPagoVista {
  personalId: string;
  modalidad: ModalidadPagoPersonal;
  periodicidad: PeriodicidadPagoPersonal;
  valorFijo: number;
  valorEntrenamiento: number;
  valorPartido: number;
  datosBancarios: string | null;
  activo: boolean;
  actualizadoEn: string;
}

export interface AjusteLiquidacionVista {
  id: string;
  tipo: TipoAjusteLiquidacion;
  concepto: string;
  valor: number;
  creadoEn: string;
}

export interface PagoPersonalVista {
  id: string;
  liquidacionId: string;
  numero: number;
  codigo: string;
  monto: number;
  fecha: string;
  medio: MedioPagoPersonal;
  referencia: string | null;
  nota: string | null;
  anulado: boolean;
  motivoAnulacion: string | null;
  creadoEn: string;
}

export interface LiquidacionPersonalResumen {
  id: string;
  personalId: string | null;
  personalNombre: string;
  personalCargo: string | null;
  anio: number;
  mes: number;
  periodo: PeriodoLiquidacion;
  etiquetaPeriodo: string;
  fechaInicio: string;
  fechaFin: string;
  modalidad: ModalidadPagoPersonal;
  valorFijo: number;
  valorEntrenamiento: number;
  valorPartido: number;
  entrenamientosCalculados: number;
  entrenamientosLiquidados: number;
  partidosCalculados: number;
  partidosLiquidados: number;
  subtotalFijo: number;
  subtotalActividad: number;
  totalBonos: number;
  totalDescuentos: number;
  totalNeto: number;
  pagado: number;
  saldo: number;
  estado: EstadoLiquidacionPersonal;
  observaciones: string | null;
  aprobadaEn: string | null;
  pagadaEn: string | null;
  creadoEn: string;
}

export interface ActividadDetectadaItem {
  id: string;
  fecha: string;
  equipoNombre: string;
  detalle: string;
}

export interface DetalleLiquidacionPersonal extends LiquidacionPersonalResumen {
  datosBancarios: string | null;
  ajustes: AjusteLiquidacionVista[];
  pagos: PagoPersonalVista[];
  actividadDetectada: {
    entrenamientos: ActividadDetectadaItem[];
    partidos: ActividadDetectadaItem[];
  };
}

export interface MiembroConPagoPeriodo {
  personalId: string;
  nombre: string;
  cargo: string | null;
  estadoPersonal: 'pendiente' | 'activo' | 'suspendido';
  tieneUsuario: boolean;
  equipos: { equipoId: string; equipoNombre: string }[];
  esquema: EsquemaPagoVista | null;
  liquidacion: LiquidacionPersonalResumen | null;
}

export interface ResumenPagosPersonal {
  periodo: {
    anio: number;
    mes: number;
    periodo: PeriodoLiquidacion;
    fechaInicio: string;
    fechaFin: string;
    etiqueta: string;
  };
  kpis: {
    totalNomina: number;
    totalPagado: number;
    totalPendiente: number;
    borradores: number;
    aprobadas: number;
    parciales: number;
    pagadas: number;
    ingresosFamiliasMes: number;
    pagosPersonalMes: number;
    balanceMes: number;
  };
  miembros: MiembroConPagoPeriodo[];
  /** Liquidaciones del periodo cuyo miembro ya fue eliminado de `academia_personal`. */
  liquidacionesHistoricas: LiquidacionPersonalResumen[];
}

export interface MisPagosPersonal {
  personal: {
    id: string;
    nombre: string;
    cargo: string | null;
  } | null;
  esquema: EsquemaPagoVista | null;
  resumenAnio: {
    anio: number;
    totalRecibido: number;
    pendientePorCobrar: number;
    liquidacionesPagadas: number;
  };
  liquidaciones: (LiquidacionPersonalResumen & {
    ajustes: AjusteLiquidacionVista[];
    pagos: PagoPersonalVista[];
  })[];
}

const MEDIO_NOTIFICACION: Record<MedioPagoPersonal, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  nequi: 'Nequi',
  daviplata: 'Daviplata',
  otro: 'Otro',
};

function limpiarTextoOpcional(valor: string | null | undefined, max: number): string | null {
  if (!valor) return null;
  const limpio = valor.trim();
  return limpio.length > 0 ? limpio.slice(0, max) : null;
}

function esFechaIsoValida(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [anio, mes, dia] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  return d.getUTCFullYear() === anio && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

@Injectable()
export class PagosPersonalService {
  private readonly logger = new Logger(PagosPersonalService.name);

  constructor(
    private readonly db: DbService,
    @Optional() private readonly notificador?: NotificadorService,
  ) {}

  async guardarEsquema(
    academiaId: string,
    personalId: string,
    entrada: {
      modalidad: ModalidadPagoPersonal;
      periodicidad: PeriodicidadPagoPersonal;
      valorFijo: number;
      valorEntrenamiento: number;
      valorPartido: number;
      datosBancarios?: string | null;
      activo: boolean;
    },
    actorId: string,
  ): Promise<EsquemaPagoVista> {
    const [miembro] = await this.db.db
      .select({ id: academiaPersonal.id })
      .from(academiaPersonal)
      .where(and(eq(academiaPersonal.id, personalId), eq(academiaPersonal.academiaId, academiaId)))
      .limit(1);

    if (!miembro) throw new NotFoundException('Miembro del personal no encontrado');

    const validacion = validarEsquemaPago(entrada);
    if (!validacion.ok) throw new BadRequestException(validacion.motivo);

    const ahora = new Date();
    const datosBancarios = limpiarTextoOpcional(entrada.datosBancarios, 200);

    const [fila] = await this.db.db
      .insert(personalEsquemasPago)
      .values({
        personalId,
        academiaId,
        modalidad: entrada.modalidad,
        periodicidad: entrada.periodicidad,
        valorFijo: entrada.valorFijo,
        valorEntrenamiento: entrada.valorEntrenamiento,
        valorPartido: entrada.valorPartido,
        datosBancarios,
        activo: entrada.activo,
        actualizadoPor: actorId,
        actualizadoEn: ahora,
      })
      .onConflictDoUpdate({
        target: personalEsquemasPago.personalId,
        set: {
          modalidad: entrada.modalidad,
          periodicidad: entrada.periodicidad,
          valorFijo: entrada.valorFijo,
          valorEntrenamiento: entrada.valorEntrenamiento,
          valorPartido: entrada.valorPartido,
          datosBancarios,
          activo: entrada.activo,
          actualizadoPor: actorId,
          actualizadoEn: ahora,
        },
      })
      .returning();

    return this.mapearEsquema(fila);
  }

  async resumenPeriodo(
    academiaId: string,
    anio: number,
    mes: number,
    periodo: PeriodoLiquidacion,
  ): Promise<ResumenPagosPersonal> {
    const rango = rangoPeriodoPago(anio, mes, periodo);
    const rangoMesCompleto = rangoPeriodoPago(anio, mes, 0);

    const [miembrosBase, esquemasRows, liqRows, ingresosRows, egresosMesRows] = await Promise.all([
      this.db.db
        .select({
          id: academiaPersonal.id,
          nombre: academiaPersonal.nombre,
          cargo: academiaPersonal.cargo,
          estado: academiaPersonal.estado,
          usuarioId: academiaPersonal.usuarioId,
        })
        .from(academiaPersonal)
        .where(eq(academiaPersonal.academiaId, academiaId))
        .orderBy(asc(academiaPersonal.nombre)),
      this.db.db
        .select()
        .from(personalEsquemasPago)
        .where(eq(personalEsquemasPago.academiaId, academiaId)),
      this.db.db
        .select()
        .from(personalLiquidaciones)
        .where(
          and(
            eq(personalLiquidaciones.academiaId, academiaId),
            eq(personalLiquidaciones.anio, anio),
            eq(personalLiquidaciones.mes, mes),
            eq(personalLiquidaciones.periodo, periodo),
            ne(personalLiquidaciones.estado, 'anulada'),
          ),
        )
        .orderBy(asc(personalLiquidaciones.personalNombre)),
      this.db.db
        .select({
          total: sql<number>`coalesce(sum(${pagosCobro.monto}), 0)::int`,
        })
        .from(pagosCobro)
        .innerJoin(cuentasCobro, eq(cuentasCobro.id, pagosCobro.cuentaId))
        .where(
          and(
            eq(cuentasCobro.academiaId, academiaId),
            gte(pagosCobro.fecha, rangoMesCompleto.fechaInicio),
            lte(pagosCobro.fecha, rangoMesCompleto.fechaFin),
          ),
        ),
      this.db.db
        .select({
          total: sql<number>`coalesce(sum(${personalPagos.monto}), 0)::int`,
        })
        .from(personalPagos)
        .where(
          and(
            eq(personalPagos.academiaId, academiaId),
            eq(personalPagos.anulado, false),
            gte(personalPagos.fecha, rangoMesCompleto.fechaInicio),
            lte(personalPagos.fecha, rangoMesCompleto.fechaFin),
          ),
        ),
    ]);

    const personalIds = miembrosBase.map((m) => m.id);
    const equiposAsignados =
      personalIds.length > 0
        ? await this.db.db
            .select({
              personalId: academiaPersonalEquipos.personalId,
              equipoId: equipos.id,
              equipoNombre: equipos.nombre,
            })
            .from(academiaPersonalEquipos)
            .innerJoin(equipos, eq(equipos.id, academiaPersonalEquipos.equipoId))
            .where(inArray(academiaPersonalEquipos.personalId, personalIds))
            .orderBy(asc(equipos.nombre))
        : [];

    const equiposPorPersonal = new Map<string, { equipoId: string; equipoNombre: string }[]>();
    for (const eqRow of equiposAsignados) {
      const lista = equiposPorPersonal.get(eqRow.personalId) ?? [];
      lista.push({ equipoId: eqRow.equipoId, equipoNombre: eqRow.equipoNombre });
      equiposPorPersonal.set(eqRow.personalId, lista);
    }

    const esquemaPorPersonal = new Map(
      esquemasRows.map((e) => [e.personalId, this.mapearEsquema(e)]),
    );
    const liqPorPersonal = new Map<string, LiquidacionPersonalResumen>();
    const liquidacionesHistoricas: LiquidacionPersonalResumen[] = [];

    for (const liq of liqRows) {
      const vista = this.mapearLiquidacionResumen(liq);
      if (liq.personalId) {
        liqPorPersonal.set(liq.personalId, vista);
      } else {
        liquidacionesHistoricas.push(vista);
      }
    }

    const miembros: MiembroConPagoPeriodo[] = miembrosBase.map((m) => ({
      personalId: m.id,
      nombre: m.nombre,
      cargo: m.cargo,
      estadoPersonal: m.estado,
      tieneUsuario: Boolean(m.usuarioId),
      equipos: equiposPorPersonal.get(m.id) ?? [],
      esquema: esquemaPorPersonal.get(m.id) ?? null,
      liquidacion: liqPorPersonal.get(m.id) ?? null,
    }));

    let totalNomina = 0;
    let totalPagado = 0;
    let borradores = 0;
    let aprobadas = 0;
    let parciales = 0;
    let pagadas = 0;

    for (const liq of liqRows) {
      totalNomina += liq.totalNeto;
      totalPagado += liq.pagado;
      if (liq.estado === 'borrador') borradores += 1;
      else if (liq.estado === 'aprobada') aprobadas += 1;
      else if (liq.estado === 'parcial') parciales += 1;
      else if (liq.estado === 'pagada') pagadas += 1;
    }

    const ingresosFamiliasMes = Number(ingresosRows[0]?.total ?? 0);
    const pagosPersonalMes = Number(egresosMesRows[0]?.total ?? 0);

    return {
      periodo: rango,
      kpis: {
        totalNomina,
        totalPagado,
        totalPendiente: Math.max(0, totalNomina - totalPagado),
        borradores,
        aprobadas,
        parciales,
        pagadas,
        ingresosFamiliasMes,
        pagosPersonalMes,
        balanceMes: ingresosFamiliasMes - pagosPersonalMes,
      },
      miembros,
      liquidacionesHistoricas,
    };
  }

  async generarPreliquidaciones(
    academiaId: string,
    entrada: {
      anio: number;
      mes: number;
      periodo: PeriodoLiquidacion;
      personalId?: string;
    },
    actorId: string,
  ): Promise<{ creadas: LiquidacionPersonalResumen[]; omitidas: number }> {
    const rango = rangoPeriodoPago(entrada.anio, entrada.mes, entrada.periodo);

    const condiciones = [
      eq(academiaPersonal.academiaId, academiaId),
      ne(academiaPersonal.estado, 'suspendido'),
      eq(personalEsquemasPago.activo, true),
    ];
    if (entrada.personalId) {
      condiciones.push(eq(academiaPersonal.id, entrada.personalId));
    }

    const candidatos = await this.db.db
      .select({
        personalId: academiaPersonal.id,
        nombre: academiaPersonal.nombre,
        cargo: academiaPersonal.cargo,
        usuarioId: academiaPersonal.usuarioId,
        todosLosEquipos: academiaPersonal.todosLosEquipos,
        modalidad: personalEsquemasPago.modalidad,
        periodicidad: personalEsquemasPago.periodicidad,
        valorFijo: personalEsquemasPago.valorFijo,
        valorEntrenamiento: personalEsquemasPago.valorEntrenamiento,
        valorPartido: personalEsquemasPago.valorPartido,
      })
      .from(academiaPersonal)
      .innerJoin(personalEsquemasPago, eq(personalEsquemasPago.personalId, academiaPersonal.id))
      .where(and(...condiciones))
      .orderBy(asc(academiaPersonal.nombre));

    if (entrada.personalId && candidatos.length === 0) {
      throw new BadRequestException(
        'Configura primero un acuerdo de pago activo para este miembro del personal',
      );
    }

    const existentes = await this.db.db
      .select({ personalId: personalLiquidaciones.personalId })
      .from(personalLiquidaciones)
      .where(
        and(
          eq(personalLiquidaciones.academiaId, academiaId),
          eq(personalLiquidaciones.anio, entrada.anio),
          eq(personalLiquidaciones.mes, entrada.mes),
          eq(personalLiquidaciones.periodo, entrada.periodo),
          ne(personalLiquidaciones.estado, 'anulada'),
        ),
      );
    const yaLiquidados = new Set(
      existentes.map((e) => e.personalId).filter((id): id is string => Boolean(id)),
    );

    const creadas: LiquidacionPersonalResumen[] = [];
    let omitidas = 0;

    for (const c of candidatos) {
      if (yaLiquidados.has(c.personalId)) {
        omitidas += 1;
        continue;
      }

      // En lote respetamos la periodicidad del acuerdo salvo que el director elija a una persona puntual.
      if (!entrada.personalId) {
        if (entrada.periodo === 0 && c.periodicidad === 'quincenal') {
          omitidas += 1;
          continue;
        }
        if (entrada.periodo !== 0 && c.periodicidad === 'mensual') {
          omitidas += 1;
          continue;
        }
      }

      const actividad = await this.detectarActividadEnPeriodo(
        academiaId,
        c.personalId,
        c.usuarioId,
        c.todosLosEquipos,
        rango.fechaInicio,
        rango.fechaFin,
      );

      const entrenamientosCount = actividad.entrenamientos.length;
      const partidosCount = actividad.partidos.length;

      const totales = calcularTotalesLiquidacion({
        modalidad: c.modalidad,
        valorFijo: c.valorFijo,
        valorEntrenamiento: c.valorEntrenamiento,
        valorPartido: c.valorPartido,
        entrenamientos: entrenamientosCount,
        partidos: partidosCount,
        ajustes: [],
      });

      const [fila] = await this.db.db
        .insert(personalLiquidaciones)
        .values({
          academiaId,
          personalId: c.personalId,
          personalNombre: c.nombre,
          personalCargo: c.cargo,
          anio: entrada.anio,
          mes: entrada.mes,
          periodo: entrada.periodo,
          fechaInicio: rango.fechaInicio,
          fechaFin: rango.fechaFin,
          modalidad: c.modalidad,
          valorFijo: c.valorFijo,
          valorEntrenamiento: c.valorEntrenamiento,
          valorPartido: c.valorPartido,
          entrenamientosCalculados: entrenamientosCount,
          entrenamientosLiquidados: entrenamientosCount,
          partidosCalculados: partidosCount,
          partidosLiquidados: partidosCount,
          subtotalFijo: totales.subtotalFijo,
          subtotalActividad: totales.subtotalActividad,
          totalBonos: totales.totalBonos,
          totalDescuentos: totales.totalDescuentos,
          totalNeto: totales.totalNeto,
          pagado: 0,
          estado: 'borrador',
          creadoPor: actorId,
        })
        .onConflictDoNothing()
        .returning();

      if (!fila) {
        omitidas += 1;
        continue;
      }

      creadas.push(this.mapearLiquidacionResumen(fila));
    }

    return { creadas, omitidas };
  }

  async detalleLiquidacion(
    academiaId: string,
    liquidacionId: string,
  ): Promise<DetalleLiquidacionPersonal> {
    const [liq] = await this.db.db
      .select()
      .from(personalLiquidaciones)
      .where(
        and(
          eq(personalLiquidaciones.id, liquidacionId),
          eq(personalLiquidaciones.academiaId, academiaId),
        ),
      )
      .limit(1);

    if (!liq) throw new NotFoundException('Liquidación no encontrada');

    const [ajustesRows, pagosRows, miembroRow] = await Promise.all([
      this.db.db
        .select()
        .from(personalLiquidacionAjustes)
        .where(eq(personalLiquidacionAjustes.liquidacionId, liquidacionId))
        .orderBy(asc(personalLiquidacionAjustes.creadoEn)),
      this.db.db
        .select()
        .from(personalPagos)
        .where(eq(personalPagos.liquidacionId, liquidacionId))
        .orderBy(desc(personalPagos.fecha), desc(personalPagos.creadoEn)),
      liq.personalId
        ? this.db.db
            .select({
              id: academiaPersonal.id,
              usuarioId: academiaPersonal.usuarioId,
              todosLosEquipos: academiaPersonal.todosLosEquipos,
              datosBancarios: personalEsquemasPago.datosBancarios,
            })
            .from(academiaPersonal)
            .leftJoin(
              personalEsquemasPago,
              eq(personalEsquemasPago.personalId, academiaPersonal.id),
            )
            .where(eq(academiaPersonal.id, liq.personalId))
            .limit(1)
            .then((r) => r[0] ?? null)
        : Promise.resolve(null),
    ]);

    const actividadDetectada = miembroRow
      ? await this.detectarActividadEnPeriodo(
          academiaId,
          miembroRow.id,
          miembroRow.usuarioId,
          miembroRow.todosLosEquipos,
          liq.fechaInicio,
          liq.fechaFin,
        )
      : { entrenamientos: [], partidos: [] };

    return {
      ...this.mapearLiquidacionResumen(liq),
      datosBancarios: miembroRow?.datosBancarios ?? null,
      ajustes: ajustesRows.map((a) => this.mapearAjuste(a)),
      pagos: pagosRows.map((p) => this.mapearPago(p)),
      actividadDetectada,
    };
  }

  async actualizarBorrador(
    academiaId: string,
    liquidacionId: string,
    cambios: {
      entrenamientosLiquidados?: number;
      partidosLiquidados?: number;
      observaciones?: string | null;
    },
  ): Promise<DetalleLiquidacionPersonal> {
    await this.db.db.transaction(async (tx) => {
      const [liq] = await tx
        .select()
        .from(personalLiquidaciones)
        .where(
          and(
            eq(personalLiquidaciones.id, liquidacionId),
            eq(personalLiquidaciones.academiaId, academiaId),
          ),
        )
        .for('update');

      if (!liq) throw new NotFoundException('Liquidación no encontrada');
      if (liq.estado !== 'borrador') {
        throw new ConflictException('Solo se pueden editar liquidaciones en borrador');
      }

      const ajustesRows = await tx
        .select({ tipo: personalLiquidacionAjustes.tipo, valor: personalLiquidacionAjustes.valor })
        .from(personalLiquidacionAjustes)
        .where(eq(personalLiquidacionAjustes.liquidacionId, liquidacionId));

      const entrenamientosLiquidados =
        cambios.entrenamientosLiquidados ?? liq.entrenamientosLiquidados;
      const partidosLiquidados = cambios.partidosLiquidados ?? liq.partidosLiquidados;
      const observaciones =
        cambios.observaciones !== undefined
          ? limpiarTextoOpcional(cambios.observaciones, 500)
          : liq.observaciones;

      const totales = calcularTotalesLiquidacion({
        modalidad: liq.modalidad,
        valorFijo: liq.valorFijo,
        valorEntrenamiento: liq.valorEntrenamiento,
        valorPartido: liq.valorPartido,
        entrenamientos: entrenamientosLiquidados,
        partidos: partidosLiquidados,
        ajustes: ajustesRows,
      });

      await tx
        .update(personalLiquidaciones)
        .set({
          entrenamientosLiquidados,
          partidosLiquidados,
          observaciones,
          subtotalFijo: totales.subtotalFijo,
          subtotalActividad: totales.subtotalActividad,
          totalBonos: totales.totalBonos,
          totalDescuentos: totales.totalDescuentos,
          totalNeto: totales.totalNeto,
          actualizadoEn: new Date(),
        })
        .where(eq(personalLiquidaciones.id, liquidacionId));
    });

    return this.detalleLiquidacion(academiaId, liquidacionId);
  }

  async agregarAjuste(
    academiaId: string,
    liquidacionId: string,
    ajuste: { tipo: TipoAjusteLiquidacion; concepto: string; valor: number },
    actorId: string,
  ): Promise<DetalleLiquidacionPersonal> {
    const concepto = ajuste.concepto.trim().slice(0, 140);
    if (!concepto) throw new BadRequestException('Escribe el concepto del ajuste');
    if (!Number.isInteger(ajuste.valor) || ajuste.valor <= 0) {
      throw new BadRequestException('El valor del ajuste debe ser mayor a 0');
    }

    await this.db.db.transaction(async (tx) => {
      const [liq] = await tx
        .select()
        .from(personalLiquidaciones)
        .where(
          and(
            eq(personalLiquidaciones.id, liquidacionId),
            eq(personalLiquidaciones.academiaId, academiaId),
          ),
        )
        .for('update');

      if (!liq) throw new NotFoundException('Liquidación no encontrada');
      if (liq.estado !== 'borrador') {
        throw new ConflictException('Solo se pueden agregar bonos o descuentos en borrador');
      }

      await tx.insert(personalLiquidacionAjustes).values({
        liquidacionId,
        tipo: ajuste.tipo,
        concepto,
        valor: ajuste.valor,
        creadoPor: actorId,
      });

      const ajustes = await tx
        .select({ tipo: personalLiquidacionAjustes.tipo, valor: personalLiquidacionAjustes.valor })
        .from(personalLiquidacionAjustes)
        .where(eq(personalLiquidacionAjustes.liquidacionId, liquidacionId));

      const totales = calcularTotalesLiquidacion({
        modalidad: liq.modalidad,
        valorFijo: liq.valorFijo,
        valorEntrenamiento: liq.valorEntrenamiento,
        valorPartido: liq.valorPartido,
        entrenamientos: liq.entrenamientosLiquidados,
        partidos: liq.partidosLiquidados,
        ajustes,
      });

      await tx
        .update(personalLiquidaciones)
        .set({
          totalBonos: totales.totalBonos,
          totalDescuentos: totales.totalDescuentos,
          totalNeto: totales.totalNeto,
          actualizadoEn: new Date(),
        })
        .where(eq(personalLiquidaciones.id, liquidacionId));
    });

    return this.detalleLiquidacion(academiaId, liquidacionId);
  }

  async eliminarAjuste(
    academiaId: string,
    liquidacionId: string,
    ajusteId: string,
  ): Promise<DetalleLiquidacionPersonal> {
    await this.db.db.transaction(async (tx) => {
      const [liq] = await tx
        .select()
        .from(personalLiquidaciones)
        .where(
          and(
            eq(personalLiquidaciones.id, liquidacionId),
            eq(personalLiquidaciones.academiaId, academiaId),
          ),
        )
        .for('update');

      if (!liq) throw new NotFoundException('Liquidación no encontrada');
      if (liq.estado !== 'borrador') {
        throw new ConflictException('Solo se pueden eliminar ajustes en borrador');
      }

      const [borrado] = await tx
        .delete(personalLiquidacionAjustes)
        .where(
          and(
            eq(personalLiquidacionAjustes.id, ajusteId),
            eq(personalLiquidacionAjustes.liquidacionId, liquidacionId),
          ),
        )
        .returning({ id: personalLiquidacionAjustes.id });

      if (!borrado) throw new NotFoundException('Ajuste no encontrado');

      const ajustes = await tx
        .select({ tipo: personalLiquidacionAjustes.tipo, valor: personalLiquidacionAjustes.valor })
        .from(personalLiquidacionAjustes)
        .where(eq(personalLiquidacionAjustes.liquidacionId, liquidacionId));

      const totales = calcularTotalesLiquidacion({
        modalidad: liq.modalidad,
        valorFijo: liq.valorFijo,
        valorEntrenamiento: liq.valorEntrenamiento,
        valorPartido: liq.valorPartido,
        entrenamientos: liq.entrenamientosLiquidados,
        partidos: liq.partidosLiquidados,
        ajustes,
      });

      await tx
        .update(personalLiquidaciones)
        .set({
          totalBonos: totales.totalBonos,
          totalDescuentos: totales.totalDescuentos,
          totalNeto: totales.totalNeto,
          actualizadoEn: new Date(),
        })
        .where(eq(personalLiquidaciones.id, liquidacionId));
    });

    return this.detalleLiquidacion(academiaId, liquidacionId);
  }

  async aprobarLiquidacion(
    academiaId: string,
    liquidacionId: string,
    actorId: string,
  ): Promise<DetalleLiquidacionPersonal> {
    const ahora = new Date();
    const hoy = hoyLocal();

    await this.db.db.transaction(async (tx) => {
      const [liq] = await tx
        .select()
        .from(personalLiquidaciones)
        .where(
          and(
            eq(personalLiquidaciones.id, liquidacionId),
            eq(personalLiquidaciones.academiaId, academiaId),
          ),
        )
        .for('update');

      if (!liq) throw new NotFoundException('Liquidación no encontrada');
      if (liq.estado !== 'borrador') {
        throw new ConflictException('Esta liquidación ya fue aprobada o cerrada');
      }

      const estadoFinal = calcularEstadoTrasPagos(liq.totalNeto, 0);
      await tx
        .update(personalLiquidaciones)
        .set({
          estado: estadoFinal,
          aprobadaPor: actorId,
          aprobadaEn: ahora,
          pagadaEn: estadoFinal === 'pagada' ? hoy : null,
          actualizadoEn: ahora,
        })
        .where(eq(personalLiquidaciones.id, liquidacionId));
    });

    return this.detalleLiquidacion(academiaId, liquidacionId);
  }

  async anularLiquidacion(
    academiaId: string,
    liquidacionId: string,
    motivo: string | null | undefined,
    actorId: string,
  ): Promise<{ anulada: true }> {
    const motivoLimpio = limpiarTextoOpcional(motivo, 300) ?? 'Anulada por administración';

    await this.db.db.transaction(async (tx) => {
      const [liq] = await tx
        .select()
        .from(personalLiquidaciones)
        .where(
          and(
            eq(personalLiquidaciones.id, liquidacionId),
            eq(personalLiquidaciones.academiaId, academiaId),
          ),
        )
        .for('update');

      if (!liq) throw new NotFoundException('Liquidación no encontrada');
      if (liq.estado === 'anulada') throw new ConflictException('La liquidación ya está anulada');
      if (liq.pagado > 0) {
        throw new ConflictException(
          'Anula primero los pagos registrados antes de anular esta liquidación',
        );
      }

      await tx
        .update(personalLiquidaciones)
        .set({
          estado: 'anulada',
          anuladaPor: actorId,
          motivoAnulacion: motivoLimpio,
          actualizadoEn: new Date(),
        })
        .where(eq(personalLiquidaciones.id, liquidacionId));
    });

    return { anulada: true };
  }

  async registrarPago(
    academiaId: string,
    liquidacionId: string,
    entrada: {
      monto: number;
      fecha?: string;
      medio: MedioPagoPersonal;
      referencia?: string | null;
      nota?: string | null;
    },
    actorId: string,
  ): Promise<{ pago: PagoPersonalVista; liquidacion: DetalleLiquidacionPersonal }> {
    if (!Number.isInteger(entrada.monto) || entrada.monto <= 0) {
      throw new BadRequestException('El monto del pago debe ser un número entero mayor a 0');
    }

    const fecha = entrada.fecha ?? hoyLocal();
    if (!esFechaIsoValida(fecha)) {
      throw new BadRequestException('La fecha del pago no es una fecha válida (AAAA-MM-DD)');
    }
    const referencia = limpiarTextoOpcional(entrada.referencia, 120);
    const nota = limpiarTextoOpcional(entrada.nota, 300);

    const resultado = await this.db.db.transaction(async (tx) => {
      // Bloquear fila de la academia serializa el consecutivo `numero` por academia.
      const [acad] = await tx
        .select({ id: academias.id, nombre: academias.nombre })
        .from(academias)
        .where(eq(academias.id, academiaId))
        .for('update');
      if (!acad) throw new NotFoundException('Academia no encontrada');

      const [liq] = await tx
        .select()
        .from(personalLiquidaciones)
        .where(
          and(
            eq(personalLiquidaciones.id, liquidacionId),
            eq(personalLiquidaciones.academiaId, academiaId),
          ),
        )
        .for('update');

      if (!liq) throw new NotFoundException('Liquidación no encontrada');
      if (liq.estado === 'borrador') {
        throw new ConflictException('Aprueba la liquidación antes de registrar pagos');
      }
      if (liq.estado === 'anulada') {
        throw new ConflictException('No se pueden registrar pagos sobre una liquidación anulada');
      }
      if (liq.estado === 'pagada') {
        throw new ConflictException('Esta liquidación ya está pagada en su totalidad');
      }

      const saldoActual = Math.max(0, liq.totalNeto - liq.pagado);
      if (entrada.monto > saldoActual) {
        throw new BadRequestException(
          `El monto (${pesos(entrada.monto)}) supera el saldo pendiente (${pesos(saldoActual)})`,
        );
      }

      const [ultimo] = await tx
        .select({ maxNum: sql<number>`coalesce(max(${personalPagos.numero}), 0)::int` })
        .from(personalPagos)
        .where(eq(personalPagos.academiaId, academiaId));
      const numero = Number(ultimo?.maxNum ?? 0) + 1;

      const [pagoRow] = await tx
        .insert(personalPagos)
        .values({
          academiaId,
          liquidacionId,
          numero,
          monto: entrada.monto,
          fecha,
          medio: entrada.medio,
          referencia,
          nota,
          creadoPor: actorId,
        })
        .returning();

      const nuevoPagado = liq.pagado + entrada.monto;
      const nuevoEstado = calcularEstadoTrasPagos(liq.totalNeto, nuevoPagado);

      await tx
        .update(personalLiquidaciones)
        .set({
          pagado: nuevoPagado,
          estado: nuevoEstado,
          pagadaEn: nuevoEstado === 'pagada' ? fecha : null,
          actualizadoEn: new Date(),
        })
        .where(eq(personalLiquidaciones.id, liquidacionId));

      let beneficiarioUsuarioId: string | null = null;
      if (liq.personalId) {
        const [per] = await tx
          .select({ usuarioId: academiaPersonal.usuarioId })
          .from(academiaPersonal)
          .where(eq(academiaPersonal.id, liq.personalId))
          .limit(1);
        beneficiarioUsuarioId = per?.usuarioId ?? null;
      }

      return {
        pagoRow,
        academiaNombre: acad.nombre,
        beneficiarioUsuarioId,
        saldoRestante: Math.max(0, liq.totalNeto - nuevoPagado),
        etiquetaPeriodo: rangoPeriodoPago(liq.anio, liq.mes, liq.periodo as PeriodoLiquidacion)
          .etiqueta,
      };
    });

    if (resultado.beneficiarioUsuarioId && this.notificador) {
      const codigo = formatoComprobanteEgreso(resultado.pagoRow.numero);
      const lineaSaldo =
        resultado.saldoRestante === 0
          ? 'Estado: Pagado completo ✅'
          : `Saldo pendiente: ${pesos(resultado.saldoRestante)}`;
      const mensaje = [
        `💸 Pago registrado — ${resultado.academiaNombre}`,
        `Comprobante: ${codigo}`,
        `Periodo: ${resultado.etiquetaPeriodo}`,
        `Monto: ${pesos(resultado.pagoRow.monto)} (${MEDIO_NOTIFICACION[resultado.pagoRow.medio]})`,
        ...(resultado.pagoRow.referencia ? [`Referencia: ${resultado.pagoRow.referencia}`] : []),
        lineaSaldo,
        '',
        'Puedes consultar el desglose y descargar tu comprobante PDF en el panel → Mis pagos.',
      ].join('\n');

      void this.notificador
        .avisarUsuarios([resultado.beneficiarioUsuarioId], mensaje)
        .catch((err: unknown) => {
          this.logger.warn(
            `No se pudo enviar aviso de pago al entrenador: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    }

    const liquidacion = await this.detalleLiquidacion(academiaId, liquidacionId);
    return { pago: this.mapearPago(resultado.pagoRow), liquidacion };
  }

  async anularPago(
    academiaId: string,
    pagoId: string,
    motivo: string | null | undefined,
    actorId: string,
  ): Promise<DetalleLiquidacionPersonal> {
    const motivoLimpio = limpiarTextoOpcional(motivo, 300) ?? 'Pago anulado por administración';

    const liquidacionId = await this.db.db.transaction(async (tx) => {
      const [pago] = await tx
        .select()
        .from(personalPagos)
        .where(and(eq(personalPagos.id, pagoId), eq(personalPagos.academiaId, academiaId)))
        .for('update');

      if (!pago) throw new NotFoundException('Pago no encontrado');
      if (pago.anulado) throw new ConflictException('Este pago ya está anulado');

      const [liq] = await tx
        .select()
        .from(personalLiquidaciones)
        .where(eq(personalLiquidaciones.id, pago.liquidacionId))
        .for('update');
      if (!liq) throw new NotFoundException('Liquidación no encontrada');

      const ahora = new Date();
      await tx
        .update(personalPagos)
        .set({
          anulado: true,
          anuladoPor: actorId,
          anuladoEn: ahora,
          motivoAnulacion: motivoLimpio,
        })
        .where(eq(personalPagos.id, pagoId));

      const [suma] = await tx
        .select({
          total: sql<number>`coalesce(sum(${personalPagos.monto}), 0)::int`,
        })
        .from(personalPagos)
        .where(and(eq(personalPagos.liquidacionId, liq.id), eq(personalPagos.anulado, false)));

      const pagadoActualizado = Number(suma?.total ?? 0);
      const nuevoEstado = calcularEstadoTrasPagos(liq.totalNeto, pagadoActualizado);

      await tx
        .update(personalLiquidaciones)
        .set({
          pagado: pagadoActualizado,
          estado: nuevoEstado,
          pagadaEn: nuevoEstado === 'pagada' ? liq.pagadaEn : null,
          actualizadoEn: ahora,
        })
        .where(eq(personalLiquidaciones.id, liq.id));

      return liq.id;
    });

    return this.detalleLiquidacion(academiaId, liquidacionId);
  }

  /** Vista privada "Mis pagos" para cualquier miembro vinculado de la academia. */
  async misPagos(academiaId: string, usuarioId: string): Promise<MisPagosPersonal> {
    const anioActual = Number(hoyLocal().slice(0, 4));

    const [miembro] = await this.db.db
      .select({
        id: academiaPersonal.id,
        nombre: academiaPersonal.nombre,
        cargo: academiaPersonal.cargo,
      })
      .from(academiaPersonal)
      .where(
        and(eq(academiaPersonal.academiaId, academiaId), eq(academiaPersonal.usuarioId, usuarioId)),
      )
      .limit(1);

    if (!miembro) {
      return {
        personal: null,
        esquema: null,
        resumenAnio: {
          anio: anioActual,
          totalRecibido: 0,
          pendientePorCobrar: 0,
          liquidacionesPagadas: 0,
        },
        liquidaciones: [],
      };
    }

    const [esquemaRow, liqRows] = await Promise.all([
      this.db.db
        .select()
        .from(personalEsquemasPago)
        .where(eq(personalEsquemasPago.personalId, miembro.id))
        .limit(1)
        .then((r) => r[0] ?? null),
      this.db.db
        .select()
        .from(personalLiquidaciones)
        .where(
          and(
            eq(personalLiquidaciones.academiaId, academiaId),
            eq(personalLiquidaciones.personalId, miembro.id),
            inArray(personalLiquidaciones.estado, ['aprobada', 'parcial', 'pagada']),
          ),
        )
        .orderBy(
          desc(personalLiquidaciones.anio),
          desc(personalLiquidaciones.mes),
          desc(personalLiquidaciones.periodo),
        )
        .limit(36),
    ]);

    const liqIds = liqRows.map((l) => l.id);
    const [ajustesRows, pagosRows] =
      liqIds.length > 0
        ? await Promise.all([
            this.db.db
              .select()
              .from(personalLiquidacionAjustes)
              .where(inArray(personalLiquidacionAjustes.liquidacionId, liqIds))
              .orderBy(asc(personalLiquidacionAjustes.creadoEn)),
            this.db.db
              .select()
              .from(personalPagos)
              .where(
                and(inArray(personalPagos.liquidacionId, liqIds), eq(personalPagos.anulado, false)),
              )
              .orderBy(desc(personalPagos.fecha), desc(personalPagos.creadoEn)),
          ])
        : [[], []];

    const ajustesPorLiq = new Map<string, AjusteLiquidacionVista[]>();
    for (const a of ajustesRows) {
      const lista = ajustesPorLiq.get(a.liquidacionId) ?? [];
      lista.push(this.mapearAjuste(a));
      ajustesPorLiq.set(a.liquidacionId, lista);
    }

    const pagosPorLiq = new Map<string, PagoPersonalVista[]>();
    for (const p of pagosRows) {
      const lista = pagosPorLiq.get(p.liquidacionId) ?? [];
      lista.push(this.mapearPago(p));
      pagosPorLiq.set(p.liquidacionId, lista);
    }

    let totalRecibido = 0;
    let pendientePorCobrar = 0;
    let liquidacionesPagadas = 0;

    for (const l of liqRows) {
      if (l.anio === anioActual) {
        totalRecibido += l.pagado;
        pendientePorCobrar += Math.max(0, l.totalNeto - l.pagado);
        if (l.estado === 'pagada') liquidacionesPagadas += 1;
      }
    }

    return {
      personal: miembro,
      esquema: esquemaRow ? this.mapearEsquema(esquemaRow) : null,
      resumenAnio: {
        anio: anioActual,
        totalRecibido,
        pendientePorCobrar,
        liquidacionesPagadas,
      },
      liquidaciones: liqRows.map((l) => ({
        ...this.mapearLiquidacionResumen(l),
        ajustes: ajustesPorLiq.get(l.id) ?? [],
        pagos: pagosPorLiq.get(l.id) ?? [],
      })),
    };
  }

  /**
   * Genera el comprobante PDF `EGR-XXXX` de un pago. Autoriza únicamente a
   * quien tenga permiso `pagos_personal` en la academia o al propio entrenador
   * beneficiario del pago.
   */
  async documentoComprobante(
    academiaId: string,
    pagoId: string,
    actor: { usuarioId: string; esGestorPagos: boolean },
  ): Promise<DocumentoPdf> {
    const [fila] = await this.db.db
      .select({
        pago: personalPagos,
        liquidacion: personalLiquidaciones,
        academiaNombre: academias.nombre,
      })
      .from(personalPagos)
      .innerJoin(personalLiquidaciones, eq(personalLiquidaciones.id, personalPagos.liquidacionId))
      .innerJoin(academias, eq(academias.id, personalPagos.academiaId))
      .where(and(eq(personalPagos.id, pagoId), eq(personalPagos.academiaId, academiaId)))
      .limit(1);

    if (!fila || fila.pago.anulado) {
      throw new NotFoundException('Comprobante de pago no encontrado');
    }

    if (!actor.esGestorPagos) {
      let esBeneficiario = false;
      if (fila.liquidacion.personalId) {
        const [miembro] = await this.db.db
          .select({ usuarioId: academiaPersonal.usuarioId })
          .from(academiaPersonal)
          .where(eq(academiaPersonal.id, fila.liquidacion.personalId))
          .limit(1);
        esBeneficiario = miembro?.usuarioId === actor.usuarioId;
      }
      if (!esBeneficiario) {
        throw new ForbiddenException('No tienes permiso para descargar este comprobante');
      }
    }

    const ajustesRows = await this.db.db
      .select({
        tipo: personalLiquidacionAjustes.tipo,
        concepto: personalLiquidacionAjustes.concepto,
        valor: personalLiquidacionAjustes.valor,
      })
      .from(personalLiquidacionAjustes)
      .where(eq(personalLiquidacionAjustes.liquidacionId, fila.liquidacion.id))
      .orderBy(asc(personalLiquidacionAjustes.creadoEn));

    const rango = rangoPeriodoPago(
      fila.liquidacion.anio,
      fila.liquidacion.mes,
      fila.liquidacion.periodo as PeriodoLiquidacion,
    );

    return documentoComprobantePagoPersonal({
      academia: fila.academiaNombre,
      numero: fila.pago.numero,
      fechaPago: fila.pago.fecha,
      montoPago: fila.pago.monto,
      medio: fila.pago.medio,
      referencia: fila.pago.referencia,
      nota: fila.pago.nota,
      beneficiario: {
        nombre: fila.liquidacion.personalNombre,
        cargo: fila.liquidacion.personalCargo,
      },
      liquidacion: {
        etiquetaPeriodo: rango.etiqueta,
        fechaInicio: fila.liquidacion.fechaInicio,
        fechaFin: fila.liquidacion.fechaFin,
        modalidad: fila.liquidacion.modalidad,
        valorFijo: fila.liquidacion.valorFijo,
        valorEntrenamiento: fila.liquidacion.valorEntrenamiento,
        valorPartido: fila.liquidacion.valorPartido,
        entrenamientosLiquidados: fila.liquidacion.entrenamientosLiquidados,
        partidosLiquidados: fila.liquidacion.partidosLiquidados,
        subtotalFijo: fila.liquidacion.subtotalFijo,
        subtotalActividad: fila.liquidacion.subtotalActividad,
        totalBonos: fila.liquidacion.totalBonos,
        totalDescuentos: fila.liquidacion.totalDescuentos,
        totalNeto: fila.liquidacion.totalNeto,
        pagadoAcumulado: fila.liquidacion.pagado,
        ajustes: ajustesRows,
      },
    });
  }

  /**
   * Detecta los entrenamientos y partidos cerrados del periodo para proponer
   * una pre-liquidación transparente (siempre editable antes de aprobar).
   */
  private async detectarActividadEnPeriodo(
    academiaId: string,
    personalId: string,
    usuarioId: string | null,
    todosLosEquipos: boolean,
    fechaInicio: string,
    fechaFin: string,
  ): Promise<{
    entrenamientos: ActividadDetectadaItem[];
    partidos: ActividadDetectadaItem[];
  }> {
    const asignados = await this.db.db
      .select({ equipoId: academiaPersonalEquipos.equipoId })
      .from(academiaPersonalEquipos)
      .where(eq(academiaPersonalEquipos.personalId, personalId));

    const equipoIdsAsignados = asignados.map((a) => a.equipoId);

    // Si tiene equipos asignados específicos, miramos esos equipos;
    // si tiene `todosLosEquipos = true` sin asignación puntual, filtramos por su `usuarioId`
    // en toda la academia para no adjudicarle las sesiones de todos los entrenadores.
    const usarEquiposAsignados = equipoIdsAsignados.length > 0;
    if (!usarEquiposAsignados && (!todosLosEquipos || !usuarioId)) {
      return { entrenamientos: [], partidos: [] };
    }

    const [entrenosRows, partidosRows] = await Promise.all([
      this.db.db
        .select({
          id: entrenamientos.id,
          fecha: entrenamientos.fecha,
          objetivo: entrenamientos.objetivo,
          creadoPor: entrenamientos.creadoPor,
          equipoNombre: equipos.nombre,
        })
        .from(entrenamientos)
        .innerJoin(equipos, eq(equipos.id, entrenamientos.equipoId))
        .where(
          and(
            eq(equipos.academiaId, academiaId),
            gte(entrenamientos.fecha, fechaInicio),
            lte(entrenamientos.fecha, fechaFin),
            usarEquiposAsignados
              ? inArray(entrenamientos.equipoId, equipoIdsAsignados)
              : eq(entrenamientos.creadoPor, usuarioId as string),
          ),
        )
        .orderBy(asc(entrenamientos.fecha)),
      this.db.db
        .select({
          id: partidos.id,
          fecha: partidos.fecha,
          rival: partidos.rival,
          marcadorPropio: partidos.marcadorPropio,
          marcadorRival: partidos.marcadorRival,
          marcadorPropioConfirmado: partidos.marcadorPropioConfirmado,
          marcadorRivalConfirmado: partidos.marcadorRivalConfirmado,
          iniciadoPor: partidos.iniciadoPor,
          cerradoPor: partidos.cerradoPor,
          creadoPor: partidos.creadoPor,
          equipoNombre: equipos.nombre,
        })
        .from(partidos)
        .innerJoin(equipos, eq(equipos.id, partidos.equipoId))
        .where(
          and(
            eq(equipos.academiaId, academiaId),
            eq(partidos.estado, 'cerrado'),
            gte(partidos.fecha, fechaInicio),
            lte(partidos.fecha, fechaFin),
            usarEquiposAsignados
              ? inArray(partidos.equipoId, equipoIdsAsignados)
              : sql`(${partidos.iniciadoPor} = ${usuarioId} or ${partidos.cerradoPor} = ${usuarioId} or ${partidos.creadoPor} = ${usuarioId})`,
          ),
        )
        .orderBy(asc(partidos.fecha)),
    ]);

    return {
      entrenamientos: entrenosRows.map((e) => ({
        id: e.id,
        fecha: e.fecha,
        equipoNombre: e.equipoNombre,
        detalle: e.objetivo ? e.objetivo.slice(0, 80) : 'Sesión de entrenamiento',
      })),
      partidos: partidosRows.map((p) => {
        const propio = p.marcadorPropioConfirmado ?? p.marcadorPropio;
        const rival = p.marcadorRivalConfirmado ?? p.marcadorRival;
        return {
          id: p.id,
          fecha: p.fecha,
          equipoNombre: p.equipoNombre,
          detalle: `vs ${p.rival} (${propio}-${rival})`,
        };
      }),
    };
  }

  private mapearEsquema(fila: typeof personalEsquemasPago.$inferSelect): EsquemaPagoVista {
    return {
      personalId: fila.personalId,
      modalidad: fila.modalidad,
      periodicidad: fila.periodicidad,
      valorFijo: fila.valorFijo,
      valorEntrenamiento: fila.valorEntrenamiento,
      valorPartido: fila.valorPartido,
      datosBancarios: fila.datosBancarios,
      activo: fila.activo,
      actualizadoEn: fila.actualizadoEn.toISOString(),
    };
  }

  private mapearLiquidacionResumen(
    fila: typeof personalLiquidaciones.$inferSelect,
  ): LiquidacionPersonalResumen {
    const periodo = fila.periodo as PeriodoLiquidacion;
    return {
      id: fila.id,
      personalId: fila.personalId,
      personalNombre: fila.personalNombre,
      personalCargo: fila.personalCargo,
      anio: fila.anio,
      mes: fila.mes,
      periodo,
      etiquetaPeriodo: rangoPeriodoPago(fila.anio, fila.mes, periodo).etiqueta,
      fechaInicio: fila.fechaInicio,
      fechaFin: fila.fechaFin,
      modalidad: fila.modalidad,
      valorFijo: fila.valorFijo,
      valorEntrenamiento: fila.valorEntrenamiento,
      valorPartido: fila.valorPartido,
      entrenamientosCalculados: fila.entrenamientosCalculados,
      entrenamientosLiquidados: fila.entrenamientosLiquidados,
      partidosCalculados: fila.partidosCalculados,
      partidosLiquidados: fila.partidosLiquidados,
      subtotalFijo: fila.subtotalFijo,
      subtotalActividad: fila.subtotalActividad,
      totalBonos: fila.totalBonos,
      totalDescuentos: fila.totalDescuentos,
      totalNeto: fila.totalNeto,
      pagado: fila.pagado,
      saldo: Math.max(0, fila.totalNeto - fila.pagado),
      estado: fila.estado,
      observaciones: fila.observaciones,
      aprobadaEn: fila.aprobadaEn ? fila.aprobadaEn.toISOString() : null,
      pagadaEn: fila.pagadaEn,
      creadoEn: fila.creadoEn.toISOString(),
    };
  }

  private mapearAjuste(
    fila: typeof personalLiquidacionAjustes.$inferSelect,
  ): AjusteLiquidacionVista {
    return {
      id: fila.id,
      tipo: fila.tipo,
      concepto: fila.concepto,
      valor: fila.valor,
      creadoEn: fila.creadoEn.toISOString(),
    };
  }

  private mapearPago(fila: typeof personalPagos.$inferSelect): PagoPersonalVista {
    return {
      id: fila.id,
      liquidacionId: fila.liquidacionId,
      numero: fila.numero,
      codigo: formatoComprobanteEgreso(fila.numero),
      monto: fila.monto,
      fecha: fila.fecha,
      medio: fila.medio,
      referencia: fila.referencia,
      nota: fila.nota,
      anulado: fila.anulado,
      motivoAnulacion: fila.motivoAnulacion,
      creadoEn: fila.creadoEn.toISOString(),
    };
  }
}
