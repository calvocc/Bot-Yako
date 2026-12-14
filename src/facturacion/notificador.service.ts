import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import { ChannelRegistry } from '../channels/channel.registry';
import { DbService } from '../db/db.service';
import { equipos, identidadesUsuario, usuariosEquipos } from '../db/schema';

/**
 * Avisos de facturación a los admins de una academia, por el canal donde
 * cada uno habla con el bot.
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

    let enviados = 0;

    for (const { canal, chatId } of destinos) {
      try {
        await registro.obtener(canal).enviar({ canal, chatId }, { texto });
        enviados++;
      } catch (error) {
        // Típico: el admin nunca abrió el chat privado con el bot.
        this.logger.warn(
          `No se pudo avisar a un admin de ${academiaId}: ${error instanceof Error ? error.message : String(error)}`,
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
