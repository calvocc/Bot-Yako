import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { cuandoEscribir, esDeNoche } from '../../comunidad/avisos-texto';
import { DbService } from '../../db/db.service';
import {
  comunidadBloqueosGraves,
  identidadesUsuario,
  whatsappEnvios,
  whatsappPermisos,
} from '../../db/schema';
import { CanalesService, quiereAviso } from '../../push/canales.service';
import { ChannelRegistry } from '../channel.registry';
import type { RespuestaBot } from '../channel.types';
import { type AnuncioParaEnviar, ID_SIN_ANUNCIOS, plantillaDeAnuncio } from './anuncio-plantilla';
import { BolsaWhatsappService, VENTANA_MS } from './bolsa-whatsapp.service';
import { esBaja, esBajaAnuncios } from './consultas-texto';
import { type ClavePlantilla, PLANTILLAS, type TipoEnvioWhatsapp } from './plantillas';
import {
  type EnvioPlantilla,
  ErrorWhatsapp,
  noAlcanzoASalir,
  WhatsappAdapter,
} from './whatsapp.adapter';
import type { EstadoWhatsApp, MensajeWhatsAppEntrante } from './whatsapp.mapper';

/** El texto que se le muestra al pedir permiso (`textos.pedirAvisos`). Súbelo si cambia. */
export const VERSION_PERMISO = 1;
/** El de `textos.pedirAnuncios`. */
export const VERSION_ANUNCIOS = 1;
export const ID_VER_MAS = 'wa:mas:';

const DIAS_ENVIOS = 90;
/** Si el teléfono no aparece en este tiempo, el mensaje vuelve al saldo. */
const DIAS_SIN_CONFIRMAR = 3;
const MAX_INTENTOS = 3;
/** Quien toma un envío lo reserva este rato; si se cae, lo retoma la próxima corrida. */
const RESERVA_MS = 10 * 60_000;
const CADUCA_MS = 36 * 60 * 60_000;
const DIA_MS = 24 * 60 * 60_000;
const EN_PARALELO = 10;
/** Las familias que se toman a la vez: salen mucho antes de que venza su reserva. */
const PERSONAS_POR_TANDA = 50;
/** Un rato de espera junta en un mensaje lo de dos hermanos. */
const ESPERA_MS = 3_000;
/** Meta dice que las 24 horas ya habían pasado. */
const LIMITE_PUBLICIDAD = 131049;
const VENTANA_CERRADA = 131047;

type Fila = typeof whatsappEnvios.$inferSelect;
export type AjusteWhatsapp = 'partido' | 'cobros' | 'comunicados' | 'anuncios';

const AJUSTE: Record<TipoEnvioWhatsapp, AjusteWhatsapp> = {
  partido: 'partido',
  cobro_nuevo: 'cobros',
  cobro_recordatorio: 'cobros',
  pago: 'cobros',
  comunicado: 'comunicados',
  anuncio: 'anuncios',
};

export interface NovedadWhatsapp {
  usuarioId: string;
  academiaId: string;
  tipo: TipoEnvioWhatsapp;
  /** Única por persona y tipo: repetirla no manda dos veces. */
  referencia: string;
}

export interface AvisoArmado {
  /** Las novedades que van juntas en este mensaje. */
  referencias: string[];
  /** Lo que se manda si escribió en las últimas 24 horas, y al tocar el botón. */
  normal: RespuestaBot;
  plantilla: ClavePlantilla | 'anuncio';
  /** El final de la dirección del botón, si cambia en cada mensaje. */
  enlace?: string;
  /** Los datos de la plantilla, ya limpios. */
  parametros: string[];
  /** Publicidad: siempre con plantilla y gasta de su propio saldo, ya apartado. */
  anuncio?: AnuncioParaEnviar;
  /** Lo que se manda si por WhatsApp no se puede; `null` = nada. */
  telegram: string | (() => Promise<unknown>) | null;
  /** En los cobros, de qué niño, si es uno solo. */
  personaId?: string;
}

/**
 * Lee lo que dicen esas novedades con los datos y permisos de ese momento, y
 * deja afuera las que ya no hacen falta: pagó, quitaron al niño, lo corrigen.
 */
export type Armador = (
  usuarioId: string,
  referencias: string[],
  tipo: TipoEnvioWhatsapp,
) => Promise<AvisoArmado[]>;

interface Destino {
  chatId: string;
  acepta: boolean | null;
  partido: boolean;
  cobros: boolean;
  comunicados: boolean;
  anuncios: boolean;
  ultimoMensajeEn: Date | null;
}

export type VerMas = { consulta: 'pagos'; personaId?: string } | { respuesta: RespuestaBot } | null;

/**
 * Los avisos a las familias por WhatsApp. Solo a quien dijo que sí. Si escribió
 * en las últimas 24 horas sale un mensaje normal, gratis; si no, una plantilla,
 * que gasta uno de la bolsa de la academia. Sin saldo, vuelve a Telegram.
 */
@Injectable()
export class AvisosWhatsappService implements OnModuleDestroy {
  private readonly logger = new Logger(AvisosWhatsappService.name);
  private readonly armadores = new Map<TipoEnvioWhatsapp, Armador>();
  private readonly enCurso = new Set<Promise<unknown>>();
  private espera?: NodeJS.Timeout;
  private readonly esperaEstado = 2_000;
  private cerrando = false;

  constructor(
    private readonly db: DbService,
    private readonly moduleRef: ModuleRef,
    private readonly adaptador: WhatsappAdapter,
    private readonly bolsa: BolsaWhatsappService,
    private readonly canales: CanalesService,
  ) {}

  /** Lo que no alcanzó a salir queda en la base: lo toma la próxima corrida. */
  async onModuleDestroy(): Promise<void> {
    this.cerrando = true;
    clearTimeout(this.espera);
    await Promise.allSettled([...this.enCurso]);
  }

  get activo(): boolean {
    return this.bolsa.activo;
  }

  registrar(tipos: readonly TipoEnvioWhatsapp[], armador: Armador): void {
    for (const tipo of tipos) this.armadores.set(tipo, armador);
  }

  // ------------------------------------------------------------- Permiso

  /**
   * Cada mensaje suyo abre 24 horas, y «no más avisos» los apaga ahí mismo.
   * `false` si todavía no tiene cuenta. Nunca falla: contestarle va primero.
   */
  async anotarMensaje(m: MensajeWhatsAppEntrante): Promise<boolean> {
    try {
      const cuando = sql`${m.recibidoEn.toISOString()}::timestamptz`;
      const filas = await this.db.db.execute(sql`
        insert into whatsapp_permisos (usuario_id, ultimo_mensaje_en)
        select usuario_id, ${cuando} from identidades_usuario
        where canal = 'whatsapp' and canal_user_id = ${m.canalUserId}
        on conflict (usuario_id) do update
          set ultimo_mensaje_en = greatest(whatsapp_permisos.ultimo_mensaje_en, excluded.ultimo_mensaje_en)
        returning usuario_id`);
      const usuarioId = filas[0]?.usuario_id as string | undefined;
      const texto = m.seleccionId ? '' : (m.texto ?? '');
      if (usuarioId && esBaja(texto)) {
        await this.responder(usuarioId, false, m.recibidoEn);
        await this.responderAnuncios(usuarioId, false, m.recibidoEn);
      } else if (usuarioId && (m.seleccionId === ID_SIN_ANUNCIOS || esBajaAnuncios(texto))) {
        await this.responderAnuncios(usuarioId, false, m.recibidoEn);
      }

      return usuarioId !== undefined;
    } catch (error) {
      this.logger.error(`No se anotó un mensaje de WhatsApp: ${mensajeDe(error)}`);

      return true;
    }
  }

  async acepta(usuarioId: string): Promise<boolean | null> {
    const [fila] = await this.db.db
      .select({ acepta: whatsappPermisos.acepta })
      .from(whatsappPermisos)
      .where(eq(whatsappPermisos.usuarioId, usuarioId));

    return fila?.acepta ?? null;
  }

  /** Una respuesta vieja que Meta reenvía no pisa una más nueva. */
  async responder(usuarioId: string, acepta: boolean, cuando: Date = new Date()): Promise<void> {
    const valores = { acepta, respondidoEn: cuando, versionTexto: VERSION_PERMISO };
    await this.db.db
      .insert(whatsappPermisos)
      .values({ usuarioId, ...valores })
      .onConflictDoUpdate({
        target: whatsappPermisos.usuarioId,
        set: valores,
        setWhere: or(
          isNull(whatsappPermisos.respondidoEn),
          lte(whatsappPermisos.respondidoEn, cuando),
        ),
      });
  }

  get anunciosActivos(): boolean {
    return this.bolsa.anunciosActivos;
  }

  /** `null` si nunca ha dicho si quiere anuncios. */
  async quiereAnuncios(usuarioId: string): Promise<boolean | null> {
    const [fila] = await this.db.db
      .select({ anuncios: whatsappPermisos.anuncios })
      .from(whatsappPermisos)
      .where(eq(whatsappPermisos.usuarioId, usuarioId));

    return fila?.anuncios ?? null;
  }

  async responderAnuncios(
    usuarioId: string,
    acepta: boolean,
    cuando: Date = new Date(),
  ): Promise<void> {
    const valores = {
      anuncios: acepta,
      anunciosRespondidoEn: cuando,
      anunciosVersion: VERSION_ANUNCIOS,
    };
    await this.db.db
      .insert(whatsappPermisos)
      .values({ usuarioId, ...valores })
      .onConflictDoUpdate({
        target: whatsappPermisos.usuarioId,
        set: valores,
        setWhere: or(
          isNull(whatsappPermisos.anunciosRespondidoEn),
          lte(whatsappPermisos.anunciosRespondidoEn, cuando),
        ),
      });
  }

  async ajustes(usuarioId: string) {
    const destino = (await this.destinos([usuarioId])).get(usuarioId);

    return {
      /** Apagado en Yako: el panel no lo muestra. */
      disponible: this.activo,
      conectado: destino !== undefined,
      activo: destino?.acepta === true,
      partido: destino?.partido ?? true,
      cobros: destino?.cobros ?? true,
      comunicados: destino?.comunicados ?? true,
      anuncios: destino?.anuncios ?? false,
      /** Apagados en Yako, el panel no muestra ese interruptor. */
      hayAnuncios: this.anunciosActivos,
    };
  }

  async guardarAjustes(
    usuarioId: string,
    {
      activo,
      anuncios,
      ...cuales
    }: { activo?: boolean; anuncios?: boolean } & Record<
      Exclude<AjusteWhatsapp, 'anuncios'>,
      boolean
    >,
  ): Promise<void> {
    // A quien no ha contestado no se le anota un «no»: el chat le pregunta al conectar.
    if (activo !== undefined) await this.activar(usuarioId, activo);
    if (anuncios !== undefined && ((await this.quiereAnuncios(usuarioId)) ?? false) !== anuncios) {
      await this.responderAnuncios(usuarioId, anuncios);
    }
    await this.db.db
      .insert(whatsappPermisos)
      .values({ usuarioId, ...cuales })
      .onConflictDoUpdate({ target: whatsappPermisos.usuarioId, set: cuales });
  }

  /** Lo prende o lo apaga entero, sin tocar cuáles escogió. */
  async activar(usuarioId: string, activo: boolean): Promise<void> {
    if (((await this.acepta(usuarioId)) ?? false) !== activo) {
      await this.responder(usuarioId, activo);
    }
  }

  /** A quiénes de estos les llega ese aviso por WhatsApp. Por Telegram, solo si escogió los dos. */
  async quienesReciben(
    usuarioIds: readonly string[],
    tipo: TipoEnvioWhatsapp,
  ): Promise<Set<string>> {
    if (!this.activo) return new Set();
    const destinos = await this.destinos(usuarioIds);

    return new Set([...destinos].flatMap(([id, d]) => (quiere(d, tipo) ? [id] : [])));
  }

  /** Cuántos de estos lo recibirían por WhatsApp, y cuántos gastarían de la bolsa. */
  async prever(
    usuarioIds: readonly string[],
    tipo: TipoEnvioWhatsapp,
    ahora: Date = new Date(),
  ): Promise<{ personas: number; cobrados: number }> {
    if (!this.activo) return { personas: 0, cobrados: 0 };
    const quienes = [...(await this.destinos(usuarioIds)).values()].filter((d) => quiere(d, tipo));

    return {
      personas: quienes.length,
      cobrados: quienes.filter((d) => !ventanaAbierta(d, cuandoEscribir(ahora))).length,
    };
  }

  // -------------------------------------------------------------- Envíos

  /** Los guarda y los manda en un momento, o a las 8 a. m. si es de noche. */
  async encolar(novedades: readonly NovedadWhatsapp[], ahora: Date = new Date()): Promise<void> {
    if (novedades.length === 0) return;
    const enviarDesde = cuandoEscribir(ahora);
    for (const grupo of enGrupos(novedades, 500)) {
      await this.db.db
        .insert(whatsappEnvios)
        .values(grupo.map((n) => ({ ...n, creadoEn: ahora, enviarDesde })))
        .onConflictDoUpdate({
          target: [whatsappEnvios.usuarioId, whatsappEnvios.tipo, whatsappEnvios.referencia],
          set: { estado: 'pendiente', creadoEn: ahora, enviarDesde, intentos: 0 },
          // No había nada que decir y ahora sí: el partido que estaban corrigiendo.
          setWhere: and(eq(whatsappEnvios.estado, 'sin_enviar'), isNull(whatsappEnvios.forma)),
        });
    }
    this.programar();
  }

  /** Si ya lo tiene en su chat. */
  async yaSalio(usuarioId: string, tipo: TipoEnvioWhatsapp, referencia: string): Promise<boolean> {
    const [fila] = await this.db.db
      .select({ id: whatsappEnvios.id })
      .from(whatsappEnvios)
      .where(
        and(
          eq(whatsappEnvios.usuarioId, usuarioId),
          eq(whatsappEnvios.tipo, tipo),
          eq(whatsappEnvios.referencia, referencia),
          inArray(whatsappEnvios.estado, ['enviado', 'entregado', 'leido']),
        ),
      );

    return fila !== undefined;
  }

  /** Cada llamada vuelve a empezar la espera, para que lo de una familia salga junto. */
  programar(): void {
    clearTimeout(this.espera);
    this.espera = setTimeout(() => {
      const vigilado = this.enviarPendientes()
        .catch((error: unknown) =>
          this.logger.error(`Fallaron los avisos por WhatsApp: ${mensajeDe(error)}`),
        )
        .finally(() => this.enCurso.delete(vigilado));
      this.enCurso.add(vigilado);
    }, ESPERA_MS);
    this.espera.unref();
  }

  /** Manda lo que ya toca, por tandas. De noche no sale nada. */
  async enviarPendientes(ahora: Date = new Date()): Promise<number> {
    const inicio = Date.now();
    let enviados = 0;
    while (this.activo && !this.cerrando) {
      // La hora de cada tanda: una corrida larga no se queda con la de cuando empezó.
      const momento = new Date(ahora.getTime() + Date.now() - inicio);
      if (esDeNoche(momento)) break;
      const tomados = await this.tomarTanda(ahora, momento);
      if (tomados.length === 0) break;
      enviados += await this.enviarTanda(tomados, momento);
    }

    return enviados;
  }

  /**
   * Todo lo que le toca a unas cuantas familias, las que más llevan esperando.
   * Reservarlo en el mismo UPDATE evita que dos corridas manden lo mismo.
   */
  private async tomarTanda(hasta: Date, momento: Date): Promise<Fila[]> {
    const lesToca = lte(whatsappEnvios.enviarDesde, hasta);

    return this.db.db
      .update(whatsappEnvios)
      .set({
        enviarDesde: new Date(momento.getTime() + RESERVA_MS),
        intentos: sql`${whatsappEnvios.intentos} + 1`,
      })
      .where(
        and(
          lesToca,
          inArray(
            whatsappEnvios.usuarioId,
            this.db.db
              .select({ id: whatsappEnvios.usuarioId })
              .from(whatsappEnvios)
              .where(lesToca)
              .groupBy(whatsappEnvios.usuarioId)
              .orderBy(sql`min(${whatsappEnvios.enviarDesde})`, whatsappEnvios.usuarioId)
              .limit(PERSONAS_POR_TANDA),
          ),
        ),
      )
      .returning();
  }

  private async enviarTanda(tomados: readonly Fila[], ahora: Date): Promise<number> {
    const porPersona = new Map<string, Fila[]>();
    for (const fila of tomados) {
      porPersona.set(fila.usuarioId, [...(porPersona.get(fila.usuarioId) ?? []), fila]);
    }
    const destinos = await this.destinos([...porPersona.keys()]);
    let enviados = 0;
    for (const grupo of enGrupos([...porPersona], EN_PARALELO)) {
      const salieron = await Promise.all(
        grupo.map(([id, filas]) => this.enviarA(id, filas, destinos.get(id), ahora)),
      );
      enviados += salieron.reduce((a, b) => a + b, 0);
    }

    return enviados;
  }

  /** Lo de una persona, en el orden en que pasó. */
  private async enviarA(
    usuarioId: string,
    filas: readonly Fila[],
    destino: Destino | undefined,
    ahora: Date,
  ): Promise<number> {
    const vigentes = filas.filter((f) => ahora.getTime() - f.creadoEn.getTime() <= CADUCA_MS);
    const listos: { aviso: AvisoArmado; filas: Fila[] }[] = [];
    try {
      await this.cerrar(
        filas.filter((f) => !vigentes.includes(f)),
        { estado: 'sin_enviar' },
      );
      for (const tipo of new Set(vigentes.map((f) => f.tipo))) {
        listos.push(...(await this.armar(usuarioId, tipo, vigentes)));
      }
      const conAviso = new Set(listos.flatMap((l) => l.filas));
      await this.cerrar(
        vigentes.filter((f) => !conAviso.has(f)),
        { estado: 'sin_enviar' },
      );
    } catch (error) {
      this.logger.warn(`No se armaron los avisos de ${usuarioId}: ${mensajeDe(error)}`);
      await this.cerrar(
        filas.filter((f) => f.intentos >= MAX_INTENTOS),
        { estado: 'fallido' },
        true,
      ).catch(() => undefined);

      return 0;
    }

    let enviados = 0;
    const cuando = (l: { filas: Fila[] }) => l.filas[0].creadoEn.getTime();
    for (const { aviso, filas: suyas } of listos.sort((a, b) => cuando(a) - cuando(b))) {
      if (await this.enviarUno(usuarioId, aviso, suyas, destino, ahora)) enviados += 1;
    }

    return enviados;
  }

  /** Los que todavía dicen algo: el cobro que ya pagó, por ejemplo, no está. */
  async vigentes(
    usuarioId: string,
    tipo: TipoEnvioWhatsapp,
    referencias: string[],
  ): Promise<AvisoArmado[]> {
    return (await this.armadores.get(tipo)?.(usuarioId, referencias, tipo)) ?? [];
  }

  private async armar(usuarioId: string, tipo: TipoEnvioWhatsapp, filas: readonly Fila[]) {
    const porReferencia = new Map(
      filas.filter((f) => f.tipo === tipo).map((f) => [f.referencia, f]),
    );
    const armados = await this.vigentes(usuarioId, tipo, [...porReferencia.keys()]);

    return armados.map((aviso) => ({
      aviso,
      filas: aviso.referencias.flatMap((r) => porReferencia.get(r) ?? []),
    }));
  }

  private async enviarUno(
    usuarioId: string,
    aviso: AvisoArmado,
    filas: Fila[],
    destino: Destino | undefined,
    ahora: Date,
  ): Promise<boolean> {
    // La primera responde por el mensaje: es la que gasta y la del botón.
    const [lider] = filas;
    const { tipo } = lider;
    const salio = (forma: 'normal' | 'plantilla', mensajeId: string) =>
      this.cerrar(filas, { estado: 'enviado', forma, enviadoEn: ahora, mensajeId });
    /** Ya se le entregó a Meta: mientras no conteste que no, pudo haber llegado. */
    let entregado = false;

    try {
      if (!destino || !quiere(destino, tipo) || filas.some((f) => f.forma === 'telegram')) {
        return await this.porTelegram(usuarioId, aviso, filas);
      }
      const { chatId } = destino;
      const soloPlantilla =
        aviso.anuncio !== undefined || filas.some((f) => f.forma === 'plantilla');

      if (!soloPlantilla && ventanaAbierta(destino, ahora)) {
        entregado = true;
        const mensajeId = await this.adaptador
          .enviar({ canal: 'whatsapp', chatId }, aviso.normal)
          .then((r) => r.mensajeId)
          .catch((error: unknown) => {
            if (error instanceof ErrorWhatsapp && error.codigo === VENTANA_CERRADA) return null;
            throw error;
          });
        if (mensajeId !== null) {
          await salio('normal', mensajeId);
          return true;
        }
        entregado = false;
      }
      if (!aviso.anuncio && !(await this.bolsa.reservar(lider.id, lider.academiaId, ahora))) {
        return await this.porTelegram(usuarioId, aviso, filas);
      }
      entregado = true;
      const mensajeId = await this.adaptador.enviarPlantilla(chatId, envioDe(aviso, lider.id));
      await salio('plantilla', mensajeId);

      return true;
    } catch (error) {
      this.logger.warn(`No salió un aviso de ${tipo} por WhatsApp: ${mensajeDe(error)}`);
      const rechazado = error instanceof ErrorWhatsapp;
      try {
        // No se repite por ningún lado: llegaría dos veces, y Meta cobraría las dos.
        if (entregado && !rechazado && !noAlcanzoASalir(error)) {
          // Tampoco se cobra: no hay cómo saber si le llegó.
          await this.cerrar(filas, { estado: 'fallido' }, true);
          if (!aviso.anuncio) await this.bolsa.devolver(lider.id);
          return false;
        }
        if (!aviso.anuncio) await this.bolsa.devolver(lider.id);
        // La publicidad no se insiste cuando la persona ya recibió la que Meta permite.
        const insistir = !(aviso.anuncio && rechazado && error.codigo === LIMITE_PUBLICIDAD);
        if (insistir && Math.max(...filas.map((f) => f.intentos)) < MAX_INTENTOS) return false;
        return await this.porTelegram(usuarioId, aviso, filas);
      } catch (otro) {
        this.logger.warn(`Quedó pendiente un aviso de WhatsApp: ${mensajeDe(otro)}`);
      }

      return false;
    }
  }

  /** Si tampoco tiene Telegram, lo ve en el panel. */
  private async porTelegram(
    usuarioId: string,
    aviso: AvisoArmado,
    filas: readonly Fila[],
  ): Promise<boolean> {
    // Antes de mandarlo: si se cae a la mitad, no se repite.
    await this.cerrar(filas, { estado: 'sin_enviar', forma: 'telegram' });
    if (aviso.telegram === null) return false;
    if (typeof aviso.telegram === 'function') {
      await aviso.telegram();
      return true;
    }
    // Si escogió, ya le salió por Telegram o no lo quiere ahí.
    const canales = await this.canales.de(usuarioId);
    if (canales.telegram !== null || !quiereAviso(canales, filas[0].tipo)) return false;
    const registro = this.registro();
    const [identidad] = await this.db.db
      .select({ chatId: identidadesUsuario.canalUserId })
      .from(identidadesUsuario)
      .where(
        and(eq(identidadesUsuario.usuarioId, usuarioId), eq(identidadesUsuario.canal, 'telegram')),
      )
      .orderBy(identidadesUsuario.creadoEn)
      .limit(1);
    if (!registro || !identidad) return false;
    try {
      await registro
        .obtener('telegram')
        .enviar({ canal: 'telegram', chatId: identidad.chatId }, { texto: aviso.telegram });

      return true;
    } catch (error) {
      this.logger.warn(`Tampoco salió por Telegram: ${mensajeDe(error)}`);

      return false;
    }
  }

  // -------------------------------------------------------------- Después

  /** Tocó el botón de una plantilla: el detalle, con los datos de hoy. */
  async verMas(envioId: string, usuarioId: string): Promise<VerMas> {
    if (!/^[0-9a-f-]{36}$/.test(envioId)) return null;
    const [envio] = await this.db.db
      .select()
      .from(whatsappEnvios)
      .where(and(eq(whatsappEnvios.id, envioId), eq(whatsappEnvios.usuarioId, usuarioId)));
    if (!envio) return null;
    const juntos = envio.mensajeId
      ? await this.db.db
          .select()
          .from(whatsappEnvios)
          .where(
            and(
              eq(whatsappEnvios.mensajeId, envio.mensajeId),
              eq(whatsappEnvios.usuarioId, usuarioId),
            ),
          )
      : [envio];
    const [armado] = await this.armar(usuarioId, envio.tipo, juntos);
    // De un solo niño, o ya pagado: cómo va y cómo pagar. De hermanos, el detalle de todos.
    if (AJUSTE[envio.tipo] === 'cobros' && (!armado || armado.aviso.personaId)) {
      return { consulta: 'pagos', personaId: armado?.aviso.personaId };
    }

    return armado ? { respuesta: armado.aviso.normal } : null;
  }

  /** Lo que Meta cuenta de cada mensaje. Pueden llegar en desorden o repetidos. */
  async alCambiarEstado(estados: readonly EstadoWhatsApp[]): Promise<void> {
    const sinEnvio: EstadoWhatsApp[] = [];
    for (const e of estados) if (!(await this.anotarEstado(e))) sinEnvio.push(e);
    if (sinEnvio.length === 0) return;
    // Pueden llegar antes de que se guarde el id del mensaje. Los del chat nunca lo tienen.
    await new Promise((listo) => setTimeout(listo, this.esperaEstado));
    for (const e of sinEnvio) await this.anotarEstado(e);
  }

  /** `false` si no hay un envío al que anotárselo. */
  private async anotarEstado(e: EstadoWhatsApp): Promise<boolean> {
    const este = eq(whatsappEnvios.mensajeId, e.mensajeId);
    if (e.estado === 'fallido') return this.alFallar(este, e.codigo);
    const [envio] = await this.db.db
      .select({ id: whatsappEnvios.id })
      .from(whatsappEnvios)
      .where(este)
      .limit(1);
    if (!envio) return false;
    if (!e.cobrado) {
      // Un anuncio gasta uno de los suyos aunque Meta no lo cobre.
      await this.db.db
        .update(whatsappEnvios)
        .set({ gastadoEn: null })
        .where(and(este, ne(whatsappEnvios.tipo, 'anuncio')));
    }
    if (e.estado === 'enviado') return true;
    // Llegó después de devolverlo: ahí sí se cuenta.
    if (e.cobrado) await this.bolsa.contarTardio(e.mensajeId);
    await this.db.db
      .update(whatsappEnvios)
      .set({ estado: e.estado })
      .where(
        and(
          este,
          inArray(
            whatsappEnvios.estado,
            e.estado === 'leido' ? ['enviado', 'entregado'] : ['enviado'],
          ),
        ),
      );

    return true;
  }

  /** No le llegó: no gasta, y se intenta por el otro camino. */
  private async alFallar(este: SQL, codigo: number | null): Promise<boolean> {
    // La publicidad no se insiste: Meta limita cuánta recibe cada persona.
    if ((await this.bolsa.devolverAnuncios(este)) > 0) {
      this.logger.warn(`WhatsApp no entregó un anuncio (código ${codigo ?? '?'})`);
      return true;
    }
    const fallidos = await this.db.db
      .update(whatsappEnvios)
      .set({
        estado: 'pendiente',
        // Una plantilla no depende de las 24 horas: si falló, no se insiste.
        forma:
          codigo === VENTANA_CERRADA
            ? sql`case when ${whatsappEnvios.forma} = 'normal' then 'plantilla' else 'telegram' end::forma_envio_whatsapp`
            : 'telegram',
        gastadoEn: null,
        mensajeId: null,
        enviarDesde: cuandoEscribir(new Date()),
      })
      .where(and(este, eq(whatsappEnvios.estado, 'enviado'), ne(whatsappEnvios.tipo, 'anuncio')))
      .returning({ id: whatsappEnvios.id });
    if (fallidos.length === 0) return false;
    this.logger.warn(`WhatsApp no entregó un aviso (código ${codigo ?? '?'})`);
    this.programar();

    return true;
  }

  /**
   * Tarea diaria: solo se cuenta lo entregado. Meta reintenta hasta 30 días y no
   * avisa cuando se rinde, así que lo que lleva días sin confirmar vuelve al saldo.
   * También los anuncios que caducaron sin salir, por si los avisos están apagados.
   */
  async liberarSinConfirmar(ahora: Date = new Date()): Promise<number> {
    const viejos = and(
      eq(whatsappEnvios.estado, 'enviado'),
      eq(whatsappEnvios.forma, 'plantilla'),
      isNotNull(whatsappEnvios.gastadoEn),
      lt(whatsappEnvios.enviadoEn, new Date(ahora.getTime() - DIAS_SIN_CONFIRMAR * DIA_MS)),
    ) as SQL;
    const anuncios = await this.bolsa.devolverAnuncios(viejos, 'enviado');
    const caducados = await this.bolsa.devolverAnuncios(
      and(
        eq(whatsappEnvios.estado, 'pendiente'),
        lt(whatsappEnvios.creadoEn, new Date(ahora.getTime() - CADUCA_MS - RESERVA_MS)),
      ) as SQL,
    );
    const avisos = await this.db.db
      .update(whatsappEnvios)
      .set({ gastadoEn: null })
      .where(and(viejos, ne(whatsappEnvios.tipo, 'anuncio')))
      .returning({ id: whatsappEnvios.id });

    return anuncios + caducados + avisos.length;
  }

  /** Tarea diaria. El gasto solo se cuenta en el mes en curso. */
  async borrarVencidos(ahora: Date = new Date()): Promise<number> {
    const borrados = await this.db.db
      .delete(whatsappEnvios)
      .where(lt(whatsappEnvios.creadoEn, new Date(ahora.getTime() - DIAS_ENVIOS * DIA_MS)))
      .returning({ id: whatsappEnvios.id });

    return borrados.length;
  }

  /** Los anuncios que no salieron devuelven su mensaje. */
  private async cerrar(
    todas: readonly Fila[],
    cambios: Partial<Fila>,
    noSalio = cambios.estado === 'sin_enviar',
  ): Promise<void> {
    const devolver = todas.filter((f) => noSalio && f.tipo === 'anuncio');
    const filas = todas.filter((f) => !devolver.includes(f));
    if (devolver.length > 0) {
      await this.bolsa.devolverAnuncios(
        inArray(
          whatsappEnvios.id,
          devolver.map((f) => f.id),
        ),
      );
    }
    if (filas.length === 0) return;
    await this.db.db
      .update(whatsappEnvios)
      .set({ enviarDesde: null, ...cambios })
      .where(
        inArray(
          whatsappEnvios.id,
          filas.map((f) => f.id),
        ),
      );
  }

  /** Quienes tienen WhatsApp conectado y no están bloqueados. */
  private async destinos(usuarioIds: readonly string[]): Promise<Map<string, Destino>> {
    if (usuarioIds.length === 0) return new Map();
    const filas = await this.db.db
      .select({
        usuarioId: identidadesUsuario.usuarioId,
        chatId: sql<string>`coalesce(${identidadesUsuario.chatId}, ${identidadesUsuario.canalUserId})`,
        acepta: whatsappPermisos.acepta,
        partido: whatsappPermisos.partido,
        cobros: whatsappPermisos.cobros,
        comunicados: whatsappPermisos.comunicados,
        anuncios: whatsappPermisos.anuncios,
        ultimoMensajeEn: whatsappPermisos.ultimoMensajeEn,
      })
      .from(identidadesUsuario)
      .leftJoin(whatsappPermisos, eq(whatsappPermisos.usuarioId, identidadesUsuario.usuarioId))
      .where(
        and(
          eq(identidadesUsuario.canal, 'whatsapp'),
          inArray(identidadesUsuario.usuarioId, [...new Set(usuarioIds)]),
          notInArray(
            identidadesUsuario.usuarioId,
            this.db.db
              .select({ id: comunidadBloqueosGraves.usuarioId })
              .from(comunidadBloqueosGraves)
              .where(isNull(comunidadBloqueosGraves.levantadoEn)),
          ),
        ),
      )
      .orderBy(identidadesUsuario.creadoEn);

    return new Map(
      filas.map(({ usuarioId, ...f }): [string, Destino] => [
        usuarioId,
        {
          ...f,
          partido: f.partido ?? true,
          cobros: f.cobros ?? true,
          comunicados: f.comunicados ?? true,
          anuncios: f.anuncios ?? false,
        },
      ]),
    );
  }

  private registro(): ChannelRegistry | null {
    try {
      return this.moduleRef.get(ChannelRegistry, { strict: false });
    } catch {
      return null;
    }
  }
}

function envioDe(aviso: AvisoArmado, liderId: string): EnvioPlantilla {
  if (aviso.plantilla === 'anuncio') {
    if (!aviso.anuncio) throw new Error('Un anuncio sin contenido');
    return plantillaDeAnuncio(aviso.anuncio);
  }
  const { nombre, url } = PLANTILLAS[aviso.plantilla];

  return {
    nombre,
    parametros: aviso.parametros,
    boton: !url
      ? { id: `${ID_VER_MAS}${liderId}` }
      : aviso.enlace
        ? { url: aviso.enlace }
        : undefined,
  };
}

const quiere = (d: Destino, tipo: TipoEnvioWhatsapp): boolean =>
  d.acepta === true && d[AJUSTE[tipo]];

const ventanaAbierta = (d: Pick<Destino, 'ultimoMensajeEn'>, cuando: Date): boolean =>
  d.ultimoMensajeEn !== null && cuando.getTime() - d.ultimoMensajeEn.getTime() < VENTANA_MS;

function enGrupos<T>(lista: readonly T[], de: number): T[][] {
  return Array.from({ length: Math.ceil(lista.length / de) }, (_, i) =>
    lista.slice(i * de, (i + 1) * de),
  );
}

const mensajeDe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
