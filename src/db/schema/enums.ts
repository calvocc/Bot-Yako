import { pgEnum } from 'drizzle-orm/pg-core';

export const rolEquipoEnum = pgEnum('rol_equipo', ['admin', 'editor', 'viewer']);

export const modoCargaPartidoEnum = pgEnum('modo_carga_partido', ['en_vivo', 'post_partido']);

export const estadoPartidoEnum = pgEnum('estado_partido', ['pendiente', 'en_progreso', 'cerrado']);

export const estadoTiempoEnum = pgEnum('estado_tiempo', ['no_iniciado', 'en_curso', 'finalizado']);

export const tipoEventoEnum = pgEnum('tipo_evento', [
  'gol',
  'autogol',
  'asistencia',
  'tarjeta_amarilla',
  'tarjeta_roja',
  'cambio',
  'recuperacion',
  'rechazo',
  'regate',
  'tiro_al_arco',
  'falta_recibida',
  'atajada',
  'penal_atajado',
  'gol_penal',
  'gol_tiro_libre',
  'tiro_afuera',
  'pase',
  'falta_cometida',
  'bloqueo',
  'salida_centro',
]);

/**
 * Posicion del jugador en cancha. Informativa (fecha de nacimiento, peso,
 * estatura) salvo esta: pesa el valor del gol en `puntaje.ts` (un gol de
 * arquero o defensa vale mas que uno de delantero).
 */
export const posicionJugadorEnum = pgEnum('posicion_jugador', [
  'arquero',
  'defensa',
  'mediocampista',
  'delantero',
]);

export const equipoOrigenEventoEnum = pgEnum('equipo_origen_evento', ['propio', 'rival']);

/**
 * Canales de mensajeria soportados. Telegram es el unico activo en el MVP;
 * whatsapp queda declarado para que la identidad de usuario no dependa de
 * Telegram y sumar el canal no requiera una migracion de datos.
 */
export const canalMensajeriaEnum = pgEnum('canal_mensajeria', ['telegram', 'whatsapp']);

/**
 * De donde salio un evento. Permite recargar el resumen post partido de forma
 * idempotente: se borran (soft delete) los eventos con origen 'post_partido'
 * antes de reinsertar, sin tocar lo cargado en vivo.
 */
export const origenEventoEnum = pgEnum('origen_evento', ['en_vivo', 'post_partido']);

/**
 * Estado de un niño en la academia (`personas`): lo que define si se cobra.
 * `archivado` reemplaza al borrado: la ficha y su historial se conservan.
 */
export const estadoPersonaEnum = pgEnum('estado_persona', ['activo', 'inactivo', 'archivado']);

/** Qué hizo el admin con el estado de un niño (auditoría de `personas_cambios_estado`). */
export const accionEstadoPersonaEnum = pgEnum('accion_estado_persona', [
  'activar',
  'programar_inactivacion',
  'cancelar_inactivacion',
  'inactivar',
  'archivar',
]);

/** Estado de la cuenta de una academia con Yako (sección 6 del producto). */
export const estadoCuentaAcademiaEnum = pgEnum('estado_cuenta_academia', [
  'gracia',
  'al_dia',
  'vencida',
  'solo_lectura',
  'exenta',
  'invitada',
]);

export const estadoFacturaEnum = pgEnum('estado_factura', ['pendiente', 'pagada', 'anulada']);

export const medioPagoEnum = pgEnum('medio_pago', ['manual', 'wompi']);

/** Conceptos de cobro a las familias: la mensualidad y los cobros puntuales. */
export const conceptoCobroEnum = pgEnum('concepto_cobro', [
  'mensualidad',
  'matricula',
  'uniforme',
  'torneo',
  'viaje',
  'otro',
]);

export const estadoCuentaCobroEnum = pgEnum('estado_cuenta_cobro', [
  'pendiente',
  'pagada',
  'anulada',
]);

/** Cómo terminó de pagarse una cuenta: queda en la cuenta y en la cartera. */
export const modalidadPagoEnum = pgEnum('modalidad_pago', ['pronto_pago', 'en_fecha', 'tardio']);

export const medioPagoFamiliaEnum = pgEnum('medio_pago_familia', [
  'efectivo',
  'transferencia',
  'otro',
  'wompi',
]);

/**
 * Por qué se anuló una cuenta: no cobrarla (la tarea diaria no la vuelve a
 * generar) o corregirla (se generó otra con la configuración del momento).
 * Vacío en las anuladas antes de existir el motivo: cuentan como no cobrar.
 */
export const motivoAnulacionCobroEnum = pgEnum('motivo_anulacion_cobro', ['no_cobrar', 'reemitir']);

/** Recordatorios a los papás: uno de cada tipo por cuenta, como mucho. */
export const tipoRecordatorioCobroEnum = pgEnum('tipo_recordatorio_cobro', [
  'pronto_pago',
  'vence',
  'atraso_3',
  'atraso_10',
  'atraso_30',
]);

/** Ajuste de la mensualidad de un niño: beca total, porcentaje o valor fijo. */
export const tipoDescuentoNinoEnum = pgEnum('tipo_descuento_nino', [
  'beca',
  'porcentaje',
  'valor_fijo',
]);

/** Con qué cara entra alguien al panel: staff de la academia o familia. */
export const caraSesionEnum = pgEnum('cara_sesion', ['academia', 'familia']);

/** A qué destinatarios apunta un comunicado enviado desde el panel. */
/** Lo que una academia les puede avisar a las familias; cada uno tiene su plantilla. */
export const tipoComunicadoEnum = pgEnum('tipo_comunicado', [
  'cambio',
  'cancelado',
  'citacion',
  'aplazado',
  'reunion',
  'receso',
  'documento',
  'torneo',
  'entrega',
]);

export const alcanceComunicadoEnum = pgEnum('alcance_comunicado', [
  'academia',
  'sede',
  'categoria',
  'equipo',
]);

/** Ciclo de vida de un intento de ingreso sin contraseña (Telegram o WhatsApp). */
export const estadoIntentoIngresoEnum = pgEnum('estado_intento_ingreso', [
  'pendiente',
  'aprobado',
  'rechazado',
  'consumido',
]);

/** Propósito de un reto criptográfico temporal de WebAuthn (passkey). */
export const propositoRetoPasskeyEnum = pgEnum('proposito_reto_passkey', ['registro', 'ingreso']);

/** Color del semáforo de retención por familia (Fase 3). */
export const colorSemaforoEnum = pgEnum('color_semaforo', ['verde', 'amarillo', 'rojo']);

/** Tendencia del riesgo de retiro comparada contra hace 7 días (Fase 3). */
export const tendenciaSemaforoEnum = pgEnum('tendencia_semaforo', [
  'empeorando',
  'estable',
  'mejorando',
]);

/** Autorizaciones explícitas del acudiente (Ley 1581). */
export const tipoAutorizacionAcudienteEnum = pgEnum('tipo_autorizacion_acudiente', [
  'datos_y_encuestas',
  'foto_menor',
  'nombre_en_equipo',
  'acceso_jugador',
  'muro_equipo',
  'foto_comunidad',
]);

/** Canal por el cual interactúa una familia con Yako (mensajería o panel web). */
export const canalInteraccionFamiliaEnum = pgEnum('canal_interaccion_familia', [
  'telegram',
  'whatsapp',
  'panel',
]);

/** Momento/tipo de pregunta corta enviada a una familia (Fase 3). */
export const tipoPreguntaFamiliaEnum = pgEnum('tipo_pregunta_familia', [
  'primer_mes',
  'post_partido_pocos_minutos',
  'nps_trimestral',
  'seguimiento_mejora',
  'voz_nino',
]);

/** Ciclo de vida de una pregunta o encuesta de salida. */
export const estadoPreguntaFamiliaEnum = pgEnum('estado_pregunta_familia', [
  'pendiente',
  'enviada',
  'respondida',
  'expirada',
]);

/** Interacciones ligeras de una familia con reportes/ficha (señal de vínculo). */
export const tipoActividadFamiliaEnum = pgEnum('tipo_actividad_familia', [
  'ficha_panel',
  'pdf_nino',
  'pdf_partido',
  'carta_mvp',
  'pagos_panel',
]);

/** Estado de una ficha de entrenador o personal del staff en la academia. */
export const estadoPersonalAcademiaEnum = pgEnum('estado_personal_academia', [
  'pendiente',
  'activo',
  'suspendido',
]);

/** Tipo de solicitud de derechos Habeas Data (Ley 1581 de 2012). */
export const tipoSolicitudPrivacidadEnum = pgEnum('tipo_solicitud_privacidad', [
  'supresion',
  'rectificacion',
  'revocatoria',
]);

/** Estado del trámite de una solicitud de privacidad (plazo legal 15 días hábiles). */
export const estadoSolicitudPrivacidadEnum = pgEnum('estado_solicitud_privacidad', [
  'pendiente',
  'en_revision',
  'atendida',
  'rechazada',
]);

/** Modalidad de remuneración de un entrenador o miembro del staff. */
export const modalidadPagoPersonalEnum = pgEnum('modalidad_pago_personal', [
  'fijo',
  'por_actividad',
  'mixto',
]);

/** Periodicidad de liquidación de honorarios/nómina del staff. */
export const periodicidadPagoPersonalEnum = pgEnum('periodicidad_pago_personal', [
  'mensual',
  'quincenal',
]);

/** Ciclo de vida de una liquidación de pago a un entrenador/staff. */
export const estadoLiquidacionPersonalEnum = pgEnum('estado_liquidacion_personal', [
  'borrador',
  'aprobada',
  'parcial',
  'pagada',
  'anulada',
]);

/** Medios de desembolso de la academia hacia entrenadores y staff. */
export const medioPagoPersonalEnum = pgEnum('medio_pago_personal', [
  'efectivo',
  'transferencia',
  'nequi',
  'daviplata',
  'otro',
]);

/** Tipo de ajuste puntual en una liquidación de personal (bono o descuento). */
export const tipoAjusteLiquidacionEnum = pgEnum('tipo_ajuste_liquidacion', ['bono', 'descuento']);

/** Lo que Yako publica solo en el muro del equipo (Comunidad). */
export const tipoPublicacionEnum = pgEnum('tipo_publicacion', [
  'partido',
  'jugador_partido',
  'jugador_logros',
]);

/** Reacciones del muro, sin conteo: 👏 ⚽ 💪 ❤️. */
export const tipoReaccionEnum = pgEnum('tipo_reaccion', ['aplauso', 'balon', 'fuerza', 'corazon']);

/** Plan de un familiar invitado. Hoy todos son `basico`: no se cobra ni se muestra. */
export const planInvitadoEnum = pgEnum('plan_invitado', ['basico', 'premium']);

/** Estado de visibilidad y moderación de una foto en Comunidad (Entrega 2). */
export const estadoFotoEnum = pgEnum('estado_foto', ['visible', 'en_revision', 'retirada']);

/** Estado de resolución de una denuncia sobre una foto de Comunidad. */
export const estadoDenunciaFotoEnum = pgEnum('estado_denuncia', [
  'pendiente',
  'restaurada',
  'retirada',
]);

/** Motivos estructurados para denunciar una foto en Comunidad. */
export const motivoDenunciaFotoEnum = pgEnum('motivo_denuncia_foto', [
  'inadecuada',
  'mi_hijo_no_deberia_aparecer',
  'ofensiva',
  'caso_grave',
  'otro',
]);

/** Avisos de Comunidad: el partido que terminó, y las fotos y reacciones del día. */
export const tipoAvisoEnum = pgEnum('tipo_aviso', ['partido', 'fotos', 'reacciones', 'registrar']);

/** Avisos del personal de una academia (campana del panel y Telegram). */
export const tipoAvisoStaffEnum = pgEnum('tipo_aviso_staff', [
  'denuncia',
  'partido_abierto',
  'familias_rojo',
  'solicitud_datos',
  'invitacion',
  'partido',
  'dia',
  'torneo_calendario',
  'torneo_cambio',
  'torneo_resultado',
  'acudiente',
  'personal',
  'cartera',
  'factura',
  'solo_lectura',
  'pago',
  'whatsapp_mensajes',
  'anuncios_paquete',
  'colaborador_no_puede',
]);

/** Lo que Yako avisa por WhatsApp; cada uno tiene su plantilla. */
export const tipoEnvioWhatsappEnum = pgEnum('tipo_envio_whatsapp', [
  'partido',
  'cobro_nuevo',
  'cobro_recordatorio',
  'pago',
  'comunicado',
  'anuncio',
]);

/** `sin_enviar`: ya no hacía falta, o le llegó por Telegram. */
export const estadoEnvioWhatsappEnum = pgEnum('estado_envio_whatsapp', [
  'pendiente',
  'enviado',
  'entregado',
  'leido',
  'fallido',
  'sin_enviar',
]);

export const estadoPaqueteAnunciosEnum = pgEnum('estado_paquete_anuncios', [
  'pendiente',
  'activo',
  'cancelado',
]);

export const formaEnvioWhatsappEnum = pgEnum('forma_envio_whatsapp', [
  'normal',
  'plantilla',
  'telegram',
]);
