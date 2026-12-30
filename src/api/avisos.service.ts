import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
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
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { ChannelRegistry } from '../channels/channel.registry';
import {
  type AvisoArmado,
  AvisosWhatsappService,
} from '../channels/whatsapp/avisos-whatsapp.service';
import { dato, PLANTILLAS, textoDePlantilla } from '../channels/whatsapp/plantillas';
import { pushDelDia, pushDePartido } from '../comunidad/avisos-push';
import {
  BOTON_SUBIR_FOTOS,
  cuandoEscribir,
  type ContenidoAviso,
  diaPorResumir,
  esDeNoche,
  horaLocal,
  type InvitacionMuro,
  enumerar,
  mensajeDelDia,
  mensajeDeRegistrar,
  mensajeDePartido,
  type ReaccionesDeHijo,
  TEXTO_INVITACION,
  textoEnYako,
} from '../comunidad/avisos-texto';
import {
  ComunidadFotosService,
  type FotoComunidadVista,
} from '../comunidad/comunidad-fotos.service';
import { SUBIDAS_DE_NIVEL } from '../comunidad/publicaciones.service';
import { resumirAportes, resumirHechos } from '../comunidad/resumen';
import { TypedConfigService } from '../config/config.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  accesosJugador,
  acudientesContacto,
  avisos,
  avisosPreferencias,
  comunidadBloqueosGraves,
  fotos,
  identidadesUsuario,
  jugadores,
  partidoColaboradores,
  partidos,
  personas,
  publicaciones,
  reacciones,
  usuariosJugadores,
} from '../db/schema';
import { AmbitoService, type DatosAmbito } from '../estadisticas/ambito';
import { nombreLogro } from '../insignias/logros';
import { nombreNivel } from '../insignias/niveles';
import { hoyLocal, sumarDias } from '../partidos/fechas';
import { CanalesService } from '../push/canales.service';
import { type PedidoPush, type PushArmado, PushService } from '../push/push.service';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { AccesosJugadorService } from './accesos-jugador.service';
import { FamiliaService, type NinoConFichas } from './familia.service';
import { MuroService, type ReaccionRecibida } from './muro.service';
import type { PartidoPanel } from './partidos-panel';
import { PartidosPanelService } from './partidos-panel.service';

/** Los avisos se borran después de esto; los partidos y las fotos no se tocan. */
export const DIAS_AVISOS = 90;
/** Cerrar hoy un partido de hace más de esto es cargar historia: no avisa. */
export const DIAS_PARTIDO_RECIENTE = 7;
const AVISOS_POR_PAGINA = 30;
/** En la campana se lee "9+" de ahí en adelante. */
export const TOPE_CAMPANA = 10;
const MAX_INTENTOS = 3;
/** Quien toma un envío lo reserva este rato; si se cae, lo retoma la próxima corrida. */
const RESERVA_MS = 10 * 60_000;
/** Un mensaje que no pudo salir en día y medio ya no es noticia. */
const CADUCA_MS = 36 * 60 * 60_000;
const DIA_MS = 24 * 60 * 60_000;
const EN_PARALELO = 10;
/** Al cerrar un partido se guardan los niveles, y unos segundos después el aviso. */
const MARGEN_NIVEL_MS = 5 * 60_000;
/** WhatsApp no deja corregir un mensaje: va otro, a lo sumo uno por partido. */
const CORREGIDO = ':corregido';

const BOTON_DE: Record<typeof avisos.$inferSelect.tipo, string> = {
  partido: 'Ver el partido',
  registrar: 'Abrir Yako',
  fotos: 'Abrir el muro',
  reacciones: 'Abrir el muro',
};

export type Destinatario = { usuarioId: string } | { personaId: string };
type Fila = typeof avisos.$inferSelect;
type FilaNueva = typeof avisos.$inferInsert & Fila;

export interface AvisoVista {
  id: string;
  tipo: Fila['tipo'];
  /** Todavía no lo había visto. */
  nuevo: boolean;
  fecha: string;
  creadoEn: string;
  titulo: string;
  texto: string;
  /** En `partido` (marcador `null` mientras se corrige) y en `fotos`. */
  partido: {
    id: string;
    marcadorPropio: number | null;
    marcadorRival: number | null;
    competencia: string | null;
  } | null;
  /** A dónde lleva: el partido, o el muro del niño si no hay partido. */
  destino: { personaId: string; equipoId: string; jugadorId: string; partidoId: string | null };
}

interface Armado {
  fila: Fila;
  contenido: ContenidoAviso;
  partido: PartidoPanel | null;
  destino: AvisoVista['destino'];
  academiaId: string;
}

/** Se cuenta la primera vez que se cierra, y no cuando se carga historia. */
export const esNoticia = (
  partido: { fecha: string; reabiertoEn: Date | null },
  hoy: string,
): boolean =>
  !partido.reabiertoEn &&
  partido.fecha <= hoy &&
  partido.fecha >= sumarDias(hoy, -DIAS_PARTIDO_RECIENTE);

/** 7.4 → "7,4". */
const cifra = (n: number) => n.toFixed(1).replace('.', ',');

/** Un niño en uno de sus equipos. */
interface HijoEnEquipo {
  nino: NinoConFichas;
  nombre: string;
  equipoId: string;
  jugadorIds: ReadonlySet<string>;
  jugadorId: string;
}

/**
 * Los avisos de Comunidad (docs/yako-comunidad.md, sección 8): el partido que
 * terminó, y las fotos y reacciones del día. Se guardan sin texto y se arman al
 * leerlos con los permisos de ese momento, igual que el muro. A los acudientes
 * también se les escribe por Telegram; al niño y a los familiares invitados, no.
 */
@Injectable()
export class AvisosService implements OnModuleDestroy {
  private readonly logger = new Logger(AvisosService.name);
  private readonly enCurso = new Set<Promise<unknown>>();
  private readonly temporadas = new Map<string, Promise<DatosAmbito>>();

  constructor(
    private readonly db: DbService,
    private readonly moduleRef: ModuleRef,
    private readonly config: TypedConfigService,
    private readonly familia: FamiliaService,
    private readonly muro: MuroService,
    private readonly partidosPanel: PartidosPanelService,
    private readonly fotosComunidad: ComunidadFotosService,
    private readonly autorizaciones: AutorizacionesService,
    private readonly whatsapp: AvisosWhatsappService,
    private readonly ambitos: AmbitoService,
    private readonly push: PushService,
    private readonly canales: CanalesService,
    private readonly accesosJugador: AccesosJugadorService,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.terminarEnvios();
  }

  /** Espera los envíos que quedaron en segundo plano. */
  async terminarEnvios(): Promise<void> {
    await Promise.allSettled([...this.enCurso]);
  }

  // -------------------------------------------------------------- En Yako

  async listar(quien: Destinatario, antesDe?: string) {
    const leidoEn = new Date();
    const filas = await this.db.db
      .select()
      .from(avisos)
      .where(
        and(
          this.suyos(quien, leidoEn),
          antesDe
            ? sql`(${avisos.creadoEn}, ${avisos.id}) < (
                select a.creado_en, a.id from avisos a where a.id = ${antesDe})`
            : undefined,
        ),
      )
      .orderBy(desc(avisos.creadoEn), desc(avisos.id))
      .limit(AVISOS_POR_PAGINA + 1);
    const pagina = filas.slice(0, AVISOS_POR_PAGINA);
    const hijos = await this.hijosDe(quien);
    const armados = await this.armar(quien, pagina, hijos);
    const cara = 'usuarioId' in quien ? 'familia' : 'jugador';

    return {
      avisos: armados.map((a) => vista(a, cara)),
      siguiente: filas.length > pagina.length ? (pagina.at(-1)?.id ?? null) : null,
      /** Se manda en `hasta` para marcarlos vistos. */
      leidoEn: leidoEn.toISOString(),
      /** Hijos que no aparecen en el muro: de ellos solo llega lo suyo. */
      sinMuro: cara === 'familia' ? await this.sinMuro(hijos) : [],
    };
  }

  /** Cuántos no ha visto, con tope. Se arman para no contar los que ya no se pueden mostrar. */
  async sinVer(quien: Destinatario): Promise<{ sinVer: number }> {
    const filas = await this.db.db
      .select()
      .from(avisos)
      .where(and(this.suyos(quien, new Date()), isNull(avisos.vistoEn)))
      .orderBy(desc(avisos.creadoEn))
      .limit(TOPE_CAMPANA);
    if (filas.length === 0) return { sinVer: 0 };

    return { sinVer: (await this.armar(quien, filas, await this.hijosDe(quien))).length };
  }

  async marcarVistos(quien: Destinatario, hasta: Date): Promise<void> {
    await this.db.db
      .update(avisos)
      .set({ vistoEn: new Date() })
      .where(and(this.deQuien(quien), isNull(avisos.vistoEn), lte(avisos.creadoEn, hasta)));
  }

  async ajustes(usuarioId: string) {
    const [[prefs], [identidad], whatsapp, canales] = await Promise.all([
      this.db.db
        .select()
        .from(avisosPreferencias)
        .where(eq(avisosPreferencias.usuarioId, usuarioId))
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
      this.whatsapp.ajustes(usuarioId),
      this.canales.de(usuarioId),
    ]);

    return {
      telegram: { conectado: identidad !== undefined },
      partido: prefs?.telegramPartido ?? true,
      dia: prefs?.telegramDia ?? true,
      cobros: canales.cobros,
      comunicados: canales.comunicados,
      whatsapp,
    };
  }

  async guardarAjustes(
    usuarioId: string,
    {
      partido,
      dia,
      cobros,
      comunicados,
      whatsapp,
    }: {
      partido: boolean;
      dia: boolean;
      cobros?: boolean;
      comunicados?: boolean;
      whatsapp?: {
        activo?: boolean;
        partido: boolean;
        cobros: boolean;
        comunicados: boolean;
        anuncios?: boolean;
      };
    },
  ) {
    const valores = { telegramPartido: partido, telegramDia: dia, actualizadoEn: new Date() };
    await this.db.db
      .insert(avisosPreferencias)
      .values({ usuarioId, ...valores })
      .onConflictDoUpdate({ target: avisosPreferencias.usuarioId, set: valores });

    await this.canales.guardar(usuarioId, {
      ...(cobros === undefined ? {} : { cobros }),
      ...(comunicados === undefined ? {} : { comunicados }),
    });
    if (whatsapp) await this.whatsapp.guardarAjustes(usuarioId, whatsapp);

    return this.ajustes(usuarioId);
  }

  // ------------------------------------------------------------- Creación

  /**
   * Al cerrar un partido. Si ya se había avisado, es una corrección: se deja el
   * mismo aviso y se cambia el mismo mensaje. Los mensajes salen en segundo
   * plano para no demorar a quien cerró.
   */
  async alCerrarPartido(partidoId: string, ahora: Date = new Date()): Promise<void> {
    const [partido] = await this.db.db
      .select({
        equipoId: partidos.equipoId,
        fecha: partidos.fecha,
        reabiertoEn: partidos.reabiertoEn,
      })
      .from(partidos)
      .where(eq(partidos.id, partidoId))
      .limit(1);
    if (!partido) return;

    const corregidos = await this.db.db
      .update(avisos)
      .set({
        intentos: 0,
        // Editar no suena: se hace ya, aunque sea de noche.
        enviarDesde: sql`case
          when ${avisos.usuarioId} is null then null
          when ${avisos.mensajeId} is not null then ${ahora.toISOString()}::timestamptz
          when ${avisos.creadoEn} > ${new Date(ahora.getTime() - CADUCA_MS).toISOString()}::timestamptz
            then ${cuandoEscribir(ahora).toISOString()}::timestamptz
          end`,
      })
      .where(and(eq(avisos.partidoId, partidoId), eq(avisos.tipo, 'partido')))
      .returning({ id: avisos.id, usuarioId: avisos.usuarioId, personaId: avisos.personaId });

    let porAvisar = corregidos;
    if (corregidos.length === 0) {
      const hoy = hoyLocal(ahora);
      // Un partido de antes de que hubiera avisos se corrige sin avisar.
      if (!esNoticia(partido, hoy)) return;
      const quienes = await this.destinatarios({ equipoId: partido.equipoId });
      if (quienes.length === 0) return;
      porAvisar = await this.db.db
        .insert(avisos)
        .values(
          quienes.map((quien) => ({
            tipo: 'partido' as const,
            ...quien,
            equipoId: partido.equipoId,
            partidoId,
            fecha: partido.fecha,
            creadoEn: ahora,
            enviarDesde: 'usuarioId' in quien ? cuandoEscribir(ahora) : null,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: avisos.id, usuarioId: avisos.usuarioId, personaId: avisos.personaId });
    }
    await this.sonar(porAvisar, { ahora });

    this.enSegundoPlano(this.enviarPendientes(ahora, partidoId));
  }

  /**
   * El entrenador lo escogió para registrar un partido, o los de la temporada si
   * no hay partido. Volver a escogerlo después de quitarlo lo avisa otra vez. Va en
   * la transacción que lo escoge: o quedan las dos cosas, o ninguna.
   */
  async apuntarEscogido(
    tx: EjecutorDb,
    quien: { usuarioId: string; equipoId: string; partidoId: string | null },
    ahora: Date = new Date(),
  ): Promise<void> {
    const nuevo = { fecha: hoyLocal(ahora), creadoEn: ahora, enviarDesde: cuandoEscribir(ahora) };
    const guardado = await tx
      .insert(avisos)
      .values({ tipo: 'registrar', ...quien, ...nuevo })
      .onConflictDoUpdate({
        ...(quien.partidoId
          ? {
              target: [avisos.usuarioId, avisos.partidoId],
              targetWhere: sql`tipo not in ('partido', 'fotos', 'reacciones') and partido_id is not null`,
            }
          : {
              target: [avisos.usuarioId, avisos.equipoId],
              targetWhere: sql`partido_id is null and equipo_id is not null`,
            }),
        set: {
          ...nuevo,
          vistoEn: null,
          intentos: 0,
          enviadoEn: null,
          mensajeId: null,
          textoHash: null,
        },
      })
      .returning({ id: avisos.id, usuarioId: avisos.usuarioId, personaId: avisos.personaId });
    await this.sonar(guardado, { ahora, otraVez: true, tx });
  }

  /** Envía ya lo que esté listo, sin hacer esperar a quien lo pidió. */
  enviarYa(): void {
    this.enSegundoPlano(this.enviarPendientes(new Date()));
  }

  /**
   * Los avisos de las 7 p. m.: fotos y reacciones de las últimas 24 horas. Cada
   * quien los recibe de una sola vez, así que repetirlo no agrega nada.
   */
  async crearDelDia(ahora: Date = new Date()): Promise<number> {
    const dia = diaPorResumir(ahora);
    if (!dia) return 0;
    const candidatos = await this.conNovedades(dia);
    if (candidatos.length === 0) return 0;

    let creados = 0;
    let fallidos = 0;
    for (const grupo of enGrupos(candidatos, EN_PARALELO)) {
      await Promise.all(
        grupo.map(async ({ quien, partidos: conFotos, reacciones: huboReacciones }) => {
          try {
            const base = { fecha: dia.fecha, desde: dia.desde, hasta: dia.hasta, creadoEn: ahora };
            const filas = [
              ...conFotos.map((p) => nueva({ ...base, ...quien, ...p, tipo: 'fotos' })),
              ...(huboReacciones ? [nueva({ ...base, ...quien, tipo: 'reacciones' })] : []),
            ];
            // Solo queda lo que esa persona puede ver y no hizo ella misma.
            const armados = await this.armar(quien, filas, await this.hijosDe(quien));
            if (armados.length === 0) return;
            const insertados = await this.db.db
              .insert(avisos)
              .values(
                armados.map((a) => ({
                  ...a.fila,
                  enviarDesde: 'usuarioId' in quien ? cuandoEscribir(ahora) : null,
                })),
              )
              .onConflictDoNothing()
              .returning({
                id: avisos.id,
                usuarioId: avisos.usuarioId,
                personaId: avisos.personaId,
              });
            await this.sonar(insertados, { ahora });
            creados += insertados.length;
          } catch (error) {
            fallidos += 1;
            this.logger.error(`No se pudo armar un resumen del día: ${mensajeDe(error)}`);
          }
        }),
      );
    }
    if (fallidos > 0) throw new Error(`Fallaron ${fallidos} resúmenes del día`);

    return creados;
  }

  /** Tarea diaria. */
  async borrarVencidos(ahora: Date = new Date()): Promise<number> {
    const borrados = await this.db.db
      .delete(avisos)
      .where(lt(avisos.creadoEn, new Date(ahora.getTime() - DIAS_AVISOS * DIA_MS)))
      .returning({ id: avisos.id });

    return borrados.length;
  }

  /** Quién tiene algo de ese día, sin mirar todavía los permisos ni repetir a quien ya lo recibió. */
  private async conNovedades(dia: { fecha: string; desde: Date; hasta: Date }) {
    const enElDia = (columna: typeof fotos.creadoEn | typeof reacciones.creadoEn) =>
      and(gt(columna, dia.desde), lte(columna, dia.hasta));
    const [conFotos, conReacciones] = await Promise.all([
      this.db.db
        .selectDistinct({ partidoId: fotos.partidoId, equipoId: fotos.equipoId })
        .from(fotos)
        .where(and(eq(fotos.estado, 'visible'), enElDia(fotos.creadoEn))),
      this.db.db
        .selectDistinct({
          jugadorId: sql<string>`coalesce(${publicaciones.jugadorId}, ${fotos.jugadorId})`,
        })
        .from(reacciones)
        .leftJoin(publicaciones, eq(publicaciones.id, reacciones.publicacionId))
        .leftJoin(fotos, eq(fotos.id, reacciones.fotoId))
        .where(
          and(
            enElDia(reacciones.creadoEn),
            or(isNotNull(publicaciones.jugadorId), isNotNull(fotos.jugadorId)),
          ),
        ),
    ]);

    const porQuien = new Map<
      string,
      {
        quien: Destinatario;
        partidos: { partidoId: string; equipoId: string }[];
        reacciones: boolean;
      }
    >();
    const de = (quien: Destinatario) => {
      const clave = JSON.stringify(quien);
      const previo = porQuien.get(clave) ?? { quien, partidos: [], reacciones: false };
      porQuien.set(clave, previo);
      return previo;
    };
    for (const partido of conFotos) {
      for (const quien of await this.destinatarios({ equipoId: partido.equipoId })) {
        de(quien).partidos.push(partido);
      }
    }
    if (conReacciones.length > 0) {
      const quienes = await this.destinatarios({
        jugadorIds: conReacciones.map((r) => r.jugadorId),
      });
      for (const quien of quienes) de(quien).reacciones = true;
    }
    if (porQuien.size === 0) return [];

    const yaTienen = await this.db.db
      .selectDistinct({ usuarioId: avisos.usuarioId, personaId: avisos.personaId })
      .from(avisos)
      .where(and(eq(avisos.fecha, dia.fecha), inArray(avisos.tipo, ['fotos', 'reacciones'])));
    for (const { usuarioId, personaId } of yaTienen) {
      if (usuarioId) porQuien.delete(JSON.stringify({ usuarioId }));
      if (personaId) porQuien.delete(JSON.stringify({ personaId }));
    }

    return [...porQuien.values()];
  }

  /** Los acudientes de esos niños, y los niños que entran a Yako con su propio acceso. */
  private async destinatarios(
    de: { equipoId: string } | { jugadorIds: readonly string[] },
  ): Promise<Destinatario[]> {
    const activos = and(
      'equipoId' in de
        ? eq(jugadores.equipoId, de.equipoId)
        : inArray(jugadores.id, [...de.jugadorIds]),
      eq(jugadores.activo, true),
      eq(personas.estado, 'activo'),
    );
    const [porFicha, porContacto, ninos] = await Promise.all([
      this.db.db
        .selectDistinct({ id: usuariosJugadores.usuarioId })
        .from(jugadores)
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .innerJoin(usuariosJugadores, eq(usuariosJugadores.jugadorId, jugadores.id))
        .where(activos),
      this.db.db
        .selectDistinct({ id: acudientesContacto.usuarioId })
        .from(jugadores)
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .innerJoin(acudientesContacto, eq(acudientesContacto.personaId, personas.id))
        .where(activos),
      this.db.db
        .selectDistinct({ id: personas.id })
        .from(jugadores)
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .innerJoin(accesosJugador, eq(accesosJugador.personaId, personas.id))
        .where(
          and(activos, isNotNull(accesosJugador.canjeadoEn), isNull(accesosJugador.revocadoEn)),
        ),
    ]);
    const adultos = new Set([...porFicha, ...porContacto].flatMap((f) => f.id ?? []));

    return [
      ...[...adultos].map((usuarioId) => ({ usuarioId })),
      ...ninos.map((n) => ({ personaId: n.id })),
    ];
  }

  // ------------------------------------------------------------- Telegram

  /**
   * Manda lo que ya toca, de a un mensaje por partido y uno por día. De noche
   * solo corrige mensajes que ya existen, que no suenan.
   */
  async enviarPendientes(ahora: Date = new Date(), partidoId?: string): Promise<number> {
    const registro = this.registro();
    if (!registro) return 0;
    // Reservarlos en el mismo UPDATE evita que dos corridas manden lo mismo.
    const tomados = await this.db.db
      .update(avisos)
      .set({
        enviarDesde: new Date(ahora.getTime() + RESERVA_MS),
        intentos: sql`${avisos.intentos} + 1`,
      })
      .where(
        and(
          lte(avisos.enviarDesde, ahora),
          isNotNull(avisos.usuarioId),
          esDeNoche(ahora) ? isNotNull(avisos.mensajeId) : undefined,
          partidoId ? and(eq(avisos.partidoId, partidoId), eq(avisos.tipo, 'partido')) : undefined,
        ),
      )
      .returning();
    if (tomados.length === 0) return 0;

    const mensajes = new Map<string, { usuarioId: string; filas: Fila[] }>();
    for (const fila of tomados) {
      if (!fila.usuarioId) continue;
      const clave = ['partido', 'registrar'].includes(fila.tipo)
        ? fila.id
        : `${fila.usuarioId}:${fila.fecha}`;
      const previo = mensajes.get(clave) ?? { usuarioId: fila.usuarioId, filas: [] };
      previo.filas.push(fila);
      mensajes.set(clave, previo);
    }
    const lista = [...mensajes.values()];
    const usuarioIds = lista.map((m) => m.usuarioId);
    const [permitidos, porWhatsapp, canales] = await Promise.all([
      this.quienesReciben(usuarioIds),
      this.whatsapp.quienesReciben(usuarioIds, 'partido'),
      this.canales.deVarios(usuarioIds),
    ]);
    const enviarMensaje = async ({ usuarioId, filas }: { usuarioId: string; filas: Fila[] }) => {
      const enTelegram = () =>
        this.enviarUno(registro, usuarioId, filas, permitidos.get(usuarioId), ahora);
      const [primera] = filas;
      if (primera.tipo !== 'partido' || !porWhatsapp.has(usuarioId)) return enTelegram();
      // Escogió los dos: también se corrige en los dos.
      if (canales(usuarioId).telegram) {
        const salio = await this.pasarAWhatsapp(usuarioId, primera, ahora, {
          sigueEnTelegram: true,
        });
        return (await enTelegram()) || salio;
      }
      // El que ya está en Telegram se corrige allá.
      return primera.mensajeId ? enTelegram() : this.pasarAWhatsapp(usuarioId, primera, ahora);
    };

    let enviados = 0;
    for (const grupo of enGrupos(lista, EN_PARALELO)) {
      const salieron = await Promise.all(grupo.map(enviarMensaje));
      enviados += salieron.filter(Boolean).length;
    }

    return enviados;
  }

  // ------------------------------------------------------------- WhatsApp

  /** Lo deja en la cola de WhatsApp, que lo arma al salir (`armarWhatsapp`). */
  private async pasarAWhatsapp(
    usuarioId: string,
    fila: Fila,
    ahora: Date,
    { sigueEnTelegram = false } = {},
  ): Promise<boolean> {
    const cerrar = (cambios: Partial<Fila> = {}) =>
      this.db.db
        .update(avisos)
        .set({ enviarDesde: null, ...cambios })
        .where(eq(avisos.id, fila.id));
    try {
      const armados = await this.armar({ usuarioId }, [fila], await this.hijosDe({ usuarioId }));
      const base = this.textoDe(armados, fila, ahora, { corregido: false, muro: null });
      const caduco = ahora.getTime() - fila.creadoEn.getTime() > CADUCA_MS;
      const [armado] = armados;
      const partidoId = fila.partidoId;
      if (!base || caduco || !armado || !partidoId) {
        await cerrar();
        return false;
      }
      const textoHash = createHash('sha256').update(base).digest('hex');
      const yaLoTiene = await this.whatsapp.yaSalio(usuarioId, 'partido', partidoId);
      if (!yaLoTiene || textoHash !== fila.textoHash) {
        const { academiaId } = armado;
        const referencia = yaLoTiene ? `${partidoId}${CORREGIDO}` : partidoId;
        await this.whatsapp.encolar(
          [{ usuarioId, academiaId, tipo: 'partido', referencia }],
          ahora,
        );
      }
      // Si también va por Telegram, allá se cierra: un fallo se reintenta sin repetir este.
      await cerrar({
        textoHash,
        ...(sigueEnTelegram ? { enviarDesde: fila.enviarDesde } : { intentos: 0 }),
      });

      return true;
    } catch (error) {
      this.logger.warn(`No pasó un aviso a WhatsApp para ${usuarioId}: ${mensajeDe(error)}`);
      if (fila.intentos >= MAX_INTENTOS) await cerrar().catch(() => undefined);

      return false;
    }
  }

  /** La nota de quienes jugaron, con su promedio de la temporada. */
  private async notasDe(partido: PartidoPanel, hijos: readonly HijoEnEquipo[]) {
    const { filas, porPartido } = await this.temporadaDe(
      partido.equipo.id,
      Number(partido.fecha.slice(0, 4)),
    );
    const notas = porPartido.find((r) => r.partidoId === partido.id)?.notas ?? [];

    return hijos.flatMap((h) => {
      const nota = notas.find((n) => h.jugadorIds.has(n.jugadorId))?.nota;
      const promedio = filas.find((f) => h.jugadorIds.has(f.jugadorId))?.promedio;

      return nota === undefined || promedio === undefined || promedio === null
        ? []
        : [{ nombre: h.nombre, personaId: h.nino.personaId, nota, promedio }];
    });
  }

  /** Al terminar un partido la piden todas sus familias a la vez: se calcula una sola. */
  private temporadaDe(equipoId: string, temporada: number): Promise<DatosAmbito> {
    const clave = `${equipoId}:${temporada}`;
    const enCurso = this.temporadas.get(clave);
    if (enCurso) return enCurso;
    const datos = this.ambitos
      .datosDe(equipoId, temporada, { tipo: 'temporada' })
      .finally(() => this.temporadas.delete(clave));
    this.temporadas.set(clave, datos);

    return datos;
  }

  /** Lo que dice el aviso de cada partido al salir por WhatsApp. */
  async armarWhatsapp(
    usuarioId: string,
    referencias: readonly string[],
    ahora: Date = new Date(),
  ): Promise<AvisoArmado[]> {
    const pedidos = new Map(referencias.map((r) => [r.replace(CORREGIDO, ''), r]));
    const filas = await this.db.db
      .select()
      .from(avisos)
      .where(
        and(
          eq(avisos.usuarioId, usuarioId),
          eq(avisos.tipo, 'partido'),
          inArray(avisos.partidoId, [...pedidos.keys()]),
        ),
      );
    const hijos = await this.hijosDe({ usuarioId });
    const armados = await this.armar({ usuarioId }, filas, hijos);

    return Promise.all(
      armados.flatMap((armado) => {
        const { fila, contenido, partido } = armado;
        const referencia = pedidos.get(partido?.id ?? '');
        if (contenido.tipo !== 'partido' || !contenido.marcador || !partido || !referencia) {
          return [];
        }
        const { equipo, rival, marcador, hijos: suyos } = contenido;
        const corregido = referencia.endsWith(CORREGIDO);

        return [
          (async (): Promise<AvisoArmado> => {
            const enEquipo = hijos.filter((h) => h.equipoId === fila.equipoId);
            const [muro, notas] = await Promise.all([
              this.muroPara(usuarioId, fila.equipoId, hijos),
              this.notasDe(partido, enEquipo),
            ]);
            const plantilla = notas.length > 0 ? 'partido' : 'partido_sin_nota';
            const parametros = [
              enumerar(suyos.map((h) => h.nombre)),
              `${equipo} ${marcador.propio}–${marcador.rival} ${rival}${corregido ? ' (corregido)' : ''}`,
              ...(notas.length > 0
                ? [
                    enumerar(notas.map((n) => n.nombre)),
                    enumerar(notas.map((n) => cifra(n.nota))),
                    enumerar(notas.map((n) => cifra(n.promedio))),
                  ]
                : []),
            ].map((p) => dato(p));
            const deQuien = notas[0]?.personaId ?? armado.destino.personaId;
            const ruta = `${deQuien}/partidos/${partido.id}`;
            const { boton, url } = PLANTILLAS[plantilla];
            const enMuro = muro ? this.enlaceDe([armado], 'partido', muro.personaId) : null;
            // El botón ya abre el partido: solo se invita a lo que se hace en el muro.
            const invita =
              enMuro && muro && muro.invita !== 'ver'
                ? `\n\n${TEXTO_INVITACION[muro.invita]}\n${muro.invita === 'subir' ? `${enMuro}/subir` : enMuro}`
                : '';

            return {
              referencias: [referencia],
              normal: {
                texto: textoDePlantilla(plantilla, parametros) + invita,
                botones: [{ id: 'aviso', texto: boton, url: url?.replace('{{1}}', ruta) }],
              },
              plantilla,
              enlace: ruta,
              parametros,
              telegram: () => this.devolverATelegram(usuarioId, fila, ahora),
            };
          })(),
        ];
      }),
    );
  }

  /** Por WhatsApp no se pudo: sale como a los demás, si tiene Telegram y lo quiere. */
  private async devolverATelegram(usuarioId: string, fila: Fila, ahora: Date): Promise<boolean> {
    const registro = this.registro();
    if (!registro) return false;
    const destino = (await this.quienesReciben([usuarioId])).get(usuarioId);

    return this.enviarUno(registro, usuarioId, [fila], destino, ahora);
  }

  private async enviarUno(
    registro: ChannelRegistry,
    usuarioId: string,
    filas: Fila[],
    destino: DestinoTelegram | undefined,
    ahora: Date,
  ): Promise<boolean> {
    const [primera] = filas;
    const ids = filas.map((f) => f.id);
    const cerrar = (cambios: Partial<Fila> = {}) =>
      this.db.db
        .update(avisos)
        .set({ enviarDesde: null, ...cambios })
        .where(inArray(avisos.id, ids));
    const editar = primera.mensajeId;

    try {
      // Se lo pidieron a esa persona: llega aunque haya apagado los demás.
      const quiere =
        destino?.telegram &&
        (primera.tipo === 'registrar' ||
          (primera.tipo === 'partido' ? destino.partido : destino.dia));
      const caduco = ahora.getTime() - primera.creadoEn.getTime() > CADUCA_MS;
      // Corregir un mensaje que ya tiene no depende de sus ajustes.
      if (!destino || (!editar && (!quiere || caduco))) {
        await cerrar();
        return false;
      }

      const quien = { usuarioId };
      const hijos = await this.hijosDe(quien);
      const armados = await this.armar(quien, filas, hijos);
      // La huella es solo de lo que pasó: que cambie un permiso no corrige el mensaje.
      const base = this.textoDe(armados, primera, ahora, { corregido: false, muro: null });
      const textoHash = createHash('sha256').update(base).digest('hex');
      // Sin nada que decir, en corrección, o corregido sin que cambiara nada.
      if (!base || (editar && textoHash === primera.textoHash)) {
        await cerrar();
        return false;
      }

      const muro =
        primera.tipo === 'partido' ? await this.muroPara(usuarioId, primera.equipoId, hijos) : null;
      const enlace = this.enlaceDe(armados, primera.tipo, muro?.personaId);
      const invita = muro?.invita === 'subir' && !enlace ? 'ver' : (muro?.invita ?? null);
      const { mensajeId } = await registro.obtener('telegram').enviar(
        { canal: 'telegram', chatId: destino.chatId },
        {
          texto: this.textoDe(armados, primera, ahora, {
            corregido: Boolean(editar),
            muro: invita,
          }),
          botones: enlace
            ? [
                ...(invita === 'subir'
                  ? [{ id: 'subir', texto: BOTON_SUBIR_FOTOS, url: `${enlace}/subir` }]
                  : []),
                {
                  id: 'aviso',
                  texto: BOTON_DE[primera.tipo],
                  url: enlace,
                },
                ...(primera.tipo === 'registrar'
                  ? [{ id: 'no-puedo', texto: 'No puedo', url: this.enlaceNoPuedo() }]
                  : []),
              ]
            : undefined,
          ...(editar ? { editarMensajeId: editar, soloEditar: true } : {}),
        },
      );
      await cerrar({ enviadoEn: primera.enviadoEn ?? ahora, mensajeId, textoHash, intentos: 0 });

      return true;
    } catch (error) {
      this.logger.warn(`No salió un aviso para ${usuarioId}: ${mensajeDe(error)}`);
      // Típico: bloqueó el bot. Se reintenta en la próxima corrida, con un tope.
      if (primera.intentos >= MAX_INTENTOS) await cerrar().catch(() => undefined);

      return false;
    }
  }

  /**
   * Al que cerró no se le ofrece dos veces: si su mensaje de familia ya lleva el
   * botón de subir fotos, sobra el del chat.
   */
  async leInvitaASubir(usuarioId: string, partidoId: string): Promise<boolean> {
    const [aviso] = await this.db.db
      .select({ equipoId: avisos.equipoId })
      .from(avisos)
      .where(
        and(
          eq(avisos.usuarioId, usuarioId),
          eq(avisos.partidoId, partidoId),
          eq(avisos.tipo, 'partido'),
        ),
      )
      .limit(1);
    const [destino, porWhatsapp] = await Promise.all([
      this.quienesReciben([usuarioId]).then((m) => m.get(usuarioId)),
      this.whatsapp.quienesReciben([usuarioId], 'partido'),
    ]);
    if (!aviso || !destino?.telegram || !destino.partido) return false;
    if (porWhatsapp.has(usuarioId) && !(await this.canales.de(usuarioId)).telegram) return false;
    const muro = await this.muroPara(usuarioId, aviso.equipoId, await this.hijosDe({ usuarioId }));

    return muro?.invita === 'subir';
  }

  /** Qué se le ofrece del muro de ese equipo, y con cuál de sus hijos entra. */
  private async muroPara(
    usuarioId: string,
    equipoId: string | null,
    hijos: readonly HijoEnEquipo[],
  ): Promise<{ invita: InvitacionMuro; personaId?: string } | null> {
    const suyos = hijos.filter((h) => h.equipoId === equipoId);
    if (suyos.length === 0) return null;
    const { academiaId } = suyos[0].nino;
    const estados = await this.autorizaciones.estadoMuro(
      academiaId,
      suyos.map((h) => h.nino.personaId),
    );
    const con = (estado: 'autorizada' | 'falta') =>
      suyos.find((h) => estados.get(h.nino.personaId)?.estado === estado)?.nino.personaId;
    const personaId = con('autorizada');
    if (!personaId) return con('falta') ? { invita: 'autorizar' } : null;
    const impedimento = await this.fotosComunidad.impedimentoParaSubir(academiaId, usuarioId);

    return { invita: impedimento ? 'ver' : 'subir', personaId };
  }

  private textoDe(
    armados: readonly Armado[],
    fila: Fila,
    ahora: Date,
    opciones: { corregido: boolean; muro: InvitacionMuro | null },
  ): string {
    const contenidos = armados.map((a) => a.contenido);
    const [primero] = contenidos;
    if (!primero) return '';
    if (primero.tipo === 'registrar') return mensajeDeRegistrar(primero);
    if (primero.tipo !== 'partido') {
      return mensajeDelDia(contenidos, fila.fecha === hoyLocal(ahora));
    }
    // Al corregirlo después, el mensaje sigue diciendo "Anoche" si así salió.
    const salio = hoyLocal(fila.enviadoEn ?? ahora);
    const cerroTarde = esDeNoche(fila.creadoEn) || horaLocal(fila.creadoEn) === 20;

    return mensajeDePartido(primero, {
      anoche: cerroTarde && salio === sumarDias(fila.fecha, 1),
      ...opciones,
    });
  }

  /** Telegram solo acepta enlaces públicos: sin `PANEL_ORIGEN` en https, va sin botón. */
  private origenPanel(): string | null {
    const origen = this.config.get('PANEL_ORIGEN')?.trim().replace(/\/+$/, '');

    return origen?.startsWith('https://') ? origen : null;
  }

  /** Donde está el botón «No puedo». */
  private enlaceNoPuedo(): string {
    return `${this.origenPanel()}/familia/avisos`;
  }

  private enlaceDe(
    armados: readonly Armado[],
    tipo: Fila['tipo'],
    personaId?: string,
  ): string | null {
    const origen = this.origenPanel();

    return origen && `${origen}${rutaDe(armados[0], tipo, 'familia', personaId)}`;
  }

  // ------------------------------------------------------ En el navegador

  private async sonar(
    filas: readonly { id: string; usuarioId: string | null; personaId: string | null }[],
    opciones: { ahora: Date; otraVez?: boolean; tx?: EjecutorDb },
  ): Promise<void> {
    await this.push.encolar(
      'aviso',
      filas.map(({ id, usuarioId, personaId }) => ({
        referencia: id,
        quien: usuarioId ? { usuarioId } : { personaId: personaId ?? '' },
      })),
      opciones,
    );
  }

  /** Lo que dicen esos avisos en la pantalla bloqueada. Lo del día va junto. */
  async armarPush(quien: Destinatario, pedidos: readonly PedidoPush[]): Promise<PushArmado[]> {
    const esAdulto = 'usuarioId' in quien;
    if (!esAdulto && !(await this.accesosJugador.tieneVigente(quien.personaId))) return [];
    const ids = pedidos.map((p) => p.referencia);
    const [filas, [prefs]] = await Promise.all([
      this.db.db
        .select()
        .from(avisos)
        .where(and(this.deQuien(quien), inArray(avisos.id, ids)))
        .orderBy(avisos.creadoEn),
      esAdulto
        ? this.db.db
            .select()
            .from(avisosPreferencias)
            .where(eq(avisosPreferencias.usuarioId, quien.usuarioId))
        : Promise.resolve([]),
    ]);
    const quiere = ({ tipo }: Fila) =>
      tipo === 'registrar' ||
      ((tipo === 'partido' ? prefs?.telegramPartido : prefs?.telegramDia) ?? true);
    const cara = esAdulto ? 'familia' : 'jugador';
    const armados = await this.armar(quien, filas.filter(quiere), await this.hijosDe(quien));
    const corregidos = new Set(pedidos.filter((p) => p.yaSalio).map((p) => p.referencia));
    const sueltos = armados.flatMap((a): PushArmado[] => {
      const { fila, contenido } = a;
      const comun = { ruta: rutaDe(a, fila.tipo, cara), etiqueta: `aviso:${fila.id}` };
      if (contenido.tipo === 'registrar') {
        const { titulo, texto } = textoEnYako(contenido, 'familia');
        return [{ referencias: [fila.id], mensajes: [{ titulo, texto, ...comun }] }];
      }
      if (contenido.tipo !== 'partido') return [];

      return [
        {
          referencias: [fila.id],
          mensajes: pushDePartido(contenido, cara, corregidos.has(fila.id)).map((m, i) => ({
            ...m,
            ...comun,
            etiqueta: i === 0 ? comun.etiqueta : `${comun.etiqueta}:${i}`,
          })),
          // Lo mismo que mira Telegram: que cambie quién marcó también es noticia.
          huella: mensajeDePartido(contenido, { anoche: false, corregido: false }),
        },
      ];
    });
    const porDia = new Map<string, Armado[]>();
    for (const a of armados.filter(({ fila }) => ['fotos', 'reacciones'].includes(fila.tipo))) {
      porDia.set(a.fila.fecha, [...(porDia.get(a.fila.fecha) ?? []), a]);
    }

    return [
      ...sueltos,
      ...[...porDia].flatMap(([fecha, lista]): PushArmado[] => {
        const texto = pushDelDia(
          lista.map((a) => a.contenido),
          cara,
        );
        return texto
          ? [
              {
                referencias: lista.map((a) => a.fila.id),
                mensajes: [
                  { ...texto, ruta: rutaDe(lista[0], 'fotos', cara), etiqueta: `dia:${fecha}` },
                ],
              },
            ]
          : [];
      }),
    ];
  }

  /** El chat privado y los gustos de cada quien; no están los que no pueden recibir. */
  private async quienesReciben(usuarioIds: readonly string[]) {
    const canales = await this.canales.deVarios(usuarioIds);
    const filas = await this.db.db
      .select({
        usuarioId: identidadesUsuario.usuarioId,
        chatId: identidadesUsuario.canalUserId,
        partido: avisosPreferencias.telegramPartido,
        dia: avisosPreferencias.telegramDia,
      })
      .from(identidadesUsuario)
      .leftJoin(avisosPreferencias, eq(avisosPreferencias.usuarioId, identidadesUsuario.usuarioId))
      .where(
        and(
          eq(identidadesUsuario.canal, 'telegram'),
          inArray(identidadesUsuario.usuarioId, [...new Set(usuarioIds)]),
          notInArray(
            identidadesUsuario.usuarioId,
            this.db.db
              .select({ id: comunidadBloqueosGraves.usuarioId })
              .from(comunidadBloqueosGraves)
              .where(isNull(comunidadBloqueosGraves.levantadoEn)),
          ),
        ),
      )
      .orderBy(identidadesUsuario.creadoEn);

    return new Map(
      filas.map((f): [string, DestinoTelegram] => [
        f.usuarioId,
        {
          chatId: f.chatId,
          telegram: canales(f.usuarioId).telegram !== false,
          partido: f.partido ?? true,
          dia: f.dia ?? true,
        },
      ]),
    );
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
        this.logger.error(`Fallaron los envíos de un partido: ${mensajeDe(error)}`),
      )
      .finally(() => this.enCurso.delete(vigilado));
    this.enCurso.add(vigilado);
  }

  // -------------------------------------------------------------- Armado

  private suyos(quien: Destinatario, ahora: Date): SQL | undefined {
    return and(
      this.deQuien(quien),
      gt(avisos.creadoEn, new Date(ahora.getTime() - DIAS_AVISOS * DIA_MS)),
    );
  }

  private deQuien(quien: Destinatario): SQL {
    return 'usuarioId' in quien
      ? eq(avisos.usuarioId, quien.usuarioId)
      : eq(avisos.personaId, quien.personaId);
  }

  private async hijosDe(quien: Destinatario): Promise<HijoEnEquipo[]> {
    const ninos =
      'usuarioId' in quien
        ? await this.familia.ninosDe(quien.usuarioId)
        : [await this.familia.ninoActivo(quien.personaId)].filter((n) => n !== null);

    return ninos.flatMap((nino) =>
      nino.equipos.map((equipo) => {
        const fichas = nino.fichas.filter((f) => f.equipoId === equipo.id);

        return {
          nino,
          nombre: nino.nombre.trim().split(/\s+/)[0],
          equipoId: equipo.id,
          jugadorIds: new Set(fichas.map((f) => f.jugadorId)),
          jugadorId: fichas[0].jugadorId,
        };
      }),
    );
  }

  private async sinMuro(hijos: readonly HijoEnEquipo[]) {
    const autorizados = await this.conMuro(hijos);
    const apagados = new Map(
      hijos
        .filter((h) => !autorizados.has(h.nino.personaId))
        .map((h) => [h.nino.personaId, { personaId: h.nino.personaId, nombre: h.nombre }]),
    );

    return [...apagados.values()];
  }

  /** Las personas que aparecen en el muro. */
  private async conMuro(hijos: readonly HijoEnEquipo[]): Promise<Set<string>> {
    const porAcademia = new Map<string, Set<string>>();
    for (const { nino } of hijos) {
      const previas = porAcademia.get(nino.academiaId) ?? new Set();
      porAcademia.set(nino.academiaId, previas.add(nino.personaId));
    }
    const estados = await Promise.all(
      [...porAcademia].map(([id, personaIds]) =>
        this.autorizaciones.estadoMuro(id, [...personaIds]),
      ),
    );

    return new Set(
      estados.flatMap((mapa) =>
        [...mapa].flatMap(([id, a]) => (a.estado === 'autorizada' ? [id] : [])),
      ),
    );
  }

  /**
   * Lee lo que dice cada aviso, con los permisos de hoy, y deja afuera el que ya
   * no tiene nada: el niño salió del equipo, borraron las fotos, quitaron la reacción.
   */
  private async armar(
    quien: Destinatario,
    filas: readonly Fila[],
    hijos: readonly HijoEnEquipo[],
  ): Promise<Armado[]> {
    if (filas.length === 0 || hijos.length === 0) return [];
    const equipoIds = new Set(hijos.map((h) => h.equipoId));
    const conPartido = filas.flatMap((f) =>
      f.partidoId && f.equipoId && equipoIds.has(f.equipoId)
        ? [{ fila: f, partidoId: f.partidoId, equipoId: f.equipoId }]
        : [],
    );
    const dePartido = conPartido.filter((p) => p.fila.tipo === 'partido');
    const deFotos = conPartido.filter((p) => p.fila.tipo === 'fotos');
    const deReacciones = filas.filter((f) => f.tipo === 'reacciones');
    const [partidosPorId, hechos, ganado, fotosPorHijo, recibidas, encargos] = await Promise.all([
      this.partidosDe(conPartido),
      this.muro.hechosDe(dePartido.map((p) => p.partidoId)),
      this.ganadoEnPartidos(
        dePartido.map((p) => p.fila.id),
        hijos.flatMap((h) => [...h.jugadorIds]),
      ),
      this.fotosDe(quien, deFotos, hijos),
      this.reaccionesDe(quien, deReacciones, hijos),
      this.encargosDe(
        quien,
        filas.some((f) => f.tipo === 'registrar'),
      ),
    ]);
    // Con hijos en dos equipos hay que decir cuál; con uno, basta la academia.
    const nombreDe = ({ nino }: HijoEnEquipo, { equipo }: PartidoPanel) =>
      equipoIds.size === 1
        ? nino.academiaNombre
        : equipo.nombre.startsWith(nino.academiaNombre)
          ? equipo.nombre
          : `${nino.academiaNombre} ${equipo.nombre}`;
    const resumir = 'usuarioId' in quien ? resumirHechos : resumirAportes;

    return filas.flatMap((fila): Armado[] => {
      if (fila.tipo === 'reacciones') return armarReacciones(fila, recibidas.get(fila.id) ?? []);
      const partido = fila.partidoId ? partidosPorId.get(fila.partidoId) : undefined;
      const suyos = hijos.filter((h) => h.equipoId === fila.equipoId);
      if (fila.tipo === 'registrar') {
        const [h] = suyos;
        const vigente = encargos.has(fila.partidoId ?? fila.equipoId ?? '');
        if (!h || !vigente || partido?.estado === 'cerrado') return [];

        return [
          {
            fila,
            partido: partido ?? null,
            destino: { ...destinoDe(h), partidoId: fila.partidoId },
            academiaId: h.nino.academiaId,
            contenido: {
              tipo: 'registrar',
              equipo: h.nino.equipos.find((e) => e.id === fila.equipoId)?.nombre ?? '',
              partido: partido ? { rival: partido.rival, fecha: partido.fecha } : null,
            },
          },
        ];
      }
      if (!partido || suyos.length === 0) return [];
      const destinoA = (h: HijoEnEquipo) => ({ ...destinoDe(h), partidoId: partido.id });

      if (fila.tipo === 'fotos') {
        const vistas = suyos.map((h) => ({
          h,
          ...fotosEntre(fotosPorHijo.get(h), partido.id, fila, h),
        }));
        const total = new Set(vistas.flatMap((v) => v.ids)).size;
        const conFotos = vistas.find((v) => v.sale > 0) ?? vistas.find((v) => v.ids.length > 0);
        if (!conFotos) return [];

        return [
          {
            fila,
            partido,
            destino: destinoA(conFotos.h),
            academiaId: conFotos.h.nino.academiaId,
            contenido: {
              tipo: 'fotos',
              rival: partido.rival,
              total,
              hijos: vistas.map((v) => ({ nombre: v.h.nombre, sale: v.sale })),
            },
          },
        ];
      }

      const cerrado = partido.estado === 'cerrado';
      const conteos = hechos.get(partido.id)?.conteos;

      return [
        {
          fila,
          partido,
          destino: destinoA(suyos[0]),
          academiaId: suyos[0].nino.academiaId,
          contenido: {
            tipo: 'partido',
            equipo: nombreDe(suyos[0], partido),
            rival: partido.rival,
            marcador: cerrado
              ? { propio: partido.marcadorPropio, rival: partido.marcadorRival }
              : null,
            hijos: suyos.map((h) => {
              const suyo = [...h.jugadorIds].flatMap((id) => ganado.get(`${fila.id}:${id}`) ?? []);
              const nivel = Math.max(0, ...suyo.map((g) => g.nivel ?? 0));

              return {
                nombre: h.nombre,
                hechos: [...h.jugadorIds].flatMap((id) => resumir(conteos?.get(id))),
                nivel: nivel > 0 ? nombreNivel(nivel) : null,
                logros: suyo.flatMap((g) => g.logros).flatMap((l) => nombreLogro(l) ?? []),
              };
            }),
          },
        },
      ];
    });
  }

  /** Los partidos, y los equipos para la temporada, que tiene encargados hoy. */
  private async encargosDe(quien: Destinatario, hace: boolean): Promise<Set<string>> {
    if (!hace || !('usuarioId' in quien)) return new Set();
    const c = partidoColaboradores;
    const filas = await this.db.db
      .select({ equipoId: c.equipoId, partidoId: c.partidoId })
      .from(c)
      .where(and(eq(c.usuarioId, quien.usuarioId), isNull(c.retiradoEn), isNull(c.noPuedeEn)));

    return new Set(filas.map((f) => f.partidoId ?? f.equipoId));
  }

  private async partidosDe(filas: readonly { partidoId: string; equipoId: string }[]) {
    const porEquipo = new Map<string, Set<string>>();
    for (const { partidoId, equipoId } of filas) {
      porEquipo.set(equipoId, (porEquipo.get(equipoId) ?? new Set()).add(partidoId));
    }
    const listas = await Promise.all(
      [...porEquipo].map(([equipoId, ids]) => this.partidosPanel.porIds(equipoId, [...ids])),
    );

    return new Map(listas.flat().map((p) => [p.id, p]));
  }

  /**
   * Lo que ganó cada niño con cada partido. La insignia dice en qué partido
   * fue; el nivel no, así que cuenta el que se guardó al cerrarlo o al corregirlo.
   */
  private async ganadoEnPartidos(avisoIds: readonly string[], jugadorIds: readonly string[]) {
    const porClave = new Map<string, { nivel: number | null; logros: string[] }[]>();
    if (avisoIds.length === 0 || jugadorIds.length === 0) return porClave;
    const uuids = (ids: readonly string[]) =>
      sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      );
    const margen = sql.raw(`interval '${MARGEN_NIVEL_MS} milliseconds'`);
    const filas = await this.db.db.execute<{
      aviso_id: string;
      jugador_id: string;
      nivel: number | null;
      logros: string[];
    }>(sql`
      select a.id as aviso_id, j.id as jugador_id,
        (select max(s.nivel)::int from ${SUBIDAS_DE_NIVEL} s
          where s.jugador_id = j.id and (
            s.alcanzado_en between a.creado_en - ${margen} and a.creado_en
            or s.alcanzado_en between p.cerrado_en and p.cerrado_en + ${margen})) as nivel,
        coalesce((select array_agg(l.logro order by l.logro) from insignias_logros l
          where l.jugador_id = j.id and l.partido_id = a.partido_id), '{}') as logros
      from avisos a
      join partidos p on p.id = a.partido_id
      join jugadores j on j.equipo_id = a.equipo_id and j.id in (${uuids(jugadorIds)})
      where a.id in (${uuids(avisoIds)})
    `);
    for (const f of filas) {
      porClave.set(`${f.aviso_id}:${f.jugador_id}`, [{ nivel: f.nivel, logros: f.logros }]);
    }

    return porClave;
  }

  /** Las fotos que cada hijo puede ver: con el muro apagado, solo las de su familia. */
  private async fotosDe(
    quien: Destinatario,
    filas: readonly { partidoId: string; equipoId: string }[],
    hijos: readonly HijoEnEquipo[],
  ) {
    const porHijo = new Map<HijoEnEquipo, FotoComunidadVista[]>();
    if (filas.length === 0) return porHijo;
    const abiertos = await this.conMuro(hijos);
    await Promise.all(
      hijos.map(async (h) => {
        const partidoIds = filas.filter((f) => f.equipoId === h.equipoId).map((f) => f.partidoId);
        if (partidoIds.length === 0) return;
        const { personaId, academiaId } = h.nino;
        const porPartido = await this.fotosComunidad.listarFotosVisiblesPorPartidos(
          academiaId,
          [...new Set(partidoIds)],
          'usuarioId' in quien ? '/api/v1/comunidad/fotos' : '/api/v1/jugador/fotos',
          'usuarioId' in quien
            ? {
                cara: 'familia',
                usuarioId: quien.usuarioId,
                personasPropias: new Set([personaId]),
              }
            : { cara: 'jugador', personaId },
        );
        porHijo.set(
          h,
          [...porPartido.values()].flat().filter(
            (f) =>
              // Las que subió quien mira no son noticia para él.
              !('usuarioId' in quien && f.subidaPorId === quien.usuarioId) &&
              (abiertos.has(personaId) || (f.jugadorId !== null && h.jugadorIds.has(f.jugadorId))),
          ),
        );
      }),
    );

    return porHijo;
  }

  /** Lo que recibió cada hijo en el rato de cada aviso. Una sola lectura por hijo y equipo. */
  private async reaccionesDe(
    quien: Destinatario,
    filas: readonly Fila[],
    hijos: readonly HijoEnEquipo[],
  ) {
    const porAviso = new Map<string, { h: HijoEnEquipo; recibidas: ReaccionRecibida[] }[]>();
    const ratos = filas.flatMap((f) => (f.desde && f.hasta ? [[f.desde, f.hasta] as const] : []));
    if (ratos.length === 0) return porAviso;
    const desde = new Date(Math.min(...ratos.map(([d]) => d.getTime())));
    const hasta = new Date(Math.max(...ratos.map(([, h]) => h.getTime())));
    const leidas = await Promise.all(
      hijos.map(async (h) => {
        const { personaId } = h.nino;

        return {
          h,
          todas: await this.muro.reaccionesRecibidas(
            h.equipoId,
            'usuarioId' in quien
              ? { cara: 'familia', usuarioId: quien.usuarioId, personaId }
              : { cara: 'jugador', personaId },
            desde,
            hasta,
          ),
        };
      }),
    );
    for (const fila of filas) {
      porAviso.set(
        fila.id,
        leidas.map(({ h, todas }) => ({
          h,
          recibidas: todas.filter((r) => enRato(r.creadoEn, fila)),
        })),
      );
    }

    return porAviso;
  }
}

interface DestinoTelegram {
  chatId: string;
  /** `false`: escogió no recibirlos ahí. */
  telegram: boolean;
  partido: boolean;
  dia: boolean;
}

function vista(a: Armado, cara: 'familia' | 'jugador'): AvisoVista {
  const { fila, contenido, partido } = a;
  const marcador = contenido.tipo === 'partido' ? contenido.marcador : null;

  return {
    id: fila.id,
    tipo: fila.tipo,
    nuevo: fila.vistoEn === null,
    fecha: fila.fecha,
    creadoEn: fila.creadoEn.toISOString(),
    ...textoEnYako(contenido, cara),
    partido: partido && {
      id: partido.id,
      marcadorPropio: marcador?.propio ?? null,
      marcadorRival: marcador?.rival ?? null,
      competencia: partido.torneo?.nombre ?? partido.competencia?.nombre ?? null,
    },
    destino: a.destino,
  };
}

/** Cuenta personas, no reacciones; un hijo en dos equipos se suma una sola vez. */
function armarReacciones(
  fila: Fila,
  recibidas: readonly { h: HijoEnEquipo; recibidas: ReaccionRecibida[] }[],
): Armado[] {
  const porNino = new Map<string, { h: HijoEnEquipo; autores: Map<string, string | null> }>();
  for (const { h, recibidas: suyas } of recibidas) {
    if (suyas.length === 0) continue;
    const previo = porNino.get(h.nino.personaId) ?? { h, autores: new Map() };
    for (const r of suyas) {
      previo.autores.set(r.autor, previo.autores.get(r.autor) ?? r.nombre);
    }
    porNino.set(h.nino.personaId, previo);
  }
  const ninos = [...porNino.values()];
  if (ninos.length === 0) return [];
  const hijos: ReaccionesDeHijo[] = ninos.map(({ h, autores }) => ({
    nombre: h.nombre,
    total: autores.size,
    nombres: [...new Set([...autores.values()].filter((n) => n !== null))],
  }));

  return [
    {
      fila,
      partido: null,
      destino: { ...destinoDe(ninos[0].h), partidoId: null },
      academiaId: ninos[0].h.nino.academiaId,
      contenido: {
        tipo: 'reacciones',
        total: new Set(ninos.flatMap((n) => [...n.autores.keys()])).size,
        hijos,
      },
    },
  ];
}

function fotosEntre(
  lista: readonly FotoComunidadVista[] | undefined,
  partidoId: string,
  fila: Fila,
  h: HijoEnEquipo,
): { ids: string[]; sale: number } {
  const suyas = (lista ?? []).filter(
    (f) => f.partidoId === partidoId && enRato(new Date(f.creadoEn), fila),
  );

  return {
    ids: suyas.map((f) => f.id),
    sale: suyas.filter(
      (f) =>
        f.personasMarcadas.some((p) => p.personaId === h.nino.personaId) ||
        (f.jugadorId !== null && h.jugadorIds.has(f.jugadorId)),
    ).length,
  };
}

const enRato = (instante: Date, { desde, hasta }: Fila): boolean =>
  desde !== null && hasta !== null && instante > desde && instante <= hasta;

const destinoDe = (h: HijoEnEquipo) => ({
  personaId: h.nino.personaId,
  equipoId: h.equipoId,
  jugadorId: h.jugadorId,
});

/** La pantalla de Yako que abre, en la vista de quien lo recibe. */
function rutaDe(
  { destino }: Pick<Armado, 'destino'>,
  tipo: Fila['tipo'],
  cara: 'familia' | 'jugador',
  personaId = destino.personaId,
): string {
  if (tipo === 'registrar') {
    return destino.partidoId ? `/familia/partidos/${destino.partidoId}/vivo` : '/familia';
  }
  const muro =
    cara === 'familia'
      ? `/familia/muro/${personaId}/${destino.equipoId}`
      : `/jugador/muro/${destino.equipoId}`;

  return tipo === 'partido' ? `${muro}/partidos/${destino.partidoId}` : muro;
}

/** Un aviso sin guardar: primero se mira si tiene algo que decir. */
function nueva(datos: Partial<Fila> & Pick<Fila, 'tipo' | 'fecha' | 'creadoEn'>): FilaNueva {
  return {
    id: randomUUID(),
    usuarioId: null,
    personaId: null,
    equipoId: null,
    partidoId: null,
    desde: null,
    hasta: null,
    vistoEn: null,
    enviarDesde: null,
    intentos: 0,
    enviadoEn: null,
    mensajeId: null,
    textoHash: null,
    ...datos,
  };
}

function enGrupos<T>(lista: readonly T[], de: number): T[][] {
  return Array.from({ length: Math.ceil(lista.length / de) }, (_, i) =>
    lista.slice(i * de, (i + 1) * de),
  );
}

const mensajeDe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
