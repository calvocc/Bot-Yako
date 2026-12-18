import { Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import { botonComando } from '../conversacion/comandos';
import { DbService } from '../db/db.service';
import {
  academias,
  acudientesContacto,
  cuentasCobro,
  jugadores,
  pagosCobro,
  personas,
  usuariosJugadores,
} from '../db/schema';
import { MembresiasService } from '../identidad/membresias.service';
import { condicionEstaPersonaActiva } from '../jugadores/visibilidad';
import { hoyLocal } from '../partidos/fechas';
import { nombreDeArchivo, type DocumentoPdf } from '../pdf/documento';
import { renderizarPdf } from '../pdf/render';
import { textos } from '../textos/cobros';
import { estadoDeCuenta } from './calculo';
import { CobrosService, type ConsultaInvitadasSinCobros } from './cobros.service';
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

export interface FiltroAccesoComprobante {
  /** Si se indica, exige que el pago o niño pertenezca exactamente a esta academia. */
  academiaId?: string;
  /** Solo admite vínculos de padre/acudiente (cara `familia`), nunca rol admin. */
  soloTutor?: boolean;
  /** Solo admite rol admin de la academia (cara `academia`), nunca tutor de otra cara. */
  soloAdmin?: boolean;
  /** El controlador HTTP ya validó el permiso granular `cobros_cartera` en la academia. */
  autorizadoPorPanel?: boolean;
}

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
  private invitadasSinCobros?: ConsultaInvitadasSinCobros;

  constructor(
    private readonly db: DbService,
    private readonly membresias: MembresiasService,
    private readonly cobros: CobrosService,
  ) {}

  registrarConsultaInvitadasSinCobros(fn: ConsultaInvitadasSinCobros): void {
    this.invitadasSinCobros = fn;
  }

  /** `cmd:comprobante:<pagoId>`. */
  async comprobante(pagoId: string | undefined, usuarioId?: string): Promise<RespuestaBot> {
    const documento = await this.documentoComprobante(pagoId, usuarioId);

    return documento ? this.enPdf(documento) : { texto: textos.noDisponible };
  }

  /** El comprobante sin dibujar, o `null` si no existe o el usuario no puede verlo. */
  async documentoComprobante(
    pagoId: string | undefined,
    usuarioId?: string,
    filtro: FiltroAccesoComprobante = {},
  ): Promise<DocumentoPdf | null> {
    if (!usuarioId || !pagoId || !UUID.test(pagoId)) return null;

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

    if (
      !pago ||
      (filtro.academiaId && pago.academiaId !== filtro.academiaId) ||
      !(await this.puedeVer(usuarioId, pago.academiaId, pago.personaId, filtro))
    ) {
      return null;
    }

    if (filtro.soloTutor && this.invitadasSinCobros) {
      const ocultas = await this.invitadasSinCobros([pago.academiaId], hoyLocal());
      if (ocultas.has(pago.academiaId)) return null;
    }

    // Cómo quedó la cuenta con este pago: los registrados hasta él.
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
    // Se mira el día más reciente de esos pagos, no el de este: un abono
    // anotado con fecha atrasada no vuelve a abrir el pronto pago que un
    // pago anterior ya dejó vencer.
    const ultimoDia = hastaEste.reduce((max, p) => (p.fecha > max ? p.fecha : max), pago.fecha);
    const estado = estadoDeCuenta(pago, hastaEste, ultimoDia);

    return documentoComprobante({
      academia: pago.academia,
      nino: pago.nino,
      numero: pago.numero ?? 0,
      monto: pago.monto,
      fecha: pago.fecha,
      medio: pago.medio,
      referencia: pago.referencia,
      cuenta: pago,
      estado,
    });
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

    const resultado = await this.documentoPazYSalvo(argumento, usuarioId, hoy);

    if (resultado.tipo === 'no_disponible') return { texto: textos.noDisponible };
    if (resultado.tipo === 'con_vencido') {
      return { texto: textos.sinPazYSalvo(resultado.nombre, resultado.vencido) };
    }

    return this.enPdf(resultado.documento);
  }

  /**
   * El paz y salvo listo para dibujar en PDF, compartido entre el bot y la API
   * `/api/v1` (admin y familia).
   */
  async documentoPazYSalvo(
    personaId: string | undefined,
    usuarioId?: string,
    hoy: string = hoyLocal(),
    filtro: FiltroAccesoComprobante = {},
  ): Promise<
    | { tipo: 'ok'; documento: DocumentoPdf }
    | { tipo: 'con_vencido'; nombre: string; vencido: number }
    | { tipo: 'no_disponible' }
  > {
    if (!usuarioId || !personaId || !UUID.test(personaId)) return { tipo: 'no_disponible' };

    const [nino] = await this.db.db
      .select({
        nombre: personas.nombre,
        academiaId: personas.academiaId,
        academia: academias.nombre,
      })
      .from(personas)
      .innerJoin(academias, eq(academias.id, personas.academiaId))
      .where(eq(personas.id, personaId))
      .limit(1);

    if (
      !nino?.academiaId ||
      (filtro.academiaId && nino.academiaId !== filtro.academiaId) ||
      !(await this.puedeVer(usuarioId, nino.academiaId, personaId, filtro))
    ) {
      return { tipo: 'no_disponible' };
    }

    if (filtro.soloTutor && this.invitadasSinCobros) {
      const ocultas = await this.invitadasSinCobros([nino.academiaId], hoy);
      if (ocultas.has(nino.academiaId)) return { tipo: 'no_disponible' };
    }

    const pendientes = await this.cobros.pendientesDe(nino.academiaId, personaId, hoy);
    // Saldo pleno: el paz y salvo vale después del plazo del pronto pago.
    const vigentes = pendientes.flatMap((c) =>
      c.estado.pagada
        ? []
        : [{ ...c, saldo: c.valor - c.estado.pagado, vencida: c.estado.vencida }],
    );

    if (!puedePazYSalvo(vigentes)) {
      const vencido = vigentes.filter((c) => c.vencida).reduce((s, c) => s + c.saldo, 0);

      return { tipo: 'con_vencido', nombre: nino.nombre, vencido };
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
      .where(and(eq(cuentasCobro.personaId, personaId), eq(cuentasCobro.estado, 'pagada')))
      .orderBy(desc(cuentasCobro.pagadaEn), desc(cuentasCobro.anio), desc(cuentasCobro.mes))
      .limit(PAGADAS_EN_PAZ_Y_SALVO);

    return {
      tipo: 'ok',
      documento: documentoPazYSalvo({
        academia: nino.academia,
        nino: nino.nombre,
        hoy,
        porVencer: vigentes,
        pagadas: pagadas.flatMap((p) => (p.pagadaEn ? [{ ...p, pagadaEn: p.pagadaEn }] : [])),
      }),
    };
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

    // Solo los últimos `porHijo` de cada niño, recortados en la base: el
    // historial crece con los años y `/mispagos` se abre seguido.
    const pagos = await this.db.db.execute<{
      id: string;
      numero: number | null;
      monto: number;
      persona_id: string;
    }>(sql`
      select id, numero, monto, persona_id
      from (
        select p.id, p.numero, p.monto, cuentas_cobro.persona_id,
               row_number() over (
                 partition by cuentas_cobro.persona_id
                 order by p.fecha desc, p.creado_en desc, p.id desc
               ) as n
        from pagos_cobro p
        join cuentas_cobro on cuentas_cobro.id = p.cuenta_id
        where ${inArray(
          cuentasCobro.personaId,
          hijos.map((h) => h.personaId),
        )}
      ) ultimos
      where n <= ${porHijo}
      order by n
    `);
    const varios = hijos.length > 1;

    return hijos.flatMap((h) => {
      const sinVencidas = h.pendientes.every((c) => c.estado.pagada || !c.estado.vencida);
      const propios = pagos.filter((p) => p.persona_id === h.personaId);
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

    // Los activos y también los que ya no están pero tienen historial de
    // cobro: el paz y salvo se pide sobre todo cuando un niño se retira.
    // `personas.id` va escrito a mano en las subconsultas: en los campos del
    // select Drizzle lo deja sin tabla y chocaría con `cuentas_cobro.id`.
    const ninos = await this.db.db
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        activo: sql<boolean>`${condicionEstaPersonaActiva(hoy)}`,
        conVencidas: sql<boolean>`exists (select 1 from cuentas_cobro c where c.persona_id = personas.id and c.estado = 'pendiente' and c.vence_en < ${hoy})`,
      })
      .from(personas)
      .where(
        and(
          eq(personas.academiaId, academiaId),
          or(
            condicionEstaPersonaActiva(hoy),
            sql`exists (select 1 from cuentas_cobro c where c.persona_id = personas.id)`,
          ),
        ),
      )
      .orderBy(asc(personas.nombre));
    const elegibles = ninos
      .filter((n) => !n.conVencidas)
      .sort((a, b) => Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre));
    const excluidos = ninos.length - elegibles.length;

    if (elegibles.length === 0) return { texto: textos.nadieEnPazYSalvo };

    const paginas = Math.ceil(elegibles.length / NINOS_POR_PAGINA_PAZ);
    const actual = Math.min(Math.max(pagina, 0), paginas - 1);
    const desde = actual * NINOS_POR_PAGINA_PAZ;

    return {
      texto: textos.elegirPazYSalvo(excluidos),
      botones: [
        ...elegibles
          .slice(desde, desde + NINOS_POR_PAGINA_PAZ)
          .map((n) =>
            botonComando(
              COMANDO_PAZ_Y_SALVO,
              n.activo ? n.nombre : textos.ninoInactivo(n.nombre),
              n.personaId,
            ),
          ),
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

  /** El admin de la academia, o un papá vinculado al niño (por ficha o acudiente). */
  private async puedeVer(
    usuarioId: string,
    academiaId: string,
    personaId: string,
    filtro: FiltroAccesoComprobante = {},
  ): Promise<boolean> {
    if (filtro.autorizadoPorPanel) return true;
    if (filtro.soloAdmin) {
      return this.membresias.esAdminDeAcademia(usuarioId, academiaId);
    }

    const [tutor] = await this.db.db
      .select({ jugadorId: usuariosJugadores.jugadorId })
      .from(usuariosJugadores)
      .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
      .where(and(eq(usuariosJugadores.usuarioId, usuarioId), eq(jugadores.personaId, personaId)))
      .limit(1);

    if (tutor) return true;

    const [acudiente] = await this.db.db
      .select({ id: acudientesContacto.id })
      .from(acudientesContacto)
      .where(
        and(
          eq(acudientesContacto.usuarioId, usuarioId),
          eq(acudientesContacto.personaId, personaId),
        ),
      )
      .limit(1);

    if (acudiente) return true;
    if (filtro.soloTutor) return false;

    return this.membresias.esAdminDeAcademia(usuarioId, academiaId);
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
