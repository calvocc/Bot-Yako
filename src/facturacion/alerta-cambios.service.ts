import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { academias, alertasCambiosEstado, personas, personasCambiosEstado } from '../db/schema';
import { hoyLocal } from '../partidos/fechas';
import { textos } from '../textos';
import {
  debeNotificarAlerta,
  detectarCambiosRepetidos,
  VENTANA_DIAS_CAMBIOS,
  type UltimaAlertaRegistrada,
} from './alerta-cambios';
import { NotificadorService } from './notificador.service';

/**
 * Revisa `personas_cambios_estado` para detectar academias con muchos cambios
 * de estado repetidos en los mismos niños (sección 6.4 del producto), guarda
 * cada alerta en `alertas_cambios_estado` para revisión y avisa al equipo de
 * Yako respetando el enfriamiento para evitar avisos repetidos cada día.
 */
@Injectable()
export class AlertaCambiosService {
  constructor(
    private readonly db: DbService,
    private readonly notificador: NotificadorService,
  ) {}

  async revisarCambiosRepetidos(
    hoy: string = hoyLocal(),
    opciones: { academiaId?: string; chatIdOverride?: string } = {},
  ): Promise<number> {
    const filas = await this.db.db
      .select({
        academiaId: personas.academiaId,
        academiaNombre: academias.nombre,
        personaId: personasCambiosEstado.personaId,
        personaNombre: personas.nombre,
        accion: personasCambiosEstado.accion,
        fecha: sql<string>`(${personasCambiosEstado.creadoEn} at time zone 'America/Bogota')::date::text`,
        creadoEn: personasCambiosEstado.creadoEn,
      })
      .from(personasCambiosEstado)
      .innerJoin(personas, eq(personas.id, personasCambiosEstado.personaId))
      .innerJoin(academias, eq(academias.id, personas.academiaId))
      .where(
        and(
          isNotNull(personas.academiaId),
          opciones.academiaId ? eq(personas.academiaId, opciones.academiaId) : undefined,
        ),
      );

    const registros = filas.flatMap((f) =>
      f.academiaId
        ? [
            {
              academiaId: f.academiaId,
              academiaNombre: f.academiaNombre,
              personaId: f.personaId,
              personaNombre: f.personaNombre,
              accion: f.accion,
              fecha: f.fecha,
              creadoEnMs: f.creadoEn.getTime(),
            },
          ]
        : [],
    );

    const alertas = detectarCambiosRepetidos(registros, hoy);

    if (alertas.length === 0) return 0;

    const previas = await this.db.db
      .select({
        academiaId: alertasCambiosEstado.academiaId,
        fecha: alertasCambiosEstado.fecha,
        totalCambios: alertasCambiosEstado.totalCambios,
      })
      .from(alertasCambiosEstado)
      .where(
        inArray(
          alertasCambiosEstado.academiaId,
          alertas.map((a) => a.academiaId),
        ),
      )
      .orderBy(desc(alertasCambiosEstado.fecha), desc(alertasCambiosEstado.creadoEn));

    const ultimaPorAcademia = new Map<string, UltimaAlertaRegistrada>();

    for (const previa of previas) {
      if (!ultimaPorAcademia.has(previa.academiaId)) {
        ultimaPorAcademia.set(previa.academiaId, {
          fecha: previa.fecha,
          totalCambios: previa.totalCambios,
        });
      }
    }

    let emitidas = 0;

    for (const alerta of alertas) {
      const ultima = ultimaPorAcademia.get(alerta.academiaId) ?? null;

      if (!debeNotificarAlerta(alerta, ultima, hoy)) continue;

      const mensaje = textos.facturacion.alertaCambiosRepetidos(
        alerta.academiaNombre,
        VENTANA_DIAS_CAMBIOS,
        alerta.ninos,
      );
      const notificada = await this.notificador.avisarEquipoYako(mensaje, opciones.chatIdOverride);

      await this.db.db.insert(alertasCambiosEstado).values({
        academiaId: alerta.academiaId,
        fecha: hoy,
        cantidadNinos: alerta.ninos.length,
        totalCambios: alerta.totalCambios,
        detalle: alerta.ninos,
        notificada,
      });

      emitidas++;
    }

    return emitidas;
  }
}
