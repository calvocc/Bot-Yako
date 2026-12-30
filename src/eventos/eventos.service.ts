import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { claveEnCancha, claveEstadoPartido } from '../core/cache/claves-cache';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  eventos,
  eventosRepetidos,
  eventosSumados,
  jugadores,
  partidos,
  usuarios,
} from '../db/schema';
import type { Posicion } from '../jugadores/posicion';
import { calcularMinuto, contextoEn, type TiempoJugado } from '../partidos/minuto';
import { mapearPartido, type Partido } from '../partidos/partido.mapper';
import { exigirCierreReciente, TiemposService } from '../partidos/tiempos.service';
import { puedeSerDuplicado, VENTANA_DEDUP_MS, type EventoComparable } from './dedup';
import { esGol, mueveElMarcador, type EquipoOrigen, type TipoEvento } from './evento.tipos';
import { type Anotado, buscarRepetido, confirmadoTras } from './repetidos';

/** Lo que se tocó justo al terminar el partido, antes de saber que otro lo cerró. */
const MARGEN_CIERRE_MS = 15 * 60_000;

export interface SolicitudEvento {
  /** UUID pre-generado en la app (opcional, usado por el guardado optimista). */
  id?: string;
  partidoId: string;
  tipo: TipoEvento;
  equipoOrigen: EquipoOrigen;
  jugadorId?: string | null;
  /** Solo para `tipo: 'cambio'`: el jugador que entra. */
  jugadorEntraId?: string | null;
  reportadoPor: string;
  /** Salta el chequeo de duplicados: el usuario ya dijo que es otro evento. */
  forzar?: boolean;
  /**
   * `post_partido` carga en bloque, sin reloj (RF-4.1): sin ventana de 60
   * segundos que comprobar (no hay carrera entre dos reportes en tiempo
   * real) y sin tiempo/minuto que calcular. Por defecto `en_vivo`.
   */
  origen?: 'en_vivo' | 'post_partido';
  /**
   * Cuándo se tocó el botón, si el evento llega después (el celular estaba sin
   * señal). Decide el minuto, el orden y con qué se compara para no repetirlo.
   */
  ocurridoEn?: Date;
  /**
   * Sin reloj pueden registrar dos personas: pregunta si otra ya anotó lo mismo,
   * sin importar hace cuánto. El bot no lo pide: ahí carga una sola.
   */
  compararConOtros?: boolean;
  /**
   * Corre con el partido bloqueado, justo antes de guardar: lo que se revise aquí
   * no cambia hasta que el evento quede. Si lanza, no se guarda nada.
   */
  revisar?: (tx: EjecutorDb, partido: Partido) => Promise<void>;
  /** Tiempos cacheados para evitar un SELECT extra cuando coinciden con el partido bloqueado. */
  tiemposCacheados?: readonly TiempoJugado[];
  /** Datos ya conocidos del jugador para evitar el triple LEFT JOIN de `detalleDe` tras el INSERT. */
  resumenJugador?: { nombre: string; dorsal: number | null; posicion: Posicion | null };
  resumenJugadorEntra?: { nombre: string; dorsal: number | null };
  reportanteNombre?: string;
  /** Cuando la cola optimista ya actualizó `enCancha`, evita invalidar cambios posteriores en vuelo. */
  conservarCacheEnCancha?: boolean;
}

export interface EventoCargado {
  id: string;
  tipo: TipoEvento;
  equipoOrigen: EquipoOrigen;
  jugadorId: string | null;
  jugadorNombre: string | null;
  jugadorDorsal: number | null;
  /** Pesa el valor del gol en `puntaje.ts`; `null` si no se cargó con /editarjugador. */
  jugadorPosicion: Posicion | null;
  /** Solo para `tipo: 'cambio'`: el jugador que entra. */
  jugadorEntraId: string | null;
  jugadorEntraNombre: string | null;
  jugadorEntraDorsal: number | null;
  tiempo: number | null;
  minutoCalculado: number | null;
  reportadoPor: string;
  reportanteNombre: string | null;
  creadoEn: Date;
}

/** El mismo campo `jugadorId` se usa dos veces por fila (sale/entra): hace
 * falta un alias para poder unir la tabla de jugadores dos veces. */
const jugadoresEntra = alias(jugadores, 'jugadores_entra');

export interface Marcador {
  propio: number;
  rival: number;
}

export type ResultadoRegistro =
  | { tipo: 'registrado'; evento: EventoCargado; partido: Partido; marcador: Marcador }
  | { tipo: 'posible_duplicado'; reciente: EventoCargado }
  | { tipo: 'partido_cerrado'; partido: Partido }
  | { tipo: 'no_existe' };

/** Un evento que llega del celular, quizá mucho después de tocarlo. */
export interface EventoDelCelular {
  id: string;
  partidoId: string;
  tipo: TipoEvento;
  equipoOrigen: EquipoOrigen;
  jugadorId: string | null;
  jugadorEntraId: string | null;
  reportadoPor: string;
  /** Cuándo lo tocó. */
  en: Date;
  /** No tenía señal: puede repetir lo que otra persona anotó sin que lo viera. */
  tardio: boolean;
  vistos?: readonly string[];
  /**
   * Con el partido bloqueado y sin repetido a la vista. Si devuelve un id, es el
   * mismo que ese; si lanza, no se guarda nada.
   */
  revisar: (tx: EjecutorDb, partido: Partido, en: Date) => Promise<string | null>;
}

export interface ResultadoCelular {
  como: 'listo' | 'unido' | 'duda';
  /** Solo si se guardó ahora. */
  evento: EventoCargado | null;
  /** Ya estaba cerrado y quedó distinto: hay que volver a contar. */
  cambioCerrado: boolean;
}

export interface EventoRepetido {
  estado: 'unido' | 'duda' | 'distinto';
  repetidoDe: string;
  evento: EventoCargado;
}

export type ResultadoBorrado =
  | { tipo: 'borrado'; evento: EventoCargado; marcador: Marcador }
  /** De otro partido, o ya borrado por alguien más. */
  | { tipo: 'ya_no_esta' }
  | { tipo: 'partido_cerrado' }
  | { tipo: 'no_existe' };

export type ResultadoReasignar =
  | { tipo: 'reasignado'; evento: EventoCargado; marcador: Marcador }
  | { tipo: 'jugador_invalido' }
  | { tipo: 'ya_no_esta' }
  | { tipo: 'partido_cerrado' }
  | { tipo: 'no_existe' };

export type ResultadoDeshacer =
  | { tipo: 'deshecho'; evento: EventoCargado; marcador: Marcador }
  | { tipo: 'sin_eventos' }
  /** Hay eventos, pero el último no es suyo y no es admin. */
  | { tipo: 'ajeno'; evento: EventoCargado }
  | { tipo: 'partido_cerrado' }
  | { tipo: 'no_existe' };

/**
 * Carga de eventos con detección de duplicados atómica (B3).
 *
 * El diseño original leía la ventana de 60 segundos y después escribía. Dos
 * editores cargando el mismo gol con menos de un segundo de diferencia leían
 * ambos una ventana vacía y ambos escribían: el duplicado que la comprobación
 * existe para evitar entraba igual.
 *
 * Acá la comprobación y la inserción viven dentro de la misma transacción,
 * bajo un `pg_advisory_xact_lock` sobre (partido, tipo, equipo). El lock se
 * suelta solo al terminar la transacción, así que el segundo reporte no puede
 * leer la ventana hasta que el primero ya está escrito.
 *
 * Se hace en Postgres y no en Redis a propósito: Redis es opcional en este
 * despliegue y el propio RNF dice que nunca es la única fuente de un dato. Un
 * lock por clave más una consulta sobre `idx_eventos_dedup` cuesta casi nada al
 * volumen de un partido, y no deja la garantía colgando de una caché.
 */
@Injectable()
export class EventosService {
  constructor(
    private readonly db: DbService,
    private readonly tiempos: TiemposService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  async registrar(solicitud: SolicitudEvento): Promise<ResultadoRegistro> {
    const resultado = await this.db.db.transaction(async (tx) => {
      await this.tomarLock(tx, solicitud);

      const partido = await this.leerPartido(tx, solicitud.partidoId);

      if (!partido) return { tipo: 'no_existe' as const };
      if (partido.estado === 'cerrado') return { tipo: 'partido_cerrado' as const, partido };

      const esPostPartido = solicitud.origen === 'post_partido';

      // Ya llegó: revisarlo otra vez lo rechazaría por lo que él mismo cambió.
      if (solicitud.revisar && solicitud.id) {
        const guardado = await this.detalleDe(tx, solicitud.id);

        if (guardado) {
          return {
            tipo: 'registrado' as const,
            evento: guardado,
            partido,
            marcador: { propio: partido.marcadorPropio, rival: partido.marcadorRival },
          };
        }
      }

      // La ventana de 60s existe para la carrera de dos toques casi
      // simultáneos en vivo; una carga post partido no tiene ese escenario.
      if (!esPostPartido && !solicitud.forzar) {
        const reciente = await this.eventoReciente(tx, solicitud);

        // Si el evento reciente tiene exactamente el mismo UUID pre-generado,
        // es un reintento idempotente cuyo primer intento ya commiteó.
        if (reciente && solicitud.id && reciente.id === solicitud.id) {
          return {
            tipo: 'registrado' as const,
            evento: reciente,
            partido,
            marcador: { propio: partido.marcadorPropio, rival: partido.marcadorRival },
          };
        }

        if (reciente && puedeSerDuplicado(comparableDe(reciente), comparableDe(solicitud))) {
          return { tipo: 'posible_duplicado' as const, reciente };
        }
      }

      if (esPostPartido && solicitud.compararConOtros && !solicitud.forzar) {
        const reciente = await this.igualDeOtraPersona(tx, solicitud);

        if (reciente) return { tipo: 'posible_duplicado' as const, reciente };
      }

      await solicitud.revisar?.(tx, partido);

      // Post partido no tiene reloj: `contextoDeCarga` asume un partido que
      // se está jugando en este momento, así que acá ni se llama. Si ya
      // recibimos `tiemposCacheados` coherentes con el partido bloqueado,
      // calculamos el minuto sin un SELECT extra.
      const contexto = esPostPartido
        ? null
        : tiemposCoincidenConPartido(solicitud.tiemposCacheados, partido)
          ? {
              tiempo: Math.max(1, Math.min(partido.tiempoActual, partido.cantidadTiempos)),
              minuto: calcularMinuto(solicitud.tiemposCacheados, partido),
            }
          : ((solicitud.ocurridoEn &&
              contextoEn(
                await this.tiempos.tiemposDe(partido.id, tx),
                partido,
                solicitud.ocurridoEn,
              )) ??
            (await this.tiempos.contextoDeCarga(partido, tx)));

      const consultaInsert = tx.insert(eventos).values({
        ...(solicitud.id ? { id: solicitud.id } : {}),
        partidoId: partido.id,
        tipo: solicitud.tipo,
        equipoOrigen: solicitud.equipoOrigen,
        jugadorId: solicitud.jugadorId ?? null,
        jugadorEntraId: solicitud.jugadorEntraId ?? null,
        tiempo: contexto?.tiempo ?? null,
        minutoCalculado: contexto?.minuto.minuto ?? null,
        origen: solicitud.origen ?? 'en_vivo',
        reportadoPor: solicitud.reportadoPor,
        ...(solicitud.ocurridoEn ? { creadoEn: solicitud.ocurridoEn } : {}),
      });

      const [fila] = solicitud.id
        ? await consultaInsert
            .onConflictDoNothing({ target: eventos.id })
            .returning({ id: eventos.id, creadoEn: eventos.creadoEn })
        : await consultaInsert.returning({ id: eventos.id, creadoEn: eventos.creadoEn });

      // Reintento idempotente: el UUID pre-generado ya estaba insertado.
      if (!fila && solicitud.id) {
        const yaGuardado = await this.detalleDe(tx, solicitud.id);

        if (yaGuardado) {
          return {
            tipo: 'registrado' as const,
            evento: yaGuardado,
            partido,
            marcador: { propio: partido.marcadorPropio, rival: partido.marcadorRival },
          };
        }
      }

      if (!fila) throw new Error('No se pudo insertar el evento');

      // El trigger solo toca `partidos` en goles y autogoles; para el resto de
      // eventos (recuperación, pase, bloqueo, atajada, etc.) nos ahorramos el
      // SELECT post-insert.
      let partidoFinal = partido;

      if (mueveElMarcador(solicitud.tipo)) {
        const [actualizado] = await tx
          .select()
          .from(partidos)
          .where(eq(partidos.id, partido.id))
          .limit(1);

        partidoFinal = mapearPartido(actualizado);
      }

      const evento =
        this.construirEventoDesdeCache(solicitud, fila.id, fila.creadoEn, contexto) ??
        (await this.detalleDe(tx, fila.id));

      if (!evento) throw new Error(`El evento ${fila.id} desapareció tras insertarlo`);

      return {
        tipo: 'registrado' as const,
        evento,
        partido: partidoFinal,
        marcador: {
          propio: partidoFinal.marcadorPropio,
          rival: partidoFinal.marcadorRival,
        },
      };
    });

    if (
      resultado.tipo === 'registrado' &&
      solicitud.tipo === 'cambio' &&
      !solicitud.conservarCacheEnCancha
    ) {
      await this.cache?.invalidar(claveEnCancha(solicitud.partidoId));
    }

    return resultado;
  }

  /**
   * Deshace el último evento del partido (RF-3.7).
   *
   * Un editor solo puede deshacer lo suyo; un admin, cualquiera. El `where`
   * incluye `eliminado_en is null`, así que dos /deshacer simultáneos no
   * pueden restar dos veces el mismo gol: el segundo no actualiza ninguna fila.
   */
  async deshacerUltimo(
    partidoId: string,
    usuarioId: string,
    esAdmin: boolean,
  ): Promise<ResultadoDeshacer> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const partido = await this.leerPartido(tx, partidoId);

      if (!partido) return { tipo: 'no_existe' as const };
      if (partido.estado === 'cerrado') return { tipo: 'partido_cerrado' as const };

      const [ultimo] = await tx
        .select({ id: eventos.id, reportadoPor: eventos.reportadoPor })
        .from(eventos)
        .where(and(eq(eventos.partidoId, partidoId), isNull(eventos.eliminadoEn)))
        .orderBy(desc(eventos.creadoEn), desc(eventos.id))
        .limit(1);

      if (!ultimo) return { tipo: 'sin_eventos' as const };

      const detalle = await this.detalleDe(tx, ultimo.id);

      if (!detalle) return { tipo: 'sin_eventos' as const };

      if (!esAdmin && ultimo.reportadoPor !== usuarioId) {
        return { tipo: 'ajeno' as const, evento: detalle };
      }

      const borradas = await tx
        .update(eventos)
        .set({ eliminadoEn: new Date(), eliminadoPor: usuarioId })
        .where(and(eq(eventos.id, ultimo.id), isNull(eventos.eliminadoEn)))
        .returning({ id: eventos.id });

      // Alguien más lo deshizo entre la lectura y la escritura.
      if (borradas.length === 0) return { tipo: 'sin_eventos' as const };
      await this.soltarRepetidos(tx, partidoId, ultimo.id);

      const [actualizado] = await tx
        .select({
          marcadorPropio: partidos.marcadorPropio,
          marcadorRival: partidos.marcadorRival,
        })
        .from(partidos)
        .where(eq(partidos.id, partidoId))
        .limit(1);

      return {
        tipo: 'deshecho' as const,
        evento: detalle,
        marcador: { propio: actualizado.marcadorPropio, rival: actualizado.marcadorRival },
      };
    });

    if (resultado.tipo === 'deshecho') {
      await this.invalidarTrasMutacion(partidoId, resultado.evento.tipo);
    }

    return resultado;
  }

  /**
   * Borra (soft-delete) un evento puntual de un partido abierto: "✏️
   * Corregir" de `/cargar`, para un partido reabierto donde el error no es
   * el último evento y "Deshacer" no alcanza. El marcador lo recalcula el
   * trigger, igual que al deshacer. Mismo `for update` sobre el partido que
   * `registrar()`, para no intercalarse con una carga en curso.
   */
  async borrar(
    partidoId: string,
    eventoId: string,
    usuarioId: string,
    alBorrar?: (
      tx: EjecutorDb,
      evento: EventoCargado,
      queda: EventoCargado | null,
    ) => Promise<void>,
    /** Si otra persona también lo anotó y quien borra borra lo suyo, cuenta el de esa otra. */
    respetarOtros = false,
  ): Promise<ResultadoBorrado> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const partido = await this.leerPartido(tx, partidoId);

      if (!partido) return { tipo: 'no_existe' as const };
      if (partido.estado === 'cerrado') return { tipo: 'partido_cerrado' as const };

      const detalle = await this.detalleDe(tx, eventoId);
      const queda =
        respetarOtros && detalle?.reportadoPor === usuarioId
          ? await this.cederAOtro(tx, partidoId, detalle)
          : null;
      await this.soltarRepetidos(tx, partidoId, eventoId);

      const borradas = await tx
        .update(eventos)
        .set({ eliminadoEn: new Date(), eliminadoPor: usuarioId })
        .where(
          and(
            eq(eventos.id, eventoId),
            eq(eventos.partidoId, partidoId),
            isNull(eventos.eliminadoEn),
          ),
        )
        .returning({ id: eventos.id });

      // De otro partido, o alguien ya lo borró entre que se listó y se tocó.
      if (!detalle || borradas.length === 0) return { tipo: 'ya_no_esta' as const };

      await alBorrar?.(tx, detalle, queda);

      const [actualizado] = await tx
        .select({
          marcadorPropio: partidos.marcadorPropio,
          marcadorRival: partidos.marcadorRival,
        })
        .from(partidos)
        .where(eq(partidos.id, partidoId))
        .limit(1);

      return {
        tipo: 'borrado' as const,
        evento: detalle,
        marcador: { propio: actualizado.marcadorPropio, rival: actualizado.marcadorRival },
      };
    });

    if (resultado.tipo === 'borrado') {
      await this.invalidarTrasMutacion(partidoId, resultado.evento.tipo);
    }

    return resultado;
  }

  /**
   * Reasigna el jugador de un evento recién cargado (atajo "Cambiar jugador"
   * tras auto-asignación al arquero en cancha). Mismo lock `for update` sobre
   * el partido para no intercalarse con el cierre. `alReasignar` recibe el evento
   * como estaba; si lanza, no cambia nada.
   */
  async reasignarJugador(
    partidoId: string,
    eventoId: string,
    jugadorId: string,
    alReasignar?: (
      tx: EjecutorDb,
      antes: EventoCargado,
      partido: Partido,
      queda: EventoCargado | null,
    ) => Promise<void>,
    /**
     * Quien cambia lo suyo, donde nadie manda sobre lo que vio otra persona: si otra
     * dijo que fue el de antes, cuenta el de ella y este queda por resolver.
     */
    respetandoA: string | null = null,
  ): Promise<ResultadoReasignar> {
    return this.db.db.transaction(async (tx) => {
      const partido = await this.leerPartido(tx, partidoId);

      if (!partido) return { tipo: 'no_existe' as const };
      if (partido.estado === 'cerrado') return { tipo: 'partido_cerrado' as const };

      // Verifica pertenencia del jugador destino al mismo equipo del partido
      // para evitar contaminación entre equipos/academias.
      const [jugadorValido] = await tx
        .select({ id: jugadores.id })
        .from(jugadores)
        .where(and(eq(jugadores.id, jugadorId), eq(jugadores.equipoId, partido.equipoId)))
        .limit(1);

      if (!jugadorValido) return { tipo: 'jugador_invalido' as const };

      const antes = alReasignar ? await this.detalleDe(tx, eventoId) : null;
      const queda =
        antes?.jugadorId && antes.jugadorId !== jugadorId && antes.reportadoPor === respetandoA
          ? await this.cederAOtro(tx, partidoId, antes, jugadorId)
          : null;
      const actualizados = await tx
        .update(eventos)
        .set({ jugadorId })
        .where(
          and(
            eq(eventos.id, eventoId),
            eq(eventos.partidoId, partidoId),
            eq(eventos.equipoOrigen, 'propio'),
            ne(eventos.tipo, 'cambio'),
            isNull(eventos.eliminadoEn),
          ),
        )
        .returning({ id: eventos.id });

      if (actualizados.length === 0) return { tipo: 'ya_no_esta' as const };
      if (antes) await alReasignar?.(tx, antes, partido, queda);
      if (queda && esGol(queda.tipo)) {
        // El marcador no sube: puede ser el mismo gol con otro autor.
        await tx
          .insert(eventosRepetidos)
          .values({ eventoId, repetidoDe: queda.id, estado: 'duda' })
          .onConflictDoUpdate({
            target: eventosRepetidos.eventoId,
            set: { repetidoDe: queda.id, estado: 'duda', decididoPor: null, decididoEn: null },
          });
        await tx
          .update(eventos)
          .set({ eliminadoEn: new Date(), eliminadoPor: respetandoA })
          .where(eq(eventos.id, eventoId));
      }

      const detalle = await this.detalleDe(tx, eventoId);

      if (!detalle) return { tipo: 'ya_no_esta' as const };

      return {
        tipo: 'reasignado' as const,
        evento: detalle,
        marcador: { propio: partido.marcadorPropio, rival: partido.marcadorRival },
      };
    });
  }

  /**
   * Guarda lo que se tocó en un celular, con la hora en que se tocó, aunque
   * llegue horas después y aunque otra persona ya haya cerrado el partido. Lo que
   * otra persona también anotó no cuenta dos veces.
   */
  async anotarDelCelular(s: EventoDelCelular): Promise<ResultadoCelular> {
    const resultado = await this.db.db.transaction(async (tx): Promise<ResultadoCelular> => {
      const partido = await this.leerPartido(tx, s.partidoId);
      if (!partido) throw new NotFoundException('Partido no encontrado');
      const [previo] = await tx
        .select({ partidoId: eventos.partidoId, estado: eventosRepetidos.estado })
        .from(eventos)
        .leftJoin(eventosRepetidos, eq(eventosRepetidos.eventoId, eventos.id))
        .where(eq(eventos.id, s.id));
      if (previo) {
        if (previo.partidoId !== s.partidoId) throw new ConflictException('Ese evento ya existe');
        const como = previo.estado === 'unido' || previo.estado === 'duda' ? previo.estado : null;

        return { como: como ?? 'listo', evento: null, cambioCerrado: false };
      }
      if (
        partido.estado === 'cerrado' &&
        s.en.getTime() > (partido.cerradoEn?.getTime() ?? 0) + MARGEN_CIERRE_MS
      ) {
        throw new ConflictException('El partido ya se cerró');
      }
      exigirCierreReciente(partido);
      if (!partido.modoCarga) throw new ConflictException('El partido no ha empezado');
      const sinReloj = partido.modoCarga === 'post_partido';
      const tiempos = sinReloj ? [] : await this.tiempos.tiemposDe(partido.id, tx);
      const en = new Date(Math.max(s.en.getTime(), tiempos[0]?.iniciadoEn.getTime() ?? 0));
      const nuevo: Anotado = { ...s, creadoEn: en };
      const otros = await tx
        .select({
          id: eventos.id,
          tipo: eventos.tipo,
          equipoOrigen: eventos.equipoOrigen,
          jugadorId: eventos.jugadorId,
          jugadorEntraId: eventos.jugadorEntraId,
          creadoEn: eventos.creadoEn,
        })
        .from(eventos)
        .where(
          and(
            eq(eventos.partidoId, partido.id),
            ne(eventos.reportadoPor, s.reportadoPor),
            isNull(eventos.eliminadoEn),
            sql`not exists (select 1 from eventos_repetidos r join eventos c on c.id = r.evento_id
              where r.repetido_de = ${eventos.id} and c.reportado_por = ${s.reportadoPor})`,
          ),
        );
      let repetido = buscarRepetido(nuevo, otros, {
        sinReloj,
        conDudas: s.tardio,
        vistos: s.vistos,
      });
      if (!repetido) {
        const mismo = await s.revisar(tx, partido, en);
        if (mismo) repetido = { id: mismo, como: 'unido' };
      }

      const contexto = sinReloj
        ? null
        : (contextoEn(tiempos, partido, en) ?? (await this.tiempos.contextoDeCarga(partido, tx)));
      await tx.insert(eventos).values({
        id: s.id,
        partidoId: partido.id,
        tipo: s.tipo,
        equipoOrigen: s.equipoOrigen,
        jugadorId: s.jugadorId,
        jugadorEntraId: s.jugadorEntraId,
        tiempo: contexto?.tiempo ?? null,
        minutoCalculado: contexto?.minuto.minuto ?? null,
        origen: partido.modoCarga,
        reportadoPor: s.reportadoPor,
        // Sin reloj manda la hora de la transacción: `quitarSiSobra` la compara.
        ...(sinReloj ? {} : { creadoEn: en }),
        ...(repetido ? { eliminadoEn: new Date(), eliminadoPor: s.reportadoPor } : {}),
      });
      if (repetido) {
        await tx
          .insert(eventosRepetidos)
          .values({ eventoId: s.id, repetidoDe: repetido.id, estado: repetido.como });
        if (repetido.como === 'unido') await this.completarAutor(tx, repetido.id, s.id);
      } else if (partido.estado === 'cerrado') {
        await this.ajustarConfirmado(tx, partido);
      }

      return {
        como: repetido?.como ?? 'listo',
        evento: repetido ? null : await this.detalleDe(tx, s.id),
        cambioCerrado: partido.estado === 'cerrado' && !repetido,
      };
    });
    if (resultado.evento) await this.invalidarTrasMutacion(s.partidoId, s.tipo);

    return resultado;
  }

  /** «Fue el mismo» o «Fueron dos», y también separar lo que Yako unió. */
  async decidirRepetido(
    partidoId: string,
    eventoId: string,
    usuarioId: string,
    esElMismo: boolean,
    /** Quien solo colabora no cambia un resultado de hace días. */
    soloReciente: boolean,
  ): Promise<{ cambioCerrado: boolean }> {
    const resultado = await this.db.db.transaction(async (tx) => {
      const partido = await this.leerPartido(tx, partidoId);
      const [fila] = await tx
        .select({
          de: eventosRepetidos.repetidoDe,
          tipo: eventos.tipo,
          estado: eventosRepetidos.estado,
        })
        .from(eventosRepetidos)
        .innerJoin(eventos, eq(eventos.id, eventosRepetidos.eventoId))
        .where(and(eq(eventosRepetidos.eventoId, eventoId), eq(eventos.partidoId, partidoId)));
      if (!partido || !fila) throw new NotFoundException('Ese evento ya no está');
      if (soloReciente) exigirCierreReciente(partido);
      // Separar un cambio dejaría a alguien entrando dos veces.
      if (fila.tipo === 'cambio') throw new ConflictException('Un cambio no se puede separar');
      const estado = esElMismo ? ('unido' as const) : ('distinto' as const);
      if (fila.estado === estado) return { cambioCerrado: false, tipo: null };
      const [otro] = await tx
        .select({ eliminadoEn: eventos.eliminadoEn })
        .from(eventos)
        .where(eq(eventos.id, fila.de));
      if (esElMismo && otro.eliminadoEn) {
        throw new ConflictException('El otro ya lo borraron. Déjalo como otro gol.');
      }
      await tx
        .update(eventosRepetidos)
        .set({ estado, decididoPor: usuarioId, decididoEn: new Date() })
        .where(eq(eventosRepetidos.eventoId, eventoId));
      await tx
        .update(eventos)
        .set(
          esElMismo
            ? { eliminadoEn: new Date(), eliminadoPor: usuarioId }
            : { eliminadoEn: null, eliminadoPor: null },
        )
        .where(
          and(
            eq(eventos.id, eventoId),
            esElMismo ? isNull(eventos.eliminadoEn) : sql`${eventos.eliminadoEn} is not null`,
          ),
        );
      if (esElMismo) await this.completarAutor(tx, fila.de, eventoId);
      const cerrado = partido.estado === 'cerrado';
      if (cerrado) await this.ajustarConfirmado(tx, partido);

      // De «duda» a «el mismo» no cambia nada de lo que ya se había contado.
      return {
        cambioCerrado: cerrado && !(esElMismo && fila.estado === 'duda'),
        tipo: fila.tipo,
      };
    });
    if (resultado.tipo) await this.invalidarTrasMutacion(partidoId, resultado.tipo);

    return { cambioCerrado: resultado.cambioCerrado };
  }

  /** Lo que dos personas anotaron, con lo que quedó por fuera de la cuenta. */
  async repetidosDe(partidoId: string): Promise<EventoRepetido[]> {
    const filas = await this.db.db
      .select({
        id: eventosRepetidos.eventoId,
        repetidoDe: eventosRepetidos.repetidoDe,
        estado: eventosRepetidos.estado,
      })
      .from(eventosRepetidos)
      .innerJoin(eventos, eq(eventos.id, eventosRepetidos.eventoId))
      .where(eq(eventos.partidoId, partidoId));
    if (filas.length === 0) return [];
    const cargados = await this.consulta(this.db.db)
      .where(
        inArray(
          eventos.id,
          filas.map((f) => f.id),
        ),
      )
      .orderBy(eventos.creadoEn);
    const porId = new Map(filas.map((f) => [f.id, f]));

    return cargados.flatMap((evento) => {
      const fila = porId.get(evento.id);

      return fila ? [{ estado: fila.estado, repetidoDe: fila.repetidoDe, evento }] : [];
    });
  }

  /**
   * Antes de borrar uno: deja de ser repetido de otro. Los que esperaban a saber
   * si eran el mismo ya no tienen con qué confundirse y cuentan; los que ya se
   * habían unido a este se van con él, porque decían lo mismo que se borró.
   */
  private async soltarRepetidos(
    tx: EjecutorDb,
    partidoId: string,
    eventoId: string,
  ): Promise<void> {
    const [suyo] = await tx
      .select({ id: eventos.id })
      .from(eventos)
      .where(and(eq(eventos.id, eventoId), eq(eventos.partidoId, partidoId)));
    if (!suyo) return;
    await tx.delete(eventosRepetidos).where(eq(eventosRepetidos.eventoId, eventoId));
    const suyos = await tx
      .delete(eventosRepetidos)
      .where(eq(eventosRepetidos.repetidoDe, eventoId))
      .returning({ id: eventosRepetidos.eventoId, estado: eventosRepetidos.estado });
    const sueltos = suyos.filter((r) => r.estado === 'duda');
    if (sueltos.length === 0) return;
    await tx
      .update(eventos)
      .set({ eliminadoEn: null, eliminadoPor: null })
      .where(
        inArray(
          eventos.id,
          sueltos.map((s) => s.id),
        ),
      );
  }

  /**
   * Quien anotó este lo borra o lo cambia, pero otra persona también lo vio: pasa a
   * contar el de ella, con todo lo que estaba unido a este. `null`: nadie más lo vio.
   */
  private async cederAOtro(
    tx: EjecutorDb,
    partidoId: string,
    evento: EventoCargado,
    /** Al cambiar el jugador: solo importa quien no diga lo mismo que el cambio. */
    nuevoJugadorId?: string,
  ): Promise<EventoCargado | null> {
    const [vigente] = await tx
      .select({ id: eventos.id })
      .from(eventos)
      .where(
        and(
          eq(eventos.id, evento.id),
          eq(eventos.partidoId, partidoId),
          isNull(eventos.eliminadoEn),
        ),
      );
    if (!vigente) return null;
    const [[unido], [sumado]] = await Promise.all([
      tx
        .select({ id: eventos.id })
        .from(eventosRepetidos)
        .innerJoin(eventos, eq(eventos.id, eventosRepetidos.eventoId))
        .where(
          and(
            eq(eventosRepetidos.repetidoDe, evento.id),
            eq(eventosRepetidos.estado, 'unido'),
            nuevoJugadorId ? ne(eventos.jugadorId, nuevoJugadorId) : undefined,
          ),
        )
        .orderBy(eventos.creadoEn)
        .limit(1),
      tx
        .select({ usuarioId: eventosSumados.usuarioId })
        .from(eventosSumados)
        .where(eq(eventosSumados.eventoId, evento.id))
        .orderBy(eventosSumados.creadoEn)
        .limit(1),
    ]);
    let id = unido?.id;
    if (id) {
      await tx.delete(eventosRepetidos).where(eq(eventosRepetidos.eventoId, id));
      await tx
        .update(eventos)
        .set({ eliminadoEn: null, eliminadoPor: null })
        .where(eq(eventos.id, id));
    } else if (sumado) {
      // Lo vio sin anotarlo aparte: queda uno igual a nombre suyo.
      const [fila] = await tx.select().from(eventos).where(eq(eventos.id, evento.id));
      const [copia] = await tx
        .insert(eventos)
        .values({ ...fila, id: undefined, reportadoPor: sumado.usuarioId })
        .returning({ id: eventos.id });
      id = copia.id;
    }
    if (!id) return null;
    await tx
      .update(eventosRepetidos)
      .set({ repetidoDe: id })
      .where(eq(eventosRepetidos.repetidoDe, evento.id));
    const queda = await this.detalleDe(tx, id);
    const otros = await tx
      .delete(eventosSumados)
      .where(eq(eventosSumados.eventoId, evento.id))
      .returning();
    const siguen = otros.filter((o) => o.usuarioId !== queda?.reportadoPor);
    if (siguen.length > 0) {
      await tx
        .insert(eventosSumados)
        .values(siguen.map((o) => ({ ...o, eventoId: id })))
        .onConflictDoNothing();
    }

    return queda;
  }

  /** Si el que contó no decía de quién fue el gol y el otro sí, se le pone. */
  async completarAutor(tx: EjecutorDb, id: string, otroId: string): Promise<void> {
    const otro = await this.detalleDe(tx, otroId);
    if (!otro?.jugadorId || !esGol(otro.tipo)) return;
    await tx
      .update(eventos)
      .set({ jugadorId: otro.jugadorId })
      .where(
        and(
          eq(eventos.id, id),
          eq(eventos.equipoOrigen, 'propio'),
          ne(eventos.tipo, 'autogol'),
          isNull(eventos.jugadorId),
        ),
      );
  }

  /** Después de copiar jugadas por fuera de este servicio. */
  async olvidarCache(partidoId: string): Promise<void> {
    await this.invalidarTrasMutacion(partidoId, 'cambio');
  }

  async ajustarConfirmado(tx: EjecutorDb, antes: Partido): Promise<void> {
    const despues = await this.leerPartido(tx, antes.id);
    if (!despues) return;
    const derivado = (p: Partido) => ({ propio: p.marcadorPropio, rival: p.marcadorRival });
    const { propio, rival } = confirmadoTras(
      {
        propio: antes.marcadorPropioConfirmado ?? antes.marcadorPropio,
        rival: antes.marcadorRivalConfirmado ?? antes.marcadorRival,
      },
      derivado(antes),
      derivado(despues),
    );
    await tx
      .update(partidos)
      .set({ marcadorPropioConfirmado: propio, marcadorRivalConfirmado: rival })
      .where(eq(partidos.id, antes.id));
  }

  /** Eventos vigentes del partido, en orden cronológico. Es la base del resumen. */
  async delPartido(partidoId: string, tx?: EjecutorDb): Promise<EventoCargado[]> {
    return this.consulta(tx ?? this.db.db)
      .where(and(eq(eventos.partidoId, partidoId), isNull(eventos.eliminadoEn)))
      .orderBy(eventos.creadoEn);
  }

  /**
   * Borra (soft-delete) los eventos post partido vigentes, para recargar
   * desde cero cuando el usuario elige "Agregar/corregir" (RF-4.2).
   *
   * Post partido no tiene edición fina: es más simple, y suficiente para un
   * resumen reducido, tirar lo cargado y volver a empezar que ofrecer un
   * editor evento por evento.
   *
   * Toma el mismo `for update` sobre el partido que `registrar()`: sin él,
   * un "Corregir todo" podía intercalarse con una carga en curso (otra
   * sesión todavía insertando goleadores) y dejar una mezcla de eventos
   * viejos y nuevos, sin que a nadie se le avisara.
   */
  async borrarEventosPostPartido(partidoId: string, usuarioId: string): Promise<number> {
    return this.db.db.transaction(async (tx) => {
      await this.leerPartido(tx, partidoId);
      // Se empieza de cero: tampoco queda nada unido ni por resolver.
      await tx
        .delete(eventosRepetidos)
        .where(
          inArray(
            eventosRepetidos.eventoId,
            tx.select({ id: eventos.id }).from(eventos).where(eq(eventos.partidoId, partidoId)),
          ),
        );

      const borradas = await tx
        .update(eventos)
        .set({ eliminadoEn: new Date(), eliminadoPor: usuarioId })
        .where(
          and(
            eq(eventos.partidoId, partidoId),
            eq(eventos.origen, 'post_partido'),
            isNull(eventos.eliminadoEn),
          ),
        )
        .returning({ id: eventos.id });

      return borradas.length;
    });
  }

  /**
   * Reserva la clave (partido, tipo, equipo) hasta el fin de la transacción.
   *
   * `hashtextextended` la vuelve el bigint que espera el advisory lock. Es un
   * hash, así que dos claves distintas podrían colisionar: el peor caso es que
   * dos cargas sin relación se serialicen por un instante, no un dato
   * incorrecto.
   */
  private async tomarLock(tx: EjecutorDb, solicitud: SolicitudEvento): Promise<void> {
    const clave = `evento:${solicitud.partidoId}:${solicitud.tipo}:${solicitud.equipoOrigen}`;

    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${clave}, 0))`);
  }

  private async eventoReciente(
    tx: EjecutorDb,
    solicitud: SolicitudEvento,
    ahora: Date = new Date(),
  ): Promise<EventoCargado | null> {
    const { ocurridoEn } = solicitud;
    const desde = new Date((ocurridoEn ?? ahora).getTime() - VENTANA_DEDUP_MS);

    const cercanos = await this.consulta(tx)
      .where(
        and(
          eq(eventos.partidoId, solicitud.partidoId),
          eq(eventos.tipo, solicitud.tipo),
          eq(eventos.equipoOrigen, solicitud.equipoOrigen),
          isNull(eventos.eliminadoEn),
          gt(eventos.creadoEn, desde),
          ocurridoEn
            ? lt(eventos.creadoEn, new Date(ocurridoEn.getTime() + VENTANA_DEDUP_MS))
            : undefined,
        ),
      )
      .orderBy(desc(eventos.creadoEn))
      .limit(ocurridoEn ? 20 : 1);

    // Si llega tarde, el que se le parece puede no ser el último.
    return (
      cercanos.find((c) => c.id === solicitud.id) ??
      cercanos.find((c) => puedeSerDuplicado(comparableDe(c), comparableDe(solicitud))) ??
      cercanos[0] ??
      null
    );
  }

  private async igualDeOtraPersona(
    tx: EjecutorDb,
    solicitud: SolicitudEvento,
  ): Promise<EventoCargado | null> {
    const suyos = await this.consulta(tx)
      .where(
        and(
          eq(eventos.partidoId, solicitud.partidoId),
          eq(eventos.tipo, solicitud.tipo),
          eq(eventos.equipoOrigen, solicitud.equipoOrigen),
          ne(eventos.reportadoPor, solicitud.reportadoPor),
          isNull(eventos.eliminadoEn),
        ),
      )
      .orderBy(desc(eventos.creadoEn));

    return suyos.find((e) => puedeSerDuplicado(comparableDe(e), comparableDe(solicitud))) ?? null;
  }

  private construirEventoDesdeCache(
    solicitud: SolicitudEvento,
    id: string,
    creadoEn: Date,
    contexto: { tiempo: number; minuto: { minuto: number } } | null,
  ): EventoCargado | null {
    if (!solicitud.reportanteNombre) return null;
    if (solicitud.jugadorId && !solicitud.resumenJugador) return null;
    if (solicitud.jugadorEntraId && !solicitud.resumenJugadorEntra) return null;

    return {
      id,
      tipo: solicitud.tipo,
      equipoOrigen: solicitud.equipoOrigen,
      jugadorId: solicitud.jugadorId ?? null,
      jugadorNombre: solicitud.resumenJugador?.nombre ?? null,
      jugadorDorsal: solicitud.resumenJugador?.dorsal ?? null,
      jugadorPosicion: solicitud.resumenJugador?.posicion ?? null,
      jugadorEntraId: solicitud.jugadorEntraId ?? null,
      jugadorEntraNombre: solicitud.resumenJugadorEntra?.nombre ?? null,
      jugadorEntraDorsal: solicitud.resumenJugadorEntra?.dorsal ?? null,
      tiempo: contexto?.tiempo ?? null,
      minutoCalculado: contexto?.minuto.minuto ?? null,
      reportadoPor: solicitud.reportadoPor,
      reportanteNombre: solicitud.reportanteNombre,
      creadoEn,
    };
  }

  private async invalidarTrasMutacion(partidoId: string, tipo: TipoEvento): Promise<void> {
    if (!this.cache) return;

    if (tipo === 'cambio') {
      await this.cache.invalidar(claveEnCancha(partidoId));
    }

    if (mueveElMarcador(tipo)) {
      await this.cache.invalidar(claveEstadoPartido(partidoId));
    }
  }

  private async detalleDe(tx: EjecutorDb, eventoId: string): Promise<EventoCargado | null> {
    const [fila] = await this.consulta(tx).where(eq(eventos.id, eventoId)).limit(1);

    return fila ?? null;
  }

  private consulta(tx: EjecutorDb) {
    return tx
      .select({
        id: eventos.id,
        tipo: eventos.tipo,
        equipoOrigen: eventos.equipoOrigen,
        jugadorId: eventos.jugadorId,
        jugadorNombre: jugadores.nombre,
        jugadorDorsal: jugadores.dorsal,
        jugadorPosicion: jugadores.posicion,
        jugadorEntraId: eventos.jugadorEntraId,
        jugadorEntraNombre: jugadoresEntra.nombre,
        jugadorEntraDorsal: jugadoresEntra.dorsal,
        tiempo: eventos.tiempo,
        minutoCalculado: eventos.minutoCalculado,
        reportadoPor: eventos.reportadoPor,
        reportanteNombre: usuarios.nombre,
        creadoEn: eventos.creadoEn,
      })
      .from(eventos)
      .leftJoin(jugadores, eq(jugadores.id, eventos.jugadorId))
      .leftJoin(jugadoresEntra, eq(jugadoresEntra.id, eventos.jugadorEntraId))
      .leftJoin(usuarios, eq(usuarios.id, eventos.reportadoPor));
  }

  /**
   * Lee el partido bajo `for update`: registrar() y deshacerUltimo() corren
   * en la misma transacción que cerrar(), así que el lock serializa la
   * guarda de `estado === 'cerrado'` contra un cierre concurrente. Sin esto,
   * un padre podía cargar un gol leyendo `en_progreso` de antes de que otro
   * cerrara el partido, e insertar el evento después del cierre.
   */
  private async leerPartido(tx: EjecutorDb, partidoId: string): Promise<Partido | null> {
    const [fila] = await tx
      .select()
      .from(partidos)
      .where(eq(partidos.id, partidoId))
      .for('update')
      .limit(1);

    return fila ? mapearPartido(fila) : null;
  }
}

/**
 * Reduce una solicitud o un evento ya cargado a lo que hace falta para
 * comparar duplicados: el par sale/entra si es un cambio, el jugador si no.
 *
 * `reciente` y `nuevo` en el chequeo de dedup siempre comparten `tipo` —el
 * lock ya separa por `(partido, tipo, equipo)`—, así que basta con mirar
 * `tipo` para elegir el modo correcto en los dos lados.
 */
function tiemposCoincidenConPartido(
  tiempos: readonly TiempoJugado[] | undefined,
  partido: Partido,
): tiempos is readonly TiempoJugado[] {
  if (!tiempos || tiempos.length === 0) return false;
  if (partido.tiempoEstado !== 'en_curso' || !partido.tiempoIniciadoEn) return false;

  const actual = tiempos.find((t) => t.numero === partido.tiempoActual);

  return (
    actual !== undefined &&
    actual.finalizadoEn === null &&
    actual.iniciadoEn.getTime() === partido.tiempoIniciadoEn.getTime()
  );
}

function comparableDe(evento: {
  tipo: TipoEvento;
  jugadorId?: string | null;
  jugadorEntraId?: string | null;
}): EventoComparable {
  if (evento.tipo === 'cambio') {
    return { modo: 'cambio', sale: evento.jugadorId ?? null, entra: evento.jugadorEntraId ?? null };
  }

  return { modo: 'jugador', jugadorId: evento.jugadorId ?? null };
}
