import { LIMITE_BYTES_ID_BOTON, LIMITE_CARACTERES_TEXTO_BOTON } from '../channels/channel.types';
import { botonComando } from '../conversacion/comandos';
import {
  COMANDO_RESPONDER_ENCUESTA,
  COMANDO_RESPONDER_SALIDA,
  compactarUuid,
  expandirUuid,
} from './encuestas.service';
import {
  DISFRUTE_SALIDA,
  esOpcionValidaPregunta,
  esRespuestaNegativa,
  evaluarElegibilidadPregunta,
  MOTIVOS_SALIDA,
  nombreCortoDe,
  OPCIONES_PREGUNTA,
  textoPreguntaFamilia,
  VOLVERIAN_SALIDA,
  type PreguntaHistorialItem,
} from './reglas-preguntas';

const AHORA = new Date('2026-12-16T15:00:00Z');
const haceDias = (d: number): Date => new Date(AHORA.getTime() - d * 86_400_000);

describe('reglas puras de encuestas y satisfacción (Fase 3B)', () => {
  it('bloquea toda pregunta si no existe autorización Ley 1581', () => {
    const res = evaluarElegibilidadPregunta({
      autorizadoLey1581: false,
      retencionActiva: true,
      vozNinoActiva: true,
      maxPreguntasMes: 2,
      tipo: 'primer_mes',
      personaId: 'p1',
      canal: 'telegram',
      historialFamilia: [],
      ahora: AHORA,
    });
    expect(res).toEqual({ elegible: false, motivo: 'sin_autorizacion_1581' });
  });

  it('respeta el tope de 1 pregunta por semana por familia', () => {
    const historial: PreguntaHistorialItem[] = [
      {
        personaId: 'p2', // hermano en la misma familia
        tipo: 'voz_nino',
        canal: 'telegram',
        estado: 'respondida',
        creadoEn: haceDias(4),
      },
    ];

    const res = evaluarElegibilidadPregunta({
      autorizadoLey1581: true,
      retencionActiva: true,
      vozNinoActiva: true,
      maxPreguntasMes: 2,
      tipo: 'primer_mes',
      personaId: 'p1',
      canal: 'telegram',
      historialFamilia: historial,
      ahora: AHORA,
    });
    expect(res).toEqual({ elegible: false, motivo: 'enfriamiento_semanal_familia' });
  });

  it('respeta enfriamiento de 60 días para la misma pregunta corta', () => {
    const historial: PreguntaHistorialItem[] = [
      {
        personaId: 'p1',
        tipo: 'nps_trimestral',
        canal: 'panel',
        estado: 'respondida',
        creadoEn: haceDias(45),
      },
    ];

    const bloqueada = evaluarElegibilidadPregunta({
      autorizadoLey1581: true,
      retencionActiva: true,
      vozNinoActiva: true,
      maxPreguntasMes: 2,
      tipo: 'nps_trimestral',
      personaId: 'p1',
      canal: 'panel',
      historialFamilia: historial,
      ahora: AHORA,
    });
    expect(bloqueada).toEqual({ elegible: false, motivo: 'enfriamiento_misma_pregunta' });

    const libre = evaluarElegibilidadPregunta({
      autorizadoLey1581: true,
      retencionActiva: true,
      vozNinoActiva: true,
      maxPreguntasMes: 2,
      tipo: 'nps_trimestral',
      personaId: 'p1',
      canal: 'panel',
      historialFamilia: [{ ...historial[0], creadoEn: haceDias(65) }],
      ahora: AHORA,
    });
    expect(libre).toEqual({ elegible: true });
  });

  it('aplica tope mensual a mensajería pero permite tarjeta sin costo en el panel web', () => {
    const historial: PreguntaHistorialItem[] = [
      {
        personaId: 'p1',
        tipo: 'primer_mes',
        canal: 'telegram',
        estado: 'respondida',
        creadoEn: new Date('2026-12-01T15:00:00Z'),
      },
      {
        personaId: 'p1',
        tipo: 'post_partido_pocos_minutos',
        canal: 'telegram',
        estado: 'respondida',
        creadoEn: new Date('2026-12-08T15:00:00Z'),
      },
    ];

    const porTelegram = evaluarElegibilidadPregunta({
      autorizadoLey1581: true,
      retencionActiva: true,
      vozNinoActiva: true,
      maxPreguntasMes: 2,
      tipo: 'nps_trimestral',
      personaId: 'p1',
      canal: 'telegram',
      historialFamilia: historial,
      ahora: AHORA,
    });
    expect(porTelegram).toEqual({ elegible: false, motivo: 'tope_mensual_mensajeria' });

    const porPanel = evaluarElegibilidadPregunta({
      autorizadoLey1581: true,
      retencionActiva: true,
      vozNinoActiva: true,
      maxPreguntasMes: 2,
      tipo: 'nps_trimestral',
      personaId: 'p1',
      canal: 'panel',
      historialFamilia: historial,
      ahora: AHORA,
    });
    expect(porPanel).toEqual({ elegible: true });
  });

  it('aplica enfriamiento de 14 días a voz del niño en WhatsApp y 7 días en Telegram/panel', () => {
    const historial: PreguntaHistorialItem[] = [
      {
        personaId: 'p1',
        tipo: 'voz_nino',
        canal: 'whatsapp',
        estado: 'respondida',
        creadoEn: haceDias(10),
      },
    ];

    expect(
      evaluarElegibilidadPregunta({
        autorizadoLey1581: true,
        retencionActiva: true,
        vozNinoActiva: true,
        maxPreguntasMes: 2,
        tipo: 'voz_nino',
        personaId: 'p1',
        canal: 'whatsapp',
        historialFamilia: historial,
        ahora: AHORA,
      }),
    ).toEqual({ elegible: false, motivo: 'enfriamiento_misma_pregunta' });

    expect(
      evaluarElegibilidadPregunta({
        autorizadoLey1581: true,
        retencionActiva: true,
        vozNinoActiva: true,
        maxPreguntasMes: 2,
        tipo: 'voz_nino',
        personaId: 'p1',
        canal: 'telegram',
        historialFamilia: historial,
        ahora: AHORA,
      }),
    ).toEqual({ elegible: true });
  });

  it('identifica correctamente respuestas negativas que abren seguimiento y valida opciones', () => {
    expect(esRespuestaNegativa('primer_mes', 'mal')).toBe(true);
    expect(esRespuestaNegativa('primer_mes', 'regular')).toBe(true);
    expect(esRespuestaNegativa('primer_mes', 'bien')).toBe(false);
    expect(esRespuestaNegativa('post_partido_pocos_minutos', 'no')).toBe(true);
    expect(esRespuestaNegativa('nps_trimestral', '3')).toBe(true);
    expect(esRespuestaNegativa('nps_trimestral', '4')).toBe(false);
    expect(esOpcionValidaPregunta('voz_nino', 'feliz')).toBe(true);
    expect(esOpcionValidaPregunta('voz_nino', 'invalida')).toBe(false);
    expect(nombreCortoDe('  Mateo Gómez  ')).toBe('Mateo');
    expect(textoPreguntaFamilia('voz_nino', 'Mateo')).toContain('Mateo');
  });

  it('mantiene todas las etiquetas <= 20 chars y todos los callback_data <= 64 bytes (Telegram/WhatsApp)', () => {
    const uuid = '12345678-1234-4123-8123-1234567890ab';
    const compacto = compactarUuid(uuid);
    expect(compacto).toHaveLength(32);
    expect(expandirUuid(compacto)).toBe(uuid);
    expect(expandirUuid('invalido')).toBeNull();

    for (const opciones of Object.values(OPCIONES_PREGUNTA)) {
      for (const op of opciones) {
        expect([...op.etiqueta].length).toBeLessThanOrEqual(LIMITE_CARACTERES_TEXTO_BOTON);
        const btn = botonComando(
          COMANDO_RESPONDER_ENCUESTA,
          op.etiqueta,
          `${compacto}:${op.codigo}`,
        );
        expect(Buffer.byteLength(btn.id, 'utf8')).toBeLessThanOrEqual(LIMITE_BYTES_ID_BOTON);
      }
    }

    for (const [paso, lista] of [
      ['1', MOTIVOS_SALIDA],
      ['2', DISFRUTE_SALIDA],
      ['3', VOLVERIAN_SALIDA],
    ] as const) {
      for (const op of lista) {
        expect([...op.etiqueta].length).toBeLessThanOrEqual(LIMITE_CARACTERES_TEXTO_BOTON);
        const btn = botonComando(
          COMANDO_RESPONDER_SALIDA,
          op.etiqueta,
          `${compacto}:${paso}:${op.codigo}`,
        );
        expect(Buffer.byteLength(btn.id, 'utf8')).toBeLessThanOrEqual(LIMITE_BYTES_ID_BOTON);
      }
    }
  });
});
