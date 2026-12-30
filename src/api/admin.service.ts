import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { describirMunicipio } from '../academias/municipios';
import { soloAcademias } from '../academias/tipo';
import { TypedConfigService } from '../config/config.service';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { DbService } from '../db/db.service';
import {
  academiaPersonal,
  academias,
  acudientesContacto,
  adminCambios,
  comunicados,
  cuentasAcademia,
  cuentasCobro,
  entrenamientos,
  equipos,
  facturas,
  identidadesUsuario,
  jugadores,
  partidos,
  personas,
  superadmins,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../db/schema';
import {
  diasHasta,
  fechaSoloLectura,
  periodoFacturable,
  type EstadoCuenta,
} from '../facturacion/cuenta';
import { FacturacionService } from '../facturacion/facturacion.service';
import { periodoDe } from '../facturacion/periodos';
import { calcularFacturaAcademia } from '../facturacion/tarifas';
import { claveSoloLectura } from '../identidad/membresias.service';
import { hoyLocal, sumarDias } from '../partidos/fechas';
import type {
  AgregarSuperadminDto,
  CambiarPrecioAdminDto,
  DarMasDiasAdminDto,
  RegistrarPagoAdminDto,
} from './admin.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatearPesos(valor: number): string {
  return `$${Math.round(valor).toLocaleString('es-CO')}`;
}

function normalizarDigitos(valor: string): string {
  return valor.replace(/\D/g, '');
}

/**
 * Servicio de administración interna de Yako (`/api/v1/admin/*`).
 *
 * Frontera estricta de privacidad: ningún método devuelve nombres, cifras
 * individuales ni fotos de menores de edad — solo conteos agregados y datos
 * de facturación o de quien dirige cada academia.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly db: DbService,
    private readonly config: TypedConfigService,
    private readonly facturacion: FacturacionService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  esSuperadminPorEnv(usuarioId: string): boolean {
    const lista = this.config.get('YAKO_SUPERADMINS') ?? [];
    return lista.includes(usuarioId);
  }

  async esSuperadmin(usuarioId: string): Promise<boolean> {
    if (this.esSuperadminPorEnv(usuarioId)) return true;

    const [fila] = await this.db.db
      .select({ usuarioId: superadmins.usuarioId })
      .from(superadmins)
      .where(and(eq(superadmins.usuarioId, usuarioId), isNull(superadmins.revocadoEn)))
      .limit(1);

    return Boolean(fila);
  }

  async registrarCambio(entrada: {
    usuarioId: string;
    accion: string;
    entidad: string;
    entidadId?: string | null;
    resumen: string;
    detalle?: Record<string, unknown>;
  }): Promise<void> {
    await this.db.db.insert(adminCambios).values({
      usuarioId: entrada.usuarioId,
      accion: entrada.accion,
      entidad: entrada.entidad,
      entidadId: entrada.entidadId ?? null,
      resumen: entrada.resumen,
      detalle: entrada.detalle ?? null,
    });
  }

  /** Pantalla A — Inicio de administración de Yako. */
  async inicio(hoy: string = hoyLocal()) {
    const [parametros, filasAcademias, facturasPendientes] = await Promise.all([
      this.facturacion.parametros(),
      this.db.db
        .select({
          id: academias.id,
          nombre: academias.nombre,
          ciudad: academias.ciudad,
          creadoEn: academias.creadoEn,
          estado: cuentasAcademia.estado,
          graciaHasta: cuentasAcademia.graciaHasta,
        })
        .from(academias)
        .leftJoin(cuentasAcademia, eq(cuentasAcademia.academiaId, academias.id))
        .where(soloAcademias())
        .orderBy(desc(academias.creadoEn)),
      this.db.db
        .select({
          academiaId: facturas.academiaId,
          venceEn: facturas.venceEn,
          total: facturas.total,
        })
        .from(facturas)
        .where(eq(facturas.estado, 'pendiente'))
        .orderBy(asc(facturas.venceEn)),
    ]);

    const pendienteMasVieja = new Map<string, { venceEn: string; total: number }>();
    for (const f of facturasPendientes) {
      if (!pendienteMasVieja.has(f.academiaId)) {
        pendienteMasVieja.set(f.academiaId, { venceEn: f.venceEn, total: f.total });
      }
    }

    let enPrueba = 0;
    const porResolver: {
      tipo: 'academia_vencida' | 'academia_solo_lectura';
      academiaId: string;
      nombre: string;
      estadoCuenta: EstadoCuenta;
      diasParaSoloLectura: number | null;
      diasVencida: number | null;
      montoPendiente: number;
    }[] = [];

    const inicioHoyUtc = new Date(`${hoy}T00:00:00-05:00`);
    const loNuevoHoy: {
      id: string;
      nombre: string;
      ciudad: string | null;
      estadoCuenta: EstadoCuenta;
      creadoEn: string;
    }[] = [];

    for (const a of filasAcademias) {
      const estado: EstadoCuenta = a.estado ?? 'exenta';
      if (estado === 'gracia') enPrueba++;

      if (estado === 'vencida' || estado === 'solo_lectura') {
        const deuda = pendienteMasVieja.get(a.id);
        const limiteSoloLectura = deuda ? fechaSoloLectura(deuda.venceEn, parametros) : null;
        porResolver.push({
          tipo: estado === 'solo_lectura' ? 'academia_solo_lectura' : 'academia_vencida',
          academiaId: a.id,
          nombre: a.nombre,
          estadoCuenta: estado,
          diasParaSoloLectura: limiteSoloLectura ? diasHasta(hoy, limiteSoloLectura) : null,
          diasVencida: deuda ? Math.max(0, -diasHasta(hoy, deuda.venceEn)) : null,
          montoPendiente: deuda?.total ?? 0,
        });
      }

      if (a.creadoEn >= inicioHoyUtc) {
        loNuevoHoy.push({
          id: a.id,
          nombre: a.nombre,
          ciudad: a.ciudad ? describirMunicipio(a.ciudad) || null : null,
          estadoCuenta: estado,
          creadoEn: a.creadoEn.toISOString(),
        });
      }
    }

    return {
      resumen: {
        academias: filasAcademias.length,
        enPrueba,
        // Reservados para Entrega C (familias y Plus).
        familiasConPlan: 0,
        familiasEnGracia: 0,
      },
      porResolver,
      loNuevoHoy,
    };
  }

  /** Pantalla H — Listado de todas las academias con conteos agregados. */
  async academias(hoy: string = hoyLocal()) {
    const periodo = periodoDe(hoy);

    const [
      parametros,
      filasAcademias,
      conteosNinos,
      facturasPendientes,
      cobrosReparto,
      ultimosPartidos,
      ultimosEntrenos,
      ultimosComunicados,
    ] = await Promise.all([
      this.facturacion.parametros(),
      this.db.db
        .select({
          id: academias.id,
          nombre: academias.nombre,
          ciudad: academias.ciudad,
          creadoEn: academias.creadoEn,
          estado: cuentasAcademia.estado,
          graciaHasta: cuentasAcademia.graciaHasta,
          precioPorNino: cuentasAcademia.precioPorNino,
        })
        .from(academias)
        .leftJoin(cuentasAcademia, eq(cuentasAcademia.academiaId, academias.id))
        .where(soloAcademias())
        .orderBy(asc(academias.nombre)),
      this.db.db
        .select({
          academiaId: personas.academiaId,
          total: sql<number>`count(*)::int`,
        })
        .from(personas)
        .where(eq(personas.estado, 'activo'))
        .groupBy(personas.academiaId),
      this.db.db
        .select({
          academiaId: facturas.academiaId,
          venceEn: facturas.venceEn,
          total: facturas.total,
        })
        .from(facturas)
        .where(eq(facturas.estado, 'pendiente'))
        .orderBy(asc(facturas.venceEn)),
      this.db.db
        .select({
          academiaId: cuentasCobro.academiaId,
          personaId: cuentasCobro.personaId,
          valorYako: cuentasCobro.valorYako,
        })
        .from(cuentasCobro)
        .where(
          and(
            eq(cuentasCobro.concepto, 'mensualidad'),
            eq(cuentasCobro.anio, periodo.anio),
            eq(cuentasCobro.mes, periodo.mes),
            ne(cuentasCobro.estado, 'anulada'),
            gt(cuentasCobro.valorYako, 0),
          ),
        ),
      this.db.db
        .select({
          academiaId: equipos.academiaId,
          ultima: sql<Date | null>`max(${partidos.creadoEn})`,
        })
        .from(partidos)
        .innerJoin(equipos, eq(equipos.id, partidos.equipoId))
        .groupBy(equipos.academiaId),
      this.db.db
        .select({
          academiaId: equipos.academiaId,
          ultima: sql<Date | null>`max(${entrenamientos.creadoEn})`,
        })
        .from(entrenamientos)
        .innerJoin(equipos, eq(equipos.id, entrenamientos.equipoId))
        .groupBy(equipos.academiaId),
      this.db.db
        .select({
          academiaId: comunicados.academiaId,
          ultima: sql<Date | null>`max(${comunicados.creadoEn})`,
        })
        .from(comunicados)
        .groupBy(comunicados.academiaId),
    ]);

    const ninosPorAcademia = new Map<string, number>();
    for (const c of conteosNinos) {
      if (c.academiaId) ninosPorAcademia.set(c.academiaId, c.total);
    }

    const pendientePorAcademia = new Map<string, { venceEn: string; total: number }>();
    for (const f of facturasPendientes) {
      if (!pendientePorAcademia.has(f.academiaId)) {
        pendientePorAcademia.set(f.academiaId, { venceEn: f.venceEn, total: f.total });
      }
    }

    const repartoPorAcademia = new Map<string, Map<string, number>>();
    for (const c of cobrosReparto) {
      let porPersona = repartoPorAcademia.get(c.academiaId);
      if (!porPersona) {
        porPersona = new Map<string, number>();
        repartoPorAcademia.set(c.academiaId, porPersona);
      }
      porPersona.set(c.personaId, c.valorYako);
    }

    const actividadPorAcademia = new Map<string, Date>();
    const registrarActividad = (academiaId: string, fecha: Date | string | null) => {
      if (!fecha) return;
      const d = fecha instanceof Date ? fecha : new Date(fecha);
      if (Number.isNaN(d.getTime())) return;
      const actual = actividadPorAcademia.get(academiaId);
      if (!actual || d > actual) actividadPorAcademia.set(academiaId, d);
    };

    for (const p of ultimosPartidos) registrarActividad(p.academiaId, p.ultima);
    for (const e of ultimosEntrenos) registrarActividad(e.academiaId, e.ultima);
    for (const c of ultimosComunicados) registrarActividad(c.academiaId, c.ultima);

    let totalNinosActivos = 0;
    let totalEstimadoMes = 0;
    let totalVencidas = 0;

    const lista = filasAcademias.map((a) => {
      const estado: EstadoCuenta = a.estado ?? 'exenta';
      const ninosActivos = ninosPorAcademia.get(a.id) ?? 0;
      totalNinosActivos += ninosActivos;

      if (estado === 'vencida' || estado === 'solo_lectura') {
        totalVencidas++;
      }

      const cobrable = periodoFacturable(periodo, { estado, graciaHasta: a.graciaHasta ?? null });
      const cobrosFamilia = [...(repartoPorAcademia.get(a.id)?.values() ?? [])];
      const estimadoMes = cobrable
        ? calcularFacturaAcademia({
            cantidadNinos: ninosActivos,
            precioBase: parametros.precioPorNino,
            precioEspecial: a.precioPorNino ?? null,
            cobrosFamiliaPeriodo: cobrosFamilia,
            porcentajeYako: parametros.porcentajeReparto,
          }).total
        : 0;
      totalEstimadoMes += estimadoMes;

      const deuda = pendientePorAcademia.get(a.id);
      const diasRestantesGracia =
        estado === 'gracia' && a.graciaHasta ? Math.max(0, diasHasta(hoy, a.graciaHasta)) : null;
      const diasVencida =
        (estado === 'vencida' || estado === 'solo_lectura') && deuda
          ? Math.max(0, -diasHasta(hoy, deuda.venceEn))
          : null;
      const diasParaSoloLectura =
        estado === 'vencida' && deuda
          ? diasHasta(hoy, fechaSoloLectura(deuda.venceEn, parametros))
          : null;

      const ultima = actividadPorAcademia.get(a.id) ?? a.creadoEn;

      return {
        id: a.id,
        nombre: a.nombre,
        ciudad: a.ciudad ? describirMunicipio(a.ciudad) || null : null,
        creadoEn: a.creadoEn.toISOString(),
        ninosActivos,
        estadoCuenta: estado,
        graciaHasta: a.graciaHasta ?? null,
        diasRestantesGracia,
        diasVencida,
        diasParaSoloLectura,
        estimadoMes,
        ultimaActividadEn: ultima.toISOString(),
      };
    });

    return {
      resumen: {
        registradas: lista.length,
        ninosActivos: totalNinosActivos,
        estimadoMes: totalEstimadoMes,
        vencidas: totalVencidas,
      },
      academias: lista,
    };
  }

  /** Pantalla I — Detalle de una academia (sin nombres ni datos individuales de niños). */
  async academia(academiaId: string, hoy: string = hoyLocal()) {
    if (!UUID.test(academiaId)) {
      throw new NotFoundException('Academia no encontrada');
    }

    const [academia] = await this.db.db
      .select({
        id: academias.id,
        nombre: academias.nombre,
        ciudad: academias.ciudad,
        creadoEn: academias.creadoEn,
        estado: cuentasAcademia.estado,
        graciaHasta: cuentasAcademia.graciaHasta,
        precioPorNino: cuentasAcademia.precioPorNino,
      })
      .from(academias)
      .leftJoin(cuentasAcademia, eq(cuentasAcademia.academiaId, academias.id))
      .where(and(eq(academias.id, academiaId), soloAcademias()))
      .limit(1);

    if (!academia) {
      throw new NotFoundException('Academia no encontrada');
    }

    const [
      parametros,
      [conteoNinos],
      [conteoEquipos],
      familiasContacto,
      familiasJugadores,
      listaFacturas,
      dirige,
      estimado,
    ] = await Promise.all([
      this.facturacion.parametros(),
      this.db.db
        .select({ total: sql<number>`count(*)::int` })
        .from(personas)
        .where(and(eq(personas.academiaId, academiaId), eq(personas.estado, 'activo'))),
      this.db.db
        .select({ total: sql<number>`count(*)::int` })
        .from(equipos)
        .where(and(eq(equipos.academiaId, academiaId), isNull(equipos.archivadoEn))),
      this.db.db
        .selectDistinct({ usuarioId: acudientesContacto.usuarioId })
        .from(acudientesContacto)
        .innerJoin(personas, eq(personas.id, acudientesContacto.personaId))
        .where(
          and(
            eq(personas.academiaId, academiaId),
            eq(personas.estado, 'activo'),
            sql`${acudientesContacto.usuarioId} is not null`,
          ),
        ),
      this.db.db
        .selectDistinct({ usuarioId: usuariosJugadores.usuarioId })
        .from(usuariosJugadores)
        .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
        .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
        .where(and(eq(equipos.academiaId, academiaId), eq(jugadores.activo, true))),
      this.db.db
        .select({
          id: facturas.id,
          anio: facturas.anio,
          mes: facturas.mes,
          cantidadNinos: facturas.cantidadNinos,
          precioUnitario: facturas.precioUnitario,
          total: facturas.total,
          venceEn: facturas.venceEn,
          estado: facturas.estado,
          pagadaEn: facturas.pagadaEn,
        })
        .from(facturas)
        .where(eq(facturas.academiaId, academiaId))
        .orderBy(desc(facturas.anio), desc(facturas.mes))
        .limit(12),
      this.buscarDirector(academiaId),
      this.facturacion.estimado(academiaId, hoy),
    ]);

    const familiasSet = new Set<string>();
    for (const f of familiasContacto) {
      if (f.usuarioId) familiasSet.add(f.usuarioId);
    }
    for (const f of familiasJugadores) {
      familiasSet.add(f.usuarioId);
    }

    const estado: EstadoCuenta = academia.estado ?? 'exenta';
    const pendienteMasVieja = [...listaFacturas]
      .filter((f) => f.estado === 'pendiente')
      .sort((a, b) => a.venceEn.localeCompare(b.venceEn))[0];
    const limiteSoloLectura = pendienteMasVieja
      ? fechaSoloLectura(pendienteMasVieja.venceEn, parametros)
      : null;

    return {
      id: academia.id,
      nombre: academia.nombre,
      ciudad: academia.ciudad ? describirMunicipio(academia.ciudad) || null : null,
      creadoEn: academia.creadoEn.toISOString(),
      resumen: {
        ninosActivos: conteoNinos?.total ?? 0,
        equipos: conteoEquipos?.total ?? 0,
        familiasEnYako: familiasSet.size,
        familiasConPlus: 0,
      },
      cuenta: {
        estado,
        graciaHasta: academia.graciaHasta ?? null,
        diasRestantesGracia:
          estado === 'gracia' && academia.graciaHasta
            ? Math.max(0, diasHasta(hoy, academia.graciaHasta))
            : null,
        precioEspecial: academia.precioPorNino ?? null,
        precioBase: parametros.precioPorNino,
        precioEfectivo: estimado.precio,
        estimadoMes: estimado.cobrable ? estimado.total : 0,
        fechaSoloLectura: limiteSoloLectura,
        diasParaSoloLectura: limiteSoloLectura ? diasHasta(hoy, limiteSoloLectura) : null,
      },
      dirige,
      facturas: listaFacturas.map((f) => ({
        id: f.id,
        anio: f.anio,
        mes: f.mes,
        cantidadNinos: f.cantidadNinos,
        precioUnitario: f.precioUnitario,
        total: f.total,
        venceEn: f.venceEn,
        estado: f.estado,
        pagadaEn: f.pagadaEn ? f.pagadaEn.toISOString() : null,
      })),
    };
  }

  /** Registra un pago manual de una factura de la academia y deja rastro en auditoría. */
  async registrarPago(academiaId: string, dto: RegistrarPagoAdminDto, actorId: string) {
    const academia = await this.obtenerAcademiaOBailar(academiaId);

    const [factura] = await this.db.db
      .select({
        id: facturas.id,
        academiaId: facturas.academiaId,
        anio: facturas.anio,
        mes: facturas.mes,
        total: facturas.total,
      })
      .from(facturas)
      .where(and(eq(facturas.id, dto.facturaId), eq(facturas.academiaId, academiaId)))
      .limit(1);

    if (!factura) {
      throw new NotFoundException('Factura no encontrada para esta academia');
    }

    const resultado = await this.facturacion.registrarPago({
      facturaId: dto.facturaId,
      monto: dto.monto,
      referencia: dto.referencia,
      medio: 'manual',
      usuarioId: actorId,
    });

    if (resultado.tipo === 'no_existe') {
      throw new NotFoundException('Factura no encontrada');
    }
    if (resultado.tipo === 'ya_pagada') {
      throw new ConflictException('Esta factura ya estaba pagada');
    }
    if (resultado.tipo === 'anulada') {
      throw new ConflictException('Esta factura está anulada');
    }
    if (resultado.tipo === 'referencia_repetida') {
      throw new ConflictException('Ya existe un pago registrado con esa misma referencia');
    }
    if (resultado.tipo === 'monto_insuficiente') {
      throw new BadRequestException(
        `El monto debe ser al menos ${formatearPesos(resultado.total)}`,
      );
    }
    if (resultado.tipo === 'datos_invalidos') {
      throw new BadRequestException('Revisa el monto y la referencia del pago');
    }

    await this.registrarCambio({
      usuarioId: actorId,
      accion: 'pago_registrado',
      entidad: 'academia',
      entidadId: academiaId,
      resumen: `Registró pago de ${formatearPesos(dto.monto)} de ${academia.nombre}`,
      detalle: {
        facturaId: dto.facturaId,
        anio: factura.anio,
        mes: factura.mes,
        monto: dto.monto,
        referencia: dto.referencia.trim(),
      },
    });

    return { ok: true, estadoCuenta: resultado.estado };
  }

  /** Extiende días de prueba o plazo de facturas pendientes de la academia. */
  async darMasDias(
    academiaId: string,
    dto: DarMasDiasAdminDto,
    actorId: string,
    hoy: string = hoyLocal(),
  ) {
    const academia = await this.obtenerAcademiaOBailar(academiaId);

    const [cuenta] = await this.db.db
      .select({
        estado: cuentasAcademia.estado,
        graciaHasta: cuentasAcademia.graciaHasta,
      })
      .from(cuentasAcademia)
      .where(eq(cuentasAcademia.academiaId, academiaId))
      .limit(1);

    if (!cuenta) {
      throw new NotFoundException('Cuenta de facturación no encontrada');
    }

    const pendientes = await this.db.db
      .select({ id: facturas.id, venceEn: facturas.venceEn })
      .from(facturas)
      .where(and(eq(facturas.academiaId, academiaId), eq(facturas.estado, 'pendiente')));

    let nuevaFecha: string | null = null;

    if (pendientes.length > 0) {
      // Extiende el vencimiento de las facturas pendientes a partir de la fecha mayor entre venceEn y hoy.
      await this.db.db.transaction(async (tx) => {
        for (const f of pendientes) {
          const base = f.venceEn >= hoy ? f.venceEn : hoy;
          const actualizada = sumarDias(base, dto.dias);
          nuevaFecha = actualizada;
          await tx.update(facturas).set({ venceEn: actualizada }).where(eq(facturas.id, f.id));
        }
      });
      await this.facturacion.actualizarEstados(hoy, academiaId);
    } else {
      const base = cuenta.graciaHasta && cuenta.graciaHasta >= hoy ? cuenta.graciaHasta : hoy;
      nuevaFecha = sumarDias(base, dto.dias);
      const nuevoEstado: EstadoCuenta = cuenta.estado === 'exenta' ? 'exenta' : 'gracia';

      await this.db.db
        .update(cuentasAcademia)
        .set({
          estado: nuevoEstado,
          graciaHasta: nuevaFecha,
          actualizadoEn: new Date(),
        })
        .where(eq(cuentasAcademia.academiaId, academiaId));
      await this.cache?.invalidar(claveSoloLectura(academiaId));
    }

    const estadoActual = await this.facturacion.estadoDe(academiaId);

    await this.registrarCambio({
      usuarioId: actorId,
      accion: 'dias_otorgados',
      entidad: 'academia',
      entidadId: academiaId,
      resumen: `Dio ${dto.dias} ${dto.dias === 1 ? 'día más' : 'días más'} a ${academia.nombre}`,
      detalle: {
        dias: dto.dias,
        motivo: dto.motivo?.trim() || null,
        nuevaFecha,
      },
    });

    return {
      ok: true,
      estadoCuenta: estadoActual.estado,
      graciaHasta: estadoActual.graciaHasta,
      nuevaFecha,
    };
  }

  /** Cambia el precio especial por niño o marca/desmarca la cuenta como exenta. */
  async cambiarPrecio(
    academiaId: string,
    dto: CambiarPrecioAdminDto,
    actorId: string,
    hoy: string = hoyLocal(),
  ) {
    const academia = await this.obtenerAcademiaOBailar(academiaId);

    const [cuenta] = await this.db.db
      .select({
        estado: cuentasAcademia.estado,
        precioPorNino: cuentasAcademia.precioPorNino,
      })
      .from(cuentasAcademia)
      .where(eq(cuentasAcademia.academiaId, academiaId))
      .limit(1);

    if (!cuenta) {
      throw new NotFoundException('Cuenta de facturación no encontrada');
    }

    if (dto.precioPorNino === undefined && dto.exenta === undefined) {
      throw new BadRequestException('Indica el precio por niño o si la cuenta es exenta');
    }

    const nuevoPrecio = dto.precioPorNino === undefined ? cuenta.precioPorNino : dto.precioPorNino;
    const cambioExenta = dto.exenta !== undefined;

    await this.db.db
      .update(cuentasAcademia)
      .set({
        precioPorNino: nuevoPrecio,
        ...(cambioExenta
          ? {
              estado: dto.exenta ? 'exenta' : cuenta.estado === 'exenta' ? 'al_dia' : cuenta.estado,
            }
          : {}),
        actualizadoEn: new Date(),
      })
      .where(eq(cuentasAcademia.academiaId, academiaId));

    if (cambioExenta && !dto.exenta) {
      await this.facturacion.actualizarEstados(hoy, academiaId);
    } else if (cambioExenta && dto.exenta) {
      await this.cache?.invalidar(claveSoloLectura(academiaId));
    }

    const partesResumen: string[] = [];
    if (dto.precioPorNino !== undefined) {
      partesResumen.push(
        dto.precioPorNino === null
          ? 'restauró el precio estándar'
          : `cambió el precio a ${formatearPesos(dto.precioPorNino)} por niño`,
      );
    }
    if (dto.exenta === true) partesResumen.push('la marcó como exenta (no paga)');
    if (dto.exenta === false) partesResumen.push('quitó la exención de cobro');

    const resumen = `${partesResumen[0] ? partesResumen[0][0].toUpperCase() + partesResumen[0].slice(1) : 'Actualizó tarifa'}${partesResumen.length > 1 ? ` y ${partesResumen.slice(1).join(', ')}` : ''} en ${academia.nombre}`;

    await this.registrarCambio({
      usuarioId: actorId,
      accion: 'precio_actualizado',
      entidad: 'academia',
      entidadId: academiaId,
      resumen,
      detalle: {
        precioAnterior: cuenta.precioPorNino,
        precioNuevo: nuevoPrecio,
        exenta: dto.exenta ?? cuenta.estado === 'exenta',
      },
    });

    const estadoActual = await this.facturacion.estadoDe(academiaId);

    return {
      ok: true,
      precioPorNino: nuevoPrecio,
      estadoCuenta: estadoActual.estado,
    };
  }

  /** Pantalla L — Quién administra Yako y últimos cambios de auditoría. */
  async acceso() {
    const envIds = this.config.get('YAKO_SUPERADMINS') ?? [];

    const [filasDb, filasCambios] = await Promise.all([
      this.db.db
        .select({
          usuarioId: superadmins.usuarioId,
          nombre: usuarios.nombre,
          creadoEn: superadmins.creadoEn,
          agregadoPor: superadmins.agregadoPor,
        })
        .from(superadmins)
        .innerJoin(usuarios, eq(usuarios.id, superadmins.usuarioId))
        .where(isNull(superadmins.revocadoEn))
        .orderBy(asc(superadmins.creadoEn)),
      this.db.db
        .select({
          id: adminCambios.id,
          usuarioId: adminCambios.usuarioId,
          actorNombre: usuarios.nombre,
          accion: adminCambios.accion,
          entidad: adminCambios.entidad,
          entidadId: adminCambios.entidadId,
          resumen: adminCambios.resumen,
          creadoEn: adminCambios.creadoEn,
        })
        .from(adminCambios)
        .leftJoin(usuarios, eq(usuarios.id, adminCambios.usuarioId))
        .orderBy(desc(adminCambios.creadoEn))
        .limit(50),
    ]);

    const idsEnv = new Set(envIds);
    const idsFaltantes = envIds.filter((id) => !filasDb.some((f) => f.usuarioId === id));

    const usuariosEnv = idsFaltantes.length
      ? await this.db.db
          .select({ id: usuarios.id, nombre: usuarios.nombre, creadoEn: usuarios.creadoEn })
          .from(usuarios)
          .where(inArray(usuarios.id, idsFaltantes))
      : [];

    const administradores = [
      ...usuariosEnv.map((u) => ({
        usuarioId: u.id,
        nombre: u.nombre,
        desdeEnv: true,
        creadoEn: u.creadoEn.toISOString(),
      })),
      ...filasDb.map((f) => ({
        usuarioId: f.usuarioId,
        nombre: f.nombre,
        desdeEnv: idsEnv.has(f.usuarioId),
        creadoEn: f.creadoEn.toISOString(),
      })),
    ];

    return {
      administradores,
      cambios: filasCambios.map((c) => ({
        id: c.id,
        actorNombre: c.actorNombre ?? 'Sistema',
        accion: c.accion,
        entidad: c.entidad,
        entidadId: c.entidadId,
        resumen: c.resumen,
        creadoEn: c.creadoEn.toISOString(),
      })),
    };
  }

  /** Agrega una persona al equipo que administra Yako. */
  async agregarSuperadmin(dto: AgregarSuperadminDto, actorId: string) {
    if (!dto.usuarioId && !dto.celular) {
      throw new BadRequestException('Indica el identificador o el celular de la persona');
    }

    let objetivo: { id: string; nombre: string } | undefined;

    if (dto.usuarioId) {
      const [u] = await this.db.db
        .select({ id: usuarios.id, nombre: usuarios.nombre })
        .from(usuarios)
        .where(eq(usuarios.id, dto.usuarioId))
        .limit(1);
      objetivo = u;
    } else if (dto.celular) {
      const digitos = normalizarDigitos(dto.celular);
      if (digitos.length < 7) {
        throw new BadRequestException('Escribe un número de celular válido');
      }
      const variantes = new Set([digitos, `+${digitos}`]);
      if (digitos.length === 10 && digitos.startsWith('3')) {
        variantes.add(`57${digitos}`);
        variantes.add(`+57${digitos}`);
      }

      const [porIdentidad] = await this.db.db
        .select({ id: usuarios.id, nombre: usuarios.nombre })
        .from(identidadesUsuario)
        .innerJoin(usuarios, eq(usuarios.id, identidadesUsuario.usuarioId))
        .where(
          and(
            eq(identidadesUsuario.canal, 'whatsapp'),
            inArray(identidadesUsuario.canalUserId, [...variantes]),
          ),
        )
        .limit(1);

      if (porIdentidad) {
        objetivo = porIdentidad;
      } else {
        const [porPersonal] = await this.db.db
          .select({ id: usuarios.id, nombre: usuarios.nombre })
          .from(academiaPersonal)
          .innerJoin(usuarios, eq(usuarios.id, academiaPersonal.usuarioId))
          .where(inArray(academiaPersonal.celular, [...variantes]))
          .limit(1);
        objetivo = porPersonal;
      }
    }

    if (!objetivo) {
      throw new NotFoundException('No encontré ninguna cuenta de Yako con ese dato');
    }

    if (await this.esSuperadmin(objetivo.id)) {
      throw new ConflictException('Esta persona ya administra Yako');
    }

    await this.db.db
      .insert(superadmins)
      .values({
        usuarioId: objetivo.id,
        agregadoPor: actorId,
        revocadoEn: null,
      })
      .onConflictDoUpdate({
        target: superadmins.usuarioId,
        set: {
          agregadoPor: actorId,
          revocadoEn: null,
          creadoEn: new Date(),
        },
      });

    await this.registrarCambio({
      usuarioId: actorId,
      accion: 'superadmin_agregado',
      entidad: 'superadmin',
      entidadId: objetivo.id,
      resumen: `Agregó a ${objetivo.nombre} al equipo que administra Yako`,
    });

    return {
      ok: true,
      administrador: {
        usuarioId: objetivo.id,
        nombre: objetivo.nombre,
        desdeEnv: this.esSuperadminPorEnv(objetivo.id),
      },
    };
  }

  /** Revoca el acceso de administración de una persona. */
  async revocarSuperadmin(usuarioId: string, actorId: string) {
    if (!UUID.test(usuarioId)) {
      throw new NotFoundException('Administrador no encontrado');
    }
    if (usuarioId === actorId) {
      throw new BadRequestException('No puedes quitarte el acceso a ti mismo');
    }
    if (this.esSuperadminPorEnv(usuarioId)) {
      throw new ConflictException(
        'Esta persona está configurada en el entorno del servidor y no se puede quitar desde aquí',
      );
    }

    const [objetivo] = await this.db.db
      .select({ usuarioId: superadmins.usuarioId, nombre: usuarios.nombre })
      .from(superadmins)
      .innerJoin(usuarios, eq(usuarios.id, superadmins.usuarioId))
      .where(and(eq(superadmins.usuarioId, usuarioId), isNull(superadmins.revocadoEn)))
      .limit(1);

    if (!objetivo) {
      throw new NotFoundException('Administrador no encontrado');
    }

    await this.db.db
      .update(superadmins)
      .set({ revocadoEn: new Date() })
      .where(eq(superadmins.usuarioId, usuarioId));

    await this.registrarCambio({
      usuarioId: actorId,
      accion: 'superadmin_revocado',
      entidad: 'superadmin',
      entidadId: usuarioId,
      resumen: `Quitó el acceso de administración a ${objetivo.nombre}`,
    });

    return { ok: true };
  }

  private async obtenerAcademiaOBailar(
    academiaId: string,
  ): Promise<{ id: string; nombre: string }> {
    if (!UUID.test(academiaId)) {
      throw new NotFoundException('Academia no encontrada');
    }
    const [fila] = await this.db.db
      .select({ id: academias.id, nombre: academias.nombre })
      .from(academias)
      .where(and(eq(academias.id, academiaId), soloAcademias()))
      .limit(1);

    if (!fila) {
      throw new NotFoundException('Academia no encontrada');
    }
    return fila;
  }

  private async buscarDirector(
    academiaId: string,
  ): Promise<{ nombre: string; celular: string | null } | null> {
    const [personalAdmin] = await this.db.db
      .select({
        nombre: academiaPersonal.nombre,
        celular: academiaPersonal.celular,
        usuarioId: academiaPersonal.usuarioId,
      })
      .from(academiaPersonal)
      .where(
        and(
          eq(academiaPersonal.academiaId, academiaId),
          eq(academiaPersonal.rolBase, 'admin'),
          eq(academiaPersonal.estado, 'activo'),
        ),
      )
      .orderBy(asc(academiaPersonal.creadoEn))
      .limit(1);

    if (personalAdmin) {
      let celular = personalAdmin.celular;
      if (!celular && personalAdmin.usuarioId) {
        celular = await this.whatsappDeUsuario(personalAdmin.usuarioId);
      }
      return { nombre: personalAdmin.nombre, celular };
    }

    const [usuarioAdmin] = await this.db.db
      .select({
        usuarioId: usuarios.id,
        nombre: usuarios.nombre,
      })
      .from(usuariosEquipos)
      .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
      .innerJoin(usuarios, eq(usuarios.id, usuariosEquipos.usuarioId))
      .where(and(eq(equipos.academiaId, academiaId), eq(usuariosEquipos.rol, 'admin')))
      .orderBy(asc(usuariosEquipos.creadoEn))
      .limit(1);

    if (!usuarioAdmin) return null;

    const celular = await this.whatsappDeUsuario(usuarioAdmin.usuarioId);
    return { nombre: usuarioAdmin.nombre, celular };
  }

  private async whatsappDeUsuario(usuarioId: string): Promise<string | null> {
    const [idWa] = await this.db.db
      .select({ canalUserId: identidadesUsuario.canalUserId })
      .from(identidadesUsuario)
      .where(
        and(eq(identidadesUsuario.usuarioId, usuarioId), eq(identidadesUsuario.canal, 'whatsapp')),
      )
      .limit(1);

    if (!idWa) return null;
    const digitos = normalizarDigitos(idWa.canalUserId);
    return digitos ? `+${digitos}` : null;
  }
}
