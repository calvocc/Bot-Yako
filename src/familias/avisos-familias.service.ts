import { Injectable, Logger } from '@nestjs/common';
import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { equipos, equiposFamilia, familiasEquipo } from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { type MensajePush, PushService } from '../push/push.service';
import { textos } from '../textos/alta-familia';

/** Al dueño, que piden entrar; a la familia, la respuesta. De noche espera a las 8 a. m. */
@Injectable()
export class AvisosFamiliasService {
  private readonly logger = new Logger(AvisosFamiliasService.name);

  constructor(
    private readonly db: DbService,
    private readonly notificador: NotificadorService,
    private readonly push: PushService,
  ) {}

  /** Sin hacer esperar a quien tocó el botón. Si algo falla, sale en la hora siguiente. */
  enviarYa(): void {
    void this.enviarPendientes().catch((error: unknown) =>
      this.logger.error(`No se pudo avisar: ${error instanceof Error ? error.message : 'error'}`),
    );
  }

  async enviarPendientes(ahora = new Date()): Promise<number> {
    // Se apartan al leerlas: dos tandas a la vez no avisan lo mismo.
    const filas = await this.db.db
      .update(familiasEquipo)
      .set({ avisarDesde: null })
      .from(equipos)
      .innerJoin(equiposFamilia, eq(equiposFamilia.equipoId, equipos.id))
      .where(
        and(
          eq(equipos.id, familiasEquipo.equipoId),
          isNotNull(familiasEquipo.avisarDesde),
          lte(familiasEquipo.avisarDesde, ahora),
        ),
      )
      .returning({
        id: familiasEquipo.id,
        estado: familiasEquipo.estado,
        usuarioId: familiasEquipo.usuarioId,
        duenoId: equiposFamilia.duenoId,
        equipo: equipos.nombre,
      });

    for (const f of filas) {
      const quien = f.estado === 'pendiente' ? f.duenoId : f.usuarioId;
      const texto =
        f.estado === 'pendiente'
          ? textos.pidenEntrar(f.equipo)
          : f.estado === 'confirmada'
            ? textos.confirmada(f.equipo)
            : textos.rechazadaPorElDueno(f.equipo);
      try {
        await this.notificador.avisarUsuarios([quien], texto);
        await this.push.encolar(
          'familia',
          [{ quien: { usuarioId: quien }, referencia: `${f.id}:${f.estado}`, texto }],
          { ahora },
        );
      } catch (error) {
        this.logger.error(`Aviso ${f.id}: ${error instanceof Error ? error.message : 'error'}`);
      }
    }

    return filas.length;
  }
}

export const pushDeFamilias = (referencia: string, texto: string): MensajePush => ({
  titulo: 'Yako',
  texto: texto.replace(/\*/g, ''),
  ruta: '/mis-equipos',
  etiqueta: `familia:${referencia.slice(0, 16)}`,
});
