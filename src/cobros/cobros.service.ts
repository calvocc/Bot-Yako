import { Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { soloAcademias } from '../academias/tipo';
import type { AvisoArmado } from '../channels/whatsapp/avisos-whatsapp.service';
import type { TipoEnvioWhatsapp } from '../channels/whatsapp/plantillas';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  configuracionCobros,
  cuentasAcademia,
  cuentasCobro,
  descuentosNino,
  equipos,
  jugadores,
  mensualidadesEquipo,
  pagosCobro,
  personas,
  recordatoriosCobro,
  usuariosJugadores,
} from '../db/schema';
import { leerParametros } from '../facturacion/cuentas.repo';
import { minimoCobroFamilia, VALOR_MAXIMO_YAKO_FAMILIA } from '../facturacion/tarifas';
import { NotificadorService } from '../facturacion/notificador.service';
import {
  type Periodo,
  periodoDe,
  periodoSiguiente,
  primerDia,
  ultimoDia,
} from '../facturacion/periodos';
import { condicionEstaPersonaActiva } from '../jugadores/visibilidad';
import { NinosService } from '../ninos/ninos.service';
import { hoyLocal, ZONA_HORARIA } from '../partidos/fechas';
import { textos } from '../textos/cobros';
import {
  armarCobrosNuevos,
  armarPagos,
  armarRecordatorios,
  datosRecordatorio,
} from './avisos-whatsapp';
import {
  CUENTAS_EN_HISTORIAL,
  type HistorialPago,
  historialDe,
  suelePagarTarde,
  condicionesMensualidad,
  type DescuentoNino,
  diasDeAtraso,
  estadoDeCuenta,
  type EstadoCalculado,
  fechaDePagoValida,
  type Modalidad,
  type PagoRegistrado,
  recordatorioDe,
  type TipoRecordatorio,
  valorBaseDe,
  vencimientoValido,
} from './calculo';

export interface ConfiguracionCobros {
  valorMensualidad: number | null;
  diaVencimiento: number;
  prontoPago: { porcentaje: number; hastaDia: number } | null;
  instruccionesPago: string | null;
  cobrosDesde: string | null;
  sumarValorYako: boolean;
  /**
   * Valor libre que la academia cobra al padre por plataforma digital (null = usa tarifa base).
   * Con reparto 60% Yako / 40% academia, el mínimo es `valorYakoMinimoFamilia`.
   */
  valorYakoFamilia: number | null;
  /** Mínimo permitido para `valorYakoFamilia` según el precio base en `.env`. */
  valorYakoMinimoFamilia: number;
  /** Porcentaje del cobro al padre que corresponde a Yako (por defecto 60). */
  porcentajeYako: number;
  /** Lo mínimo que Yako factura por niño en el reparto, aunque el porcentaje dé menos. */
  precioBaseYako: number;
  /**
   * Tarifa especial negociada en `cuentas_academia.precio_por_nino` (`null` si usa tarifa estándar).
   * Cuando no es `null`, Yako siempre factura este monto fijo por niño en lugar del porcentaje de reparto.
   */
  precioEspecialYako: number | null;
  /**
   * Lo que se sumaría por Yako a cada mensualidad con la opción encendida:
   * el valor elegido para la familia (o el precio por niño), o 0 si es exenta.
   */
  valorYako: number;
}

/** Lo que está en la tabla, sin lo que se calcula con la tarifa vigente. */
type ConfiguracionGuardada = Omit<
  ConfiguracionCobros,
  | 'valorYako'
  | 'valorYakoMinimoFamilia'
  | 'porcentajeYako'
  | 'precioBaseYako'
  | 'precioEspecialYako'
>;

export type CambioConfiguracion =
  | { campo: 'valor'; valor: number }
  | { campo: 'vencimiento'; dia: number }
  | { campo: 'pronto_pago'; prontoPago: { porcentaje: number; hastaDia: number } | null }
  | { campo: 'instrucciones'; texto: string | null }
  | { campo: 'valor_yako'; sumar: boolean }
  | { campo: 'valor_yako_familia'; valor: number | null };

export type ResultadoConfiguracion =
  | { tipo: 'guardado' }
  | {
      tipo: 'invalido';
      motivo: 'dia' | 'porcentaje' | 'pronto_despues_de_vencer' | 'valor' | 'valor_yako_minimo';
    };

export type ResultadoActivar =
  | { tipo: 'activado'; desde: string; generadas: number }
  | { tipo: 'sin_valor' }
  | { tipo: 'ya_activo'; desde: string };

export interface ValorEquipo {
  equipoId: string;
  nombre: string;
  valor: number | null;
}

export interface NinoCobro {
  personaId: string;
  nombre: string;
  equipos: string[];
  descuento: DescuentoNino | null;
}

export type ConceptoCobro = 'mensualidad' | ConceptoPuntual;

export type ConceptoPuntual = 'matricula' | 'uniforme' | 'torneo' | 'viaje' | 'otro';

export const CONCEPTOS_PUNTUALES: ConceptoPuntual[] = [
  'matricula',
  'uniforme',
  'torneo',
  'viaje',
  'otro',
];

export interface CuentaConEstado {
  id: string;
  academiaId: string;
  academia: string;
  personaId: string;
  nombre: string;
  concepto: ConceptoCobro;
  descripcion: string | null;
  /** Día (hora de Colombia) en que se creó la cuenta. */
  creadaEn: string;
  anio: number;
  mes: number;
  valor: number;
  /** Lo que se sumó por Yako; ya va dentro de `valor`. */
  valorYako: number;
  valorProntoPago: number | null;
  prontoPagoHasta: string | null;
  venceEn: string;
  estado: EstadoCalculado;
}

export interface LineaCartera {
  personaId: string;
  nombre: string;
  equipos: string[];
  saldo: number;
  cuentas: number;
  diasAtraso: number;
  /** Sus últimas cuentas se pagaron tarde con frecuencia (`suelePagarTarde`). */
  sueleTarde: boolean;
  /** La cuenta pendiente más antigua del niño, para mostrar concepto y vencimiento en la lista. */
  cuentaPrincipal?: {
    concepto: ConceptoCobro;
    descripcion: string | null;
    anio: number;
    mes: number;
    venceEn: string;
  };
}

export interface Cartera {
  pendientes: LineaCartera[];
  /** Niños activos que suelen pagar tarde, deban hoy o no: señal para retención. */
  sueleTarde: { personaId: string; nombre: string; historial: HistorialPago }[];
  totalPendiente: number;
  totalVencido: number;
  mes: {
    periodo: Periodo;
    generadas: number;
    pagadas: number;
    prontoPago: number;
    enFecha: number;
    tardio: number;
    descuentos: number;
    recaudado: number;
    recaudadoMensualidades: number;
    recaudadoOtros: number;
  };
}

export interface CuentasDeHijo {
  personaId: string;
  nombre: string;
  academia: string;
  instruccionesPago: string | null;
  pendientes: CuentaConEstado[];
  pagadas: {
    concepto: ConceptoCobro;
    descripcion: string | null;
    anio: number;
    mes: number;
    valor: number;
    modalidad: Modalidad | null;
    descuento: number;
  }[];
}

export type MedioPago = 'efectivo' | 'transferencia' | 'otro';

export interface PagoNinoDetalle {
  id: string;
  cuentaId: string;
  numero: number | null;
  concepto: ConceptoCobro;
  descripcion: string | null;
  anio: number;
  mes: number;
  monto: number;
  medio: MedioPago | 'wompi';
  fecha: string;
  referencia: string | null;
}

export type ResultadoPagoFamilia =
  | { tipo: 'registrado'; estado: EstadoCalculado; pagoId: string; numero: number }
  | { tipo: 'no_existe' }
  | { tipo: 'no_pendiente' }
  | { tipo: 'monto_invalido' }
  | { tipo: 'fecha_invalida' }
  | { tipo: 'excede'; saldo: number };

export type ResultadoAnular = { tipo: 'anulada' } | { tipo: 'no_existe' } | { tipo: 'tiene_pagos' };

export type ResultadoReemitir =
  | { tipo: 'reemitida'; valor: number; venceEn: string }
  /** Con la configuración de hoy no hay nada que cobrarle (beca, inactivo o sin valor). */
  | { tipo: 'sin_cobro' }
  | { tipo: 'no_existe' }
  | { tipo: 'tiene_pagos' };

/** A quién se le hace un cobro puntual. */
export type DestinoCobro =
  { tipo: 'nino'; personaId: string } | { tipo: 'equipo'; equipoId: string } | { tipo: 'academia' };

export interface CobroPuntual {
  academiaId: string;
  concepto: ConceptoPuntual;
  descripcion: string | null;
  valor: number;
  venceEn: string;
  destino: DestinoCobro;
  usuarioId: string | null;
  /**
   * Id de la confirmación (un uuid por pantalla de confirmación): si llega
   * dos veces, el segundo intento no crea nada.
   */
  solicitud?: string;
  hoy?: string;
}

export type ResultadoCobroPuntual =
  | { tipo: 'creado'; cantidad: number }
  | { tipo: 'ya_creado' }
  | { tipo: 'sin_ninos' }
  | { tipo: 'invalido'; motivo: 'valor' | 'vencimiento' | 'descripcion' };

/** Tope de un cobro puntual: evita un cero de más al escribir el valor. */
export const VALOR_MAXIMO_PUNTUAL = 20_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Cobros de la academia a las familias (Fase 1B), sin pasarela: mensualidad
 * por niño, mes anticipado, con el valor del equipo, becas y descuentos, y el
 * descuento por pronto pago que define cada academia. Los pagos se registran
 * a mano y admiten abonos.
 */
export type ConsultaInvitadasSinCobros = (
  academiaIds: readonly string[],
  hoy: string,
) => Promise<Set<string>>;

@Injectable()
export class CobrosService {
  private readonly logger = new Logger(CobrosService.name);
  private invitadasSinCobros?: ConsultaInvitadasSinCobros;

  constructor(
    private readonly db: DbService,
    private readonly ninos: NinosService,
    private readonly notificador: NotificadorService,
  ) {}

  /** Gancho de Fase 4C: academias invitadas fuera de prueba completa no generan cobros ni avisos. */
  registrarConsultaInvitadasSinCobros(fn: ConsultaInvitadasSinCobros): void {
    this.invitadasSinCobros = fn;
  }

  async configuracion(academiaId: string): Promise<ConfiguracionCobros> {
    const [[fila], [cuenta], parametros] = await Promise.all([
      this.db.db
        .select()
        .from(configuracionCobros)
        .where(eq(configuracionCobros.academiaId, academiaId))
        .limit(1),
      this.db.db
        .select({ estado: cuentasAcademia.estado, precioPorNino: cuentasAcademia.precioPorNino })
        .from(cuentasAcademia)
        .where(eq(cuentasAcademia.academiaId, academiaId))
        .limit(1),
      leerParametros(this.db.db),
    ]);

    const precioBase = parametros.precioPorNino;
    const porcentajeYako = parametros.porcentajeReparto;
    const precioEspecialYako = cuenta?.precioPorNino ?? null;
    const base = configuracionDeFila(fila);
    const valorYakoMinimoFamilia =
      precioEspecialYako !== null
        ? precioEspecialYako
        : minimoCobroFamilia(precioBase, porcentajeYako);

    return {
      ...base,
      valorYakoMinimoFamilia,
      porcentajeYako,
      precioBaseYako: precioBase,
      precioEspecialYako,
      valorYako: valorYakoDe(
        {
          sumarValorYako: true,
          valorYakoFamilia: base.valorYakoFamilia,
          estadoCuenta: cuenta?.estado ?? null,
          precioPorNino: precioEspecialYako,
        },
        precioBase,
      ),
    };
  }

  /**
   * Cambia un dato de la configuración. Solo afecta las mensualidades que se
   * generen después: las que ya salieron tienen sus condiciones congeladas.
   */
  async configurar(
    academiaId: string,
    cambio: CambioConfiguracion,
    usuarioId: string | null,
  ): Promise<ResultadoConfiguracion> {
    return this.configurarVarios(academiaId, [cambio], usuarioId);
  }

  /**
   * Aplica varios cambios de configuración de forma atómica en una sola
   * transacción `FOR UPDATE`, validando reglas cruzadas (`prontoPago <=
   * diaVencimiento`) sobre el estado final combinado.
   */
  async configurarVarios(
    academiaId: string,
    cambios: readonly CambioConfiguracion[],
    usuarioId: string | null,
  ): Promise<ResultadoConfiguracion> {
    if (cambios.length === 0) return { tipo: 'guardado' };

    return this.db.db.transaction(async (tx) => {
      await tx.insert(configuracionCobros).values({ academiaId }).onConflictDoNothing();

      const [fila] = await tx
        .select()
        .from(configuracionCobros)
        .where(eq(configuracionCobros.academiaId, academiaId))
        .for('update')
        .limit(1);

      const nueva = configuracionDeFila(fila);
      const antesSumar = nueva.sumarValorYako;

      for (const cambio of cambios) {
        const invalido = aplicarCambioCampo(nueva, cambio);
        if (invalido) return invalido;
      }

      if (nueva.prontoPago && nueva.prontoPago.hastaDia > nueva.diaVencimiento) {
        return { tipo: 'invalido' as const, motivo: 'pronto_despues_de_vencer' as const };
      }

      const cambioValorFamilia = cambios.some(
        (c) => c.campo === 'valor_yako_familia' && c.valor !== null,
      );
      const encendioSumar = !antesSumar && nueva.sumarValorYako;

      if (cambioValorFamilia || encendioSumar) {
        const [[cuenta], parametros] = await Promise.all([
          tx
            .select({
              estado: cuentasAcademia.estado,
              precioPorNino: cuentasAcademia.precioPorNino,
            })
            .from(cuentasAcademia)
            .where(eq(cuentasAcademia.academiaId, academiaId))
            .limit(1),
          leerParametros(tx),
        ]);
        const exenta = !cuenta || cuenta.estado === 'exenta' || cuenta.estado === 'invitada';
        const minimo = exenta
          ? 0
          : cuenta.precioPorNino !== null
            ? cuenta.precioPorNino
            : minimoCobroFamilia(parametros.precioPorNino, parametros.porcentajeReparto);

        // Si enciende «Sumar» sin haber elegido un valor (ej. desde el bot), se guarda el mínimo.
        if (encendioSumar && !cambioValorFamilia && minimo > 0) {
          if (nueva.valorYakoFamilia === null || nueva.valorYakoFamilia < minimo) {
            nueva.valorYakoFamilia = minimo;
          }
        }

        if (nueva.valorYakoFamilia !== null && nueva.valorYakoFamilia < minimo) {
          return { tipo: 'invalido' as const, motivo: 'valor_yako_minimo' as const };
        }
      }

      await tx
        .update(configuracionCobros)
        .set({
          valorMensualidad: nueva.valorMensualidad,
          diaVencimiento: nueva.diaVencimiento,
          prontoPagoPorcentaje: nueva.prontoPago?.porcentaje ?? null,
          prontoPagoHastaDia: nueva.prontoPago?.hastaDia ?? null,
          instruccionesPago: nueva.instruccionesPago,
          sumarValorYako: nueva.sumarValorYako,
          valorYakoFamilia: nueva.valorYakoFamilia,
          actualizadoPor: usuarioId,
          actualizadoEn: new Date(),
        })
        .where(eq(configuracionCobros.academiaId, academiaId));

      return { tipo: 'guardado' as const };
    });
  }

  /**
   * Enciende los cobros. El día 1 empieza por el mes en curso, y esas
   * mensualidades salen en el acto (el cron del día pudo haber corrido ya);
   * cualquier otro día, por el mes siguiente: no se cobra un mes ya empezado
   * sin avisar.
   */
  async activar(
    academiaId: string,
    usuarioId: string | null,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoActivar> {
    const config = await this.configuracion(academiaId);

    if (config.cobrosDesde) return { tipo: 'ya_activo', desde: config.cobrosDesde };

    const conValorDeEquipo = await this.db.db
      .select({ equipoId: mensualidadesEquipo.equipoId })
      .from(mensualidadesEquipo)
      .innerJoin(equipos, eq(equipos.id, mensualidadesEquipo.equipoId))
      .where(
        and(
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
          sql`${mensualidadesEquipo.valor} > 0`,
        ),
      )
      .limit(1);

    if (!config.valorMensualidad && conValorDeEquipo.length === 0) return { tipo: 'sin_valor' };

    const periodo = periodoDe(hoy);
    const desde = hoy.endsWith('-01') ? primerDia(periodo) : primerDia(periodoSiguiente(periodo));

    await this.db.db
      .insert(configuracionCobros)
      .values({ academiaId, cobrosDesde: desde, actualizadoPor: usuarioId })
      .onConflictDoUpdate({
        target: configuracionCobros.academiaId,
        set: { cobrosDesde: desde, actualizadoPor: usuarioId, actualizadoEn: new Date() },
      });

    const generadas =
      desde === primerDia(periodo) ? await this.generarMensualidades(hoy, academiaId) : 0;

    return { tipo: 'activado', desde, generadas };
  }

  /** Apaga los cobros: no salen más mensualidades. Las que ya salieron siguen. */
  async pausar(academiaId: string, usuarioId: string | null): Promise<void> {
    await this.db.db
      .update(configuracionCobros)
      .set({ cobrosDesde: null, actualizadoPor: usuarioId, actualizadoEn: new Date() })
      .where(eq(configuracionCobros.academiaId, academiaId));
  }

  async valoresEquipo(academiaId: string): Promise<ValorEquipo[]> {
    return this.db.db
      .select({ equipoId: equipos.id, nombre: equipos.nombre, valor: mensualidadesEquipo.valor })
      .from(equipos)
      .leftJoin(mensualidadesEquipo, eq(mensualidadesEquipo.equipoId, equipos.id))
      .where(and(eq(equipos.academiaId, academiaId), isNull(equipos.archivadoEn)))
      .orderBy(asc(equipos.nombre));
  }

  /**
   * Mensualidad propia del equipo; `null` vuelve a la general. Mayor que
   * cero, como la general: para no cobrarle a alguien está la beca.
   */
  async guardarValorEquipo(
    academiaId: string,
    equipoId: string,
    valor: number | null,
  ): Promise<boolean> {
    if (!UUID.test(equipoId)) return false;

    const [equipo] = await this.db.db
      .select({ id: equipos.id })
      .from(equipos)
      .where(
        and(
          eq(equipos.id, equipoId),
          eq(equipos.academiaId, academiaId),
          isNull(equipos.archivadoEn),
        ),
      )
      .limit(1);

    if (!equipo) return false;

    if (valor === null) {
      await this.db.db
        .delete(mensualidadesEquipo)
        .where(eq(mensualidadesEquipo.equipoId, equipoId));
      return true;
    }

    if (!Number.isInteger(valor) || valor <= 0) return false;

    await this.db.db
      .insert(mensualidadesEquipo)
      .values({ equipoId, valor })
      .onConflictDoUpdate({
        target: mensualidadesEquipo.equipoId,
        set: { valor, actualizadoEn: new Date() },
      });

    return true;
  }

  /** Niños activos de la academia, con su descuento, para elegir a quién ajustar. */
  async ninosActivos(academiaId: string, hoy: string = hoyLocal()): Promise<NinoCobro[]> {
    await this.ninos.aplicarCierres(hoy, academiaId);

    return this.consultarNinos(academiaId, hoy);
  }

  private async consultarNinos(
    academiaId: string,
    hoy: string,
    personaId?: string,
  ): Promise<NinoCobro[]> {
    const filas = await this.db.db
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        equipos: sql<
          string[] | null
        >`array_agg(distinct ${equipos.nombre}) filter (where ${jugadores.activo})`,
        tipo: descuentosNino.tipo,
        valor: descuentosNino.valor,
      })
      .from(personas)
      .leftJoin(jugadores, eq(jugadores.personaId, personas.id))
      .leftJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .leftJoin(descuentosNino, eq(descuentosNino.personaId, personas.id))
      .where(
        and(
          eq(personas.academiaId, academiaId),
          condicionEstaPersonaActiva(hoy),
          personaId ? eq(personas.id, personaId) : undefined,
        ),
      )
      .groupBy(personas.id, descuentosNino.personaId)
      .orderBy(asc(personas.nombre));

    return filas.map((f) => ({
      personaId: f.personaId,
      nombre: f.nombre,
      equipos: (f.equipos ?? []).sort(),
      descuento: descuentoDeFila(f.tipo, f.valor),
    }));
  }

  /** Un niño activo, filtrado en SQL (para no listar toda la academia por uno). */
  async ninoActivo(
    academiaId: string,
    personaId: string,
    hoy: string = hoyLocal(),
  ): Promise<NinoCobro | null> {
    if (!UUID.test(personaId)) return null;

    const [nino] = await this.consultarNinos(academiaId, hoy, personaId);
    return nino ?? null;
  }

  /** Beca o descuento del niño; `null` lo quita. Vale para las próximas mensualidades. */
  async guardarDescuento(
    academiaId: string,
    personaId: string,
    descuento: DescuentoNino | null,
    usuarioId: string | null,
  ): Promise<boolean> {
    if (!UUID.test(personaId)) return false;

    const [persona] = await this.db.db
      .select({ id: personas.id })
      .from(personas)
      .where(and(eq(personas.id, personaId), eq(personas.academiaId, academiaId)))
      .limit(1);

    if (!persona) return false;

    // Mismas reglas que el check de la tabla: un caller que no sea el bot
    // (la API del panel) recibe `false` y no un error de Postgres.
    if (
      descuento &&
      ((descuento.tipo === 'porcentaje' &&
        (!Number.isInteger(descuento.valor) || descuento.valor < 1 || descuento.valor > 99)) ||
        (descuento.tipo === 'valor_fijo' &&
          (!Number.isInteger(descuento.valor) || descuento.valor < 0)))
    ) {
      return false;
    }

    if (!descuento) {
      await this.db.db.delete(descuentosNino).where(eq(descuentosNino.personaId, personaId));
      return true;
    }

    const valores = {
      tipo: descuento.tipo,
      valor: descuento.tipo === 'beca' ? null : descuento.valor,
      actualizadoPor: usuarioId,
      actualizadoEn: new Date(),
    };

    await this.db.db
      .insert(descuentosNino)
      .values({ personaId, ...valores })
      .onConflictDoUpdate({ target: descuentosNino.personaId, set: valores });

    return true;
  }

  /**
   * Genera la mensualidad del mes en curso a cada niño activo de las
   * academias con cobros encendidos. Corre todos los días: un niño que se
   * activa a mitad de mes recibe la suya al día siguiente, y lo ya generado
   * no se repite (índice único por niño y mes). Avisa a los papás vinculados.
   */
  async generarMensualidades(hoy: string = hoyLocal(), academiaId?: string): Promise<number> {
    const periodo = periodoDe(hoy);
    const inicio = primerDia(periodo);

    const configuradas = await this.db.db
      .select({
        academiaId: configuracionCobros.academiaId,
        nombre: academias.nombre,
        valorMensualidad: configuracionCobros.valorMensualidad,
        diaVencimiento: configuracionCobros.diaVencimiento,
        prontoPagoPorcentaje: configuracionCobros.prontoPagoPorcentaje,
        prontoPagoHastaDia: configuracionCobros.prontoPagoHastaDia,
        sumarValorYako: configuracionCobros.sumarValorYako,
        valorYakoFamilia: configuracionCobros.valorYakoFamilia,
        estadoCuenta: cuentasAcademia.estado,
        precioPorNino: cuentasAcademia.precioPorNino,
      })
      .from(configuracionCobros)
      .innerJoin(academias, eq(academias.id, configuracionCobros.academiaId))
      .leftJoin(cuentasAcademia, eq(cuentasAcademia.academiaId, configuracionCobros.academiaId))
      .where(
        and(
          soloAcademias(),
          // Una academia en solo lectura no puede registrar pagos ni pausar
          // `/cobros`: tampoco le salen mensualidades ni avisos nuevos.
          or(isNull(cuentasAcademia.estado), ne(cuentasAcademia.estado, 'solo_lectura')),
          isNotNull(configuracionCobros.cobrosDesde),
          lte(configuracionCobros.cobrosDesde, inicio),
          academiaId ? eq(configuracionCobros.academiaId, academiaId) : undefined,
        ),
      );

    let creadas = 0;
    const bloqueadasInvitadas =
      this.invitadasSinCobros && configuradas.length > 0
        ? await this.invitadasSinCobros(
            configuradas.map((f) => f.academiaId),
            hoy,
          )
        : new Set<string>();
    const habilitadas = configuradas.filter((f) => !bloqueadasInvitadas.has(f.academiaId));
    const precioGeneral =
      habilitadas.length > 0 ? (await leerParametros(this.db.db)).precioPorNino : 0;

    for (const fila of habilitadas) {
      const config = { ...fila, valorYako: valorYakoDe(fila, precioGeneral) };

      await this.ninos.aplicarCierres(hoy, config.academiaId);

      const ninos = await this.sinMensualidad(config.academiaId, periodo, hoy);
      const prontoPago = prontoPagoDe(config);

      for (const nino of ninos) {
        const condiciones = condicionesDeNino(config, prontoPago, nino, periodo);

        if (!condiciones) continue;

        const [cuenta] = await this.db.db
          .insert(cuentasCobro)
          .values(filaMensualidad(config.academiaId, nino.personaId, periodo, condiciones))
          .onConflictDoNothing()
          .returning({ id: cuentasCobro.id });

        if (!cuenta) continue;

        creadas++;
        await this.notificador.avisarTutores(
          nino.personaId,
          textos.mensualidadGenerada({
            nino: nino.nombre,
            academia: config.nombre,
            periodo,
            valor: condiciones.valor,
            valorYako: condiciones.valorYako,
            venceEn: condiciones.venceEn,
            prontoPago: condiciones.prontoPago,
          }),
          { tipo: 'cobro_nuevo', academiaId: config.academiaId, referencia: cuenta.id },
        );
      }
    }

    if (creadas > 0) this.logger.log(`Mensualidades generadas el ${hoy}: ${creadas}`);

    return creadas;
  }

  /** Cuentas pendientes de un niño, la más vieja primero. */
  async pendientesDe(
    academiaId: string,
    personaId: string,
    hoy: string = hoyLocal(),
  ): Promise<CuentaConEstado[]> {
    if (!UUID.test(personaId)) return [];

    return this.cuentasConEstado(
      and(
        eq(cuentasCobro.academiaId, academiaId),
        eq(cuentasCobro.personaId, personaId),
        eq(cuentasCobro.estado, 'pendiente'),
      ),
      hoy,
    );
  }

  /** Pagos registrados de un niño en la academia (más recientes primero), para historial y comprobantes PDF. */
  async pagosRegistradosDe(
    academiaId: string,
    personaId: string,
    limite = 20,
  ): Promise<PagoNinoDetalle[]> {
    if (!UUID.test(personaId)) return [];

    return this.db.db
      .select({
        id: pagosCobro.id,
        cuentaId: pagosCobro.cuentaId,
        numero: pagosCobro.numero,
        concepto: cuentasCobro.concepto,
        descripcion: cuentasCobro.descripcion,
        anio: cuentasCobro.anio,
        mes: cuentasCobro.mes,
        monto: pagosCobro.monto,
        medio: pagosCobro.medio,
        fecha: pagosCobro.fecha,
        referencia: pagosCobro.referencia,
      })
      .from(pagosCobro)
      .innerJoin(cuentasCobro, eq(cuentasCobro.id, pagosCobro.cuentaId))
      .where(and(eq(cuentasCobro.academiaId, academiaId), eq(cuentasCobro.personaId, personaId)))
      .orderBy(desc(pagosCobro.fecha), desc(pagosCobro.creadoEn))
      .limit(limite);
  }

  /**
   * Registra un pago (o abono) sobre una cuenta. `fecha` es el día en que
   * pagó la familia (por defecto hoy, hasta `DIAS_ATRAS_PAGO` atrás): decide
   * si alcanzó el pronto pago o si fue tardío. No acepta más que el saldo
   * que había ese día.
   */
  async registrarPago(entrada: {
    academiaId: string;
    cuentaId: string;
    monto: number;
    medio: MedioPago;
    fecha?: string;
    referencia?: string | null;
    usuarioId?: string | null;
    hoy?: string;
  }): Promise<ResultadoPagoFamilia> {
    const hoy = entrada.hoy ?? hoyLocal();
    const fecha = entrada.fecha ?? hoy;

    if (!Number.isInteger(entrada.monto) || entrada.monto <= 0) return { tipo: 'monto_invalido' };
    if (!fechaDePagoValida(fecha, hoy)) return { tipo: 'fecha_invalida' };
    if (!UUID.test(entrada.cuentaId)) return { tipo: 'no_existe' };

    const resultado = await this.db.db.transaction(async (tx) => {
      const [cuenta] = await tx
        .select({
          personaId: cuentasCobro.personaId,
          estado: cuentasCobro.estado,
          valor: cuentasCobro.valor,
          venceEn: cuentasCobro.venceEn,
          prontoPagoHasta: cuentasCobro.prontoPagoHasta,
          valorProntoPago: cuentasCobro.valorProntoPago,
          anio: cuentasCobro.anio,
          mes: cuentasCobro.mes,
          concepto: cuentasCobro.concepto,
          descripcion: cuentasCobro.descripcion,
        })
        .from(cuentasCobro)
        .where(
          and(
            eq(cuentasCobro.id, entrada.cuentaId),
            eq(cuentasCobro.academiaId, entrada.academiaId),
          ),
        )
        .for('update')
        .limit(1);

      if (!cuenta) return { tipo: 'no_existe' as const };
      if (cuenta.estado !== 'pendiente') return { tipo: 'no_pendiente' as const };

      const pagos = await tx
        .select({ monto: pagosCobro.monto, fecha: pagosCobro.fecha })
        .from(pagosCobro)
        .where(eq(pagosCobro.cuentaId, entrada.cuentaId));
      // El saldo del día del pago: si fue dentro del pronto pago, con descuento.
      const antes = estadoDeCuenta(cuenta, pagos, fecha);

      if (antes.pagada) return { tipo: 'no_pendiente' as const };
      if (entrada.monto > antes.saldo) return { tipo: 'excede' as const, saldo: antes.saldo };

      // Consecutivo del comprobante: el contador de la academia, con la fila
      // bloqueada por el upsert hasta el final de la transacción.
      const [contador] = await tx
        .insert(configuracionCobros)
        .values({ academiaId: entrada.academiaId, ultimoComprobante: 1 })
        .onConflictDoUpdate({
          target: configuracionCobros.academiaId,
          set: { ultimoComprobante: sql`${configuracionCobros.ultimoComprobante} + 1` },
        })
        .returning({ numero: configuracionCobros.ultimoComprobante });
      const [pago] = await tx
        .insert(pagosCobro)
        .values({
          cuentaId: entrada.cuentaId,
          monto: entrada.monto,
          numero: contador.numero,
          fecha,
          medio: entrada.medio,
          referencia: entrada.referencia?.trim() || null,
          registradoPor: entrada.usuarioId ?? null,
        })
        .returning({ id: pagosCobro.id });

      const estado = estadoDeCuenta(cuenta, [...pagos, { monto: entrada.monto, fecha }], hoy);

      await tx
        .update(cuentasCobro)
        .set(
          estado.pagada
            ? {
                estado: 'pagada',
                pagado: estado.pagado,
                modalidad: estado.modalidad,
                descuentoAplicado: estado.descuentoAplicado,
                pagadaEn: estado.pagadaEn,
              }
            : { pagado: estado.pagado },
        )
        .where(eq(cuentasCobro.id, entrada.cuentaId));

      return {
        tipo: 'registrado' as const,
        estado,
        cuenta,
        pagoId: pago.id,
        numero: contador.numero,
      };
    });

    if (resultado.tipo !== 'registrado') return resultado;

    const { cuenta, estado, pagoId, numero } = resultado;
    const [persona] = await this.db.db
      .select({ nombre: personas.nombre })
      .from(personas)
      .where(eq(personas.id, cuenta.personaId))
      .limit(1);

    await this.notificador.avisarTutores(
      cuenta.personaId,
      textos.pagoRecibido({
        nino: persona?.nombre ?? '',
        cuenta,
        monto: entrada.monto,
        estado,
      }),
      { tipo: 'pago', academiaId: entrada.academiaId, referencia: pagoId },
    );

    return { tipo: 'registrado', estado, pagoId, numero };
  }

  /**
   * Anula una cuenta sin pagos (un cobro que no correspondía). Una
   * mensualidad anulada así no se vuelve a generar ese mes; para corregirla
   * está `reemitir`.
   */
  async anular(
    academiaId: string,
    cuentaId: string,
    usuarioId: string | null,
  ): Promise<ResultadoAnular> {
    if (!UUID.test(cuentaId)) return { tipo: 'no_existe' };

    return this.db.db.transaction(async (tx) => {
      const [cuenta] = await tx
        .select({ estado: cuentasCobro.estado, pagado: cuentasCobro.pagado })
        .from(cuentasCobro)
        .where(and(eq(cuentasCobro.id, cuentaId), eq(cuentasCobro.academiaId, academiaId)))
        .for('update')
        .limit(1);

      if (!cuenta || cuenta.estado !== 'pendiente') return { tipo: 'no_existe' };
      if (cuenta.pagado > 0) return { tipo: 'tiene_pagos' };

      await tx
        .update(cuentasCobro)
        .set({ estado: 'anulada', anuladaPor: usuarioId, motivoAnulacion: 'no_cobrar' })
        .where(eq(cuentasCobro.id, cuentaId));

      return { tipo: 'anulada' };
    });
  }

  /**
   * Corrige una mensualidad sin pagos: la anula y genera la del mismo mes
   * con la configuración de hoy (valor del equipo, descuento del niño, pronto
   * pago y vencimiento). Si con esa configuración no hay nada que cobrar, la
   * deja anulada sin reemplazo y la tarea diaria no la vuelve a generar.
   */
  async reemitir(
    academiaId: string,
    cuentaId: string,
    usuarioId: string | null,
    hoy: string = hoyLocal(),
  ): Promise<ResultadoReemitir> {
    if (!UUID.test(cuentaId)) return { tipo: 'no_existe' };

    const resultado = await this.db.db.transaction(async (tx) => {
      const [cuenta] = await tx
        .select({
          personaId: cuentasCobro.personaId,
          nombre: personas.nombre,
          academia: academias.nombre,
          concepto: cuentasCobro.concepto,
          estado: cuentasCobro.estado,
          pagado: cuentasCobro.pagado,
          anio: cuentasCobro.anio,
          mes: cuentasCobro.mes,
        })
        .from(cuentasCobro)
        .innerJoin(personas, eq(personas.id, cuentasCobro.personaId))
        .innerJoin(academias, eq(academias.id, cuentasCobro.academiaId))
        .where(and(eq(cuentasCobro.id, cuentaId), eq(cuentasCobro.academiaId, academiaId)))
        .for('update', { of: cuentasCobro })
        .limit(1);

      if (!cuenta || cuenta.estado !== 'pendiente' || cuenta.concepto !== 'mensualidad') {
        return { tipo: 'no_existe' as const };
      }
      if (cuenta.pagado > 0) return { tipo: 'tiene_pagos' as const };

      await tx
        .update(cuentasCobro)
        .set({ estado: 'anulada', anuladaPor: usuarioId, motivoAnulacion: 'reemitir' })
        .where(eq(cuentasCobro.id, cuentaId));

      const periodo = { anio: cuenta.anio, mes: cuenta.mes };
      const [fila] = await tx
        .select({
          valorMensualidad: configuracionCobros.valorMensualidad,
          diaVencimiento: configuracionCobros.diaVencimiento,
          prontoPagoPorcentaje: configuracionCobros.prontoPagoPorcentaje,
          prontoPagoHastaDia: configuracionCobros.prontoPagoHastaDia,
          sumarValorYako: configuracionCobros.sumarValorYako,
          valorYakoFamilia: configuracionCobros.valorYakoFamilia,
          estadoCuenta: cuentasAcademia.estado,
          precioPorNino: cuentasAcademia.precioPorNino,
        })
        .from(configuracionCobros)
        .leftJoin(cuentasAcademia, eq(cuentasAcademia.academiaId, configuracionCobros.academiaId))
        .where(eq(configuracionCobros.academiaId, academiaId))
        .limit(1);
      const config = fila
        ? {
            ...fila,
            valorYako: fila.sumarValorYako
              ? valorYakoDe(fila, (await leerParametros(tx)).precioPorNino)
              : 0,
          }
        : undefined;
      const [nino] = config
        ? // Puede ser de un mes pasado de un niño que hoy ya está inactivo: se
          // corrige igual, con sus equipos y su descuento, sin exigir que siga activo.
          await this.sinMensualidad(academiaId, periodo, hoy, {
            personaId: cuenta.personaId,
            tx,
            exigirActivo: false,
          })
        : [];
      const condiciones =
        config && nino ? condicionesDeNino(config, prontoPagoDe(config), nino, periodo) : null;

      if (!condiciones) {
        // Nada que cobrar: queda como "no cobrar" para que la tarea no la genere.
        await tx
          .update(cuentasCobro)
          .set({ motivoAnulacion: 'no_cobrar' })
          .where(eq(cuentasCobro.id, cuentaId));
        return { tipo: 'sin_cobro' as const };
      }

      const [nueva] = await tx
        .insert(cuentasCobro)
        .values({
          ...filaMensualidad(academiaId, cuenta.personaId, periodo, condiciones),
          reemplazaA: cuentaId,
          creadoPor: usuarioId,
        })
        .returning({ id: cuentasCobro.id });

      return { tipo: 'reemitida' as const, condiciones, cuenta, periodo, nuevaId: nueva.id };
    });

    if (resultado.tipo !== 'reemitida') return resultado;

    const { condiciones, cuenta, periodo, nuevaId } = resultado;

    await this.notificador.avisarTutores(
      cuenta.personaId,
      textos.mensualidadCorregida({
        nino: cuenta.nombre,
        academia: cuenta.academia,
        periodo,
        valor: condiciones.valor,
        valorYako: condiciones.valorYako,
        venceEn: condiciones.venceEn,
        prontoPago: condiciones.prontoPago,
      }),
      { tipo: 'cobro_nuevo', academiaId, referencia: nuevaId },
    );

    return { tipo: 'reemitida', valor: condiciones.valor, venceEn: condiciones.venceEn };
  }

  /** Los niños activos a los que les llegaría un cobro puntual. */
  async destinatarios(
    academiaId: string,
    destino: DestinoCobro,
    hoy: string = hoyLocal(),
  ): Promise<{ personaId: string; nombre: string }[]> {
    if (destino.tipo === 'nino' && !UUID.test(destino.personaId)) return [];
    if (destino.tipo === 'equipo' && !UUID.test(destino.equipoId)) return [];

    // Igual que la mensualidad: todo niño activo de la academia, tenga o no
    // ficha en un equipo; para un equipo, los que tienen ficha activa en él.
    return this.db.db
      .select({ personaId: personas.id, nombre: personas.nombre })
      .from(personas)
      .where(
        and(
          eq(personas.academiaId, academiaId),
          condicionEstaPersonaActiva(hoy),
          destino.tipo === 'nino' ? eq(personas.id, destino.personaId) : undefined,
          destino.tipo === 'equipo'
            ? sql`exists (select 1 from jugadores j join equipos e on e.id = j.equipo_id where j.persona_id = ${personas.id} and j.activo and j.equipo_id = ${destino.equipoId} and e.academia_id = ${academiaId})`
            : undefined,
        ),
      )
      .orderBy(asc(personas.nombre));
  }

  /**
   * Cobro puntual (matrícula, uniforme, torneo, viaje u otro) a un niño, a
   * un equipo o a toda la academia: una cuenta por niño activo, con valor y
   * vencimiento fijos, sin pronto pago ni becas. Admite abonos como la
   * mensualidad y avisa a los papás.
   */
  async crearCobroPuntual(entrada: CobroPuntual): Promise<ResultadoCobroPuntual> {
    const hoy = entrada.hoy ?? hoyLocal();
    const descripcion = entrada.descripcion?.trim() || null;

    if (
      !Number.isInteger(entrada.valor) ||
      entrada.valor <= 0 ||
      entrada.valor > VALOR_MAXIMO_PUNTUAL
    ) {
      return { tipo: 'invalido', motivo: 'valor' };
    }
    if (!vencimientoValido(entrada.venceEn, hoy))
      return { tipo: 'invalido', motivo: 'vencimiento' };
    if (
      !CONCEPTOS_PUNTUALES.includes(entrada.concepto) ||
      (entrada.concepto === 'otro' && !descripcion) ||
      (descripcion?.length ?? 0) > 100
    ) {
      return { tipo: 'invalido', motivo: 'descripcion' };
    }

    const ninos = await this.destinatarios(entrada.academiaId, entrada.destino, hoy);

    if (ninos.length === 0) return { tipo: 'sin_ninos' };

    const periodo = periodoDe(hoy);
    const creadas = await this.db.db
      .insert(cuentasCobro)
      .values(
        ninos.map((n) => ({
          academiaId: entrada.academiaId,
          personaId: n.personaId,
          concepto: entrada.concepto,
          anio: periodo.anio,
          mes: periodo.mes,
          descripcion,
          valorBase: entrada.valor,
          valor: entrada.valor,
          venceEn: entrada.venceEn,
          creadoPor: entrada.usuarioId,
          solicitud: entrada.solicitud && UUID.test(entrada.solicitud) ? entrada.solicitud : null,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: cuentasCobro.id, personaId: cuentasCobro.personaId });

    // La misma confirmación otra vez (doble toque o reintento del webhook).
    if (creadas.length === 0) return { tipo: 'ya_creado' };

    const [academia] = await this.db.db
      .select({ nombre: academias.nombre })
      .from(academias)
      .where(eq(academias.id, entrada.academiaId))
      .limit(1);
    const nombres = new Map(ninos.map((n) => [n.personaId, n.nombre]));

    // Toda la academia pueden ser cientos de niños: una consulta y envíos en
    // paralelo acotado, no uno por niño en serie dentro del webhook.
    await this.notificador.avisarTutoresVarios(
      creadas.map((c) => ({
        personaId: c.personaId,
        referencia: c.id,
        texto: textos.cobroPuntualGenerado({
          nino: nombres.get(c.personaId) ?? '',
          academia: academia?.nombre ?? '',
          cuenta: { concepto: entrada.concepto, descripcion, anio: periodo.anio, mes: periodo.mes },
          valor: entrada.valor,
          venceEn: entrada.venceEn,
        }),
      })),
      { tipo: 'cobro_nuevo', academiaId: entrada.academiaId },
    );

    this.logger.log(`Cobro puntual (${entrada.concepto}) para ${creadas.length} niños`);

    return { tipo: 'creado', cantidad: creadas.length };
  }

  /**
   * Recordatorios a los papás de las cuentas pendientes (`recordatorioDe`):
   * fin del pronto pago, vencimiento y atrasos. Cada uno sale una sola vez
   * por cuenta aunque la tarea corra dos veces. No salen en academias en
   * solo lectura, igual que las mensualidades.
   */
  async enviarRecordatorios(hoy: string = hoyLocal()): Promise<number> {
    const cuentas = await this.cuentasConEstado(
      and(
        eq(cuentasCobro.estado, 'pendiente'),
        sql`not exists (select 1 from cuentas_academia ca where ca.academia_id = ${cuentasCobro.academiaId} and ca.estado = 'solo_lectura')`,
      ),
      hoy,
    );
    const bloqueadasInvitadas =
      this.invitadasSinCobros && cuentas.length > 0
        ? await this.invitadasSinCobros(
            cuentas.map((c) => c.academiaId),
            hoy,
          )
        : new Set<string>();
    let enviados = 0;

    for (const c of cuentas) {
      if (bloqueadasInvitadas.has(c.academiaId)) continue;
      const tipo = recordatorioDe(c, c.estado, hoy);

      if (!tipo || c.estado.pagada) continue;

      const [nuevo] = await this.db.db
        .insert(recordatoriosCobro)
        .values({ cuentaId: c.id, tipo, enviadoEn: hoy })
        .onConflictDoNothing()
        .returning({ cuentaId: recordatoriosCobro.cuentaId });

      if (!nuevo) continue;

      const entregados = await this.notificador.avisarTutores(
        c.personaId,
        textos.recordatorio(tipo, datosRecordatorio(c, hoy)),
        {
          tipo: 'cobro_recordatorio',
          academiaId: c.academiaId,
          referencia: `${c.id}:${tipo}`,
        },
      );

      if (entregados > 0) {
        enviados++;
      } else {
        // Sin papás que lo reciban (no vinculados o sin chat abierto con el
        // bot): se libera para que le llegue si se vinculan antes del plazo.
        await this.db.db
          .delete(recordatoriosCobro)
          .where(and(eq(recordatoriosCobro.cuentaId, c.id), eq(recordatoriosCobro.tipo, tipo)));
      }
    }

    if (enviados > 0) this.logger.log(`Recordatorios de cobro el ${hoy}: ${enviados}`);

    return enviados;
  }

  /**
   * Lo que dicen los avisos de cobros que van a salir por WhatsApp, con las
   * cuentas de ese momento. No están las que ya se pagaron o se anularon, ni las
   * de un niño que esa persona ya no sigue.
   */
  async armarWhatsapp(
    usuarioId: string,
    referencias: readonly string[],
    tipo: TipoEnvioWhatsapp,
    hoy: string = hoyLocal(),
  ): Promise<AvisoArmado[]> {
    const ninos = await this.db.db
      .selectDistinct({ personaId: jugadores.personaId })
      .from(usuariosJugadores)
      .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
      .where(eq(usuariosJugadores.usuarioId, usuarioId));
    const personaIds = ninos.flatMap((n) => n.personaId ?? []);
    if (personaIds.length === 0) return [];
    const suyas = (ids: readonly string[]) =>
      this.cuentasConEstado(
        and(inArray(cuentasCobro.id, [...ids]), inArray(cuentasCobro.personaId, personaIds)),
        hoy,
      );

    if (tipo === 'pago') {
      const pagos = await this.db.db
        .select({ id: pagosCobro.id, monto: pagosCobro.monto, cuentaId: pagosCobro.cuentaId })
        .from(pagosCobro)
        .where(inArray(pagosCobro.id, [...referencias]));
      if (pagos.length === 0) return [];
      const cuentas = new Map((await suyas(pagos.map((p) => p.cuentaId))).map((c) => [c.id, c]));

      return armarPagos(
        pagos.flatMap((p) => {
          const cuenta = cuentas.get(p.cuentaId);
          return cuenta ? [{ ...p, cuenta }] : [];
        }),
      );
    }

    const pedidas = referencias.map((r) => r.split(':') as [string, TipoRecordatorio | undefined]);
    const vigentes = new Map(
      (
        await this.db.db
          .select({ id: cuentasCobro.id, reemplazaA: cuentasCobro.reemplazaA })
          .from(cuentasCobro)
          .where(
            and(
              inArray(
                cuentasCobro.id,
                pedidas.map(([id]) => id),
              ),
              eq(cuentasCobro.estado, 'pendiente'),
            ),
          )
      ).map((c) => [c.id, c.reemplazaA !== null]),
    );
    if (vigentes.size === 0) return [];
    const cuentas = (await suyas([...vigentes.keys()])).filter((c) => !c.estado.pagada);

    if (tipo === 'cobro_nuevo') {
      return armarCobrosNuevos(
        cuentas.map((c) => ({ ...c, corrige: vigentes.get(c.id) === true })),
      );
    }

    return armarRecordatorios(
      pedidas.flatMap(([id, recordatorio]) => {
        const cuenta = cuentas.find((c) => c.id === id);
        return cuenta && recordatorio ? [{ ...cuenta, recordatorio }] : [];
      }),
      hoy,
    );
  }

  /** Quién debe, cuánto y desde cuándo, más cómo se pagó el mes en curso. */
  async cartera(academiaId: string, hoy: string = hoyLocal()): Promise<Cartera> {
    const pendientes = await this.cuentasConEstado(
      and(eq(cuentasCobro.academiaId, academiaId), eq(cuentasCobro.estado, 'pendiente')),
      hoy,
    );
    const [equiposDe, historiales, activos] = await Promise.all([
      this.equiposPorPersona(academiaId),
      this.historialesDePago(academiaId),
      this.ninosActivos(academiaId, hoy),
    ]);
    const tarde = (personaId: string) => {
      const h = historiales.get(personaId);
      return h ? suelePagarTarde(h) : false;
    };
    const porNino = new Map<string, LineaCartera>();
    let totalPendiente = 0;
    let totalVencido = 0;

    for (const c of pendientes) {
      if (c.estado.pagada) continue;

      totalPendiente += c.estado.saldo;
      if (c.estado.vencida) totalVencido += c.estado.saldo;

      const linea = porNino.get(c.personaId) ?? {
        personaId: c.personaId,
        nombre: c.nombre,
        equipos: equiposDe.get(c.personaId) ?? [],
        saldo: 0,
        cuentas: 0,
        diasAtraso: 0,
        sueleTarde: tarde(c.personaId),
      };

      linea.saldo += c.estado.saldo;
      linea.cuentas++;
      linea.diasAtraso = Math.max(linea.diasAtraso, diasDeAtraso(c.venceEn, hoy));
      if (!linea.cuentaPrincipal || c.venceEn < linea.cuentaPrincipal.venceEn) {
        linea.cuentaPrincipal = {
          concepto: c.concepto,
          descripcion: c.descripcion,
          anio: c.anio,
          mes: c.mes,
          venceEn: c.venceEn,
        };
      }
      porNino.set(c.personaId, linea);
    }

    const periodo = periodoDe(hoy);
    const inicioMes = primerDia(periodo);
    const finMes = ultimoDia(periodo);
    const [[mes], [recaudoMes]] = await Promise.all([
      this.db.db
        .select({
          generadas: sql<number>`count(*)::int`,
          pagadas: sql<number>`count(*) filter (where ${cuentasCobro.estado} = 'pagada')::int`,
          prontoPago: sql<number>`count(*) filter (where ${cuentasCobro.modalidad} = 'pronto_pago')::int`,
          enFecha: sql<number>`count(*) filter (where ${cuentasCobro.modalidad} = 'en_fecha')::int`,
          tardio: sql<number>`count(*) filter (where ${cuentasCobro.modalidad} = 'tardio')::int`,
          descuentos: sql<number>`coalesce(sum(${cuentasCobro.descuentoAplicado}), 0)::int`,
        })
        .from(cuentasCobro)
        .where(
          and(
            eq(cuentasCobro.academiaId, academiaId),
            eq(cuentasCobro.concepto, 'mensualidad'),
            eq(cuentasCobro.anio, periodo.anio),
            eq(cuentasCobro.mes, periodo.mes),
            ne(cuentasCobro.estado, 'anulada'),
          ),
        ),
      this.db.db
        .select({
          mensualidades: sql<number>`coalesce(sum(${pagosCobro.monto}) filter (where ${cuentasCobro.concepto} = 'mensualidad'), 0)::int`,
          otros: sql<number>`coalesce(sum(${pagosCobro.monto}) filter (where ${cuentasCobro.concepto} <> 'mensualidad'), 0)::int`,
        })
        .from(pagosCobro)
        .innerJoin(cuentasCobro, eq(cuentasCobro.id, pagosCobro.cuentaId))
        .where(
          and(
            eq(cuentasCobro.academiaId, academiaId),
            ne(cuentasCobro.estado, 'anulada'),
            gte(pagosCobro.fecha, inicioMes),
            lte(pagosCobro.fecha, finMes),
          ),
        ),
    ]);

    const recaudadoMensualidades = recaudoMes?.mensualidades ?? 0;
    const recaudadoOtros = recaudoMes?.otros ?? 0;
    const recaudado = recaudadoMensualidades + recaudadoOtros;

    return {
      pendientes: [...porNino.values()].sort(
        (a, b) =>
          b.diasAtraso - a.diasAtraso || b.saldo - a.saldo || a.nombre.localeCompare(b.nombre),
      ),
      // Los más graves primero: la lista se corta en el texto.
      sueleTarde: activos
        .flatMap((n) => {
          const historial = historiales.get(n.personaId);
          return historial && suelePagarTarde(historial)
            ? [{ personaId: n.personaId, nombre: n.nombre, historial }]
            : [];
        })
        .sort(
          (a, b) =>
            b.historial.tardias - a.historial.tardias ||
            b.historial.atrasoPromedio - a.historial.atrasoPromedio ||
            a.nombre.localeCompare(b.nombre),
        ),
      totalPendiente,
      totalVencido,
      mes: {
        periodo,
        ...mes,
        recaudado,
        recaudadoMensualidades,
        recaudadoOtros,
      },
    };
  }

  /**
   * Lo mismo que la línea de `cartera` para un solo niño, sin calcular la
   * cartera de toda la academia (ficha del panel). `sueleTarde` solo cuenta
   * si el niño está activo hoy, igual que en `cartera`.
   */
  async pagosDeNino(
    academiaId: string,
    personaId: string,
    hoy: string = hoyLocal(),
  ): Promise<{ saldo: number; diasAtraso: number; sueleTarde: boolean }> {
    const [pendientes, historiales, activo] = await Promise.all([
      this.cuentasConEstado(
        and(
          eq(cuentasCobro.academiaId, academiaId),
          eq(cuentasCobro.personaId, personaId),
          eq(cuentasCobro.estado, 'pendiente'),
        ),
        hoy,
      ),
      this.historialesDePago(academiaId, personaId),
      this.consultarNinos(academiaId, hoy, personaId),
    ]);
    let saldo = 0;
    let diasAtraso = 0;

    for (const c of pendientes) {
      if (c.estado.pagada) continue;
      saldo += c.estado.saldo;
      diasAtraso = Math.max(diasAtraso, diasDeAtraso(c.venceEn, hoy));
    }

    const historial = historiales.get(personaId);

    return {
      saldo,
      diasAtraso,
      sueleTarde: activo.length > 0 && !!historial && suelePagarTarde(historial),
    };
  }

  /**
   * Cómo viene pagando cada niño de la academia: sus últimas
   * `CUENTAS_EN_HISTORIAL` cuentas pagadas, con los días de atraso de cada
   * una. Para `/cartera` y, después, el semáforo de la Fase 3.
   */
  async historialesDePago(
    academiaId: string,
    personaId?: string,
  ): Promise<Map<string, HistorialPago>> {
    const filas = await this.db.db.execute<{ persona_id: string; atrasos: number[] }>(sql`
      select persona_id, json_agg(atraso) as atrasos
      from (
        select persona_id,
               greatest(pagada_en - vence_en, 0) as atraso,
               row_number() over (
                 partition by persona_id
                 order by pagada_en desc, anio desc, mes desc, id
               ) as n
        from cuentas_cobro
        where academia_id = ${academiaId} and estado = 'pagada' and pagada_en is not null
          ${personaId ? sql`and persona_id = ${personaId}` : sql``}
      ) ultimas
      where n <= ${CUENTAS_EN_HISTORIAL}
      group by persona_id
    `);

    return new Map(filas.map((f) => [f.persona_id, historialDe(f.atrasos.map(Number))]));
  }

  /** Las cuentas de los hijos de un papá, para `/mispagos`. */
  async cuentasDeUsuario(usuarioId: string, hoy: string = hoyLocal()): Promise<CuentasDeHijo[]> {
    const hijos = await this.db.db
      .selectDistinct({
        personaId: personas.id,
        nombre: personas.nombre,
        academia: academias.nombre,
        instruccionesPago: configuracionCobros.instruccionesPago,
      })
      .from(personas)
      .innerJoin(jugadores, eq(jugadores.personaId, personas.id))
      .innerJoin(academias, eq(academias.id, personas.academiaId))
      .leftJoin(configuracionCobros, eq(configuracionCobros.academiaId, personas.academiaId))
      .where(
        sql`exists (select 1 from usuarios_jugadores uj where uj.jugador_id = ${jugadores.id} and uj.usuario_id = ${usuarioId})`,
      )
      .orderBy(asc(personas.nombre));

    if (hijos.length === 0) return [];

    const ids = hijos.map((h) => h.personaId);
    const pendientes = await this.cuentasConEstado(
      and(inArray(cuentasCobro.personaId, ids), eq(cuentasCobro.estado, 'pendiente')),
      hoy,
    );
    const pagadas = await this.db.db
      .select({
        personaId: cuentasCobro.personaId,
        concepto: cuentasCobro.concepto,
        descripcion: cuentasCobro.descripcion,
        anio: cuentasCobro.anio,
        mes: cuentasCobro.mes,
        valor: cuentasCobro.pagado,
        modalidad: cuentasCobro.modalidad,
        descuento: cuentasCobro.descuentoAplicado,
      })
      .from(cuentasCobro)
      .where(and(inArray(cuentasCobro.personaId, ids), eq(cuentasCobro.estado, 'pagada')))
      .orderBy(desc(cuentasCobro.pagadaEn), desc(cuentasCobro.anio), desc(cuentasCobro.mes));

    return hijos.map((h) => ({
      ...h,
      pendientes: pendientes.filter((c) => c.personaId === h.personaId),
      pagadas: pagadas
        .filter((p) => p.personaId === h.personaId)
        .slice(0, 3)
        .map((p) => ({
          concepto: p.concepto,
          descripcion: p.descripcion,
          anio: p.anio,
          mes: p.mes,
          valor: p.valor,
          modalidad: p.modalidad,
          descuento: p.descuento,
        })),
    }));
  }

  private async cuentasConEstado(
    condicion: ReturnType<typeof and>,
    hoy: string,
  ): Promise<CuentaConEstado[]> {
    const cuentas = await this.db.db
      .select({
        id: cuentasCobro.id,
        academiaId: cuentasCobro.academiaId,
        academia: academias.nombre,
        personaId: cuentasCobro.personaId,
        nombre: personas.nombre,
        concepto: cuentasCobro.concepto,
        descripcion: cuentasCobro.descripcion,
        creadaEn: sql<string>`(${cuentasCobro.creadoEn} at time zone ${ZONA_HORARIA})::date::text`,
        anio: cuentasCobro.anio,
        mes: cuentasCobro.mes,
        valor: cuentasCobro.valor,
        valorYako: cuentasCobro.valorYako,
        valorProntoPago: cuentasCobro.valorProntoPago,
        prontoPagoHasta: cuentasCobro.prontoPagoHasta,
        venceEn: cuentasCobro.venceEn,
      })
      .from(cuentasCobro)
      .innerJoin(personas, eq(personas.id, cuentasCobro.personaId))
      .innerJoin(academias, eq(academias.id, cuentasCobro.academiaId))
      .where(condicion)
      .orderBy(
        asc(cuentasCobro.venceEn),
        asc(cuentasCobro.anio),
        asc(cuentasCobro.mes),
        asc(personas.nombre),
        asc(cuentasCobro.creadoEn),
      );

    if (cuentas.length === 0) return [];

    const pagos = await this.db.db
      .select({ cuentaId: pagosCobro.cuentaId, monto: pagosCobro.monto, fecha: pagosCobro.fecha })
      .from(pagosCobro)
      .where(
        inArray(
          pagosCobro.cuentaId,
          cuentas.map((c) => c.id),
        ),
      );

    const porCuenta = new Map<string, PagoRegistrado[]>();

    for (const p of pagos) {
      porCuenta.set(p.cuentaId, [...(porCuenta.get(p.cuentaId) ?? []), p]);
    }

    return cuentas.map((c) => ({
      ...c,
      estado: estadoDeCuenta(c, porCuenta.get(c.id) ?? [], hoy),
    }));
  }

  /**
   * Niños activos hoy sin mensualidad en `periodo`, con lo que define su
   * valor. Una mensualidad anulada para corregirla no cuenta.
   */
  private async sinMensualidad(
    academiaId: string,
    periodo: Periodo,
    hoy: string,
    opciones: { personaId?: string; tx?: EjecutorDb; exigirActivo?: boolean } = {},
  ) {
    const filas = await (opciones.tx ?? this.db.db)
      .select({
        personaId: personas.id,
        nombre: personas.nombre,
        // Un valor por equipo activo; `null` = ese equipo usa la general.
        valoresEquipo: sql<
          (number | null)[] | null
        >`json_agg(${mensualidadesEquipo.valor}) filter (where ${jugadores.activo})`,
        tipo: descuentosNino.tipo,
        valor: descuentosNino.valor,
      })
      .from(personas)
      .leftJoin(jugadores, eq(jugadores.personaId, personas.id))
      .leftJoin(mensualidadesEquipo, eq(mensualidadesEquipo.equipoId, jugadores.equipoId))
      .leftJoin(descuentosNino, eq(descuentosNino.personaId, personas.id))
      .where(
        and(
          eq(personas.academiaId, academiaId),
          opciones.exigirActivo === false ? undefined : condicionEstaPersonaActiva(hoy),
          opciones.personaId ? eq(personas.id, opciones.personaId) : undefined,
          sql`not exists (select 1 from cuentas_cobro c where c.persona_id = ${personas.id} and c.concepto = 'mensualidad' and c.anio = ${periodo.anio} and c.mes = ${periodo.mes} and c.motivo_anulacion is distinct from 'reemitir')`,
        ),
      )
      .groupBy(personas.id, descuentosNino.personaId);

    return filas.map((f) => ({
      personaId: f.personaId,
      nombre: f.nombre,
      valoresEquipo: (f.valoresEquipo ?? []).map((v) => (v === null ? null : Number(v))),
      descuento: descuentoDeFila(f.tipo, f.valor),
    }));
  }

  private async equiposPorPersona(academiaId: string): Promise<Map<string, string[]>> {
    const filas = await this.db.db
      .selectDistinct({ personaId: jugadores.personaId, nombre: equipos.nombre })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(eq(equipos.academiaId, academiaId), eq(jugadores.activo, true)));
    const mapa = new Map<string, string[]>();

    for (const f of filas) {
      if (!f.personaId) continue;
      mapa.set(f.personaId, [...(mapa.get(f.personaId) ?? []), f.nombre].sort());
    }

    return mapa;
  }
}

interface ConfigMensualidad {
  valorMensualidad: number | null;
  diaVencimiento: number;
  prontoPagoPorcentaje: number | null;
  prontoPagoHastaDia: number | null;
  /** Lo que se suma por Yako a cada mensualidad (0 si la academia no lo suma). */
  valorYako: number;
}

/**
 * Lo que se suma por Yako a cada mensualidad: el precio por niño que Yako le
 * cobra a la academia (el suyo o el general). Una academia exenta no le paga
 * nada a Yako, así que tampoco se le traslada nada a las familias.
 */
export function valorYakoDe(
  fila: {
    sumarValorYako: boolean;
    valorYakoFamilia?: number | null;
    estadoCuenta: string | null;
    precioPorNino: number | null;
  },
  precioGeneral: number,
): number {
  // Sin cuenta, exenta o invitada no paga a Yako, así que no se traslada nada a las familias.
  if (
    !fila.sumarValorYako ||
    !fila.estadoCuenta ||
    fila.estadoCuenta === 'exenta' ||
    fila.estadoCuenta === 'invitada'
  ) {
    return 0;
  }

  if (fila.valorYakoFamilia !== undefined && fila.valorYakoFamilia !== null) {
    return fila.valorYakoFamilia;
  }

  return fila.precioPorNino ?? precioGeneral;
}

function prontoPagoDe(config: ConfigMensualidad) {
  return config.prontoPagoPorcentaje && config.prontoPagoHastaDia
    ? { porcentaje: config.prontoPagoPorcentaje, hastaDia: config.prontoPagoHastaDia }
    : null;
}

/** Condiciones de la mensualidad de un niño, o `null` si no hay nada que cobrarle. */
function condicionesDeNino(
  config: ConfigMensualidad,
  prontoPago: ReturnType<typeof prontoPagoDe>,
  nino: { valoresEquipo: (number | null)[]; descuento: DescuentoNino | null },
  periodo: Periodo,
) {
  const valorBase = valorBaseDe(config.valorMensualidad, nino.valoresEquipo);

  if (valorBase === null) return null;

  return condicionesMensualidad({
    periodo,
    valorBase,
    descuento: nino.descuento,
    diaVencimiento: config.diaVencimiento,
    prontoPago,
    valorYako: config.valorYako,
  });
}

function filaMensualidad(
  academiaId: string,
  personaId: string,
  periodo: Periodo,
  condiciones: NonNullable<ReturnType<typeof condicionesMensualidad>>,
) {
  return {
    academiaId,
    personaId,
    concepto: 'mensualidad' as const,
    anio: periodo.anio,
    mes: periodo.mes,
    valorBase: condiciones.valorBase,
    descuentoNino: condiciones.descuentoNino,
    valorYako: condiciones.valorYako,
    valor: condiciones.valor,
    prontoPagoPorcentaje: condiciones.prontoPago?.porcentaje ?? null,
    prontoPagoHasta: condiciones.prontoPago?.hasta ?? null,
    valorProntoPago: condiciones.prontoPago?.valor ?? null,
    venceEn: condiciones.venceEn,
  };
}

function descuentoDeFila(tipo: string | null, valor: number | null): DescuentoNino | null {
  if (tipo === 'beca') return { tipo: 'beca' };
  if (tipo === 'porcentaje' && valor !== null) return { tipo: 'porcentaje', valor };
  if (tipo === 'valor_fijo' && valor !== null) return { tipo: 'valor_fijo', valor };
  return null;
}

function configuracionDeFila(
  fila: typeof configuracionCobros.$inferSelect | undefined,
): ConfiguracionGuardada {
  return {
    valorMensualidad: fila?.valorMensualidad ?? null,
    diaVencimiento: fila?.diaVencimiento ?? 10,
    prontoPago:
      fila?.prontoPagoPorcentaje && fila.prontoPagoHastaDia
        ? { porcentaje: fila.prontoPagoPorcentaje, hastaDia: fila.prontoPagoHastaDia }
        : null,
    instruccionesPago: fila?.instruccionesPago ?? null,
    cobrosDesde: fila?.cobrosDesde ?? null,
    sumarValorYako: fila?.sumarValorYako ?? false,
    valorYakoFamilia: fila?.valorYakoFamilia ?? null,
  };
}

/** Aplica el cambio individual sobre `config` (sin validar cruce con vencimiento). */
function aplicarCambioCampo(
  config: ConfiguracionGuardada,
  cambio: CambioConfiguracion,
): Extract<ResultadoConfiguracion, { tipo: 'invalido' }> | null {
  switch (cambio.campo) {
    case 'valor':
      if (!Number.isInteger(cambio.valor) || cambio.valor <= 0) {
        return { tipo: 'invalido', motivo: 'valor' };
      }
      config.valorMensualidad = cambio.valor;
      break;
    case 'vencimiento':
      if (!Number.isInteger(cambio.dia) || cambio.dia < 1 || cambio.dia > 28) {
        return { tipo: 'invalido', motivo: 'dia' };
      }
      config.diaVencimiento = cambio.dia;
      break;
    case 'pronto_pago':
      if (cambio.prontoPago) {
        const { porcentaje, hastaDia } = cambio.prontoPago;
        if (!Number.isInteger(porcentaje) || porcentaje < 1 || porcentaje > 50) {
          return { tipo: 'invalido', motivo: 'porcentaje' };
        }
        if (!Number.isInteger(hastaDia) || hastaDia < 1 || hastaDia > 28) {
          return { tipo: 'invalido', motivo: 'dia' };
        }
      }
      config.prontoPago = cambio.prontoPago;
      break;
    case 'instrucciones':
      config.instruccionesPago = cambio.texto?.trim() || null;
      break;
    case 'valor_yako':
      config.sumarValorYako = cambio.sumar;
      break;
    case 'valor_yako_familia':
      if (
        cambio.valor !== null &&
        (!Number.isInteger(cambio.valor) ||
          cambio.valor <= 0 ||
          cambio.valor > VALOR_MAXIMO_YAKO_FAMILIA)
      ) {
        return { tipo: 'invalido', motivo: 'valor' };
      }
      config.valorYakoFamilia = cambio.valor;
      break;
  }

  return null;
}
