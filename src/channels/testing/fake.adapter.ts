import type { ChannelAdapter } from '../channel-adapter.interface';
import {
  ArchivoDemasiadoGrandeError,
  type Boton,
  type Canal,
  type ComandoDeMenu,
  type DestinoMensaje,
  type MensajeEntrante,
  type MensajeEnviado,
  type RespuestaBot,
} from '../channel.types';

export interface EnvioCapturado {
  destino: DestinoMensaje;
  respuesta: RespuestaBot;
  mensajeId: string;
  fueEdicion: boolean;
}

export interface MenuActualizado {
  destino: DestinoMensaje;
  comandos: readonly ComandoDeMenu[];
}

/**
 * Adaptador de pruebas: en lugar de hablar con una plataforma, guarda lo que se
 * habría enviado.
 *
 * Es lo que permite ejercitar una conversación entera —incluidos los casos de
 * concurrencia— sin bot real, sin red y de forma determinista.
 */
export class FakeChannelAdapter implements ChannelAdapter {
  readonly enviados: EnvioCapturado[] = [];
  readonly acuses: string[] = [];
  readonly menusActualizados: MenuActualizado[] = [];
  private readonly archivos = new Map<string, Buffer>();

  private contador = 0;

  constructor(readonly canal: Canal = 'telegram') {}

  registrarArchivo(archivoId: string, contenido: Buffer): void {
    this.archivos.set(archivoId, Buffer.from(contenido));
  }

  descargarArchivo(archivoId: string, maxBytes: number): Promise<Buffer> {
    const contenido = this.archivos.get(archivoId);
    if (!contenido) {
      return Promise.reject(new Error(`Archivo de prueba no encontrado: ${archivoId}`));
    }
    if (contenido.length > maxBytes) {
      return Promise.reject(new ArchivoDemasiadoGrandeError());
    }
    return Promise.resolve(Buffer.from(contenido));
  }

  enviar(destino: DestinoMensaje, respuesta: RespuestaBot): Promise<MensajeEnviado> {
    const mensajeId = respuesta.editarMensajeId ?? String(++this.contador);

    this.enviados.push({
      destino,
      respuesta,
      mensajeId,
      fueEdicion: Boolean(respuesta.editarMensajeId),
    });

    return Promise.resolve({ mensajeId });
  }

  acusarRecibo(acuseId: string): Promise<void> {
    this.acuses.push(acuseId);
    return Promise.resolve();
  }

  actualizarMenu(destino: DestinoMensaje, comandos: readonly ComandoDeMenu[]): Promise<void> {
    this.menusActualizados.push({ destino, comandos });
    return Promise.resolve();
  }

  // --- Ayudas para escribir aserciones legibles ---

  get ultimo(): EnvioCapturado {
    const ultimo = this.enviados.at(-1);

    if (!ultimo) {
      throw new Error('No se envió ningún mensaje');
    }

    return ultimo;
  }

  get ultimoTexto(): string {
    return this.ultimo.respuesta.texto;
  }

  get ultimosBotones(): Boton[] {
    return this.ultimo.respuesta.botones ?? [];
  }

  limpiar(): void {
    this.enviados.length = 0;
    this.acuses.length = 0;
    this.menusActualizados.length = 0;
  }
}

let secuenciaMensajes = 0;

/** Construye un mensaje entrante de prueba. */
export function mensajeDePrueba(parcial: Partial<MensajeEntrante> = {}): MensajeEntrante {
  return {
    canal: 'telegram',
    canalUserId: '1001',
    chatId: '1001',
    nombre: 'Carlos',
    recibidoEn: new Date(),
    ...parcial,
  };
}

/**
 * Un mensaje escrito.
 *
 * No lleva `mensajeOrigenId`, igual que en Telegram: ese campo es el id del
 * mensaje que traia el boton, y un texto no viene de ningun boton. Ponerlo aca
 * ocultaria los errores de quien lo use para editar un mensaje.
 */
export function textoDePrueba(texto: string, parcial: Partial<MensajeEntrante> = {}) {
  return mensajeDePrueba({ texto, ...parcial });
}

/** Un boton pulsado, con el mensaje que lo llevaba. */
export function seleccionDePrueba(seleccionId: string, parcial: Partial<MensajeEntrante> = {}) {
  return mensajeDePrueba({
    seleccionId,
    acuseId: `cb-${seleccionId}`,
    mensajeOrigenId: String(++secuenciaMensajes),
    ...parcial,
  });
}

/** Una imagen enviada por el usuario (foto o documento de imagen). */
export function fotoDePrueba(
  archivoId: string,
  parcial: Partial<MensajeEntrante> = {},
): MensajeEntrante {
  return mensajeDePrueba({
    imagenAdjunta: { archivoId },
    ...parcial,
  });
}
