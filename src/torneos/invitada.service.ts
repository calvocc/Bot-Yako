import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, count, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  consultasIaAcademia,
  cuentasAcademia,
  equipos,
  organizadores,
  torneoCategorias,
  torneoCodigos,
  torneoCodigosCanjes,
  torneoFases,
  torneoInscripciones,
  torneoInvitaciones,
  torneoPartidos,
  torneoReferidos,
  torneos,
} from '../db/schema';
import { abrirCuentaInvitadaEn, leerParametros } from '../facturacion/cuentas.repo';
import { claveSoloLectura, MembresiasService } from '../identidad/membresias.service';
import { normalizarCodigo } from '../invitaciones/invitaciones.service';
import { hoyLocal, sumarDias } from '../partidos/fechas';
import { AliadosService } from './aliados.service';
import { reevaluarCobrosDeAcademiaEn } from './aliados/cobros';
import { CalendarioService } from './calendario.service';
import {
  DIAS_PRUEBA_INVITADA,
  evaluarCicloInvitada,
  motivoBloqueoInvitada,
  type AmbitoEscrituraAcademia,
  type CodigoBloqueoInvitada,
  type EtapaInvitada,
  type EvaluacionCicloInvitada,
  type MotivoBloqueoInvitada,
} from './invitada';

const ESTADOS_TORNEO_ACTIVO_LISTA = ['inscripcion', 'en_curso'] as const;
const ESTADOS_TORNEO_ACTIVO = new Set<string>(ESTADOS_TORNEO_ACTIVO_LISTA);
const ESTADOS_INSCRIPCION_VIGENTE = ['confirmada', 'pendiente'] as const;
const MS_SIETE_DIAS = 7 * 86_400_000;

export interface EstadoAcademiaInvitada extends EvaluacionCicloInvitada {
  esInvitada: true;
  equiposPermitidosIds: string[];
  iaUsadasSemana: number | null;
  torneoOrigen: { id: string; nombre: string } | null;
}

export interface UnirseInvitadaPorCodigoEntrada {
  codigo: string;
  nombreAcademia: string;
  nombreEquipo: string;
  categoriaIds?: string[];
  cantidadTiempos?: number;
  minutosPorTiempo?: number;
}

export interface UnirseInvitadaPorInvitacionEntrada {
  nombreAcademia: string;
  nombreEquipo?: string;
  cantidadTiempos?: number;
  minutosPorTiempo?: number;
}

/**
 * Entrega 4C (`docs/plan-torneos-saas.md` §4.2, §7 y §13):
 * ciclo de vida de una academia invitada por un torneo.
 *
 * - Crea academias en estado `invitada` al canjear un código `equipo` o aceptar
 *   una invitación personal sin tener cuenta previa en Yako, registrando `torneo_referidos`.
 * - Evalúa su etapa (`prueba_completa` 30 días → `plan_invitado` mientras dure su último
 *   torneo → `cierre` 30 días solo lectura → `historial`) y valida bloqueos con código
 *   `plan_invitado` / `invitada_cierre` / `invitada_historial`.
 * - Activa Yako (`POST /academias/:id/activar-yako`): pasa a período de gracia normal sin
 *   perder datos y marca `torneo_referidos` como `activada`.
 */
@Injectable()
export class AcademiaInvitadaService {
  constructor(
    private readonly db: DbService,
    private readonly membresias: MembresiasService,
    private readonly calendario: CalendarioService,
    private readonly aliados: AliadosService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  /**
   * Estado completo del ciclo invitado de una academia. Devuelve `null` si la
   * academia es cliente normal (no está en estado `invitada`).
   */
  async estadoDe(
    academiaId: string,
    hoy: string = hoyLocal(),
    ahora: Date = new Date(),
  ): Promise<EstadoAcademiaInvitada | null> {
    const [cuenta] = await this.db.db
      .select({
        estado: cuentasAcademia.estado,
        invitadaDesde: cuentasAcademia.invitadaDesde,
        creadoEn: cuentasAcademia.creadoEn,
      })
      .from(cuentasAcademia)
      .where(eq(cuentasAcademia.academiaId, academiaId))
      .limit(1);

    if (!cuenta || cuenta.estado !== 'invitada') return null;

    const invitadaDesde = cuenta.invitadaDesde ?? hoyLocal(cuenta.creadoEn);

    const [participaciones, referido] = await Promise.all([
      this.db.db
        .select({
          equipoId: torneoInscripciones.equipoId,
          torneoEstado: torneos.estado,
          fechaFin: torneos.fechaFin,
          actualizadoEn: torneos.actualizadoEn,
        })
        .from(torneoInscripciones)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
        .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
        .where(
          and(
            eq(torneoInscripciones.academiaId, academiaId),
            inArray(torneoInscripciones.estado, [...ESTADOS_INSCRIPCION_VIGENTE]),
          ),
        ),
      this.db.db
        .select({
          torneoId: torneos.id,
          torneoNombre: torneos.nombre,
        })
        .from(torneoReferidos)
        .innerJoin(torneos, eq(torneos.id, torneoReferidos.torneoId))
        .where(eq(torneoReferidos.academiaId, academiaId))
        .orderBy(desc(torneoReferidos.creadoEn))
        .limit(1)
        .then((filas) => filas[0] ?? null),
    ]);

    const equiposPermitidos = new Set<string>();
    let tieneTorneoActivo = false;
    let fechaFinUltimoTorneo: string | null = null;

    for (const p of participaciones) {
      if (ESTADOS_TORNEO_ACTIVO.has(p.torneoEstado)) {
        tieneTorneoActivo = true;
        if (p.equipoId) equiposPermitidos.add(p.equipoId);
      } else {
        const fin = p.fechaFin ?? hoyLocal(p.actualizadoEn);
        if (!fechaFinUltimoTorneo || fin > fechaFinUltimoTorneo) {
          fechaFinUltimoTorneo = fin;
        }
      }
    }

    const ciclo = evaluarCicloInvitada({
      invitadaDesde,
      hoy,
      tieneTorneoActivo,
      fechaFinUltimoTorneo,
    });

    let iaUsadasSemana: number | null = null;
    if (ciclo.topeIaSemanal !== null && ciclo.topeIaSemanal > 0) {
      const desde = new Date(ahora.getTime() - MS_SIETE_DIAS);
      const [{ total }] = await this.db.db
        .select({ total: count() })
        .from(consultasIaAcademia)
        .where(
          and(
            eq(consultasIaAcademia.academiaId, academiaId),
            gte(consultasIaAcademia.creadoEn, desde),
          ),
        );
      iaUsadasSemana = Number(total);
    }

    return {
      esInvitada: true,
      ...ciclo,
      equiposPermitidosIds: [...equiposPermitidos],
      iaUsadasSemana,
      torneoOrigen: referido ? { id: referido.torneoId, nombre: referido.torneoNombre } : null,
    };
  }

  /**
   * Evalúa si una operación de escritura está bloqueada para una academia invitada.
   * Devuelve `null` si es cliente normal o si la acción está permitida en su etapa.
   */
  async evaluarBloqueoEscritura(
    academiaId: string,
    ambito: AmbitoEscrituraAcademia,
    equipoIds?: string | readonly string[],
    hoy: string = hoyLocal(),
  ): Promise<MotivoBloqueoInvitada | null> {
    const [cuenta] = await this.db.db
      .select({
        estado: cuentasAcademia.estado,
        invitadaDesde: cuentasAcademia.invitadaDesde,
        creadoEn: cuentasAcademia.creadoEn,
      })
      .from(cuentasAcademia)
      .where(eq(cuentasAcademia.academiaId, academiaId))
      .limit(1);

    if (!cuenta || cuenta.estado !== 'invitada') return null;

    const invitadaDesde = cuenta.invitadaDesde ?? hoyLocal(cuenta.creadoEn);
    const pruebaHasta = sumarDias(invitadaDesde, DIAS_PRUEBA_INVITADA - 1);
    if (hoy <= pruebaHasta) return null;

    const participaciones = await this.db.db
      .select({
        equipoId: torneoInscripciones.equipoId,
        torneoEstado: torneos.estado,
        fechaFin: torneos.fechaFin,
        actualizadoEn: torneos.actualizadoEn,
      })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
      .where(
        and(
          eq(torneoInscripciones.academiaId, academiaId),
          inArray(torneoInscripciones.estado, [...ESTADOS_INSCRIPCION_VIGENTE]),
        ),
      );

    const equiposPermitidos = new Set<string>();
    let tieneTorneoActivo = false;
    let fechaFinUltimoTorneo: string | null = null;

    for (const p of participaciones) {
      if (ESTADOS_TORNEO_ACTIVO.has(p.torneoEstado)) {
        tieneTorneoActivo = true;
        if (p.equipoId) equiposPermitidos.add(p.equipoId);
      } else {
        const fin = p.fechaFin ?? hoyLocal(p.actualizadoEn);
        if (!fechaFinUltimoTorneo || fin > fechaFinUltimoTorneo) {
          fechaFinUltimoTorneo = fin;
        }
      }
    }

    const ciclo = evaluarCicloInvitada({
      invitadaDesde,
      hoy,
      tieneTorneoActivo,
      fechaFinUltimoTorneo,
    });

    const ids = typeof equipoIds === 'string' ? [equipoIds] : equipoIds ? [...equipoIds] : [];
    const equipoPermitidoEnTorneo =
      ambito === 'equipo' && ids.some((id) => equiposPermitidos.has(id));

    return motivoBloqueoInvitada({
      etapa: ciclo.etapa,
      ambito,
      equipoPermitidoEnTorneo,
    });
  }

  /**
   * Para `AgenteAcademiaService` y `AgenteService`: devuelve el límite semanal de IA
   * si la academia invitada ya salió de la prueba completa (5/semana en `plan_invitado`,
   * 0 en cierre/historial).
   */
  async cuotaIaPara(
    academiaId: string,
    ahora: Date = new Date(),
  ): Promise<{
    etapa: EtapaInvitada;
    motivo: CodigoBloqueoInvitada;
    limiteSemanal: number;
    usadasSemana: number;
  } | null> {
    const estado = await this.estadoDe(academiaId, hoyLocal(ahora), ahora);
    if (!estado || estado.topeIaSemanal === null) return null;
    const motivo: CodigoBloqueoInvitada =
      estado.etapa === 'plan_invitado'
        ? 'plan_invitado'
        : estado.etapa === 'cierre'
          ? 'invitada_cierre'
          : 'invitada_historial';
    return {
      etapa: estado.etapa,
      motivo,
      limiteSemanal: estado.topeIaSemanal,
      usadasSemana: estado.iaUsadasSemana ?? 0,
    };
  }

  /** Variante por equipo para `AgenteService` (IA por equipo en el bot). */
  async cuotaIaDeEquipo(
    equipoId: string,
    ahora: Date = new Date(),
  ): Promise<{
    etapa: EtapaInvitada;
    motivo: CodigoBloqueoInvitada;
    limiteSemanal: number;
    usadasSemana: number;
  } | null> {
    const [equipo] = await this.db.db
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, equipoId))
      .limit(1);
    if (!equipo) return null;
    return this.cuotaIaPara(equipo.academiaId, ahora);
  }

  /**
   * Academias (de las dadas) donde cobros y encuestas están desactivados por ser
   * invitadas fuera de la prueba completa de 30 días. Se resuelve en 1 sola consulta.
   */
  async academiasSinCobrosNiEncuestasFamilia(
    academiaIds: readonly string[],
    hoy: string = hoyLocal(),
  ): Promise<Set<string>> {
    const unicas = [...new Set(academiaIds)];
    if (!unicas.length) return new Set();

    const invitadas = await this.db.db
      .select({
        academiaId: cuentasAcademia.academiaId,
        invitadaDesde: cuentasAcademia.invitadaDesde,
        creadoEn: cuentasAcademia.creadoEn,
      })
      .from(cuentasAcademia)
      .where(
        and(inArray(cuentasAcademia.academiaId, unicas), eq(cuentasAcademia.estado, 'invitada')),
      );
    if (!invitadas.length) return new Set();

    const bloqueadas = new Set<string>();
    for (const fila of invitadas) {
      const invitadaDesde = fila.invitadaDesde ?? hoyLocal(fila.creadoEn);
      const pruebaHasta = sumarDias(invitadaDesde, DIAS_PRUEBA_INVITADA - 1);
      if (hoy > pruebaHasta) bloqueadas.add(fila.academiaId);
    }
    return bloqueadas;
  }

  /**
   * Academias invitadas que ya están en etapa `cierre` o `historial` (solo lectura total),
   * evaluadas en lote (máximo 2 consultas) para integrarse al bot (`MembresiasService`).
   */
  async academiasInvitadasEnSoloLectura(
    academiaIds: readonly string[],
    hoy: string = hoyLocal(),
  ): Promise<Set<string>> {
    const fueraDePrueba = await this.academiasSinCobrosNiEncuestasFamilia(academiaIds, hoy);
    if (!fueraDePrueba.size) return new Set();

    const activas = await this.db.db
      .selectDistinct({ academiaId: torneoInscripciones.academiaId })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
      .where(
        and(
          inArray(torneoInscripciones.academiaId, [...fueraDePrueba]),
          inArray(torneoInscripciones.estado, [...ESTADOS_INSCRIPCION_VIGENTE]),
          inArray(torneos.estado, [...ESTADOS_TORNEO_ACTIVO_LISTA]),
        ),
      );
    const conTorneoActivo = new Set(
      activas.map((a) => a.academiaId).filter((id): id is string => Boolean(id)),
    );

    const bloqueadas = new Set<string>();
    for (const id of fueraDePrueba) {
      if (!conTorneoActivo.has(id)) bloqueadas.add(id);
    }
    return bloqueadas;
  }

  /**
   * Crea una nueva academia en estado `invitada` al canjear un código `equipo`
   * de un torneo abierto, crea su primer equipo, lo inscribe como pendiente y
   * registra la fila en `torneo_referidos`.
   */
  async unirsePorCodigo(
    usuarioId: string,
    entrada: UnirseInvitadaPorCodigoEntrada,
    hoy: string = hoyLocal(),
  ) {
    const codigo = normalizarCodigo(entrada.codigo);
    const nombreAcademia = entrada.nombreAcademia.trim();
    const nombreEquipo = entrada.nombreEquipo.trim();
    if (!nombreAcademia) throw new BadRequestException('Escribe el nombre de tu academia');
    if (!nombreEquipo) throw new BadRequestException('Escribe el nombre de tu equipo');

    const existentes = await this.membresias.academiasQueAdministra(usuarioId);
    if (existentes.length > 0) {
      throw new ConflictException(
        'Ya tienes una academia en Yako; inscribe uno de tus equipos en lugar de crear una academia invitada',
      );
    }

    const tiempos = entrada.cantidadTiempos ?? 2;
    const minutos = entrada.minutosPorTiempo ?? 25;

    return this.db.db.transaction(async (tx) => {
      const [c] = await tx
        .select()
        .from(torneoCodigos)
        .where(eq(torneoCodigos.codigo, codigo))
        .for('update');
      const vencido = c && (c.revocadoEn || (c.expiraEn && c.expiraEn < new Date()));
      if (!c || vencido) throw new NotFoundException('El código no existe o ya no sirve');
      if (c.proposito !== 'equipo') {
        throw new BadRequestException('Este código no es de inscripción de equipos');
      }

      const [{ usados }] = await tx
        .select({ usados: count() })
        .from(torneoCodigosCanjes)
        .where(eq(torneoCodigosCanjes.codigoId, c.id));
      if (usados >= c.usosMaximos) throw new ConflictException('El código ya se usó');

      const [torneo] = await tx.select().from(torneos).where(eq(torneos.id, c.torneoId));
      if (!torneo) throw new NotFoundException('Torneo no encontrado');
      await this.exigirDuenoTorneoActivoEn(tx, torneo);
      if (torneo.estado !== 'borrador' && torneo.estado !== 'inscripcion') {
        throw new ConflictException('La inscripción de este torneo ya cerró');
      }
      if (!torneo.inscripcionAbierta) {
        throw new ConflictException('El enlace abierto está apagado');
      }

      const categoriaIds = c.categoriaId
        ? [c.categoriaId]
        : [...new Set(entrada.categoriaIds ?? [])];
      if (!categoriaIds.length) throw new BadRequestException('Elige al menos una categoría');

      const cats = await tx
        .select()
        .from(torneoCategorias)
        .where(
          and(inArray(torneoCategorias.id, categoriaIds), eq(torneoCategorias.torneoId, torneo.id)),
        );
      if (cats.length !== categoriaIds.length) {
        throw new NotFoundException('Categoría no encontrada en este torneo');
      }
      if (cats.some((cat) => cat.inscripcionCerrada)) {
        throw new ConflictException('La inscripción de esa categoría ya cerró');
      }

      const { academia, equipo } = await this.crearAcademiaInvitadaEnTx(
        tx,
        usuarioId,
        nombreAcademia,
        nombreEquipo,
        tiempos,
        minutos,
        torneo.id,
        hoy,
      );

      const creadas: { id: string; categoriaId: string }[] = [];
      for (const cat of cats) {
        const [ins] = await tx
          .insert(torneoInscripciones)
          .values({
            categoriaId: cat.id,
            nombreEquipo: equipo.nombre,
            academiaId: academia.id,
            equipoId: equipo.id,
            origen: 'enlace_abierto',
            valorInscripcion: cat.valorInscripcion,
          })
          .returning({ id: torneoInscripciones.id, categoriaId: torneoInscripciones.categoriaId });
        creadas.push(ins);
      }

      await tx
        .insert(torneoCodigosCanjes)
        .values({ codigoId: c.id, usuarioId, equipoId: equipo.id })
        .onConflictDoNothing();

      return {
        torneoId: torneo.id,
        torneo: torneo.nombre,
        rol: null,
        academia,
        equipo,
        inscripciones: creadas,
      };
    });
  }

  /**
   * Crea una academia en estado `invitada` al aceptar/completar una invitación
   * personal (`/torneo-invitaciones/:token`) desde un usuario sin academia previa.
   */
  async unirsePorInvitacion(
    usuarioId: string,
    token: string,
    entrada: UnirseInvitadaPorInvitacionEntrada,
    hoy: string = hoyLocal(),
  ) {
    const nombreAcademia = entrada.nombreAcademia.trim();
    if (!nombreAcademia) throw new BadRequestException('Escribe el nombre de tu academia');

    const existentes = await this.membresias.academiasQueAdministra(usuarioId);
    if (existentes.length > 0) {
      throw new ConflictException(
        'Ya tienes una academia en Yako; elige uno de tus equipos para aceptar esta invitación',
      );
    }

    const tiempos = entrada.cantidadTiempos ?? 2;
    const minutos = entrada.minutosPorTiempo ?? 25;

    return this.db.db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(torneoInvitaciones)
        .where(eq(torneoInvitaciones.token, token))
        .for('update');
      if (!inv) throw new NotFoundException('Invitación no encontrada');
      if (inv.estado === 'rechazada') {
        throw new ConflictException('Esta invitación ya fue rechazada');
      }
      if (inv.academiaId) {
        throw new ConflictException(
          'Esta invitación ya está vinculada a una academia; usa la opción de elegir equipos',
        );
      }

      const [torneo] = await tx.select().from(torneos).where(eq(torneos.id, inv.torneoId));
      if (!torneo || torneo.estado === 'cancelado' || torneo.estado === 'finalizado') {
        throw new ConflictException('El torneo ya está cancelado o finalizado');
      }
      await this.exigirDuenoTorneoActivoEn(tx, torneo);

      const nombreEquipo = (entrada.nombreEquipo ?? inv.nombreEquipo).trim();
      if (!nombreEquipo) throw new BadRequestException('Escribe el nombre de tu equipo');

      const { academia, equipo } = await this.crearAcademiaInvitadaEnTx(
        tx,
        usuarioId,
        nombreAcademia,
        nombreEquipo,
        tiempos,
        minutos,
        torneo.id,
        hoy,
      );

      await tx
        .update(torneoInvitaciones)
        .set({
          academiaId: academia.id,
          estado: 'aceptada',
          respondidaEn: new Date(),
        })
        .where(eq(torneoInvitaciones.id, inv.id));

      const inscs = await tx
        .update(torneoInscripciones)
        .set({
          academiaId: academia.id,
          equipoId: equipo.id,
          nombreEquipo: equipo.nombre,
        })
        .where(eq(torneoInscripciones.invitacionId, inv.id))
        .returning({ id: torneoInscripciones.id, categoriaId: torneoInscripciones.categoriaId });

      if (inscs.length) {
        const inscIds = inscs.map((i) => i.id);
        const afectados = await tx
          .select({ id: torneoPartidos.id })
          .from(torneoPartidos)
          .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
          .where(
            and(
              sql`${torneoFases.estado} <> 'borrador'`,
              or(
                inArray(torneoPartidos.localId, inscIds),
                inArray(torneoPartidos.visitanteId, inscIds),
              ),
            ),
          );
        for (const p of afectados) {
          await this.calendario.sincronizarPartido(p.id, usuarioId, tx);
        }
      }

      return {
        torneoId: torneo.id,
        torneo: torneo.nombre,
        academia,
        equipo,
        inscripciones: inscs,
      };
    });
  }

  /**
   * Activa Yako para una academia invitada: pasa al período de gracia normal
   * (sin perder ningún dato) y marca su fila de `torneo_referidos` como `activada`.
   */
  async activarYako(usuarioId: string, academiaId: string, hoy: string = hoyLocal()) {
    if (!(await this.membresias.esAdminDeAcademia(usuarioId, academiaId))) {
      throw new ForbiddenException('Solo un administrador de la academia puede activar Yako');
    }

    const resultado = await this.db.db.transaction(async (tx) => {
      const [cuenta] = await tx
        .select({
          estado: cuentasAcademia.estado,
          graciaHasta: cuentasAcademia.graciaHasta,
        })
        .from(cuentasAcademia)
        .where(eq(cuentasAcademia.academiaId, academiaId))
        .for('update')
        .limit(1);

      if (!cuenta) throw new NotFoundException('Cuenta de academia no encontrada');
      if (cuenta.estado !== 'invitada') {
        throw new ConflictException('Esta academia ya tiene Yako activado');
      }

      const { diasGracia } = await leerParametros(tx);
      const graciaHasta = sumarDias(hoy, diasGracia - 1);

      await tx
        .update(cuentasAcademia)
        .set({
          estado: 'gracia',
          graciaHasta,
          actualizadoEn: new Date(),
        })
        .where(eq(cuentasAcademia.academiaId, academiaId));

      const ahora = new Date();
      const referidos = await tx
        .update(torneoReferidos)
        .set({ estado: 'activada', activadaEn: ahora })
        .where(
          and(eq(torneoReferidos.academiaId, academiaId), eq(torneoReferidos.estado, 'invitada')),
        )
        .returning({
          id: torneoReferidos.id,
          torneoId: torneoReferidos.torneoId,
          creadoEn: torneoReferidos.creadoEn,
        });

      let creditosAcreditados = 0;
      for (const ref of referidos) {
        creditosAcreditados += await this.aliados.acreditarReferidoActivadoEn(tx, {
          referidoId: ref.id,
          torneoId: ref.torneoId,
          creadoEn: ref.creadoEn,
          activadaEn: ahora,
          usuarioId,
        });
      }

      // Ya es academia cliente: cuenta para la regla de gratis de los torneos de
      // organizador donde tiene equipos confirmados.
      await reevaluarCobrosDeAcademiaEn(tx, academiaId, this.aliados.parametros());

      return {
        academiaId,
        estado: 'gracia' as const,
        graciaHasta,
        referidoActivado: referidos.length > 0,
        creditosAcreditados,
      };
    });

    await this.cache?.invalidar(claveSoloLectura(academiaId));
    return resultado;
  }

  private async crearAcademiaInvitadaEnTx(
    tx: EjecutorDb,
    usuarioId: string,
    nombreAcademia: string,
    nombreEquipo: string,
    cantidadTiempos: number,
    minutosPorTiempo: number,
    torneoId: string,
    hoy: string,
  ) {
    const [academia] = await tx
      .insert(academias)
      .values({ nombre: nombreAcademia })
      .returning({ id: academias.id, nombre: academias.nombre });

    await abrirCuentaInvitadaEn(tx, academia.id, hoy);

    const [equipo] = await tx
      .insert(equipos)
      .values({
        academiaId: academia.id,
        nombre: nombreEquipo,
        cantidadTiemposDefault: cantidadTiempos,
        minutosPorTiempoDefault: minutosPorTiempo,
      })
      .returning({ id: equipos.id, nombre: equipos.nombre, academiaId: equipos.academiaId });

    await this.membresias.asignarRol(usuarioId, equipo.id, 'admin', tx);

    await tx
      .insert(torneoReferidos)
      .values({
        torneoId,
        academiaId: academia.id,
        estado: 'invitada',
      })
      .onConflictDoNothing();

    return { academia, equipo };
  }

  private async exigirDuenoTorneoActivoEn(
    tx: EjecutorDb,
    torneo: { academiaOrganizadoraId: string | null; organizadorId: string | null },
  ): Promise<void> {
    if (torneo.academiaOrganizadoraId) {
      if (await this.membresias.academiaEnSoloLectura(torneo.academiaOrganizadoraId)) {
        throw new ForbiddenException(
          'La academia organizadora está en solo lectura hasta pagar la factura de Yako',
        );
      }
      return;
    }
    if (torneo.organizadorId) {
      const [org] = await tx
        .select({ estado: organizadores.estado })
        .from(organizadores)
        .where(eq(organizadores.id, torneo.organizadorId));
      if (org?.estado === 'solo_lectura') {
        throw new ForbiddenException('La cuenta de organizador está en solo lectura');
      }
    }
  }
}
