import { createHash } from 'node:crypto';
import { Injectable, Logger, NotFoundException, type OnModuleDestroy } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { ChannelRegistry } from '../channels/channel.registry';
import { BolsaWhatsappService, nivelDe } from '../channels/whatsapp/bolsa-whatsapp.service';
import type { MensajeAdicional } from '../channels/channel.types';
import { CobrosService } from '../cobros/cobros.service';
import { pushStaff } from '../comunidad/avisos-push';
import {
  type AjusteStaff,
  ajustesDe,
  type CuandoYDonde,
  type GrupoAviso,
  leLlega,
  mensajeDelDiaStaff,
  mensajeStaff,
  partidoVaEnElDia,
  REGLAS,
  type TextoAviso,
  textosStaff,
  tienePermiso,
  TIPOS_STAFF,
  type TipoAvisoStaff,
} from '../comunidad/avisos-staff';
import {
  aLasEnPunto,
  BOTON_SUBIR_FOTOS,
  cuandoEscribir,
  diaPorResumir,
  esDeNoche,
  HORA_RESUMEN,
  horaLocal,
  INVITACION_AL_CERRAR,
  TEXTO_INVITACION,
} from '../comunidad/avisos-texto';
import { ComunidadFotosService } from '../comunidad/comunidad-fotos.service';
import { puedeStaffSubirFotoEnEquipo } from '../comunidad/reglas-fotos';
import { TypedConfigService } from '../config/config.service';
import type { EventoNovedadStaff } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService } from '../db/db.service';
import {
  academiaPersonal,
  avisosStaff,
  avisosStaffPreferencias,
  type DatosCartera,
  equipos,
  identidadesUsuario,
  paquetesAnuncios,
  partidos,
  usuariosEquipos,
} from '../db/schema';
import { hoyLocal, sumarDias, ZONA_HORARIA } from '../partidos/fechas';
import { rangoPeriodoPago } from '../personal/calculo-pagos';
import { CanalesService } from '../push/canales.service';
import { type PedidoPush, type PushArmado, PushService } from '../push/push.service';
import { nombreMes, pesos } from '../textos/facturacion';
import { TorneosService } from '../torneos/torneos.service';
import { AccesoService, type AccesoAcademia } from './acceso.service';
import { AvisosService, DIAS_AVISOS, DIAS_PARTIDO_RECIENTE, esNoticia } from './avisos.service';
import { MuroService } from './muro.service';
import type { PartidoPanel } from './partidos-panel';
import { PartidosPanelService } from './partidos-panel.service';

const AVISOS_POR_PAGINA = 30;
const MAX_PENDIENTES = 100;
/** En la campana se lee "9+" de ahí en adelante. */
const TOPE_CAMPANA = 10;
/** De a cuántos se leen mientras se saltan los que ya se resolvieron. */
const POR_TANDA = 100;
/** Lo que abre de una vez el formulario de subir fotos de un partido. */
const ABRIR_SUBIDA = '?tab=fotos&subir=1';
const MAX_INTENTOS = 3;
const RESERVA_MS = 10 * 60_000;
/** Pasado día y medio ya no es noticia: queda en Yako, pero no se escribe. */
const CADUCA_MS = 36 * 60 * 60_000;
const DIA_MS = 24 * 60 * 60_000;
const EN_PARALELO = 10;
/** Literal y no parámetro: Postgres debe verla igual en el `select` y en el `group by`. */
const ZONA = sql.raw(`'${ZONA_HORARIA}'`);
/**
 * La foto y la primera denuncia de esta ronda. Dura mientras quede alguna sin
 * revisar; si la foto se restaura y la vuelven a denunciar, es otro aviso.
 */
const RONDA_DENUNCIA = sql`d.foto_id || ':' || (select x.id from denuncias_foto x
  where x.foto_id = d.foto_id and x.es_caso_grave = d.es_caso_grave
    and (x.estado = 'pendiente' or x.resuelta_en > min(d.creado_en))
  order by x.creado_en, x.id limit 1)`;
/** Todas las familias de una corrida del semáforo quedan con la misma hora. */
const CORRIDA_ROJO = sql`to_char(s.ultimo_aviso_en at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`;
const HORA_ABIERTOS = 8;
const HORA_CARTERA = 8;

type Fila = typeof avisosStaff.$inferSelect;
const PARA_SONAR = {
  id: avisosStaff.id,
  usuarioId: avisosStaff.usuarioId,
  enviarDesde: avisosStaff.enviarDesde,
  urgente: avisosStaff.urgente,
};
type Persona = { usuarioId: string; acceso: AccesoAcademia };

/** Algo que pasó, sin decidir todavía a quién le llega. */
interface Novedad {
  tipo: TipoAvisoStaff;
  academiaId: string;
  /** Nulo: es de la academia. */
  equipoIds: string[] | null;
  referencia: string;
  fecha: string;
  ocurrioEn: Date;
  /** Quien lo hizo no recibe el aviso. */
  actorId: string | null;
  /** Solo para esa persona. */
  soloPara?: string;
  /** Para los demás, menos esa persona: quien subió la foto que denunciaron. */
  menosPara?: string;
  urgente?: boolean;
  datos?: DatosCartera;
  /** Volvió a pasar (otro cambio de fecha): el mismo aviso sube como nuevo. */
  renovar?: boolean;
}

type FilaNovedad = {
  tipo: TipoAvisoStaff;
  academia_id: string;
  equipo_ids: string[] | null;
  referencia: string;
  ocurrio_en: string;
  actor_id: string | null;
  solo_para: string | null;
  menos_para: string | null;
  urgente: boolean;
};

interface Destino {
  equipoId: string | null;
  partidoId: string | null;
  personaId: string | null;
  torneoId: string | null;
}

interface Armado extends TextoAviso {
  fila: Fila;
  marcador: { propio: number; rival: number } | null;
  /** El torneo o la competencia. */
  detalle: string | null;
  destino: Destino;
  /** Lo que dice en Telegram, si no es lo mismo. */
  mensaje?: string;
  /** Solo tiene algo para Telegram (los partidos del día ya están en la lista). */
  soloTelegram?: boolean;
}

export interface AvisoStaffVista extends TextoAviso {
  id: string;
  tipo: TipoAvisoStaff;
  grupo: GrupoAviso;
  nuevo: boolean;
  fecha: string;
  creadoEn: string;
  marcador: { propio: number; rival: number } | null;
  detalle: string | null;
  destino: Destino;
}

/**
 * Los avisos del personal de la academia: la campana del panel y sus mensajes
 * por Telegram. Manda el permiso y los equipos de cada quien, no el cargo.
 *
 * Las novedades se buscan en la base cada hora, y también al momento cuando
 * alguien avisa que pasó algo. Buscarlas otra vez nunca repite un aviso. El
 * texto se arma al leerlo; lo que ya se resolvió deja de salir.
 */
@Injectable()
export class AvisosStaffService implements OnModuleDestroy {
  private readonly logger = new Logger(AvisosStaffService.name);
  private readonly enCurso = new Set<Promise<unknown>>();

  constructor(
    private readonly db: DbService,
    private readonly moduleRef: ModuleRef,
    private readonly config: TypedConfigService,
    private readonly acceso: AccesoService,
    private readonly partidosPanel: PartidosPanelService,
    private readonly muro: MuroService,
    private readonly cobros: CobrosService,
    private readonly torneos: TorneosService,
    private readonly fotosComunidad: ComunidadFotosService,
    private readonly avisosFamilia: AvisosService,
    private readonly bolsa: BolsaWhatsappService,
    private readonly push: PushService,
    private readonly canales: CanalesService,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.terminarEnvios();
  }

  /** Espera los envíos que quedaron en segundo plano. */
  async terminarEnvios(): Promise<void> {
    await Promise.allSettled([...this.enCurso]);
  }

  // -------------------------------------------------------------- En Yako

  async listar(
    usuarioId: string,
    academiaId: string,
    { antesDe, grupo }: { antesDe?: string; grupo?: GrupoAviso } = {},
  ) {
    const acceso = await this.accesoDe(usuarioId, academiaId);
    const leidoEn = new Date();
    const suyos = this.suyos(usuarioId, academiaId, leidoEn);
    const tipos = TIPOS_STAFF.filter(
      (t) => (!grupo || REGLAS[t].grupo === grupo) && tienePermiso(acceso, t),
    );
    const deTipos = (pendientes: boolean) => {
      const elegidos = tipos.filter((t) => (REGLAS[t].pendiente ?? false) === pendientes);
      return elegidos.length > 0 ? inArray(avisosStaff.tipo, elegidos) : sql`false`;
    };
    const [pendientes, filas, usados] = await Promise.all([
      antesDe
        ? Promise.resolve([])
        : this.primeros(usuarioId, acceso, and(suyos, deTipos(true)), MAX_PENDIENTES),
      this.db.db
        .select()
        .from(avisosStaff)
        .where(
          and(
            suyos,
            deTipos(false),
            antesDe
              ? sql`(${avisosStaff.creadoEn}, ${avisosStaff.id}) < (
                  select a.creado_en, a.id from avisos_staff a
                  where a.id = ${antesDe} and a.usuario_id = ${usuarioId})`
              : undefined,
          ),
        )
        .orderBy(desc(avisosStaff.creadoEn), desc(avisosStaff.id))
        .limit(AVISOS_POR_PAGINA + 1),
      this.db.db.selectDistinct({ tipo: avisosStaff.tipo }).from(avisosStaff).where(suyos),
    ]);
    const pagina = filas.slice(0, AVISOS_POR_PAGINA);
    const armados = (await this.armar(usuarioId, acceso, pagina)).filter((a) => !a.soloTelegram);
    const grupos = new Set(
      usados.flatMap((u) => (tienePermiso(acceso, u.tipo) ? [REGLAS[u.tipo].grupo] : [])),
    );

    return {
      porResolver: pendientes.map(vista),
      avisos: armados.map(vista),
      siguiente: filas.length > pagina.length ? (pagina.at(-1)?.id ?? null) : null,
      /** Se manda en `hasta` para marcarlos vistos. */
      leidoEn: leidoEn.toISOString(),
      /** De qué grupos tiene avisos, para los filtros. */
      grupos: (['deportivo', 'familias', 'finanzas', 'academia'] as const).filter((g) =>
        grupos.has(g),
      ),
      todosLosEquipos: acceso.todosLosEquipos,
    };
  }

  async sinVer(usuarioId: string, academiaId: string): Promise<{ sinVer: number }> {
    const acceso = await this.accesoDe(usuarioId, academiaId);
    const nuevos = await this.primeros(
      usuarioId,
      acceso,
      and(this.suyos(usuarioId, academiaId, new Date()), isNull(avisosStaff.vistoEn)),
      TOPE_CAMPANA,
    );

    return { sinVer: nuevos.length };
  }

  /** Verlos no los resuelve: lo pendiente sigue arriba. */
  async marcarVistos(usuarioId: string, academiaId: string, hasta: Date): Promise<void> {
    await this.accesoDe(usuarioId, academiaId);
    await this.db.db
      .update(avisosStaff)
      .set({ vistoEn: new Date() })
      .where(
        and(
          eq(avisosStaff.usuarioId, usuarioId),
          eq(avisosStaff.academiaId, academiaId),
          isNull(avisosStaff.vistoEn),
          lte(avisosStaff.creadoEn, hasta),
        ),
      );
  }

  async ajustes(usuarioId: string, academiaId: string) {
    const acceso = await this.accesoDe(usuarioId, academiaId);
    const [[prefs], [identidad]] = await Promise.all([
      this.db.db
        .select({ apagados: avisosStaffPreferencias.apagados })
        .from(avisosStaffPreferencias)
        .where(this.prefsDe(usuarioId, academiaId))
        .limit(1),
      this.db.db
        .select({ canal: identidadesUsuario.canal })
        .from(identidadesUsuario)
        .where(
          and(
            eq(identidadesUsuario.usuarioId, usuarioId),
            eq(identidadesUsuario.canal, 'telegram'),
          ),
        )
        .limit(1),
    ]);

    return {
      telegram: { conectado: identidad !== undefined },
      todosLosEquipos: acceso.todosLosEquipos,
      /** Solo los que le pueden llegar. */
      ajustes: ajustesDe(acceso).map((id) => ({ id, activo: !prefs?.apagados.includes(id) })),
      siempre: (
        [
          'denuncia',
          'solicitud_datos',
          'solo_lectura',
          'pago',
          ...(this.bolsa.activo ? (['whatsapp_mensajes'] as const) : []),
          ...(this.bolsa.anunciosActivos ? (['anuncios_paquete'] as const) : []),
        ] as const
      ).filter((t) => tienePermiso(acceso, t)),
    };
  }

  async guardarAjuste(usuarioId: string, academiaId: string, id: AjusteStaff, activo: boolean) {
    await this.accesoDe(usuarioId, academiaId);
    // En un solo paso: dos interruptores seguidos no se pisan.
    const sin = sql`array_remove(${avisosStaffPreferencias.apagados}, ${id})`;
    await this.db.db
      .insert(avisosStaffPreferencias)
      .values({ usuarioId, academiaId, apagados: activo ? [] : [id] })
      .onConflictDoUpdate({
        target: [avisosStaffPreferencias.usuarioId, avisosStaffPreferencias.academiaId],
        set: {
          apagados: activo ? sin : sql`array_append(${sin}, ${id})`,
          actualizadoEn: new Date(),
        },
      });

    return this.ajustes(usuarioId, academiaId);
  }

  // ----------------------------------------------------------- Novedades

  /** Alguien avisó que pasó algo: se guarda ya y se escribe en segundo plano. */
  async alHaberNovedad(evento: EventoNovedadStaff, ahora: Date = new Date()): Promise<void> {
    if ('academiaId' in evento) await this.buscarNovedades(ahora, evento.academiaId);
    else await this.guardar(await this.deTorneo(evento, ahora), ahora);
    this.enSegundoPlano(this.enviarPendientes(ahora));
  }

  /**
   * Además del aviso nuevo, corrige el mensaje de Telegram si ya se había
   * contado. Si al ir a mandarlo lo estaban corrigiendo, no salió: sale ahora.
   */
  async alCerrarPartido(partidoId: string, equipoId: string, ahora: Date = new Date()) {
    const corregidos = await this.db.db
      .update(avisosStaff)
      .set({
        enviarDesde: sql`case when ${avisosStaff.mensajeId} is not null
          then ${ahora.toISOString()}::timestamptz
          else ${cuandoEscribir(ahora).toISOString()}::timestamptz end`,
        intentos: 0,
      })
      .where(
        and(
          eq(avisosStaff.tipo, 'partido'),
          eq(avisosStaff.referencia, partidoId),
          or(
            isNotNull(avisosStaff.mensajeId),
            // Con intentos: a quien lo recibe en el resumen nunca se le intentó.
            and(
              isNull(avisosStaff.enviarDesde),
              gt(avisosStaff.intentos, 0),
              gt(avisosStaff.creadoEn, new Date(ahora.getTime() - CADUCA_MS)),
            ),
          ),
        ),
      )
      .returning({ id: avisosStaff.id, usuarioId: avisosStaff.usuarioId });
    await this.sonar(corregidos, ahora);
    const [equipo] = await this.db.db
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, equipoId))
      .limit(1);
    if (equipo) await this.alHaberNovedad({ academiaId: equipo.academiaId }, ahora);
  }

  /** Lo último que ve en el chat quien cierra el partido; `null` si no puede subir fotos. */
  async invitacionAlCerrar(
    { partidoId, equipoId, usuarioId }: { partidoId: string; equipoId: string; usuarioId: string },
    ahora: Date = new Date(),
  ): Promise<MensajeAdicional | null> {
    const origen = this.origenPanel();
    const [partido] = await this.db.db
      .select({
        academiaId: equipos.academiaId,
        fecha: partidos.fecha,
        reabiertoEn: partidos.reabiertoEn,
      })
      .from(partidos)
      .innerJoin(equipos, eq(equipos.id, partidos.equipoId))
      .where(eq(partidos.id, partidoId))
      .limit(1);
    if (!origen || !partido || !esNoticia(partido, hoyLocal(ahora))) return null;
    const { academiaId } = partido;
    const acceso = (await this.acceso.academiasDe(usuarioId)).find(
      (a) => a.academiaId === academiaId,
    );
    if (!acceso || !puedeStaffSubirFotoEnEquipo({ ...acceso, equipoId })) return null;
    const [impedimento, yaLeLlega] = await Promise.all([
      this.fotosComunidad.impedimentoParaSubir(academiaId, usuarioId),
      this.avisosFamilia.leInvitaASubir(usuarioId, partidoId),
    ]);
    if (impedimento || yaLeLlega) return null;
    const url = `${origen}/a/${academiaId}/equipos/${equipoId}/partidos/${partidoId}${ABRIR_SUBIDA}`;

    return {
      texto: INVITACION_AL_CERRAR,
      botones: [{ id: 'subir', texto: BOTON_SUBIR_FOTOS, url }],
    };
  }

  /** Cada hora, en todas las academias; o solo en una, al momento. */
  async buscarNovedades(ahora: Date = new Date(), academiaId?: string): Promise<number> {
    const [novedades, mensajes, cartera] = await Promise.all([
      this.enLaBase(ahora, academiaId),
      this.mensajesPorAcabarse(ahora, academiaId),
      academiaId ? Promise.resolve([]) : this.carteraDelLunes(ahora),
    ]);

    return this.guardar([...novedades, ...mensajes, ...cartera], ahora);
  }

  /** Tarea diaria. */
  async borrarVencidos(ahora: Date = new Date()): Promise<number> {
    const borrados = await this.db.db
      .delete(avisosStaff)
      .where(lt(avisosStaff.creadoEn, new Date(ahora.getTime() - DIAS_AVISOS * DIA_MS)))
      .returning({ id: avisosStaff.id });

    return borrados.length;
  }

  /**
   * Lo pendiente se busca hasta 90 días atrás; lo demás, solo si acaba de
   * pasar: así una academia no recibe de golpe su historia.
   */
  private async enLaBase(ahora: Date, academiaId?: string): Promise<Novedad[]> {
    const hoy = hoyLocal(ahora);
    const hora = horaLocal(ahora);
    const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;
    const reciente = ts(new Date(ahora.getTime() - CADUCA_MS));
    const limite = ts(new Date(ahora.getTime() - DIAS_AVISOS * DIA_MS));
    const desdeDia = sumarDias(hoy, -DIAS_PARTIDO_RECIENTE);
    const de = (columna: SQL) => (academiaId ? sql`and ${columna} = ${academiaId}` : sql``);
    const nada = sql`null::uuid`;
    const consultas: SQL[] = [
      sql`select 'denuncia' as tipo, d.academia_id, array[f.equipo_id] as equipo_ids,
          ${RONDA_DENUNCIA} as referencia,
          max(d.creado_en) as ocurrio_en,
          case when count(*) = 1 then (array_agg(d.usuario_id))[1] end as actor_id, ${nada} as solo_para,
          d.es_caso_grave as urgente, f.subida_por as menos_para
        from denuncias_foto d join fotos f on f.id = d.foto_id
        where d.estado = 'pendiente' and d.creado_en > ${limite} ${de(sql`d.academia_id`)}
        group by d.academia_id, f.equipo_id, f.subida_por, d.foto_id, d.es_caso_grave`,
      sql`select 'solicitud_datos', s.academia_id, null::uuid[], s.id::text, s.creado_en,
          s.usuario_id, ${nada}, false, ${nada}
        from solicitudes_privacidad s
        where s.estado in ('pendiente', 'en_revision') and s.creado_en > ${limite}
          ${de(sql`s.academia_id`)}`,
      sql`select 'invitacion', i.academia_id, null::uuid[], i.id::text, i.creado_en,
          i.creado_por, ${nada}, false, ${nada}
        from torneo_invitaciones i join torneos t on t.id = i.torneo_id
        where i.academia_id is not null and i.creado_en > ${limite}
          and t.estado not in ('cancelado', 'finalizado')
          and t.academia_organizadora_id is distinct from i.academia_id
          and (i.estado in ('enviada', 'vista') or (i.estado = 'aceptada' and exists (
            select 1 from torneo_inscripciones ti where ti.invitacion_id = i.id
              and ti.equipo_id is null and ti.estado in ('pendiente', 'confirmada'))))
          ${de(sql`i.academia_id`)}`,
      // El torneo todavía no le puso fecha: la del partido es provisional.
      ...(hora >= HORA_ABIERTOS
        ? [
            sql`select 'partido_abierto', e.academia_id, array[p.equipo_id], p.id::text,
                ((p.fecha + 1) + time '08:00') at time zone ${ZONA}, ${nada}, ${nada}, false, ${nada}
              from partidos p join equipos e on e.id = p.equipo_id
              left join torneo_partidos tp on tp.id = p.torneo_partido_id
              where p.estado <> 'cerrado' and e.archivado_en is null and p.fecha >= ${desdeDia}::date
                and p.fecha < ${hoy}::date
                and (p.torneo_partido_id is null or tp.fecha is not null)
                ${de(sql`e.academia_id`)}`,
          ]
        : []),
      sql`select 'familias_rojo', s.academia_id,
          array_agg(distinct eq) filter (where eq is not null),
          ${CORRIDA_ROJO}, s.ultimo_aviso_en,
          ${nada}, ${nada}, false, ${nada}
        from semaforo_familia s left join lateral unnest(s.equipo_ids) eq on true
        where s.color = 'rojo' and s.ultimo_aviso_en > ${reciente} ${de(sql`s.academia_id`)}
        group by s.academia_id, s.ultimo_aviso_en`,
      // Un partido reabierto o de hace días es una corrección o historia: no avisa.
      sql`select 'partido', e.academia_id, array[p.equipo_id], p.id::text, p.cerrado_en,
          p.cerrado_por, ${nada}, false, ${nada}
        from partidos p join equipos e on e.id = p.equipo_id
        where p.estado = 'cerrado' and p.cerrado_en > ${reciente} and p.reabierto_en is null
          and not exists (select 1 from partidos_traidos t where t.partido_id = p.id)
          and p.fecha between ${desdeDia}::date and ${hoy}::date ${de(sql`e.academia_id`)}`,
      sql`select 'factura', f.academia_id, null::uuid[], f.id || ':nueva', f.creado_en,
          ${nada}, ${nada}, false, ${nada}
        from facturas f where f.estado = 'pendiente' and f.creado_en > ${reciente}
          ${de(sql`f.academia_id`)}`,
      sql`select 'factura', f.academia_id, null::uuid[],
          f.id || ':recordatorio:' || f.ultimo_recordatorio_en, ${ts(ahora)}, ${nada}, ${nada}, false, ${nada}
        from facturas f where f.estado = 'pendiente' and f.ultimo_recordatorio_en = ${hoy}::date
          ${de(sql`f.academia_id`)}`,
      sql`select 'factura', f.academia_id, null::uuid[], f.id || ':pagada', f.pagada_en,
          ${nada}, ${nada}, false, ${nada}
        from facturas f where f.estado = 'pagada' and f.pagada_en > ${reciente}
          ${de(sql`f.academia_id`)}`,
      sql`select 'solo_lectura', c.academia_id, null::uuid[],
          (c.actualizado_en at time zone ${ZONA})::date::text, c.actualizado_en,
          ${nada}, ${nada}, false, ${nada}
        from cuentas_academia c where c.estado = 'solo_lectura' and c.actualizado_en > ${reciente}
          ${de(sql`c.academia_id`)}`,
      sql`select 'anuncios_paquete', pa.academia_id, null::uuid[], pa.id::text, pa.activado_en,
          ${nada}, ${nada}, false, ${nada}
        from paquetes_anuncios pa
        where pa.estado = 'activo' and pa.activado_en > ${reciente} ${de(sql`pa.academia_id`)}`,
      sql`select 'pago', pp.academia_id, null::uuid[], pp.id::text, pp.creado_en,
          pp.creado_por, ap.usuario_id, false, ${nada}
        from personal_pagos pp
        join personal_liquidaciones l on l.id = pp.liquidacion_id
        join academia_personal ap on ap.id = l.personal_id
        where not pp.anulado and pp.creado_en > ${reciente} and ap.usuario_id is not null
          ${de(sql`pp.academia_id`)}`,
      sql`select 'acudiente', per.academia_id,
          (select array_agg(j.equipo_id) from jugadores j
            where j.persona_id = per.id and j.activo),
          ac.id::text, max(i.canjeada_en), ac.usuario_id, ${nada}, false, ${nada}
        from acudientes_invitaciones i
        join acudientes_contacto ac on ac.id = i.acudiente_id
        join personas per on per.id = ac.persona_id
        where i.canjeada_en > ${reciente} and per.academia_id is not null
          ${de(sql`per.academia_id`)}
        group by per.id, per.academia_id, ac.id, ac.usuario_id`,
      sql`select 'colaborador_no_puede', e.academia_id, array[c.equipo_id],
          c.id || ':' || extract(epoch from c.no_puede_en)::bigint, c.no_puede_en,
          c.usuario_id, c.escogido_por, false, ${nada}
        from partido_colaboradores c join equipos e on e.id = c.equipo_id
        where c.no_puede_en > ${reciente} and c.retirado_en is null ${de(sql`e.academia_id`)}`,
      sql`select 'personal', ap.academia_id, null::uuid[], ap.id::text, max(i.canjeada_en),
          ap.usuario_id, ${nada}, false, ${nada}
        from academia_personal_invitaciones i join academia_personal ap on ap.id = i.personal_id
        where i.canjeada_en > ${reciente} ${de(sql`ap.academia_id`)}
        group by ap.id, ap.academia_id, ap.usuario_id`,
    ];
    const dia = diaPorResumir(ahora);
    if (dia) {
      const enElDia = (c: SQL) => sql`${c} > ${ts(dia.desde)} and ${c} <= ${ts(dia.hasta)}`;
      consultas.push(sql`select 'dia', e.academia_id, array_agg(distinct x.equipo_id),
          ${dia.fecha}::text, ${ts(ahora)}, ${nada}, ${nada}, false, ${nada}
        from (
          select f.equipo_id from fotos f
            where f.estado = 'visible' and ${enElDia(sql`f.creado_en`)}
          union all
          select coalesce(pu.equipo_id, f.equipo_id) from reacciones r
            left join publicaciones pu on pu.id = r.publicacion_id
            left join fotos f on f.id = r.foto_id
            where ${enElDia(sql`r.creado_en`)}
          union all
          select p.equipo_id from partidos p
            where p.estado = 'cerrado' and ${sinResumir(dia.desde)}
              and not exists (select 1 from partidos_traidos t where t.partido_id = p.id)
              and p.fecha >= ${sumarDias(dia.fecha, -DIAS_PARTIDO_RECIENTE)}::date
              and ${enElDia(sql`p.cerrado_en`)}
        ) x join equipos e on e.id = x.equipo_id
        where true ${de(sql`e.academia_id`)}
        group by e.academia_id`);
    }
    const filas = await this.db.db.execute<FilaNovedad>(sql.join(consultas, sql` union all `));

    return filas.map((f) => {
      const ocurrioEn = new Date(f.ocurrio_en);

      return {
        tipo: f.tipo,
        academiaId: f.academia_id,
        equipoIds: f.equipo_ids,
        referencia: f.referencia,
        fecha: f.tipo === 'dia' ? f.referencia : hoyLocal(ocurrioEn),
        ocurrioEn,
        actorId: f.actor_id,
        soloPara: f.solo_para ?? undefined,
        menosPara: f.menos_para ?? undefined,
        urgente: f.urgente,
      };
    });
  }

  private async deTorneo(
    evento: Extract<EventoNovedadStaff, { torneo: unknown }>,
    ahora: Date,
  ): Promise<Novedad[]> {
    if (evento.torneo.length === 0) return [];
    const filas = await this.db.db
      .select({ id: equipos.id, academiaId: equipos.academiaId })
      .from(equipos)
      .where(inArray(equipos.id, [...new Set(evento.torneo.map((t) => t.equipoId))]));
    const academiaDe = new Map(filas.map((f) => [f.id, f.academiaId]));

    return evento.torneo.flatMap((t) => {
      const academiaId = academiaDe.get(t.equipoId);
      if (!academiaId) return [];
      return [
        {
          tipo: t.tipo,
          academiaId,
          equipoIds: [t.equipoId],
          referencia: `${t.referencia}:${t.equipoId}${t.llaves ? ':llaves' : ''}`,
          fecha: hoyLocal(ahora),
          ocurrioEn: ahora,
          actorId: evento.actorId,
          renovar: true,
        },
      ];
    });
  }

  /** Una vez al mes por cada nivel: casi se acaban, y se acabaron. */
  private async mensajesPorAcabarse(ahora: Date, academiaId?: string): Promise<Novedad[]> {
    return (await this.bolsa.porAcabarse(ahora, academiaId)).map((a) => ({
      tipo: 'whatsapp_mensajes',
      academiaId: a.academiaId,
      equipoIds: null,
      referencia: `${a.mes}:${a.nivel}`,
      fecha: hoyLocal(ahora),
      ocurrioEn: ahora,
      actorId: null,
    }));
  }

  private async armarPaquetes(filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const leidos = await this.db.db
      .select({ id: paquetesAnuncios.id, mensajes: paquetesAnuncios.mensajes })
      .from(paquetesAnuncios)
      .where(
        inArray(
          paquetesAnuncios.id,
          filas.map((f) => f.referencia),
        ),
      );
    const porId = new Map(leidos.map((p) => [p.id, p.mensajes]));

    return filas.flatMap((fila) => {
      const mensajes = porId.get(fila.referencia);
      return mensajes ? [armado(fila, textosStaff.paqueteAnuncios(mensajes))] : [];
    });
  }

  /** Deja de salir si lo volvieron a escoger, lo quitaron o el partido ya se jugó. */
  private async armarNoPuede(filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const ids = filas.map((f) => f.referencia.split(':')[0]);
    const leidos = await this.db.db.execute<{
      id: string;
      quien: string;
      equipo: string;
      partido_id: string | null;
      rival: string | null;
      fecha: string | null;
    }>(sql`
      select c.id, e.nombre as equipo, p.id as partido_id, p.rival, p.fecha::text as fecha,
        coalesce((select ac.nombre from acudientes_contacto ac
            join jugadores j on j.persona_id = ac.persona_id and j.equipo_id = c.equipo_id
            where ac.usuario_id = c.usuario_id order by ac.creado_en limit 1),
          u.nombre, 'El acudiente') as quien
      from partido_colaboradores c
      join equipos e on e.id = c.equipo_id
      join usuarios u on u.id = c.usuario_id
      left join partidos p on p.id = c.partido_id
      where c.id in ${ids} and c.no_puede_en is not null and c.retirado_en is null
        and p.estado is distinct from 'cerrado'`);
    const porId = new Map(leidos.map((l) => [l.id, l]));

    return filas.flatMap((fila) => {
      const c = porId.get(fila.referencia.split(':')[0]);
      if (!c) return [];
      const partido = c.rival && c.fecha ? { rival: c.rival, fecha: c.fecha } : null;

      return [
        armado(fila, textosStaff.noPuede(c.quien, c.equipo, partido), {
          destino: { equipoId: fila.equipoId, partidoId: c.partido_id },
        }),
      ];
    });
  }

  /** Con el saldo de hoy; no están los del mes pasado ni el que ya no es cierto. */
  private async armarMensajes(academiaId: string, filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const saldo = await this.bolsa.saldo(academiaId);
    const vigente = `${hoyLocal().slice(0, 7)}:${nivelDe(saldo)}`;

    return filas.flatMap((f) =>
      f.referencia === vigente ? [armado(f, textosStaff.whatsapp(saldo))] : [],
    );
  }

  /** Los lunes desde las 8 a. m.: lo que entró en siete días y cuántos deben. */
  private async carteraDelLunes(ahora: Date): Promise<Novedad[]> {
    const hoy = hoyLocal(ahora);
    if (new Date(`${hoy}T12:00:00Z`).getUTCDay() !== 1 || horaLocal(ahora) < HORA_CARTERA)
      return [];
    const academias = await this.db.db.execute<{ academia_id: string; entro: number }>(sql`
      select c.academia_id, coalesce(sum(p.monto) filter (
          where p.fecha >= ${sumarDias(hoy, -7)}::date and p.fecha < ${hoy}::date), 0)::int as entro
      from cuentas_cobro c left join pagos_cobro p on p.cuenta_id = c.id
      where not exists (select 1 from avisos_staff a
        where a.academia_id = c.academia_id and a.tipo = 'cartera' and a.referencia = ${hoy})
      group by c.academia_id`);
    const novedades: Novedad[] = [];
    for (const { academia_id: academiaId, entro } of academias) {
      const { pendientes } = await this.cobros.cartera(academiaId, hoy);
      const atrasados = pendientes.filter((p) => p.diasAtraso > 0).length;
      if (entro === 0 && atrasados === 0) continue;
      novedades.push({
        tipo: 'cartera',
        academiaId,
        equipoIds: null,
        referencia: hoy,
        fecha: hoy,
        ocurrioEn: ahora,
        actorId: null,
        datos: { entro, atrasados },
      });
    }

    return novedades;
  }

  /** Reparte cada novedad según los permisos de hoy. Repetirlo no agrega nada. */
  private async guardar(novedades: readonly Novedad[], ahora: Date): Promise<number> {
    if (novedades.length === 0) return 0;
    const personalDe = await this.personalDe([...new Set(novedades.map((n) => n.academiaId))]);
    const filaDe = (n: Novedad, { usuarioId, acceso }: Persona) => {
      const vieja = ahora.getTime() - n.ocurrioEn.getTime() > CADUCA_MS;
      const enElResumen = n.tipo === 'partido' && partidoVaEnElDia(acceso);

      return {
        academiaId: n.academiaId,
        usuarioId,
        tipo: n.tipo,
        referencia: n.referencia,
        equipoId: n.equipoIds?.length === 1 ? n.equipoIds[0] : null,
        fecha: n.fecha,
        datos: n.datos ?? null,
        urgente: n.urgente ?? false,
        creadoEn: ahora,
        enviarDesde: vieja || enElResumen ? null : n.urgente ? ahora : cuandoEscribir(ahora),
      };
    };
    const repartir = (lista: readonly Novedad[]) =>
      lista.flatMap((n) => {
        const alcanza = (personalDe.get(n.academiaId) ?? []).filter(({ acceso }) =>
          leLlega(acceso, n.tipo, n.equipoIds),
        );
        // Quien lo escogió ya no lleva el equipo: lo sabe quien lo lleva ahora.
        const sinDueno =
          n.tipo === 'colaborador_no_puede' &&
          !alcanza.some(({ usuarioId }) => usuarioId === n.soloPara);

        return alcanza
          .filter(
            ({ usuarioId }) =>
              usuarioId !== n.actorId &&
              usuarioId !== n.menosPara &&
              (n.soloPara === undefined || sinDueno || n.soloPara === usuarioId),
          )
          .map((p) => filaDe(n, p));
      });

    let guardados = 0;
    for (const grupo of enGrupos(repartir(novedades.filter((n) => !n.renovar)), 500)) {
      const filas = await this.db.db
        .insert(avisosStaff)
        .values(grupo)
        .onConflictDoNothing()
        .returning(PARA_SONAR);
      guardados += filas.length;
      await this.sonar(filas, ahora);
    }
    for (const grupo of enGrupos(repartir(novedades.filter((n) => n.renovar)), 500)) {
      const filas = await this.db.db
        .insert(avisosStaff)
        .values(grupo)
        .onConflictDoUpdate({
          target: [
            avisosStaff.usuarioId,
            avisosStaff.academiaId,
            avisosStaff.tipo,
            avisosStaff.referencia,
          ],
          set: {
            fecha: sql`excluded.fecha`,
            creadoEn: sql`excluded.creado_en`,
            enviarDesde: sql`excluded.enviar_desde`,
            vistoEn: null,
            intentos: 0,
            enviadoEn: null,
            mensajeId: null,
            textoHash: null,
          },
        })
        .returning(PARA_SONAR);
      guardados += filas.length;
      await this.sonar(filas, ahora, true);
    }

    return guardados;
  }

  /** El personal con acceso a cada academia, con las mismas reglas del panel. */
  private async personalDe(academiaIds: readonly string[]): Promise<Map<string, Persona[]>> {
    const [conFicha, conRol] = await Promise.all([
      this.db.db
        .selectDistinct({ usuarioId: academiaPersonal.usuarioId })
        .from(academiaPersonal)
        .where(
          and(
            inArray(academiaPersonal.academiaId, [...academiaIds]),
            eq(academiaPersonal.estado, 'activo'),
            isNotNull(academiaPersonal.usuarioId),
          ),
        ),
      this.db.db
        .selectDistinct({ usuarioId: usuariosEquipos.usuarioId })
        .from(usuariosEquipos)
        .innerJoin(equipos, eq(equipos.id, usuariosEquipos.equipoId))
        .where(inArray(equipos.academiaId, [...academiaIds])),
    ]);
    const usuarioIds = [...new Set([...conFicha, ...conRol].flatMap((f) => f.usuarioId ?? []))];
    const porAcademia = new Map<string, Persona[]>();
    for (const grupo of enGrupos(usuarioIds, EN_PARALELO)) {
      const accesos = await Promise.all(grupo.map((id) => this.acceso.academiasDe(id)));
      grupo.forEach((usuarioId, i) => {
        for (const acceso of accesos[i]) {
          const previas = porAcademia.get(acceso.academiaId) ?? [];
          porAcademia.set(acceso.academiaId, [...previas, { usuarioId, acceso }]);
        }
      });
    }

    return porAcademia;
  }

  // ------------------------------------------------------------- Telegram

  /** Manda lo que ya toca. De noche, solo lo urgente y las correcciones, que no suenan. */
  async enviarPendientes(ahora: Date = new Date()): Promise<number> {
    const registro = this.registro();
    if (!registro) return 0;
    // Reservarlos en el mismo UPDATE evita que dos corridas manden lo mismo.
    const tomados = await this.db.db
      .update(avisosStaff)
      .set({
        enviarDesde: new Date(ahora.getTime() + RESERVA_MS),
        intentos: sql`${avisosStaff.intentos} + 1`,
      })
      .where(
        and(
          lte(avisosStaff.enviarDesde, ahora),
          esDeNoche(ahora)
            ? or(eq(avisosStaff.urgente, true), isNotNull(avisosStaff.mensajeId))
            : undefined,
        ),
      )
      .returning();
    if (tomados.length === 0) return 0;

    const porPersona = new Map<string, Fila[]>();
    for (const fila of tomados) {
      const clave = `${fila.usuarioId}:${fila.academiaId}`;
      porPersona.set(clave, [...(porPersona.get(clave) ?? []), fila]);
    }
    let enviados = 0;
    for (const grupo of enGrupos([...porPersona.values()], EN_PARALELO)) {
      const salieron = await Promise.all(grupo.map((f) => this.enviarA(registro, f, ahora)));
      enviados += salieron.reduce((a, b) => a + b, 0);
    }

    return enviados;
  }

  /** Los mensajes de una persona en una academia, en el orden en que pasaron. */
  private async enviarA(registro: ChannelRegistry, filas: Fila[], ahora: Date): Promise<number> {
    const [{ usuarioId, academiaId }] = filas;
    const cerrar = (ids: string[], cambios: Partial<Fila> = {}) =>
      ids.length > 0
        ? this.db.db
            .update(avisosStaff)
            .set({ enviarDesde: null, ...cambios })
            .where(inArray(avisosStaff.id, ids))
        : Promise.resolve();
    let armados: Armado[];
    let puedeSubir: (equipoId: string | null) => boolean = () => false;
    let chatId: string | undefined;
    try {
      const [[acceso], [identidad], quiereTipo, canales] = await Promise.all([
        this.acceso
          .academiasDe(usuarioId)
          .then((todas) => todas.filter((a) => a.academiaId === academiaId)),
        this.db.db
          .select({ chatId: identidadesUsuario.canalUserId })
          .from(identidadesUsuario)
          .where(
            and(
              eq(identidadesUsuario.usuarioId, usuarioId),
              eq(identidadesUsuario.canal, 'telegram'),
            ),
          )
          .orderBy(desc(identidadesUsuario.creadoEn))
          .limit(1),
        this.loQueQuiere(usuarioId, academiaId),
        this.canales.de(usuarioId),
      ]);
      chatId = identidad?.chatId;
      const quiere = ({ tipo, mensajeId, creadoEn }: Fila) => {
        if (mensajeId) return true;
        const caduco = ahora.getTime() - creadoEn.getTime() > CADUCA_MS;

        return !caduco && canales.telegramStaff !== false && quiereTipo(tipo);
      };
      armados = acceso && chatId ? await this.armar(usuarioId, acceso, filas.filter(quiere)) : [];
      if (acceso && armados.some((a) => a.fila.tipo === 'partido')) {
        const impedimento = await this.fotosComunidad.impedimentoParaSubir(academiaId, usuarioId);
        puedeSubir = (equipoId) =>
          !impedimento && equipoId !== null && puedeStaffSubirFotoEnEquipo({ ...acceso, equipoId });
      }
      const conTexto = new Set(armados.map((a) => a.fila.id));
      await cerrar(filas.flatMap((f) => (conTexto.has(f.id) ? [] : [f.id])));
    } catch (error) {
      this.logger.warn(`No se armaron los avisos de ${usuarioId}: ${mensajeDe(error)}`);
      await cerrar(filas.flatMap((f) => (f.intentos >= MAX_INTENTOS ? [f.id] : []))).catch(
        () => undefined,
      );

      return 0;
    }

    let enviados = 0;
    for (const a of armados.sort((x, y) => x.fila.creadoEn.getTime() - y.fila.creadoEn.getTime())) {
      const { fila } = a;
      try {
        const texto = a.mensaje ?? mensajeStaff(fila.tipo, a);
        const textoHash = createHash('sha256').update(texto).digest('hex');
        // Nada que decir, o corregido sin que cambiara nada.
        if (!texto || !chatId || (fila.mensajeId && textoHash === fila.textoHash)) {
          await cerrar([fila.id]);
          continue;
        }
        const enlace = this.enlaceDe(a);
        const invita =
          fila.tipo !== 'partido'
            ? null
            : enlace && puedeSubir(a.destino.equipoId)
              ? 'subir'
              : 'ver';
        const { mensajeId } = await registro.obtener('telegram').enviar(
          { canal: 'telegram', chatId },
          {
            texto: [
              texto,
              ...(invita ? ['', TEXTO_INVITACION[invita]] : []),
              ...(fila.mensajeId ? ['Corrigieron este partido.'] : []),
            ].join('\n'),
            botones: enlace
              ? [
                  ...(invita === 'subir'
                    ? [{ id: 'subir', texto: BOTON_SUBIR_FOTOS, url: `${enlace}${ABRIR_SUBIDA}` }]
                    : []),
                  { id: 'aviso', texto: REGLAS[fila.tipo].boton, url: enlace },
                ]
              : undefined,
            ...(fila.mensajeId ? { editarMensajeId: fila.mensajeId, soloEditar: true } : {}),
          },
        );
        await cerrar([fila.id], { enviadoEn: fila.enviadoEn ?? ahora, mensajeId, textoHash });
        enviados += 1;
      } catch (error) {
        this.logger.warn(`No salió un aviso para ${usuarioId}: ${mensajeDe(error)}`);
        // Típico: bloqueó el bot. Se reintenta en la próxima corrida, con un tope.
        if (fila.intentos >= MAX_INTENTOS) await cerrar([fila.id]).catch(() => undefined);
      }
    }

    return enviados;
  }

  /** Telegram solo acepta enlaces públicos: sin `PANEL_ORIGEN` en https, va sin botón. */
  private origenPanel(): string | null {
    const origen = this.config.get('PANEL_ORIGEN')?.trim().replace(/\/+$/, '');

    return origen?.startsWith('https://') ? origen : null;
  }

  private enlaceDe(armado: Armado): string | null {
    const origen = this.origenPanel();

    return origen && `${origen}${this.rutaDe(armado)}`;
  }

  private rutaDe({ fila, destino }: Armado): string {
    const academia = `/a/${fila.academiaId}`;
    const { equipoId, partidoId, personaId } = destino;
    const equipo = `${academia}/equipos/${equipoId}`;

    switch (fila.tipo) {
      case 'denuncia':
        return `${academia}/fotos`;
      case 'solicitud_datos':
        return `${academia}/seguridad`;
      case 'familias_rojo':
        return `${academia}/retencion`;
      case 'invitacion':
        return `${academia}/campeonatos`;
      case 'acudiente':
        return `${academia}/ninos/${personaId}`;
      case 'personal':
        return `${academia}/personal`;
      case 'cartera':
        return `${academia}/cartera`;
      case 'factura':
      case 'solo_lectura':
        return `${academia}/facturacion`;
      case 'pago':
        return `${academia}/mis-pagos`;
      case 'whatsapp_mensajes':
      case 'anuncios_paquete':
        return `${academia}/comunicados`;
      case 'dia':
        return `${academia}/avisos`;
      case 'colaborador_no_puede':
        return partidoId ? `${equipo}/partidos/${partidoId}/quien` : `${equipo}/partidos/quien`;
      default:
        if (!equipoId) return academia;
        return partidoId ? `${equipo}/partidos/${partidoId}` : `${equipo}?tab=partidos`;
    }
  }

  /** Los que no apagó en esa academia; los de siempre no se apagan. */
  private async loQueQuiere(
    usuarioId: string,
    academiaId: string,
  ): Promise<(tipo: TipoAvisoStaff) => boolean> {
    const [prefs] = await this.db.db
      .select({ apagados: avisosStaffPreferencias.apagados })
      .from(avisosStaffPreferencias)
      .where(this.prefsDe(usuarioId, academiaId))
      .limit(1);

    return (tipo) => {
      const { ajuste } = REGLAS[tipo];

      return !ajuste || !prefs?.apagados.includes(ajuste);
    };
  }

  // ------------------------------------------------------ En el navegador

  private async sonar(
    filas: readonly {
      id: string;
      usuarioId: string;
      enviarDesde?: Date | null;
      urgente?: boolean;
    }[],
    ahora: Date,
    otraVez = false,
  ): Promise<void> {
    await this.push.encolar(
      'aviso_staff',
      filas.flatMap(({ id, usuarioId, enviarDesde, urgente }) =>
        // Los viejos, y los partidos de quien los recibe en el resumen, no suenan.
        enviarDesde === null ? [] : [{ referencia: id, quien: { usuarioId }, urgente }],
      ),
      { ahora, otraVez },
    );
  }

  /** Lo que dicen esos avisos en la pantalla bloqueada. */
  async armarPush(usuarioId: string, pedidos: readonly PedidoPush[]): Promise<PushArmado[]> {
    const filas = await this.db.db
      .select()
      .from(avisosStaff)
      .where(
        and(
          eq(avisosStaff.usuarioId, usuarioId),
          inArray(
            avisosStaff.id,
            pedidos.map((p) => p.referencia),
          ),
        ),
      )
      .orderBy(avisosStaff.creadoEn);
    const accesos = await this.acceso.academiasDe(usuarioId);
    const corregidos = new Set(pedidos.filter((p) => p.yaSalio).map((p) => p.referencia));
    const porAcademia = await Promise.all(
      accesos.map(async (acceso) => {
        const suyas = filas.filter((f) => f.academiaId === acceso.academiaId);
        if (suyas.length === 0) return [];
        const quiere = await this.loQueQuiere(usuarioId, acceso.academiaId);

        return this.armar(
          usuarioId,
          acceso,
          suyas.filter((f) => quiere(f.tipo)),
        );
      }),
    );

    return porAcademia.flat().flatMap((a): PushArmado[] => {
      const mensaje = a.mensaje ?? mensajeStaff(a.fila.tipo, a);
      if (!mensaje) return [];
      const { titulo, texto } = pushStaff(a.fila.tipo, a, mensaje);

      return [
        {
          referencias: [a.fila.id],
          mensajes: [
            {
              titulo: corregidos.has(a.fila.id) ? `Corregido: ${titulo}` : titulo,
              texto,
              ruta: this.rutaDe(a),
              etiqueta: `staff:${a.fila.id}`,
            },
          ],
          huella: mensaje,
        },
      ];
    });
  }

  private registro(): ChannelRegistry | null {
    try {
      return this.moduleRef.get(ChannelRegistry, { strict: false });
    } catch {
      return null;
    }
  }

  private enSegundoPlano(trabajo: Promise<unknown>): void {
    const vigilado = trabajo
      .catch((error: unknown) =>
        this.logger.error(`Fallaron los envíos al personal: ${mensajeDe(error)}`),
      )
      .finally(() => this.enCurso.delete(vigilado));
    this.enCurso.add(vigilado);
  }

  // -------------------------------------------------------------- Armado

  private async accesoDe(usuarioId: string, academiaId: string): Promise<AccesoAcademia> {
    const acceso = (await this.acceso.academiasDe(usuarioId)).find(
      (a) => a.academiaId === academiaId,
    );
    if (!acceso) throw new NotFoundException('Academia no encontrada');

    return acceso;
  }

  private suyos(usuarioId: string, academiaId: string, ahora: Date): SQL | undefined {
    return and(
      eq(avisosStaff.usuarioId, usuarioId),
      eq(avisosStaff.academiaId, academiaId),
      gt(avisosStaff.creadoEn, new Date(ahora.getTime() - DIAS_AVISOS * DIA_MS)),
    );
  }

  /**
   * Los más nuevos que todavía dicen algo. Lo resuelto sigue guardado: se salta
   * al leer, para que no le quite el puesto a algo más viejo sin atender.
   */
  private async primeros(
    usuarioId: string,
    acceso: AccesoAcademia,
    donde: SQL | undefined,
    tope: number,
  ): Promise<Armado[]> {
    const vigentes: Armado[] = [];
    for (let desde = 0; ; desde += POR_TANDA) {
      const filas = await this.db.db
        .select()
        .from(avisosStaff)
        .where(donde)
        .orderBy(desc(avisosStaff.creadoEn), desc(avisosStaff.id))
        .limit(POR_TANDA)
        .offset(desde);
      const armados = await this.armar(usuarioId, acceso, filas);
      vigentes.push(...armados.filter((a) => !a.soloTelegram));
      if (vigentes.length >= tope || filas.length < POR_TANDA) return vigentes.slice(0, tope);
    }
  }

  private prefsDe(usuarioId: string, academiaId: string): SQL | undefined {
    return and(
      eq(avisosStaffPreferencias.usuarioId, usuarioId),
      eq(avisosStaffPreferencias.academiaId, academiaId),
    );
  }

  /**
   * Lee lo que dice cada aviso con los permisos de hoy, en el mismo orden. Deja
   * afuera lo que esa persona ya no puede ver y lo que ya se resolvió.
   */
  private async armar(
    usuarioId: string,
    acceso: AccesoAcademia,
    filas: readonly Fila[],
  ): Promise<Armado[]> {
    const permitidas = filas.filter((f) =>
      leLlega(acceso, f.tipo, f.equipoId ? [f.equipoId] : null),
    );
    const de = (...tipos: TipoAvisoStaff[]) => permitidas.filter((f) => tipos.includes(f.tipo));
    const grupos = await Promise.all([
      this.armarPartidos(de('partido', 'partido_abierto')),
      this.armarTorneos(de('torneo_calendario', 'torneo_cambio', 'torneo_resultado')),
      this.armarDenuncias(usuarioId, de('denuncia')),
      this.armarRojo(acceso, de('familias_rojo')),
      this.armarSolicitudes(de('solicitud_datos')),
      this.armarInvitaciones(acceso, de('invitacion')),
      this.armarDias(usuarioId, acceso, de('dia')),
      this.armarAcudientes(acceso, de('acudiente')),
      this.armarPersonal(de('personal')),
      this.armarFacturas(de('factura', 'solo_lectura')),
      this.armarPagos(usuarioId, de('pago')),
      this.armarMensajes(acceso.academiaId, de('whatsapp_mensajes')),
      this.armarPaquetes(de('anuncios_paquete')),
      this.armarNoPuede(de('colaborador_no_puede')),
      Promise.resolve(
        de('cartera').flatMap((f) =>
          f.datos
            ? [
                armado(
                  f,
                  textosStaff.cartera({
                    entro: pesos(f.datos.entro),
                    atrasados: f.datos.atrasados,
                  }),
                ),
              ]
            : [],
        ),
      ),
    ]);
    const porId = new Map(grupos.flat().map((a) => [a.fila.id, a]));

    return permitidas.flatMap((f) => porId.get(f.id) ?? []);
  }

  private async armarPartidos(filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const [porId, hechos] = await Promise.all([
      this.partidosDe(filas.map((f) => ({ equipoId: f.equipoId, partidoId: f.referencia }))),
      this.muro.hechosDe(filas.flatMap((f) => (f.tipo === 'partido' ? [f.referencia] : []))),
    ]);
    const nombres = await this.nombresDe(
      [...hechos.values()].flatMap((h) => h.goles.flatMap((g) => g.jugadorId ?? [])),
    );

    return filas.flatMap((fila) => {
      const p = porId.get(fila.referencia);
      if (!p) return [];
      const destino = { equipoId: p.equipo.id, partidoId: p.id };
      if (fila.tipo === 'partido_abierto') {
        if (p.estado === 'cerrado') return [];
        return [
          armado(fila, textosStaff.partidoAbierto(p.equipo.nombre, p.rival, p.fecha), {
            destino,
            detalle: competenciaDe(p),
          }),
        ];
      }
      const marcador =
        p.estado === 'cerrado' ? { propio: p.marcadorPropio, rival: p.marcadorRival } : null;
      const goleadores = (hechos.get(p.id)?.goles ?? []).flatMap((g) =>
        g.jugadorId && g.tipo !== 'autogol' ? (nombres.get(g.jugadorId) ?? []) : [],
      );
      const texto = textosStaff.partido(p.equipo.nombre, p.rival, marcador, goleadores);

      return [
        armado(fila, texto, {
          marcador,
          destino,
          detalle: competenciaDe(p),
          // Mientras lo corrigen no se toca el mensaje que ya salió.
          mensaje: marcador
            ? [
                `⚽ ${p.equipo.nombre} ${marcador.propio}–${marcador.rival} ${p.rival}`,
                ...(texto.texto ? [texto.texto] : []),
              ].join('\n')
            : '',
        }),
      ];
    });
  }

  private async armarTorneos(filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const referencia = (f: Fila) => f.referencia.split(':')[0];
    const deCalendario = filas.filter((f) => f.tipo === 'torneo_calendario');
    const dePartido = filas.filter((f) => f.tipo !== 'torneo_calendario');
    const [partidosTorneo, calendarios] = await Promise.all([
      dePartido.length === 0
        ? []
        : this.db.db.execute<{
            id: string;
            torneo_id: string;
            torneo: string;
            estado: string;
            goles_local: number | null;
            goles_visitante: number | null;
            penales_local: number | null;
            penales_visitante: number | null;
            local_equipo: string | null;
            visitante_equipo: string | null;
            local: string | null;
            visitante: string | null;
            fecha: string | null;
            hora: string | null;
            lugar: string | null;
            partido_local: string | null;
            partido_visitante: string | null;
          }>(sql`
            select tp.id, t.id as torneo_id, t.nombre as torneo, tp.estado, tp.goles_local,
              tp.goles_visitante, tp.penales_local, tp.penales_visitante,
              l.equipo_id as local_equipo, v.equipo_id as visitante_equipo,
              coalesce(l.nombre_equipo, tp.etiqueta_local) as local,
              coalesce(v.nombre_equipo, tp.etiqueta_visitante) as visitante,
              tp.fecha::text as fecha, to_char(tp.hora, 'HH24:MI') as hora,
              sc.sede || ', ' || sc.cancha as lugar,
              pl.id as partido_local, pv.id as partido_visitante
            from torneo_partidos tp
            join torneo_fases f on f.id = tp.fase_id
            join torneo_categorias c on c.id = f.categoria_id
            join torneos t on t.id = c.torneo_id
            left join torneo_inscripciones l on l.id = tp.local_id
            left join torneo_inscripciones v on v.id = tp.visitante_id
            left join torneo_sedes_canchas sc on sc.id = tp.cancha_id
            left join partidos pl on pl.torneo_partido_id = tp.id and pl.equipo_id = l.equipo_id
            left join partidos pv on pv.torneo_partido_id = tp.id and pv.equipo_id = v.equipo_id
            where tp.id in (${uuids(dePartido.map(referencia))})`),
      deCalendario.length === 0
        ? []
        : this.db.db.execute<{
            id: string;
            torneo_id: string;
            torneo: string;
            partidos: number;
            primero: string | null;
          }>(sql`
            select x.id, t.id as torneo_id, t.nombre as torneo,
              count(p.id)::int as partidos,
              (array_agg(p.id order by tp.fecha, tp.hora) filter (where p.id is not null))[1] as primero
            from avisos_staff x
            join torneos t on t.id = split_part(x.referencia, ':', 1)::uuid
            left join torneo_categorias c on c.torneo_id = t.id
            left join torneo_fases f on f.categoria_id = c.id and f.estado <> 'borrador'
            left join torneo_partidos tp on tp.fase_id = f.id and tp.fecha >= x.fecha
            left join partidos p on p.torneo_partido_id = tp.id and p.equipo_id = x.equipo_id
            where x.id in (${uuids(deCalendario.map((f) => f.id))})
            group by x.id, t.id`),
    ]);
    const porTorneoPartido = new Map(partidosTorneo.map((p) => [p.id, p]));
    const porCalendario = new Map(calendarios.map((c) => [c.id, c]));
    const ladoDe = (f: Fila) => {
      const p = porTorneoPartido.get(referencia(f));
      if (!p || !f.equipoId) return null;
      const local = p.local_equipo === f.equipoId;
      if (!local && p.visitante_equipo !== f.equipoId) return null;

      return { p, local, partidoId: local ? p.partido_local : p.partido_visitante };
    };
    const [porId, nombres] = await Promise.all([
      this.partidosDe(
        deCalendario.map((f) => ({
          equipoId: f.equipoId,
          partidoId: porCalendario.get(f.id)?.primero ?? null,
        })),
      ),
      this.equiposDe(filas.flatMap((f) => f.equipoId ?? [])),
    ]);
    const cuando = (p: PartidoPanel): CuandoYDonde => ({
      fecha: p.torneo?.sinFecha ? null : p.fecha,
      hora: p.torneo?.hora ?? null,
      lugar: [p.torneo?.sede, p.torneo?.cancha].filter(Boolean).join(', ') || null,
    });

    return filas.flatMap((fila) => {
      const equipo = nombres.get(fila.equipoId ?? '') ?? '';
      if (fila.tipo === 'torneo_calendario') {
        const c = porCalendario.get(fila.id);
        const llaves = fila.referencia.endsWith(':llaves');
        const primero = c?.primero && !llaves ? porId.get(c.primero) : undefined;
        if (!c || (!primero && !llaves)) return [];
        return [
          armado(
            fila,
            textosStaff.calendario(
              c.torneo,
              equipo,
              c.partidos,
              primero ? { ...cuando(primero), rival: primero.rival } : null,
            ),
            { destino: { equipoId: fila.equipoId, torneoId: c.torneo_id } },
          ),
        ];
      }
      const lado = ladoDe(fila);
      if (!lado) return [];
      const { p, local, partidoId } = lado;
      const rival = (local ? p.visitante : p.local) ?? 'Por definir';
      const extra = {
        detalle: p.torneo,
        destino: { equipoId: fila.equipoId, partidoId, torneoId: p.torneo_id },
      };
      if (fila.tipo === 'torneo_cambio') {
        // Sin fecha, el equipo ya no tiene ese partido en su lista, pero igual se le cuenta.
        return [armado(fila, textosStaff.cambio(equipo, rival, p), extra)];
      }
      // Lo reabrieron o está en reclamo: hasta que lo aprueben no hay resultado.
      if (p.goles_local === null || p.goles_visitante === null) return [];
      if (p.estado !== 'confirmado' && p.estado !== 'walkover') return [];
      const [propio, contra] = local
        ? [p.goles_local, p.goles_visitante]
        : [p.goles_visitante, p.goles_local];
      const penales =
        p.penales_local !== null && p.penales_visitante !== null
          ? local
            ? `${p.penales_local}–${p.penales_visitante}`
            : `${p.penales_visitante}–${p.penales_local}`
          : null;

      return [
        armado(
          fila,
          textosStaff.resultadoOficial(equipo, rival, {
            propio,
            rival: contra,
            penales,
            walkover: p.estado === 'walkover',
          }),
          { ...extra, marcador: { propio, rival: contra } },
        ),
      ].map((a) => ({
        ...a,
        mensaje: `✅ ${p.torneo}\n${equipo} ${propio}–${contra} ${rival}. ${a.texto}`,
      }));
    });
  }

  private async armarDenuncias(usuarioId: string, filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const leidas = await this.db.db.execute<{
      referencia: string;
      grave: boolean;
      equipo: string;
      equipo_id: string;
      rival: string;
    }>(sql`
      select ${RONDA_DENUNCIA} as referencia, d.es_caso_grave as grave, e.nombre as equipo,
        e.id as equipo_id, p.rival
      from denuncias_foto d join fotos f on f.id = d.foto_id join equipos e on e.id = f.equipo_id
      join partidos p on p.id = f.partido_id
      where d.estado = 'pendiente' and f.subida_por is distinct from ${usuarioId}::uuid
        and d.foto_id in (${uuids(filas.map((f) => f.referencia.split(':')[0]))})
      group by d.foto_id, d.es_caso_grave, e.id, p.id`);
    const porReferencia = new Map(leidas.map((d) => [d.referencia, d]));

    return filas.flatMap((fila) => {
      const d = porReferencia.get(fila.referencia);
      return d
        ? [
            armado(fila, textosStaff.denuncia(d.equipo, d.grave), {
              destino: { equipoId: d.equipo_id },
              detalle: `Contra ${d.rival}`,
            }),
          ]
        : [];
    });
  }

  /** Las que se avisaron en esa corrida del semáforo, siguen en rojo y nadie ha contactado. */
  private async armarRojo(acceso: AccesoAcademia, filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const familias = await this.db.db.execute<{ corrida: string; equipo_ids: string[] }>(sql`
      select ${CORRIDA_ROJO} as corrida, s.equipo_ids
      from semaforo_familia s
      where s.academia_id = ${acceso.academiaId} and s.color = 'rojo'
        and ${CORRIDA_ROJO} in (${sql.join(
          filas.map((f) => sql`${f.referencia}`),
          sql`, `,
        )})
        and not exists (select 1 from seguimientos_familia g
          where g.semaforo_id = s.id and g.creado_en > s.ultimo_aviso_en)`);
    const nombres = await this.equiposDe(familias.flatMap((f) => f.equipo_ids));

    return filas.flatMap((fila) => {
      const suyas = familias.filter(
        (f) => f.corrida === fila.referencia && leLlega(acceso, 'familias_rojo', f.equipo_ids),
      );
      if (suyas.length === 0) return [];
      const porEquipo = new Map<string, number>();
      for (const id of suyas.flatMap((f) => f.equipo_ids)) {
        const nombre = nombres.get(id);
        if (nombre && leLlega(acceso, 'familias_rojo', [id])) {
          porEquipo.set(nombre, (porEquipo.get(nombre) ?? 0) + 1);
        }
      }

      return [armado(fila, textosStaff.familiasRojo(suyas.length, [...porEquipo].sort()))];
    });
  }

  private async armarSolicitudes(filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const leidas = await this.db.db.execute<{
      id: string;
      tipo: 'supresion' | 'rectificacion' | 'revocatoria';
      radicado: string;
      plazo: string;
    }>(sql`
      select id, tipo, radicado, (plazo_legal_en at time zone ${ZONA})::date::text as plazo
      from solicitudes_privacidad
      where estado in ('pendiente', 'en_revision')
        and id in (${uuids(filas.map((f) => f.referencia))})`);
    const porId = new Map(leidas.map((s) => [s.id, s]));

    return filas.flatMap((fila) => {
      const s = porId.get(fila.referencia);
      return s
        ? [
            armado(fila, textosStaff.solicitud(s.tipo, s.plazo), {
              detalle: `Radicado ${s.radicado}`,
            }),
          ]
        : [];
    });
  }

  private async armarInvitaciones(
    acceso: AccesoAcademia,
    filas: readonly Fila[],
  ): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const abiertas = await this.torneos.invitacionesPorAtender(acceso.academiaId);
    const porId = new Map(abiertas.map((i) => [i.id, i]));

    return filas.flatMap((fila) => {
      const i = porId.get(fila.referencia);
      return i
        ? [
            armado(
              fila,
              textosStaff.invitacion(
                i.torneo.nombre,
                i.motivo,
                i.categorias.map((c) => c.nombre),
                acceso.rol === 'admin',
              ),
              { detalle: i.torneo.organizador, destino: { torneoId: i.torneo.id } },
            ),
          ]
        : [];
    });
  }

  private async armarDias(
    usuarioId: string,
    acceso: AccesoAcademia,
    filas: readonly Fila[],
  ): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const mios = acceso.todosLosEquipos
      ? sql`e.academia_id = ${acceso.academiaId}`
      : acceso.equipoIds.length > 0
        ? sql`e.id in (${uuids(acceso.equipoIds)})`
        : sql`false`;
    const armados = await Promise.all(
      filas.map(async (fila): Promise<Armado[]> => {
        const { desde, hasta } = diaCompleto(fila.fecha);
        const enElDia = (c: SQL) =>
          sql`${c} > ${desde.toISOString()}::timestamptz and ${c} <= ${hasta.toISOString()}::timestamptz`;
        const [porEquipo, jugados] = await Promise.all([
          this.db.db.execute<{ nombre: string; fotos: number; reacciones: number }>(sql`
            select e.nombre,
              (select count(*)::int from fotos f where f.equipo_id = e.id and f.estado = 'visible'
                and f.subida_por is distinct from ${usuarioId}::uuid
                and ${enElDia(sql`f.creado_en`)}) as fotos,
              (select count(*)::int from reacciones r
                left join publicaciones pu on pu.id = r.publicacion_id
                left join fotos f on f.id = r.foto_id
                where coalesce(pu.equipo_id, f.equipo_id) = e.id
                  and r.usuario_id is distinct from ${usuarioId}::uuid
                  and pu.oculta_en is null and (f.id is null or f.estado = 'visible')
                  and ${enElDia(sql`r.creado_en`)}) as reacciones
            from equipos e where ${mios} order by e.nombre`),
          partidoVaEnElDia(acceso)
            ? this.db.db.execute<{
                equipo: string;
                rival: string;
                propio: number;
                contra: number;
              }>(sql`
                select e.nombre as equipo, p.rival,
                  coalesce(p.marcador_propio_confirmado, p.marcador_propio)::int as propio,
                  coalesce(p.marcador_rival_confirmado, p.marcador_rival)::int as contra
                from partidos p join equipos e on e.id = p.equipo_id
                where ${mios} and p.estado = 'cerrado' and ${sinResumir(desde)}
                  and not exists (select 1 from partidos_traidos t where t.partido_id = p.id)
                  and p.cerrado_por is distinct from ${usuarioId}::uuid
                  and p.fecha >= ${sumarDias(fila.fecha, -DIAS_PARTIDO_RECIENTE)}::date
                  and ${enElDia(sql`p.cerrado_en`)}
                order by p.cerrado_en`)
            : Promise.resolve([]),
        ]);
        const fotos = porEquipo.reduce((n, e) => n + e.fotos, 0);
        const reacciones = porEquipo.reduce((n, e) => n + e.reacciones, 0);
        if (fotos + reacciones + jugados.length === 0) return [];
        const conAlgo = porEquipo.filter((e) => e.fotos + e.reacciones > 0);

        return [
          armado(fila, textosStaff.dia(fotos, reacciones, porEquipo), {
            soloTelegram: fotos + reacciones === 0,
            mensaje: mensajeDelDiaStaff({
              donde:
                !acceso.todosLosEquipos && conAlgo.length === 1
                  ? conAlgo[0].nombre
                  : acceso.academiaNombre,
              esHoy: fila.fecha === hoyLocal(fila.creadoEn),
              partidos: jugados,
              fotos,
              reacciones,
            }),
          }),
        ];
      }),
    );

    return armados.flat();
  }

  private async armarAcudientes(acceso: AccesoAcademia, filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const leidos = await this.db.db.execute<{
      id: string;
      nombre: string;
      persona_id: string;
      nino: string;
      equipos: { id: string; nombre: string }[];
    }>(sql`
      select ac.id, ac.nombre, per.id as persona_id, per.nombre as nino,
        coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre) order by e.nombre)
          from jugadores j join equipos e on e.id = j.equipo_id
          where j.persona_id = per.id and j.activo), '[]') as equipos
      from acudientes_contacto ac join personas per on per.id = ac.persona_id
      where ac.usuario_id is not null and per.estado = 'activo'
        and per.academia_id = ${acceso.academiaId}
        and ac.id in (${uuids(filas.map((f) => f.referencia))})`);
    const porId = new Map(leidos.map((a) => [a.id, a]));

    return filas.flatMap((fila) => {
      const a = porId.get(fila.referencia);
      if (
        !a ||
        !leLlega(
          acceso,
          'acudiente',
          a.equipos.map((e) => e.id),
        )
      ) {
        return [];
      }

      return [
        armado(
          fila,
          textosStaff.acudiente(
            a.nombre,
            a.nino,
            a.equipos.map((e) => e.nombre),
          ),
          { destino: { personaId: a.persona_id } },
        ),
      ];
    });
  }

  private async armarPersonal(filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const leidos = await this.db.db
      .select({
        id: academiaPersonal.id,
        nombre: academiaPersonal.nombre,
        cargo: academiaPersonal.cargo,
      })
      .from(academiaPersonal)
      .where(
        and(
          inArray(
            academiaPersonal.id,
            filas.map((f) => f.referencia),
          ),
          eq(academiaPersonal.estado, 'activo'),
        ),
      );
    const porId = new Map(leidos.map((p) => [p.id, p]));

    return filas.flatMap((fila) => {
      const p = porId.get(fila.referencia);
      return p ? [armado(fila, textosStaff.personal(p.nombre, p.cargo))] : [];
    });
  }

  private async armarFacturas(filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const [{ academiaId }] = filas;
    const deFactura = filas.filter((f) => f.tipo === 'factura');
    const [leidas, [cuenta]] = await Promise.all([
      deFactura.length === 0
        ? []
        : this.db.db.execute<{
            id: string;
            anio: number;
            mes: number;
            total: number;
            vence: string;
            estado: string;
          }>(sql`
            select id, anio, mes, total, vence_en::text as vence, estado from facturas
            where id in (${uuids(deFactura.map((f) => f.referencia.split(':')[0]))})`),
      this.db.db.execute<{ estado: string }>(
        sql`select estado from cuentas_academia where academia_id = ${academiaId}`,
      ),
    ]);
    const porId = new Map(leidas.map((f) => [f.id, f]));

    return filas.flatMap((fila) => {
      if (fila.tipo === 'solo_lectura') {
        return cuenta?.estado === 'solo_lectura' ? [armado(fila, textosStaff.soloLectura())] : [];
      }
      const [id, cual] = fila.referencia.split(':') as [
        string,
        'nueva' | 'pagada' | 'recordatorio',
      ];
      const f = porId.get(id);
      if (!f || f.estado === 'anulada') return [];
      if (cual === 'recordatorio' && f.estado === 'pagada') return [];
      const mes = nombreMes(f.anio, f.mes);

      return [
        armado(
          fila,
          textosStaff.factura(cual, {
            mes: mes.charAt(0).toUpperCase() + mes.slice(1),
            total: pesos(f.total),
            vence: f.vence,
          }),
        ),
      ];
    });
  }

  private async armarPagos(usuarioId: string, filas: readonly Fila[]): Promise<Armado[]> {
    if (filas.length === 0) return [];
    const leidos = await this.db.db.execute<{
      id: string;
      monto: number;
      anio: number;
      mes: number;
      periodo: 0 | 1 | 2;
    }>(sql`
      select pp.id, pp.monto, l.anio, l.mes, l.periodo
      from personal_pagos pp join personal_liquidaciones l on l.id = pp.liquidacion_id
      join academia_personal ap on ap.id = l.personal_id
      where not pp.anulado and ap.usuario_id = ${usuarioId}
        and pp.id in (${uuids(filas.map((f) => f.referencia))})`);
    const porId = new Map(leidos.map((p) => [p.id, p]));

    return filas.flatMap((fila) => {
      const p = porId.get(fila.referencia);
      if (!p) return [];
      const { etiqueta } = rangoPeriodoPago(p.anio, p.mes, p.periodo);
      return [
        armado(
          fila,
          textosStaff.pago(pesos(p.monto), etiqueta.charAt(0).toLowerCase() + etiqueta.slice(1)),
        ),
      ];
    });
  }

  private async partidosDe(
    lista: readonly { equipoId: string | null; partidoId: string | null }[],
  ): Promise<Map<string, PartidoPanel>> {
    const porEquipo = new Map<string, string[]>();
    for (const { equipoId, partidoId } of lista) {
      if (!equipoId || !partidoId) continue;
      porEquipo.set(equipoId, [...(porEquipo.get(equipoId) ?? []), partidoId]);
    }
    const listas = await Promise.all(
      [...porEquipo].map(([equipoId, ids]) => this.partidosPanel.porIds(equipoId, ids)),
    );

    return new Map(listas.flat().map((p) => [p.id, p]));
  }

  private async equiposDe(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const filas = await this.db.db
      .select({ id: equipos.id, nombre: equipos.nombre })
      .from(equipos)
      .where(inArray(equipos.id, [...new Set(ids)]));

    return new Map(filas.map((f) => [f.id, f.nombre]));
  }

  private async nombresDe(jugadorIds: readonly string[]): Promise<Map<string, string>> {
    if (jugadorIds.length === 0) return new Map();
    const filas = await this.db.db.execute<{ id: string; nombre: string }>(
      sql`select id, nombre from jugadores where id in (${uuids([...new Set(jugadorIds)])})`,
    );

    return new Map(filas.map((f) => [f.id, f.nombre]));
  }
}

function armado(
  fila: Fila,
  texto: TextoAviso,
  extra: Partial<Omit<Armado, 'fila' | 'destino'>> & { destino?: Partial<Destino> } = {},
): Armado {
  return {
    marcador: null,
    detalle: null,
    ...texto,
    ...extra,
    fila,
    destino: { equipoId: null, partidoId: null, personaId: null, torneoId: null, ...extra.destino },
  };
}

const vista = ({ fila, titulo, texto, marcador, detalle, destino }: Armado): AvisoStaffVista => ({
  id: fila.id,
  tipo: fila.tipo,
  grupo: REGLAS[fila.tipo].grupo,
  nuevo: fila.vistoEn === null,
  fecha: fila.fecha,
  creadoEn: fila.creadoEn.toISOString(),
  titulo,
  texto,
  marcador,
  detalle,
  destino,
});

const competenciaDe = (p: PartidoPanel): string | null =>
  p.torneo?.nombre ?? p.competencia?.nombre ?? null;

/** Las 24 horas que cuenta el resumen de ese día. */
function diaCompleto(fecha: string): { desde: Date; hasta: Date } {
  const hasta = aLasEnPunto(fecha, HORA_RESUMEN);

  return { desde: aLasEnPunto(sumarDias(fecha, -1), HORA_RESUMEN), hasta };
}

/**
 * El partido `p` no salió en el resumen anterior. Uno reabierto cuenta si se
 * cerró por primera vez en estas 24 horas, o si en el resumen anterior todavía
 * lo estaban corrigiendo. Su primer cierre es la hora de sus avisos.
 */
const sinResumir = (desde: Date): SQL => {
  const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

  return sql`(p.reabierto_en is null or exists (select 1 from avisos_staff a
    where a.tipo = 'partido' and a.referencia = p.id::text and a.equipo_id = p.equipo_id
      and a.creado_en > ${ts(new Date(desde.getTime() - DIA_MS))}
      and (a.creado_en > ${ts(desde)} or p.reabierto_en <= ${ts(desde)})))`;
};

const uuids = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

function enGrupos<T>(lista: readonly T[], de: number): T[][] {
  return Array.from({ length: Math.ceil(lista.length / de) }, (_, i) =>
    lista.slice(i * de, (i + 1) * de),
  );
}

const mensajeDe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
