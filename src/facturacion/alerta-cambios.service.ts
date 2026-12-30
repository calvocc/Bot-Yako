import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { soloAcademias } from '../academias/tipo';
import { DbService } from '../db/db.service';
import { academias, alertasCambiosEstado, personas, personasCambiosEstado } from '../db/schema';
import { hoyLocal, sumarDias } from '../partidos/fechas';
import { textos } from '../textos';
import {
  debeNotificarAlerta,
  detectarCambiosRepetidos,
  UMBRAL_CAMBIOS_NINO,
  VENTANA_DIAS_CAMBIOS,
  type UltimaAlertaRegistrada,
} from './alerta-cambios';
import { NotificadorService } from './notificador.service';

/**
 * Revisa `personas_cambios_estado` para detectar academias con muchos cambios
 * de estado repetidos en los mismos niños (sección 6.4 del producto), guarda
 * cada alerta en `alertas_cambios_estado` para revisión y avisa al equipo de
 * Yako respetando el enfriamiento y sin duplicar avisos ante corridas paralelas.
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
    const desde = sumarDias(hoy, -VENTANA_DIAS_CAMBIOS);

    // 1. Preseleccionar en SQL solo los niños que acumulan suficientes cambios
    //    manuales dentro de la ventana, evitando cargar toda la tabla histórica.
    const candidatas = await this.db.db
      .select({ personaId: personasCambiosEstado.personaId })
      .from(personasCambiosEstado)
      .innerJoin(personas, eq(personas.id, personasCambiosEstado.personaId))
      .innerJoin(academias, eq(academias.id, personas.academiaId))
      .where(
        and(
          soloAcademias(),
          opciones.academiaId ? eq(personas.academiaId, opciones.academiaId) : undefined,
          inArray(personasCambiosEstado.accion, [
            'activar',
            'programar_inactivacion',
            'cancelar_inactivacion',
          ]),
          sql`(${personasCambiosEstado.creadoEn} at time zone 'America/Bogota')::date between ${desde}::date and ${hoy}::date`,
        ),
      )
      .groupBy(personasCambiosEstado.personaId)
      .having(sql`count(*) >= ${UMBRAL_CAMBIOS_NINO}`);

    if (candidatas.length === 0) return 0;

    // 2. Traer el historial solo de esas personas candidatas (para distinguir su
    //    alta inicial histórica y aplicar las reglas puras).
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
        inArray(
          personasCambiosEstado.personaId,
          candidatas.map((c) => c.personaId),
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

      // Reservar primero en BD (clave única academia+fecha): si dos corridas del
      // cron entran en paralelo, solo la que inserta envía el aviso por Telegram.
      const [creada] = await this.db.db
        .insert(alertasCambiosEstado)
        .values({
          academiaId: alerta.academiaId,
          fecha: hoy,
          cantidadNinos: alerta.ninos.length,
          totalCambios: alerta.totalCambios,
          detalle: alerta.ninos,
          notificada: false,
        })
        .onConflictDoNothing({
          target: [alertasCambiosEstado.academiaId, alertasCambiosEstado.fecha],
        })
        .returning({ id: alertasCambiosEstado.id });

      if (!creada) continue;

      const mensaje = textos.facturacion.alertaCambiosRepetidos(
        alerta.academiaNombre,
        VENTANA_DIAS_CAMBIOS,
        alerta.ninos,
      );
      const notificada = await this.notificador.avisarEquipoYako(mensaje, {
        chatId: opciones.chatIdOverride,
      });

      if (notificada) {
        await this.db.db
          .update(alertasCambiosEstado)
          .set({ notificada: true })
          .where(eq(alertasCambiosEstado.id, creada.id));
      }

      emitidas++;
    }

    return emitidas;
  }
}
