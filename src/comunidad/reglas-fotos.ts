export type EstadoFoto = 'visible' | 'en_revision' | 'retirada';
export type EstadoDenunciaFoto = 'pendiente' | 'restaurada' | 'retirada';
export type MotivoDenunciaFoto =
  'inadecuada' | 'mi_hijo_no_deberia_aparecer' | 'ofensiva' | 'caso_grave' | 'otro';

export type AccionResolucionDenuncia = 'restaurar' | 'retirar' | 'escalar_caso_grave';

export const MOTIVOS_DENUNCIA_FOTO: readonly MotivoDenunciaFoto[] = [
  'inadecuada',
  'mi_hijo_no_deberia_aparecer',
  'ofensiva',
  'caso_grave',
  'otro',
] as const;

export const ETIQUETA_MOTIVO_DENUNCIA: Record<MotivoDenunciaFoto, string> = {
  inadecuada: 'Inadecuada',
  mi_hijo_no_deberia_aparecer: 'Mi hijo no debería aparecer',
  ofensiva: 'Ofensiva',
  caso_grave: 'Caso grave (riesgo para un menor)',
  otro: 'Otro',
};

export const DIAS_SUSPENSION_REINCIDENCIA = 30;
export const LIMITE_RETIRADAS_PERDIDA_PERMISO = 3;
export const DIAS_EVIDENCIA_POR_DEFECTO = 90;
export const DIAS_EVIDENCIA_GRAVE_POR_DEFECTO = 365;

const DIA_MS = 24 * 60 * 60 * 1000;

export interface EstadoReincidencia {
  /** Total histórico de fotos retiradas de esta persona en la academia. */
  retiradasCount: number;
  /** 0 = sin faltas, 1 = llamado de atención, 2 = suspensión 30 días, 3 = pierde permiso. */
  nivel: 0 | 1 | 2 | 3;
  puedeSubir: boolean;
  suspendidoHasta: Date | null;
  bloqueadoPermanente: boolean;
  motivoBloqueo: string | null;
}

/**
 * Regla §4.1: solo se permiten fotos en partidos en curso (`en_progreso`) o
 * finalizados (`cerrado`). Nunca en partidos pendientes ni sin partido.
 */
export function puedeSubirFotoEnEstadoPartido(estado: string): boolean {
  return estado === 'en_progreso' || estado === 'cerrado';
}

/**
 * Regla §4.4 de reincidencia sobre fotos retiradas en la academia:
 * - 1.ª foto retirada: llamado de atención (sigue pudiendo subir).
 * - 2.ª foto retirada: 30 días sin subir fotos contados desde la última retirada.
 * - 3.ª o más fotos retiradas: pierde el permiso de subir fotos.
 */
export function evaluarReincidencia(
  fotosRetiradas: readonly { retiradaEn: Date | null; creadoEn?: Date }[],
  ahora: Date = new Date(),
): EstadoReincidencia {
  const count = fotosRetiradas.length;

  if (count === 0) {
    return {
      retiradasCount: 0,
      nivel: 0,
      puedeSubir: true,
      suspendidoHasta: null,
      bloqueadoPermanente: false,
      motivoBloqueo: null,
    };
  }

  if (count === 1) {
    return {
      retiradasCount: 1,
      nivel: 1,
      puedeSubir: true,
      suspendidoHasta: null,
      bloqueadoPermanente: false,
      motivoBloqueo: null,
    };
  }

  if (count >= LIMITE_RETIRADAS_PERDIDA_PERMISO) {
    return {
      retiradasCount: count,
      nivel: 3,
      puedeSubir: false,
      suspendidoHasta: null,
      bloqueadoPermanente: true,
      motivoBloqueo:
        'Perdiste el permiso para subir fotos en esta academia por reincidencia en fotos retiradas.',
    };
  }

  // Exactamente 2 fotos retiradas: 30 días sin subir desde la retirada más reciente.
  let ultimaMs = 0;
  for (const f of fotosRetiradas) {
    const fecha = f.retiradaEn ?? f.creadoEn ?? ahora;
    if (fecha.getTime() > ultimaMs) ultimaMs = fecha.getTime();
  }
  const suspendidoHasta = new Date(ultimaMs + DIAS_SUSPENSION_REINCIDENCIA * DIA_MS);
  const enSuspension = ahora.getTime() < suspendidoHasta.getTime();

  return {
    retiradasCount: count,
    nivel: 2,
    puedeSubir: !enSuspension,
    suspendidoHasta: enSuspension ? suspendidoHasta : null,
    bloqueadoPermanente: false,
    motivoBloqueo: enSuspension
      ? `Tu permiso para subir fotos está suspendido por 30 días (hasta el ${suspendidoHasta.toISOString().slice(0, 10)}) por reincidencia.`
      : null,
  };
}

/** Calcula hasta cuándo se conserva oculta en R2 la foto retirada como evidencia. */
export function calcularEvidenciaHasta(
  ahora: Date = new Date(),
  diasRetencion: number = DIAS_EVIDENCIA_POR_DEFECTO,
): Date {
  const diasValidos = Number.isFinite(diasRetencion) && diasRetencion > 0 ? diasRetencion : 90;
  return new Date(ahora.getTime() + diasValidos * DIA_MS);
}

/**
 * Reglas §4.3 y §4.4: una foto es visible para la audiencia (equipo/partido/niño)
 * solo si su estado es `visible` Y todos los niños marcados en `foto_personas`
 * mantienen vigente su autorización `foto_comunidad`.
 *
 * Si una familia revoca `foto_comunidad`, la foto desaparece de inmediato en
 * todas las lecturas sin necesidad de borrarla ni esperar a un cron.
 */
export function esFotoVisibleParaAudiencia(
  foto: { estado: EstadoFoto; personasIds: readonly string[] },
  autorizadosFotoComunidad: ReadonlySet<string>,
): boolean {
  if (foto.estado !== 'visible') return false;
  for (const personaId of foto.personasIds) {
    if (!autorizadosFotoComunidad.has(personaId)) return false;
  }
  return true;
}

/**
 * Regla §2 y §15 #7: «La academia no sube fotos por ahora; el entrenador sí».
 *
 * Un miembro del staff puede subir fotos a un partido de `equipoId` si:
 * - Tiene permiso `equipos_editar` sobre esa academia, Y
 * - Está asignado explícitamente a ese `equipoId` con rol distinto de `viewer`
 *   (por ficha en `academia_personal_equipos` o por rol directo en `usuarios_equipos`).
 *
 * Así un Director o Coordinador con `todosLosEquipos: true` sin asignación de
 * entrenador a ese equipo NO sube fotos, y un Administrativo/Auxiliar tampoco.
 */
export function puedeStaffSubirFotoEnEquipo(entrada: {
  permisos: readonly string[];
  rolPorEquipo: Readonly<Record<string, string>>;
  equipoId: string;
}): boolean {
  if (!entrada.permisos.includes('equipos_editar')) return false;
  const rolEquipo = entrada.rolPorEquipo[entrada.equipoId];
  return rolEquipo === 'editor' || rolEquipo === 'admin';
}

/** Construye el mensaje de aviso al autor cuando la academia retira una foto. */
export function textoAvisoRetiroAutor(entrada: {
  motivo: MotivoDenunciaFoto;
  notaAcademia: string | null;
  reincidencia: EstadoReincidencia;
  /** En un equipo de familias la revisa Yako. */
  porYako?: boolean;
}): string {
  const motivoTxt = ETIQUETA_MOTIVO_DENUNCIA[entrada.motivo];
  const quien = entrada.porYako ? 'Yako' : 'La academia';
  const lineas = [`⚠️ ${quien} retiró una foto que subiste en Comunidad.`, `Motivo: ${motivoTxt}.`];

  if (entrada.notaAcademia) {
    lineas.push(
      `Observación de ${entrada.porYako ? 'Yako' : 'la academia'}: ${entrada.notaAcademia}`,
    );
  }

  if (entrada.reincidencia.nivel === 1) {
    lineas.push(
      'Este es tu primer llamado de atención. Por favor revisa que todos los niños cuenten con autorización y encuadra únicamente a nuestro equipo.',
    );
  } else if (entrada.reincidencia.nivel === 2) {
    const hasta = entrada.reincidencia.suspendidoHasta?.toISOString().slice(0, 10) ?? '';
    lineas.push(
      `Por segunda infracción, tu permiso para subir fotos queda suspendido por 30 días${hasta ? ` (hasta el ${hasta})` : ''}.`,
    );
  } else if (entrada.reincidencia.nivel >= 3) {
    lineas.push(
      `Por tercera infracción, has perdido el permiso para subir fotos en ${entrada.porYako ? 'este equipo' : 'esta academia'}.`,
    );
  }

  return lineas.join('\n');
}
