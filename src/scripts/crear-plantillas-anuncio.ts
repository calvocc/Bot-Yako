/**
 * Crea en Meta las cinco plantillas de anuncios de WhatsApp que falten:
 *
 *   node dist/scripts/crear-plantillas-anuncio.js               (solo dice qué haría)
 *   node dist/scripts/crear-plantillas-anuncio.js --confirmar   (las crea)
 *
 * Se corre en el servidor, que ya tiene la clave de WhatsApp: no se imprime. Se
 * puede repetir, porque las que ya existen no se tocan. No manda ningún mensaje ni
 * enciende los anuncios.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { crearPlantillasAnuncio, mensaje } from '../channels/whatsapp/crear-plantillas-anuncio';
import { validarEnv } from '../config/env.schema';

async function main(): Promise<void> {
  const argumentos = process.argv.slice(2);
  if (argumentos.some((a) => a !== '--confirmar')) {
    throw new Error('Uso: node dist/scripts/crear-plantillas-anuncio.js [--confirmar]');
  }
  const env = validarEnv(process.env);
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
    throw new Error('Faltan WHATSAPP_ACCESS_TOKEN y WHATSAPP_PHONE_NUMBER_ID');
  }
  const fallaron = await crearPlantillasAnuncio({
    api: `${env.WHATSAPP_API_URL.replace(/\/+$/, '')}/${env.WHATSAPP_API_VERSION}`,
    token: env.WHATSAPP_ACCESS_TOKEN,
    numeroId: env.WHATSAPP_PHONE_NUMBER_ID,
    imagen: await readFile(resolve(process.cwd(), 'assets/whatsapp/anuncio-muestra.jpg')),
    confirmar: argumentos.includes('--confirmar'),
    decir: (linea) => console.log(linea),
  });
  if (fallaron > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(mensaje(error));
  process.exitCode = 1;
});
