import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import { ChannelRegistry } from '../channels/channel.registry';
import { DbService } from '../db/db.service';
import {
  equipos,
  identidadesUsuario,
  jugadores,
  usuariosEquipos,
  usuariosJugadores,
} from '../db/schema';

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
  ) {}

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
      .where(and(eq(equipos.academiaId, academiaId), eq(usuariosEquipos.rol, 'admin')));

    return this.enviar(registro, destinos, `admins de ${academiaId}`, texto);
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
