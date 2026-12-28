import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import type { ImagenAdjunta } from '../channels/channel.types';
import { BolsaWhatsappService } from '../channels/whatsapp/bolsa-whatsapp.service';
import { TypedConfigService } from '../config/config.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService } from '../db/db.service';
import { academias, paquetesAnuncios } from '../db/schema';
import { textos } from '../textos/facturacion';
import { NotificadorService } from './notificador.service';

const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LARGO_CODIGO = 5;
const INTENTOS_CODIGO = 5;

export interface OfertaPaquete {
  nombre: string;
  mensajes: number;
  precio: number;
}

export interface PedidoPaquete extends OfertaPaquete {
  id: string;
  codigo: string;
  pedidoEn: string;
  comprobanteEn: string | null;
}

export interface PaquetePorActivar extends PedidoPaquete {
  academia: string;
}

type Paquete = typeof paquetesAnuncios.$inferSelect;

/**
 * Los paquetes de anuncios que compra una academia: se piden en el panel, se
 * pagan por transferencia y el equipo de Yako los activa desde su chat.
 */
@Injectable()
export class PaquetesAnunciosService {
  constructor(
    private readonly db: DbService,
    private readonly config: TypedConfigService,
    private readonly bolsa: BolsaWhatsappService,
    private readonly notificador: NotificadorService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  /** Sin el chat de Yako nadie podría activarlos: no se ofrecen. */
  get disponibles(): boolean {
    return this.bolsa.anunciosActivos && Boolean(this.config.get('YAKO_ALERTAS_CHAT_ID'));
  }

  ofertas(): OfertaPaquete[] {
    return this.disponibles ? this.config.get('WHATSAPP_PAQUETES_ANUNCIOS') : [];
  }

  async pedido(academiaId: string): Promise<PedidoPaquete | null> {
    const [fila] = await this.db.db
      .select()
      .from(paquetesAnuncios)
      .where(
        and(eq(paquetesAnuncios.academiaId, academiaId), eq(paquetesAnuncios.estado, 'pendiente')),
      );

    return fila ? pedidoDe(fila) : null;
  }

  async pedir(academiaId: string, usuarioId: string, mensajes: number): Promise<PedidoPaquete> {
    const oferta = this.ofertas().find((o) => o.mensajes === mensajes);
    if (!oferta) throw new BadRequestException('Ese paquete ya no está. Escoge otro.');
    const nuevo = await this.crear(academiaId, usuarioId, oferta);
    await this.notificador.avisarEquipoYako(
      textos.paquetePedido({ ...nuevo, academia: await this.nombreDe(academiaId) }),
    );

    return pedidoDe(nuevo);
  }

  /** Va directo al chat de Yako: no se guarda copia. */
  async enviarComprobante(
    academiaId: string,
    paqueteId: string,
    imagen: ImagenAdjunta,
  ): Promise<PedidoPaquete> {
    const [fila] = await this.db.db
      .select()
      .from(paquetesAnuncios)
      .where(this.pendiente(paqueteId, academiaId));
    if (!fila) throw new NotFoundException('Ese pedido ya no está pendiente');
    const llego = await this.notificador.avisarEquipoYako(
      textos.paqueteComprobante({ ...fila, academia: await this.nombreDe(academiaId) }),
      { foto: imagen },
    );
    if (!llego) {
      throw new ServiceUnavailableException('No pudimos enviar el comprobante. Intenta de nuevo.');
    }
    const [enviado] = await this.db.db
      .update(paquetesAnuncios)
      .set({ comprobanteEn: new Date() })
      .where(eq(paquetesAnuncios.id, paqueteId))
      .returning();

    return pedidoDe(enviado);
  }

  async cancelar(academiaId: string, paqueteId: string): Promise<void> {
    const cancelados = await this.db.db
      .update(paquetesAnuncios)
      .set({ estado: 'cancelado' })
      .where(this.pendiente(paqueteId, academiaId))
      .returning();
    if (cancelados.length === 0) throw new NotFoundException('Ese pedido ya no está pendiente');
    // Si ya había mandado el pago, Yako tiene que saberlo.
    if (cancelados[0].comprobanteEn) {
      await this.notificador.avisarEquipoYako(
        textos.paqueteCancelado({ ...cancelados[0], academia: await this.nombreDe(academiaId) }),
      );
    }
  }

  // ---------------------------------------------------------- Equipo de Yako

  esChatDeYako(chatId: string): boolean {
    return chatId === this.config.get('YAKO_ALERTAS_CHAT_ID');
  }

  async porActivar(): Promise<PaquetePorActivar[]> {
    const filas = await this.db.db
      .select({ paquete: paquetesAnuncios, academia: academias.nombre })
      .from(paquetesAnuncios)
      .innerJoin(academias, eq(academias.id, paquetesAnuncios.academiaId))
      .where(eq(paquetesAnuncios.estado, 'pendiente'))
      .orderBy(asc(paquetesAnuncios.creadoEn));

    return filas.map(({ paquete, academia }) => ({ ...pedidoDe(paquete), academia }));
  }

  /** `false` si ya no estaba pendiente. */
  async activar(paqueteId: string, usuarioId: string | null): Promise<boolean> {
    const [activado] = await this.db.db
      .update(paquetesAnuncios)
      .set({ estado: 'activo', activadoEn: new Date(), activadoPor: usuarioId })
      .where(this.pendiente(paqueteId))
      .returning();
    if (!activado) return false;
    await this.eventosDominio?.emitirNovedadStaff({ academiaId: activado.academiaId });

    return true;
  }

  // ----------------------------------------------------------------- Internos

  private pendiente(paqueteId: string, academiaId?: string) {
    return and(
      eq(paquetesAnuncios.id, paqueteId),
      eq(paquetesAnuncios.estado, 'pendiente'),
      academiaId ? eq(paquetesAnuncios.academiaId, academiaId) : undefined,
    );
  }

  private async crear(
    academiaId: string,
    usuarioId: string,
    oferta: OfertaPaquete,
  ): Promise<Paquete> {
    for (let intento = 0; intento < INTENTOS_CODIGO; intento += 1) {
      const [fila] = await this.db.db
        .insert(paquetesAnuncios)
        .values({ academiaId, codigo: codigoNuevo(), pedidoPor: usuarioId, ...oferta })
        .onConflictDoNothing()
        .returning();
      if (fila) return fila;
      if (await this.pedido(academiaId)) {
        throw new ConflictException('Ya tienes un paquete pendiente de pago');
      }
    }
    throw new ServiceUnavailableException('No se pudo crear el pedido. Intenta de nuevo.');
  }

  private async nombreDe(academiaId: string): Promise<string> {
    const [fila] = await this.db.db
      .select({ nombre: academias.nombre })
      .from(academias)
      .where(eq(academias.id, academiaId));

    return fila?.nombre ?? '';
  }
}

const codigoNuevo = (): string =>
  `PAQ-${Array.from({ length: LARGO_CODIGO }, () => ALFABETO[randomInt(ALFABETO.length)]).join('')}`;

const pedidoDe = (p: Paquete): PedidoPaquete => ({
  id: p.id,
  codigo: p.codigo,
  nombre: p.nombre,
  mensajes: p.mensajes,
  precio: p.precio,
  pedidoEn: p.creadoEn.toISOString(),
  comprobanteEn: p.comprobanteEn?.toISOString() ?? null,
});
