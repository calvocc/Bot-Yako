import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, notInArray, or } from 'drizzle-orm';
import {
  type AvisoArmado,
  AvisosWhatsappService,
} from '../channels/whatsapp/avisos-whatsapp.service';
import {
  BolsaWhatsappService,
  type SaldoWhatsapp,
} from '../channels/whatsapp/bolsa-whatsapp.service';
import { dato, PLANTILLAS, textoDePlantilla } from '../channels/whatsapp/plantillas';
import { enumerar } from '../comunidad/avisos-texto';
import { DbService } from '../db/db.service';
import {
  academias,
  acudientesContacto,
  type anuncios,
  categorias,
  comunicados,
  equipos,
  jugadores,
  partidos,
  sedes,
  torneoCategorias,
  torneoInscripciones,
  torneoPartidos,
  torneos,
  torneoSedesCanchas,
  usuarios,
  usuariosJugadores,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { condicionJugadorVisible } from '../jugadores/visibilidad';
import { hoyLocal } from '../partidos/fechas';
import type { PedidoPush, PushArmado } from '../push/push.service';
import {
  cuerpoGeneral,
  type DatosComunicado,
  diaEscrito,
  type EntradaComunicado,
  leerDatos,
  LISTAS_COMUNICADOS,
  parametrosDe,
  type TipoComunicado,
  tituloDe,
} from './comunicados-tipos';

export type AlcanceComunicado = 'academia' | 'sede' | 'categoria' | 'equipo';

export interface ComunicadoPanel {
  id: string;
  academiaId: string;
  academiaNombre?: string;
  /** `null` en los que se escribían a mano. */
  tipo: TipoComunicado | null;
  titulo: string;
  cuerpo: string;
  alcance: AlcanceComunicado;
  destino: { id: string; nombre: string } | null;
  creadoPor: string | null;
  creadoEn: string;
}

/** Lo que ve quien los envía. */
export interface ComunicadoEnviado extends ComunicadoPanel {
  /** A cuántos acudientes les llegó; `null` si no se contó. */
  notificados: number | null;
}

export interface DestinoComunicado {
  alcance: AlcanceComunicado;
  sedeId?: string;
  categoriaId?: string;
  equipoId?: string;
  /** Solo al acudiente principal de cada niño. Los demás lo leen en Yako. */
  soloPrincipal?: boolean;
}

export interface CrearComunicadoEntrada extends DestinoComunicado {
  tipo: TipoComunicado;
  datos: Record<string, unknown>;
}

/** A cuántos les llega un comunicado, y qué gasta de la bolsa de WhatsApp. */
export interface AlcanceEnvio {
  personas: number;
  /** Total de niños activos dentro del destino elegido. */
  ninos: number;
  /** Niños activos del destino sin acudiente anotado ni tutor vinculado. */
  sinAcudiente: number;
  /** Niños con acudiente anotado cuyo acudiente todavía no tiene chat conectado. */
  sinConectar: number;
  whatsapp: {
    personas: number;
    /** Los que no han escrito en 24 horas: cada uno gasta un mensaje. */
    cobrados: number;
    /** Los que se quedan sin mensaje de WhatsApp porque la bolsa no alcanza. */
    sinSaldo: number;
    saldo: SaldoWhatsapp;
  } | null;
}

const MAX_OPCIONES = 60;
const FUERA_DEL_TORNEO = ['no_participa', 'retirada', 'descalificada'] as const;

export interface HijoEnEquipo {
  nombre: string;
  academiaId: string;
  equipoId: string;
  sedeId: string | null;
  categoriaId: string | null;
}

/**
 * Comunicados de la academia (a toda la academia, una sede, una categoría o un
 * equipo). Se guardan para el panel de padres y además se reenvían por el
 * canal a los tutores vinculados de los niños alcanzados.
 */
@Injectable()
export class ComunicadosService {
  private readonly logger = new Logger(ComunicadosService.name);

  constructor(
    private readonly db: DbService,
    private readonly notificador: NotificadorService,
    private readonly whatsapp: AvisosWhatsappService,
    private readonly bolsa: BolsaWhatsappService,
  ) {}

  /** Antes de publicarlo: a cuántos les llegaría. */
  async alcance(academiaId: string, entrada: DestinoComunicado): Promise<AlcanceEnvio> {
    const destino = await this.validarDestino(academiaId, entrada);

    return this.alcanceDe(
      academiaId,
      await this.personasAlcanzadas(academiaId, entrada.alcance, destino),
      entrada.soloPrincipal,
    );
  }

  private async alcanceDe(
    academiaId: string,
    personaIds: string[],
    soloPrincipal?: boolean,
  ): Promise<AlcanceEnvio> {
    const [tutores, conAcudienteFilas] = await Promise.all([
      this.notificador.tutoresDe(personaIds, soloPrincipal),
      personaIds.length > 0
        ? this.db.db
            .selectDistinct({ personaId: acudientesContacto.personaId })
            .from(acudientesContacto)
            .where(inArray(acudientesContacto.personaId, personaIds))
        : Promise.resolve([]),
    ]);
    const ninos = personaIds.length;
    const conAcudiente = new Set([
      ...conAcudienteFilas.map((f) => f.personaId),
      ...tutores.map((t) => t.personaId),
    ]);
    const sinAcudiente = Math.max(0, ninos - conAcudiente.size);
    const sinWhatsapp = await this.notificador.reciben(tutores, 'comunicado');
    if (!this.whatsapp.activo) {
      const ninosConCanal = new Set(
        tutores.filter((t) => sinWhatsapp.has(t.usuarioId)).map((t) => t.personaId),
      );
      let sinConectar = 0;
      for (const id of conAcudiente) {
        if (!ninosConCanal.has(id)) sinConectar++;
      }
      return { personas: sinWhatsapp.size, ninos, sinAcudiente, sinConectar, whatsapp: null };
    }
    const usuarioIds = [...new Set(tutores.map((t) => t.usuarioId))];
    const [reciben, previsto, saldo] = await Promise.all([
      this.whatsapp.quienesReciben(usuarioIds, 'comunicado'),
      this.whatsapp.prever(usuarioIds, 'comunicado'),
      this.bolsa.saldoConEspera(academiaId),
    ]);
    const recibenSet = new Set(reciben);
    const ninosConCanal = new Set(
      tutores
        .filter((t) => sinWhatsapp.has(t.usuarioId) || recibenSet.has(t.usuarioId))
        .map((t) => t.personaId),
    );
    let sinConectar = 0;
    for (const id of conAcudiente) {
      if (!ninosConCanal.has(id)) sinConectar++;
    }

    return {
      personas: new Set([...sinWhatsapp, ...reciben]).size,
      ninos,
      sinAcudiente,
      sinConectar,
      whatsapp: { ...previsto, sinSaldo: Math.max(0, previsto.cobrados - saldo.quedan), saldo },
    };
  }

  /** Lo que se escoge al armar uno. `equipoIds` en `null`: todos los de la academia. */
  async opciones(academiaId: string, equipoIds: readonly string[] | null, hoy = hoyLocal()) {
    const suyos = and(
      eq(equipos.academiaId, academiaId),
      isNull(equipos.archivadoEn),
      equipoIds === null ? undefined : inArray(equipos.id, [...equipoIds]),
    );
    const [susSedes, proximos, inscritos] = await Promise.all([
      this.db.db
        .select({ id: sedes.id, nombre: sedes.nombre })
        .from(sedes)
        .where(eq(sedes.academiaId, academiaId))
        .orderBy(asc(sedes.nombre)),
      this.db.db
        .select({
          id: partidos.id,
          equipoId: equipos.id,
          equipo: equipos.nombre,
          rival: partidos.rival,
          fecha: partidos.fecha,
          hora: torneoPartidos.hora,
          sede: torneoSedesCanchas.sede,
          cancha: torneoSedesCanchas.cancha,
        })
        .from(partidos)
        .innerJoin(equipos, eq(equipos.id, partidos.equipoId))
        .leftJoin(torneoPartidos, eq(torneoPartidos.id, partidos.torneoPartidoId))
        .leftJoin(torneoSedesCanchas, eq(torneoSedesCanchas.id, torneoPartidos.canchaId))
        .where(and(suyos, eq(partidos.estado, 'pendiente'), gte(partidos.fecha, hoy)))
        .orderBy(asc(partidos.fecha), asc(equipos.nombre))
        .limit(MAX_OPCIONES),
      this.db.db
        .select({
          id: torneoInscripciones.id,
          torneoId: torneos.id,
          equipoId: equipos.id,
          equipo: equipos.nombre,
          nombre: torneos.nombre,
          categoria: torneoCategorias.nombre,
          desde: torneos.fechaInicio,
          hasta: torneos.fechaFin,
        })
        .from(torneoInscripciones)
        .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
        .innerJoin(torneos, eq(torneos.id, torneoCategorias.torneoId))
        .innerJoin(equipos, eq(equipos.id, torneoInscripciones.equipoId))
        .where(
          and(
            suyos,
            notInArray(torneoInscripciones.estado, [...FUERA_DEL_TORNEO]),
            inArray(torneos.estado, ['inscripcion', 'en_curso']),
            or(isNull(torneos.fechaFin), gte(torneos.fechaFin, hoy)),
          ),
        )
        .orderBy(asc(torneos.fechaInicio), asc(equipos.nombre))
        .limit(MAX_OPCIONES),
    ]);
    const canchas =
      inscritos.length > 0
        ? await this.db.db
            .selectDistinct({
              torneoId: torneoSedesCanchas.torneoId,
              sede: torneoSedesCanchas.sede,
            })
            .from(torneoSedesCanchas)
            .where(
              inArray(
                torneoSedesCanchas.torneoId,
                inscritos.map((t) => t.torneoId),
              ),
            )
        : [];

    return {
      listas: LISTAS_COMUNICADOS,
      sedes: susSedes,
      partidos: proximos.map(({ sede, cancha, hora, ...p }) => ({
        ...p,
        hora: hora?.slice(0, 5) ?? null,
        lugar: sede ? lugarDe(sede, cancha) : null,
      })),
      torneos: inscritos.map(({ torneoId, ...t }) => {
        const lugares = canchas.filter((c) => c.torneoId === torneoId);

        // El valor del torneo es por equipo: lo que paga cada niño lo pone la academia.
        return { ...t, lugar: lugares.length === 1 ? lugares[0].sede : null };
      }),
    };
  }

  /** Lo que dice cada comunicado al salir por WhatsApp, si esa persona aún lo puede ver. */
  async armarWhatsapp(usuarioId: string, ids: readonly string[]): Promise<AvisoArmado[]> {
    const hijos = await this.hijosEnEquipos(usuarioId);
    const filas = await this.paraHijos(hijos, ids.length, ids);

    return filas.flatMap(({ comunicado: c, datos }): AvisoArmado[] => {
      if (!datos) return [];
      const academia = c.academiaNombre ?? 'Yako';
      const ninos = [
        ...new Set(hijos.filter((h) => leToca(c, h)).map((h) => h.nombre.trim().split(/\s+/)[0])),
      ];
      const plantilla = `comunicado_${datos.tipo}` as const;
      const parametros = parametrosDe(datos, enumerar(ninos), academia).map((p) => dato(p));

      return [
        {
          referencias: [c.id],
          normal: {
            texto: textoDePlantilla(plantilla, parametros),
            botones: [
              { id: 'aviso', texto: PLANTILLAS[plantilla].boton, url: PLANTILLAS[plantilla].url },
            ],
          },
          plantilla,
          parametros,
          telegram: textoDe(academia, c),
        },
      ];
    });
  }

  /** El título, que sale de una lista; lo demás se lee en Yako. */
  async armarPush(usuarioId: string, pedidos: readonly PedidoPush[]): Promise<PushArmado[]> {
    const ids = pedidos.map((p) => p.referencia);
    const filas = await this.paraHijos(await this.hijosEnEquipos(usuarioId), ids.length, ids);

    return filas.map(({ comunicado: c }) => ({
      referencias: [c.id],
      mensajes: [
        {
          titulo: c.titulo,
          texto: `${c.academiaNombre ?? 'Tu academia'} te envió un comunicado.`,
          ruta: '/familia/mensajes',
          etiqueta: `comunicado:${c.id}`,
        },
      ],
    }));
  }

  /**
   * Lista comunicados de la academia. Si `equipoIds` es una lista (rol editor
   * o viewer), filtra solo los de alcance `academia` y los dirigidos a esos
   * equipos o a sus sedes/categorías; con `null` (admin) devuelve todos.
   */
  async listar(
    academiaId: string,
    equipoIds: readonly string[] | null = null,
    limite = 50,
  ): Promise<ComunicadoEnviado[]> {
    let filtroAlcance = undefined;

    if (equipoIds !== null) {
      const contextos =
        equipoIds.length > 0
          ? await this.db.db
              .select({
                id: equipos.id,
                sedeId: equipos.sedeId,
                categoriaId: equipos.categoriaId,
              })
              .from(equipos)
              .where(and(eq(equipos.academiaId, academiaId), inArray(equipos.id, [...equipoIds])))
          : [];
      const eqIds = contextos.map((c) => c.id);
      const sedeIds = [
        ...new Set(contextos.map((c) => c.sedeId).filter((x): x is string => Boolean(x))),
      ];
      const catIds = [
        ...new Set(contextos.map((c) => c.categoriaId).filter((x): x is string => Boolean(x))),
      ];

      filtroAlcance = or(
        eq(comunicados.alcance, 'academia'),
        ...(eqIds.length > 0
          ? [and(eq(comunicados.alcance, 'equipo'), inArray(comunicados.equipoId, eqIds))]
          : []),
        ...(sedeIds.length > 0
          ? [and(eq(comunicados.alcance, 'sede'), inArray(comunicados.sedeId, sedeIds))]
          : []),
        ...(catIds.length > 0
          ? [and(eq(comunicados.alcance, 'categoria'), inArray(comunicados.categoriaId, catIds))]
          : []),
      );
    }

    const filas = await this.db.db
      .select({
        id: comunicados.id,
        academiaId: comunicados.academiaId,
        tipo: comunicados.tipo,
        titulo: comunicados.titulo,
        cuerpo: comunicados.cuerpo,
        alcance: comunicados.alcance,
        sedeId: comunicados.sedeId,
        sedeNombre: sedes.nombre,
        categoriaId: comunicados.categoriaId,
        categoriaNombre: categorias.nombre,
        equipoId: comunicados.equipoId,
        equipoNombre: equipos.nombre,
        creadoPor: usuarios.nombre,
        creadoEn: comunicados.creadoEn,
        notificados: comunicados.notificados,
      })
      .from(comunicados)
      .leftJoin(sedes, eq(sedes.id, comunicados.sedeId))
      .leftJoin(categorias, eq(categorias.id, comunicados.categoriaId))
      .leftJoin(equipos, eq(equipos.id, comunicados.equipoId))
      .leftJoin(usuarios, eq(usuarios.id, comunicados.creadoPor))
      .where(and(eq(comunicados.academiaId, academiaId), filtroAlcance))
      .orderBy(desc(comunicados.creadoEn))
      .limit(limite);

    return filas.map((f) => ({ ...mapearComunicado(f), notificados: f.notificados }));
  }

  async crear(
    academiaId: string,
    entrada: CrearComunicadoEntrada,
    usuarioId: string,
  ): Promise<{
    comunicado: ComunicadoPanel;
    notificados: number;
    whatsapp: AlcanceEnvio['whatsapp'];
  }> {
    const leido = leerDatos(entrada.tipo, entrada.datos, hoyLocal());
    if ('error' in leido) throw new BadRequestException(leido.error);
    const [destino, [academia]] = await Promise.all([
      this.validarDestino(academiaId, entrada),
      this.db.db
        .select({ nombre: academias.nombre })
        .from(academias)
        .where(eq(academias.id, academiaId))
        .limit(1),
    ]);
    const datos = await this.conPartido(leido.entrada, destino.equipoId, academia.nombre);
    const titulo = tituloDe(datos);
    const cuerpo = cuerpoGeneral(datos, academia.nombre);

    const [creado] = await this.db.db
      .insert(comunicados)
      .values({
        academiaId,
        tipo: datos.tipo,
        datos,
        titulo,
        cuerpo,
        alcance: entrada.alcance,
        sedeId: destino.sedeId,
        categoriaId: destino.categoriaId,
        equipoId: destino.equipoId,
        creadoPor: usuarioId,
      })
      .returning({ id: comunicados.id, creadoEn: comunicados.creadoEn });

    const personaIds = await this.personasAlcanzadas(academiaId, entrada.alcance, destino);
    let notificados = 0;
    let whatsapp: AlcanceEnvio['whatsapp'] = null;

    if (personaIds.length > 0) {
      try {
        ({ whatsapp } = await this.alcanceDe(academiaId, personaIds, entrada.soloPrincipal));
        notificados = await this.notificador.avisarFamilias(
          personaIds,
          textoDe(academia.nombre, { titulo, cuerpo }),
          { tipo: 'comunicado', academiaId, referencia: creado.id },
          entrada.soloPrincipal,
        );
        await this.db.db
          .update(comunicados)
          .set({ notificados })
          .where(eq(comunicados.id, creado.id));
      } catch (error) {
        this.logger.warn(
          `El comunicado ${creado.id} se guardó pero falló el envío de avisos: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const [autor] = await this.db.db
      .select({ nombre: usuarios.nombre })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .limit(1);

    return {
      comunicado: {
        id: creado.id,
        academiaId,
        tipo: datos.tipo,
        titulo,
        cuerpo,
        alcance: entrada.alcance,
        destino: destino.etiqueta,
        creadoPor: autor?.nombre ?? null,
        creadoEn: creado.creadoEn.toISOString(),
      },
      notificados,
      whatsapp,
    };
  }

  /** Comunicados relevantes para los hijos vinculados del padre/acudiente. */
  async listarParaFamilia(usuarioId: string, limite = 50): Promise<ComunicadoPanel[]> {
    const filas = await this.paraHijos(await this.hijosEnEquipos(usuarioId), limite);

    return filas.map((f) => f.comunicado);
  }

  private async paraHijos(
    contextos: readonly HijoEnEquipo[],
    limite: number,
    ids?: readonly string[],
  ): Promise<{ comunicado: ComunicadoPanel; datos: DatosComunicado | null }[]> {
    if (contextos.length === 0) return [];

    const filas = await this.db.db
      .select({
        id: comunicados.id,
        academiaId: comunicados.academiaId,
        academiaNombre: academias.nombre,
        datos: comunicados.datos,
        tipo: comunicados.tipo,
        titulo: comunicados.titulo,
        cuerpo: comunicados.cuerpo,
        alcance: comunicados.alcance,
        sedeId: comunicados.sedeId,
        sedeNombre: sedes.nombre,
        categoriaId: comunicados.categoriaId,
        categoriaNombre: categorias.nombre,
        equipoId: comunicados.equipoId,
        equipoNombre: equipos.nombre,
        creadoPor: usuarios.nombre,
        creadoEn: comunicados.creadoEn,
      })
      .from(comunicados)
      .innerJoin(academias, eq(academias.id, comunicados.academiaId))
      .leftJoin(sedes, eq(sedes.id, comunicados.sedeId))
      .leftJoin(categorias, eq(categorias.id, comunicados.categoriaId))
      .leftJoin(equipos, eq(equipos.id, comunicados.equipoId))
      .leftJoin(usuarios, eq(usuarios.id, comunicados.creadoPor))
      .where(
        and(
          or(...condicionesParaHijos(comunicados, contextos)),
          ids ? inArray(comunicados.id, [...ids]) : undefined,
        ),
      )
      .orderBy(desc(comunicados.creadoEn))
      .limit(limite);

    return filas.map((f) => ({
      comunicado: { ...mapearComunicado(f), academiaNombre: f.academiaNombre },
      datos: f.datos,
    }));
  }

  /** Los de un partido van a su equipo, y guardan cuál era. */
  private async conPartido(
    entrada: EntradaComunicado,
    equipoId: string | null,
    academia: string,
  ): Promise<DatosComunicado> {
    if (entrada.tipo !== 'citacion' && entrada.tipo !== 'aplazado') return entrada;
    const [partido] = await this.db.db
      .select({ equipoId: partidos.equipoId, rival: partidos.rival, fecha: partidos.fecha })
      .from(partidos)
      .where(
        and(
          eq(partidos.id, entrada.partidoId),
          eq(partidos.estado, 'pendiente'),
          gte(partidos.fecha, hoyLocal()),
        ),
      )
      .limit(1);
    if (!partido || partido.equipoId !== equipoId) {
      throw new BadRequestException('Escoge un partido pendiente de ese equipo');
    }

    return {
      ...entrada,
      partido: `${academia} vs. ${partido.rival}, ${diaEscrito(partido.fecha)}`,
    };
  }

  /** Que exista y sea de esa academia. */
  async validarDestino(
    academiaId: string,
    entrada: DestinoComunicado,
  ): Promise<{
    sedeId: string | null;
    categoriaId: string | null;
    equipoId: string | null;
    etiqueta: { id: string; nombre: string } | null;
  }> {
    if (entrada.alcance === 'academia') {
      if (entrada.sedeId || entrada.categoriaId || entrada.equipoId) {
        throw new BadRequestException(
          'Un comunicado para toda la academia no debe incluir sedeId, categoriaId ni equipoId',
        );
      }
      return { sedeId: null, categoriaId: null, equipoId: null, etiqueta: null };
    }

    if (entrada.alcance === 'sede') {
      if (!entrada.sedeId || entrada.categoriaId || entrada.equipoId) {
        throw new BadRequestException('Este alcance requiere solo sedeId');
      }
      const [sede] = await this.db.db
        .select({ id: sedes.id, nombre: sedes.nombre })
        .from(sedes)
        .where(and(eq(sedes.id, entrada.sedeId), eq(sedes.academiaId, academiaId)))
        .limit(1);
      if (!sede) throw new BadRequestException('Sede no encontrada en la academia');
      return { sedeId: sede.id, categoriaId: null, equipoId: null, etiqueta: sede };
    }

    if (entrada.alcance === 'categoria') {
      if (!entrada.categoriaId || entrada.sedeId || entrada.equipoId) {
        throw new BadRequestException('Este alcance requiere solo categoriaId');
      }
      const [cat] = await this.db.db
        .select({ id: categorias.id, nombre: categorias.nombre })
        .from(categorias)
        .where(and(eq(categorias.id, entrada.categoriaId), eq(categorias.academiaId, academiaId)))
        .limit(1);
      if (!cat) throw new BadRequestException('Categoría no encontrada en la academia');
      return { sedeId: null, categoriaId: cat.id, equipoId: null, etiqueta: cat };
    }

    if (!entrada.equipoId || entrada.sedeId || entrada.categoriaId) {
      throw new BadRequestException('Este alcance requiere solo equipoId');
    }
    const [equipo] = await this.db.db
      .select({ id: equipos.id, nombre: equipos.nombre })
      .from(equipos)
      .where(
        and(
          eq(equipos.id, entrada.equipoId),
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
        ),
      )
      .limit(1);
    if (!equipo) throw new BadRequestException('Equipo no encontrado en la academia');

    return { sedeId: null, categoriaId: null, equipoId: equipo.id, etiqueta: equipo };
  }

  async personasAlcanzadas(
    academiaId: string,
    alcance: AlcanceComunicado,
    destino: { sedeId: string | null; categoriaId: string | null; equipoId: string | null },
  ): Promise<string[]> {
    const filas = await this.db.db
      .selectDistinct({ personaId: jugadores.personaId })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          condicionJugadorVisible(),
          alcance === 'sede' && destino.sedeId ? eq(equipos.sedeId, destino.sedeId) : undefined,
          alcance === 'categoria' && destino.categoriaId
            ? eq(equipos.categoriaId, destino.categoriaId)
            : undefined,
          alcance === 'equipo' && destino.equipoId ? eq(equipos.id, destino.equipoId) : undefined,
        ),
      );

    return filas.map((f) => f.personaId).filter((id): id is string => Boolean(id));
  }

  /** Sus hijos, una vez por cada equipo donde juegan. */
  async hijosEnEquipos(usuarioId: string): Promise<HijoEnEquipo[]> {
    const personaIds = await this.hijosDeUsuario(usuarioId);
    if (personaIds.length === 0) return [];

    return this.db.db
      .select({
        nombre: jugadores.nombre,
        academiaId: equipos.academiaId,
        equipoId: equipos.id,
        sedeId: equipos.sedeId,
        categoriaId: equipos.categoriaId,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(inArray(jugadores.personaId, personaIds), condicionJugadorVisible()))
      .orderBy(asc(jugadores.nombre));
  }

  private async hijosDeUsuario(usuarioId: string): Promise<string[]> {
    const [porFicha, porAcudiente] = await Promise.all([
      this.db.db
        .selectDistinct({ personaId: jugadores.personaId })
        .from(usuariosJugadores)
        .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
        .where(eq(usuariosJugadores.usuarioId, usuarioId)),
      this.db.db
        .selectDistinct({ personaId: acudientesContacto.personaId })
        .from(acudientesContacto)
        .where(eq(acudientesContacto.usuarioId, usuarioId)),
    ]);

    return [
      ...new Set([
        ...porFicha.map((f) => f.personaId).filter((id): id is string => Boolean(id)),
        ...porAcudiente.map((f) => f.personaId),
      ]),
    ];
  }
}

/** Lo que les toca a esos niños: a su academia, su sede, su categoría o su equipo. */
export function condicionesParaHijos(
  tabla: typeof comunicados | typeof anuncios,
  contextos: readonly HijoEnEquipo[],
) {
  const academiaIds = [...new Set(contextos.map((c) => c.academiaId))];
  const equipoIds = [...new Set(contextos.map((c) => c.equipoId))];
  const sedeIds = [
    ...new Set(contextos.map((c) => c.sedeId).filter((x): x is string => Boolean(x))),
  ];
  const categoriaIds = [
    ...new Set(contextos.map((c) => c.categoriaId).filter((x): x is string => Boolean(x))),
  ];

  return [
    and(eq(tabla.alcance, 'academia'), inArray(tabla.academiaId, academiaIds)),
    and(eq(tabla.alcance, 'equipo'), inArray(tabla.equipoId, equipoIds)),
    ...(sedeIds.length > 0 ? [and(eq(tabla.alcance, 'sede'), inArray(tabla.sedeId, sedeIds))] : []),
    ...(categoriaIds.length > 0
      ? [and(eq(tabla.alcance, 'categoria'), inArray(tabla.categoriaId, categoriaIds))]
      : []),
  ];
}

function leToca(c: ComunicadoPanel, h: HijoEnEquipo): boolean {
  switch (c.alcance) {
    case 'academia':
      return h.academiaId === c.academiaId;
    case 'sede':
      return h.sedeId === c.destino?.id;
    case 'categoria':
      return h.categoriaId === c.destino?.id;
    case 'equipo':
      return h.equipoId === c.destino?.id;
  }
}

const lugarDe = (sede: string, cancha: string | null) =>
  cancha && cancha !== sede ? `${sede}, ${cancha}` : sede;

const textoDe = (academia: string, { titulo, cuerpo }: { titulo: string; cuerpo: string }) =>
  `📣 ${academia} · ${titulo}\n\n${cuerpo}`;

export function destinoDe(f: {
  alcance: AlcanceComunicado;
  sedeId: string | null;
  sedeNombre: string | null;
  categoriaId: string | null;
  categoriaNombre: string | null;
  equipoId: string | null;
  equipoNombre: string | null;
}): { id: string; nombre: string } | null {
  return f.alcance === 'sede' && f.sedeId
    ? { id: f.sedeId, nombre: f.sedeNombre ?? '' }
    : f.alcance === 'categoria' && f.categoriaId
      ? { id: f.categoriaId, nombre: f.categoriaNombre ?? '' }
      : f.alcance === 'equipo' && f.equipoId
        ? { id: f.equipoId, nombre: f.equipoNombre ?? '' }
        : null;
}

function mapearComunicado(f: {
  id: string;
  academiaId: string;
  tipo: TipoComunicado | null;
  titulo: string;
  cuerpo: string;
  alcance: AlcanceComunicado;
  sedeId: string | null;
  sedeNombre: string | null;
  categoriaId: string | null;
  categoriaNombre: string | null;
  equipoId: string | null;
  equipoNombre: string | null;
  creadoPor: string | null;
  creadoEn: Date;
}): ComunicadoPanel {
  const destino = destinoDe(f);

  return {
    id: f.id,
    academiaId: f.academiaId,
    tipo: f.tipo,
    titulo: f.titulo,
    cuerpo: f.cuerpo,
    alcance: f.alcance,
    destino,
    creadoPor: f.creadoPor,
    creadoEn: f.creadoEn.toISOString(),
  };
}
