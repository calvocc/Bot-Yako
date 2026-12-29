import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { and, asc, count, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { TypedConfigService } from '../config/config.service';
import { CorreoService } from '../correo/correo.service';
import { DbService } from '../db/db.service';
import { solicitudesSitio } from '../db/schema';
import { leerParametros } from '../facturacion/cuentas.repo';
import { minimoCobroFamilia, tramosDeTarifa } from '../facturacion/tarifas';
import { NotificadorService } from '../facturacion/notificador.service';
import { VERSION_TERMINOS_USO } from '../privacidad/reglas-privacidad';
import { DIAS_PRUEBA_INVITADA } from '../torneos/invitada/ciclo';
import type { SolicitudSitioDto } from './sitio.dto';

const HORA = 3_600_000;
/** Freno para un robot: el panel llama desde un solo servidor, así que no se mira la IP. */
export const MAXIMO_POR_HORA = 60;
const MAXIMO_INTENTOS = 24;
/** Mientras dura, otra vuelta no toma la misma solicitud. */
const RESERVA_MS = 5 * 60_000;

type Solicitud = typeof solicitudesSitio.$inferSelect;

/** Lo que necesitan las páginas públicas de Yako: sus valores y las solicitudes que llegan. */
@Injectable()
export class SitioService {
  private readonly logger = new Logger(SitioService.name);

  constructor(
    private readonly db: DbService,
    private readonly config: TypedConfigService,
    private readonly correo: CorreoService,
    private readonly notificador: NotificadorService,
  ) {}

  /** Los mismos valores con los que se factura: no se repiten en el panel. */
  async plan() {
    const p = await leerParametros(this.db.db);
    return {
      precioPorNino: p.precioPorNino,
      diasPrueba: p.diasGracia,
      diaPago: p.diaVencimiento,
      diasPruebaInvitada: DIAS_PRUEBA_INVITADA,
      terminos: VERSION_TERMINOS_USO,
      tarifa: {
        tramos: tramosDeTarifa(p.precioPorNino),
        porcentajeYako: p.porcentajeReparto,
        minimoFamilia: minimoCobroFamilia(p.precioPorNino, p.porcentajeReparto),
      },
    };
  }

  async solicitar(datos: SolicitudSitioDto, ahora = new Date()): Promise<{ recibida: true }> {
    // Quien toca dos veces o vuelve el mismo día no crea otra.
    const [repetida] = await this.db.db
      .select({ id: solicitudesSitio.id })
      .from(solicitudesSitio)
      .where(
        and(
          eq(solicitudesSitio.tipo, datos.tipo),
          eq(solicitudesSitio.whatsapp, datos.whatsapp),
          eq(solicitudesSitio.organizacion, datos.organizacion),
          gt(solicitudesSitio.creadaEn, new Date(ahora.getTime() - 24 * HORA)),
        ),
      )
      .limit(1);
    if (repetida) return { recibida: true };

    const [{ total }] = await this.db.db
      .select({ total: count() })
      .from(solicitudesSitio)
      .where(gt(solicitudesSitio.creadaEn, new Date(ahora.getTime() - HORA)));
    if (total >= MAXIMO_POR_HORA) {
      throw new HttpException(
        `Ahora mismo no podemos recibir más solicitudes. Escríbenos a ${this.config.get('SOLICITUDES_CORREO')}`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    await this.db.db.insert(solicitudesSitio).values({
      tipo: datos.tipo,
      organizacion: datos.organizacion,
      nombre: datos.nombre,
      whatsapp: datos.whatsapp,
      cantidad: datos.cantidad ?? null,
      creadaEn: ahora,
    });

    // Quien la manda no espera al correo; si falla, sale en la vuelta de cada hora.
    void this.avisar(datos.tipo).catch((error: unknown) =>
      this.logger.error(`No salió el aviso de una solicitud: ${String(error)}`),
    );

    return { recibida: true };
  }

  /** Manda las que falten. Devuelve cuántas salieron. */
  async enviarPendientes(ahora = new Date()): Promise<number> {
    if (!this.correo.activo) return 0;

    const libres = this.db.db
      .select({ id: solicitudesSitio.id })
      .from(solicitudesSitio)
      .where(
        and(
          isNull(solicitudesSitio.enviadaEn),
          lt(solicitudesSitio.intentos, MAXIMO_INTENTOS),
          or(
            isNull(solicitudesSitio.ultimoIntentoEn),
            lt(solicitudesSitio.ultimoIntentoEn, new Date(ahora.getTime() - RESERVA_MS)),
          ),
        ),
      )
      .orderBy(asc(solicitudesSitio.creadaEn))
      .limit(20)
      .for('update', { skipLocked: true });

    const tomadas = await this.db.db
      .update(solicitudesSitio)
      .set({ intentos: sql`${solicitudesSitio.intentos} + 1`, ultimoIntentoEn: ahora })
      .where(inArray(solicitudesSitio.id, libres))
      .returning();

    let enviadas = 0;
    for (const solicitud of tomadas) {
      try {
        await this.correo.enviar({
          para: this.config.get('SOLICITUDES_CORREO'),
          clave: `solicitud-${solicitud.id}`,
          ...redactar(solicitud),
        });
        await this.db.db
          .update(solicitudesSitio)
          .set({ enviadaEn: new Date() })
          .where(eq(solicitudesSitio.id, solicitud.id));
        enviadas++;
      } catch (error) {
        // Sin los datos de la persona en el log.
        this.logger.error(
          `No salió el correo de la solicitud ${solicitud.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return enviadas;
  }

  private async avisar(tipo: Solicitud['tipo']): Promise<void> {
    await this.enviarPendientes();
    await this.notificador.avisarEquipoYako(
      tipo === 'academia'
        ? 'Una academia quiere probar Yako. Dejó sus datos en la página.'
        : 'Alguien quiere organizar un torneo con Yako. Dejó sus datos en la página.',
    );
  }
}

export function redactar(
  s: Pick<Solicitud, 'tipo' | 'organizacion' | 'nombre' | 'whatsapp' | 'cantidad'>,
) {
  const academia = s.tipo === 'academia';
  return {
    asunto: `${academia ? 'Quiere probar Yako' : 'Quiere organizar un torneo'}: ${s.organizacion}`,
    texto: [
      `${academia ? 'Academia' : 'Torneo'}: ${s.organizacion}`,
      `Nombre: ${s.nombre}`,
      `WhatsApp: https://wa.me/${s.whatsapp}`,
      ...(s.cantidad ? [`${academia ? 'Niños' : 'Equipos'}: ${s.cantidad}`] : []),
    ].join('\n'),
  };
}
