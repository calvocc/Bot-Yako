import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import { botonComando } from '../conversacion/comandos';
import { DbService } from '../db/db.service';
import {
  academias,
  cuentasCobro,
  jugadores,
  pagosCobro,
  personas,
  usuariosJugadores,
} from '../db/schema';
import { MembresiasService } from '../identidad/membresias.service';
import { hoyLocal } from '../partidos/fechas';
import { nombreDeArchivo, type DocumentoPdf } from '../pdf/documento';
import { renderizarPdf } from '../pdf/render';
import { textos } from '../textos/cobros';
import { estadoDeCuenta } from './calculo';
import { CobrosService } from './cobros.service';
import {
  documentoComprobante,
  documentoPazYSalvo,
  numeroComprobante,
  puedePazYSalvo,
} from './documentos';

export const COMANDO_COMPROBANTE = 'comprobante';
export const COMANDO_PAZ_Y_SALVO = 'pazysalvo';

/** Niños por página en la lista de paz y salvo del admin (Telegram: hasta 100 botones). */
export const NINOS_POR_PAGINA_PAZ = 40;

/** Cuentas pagadas que se listan en el paz y salvo. */
const PAGADAS_EN_PAZ_Y_SALVO = 6;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `a.<academiaId>` o `a.<academiaId>.<pagina>`: la lista del admin. */
const LISTA = /^a\.([0-9a-f-]{36})(?:\.(\d{1,3}))?$/i;

/**
 * Comprobante de cada pago y paz y salvo, en PDF. Se dibujan al tocar el
 * botón (`cmd:comprobante:<pagoId>`, `cmd:pazysalvo:<personaId>`) a partir
 * de la base, sin guardar nada: el botón sirve aunque el mensaje sea viejo.
 * Los ve el admin de la academia y los papás vinculados al niño. Solo leen,
 * así que siguen andando en solo lectura.
 */
@Injectable()
export class ComprobantesService {
  private readonly logger = new Logger(ComprobantesService.name);

  constructor(
    private readonly db: DbService,
    private readonly membresias: MembresiasService,
    private readonly cobros: CobrosService,
  ) {}

  /** `cmd:comprobante:<pagoId>`. */
  async comprobante(pagoId: string | undefined, usuarioId?: string): Promise<RespuestaBot> {
    if (!usuarioId || !pagoId || !UUID.test(pagoId)) return { texto: textos.noDisponible };

    const [pago] = await this.db.db
      .select({
        cuentaId: pagosCobro.cuentaId,
        numero: pagosCobro.numero,
        monto: pagosCobro.monto,
        fecha: pagosCobro.fecha,
        medio: pagosCobro.medio,
        referencia: pagosCobro.referencia,
        academiaId: cuentasCobro.academiaId,
        academia: academias.nombre,
        personaId: cuentasCobro.personaId,
        nino: personas.nombre,
        concepto: cuentasCobro.concepto,
        descripcion: cuentasCobro.descripcion,
        anio: cuentasCobro.anio,
        mes: cuentasCobro.mes,
        valor: cuentasCobro.valor,
        valorYako: cuentasCobro.valorYako,
        venceEn: cuentasCobro.venceEn,
        prontoPagoHasta: cuentasCobro.prontoPagoHasta,
        valorProntoPago: cuentasCobro.valorProntoPago,
      })
      .from(pagosCobro)
      .innerJoin(cuentasCobro, eq(cuentasCobro.id, pagosCobro.cuentaId))
      .innerJoin(personas, eq(personas.id, cuentasCobro.personaId))
      .innerJoin(academias, eq(academias.id, cuentasCobro.academiaId))
      .where(eq(pagosCobro.id, pagoId))
      .limit(1);

    if (!pago || !(await this.puedeVer(usuarioId, pago.academiaId, pago.personaId))) {
      return { texto: textos.noDisponible };
    }

    // Cómo quedó la cuenta con este pago: los registrados hasta él, el día del pago.
    const hastaEste = await this.db.db
      .select({ monto: pagosCobro.monto, fecha: pagosCobro.fecha })
      .from(pagosCobro)
      .where(
        and(
          eq(pagosCobro.cuentaId, pago.cuentaId),
          // Comparado en la base: un `Date` de JS pierde los microsegundos.
          sql`(${pagosCobro.creadoEn}, ${pagosCobro.id}) <= (select p.creado_en, p.id from pagos_cobro p where p.id = ${pagoId})`,
        ),
      );
    const estado = estadoDeCuenta(pago, hastaEste, pago.fecha);

    return this.enPdf(
      documentoComprobante({
        academia: pago.academia,
        nino: pago.nino,
        numero: pago.numero ?? 0,
        monto: pago.monto,
        fecha: pago.fecha,
        medio: pago.medio,
        referencia: pago.referencia,
        cuenta: pago,
        estado,
      }),
    );
  }

  /**
   * `cmd:pazysalvo:<personaId>` (papá o admin), o `cmd:pazysalvo:a.<academiaId>`
   * (admin): la lista de niños sin nada vencido para elegir.
   */
  async pazYSalvo(
    argumento: string | undefined,
    usuarioId?: string,
    hoy: string = hoyLocal(),
  ): Promise<RespuestaBot> {
    if (!usuarioId || !argumento) return { texto: textos.noDisponible };

    const lista = LISTA.exec(argumento);

    if (lista) return this.listaPazYSalvo(lista[1], Number(lista[2] ?? 0), usuarioId, hoy);
    if (!UUID.test(argumento)) return { texto: textos.noDisponible };

    const [nino] = await this.db.db
      .select({
        nombre: personas.nombre,
        academiaId: personas.academiaId,
        academia: academias.nombre,
      })
      .from(personas)
      .innerJoin(academias, eq(academias.id, personas.academiaId))
      .where(eq(personas.id, argumento))
      .limit(1);

    if (!nino?.academiaId || !(await this.puedeVer(usuarioId, nino.academiaId, argumento))) {
      return { texto: textos.noDisponible };
    }

    const pendientes = await this.cobros.pendientesDe(nino.academiaId, argumento, hoy);
    const vigentes = pendientes.flatMap((c) =>
      c.estado.pagada ? [] : [{ ...c, saldo: c.estado.saldo, vencida: c.estado.vencida }],
    );

    if (!puedePazYSalvo(vigentes)) {
      const vencido = vigentes.filter((c) => c.vencida).reduce((s, c) => s + c.saldo, 0);

      return { texto: textos.sinPazYSalvo(nino.nombre, vencido) };
    }

    const pagadas = await this.db.db
      .select({
        concepto: cuentasCobro.concepto,
        descripcion: cuentasCobro.descripcion,
        anio: cuentasCobro.anio,
        mes: cuentasCobro.mes,
        pagado: cuentasCobro.pagado,
        pagadaEn: cuentasCobro.pagadaEn,
      })
      .from(cuentasCobro)
      .where(and(eq(cuentasCobro.personaId, argumento), eq(cuentasCobro.estado, 'pagada')))
      .orderBy(desc(cuentasCobro.pagadaEn), desc(cuentasCobro.anio), desc(cuentasCobro.mes))
      .limit(PAGADAS_EN_PAZ_Y_SALVO);

    return this.enPdf(
      documentoPazYSalvo({
        academia: nino.academia,
        nino: nino.nombre,
        hoy,
        porVencer: vigentes,
        pagadas: pagadas.flatMap((p) => (p.pagadaEn ? [{ ...p, pagadaEn: p.pagadaEn }] : [])),
      }),
    );
  }

  /** Los botones de comprobante y paz y salvo de `/mispagos`. */
  async botonesMisPagos(
    hijos: {
      personaId: string;
      nombre: string;
      pendientes: { estado: { pagada: boolean; vencida?: boolean } }[];
    }[],
    porHijo = 3,
  ): Promise<Boton[]> {
    if (hijos.length === 0) return [];

    const pagos = await this.db.db
      .select({
        id: pagosCobro.id,
        numero: pagosCobro.numero,
        monto: pagosCobro.monto,
        personaId: cuentasCobro.personaId,
      })
      .from(pagosCobro)
      .innerJoin(cuentasCobro, eq(cuentasCobro.id, pagosCobro.cuentaId))
      .where(
        inArray(
          cuentasCobro.personaId,
          hijos.map((h) => h.personaId),
        ),
      )
      .orderBy(desc(pagosCobro.fecha), desc(pagosCobro.creadoEn));
    const varios = hijos.length > 1;

    return hijos.flatMap((h) => {
      const sinVencidas = h.pendientes.every((c) => c.estado.pagada || !c.estado.vencida);
      const propios = pagos.filter((p) => p.personaId === h.personaId).slice(0, porHijo);
      const nombre = varios ? ` · ${primerNombre(h.nombre)}` : '';

      return [
        ...propios.map((p) =>
          botonComando(
            COMANDO_COMPROBANTE,
            textos.botonComprobante(numeroComprobante(p.numero ?? 0), p.monto, nombre),
            p.id,
          ),
        ),
        ...(sinVencidas
          ? [botonComando(COMANDO_PAZ_Y_SALVO, `${textos.botonPazYSalvo}${nombre}`, h.personaId)]
          : []),
      ];
    });
  }

  private async listaPazYSalvo(
    academiaId: string,
    pagina: number,
    usuarioId: string,
    hoy: string,
  ): Promise<RespuestaBot> {
    if (!(await this.membresias.esAdminDeAcademia(usuarioId, academiaId))) {
      return { texto: textos.noDisponible };
    }

    const [ninos, cartera] = await Promise.all([
      this.cobros.ninosActivos(academiaId, hoy),
      this.cobros.cartera(academiaId, hoy),
    ]);
    const conVencidas = new Set(
      cartera.pendientes.filter((p) => p.diasAtraso > 0).map((p) => p.personaId),
    );
    const elegibles = ninos.filter((n) => !conVencidas.has(n.personaId));

    if (elegibles.length === 0) return { texto: textos.nadieEnPazYSalvo };

    const paginas = Math.ceil(elegibles.length / NINOS_POR_PAGINA_PAZ);
    const actual = Math.min(Math.max(pagina, 0), paginas - 1);
    const desde = actual * NINOS_POR_PAGINA_PAZ;

    return {
      texto: textos.elegirPazYSalvo(conVencidas.size),
      botones: [
        ...elegibles
          .slice(desde, desde + NINOS_POR_PAGINA_PAZ)
          .map((n) => botonComando(COMANDO_PAZ_Y_SALVO, n.nombre, n.personaId)),
        ...(actual > 0
          ? [
              botonComando(
                COMANDO_PAZ_Y_SALVO,
                textos.botonAnteriores,
                `a.${academiaId}.${actual - 1}`,
              ),
            ]
          : []),
        ...(actual < paginas - 1
          ? [
              botonComando(
                COMANDO_PAZ_Y_SALVO,
                textos.botonSiguientes,
                `a.${academiaId}.${actual + 1}`,
              ),
            ]
          : []),
      ],
    };
  }

  /** El admin de la academia, o un papá vinculado al niño. */
  private async puedeVer(usuarioId: string, academiaId: string, personaId: string) {
    const [tutor] = await this.db.db
      .select({ jugadorId: usuariosJugadores.jugadorId })
      .from(usuariosJugadores)
      .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
      .where(and(eq(usuariosJugadores.usuarioId, usuarioId), eq(jugadores.personaId, personaId)))
      .limit(1);

    return Boolean(tutor) || this.membresias.esAdminDeAcademia(usuarioId, academiaId);
  }

  private async enPdf(documento: DocumentoPdf): Promise<RespuestaBot> {
    try {
      return {
        texto: `📄 ${documento.titulo}${documento.subtitulo ? ` · ${documento.subtitulo}` : ''}`,
        documento: {
          nombre: nombreDeArchivo(documento),
          contenido: await renderizarPdf(documento),
        },
      };
    } catch (error) {
      this.logger.error(
        `No se pudo generar el PDF "${documento.titulo}"`,
        error instanceof Error ? error.stack : String(error),
      );

      return { texto: textos.pdfFallo };
    }
  }
}

function primerNombre(nombre: string): string {
  return nombre.trim().split(/\s+/)[0] ?? nombre;
}
