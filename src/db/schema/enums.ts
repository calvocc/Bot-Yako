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
