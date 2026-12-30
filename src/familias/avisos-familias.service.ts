import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { equipos, equiposFamilia, familiasEquipo } from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { type MensajePush, PushService } from '../push/push.service';
import { textos } from '../textos/alta-familia';

const DIA_MS = 24 * 3_600_000;
/** Como los demás avisos de la campana. */
const DIAS_CAMPANA = 90;
/** Un aviso que no pudo salir en día y medio ya no es noticia. En la campana sigue. */
const CADUCA_MS = 1.5 * DIA_MS;

export interface AvisoEquipoFamilia {
  id: string;
  tipo: 'solicitud' | 'confirmada' | 'rechazada';
  equipoId: string;
  titulo: string;
  texto: string;
  creadoEn: string;
  /** Todavía no lo había visto. */
  nuevo: boolean;
}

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
        creadaEn: familiasEquipo.creadaEn,
        decididaEn: familiasEquipo.decididaEn,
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
        // Primero el del navegador, que repetido no suena dos veces.
        await this.push.encolar(
          'familia',
          [{ quien: { usuarioId: quien }, referencia: `${f.id}:${f.estado}`, texto }],
          { ahora },
        );
        await this.notificador.avisarUsuarios([quien], texto);
      } catch (error) {
        this.logger.error(`Aviso ${f.id}: ${error instanceof Error ? error.message : 'error'}`);
        const desde = f.decididaEn ?? f.creadaEn;
        if (ahora.getTime() - desde.getTime() < CADUCA_MS) await this.reintentar(f, ahora);
      }
    }

    return filas.length;
  }

  /** Sale en la próxima tanda, si mientras tanto no cambió. */
  private async reintentar(
    { id, estado }: Pick<typeof familiasEquipo.$inferSelect, 'id' | 'estado'>,
    ahora: Date,
  ): Promise<void> {
    await this.db.db
      .update(familiasEquipo)
      .set({ avisarDesde: ahora })
      .where(
        and(
          eq(familiasEquipo.id, id),
          eq(familiasEquipo.estado, estado),
          isNull(familiasEquipo.avisarDesde),
        ),
      )
      .catch((error: unknown) =>
        this.logger.error(
          `Aviso ${id} perdido: ${error instanceof Error ? error.message : 'error'}`,
        ),
      );
  }

  // --- La campana -------------------------------------------------------

  /** Quien entró por WhatsApp no recibe mensaje: aquí siempre queda. */
  async enLaCampana(usuarioId: string, ahora = new Date()): Promise<AvisoEquipoFamilia[]> {
    const desde = new Date(ahora.getTime() - DIAS_CAMPANA * DIA_MS);
    const filas = await this.db.db
      .select({
        id: familiasEquipo.id,
        estado: familiasEquipo.estado,
        equipoId: familiasEquipo.equipoId,
        creadaEn: familiasEquipo.creadaEn,
        decididaEn: familiasEquipo.decididaEn,
        vistoEn: familiasEquipo.avisoVistoEn,
        equipo: equipos.nombre,
      })
      .from(familiasEquipo)
      .innerJoin(equiposFamilia, eq(equiposFamilia.equipoId, familiasEquipo.equipoId))
      .innerJoin(equipos, eq(equipos.id, familiasEquipo.equipoId))
      .where(
        and(
          isNull(equipos.archivadoEn),
          or(
            and(
              eq(equiposFamilia.duenoId, usuarioId),
              eq(familiasEquipo.estado, 'pendiente'),
              gt(familiasEquipo.creadaEn, desde),
            ),
            and(
              eq(familiasEquipo.usuarioId, usuarioId),
              inArray(familiasEquipo.estado, ['confirmada', 'rechazada']),
              // Al que creó el equipo no se le cuenta que se confirmó solo.
              ne(familiasEquipo.decididaPor, usuarioId),
              gt(familiasEquipo.decididaEn, desde),
            ),
          ),
        ),
      )
      .orderBy(desc(familiasEquipo.creadaEn))
      .limit(50);

    return filas.map((f) => {
      const tipo =
        f.estado === 'confirmada' || f.estado === 'rechazada' ? f.estado : ('solicitud' as const);

      return {
        id: f.id,
        tipo,
        equipoId: f.equipoId,
        ...textos.enLaCampana[tipo](f.equipo),
        creadoEn: ((tipo === 'solicitud' ? null : f.decididaEn) ?? f.creadaEn).toISOString(),
        nuevo: f.vistoEn === null,
      };
    });
  }

  async marcarVistos(usuarioId: string, hasta: Date): Promise<void> {
    const vistos = (await this.enLaCampana(usuarioId)).filter(
      (a) => a.nuevo && new Date(a.creadoEn) <= hasta,
    );
    if (vistos.length === 0) return;
    await this.db.db
      .update(familiasEquipo)
      .set({ avisoVistoEn: new Date() })
      .where(
        inArray(
          familiasEquipo.id,
          vistos.map((a) => a.id),
        ),
      );
  }
}

export const pushDeFamilias = (referencia: string, texto: string): MensajePush => ({
  titulo: 'Yako',
  texto: texto.replace(/\*/g, ''),
  ruta: '/mis-equipos',
  etiqueta: `familia:${referencia.slice(0, 16)}`,
});
