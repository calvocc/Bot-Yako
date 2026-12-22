import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, inArray, isNull, notExists } from 'drizzle-orm';
import { ChannelRegistry } from '../channels/channel.registry';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import {
  comunidadBloqueosGraves,
  equipos,
  identidadesUsuario,
  jugadores,
  personas,
  usuariosEquipos,
  usuariosJugadores,
} from '../db/schema';

/** Envíos simultáneos de un lote: holgado frente al límite de Telegram (30 por segundo). */
const AVISOS_EN_PARALELO = 10;

/**
 * Avisos de facturación y de cobros por el canal donde cada uno habla con el
 * bot: a los admins de una academia o a los papás de un niño.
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
    @Optional() private readonly config?: TypedConfigService,
  ) {}

  /**
   * Aviso interno al equipo de Yako (chat configurado en `YAKO_ALERTAS_CHAT_ID`).
   * Siempre queda trazado en el log aunque no haya chat configurado.
   */
  async avisarEquipoYako(texto: string, chatIdOverride?: string): Promise<boolean> {
    this.logger.warn(`Alerta interna Yako: ${texto.replace(/\s+/g, ' ').trim()}`);

    const chatId = chatIdOverride ?? this.config?.get('YAKO_ALERTAS_CHAT_ID');

    if (!chatId) return false;

    const registro = this.registro();

    if (!registro) return false;

    const enviados = await this.enviar(
      registro,
      [{ canal: 'telegram', chatId }],
      'equipo interno de Yako',
      texto,
    );

    return enviados > 0;
  }

  async avisarAdmins(academiaId: string, texto: string): Promise<number> {
    const registro = this.registro();

    if (!registro) return 0;

    const destinos = await this.db.db
      // Al chat PRIVADO: `canal_user_id` (en Telegram el chat privado tiene el
      // id del usuario; en WhatsApp es el número). No `chat_id`, que guarda el
      // último chat donde escribió y puede ser un grupo de papás: una deuda
      // no se anuncia en público.
      .selectDistinct({ canal: identidadesUsuario.canal, chatId: identidadesUsuario.canalUserId })
      .from(usuariosEquipos)
      .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
      .innerJoin(identidadesUsuario, eq(identidadesUsuario.usuarioId, usuariosEquipos.usuarioId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          eq(usuariosEquipos.rol, 'admin'),
          this.sinBloqueoGrave(),
        ),
      );

    return this.enviar(registro, destinos, `admins de ${academiaId}`, texto);
  }

  /** A un conjunto específico de usuarios por su chat privado (ej. organizador y staff de un torneo). */
  async avisarUsuarios(usuarioIds: readonly string[], texto: string): Promise<number> {
    const registro = this.registro();
    const unicos = [...new Set(usuarioIds)];

    if (!registro || unicos.length === 0) return 0;

    const destinos = await this.db.db
      .selectDistinct({ canal: identidadesUsuario.canal, chatId: identidadesUsuario.canalUserId })
      .from(identidadesUsuario)
      .where(inArray(identidadesUsuario.usuarioId, unicos));

    return this.enviar(registro, destinos, `${unicos.length} usuario(s)`, texto);
  }

  /**
   * A la gente del equipo (admin, editores y viewers), por su chat privado:
   * el aviso de un partido de torneo que cambió de fecha u hora.
   */
  async avisarEquipo(equipoId: string, texto: string): Promise<number> {
    const registro = this.registro();

    if (!registro) return 0;

    const destinos = await this.db.db
      .selectDistinct({ canal: identidadesUsuario.canal, chatId: identidadesUsuario.canalUserId })
      .from(usuariosEquipos)
      .innerJoin(identidadesUsuario, eq(identidadesUsuario.usuarioId, usuariosEquipos.usuarioId))
      .where(and(eq(usuariosEquipos.equipoId, equipoId), this.sinBloqueoGrave()));

    return this.enviar(registro, destinos, `equipo ${equipoId}`, texto);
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
   * A los papás vinculados a un niño (en cualquiera de sus equipos), también
   * por el chat privado: un saldo de una familia no se anuncia en un grupo.
   */
  async avisarTutores(personaId: string, texto: string): Promise<number> {
    const registro = this.registro();

    if (!registro) return 0;

    const destinos = await this.db.db
      .selectDistinct({ canal: identidadesUsuario.canal, chatId: identidadesUsuario.canalUserId })
      .from(jugadores)
      .innerJoin(usuariosJugadores, eq(usuariosJugadores.jugadorId, jugadores.id))
      .innerJoin(identidadesUsuario, eq(identidadesUsuario.usuarioId, usuariosJugadores.usuarioId))
      .where(eq(jugadores.personaId, personaId));

    return this.enviar(registro, destinos, `papás de ${personaId}`, texto);
  }

  /**
   * Muchos avisos a los papás de varios niños (un cobro a toda la academia):
   * una sola consulta para todos los destinos y envíos en paralelo de a
   * `AVISOS_EN_PARALELO`, para no tardar un envío por niño en serie ni pasar
   * el límite del canal. Devuelve cuántos mensajes salieron por niño.
   */
  async avisarTutoresVarios(
    avisos: { personaId: string; texto: string }[],
  ): Promise<Map<string, number>> {
    const enviados = new Map<string, number>();
    const registro = this.registro();

    if (!registro || avisos.length === 0) return enviados;

    const destinos = await this.db.db
      .selectDistinct({
        personaId: jugadores.personaId,
        canal: identidadesUsuario.canal,
        chatId: identidadesUsuario.canalUserId,
      })
      .from(jugadores)
      .innerJoin(usuariosJugadores, eq(usuariosJugadores.jugadorId, jugadores.id))
      .innerJoin(identidadesUsuario, eq(identidadesUsuario.usuarioId, usuariosJugadores.usuarioId))
      .where(
        inArray(
          jugadores.personaId,
          avisos.map((a) => a.personaId),
        ),
      );
    const textoDe = new Map(avisos.map((a) => [a.personaId, a.texto]));
    const pendientes = destinos.flatMap((d) => {
      const texto = d.personaId ? textoDe.get(d.personaId) : undefined;
      return d.personaId && texto ? [{ ...d, personaId: d.personaId, texto }] : [];
    });

    for (let i = 0; i < pendientes.length; i += AVISOS_EN_PARALELO) {
      await Promise.all(
        pendientes.slice(i, i + AVISOS_EN_PARALELO).map(async (d) => {
          const n = await this.enviar(registro, [d], `papás de ${d.personaId}`, d.texto);
          enviados.set(d.personaId, (enviados.get(d.personaId) ?? 0) + n);
        }),
      );
    }

    return enviados;
  }

  /** Una cuenta con bloqueo grave conserva su rol, pero no debe recibir avisos de la academia. */
  private sinBloqueoGrave() {
    return notExists(
      this.db.db
        .select({ id: comunidadBloqueosGraves.id })
        .from(comunidadBloqueosGraves)
        .where(
          and(
            eq(comunidadBloqueosGraves.usuarioId, usuariosEquipos.usuarioId),
            isNull(comunidadBloqueosGraves.levantadoEn),
          ),
        ),
    );
  }

  private async enviar(
    registro: ChannelRegistry,
    destinos: { canal: 'telegram' | 'whatsapp'; chatId: string }[],
    quienes: string,
    texto: string,
  ): Promise<number> {
    let enviados = 0;

    for (const { canal, chatId } of destinos) {
      try {
        await registro.obtener(canal).enviar({ canal, chatId }, { texto });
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
