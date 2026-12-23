/**
 * Modelo de mensajeria neutral.
 *
 * Es el unico vocabulario que conocen el motor de flujos y los servicios de
 * dominio. Nada de aca menciona a Telegram ni a WhatsApp: traducir entre este
 * modelo y el protocolo de cada plataforma es responsabilidad exclusiva de los
 * adaptadores en `channels/<canal>/`.
 */

export const CANALES = ['telegram', 'whatsapp'] as const;
export type Canal = (typeof CANALES)[number];

/** Error controlado cuando un adjunto enviado por el usuario supera el tope de tamaño. */
export class ArchivoDemasiadoGrandeError extends Error {
  constructor(mensaje = 'La foto supera el límite permitido de 5 MB') {
    super(mensaje);
  }
}

/** Referencia a una imagen enviada por el usuario en un mensaje entrante. */
export interface ImagenEntrante {
  /** Identificador opaco del archivo en el canal (en Telegram, `file_id`). */
  archivoId: string;
  /** Tamaño reportado por el canal en bytes, si está disponible. */
  tamanoBytes?: number;
  /** Tipo MIME reportado por el canal, si está disponible. */
  mimeType?: string;
}

/** Un mensaje que llego de cualquier canal, ya normalizado. */
export interface MensajeEntrante {
  canal: Canal;
  /**
   * Telegram: el user id como texto. WhatsApp: el `user_id` de Meta, porque el
   * celular puede no venir (nombres de usuario).
   */
  canalUserId: string;
  /** A donde se responde. */
  chatId: string;
  /** Nombre para mostrar que reporta el canal. */
  nombre: string;
  /** Texto libre o comando. Ausente si el usuario solo pulso un boton. */
  texto?: string;
  /** Id del boton pulsado. Ausente si el usuario escribio. */
  seleccionId?: string;
  /** Imagen adjunta enviada por el usuario (foto o archivo de imagen). */
  imagenAdjunta?: ImagenEntrante;
  /** Mensaje que traia el boton, para poder editarlo en vez de mandar otro. */
  mensajeOrigenId?: string;
  /**
   * Token para acusar recibo de la interaccion. En Telegram es el id del
   * callback query; en canales sin ese concepto no viene.
   */
  acuseId?: string;
  recibidoEn: Date;
}

/**
 * Un boton.
 *
 * `id` viaja de ida y vuelta por el canal, asi que tiene un limite duro: el
 * callback_data de Telegram admite 64 bytes. `texto` se limita a 20 caracteres
 * porque es lo que aceptan los botones de WhatsApp; respetarlo desde el
 * principio evita descubrir en la Fase 5 que hay que reescribir cada rotulo.
 */
export interface Boton {
  id: string;
  texto: string;
  /** Abre este enlace en vez de responderle al bot. Tiene que ser `https`. */
  url?: string;
}

export const LIMITE_BYTES_ID_BOTON = 64;
export const LIMITE_CARACTERES_TEXTO_BOTON = 20;

export interface RespuestaBot {
  texto: string;
  /**
   * Los flujos declaran los botones sin pensar en el canal. Cada adaptador
   * decide como mostrarlos: Telegram arma un inline keyboard; WhatsApp usa
   * botones hasta 3 y convierte a lista desplegable cuando hay mas.
   */
  botones?: Boton[];
  /**
   * Si viene, se actualiza ese mensaje en vez de enviar uno nuevo. Es lo que
   * mantiene vivo el panel del partido sin llenar el chat. Un canal que no
   * sepa editar (WhatsApp) simplemente envia uno nuevo.
   */
  editarMensajeId?: string;
  /**
   * Con `editarMensajeId`: si ya no se puede editar, no manda otro. Para una
   * corrección que no debe volver a sonar. `enviar` falla si no pudo.
   */
  soloEditar?: boolean;
  /**
   * Mensajes que acompanan a este y siempre se envian como mensajes nuevos.
   *
   * Existe por la bitacora del partido: cargar un gol actualiza el panel en el
   * sitio *y* deja su linea en el chat, para que la conversacion sirva como
   * cronica reenviable. Sin esto habria que elegir entre las dos cosas.
   */
  adicionales?: MensajeAdicional[];
  /**
   * Señal neutral de "lo que este usuario puede hacer cambió" (se unió a un
   * equipo, creó una academia) -- ningún flujo de dominio sabe nada de
   * Telegram, así que no llama a `setMyCommands` directo. La procesa
   * `ProcesadorMensajes`, que recalcula el menú del usuario y se lo pasa al
   * adaptador via `ChannelAdapter.actualizarMenu`. Un canal sin ese concepto
   * (o sin nada que refrescar) simplemente la ignora.
   */
  actualizarMenu?: boolean;
  /**
   * Pide una grilla de N columnas en vez de la que el canal elija por largo
   * de rótulo. La usa el panel de carga en vivo: con 18 eventos, dos por
   * fila es la mitad de desplazamiento, aunque algún rótulo ("Falta
   * recibida") pase del corte que en general manda a una sola columna. Un
   * canal sin grilla (WhatsApp) la ignora.
   */
  columnas?: 1 | 2;
  /**
   * Un archivo para mandar (el PDF de una estadística). `texto` va como
   * leyenda y los botones debajo del archivo. Un canal que no sepa mandar
   * archivos manda solo el texto.
   */
  documento?: DocumentoAdjunto;
  /**
   * Una imagen para mandar como foto (por ejemplo, la Carta MVP al cerrar un
   * partido). `texto` va como pie de foto. Un canal que no sepa mandar fotos
   * manda solo el texto.
   */
  foto?: ImagenAdjunta;
  /**
   * Pide el celular con el botón oficial del canal, que garantiza que es el de
   * quien escribe. Solo WhatsApp; reemplaza a `botones`.
   */
  pedirCelular?: boolean;
}

export interface DocumentoAdjunto {
  /** Con extensión: "Yako - Rendimiento Sub-11 - Temporada 2026.pdf". */
  nombre: string;
  contenido: Buffer;
}

export interface ImagenAdjunta {
  /** Con extensión: "Yako - MVP - Liam Barrios.png". */
  nombre: string;
  contenido: Buffer;
}

/** Lo mínimo que un adaptador necesita para publicar un comando en su menú nativo. */
export interface ComandoDeMenu {
  nombre: string;
  descripcion: string;
}

/**
 * Un mensaje suelto que acompana a una respuesta. No admite `adicionales` a su
 * vez: un solo nivel alcanza y evita cadenas imposibles de seguir.
 */
export type MensajeAdicional = Omit<RespuestaBot, 'adicionales'>;

export interface DestinoMensaje {
  canal: Canal;
  chatId: string;
}

export interface MensajeEnviado {
  mensajeId: string;
}

/** Identifica a una persona dentro de un canal. */
export interface ReferenciaCanal {
  canal: Canal;
  canalUserId: string;
}

export function claveReferencia(ref: ReferenciaCanal): string {
  return `${ref.canal}:${ref.canalUserId}`;
}

export function esCanalConocido(valor: string): valor is Canal {
  return (CANALES as readonly string[]).includes(valor);
}
