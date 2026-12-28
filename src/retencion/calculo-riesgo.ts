import type { PilarRiesgo, SenalGuardada, SeveridadSenal } from '../db/schema/retencion';

/**
 * Motor puro de cálculo de riesgo de retiro (Fase 3).
 *
 * Modelo Híbrido: Score Explicable (0–100) en 4 pilares + contexto + overrides
 * directos para respuestas explícitas negativas. Sin dependencias de base de
 * datos ni IA: determinista, trazable y 100 % verificable en pruebas unitarias.
 */

export type ColorSemaforo = 'verde' | 'amarillo' | 'rojo';
export type TendenciaSemaforo = 'empeorando' | 'estable' | 'mejorando';

export interface UmbralesRetencion {
  diasMoraAlerta: number;
  pctAsistenciaAlerta: number;
  partidosSinMinutosAlerta: number;
}

export const UMBRALES_POR_DEFECTO: UmbralesRetencion = {
  diasMoraAlerta: 15,
  pctAsistenciaAlerta: 60,
  partidosSinMinutosAlerta: 3,
};

/** Muestras mínimas para no generar falsos positivos (vacaciones, equipo nuevo, etc.). */
const MIN_SESIONES_RECIENTES = 3;
const MIN_SESIONES_PREVIAS_LINEA_BASE = 3;
const CAIDA_ASISTENCIA_PTS_MIN = 25;
const MIN_PARTIDOS_CON_RELOJ = 3;
const DIAS_ONBOARDING_CLIFF = 60;
const DIAS_INACTIVIDAD_DIGITAL = 30;
const DIAS_ENFRIAMIENTO_AVISO = 30;
const DELTA_EMPEORAMIENTO_AVISO = 15;
const DELTA_TENDENCIA_SEMANAL = 8;

/** Topes por pilar para evitar que señales correlacionadas inflen artificialmente el score. */
const TOPE_ASISTENCIA = 35;
const TOPE_MINUTOS = 30;
const TOPE_PAGOS = 30;
const TOPE_SATISFACCION = 40;

export interface DatosAsistenciaNino {
  /** Sesiones del equipo en los últimos 30 días. */
  recientesTotal: number;
  recientesPresentes: number;
  /** Sesiones del equipo en los días 31–90 previos (línea base propia). */
  previasTotal: number;
  previasPresentes: number;
  /** Entrenamientos consecutivos más recientes del equipo a los que faltó. */
  rachaAusencias: number;
}

export interface DatosMinutosNino {
  partidosCerradosEquipo: number;
  partidosJugadosNino: number;
  partidosConRelojEquipo: number;
  minutosNino: number;
  promedioPlantel: number;
  /** Últimos 3 partidos con reloj del equipo vs promedio previo de temporada. */
  partidosRecientesConReloj: number;
  minutosRecientesPromedio: number | null;
  minutosPreviosPromedio: number | null;
}

export interface DatosPagosNino {
  cobrosActivos: boolean;
  becado: boolean;
  cuentasVencidas: number;
  diasAtrasoMaximo: number;
  suelePagarTarde: boolean;
  /** Venía pagando >=2 meses en `pronto_pago` o `en_fecha` y ahora tiene vencimiento o abono parcial. */
  regresionProntoPago: boolean;
}

export interface DatosSatisfaccionNino {
  /** Respuesta "Mal" / "No" / NPS 1–2 en últimos 45 días. */
  respuestaNegativaFuerte: { codigo: string; detalle: string } | null;
  /** Respuesta "Regular" / "Más o menos" / NPS 3 en últimos 45 días. */
  respuestaTibia: { codigo: string; detalle: string } | null;
  /** Cantidad de 😞 consecutivos en "La voz del niño". */
  rachaTristeVozNino: number;
}

export interface DatosVinculoNino {
  /** True solo si el acudiente ya usó el panel/IA/reportes antes (no castiga a no-digitales). */
  tuvoActividadPrevia: boolean;
  /** Días desde su última apertura de panel, consulta IA o PDF (null si nunca). */
  diasSinActividadDigital: number | null;
}

export interface DatosNinoRiesgo {
  personaId: string;
  inactivacionProgramadaPara: string | null;
  /** Días desde el inicio del período activo actual (para ventana crítica de adaptación). */
  diasEnAcademia: number | null;
  /** Cantidad histórica de períodos activos (>=2 indica reingreso previo). */
  periodosActivos: number;
  asistencia: DatosAsistenciaNino;
  minutos: DatosMinutosNino;
  pagos: DatosPagosNino;
  satisfaccion: DatosSatisfaccionNino;
  vinculo: DatosVinculoNino;
}

export interface ResultadoNinoRiesgo {
  personaId: string;
  salidaProgramada: boolean;
  score: number;
  overrideColor: ColorSemaforo | null;
  pilaresFuertes: PilarRiesgo[];
  senales: SenalGuardada[];
}

export interface ResultadoFamiliaRiesgo {
  color: ColorSemaforo;
  score: number;
  scoreHace7d: number | null;
  tendencia: TendenciaSemaforo;
  salidaProgramada: boolean;
  causaPrincipal: string | null;
  accionSugerida: string | null;
  senales: SenalGuardada[];
}

export interface AlertaEstructuralEquipo {
  equipoId: string;
  equipoNombre: string;
  familiasEnRiesgo: number;
  totalFamilias: number;
  porcentajeEnRiesgo: number;
  familiasEnRojo: number;
}

function senal(
  personaId: string,
  codigo: string,
  pilar: PilarRiesgo,
  severidad: SeveridadSenal,
  puntos: number,
  detalle: string,
): SenalGuardada {
  return { codigo, pilar, severidad, puntos, personaId, detalle };
}

function sumarPilarConTope(senales: readonly SenalGuardada[], tope: number): number {
  const suma = senales.reduce((acc, s) => acc + s.puntos, 0);
  return Math.min(tope, suma);
}

function combinarOverride(actual: ColorSemaforo | null, nuevo: ColorSemaforo): ColorSemaforo {
  if (actual === 'rojo' || nuevo === 'rojo') return 'rojo';
  if (actual === 'amarillo' || nuevo === 'amarillo') return 'amarillo';
  return 'verde';
}

/**
 * Evalúa el riesgo individual de un niño a partir de sus 4 pilares y contexto.
 */
export function evaluarNino(
  datos: DatosNinoRiesgo,
  umbrales: UmbralesRetencion = UMBRALES_POR_DEFECTO,
): ResultadoNinoRiesgo {
  if (datos.inactivacionProgramadaPara !== null) {
    return {
      personaId: datos.personaId,
      salidaProgramada: true,
      score: 0,
      overrideColor: null,
      pilaresFuertes: [],
      senales: [
        senal(
          datos.personaId,
          'salida_programada',
          'contexto',
          'leve',
          0,
          `Salida programada para el ${datos.inactivacionProgramadaPara}`,
        ),
      ],
    };
  }

  const senalesAsistencia: SenalGuardada[] = [];
  const senalesMinutos: SenalGuardada[] = [];
  const senalesPagos: SenalGuardada[] = [];
  const senalesSatisfaccion: SenalGuardada[] = [];
  const pilaresFuertes = new Set<PilarRiesgo>();
  let overrideColor: ColorSemaforo | null = null;

  // --- PILAR 1: ASISTENCIA ---
  const { recientesTotal, recientesPresentes, previasTotal, previasPresentes, rachaAusencias } =
    datos.asistencia;
  const pctReciente =
    recientesTotal > 0
      ? Math.min(100, Math.round((recientesPresentes / recientesTotal) * 100))
      : null;
  const pctPrevio =
    previasTotal > 0 ? Math.min(100, Math.round((previasPresentes / previasTotal) * 100)) : null;

  if (recientesTotal >= MIN_SESIONES_RECIENTES) {
    if (rachaAusencias >= 3) {
      senalesAsistencia.push(
        senal(
          datos.personaId,
          'racha_ausencias',
          'asistencia',
          'fuerte',
          25,
          `Lleva ${rachaAusencias} entrenamientos seguidos sin asistir`,
        ),
      );
      pilaresFuertes.add('asistencia');
    } else if (rachaAusencias === 2) {
      senalesAsistencia.push(
        senal(
          datos.personaId,
          'racha_ausencias_2',
          'asistencia',
          'leve',
          12,
          'Faltó a los últimos 2 entrenamientos',
        ),
      );
    }

    if (
      previasTotal >= MIN_SESIONES_PREVIAS_LINEA_BASE &&
      pctReciente !== null &&
      pctPrevio !== null &&
      pctPrevio - pctReciente >= CAIDA_ASISTENCIA_PTS_MIN
    ) {
      senalesAsistencia.push(
        senal(
          datos.personaId,
          'caida_asistencia',
          'asistencia',
          'fuerte',
          20,
          `Asistencia bajó de ${pctPrevio}% a ${pctReciente}% en el último mes`,
        ),
      );
      pilaresFuertes.add('asistencia');
    }

    if (pctReciente !== null && pctReciente < umbrales.pctAsistenciaAlerta) {
      senalesAsistencia.push(
        senal(
          datos.personaId,
          'baja_asistencia',
          'asistencia',
          'fuerte',
          20,
          `Asistencia de ${pctReciente}% (${recientesPresentes}/${recientesTotal} sesiones en 30 días)`,
        ),
      );
      pilaresFuertes.add('asistencia');
    }
  }

  // --- PILAR 2: MINUTOS Y JUEGO ---
  const m = datos.minutos;
  const sinMinutos =
    m.partidosCerradosEquipo >= umbrales.partidosSinMinutosAlerta && m.partidosJugadosNino === 0;
  const proporcionMinutos =
    m.partidosConRelojEquipo >= MIN_PARTIDOS_CON_RELOJ && m.promedioPlantel > 0
      ? m.minutosNino / m.promedioPlantel
      : null;

  const brechaEsfuerzoMinutos =
    pctReciente !== null &&
    recientesTotal >= MIN_SESIONES_RECIENTES &&
    pctReciente >= 75 &&
    (sinMinutos || (proporcionMinutos !== null && proporcionMinutos < 0.4));

  if (brechaEsfuerzoMinutos) {
    const pctSobrePlantel = proporcionMinutos !== null ? Math.round(proporcionMinutos * 100) : 0;
    senalesMinutos.push(
      senal(
        datos.personaId,
        'brecha_esfuerzo_minutos',
        'minutos',
        'fuerte',
        25,
        sinMinutos
          ? `Asiste al ${pctReciente}% de entrenamientos pero no jugó en ${m.partidosCerradosEquipo} partidos`
          : `Asiste al ${pctReciente}% pero juega solo ${pctSobrePlantel}% del promedio del equipo`,
      ),
    );
    pilaresFuertes.add('minutos');
  } else if (sinMinutos) {
    senalesMinutos.push(
      senal(
        datos.personaId,
        'sin_minutos',
        'minutos',
        'fuerte',
        25,
        `Sin minutos en los últimos ${m.partidosCerradosEquipo} partidos cerrados`,
      ),
    );
    pilaresFuertes.add('minutos');
  } else if (proporcionMinutos !== null && proporcionMinutos < 0.5) {
    senalesMinutos.push(
      senal(
        datos.personaId,
        'pocos_minutos',
        'minutos',
        'fuerte',
        15,
        `Jugó ${m.minutosNino} min (menos de la mitad del promedio del equipo: ${m.promedioPlantel} min)`,
      ),
    );
    pilaresFuertes.add('minutos');
  }

  if (
    m.partidosRecientesConReloj >= MIN_PARTIDOS_CON_RELOJ &&
    m.minutosRecientesPromedio !== null &&
    m.minutosPreviosPromedio !== null &&
    m.minutosPreviosPromedio >= 15 &&
    m.minutosRecientesPromedio <= m.minutosPreviosPromedio * 0.5
  ) {
    senalesMinutos.push(
      senal(
        datos.personaId,
        'caida_protagonismo',
        'minutos',
        'fuerte',
        15,
        `Sus minutos bajaron de ${Math.round(m.minutosPreviosPromedio)} a ${Math.round(m.minutosRecientesPromedio)} min por partido`,
      ),
    );
    pilaresFuertes.add('minutos');
  }

  // --- PILAR 3: PAGOS Y CARTERA ---
  // También cuenta cobros puntuales vencidos (p. ej. uniformes o torneos) aunque
  // la academia todavía no haya activado mensualidades recurrentes.
  if (
    !datos.pagos.becado &&
    (datos.pagos.cobrosActivos ||
      datos.pagos.cuentasVencidas > 0 ||
      datos.pagos.diasAtrasoMaximo > 0)
  ) {
    if (datos.pagos.cuentasVencidas >= 2) {
      senalesPagos.push(
        senal(
          datos.personaId,
          'mora_multiple',
          'pagos',
          'critica',
          30,
          `${datos.pagos.cuentasVencidas} cuentas vencidas (hasta ${datos.pagos.diasAtrasoMaximo} días de atraso)`,
        ),
      );
      pilaresFuertes.add('pagos');
    } else if (datos.pagos.diasAtrasoMaximo > umbrales.diasMoraAlerta) {
      senalesPagos.push(
        senal(
          datos.personaId,
          'mora_alta',
          'pagos',
          'fuerte',
          22,
          `Mora de ${datos.pagos.diasAtrasoMaximo} días`,
        ),
      );
      pilaresFuertes.add('pagos');
    } else if (datos.pagos.diasAtrasoMaximo > 0) {
      senalesPagos.push(
        senal(
          datos.personaId,
          'mora_reciente',
          'pagos',
          'leve',
          10,
          `Pago vencido hace ${datos.pagos.diasAtrasoMaximo} días`,
        ),
      );
    }

    if (datos.pagos.regresionProntoPago) {
      senalesPagos.push(
        senal(
          datos.personaId,
          'regresion_pronto_pago',
          'pagos',
          'fuerte',
          15,
          'Solía pagar a tiempo o con pronto pago y este mes dejó vencer la cuota',
        ),
      );
      pilaresFuertes.add('pagos');
    } else if (datos.pagos.suelePagarTarde) {
      senalesPagos.push(
        senal(
          datos.personaId,
          'suele_pagar_tarde',
          'pagos',
          'leve',
          10,
          'Suele pagar tarde sus mensualidades',
        ),
      );
    }
  }

  // --- PILAR 4: SATISFACCIÓN Y VÍNCULO ---
  if (datos.satisfaccion.respuestaNegativaFuerte) {
    senalesSatisfaccion.push(
      senal(
        datos.personaId,
        'respuesta_negativa',
        'satisfaccion',
        'critica',
        40,
        datos.satisfaccion.respuestaNegativaFuerte.detalle,
      ),
    );
    pilaresFuertes.add('satisfaccion');
    overrideColor = combinarOverride(overrideColor, 'rojo');
  } else if (datos.satisfaccion.respuestaTibia) {
    senalesSatisfaccion.push(
      senal(
        datos.personaId,
        'respuesta_tibia',
        'satisfaccion',
        'fuerte',
        22,
        datos.satisfaccion.respuestaTibia.detalle,
      ),
    );
    pilaresFuertes.add('satisfaccion');
    overrideColor = combinarOverride(overrideColor, 'amarillo');
  }

  if (datos.satisfaccion.rachaTristeVozNino >= 3) {
    senalesSatisfaccion.push(
      senal(
        datos.personaId,
        'voz_nino_triste_3',
        'satisfaccion',
        'critica',
        40,
        `El niño marcó 😞 en ${datos.satisfaccion.rachaTristeVozNino} entrenamientos seguidos`,
      ),
    );
    pilaresFuertes.add('satisfaccion');
    overrideColor = combinarOverride(overrideColor, 'rojo');
  } else if (datos.satisfaccion.rachaTristeVozNino === 2) {
    senalesSatisfaccion.push(
      senal(
        datos.personaId,
        'voz_nino_triste_2',
        'satisfaccion',
        'fuerte',
        20,
        'El niño marcó 😞 en los últimos 2 entrenamientos',
      ),
    );
    pilaresFuertes.add('satisfaccion');
    overrideColor = combinarOverride(overrideColor, 'amarillo');
  }

  if (
    datos.vinculo.tuvoActividadPrevia &&
    datos.vinculo.diasSinActividadDigital !== null &&
    datos.vinculo.diasSinActividadDigital > DIAS_INACTIVIDAD_DIGITAL
  ) {
    senalesSatisfaccion.push(
      senal(
        datos.personaId,
        'caida_vinculo_digital',
        'satisfaccion',
        'leve',
        8,
        `Lleva ${datos.vinculo.diasSinActividadDigital} días sin abrir el panel ni reportes`,
      ),
    );
  }

  // --- SUMA POR PILARES + MODIFICADOR DE CONTEXTO ---
  let score =
    sumarPilarConTope(senalesAsistencia, TOPE_ASISTENCIA) +
    sumarPilarConTope(senalesMinutos, TOPE_MINUTOS) +
    sumarPilarConTope(senalesPagos, TOPE_PAGOS) +
    sumarPilarConTope(senalesSatisfaccion, TOPE_SATISFACCION);

  const senalesTodas = [
    ...senalesAsistencia,
    ...senalesMinutos,
    ...senalesPagos,
    ...senalesSatisfaccion,
  ];

  const esNuevo =
    datos.diasEnAcademia !== null &&
    datos.diasEnAcademia >= 0 &&
    datos.diasEnAcademia <= DIAS_ONBOARDING_CLIFF;
  const esReingreso = datos.periodosActivos >= 2;

  if (score >= 15 && (esNuevo || esReingreso)) {
    const incremento = Math.round(score * 0.25);
    score += incremento;
    senalesTodas.push(
      senal(
        datos.personaId,
        esNuevo ? 'ventana_adaptacion' : 'reingreso_previo',
        'contexto',
        'leve',
        incremento,
        esNuevo
          ? `Etapa de adaptación (${datos.diasEnAcademia} días en la academia)`
          : 'Reingreso previo: mayor sensibilidad a fricciones',
      ),
    );
  }

  score = Math.min(100, Math.max(0, score));

  return {
    personaId: datos.personaId,
    salidaProgramada: false,
    score,
    overrideColor,
    pilaresFuertes: [...pilaresFuertes],
    senales: senalesTodas,
  };
}

/**
 * Consolida el semáforo a nivel familia (todos los hermanos que comparten acudiente).
 */
export function evaluarFamilia(
  hijos: readonly DatosNinoRiesgo[],
  scoreHace7d: number | null,
  umbrales: UmbralesRetencion = UMBRALES_POR_DEFECTO,
): ResultadoFamiliaRiesgo {
  if (hijos.length === 0) {
    return {
      color: 'verde',
      score: 0,
      scoreHace7d,
      tendencia: 'estable',
      salidaProgramada: false,
      causaPrincipal: null,
      accionSugerida: null,
      senales: [],
    };
  }

  const resultados = hijos.map((h) => evaluarNino(h, umbrales));
  const activos = resultados.filter((r) => !r.salidaProgramada);
  const salidas = resultados.filter((r) => r.salidaProgramada);

  // Si todos los hijos de la familia ya tienen salida programada: no pinta rojo (§5).
  if (activos.length === 0) {
    return {
      color: 'verde',
      score: 0,
      scoreHace7d,
      tendencia: 'estable',
      salidaProgramada: true,
      causaPrincipal: salidas[0]?.senales[0]?.detalle ?? 'Salida programada',
      accionSugerida: 'Enviar encuesta de salida y despedir a la familia dejando la puerta abierta',
      senales: salidas.flatMap((s) => s.senales),
    };
  }

  // Efecto arrastre entre hermanos: si un hermano tiene salida programada o está en riesgo crítico.
  const hayHermanoConSalida = salidas.length > 0;
  const hermanosEnRojo = activos.filter(
    (r) => r.overrideColor === 'rojo' || r.score >= 60 || r.pilaresFuertes.length >= 2,
  );

  let maxScore = 0;
  let overrideFamilia: ColorSemaforo | null = null;
  const pilaresFamilia = new Set<PilarRiesgo>();
  const senalesFamilia: SenalGuardada[] = [];

  for (const r of activos) {
    let scoreHijo = r.score;
    const senalesHijo = [...r.senales];

    if (hayHermanoConSalida) {
      scoreHijo = Math.min(100, scoreHijo + 20);
      senalesHijo.push(
        senal(
          r.personaId,
          'hermano_salida_programada',
          'contexto',
          'fuerte',
          20,
          'Un hermano ya tiene salida programada: alto riesgo de retiro familiar',
        ),
      );
      pilaresFamilia.add('contexto');
    } else if (hermanosEnRojo.length > 0 && !hermanosEnRojo.includes(r)) {
      scoreHijo = Math.min(100, scoreHijo + 12);
      senalesHijo.push(
        senal(
          r.personaId,
          'hermano_en_riesgo',
          'contexto',
          'leve',
          12,
          'Un hermano presenta alerta alta de retiro',
        ),
      );
    }

    if (scoreHijo > maxScore) maxScore = scoreHijo;
    if (r.overrideColor) overrideFamilia = combinarOverride(overrideFamilia, r.overrideColor);
    for (const p of r.pilaresFuertes) pilaresFamilia.add(p);
    senalesFamilia.push(...senalesHijo);
  }

  let color: ColorSemaforo = 'verde';
  if (overrideFamilia === 'rojo' || maxScore >= 60 || pilaresFamilia.size >= 2) {
    color = 'rojo';
  } else if (overrideFamilia === 'amarillo' || maxScore >= 30 || pilaresFamilia.size === 1) {
    color = 'amarillo';
  }

  const tendencia: TendenciaSemaforo =
    scoreHace7d === null
      ? 'estable'
      : maxScore - scoreHace7d >= DELTA_TENDENCIA_SEMANAL
        ? 'empeorando'
        : scoreHace7d - maxScore >= DELTA_TENDENCIA_SEMANAL
          ? 'mejorando'
          : 'estable';

  const ordenadas = [...senalesFamilia].sort(
    (a, b) => pesoSeveridad(b.severidad) - pesoSeveridad(a.severidad) || b.puntos - a.puntos,
  );
  const dominante = ordenadas[0] ?? null;

  return {
    color,
    score: maxScore,
    scoreHace7d,
    tendencia,
    salidaProgramada: false,
    causaPrincipal: dominante ? dominante.detalle : null,
    accionSugerida: dominante ? accionSugeridaPara(dominante.codigo, dominante.pilar) : null,
    senales: ordenadas,
  };
}

function pesoSeveridad(s: SeveridadSenal): number {
  switch (s) {
    case 'critica':
      return 3;
    case 'fuerte':
      return 2;
    case 'leve':
      return 1;
  }
}

export function accionSugeridaPara(codigo: string, pilar: PilarRiesgo): string {
  switch (codigo) {
    case 'brecha_esfuerzo_minutos':
      return 'Hablar con el entrenador antes del próximo partido; revisar rotación y reconocer su asistencia';
    case 'sin_minutos':
    case 'pocos_minutos':
    case 'caida_protagonismo':
      return 'Hablar con el entrenador del equipo y revisar el reparto de minutos';
    case 'racha_ausencias':
    case 'racha_ausencias_2':
    case 'caida_asistencia':
      return 'Escribir hoy a la familia para saber si hubo lesión, viaje o dificultad de horario/transporte';
    case 'baja_asistencia':
      return 'Llamar a la familia; preguntar por horario, transporte o motivación del niño';
    case 'mora_multiple':
    case 'mora_alta':
    case 'mora_reciente':
    case 'regresion_pronto_pago':
    case 'suele_pagar_tarde':
      return 'Contactar con tono cercano; ofrecer acuerdo de pago o recordar el beneficio de pronto pago';
    case 'respuesta_negativa':
    case 'respuesta_tibia':
    case 'voz_nino_triste_3':
    case 'voz_nino_triste_2':
      return 'Llamar a la familia esta semana, escuchar el motivo y registrar lo conversado';
    case 'hermano_salida_programada':
    case 'hermano_en_riesgo':
      return 'Aprovechar la conversación sobre el hermano para confirmar la continuidad del otro hijo';
    default:
      switch (pilar) {
        case 'asistencia':
          return 'Llamar a la familia; preguntar por horario o transporte';
        case 'minutos':
          return 'Hablar con el entrenador del equipo; revisar rotación';
        case 'pagos':
          return 'Ofrecer acuerdo de pago o recordar el pronto pago';
        case 'satisfaccion':
          return 'Llamar a la familia esta semana; registrar qué se habló';
        case 'contexto':
          return 'Hacer llamada corta de acompañamiento para confirmar que la familia esté a gusto';
      }
  }
}

export interface EvaluacionAvisoDirector {
  colorActual: ColorSemaforo;
  scoreActual: number;
  salidaProgramada: boolean;
  ultimoAvisoEn: Date | null;
  ultimoAvisoScore: number | null;
  ultimoSeguimientoEn: Date | null;
  ultimoSeguimientoScore: number | null;
  ultimoSeguimientoColor: ColorSemaforo | null;
  ahora: Date;
}

/**
 * Decide si corresponde enviar aviso al director hoy.
 * Regla (§5): solo al estar en 🔴 (sin salida programada), con enfriamiento de
 * 30 días desde el último aviso o seguimiento salvo empeoramiento material
 * (+15 pts en score o paso de no-rojo a rojo tras un seguimiento).
 */
export function debeAvisarDirector(e: EvaluacionAvisoDirector): boolean {
  if (e.salidaProgramada || e.colorActual !== 'rojo') return false;

  const msDia = 86_400_000;
  const referenciaFecha =
    e.ultimoSeguimientoEn && (!e.ultimoAvisoEn || e.ultimoSeguimientoEn >= e.ultimoAvisoEn)
      ? e.ultimoSeguimientoEn
      : e.ultimoAvisoEn;

  if (!referenciaFecha) return true;

  const diasDesdeReferencia = (e.ahora.getTime() - referenciaFecha.getTime()) / msDia;
  if (diasDesdeReferencia >= DIAS_ENFRIAMIENTO_AVISO) return true;

  // Dentro del enfriamiento: solo re-avisar si empeoró materialmente.
  const usandoSeguimiento =
    e.ultimoSeguimientoEn !== null &&
    (!e.ultimoAvisoEn || e.ultimoSeguimientoEn >= e.ultimoAvisoEn);

  if (usandoSeguimiento) {
    if (e.ultimoSeguimientoColor && e.ultimoSeguimientoColor !== 'rojo') return true;
    if (
      e.ultimoSeguimientoScore !== null &&
      e.scoreActual >= e.ultimoSeguimientoScore + DELTA_EMPEORAMIENTO_AVISO
    ) {
      return true;
    }
    return false;
  }

  return (
    e.ultimoAvisoScore !== null && e.scoreActual >= e.ultimoAvisoScore + DELTA_EMPEORAMIENTO_AVISO
  );
}

/**
 * Detecta equipos donde el riesgo es estructural (>=3 familias y >=25% en
 * amarillo/rojo) para diferenciar problemas de equipo de casos aislados.
 */
export function detectarAlertasEstructuralesEquipo(
  familias: readonly {
    color: ColorSemaforo;
    salidaProgramada: boolean;
    equipoIds: readonly string[];
  }[],
  nombresEquipo: ReadonlyMap<string, string>,
): AlertaEstructuralEquipo[] {
  const porEquipo = new Map<string, { total: number; riesgo: number; rojo: number }>();

  for (const f of familias) {
    if (f.salidaProgramada) continue;
    for (const eqId of new Set(f.equipoIds)) {
      const actual = porEquipo.get(eqId) ?? { total: 0, riesgo: 0, rojo: 0 };
      actual.total += 1;
      if (f.color === 'amarillo' || f.color === 'rojo') actual.riesgo += 1;
      if (f.color === 'rojo') actual.rojo += 1;
      porEquipo.set(eqId, actual);
    }
  }

  const alertas: AlertaEstructuralEquipo[] = [];
  for (const [equipoId, stats] of porEquipo.entries()) {
    const pct = stats.total > 0 ? Math.round((stats.riesgo / stats.total) * 100) : 0;
    if (stats.riesgo >= 3 && pct >= 25) {
      alertas.push({
        equipoId,
        equipoNombre: nombresEquipo.get(equipoId) ?? 'Equipo',
        familiasEnRiesgo: stats.riesgo,
        totalFamilias: stats.total,
        porcentajeEnRiesgo: pct,
        familiasEnRojo: stats.rojo,
      });
    }
  }

  return alertas.sort(
    (a, b) => b.porcentajeEnRiesgo - a.porcentajeEnRiesgo || b.familiasEnRojo - a.familiasEnRojo,
  );
}
