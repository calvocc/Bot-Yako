import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ID_SIN_ANUNCIOS, plantillaDeAnuncio } from './anuncio-plantilla';
import { crearPlantillasAnuncio, plantillasDeAnuncio } from './crear-plantillas-anuncio';

interface Boton {
  type: string;
}
interface Parte {
  type: string;
  text?: string;
  buttons?: Boton[];
  cards?: { components: Parte[] }[];
}

describe('plantillas de anuncios en Meta', () => {
  const TOKEN = 'clave-secreta';
  let meta: Server;
  let pedidos: { metodo: string; url: string; clave?: string; cuerpo: Buffer }[] = [];
  let existentes: object[] = [];
  let permisos: object[] = [];
  let rechazar = '';
  let dicho: string[] = [];

  beforeAll(async () => {
    meta = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on('data', (t: Buffer) => partes.push(t));
      req.on('end', () => {
        const cuerpo = Buffer.concat(partes);
        const url = req.url ?? '';
        const metodo = req.method ?? '';
        pedidos.push({ metodo, url, clave: req.headers.authorization, cuerpo });
        const responder = (datos: object, estado = 200) => {
          res.statusCode = estado;
          res.end(JSON.stringify(datos));
        };
        if (url.startsWith('/v1/debug_token')) {
          return responder({ data: { app_id: '9', granular_scopes: permisos } });
        }
        if (url.startsWith('/v1/100/phone')) return responder({ data: [{ id: 'otro' }] });
        if (url.startsWith('/v1/200/phone')) return responder({ data: [{ id: '55' }] });
        if (url.startsWith('/v1/9/uploads')) return responder({ id: 'upload:abc?sig=x' });
        if (url === '/v1/upload:abc?sig=x') {
          return responder(req.headers.file_offset === '0' ? { h: '4::muestra' } : {});
        }
        if (url.startsWith('/v1/200/message_templates') && metodo === 'GET') {
          return responder({ data: existentes });
        }
        if (url === '/v1/200/message_templates') {
          if (rechazar && cuerpo.includes(rechazar)) {
            return responder({ error: { code: 100, message: `Mal ${TOKEN}` } }, 400);
          }
          return responder({ id: '1', status: 'PENDING', category: 'MARKETING' });
        }
        return responder({ error: { code: 1, message: 'No existe' } }, 404);
      });
    });
    await new Promise<void>((listo) => meta.listen(0, '127.0.0.1', listo));
  });
  afterAll(() => new Promise((listo) => meta.close(listo)));
  beforeEach(() => {
    pedidos = [];
    existentes = [];
    permisos = [{ scope: 'whatsapp_business_management', target_ids: ['100', '200'] }];
    rechazar = '';
    dicho = [];
  });

  const correr = (confirmar: boolean) =>
    crearPlantillasAnuncio({
      api: `http://127.0.0.1:${(meta.address() as AddressInfo).port}/v1`,
      token: TOKEN,
      numeroId: '55',
      imagen: Buffer.from('foto'),
      confirmar,
      decir: (linea) => dicho.push(linea),
    });
  const creadas = () =>
    pedidos
      .filter((p) => p.metodo === 'POST' && p.url.endsWith('/message_templates'))
      .map((p) => JSON.parse(p.cuerpo.toString()) as { name: string });

  it('tienen la misma forma que lo que se envía', () => {
    for (const [i, plantilla] of plantillasDeAnuncio('4::x').entries()) {
      const envio = plantillaDeAnuncio({
        academia: 'Semillas',
        titulo: 'Campamento',
        texto: 'Cupos',
        imagenes: Array.from({ length: i + 1 }, () => ({ mediaId: 'm', texto: 'x' })),
      });
      expect(plantilla.name).toBe(envio.nombre);
      const partes = plantilla.components as Parte[];
      const datos = (texto = '') => texto.match(/\{\{\d\}\}/g)?.length;
      expect(datos(partes.find((p) => p.type === 'BODY')?.text)).toBe(envio.parametros.length);
      const tarjetas = partes.find((p) => p.type === 'CAROUSEL')?.cards;
      expect(tarjetas?.length).toBe(envio.tarjetas?.length);
      const conBotones = tarjetas ? tarjetas.map((t) => t.components) : [partes];
      for (const c of conBotones) {
        const botones = c.find((p) => p.type === 'BUTTONS')?.buttons;
        const baja = (envio.tarjetas?.[0] ?? envio).boton as { id: string; indice: number };
        expect(baja.id).toBe(ID_SIN_ANUNCIOS);
        expect(botones?.[baja.indice].type).toBe('QUICK_REPLY');
      }
    }
  });

  it('sin confirmar solo mira', async () => {
    expect(await correr(false)).toBe(0);
    expect(pedidos.every((p) => p.metodo === 'GET')).toBe(true);
    expect(dicho.filter((l) => l.endsWith('se crearía'))).toHaveLength(5);
  });

  it('crea las que faltan en la cuenta del número, y sigue si una falla', async () => {
    existentes = [
      { name: 'anuncio_imagen', language: 'es', status: 'APPROVED', category: 'MARKETING' },
    ];
    rechazar = 'anuncio_carrusel_3';
    expect(await correr(true)).toBe(1);
    expect(creadas().map((p) => p.name)).toEqual([2, 3, 4, 5].map((n) => `anuncio_carrusel_${n}`));
    expect(JSON.stringify(creadas()[0])).toContain('4::muestra');
    expect(pedidos.find((p) => p.url.includes('upload:'))?.cuerpo.toString()).toBe('foto');
    expect(pedidos.every((p) => p.clave === `OAuth ${TOKEN}`)).toBe(true);
    expect(dicho.join('\n')).not.toContain(TOKEN);
  });

  it('si no falta ninguna no sube nada', async () => {
    existentes = plantillasDeAnuncio('').map(({ name, language }) => ({ name, language }));
    expect(await correr(true)).toBe(0);
    expect(pedidos.some((p) => p.metodo === 'POST')).toBe(false);
  });

  it('se detiene si la clave no tiene permiso o no es la cuenta del número', async () => {
    permisos = [{ scope: 'whatsapp_business_management', target_ids: ['100'] }];
    await expect(correr(true)).rejects.toThrow('No se encontró la cuenta');
    permisos = [];
    await expect(correr(true)).rejects.toThrow('no tiene el permiso');
    expect(creadas()).toHaveLength(0);
  });
});
