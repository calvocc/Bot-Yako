import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  eventos,
  insigniasCatalogo,
  insigniasLogros,
  jugadores,
  partidos,
  retosCatalogo,
  retosSemana,
} from '../db/schema';
import { periodoAnterior, periodoDe, primerDia, ultimoDia } from '../facturacion/periodos';
import {
  contarGanadoresSimulacion,
  esSemanaBloqueada,
  lunesDeSemana,
  proximasSemanas,
  slugClaveInsignia,
  type FilaEventoSimulacion,
  type MetricaInsignia,
} from '../insignias/catalogo';
import { hoyLocal } from '../partidos/fechas';
import type {
  CrearInsigniaAdminDto,
  CrearRetoAdminDto,
  EditarInsigniaAdminDto,
  EditarRetoAdminDto,
  ProgramarSemanaAdminDto,
  SimularInsigniaAdminDto,
} from './admin-catalogo.dto';
import { AdminService } from './admin.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

type TipoEventoDb = (typeof eventos.$inferSelect)['tipo'];

const EVENTOS_POR_METRICA: Partial<Record<MetricaInsignia, readonly TipoEventoDb[]>> = {
  goles: ['gol', 'gol_penal', 'gol_tiro_libre'],
  asistencias: ['asistencia'],
  atajadas: ['atajada', 'penal_atajado'],
  recuperaciones: ['recuperacion'],
  bloqueos: ['bloqueo'],
  regates: ['regate'],
  pases: ['pase'],
};

function normalizarPosicionJugador(pos: string | null): string | null {
  if (!pos) return null;
  return pos === 'mediocampista' ? 'medio' : pos;
}

/**
 * Gestión del catálogo de retos, programación semanal e insignias desde `/admin`
 * (Entrega B de `docs/yako-administracion.md`).
 *
 * Nunca devuelve nombres, estadísticas individuales ni fotos de menores.
 */
@Injectable()
export class AdminCatalogoService {
  constructor(
    private readonly db: DbService,
    private readonly admin: AdminService,
  ) {}

  /** Pantalla B — Programación de las próximas 4 semanas (en curso + 3 futuras). */
  async semanas(hoy: string = hoyLocal()) {
    const lunesLista = proximasSemanas(hoy, 4);
    const lunesActual = lunesLista[0];

    const [filasSemanas, biblioteca, insigniasSorpresa] = await Promise.all([
      this.db.db.select().from(retosSemana).where(inArray(retosSemana.semana, lunesLista)),
      this.db.db
        .select({
          id: retosCatalogo.id,
          nombre: retosCatalogo.nombre,
          comoSeHace: retosCatalogo.comoSeHace,
          posiciones: retosCatalogo.posiciones,
          edad: retosCatalogo.edad,
          nivelImpacto: retosCatalogo.nivelImpacto,
          tipoSuperficie: retosCatalogo.tipoSuperficie,
          nivelDificultad: retosCatalogo.nivelDificultad,
          material: retosCatalogo.material,
          mediaUrl: retosCatalogo.mediaUrl,
          meta: retosCatalogo.meta,
          unidad: retosCatalogo.unidad,
          puntos: retosCatalogo.puntos,
          esDestacado: retosCatalogo.esDestacado,
        })
        .from(retosCatalogo)
        .where(isNull(retosCatalogo.archivadoEn))
        .orderBy(desc(retosCatalogo.esDestacado), asc(retosCatalogo.nombre)),
      this.db.db
        .select({
          clave: insigniasCatalogo.clave,
          nombre: insigniasCatalogo.nombre,
          icono: insigniasCatalogo.icono,
          puntos: insigniasCatalogo.puntos,
        })
        .from(insigniasCatalogo)
        .where(and(eq(insigniasCatalogo.sorpresa, true), isNull(insigniasCatalogo.archivadaEn)))
        .orderBy(asc(insigniasCatalogo.nombre)),
    ]);

    const porSemana = new Map(filasSemanas.map((s) => [s.semana, s]));
    const porReto = new Map(biblioteca.map((r) => [r.id, r]));
    const porInsignia = new Map(insigniasSorpresa.map((i) => [i.clave, i]));

    const semanas = lunesLista.map((semana) => {
      const fila = porSemana.get(semana);
      const casillas = {
        semana: fila?.retoSemanaId
          ? { id: fila.retoSemanaId, nombre: porReto.get(fila.retoSemanaId)?.nombre ?? 'Reto' }
          : null,
        arquero: fila?.retoArqueroId
          ? { id: fila.retoArqueroId, nombre: porReto.get(fila.retoArqueroId)?.nombre ?? 'Reto' }
          : null,
        defensa: fila?.retoDefensaId
          ? { id: fila.retoDefensaId, nombre: porReto.get(fila.retoDefensaId)?.nombre ?? 'Reto' }
          : null,
        medio: fila?.retoMedioId
          ? { id: fila.retoMedioId, nombre: porReto.get(fila.retoMedioId)?.nombre ?? 'Reto' }
          : null,
        delantero: fila?.retoDelanteroId
          ? {
              id: fila.retoDelanteroId,
              nombre: porReto.get(fila.retoDelanteroId)?.nombre ?? 'Reto',
            }
          : null,
        sorpresa: fila?.insigniaSorpresaClave
          ? {
              clave: fila.insigniaSorpresaClave,
              nombre: porInsignia.get(fila.insigniaSorpresaClave)?.nombre ?? 'Sorpresa',
            }
          : null,
      };

      const faltantes = [
        casillas.semana,
        casillas.arquero,
        casillas.defensa,
        casillas.medio,
        casillas.delantero,
      ].filter((c) => c === null).length;

      return {
        semana,
        enCurso: semana === lunesActual,
        bloqueada: esSemanaBloqueada(semana, hoy),
        faltantes,
        casillas,
      };
    });

    return {
      semanas,
      biblioteca,
      insigniasSorpresa,
    };
  }

  /** Programa una o varias casillas de una semana futura. */
  async programarSemana(
    semanaCruda: string,
    dto: ProgramarSemanaAdminDto,
    actorId: string,
    hoy: string = hoyLocal(),
  ) {
    if (!FECHA_ISO.test(semanaCruda)) {
      throw new BadRequestException('La fecha de la semana no es válida (usa YYYY-MM-DD)');
    }
    const semana = lunesDeSemana(semanaCruda);
    if (esSemanaBloqueada(semana, hoy)) {
      throw new ConflictException(
        'Esta semana ya empezó y los niños llevan avance. Cámbialo desde la próxima.',
      );
    }

    const retosIds = [
      dto.retoSemanaId,
      dto.retoArqueroId,
      dto.retoDefensaId,
      dto.retoMedioId,
      dto.retoDelanteroId,
    ].filter((id): id is string => typeof id === 'string');

    if (retosIds.length > 0) {
      const unicos = [...new Set(retosIds)];
      const encontrados = await this.db.db
        .select({ id: retosCatalogo.id })
        .from(retosCatalogo)
        .where(and(inArray(retosCatalogo.id, unicos), isNull(retosCatalogo.archivadoEn)));
      if (encontrados.length !== unicos.length) {
        throw new BadRequestException('Alguno de los retos escogidos no existe o está archivado');
      }
    }

    if (typeof dto.insigniaSorpresaClave === 'string') {
      const [ins] = await this.db.db
        .select({ clave: insigniasCatalogo.clave })
        .from(insigniasCatalogo)
        .where(
          and(
            eq(insigniasCatalogo.clave, dto.insigniaSorpresaClave),
            eq(insigniasCatalogo.sorpresa, true),
            isNull(insigniasCatalogo.archivadaEn),
          ),
        )
        .limit(1);
      if (!ins) {
        throw new BadRequestException('La insignia sorpresa escogida no existe o no está activa');
      }
    }

    const [actual] = await this.db.db
      .select()
      .from(retosSemana)
      .where(eq(retosSemana.semana, semana))
      .limit(1);

    const valores = {
      semana,
      retoSemanaId:
        dto.retoSemanaId !== undefined ? dto.retoSemanaId : (actual?.retoSemanaId ?? null),
      retoArqueroId:
        dto.retoArqueroId !== undefined ? dto.retoArqueroId : (actual?.retoArqueroId ?? null),
      retoDefensaId:
        dto.retoDefensaId !== undefined ? dto.retoDefensaId : (actual?.retoDefensaId ?? null),
      retoMedioId: dto.retoMedioId !== undefined ? dto.retoMedioId : (actual?.retoMedioId ?? null),
      retoDelanteroId:
        dto.retoDelanteroId !== undefined ? dto.retoDelanteroId : (actual?.retoDelanteroId ?? null),
      insigniaSorpresaClave:
        dto.insigniaSorpresaClave !== undefined
          ? dto.insigniaSorpresaClave
          : (actual?.insigniaSorpresaClave ?? null),
      actualizadoPor: actorId,
      actualizadoEn: new Date(),
    };

    await this.db.db
      .insert(retosSemana)
      .values(valores)
      .onConflictDoUpdate({
        target: retosSemana.semana,
        set: {
          retoSemanaId: valores.retoSemanaId,
          retoArqueroId: valores.retoArqueroId,
          retoDefensaId: valores.retoDefensaId,
          retoMedioId: valores.retoMedioId,
          retoDelanteroId: valores.retoDelanteroId,
          insigniaSorpresaClave: valores.insigniaSorpresaClave,
          actualizadoPor: actorId,
          actualizadoEn: valores.actualizadoEn,
        },
      });

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'semana_programada',
      entidad: 'retos_semana',
      resumen: `Programó la semana del ${semana}`,
      detalle: { semana, ...dto },
    });

    return { ok: true, semana };
  }

  /** Pantalla D — Biblioteca completa de retos. */
  async bibliotecaRetos() {
    const [retos, semanasProgramadas] = await Promise.all([
      this.db.db
        .select()
        .from(retosCatalogo)
        .orderBy(sql`${retosCatalogo.archivadoEn} is not null asc`, asc(retosCatalogo.nombre)),
      this.db.db.select().from(retosSemana),
    ]);

    const vecesProgramado = new Map<string, number>();
    const sumar = (id: string | null) => {
      if (!id) return;
      vecesProgramado.set(id, (vecesProgramado.get(id) ?? 0) + 1);
    };
    for (const s of semanasProgramadas) {
      sumar(s.retoSemanaId);
      sumar(s.retoArqueroId);
      sumar(s.retoDefensaId);
      sumar(s.retoMedioId);
      sumar(s.retoDelanteroId);
    }

    return {
      retos: retos.map((r) => ({
        id: r.id,
        nombre: r.nombre,
        comoSeHace: r.comoSeHace,
        posiciones: r.posiciones,
        edad: r.edad,
        nivelImpacto: r.nivelImpacto,
        tipoSuperficie: r.tipoSuperficie,
        nivelDificultad: r.nivelDificultad,
        material: r.material,
        mediaUrl: r.mediaUrl,
        meta: r.meta,
        unidad: r.unidad,
        puntos: r.puntos,
        esDestacado: r.esDestacado,
        archivado: r.archivadoEn !== null,
        vecesProgramado: vecesProgramado.get(r.id) ?? 0,
        creadoEn: r.creadoEn.toISOString(),
      })),
    };
  }

  /** Pantalla C — Crea un reto en la biblioteca. */
  async crearReto(dto: CrearRetoAdminDto, actorId: string) {
    const [creado] = await this.db.db
      .insert(retosCatalogo)
      .values({
        nombre: dto.nombre.trim(),
        comoSeHace: dto.comoSeHace.trim(),
        posiciones: dto.esDestacado ? [] : dto.posiciones,
        edad: dto.edad,
        nivelImpacto: dto.nivelImpacto ?? 'bajo',
        tipoSuperficie: dto.tipoSuperficie ?? 'cualquiera',
        nivelDificultad: dto.nivelDificultad ?? 'basico',
        material: dto.material ? dto.material.trim() : null,
        mediaUrl: dto.mediaUrl ? dto.mediaUrl.trim() : null,
        meta: dto.meta,
        unidad: dto.unidad,
        puntos: dto.puntos,
        esDestacado: dto.esDestacado,
        creadoPor: actorId,
      })
      .returning();

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'reto_creado',
      entidad: 'reto',
      entidadId: creado.id,
      resumen: `Creó el reto ${creado.nombre}`,
      detalle: { puntos: creado.puntos, esDestacado: creado.esDestacado },
    });

    return {
      id: creado.id,
      nombre: creado.nombre,
      comoSeHace: creado.comoSeHace,
      posiciones: creado.posiciones,
      edad: creado.edad,
      nivelImpacto: creado.nivelImpacto,
      tipoSuperficie: creado.tipoSuperficie,
      nivelDificultad: creado.nivelDificultad,
      material: creado.material,
      mediaUrl: creado.mediaUrl,
      meta: creado.meta,
      unidad: creado.unidad,
      puntos: creado.puntos,
      esDestacado: creado.esDestacado,
      archivado: false,
    };
  }

  /** Obtiene un reto puntual de la biblioteca para editarlo desde `/admin/retos/[retoId]`. */
  async obtenerReto(retoId: string) {
    if (!UUID.test(retoId)) {
      throw new NotFoundException('Reto no encontrado');
    }

    const [r] = await this.db.db
      .select()
      .from(retosCatalogo)
      .where(eq(retosCatalogo.id, retoId))
      .limit(1);

    if (!r) {
      throw new NotFoundException('Reto no encontrado');
    }

    return {
      reto: {
        id: r.id,
        nombre: r.nombre,
        comoSeHace: r.comoSeHace,
        posiciones: r.posiciones,
        edad: r.edad,
        nivelImpacto: r.nivelImpacto,
        tipoSuperficie: r.tipoSuperficie,
        nivelDificultad: r.nivelDificultad,
        material: r.material,
        mediaUrl: r.mediaUrl,
        meta: r.meta,
        unidad: r.unidad,
        puntos: r.puntos,
        esDestacado: r.esDestacado,
        archivado: r.archivadoEn !== null,
        creadoEn: r.creadoEn.toISOString(),
      },
    };
  }

  /** Edita o archiva/reactiva un reto existente en la biblioteca. */
  async editarReto(retoId: string, dto: EditarRetoAdminDto, actorId: string) {
    if (!UUID.test(retoId)) {
      throw new NotFoundException('Reto no encontrado');
    }

    const [existente] = await this.db.db
      .select()
      .from(retosCatalogo)
      .where(eq(retosCatalogo.id, retoId))
      .limit(1);

    if (!existente) {
      throw new NotFoundException('Reto no encontrado');
    }

    const [actualizado] = await this.db.db
      .update(retosCatalogo)
      .set({
        ...(dto.nombre !== undefined ? { nombre: dto.nombre.trim() } : {}),
        ...(dto.comoSeHace !== undefined ? { comoSeHace: dto.comoSeHace.trim() } : {}),
        ...(dto.esDestacado === true
          ? { posiciones: [] }
          : dto.posiciones !== undefined
            ? { posiciones: dto.posiciones }
            : {}),
        ...(dto.edad !== undefined ? { edad: dto.edad } : {}),
        ...(dto.nivelImpacto !== undefined ? { nivelImpacto: dto.nivelImpacto } : {}),
        ...(dto.tipoSuperficie !== undefined ? { tipoSuperficie: dto.tipoSuperficie } : {}),
        ...(dto.nivelDificultad !== undefined ? { nivelDificultad: dto.nivelDificultad } : {}),
        ...(dto.material !== undefined
          ? { material: dto.material ? dto.material.trim() : null }
          : {}),
        ...(dto.mediaUrl !== undefined
          ? { mediaUrl: dto.mediaUrl ? dto.mediaUrl.trim() : null }
          : {}),
        ...(dto.meta !== undefined ? { meta: dto.meta } : {}),
        ...(dto.unidad !== undefined ? { unidad: dto.unidad } : {}),
        ...(dto.puntos !== undefined ? { puntos: dto.puntos } : {}),
        ...(dto.esDestacado !== undefined ? { esDestacado: dto.esDestacado } : {}),
        ...(dto.archivado !== undefined ? { archivadoEn: dto.archivado ? new Date() : null } : {}),
        actualizadoEn: new Date(),
      })
      .where(eq(retosCatalogo.id, retoId))
      .returning();

    const accion =
      dto.archivado === true
        ? 'reto_archivado'
        : dto.archivado === false
          ? 'reto_reactivado'
          : 'reto_editado';
    const resumen =
      dto.archivado === true
        ? `Archivó el reto ${actualizado.nombre}`
        : dto.archivado === false
          ? `Reactivó el reto ${actualizado.nombre}`
          : `Editó el reto ${actualizado.nombre}`;

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion,
      entidad: 'reto',
      entidadId: retoId,
      resumen,
    });

    return { ok: true, id: actualizado.id, archivado: actualizado.archivadoEn !== null };
  }

  /** Pantalla E — Galería de insignias agrupadas con conteo de cuántos niños la tienen. */
  async insignias(hoy: string = hoyLocal()) {
    const lunesActual = lunesDeSemana(hoy);

    const [catalogo, conteos, [semanaActual]] = await Promise.all([
      this.db.db
        .select()
        .from(insigniasCatalogo)
        .orderBy(
          sql`${insigniasCatalogo.archivadaEn} is not null asc`,
          asc(insigniasCatalogo.nombre),
        ),
      this.db.db
        .select({
          logro: insigniasLogros.logro,
          total: sql<number>`count(distinct ${insigniasLogros.jugadorId})::int`,
        })
        .from(insigniasLogros)
        .groupBy(insigniasLogros.logro),
      this.db.db
        .select({ clave: retosSemana.insigniaSorpresaClave })
        .from(retosSemana)
        .where(eq(retosSemana.semana, lunesActual))
        .limit(1),
    ]);

    const ganadoresPorClave = new Map(conteos.map((c) => [c.logro, c.total]));
    const sorpresaActiva = semanaActual?.clave ?? null;

    return {
      insignias: catalogo.map((i) => ({
        clave: i.clave,
        nombre: i.nombre,
        icono: i.icono,
        categoria: i.categoria,
        posiciones: i.posiciones,
        metrica: i.metrica,
        cantidad: i.cantidad,
        ventana: i.ventana,
        puntos: i.puntos,
        sorpresa: i.sorpresa,
        delSistema: i.delSistema,
        archivada: i.archivadaEn !== null,
        ganadores: ganadoresPorClave.get(i.clave) ?? 0,
        estaSemana: i.clave === sorpresaActiva,
        reglaDesde: i.reglaDesde ?? null,
      })),
    };
  }

  /** Pantalla F — Simula cuántos niños habrían ganado una insignia el mes pasado. */
  async simularInsignia(dto: SimularInsigniaAdminDto, hoy: string = hoyLocal()) {
    const mesPasado = periodoAnterior(periodoDe(hoy));
    const desde = primerDia(mesPasado);
    const hasta = ultimoDia(mesPasado);

    const tiposEvento = EVENTOS_POR_METRICA[dto.metrica];
    if (!tiposEvento) {
      // Métricas de racha/retos o valla invicta se evaluarán sobre su propia tabla cuando exista.
      return { ninosMesPasado: 0, desde, hasta };
    }

    const filasDb = await this.db.db
      .select({
        jugadorId: eventos.jugadorId,
        partidoId: eventos.partidoId,
        fecha: partidos.fecha,
        posicion: jugadores.posicion,
        cantidad: sql<number>`count(*)::int`,
      })
      .from(eventos)
      .innerJoin(partidos, eq(partidos.id, eventos.partidoId))
      .innerJoin(jugadores, eq(jugadores.id, eventos.jugadorId))
      .where(
        and(
          inArray(eventos.tipo, [...tiposEvento]),
          isNull(eventos.eliminadoEn),
          eq(partidos.estado, 'cerrado'),
          gte(partidos.fecha, desde),
          lte(partidos.fecha, hasta),
        ),
      )
      .groupBy(eventos.jugadorId, eventos.partidoId, partidos.fecha, jugadores.posicion);

    const filas: FilaEventoSimulacion[] = filasDb
      .filter((f): f is typeof f & { jugadorId: string } => f.jugadorId !== null)
      .map((f) => ({
        jugadorId: f.jugadorId,
        partidoId: f.partidoId,
        fecha: f.fecha,
        posicion: normalizarPosicionJugador(f.posicion),
        cantidad: f.cantidad,
      }));

    const ninosMesPasado = contarGanadoresSimulacion({
      filas,
      posiciones: dto.posiciones,
      cantidad: dto.cantidad,
      ventana: dto.ventana,
    });

    return { ninosMesPasado, desde, hasta };
  }

  /** Pantalla F — Crea una insignia nueva en el catálogo. */
  async crearInsignia(dto: CrearInsigniaAdminDto, actorId: string) {
    const baseClave = slugClaveInsignia(dto.nombre);
    if (!baseClave) {
      throw new BadRequestException('El nombre debe contener letras o números');
    }

    const [existente] = await this.db.db
      .select({ clave: insigniasCatalogo.clave })
      .from(insigniasCatalogo)
      .where(eq(insigniasCatalogo.clave, baseClave))
      .limit(1);

    const clave = existente ? `${baseClave}_${Date.now().toString(36).slice(-4)}` : baseClave;
    const esRacha = dto.metrica === 'dias_racha';
    const sorpresa = esRacha ? false : dto.sorpresa;
    const categoria = esRacha ? 'racha' : sorpresa ? 'sorpresa' : 'partido';
    // Las insignias de racha siempre se ganan sin puntos (regla de docs/yako-administracion.md).
    const puntos = esRacha ? 0 : dto.puntos;

    const [creada] = await this.db.db
      .insert(insigniasCatalogo)
      .values({
        clave,
        nombre: dto.nombre.trim(),
        icono: dto.icono,
        categoria,
        posiciones: dto.posiciones,
        metrica: dto.metrica,
        cantidad: dto.cantidad,
        ventana: dto.ventana,
        puntos,
        sorpresa,
        delSistema: false,
        creadoPor: actorId,
      })
      .returning();

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: 'insignia_creada',
      entidad: 'insignia',
      resumen: `Creó la insignia ${creada.nombre}`,
      detalle: {
        clave: creada.clave,
        metrica: creada.metrica,
        cantidad: creada.cantidad,
        puntos: creada.puntos,
        sorpresa: creada.sorpresa,
      },
    });

    return {
      clave: creada.clave,
      nombre: creada.nombre,
      icono: creada.icono,
      categoria: creada.categoria,
      puntos: creada.puntos,
      sorpresa: creada.sorpresa,
    };
  }

  /**
   * Pantalla G — Edita o archiva una insignia existente.
   * Nunca borra filas de `insignias_logros` ni baja puntos o niveles ya ganados;
   * la nueva regla cuenta desde hoy (`reglaDesde`).
   */
  async editarInsignia(
    clave: string,
    dto: EditarInsigniaAdminDto,
    actorId: string,
    hoy: string = hoyLocal(),
  ) {
    const [existente] = await this.db.db
      .select()
      .from(insigniasCatalogo)
      .where(eq(insigniasCatalogo.clave, clave))
      .limit(1);

    if (!existente) {
      throw new NotFoundException('Insignia no encontrada');
    }

    const esRacha = existente.metrica === 'dias_racha' || existente.categoria === 'racha';
    const puntos = dto.puntos !== undefined ? (esRacha ? 0 : dto.puntos) : existente.puntos;
    const sorpresa = dto.sorpresa !== undefined ? dto.sorpresa : existente.sorpresa;
    const categoria = esRacha ? 'racha' : sorpresa ? 'sorpresa' : 'partido';

    const cambioRegla =
      (dto.cantidad !== undefined && dto.cantidad !== existente.cantidad) ||
      (dto.ventana !== undefined && dto.ventana !== existente.ventana) ||
      (dto.posiciones !== undefined && dto.posiciones.join(',') !== existente.posiciones.join(','));

    const [actualizada] = await this.db.db
      .update(insigniasCatalogo)
      .set({
        ...(dto.nombre !== undefined ? { nombre: dto.nombre.trim() } : {}),
        ...(dto.icono !== undefined ? { icono: dto.icono } : {}),
        ...(dto.posiciones !== undefined ? { posiciones: dto.posiciones } : {}),
        ...(dto.cantidad !== undefined ? { cantidad: dto.cantidad } : {}),
        ...(dto.ventana !== undefined ? { ventana: dto.ventana } : {}),
        puntos,
        sorpresa,
        categoria,
        ...(cambioRegla ? { reglaDesde: hoy } : {}),
        ...(dto.archivada !== undefined ? { archivadaEn: dto.archivada ? new Date() : null } : {}),
        actualizadoEn: new Date(),
      })
      .where(eq(insigniasCatalogo.clave, clave))
      .returning();

    const resumen =
      dto.archivada === true
        ? `Archivó la insignia ${actualizada.nombre}`
        : dto.archivada === false
          ? `Reactivó la insignia ${actualizada.nombre}`
          : `Cambió la insignia ${actualizada.nombre}`;

    await this.admin.registrarCambio({
      usuarioId: actorId,
      accion: dto.archivada !== undefined ? 'insignia_archivada' : 'insignia_editada',
      entidad: 'insignia',
      resumen,
      detalle: {
        clave,
        cantidadAnterior: existente.cantidad,
        cantidadNueva: actualizada.cantidad,
        puntosAnteriores: existente.puntos,
        puntosNuevos: actualizada.puntos,
        reglaDesde: actualizada.reglaDesde,
      },
    });

    return {
      ok: true,
      clave: actualizada.clave,
      nombre: actualizada.nombre,
      cantidad: actualizada.cantidad,
      puntos: actualizada.puntos,
      archivada: actualizada.archivadaEn !== null,
      reglaDesde: actualizada.reglaDesde,
    };
  }
}
