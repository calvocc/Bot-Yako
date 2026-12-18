import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { TypedConfigService } from '../config/config.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  cuentasAcademia,
  organizadorCobrosTorneo,
  organizadorCreditosMovimientos,
  organizadores,
  torneoCategorias,
  torneoInscripciones,
  torneoInscripcionesPagos,
  torneoReferidos,
  torneos,
  usuariosOrganizadores,
} from '../db/schema';
import { leerParametros } from '../facturacion/cuentas.repo';
import { MembresiasService } from '../identidad/membresias.service';
import type { DocumentoPdf } from '../pdf/documento';
import {
  documentoComprobanteInscripcion,
  esAcademiaClienteYako,
  evaluarTorneoAliado,
  referidoDentroDeVentana,
  type EstadoCobroTorneo,
  type EvaluacionTorneoAliado,
  type ParametrosAliados,
} from './aliados';
import { TorneosService } from './torneos.service';

export interface OrganizadorResumen {
  id: string;
  nombre: string;
  estado: 'activo' | 'solo_lectura';
  creditos: number;
}

export interface CrearOrganizadorEntrada {
  nombre: string;
  celular?: string | null;
  correo?: string | null;
}

export interface TorneoAliadoVista {
  id: string;
  nombre: string;
  estado: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  academiasParticipantes: number;
  academiasCliente: number;
  referidasActivadas: number;
  cobro: {
    id: string;
    monto: number;
    estado: EstadoCobroTorneo;
    motivoGratis: string | null;
    creditosUsados: number;
    referenciaPago: string | null;
    pagadoEn: string | null;
  };
  evaluacion: EvaluacionTorneoAliado;
}

export interface PanelAliadoVista {
  organizador: {
    id: string;
    nombre: string;
    celular: string | null;
    correo: string | null;
    estado: 'activo' | 'solo_lectura';
    creditos: number;
  };
  parametros: ParametrosAliados;
  instruccionesPago: string | null;
  resumen: {
    torneosTotal: number;
    torneosGratis: number;
    torneosPendientes: number;
    academiasParticipantesUnicas: number;
    academiasClienteUnicas: number;
    referidasTotal: number;
    referidasActivadas: number;
  };
  torneos: TorneoAliadoVista[];
  referidos: {
    id: string;
    torneoId: string;
    torneoNombre: string;
    academiaId: string;
    academiaNombre: string;
    estado: 'invitada' | 'activada';
    creadoEn: string;
    activadaEn: string | null;
    dentroDeVentana: boolean;
    creditosOtorgados: number;
  }[];
  movimientos: {
    id: string;
    delta: number;
    motivo: 'referido_activado' | 'canje_torneo' | 'ajuste_manual';
    torneoId: string | null;
    referidoId: string | null;
    nota: string | null;
    creadoEn: string;
  }[];
}

/**
 * Entrega 4D (`docs/plan-torneos-saas.md` §4.1, §11 y §13):
 * organizadores independientes (aliados), cobro por torneo, regla de torneo gratis,
 * créditos por academias referidas activadas en ventana y comprobantes PDF de inscripción.
 */
@Injectable()
export class AliadosService {
  constructor(
    private readonly db: DbService,
    private readonly config: TypedConfigService,
    private readonly membresias: MembresiasService,
    private readonly torneosService: TorneosService,
  ) {}

  parametros(): ParametrosAliados {
    return {
      precioTorneo: this.config.get('TORNEO_PRECIO_ORGANIZADOR'),
      minAcademiasClienteGratis: this.config.get('TORNEO_GRATIS_MIN_CLIENTES'),
      minReferidasActivadasGratis: this.config.get('TORNEO_GRATIS_MIN_REFERIDAS'),
      creditosPorReferida: this.config.get('TORNEO_CREDITOS_POR_REFERIDA'),
      creditosCostoTorneo: this.config.get('TORNEO_CREDITOS_COSTO'),
      ventanaReferidosDias: this.config.get('TORNEO_VENTANA_REFERIDOS_DIAS'),
    };
  }

  async crearOrganizador(
    usuarioId: string,
    entrada: CrearOrganizadorEntrada,
  ): Promise<OrganizadorResumen> {
    const nombre = entrada.nombre.trim();
    if (!nombre) throw new BadRequestException('Escribe el nombre de la cuenta de organizador');

    return this.db.db.transaction(async (tx) => {
      const [org] = await tx
        .insert(organizadores)
        .values({
          nombre,
          celular: entrada.celular?.trim() || null,
          correo: entrada.correo?.trim() || null,
        })
        .returning({
          id: organizadores.id,
          nombre: organizadores.nombre,
          estado: organizadores.estado,
          creditos: organizadores.creditos,
        });

      await tx.insert(usuariosOrganizadores).values({
        usuarioId,
        organizadorId: org.id,
      });

      return org;
    });
  }

  async listarOrganizadoresDe(usuarioId: string): Promise<OrganizadorResumen[]> {
    return this.db.db
      .select({
        id: organizadores.id,
        nombre: organizadores.nombre,
        estado: organizadores.estado,
        creditos: organizadores.creditos,
      })
      .from(usuariosOrganizadores)
      .innerJoin(organizadores, eq(organizadores.id, usuariosOrganizadores.organizadorId))
      .where(eq(usuariosOrganizadores.usuarioId, usuarioId))
      .orderBy(asc(organizadores.nombre));
  }

  /**
   * Panel del organizador aliado (`GET /api/v1/organizadores/:id/aliado`):
   * muestra créditos, progreso hacia torneo gratis, referidas y movimientos.
   * Si algún torneo pendiente ya alcanzó la regla de torneo gratis, lo actualiza a `gratis`.
   */
  async panelAliado(usuarioId: string, organizadorId: string): Promise<PanelAliadoVista> {
    const org = await this.exigirMiembro(usuarioId, organizadorId);
    const params = this.parametros();

    const [listaTorneos, parametrosFact] = await Promise.all([
      this.db.db
        .select({
          id: torneos.id,
          nombre: torneos.nombre,
          estado: torneos.estado,
          fechaInicio: torneos.fechaInicio,
          fechaFin: torneos.fechaFin,
        })
        .from(torneos)
        .where(eq(torneos.organizadorId, organizadorId))
        .orderBy(desc(torneos.creadoEn)),
      leerParametros(this.db.db),
    ]);

    const torneoIds = listaTorneos.map((t) => t.id);

    // Garantizar que cada torneo del organizador tenga su fila de cobro (incluyendo anteriores a 4D).
    let cobrosFilas = torneoIds.length
      ? await this.db.db
          .select()
          .from(organizadorCobrosTorneo)
          .where(inArray(organizadorCobrosTorneo.torneoId, torneoIds))
      : [];

    const cobroPorTorneo = new Map(cobrosFilas.map((c) => [c.torneoId, c]));
    const faltantes = listaTorneos.filter((t) => !cobroPorTorneo.has(t.id));
    if (faltantes.length > 0) {
      await this.db.db
        .insert(organizadorCobrosTorneo)
        .values(
          faltantes.map((t) => {
            const estado: EstadoCobroTorneo =
              t.estado === 'cancelado'
                ? 'anulado'
                : params.precioTorneo === 0
                  ? 'gratis'
                  : 'pendiente';
            return {
              organizadorId,
              torneoId: t.id,
              monto: params.precioTorneo,
              estado,
              motivoGratis:
                t.estado !== 'cancelado' && params.precioTorneo === 0 ? 'precio_cero' : null,
            };
          }),
        )
        .onConflictDoNothing();
      cobrosFilas = await this.db.db
        .select()
        .from(organizadorCobrosTorneo)
        .where(inArray(organizadorCobrosTorneo.torneoId, torneoIds));
      cobroPorTorneo.clear();
      for (const c of cobrosFilas) cobroPorTorneo.set(c.torneoId, c);
    }

    const [participaciones, referidosFilas, movimientosFilas] = await Promise.all([
      torneoIds.length
        ? this.db.db
            .select({
              torneoId: torneoCategorias.torneoId,
              academiaId: torneoInscripciones.academiaId,
              estadoCuenta: cuentasAcademia.estado,
            })
            .from(torneoInscripciones)
            .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
            .leftJoin(
              cuentasAcademia,
              eq(cuentasAcademia.academiaId, torneoInscripciones.academiaId),
            )
            .where(
              and(
                inArray(torneoCategorias.torneoId, torneoIds),
                eq(torneoInscripciones.estado, 'confirmada'),
              ),
            )
        : Promise.resolve([]),
      torneoIds.length
        ? this.db.db
            .select({
              id: torneoReferidos.id,
              torneoId: torneoReferidos.torneoId,
              torneoNombre: torneos.nombre,
              academiaId: torneoReferidos.academiaId,
              academiaNombre: academias.nombre,
              estado: torneoReferidos.estado,
              creadoEn: torneoReferidos.creadoEn,
              activadaEn: torneoReferidos.activadaEn,
            })
            .from(torneoReferidos)
            .innerJoin(torneos, eq(torneos.id, torneoReferidos.torneoId))
            .innerJoin(academias, eq(academias.id, torneoReferidos.academiaId))
            .where(inArray(torneoReferidos.torneoId, torneoIds))
            .orderBy(desc(torneoReferidos.creadoEn))
        : Promise.resolve([]),
      this.db.db
        .select({
          id: organizadorCreditosMovimientos.id,
          delta: organizadorCreditosMovimientos.delta,
          motivo: organizadorCreditosMovimientos.motivo,
          torneoId: organizadorCreditosMovimientos.torneoId,
          referidoId: organizadorCreditosMovimientos.referidoId,
          nota: organizadorCreditosMovimientos.nota,
          creadoEn: organizadorCreditosMovimientos.creadoEn,
        })
        .from(organizadorCreditosMovimientos)
        .where(eq(organizadorCreditosMovimientos.organizadorId, organizadorId))
        .orderBy(desc(organizadorCreditosMovimientos.creadoEn))
        .limit(30),
    ]);

    const referidoIds = referidosFilas.map((r) => r.id);
    const creditosReferidosFilas = referidoIds.length
      ? await this.db.db
          .select({
            referidoId: organizadorCreditosMovimientos.referidoId,
            delta: organizadorCreditosMovimientos.delta,
          })
          .from(organizadorCreditosMovimientos)
          .where(inArray(organizadorCreditosMovimientos.referidoId, referidoIds))
      : [];

    const creditosPorReferido = new Map<string, number>();
    for (const m of creditosReferidosFilas) {
      if (m.referidoId && m.delta > 0) {
        creditosPorReferido.set(
          m.referidoId,
          (creditosPorReferido.get(m.referidoId) ?? 0) + m.delta,
        );
      }
    }

    const participantesPorTorneo = new Map<string, Set<string>>();
    const clientesPorTorneo = new Map<string, Set<string>>();
    const participantesUnicas = new Set<string>();
    const clientesUnicas = new Set<string>();

    for (const p of participaciones) {
      if (!p.academiaId) continue;
      participantesUnicas.add(p.academiaId);
      let setPart = participantesPorTorneo.get(p.torneoId);
      if (!setPart) {
        setPart = new Set();
        participantesPorTorneo.set(p.torneoId, setPart);
      }
      setPart.add(p.academiaId);

      if (esAcademiaClienteYako(p.estadoCuenta)) {
        clientesUnicas.add(p.academiaId);
        let setCli = clientesPorTorneo.get(p.torneoId);
        if (!setCli) {
          setCli = new Set();
          clientesPorTorneo.set(p.torneoId, setCli);
        }
        setCli.add(p.academiaId);
      }
    }

    const referidasEnVentanaPorTorneo = new Map<string, number>();
    const referidosVista = referidosFilas.map((r) => {
      const dentro =
        r.estado === 'activada' &&
        Boolean(r.activadaEn) &&
        referidoDentroDeVentana(r.creadoEn, r.activadaEn as Date, params.ventanaReferidosDias);
      if (dentro) {
        referidasEnVentanaPorTorneo.set(
          r.torneoId,
          (referidasEnVentanaPorTorneo.get(r.torneoId) ?? 0) + 1,
        );
      }
      return {
        id: r.id,
        torneoId: r.torneoId,
        torneoNombre: r.torneoNombre,
        academiaId: r.academiaId,
        academiaNombre: r.academiaNombre,
        estado: r.estado,
        creadoEn: r.creadoEn.toISOString(),
        activadaEn: r.activadaEn ? r.activadaEn.toISOString() : null,
        dentroDeVentana: dentro,
        creditosOtorgados: creditosPorReferido.get(r.id) ?? 0,
      };
    });

    const torneosVista: TorneoAliadoVista[] = [];
    for (const t of listaTorneos) {
      const cobro = cobroPorTorneo.get(t.id)!;
      const academiasParticipantes = participantesPorTorneo.get(t.id)?.size ?? 0;
      const academiasCliente = clientesPorTorneo.get(t.id)?.size ?? 0;
      const referidasActivadas = referidasEnVentanaPorTorneo.get(t.id) ?? 0;

      let estadoActual: EstadoCobroTorneo = cobro.estado;
      let motivoGratisActual = cobro.motivoGratis;

      const evaluacion = evaluarTorneoAliado({
        montoTorneo: cobro.monto,
        estadoCobro: estadoActual,
        academiasClienteConfirmadas: academiasCliente,
        referidasActivadasEnVentana: referidasActivadas,
        creditosDisponibles: org.creditos,
        parametros: params,
      });

      if (
        t.estado !== 'cancelado' &&
        estadoActual === 'pendiente' &&
        evaluacion.cumpleReglaGratis &&
        evaluacion.motivoGratis
      ) {
        const [actualizado] = await this.db.db
          .update(organizadorCobrosTorneo)
          .set({
            estado: 'gratis',
            motivoGratis: evaluacion.motivoGratis,
            actualizadoEn: new Date(),
          })
          .where(
            and(
              eq(organizadorCobrosTorneo.id, cobro.id),
              eq(organizadorCobrosTorneo.estado, 'pendiente'),
            ),
          )
          .returning({
            estado: organizadorCobrosTorneo.estado,
            motivoGratis: organizadorCobrosTorneo.motivoGratis,
          });
        if (actualizado) {
          estadoActual = actualizado.estado;
          motivoGratisActual = actualizado.motivoGratis;
        }
      }

      torneosVista.push({
        id: t.id,
        nombre: t.nombre,
        estado: t.estado,
        fechaInicio: t.fechaInicio,
        fechaFin: t.fechaFin,
        academiasParticipantes,
        academiasCliente,
        referidasActivadas,
        cobro: {
          id: cobro.id,
          monto: cobro.monto,
          estado: estadoActual,
          motivoGratis: motivoGratisActual,
          creditosUsados: cobro.creditosUsados,
          referenciaPago: cobro.referenciaPago,
          pagadoEn: cobro.pagadoEn ? cobro.pagadoEn.toISOString() : null,
        },
        evaluacion,
      });
    }

    return {
      organizador: org,
      parametros: params,
      instruccionesPago: parametrosFact.instruccionesPago,
      resumen: {
        torneosTotal: torneosVista.length,
        torneosGratis: torneosVista.filter((t) => t.cobro.estado === 'gratis').length,
        torneosPendientes: torneosVista.filter((t) => t.cobro.estado === 'pendiente').length,
        academiasParticipantesUnicas: participantesUnicas.size,
        academiasClienteUnicas: clientesUnicas.size,
        referidasTotal: referidosVista.length,
        referidasActivadas: referidosVista.filter((r) => r.estado === 'activada').length,
      },
      torneos: torneosVista,
      referidos: referidosVista,
      movimientos: movimientosFilas.map((m) => ({
        ...m,
        creadoEn: m.creadoEn.toISOString(),
      })),
    };
  }

  /**
   * Canjea créditos acumulados del organizador para pagar un torneo pendiente.
   * Protege al organizador si el torneo ya califica gratis por clientes o referidas.
   */
  async canjearCreditosEnTorneo(usuarioId: string, organizadorId: string, torneoId: string) {
    await this.exigirMiembro(usuarioId, organizadorId);
    const params = this.parametros();

    const resultado = await this.db.db.transaction(async (tx) => {
      const [org] = await tx
        .select()
        .from(organizadores)
        .where(eq(organizadores.id, organizadorId))
        .for('update');
      if (!org) throw new NotFoundException('Cuenta de organizador no encontrada');

      const [torneo] = await tx
        .select({ id: torneos.id, nombre: torneos.nombre, estado: torneos.estado })
        .from(torneos)
        .where(and(eq(torneos.id, torneoId), eq(torneos.organizadorId, organizadorId)));
      if (!torneo) throw new NotFoundException('Torneo no encontrado en esta cuenta');
      if (torneo.estado === 'cancelado') {
        throw new ConflictException('No se pueden canjear créditos en un torneo cancelado');
      }

      const [cobro] = await tx
        .select()
        .from(organizadorCobrosTorneo)
        .where(eq(organizadorCobrosTorneo.torneoId, torneoId))
        .for('update');
      if (!cobro) throw new NotFoundException('Cobro de torneo no encontrado');
      if (cobro.estado !== 'pendiente') {
        throw new ConflictException('Este torneo ya no tiene saldo pendiente');
      }

      const [clientesConf, referidasAct] = await Promise.all([
        this.contarAcademiasClienteEnTx(tx, torneoId),
        this.contarReferidasActivadasEnVentanaEnTx(tx, torneoId, params.ventanaReferidosDias),
      ]);
      const evaluacion = evaluarTorneoAliado({
        montoTorneo: cobro.monto,
        estadoCobro: cobro.estado,
        academiasClienteConfirmadas: clientesConf,
        referidasActivadasEnVentana: referidasAct,
        creditosDisponibles: org.creditos,
        parametros: params,
      });

      if (evaluacion.cumpleReglaGratis && evaluacion.motivoGratis) {
        await tx
          .update(organizadorCobrosTorneo)
          .set({
            estado: 'gratis',
            motivoGratis: evaluacion.motivoGratis,
            actualizadoEn: new Date(),
          })
          .where(eq(organizadorCobrosTorneo.id, cobro.id));
        // Se responde 409 fuera de la transacción: lanzar aquí desharía el paso a `gratis`.
        return { yaGratis: true as const };
      }

      if (org.creditos < params.creditosCostoTorneo) {
        throw new ConflictException(
          `Necesitas ${params.creditosCostoTorneo} créditos para cubrir este torneo y tienes ${org.creditos}`,
        );
      }

      const ahora = new Date();
      const creditosRestantes = org.creditos - params.creditosCostoTorneo;

      await tx
        .update(organizadores)
        .set({ creditos: creditosRestantes })
        .where(eq(organizadores.id, organizadorId));

      await tx.insert(organizadorCreditosMovimientos).values({
        organizadorId,
        delta: -params.creditosCostoTorneo,
        motivo: 'canje_torneo',
        torneoId,
        nota: `Canje para torneo ${torneo.nombre}`,
        creadoPor: usuarioId,
      });

      await tx
        .update(organizadorCobrosTorneo)
        .set({
          estado: 'pagado_creditos',
          creditosUsados: params.creditosCostoTorneo,
          pagadoEn: ahora,
          actualizadoEn: ahora,
        })
        .where(eq(organizadorCobrosTorneo.id, cobro.id));

      return {
        torneoId,
        estado: 'pagado_creditos' as const,
        creditosUsados: params.creditosCostoTorneo,
        creditosRestantes,
        pagadoEn: ahora.toISOString(),
      };
    });

    if ('yaGratis' in resultado) {
      throw new ConflictException(
        'Este torneo ya califica gratis por la regla de aliados; no necesitas gastar créditos',
      );
    }
    return resultado;
  }

  /**
   * Acredita créditos al organizador aliado cuando una academia invitada activa Yako
   * dentro de la ventana de N días. Se ejecuta dentro de la transacción de `activarYako`,
   * es idempotente (`referido_id` UNIQUE) y promueve el torneo a `gratis` si alcanzó el umbral.
   */
  async acreditarReferidoActivadoEn(
    tx: EjecutorDb,
    entrada: {
      referidoId: string;
      torneoId: string;
      creadoEn: Date;
      activadaEn: Date;
      usuarioId: string;
    },
  ): Promise<number> {
    const params = this.parametros();
    if (
      !referidoDentroDeVentana(entrada.creadoEn, entrada.activadaEn, params.ventanaReferidosDias)
    ) {
      return 0;
    }

    const [torneo] = await tx
      .select({ id: torneos.id, nombre: torneos.nombre, organizadorId: torneos.organizadorId })
      .from(torneos)
      .where(eq(torneos.id, entrada.torneoId))
      .limit(1);
    if (!torneo?.organizadorId) return 0;

    const organizadorId = torneo.organizadorId;
    await tx
      .select({ id: organizadores.id })
      .from(organizadores)
      .where(eq(organizadores.id, organizadorId))
      .for('update');

    const [mov] = await tx
      .insert(organizadorCreditosMovimientos)
      .values({
        organizadorId,
        delta: params.creditosPorReferida,
        motivo: 'referido_activado',
        torneoId: torneo.id,
        referidoId: entrada.referidoId,
        nota: `Academia referida activada desde ${torneo.nombre}`,
        creadoPor: entrada.usuarioId,
      })
      .onConflictDoNothing({ target: organizadorCreditosMovimientos.referidoId })
      .returning({ id: organizadorCreditosMovimientos.id });

    if (!mov) return 0;

    await tx
      .update(organizadores)
      .set({ creditos: sql`${organizadores.creditos} + ${params.creditosPorReferida}` })
      .where(eq(organizadores.id, organizadorId));

    // Si el torneo de origen estaba pendiente y ya cumple referidas activadas en ventana, pasa a gratis.
    const [cobro] = await tx
      .select({ id: organizadorCobrosTorneo.id, estado: organizadorCobrosTorneo.estado })
      .from(organizadorCobrosTorneo)
      .where(eq(organizadorCobrosTorneo.torneoId, torneo.id))
      .for('update');

    if (cobro?.estado === 'pendiente') {
      const totalReferidas = await this.contarReferidasActivadasEnVentanaEnTx(
        tx,
        torneo.id,
        params.ventanaReferidosDias,
      );
      if (totalReferidas >= params.minReferidasActivadasGratis) {
        await tx
          .update(organizadorCobrosTorneo)
          .set({
            estado: 'gratis',
            motivoGratis: 'referidas_activadas',
            actualizadoEn: new Date(),
          })
          .where(eq(organizadorCobrosTorneo.id, cobro.id));
      }
    }

    return params.creditosPorReferida;
  }

  /**
   * Registro interno de pago manual de un torneo de organizador (transferencia).
   * Solo se invoca desde scripts internos de operación/soporte, nunca directo por el cliente.
   */
  async registrarPagoManualTorneo(
    torneoId: string,
    referencia: string,
  ): Promise<{ torneoId: string; estado: 'pagado_manual'; referenciaPago: string }> {
    const ref = referencia.trim();
    if (!ref) throw new BadRequestException('Escribe la referencia del pago');

    return this.db.db.transaction(async (tx) => {
      const [cobro] = await tx
        .select()
        .from(organizadorCobrosTorneo)
        .where(eq(organizadorCobrosTorneo.torneoId, torneoId))
        .for('update');
      if (!cobro) throw new NotFoundException('Cobro de torneo no encontrado');
      if (cobro.estado !== 'pendiente') {
        throw new ConflictException(`El cobro ya está en estado ${cobro.estado}`);
      }

      const [duplicada] = await tx
        .select({ id: organizadorCobrosTorneo.id })
        .from(organizadorCobrosTorneo)
        .where(eq(organizadorCobrosTorneo.referenciaPago, ref))
        .limit(1);
      if (duplicada) {
        throw new ConflictException('Ya existe un pago registrado con esa referencia');
      }

      const ahora = new Date();
      await tx
        .update(organizadorCobrosTorneo)
        .set({
          estado: 'pagado_manual',
          referenciaPago: ref,
          pagadoEn: ahora,
          actualizadoEn: ahora,
        })
        .where(eq(organizadorCobrosTorneo.id, cobro.id));

      await tx
        .update(organizadores)
        .set({ estado: 'activo' })
        .where(
          and(eq(organizadores.id, cobro.organizadorId), eq(organizadores.estado, 'solo_lectura')),
        );

      return { torneoId, estado: 'pagado_manual' as const, referenciaPago: ref };
    });
  }

  /**
   * Genera el comprobante PDF de un pago/abono de inscripción de torneo.
   * Accesible para organizador/staff del torneo o admin de la academia participante.
   */
  async comprobantePagoInscripcion(
    usuarioId: string,
    torneoId: string,
    inscripcionId: string,
    pagoId: string,
  ): Promise<DocumentoPdf | null> {
    const [fila] = await this.db.db
      .select({
        pagoId: torneoInscripcionesPagos.id,
        valor: torneoInscripcionesPagos.valor,
        medio: torneoInscripcionesPagos.medio,
        pagadoEn: torneoInscripcionesPagos.pagadoEn,
        nota: torneoInscripcionesPagos.nota,
        inscripcionId: torneoInscripciones.id,
        nombreEquipo: torneoInscripciones.nombreEquipo,
        valorInscripcion: torneoInscripciones.valorInscripcion,
        academiaParticipanteId: torneoInscripciones.academiaId,
        categoriaNombre: torneoCategorias.nombre,
        torneoId: torneos.id,
        torneoNombre: torneos.nombre,
        academiaOrganizadoraId: torneos.academiaOrganizadoraId,
        organizadorId: torneos.organizadorId,
      })
      .from(torneoInscripcionesPagos)
      .innerJoin(
        torneoInscripciones,
        eq(torneoInscripciones.id, torneoInscripcionesPagos.inscripcionId),
      )
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
      .where(
        and(
          eq(torneoInscripcionesPagos.id, pagoId),
          eq(torneoInscripcionesPagos.inscripcionId, inscripcionId),
          eq(torneos.id, torneoId),
          isNull(torneoInscripcionesPagos.anuladoEn),
        ),
      )
      .limit(1);

    if (!fila) return null;

    const [torneoCompleto] = await this.db.db
      .select()
      .from(torneos)
      .where(eq(torneos.id, torneoId))
      .limit(1);
    if (!torneoCompleto) return null;

    const rolTorneo = await this.torneosService.rolEnTorneo(usuarioId, torneoCompleto);
    const esStaffTorneo = rolTorneo === 'organizador' || rolTorneo === 'staff';
    const esAdminParticipante = fila.academiaParticipanteId
      ? await this.membresias.esAdminDeAcademia(usuarioId, fila.academiaParticipanteId)
      : false;

    if (!esStaffTorneo && !esAdminParticipante) return null;

    const [[suma], nombreOrganizador, nombreAcademiaParticipante] = await Promise.all([
      this.db.db
        .select({
          total: sql<number>`coalesce(sum(${torneoInscripcionesPagos.valor}), 0)::int`,
        })
        .from(torneoInscripcionesPagos)
        .where(
          and(
            eq(torneoInscripcionesPagos.inscripcionId, inscripcionId),
            isNull(torneoInscripcionesPagos.anuladoEn),
          ),
        ),
      fila.academiaOrganizadoraId
        ? this.db.db
            .select({ nombre: academias.nombre })
            .from(academias)
            .where(eq(academias.id, fila.academiaOrganizadoraId))
            .limit(1)
            .then((r) => r[0]?.nombre ?? 'Organizador')
        : fila.organizadorId
          ? this.db.db
              .select({ nombre: organizadores.nombre })
              .from(organizadores)
              .where(eq(organizadores.id, fila.organizadorId))
              .limit(1)
              .then((r) => r[0]?.nombre ?? 'Organizador')
          : Promise.resolve('Organizador'),
      fila.academiaParticipanteId
        ? this.db.db
            .select({ nombre: academias.nombre })
            .from(academias)
            .where(eq(academias.id, fila.academiaParticipanteId))
            .limit(1)
            .then((r) => r[0]?.nombre ?? null)
        : Promise.resolve(null),
    ]);

    return documentoComprobanteInscripcion({
      organizador: nombreOrganizador,
      torneo: fila.torneoNombre,
      categoria: fila.categoriaNombre,
      equipo: fila.nombreEquipo,
      academia: nombreAcademiaParticipante,
      numeroComprobante: `INS-${fila.pagoId.slice(0, 8).toUpperCase()}`,
      monto: fila.valor,
      fecha: fila.pagadoEn,
      medio: fila.medio,
      referencia: fila.nota,
      valorInscripcion: fila.valorInscripcion,
      totalPagado: suma?.total ?? fila.valor,
    });
  }

  private async exigirMiembro(usuarioId: string, organizadorId: string) {
    const [fila] = await this.db.db
      .select({
        id: organizadores.id,
        nombre: organizadores.nombre,
        celular: organizadores.celular,
        correo: organizadores.correo,
        estado: organizadores.estado,
        creditos: organizadores.creditos,
      })
      .from(usuariosOrganizadores)
      .innerJoin(organizadores, eq(organizadores.id, usuariosOrganizadores.organizadorId))
      .where(
        and(
          eq(usuariosOrganizadores.usuarioId, usuarioId),
          eq(usuariosOrganizadores.organizadorId, organizadorId),
        ),
      )
      .limit(1);

    if (!fila) throw new NotFoundException('Cuenta de organizador no encontrada');
    return fila;
  }

  private async contarAcademiasClienteEnTx(tx: EjecutorDb, torneoId: string): Promise<number> {
    const filas = await tx
      .select({
        academiaId: torneoInscripciones.academiaId,
        estadoCuenta: cuentasAcademia.estado,
      })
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

  private async contarReferidasActivadasEnVentanaEnTx(
    tx: EjecutorDb,
    torneoId: string,
    ventanaDias: number,
  ): Promise<number> {
    const filas = await tx
      .select({
        creadoEn: torneoReferidos.creadoEn,
        activadaEn: torneoReferidos.activadaEn,
      })
      .from(torneoReferidos)
      .where(and(eq(torneoReferidos.torneoId, torneoId), eq(torneoReferidos.estado, 'activada')));

    let total = 0;
    for (const f of filas) {
      if (f.activadaEn && referidoDentroDeVentana(f.creadoEn, f.activadaEn, ventanaDias)) {
        total += 1;
      }
    }
    return total;
  }
}
