import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { ChannelRegistry } from '../channels/channel.registry';
import type { ImagenAdjunta } from '../channels/channel.types';
import { AvisosWhatsappService } from '../channels/whatsapp/avisos-whatsapp.service';
import type { TipoEnvioWhatsapp } from '../channels/whatsapp/plantillas';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import {
  acudientesContacto,
  identidadesUsuario,
  jugadores,
  personas,
  usuariosJugadores,
} from '../db/schema';

/** Envíos simultáneos de un lote: holgado frente al límite de Telegram (30 por segundo). */
const AVISOS_EN_PARALELO = 10;

/** De qué trata un aviso que también puede salir por WhatsApp. */
export interface TrataDe {
  tipo: TipoEnvioWhatsapp;
  academiaId: string;
}

interface Tutor {
  personaId: string;
  usuarioId: string;
  telegram: string[];
}

/**
 * Avisos por el canal donde cada uno habla con el bot: a los papás de un niño,
 * a unas personas o al equipo de Yako. Los del personal de una academia salen
 * de `AvisosStaffService`.
 *
 * El registro de canales lo provee el módulo del canal (Telegram), que no
 * depende de este; se busca en tiempo de ejecución para no atar los módulos.
 * Un aviso que no sale no rompe la facturación: queda en el log.
 */
@Injectable()
export class NotificadorService {
  private readonly logger = new Logger(NotificadorService.name);

  constructor(
    private readonly db: DbService,
    private readonly moduleRef: ModuleRef,
    private readonly whatsapp: AvisosWhatsappService,
    @Optional() private readonly config?: TypedConfigService,
  ) {}

  /**
   * Aviso interno al equipo de Yako (chat configurado en `YAKO_ALERTAS_CHAT_ID`).
   * Siempre queda trazado en el log aunque no haya chat configurado.
   */
  async avisarEquipoYako(
    texto: string,
    { chatId: otroChat, foto }: { chatId?: string; foto?: ImagenAdjunta } = {},
  ): Promise<boolean> {
    this.logger.warn(`Alerta interna Yako: ${texto.replace(/\s+/g, ' ').trim()}`);

    const chatId = otroChat ?? this.config?.get('YAKO_ALERTAS_CHAT_ID');

    if (!chatId) return false;

    const registro = this.registro();

    if (!registro) return false;

    const enviados = await this.enviar(
      registro,
      [{ canal: 'telegram', chatId }],
      'equipo interno de Yako',
      texto,
      foto,
    );

    return enviados > 0;
  }

  /** A un conjunto específico de usuarios por su chat privado (ej. organizador y staff de un torneo). */
  async avisarUsuarios(usuarioIds: readonly string[], texto: string): Promise<number> {
    const registro = this.registro();
    const unicos = [...new Set(usuarioIds)];

    if (!registro || unicos.length === 0) return 0;

    const destinos = await this.db.db
      .selectDistinct({ canal: identidadesUsuario.canal, chatId: identidadesUsuario.canalUserId })
      .from(identidadesUsuario)
      // Al personal se le avisa por Telegram: WhatsApp es solo para entrar.
      .where(
        and(
          inArray(identidadesUsuario.usuarioId, unicos),
          eq(identidadesUsuario.canal, 'telegram'),
        ),
      );

    return this.enviar(registro, destinos, `${unicos.length} usuario(s)`, texto);
  }

  /** Los niños activos de un equipo con persona activa: a quiénes avisar por sus papás. */
  async personasDelEquipo(equipoId: string): Promise<string[]> {
    const filas = await this.db.db
      .selectDistinct({ personaId: jugadores.personaId })
      .from(jugadores)
      .innerJoin(personas, eq(personas.id, jugadores.personaId))
      .where(
        and(
          eq(jugadores.equipoId, equipoId),
          eq(jugadores.activo, true),
          eq(personas.estado, 'activo'),
        ),
      );

    return filas.flatMap((f) => (f.personaId ? [f.personaId] : []));
  }

  /**
   * A los papás vinculados a un niño (en cualquiera de sus equipos), por el
   * chat PRIVADO: `canal_user_id` (en Telegram el chat privado tiene el id del
   * usuario). No `chat_id`, que guarda el último chat donde escribió y puede ser
   * un grupo: un saldo no se anuncia en público.
   */
  async avisarTutores(
    personaId: string,
    texto: string,
    trata?: TrataDe & { referencia: string },
  ): Promise<number> {
    const enviados = await this.avisarTutoresVarios(
      [{ personaId, texto, referencia: trata?.referencia }],
      trata,
    );

    return enviados.get(personaId) ?? 0;
  }

  /**
   * Muchos avisos a los papás de varios niños (un cobro a toda la academia):
   * una sola consulta para todos los destinos y envíos en paralelo de a
   * `AVISOS_EN_PARALELO`, para no tardar un envío por niño en serie ni pasar
   * el límite del canal. Devuelve cuántos mensajes salieron por niño.
   *
   * Con `trata` y `referencia`, a quien aceptó avisos por WhatsApp le llega por
   * ahí y no por Telegram: queda en cola y cuenta como enviado.
   */
  async avisarTutoresVarios(
    avisos: { personaId: string; texto: string; referencia?: string }[],
    trata?: TrataDe,
  ): Promise<Map<string, number>> {
    const enviados = new Map<string, number>();
    const sumar = (personaId: string, n: number) =>
      enviados.set(personaId, (enviados.get(personaId) ?? 0) + n);
    if (avisos.length === 0) return enviados;

    const tutores = await this.tutoresDe(avisos.map((a) => a.personaId));
    const avisoDe = new Map(avisos.map((a) => [a.personaId, a]));
    const pendientes = tutores.flatMap((t) => {
      const aviso = avisoDe.get(t.personaId);
      return aviso ? [{ ...t, ...aviso }] : [];
    });
    const porWhatsapp = await this.porWhatsapp(pendientes, trata);
    for (const p of porWhatsapp) sumar(p.personaId, 1);

    await this.porTelegram(
      pendientes.filter((p) => !porWhatsapp.includes(p)),
      (p, n) => sumar(p.personaId, n),
    );

    return enviados;
  }

  /** Lo mismo para todos: a quien tiene varios hijos le llega una sola vez. */
  async avisarFamilias(
    personaIds: readonly string[],
    texto: string,
    trata: TrataDe & { referencia: string },
    soloPrincipal = false,
  ): Promise<number> {
    const filas = await this.tutoresDe(personaIds, soloPrincipal);
    const tutores = new Map(filas.map((t) => [t.usuarioId, t]));
    const pendientes = [...tutores.values()].map((t) => ({
      ...t,
      texto,
      referencia: trata.referencia,
    }));
    const porWhatsapp = await this.porWhatsapp(pendientes, trata);
    let enviados = porWhatsapp.length;
    await this.porTelegram(
      pendientes.filter((p) => !porWhatsapp.includes(p)),
      (_, n) => (enviados += n),
    );

    return enviados;
  }

  /**
   * Quiénes siguen a esos niños por el bot, y su chat privado de Telegram si lo
   * tienen. Con `soloPrincipal`, uno por niño: el principal o, si no ha entrado
   * a Yako, el otro.
   */
  async tutoresDe(personaIds: readonly string[], soloPrincipal = false): Promise<Tutor[]> {
    if (personaIds.length === 0) return [];
    const filas = await this.db.db
      .select({
        personaId: sql<string>`${jugadores.personaId}`,
        usuarioId: usuariosJugadores.usuarioId,
        telegram: sql<string[]>`coalesce(array_agg(distinct ${identidadesUsuario.canalUserId})
          filter (where ${identidadesUsuario.canalUserId} is not null), '{}')`,
      })
      .from(jugadores)
      .innerJoin(usuariosJugadores, eq(usuariosJugadores.jugadorId, jugadores.id))
      .leftJoin(
        identidadesUsuario,
        and(
          eq(identidadesUsuario.usuarioId, usuariosJugadores.usuarioId),
          eq(identidadesUsuario.canal, 'telegram'),
        ),
      )
      .where(inArray(jugadores.personaId, [...personaIds]))
      .groupBy(jugadores.personaId, usuariosJugadores.usuarioId)
      // Quien entró antes de que la academia anotara acudientes no está en la ficha.
      .orderBy(sql`min(${usuariosJugadores.creadoEn})`, usuariosJugadores.usuarioId);
    if (!soloPrincipal) return filas;

    const anotados = await this.db.db
      .select({ personaId: acudientesContacto.personaId, usuarioId: acudientesContacto.usuarioId })
      .from(acudientesContacto)
      .where(
        and(
          inArray(acudientesContacto.personaId, [...personaIds]),
          isNotNull(acudientesContacto.usuarioId),
        ),
      )
      .orderBy(
        desc(acudientesContacto.principal),
        asc(acudientesContacto.creadoEn),
        asc(acudientesContacto.nombre),
      );
    const uno = new Map<string, Tutor>();
    for (const a of anotados) {
      if (uno.has(a.personaId)) continue;
      const tutor = filas.find((t) => t.personaId === a.personaId && t.usuarioId === a.usuarioId);
      if (tutor) uno.set(a.personaId, tutor);
    }
    for (const t of filas) if (!uno.has(t.personaId)) uno.set(t.personaId, t);

    return [...uno.values()];
  }

  private async porWhatsapp<T extends Tutor & { referencia?: string }>(
    pendientes: readonly T[],
    trata?: TrataDe,
  ): Promise<T[]> {
    if (!trata) return [];
    const reciben = await this.whatsapp.quienesReciben(
      pendientes.map((p) => p.usuarioId),
      trata.tipo,
    );
    const suyos = pendientes.filter((p) => p.referencia && reciben.has(p.usuarioId));
    await this.whatsapp.encolar(
      suyos.map((p) => ({
        usuarioId: p.usuarioId,
        academiaId: trata.academiaId,
        tipo: trata.tipo,
        referencia: p.referencia as string,
      })),
    );

    return suyos;
  }

  private async porTelegram<T extends Tutor & { texto: string }>(
    pendientes: readonly T[],
    alEnviar: (pendiente: T, enviados: number) => void,
  ): Promise<void> {
    const registro = pendientes.length > 0 ? this.registro() : null;
    if (!registro) return;

    for (let i = 0; i < pendientes.length; i += AVISOS_EN_PARALELO) {
      await Promise.all(
        pendientes.slice(i, i + AVISOS_EN_PARALELO).map(async (p) => {
          const destinos = p.telegram.map((chatId) => ({ canal: 'telegram' as const, chatId }));
          alEnviar(p, await this.enviar(registro, destinos, `papás de ${p.personaId}`, p.texto));
        }),
      );
    }
  }

  private async enviar(
    registro: ChannelRegistry,
    destinos: { canal: 'telegram' | 'whatsapp'; chatId: string }[],
    quienes: string,
    texto: string,
    foto?: ImagenAdjunta,
  ): Promise<number> {
    let enviados = 0;

    for (const { canal, chatId } of destinos) {
      try {
        await registro.obtener(canal).enviar({ canal, chatId }, { texto, foto });
        enviados++;
      } catch (error) {
        // Típico: nunca abrió el chat privado con el bot.
        this.logger.warn(
          `No se pudo avisar a ${quienes}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return enviados;
  }

  private registro(): ChannelRegistry | null {
    try {
      return this.moduleRef.get(ChannelRegistry, { strict: false });
    } catch {
      this.logger.warn('No hay registro de canales: los avisos de facturación no salen');
      return null;
    }
  }
}
