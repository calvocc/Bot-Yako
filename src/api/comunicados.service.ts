import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import {
  type AvisoArmado,
  AvisosWhatsappService,
} from '../channels/whatsapp/avisos-whatsapp.service';
import {
  BolsaWhatsappService,
  type SaldoWhatsapp,
} from '../channels/whatsapp/bolsa-whatsapp.service';
import { dato, MAX_PRIMERAS_LINEAS } from '../channels/whatsapp/plantillas';
import { DbService } from '../db/db.service';
import {
  academias,
  acudientesContacto,
  categorias,
  comunicados,
  equipos,
  jugadores,
  sedes,
  usuarios,
  usuariosJugadores,
} from '../db/schema';
import { NotificadorService } from '../facturacion/notificador.service';
import { condicionJugadorVisible } from '../jugadores/visibilidad';

export type AlcanceComunicado = 'academia' | 'sede' | 'categoria' | 'equipo';

export interface ComunicadoPanel {
  id: string;
  academiaId: string;
  academiaNombre?: string;
  titulo: string;
  cuerpo: string;
  alcance: AlcanceComunicado;
  destino: { id: string; nombre: string } | null;
  creadoPor: string | null;
  creadoEn: string;
}

export interface DestinoComunicado {
  alcance: AlcanceComunicado;
  sedeId?: string;
  categoriaId?: string;
  equipoId?: string;
}

export interface CrearComunicadoEntrada extends DestinoComunicado {
  titulo: string;
  cuerpo: string;
}

/** A cuántos les llega un comunicado, y qué gasta de la bolsa de WhatsApp. */
export interface AlcanceEnvio {
  personas: number;
  whatsapp: {
    personas: number;
    /** Los que no han escrito en 24 horas: cada uno gasta un mensaje. */
    cobrados: number;
    /** Los que se quedan sin mensaje de WhatsApp porque la bolsa no alcanza. */
    sinSaldo: number;
    saldo: SaldoWhatsapp;
  } | null;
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
    );
  }

  private async alcanceDe(academiaId: string, personaIds: string[]): Promise<AlcanceEnvio> {
    const tutores = await this.notificador.tutoresDe(personaIds);
    const conTelegram = new Set(
      tutores.flatMap((t) => (t.telegram.length > 0 ? [t.usuarioId] : [])),
    );
    if (!this.whatsapp.activo) return { personas: conTelegram.size, whatsapp: null };
    const usuarioIds = [...new Set(tutores.map((t) => t.usuarioId))];
    const [reciben, previsto, saldo] = await Promise.all([
      this.whatsapp.quienesReciben(usuarioIds, 'comunicado'),
      this.whatsapp.prever(usuarioIds, 'comunicado'),
      this.bolsa.saldoConEspera(academiaId),
    ]);

    return {
      personas: new Set([...conTelegram, ...reciben]).size,
      whatsapp: { ...previsto, sinSaldo: Math.max(0, previsto.cobrados - saldo.quedan), saldo },
    };
  }

  /** Lo que dice cada comunicado al salir por WhatsApp, si esa persona aún lo puede ver. */
  async armarWhatsapp(usuarioId: string, ids: readonly string[]): Promise<AvisoArmado[]> {
    return (await this.listarParaFamilia(usuarioId, ids.length, ids)).map((c) => {
      const academia = c.academiaNombre ?? 'Yako';

      return {
        referencias: [c.id],
        normal: { texto: `📣 ${academia} · *${c.titulo}*\n\n${c.cuerpo}` },
        parametros: [dato(academia), dato(c.titulo), dato(c.cuerpo, MAX_PRIMERAS_LINEAS)],
        telegram: textoDe(academia, c),
      };
    });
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
  ): Promise<ComunicadoPanel[]> {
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
      .leftJoin(sedes, eq(sedes.id, comunicados.sedeId))
      .leftJoin(categorias, eq(categorias.id, comunicados.categoriaId))
      .leftJoin(equipos, eq(equipos.id, comunicados.equipoId))
      .leftJoin(usuarios, eq(usuarios.id, comunicados.creadoPor))
      .where(and(eq(comunicados.academiaId, academiaId), filtroAlcance))
      .orderBy(desc(comunicados.creadoEn))
      .limit(limite);

    return filas.map(mapearComunicado);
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
    const titulo = entrada.titulo.trim();
    const cuerpo = entrada.cuerpo.trim();

    if (!titulo || !cuerpo) {
      throw new BadRequestException('El título y el cuerpo del comunicado son obligatorios');
    }

    const destino = await this.validarDestino(academiaId, entrada);

    const [creado] = await this.db.db
      .insert(comunicados)
      .values({
        academiaId,
        titulo,
        cuerpo,
        alcance: entrada.alcance,
        sedeId: destino.sedeId,
        categoriaId: destino.categoriaId,
        equipoId: destino.equipoId,
        creadoPor: usuarioId,
      })
      .returning({ id: comunicados.id, creadoEn: comunicados.creadoEn });

    const [academia] = await this.db.db
      .select({ nombre: academias.nombre })
      .from(academias)
      .where(eq(academias.id, academiaId))
      .limit(1);

    const personaIds = await this.personasAlcanzadas(academiaId, entrada.alcance, destino);
    let notificados = 0;
    let whatsapp: AlcanceEnvio['whatsapp'] = null;

    if (personaIds.length > 0) {
      try {
        ({ whatsapp } = await this.alcanceDe(academiaId, personaIds));
        notificados = await this.notificador.avisarFamilias(
          personaIds,
          textoDe(academia?.nombre ?? 'Yako', { titulo, cuerpo }),
          { tipo: 'comunicado', academiaId, referencia: creado.id },
        );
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
  async listarParaFamilia(
    usuarioId: string,
    limite = 50,
    ids?: readonly string[],
  ): Promise<ComunicadoPanel[]> {
    const personaIds = await this.hijosDeUsuario(usuarioId);

    if (personaIds.length === 0) return [];

    const contextos = await this.db.db
      .select({
        academiaId: equipos.academiaId,
        equipoId: equipos.id,
        sedeId: equipos.sedeId,
        categoriaId: equipos.categoriaId,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(inArray(jugadores.personaId, personaIds), condicionJugadorVisible()));

    if (contextos.length === 0) return [];

    const academiaIds = [...new Set(contextos.map((c) => c.academiaId))];
    const equipoIds = [...new Set(contextos.map((c) => c.equipoId))];
    const sedeIds = [
      ...new Set(contextos.map((c) => c.sedeId).filter((x): x is string => Boolean(x))),
    ];
    const categoriaIds = [
      ...new Set(contextos.map((c) => c.categoriaId).filter((x): x is string => Boolean(x))),
    ];

    const condiciones = [
      and(eq(comunicados.alcance, 'academia'), inArray(comunicados.academiaId, academiaIds)),
      and(eq(comunicados.alcance, 'equipo'), inArray(comunicados.equipoId, equipoIds)),
      ...(sedeIds.length > 0
        ? [and(eq(comunicados.alcance, 'sede'), inArray(comunicados.sedeId, sedeIds))]
        : []),
      ...(categoriaIds.length > 0
        ? [
            and(
              eq(comunicados.alcance, 'categoria'),
              inArray(comunicados.categoriaId, categoriaIds),
            ),
          ]
        : []),
    ];

    const filas = await this.db.db
      .select({
        id: comunicados.id,
        academiaId: comunicados.academiaId,
        academiaNombre: academias.nombre,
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
      .where(and(or(...condiciones), ids ? inArray(comunicados.id, [...ids]) : undefined))
      .orderBy(desc(comunicados.creadoEn))
      .limit(limite);

    return filas.map((f) => ({ ...mapearComunicado(f), academiaNombre: f.academiaNombre }));
  }

  private async validarDestino(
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
      .where(and(eq(equipos.id, entrada.equipoId), eq(equipos.academiaId, academiaId)))
      .limit(1);
    if (!equipo) throw new BadRequestException('Equipo no encontrado en la academia');

    return { sedeId: null, categoriaId: null, equipoId: equipo.id, etiqueta: equipo };
  }

  private async personasAlcanzadas(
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

const textoDe = (academia: string, { titulo, cuerpo }: { titulo: string; cuerpo: string }) =>
  `📣 ${academia} · ${titulo}\n\n${cuerpo}`;

function mapearComunicado(f: {
  id: string;
  academiaId: string;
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
  const destino =
    f.alcance === 'sede' && f.sedeId
      ? { id: f.sedeId, nombre: f.sedeNombre ?? '' }
      : f.alcance === 'categoria' && f.categoriaId
        ? { id: f.categoriaId, nombre: f.categoriaNombre ?? '' }
        : f.alcance === 'equipo' && f.equipoId
          ? { id: f.equipoId, nombre: f.equipoNombre ?? '' }
          : null;

  return {
    id: f.id,
    academiaId: f.academiaId,
    titulo: f.titulo,
    cuerpo: f.cuerpo,
    alcance: f.alcance,
    destino,
    creadoPor: f.creadoPor,
    creadoEn: f.creadoEn.toISOString(),
  };
}
