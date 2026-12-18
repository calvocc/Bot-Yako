import { diasHasta } from '../../facturacion/cuenta';
import { sumarDias } from '../../partidos/fechas';

/**
 * Ciclo de vida puro de una academia invitada por un torneo
 * (`docs/plan-torneos-saas.md` §4.2 y §13 — Fase 4C).
 *
 * 1. `prueba_completa`: primeros 30 días desde el primer ingreso (`invitadaDesde`).
 *    Tiene Yako completo con sus propios datos.
 * 2. `plan_invitado`: desde el día 31 mientras tenga algún torneo activo.
 *    Solo puede operar su(s) equipo(s) inscrito(s) en torneos activos y tiene tope
 *    bajo de IA (5 preguntas por semana). Cobros, retención y otros equipos
 *    quedan bloqueados con motivo `plan_invitado` (el panel muestra ejemplos).
 * 3. `cierre`: 30 días de solo lectura tras terminar su último torneo.
 * 4. `historial`: después del cierre, solo consulta de historial de sus torneos.
 */

export const DIAS_PRUEBA_INVITADA = 30;
export const DIAS_CIERRE_INVITADA = 30;
export const TOPE_IA_SEMANAL_INVITADA = 5;

export type EtapaInvitada = 'prueba_completa' | 'plan_invitado' | 'cierre' | 'historial';

export type AmbitoEscrituraAcademia = 'general' | 'cobros' | 'retencion' | 'equipo';

export type CodigoBloqueoInvitada = 'plan_invitado' | 'invitada_cierre' | 'invitada_historial';

export interface EvaluacionCicloInvitada {
  etapa: EtapaInvitada;
  invitadaDesde: string;
  /** Último día inclusive de la prueba completa de 30 días. */
  pruebaHasta: string;
  /** Último día inclusive del cierre en solo lectura (null si aún tiene prueba o torneo activo). */
  cierreHasta: string | null;
  /** Días restantes de la etapa actual (prueba completa o cierre); null en plan_invitado; 0 en historial. */
  diasRestantes: number | null;
  puedeEscribirFull: boolean;
  puedeEscribirTorneo: boolean;
  muestraEjemploCobros: boolean;
  muestraEjemploRetencion: boolean;
  /** Tope semanal de preguntas IA; null = usa el tope diario normal de cliente; 0 = bloqueado. */
  topeIaSemanal: number | null;
}

export function evaluarCicloInvitada(entrada: {
  invitadaDesde: string;
  hoy: string;
  tieneTorneoActivo: boolean;
  /** Fecha (YYYY-MM-DD) de finalización del último torneo cuando no tiene ninguno activo. */
  fechaFinUltimoTorneo: string | null;
}): EvaluacionCicloInvitada {
  const { invitadaDesde, hoy, tieneTorneoActivo, fechaFinUltimoTorneo } = entrada;
  const pruebaHasta = sumarDias(invitadaDesde, DIAS_PRUEBA_INVITADA - 1);

  if (hoy <= pruebaHasta) {
    return {
      etapa: 'prueba_completa',
      invitadaDesde,
      pruebaHasta,
      cierreHasta: null,
      diasRestantes: Math.max(1, diasHasta(hoy, pruebaHasta) + 1),
      puedeEscribirFull: true,
      puedeEscribirTorneo: true,
      muestraEjemploCobros: false,
      muestraEjemploRetencion: false,
      topeIaSemanal: null,
    };
  }

  if (tieneTorneoActivo) {
    return {
      etapa: 'plan_invitado',
      invitadaDesde,
      pruebaHasta,
      cierreHasta: null,
      diasRestantes: null,
      puedeEscribirFull: false,
      puedeEscribirTorneo: true,
      muestraEjemploCobros: true,
      muestraEjemploRetencion: true,
      topeIaSemanal: TOPE_IA_SEMANAL_INVITADA,
    };
  }

  // Si el último torneo terminó durante los 30 días de prueba, el cierre inicia el día 31
  // (`pruebaHasta + 1`); si terminó después, corre desde `fechaFinUltimoTorneo`. En ambos
  // casos dura exactamente `DIAS_CIERRE_INVITADA` días inclusive (`inicioCierre + 29`).
  const inicioCierre =
    fechaFinUltimoTorneo && fechaFinUltimoTorneo > pruebaHasta
      ? fechaFinUltimoTorneo
      : sumarDias(pruebaHasta, 1);
  const cierreHasta = sumarDias(inicioCierre, DIAS_CIERRE_INVITADA - 1);

  if (hoy <= cierreHasta) {
    return {
      etapa: 'cierre',
      invitadaDesde,
      pruebaHasta,
      cierreHasta,
      diasRestantes: Math.max(1, diasHasta(hoy, cierreHasta) + 1),
      puedeEscribirFull: false,
      puedeEscribirTorneo: false,
      muestraEjemploCobros: true,
      muestraEjemploRetencion: true,
      topeIaSemanal: 0,
    };
  }

  return {
    etapa: 'historial',
    invitadaDesde,
    pruebaHasta,
    cierreHasta,
    diasRestantes: 0,
    puedeEscribirFull: false,
    puedeEscribirTorneo: false,
    muestraEjemploCobros: true,
    muestraEjemploRetencion: true,
    topeIaSemanal: 0,
  };
}

export interface MotivoBloqueoInvitada {
  codigo: CodigoBloqueoInvitada;
  etapa: EtapaInvitada;
  mensaje: string;
}

/**
 * Determina si una acción de escritura queda bloqueada para una academia invitada.
 * Devuelve `null` si está permitida.
 */
export function motivoBloqueoInvitada(entrada: {
  etapa: EtapaInvitada;
  ambito: AmbitoEscrituraAcademia;
  equipoPermitidoEnTorneo?: boolean;
}): MotivoBloqueoInvitada | null {
  const { etapa, ambito, equipoPermitidoEnTorneo = false } = entrada;

  if (etapa === 'prueba_completa') return null;

  if (etapa === 'plan_invitado') {
    if (ambito === 'equipo' && equipoPermitidoEnTorneo) return null;
    const detalle: Record<AmbitoEscrituraAcademia, string> = {
      cobros:
        'Los cobros a familias están en modo de ejemplo en el plan invitado. Activa Yako para gestionarlos.',
      retencion:
        'Retención y encuestas están en modo de ejemplo en el plan invitado. Activa Yako para usarlas.',
      equipo:
        'En el plan invitado solo puedes gestionar el equipo inscrito en tu torneo activo. Activa Yako para habilitar otros equipos.',
      general:
        'Esta función no está incluida en el plan invitado. Activa Yako para usar la academia completa.',
    };
    return { codigo: 'plan_invitado', etapa, mensaje: detalle[ambito] };
  }

  if (etapa === 'cierre') {
    return {
      codigo: 'invitada_cierre',
      etapa,
      mensaje:
        'Tu torneo terminó y la academia está en 30 días de solo lectura. Activa Yako para seguir cargando información sin perder nada.',
    };
  }

  return {
    codigo: 'invitada_historial',
    etapa,
    mensaje:
      'El período de cierre terminó y tu cuenta conserva el historial de torneos en solo lectura. Activa Yako para reactivar tu academia.',
  };
}
