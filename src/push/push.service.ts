import { createHash } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lt, lte, ne, or, type SQL, sql } from 'drizzle-orm';
import { cuandoEscribir, esDeNoche } from '../comunidad/avisos-texto';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  accesosJugador,
  avisosCanales,
  pushDispositivos,
  pushEnvios,
  sesiones,
} from '../db/schema';
import { type DestinoPush, EnviadorPush } from './enviador-push';

const DIAS_ENVIOS = 90;
const MAX_DISPOSITIVOS = 10;
const MAX_INTENTOS = 3;
const ESPERA_PRUEBA_MS = 5_000;
/** Quien toma un envío lo reserva este rato; si se cae, lo retoma la próxima corrida. */
const RESERVA_MS = 10 * 60_000;
/** Pasado día y medio ya no es noticia: queda en la campana. */
const CADUCA_MS = 36 * 60 * 60_000;
const DIA_MS = 24 * 60 * 60_000;
const EN_PARALELO = 10;
const POR_TANDA = 500;
/** Un rato de espera junta en un aviso lo de dos hermanos. */
const ESPERA_MS = 3_000;

export type QuienPush = { usuarioId: string } | { personaId: string };
export const TIPOS_PUSH = [
  'aviso',
  'aviso_staff',
  'cobro_nuevo',
  'cobro_recordatorio',
  'pago',
  'comunicado',
  'torneo',
  'familia',
] as const;
export type TipoPush = (typeof TIPOS_PUSH)[number];

type Fila = typeof pushEnvios.$inferSelect;
type Dispositivo = Pick<typeof pushDispositivos.$inferSelect, 'id' | keyof DestinoPush>;

/** Lo que se lee en la pantalla bloqueada: sin valores ni datos delicados de un niño. */
export interface MensajePush {
  titulo: string;
  texto: string;
  /** La pantalla de Yako que abre: `/familia/avisos`. */
  ruta: string;
  /** El que llega con la misma reemplaza al anterior. */
  etiqueta?: string;
}

export interface NovedadPush {
  quien: QuienPush;
  /** Única por persona y tipo. */
  referencia: string;
  /** Solo en los de un torneo y los de un equipo de familias. */
  texto?: string;
  urgente?: boolean;
}

export interface PedidoPush {
  referencia: string;
  texto: string | null;
  /** Ya había sonado: es una corrección. */
  yaSalio: boolean;
}

export interface PushArmado {
  /** Las novedades que van juntas. */
  referencias: string[];
  mensajes: MensajePush[];
  /** Lo que tiene que cambiar para que una corrección suene. Sin ella, los mensajes. */
  huella?: string;
}

/** Lee lo que dicen con los permisos de ese momento, y deja afuera lo que ya no aplica. */
export type ArmadorPush = (
  quien: QuienPush,
  pedidos: PedidoPush[],
  tipo: TipoPush,
) => Promise<PushArmado[]>;

export const claveDe = (quien: QuienPush): string =>
  'usuarioId' in quien ? `u:${quien.usuarioId}` : `p:${quien.personaId}`;

/**
 * Los avisos que suenan en el navegador o en la app instalada. Solo llegan a donde
 * la persona los prendió y sigue con la sesión abierta. No cuestan por mensaje.
 */
@Injectable()
export class PushService implements OnModuleDestroy {
  private readonly logger = new Logger(PushService.name);
  private readonly armadores = new Map<TipoPush, ArmadorPush>();
  private readonly enCurso = new Set<Promise<unknown>>();
  /** Hasta cuándo no puede pedir otro de prueba. */
  private readonly pruebas = new Map<string, number>();
  private espera?: NodeJS.Timeout;
  private cerrando = false;

  constructor(
    private readonly db: DbService,
    private readonly enviador: EnviadorPush,
  ) {}

  /** Lo que no alcanzó a salir queda en la base: lo toma la próxima corrida. */
  async onModuleDestroy(): Promise<void> {
    this.cerrando = true;
    clearTimeout(this.espera);
    await Promise.allSettled([...this.enCurso]);
  }

  get activo(): boolean {
    return this.enviador.clave !== null;
  }

  get clave(): string | null {
    return this.enviador.clave;
  }

  registrar(tipos: readonly TipoPush[], armador: ArmadorPush): void {
    for (const tipo of tipos) this.armadores.set(tipo, armador);
  }

  // -------------------------------------------------------- Dispositivos

  /** Prende los avisos en ese navegador. Si era de otra cuenta, pasa a ser de esta. */
  async agregar(
    quien: QuienPush,
    sesionId: string,
    d: DestinoPush & { nombre: string; instalada: boolean },
  ): Promise<void> {
    const valores = { ...dueno(quien, sesionId), ...d };
    const deSuSesion =
      'usuarioId' in quien
        ? eq(pushDispositivos.sesionId, sesionId)
        : eq(pushDispositivos.accesoId, sesionId);
    await this.db.db.transaction(async (tx) => {
      // Una sesión es un solo navegador: si cambió de dirección, la vieja ya no sirve.
      await tx
        .delete(pushDispositivos)
        .where(and(deSuSesion, ne(pushDispositivos.endpoint, d.endpoint)));
      await tx
        .insert(pushDispositivos)
        .values(valores)
        .onConflictDoUpdate({
          target: pushDispositivos.endpoint,
          set: { ...valores, creadoEn: new Date() },
        });
      // Prenderlos en un navegador prende Yako: es lo que acaba de pedir.
      if ('usuarioId' in quien) {
        await tx
          .insert(avisosCanales)
          .values({ usuarioId: quien.usuarioId })
          .onConflictDoUpdate({
            target: avisosCanales.usuarioId,
            set: { yako: true, actualizadoEn: new Date() },
          });
      }
      const sobran = tx
        .select({ id: pushDispositivos.id })
        .from(pushDispositivos)
        .where(deQuien(pushDispositivos, quien))
        .orderBy(desc(pushDispositivos.creadoEn))
        .offset(MAX_DISPOSITIVOS);
      await tx.delete(pushDispositivos).where(inArray(pushDispositivos.id, sobran));
    });
  }

  /**
   * Al abrir Yako: el navegador pudo cambiar de dirección o de sesión. Solo toca el
   * que ya era de esa persona; `false` si lo quitó o nunca lo prendió.
   */
  async alDia(
    quien: QuienPush,
    sesionId: string,
    { anterior, ...d }: DestinoPush & { nombre: string; instalada?: boolean; anterior?: string },
  ): Promise<boolean> {
    const suyos = and(
      deQuien(pushDispositivos, quien),
      inArray(pushDispositivos.endpoint, [d.endpoint, ...(anterior ? [anterior] : [])]),
    );

    return this.db.db.transaction(async (tx) => {
      const [fila] = await tx
        .select({ id: pushDispositivos.id })
        .from(pushDispositivos)
        .where(suyos)
        .orderBy(desc(pushDispositivos.creadoEn))
        .for('update');
      if (!fila) return false;
      await tx
        .delete(pushDispositivos)
        .where(and(eq(pushDispositivos.endpoint, d.endpoint), ne(pushDispositivos.id, fila.id)));
      await tx
        .update(pushDispositivos)
        .set({ ...dueno(quien, sesionId), ...d })
        .where(eq(pushDispositivos.id, fila.id));

      return true;
    });
  }

  async quitar(quien: QuienPush, id: string): Promise<boolean> {
    const quitados = await this.db.db
      .delete(pushDispositivos)
      .where(and(eq(pushDispositivos.id, id), deQuien(pushDispositivos, quien)))
      .returning({ id: pushDispositivos.id });

    return quitados.length > 0;
  }

  /** Donde le suena hoy. `este`: el de esa sesión. */
  async dispositivos(quien: QuienPush, sesionId: string) {
    const filas = await this.db.db
      .select({
        id: pushDispositivos.id,
        nombre: pushDispositivos.nombre,
        instalada: pushDispositivos.instalada,
        sesion: sql<string>`coalesce(${pushDispositivos.sesionId}, ${pushDispositivos.accesoId})`,
      })
      .from(pushDispositivos)
      .leftJoin(sesiones, eq(sesiones.id, pushDispositivos.sesionId))
      .leftJoin(accesosJugador, eq(accesosJugador.id, pushDispositivos.accesoId))
      .where(and(deQuien(pushDispositivos, quien), conSesion(new Date())))
      .orderBy(desc(pushDispositivos.creadoEn));

    return filas.map(({ sesion, ...f }) => ({ ...f, este: sesion === sesionId }));
  }

  /** «Enviarme uno de prueba»: sale ya, a todos los suyos. `null` si acaba de pedir otro. */
  async probar(quien: QuienPush, ruta: string): Promise<number | null> {
    const ahora = Date.now();
    for (const [clave, hasta] of this.pruebas) if (hasta <= ahora) this.pruebas.delete(clave);
    if (this.pruebas.has(claveDe(quien))) return null;
    this.pruebas.set(claveDe(quien), ahora + ESPERA_PRUEBA_MS);
    const suyos = (await this.destinos([quien])).get(claveDe(quien)) ?? [];
    const { llegaron } = await this.entregar(suyos, {
      titulo: 'Yako ya te puede avisar',
      texto: 'Así te van a llegar los avisos aquí.',
      ruta,
      etiqueta: 'prueba',
    });

    return llegaron;
  }

  // -------------------------------------------------------------- Envíos

  /** A quiénes de estos les suena en algún navegador. */
  async quienesReciben(quienes: readonly QuienPush[]): Promise<Set<string>> {
    return new Set((await this.destinos(quienes)).keys());
  }

  /**
   * Los guarda y los manda en un momento, o a las 8 a. m. si es de noche. Una
   * referencia que ya salió es una corrección, y solo suena si cambió lo que dice;
   * con `otraVez` suena siempre.
   */
  async encolar(
    tipo: TipoPush,
    novedades: readonly NovedadPush[],
    {
      ahora = new Date(),
      otraVez = false,
      tx = this.db.db,
    }: { ahora?: Date; otraVez?: boolean; tx?: EjecutorDb } = {},
  ): Promise<Set<string>> {
    if (!this.activo || novedades.length === 0) return new Set();
    const reciben = await this.quienesReciben(novedades.map((n) => n.quien));
    const unicas = new Map(
      novedades.flatMap((n) =>
        reciben.has(claveDe(n.quien)) ? [[`${claveDe(n.quien)}:${n.referencia}`, n] as const] : [],
      ),
    );
    if (unicas.size === 0) return new Set();
    const filas = [...unicas.values()].map(({ quien, referencia, texto, urgente = false }) => ({
      ...quien,
      tipo,
      referencia,
      texto: texto ?? null,
      urgente,
      creadoEn: ahora,
      enviarDesde: urgente ? ahora : cuandoEscribir(ahora),
    }));
    const set = {
      texto: sql`excluded.texto`,
      urgente: sql`excluded.urgente`,
      creadoEn: sql`excluded.creado_en`,
      enviarDesde: sql`excluded.enviar_desde`,
      intentos: 0,
      ...(otraVez ? { enviadoEn: null, textoHash: null } : {}),
    };
    for (const [columna, donde] of [
      ['usuarioId', sql`usuario_id is not null`],
      ['personaId', sql`persona_id is not null`],
    ] as const) {
      const suyas = filas.filter((f) => columna in f);
      for (const grupo of enGrupos(suyas, POR_TANDA)) {
        await tx
          .insert(pushEnvios)
          .values(grupo)
          .onConflictDoUpdate({
            target: [pushEnvios[columna], pushEnvios.tipo, pushEnvios.referencia],
            targetWhere: donde,
            set,
          });
      }
    }
    this.programar();

    return reciben;
  }

  /** Cada llamada vuelve a empezar la espera, para que lo de una familia salga junto. */
  programar(): void {
    if (this.cerrando) return;
    clearTimeout(this.espera);
    this.espera = setTimeout(() => {
      const vigilado = this.enviarPendientes()
        .catch((error: unknown) =>
          this.logger.error(`Fallaron los avisos en el navegador: ${mensajeDe(error)}`),
        )
        .finally(() => this.enCurso.delete(vigilado));
      this.enCurso.add(vigilado);
    }, ESPERA_MS);
    this.espera.unref();
  }

  /** Manda lo que ya toca, por tandas. De noche, solo lo urgente. */
  async enviarPendientes(ahora: Date = new Date()): Promise<number> {
    let enviados = 0;
    while (this.activo && !this.cerrando) {
      const tomados = await this.tomarTanda(ahora);
      if (tomados.length === 0) break;
      const porPersona = new Map<string, Fila[]>();
      for (const f of tomados) {
        const clave = claveDe(quienDe(f));
        porPersona.set(clave, [...(porPersona.get(clave) ?? []), f]);
      }
      const destinos = await this.destinos(tomados.map(quienDe));
      for (const grupo of enGrupos([...porPersona], EN_PARALELO)) {
        const salieron = await Promise.all(
          grupo.map(([clave, filas]) => this.enviarA(filas, destinos.get(clave) ?? [], ahora)),
        );
        enviados += salieron.reduce((a, b) => a + b, 0);
      }
    }

    return enviados;
  }

  /** Reservarlos en el mismo UPDATE evita que dos corridas manden lo mismo. */
  private async tomarTanda(ahora: Date): Promise<Fila[]> {
    const lesToca = and(
      lte(pushEnvios.enviarDesde, ahora),
      esDeNoche(ahora) ? eq(pushEnvios.urgente, true) : undefined,
    );
    const primeros = this.db.db
      .select({ id: pushEnvios.id })
      .from(pushEnvios)
      .where(lesToca)
      .orderBy(pushEnvios.enviarDesde, pushEnvios.creadoEn)
      .limit(POR_TANDA)
      .for('update', { skipLocked: true });

    return this.db.db
      .update(pushEnvios)
      .set({
        enviarDesde: new Date(ahora.getTime() + RESERVA_MS),
        intentos: sql`${pushEnvios.intentos} + 1`,
      })
      .where(inArray(pushEnvios.id, primeros))
      .returning();
  }

  /** Lo de una persona, en el orden en que pasó. */
  private async enviarA(
    filas: readonly Fila[],
    destinos: readonly Dispositivo[],
    ahora: Date,
  ): Promise<number> {
    const quien = quienDe(filas[0]);
    let enviados = 0;
    const vigentes = filas.filter(
      (f) => destinos.length > 0 && ahora.getTime() - f.creadoEn.getTime() <= CADUCA_MS,
    );
    try {
      await this.cerrar(filas.filter((f) => !vigentes.includes(f)));
      for (const tipo of new Set(vigentes.map((f) => f.tipo as TipoPush))) {
        const suyas = vigentes.filter((f) => f.tipo === tipo);
        const armados = await this.armar(quien, tipo, suyas);
        await this.cerrar(suyas.filter((f) => !armados.some((a) => a.filas.includes(f))));
        for (const { filas: juntas, mensajes, huella } of armados) {
          const textoHash = createHash('sha256').update(huella).digest('hex');
          // La corrección no cambió nada de lo que ya había leído.
          if (juntas.every((f) => f.enviadoEn && f.textoHash === textoHash)) {
            await this.cerrar(juntas);
            continue;
          }
          const urgente = juntas.some((f) => f.urgente);
          const cuentas = await Promise.all(
            mensajes.map((m) => this.entregar(destinos, m, urgente)),
          );
          const llegaron = cuentas.some((c) => c.llegaron > 0);
          const insistir = !llegaron && cuentas.some((c) => c.reintentar > 0);
          if (insistir && juntas.some((f) => f.intentos < MAX_INTENTOS)) continue;
          await this.cerrar(juntas, llegaron ? { enviadoEn: ahora, textoHash } : {});
          if (llegaron) enviados += 1;
        }
      }
    } catch (error) {
      this.logger.warn(`No salieron los avisos de ${claveDe(quien)}: ${mensajeDe(error)}`);
      await this.cerrar(filas.filter((f) => f.intentos >= MAX_INTENTOS)).catch(() => undefined);
    }

    return enviados;
  }

  private async armar(quien: QuienPush, tipo: TipoPush, filas: readonly Fila[]) {
    const porReferencia = new Map(filas.map((f) => [f.referencia, f]));
    const pedidos = filas.map((f) => ({
      referencia: f.referencia,
      texto: f.texto,
      yaSalio: f.enviadoEn !== null,
    }));
    const armados = (await this.armadores.get(tipo)?.(quien, pedidos, tipo)) ?? [];

    return armados.flatMap(({ referencias, mensajes, huella }) =>
      mensajes.length > 0
        ? [
            {
              filas: referencias.flatMap((r) => porReferencia.get(r) ?? []),
              mensajes,
              huella: huella ?? JSON.stringify(mensajes),
            },
          ]
        : [],
    );
  }

  private async entregar(
    destinos: readonly Dispositivo[],
    { titulo, texto, ruta, etiqueta }: MensajePush,
    urgente = false,
  ): Promise<{ llegaron: number; reintentar: number }> {
    const contenido = JSON.stringify({
      titulo: recortado(titulo, 80),
      texto: recortado(texto, 180),
      ruta,
      ...(etiqueta ? { etiqueta } : {}),
    });
    const resultados = await Promise.all(
      destinos.map(async (d) => ({
        id: d.id,
        resultado: await this.enviador.enviar(d, contenido, urgente),
      })),
    );
    const caducados = resultados.filter((r) => r.resultado === 'caducado').map((r) => r.id);
    if (caducados.length > 0) {
      await this.db.db.delete(pushDispositivos).where(inArray(pushDispositivos.id, caducados));
    }
    const rechazados = resultados.filter((r) => r.resultado === 'rechazado').length;
    if (rechazados > 0) this.logger.warn(`${rechazados} navegador(es) rechazaron un aviso`);

    return {
      llegaron: resultados.filter((r) => r.resultado === 'enviado').length,
      reintentar: resultados.filter((r) => r.resultado === 'reintentar').length,
    };
  }

  /** Los navegadores prendidos de cada quien, si no apagó Yako y su sesión sigue viva. */
  private async destinos(quienes: readonly QuienPush[]): Promise<Map<string, Dispositivo[]>> {
    const mapa = new Map<string, Dispositivo[]>();
    if (!this.activo || quienes.length === 0) return mapa;
    const usuarioIds = [...new Set(quienes.flatMap((q) => ('usuarioId' in q ? q.usuarioId : [])))];
    const personaIds = [...new Set(quienes.flatMap((q) => ('personaId' in q ? q.personaId : [])))];
    const filas = await this.db.db
      .select({
        id: pushDispositivos.id,
        endpoint: pushDispositivos.endpoint,
        p256dh: pushDispositivos.p256dh,
        auth: pushDispositivos.auth,
        usuarioId: pushDispositivos.usuarioId,
        personaId: pushDispositivos.personaId,
      })
      .from(pushDispositivos)
      .leftJoin(sesiones, eq(sesiones.id, pushDispositivos.sesionId))
      .leftJoin(accesosJugador, eq(accesosJugador.id, pushDispositivos.accesoId))
      .leftJoin(avisosCanales, eq(avisosCanales.usuarioId, pushDispositivos.usuarioId))
      .where(
        and(
          or(
            inArray(pushDispositivos.usuarioId, usuarioIds),
            inArray(pushDispositivos.personaId, personaIds),
          ),
          sql`coalesce(${avisosCanales.yako}, true)`,
          conSesion(new Date()),
        ),
      );
    for (const { usuarioId, personaId, ...d } of filas) {
      const clave = claveDe(quienDe({ usuarioId, personaId }));
      mapa.set(clave, [...(mapa.get(clave) ?? []), d]);
    }

    return mapa;
  }

  /** Tarea diaria: los envíos viejos y los navegadores de sesiones que se cerraron hace meses. */
  async borrarVencidos(ahora: Date = new Date()): Promise<number> {
    const limite = new Date(ahora.getTime() - DIAS_ENVIOS * DIA_MS);
    const envios = await this.db.db
      .delete(pushEnvios)
      .where(lt(pushEnvios.creadoEn, limite))
      .returning({ id: pushEnvios.id });
    const cerradas = this.db.db
      .select({ id: sesiones.id })
      .from(sesiones)
      .where(or(lt(sesiones.revocadaEn, limite), lt(sesiones.venceEn, limite)));
    const cerrados = this.db.db
      .select({ id: accesosJugador.id })
      .from(accesosJugador)
      .where(or(lt(accesosJugador.revocadoEn, limite), lt(accesosJugador.sesionVenceEn, limite)));
    const dispositivos = await this.db.db
      .delete(pushDispositivos)
      .where(
        or(
          inArray(pushDispositivos.sesionId, cerradas),
          inArray(pushDispositivos.accesoId, cerrados),
        ),
      )
      .returning({ id: pushDispositivos.id });

    return envios.length + dispositivos.length;
  }

  private async cerrar(filas: readonly Fila[], cambios: Partial<Fila> = {}): Promise<void> {
    if (filas.length === 0) return;
    await this.db.db
      .update(pushEnvios)
      .set({ enviarDesde: null, ...cambios })
      .where(
        inArray(
          pushEnvios.id,
          filas.map((f) => f.id),
        ),
      );
  }
}

const dueno = (quien: QuienPush, sesionId: string) =>
  'usuarioId' in quien
    ? { usuarioId: quien.usuarioId, sesionId, personaId: null, accesoId: null }
    : { personaId: quien.personaId, accesoId: sesionId, usuarioId: null, sesionId: null };

const deQuien = (tabla: typeof pushDispositivos, quien: QuienPush): SQL =>
  'usuarioId' in quien
    ? eq(tabla.usuarioId, quien.usuarioId)
    : eq(tabla.personaId, quien.personaId);

/** Quien salió de Yako, o lleva meses sin entrar, no sigue recibiendo. */
const conSesion = (ahora: Date): SQL | undefined =>
  or(
    and(isNull(sesiones.revocadaEn), gt(sesiones.venceEn, ahora)),
    and(isNull(accesosJugador.revocadoEn), gt(accesosJugador.sesionVenceEn, ahora)),
  );

function quienDe({ usuarioId, personaId }: Pick<Fila, 'usuarioId' | 'personaId'>): QuienPush {
  return usuarioId ? { usuarioId } : { personaId: personaId ?? '' };
}

const recortado = (texto: string, tope: number): string =>
  texto.length > tope ? `${texto.slice(0, tope - 1).trimEnd()}…` : texto;

function enGrupos<T>(lista: readonly T[], de: number): T[][] {
  return Array.from({ length: Math.ceil(lista.length / de) }, (_, i) =>
    lista.slice(i * de, (i + 1) * de),
  );
}

const mensajeDe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
