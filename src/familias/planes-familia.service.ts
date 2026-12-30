import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { AdminService } from '../api/admin.service';
import type { SesionActiva } from '../api/sesiones.service';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import {
  academias,
  acudientesContacto,
  equipos,
  eventos,
  familiasEquipo,
  jugadores,
  pagosFamilia,
  parametrosFacturacion,
  parametrosPlanesFamilia,
  partidos,
  personas,
  planesNino,
  rachaDias,
  referidosFamilia,
  usuarios,
} from '../db/schema';
import { leerParametros } from '../facturacion/cuentas.repo';
import { NotificadorService } from '../facturacion/notificador.service';
import { hoyLocal, sumarDias } from '../partidos/fechas';
import { PushService } from '../push/push.service';
import { leerParametrosPlanesFamilia } from './parametros-planes';
import { personasDelMismoNino, planVigenteDePersonas } from './plan-vigente';
import {
  calcularNuevaVigencia,
  calcularProgresoReferidos,
  resolverPlanEfectivo,
  type NivelPlanNino,
  type PeriodoPlan,
} from './planes';
import type {
  ActualizarPlanesAcademiaAdminDto,
  ActualizarPlanesFamiliaAdminDto,
  RechazarPagoFamiliaAdminDto,
  RegalarDiasFamiliaAdminDto,
  ReportarPagoFamiliaDto,
} from './planes-familia.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Servicio central de planes familiares (Freemium $0 + 1er partido abierto fijado por
 * `primerPartidoGratisId`, cobro Fase 1 por Nequi aprobado en `/admin/familias`,
 * referidos de +1 mes gratis por cada 5 familias invitadas que paguen y recordatorio 3 días antes).
 */
@Injectable()
export class PlanesFamiliaService {
  private readonly logger = new Logger(PlanesFamiliaService.name);

  constructor(
    private readonly db: DbService,
    private readonly config: TypedConfigService,
    private readonly admin: AdminService,
    private readonly notificador: NotificadorService,
    private readonly push: PushService,
  ) {}

  /** Precios y reglas leídos desde `/admin/planes` (con respaldo en `.env`, nunca quemados en el panel). */
  async tarifasPublicas() {
    const params = await leerParametrosPlanesFamilia(this.db.db, this.config);
    return {
      partidosCompletosGratis: params.partidosCompletosGratis,
      referidosParaMesGratis: params.referidosParaMesGratis,
      periodoPorDefecto: 'anual' as const,
      jugador: {
        mes: params.jugadorMes,
        anio: params.jugadorAnio,
      },
      equipo: {
        mes: params.equipoMes,
        anio: params.equipoAnio,
      },
      nequi: {
        numero: params.nequiNumero,
        titular: params.nequiTitular,
      },
    };
  }

  private async montoOficial(plan: 'jugador' | 'equipo', periodo: PeriodoPlan): Promise<number> {
    const params = await leerParametrosPlanesFamilia(this.db.db, this.config);
    if (plan === 'jugador') {
      return periodo === 'anual' ? params.jugadorAnio : params.jugadorMes;
    }
    return periodo === 'anual' ? params.equipoAnio : params.equipoMes;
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

  /** Fija el primer partido completo gratis de un niño (una sola vez, de forma atómica). */
  async fijarPrimerPartidoGratis(personaId: string, partidoId: string): Promise<void> {
    await this.db.db
      .update(planesNino)
      .set({ primerPartidoGratisId: partidoId })
      .where(and(eq(planesNino.personaId, personaId), isNull(planesNino.primerPartidoGratisId)));
  }

  /**
   * Fija el primer partido completo gratis para todos los niños activos del equipo
   * que aún no lo tenían fijado (al iniciar o cerrar un partido, sin depender de quién anotó).
   */
  async fijarPrimerPartidoEquipo(equipoId: string, partidoId: string): Promise<void> {
    const filas = await this.db.db
      .select({ personaId: jugadores.personaId })
      .from(jugadores)
      .where(and(eq(jugadores.equipoId, equipoId), eq(jugadores.activo, true)));
    const personaIds = [
      ...new Set(filas.map((f) => f.personaId).filter((id): id is string => id !== null)),
    ];
    if (personaIds.length === 0) return;

    await this.db.db
      .update(planesNino)
      .set({ primerPartidoGratisId: partidoId })
      .where(
        and(inArray(planesNino.personaId, personaIds), isNull(planesNino.primerPartidoGratisId)),
      );
  }

  /** Estado efectivo del plan para un niño (usado en pantalla de plan y racha). */
  async estadoEfectivoDe(personaId: string, hoy: string = hoyLocal()) {
    const [[planRow], vigentes, params] = await Promise.all([
      this.db.db.select().from(planesNino).where(eq(planesNino.personaId, personaId)).limit(1),
      planVigenteDePersonas(this.db.db, [personaId], hoy),
      leerParametrosPlanesFamilia(this.db.db, this.config),
    ]);

    const vigente = vigentes.get(personaId);
    const planActivo = vigente?.planActivo ?? null;
    const vigenteHasta = vigente?.vigenteHasta ?? null;
    const partidosCompletosGratis = params.partidosCompletosGratis;
    const partidosUsados = planRow?.primerPartidoGratisId ? 1 : 0;

    const efectivo = resolverPlanEfectivo({
      planGuardado: planActivo ?? 'gratis',
      vigenteHasta,
      partidosRegistrados: partidosUsados,
      partidosCompletosGratis,
      hoy,
    });

    return {
      ...efectivo,
      planGuardado: planActivo ?? planRow?.plan ?? 'gratis',
      periodo: planRow?.periodo ?? null,
      mesesReferidosAcumulados: planRow?.mesesReferidosAcumulados ?? 0,
      partidosUsados,
      partidosCompletosGratis,
    };
  }

  /**
   * Estado efectivo Freemium por niño en un partido en vivo:
   * - Sin hijos propios en el equipo (dueño sin hijo): queda en `gratis` (nunca gratis ilimitado).
   * - Cada hermano tiene su propio nivel en `nivelPorJugador`: pagar por uno no desbloquea al otro.
   * - El cupo del primer partido queda fijado en `primerPartidoGratisId`.
   */
  async estadoFamiliaEnPartido(
    usuarioId: string,
    equipoId: string,
    partidoId: string,
    hoy: string = hoyLocal(),
  ): Promise<{
    nivelEfectivo: NivelPlanNino;
    primerPartidoAbierto: boolean;
    jugadorIdPlan: string | null;
    nivelPorJugador: Record<string, NivelPlanNino>;
    primerPartidoPorJugador: Record<string, boolean>;
  }> {
    const hijos = await this.db.db
      .select({
        jugadorId: jugadores.id,
        personaId: jugadores.personaId,
        plan: planesNino.plan,
        vigenteHasta: planesNino.vigenteHasta,
        periodo: planesNino.periodo,
        primerPartidoGratisId: planesNino.primerPartidoGratisId,
        mesesReferidosAcumulados: planesNino.mesesReferidosAcumulados,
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
      return {
        nivelEfectivo: 'gratis',
        primerPartidoAbierto: false,
        jugadorIdPlan: null,
        nivelPorJugador: {},
        primerPartidoPorJugador: {},
      };
    }

    const params = await leerParametrosPlanesFamilia(this.db.db, this.config);
    const partidosCompletosGratis = params.partidosCompletosGratis;
    const personaIds = hijos.map((h) => h.personaId).filter((id): id is string => id !== null);
    const vigentes = await planVigenteDePersonas(this.db.db, personaIds, hoy);
    const nivelPorJugador: Record<string, NivelPlanNino> = {};
    const primerPartidoPorJugador: Record<string, boolean> = {};
    let mejorNivel: NivelPlanNino = 'gratis';
    let algunPrimerPartido = false;
    const jugadorIdPlan = hijos[0].jugadorId;

    for (const h of hijos) {
      if (!h.personaId) {
        nivelPorJugador[h.jugadorId] = 'gratis';
        primerPartidoPorJugador[h.jugadorId] = false;
        continue;
      }

      const vigente = vigentes.get(h.personaId);
      const planActivo = vigente?.planActivo ?? null;
      const vigenteHasta = vigente?.vigenteHasta ?? null;
      const esSuPrimerPartido =
        partidosCompletosGratis >= 1 &&
        (h.primerPartidoGratisId === null || h.primerPartidoGratisId === partidoId);

      const ef = resolverPlanEfectivo({
        planGuardado: planActivo ?? 'gratis',
        vigenteHasta,
        partidosRegistrados: esSuPrimerPartido ? 0 : partidosCompletosGratis,
        partidosCompletosGratis,
        hoy,
      });

      nivelPorJugador[h.jugadorId] = ef.nivel;
      primerPartidoPorJugador[h.jugadorId] = ef.primerPartidoAbierto;
      if (ef.primerPartidoAbierto) algunPrimerPartido = true;

      if (ef.nivel === 'equipo') {
        mejorNivel = 'equipo';
      } else if (ef.nivel === 'jugador' && mejorNivel === 'gratis') {
        mejorNivel = 'jugador';
      }
    }

    return {
      nivelEfectivo: mejorNivel,
      primerPartidoAbierto: algunPrimerPartido,
      jugadorIdPlan,
      nivelPorJugador,
      primerPartidoPorJugador,
    };
  }

  /** Evalúa si el niño objetivo de un evento tiene permiso para eventos pagos y fija su 1er partido gratis. */
  async verificarEventoEnPartido(entrada: {
    usuarioId: string;
    equipoId: string;
    partidoId: string;
    jugadorId?: string | null;
    hoy?: string;
  }): Promise<{
    permitido: boolean;
    nivel: NivelPlanNino;
    nivelEfectivo: NivelPlanNino;
    primerPartidoAbierto: boolean;
  }> {
    const { usuarioId, equipoId, partidoId, jugadorId, hoy = hoyLocal() } = entrada;
    const estado = await this.estadoFamiliaEnPartido(usuarioId, equipoId, partidoId, hoy);

    // Si el evento es para un hijo específico del usuario, se evalúa el plan de ESE hijo.
    const nivel =
      jugadorId && estado.nivelPorJugador[jugadorId]
        ? estado.nivelPorJugador[jugadorId]
        : estado.nivelEfectivo;

    if (nivel === 'gratis') {
      return {
        permitido: false,
        nivel,
        nivelEfectivo: estado.nivelEfectivo,
        primerPartidoAbierto: estado.primerPartidoAbierto,
      };
    }

    // Si usó el cupo del primer partido gratis, fijarlo en BD para este partido.
    if (jugadorId && estado.primerPartidoPorJugador[jugadorId]) {
      const [j] = await this.db.db
        .select({ personaId: jugadores.personaId })
        .from(jugadores)
        .where(eq(jugadores.id, jugadorId))
        .limit(1);
      if (j?.personaId) {
        await this.fijarPrimerPartidoGratis(j.personaId, partidoId);
      }
    }

    return {
      permitido: true,
      nivel,
      nivelEfectivo: estado.nivelEfectivo,
      primerPartidoAbierto: estado.primerPartidoAbierto,
    };
  }

  /** De esas fichas del mismo niño, las que son de quien entra: solo de ellas ve los pagos. */
  private async fichasPropias(usuarioId: string, personaIds: readonly string[]) {
    const ids = [...personaIds];
    const [enEquipo, enAcademia] = await Promise.all([
      this.db.db
        .select({ personaId: jugadores.personaId })
        .from(familiasEquipo)
        .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
        .where(
          and(
            inArray(jugadores.personaId, ids),
            eq(jugadores.activo, true),
            eq(familiasEquipo.usuarioId, usuarioId),
            eq(familiasEquipo.estado, 'confirmada'),
          ),
        ),
      this.db.db
        .select({ personaId: acudientesContacto.personaId })
        .from(acudientesContacto)
        .where(
          and(
            inArray(acudientesContacto.personaId, ids),
            eq(acudientesContacto.usuarioId, usuarioId),
          ),
        ),
    ]);

    return [...enEquipo, ...enAcademia].flatMap((f) => (f.personaId ? [f.personaId] : []));
  }

  /** Pantalla de plan y pago Nequi del niño + progreso de referidos de la familia. */
  async obtenerPlanNino(sesion: SesionActiva, personaId: string, hoy: string = hoyLocal()) {
    const persona = await this.exigirFamiliaDeNino(sesion, personaId);
    const mismas = (await personasDelMismoNino(this.db.db, [personaId])).get(personaId)!;
    const propias = await this.fichasPropias(sesion.usuarioId, mismas);
    const [estado, pagos, referidosRows, tarifas] = await Promise.all([
      this.estadoEfectivoDe(personaId, hoy),
      this.db.db
        .select()
        .from(pagosFamilia)
        .where(
          and(
            inArray(pagosFamilia.personaId, mismas),
            // La otra familia no ve ni el monto ni la referencia de lo que pagó esta.
            or(
              inArray(pagosFamilia.personaId, propias),
              eq(pagosFamilia.usuarioId, sesion.usuarioId),
            ),
          ),
        )
        .orderBy(desc(pagosFamilia.creadoEn))
        .limit(10),
      this.db.db
        .select({
          pagoAprobadoId: referidosFamilia.pagoAprobadoId,
        })
        .from(referidosFamilia)
        .where(eq(referidosFamilia.referidorUsuarioId, sesion.usuarioId)),
      this.tarifasPublicas(),
    ]);

    const umbral = tarifas.referidosParaMesGratis;
    const referidos = calcularProgresoReferidos({
      registrados: referidosRows.length,
      pagados: referidosRows.filter((r) => r.pagoAprobadoId !== null).length,
      umbral,
    });

    return {
      nino: { personaId: persona.id, nombre: persona.nombre },
      estado,
      tarifas,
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

  /**
   * Historia unida (academia + equipo de barrio) y entrenos por fuera para el perfil del hijo
   * en una academia (sección 8 de `docs/yako-familias.md`). Sin plan pago, devuelve candados
   * sin filtrar datos de la ficha de barrio ni entrenos por fuera.
   */
  async obtenerHistoriaUnida(sesion: SesionActiva, personaId: string, hoy: string = hoyLocal()) {
    await this.exigirFamiliaDeNino(sesion, personaId);
    const [estado, mapaMismas] = await Promise.all([
      this.estadoEfectivoDe(personaId, hoy),
      personasDelMismoNino(this.db.db, [personaId]),
    ]);
    const mismas = mapaMismas.get(personaId) ?? [personaId];
    const otras = mismas.filter((id) => id !== personaId);
    const tieneOtraFicha = otras.length > 0;

    if (!estado.esPago) {
      return {
        plan: {
          nivel: estado.nivel,
          esPago: false,
          vigenteHasta: null,
        },
        entrenosPorFuera: {
          bloqueado: true,
          ultimos30Dias: 0,
          recientes: [] as { fecha: string; marca: string }[],
        },
        historiaBarrio: {
          tieneOtraFicha,
          bloqueado: true,
          equipos: [] as {
            id: string;
            nombre: string;
            partidos: number;
            goles: number;
            asistencias: number;
          }[],
          ultimosPartidos: [] as {
            id: string;
            equipoNombre: string;
            rival: string;
            fecha: string;
            marcadorPropio: number;
            marcadorRival: number;
            golesNino: number;
          }[],
        },
      };
    }

    const hace30 = sumarDias(hoy, -29);
    const [diasEntreno, fichasBarrio] = await Promise.all([
      this.db.db
        .select({ fecha: rachaDias.fecha, marca: rachaDias.marca })
        .from(rachaDias)
        .where(
          and(
            inArray(rachaDias.personaId, mismas),
            inArray(rachaDias.marca, ['entrene', 'reto']),
            gte(rachaDias.fecha, hace30),
          ),
        )
        .orderBy(desc(rachaDias.fecha))
        .limit(30),
      otras.length > 0
        ? this.db.db
            .select({
              jugadorId: jugadores.id,
              equipoId: equipos.id,
              equipoNombre: equipos.nombre,
            })
            .from(jugadores)
            .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
            .innerJoin(academias, eq(academias.id, equipos.academiaId))
            .where(and(inArray(jugadores.personaId, otras), eq(academias.tipo, 'familia')))
        : Promise.resolve([]),
    ]);

    const equiposBarrioIds = [...new Set(fichasBarrio.map((f) => f.equipoId))];
    const jugadoresBarrioIds = [...new Set(fichasBarrio.map((f) => f.jugadorId))];

    const [partidosBarrio, eventosNino] =
      equiposBarrioIds.length > 0
        ? await Promise.all([
            this.db.db
              .select({
                id: partidos.id,
                equipoId: partidos.equipoId,
                rival: partidos.rival,
                fecha: partidos.fecha,
                marcadorPropio: partidos.marcadorPropio,
                marcadorRival: partidos.marcadorRival,
                marcadorPropioConfirmado: partidos.marcadorPropioConfirmado,
                marcadorRivalConfirmado: partidos.marcadorRivalConfirmado,
              })
              .from(partidos)
              .where(
                and(inArray(partidos.equipoId, equiposBarrioIds), eq(partidos.estado, 'cerrado')),
              )
              .orderBy(desc(partidos.fecha)),
            this.db.db
              .select({
                partidoId: eventos.partidoId,
                tipo: eventos.tipo,
              })
              .from(eventos)
              .where(
                and(inArray(eventos.jugadorId, jugadoresBarrioIds), isNull(eventos.eliminadoEn)),
              ),
          ])
        : [[], []];

    const nombreEquipoPorId = new Map(fichasBarrio.map((f) => [f.equipoId, f.equipoNombre]));
    const golesPorPartido = new Map<string, number>();
    const asistPorPartido = new Map<string, number>();
    const tiposGol = new Set(['gol', 'gol_penal', 'gol_tiro_libre']);
    for (const ev of eventosNino) {
      if (tiposGol.has(ev.tipo)) {
        golesPorPartido.set(ev.partidoId, (golesPorPartido.get(ev.partidoId) ?? 0) + 1);
      } else if (ev.tipo === 'asistencia') {
        asistPorPartido.set(ev.partidoId, (asistPorPartido.get(ev.partidoId) ?? 0) + 1);
      }
    }

    const resumenPorEquipo = new Map<
      string,
      { id: string; nombre: string; partidos: number; goles: number; asistencias: number }
    >();
    for (const f of fichasBarrio) {
      if (!resumenPorEquipo.has(f.equipoId)) {
        resumenPorEquipo.set(f.equipoId, {
          id: f.equipoId,
          nombre: f.equipoNombre,
          partidos: 0,
          goles: 0,
          asistencias: 0,
        });
      }
    }
    for (const p of partidosBarrio) {
      const r = resumenPorEquipo.get(p.equipoId);
      if (r) {
        r.partidos += 1;
        r.goles += golesPorPartido.get(p.id) ?? 0;
        r.asistencias += asistPorPartido.get(p.id) ?? 0;
      }
    }

    return {
      plan: {
        nivel: estado.nivel,
        esPago: true,
        vigenteHasta: estado.vigenteHasta,
      },
      entrenosPorFuera: {
        bloqueado: false,
        ultimos30Dias: diasEntreno.length,
        recientes: diasEntreno.slice(0, 7),
      },
      historiaBarrio: {
        tieneOtraFicha,
        bloqueado: false,
        equipos: [...resumenPorEquipo.values()],
        ultimosPartidos: partidosBarrio.slice(0, 8).map((p) => ({
          id: p.id,
          equipoNombre: nombreEquipoPorId.get(p.equipoId) ?? 'Equipo de barrio',
          rival: p.rival,
          fecha: p.fecha,
          marcadorPropio: p.marcadorPropioConfirmado ?? p.marcadorPropio,
          marcadorRival: p.marcadorRivalConfirmado ?? p.marcadorRival,
          golesNino: golesPorPartido.get(p.id) ?? 0,
        })),
      },
    };
  }

  /** La familia reporta un pago por Nequi (valida número configurado y referencia única). */
  /** Si ya tiene plan en su otra ficha, renueva ahí: así los días se suman. */
  private async dondeYaPaga(personaId: string, hoy: string): Promise<string> {
    const mismas = (await personasDelMismoNino(this.db.db, [personaId])).get(personaId)!;
    if (mismas.length === 1) return personaId;
    const [conPlan] = await this.db.db
      .select({ personaId: planesNino.personaId })
      .from(planesNino)
      .where(
        and(
          inArray(planesNino.personaId, mismas),
          ne(planesNino.plan, 'gratis'),
          gte(planesNino.vigenteHasta, hoy),
        ),
      )
      .orderBy(desc(planesNino.vigenteHasta))
      .limit(1);

    return conPlan?.personaId ?? personaId;
  }

  async reportarPagoNequi(
    sesion: SesionActiva,
    personaId: string,
    dto: ReportarPagoFamiliaDto,
    hoy: string = hoyLocal(),
  ) {
    const params = await leerParametrosPlanesFamilia(this.db.db, this.config);
    if (!params.nequiNumero) {
      throw new ServiceUnavailableException('El pago por Nequi todavía no está disponible');
    }
    await this.exigirFamiliaDeNino(sesion, personaId);
    const personaDelPago = await this.dondeYaPaga(personaId, hoy);
    const referencia = dto.referencia.trim();
    const monto = await this.montoOficial(dto.plan, dto.periodo);

    const [duplicado] = await this.db.db
      .select({ id: pagosFamilia.id })
      .from(pagosFamilia)
      .where(
        and(
          sql`lower(trim(${pagosFamilia.referencia})) = lower(${referencia})`,
          inArray(pagosFamilia.estado, ['pendiente', 'aprobado']),
        ),
      )
      .limit(1);

    if (duplicado) {
      throw new ConflictException('Esa referencia de Nequi ya fue reportada anteriormente');
    }

    let creadoId: string;
    try {
      const [creado] = await this.db.db
        .insert(pagosFamilia)
        .values({
          personaId: personaDelPago,
          usuarioId: sesion.usuarioId,
          plan: dto.plan,
          periodo: dto.periodo,
          monto,
          medio: 'nequi',
          referencia,
          estado: 'pendiente',
        })
        .returning({ id: pagosFamilia.id });
      creadoId = creado.id;
    } catch (err) {
      const codigo =
        (err as { code?: string; cause?: { code?: string } })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (codigo === '23505') {
        throw new ConflictException('Esa referencia de Nequi ya fue reportada anteriormente');
      }
      throw err;
    }

    const planActualizado = await this.obtenerPlanNino(sesion, personaId, hoy);
    return { pagoId: creadoId, ...planActualizado };
  }

  /**
   * Tarea diaria: detecta planes pagos que vencen exactamente en 3 días y que todavía
   * no han recibido recordatorio para esa fecha de vencimiento.
   */
  async notificarPlanesPorVencer(hoy: string = hoyLocal()): Promise<number> {
    const fechaObjetivo = sumarDias(hoy, 3);
    const porVencer = await this.db.db
      .select({
        personaId: planesNino.personaId,
        plan: planesNino.plan,
        vigenteHasta: planesNino.vigenteHasta,
      })
      .from(planesNino)
      .where(
        and(
          eq(planesNino.vigenteHasta, fechaObjetivo),
          sql`${planesNino.plan} <> 'gratis'`,
          or(
            isNull(planesNino.recordatorioVencimientoPara),
            sql`${planesNino.recordatorioVencimientoPara} <> ${planesNino.vigenteHasta}`,
          ),
        ),
      );

    if (porVencer.length === 0) return 0;

    const vigentesPorVencer = await planVigenteDePersonas(
      this.db.db,
      porVencer.map((f) => f.personaId),
      hoy,
    );

    for (const fila of porVencer) {
      const planReal = vigentesPorVencer.get(fila.personaId)?.planActivo ?? fila.plan;
      await this.db.db
        .update(planesNino)
        .set({ recordatorioVencimientoPara: fila.vigenteHasta })
        .where(eq(planesNino.personaId, fila.personaId));

      const acudientes = await this.db.db
        .select({ usuarioId: familiasEquipo.usuarioId })
        .from(familiasEquipo)
        .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
        .where(
          and(eq(jugadores.personaId, fila.personaId), eq(familiasEquipo.estado, 'confirmada')),
        );

      const destinos = [...new Set(acudientes.map((a) => a.usuarioId))];
      if (destinos.length === 0) continue;

      const texto = `Tu plan ${planReal} de Yako vence el ${fila.vigenteHasta} (en 3 días). Si quieres renovar por Nequi hazlo desde Plan y pagos; si no, pasas a Gratis sin perder ningún dato.`;
      try {
        await this.push.encolar(
          'familia',
          destinos.map((usuarioId) => ({
            quien: { usuarioId },
            referencia: `vence:${fila.personaId}:${fila.vigenteHasta}`,
            texto,
          })),
        );
        await this.notificador.avisarUsuarios(destinos, texto);
      } catch (error) {
        this.logger.error(
          `Recordatorio 3d ${fila.personaId}: ${error instanceof Error ? error.message : 'error'}`,
        );
      }
    }

    return porVencer.length;
  }

  // ---- Entrega C: Administración `/api/v1/admin/familias` (sin nombres ni datos de niños) ----

  async panelAdminFamilias(opciones: { q?: string; pagina?: number; hoy?: string } = {}) {
    const hoy = opciones.hoy ?? hoyLocal();
    const busqueda = opciones.q?.trim() ?? '';
    const pagina = Math.max(1, Math.floor(opciones.pagina ?? 1));
    const limite = 50;
    const offset = (pagina - 1) * limite;

    let filtroPersonas: string[] | null = null;
    if (busqueda.length > 0) {
      const patron = `%${busqueda}%`;
      const [porFamilia, porActualizador] = await Promise.all([
        this.db.db
          .select({ personaId: jugadores.personaId })
          .from(familiasEquipo)
          .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
          .innerJoin(usuarios, eq(usuarios.id, familiasEquipo.usuarioId))
          .where(and(eq(familiasEquipo.estado, 'confirmada'), ilike(usuarios.nombre, patron))),
        this.db.db
          .select({ personaId: planesNino.personaId })
          .from(planesNino)
          .innerJoin(usuarios, eq(usuarios.id, planesNino.actualizadoPor))
          .where(ilike(usuarios.nombre, patron)),
      ]);
      filtroPersonas = [
        ...new Set(
          [...porFamilia, ...porActualizador]
            .map((r) => r.personaId)
            .filter((id): id is string => id !== null),
        ),
      ];
    }

    const wherePlanes =
      filtroPersonas === null
        ? undefined
        : filtroPersonas.length === 0
          ? sql`false`
          : inArray(planesNino.personaId, filtroPersonas);

    const [
      pendientesDb,
      planesDb,
      [{ totalLista }],
      [{ totalPagados }],
      [{ planesActivos }],
      [{ planesVencidos }],
      [{ mesesReferidos }],
    ] = await Promise.all([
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
      // Activos primero ordenados por vencimiento más cercano (ASC), luego vencidos recientes, luego gratis.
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
        .where(wherePlanes)
        .orderBy(
          sql`case when ${planesNino.vigenteHasta} >= ${hoy} and ${planesNino.plan} <> 'gratis' then 0 when ${planesNino.vigenteHasta} < ${hoy} then 1 else 2 end asc`,
          asc(planesNino.vigenteHasta),
          desc(planesNino.actualizadoEn),
        )
        .limit(limite)
        .offset(offset),
      this.db.db.select({ totalLista: count() }).from(planesNino).where(wherePlanes),
      this.db.db
        .select({ totalPagados: count() })
        .from(pagosFamilia)
        .where(eq(pagosFamilia.estado, 'aprobado')),
      this.db.db
        .select({ planesActivos: count() })
        .from(planesNino)
        .where(and(gte(planesNino.vigenteHasta, hoy), sql`${planesNino.plan} <> 'gratis'`)),
      this.db.db
        .select({ planesVencidos: count() })
        .from(planesNino)
        .where(and(isNotNull(planesNino.vigenteHasta), lt(planesNino.vigenteHasta, hoy))),
      this.db.db
        .select({
          mesesReferidos: sql<number>`coalesce(sum(${planesNino.mesesReferidosAcumulados}), 0)::int`,
        })
        .from(planesNino),
    ]);

    const pendientesPorNino = new Map<string, number>();
    for (const p of pendientesDb) {
      pendientesPorNino.set(p.personaId, (pendientesPorNino.get(p.personaId) ?? 0) + 1);
    }

    const personaIdsPlanes = planesDb.map((p) => p.personaId);
    const [acudientesPorPersona, vigentes] = await Promise.all([
      (async () => {
        const mapa = new Map<string, string>();
        if (personaIdsPlanes.length === 0) return mapa;
        const filasAcud = await this.db.db
          .select({ personaId: jugadores.personaId, nombre: usuarios.nombre })
          .from(familiasEquipo)
          .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
          .innerJoin(usuarios, eq(usuarios.id, familiasEquipo.usuarioId))
          .where(
            and(
              inArray(jugadores.personaId, personaIdsPlanes),
              eq(familiasEquipo.estado, 'confirmada'),
            ),
          );
        for (const a of filasAcud) {
          if (a.personaId && !mapa.has(a.personaId)) {
            mapa.set(a.personaId, a.nombre);
          }
        }
        return mapa;
      })(),
      planVigenteDePersonas(this.db.db, personaIdsPlanes, hoy),
    ]);

    const suscripciones = planesDb.map((p) => {
      const vigente = vigentes.get(p.personaId);
      const planActual = vigente?.planActivo ?? p.plan;
      const vigenteHastaActual = vigente?.vigenteHasta ?? p.vigenteHasta;
      const activo = Boolean(vigente?.planActivo);
      const vencido = !activo && Boolean(p.vigenteHasta && p.vigenteHasta < hoy);
      return {
        personaId: p.personaId,
        acudienteNombre: acudientesPorPersona.get(p.personaId) ?? p.acudienteNombre ?? 'Familia',
        plan: planActual,
        periodo: p.periodo,
        vigenteHasta: vigenteHastaActual,
        estado: activo ? ('activo' as const) : vencido ? ('vencido' as const) : ('gratis' as const),
        mesesReferidosAcumulados: p.mesesReferidosAcumulados,
      };
    });

    return {
      resumen: {
        pagosPendientes: pendientesDb.length,
        planesActivos,
        planesVencidos,
        totalPagosAprobados: totalPagados,
        mesesReferidosAcreditados: mesesReferidos,
      },
      paginacion: {
        pagina,
        limite,
        total: totalLista,
        totalPaginas: Math.max(1, Math.ceil(totalLista / limite)),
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
        otrosPendientesNino: Math.max(0, (pendientesPorNino.get(p.personaId) ?? 1) - 1),
        creadoEn: p.creadoEn.toISOString(),
      })),
      suscripciones,
    };
  }

  /**
   * Aprueba un pago Nequi en 1 clic con bloqueo `for('update')` sobre pago y plan,
   * respetando el plan de cada período ya pagado y acreditando referidos si aplica.
   */
  async aprobarPagoAdmin(pagoId: string, actorId: string, hoy: string = hoyLocal()) {
    if (!UUID.test(pagoId)) throw new NotFoundException('Pago no encontrado');

    const resultado = await this.db.db.transaction(async (tx) => {
      const [pago] = await tx
        .select()
        .from(pagosFamilia)
        .where(eq(pagosFamilia.id, pagoId))
        .for('update')
        .limit(1);
      if (!pago) throw new NotFoundException('Pago no encontrado');
      if (pago.estado !== 'pendiente') {
        throw new ConflictException('Este pago ya fue revisado');
      }

      const [planActual] = await tx
        .select()
        .from(planesNino)
        .where(eq(planesNino.personaId, pago.personaId))
        .for('update')
        .limit(1);

      const { vigenteDesde, vigenteHasta } = calcularNuevaVigencia({
        vigenteHastaActual: planActual?.vigenteHasta ?? null,
        periodo: pago.periodo,
        hoy,
      });

      const [actualizado] = await tx
        .update(pagosFamilia)
        .set({
          estado: 'aprobado',
          vigenteDesde,
          vigenteHasta,
          revisadoPor: actorId,
          revisadoEn: new Date(),
        })
        .where(and(eq(pagosFamilia.id, pagoId), eq(pagosFamilia.estado, 'pendiente')))
        .returning({ id: pagosFamilia.id });

      if (!actualizado) {
        throw new ConflictException('Este pago ya fue revisado');
      }

      // Respetar el plan vigente HOY si ya tenía otro período pagado en curso; el nuevo pago
      // entra en vigor a partir de `vigenteDesde` (leído en `planVigenteEnFecha`).
      const tieneVigenteHoy = Boolean(
        planActual?.vigenteHasta && planActual.vigenteHasta >= hoy && planActual.plan !== 'gratis',
      );
      const planNuevoPago = pago.plan === 'equipo' ? 'equipo' : 'jugador';
      const planParaHoy = tieneVigenteHoy && planActual ? planActual.plan : planNuevoPago;

      await tx
        .insert(planesNino)
        .values({
          personaId: pago.personaId,
          plan: planParaHoy,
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
            plan: planParaHoy,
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

        const params = await leerParametrosPlanesFamilia(tx, this.config);
        const umbral = params.referidosParaMesGratis;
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
              .for('update')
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
        vigenteDesde: resultado.vigenteDesde,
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

  /** Rechaza un comprobante Nequi con bloqueo `for('update')` para evitar carreras con aprobar. */
  async rechazarPagoAdmin(pagoId: string, dto: RechazarPagoFamiliaAdminDto, actorId: string) {
    if (!UUID.test(pagoId)) throw new NotFoundException('Pago no encontrado');

    await this.db.db.transaction(async (tx) => {
      const [pago] = await tx
        .select()
        .from(pagosFamilia)
        .where(eq(pagosFamilia.id, pagoId))
        .for('update')
        .limit(1);
      if (!pago) throw new NotFoundException('Pago no encontrado');
      if (pago.estado !== 'pendiente') {
        throw new ConflictException('Este pago ya fue revisado');
      }

      const [actualizado] = await tx
        .update(pagosFamilia)
        .set({
          estado: 'rechazado',
          motivoRechazo: dto.motivo.trim(),
          revisadoPor: actorId,
          revisadoEn: new Date(),
        })
        .where(and(eq(pagosFamilia.id, pagoId), eq(pagosFamilia.estado, 'pendiente')))
        .returning({ id: pagosFamilia.id });

      if (!actualizado) {
        throw new ConflictException('Este pago ya fue revisado');
      }
    });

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

    const { planDestino, vigenteHasta } = await this.db.db.transaction(async (tx) => {
      const [planActual] = await tx
        .select()
        .from(planesNino)
        .where(eq(planesNino.personaId, personaId))
        .for('update')
        .limit(1);
      if (!planActual) throw new NotFoundException('Plan de familia no encontrado');

      const ext = calcularNuevaVigencia({
        vigenteHastaActual: planActual.vigenteHasta,
        diasExtra: dto.dias,
        hoy,
      });
      const destino = dto.plan ?? (planActual.plan === 'equipo' ? 'equipo' : 'jugador');

      await tx
        .update(planesNino)
        .set({
          plan: destino,
          vigenteHasta: ext.vigenteHasta,
          actualizadoEn: new Date(),
        })
        .where(eq(planesNino.personaId, personaId));

      // Registrar periodo manual aprobado en `pagos_familia` para que `planVigenteDePersonas`
      // aplique de inmediato el plan regalado (incluso si había un pago anterior de otro plan).
      await tx.insert(pagosFamilia).values({
        personaId,
        usuarioId: planActual.actualizadoPor ?? actorId,
        plan: destino,
        periodo: dto.dias >= 300 ? 'anual' : 'mensual',
        monto: 0,
        medio: 'manual',
        referencia: null,
        estado: 'aprobado',
        vigenteDesde: dto.plan ? hoy : ext.vigenteDesde,
        vigenteHasta: ext.vigenteHasta,
        revisadoPor: actorId,
        revisadoEn: new Date(),
      });

      return { planDestino: destino, vigenteHasta: ext.vigenteHasta };
    });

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

  /** Baja un plan pago a Gratis ($0) cerrando también los periodos aprobados en la misma transacción. */
  async cancelarPlanAdmin(personaId: string, actorId: string, hoy: string = hoyLocal()) {
    if (!UUID.test(personaId)) throw new BadRequestException('Identificador no válido');
    const ayer = sumarDias(hoy, -1);

    const planActual = await this.db.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(planesNino)
        .where(eq(planesNino.personaId, personaId))
        .for('update')
        .limit(1);
      if (!actual) throw new NotFoundException('Plan de familia no encontrado');

      await tx
        .update(planesNino)
        .set({
          plan: 'gratis',
          vigenteHasta: null,
          actualizadoEn: new Date(),
        })
        .where(eq(planesNino.personaId, personaId));

      await tx
        .update(pagosFamilia)
        .set({
          vigenteDesde: sql`least(${pagosFamilia.vigenteDesde}, ${ayer}::date)`,
          vigenteHasta: ayer,
        })
        .where(
          and(
            eq(pagosFamilia.personaId, personaId),
            eq(pagosFamilia.estado, 'aprobado'),
            gte(pagosFamilia.vigenteHasta, hoy),
          ),
        );

      return actual;
    });

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'familia_plan_cancelado',
      entidad: 'plan_nino',
      entidadId: personaId,
      resumen: 'Pasó el plan de familia a Gratis ($0)',
      detalle: {
        planAnterior: planActual.plan,
        vigenteHastaAnterior: planActual.vigenteHasta,
        mesesReferidosAcumulados: planActual.mesesReferidosAcumulados,
      },
    });

    return { ok: true };
  }

  // ---- Configuración de planes (`/api/v1/admin/planes`) ----

  async obtenerConfiguracionPlanesAdmin() {
    const [[filaFam], [filaAcad], paramsFam, paramsAcad] = await Promise.all([
      this.db.db
        .select({ actualizadoEn: parametrosPlanesFamilia.actualizadoEn })
        .from(parametrosPlanesFamilia)
        .where(eq(parametrosPlanesFamilia.id, 1))
        .limit(1),
      this.db.db
        .select({ actualizadoEn: parametrosFacturacion.actualizadoEn })
        .from(parametrosFacturacion)
        .where(eq(parametrosFacturacion.id, 1))
        .limit(1),
      leerParametrosPlanesFamilia(this.db.db, this.config),
      leerParametros(this.db.db),
    ]);

    return {
      familias: {
        ...paramsFam,
        origen: filaFam ? ('admin' as const) : ('env' as const),
        actualizadoEn: filaFam ? filaFam.actualizadoEn.toISOString() : null,
      },
      academias: {
        precioPorNino: paramsAcad.precioPorNino,
        diasGracia: paramsAcad.diasGracia,
        diaVencimiento: paramsAcad.diaVencimiento,
        diaSoloLectura: paramsAcad.diaSoloLectura,
        instruccionesPago: paramsAcad.instruccionesPago,
        forzadoEnEnv: {
          precioPorNino: Boolean(process.env.YAKO_PRECIO_POR_NINO?.trim()),
          diasGracia: Boolean(process.env.YAKO_DIAS_PRUEBA?.trim()),
        },
        actualizadoEn: filaAcad ? filaAcad.actualizadoEn.toISOString() : null,
      },
    };
  }

  async actualizarPlanesFamiliaAdmin(dto: ActualizarPlanesFamiliaAdminDto, actorId: string) {
    const antes = await leerParametrosPlanesFamilia(this.db.db, this.config);
    const nequiNumero = dto.nequiNumero?.trim() ? dto.nequiNumero.trim() : null;
    const nequiTitular = dto.nequiTitular.trim();

    await this.db.db
      .insert(parametrosPlanesFamilia)
      .values({
        id: 1,
        partidosCompletosGratis: dto.partidosCompletosGratis,
        jugadorMes: dto.jugadorMes,
        jugadorAnio: dto.jugadorAnio,
        equipoMes: dto.equipoMes,
        equipoAnio: dto.equipoAnio,
        referidosParaMesGratis: dto.referidosParaMesGratis,
        nequiNumero,
        nequiTitular,
        actualizadoPor: actorId,
        actualizadoEn: new Date(),
      })
      .onConflictDoUpdate({
        target: parametrosPlanesFamilia.id,
        set: {
          partidosCompletosGratis: dto.partidosCompletosGratis,
          jugadorMes: dto.jugadorMes,
          jugadorAnio: dto.jugadorAnio,
          equipoMes: dto.equipoMes,
          equipoAnio: dto.equipoAnio,
          referidosParaMesGratis: dto.referidosParaMesGratis,
          nequiNumero,
          nequiTitular,
          actualizadoPor: actorId,
          actualizadoEn: new Date(),
        },
      });

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'planes_familia_actualizados',
      entidad: 'parametros_planes_familia',
      entidadId: null,
      resumen: `Actualizó tarifas de planes de familias (Jugador $${dto.jugadorMes}/$${dto.jugadorAnio}, Equipo $${dto.equipoMes}/$${dto.equipoAnio})`,
      detalle: {
        antes,
        despues: {
          partidosCompletosGratis: dto.partidosCompletosGratis,
          jugadorMes: dto.jugadorMes,
          jugadorAnio: dto.jugadorAnio,
          equipoMes: dto.equipoMes,
          equipoAnio: dto.equipoAnio,
          referidosParaMesGratis: dto.referidosParaMesGratis,
          nequiNumero,
          nequiTitular,
        },
      },
    });

    return this.obtenerConfiguracionPlanesAdmin();
  }

  async actualizarPlanesAcademiaAdmin(dto: ActualizarPlanesAcademiaAdminDto, actorId: string) {
    if (dto.diaSoloLectura < dto.diaVencimiento) {
      throw new BadRequestException(
        'El día de solo lectura no puede ser anterior al día de vencimiento',
      );
    }

    const antes = await leerParametros(this.db.db);
    const instruccionesPago = dto.instruccionesPago?.trim() ? dto.instruccionesPago.trim() : null;

    await this.db.db
      .insert(parametrosFacturacion)
      .values({
        id: 1,
        precioPorNino: dto.precioPorNino,
        diasGracia: dto.diasGracia,
        diaVencimiento: dto.diaVencimiento,
        diaSoloLectura: dto.diaSoloLectura,
        instruccionesPago,
        actualizadoEn: new Date(),
      })
      .onConflictDoUpdate({
        target: parametrosFacturacion.id,
        set: {
          precioPorNino: dto.precioPorNino,
          diasGracia: dto.diasGracia,
          diaVencimiento: dto.diaVencimiento,
          diaSoloLectura: dto.diaSoloLectura,
          instruccionesPago,
          actualizadoEn: new Date(),
        },
      });

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'planes_academia_actualizados',
      entidad: 'parametros_facturacion',
      entidadId: null,
      resumen: `Actualizó tarifa base de academias ($${dto.precioPorNino}/niño, ${dto.diasGracia} días de prueba)`,
      detalle: {
        antes: {
          precioPorNino: antes.precioPorNino,
          diasGracia: antes.diasGracia,
          diaVencimiento: antes.diaVencimiento,
          diaSoloLectura: antes.diaSoloLectura,
        },
        despues: {
          precioPorNino: dto.precioPorNino,
          diasGracia: dto.diasGracia,
          diaVencimiento: dto.diaVencimiento,
          diaSoloLectura: dto.diaSoloLectura,
        },
      },
    });

    return this.obtenerConfiguracionPlanesAdmin();
  }
}
