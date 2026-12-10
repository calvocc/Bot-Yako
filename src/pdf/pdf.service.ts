import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Boton, RespuestaBot } from '../channels/channel.types';
import { botonComando } from '../conversacion/comandos';
import { RedisService } from '../core/redis/redis.service';
import { nombreDeArchivo, type DocumentoPdf } from './documento';
import { renderizarPdf } from './render';

/** Cuánto vive el botón "📄 PDF" de un mensaje: alcanza para el mismo día. */
const TTL_DOCUMENTO_SEGUNDOS = 24 * 60 * 60;

export const COMANDO_PDF = 'pdf';

interface Guardado {
  documento: DocumentoPdf;
  /** Los botones del mensaje de origen, para que sigan debajo del archivo. */
  botones: Boton[];
}

/**
 * El botón "📄 PDF" de las estadísticas.
 *
 * Al armar una pantalla se guarda en Redis su `DocumentoPdf` (JSON chico)
 * bajo un id corto, y el botón lleva ese id (`cmd:pdf:<id>`, 18 bytes). El
 * PDF recién se dibuja cuando alguien lo toca: la mayoría de las pantallas
 * no se exporta nunca. Funciona igual para el flujo de `/stats` que para
 * respuestas sin estado (`/stats <nombre>`), porque no depende de la sesión.
 *
 * Sin Redis no hay dónde guardarlo: la pantalla sale sin el botón.
 */
@Injectable()
export class PdfService {
  private readonly logger = new Logger(PdfService.name);

  constructor(private readonly redis: RedisService) {}

  /**
   * La respuesta con el botón "📄 PDF" antes de "↩️ Menú" (o al final), o
   * tal cual si no se pudo guardar el documento.
   */
  async conBoton(respuesta: RespuestaBot, documento: DocumentoPdf): Promise<RespuestaBot> {
    const botones = respuesta.botones ?? [];
    const id = randomBytes(6).toString('base64url');
    const guardado: Guardado = { documento, botones };
    const resultado = await this.redis.ejecutar((redis) =>
      redis.set(clave(id), JSON.stringify(guardado), 'EX', TTL_DOCUMENTO_SEGUNDOS),
    );

    if (!resultado.ok) return respuesta;

    const boton = botonComando(COMANDO_PDF, '📄 PDF', id);
    const menu = botones.findIndex((b) => b.texto === '↩️ Menú');

    return {
      ...respuesta,
      botones:
        menu >= 0
          ? [...botones.slice(0, menu), boton, ...botones.slice(menu)]
          : [...botones, boton],
    };
  }

  /** `cmd:pdf:<id>`: dibuja el documento guardado y lo manda como archivo. */
  async responder(id: string | undefined): Promise<RespuestaBot> {
    const leido = id ? await this.redis.ejecutar((redis) => redis.get(clave(id))) : null;
    const guardado = leido?.ok && leido.valor ? (JSON.parse(leido.valor) as Guardado) : null;

    if (!guardado) {
      return {
        texto: 'Ese PDF ya no está disponible. Vuelve a abrir la estadística y tócalo de nuevo.',
      };
    }

    try {
      return {
        texto: `📄 ${guardado.documento.titulo}${
          guardado.documento.subtitulo ? ` · ${guardado.documento.subtitulo}` : ''
        }`,
        documento: {
          nombre: nombreDeArchivo(guardado.documento),
          contenido: await renderizarPdf(guardado.documento),
        },
        botones: guardado.botones,
      };
    } catch (error) {
      this.logger.error(
        `No se pudo generar el PDF ${id}`,
        error instanceof Error ? error.stack : String(error),
      );

      return { texto: 'No pude generar el PDF. Inténtalo de nuevo en un momento.' };
    }
  }
}

function clave(id: string): string {
  return `pdf:${id}`;
}
