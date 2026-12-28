import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import {
  extraerClaveR2,
  type ObjetoR2,
  PREFIJO_FOTO_R2,
  R2Service,
  sanitizarImagenSinMetadatos,
} from '../almacenamiento';
import { MAX_IMAGENES_ANUNCIO } from '../channels/whatsapp/anuncio-plantilla';
import {
  type AvisoArmado,
  AvisosWhatsappService,
} from '../channels/whatsapp/avisos-whatsapp.service';
import {
  BolsaWhatsappService,
  type SaldoAnuncios,
} from '../channels/whatsapp/bolsa-whatsapp.service';
import { WhatsappAdapter } from '../channels/whatsapp/whatsapp.adapter';
import { cuandoEscribir } from '../comunidad/avisos-texto';
import { DbService } from '../db/db.service';
import {
  academias,
  anuncios,
  anunciosImagenes,
  categorias,
  equipos,
  sedes,
  usuarios,
  whatsappEnvios,
} from '../db/schema';
import { FacturacionService } from '../facturacion/facturacion.service';
import { NotificadorService } from '../facturacion/notificador.service';
import {
  type OfertaPaquete,
  PaquetesAnunciosService,
  type PedidoPaquete,
} from '../facturacion/paquetes-anuncios.service';
import {
  type AlcanceComunicado,
  ComunicadosService,
  condicionesParaHijos,
  type DestinoComunicado,
  destinoDe,
} from './comunicados.service';

const HORAS_SUELTAS = 24;
/** Las que alcanza a subir una academia sin haber creado el anuncio. */
const MAX_SUELTAS = 40;
const ENVIOS_POR_TANDA = 500;

export interface ImagenAnuncio {
  id: string;
  texto: string | null;
}

export interface AnuncioPanel {
  id: string;
  academiaId: string;
  academiaNombre: string;
  titulo: string;
  texto: string;
  imagenes: ImagenAnuncio[];
  creadoEn: string;
}

export interface AnuncioEnviado extends AnuncioPanel {
  alcance: AlcanceComunicado;
  destino: { id: string; nombre: string } | null;
  creadoPor: string | null;
  /** Los mensajes que gastó, sin los que se devolvieron. */
  gastados: number;
}

export interface ResumenAnuncios {
  activo: boolean;
  saldo: SaldoAnuncios;
  paquetes: OfertaPaquete[];
  pedido: PedidoPaquete | null;
  instruccionesPago: string | null;
  enviados: AnuncioEnviado[];
}

export interface CrearAnuncioEntrada extends DestinoComunicado {
  titulo: string;
  texto: string;
  imagenes: { id: string; texto?: string }[];
}

/**
 * La publicidad de una academia. Solo le llega por WhatsApp a quien aceptó
 * recibir anuncios, y gasta de un saldo aparte del de los avisos.
 */
@Injectable()
export class AnunciosService {
  private readonly logger = new Logger(AnunciosService.name);

  constructor(
    private readonly db: DbService,
    private readonly comunicados: ComunicadosService,
    private readonly notificador: NotificadorService,
    private readonly whatsapp: AvisosWhatsappService,
    private readonly bolsa: BolsaWhatsappService,
    private readonly adaptador: WhatsappAdapter,
    private readonly paquetes: PaquetesAnunciosService,
    private readonly facturacion: FacturacionService,
    private readonly r2: R2Service,
  ) {}

  get activo(): boolean {
    return this.bolsa.anunciosActivos && this.r2.activo;
  }

  /** Con `equipoIds`, solo los que se les enviaron a esos equipos. */
  async resumen(academiaId: string, equipoIds: readonly string[] | null): Promise<ResumenAnuncios> {
    const [saldo, pedido, parametros, enviados] = await Promise.all([
      this.bolsa.saldoAnuncios(academiaId),
      this.paquetes.pedido(academiaId),
      this.facturacion.parametros(),
      this.enviados(academiaId, equipoIds),
    ]);

    return {
      activo: this.activo,
      saldo,
      paquetes: this.paquetes.ofertas(),
      pedido,
      instruccionesPago: parametros.instruccionesPago,
      enviados,
    };
  }

  /** A cuántos les llegaría, de cuántos acudientes con cuenta en Yako. */
  async alcance(
    academiaId: string,
    entrada: DestinoComunicado,
  ): Promise<{ personas: number; aceptan: number; saldo: SaldoAnuncios }> {
    this.exigirActivo();
    const destino = await this.comunicados.validarDestino(academiaId, entrada);
    const [{ todos, aceptan }, saldo] = await Promise.all([
      this.destinatarios(academiaId, entrada.alcance, destino),
      this.bolsa.saldoAnuncios(academiaId),
    ]);

    return { personas: todos.length, aceptan: aceptan.length, saldo };
  }

  // ------------------------------------------------------------- Imágenes

  async subirImagen(
    academiaId: string,
    usuarioId: string,
    contenido: Buffer,
  ): Promise<{ id: string }> {
    this.exigirActivo();
    const limpia = sanitizarImagenSinMetadatos(contenido);
    if (!limpia.ok) throw new BadRequestException(limpia.motivo);
    // Las plantillas de Meta no reciben WebP.
    if (limpia.formato.mime === 'image/webp') {
      throw new BadRequestException('Sube una imagen JPG o PNG');
    }
    const [{ sueltas }] = await this.db.db
      .select({ sueltas: count() })
      .from(anunciosImagenes)
      .where(and(eq(anunciosImagenes.academiaId, academiaId), isNull(anunciosImagenes.anuncioId)));
    if (sueltas >= MAX_SUELTAS) {
      throw new ConflictException('Subiste muchas imágenes sin enviarlas. Intenta mañana.');
    }

    const clave = `anuncios/${academiaId}/${randomUUID()}.${limpia.formato.extension}`;
    await this.r2.subir(clave, limpia.buffer, limpia.formato.mime);
    try {
      const [fila] = await this.db.db
        .insert(anunciosImagenes)
        .values({ academiaId, claveR2: `${PREFIJO_FOTO_R2}${clave}`, subidaPor: usuarioId })
        .returning({ id: anunciosImagenes.id });

      return fila;
    } catch (error) {
      await this.r2.eliminar(clave);
      throw error;
    }
  }

  /** Para el personal: las de un anuncio que puede ver, o las que está subiendo. */
  async imagenDeAcademia(
    academiaId: string,
    imagenId: string,
    usuarioId: string,
    equipoIds: readonly string[] | null,
  ): Promise<ObjetoR2> {
    const [fila] = await this.db.db
      .select({
        claveR2: anunciosImagenes.claveR2,
        anuncioId: anunciosImagenes.anuncioId,
        subidaPor: anunciosImagenes.subidaPor,
        equipoId: anuncios.equipoId,
      })
      .from(anunciosImagenes)
      .leftJoin(anuncios, eq(anuncios.id, anunciosImagenes.anuncioId))
      .where(and(eq(anunciosImagenes.id, imagenId), eq(anunciosImagenes.academiaId, academiaId)));
    const puede =
      fila &&
      (fila.anuncioId === null
        ? fila.subidaPor === usuarioId
        : equipoIds === null || (fila.equipoId !== null && equipoIds.includes(fila.equipoId)));

    return this.leer(puede ? fila.claveR2 : null);
  }

  async imagenDeFamilia(usuarioId: string, imagenId: string): Promise<ObjetoR2> {
    const [fila] = await this.db.db
      .select({ claveR2: anunciosImagenes.claveR2, anuncioId: anunciosImagenes.anuncioId })
      .from(anunciosImagenes)
      .where(eq(anunciosImagenes.id, imagenId));
    const suyo = fila?.anuncioId
      ? (await this.idsParaFamilia(usuarioId, 1, [fila.anuncioId])).length > 0
      : false;

    return this.leer(suyo ? fila.claveR2 : null);
  }

  private async leer(claveR2: string | null): Promise<ObjetoR2> {
    const clave = extraerClaveR2(claveR2);
    const objeto = clave ? await this.r2.obtener(clave) : null;
    if (!objeto) throw new NotFoundException('Imagen no encontrada');

    return objeto;
  }

  /** Tarea diaria: las que se subieron y no llegaron a ningún anuncio. */
  async borrarSueltas(ahora: Date = new Date()): Promise<number> {
    if (!this.r2.activo) return 0;
    const viejas = await this.db.db
      .select({ id: anunciosImagenes.id, claveR2: anunciosImagenes.claveR2 })
      .from(anunciosImagenes)
      .where(
        and(
          isNull(anunciosImagenes.anuncioId),
          lt(anunciosImagenes.creadoEn, new Date(ahora.getTime() - HORAS_SUELTAS * 3_600_000)),
        ),
      )
      .limit(200);
    let borradas = 0;
    for (const { id, claveR2 } of viejas) {
      // La fila primero: si alguien la usa en ese instante, el archivo se queda.
      const [borrada] = await this.db.db
        .delete(anunciosImagenes)
        .where(and(eq(anunciosImagenes.id, id), isNull(anunciosImagenes.anuncioId)))
        .returning({ id: anunciosImagenes.id });
      const clave = extraerClaveR2(claveR2);
      if (!borrada || !clave) continue;
      await this.r2.eliminar(clave);
      borradas += 1;
    }

    return borradas;
  }

  // --------------------------------------------------------------- Enviar

  async crear(
    academiaId: string,
    entrada: CrearAnuncioEntrada,
    usuarioId: string,
    ahora: Date = new Date(),
  ): Promise<{ id: string; destinatarios: number }> {
    this.exigirActivo();
    const destino = await this.comunicados.validarDestino(academiaId, entrada);
    const textos = this.textosDe(entrada.imagenes);
    const [subidas, { aceptan }, saldo] = await Promise.all([
      this.sueltasDe(academiaId, usuarioId, [...textos.keys()]),
      this.destinatarios(academiaId, entrada.alcance, destino),
      this.bolsa.saldoAnuncios(academiaId, ahora),
    ]);
    if (aceptan.length === 0) {
      throw new ConflictException('Nadie de ese grupo ha aceptado recibir anuncios');
    }
    if (aceptan.length > saldo.quedan) throw new ConflictException(NO_ALCANZA);
    // Antes de gastar nada: sin las imágenes en Meta no sale ninguno.
    for (const imagen of subidas) if (!imagen.mediaId) await this.subirAMeta(imagen);

    const id = await this.db.db.transaction(async (tx) => {
      const origen = await this.bolsa.apartarAnuncios(academiaId, aceptan.length, ahora, tx);
      if (!origen) throw new ConflictException(NO_ALCANZA);
      const [anuncio] = await tx
        .insert(anuncios)
        .values({
          academiaId,
          titulo: entrada.titulo,
          texto: entrada.texto,
          alcance: entrada.alcance,
          sedeId: destino.sedeId,
          categoriaId: destino.categoriaId,
          equipoId: destino.equipoId,
          gastados: aceptan.length,
          creadoPor: usuarioId,
          creadoEn: ahora,
        })
        .returning({ id: anuncios.id });
      let orden = 0;
      for (const [imagenId, texto] of textos) {
        const puestas = await tx
          .update(anunciosImagenes)
          .set({ anuncioId: anuncio.id, orden: orden++, texto })
          .where(and(eq(anunciosImagenes.id, imagenId), isNull(anunciosImagenes.anuncioId)))
          .returning({ id: anunciosImagenes.id });
        // Dos toques al botón: el segundo no manda ni gasta otra vez.
        if (puestas.length === 0) throw new ConflictException('Ese anuncio ya se envió');
      }
      const enviarDesde = cuandoEscribir(ahora);
      const envios = aceptan.map((destinatario, i) => ({
        academiaId,
        usuarioId: destinatario,
        tipo: 'anuncio' as const,
        referencia: anuncio.id,
        paqueteId: origen[i],
        creadoEn: ahora,
        gastadoEn: ahora,
        enviarDesde,
      }));
      for (let i = 0; i < envios.length; i += ENVIOS_POR_TANDA) {
        await tx.insert(whatsappEnvios).values(envios.slice(i, i + ENVIOS_POR_TANDA));
      }

      return anuncio.id;
    });
    this.whatsapp.programar();

    return { id, destinatarios: aceptan.length };
  }

  /** Lo que sale por WhatsApp. Apagados en el servidor, no sale y se devuelve. */
  async armarWhatsapp(usuarioId: string, ids: readonly string[]): Promise<AvisoArmado[]> {
    if (!this.activo) return [];
    const suyos = await this.idsParaFamilia(usuarioId, ids.length, ids);
    const [listos, medios] = await Promise.all([
      this.conImagenes(await this.filas(suyos)),
      this.mediosDe(suyos),
    ]);

    return listos.flatMap((a): AvisoArmado[] => {
      const imagenes = a.imagenes.flatMap(({ id, texto }) => {
        const mediaId = medios.get(id);
        return mediaId ? [{ mediaId, texto }] : [];
      });
      if (imagenes.length === 0 || imagenes.length < a.imagenes.length) return [];

      return [
        {
          referencias: [a.id],
          normal: { texto: `${a.titulo}\n\n${a.texto}` },
          plantilla: 'anuncio',
          parametros: [],
          anuncio: { academia: a.academiaNombre, titulo: a.titulo, texto: a.texto, imagenes },
          telegram: null,
        },
      ];
    });
  }

  // ----------------------------------------------------------------- Ver

  /** Los de sus academias si los tiene prendidos; si no, solo los que ya recibió. */
  async listarParaFamilia(usuarioId: string, limite = 30): Promise<AnuncioPanel[]> {
    const filas = await this.filas(await this.idsParaFamilia(usuarioId, limite));

    return this.conImagenes(filas);
  }

  private async idsParaFamilia(
    usuarioId: string,
    limite: number,
    ids?: readonly string[],
  ): Promise<string[]> {
    const [quiere, hijos] = await Promise.all([
      this.whatsapp.quiereAnuncios(usuarioId),
      this.comunicados.hijosEnEquipos(usuarioId),
    ]);
    if (hijos.length === 0) return [];
    const recibidos = await this.db.db
      .select({ id: whatsappEnvios.referencia })
      .from(whatsappEnvios)
      .where(
        and(
          eq(whatsappEnvios.usuarioId, usuarioId),
          eq(whatsappEnvios.tipo, 'anuncio'),
          inArray(whatsappEnvios.estado, ['enviado', 'entregado', 'leido']),
        ),
      );
    const deSusAcademias = inArray(anuncios.academiaId, [
      ...new Set(hijos.map((h) => h.academiaId)),
    ]);
    const visibles = [
      ...(quiere ? condicionesParaHijos(anuncios, hijos) : []),
      ...(recibidos.length > 0
        ? [
            and(
              deSusAcademias,
              inArray(
                anuncios.id,
                recibidos.map((r) => r.id),
              ),
            ),
          ]
        : []),
    ];
    if (visibles.length === 0) return [];
    const filas = await this.db.db
      .select({ id: anuncios.id })
      .from(anuncios)
      .where(and(or(...visibles), ids ? inArray(anuncios.id, [...ids]) : undefined))
      .orderBy(desc(anuncios.creadoEn))
      .limit(limite);

    return filas.map((f) => f.id);
  }

  private async enviados(
    academiaId: string,
    equipoIds: readonly string[] | null,
    limite = 50,
  ): Promise<AnuncioEnviado[]> {
    if (equipoIds?.length === 0) return [];
    const ids = await this.db.db
      .select({ id: anuncios.id })
      .from(anuncios)
      .where(
        and(
          eq(anuncios.academiaId, academiaId),
          equipoIds ? inArray(anuncios.equipoId, [...equipoIds]) : undefined,
        ),
      )
      .orderBy(desc(anuncios.creadoEn))
      .limit(limite);
    const filas = await this.filas(ids.map((f) => f.id));
    const conImagenes = await this.conImagenes(filas);

    return conImagenes.map((a, i) => ({
      ...a,
      alcance: filas[i].alcance,
      destino: destinoDe(filas[i]),
      creadoPor: filas[i].creadoPor,
      gastados: filas[i].gastados,
    }));
  }

  private async filas(ids: readonly string[]) {
    if (ids.length === 0) return [];

    return this.db.db
      .select({
        id: anuncios.id,
        academiaId: anuncios.academiaId,
        academiaNombre: academias.nombre,
        titulo: anuncios.titulo,
        texto: anuncios.texto,
        alcance: anuncios.alcance,
        sedeId: anuncios.sedeId,
        sedeNombre: sedes.nombre,
        categoriaId: anuncios.categoriaId,
        categoriaNombre: categorias.nombre,
        equipoId: anuncios.equipoId,
        equipoNombre: equipos.nombre,
        gastados: anuncios.gastados,
        creadoPor: usuarios.nombre,
        creadoEn: anuncios.creadoEn,
      })
      .from(anuncios)
      .innerJoin(academias, eq(academias.id, anuncios.academiaId))
      .leftJoin(sedes, eq(sedes.id, anuncios.sedeId))
      .leftJoin(categorias, eq(categorias.id, anuncios.categoriaId))
      .leftJoin(equipos, eq(equipos.id, anuncios.equipoId))
      .leftJoin(usuarios, eq(usuarios.id, anuncios.creadoPor))
      .where(inArray(anuncios.id, [...ids]))
      .orderBy(desc(anuncios.creadoEn));
  }

  private async conImagenes(
    filas: readonly {
      id: string;
      academiaId: string;
      academiaNombre: string;
      titulo: string;
      texto: string;
      creadoEn: Date;
    }[],
  ): Promise<AnuncioPanel[]> {
    if (filas.length === 0) return [];
    const imagenes = await this.db.db
      .select({
        id: anunciosImagenes.id,
        texto: anunciosImagenes.texto,
        anuncioId: anunciosImagenes.anuncioId,
      })
      .from(anunciosImagenes)
      .where(
        inArray(
          anunciosImagenes.anuncioId,
          filas.map((f) => f.id),
        ),
      )
      .orderBy(asc(anunciosImagenes.orden));

    return filas.map((f) => ({
      id: f.id,
      academiaId: f.academiaId,
      academiaNombre: f.academiaNombre,
      titulo: f.titulo,
      texto: f.texto,
      imagenes: imagenes
        .filter((i) => i.anuncioId === f.id)
        .map(({ id, texto }) => ({ id, texto })),
      creadoEn: f.creadoEn.toISOString(),
    }));
  }

  // ------------------------------------------------------------- Internos

  private exigirActivo(): void {
    if (!this.activo) throw new ForbiddenException('Los anuncios todavía no están activos');
  }

  /** Una sola va sin texto; en el carrusel cada una lleva el suyo. */
  private textosDe(imagenes: CrearAnuncioEntrada['imagenes']): Map<string, string | null> {
    const carrusel = imagenes.length > 1;
    if (carrusel && imagenes.some((i) => !i.texto)) {
      throw new BadRequestException('Escribe el texto de cada imagen');
    }
    const textos = new Map(imagenes.map((i) => [i.id, carrusel ? (i.texto ?? null) : null]));
    if (textos.size !== imagenes.length || textos.size > MAX_IMAGENES_ANUNCIO) {
      throw new BadRequestException(`Sube de 1 a ${MAX_IMAGENES_ANUNCIO} imágenes distintas`);
    }

    return textos;
  }

  private async sueltasDe(academiaId: string, usuarioId: string, ids: readonly string[]) {
    const filas = await this.db.db
      .select({
        id: anunciosImagenes.id,
        claveR2: anunciosImagenes.claveR2,
        mediaId: anunciosImagenes.mediaId,
      })
      .from(anunciosImagenes)
      .where(
        and(
          inArray(anunciosImagenes.id, [...ids]),
          eq(anunciosImagenes.academiaId, academiaId),
          eq(anunciosImagenes.subidaPor, usuarioId),
          isNull(anunciosImagenes.anuncioId),
        ),
      );
    if (filas.length !== ids.length) {
      throw new BadRequestException('Vuelve a subir las imágenes: alguna ya no está');
    }

    return filas;
  }

  private async subirAMeta(imagen: { id: string; claveR2: string }): Promise<void> {
    const objeto = await this.leer(imagen.claveR2);
    let mediaId: string;
    try {
      mediaId = await this.adaptador.subirImagen(objeto);
    } catch (error) {
      this.logger.warn(
        `Meta no recibió una imagen de anuncio: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadGatewayException('WhatsApp no recibió una imagen. Intenta de nuevo.');
    }
    await this.db.db
      .update(anunciosImagenes)
      .set({ mediaId })
      .where(eq(anunciosImagenes.id, imagen.id));
  }

  private async mediosDe(anuncioIds: readonly string[]): Promise<Map<string, string>> {
    if (anuncioIds.length === 0) return new Map();
    const filas = await this.db.db
      .select({ id: anunciosImagenes.id, mediaId: anunciosImagenes.mediaId })
      .from(anunciosImagenes)
      .where(inArray(anunciosImagenes.anuncioId, [...anuncioIds]));

    return new Map(filas.flatMap((f) => (f.mediaId ? [[f.id, f.mediaId] as const] : [])));
  }

  private async destinatarios(
    academiaId: string,
    alcance: AlcanceComunicado,
    destino: { sedeId: string | null; categoriaId: string | null; equipoId: string | null },
  ): Promise<{ todos: string[]; aceptan: string[] }> {
    const personaIds = await this.comunicados.personasAlcanzadas(academiaId, alcance, destino);
    const tutores = personaIds.length > 0 ? await this.notificador.tutoresDe(personaIds) : [];
    const todos = [...new Set(tutores.map((t) => t.usuarioId))];
    const aceptan = await this.whatsapp.quienesReciben(todos, 'anuncio');

    return { todos, aceptan: todos.filter((id) => aceptan.has(id)) };
  }
}

const NO_ALCANZA = 'No te alcanza. Escoge menos destinatarios o compra un paquete.';
