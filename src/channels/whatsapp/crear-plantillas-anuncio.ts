import { IDIOMA_PLANTILLAS } from './plantillas';
import { MAX_IMAGENES_ANUNCIO, PLANTILLA_ANUNCIO } from './anuncio-plantilla';

/** Solo para la revisión de Meta: a las familias les llega lo que escriba su academia. */
const EJEMPLO = [
  'Semillas',
  'Campamento de enero',
  'Del 10 al 14 de enero, de 8 a. m. a 12 m. Cupos limitados.',
];
const EJEMPLOS_TARJETA = [
  'entrenamientos de técnica cada mañana',
  'partidos amistosos por categorías',
  'refrigerio incluido todos los días',
  'camiseta del campamento para cada niño',
  'cierre con las familias el último día',
];
const PERMISO = 'whatsapp_business_management';
const ESPERA_MS = 30_000;

export interface PlantillaMeta {
  name: string;
  language: string;
  category: 'MARKETING';
  components: object[];
}

/** Las cinco como las pide Meta: los botones van en el orden que espera el envío. */
export function plantillasDeAnuncio(imagen: string): PlantillaMeta[] {
  const encabezado = { type: 'HEADER', format: 'IMAGE', example: { header_handle: [imagen] } };
  const cuerpo = {
    type: 'BODY',
    text: PLANTILLA_ANUNCIO.cuerpo,
    example: { body_text: [EJEMPLO] },
  };
  const botones = {
    type: 'BUTTONS',
    buttons: PLANTILLA_ANUNCIO.botones.map((b) =>
      'url' in b
        ? { type: 'URL', text: b.texto, url: b.url }
        : { type: 'QUICK_REPLY', text: b.texto },
    ),
  };
  const plantilla = (name: string, components: object[]): PlantillaMeta => ({
    name,
    language: IDIOMA_PLANTILLAS,
    category: 'MARKETING',
    components,
  });

  return [
    plantilla('anuncio_imagen', [encabezado, cuerpo, botones]),
    ...Array.from({ length: MAX_IMAGENES_ANUNCIO - 1 }, (_, i) => i + 2).map((cuantas) =>
      plantilla(`anuncio_carrusel_${cuantas}`, [
        cuerpo,
        {
          type: 'CAROUSEL',
          cards: EJEMPLOS_TARJETA.slice(0, cuantas).map((ejemplo) => ({
            components: [
              encabezado,
              {
                type: 'BODY',
                text: PLANTILLA_ANUNCIO.tarjeta,
                example: { body_text: [[ejemplo]] },
              },
              botones,
            ],
          })),
        },
      ]),
    ),
  ];
}

export interface OpcionesCrear {
  /** `https://graph.facebook.com/v27.0`, sin barra al final. */
  api: string;
  token: string;
  numeroId: string;
  imagen: Buffer;
  /** Sin esto solo dice qué haría. */
  confirmar: boolean;
  decir: (linea: string) => void;
}

/**
 * Crea en Meta las plantillas de anuncios que falten. Se puede repetir: las que ya
 * existen no se tocan. Devuelve cuántas fallaron.
 */
export async function crearPlantillasAnuncio(o: OpcionesCrear): Promise<number> {
  const pedir = clienteMeta(o);
  const { app, cuenta } = await cuentaDelNumero(pedir, o);

  const { data: existentes = [] } = await pedir<{
    data?: { name: string; language: string; status: string; category: string }[];
  }>(`${cuenta}/message_templates?name=anuncio_&fields=name,language,status,category&limit=100`);
  const faltan: string[] = [];
  for (const { name, language } of plantillasDeAnuncio('')) {
    const ya = existentes.find((e) => e.name === name && e.language === language);
    if (ya) o.decir(`${name}: ya existe (${ya.status}, ${ya.category})`);
    else faltan.push(name);
  }
  if (faltan.length === 0) {
    o.decir('No falta ninguna.');
    return 0;
  }
  if (!o.confirmar) {
    for (const nombre of faltan) o.decir(`${nombre}: se crearía`);
    o.decir('No se creó nada. Para crearlas, repite el comando con --confirmar');
    return 0;
  }

  const imagen = await subirMuestra(pedir, app, o.imagen);
  let fallaron = 0;
  // Una por una: si Meta rechaza alguna, las demás igual se crean.
  for (const plantilla of plantillasDeAnuncio(imagen).filter((p) => faltan.includes(p.name))) {
    try {
      const r = await pedir<{ status?: string; category?: string }>(`${cuenta}/message_templates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(plantilla),
      });
      o.decir(`${plantilla.name}: creada (${r.status ?? '?'}, ${r.category ?? '?'})`);
      if (r.status === 'REJECTED') fallaron += 1;
    } catch (error) {
      fallaron += 1;
      o.decir(`${plantilla.name}: no se creó. ${mensaje(error)}`);
    }
  }

  return fallaron;
}

export const mensaje = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type Pedir = <T extends object>(recurso: string, init?: RequestInit) => Promise<T>;

function clienteMeta({ api, token }: Pick<OpcionesCrear, 'api' | 'token'>): Pedir {
  return async <T extends object>(recurso: string, init: RequestInit = {}): Promise<T> => {
    const respuesta = await fetch(`${api}/${recurso}`, {
      ...init,
      // `OAuth` lo exige la subida de archivos, y lo demás también lo acepta.
      headers: { Authorization: `OAuth ${token}`, ...init.headers },
      signal: AbortSignal.timeout(ESPERA_MS),
    });
    const datos = (await respuesta.json().catch(() => null)) as
      | (T & {
          error?: {
            code?: number;
            message?: string;
            error_user_title?: string;
            error_user_msg?: string;
          };
        })
      | null;
    if (!respuesta.ok || !datos) {
      const e = datos?.error;
      const detalle = [e?.error_user_title, e?.error_user_msg].filter(Boolean).join(': ');
      const texto = detalle || e?.message || 'sin detalle';
      // Por si Meta repite la clave en el error.
      throw new Error(
        `Meta respondió ${respuesta.status} (${e?.code ?? '?'}): ${texto.replaceAll(token, '***')}`,
      );
    }

    return datos;
  };
}

/** La cuenta que tiene el número de Yako: la clave puede servir para varias. */
async function cuentaDelNumero(
  pedir: Pedir,
  { token, numeroId }: OpcionesCrear,
): Promise<{ app: string; cuenta: string }> {
  const { data } = await pedir<{
    data?: { app_id?: string; granular_scopes?: { scope: string; target_ids?: string[] }[] };
  }>(`debug_token?input_token=${encodeURIComponent(token)}`);
  const permiso = data?.granular_scopes?.find((s) => s.scope === PERMISO);
  if (!data?.app_id || !permiso) {
    throw new Error(`WHATSAPP_ACCESS_TOKEN no tiene el permiso ${PERMISO}`);
  }
  for (const cuenta of permiso.target_ids ?? []) {
    const { data: numeros = [] } = await pedir<{ data?: { id: string }[] }>(
      `${cuenta}/phone_numbers?fields=id&limit=100`,
    );
    if (numeros.some((n) => n.id === numeroId)) return { app: data.app_id, cuenta };
  }
  throw new Error('No se encontró la cuenta de WhatsApp que tiene WHATSAPP_PHONE_NUMBER_ID');
}

/** Meta guarda la muestra aparte y devuelve con qué nombrarla. */
async function subirMuestra(pedir: Pedir, app: string, imagen: Buffer): Promise<string> {
  const datos = new URLSearchParams({
    file_name: 'anuncio-muestra.jpg',
    file_length: String(imagen.length),
    file_type: 'image/jpeg',
  });
  const { id } = await pedir<{ id?: string }>(`${app}/uploads?${datos}`, { method: 'POST' });
  if (!id) throw new Error('Meta no abrió la subida de la imagen');
  const { h } = await pedir<{ h?: string }>(id, {
    method: 'POST',
    headers: { file_offset: '0', 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(imagen),
  });
  if (!h) throw new Error('Meta no recibió la imagen');

  return h;
}
