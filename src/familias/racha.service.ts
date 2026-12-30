import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { SesionActiva } from '../api/sesiones.service';
import { DbService } from '../db/db.service';
import {
  academias,
  acudientesContacto,
  equipos,
  familiasEquipo,
  insigniasCatalogo,
  insigniasLogros,
  insigniasNiveles,
  jugadores,
  personas,
  rachaConfig,
  rachaDias,
  retosCatalogo,
  retosCumplidos,
  retosSemana,
  usuariosJugadores,
} from '../db/schema';
import type { PausaRacha, VigenciaDiasEntreno } from '../db/schema/racha';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import {
  lunesDeSemana,
  resolverSemana,
  type PosicionReto,
  type RangoEdadNino,
} from '../insignias/catalogo';
import { hoyLocal, sumarDias } from '../partidos/fechas';
import { planVigenteDePersonas } from './plan-vigente';
import {
  calcularRacha,
  dentroDeVentanaRetroactiva,
  diaSemanaDe,
  diasEntrenoEnFecha,
  HITOS_INSIGNIA_RACHA,
  MAX_COMODINES_MES,
  normalizarDiasEntreno,
  rangoEdadEfectivo,
  requiereAvisoSuperficieBlanda,
  seleccionarRetoSeguro,
  type HitoInsigniaRacha,
  type MarcaRacha,
  type OrigenRacha,
  type RetoConSeguridad,
} from './racha';
import type { CompletarRetoDto, ConfigurarRachaDto, MarcarDiaRachaDto } from './racha.dto';

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const DIAS_ENTRENO_DEFECTO = [1, 3, 5];

const ABREV_POSICION: Record<PosicionReto, string> = {
  arquero: 'ARQ',
  defensa: 'DEF',
  medio: 'MED',
  delantero: 'DEL',
};

function normalizarPosicion(pos: string | null | undefined): PosicionReto | null {
  if (!pos) return null;
  if (pos === 'mediocampista') return 'medio';
  if (pos === 'arquero' || pos === 'defensa' || pos === 'medio' || pos === 'delantero') {
    return pos;
  }
  return null;
}

function tituloEpicoDe(
  nombre: string,
  posicion: PosicionReto | null,
  esDeLaSemana: boolean,
): string {
  if (esDeLaSemana) return `Misión de la semana: ${nombre}`;
  if (posicion) return `Misión ${ABREV_POSICION[posicion]}: ${nombre}`;
  return `Misión: ${nombre}`;
}

interface ContextoNino {
  personaId: string;
  nombre: string;
  fechaNacimiento: string | null;
  jugadorId: string | null;
  posicion: PosicionReto | null;
  esEquipoFamilia: boolean;
  tienePlus: boolean;
}

/**
 * Servicio de racha deportiva y retos semanales con los 3 filtros inteligentes
 * de seguridad (Entrega 2 de `docs/yako-familias.md`).
 */
@Injectable()
export class RachaService {
  constructor(private readonly db: DbService) {}

  /**
   * Verifica que la sesión actual pertenezca a una familia autorizada del niño
   * (ya sea en un equipo de familias confirmado o como acudiente en una academia).
   */
  private async exigirContextoNino(sesion: SesionActiva, personaId: string): Promise<ContextoNino> {
    if (sesion.invitadoId) {
      throw new ForbiddenException('Las cuentas invitadas no pueden gestionar la racha');
    }

    const [persona] = await this.db.db
      .select({
        id: personas.id,
        nombre: personas.nombre,
        fechaNacimiento: personas.fechaNacimiento,
      })
      .from(personas)
      .where(eq(personas.id, personaId))
      .limit(1);

    if (!persona) {
      throw new NotFoundException('Niño no encontrado');
    }

    const [filasFamilia, filasAcudiente, filasVinculo, vigentes, filasJugadores] =
      await Promise.all([
        this.db.db
          .select({
            jugadorId: familiasEquipo.jugadorId,
            posicion: familiasEquipo.posicion,
          })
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
        this.db.db
          .select({ jugadorId: usuariosJugadores.jugadorId })
          .from(usuariosJugadores)
          .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
          .where(
            and(
              eq(jugadores.personaId, personaId),
              eq(usuariosJugadores.usuarioId, sesion.usuarioId),
            ),
          )
          .limit(1),
        planVigenteDePersonas(this.db.db, [personaId], hoyLocal()),
        this.db.db
          .select({
            id: jugadores.id,
            posicion: jugadores.posicion,
            tipoAcademia: academias.tipo,
          })
          .from(jugadores)
          .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
          .innerJoin(academias, eq(academias.id, equipos.academiaId))
          .where(and(eq(jugadores.personaId, personaId), eq(jugadores.activo, true)))
          .orderBy(desc(jugadores.creadoEn)),
      ]);

    const enEquipoFamilia = filasFamilia.length > 0;
    const enAcademia = filasAcudiente.length > 0 || filasVinculo.length > 0;

    if (!enEquipoFamilia && !enAcademia) {
      throw new NotFoundException('Niño no encontrado');
    }

    const jugadorPrincipal = filasJugadores[0] ?? null;
    const esEquipoFamilia =
      enEquipoFamilia || filasJugadores.some((j) => j.tipoAcademia === 'familia');
    const tienePlus = vigentes.get(personaId)?.esPago ?? false;

    const posicion =
      normalizarPosicion(filasFamilia[0]?.posicion) ??
      normalizarPosicion(jugadorPrincipal?.posicion) ??
      null;

    return {
      personaId: persona.id,
      nombre: persona.nombre,
      fechaNacimiento: persona.fechaNacimiento ?? null,
      jugadorId: filasFamilia[0]?.jugadorId ?? jugadorPrincipal?.id ?? null,
      posicion,
      esEquipoFamilia,
      tienePlus,
    };
  }

  /** Nivel actual del niño (1 Promesa .. 5 Leyenda) para priorizar dificultad de retos. */
  private async nivelActualDe(jugadorId: string | null): Promise<number> {
    if (!jugadorId) return 1;
    const [fila] = await this.db.db
      .select({ nivel: insigniasNiveles.nivel })
      .from(insigniasNiveles)
      .where(
        and(
          eq(insigniasNiveles.jugadorId, jugadorId),
          eq(insigniasNiveles.temporada, temporadaActual()),
        ),
      )
      .orderBy(desc(insigniasNiveles.nivel))
      .limit(1);
    return fila?.nivel ?? 1;
  }

  /** Lee del catálogo las insignias activas con métrica `dias_racha` (editables desde `/admin`). */
  private async hitosInsigniasRacha(): Promise<readonly HitoInsigniaRacha[]> {
    const filas = await this.db.db
      .select({
        clave: insigniasCatalogo.clave,
        nombre: insigniasCatalogo.nombre,
        cantidad: insigniasCatalogo.cantidad,
      })
      .from(insigniasCatalogo)
      .where(
        and(eq(insigniasCatalogo.metrica, 'dias_racha'), isNull(insigniasCatalogo.archivadaEn)),
      )
      .orderBy(asc(insigniasCatalogo.cantidad), asc(insigniasCatalogo.nombre));

    if (filas.length === 0) return HITOS_INSIGNIA_RACHA;
    return filas.map((f) => ({ clave: f.clave, dias: f.cantidad, nombre: f.nombre }));
  }

  /** Registra en `insignias_logros` (con 0 puntos) las insignias de racha alcanzadas. */
  private async sincronizarInsigniasRacha(
    jugadorId: string | null,
    clavesAlcanzadas: readonly string[],
    hoy: string,
  ): Promise<void> {
    if (!jugadorId || clavesAlcanzadas.length === 0) return;
    const temporada = temporadaActual();
    await this.db.db
      .insert(insigniasLogros)
      .values(
        clavesAlcanzadas.map((logro) => ({
          jugadorId,
          temporada,
          logro,
          fecha: hoy,
          puntosGanados: 0,
        })),
      )
      .onConflictDoNothing();
  }

  /** Resuelve las misiones seguras asignadas al niño para `semana` (compartido por GET y completar). */
  private async resolverMisionesSemana(
    ctx: ContextoNino,
    semana: string,
    rangoEdad: RangoEdadNino | null,
    nivel: number,
  ) {
    const [bibliotecaDb, [programada], historialSemanas, cumplidosSemana] = await Promise.all([
      this.db.db
        .select()
        .from(retosCatalogo)
        .where(isNull(retosCatalogo.archivadoEn))
        .orderBy(asc(retosCatalogo.nombre)),
      this.db.db.select().from(retosSemana).where(eq(retosSemana.semana, semana)).limit(1),
      this.db.db.select().from(retosSemana).orderBy(asc(retosSemana.semana)),
      this.db.db
        .select()
        .from(retosCumplidos)
        .where(and(eq(retosCumplidos.personaId, ctx.personaId), eq(retosCumplidos.semana, semana))),
    ]);

    const ultimoUso = new Map<string, string>();
    for (const s of historialSemanas) {
      if (s.semana >= semana) continue;
      for (const id of [
        s.retoSemanaId,
        s.retoArqueroId,
        s.retoDefensaId,
        s.retoMedioId,
        s.retoDelanteroId,
      ]) {
        if (id) ultimoUso.set(id, s.semana);
      }
    }

    const biblioteca: RetoConSeguridad[] = bibliotecaDb.map((r) => ({
      id: r.id,
      nombre: r.nombre,
      comoSeHace: r.comoSeHace,
      material: r.material ?? null,
      mediaUrl: r.mediaUrl ?? null,
      posiciones: r.posiciones,
      edad: r.edad,
      nivelImpacto: r.nivelImpacto,
      tipoSuperficie: r.tipoSuperficie,
      nivelDificultad: r.nivelDificultad,
      meta: r.meta,
      unidad: r.unidad,
      puntos: r.puntos,
      esDestacado: r.esDestacado,
      archivadoEn: r.archivadoEn,
    }));
    const porId = new Map(biblioteca.map((r) => [r.id, r]));

    const semanaResuelta = resolverSemana({
      semana,
      programada: programada ?? null,
      biblioteca,
      ultimoUso,
    });

    // Si la semana no estaba programada (o tenía casillas vacías), guardamos lo escogido
    // para que no cambie a mitad de semana y para que `ultimoUso` rote la próxima semana.
    if (semanaResuelta.autocompletada) {
      await this.db.db
        .insert(retosSemana)
        .values({
          semana,
          retoSemanaId: semanaResuelta.retoSemanaId,
          retoArqueroId: semanaResuelta.retoArqueroId,
          retoDefensaId: semanaResuelta.retoDefensaId,
          retoMedioId: semanaResuelta.retoMedioId,
          retoDelanteroId: semanaResuelta.retoDelanteroId,
          insigniaSorpresaClave: semanaResuelta.insigniaSorpresaClave,
        })
        .onConflictDoUpdate({
          target: retosSemana.semana,
          set: {
            retoSemanaId: sql`coalesce(${retosSemana.retoSemanaId}, excluded.reto_semana_id)`,
            retoArqueroId: sql`coalesce(${retosSemana.retoArqueroId}, excluded.reto_arquero_id)`,
            retoDefensaId: sql`coalesce(${retosSemana.retoDefensaId}, excluded.reto_defensa_id)`,
            retoMedioId: sql`coalesce(${retosSemana.retoMedioId}, excluded.reto_medio_id)`,
            retoDelanteroId: sql`coalesce(${retosSemana.retoDelanteroId}, excluded.reto_delantero_id)`,
          },
        });
    }

    const cumplidosPorReto = new Map(cumplidosSemana.map((c) => [c.retoId, c]));
    const elegidosIds = new Set<string>();
    const misiones: {
      id: string;
      tituloEpico: string;
      nombre: string;
      material: string | null;
      mediaUrl: string | null;
      comoSeHace: string;
      meta: number;
      unidad: string;
      puntos: number;
      nivelImpacto: string;
      tipoSuperficie: string;
      nivelDificultad: string;
      avisoSuperficieBlanda: boolean;
      esDeLaSemana: boolean;
      cuentaEnRanking: boolean;
      completado: boolean;
      completadoEn: string | null;
      bloqueadoPorPlus: boolean;
    }[] = [];

    // 1. Reto de la semana (público para todos, filtrado por seguridad).
    const retoSemanaSeguro = seleccionarRetoSeguro({
      candidato: semanaResuelta.retoSemanaId
        ? (porId.get(semanaResuelta.retoSemanaId) ?? null)
        : null,
      biblioteca,
      posicion: null,
      rangoEdad,
      nivel,
    });

    if (retoSemanaSeguro) {
      elegidosIds.add(retoSemanaSeguro.id);
      const cumplido = cumplidosPorReto.get(retoSemanaSeguro.id);
      misiones.push({
        id: retoSemanaSeguro.id,
        tituloEpico: tituloEpicoDe(retoSemanaSeguro.nombre, null, true),
        nombre: retoSemanaSeguro.nombre,
        material: retoSemanaSeguro.material,
        mediaUrl: retoSemanaSeguro.mediaUrl ?? null,
        comoSeHace: retoSemanaSeguro.comoSeHace,
        meta: retoSemanaSeguro.meta,
        unidad: retoSemanaSeguro.unidad,
        puntos: retoSemanaSeguro.puntos,
        nivelImpacto: retoSemanaSeguro.nivelImpacto,
        tipoSuperficie: retoSemanaSeguro.tipoSuperficie,
        nivelDificultad: retoSemanaSeguro.nivelDificultad,
        avisoSuperficieBlanda: requiereAvisoSuperficieBlanda(retoSemanaSeguro),
        esDeLaSemana: true,
        cuentaEnRanking: true,
        completado: Boolean(cumplido),
        completadoEn: cumplido?.fecha ?? null,
        bloqueadoPorPlus: false,
      });
    }

    // 2. Reto de su posición (abierto en equipo de familia o Plus; con candado en academia sin Plus).
    if (ctx.posicion) {
      const idPorPos: Record<PosicionReto, string | null> = {
        arquero: semanaResuelta.retoArqueroId,
        defensa: semanaResuelta.retoDefensaId,
        medio: semanaResuelta.retoMedioId,
        delantero: semanaResuelta.retoDelanteroId,
      };
      const candidatoPos = idPorPos[ctx.posicion]
        ? (porId.get(idPorPos[ctx.posicion]!) ?? null)
        : null;
      const retoPosSeguro = seleccionarRetoSeguro({
        candidato: candidatoPos,
        biblioteca,
        posicion: ctx.posicion,
        rangoEdad,
        nivel,
        excluirIds: elegidosIds,
      });

      if (retoPosSeguro) {
        const cumplido = cumplidosPorReto.get(retoPosSeguro.id);
        misiones.push({
          id: retoPosSeguro.id,
          tituloEpico: tituloEpicoDe(retoPosSeguro.nombre, ctx.posicion, false),
          nombre: retoPosSeguro.nombre,
          material: retoPosSeguro.material,
          mediaUrl: retoPosSeguro.mediaUrl ?? null,
          comoSeHace: retoPosSeguro.comoSeHace,
          meta: retoPosSeguro.meta,
          unidad: retoPosSeguro.unidad,
          puntos: retoPosSeguro.puntos,
          nivelImpacto: retoPosSeguro.nivelImpacto,
          tipoSuperficie: retoPosSeguro.tipoSuperficie,
          nivelDificultad: retoPosSeguro.nivelDificultad,
          avisoSuperficieBlanda: requiereAvisoSuperficieBlanda(retoPosSeguro),
          esDeLaSemana: false,
          cuentaEnRanking: false,
          completado: Boolean(cumplido),
          completadoEn: cumplido?.fecha ?? null,
          bloqueadoPorPlus: !ctx.tienePlus,
        });
      }
    }

    return misiones;
  }

  /** Carga la pantalla completa de racha deportiva y retos seguros de la semana. */
  async obtener(sesion: SesionActiva, personaId: string, hoy: string = hoyLocal()) {
    const ctx = await this.exigirContextoNino(sesion, personaId);
    const semana = lunesDeSemana(hoy);

    const [[config], diasDb, nivel, hitos] = await Promise.all([
      this.db.db.select().from(rachaConfig).where(eq(rachaConfig.personaId, personaId)).limit(1),
      this.db.db
        .select({
          fecha: rachaDias.fecha,
          marca: rachaDias.marca,
          origen: rachaDias.origen,
        })
        .from(rachaDias)
        .where(eq(rachaDias.personaId, personaId))
        .orderBy(asc(rachaDias.fecha)),
      this.nivelActualDe(ctx.jugadorId),
      this.hitosInsigniasRacha(),
    ]);

    const diasEntreno = config?.diasEntreno ?? DIAS_ENTRENO_DEFECTO;
    const historialDias = config?.historialDias ?? [];
    const pausadaDesde = config?.pausadaDesde ?? null;
    const pausas = config?.pausas ?? [];
    const rangoEdad = rangoEdadEfectivo({
      fechaNacimiento: ctx.fechaNacimiento,
      rangoEdad: (config?.rangoEdad as RangoEdadNino | null) ?? null,
      hoy,
    });

    const [estadoRacha, misiones] = [
      calcularRacha({
        diasEntreno,
        historialDias,
        pausadaDesde,
        pausas,
        registros: diasDb.map((d) => ({
          fecha: d.fecha,
          marca: d.marca as MarcaRacha,
          origen: d.origen as OrigenRacha,
        })),
        hitosInsignia: hitos,
        hoy,
      }),
      await this.resolverMisionesSemana(ctx, semana, rangoEdad, nivel),
    ];

    const ganadasSet = new Set<string>(estadoRacha.insigniasAlcanzadas);
    const insigniasRacha = hitos.map((h) => ({
      clave: h.clave,
      nombre: h.nombre,
      dias: h.dias,
      ganada: ganadasSet.has(h.clave),
    }));

    return {
      nino: {
        personaId: ctx.personaId,
        nombre: ctx.nombre,
        posicion: ctx.posicion,
        nivel,
        esEquipoFamilia: ctx.esEquipoFamilia,
        tienePlus: ctx.tienePlus,
        rangoEdad,
        edadDesdeNacimiento: ctx.fechaNacimiento !== null,
      },
      racha: {
        ...estadoRacha,
        diasEntreno,
        pausadaDesde,
        pausadaMotivo: config?.pausadaMotivo ?? null,
        insignias: insigniasRacha,
      },
      semana,
      misiones,
    };
  }

  /**
   * Configura los días de entreno (con vigencia histórica para no romper el pasado),
   * rango de edad (permitido también sin Plus por seguridad de retos) y pausas con inicio/fin.
   */
  async configurar(
    sesion: SesionActiva,
    personaId: string,
    dto: ConfigurarRachaDto,
    hoy: string = hoyLocal(),
  ) {
    const ctx = await this.exigirContextoNino(sesion, personaId);
    const tocaRacha = dto.diasEntreno !== undefined || dto.pausada !== undefined;
    if (tocaRacha && !ctx.tienePlus) {
      throw new ForbiddenException('La racha deportiva está disponible con Yako Plus');
    }

    const [actual] = await this.db.db
      .select()
      .from(rachaConfig)
      .where(eq(rachaConfig.personaId, personaId))
      .limit(1);

    const diasAnteriores = actual?.diasEntreno ?? DIAS_ENTRENO_DEFECTO;
    let diasEntreno = diasAnteriores;
    let historialDias: VigenciaDiasEntreno[] = [...(actual?.historialDias ?? [])];

    if (dto.diasEntreno !== undefined) {
      try {
        diasEntreno = normalizarDiasEntreno(dto.diasEntreno);
      } catch (err) {
        throw new BadRequestException(
          err instanceof Error ? err.message : 'Deja al menos un día de descanso por semana',
        );
      }

      const cambio = diasEntreno.join(',') !== diasAnteriores.join(',');
      if (cambio) {
        if (historialDias.length === 0) {
          historialDias.push({ desde: '1970-01-01', diasEntreno: diasAnteriores });
        }
        historialDias = historialDias.filter((h) => h.desde !== hoy);
        historialDias.push({ desde: hoy, diasEntreno });
        historialDias.sort((a, b) => a.desde.localeCompare(b.desde));
      }
    }

    const rangoEdad = dto.rangoEdad !== undefined ? dto.rangoEdad : (actual?.rangoEdad ?? null);

    let pausadaDesde = actual?.pausadaDesde ?? null;
    let pausadaMotivo = actual?.pausadaMotivo ?? null;
    let pausas: PausaRacha[] = [...(actual?.pausas ?? [])];

    if (dto.pausada === true) {
      let inicioPausa = actual?.pausadaDesde ?? hoy;
      if (dto.pausadaDesde !== undefined && dto.pausadaDesde !== null) {
        if (
          !FECHA_ISO.test(dto.pausadaDesde) ||
          !dentroDeVentanaRetroactiva(dto.pausadaDesde, hoy)
        ) {
          throw new BadRequestException(
            'La fecha de inicio de la pausa debe estar dentro de los últimos 7 días',
          );
        }
        inicioPausa = dto.pausadaDesde;
      }
      const motivo =
        dto.pausadaMotivo !== undefined
          ? dto.pausadaMotivo?.trim() || null
          : (actual?.pausadaMotivo ?? 'Lesión o enfermedad');

      pausadaDesde = inicioPausa;
      pausadaMotivo = motivo;

      const indiceActiva = pausas.findIndex((p) => p.hasta === null);
      if (indiceActiva >= 0) {
        pausas[indiceActiva] = { desde: inicioPausa, hasta: null, motivo };
      } else {
        pausas.push({ desde: inicioPausa, hasta: null, motivo });
      }
    } else if (dto.pausada === false) {
      const ayer = sumarDias(hoy, -1);
      const teniaActivaEnLista = pausas.some((p) => p.hasta === null);
      pausas = pausas
        .map((p) => {
          if (p.hasta !== null) return p;
          if (p.desde > ayer) return null; // se pausó y reanudó el mismo día
          return { ...p, hasta: ayer };
        })
        .filter((p): p is PausaRacha => p !== null);

      if (!teniaActivaEnLista && actual?.pausadaDesde && actual.pausadaDesde <= ayer) {
        pausas.push({
          desde: actual.pausadaDesde,
          hasta: ayer,
          motivo: actual.pausadaMotivo ?? null,
        });
      }

      pausadaDesde = null;
      pausadaMotivo = null;
    }

    await this.db.db
      .insert(rachaConfig)
      .values({
        personaId,
        diasEntreno,
        historialDias,
        rangoEdad,
        pausadaDesde,
        pausadaMotivo,
        pausas,
        actualizadoPor: sesion.usuarioId,
        actualizadoEn: new Date(),
      })
      .onConflictDoUpdate({
        target: rachaConfig.personaId,
        set: {
          diasEntreno,
          historialDias,
          rangoEdad,
          pausadaDesde,
          pausadaMotivo,
          pausas,
          actualizadoPor: sesion.usuarioId,
          actualizadoEn: new Date(),
        },
      });

    return this.obtener(sesion, personaId, hoy);
  }

  /** Marca o limpia un día dentro de los últimos 7 días (validando máximo 2 comodines/mes). */
  async marcarDia(
    sesion: SesionActiva,
    personaId: string,
    fecha: string,
    dto: MarcarDiaRachaDto,
    hoy: string = hoyLocal(),
  ) {
    const ctx = await this.exigirContextoNino(sesion, personaId);
    if (!ctx.tienePlus) {
      throw new ForbiddenException('La racha deportiva está disponible con Yako Plus');
    }

    if (!FECHA_ISO.test(fecha)) {
      throw new BadRequestException('Fecha no válida (usa YYYY-MM-DD)');
    }
    if (!dentroDeVentanaRetroactiva(fecha, hoy)) {
      throw new BadRequestException('Solo puedes marcar días dentro de los últimos 7 días');
    }

    if (dto.marca === null) {
      await this.db.db
        .delete(rachaDias)
        .where(and(eq(rachaDias.personaId, personaId), eq(rachaDias.fecha, fecha)));
      return this.obtener(sesion, personaId, hoy);
    }

    if (dto.marca === 'comodin') {
      const [[config], existentes] = await Promise.all([
        this.db.db
          .select({
            diasEntreno: rachaConfig.diasEntreno,
            historialDias: rachaConfig.historialDias,
          })
          .from(rachaConfig)
          .where(eq(rachaConfig.personaId, personaId))
          .limit(1),
        this.db.db
          .select({ fecha: rachaDias.fecha, marca: rachaDias.marca })
          .from(rachaDias)
          .where(and(eq(rachaDias.personaId, personaId), eq(rachaDias.marca, 'comodin'))),
      ]);

      const diasVigentes = diasEntrenoEnFecha(
        fecha,
        config?.diasEntreno ?? DIAS_ENTRENO_DEFECTO,
        config?.historialDias ?? [],
      );
      if (!diasVigentes.includes(diaSemanaDe(fecha))) {
        throw new BadRequestException(
          'En un día de descanso no necesitas comodín: marca «Descansé»',
        );
      }

      const mesFecha = fecha.slice(0, 7);
      const otrosComodinesMes = existentes.filter(
        (e) => e.fecha.slice(0, 7) === mesFecha && e.fecha !== fecha,
      ).length;

      if (otrosComodinesMes >= MAX_COMODINES_MES) {
        throw new ConflictException(`Ya usaste los ${MAX_COMODINES_MES} comodines de este mes`);
      }
    }

    const origen: OrigenRacha = dto.origen ?? 'familia';
    await this.db.db
      .insert(rachaDias)
      .values({
        personaId,
        fecha,
        marca: dto.marca,
        origen,
        marcadoPor: sesion.usuarioId,
      })
      .onConflictDoUpdate({
        target: [rachaDias.personaId, rachaDias.fecha],
        set: {
          marca: dto.marca,
          origen,
          marcadoPor: sesion.usuarioId,
        },
      });

    const estado = await this.obtener(sesion, personaId, hoy);
    await this.sincronizarInsigniasRacha(ctx.jugadorId, estado.racha.insigniasAlcanzadas, hoy);
    return estado;
  }

  /**
   * Marca un reto asignado esta semana como completado:
   * - Exige que el reto pertenezca a las misiones seguras asignadas al niño esta semana.
   * - Valida permiso Plus para retos de posición en academias.
   * - Congela `puntosGanados`, `esDeLaSemana` y `cuentaEnRanking`.
   * - Marca `hoy` como `'reto'` en la racha (+1 Racha) sin sobrescribir `'entrene'` ni `'jugue'`.
   */
  async completarReto(
    sesion: SesionActiva,
    personaId: string,
    retoId: string,
    dto: CompletarRetoDto,
    hoy: string = hoyLocal(),
  ) {
    const ctx = await this.exigirContextoNino(sesion, personaId);
    const semana = lunesDeSemana(hoy);

    const [[config], nivel] = await Promise.all([
      this.db.db
        .select({ rangoEdad: rachaConfig.rangoEdad })
        .from(rachaConfig)
        .where(eq(rachaConfig.personaId, personaId))
        .limit(1),
      this.nivelActualDe(ctx.jugadorId),
    ]);

    const rangoEdad = rangoEdadEfectivo({
      fechaNacimiento: ctx.fechaNacimiento,
      rangoEdad: (config?.rangoEdad as RangoEdadNino | null) ?? null,
      hoy,
    });

    const misiones = await this.resolverMisionesSemana(ctx, semana, rangoEdad, nivel);
    const mision = misiones.find((m) => m.id === retoId);

    if (!mision) {
      throw new NotFoundException('Este reto no está asignado para esta semana');
    }

    if (mision.bloqueadoPorPlus) {
      throw new ForbiddenException('Los retos de tu posición están disponibles con Yako Plus');
    }

    await this.db.db
      .insert(retosCumplidos)
      .values({
        personaId,
        retoId,
        semana,
        fecha: hoy,
        esDeLaSemana: mision.esDeLaSemana,
        cuentaEnRanking: mision.cuentaEnRanking,
        puntosGanados: mision.puntos,
        marcadoPor: sesion.usuarioId,
      })
      .onConflictDoNothing();

    // Si tiene racha activa (equipo de familia o Plus), suma automáticamente +1 Racha hoy
    // sin sobrescribir una actividad principal ya marcada (`entrene` o `jugue`).
    if (ctx.tienePlus) {
      const [marcaHoy] = await this.db.db
        .select({ marca: rachaDias.marca })
        .from(rachaDias)
        .where(and(eq(rachaDias.personaId, personaId), eq(rachaDias.fecha, hoy)))
        .limit(1);

      const puedeMarcarReto =
        !marcaHoy || marcaHoy.marca === 'comodin' || marcaHoy.marca === 'descanse';

      if (puedeMarcarReto) {
        const origen: OrigenRacha = dto.origen ?? 'familia';
        await this.db.db
          .insert(rachaDias)
          .values({
            personaId,
            fecha: hoy,
            marca: 'reto',
            origen,
            marcadoPor: sesion.usuarioId,
          })
          .onConflictDoUpdate({
            target: [rachaDias.personaId, rachaDias.fecha],
            set: {
              marca: 'reto',
              origen,
              marcadoPor: sesion.usuarioId,
            },
          });
      }
    }

    const estado = await this.obtener(sesion, personaId, hoy);
    if (ctx.tienePlus) {
      await this.sincronizarInsigniasRacha(ctx.jugadorId, estado.racha.insigniasAlcanzadas, hoy);
    }
    return estado;
  }
}
