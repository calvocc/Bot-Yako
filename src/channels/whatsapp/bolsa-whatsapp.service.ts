import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { aLasEnPunto } from '../../comunidad/avisos-texto';
import { TypedConfigService } from '../../config/config.service';
import { DbService, type EjecutorDb } from '../../db/db.service';
import {
  anuncios,
  paquetesAnuncios,
  personas,
  whatsappEnvios,
  whatsappPermisos,
} from '../../db/schema';
import { condicionEstaPersonaActiva } from '../../jugadores/visibilidad';
import { hoyLocal } from '../../partidos/fechas';

/** Meta da 24 horas para escribir gratis; con un margen para no llegar tarde. */
export const VENTANA_MS = 24 * 60 * 60_000 - 5 * 60_000;

export interface SaldoWhatsapp {
  /** Apagado, no sale ningún aviso por WhatsApp y el saldo no se muestra. */
  activo: boolean;
  ninos: number;
  porNino: number;
  total: number;
  usados: number;
  quedan: number;
  /** El día en que vuelve a empezar (hora de Colombia). */
  reinicia: string;
}

/** Los anuncios van aparte: los de plan se gastan primero y después los comprados. */
export interface SaldoAnuncios {
  activo: boolean;
  ninos: number;
  porNino: number;
  /** Los del plan este mes, y cuántos lleva. */
  total: number;
  usados: number;
  /** Lo que queda de los paquetes comprados: no vence. */
  comprados: number;
  quedan: number;
  reinicia: string;
}

/** Desde cuánto se le avisa al personal que se están acabando. */
const CASI = 0.8;

const SIN_ANUNCIOS = ne(whatsappEnvios.tipo, 'anuncio');

const primerDia = (hoy: string): string => `${hoy.slice(0, 7)}-01`;

export function mesSiguiente(hoy: string): string {
  const [anio, mes] = hoy.split('-').map(Number);

  return mes === 12 ? `${anio + 1}-01-01` : `${anio}-${String(mes + 1).padStart(2, '0')}-01`;
}

export function calcularSaldo(d: {
  activo: boolean;
  ninos: number;
  porNino: number;
  usados: number;
  hoy: string;
}): SaldoWhatsapp {
  const total = d.ninos * d.porNino;

  return {
    activo: d.activo,
    ninos: d.ninos,
    porNino: d.porNino,
    total,
    usados: d.usados,
    // Si salieron niños este mes, pudo gastar más de lo que ahora le toca.
    quedan: Math.max(0, total - d.usados),
    reinicia: mesSiguiente(d.hoy),
  };
}

export function nivelDe({ total, usados }: Pick<SaldoWhatsapp, 'total' | 'usados'>) {
  if (usados === 0) return null;
  if (usados >= total) return 'agotado' as const;

  return usados >= total * CASI ? ('casi' as const) : null;
}

/**
 * Los mensajes cobrados que cada academia puede mandar en el mes: sus niños
 * activos por `WHATSAPP_MENSAJES_POR_NINO`. Es una bolsa de toda la academia,
 * no un tope por niño. Solo gastan las plantillas.
 */
@Injectable()
export class BolsaWhatsappService {
  constructor(
    private readonly db: DbService,
    private readonly config: TypedConfigService,
  ) {}

  get activo(): boolean {
    return this.config.get('WHATSAPP_ENABLED') && this.config.get('WHATSAPP_AVISOS_ENABLED');
  }

  /** Lo gastado de verdad: con esto se decide si sale otro. */
  async saldo(
    academiaId: string,
    ahora: Date = new Date(),
    db: EjecutorDb = this.db.db,
  ): Promise<SaldoWhatsapp> {
    const hoy = hoyLocal(ahora);
    const ninos = await this.ninosDe(academiaId, hoy, db);
    const [{ usados }] = await db
      .select({ usados: count() })
      .from(whatsappEnvios)
      .where(
        and(
          eq(whatsappEnvios.academiaId, academiaId),
          SIN_ANUNCIOS,
          gte(whatsappEnvios.gastadoEn, aLasEnPunto(primerDia(hoy), 0)),
        ),
      );

    return calcularSaldo({
      activo: this.activo,
      ninos,
      porNino: this.config.get('WHATSAPP_MENSAJES_POR_NINO'),
      usados,
      hoy,
    });
  }

  /**
   * Para las pantallas: descuenta también los que están por salir, como los de
   * la noche. Los que no caben no se cuentan, porque no van a salir por aquí.
   */
  async saldoConEspera(academiaId: string, ahora: Date = new Date()): Promise<SaldoWhatsapp> {
    const [saldo, [{ enEspera }]] = await Promise.all([
      this.saldo(academiaId, ahora),
      this.db.db
        .select({ enEspera: count() })
        .from(whatsappEnvios)
        .innerJoin(whatsappPermisos, eq(whatsappPermisos.usuarioId, whatsappEnvios.usuarioId))
        .where(
          and(
            eq(whatsappEnvios.academiaId, academiaId),
            SIN_ANUNCIOS,
            eq(whatsappEnvios.estado, 'pendiente'),
            isNull(whatsappEnvios.gastadoEn),
            eq(whatsappPermisos.acepta, true),
            lt(whatsappEnvios.enviarDesde, aLasEnPunto(mesSiguiente(hoyLocal(ahora)), 0)),
            // Gastan los que saldrán con plantilla.
            or(
              eq(whatsappEnvios.forma, 'plantilla'),
              and(
                isNull(whatsappEnvios.forma),
                or(
                  isNull(whatsappPermisos.ultimoMensajeEn),
                  sql`${whatsappPermisos.ultimoMensajeEn} <= ${whatsappEnvios.enviarDesde} - make_interval(secs => ${VENTANA_MS / 1000})`,
                ),
              ),
            ),
          ),
        ),
    ]);
    const porSalir = Math.min(enEspera, saldo.quedan);

    return { ...saldo, usados: saldo.usados + porSalir, quedan: saldo.quedan - porSalir };
  }

  /**
   * Aparta un mensaje antes de mandarlo; `false` si ya no quedan. De a uno por
   * academia, para que dos envíos a la vez no se pasen del tope.
   */
  async reservar(envioId: string, academiaId: string, ahora: Date): Promise<boolean> {
    return this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`whatsapp:${academiaId}`}, 0))`,
      );
      const [envio] = await tx
        .select({ gastadoEn: whatsappEnvios.gastadoEn })
        .from(whatsappEnvios)
        .where(eq(whatsappEnvios.id, envioId));
      if (!envio) return false;
      // Lo apartó un intento que no alcanzó a terminar: no se cuenta dos veces.
      if (envio.gastadoEn) return true;
      if ((await this.saldo(academiaId, ahora, tx)).quedan === 0) return false;
      await tx
        .update(whatsappEnvios)
        .set({ gastadoEn: ahora })
        .where(eq(whatsappEnvios.id, envioId));

      return true;
    });
  }

  async devolver(envioId: string): Promise<void> {
    await this.db.db
      .update(whatsappEnvios)
      .set({ gastadoEn: null })
      .where(eq(whatsappEnvios.id, envioId));
  }

  // ------------------------------------------------------------ Anuncios

  get anunciosActivos(): boolean {
    return this.activo && this.config.get('WHATSAPP_ANUNCIOS_ENABLED');
  }

  async saldoAnuncios(
    academiaId: string,
    ahora: Date = new Date(),
    db: EjecutorDb = this.db.db,
  ): Promise<SaldoAnuncios> {
    const hoy = hoyLocal(ahora);
    const ninos = await this.ninosDe(academiaId, hoy, db);
    const [{ usados }] = await db
      .select({ usados: count() })
      .from(whatsappEnvios)
      .where(
        and(
          eq(whatsappEnvios.academiaId, academiaId),
          eq(whatsappEnvios.tipo, 'anuncio'),
          isNull(whatsappEnvios.paqueteId),
          gte(whatsappEnvios.gastadoEn, aLasEnPunto(primerDia(hoy), 0)),
        ),
      );
    const [{ comprados }] = await db
      .select({
        comprados: sql<number>`coalesce(sum(${paquetesAnuncios.mensajes} - ${paquetesAnuncios.gastados}), 0)::int`,
      })
      .from(paquetesAnuncios)
      .where(
        and(eq(paquetesAnuncios.academiaId, academiaId), eq(paquetesAnuncios.estado, 'activo')),
      );
    const porNino = this.config.get('WHATSAPP_ANUNCIOS_POR_NINO');
    const delPlan = calcularSaldo({ activo: this.anunciosActivos, ninos, porNino, usados, hoy });

    return { ...delPlan, comprados, quedan: delPlan.quedan + comprados };
  }

  /**
   * Aparta los mensajes de un anuncio de una vez: primero los del plan y después
   * los comprados, del más viejo al más nuevo. Devuelve de dónde sale cada uno
   * (`null` = del plan), o `null` si no alcanzan. Va dentro de la transacción que
   * guarda el anuncio, para que dos a la vez no se pasen.
   */
  async apartarAnuncios(
    academiaId: string,
    cuantos: number,
    ahora: Date,
    tx: EjecutorDb,
  ): Promise<(string | null)[] | null> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`anuncios:${academiaId}`}, 0))`,
    );
    const saldo = await this.saldoAnuncios(academiaId, ahora, tx);
    if (cuantos > saldo.quedan) return null;
    const delPlan = Math.min(cuantos, saldo.quedan - saldo.comprados);
    const origen: (string | null)[] = Array<null>(delPlan).fill(null);
    if (origen.length === cuantos) return origen;

    const paquetes = await tx
      .select()
      .from(paquetesAnuncios)
      .where(
        and(
          eq(paquetesAnuncios.academiaId, academiaId),
          eq(paquetesAnuncios.estado, 'activo'),
          gt(paquetesAnuncios.mensajes, paquetesAnuncios.gastados),
        ),
      )
      .orderBy(asc(paquetesAnuncios.activadoEn), asc(paquetesAnuncios.id))
      .for('update');
    for (const p of paquetes) {
      const n = Math.min(cuantos - origen.length, p.mensajes - p.gastados);
      if (n <= 0) break;
      await tx
        .update(paquetesAnuncios)
        .set({ gastados: sql`${paquetesAnuncios.gastados} + ${n}` })
        .where(eq(paquetesAnuncios.id, p.id));
      origen.push(...Array<string>(n).fill(p.id));
    }

    return origen.length === cuantos ? origen : null;
  }

  /** Los anuncios que no se entregaron: vuelven al plan o al paquete de donde salieron. */
  async devolverAnuncios(
    cuales: SQL,
    estado: 'sin_enviar' | 'enviado' = 'sin_enviar',
  ): Promise<number> {
    return this.db.db.transaction(async (tx) => {
      const devueltos = await tx
        .update(whatsappEnvios)
        .set({ estado, gastadoEn: null, enviarDesde: null })
        .where(and(cuales, eq(whatsappEnvios.tipo, 'anuncio'), isNotNull(whatsappEnvios.gastadoEn)))
        .returning({
          anuncioId: whatsappEnvios.referencia,
          paqueteId: whatsappEnvios.paqueteId,
        });
      // Siempre en el mismo orden: dos devoluciones a la vez no se esperan entre sí.
      for (const [id, n] of contar(devueltos.flatMap((d) => d.paqueteId ?? []))) {
        await tx
          .update(paquetesAnuncios)
          .set({ gastados: sql`${paquetesAnuncios.gastados} - ${n}` })
          .where(eq(paquetesAnuncios.id, id));
      }
      for (const [id, n] of contar(devueltos.map((d) => d.anuncioId))) {
        await tx
          .update(anuncios)
          .set({ gastados: sql`${anuncios.gastados} - ${n}` })
          .where(eq(anuncios.id, id));
      }

      return devueltos.length;
    });
  }

  /**
   * Un mensaje que ya se había devuelto por no confirmarse y al final llegó. Si
   * su paquete ya no tiene de dónde, cuenta en los del plan de este mes.
   */
  async contarTardio(mensajeId: string, ahora: Date = new Date()): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      const filas = await tx
        .select()
        .from(whatsappEnvios)
        .where(eq(whatsappEnvios.mensajeId, mensajeId))
        .orderBy(asc(whatsappEnvios.id))
        .for('update');
      const [fila] = filas;
      if (
        !fila ||
        filas.some((f) => f.gastadoEn || f.estado !== 'enviado' || f.forma !== 'plantilla')
      ) {
        return;
      }
      let { paqueteId } = fila;
      if (paqueteId) {
        const [cabe] = await tx
          .update(paquetesAnuncios)
          .set({ gastados: sql`${paquetesAnuncios.gastados} + 1` })
          .where(
            and(
              eq(paquetesAnuncios.id, paqueteId),
              gt(paquetesAnuncios.mensajes, paquetesAnuncios.gastados),
            ),
          )
          .returning({ id: paquetesAnuncios.id });
        paqueteId = cabe?.id ?? null;
      }
      if (fila.tipo === 'anuncio') {
        await tx
          .update(anuncios)
          .set({ gastados: sql`${anuncios.gastados} + 1` })
          .where(eq(anuncios.id, fila.referencia));
      }
      await tx
        .update(whatsappEnvios)
        .set({ gastadoEn: ahora, paqueteId })
        .where(eq(whatsappEnvios.id, fila.id));
    });
  }

  private async ninosDe(academiaId: string, hoy: string, db: EjecutorDb): Promise<number> {
    const [{ ninos }] = await db
      .select({ ninos: count() })
      .from(personas)
      .where(and(eq(personas.academiaId, academiaId), condicionEstaPersonaActiva(hoy)));

    return ninos;
  }

  /** Las academias a las que se les están acabando, o ya se les acabaron. */
  async porAcabarse(
    ahora: Date,
    academiaId?: string,
  ): Promise<{ academiaId: string; mes: string; nivel: 'casi' | 'agotado' }[]> {
    if (!this.activo) return [];
    const mes = hoyLocal(ahora).slice(0, 7);
    const conGasto = await this.db.db
      .selectDistinct({ academiaId: whatsappEnvios.academiaId })
      .from(whatsappEnvios)
      .where(
        and(
          isNotNull(whatsappEnvios.gastadoEn),
          SIN_ANUNCIOS,
          gte(whatsappEnvios.gastadoEn, aLasEnPunto(`${mes}-01`, 0)),
          academiaId ? eq(whatsappEnvios.academiaId, academiaId) : undefined,
        ),
      );
    const saldos = await Promise.all(
      conGasto.map(async (a) => ({ ...a, nivel: nivelDe(await this.saldo(a.academiaId, ahora)) })),
    );

    return saldos.flatMap(({ academiaId: id, nivel }) =>
      nivel ? [{ academiaId: id, mes, nivel }] : [],
    );
  }
}

function contar(ids: readonly string[]): [string, number][] {
  const veces = new Map<string, number>();
  for (const id of ids) veces.set(id, (veces.get(id) ?? 0) + 1);

  return [...veces].sort(([a], [b]) => a.localeCompare(b));
}
