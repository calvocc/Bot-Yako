import { Injectable, Optional } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { clavePlantillaActiva } from '../core/cache/claves-cache';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import { copiarDatosRachaPersona } from '../familias/racha-datos';
import {
  cuentasCobro,
  denunciasFoto,
  descuentosNino,
  entrenamientoMarcas,
  entrenamientoPresentes,
  equipos,
  eventos,
  familiaresInvitados,
  fotoPersonas,
  fotos,
  invitacionesJugador,
  jugadores,
  partidoTitulares,
  personas,
  personasCambiosEstado,
  personasPeriodosActivos,
  usuariosJugadores,
} from '../db/schema';
import { fechaEfectivaInactivacion } from '../facturacion/periodos';
import { hoyLocal } from '../partidos/fechas';
import {
  clasificarCoincidencia,
  detectarDuplicadosAcademia,
  estadoFusionado,
  fusionarRangosActivos,
  type TipoCoincidenciaDuplicado,
} from './duplicados';

export type EstadoNino = 'activo' | 'inactivo' | 'archivado';

/** Un niño de la academia, como lo ve el admin en /ninos. */
export interface NinoAcademia {
  personaId: string;
  nombre: string;
  fechaNacimiento: string | null;
  estado: EstadoNino;
  /** Último día en que sigue activo, si el admin pidió inactivarlo. */
  inactivacionProgramadaPara: string | null;
  /** Equipos donde tiene ficha activa en el equipo. */
  equipos: string[];
}

export interface ParDuplicado {
  primero: NinoAcademia;
  segundo: NinoAcademia;
  coincidencia: TipoCoincidenciaDuplicado;
}

export interface DuplicadoDeNino {
  candidato: NinoAcademia;
  coincidencia: TipoCoincidenciaDuplicado;
}

export type ResultadoCambio =
  | { tipo: 'activado' }
  | { tipo: 'inactivacion_programada'; hasta: string }
  | { tipo: 'inactivacion_cancelada' }
  | { tipo: 'sin_cambios'; estado: EstadoNino; inactivacionProgramadaPara: string | null }
  | { tipo: 'no_encontrado' };

export type ResultadoFusion =
  | {
      tipo: 'fusionado';
      principal: { personaId: string; nombre: string };
      duplicado: { personaId: string; nombre: string };
      equiposAfectados: string[];
    }
  | { tipo: 'misma_persona' }
  | { tipo: 'no_encontrado' }
  | { tipo: 'ya_archivado' };

/**
 * Estado de los niños en la academia: lo que decide qué se ve en el bot y qué
 * se factura. Reglas en `docs/yako-saas-producto.md`, sección 6.3 y 6.4:
 * - Activar es inmediato y cuenta en el mes en curso.
 * - Inactivar se programa para el cierre del mes (se puede cancelar antes).
 * - Todo cambio queda en `personas_cambios_estado`.
 * - Dos fichas duplicadas del mismo niño se pueden fusionar sin perder historial.
 *
 * `hoy` se recibe como parámetro (por defecto, hoy en Colombia) para que las
 * pruebas puedan recorrer un mes entero sin esperar.
 */
@Injectable()
export class NinosService {
  constructor(
    private readonly db: DbService,
    @Optional() private readonly cache?: CacheRapidaService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  async listar(academiaId: string, hoy: string = hoyLocal()): Promise<NinoAcademia[]> {
    await this.aplicarCierres(hoy, academiaId);

    return this.consultar(academiaId);
  }

  /**
   * Un niño, filtrado en SQL. No aplica los cierres: lo abre `/ninos` desde
   * la lista, que ya los aplicó, y cada acción revisa el estado al escribir.
   */
  async obtener(academiaId: string, personaId: string): Promise<NinoAcademia | null> {
    const [nino] = await this.consultar(academiaId, personaId);
    return nino ?? null;
  }

  /** Pares de niños de la academia que podrían ser la misma persona. */
  async listarDuplicados(academiaId: string, hoy: string = hoyLocal()): Promise<ParDuplicado[]> {
    const lista = await this.listar(academiaId, hoy);

    return detectarDuplicadosAcademia(lista);
  }

  /** Posibles duplicados de un niño específico dentro de la misma academia. */
  async duplicadosDe(academiaId: string, personaId: string): Promise<DuplicadoDeNino[]> {
    const lista = await this.consultar(academiaId);
    const objetivo = lista.find((n) => n.personaId === personaId);

    if (!objetivo) return [];

    const resultado: DuplicadoDeNino[] = [];

    for (const otro of lista) {
      if (otro.personaId === personaId) continue;

      const coincidencia = clasificarCoincidencia(objetivo, otro);
      if (coincidencia) {
        resultado.push({ candidato: otro, coincidencia });
      }
    }

    return resultado.sort((a, b) => {
      if (a.coincidencia !== b.coincidencia) {
        return a.coincidencia === 'nombre_y_fecha' ? -1 : 1;
      }

      return a.candidato.nombre.localeCompare(b.candidato.nombre, 'es');
    });
  }

  /**
   * Fusiona `duplicadoId` dentro de `principalId`:
   * - Consolida fichas de equipo (si están en equipos distintos reasigna la
   *   persona; si están en el mismo equipo mueve eventos, titularidades,
   *   asistencias, papás e invitaciones a la ficha principal).
   * - Une los períodos activos sin duplicar ni perder meses facturables.
   * - Mueve historial de cambios, descuento y cuentas de cobro sin perder pagos.
   * - Archiva `duplicadoId` apuntando `fusionada_en = principalId` (nunca se borra).
   * - Las facturas ya emitidas (`facturas_detalle`) no se alteran.
   */
  async fusionar(
    academiaId: string,
    principalId: string,
    duplicadoId: string,
    usuarioId: string | undefined,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoFusion> {
    if (principalId === duplicadoId) return { tipo: 'misma_persona' };

    await this.aplicarCierres(hoy, academiaId);

    const resultado = await this.db.db.transaction(async (tx): Promise<ResultadoFusion> => {
      // Bloquear en orden determinista por ID evita deadlocks si dos admins
      // fusionan el mismo par en orden inverso al mismo tiempo.
      const ordenIds = [principalId, duplicadoId].sort();
      const bloqueadas = await tx
        .select({
          id: personas.id,
          nombre: personas.nombre,
          estado: personas.estado,
          inactivacionProgramadaPara: personas.inactivacionProgramadaPara,
          fechaNacimiento: personas.fechaNacimiento,
        })
        .from(personas)
        .where(and(eq(personas.academiaId, academiaId), inArray(personas.id, ordenIds)))
        .for('update');

      const principal = bloqueadas.find((p) => p.id === principalId);
      const duplicado = bloqueadas.find((p) => p.id === duplicadoId);

      if (!principal || !duplicado) return { tipo: 'no_encontrado' };
      if (principal.estado === 'archivado' || duplicado.estado === 'archivado') {
        return { tipo: 'ya_archivado' };
      }

      // 1. Consolidar fichas (`jugadores`) y todo lo que cuelga de ellas.
      const fichas = await tx
        .select()
        .from(jugadores)
        .where(inArray(jugadores.personaId, [principalId, duplicadoId]));

      const fichasPrincipal = fichas.filter((f) => f.personaId === principalId);
      const fichasDuplicado = fichas.filter((f) => f.personaId === duplicadoId);
      const equiposAfectados = new Set<string>(fichas.map((f) => f.equipoId));

      const principalPorEquipo = new Map<string, (typeof fichas)[number]>();
      for (const ficha of fichasPrincipal) {
        const previa = principalPorEquipo.get(ficha.equipoId);
        if (!previa || (!previa.activo && ficha.activo)) {
          principalPorEquipo.set(ficha.equipoId, ficha);
        }
      }

      let fechaDeFichas: string | null = null;
      for (const f of fichas) {
        if (f.fechaNacimiento && !fechaDeFichas) fechaDeFichas = f.fechaNacimiento;
      }

      for (const dup of fichasDuplicado) {
        const prin = principalPorEquipo.get(dup.equipoId);

        if (!prin) {
          await tx
            .update(jugadores)
            .set({ personaId: principalId })
            .where(eq(jugadores.id, dup.id));
          principalPorEquipo.set(dup.equipoId, { ...dup, personaId: principalId });
          continue;
        }

        await this.consolidarFichaMismoEquipo(tx, prin, dup, principalId, usuarioId);
      }

      // 2. Unir períodos activos en la persona principal y vaciar los de la duplicada
      //    para que el mismo niño no se cobre dos veces en el mes en curso.
      const rangos = await tx
        .select({
          personaId: personasPeriodosActivos.personaId,
          desde: personasPeriodosActivos.desde,
          hasta: personasPeriodosActivos.hasta,
        })
        .from(personasPeriodosActivos)
        .where(inArray(personasPeriodosActivos.personaId, [principalId, duplicadoId]));

      const rangosUnidos = fusionarRangosActivos(
        rangos.filter((r) => r.personaId === principalId),
        rangos.filter((r) => r.personaId === duplicadoId),
      );

      await tx
        .delete(personasPeriodosActivos)
        .where(inArray(personasPeriodosActivos.personaId, [principalId, duplicadoId]));

      if (rangosUnidos.length > 0) {
        await tx.insert(personasPeriodosActivos).values(
          rangosUnidos.map((r) => ({
            personaId: principalId,
            desde: r.desde,
            hasta: r.hasta,
          })),
        );
      }

      // 3. Consolidar estado y fecha de nacimiento en `personas`.
      const estadoFinal = estadoFusionado(principal, duplicado);
      const fechaFinal = principal.fechaNacimiento ?? duplicado.fechaNacimiento ?? fechaDeFichas;

      await tx
        .update(personas)
        .set({
          estado: estadoFinal.estado,
          inactivacionProgramadaPara: estadoFinal.inactivacionProgramadaPara,
          fechaNacimiento: fechaFinal,
        })
        .where(eq(personas.id, principalId));

      await tx
        .update(personas)
        .set({
          estado: 'archivado',
          inactivacionProgramadaPara: null,
          fusionadaEn: principalId,
        })
        .where(eq(personas.id, duplicadoId));

      await copiarDatosRachaPersona(tx, duplicadoId, principalId);

      // 4. Mover historial de cambios a la persona principal sin transferir el
      //    primer `activar` (alta inicial) de la ficha duplicada, para que
      //    fusionar duplicados no genere falsos positivos en alertas de cambios
      //    repetidos; el alta original queda en la ficha archivada junto al archivo.
      const [altaInicialDup] = await tx
        .select({ id: personasCambiosEstado.id })
        .from(personasCambiosEstado)
        .where(
          and(
            eq(personasCambiosEstado.personaId, duplicadoId),
            eq(personasCambiosEstado.accion, 'activar'),
          ),
        )
        .orderBy(asc(personasCambiosEstado.creadoEn), asc(personasCambiosEstado.id))
        .limit(1);

      await tx
        .update(personasCambiosEstado)
        .set({ personaId: principalId })
        .where(
          and(
            eq(personasCambiosEstado.personaId, duplicadoId),
            altaInicialDup ? ne(personasCambiosEstado.id, altaInicialDup.id) : undefined,
          ),
        );
      await this.auditar(tx, duplicadoId, 'archivar', hoy, usuarioId);

      // 5. Consolidar descuento y cuentas de cobro a familias (Fase 1B).
      await this.consolidarCobros(tx, principalId, duplicadoId, usuarioId);

      // 6. Mover marcas de fotos y denuncias de Comunidad a la ficha principal
      //    sin duplicar la llave compuesta (foto_id, persona_id), para que revocar
      //    `foto_comunidad` en la ficha principal oculte también fotos anteriores.
      await tx.execute(sql`
        insert into foto_personas (foto_id, persona_id)
        select foto_id, ${principalId}::uuid
        from foto_personas
        where persona_id = ${duplicadoId}::uuid
        on conflict (foto_id, persona_id) do nothing
      `);
      await tx.delete(fotoPersonas).where(eq(fotoPersonas.personaId, duplicadoId));
      await tx
        .update(denunciasFoto)
        .set({ personaId: principalId })
        .where(eq(denunciasFoto.personaId, duplicadoId));

      // 7. Sus acudientes pasan a la ficha principal. Si el celular ya está en ella
      //    no se repite: solo toma la cuenta vinculada, si le faltaba. Si la ficha
      //    principal ya tenía acudientes, el acudiente principal sigue siendo el suyo.
      await tx.execute(sql`
        update acudientes_contacto p set usuario_id = d.usuario_id
        from acudientes_contacto d
        where p.persona_id = ${principalId}::uuid and d.persona_id = ${duplicadoId}::uuid
          and p.celular = d.celular and p.usuario_id is null and d.usuario_id is not null
      `);
      await tx.execute(sql`
        update acudientes_contacto d set persona_id = ${principalId}::uuid,
          principal = d.principal and not exists (
            select 1 from acudientes_contacto p where p.persona_id = ${principalId}::uuid)
        where d.persona_id = ${duplicadoId}::uuid and not exists (
          select 1 from acudientes_contacto p
          where p.persona_id = ${principalId}::uuid and p.celular = d.celular)
      `);

      // 8. Los familiares invitados siguen al niño a la ficha principal: es el mismo.
      await tx
        .update(familiaresInvitados)
        .set({ personaId: principalId })
        .where(eq(familiaresInvitados.personaId, duplicadoId));

      return {
        tipo: 'fusionado',
        principal: { personaId: principalId, nombre: principal.nombre },
        duplicado: { personaId: duplicadoId, nombre: duplicado.nombre },
        equiposAfectados: [...equiposAfectados],
      };
    });

    if (resultado.tipo === 'fusionado' && this.cache) {
      const cache = this.cache;
      await Promise.all(
        resultado.equiposAfectados.map((equipoId) =>
          cache.invalidar(clavePlantillaActiva(equipoId)),
        ),
      );
    }

    return resultado;
  }

  private async consultar(academiaId: string, personaId?: string): Promise<NinoAcademia[]> {
    const filas = await this.db.db
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        fechaNacimiento: sql<
          string | null
        >`coalesce(${personas.fechaNacimiento}, min(${jugadores.fechaNacimiento}))`,
        estado: personas.estado,
        inactivacionProgramadaPara: personas.inactivacionProgramadaPara,
        equipos: sql<
          string[] | null
        >`array_agg(distinct ${equipos.nombre}) filter (where ${jugadores.activo})`,
      })
      .from(personas)
      .leftJoin(jugadores, eq(jugadores.personaId, personas.id))
      .leftJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(
        and(
          eq(personas.academiaId, academiaId),
          ne(personas.estado, 'archivado'),
          personaId ? eq(personas.id, personaId) : undefined,
        ),
      )
      .groupBy(personas.id)
      .orderBy(asc(personas.nombre));

    return filas.map((f) => ({ ...f, equipos: (f.equipos ?? []).sort() }));
  }

  /** Activa a un niño inactivo, o cancela su inactivación si estaba programada. */
  async activar(
    academiaId: string,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoCambio> {
    await this.aplicarCierres(hoy, academiaId);

    return this.db.db.transaction((tx) =>
      this.activarEn(tx, academiaId, personaId, usuarioId, hoy),
    );
  }

  /** `activar` dentro de otra transacción: los cierres vencidos se aplican antes de abrirla. */
  async activarEn(
    tx: EjecutorDb,
    academiaId: string,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoCambio> {
    const persona = await this.bloquear(tx, academiaId, personaId);

    if (!persona) return { tipo: 'no_encontrado' };

    if (persona.estado === 'activo') {
      if (persona.inactivacionProgramadaPara) {
        return this.cancelarEn(tx, personaId, usuarioId, hoy);
      }

      return { tipo: 'sin_cambios', estado: 'activo', inactivacionProgramadaPara: null };
    }

    await tx
      .update(personas)
      .set({ estado: 'activo', inactivacionProgramadaPara: null })
      .where(eq(personas.id, personaId));
    await tx.insert(personasPeriodosActivos).values({ personaId, desde: hoy });
    await this.auditar(tx, personaId, 'activar', hoy, usuarioId);

    return { tipo: 'activado' };
  }

  /** Pide inactivarlo: sigue activo (y se cobra) hasta el último día del mes. */
  async programarInactivacion(
    academiaId: string,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoCambio> {
    await this.aplicarCierres(hoy, academiaId);

    let cambioEstadoId: string | null = null;

    const resultado = await this.db.db.transaction(async (tx): Promise<ResultadoCambio> => {
      const persona = await this.bloquear(tx, academiaId, personaId);

      if (!persona) return { tipo: 'no_encontrado' };

      if (persona.estado !== 'activo' || persona.inactivacionProgramadaPara) {
        return {
          tipo: 'sin_cambios',
          estado: persona.estado,
          inactivacionProgramadaPara: persona.inactivacionProgramadaPara,
        };
      }

      const hasta = fechaEfectivaInactivacion(hoy);

      await tx
        .update(personas)
        .set({ inactivacionProgramadaPara: hasta })
        .where(eq(personas.id, personaId));
      cambioEstadoId = await this.auditar(
        tx,
        personaId,
        'programar_inactivacion',
        hasta,
        usuarioId,
      );

      return { tipo: 'inactivacion_programada', hasta };
    });

    if (resultado.tipo === 'inactivacion_programada' && cambioEstadoId) {
      await this.eventosDominio?.emitirSalidaNino({
        academiaId,
        personaId,
        cambioEstadoId,
        motivo: 'programada',
      });
    }

    return resultado;
  }

  async cancelarInactivacion(
    academiaId: string,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoCambio> {
    await this.aplicarCierres(hoy, academiaId);

    return this.db.db.transaction(async (tx) => {
      const persona = await this.bloquear(tx, academiaId, personaId);

      if (!persona) return { tipo: 'no_encontrado' };

      if (persona.estado !== 'activo' || !persona.inactivacionProgramadaPara) {
        return {
          tipo: 'sin_cambios',
          estado: persona.estado,
          inactivacionProgramadaPara: persona.inactivacionProgramadaPara,
        };
      }

      return this.cancelarEn(tx, personaId, usuarioId, hoy);
    });
  }

  /**
   * Aplica las inactivaciones cuya fecha ya pasó: el niño pasa a inactivo y
   * su período activo se cierra EN LA FECHA PROGRAMADA (no hoy), así que la
   * factura sale igual aunque esto corra días después. Idempotente: lo usan
   * /ninos al abrir y la tarea diaria del cierre de mes.
   */
  async aplicarCierres(hoy: string = hoyLocal(), academiaId?: string): Promise<number> {
    const vencidas = await this.db.db
      .select({
        id: personas.id,
        academiaId: personas.academiaId,
        hasta: personas.inactivacionProgramadaPara,
      })
      .from(personas)
      .where(
        and(
          eq(personas.estado, 'activo'),
          isNotNull(personas.inactivacionProgramadaPara),
          lt(personas.inactivacionProgramadaPara, hoy),
          academiaId ? eq(personas.academiaId, academiaId) : undefined,
        ),
      );

    let aplicadas = 0;

    for (const { id, academiaId: pAcademiaId, hasta } of vencidas) {
      let cambioId: string | null = null;
      await this.db.db.transaction(async (tx) => {
        const [aplicada] = await tx
          .update(personas)
          .set({ estado: 'inactivo', inactivacionProgramadaPara: null })
          .where(
            and(
              eq(personas.id, id),
              eq(personas.estado, 'activo'),
              eq(personas.inactivacionProgramadaPara, hasta!),
            ),
          )
          .returning({ id: personas.id });

        // Otro proceso ya la aplicó (o el admin la canceló justo ahora).
        if (!aplicada) return;

        await tx
          .update(personasPeriodosActivos)
          .set({ hasta })
          .where(
            and(eq(personasPeriodosActivos.personaId, id), isNull(personasPeriodosActivos.hasta)),
          );
        cambioId = await this.auditar(tx, id, 'inactivar', hasta!, undefined);
        aplicadas++;
      });

      if (cambioId && pAcademiaId) {
        await this.eventosDominio?.emitirSalidaNino({
          academiaId: pAcademiaId,
          personaId: id,
          cambioEstadoId: cambioId,
          motivo: 'efectiva',
        });
      }
    }

    // Solo las que aplicó esta corrida: otra pudo ganarle o el admin cancelar.
    return aplicadas;
  }

  private async consolidarFichaMismoEquipo(
    tx: EjecutorDb,
    prin: typeof jugadores.$inferSelect,
    dup: typeof jugadores.$inferSelect,
    principalId: string,
    usuarioId: string | undefined,
  ): Promise<void> {
    // 1. Cambios anómalos donde una ficha salía y entraba la otra: marcarlos
    //    eliminados sin romper el check `jugador_id <> jugador_entra_id`.
    await tx
      .update(eventos)
      .set({ eliminadoEn: new Date(), eliminadoPor: usuarioId ?? null })
      .where(
        and(
          eq(eventos.tipo, 'cambio'),
          isNull(eventos.eliminadoEn),
          or(
            and(eq(eventos.jugadorId, dup.id), eq(eventos.jugadorEntraId, prin.id)),
            and(eq(eventos.jugadorId, prin.id), eq(eventos.jugadorEntraId, dup.id)),
          ),
        ),
      );

    // 2. Mover el resto de eventos de `dup` a `prin`.
    await tx
      .update(eventos)
      .set({ jugadorId: prin.id })
      .where(
        and(
          eq(eventos.jugadorId, dup.id),
          or(
            ne(eventos.tipo, 'cambio'),
            sql`${eventos.jugadorEntraId} is distinct from ${prin.id}`,
          ),
        ),
      );
    await tx
      .update(eventos)
      .set({ jugadorEntraId: prin.id })
      .where(
        and(
          eq(eventos.jugadorEntraId, dup.id),
          or(ne(eventos.tipo, 'cambio'), sql`${eventos.jugadorId} is distinct from ${prin.id}`),
        ),
      );

    // 3. Titularidades: evitar duplicados por (partido_id, jugador_id).
    const partidosPrin = await tx
      .select({ partidoId: partidoTitulares.partidoId })
      .from(partidoTitulares)
      .where(eq(partidoTitulares.jugadorId, prin.id));

    if (partidosPrin.length > 0) {
      await tx.delete(partidoTitulares).where(
        and(
          eq(partidoTitulares.jugadorId, dup.id),
          inArray(
            partidoTitulares.partidoId,
            partidosPrin.map((p) => p.partidoId),
          ),
        ),
      );
    }
    await tx
      .update(partidoTitulares)
      .set({ jugadorId: prin.id })
      .where(eq(partidoTitulares.jugadorId, dup.id));

    // 4. Asistencias a entrenamientos: evitar duplicados por (entrenamiento_id, jugador_id).
    const entrenamientosPrin = await tx
      .select({ entrenamientoId: entrenamientoPresentes.entrenamientoId })
      .from(entrenamientoPresentes)
      .where(eq(entrenamientoPresentes.jugadorId, prin.id));

    if (entrenamientosPrin.length > 0) {
      await tx.delete(entrenamientoPresentes).where(
        and(
          eq(entrenamientoPresentes.jugadorId, dup.id),
          inArray(
            entrenamientoPresentes.entrenamientoId,
            entrenamientosPrin.map((e) => e.entrenamientoId),
          ),
        ),
      );
    }
    await tx
      .update(entrenamientoPresentes)
      .set({ jugadorId: prin.id })
      .where(eq(entrenamientoPresentes.jugadorId, dup.id));
    // La hora es la de la marca más nueva: así una lista vieja que llegue tarde no la cambia.
    await tx.execute(sql`
      update ${entrenamientoMarcas} p
         set presente = d.presente, marcado_en = d.marcado_en, usuario_id = d.usuario_id
        from ${entrenamientoMarcas} d
       where p.jugador_id = ${prin.id}
         and d.jugador_id = ${dup.id}
         and d.entrenamiento_id = p.entrenamiento_id
         and d.marcado_en is not null
         and (p.marcado_en is null or d.marcado_en > p.marcado_en)`);
    await tx
      .delete(entrenamientoMarcas)
      .where(
        and(
          eq(entrenamientoMarcas.jugadorId, dup.id),
          inArray(
            entrenamientoMarcas.entrenamientoId,
            tx
              .select({ id: entrenamientoMarcas.entrenamientoId })
              .from(entrenamientoMarcas)
              .where(eq(entrenamientoMarcas.jugadorId, prin.id)),
          ),
        ),
      );
    await tx
      .update(entrenamientoMarcas)
      .set({ jugadorId: prin.id })
      .where(eq(entrenamientoMarcas.jugadorId, dup.id));
    // Si fue con cualquiera de las dos fichas, fue.
    await tx
      .update(entrenamientoMarcas)
      .set({ presente: true })
      .where(
        and(
          eq(entrenamientoMarcas.jugadorId, prin.id),
          inArray(
            entrenamientoMarcas.entrenamientoId,
            tx
              .select({ id: entrenamientoPresentes.entrenamientoId })
              .from(entrenamientoPresentes)
              .where(eq(entrenamientoPresentes.jugadorId, prin.id)),
          ),
        ),
      );

    // 5. Papás vinculados e invitaciones de jugador.
    const tutoresPrin = await tx
      .select({ usuarioId: usuariosJugadores.usuarioId })
      .from(usuariosJugadores)
      .where(eq(usuariosJugadores.jugadorId, prin.id));

    if (tutoresPrin.length > 0) {
      await tx.delete(usuariosJugadores).where(
        and(
          eq(usuariosJugadores.jugadorId, dup.id),
          inArray(
            usuariosJugadores.usuarioId,
            tutoresPrin.map((t) => t.usuarioId),
          ),
        ),
      );
    }
    await tx
      .update(usuariosJugadores)
      .set({ jugadorId: prin.id })
      .where(eq(usuariosJugadores.jugadorId, dup.id));

    await tx
      .update(invitacionesJugador)
      .set({ jugadorId: prin.id })
      .where(eq(invitacionesJugador.jugadorId, dup.id));

    await tx.update(fotos).set({ jugadorId: prin.id }).where(eq(fotos.jugadorId, dup.id));

    // 6. Desactivar ficha duplicada primero (libera su dorsal si choca) y completar
    //    datos vacíos en la principal sin sobreescribir los que ya tenía.
    await tx
      .update(jugadores)
      .set({ activo: false, fueraPorArchivo: false, personaId: principalId })
      .where(eq(jugadores.id, dup.id));

    const dorsalEstaLibre = async (dorsal: number): Promise<boolean> => {
      const [ocupado] = await tx
        .select({ id: jugadores.id })
        .from(jugadores)
        .where(
          and(
            eq(jugadores.equipoId, prin.equipoId),
            eq(jugadores.activo, true),
            eq(jugadores.dorsal, dorsal),
            ne(jugadores.id, prin.id),
          ),
        )
        .limit(1);
      return !ocupado;
    };

    const mejoras: Partial<typeof jugadores.$inferInsert> = {};
    if (!prin.posicion && dup.posicion) mejoras.posicion = dup.posicion;
    if (!prin.fechaNacimiento && dup.fechaNacimiento) mejoras.fechaNacimiento = dup.fechaNacimiento;
    if (prin.pesoKg === null && dup.pesoKg !== null) mejoras.pesoKg = dup.pesoKg;
    if (prin.estaturaCm === null && dup.estaturaCm !== null) mejoras.estaturaCm = dup.estaturaCm;

    // Si la ficha principal estaba de baja en el equipo pero la duplicada estaba
    // activa, reactivamos la principal para que el niño no desaparezca del equipo
    // (evitando chocar con `jugadores_equipo_dorsal_key`).
    if (!prin.activo && dup.activo) {
      mejoras.activo = true;

      if (prin.dorsal !== null && !(await dorsalEstaLibre(prin.dorsal))) {
        mejoras.dorsal =
          dup.dorsal !== null && (await dorsalEstaLibre(dup.dorsal)) ? dup.dorsal : null;
      }
    }

    if (prin.dorsal === null && dup.dorsal !== null && (await dorsalEstaLibre(dup.dorsal))) {
      mejoras.dorsal = dup.dorsal;
    }

    if (!prin.activo && dup.fueraPorArchivo) mejoras.fueraPorArchivo = true;

    if (Object.keys(mejoras).length > 0) {
      await tx.update(jugadores).set(mejoras).where(eq(jugadores.id, prin.id));
    }
  }

  private async consolidarCobros(
    tx: EjecutorDb,
    principalId: string,
    duplicadoId: string,
    usuarioId: string | undefined,
  ): Promise<void> {
    // 1. Descuentos/becas del niño (PK = persona_id).
    const [descPrin] = await tx
      .select({ personaId: descuentosNino.personaId })
      .from(descuentosNino)
      .where(eq(descuentosNino.personaId, principalId))
      .limit(1);
    const [descDup] = await tx
      .select({ personaId: descuentosNino.personaId })
      .from(descuentosNino)
      .where(eq(descuentosNino.personaId, duplicadoId))
      .limit(1);

    if (descDup) {
      if (!descPrin) {
        await tx
          .update(descuentosNino)
          .set({ personaId: principalId })
          .where(eq(descuentosNino.personaId, duplicadoId));
      } else {
        await tx.delete(descuentosNino).where(eq(descuentosNino.personaId, duplicadoId));
      }
    }

    // 2. Cuentas de cobro (respetando `cuentas_cobro_mensualidad_key` y `cuentas_cobro_solicitud_key`).
    const cuentas = await tx
      .select()
      .from(cuentasCobro)
      .where(inArray(cuentasCobro.personaId, [principalId, duplicadoId]));

    const cuentasPrin = cuentas.filter((c) => c.personaId === principalId);
    const cuentasDup = cuentas.filter((c) => c.personaId === duplicadoId);

    const chocaConPrincipal = (cDup: (typeof cuentas)[number]) =>
      cuentasPrin.find((cPrin) => {
        const choqueMensualidad =
          cDup.concepto === 'mensualidad' &&
          cDup.motivoAnulacion !== 'reemitir' &&
          cPrin.concepto === 'mensualidad' &&
          cPrin.motivoAnulacion !== 'reemitir' &&
          cDup.anio === cPrin.anio &&
          cDup.mes === cPrin.mes;
        const choqueSolicitud =
          cDup.solicitud !== null && cPrin.solicitud !== null && cDup.solicitud === cPrin.solicitud;

        return choqueMensualidad || choqueSolicitud;
      });

    for (const cDup of cuentasDup) {
      const conflicto = chocaConPrincipal(cDup);

      if (!conflicto) {
        await tx
          .update(cuentasCobro)
          .set({ personaId: principalId })
          .where(eq(cuentasCobro.id, cDup.id));
        cuentasPrin.push({ ...cDup, personaId: principalId });
        continue;
      }

      const dupSinPagos = cDup.estado === 'pendiente' && cDup.pagado === 0;
      const dupConPagos = cDup.pagado > 0 || cDup.estado === 'pagada';
      const prinReemplazable =
        conflicto.pagado === 0 &&
        (conflicto.estado === 'pendiente' || conflicto.estado === 'anulada');

      if (dupSinPagos) {
        // Dejar la mensualidad redundante anulada en la ficha archivada para no cobrar doble.
        await tx
          .update(cuentasCobro)
          .set({
            estado: 'anulada',
            motivoAnulacion: 'no_cobrar',
            anuladaPor: usuarioId ?? null,
          })
          .where(eq(cuentasCobro.id, cDup.id));
      } else if (dupConPagos && prinReemplazable) {
        // La duplicada sí tenía pagos y la principal estaba vacía (pendiente o
        // anulada sin pagos): liberamos el índice único y prevalece la pagada.
        await tx
          .update(cuentasCobro)
          .set({
            estado: 'anulada',
            motivoAnulacion: conflicto.concepto === 'mensualidad' ? 'reemitir' : 'no_cobrar',
            solicitud: null,
            anuladaPor: usuarioId ?? null,
          })
          .where(eq(cuentasCobro.id, conflicto.id));
        await tx
          .update(cuentasCobro)
          .set({ personaId: principalId })
          .where(eq(cuentasCobro.id, cDup.id));

        const idx = cuentasPrin.indexOf(conflicto);
        if (idx >= 0) cuentasPrin.splice(idx, 1);
        cuentasPrin.push({ ...cDup, personaId: principalId });
      }
      // Si ambas tienen pagos o la duplicada ya estaba anulada, se conservan intactas.
    }
  }

  private async cancelarEn(
    tx: EjecutorDb,
    personaId: string,
    usuarioId: string | undefined,
    hoy: string,
  ): Promise<ResultadoCambio> {
    await tx
      .update(personas)
      .set({ inactivacionProgramadaPara: null })
      .where(eq(personas.id, personaId));
    await this.auditar(tx, personaId, 'cancelar_inactivacion', hoy, usuarioId);

    return { tipo: 'inactivacion_cancelada' };
  }

  private async bloquear(tx: EjecutorDb, academiaId: string, personaId: string) {
    const [persona] = await tx
      .select({
        estado: personas.estado,
        inactivacionProgramadaPara: personas.inactivacionProgramadaPara,
      })
      .from(personas)
      .where(and(eq(personas.id, personaId), eq(personas.academiaId, academiaId)))
      .for('update')
      .limit(1);

    return persona ?? null;
  }

  private async auditar(
    tx: EjecutorDb,
    personaId: string,
    accion: typeof personasCambiosEstado.$inferInsert.accion,
    efectivoEn: string,
    usuarioId: string | undefined,
  ): Promise<string> {
    const [fila] = await tx
      .insert(personasCambiosEstado)
      .values({ personaId, accion, efectivoEn, usuarioId: usuarioId ?? null })
      .returning({ id: personasCambiosEstado.id });

    return fila.id;
  }
}
