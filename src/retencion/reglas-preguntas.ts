/**
 * Reglas puras de preguntas cortas, voz del niño, encuesta de salida y control
 * de frecuencia/enfriamientos (Fase 3B — `docs/yako-satisfaccion-retencion.md`).
 *
 * Sin dependencias de base de datos ni de canales.
 */

export type TipoPreguntaFamilia =
  | 'primer_mes'
  | 'post_partido_pocos_minutos'
  | 'nps_trimestral'
  | 'seguimiento_mejora'
  | 'voz_nino';

export type CanalInteraccionFamilia = 'telegram' | 'whatsapp' | 'panel';

export interface OpcionRespuesta {
  codigo: string;
  etiqueta: string;
}

export const OPCIONES_PREGUNTA: Record<TipoPreguntaFamilia, readonly OpcionRespuesta[]> = {
  primer_mes: [
    { codigo: 'muy_bien', etiqueta: '😀 Muy bien' },
    { codigo: 'bien', etiqueta: '🙂 Bien' },
    { codigo: 'regular', etiqueta: '😕 Regular' },
    { codigo: 'mal', etiqueta: '😞 Mal' },
  ],
  post_partido_pocos_minutos: [
    { codigo: 'si', etiqueta: 'Sí' },
    { codigo: 'mas_o_menos', etiqueta: 'Más o menos' },
    { codigo: 'no', etiqueta: 'No' },
  ],
  nps_trimestral: [
    { codigo: '1', etiqueta: '1' },
    { codigo: '2', etiqueta: '2' },
    { codigo: '3', etiqueta: '3' },
    { codigo: '4', etiqueta: '4' },
    { codigo: '5', etiqueta: '5' },
  ],
  seguimiento_mejora: [
    { codigo: 'horarios', etiqueta: 'Horarios' },
    { codigo: 'minutos', etiqueta: 'Minutos de juego' },
    { codigo: 'entrenador', etiqueta: 'Entrenador' },
    { codigo: 'precio', etiqueta: 'Precio' },
    { codigo: 'otro', etiqueta: 'Otro' },
  ],
  voz_nino: [
    { codigo: 'feliz', etiqueta: '😀 Sí, mucho' },
    { codigo: 'neutral', etiqueta: '😐 Más o menos' },
    { codigo: 'triste', etiqueta: '😞 No mucho' },
  ],
};

export const MOTIVOS_SALIDA: readonly OpcionRespuesta[] = [
  { codigo: 'horarios', etiqueta: 'Horarios' },
  { codigo: 'precio', etiqueta: 'Precio' },
  { codigo: 'minutos', etiqueta: 'Minutos de juego' },
  { codigo: 'entrenador', etiqueta: 'Entrenador' },
  { codigo: 'cambio_ciudad_colegio', etiqueta: 'Ciudad o colegio' },
  { codigo: 'otro_deporte', etiqueta: 'Otro deporte' },
  { codigo: 'otro', etiqueta: 'Otro' },
];

export const DISFRUTE_SALIDA: readonly OpcionRespuesta[] = [
  { codigo: 'feliz', etiqueta: '😀 Mucho' },
  { codigo: 'bien', etiqueta: '🙂 Bien' },
  { codigo: 'neutral', etiqueta: '😐 Regular' },
  { codigo: 'triste', etiqueta: '😞 Poco' },
];

export const VOLVERIAN_SALIDA: readonly OpcionRespuesta[] = [
  { codigo: 'si', etiqueta: 'Sí' },
  { codigo: 'tal_vez', etiqueta: 'Tal vez' },
  { codigo: 'no', etiqueta: 'No' },
];

/**
 * Textos base de las 3 plantillas neutras preparadas para aprobación en Meta
 * WhatsApp Cloud (decisión §10.4). Mientras el canal activo es Telegram se usa
 * el mismo contenido con botones inline de un toque.
 */
export const PLANTILLAS_WHATSAPP_RETENCION = {
  pulso_satisfaccion:
    'Hola {{1}}, desde {{2}} queremos saber cómo va {{3}} en la academia. Toca una opción para responder en 1 segundo.',
  voz_nino:
    'Hola {{1}}, hoy {{3}} entrenó en {{2}}. Pregúntale: ¿se divirtió hoy? Toca lo que te diga.',
  encuesta_salida:
    'Hola {{1}}, gracias por el tiempo de {{3}} en {{2}}. Si tienes 30 segundos, cuéntanos el motivo principal de su salida para mejorar.',
} as const;

export const DIAS_ENFRIAMIENTO_FAMILIA = 7;
export const DIAS_ENFRIAMIENTO_MISMA_PREGUNTA = 60;
export const DIAS_ENFRIAMIENTO_VOZ_NINO_CANAL_GRATIS = 7;
export const DIAS_ENFRIAMIENTO_VOZ_NINO_WHATSAPP = 14;
export const DIAS_EXPIRACION_PREGUNTA = 7;
export const DIAS_EXPIRACION_ENCUESTA_SALIDA = 14;

/** Enunciado mostrado a la familia (nombre corto del menor solo en mensaje privado). */
export function textoPreguntaFamilia(tipo: TipoPreguntaFamilia, nombreCorto: string): string {
  switch (tipo) {
    case 'primer_mes':
      return `¿Cómo va ${nombreCorto} en la academia?`;
    case 'post_partido_pocos_minutos':
      return `¿${nombreCorto} se sintió bien con el partido de hoy?`;
    case 'nps_trimestral':
      return 'Del 1 al 5, ¿qué tan probable es que recomienden la academia?';
    case 'seguimiento_mejora':
      return 'Gracias por contarnos. ¿Qué podríamos mejorar?';
    case 'voz_nino':
      return `¿${nombreCorto} se divirtió hoy en el entrenamiento?`;
  }
}

export function nombreCortoDe(nombreCompleto: string): string {
  const limpio = nombreCompleto.trim();
  const primero = limpio.split(/\s+/)[0];
  return primero || limpio;
}

export function esOpcionValidaPregunta(tipo: TipoPreguntaFamilia, valorCodigo: string): boolean {
  return OPCIONES_PREGUNTA[tipo].some((o) => o.codigo === valorCodigo);
}

export function esMotivoSalidaValido(codigo: string): boolean {
  return MOTIVOS_SALIDA.some((o) => o.codigo === codigo);
}

export function esDisfruteSalidaValido(codigo: string): boolean {
  return DISFRUTE_SALIDA.some((o) => o.codigo === codigo);
}

export function esVolverianSalidaValido(codigo: string): boolean {
  return VOLVERIAN_SALIDA.some((o) => o.codigo === codigo);
}

/**
 * Indica si una respuesta debe disparar la pregunta de seguimiento
 * "¿Qué podríamos mejorar?" (§3 del documento).
 */
export function esRespuestaNegativa(tipo: TipoPreguntaFamilia, valorCodigo: string): boolean {
  switch (tipo) {
    case 'primer_mes':
      return valorCodigo === 'regular' || valorCodigo === 'mal';
    case 'post_partido_pocos_minutos':
      return valorCodigo === 'mas_o_menos' || valorCodigo === 'no';
    case 'nps_trimestral':
      return valorCodigo === '1' || valorCodigo === '2' || valorCodigo === '3';
    case 'seguimiento_mejora':
    case 'voz_nino':
      return false;
  }
}

export interface PreguntaHistorialItem {
  personaId: string;
  tipo: TipoPreguntaFamilia;
  canal: CanalInteraccionFamilia;
  estado: 'pendiente' | 'enviada' | 'respondida' | 'expirada';
  creadoEn: Date;
}

export interface ReglasElegibilidadEntrada {
  autorizadoLey1581: boolean;
  retencionActiva: boolean;
  vozNinoActiva: boolean;
  maxPreguntasMes: number;
  tipo: TipoPreguntaFamilia;
  personaId: string;
  canal: CanalInteraccionFamilia;
  historialFamilia: readonly PreguntaHistorialItem[];
  ahora: Date;
}

export type MotivoNoElegible =
  | 'sin_autorizacion_1581'
  | 'retencion_apagada'
  | 'voz_nino_apagada'
  | 'enfriamiento_semanal_familia'
  | 'enfriamiento_misma_pregunta'
  | 'tope_mensual_mensajeria'
  | 'pregunta_pendiente_abierta';

export type ResultadoElegibilidad =
  { elegible: true } | { elegible: false; motivo: MotivoNoElegible };

/**
 * Decide si se puede programar/enviar una pregunta a una familia respetando:
 * - Autorización Ley 1581 obligatoria.
 * - Toggles de configuración (`activo`, `vozNinoActiva`).
 * - Máximo 1 pregunta cada 7 días por familia (`claveFamilia`).
 * - Enfriamiento de 60 días por el mismo tipo de pregunta sobre el mismo niño
 *   (7 días para `voz_nino` en Telegram/panel, 14 días en WhatsApp).
 * - Límite mensual por mensajería (`maxPreguntasMes`); el panel web no consume cupo.
 */
export function evaluarElegibilidadPregunta(e: ReglasElegibilidadEntrada): ResultadoElegibilidad {
  if (!e.autorizadoLey1581) return { elegible: false, motivo: 'sin_autorizacion_1581' };
  if (!e.retencionActiva) return { elegible: false, motivo: 'retencion_apagada' };
  if (e.tipo === 'voz_nino' && !e.vozNinoActiva) {
    return { elegible: false, motivo: 'voz_nino_apagada' };
  }

  // `seguimiento_mejora` es continuación inmediata de una respuesta negativa.
  if (e.tipo === 'seguimiento_mejora') return { elegible: true };

  const msDia = 86_400_000;
  const anioActual = e.ahora.getUTCFullYear();
  const mesActual = e.ahora.getUTCMonth();

  let preguntasMesMensajeria = 0;

  for (const h of e.historialFamilia) {
    if (h.tipo === 'seguimiento_mejora') continue;

    // No apilar otra pregunta si ya hay una abierta sin responder para el mismo niño y tipo.
    if (
      h.personaId === e.personaId &&
      h.tipo === e.tipo &&
      (h.estado === 'pendiente' || h.estado === 'enviada')
    ) {
      return { elegible: false, motivo: 'pregunta_pendiente_abierta' };
    }

    const dias = (e.ahora.getTime() - h.creadoEn.getTime()) / msDia;

    // Máx. 1 pregunta por semana por familia (salvo que la anterior haya expirado hace más de 7d).
    if (dias >= 0 && dias < DIAS_ENFRIAMIENTO_FAMILIA) {
      return { elegible: false, motivo: 'enfriamiento_semanal_familia' };
    }

    // Enfriamiento por misma pregunta sobre el mismo niño.
    if (h.personaId === e.personaId && h.tipo === e.tipo) {
      const enfriamiento =
        e.tipo === 'voz_nino'
          ? e.canal === 'whatsapp'
            ? DIAS_ENFRIAMIENTO_VOZ_NINO_WHATSAPP
            : DIAS_ENFRIAMIENTO_VOZ_NINO_CANAL_GRATIS
          : DIAS_ENFRIAMIENTO_MISMA_PREGUNTA;

      if (dias >= 0 && dias < enfriamiento) {
        return { elegible: false, motivo: 'enfriamiento_misma_pregunta' };
      }
    }

    // Límite mensual en canales de mensajería (Telegram/WhatsApp). El panel web no consume cupo.
    if (
      h.canal !== 'panel' &&
      h.tipo !== 'voz_nino' &&
      h.creadoEn.getUTCFullYear() === anioActual &&
      h.creadoEn.getUTCMonth() === mesActual
    ) {
      preguntasMesMensajeria += 1;
    }
  }

  if (e.canal !== 'panel' && e.tipo !== 'voz_nino' && preguntasMesMensajeria >= e.maxPreguntasMes) {
    return { elegible: false, motivo: 'tope_mensual_mensajeria' };
  }

  return { elegible: true };
}
