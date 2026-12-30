import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { AdminService } from '../api/admin.service';
import type { SesionActiva } from '../api/sesiones.service';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import {
  acudientesContacto,
  eventos,
  familiasEquipo,
  jugadores,
  pagosFamilia,
  partidos,
  personas,
  planesNino,
  referidosFamilia,
  usuarios,
} from '../db/schema';
import { hoyLocal } from '../partidos/fechas';
import {
  calcularNuevaVigencia,
  calcularProgresoReferidos,
  resolverPlanEfectivo,
  type PeriodoPlan,
} from './planes';
import type {
  RechazarPagoFamiliaAdminDto,
  RegalarDiasFamiliaAdminDto,
  ReportarPagoFamiliaDto,
} from './planes-familia.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Servicio central de planes familiares (Freemium $0 + 1er partido abierto,
 * cobro Fase 1 por Nequi aprobado en `/admin/familias` y referidos de +1 mes gratis
 * por cada 5 familias invitadas que paguen).
 */
@Injectable()
export class PlanesFamiliaService {
  constructor(
    private readonly db: DbService,
    private readonly config: TypedConfigService,
    private readonly admin: AdminService,
  ) {}

  /** Precios y reglas leídos desde `.env` (nunca quemados en el panel). */
  tarifasPublicas() {
    return {
      partidosCompletosGratis: this.config.get('YAKO_FAMILIA_PARTIDOS_COMPLETOS_GRATIS'),
      referidosParaMesGratis: this.config.get('YAKO_REFERIDOS_PARA_MES_GRATIS'),
      periodoPorDefecto: 'anual' as const,
      jugador: {
        mes: this.config.get('YAKO_JUGADOR_MES'),
        anio: this.config.get('YAKO_JUGADOR_ANIO'),
      },
      equipo: {
        mes: this.config.get('YAKO_EQUIPO_MES'),
        anio: this.config.get('YAKO_EQUIPO_ANIO'),
      },
      plus: {
        mes: this.config.get('YAKO_PLUS_MES'),
        anio: this.config.get('YAKO_PLUS_ANIO'),
      },
      nequi: {
        numero: this.config.get('YAKO_NEQUI_NUMERO') ?? null,
        titular: this.config.get('YAKO_NEQUI_TITULAR'),
      },
    };
  }

  private montoOficial(plan: 'jugador' | 'equipo', periodo: PeriodoPlan): number {
    if (plan === 'jugador') {
      return periodo === 'anual'
        ? this.config.get('YAKO_JUGADOR_ANIO')
        : this.config.get('YAKO_JUGADOR_MES');
    }
    return periodo === 'anual'
      ? this.config.get('YAKO_EQUIPO_ANIO')
      : this.config.get('YAKO_EQUIPO_MES');
  }

  /** Verifica que el usuario sea familia confirmada del niño. */
  private async exigirFamiliaDeNino(sesion: SesionActiva, personaId: string) {
    if (sesion.invitadoId) {
      throw new ForbiddenException('Las cuentas invitadas no pueden gestionar planes');
    }

    const [[persona], enEquipo, enAcademia] = await Promise.all([
      this.db.db
        .select({ id: personas.id, nombre: personas.nombre })
        .from(personas)
        .where(eq(personas.id, personaId))
        .limit(1),
      this.db.db
        .select({ id: familiasEquipo.id })
        .from(familiasEquipo)
        .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
        .where(
          and(
            eq(jugadores.personaId, personaId),
            eq(jugadores.activo, true),
            eq(familiasEquipo.usuarioId, sesion.usuarioId),
            eq(familiasEquipo.estado, 'confirmada'),
          ),
        )
        .limit(1),
      this.db.db
        .select({ id: acudientesContacto.id })
        .from(acudientesContacto)
        .where(
          and(
            eq(acudientesContacto.personaId, personaId),
            eq(acudientesContacto.usuarioId, sesion.usuarioId),
          ),
        )
        .limit(1),
    ]);

    if (!persona || (enEquipo.length === 0 && enAcademia.length === 0)) {
      throw new NotFoundException('Niño no encontrado');
    }

    return persona;
  }

  /** Cuántos partidos distintos ya tienen eventos registrados para las fichas de este niño. */
  async partidosRegistradosDe(personaId: string, excluirPartidoId?: string): Promise<number> {
    const [fila] = await this.db.db
      .select({ total: sql<number>`count(distinct ${eventos.partidoId})::int` })
      .from(eventos)
      .innerJoin(jugadores, eq(jugadores.id, eventos.jugadorId))
      .innerJoin(partidos, eq(partidos.id, eventos.partidoId))
      .where(
        and(
          eq(jugadores.personaId, personaId),
          isNull(eventos.eliminadoEn),
          excluirPartidoId ? ne(eventos.partidoId, excluirPartidoId) : undefined,
        ),
      );
    return fila?.total ?? 0;
  }

  /**
   * Estado efectivo Freemium de una familia en un partido en vivo:
   * - Excluye el partido en curso al contar partidos previos para que todo el 1er partido quede abierto.
   * - Devuelve el mejor nivel entre los hijos del usuario en ese equipo.
   */
  async estadoFamiliaEnPartido(
    usuarioId: string,
    equipoId: string,
    partidoId: string,
    hoy: string = hoyLocal(),
  ): Promise<{
    nivelEfectivo: 'gratis' | 'jugador' | 'equipo';
    primerPartidoAbierto: boolean;
    jugadorIdPlan: string | null;
  }> {
    const hijos = await this.db.db
      .select({
        jugadorId: jugadores.id,
        personaId: jugadores.personaId,
        plan: planesNino.plan,
        vigenteHasta: planesNino.vigenteHasta,
      })
      .from(familiasEquipo)
      .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
      .leftJoin(planesNino, eq(planesNino.personaId, jugadores.personaId))
      .where(
        and(
          eq(familiasEquipo.equipoId, equipoId),
          eq(familiasEquipo.usuarioId, usuarioId),
          eq(familiasEquipo.estado, 'confirmada'),
          eq(jugadores.activo, true),
        ),
      );

    if (hijos.length === 0) {
      // Dueño sin hijo propio registrado en el equipo: conserva acceso completo de administración del equipo.
      return { nivelEfectivo: 'equipo', primerPartidoAbierto: false, jugadorIdPlan: null };
    }

    const partidosCompletosGratis = this.config.get('YAKO_FAMILIA_PARTIDOS_COMPLETOS_GRATIS');
    let mejorNivel: 'gratis' | 'jugador' | 'equipo' = 'gratis';
    let primerPartidoAbierto = false;
    const jugadorIdPlan = hijos[0].jugadorId;

    for (const h of hijos) {
      if (!h.personaId) continue;
      const previos = await this.partidosRegistradosDe(h.personaId, partidoId);
      const ef = resolverPlanEfectivo({
        planGuardado: h.plan ?? null,
        vigenteHasta: h.vigenteHasta ?? null,
        partidosRegistrados: previos,
        partidosCompletosGratis,
        hoy,
      });
      if (ef.primerPartidoAbierto) primerPartidoAbierto = true;
      if (ef.nivel === 'equipo') {
        mejorNivel = 'equipo';
      } else if (ef.nivel === 'jugador' && mejorNivel === 'gratis') {
        mejorNivel = 'jugador';
      }
    }

    return { nivelEfectivo: mejorNivel, primerPartidoAbierto, jugadorIdPlan };
  }

  /** Estado efectivo del plan para un niño (usado por la pantalla de plan y por PartidoVivo). */
  async estadoEfectivoDe(personaId: string, hoy: string = hoyLocal()) {
    const [[planRow], partidosUsados] = await Promise.all([
      this.db.db.select().from(planesNino).where(eq(planesNino.personaId, personaId)).limit(1),
      this.partidosRegistradosDe(personaId),
    ]);

    const partidosCompletosGratis = this.config.get('YAKO_FAMILIA_PARTIDOS_COMPLETOS_GRATIS');
    const efectivo = resolverPlanEfectivo({
      planGuardado: planRow?.plan ?? null,
      vigenteHasta: planRow?.vigenteHasta ?? null,
      partidosRegistrados: partidosUsados,
      partidosCompletosGratis,
      hoy,
    });

    return {
      ...efectivo,
      planGuardado: planRow?.plan ?? 'gratis',
      periodo: planRow?.periodo ?? null,
      mesesReferidosAcumulados: planRow?.mesesReferidosAcumulados ?? 0,
      partidosUsados,
      partidosCompletosGratis,
    };
  }

  /** Pantalla de plan y pago Nequi del niño + progreso de referidos de la familia. */
  async obtenerPlanNino(sesion: SesionActiva, personaId: string, hoy: string = hoyLocal()) {
    const persona = await this.exigirFamiliaDeNino(sesion, personaId);
    const [estado, pagos, referidosRows] = await Promise.all([
      this.estadoEfectivoDe(personaId, hoy),
      this.db.db
        .select()
        .from(pagosFamilia)
        .where(eq(pagosFamilia.personaId, personaId))
        .orderBy(desc(pagosFamilia.creadoEn))
        .limit(10),
      this.db.db
        .select({
          pagoAprobadoId: referidosFamilia.pagoAprobadoId,
        })
        .from(referidosFamilia)
        .where(eq(referidosFamilia.referidorUsuarioId, sesion.usuarioId)),
    ]);

    const umbral = this.config.get('YAKO_REFERIDOS_PARA_MES_GRATIS');
    const referidos = calcularProgresoReferidos({
      registrados: referidosRows.length,
      pagados: referidosRows.filter((r) => r.pagoAprobadoId !== null).length,
      umbral,
    });

    return {
      nino: { personaId: persona.id, nombre: persona.nombre },
      estado,
      tarifas: this.tarifasPublicas(),
      referidos,
      pagos: pagos.map((p) => ({
        id: p.id,
        plan: p.plan,
        periodo: p.periodo,
        monto: p.monto,
        medio: p.medio,
        referencia: p.referencia,
        estado: p.estado,
        motivoRechazo: p.motivoRechazo,
        vigenteDesde: p.vigenteDesde,
        vigenteHasta: p.vigenteHasta,
        creadoEn: p.creadoEn.toISOString(),
      })),
    };
  }

  /** La familia reporta un pago por Nequi (queda `pendiente` hasta aprobación en `/admin/familias`). */
  async reportarPagoNequi(
    sesion: SesionActiva,
    personaId: string,
    dto: ReportarPagoFamiliaDto,
    hoy: string = hoyLocal(),
  ) {
    await this.exigirFamiliaDeNino(sesion, personaId);
    const monto = this.montoOficial(dto.plan, dto.periodo);

    const [creado] = await this.db.db
      .insert(pagosFamilia)
      .values({
        personaId,
        usuarioId: sesion.usuarioId,
        plan: dto.plan,
        periodo: dto.periodo,
        monto,
        medio: 'nequi',
        referencia: dto.referencia.trim(),
        estado: 'pendiente',
      })
      .returning();

    const planActualizado = await this.obtenerPlanNino(sesion, personaId, hoy);
    return { pagoId: creado.id, ...planActualizado };
  }

  // ---- Entrega C: Administración `/api/v1/admin/familias` (sin nombres ni datos de niños) ----

  async panelAdminFamilias(hoy: string = hoyLocal()) {
    const [pendientesDb, planesDb, [{ totalPagados }], [{ mesesReferidos }]] = await Promise.all([
      this.db.db
        .select({
          id: pagosFamilia.id,
          personaId: pagosFamilia.personaId,
          plan: pagosFamilia.plan,
          periodo: pagosFamilia.periodo,
          monto: pagosFamilia.monto,
          medio: pagosFamilia.medio,
          referencia: pagosFamilia.referencia,
          creadoEn: pagosFamilia.creadoEn,
          acudienteNombre: usuarios.nombre,
        })
        .from(pagosFamilia)
        .leftJoin(usuarios, eq(usuarios.id, pagosFamilia.usuarioId))
        .where(eq(pagosFamilia.estado, 'pendiente'))
        .orderBy(desc(pagosFamilia.creadoEn)),
      this.db.db
        .select({
          personaId: planesNino.personaId,
          plan: planesNino.plan,
          periodo: planesNino.periodo,
          vigenteHasta: planesNino.vigenteHasta,
          mesesReferidosAcumulados: planesNino.mesesReferidosAcumulados,
          actualizadoEn: planesNino.actualizadoEn,
          acudienteNombre: usuarios.nombre,
        })
        .from(planesNino)
        .leftJoin(usuarios, eq(usuarios.id, planesNino.actualizadoPor))
        .orderBy(desc(planesNino.actualizadoEn))
        .limit(100),
      this.db.db
        .select({ totalPagados: count() })
        .from(pagosFamilia)
        .where(eq(pagosFamilia.estado, 'aprobado')),
      this.db.db
        .select({
          mesesReferidos: sql<number>`coalesce(sum(${planesNino.mesesReferidosAcumulados}), 0)::int`,
        })
        .from(planesNino),
    ]);

    const suscripciones = planesDb.map((p) => {
      const activo = Boolean(p.vigenteHasta && p.vigenteHasta >= hoy && p.plan !== 'gratis');
      const vencido = Boolean(p.vigenteHasta && p.vigenteHasta < hoy);
      return {
        personaId: p.personaId,
        acudienteNombre: p.acudienteNombre ?? 'Familia',
        plan: p.plan,
        periodo: p.periodo,
        vigenteHasta: p.vigenteHasta,
        estado: activo ? ('activo' as const) : vencido ? ('vencido' as const) : ('gratis' as const),
        mesesReferidosAcumulados: p.mesesReferidosAcumulados,
      };
    });

    return {
      resumen: {
        pagosPendientes: pendientesDb.length,
        planesActivos: suscripciones.filter((s) => s.estado === 'activo').length,
        planesVencidos: suscripciones.filter((s) => s.estado === 'vencido').length,
        totalPagosAprobados: totalPagados,
        mesesReferidosAcreditados: mesesReferidos,
      },
      pagosPendientes: pendientesDb.map((p) => ({
        id: p.id,
        personaId: p.personaId,
        acudienteNombre: p.acudienteNombre ?? 'Familia',
        plan: p.plan,
        periodo: p.periodo,
        monto: p.monto,
        medio: p.medio,
        referencia: p.referencia,
        creadoEn: p.creadoEn.toISOString(),
      })),
      suscripciones,
    };
  }

  /** Aprueba un pago Nequi en 1 clic, extiende la vigencia y acredita referidos si aplica. */
  async aprobarPagoAdmin(pagoId: string, actorId: string, hoy: string = hoyLocal()) {
    if (!UUID.test(pagoId)) throw new NotFoundException('Pago no encontrado');

    const resultado = await this.db.db.transaction(async (tx) => {
      const [pago] = await tx
        .select()
        .from(pagosFamilia)
        .where(eq(pagosFamilia.id, pagoId))
        .limit(1);
      if (!pago) throw new NotFoundException('Pago no encontrado');
      if (pago.estado !== 'pendiente') {
        throw new ConflictException('Este pago ya fue revisado');
      }

      const [planActual] = await tx
        .select()
        .from(planesNino)
        .where(eq(planesNino.personaId, pago.personaId))
        .limit(1);

      const { vigenteDesde, vigenteHasta } = calcularNuevaVigencia({
        vigenteHastaActual: planActual?.vigenteHasta ?? null,
        periodo: pago.periodo,
        hoy,
      });

      await tx
        .update(pagosFamilia)
        .set({
          estado: 'aprobado',
          vigenteDesde,
          vigenteHasta,
          revisadoPor: actorId,
          revisadoEn: new Date(),
        })
        .where(eq(pagosFamilia.id, pagoId));

      const planDestino = pago.plan === 'equipo' ? 'equipo' : 'jugador';
      await tx
        .insert(planesNino)
        .values({
          personaId: pago.personaId,
          plan: planDestino,
          gratisDesde: planActual?.gratisDesde ?? hoy,
          gratisHasta: planActual?.gratisHasta ?? hoy,
          vigenteHasta,
          periodo: pago.periodo,
          actualizadoPor: pago.usuarioId ?? actorId,
          actualizadoEn: new Date(),
        })
        .onConflictDoUpdate({
          target: planesNino.personaId,
          set: {
            plan: planDestino,
            vigenteHasta,
            periodo: pago.periodo,
            actualizadoEn: new Date(),
          },
        });

      // Acreditar referido: +1 mes gratis por cada N (5) familias invitadas que paguen.
      let mesReferidoAcreditado = false;
      const [ref] = await tx
        .select()
        .from(referidosFamilia)
        .where(
          and(
            eq(referidosFamilia.referidoPersonaId, pago.personaId),
            isNull(referidosFamilia.pagoAprobadoId),
          ),
        )
        .limit(1);

      if (ref) {
        await tx
          .update(referidosFamilia)
          .set({ pagoAprobadoId: pagoId, pagadoEn: new Date() })
          .where(eq(referidosFamilia.id, ref.id));

        const umbral = this.config.get('YAKO_REFERIDOS_PARA_MES_GRATIS');
        const sinAcreditar = await tx
          .select({ id: referidosFamilia.id })
          .from(referidosFamilia)
          .where(
            and(
              eq(referidosFamilia.referidorUsuarioId, ref.referidorUsuarioId),
              sql`${referidosFamilia.pagoAprobadoId} is not null`,
              isNull(referidosFamilia.acreditadoEn),
            ),
          )
          .limit(umbral);

        if (sinAcreditar.length >= umbral) {
          const [hijoReferidor] = await tx
            .select({ personaId: jugadores.personaId })
            .from(familiasEquipo)
            .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
            .where(
              and(
                eq(familiasEquipo.usuarioId, ref.referidorUsuarioId),
                eq(familiasEquipo.estado, 'confirmada'),
                eq(jugadores.activo, true),
              ),
            )
            .limit(1);

          if (hijoReferidor?.personaId) {
            const [planRef] = await tx
              .select()
              .from(planesNino)
              .where(eq(planesNino.personaId, hijoReferidor.personaId))
              .limit(1);

            const ext = calcularNuevaVigencia({
              vigenteHastaActual: planRef?.vigenteHasta ?? null,
              diasExtra: 30,
              hoy,
            });
            const planParaRef = planRef?.plan === 'equipo' ? 'equipo' : 'jugador';

            await tx
              .insert(planesNino)
              .values({
                personaId: hijoReferidor.personaId,
                plan: planParaRef,
                gratisDesde: planRef?.gratisDesde ?? hoy,
                gratisHasta: planRef?.gratisHasta ?? hoy,
                vigenteHasta: ext.vigenteHasta,
                periodo: planRef?.periodo ?? 'mensual',
                mesesReferidosAcumulados: (planRef?.mesesReferidosAcumulados ?? 0) + 1,
                actualizadoPor: actorId,
                actualizadoEn: new Date(),
              })
              .onConflictDoUpdate({
                target: planesNino.personaId,
                set: {
                  plan: planParaRef,
                  vigenteHasta: ext.vigenteHasta,
                  mesesReferidosAcumulados: sql`${planesNino.mesesReferidosAcumulados} + 1`,
                  actualizadoEn: new Date(),
                },
              });

            await tx
              .update(referidosFamilia)
              .set({ acreditadoEn: new Date() })
              .where(
                inArray(
                  referidosFamilia.id,
                  sinAcreditar.map((s) => s.id),
                ),
              );
            mesReferidoAcreditado = true;
          }
        }
      }

      return { pago, vigenteDesde, vigenteHasta, mesReferidoAcreditado };
    });

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'pago_familia_aprobado',
      entidad: 'pago_familia',
      entidadId: pagoId,
      resumen: `Aprobó pago Nequi (${resultado.pago.plan} ${resultado.pago.periodo}, $${resultado.pago.monto})`,
      detalle: {
        vigenteHasta: resultado.vigenteHasta,
        mesReferidoAcreditado: resultado.mesReferidoAcreditado,
      },
    });

    return {
      ok: true,
      vigenteDesde: resultado.vigenteDesde,
      vigenteHasta: resultado.vigenteHasta,
      mesReferidoAcreditado: resultado.mesReferidoAcreditado,
    };
  }

  /** Rechaza un comprobante Nequi con motivo visible para la familia. */
  async rechazarPagoAdmin(pagoId: string, dto: RechazarPagoFamiliaAdminDto, actorId: string) {
    if (!UUID.test(pagoId)) throw new NotFoundException('Pago no encontrado');
    const [pago] = await this.db.db
      .select()
      .from(pagosFamilia)
      .where(eq(pagosFamilia.id, pagoId))
      .limit(1);
    if (!pago) throw new NotFoundException('Pago no encontrado');
    if (pago.estado !== 'pendiente') {
      throw new ConflictException('Este pago ya fue revisado');
    }

    await this.db.db
      .update(pagosFamilia)
      .set({
        estado: 'rechazado',
        motivoRechazo: dto.motivo.trim(),
        revisadoPor: actorId,
        revisadoEn: new Date(),
      })
      .where(eq(pagosFamilia.id, pagoId));

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'pago_familia_rechazado',
      entidad: 'pago_familia',
      entidadId: pagoId,
      resumen: `Rechazó pago de familia: ${dto.motivo.trim()}`,
    });

    return { ok: true };
  }

  /** Regala días a una familia desde `/admin/familias`. */
  async regalarDiasAdmin(
    personaId: string,
    dto: RegalarDiasFamiliaAdminDto,
    actorId: string,
    hoy: string = hoyLocal(),
  ) {
    if (!UUID.test(personaId)) throw new BadRequestException('Identificador no válido');

    const [planActual] = await this.db.db
      .select()
      .from(planesNino)
      .where(eq(planesNino.personaId, personaId))
      .limit(1);
    if (!planActual) throw new NotFoundException('Plan de familia no encontrado');

    const { vigenteHasta } = calcularNuevaVigencia({
      vigenteHastaActual: planActual.vigenteHasta,
      diasExtra: dto.dias,
      hoy,
    });
    const planDestino = dto.plan ?? (planActual.plan === 'equipo' ? 'equipo' : 'jugador');

    await this.db.db
      .update(planesNino)
      .set({
        plan: planDestino,
        vigenteHasta,
        actualizadoEn: new Date(),
      })
      .where(eq(planesNino.personaId, personaId));

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'familia_dias_regalados',
      entidad: 'plan_nino',
      entidadId: personaId,
      resumen: `Regaló ${dto.dias} días (${planDestino}) hasta ${vigenteHasta}`,
      detalle: { dias: dto.dias, motivo: dto.motivo ?? null },
    });

    return { ok: true, plan: planDestino, vigenteHasta };
  }

  /** Baja un plan pago a Gratis ($0) sin borrar ningún dato del niño. */
  async cancelarPlanAdmin(personaId: string, actorId: string) {
    if (!UUID.test(personaId)) throw new BadRequestException('Identificador no válido');
    const [planActual] = await this.db.db
      .select()
      .from(planesNino)
      .where(eq(planesNino.personaId, personaId))
      .limit(1);
    if (!planActual) throw new NotFoundException('Plan de familia no encontrado');

    await this.db.db
      .update(planesNino)
      .set({
        plan: 'gratis',
        vigenteHasta: null,
        actualizadoEn: new Date(),
      })
      .where(eq(planesNino.personaId, personaId));

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'familia_plan_cancelado',
      entidad: 'plan_nino',
      entidadId: personaId,
      resumen: 'Pasó el plan de familia a Gratis ($0)',
    });

    return { ok: true };
  }
}
