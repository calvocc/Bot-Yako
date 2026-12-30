/**
 * Especificación OpenAPI 3.1 de la API del panel web (`/api/v1`), consumida
 * para generar el cliente tipado en Next.js (`openapi-typescript` u otro).
 */
import {
  MAX_IMAGENES_ANUNCIO,
  MAX_TEXTO_ANUNCIO,
  MAX_TEXTO_IMAGEN,
  MAX_TITULO_ANUNCIO,
} from '../channels/whatsapp/anuncio-plantilla';
import { tipoComunicadoEnum, tipoEventoEnum } from '../db/schema';
import { AJUSTES_STAFF } from '../comunidad/avisos-staff';
import { TOPE_MAXIMO, VALORES_YAKO } from '../insignias/valores';
import { SECCIONES_INVITADO } from './invitado-secciones';
import { POSICIONES } from '../jugadores/posicion';
import { MAX_LOTE } from './plantilla.dto';
import { PARENTESCOS_FAMILIAR } from './familiares-invitados.service';

export interface OperacionOpenApi {
  summary: string;
  tags: string[];
  security?: Array<Record<string, string[]>>;
  parameters?: Array<{
    name: string;
    in: 'path' | 'query' | 'header';
    required: boolean;
    schema: Record<string, unknown>;
  }>;
  requestBody?: {
    required: boolean;
    content: Record<string, { schema: Record<string, unknown> }>;
  };
  responses: Record<string, { description: string }>;
}

export interface DocumentoOpenApi {
  openapi: '3.1.0';
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: Array<{ url: string; description: string }>;
  components: {
    securitySchemes: Record<string, Record<string, unknown>>;
  };
  paths: Record<
    string,
    Partial<Record<'get' | 'post' | 'put' | 'patch' | 'delete', OperacionOpenApi>>
  >;
}

const ACUDIENTE = {
  type: 'object',
  required: ['nombre', 'celular'],
  properties: {
    nombre: { type: 'string', minLength: 1, maxLength: 80 },
    celular: { type: 'string', minLength: 7, maxLength: 25 },
    parentesco: { type: ['string', 'null'], maxLength: 40 },
  },
};

const SOLO_PRINCIPAL = {
  type: 'boolean',
  description:
    'Solo al acudiente principal de cada niño (o al otro, si ese no ha entrado). Los demás lo leen en Yako',
};

const PARAM_SOLO_PRINCIPAL = {
  name: 'soloPrincipal',
  in: 'query' as const,
  required: false,
  schema: { type: 'boolean' },
};

const SEGURIDAD_SESION: Array<Record<string, string[]>> = [{ bearerAuth: [] }, { cookieAuth: [] }];

const paramUuid = (name: string) => ({
  name,
  in: 'path' as const,
  required: true,
  schema: { type: 'string', format: 'uuid' },
});

const jsonBody = (schema: Record<string, unknown>) => ({
  required: true,
  content: { 'application/json': { schema } },
});

const paramTokenTraspaso = {
  name: 'token',
  in: 'path' as const,
  required: true,
  schema: { type: 'string' },
};
const idJson = { type: 'string', format: 'uuid' };
const listaIds = { type: 'array', items: idJson };

const JUGADOR_NUEVO = {
  type: 'object',
  required: ['nombre'],
  properties: {
    nombre: { type: 'string', minLength: 1, maxLength: 80 },
    dorsal: { type: ['integer', 'null'], minimum: 0, maximum: 99 },
    posicion: { type: ['string', 'null'], enum: [...POSICIONES, null] },
    fechaNacimiento: { type: ['string', 'null'], format: 'date' },
    acudiente: { oneOf: [ACUDIENTE, { type: 'null' }] },
    personaId: {
      type: ['string', 'null'],
      format: 'uuid',
      description: '«Es el mismo»: uno de los candidatos de `posible_mismo`',
    },
    esOtro: { type: 'boolean', description: '«Es otro niño» con el mismo nombre' },
  },
};

const EQUIPO_DATOS = {
  nombre: { type: 'string', minLength: 1, maxLength: 60 },
  tiempos: { type: 'integer', minimum: 1, maximum: 6 },
  minutos: { type: 'integer', minimum: 1, maximum: 60 },
  categoriaId: { type: ['string', 'null'], format: 'uuid' },
  sedeId: { type: ['string', 'null'], format: 'uuid' },
  entrenadorIds: { ...listaIds, maxItems: 10 },
};

/** Una ruta de `/partidos/{partidoId}/vivo`: todas devuelven el partido como quedó. */
const enVivo = (
  summary: string,
  { cuerpo, evento = false }: { cuerpo?: Record<string, unknown>; evento?: boolean } = {},
) => ({
  summary,
  tags: ['Partidos en vivo'],
  security: SEGURIDAD_SESION,
  parameters: [paramUuid('partidoId'), ...(evento ? [paramUuid('eventoId')] : [])],
  ...(cuerpo ? { requestBody: jsonBody(cuerpo) } : {}),
  responses: {
    '200': { description: 'El partido como quedó' },
    '404': { description: 'No existe o no le toca registrarlo' },
    '409': { description: 'Ya se cerró, o todavía no se puede' },
  },
});

const CUERPO_TIEMPO = {
  type: 'object',
  required: ['numero'],
  properties: { numero: { type: 'integer', minimum: 1, maximum: 6 } },
};

/** La suscripción que da el navegador. */
const SUSCRIPCION_PUSH = {
  type: 'object',
  required: ['endpoint', 'p256dh', 'auth', 'instalada'],
  properties: {
    endpoint: { type: 'string', description: 'Del servicio de avisos del navegador' },
    p256dh: { type: 'string' },
    auth: { type: 'string' },
    instalada: { type: 'boolean', description: 'Si es la app instalada' },
    dispositivo: { type: 'string', description: 'Su `User-Agent`' },
  },
};

const ANTES_DE = {
  name: 'antesDe',
  in: 'query' as const,
  required: false,
  schema: { type: 'string', format: 'uuid' },
};

const REACCION = jsonBody({
  type: 'object',
  required: ['tipo'],
  properties: {
    tipo: { enum: ['aplauso', 'balon', 'fuerza', 'corazon', null] },
  },
});

const AVISOS_VISTOS = jsonBody({
  type: 'object',
  required: ['hasta'],
  properties: { hasta: { type: 'string', format: 'date-time' } },
});

const SEGURIDAD_JUGADOR: Array<Record<string, string[]>> = [{ jugadorAuth: [] }];
const SEGURIDAD_FAMILIAR: Array<Record<string, string[]>> = [{ familiarAuth: [] }];

const ENLACE_JUGADOR = jsonBody({
  type: 'object',
  required: ['token'],
  properties: { token: { type: 'string', minLength: 43, maxLength: 43 } },
});

/** Ajustes de niveles; todo es opcional. */
const CONFIG_INSIGNIAS = {
  type: 'object',
  properties: {
    rankingActivo: { type: 'boolean' },
    umbrales: {
      type: 'object',
      description: 'Porcentajes de los puntos posibles, en orden creciente',
      required: ['plata', 'oro', 'platino', 'diamante'],
      properties: {
        plata: { type: 'integer', minimum: 1, maximum: 100 },
        oro: { type: 'integer', minimum: 1, maximum: 100 },
        platino: { type: 'integer', minimum: 1, maximum: 100 },
        diamante: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
    puntos: {
      type: 'object',
      description:
        'Puntos de cada cosa (0 a 100) y `topeAcciones` (0 a 60 %). Van todos los valores',
      required: Object.keys(VALORES_YAKO),
      properties: Object.fromEntries(
        Object.entries(VALORES_YAKO).map(([clave, valor]) => [
          clave,
          {
            type: 'integer',
            minimum: 0,
            maximum: clave === 'topeAcciones' ? TOPE_MAXIMO : 100,
            example: valor,
          },
        ]),
      ),
    },
  },
};

/** Disponibilidad de una cancha: `[{ dia, desde, hasta }]`. */
const FRANJAS = {
  type: 'array',
  items: {
    type: 'object',
    required: ['dia', 'desde', 'hasta'],
    properties: {
      dia: {
        type: 'string',
        enum: ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'],
      },
      desde: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
      hasta: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
    },
  },
};

const CAMPOS_ACADEMIA = {
  academia: { type: 'string', minLength: 2, maxLength: 80 },
  ciudad: { type: 'string', description: 'Código DANE del municipio' },
  celular: { type: 'string', description: 'Celular de Colombia' },
  terminos: { type: 'string', description: 'Versión aceptada; la da `/sitio/plan`' },
};

export function documentoOpenApi(): DocumentoOpenApi {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Yako Panel API',
      version: '1.0.0',
      description:
        'API HTTP (`/api/v1`) del panel web de Yako: administración de academia, equipos, niños, cobros a familias, facturación Yako, comunicados, invitados temporales y portal para familias.',
    },
    servers: [{ url: '/api/v1', description: 'Servidor actual' }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer' },
        jugadorAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Token del niño: solo sirve en `/jugador/*`',
        },
        familiarAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Token del familiar invitado: solo sirve en `/familiar/*`',
        },
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'yako_sesion' },
      },
    },
    paths: {
      '/yo': {
        get: {
          summary: 'Usuario, cara activa y academias del titular de la sesión',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          responses: {
            '200': { description: 'Sesión activa' },
            '401': { description: 'Sin sesión' },
          },
        },
      },
      '/auth/salir': {
        post: {
          summary: 'Revoca la sesión actual y borra la cookie',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          responses: { '204': { description: 'Sesión cerrada' } },
        },
      },
      '/auth/canales': {
        get: {
          summary: 'Por dónde se puede entrar hoy: Telegram, WhatsApp o ambos',
          tags: ['Autenticación'],
          responses: { '200': { description: '`{ telegram, whatsapp, usuarioTelegram }`' } },
        },
      },
      '/auth/intento': {
        post: {
          summary:
            'Inicia un intento de ingreso sin contraseña (5 min) con enlace de confirmación en Telegram o WhatsApp',
          tags: ['Autenticación'],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    canal: { type: 'string', enum: ['telegram', 'whatsapp'] },
                    dispositivo: { type: 'string', maxLength: 120 },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Intento creado con intentoId, secreto, codigo y enlace' },
            '400': { description: 'Canal no habilitado o datos inválidos' },
          },
        },
      },
      '/auth/intento/{intentoId}': {
        get: {
          summary:
            'Consulta el estado de un intento de ingreso (pendiente, aprobado, rechazado, vencido o consumido)',
          tags: ['Autenticación'],
          parameters: [
            paramUuid('intentoId'),
            {
              name: 'X-Auth-Secreto',
              in: 'header',
              required: true,
              schema: { type: 'string', minLength: 43, maxLength: 43 },
            },
          ],
          responses: {
            '200': { description: 'Estado del intento (incluye carasDisponibles si fue aprobado)' },
            '404': { description: 'Intento no encontrado o secreto inválido' },
          },
        },
      },
      '/auth/intento/{intentoId}/canjear': {
        post: {
          summary:
            'Canjea un intento aprobado por una sesión larga (30 días academia / 90 días familia)',
          tags: ['Autenticación'],
          parameters: [paramUuid('intentoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['secreto'],
            properties: {
              secreto: { type: 'string', minLength: 43, maxLength: 43 },
              cara: { type: 'string', enum: ['academia', 'familia'] },
              dispositivo: { type: 'string', maxLength: 120 },
            },
          }),
          responses: {
            '200': {
              description: 'Sesión emitida con token, cookie httpOnly, usuario y carasDisponibles',
            },
            '400': { description: 'Falta elegir cara cuando el usuario tiene academia y familia' },
            '401': { description: 'Intento vencido' },
            '403': { description: 'Intento rechazado o sin acceso a la cara pedida' },
            '409': { description: 'Intento pendiente o ya consumido' },
          },
        },
      },
      '/auth/chats': {
        get: {
          summary: 'Con qué chats entra la cuenta actual',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Telegram y WhatsApp: disponible y conectado' } },
        },
      },
      '/auth/chats/conexion': {
        post: {
          summary: 'Empieza a conectar Telegram o WhatsApp a la cuenta actual (5 minutos)',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['canal'],
            properties: { canal: { type: 'string', enum: ['telegram', 'whatsapp'] } },
          }),
          responses: {
            '201': { description: 'Código y enlace al chat, donde se confirma' },
            '409': { description: 'Ese chat ya está conectado o no está disponible' },
          },
        },
      },
      '/auth/chats/conexion/{conexionId}': {
        get: {
          summary: 'Si el chat ya confirmó',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('conexionId')],
          responses: { '200': { description: 'pendiente, conectado, rechazado o vencido' } },
        },
      },
      '/auth/chats/whatsapp': {
        delete: {
          summary: 'Desconecta WhatsApp de la cuenta actual',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          responses: {
            '204': { description: 'Desconectado' },
            '409': { description: 'Es lo único con lo que puede entrar' },
          },
        },
      },
      '/auth/cambiar-cara': {
        post: {
          summary: 'Cambia la cara activa de la sesión (academia ↔ familia) rotando el token',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['cara'],
            properties: { cara: { type: 'string', enum: ['academia', 'familia'] } },
          }),
          responses: {
            '200': { description: 'Nueva sesión emitida con la cara elegida' },
            '403': { description: 'Sin acceso a esa cara o sesión de invitado' },
          },
        },
      },
      '/auth/passkey/registro/opciones': {
        post: {
          summary: 'Genera las opciones WebAuthn para registrar una passkey (huella / Face ID)',
          tags: ['Passkeys'],
          security: SEGURIDAD_SESION,
          responses: {
            '200': { description: 'Reto y PublicKeyCredentialCreationOptionsJSON' },
            '403': { description: 'Sesión de invitado no puede registrar passkeys' },
          },
        },
      },
      '/auth/passkey/registro/verificar': {
        post: {
          summary: 'Verifica la respuesta WebAuthn y guarda la passkey del usuario',
          tags: ['Passkeys'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['retoId', 'respuesta'],
            properties: {
              retoId: { type: 'string', format: 'uuid' },
              respuesta: { type: 'object' },
              dispositivo: { type: 'string', maxLength: 120 },
            },
          }),
          responses: {
            '201': { description: 'Passkey registrada' },
            '400': { description: 'Reto vencido o firma inválida' },
            '409': { description: 'Passkey ya registrada' },
          },
        },
      },
      '/auth/passkey/ingreso/opciones': {
        post: {
          summary: 'Genera las opciones WebAuthn discoverable para ingresar con huella / Face ID',
          tags: ['Passkeys'],
          responses: {
            '200': { description: 'Reto y PublicKeyCredentialRequestOptionsJSON' },
          },
        },
      },
      '/auth/passkey/ingreso/verificar': {
        post: {
          summary: 'Verifica la firma WebAuthn y abre una sesión larga',
          tags: ['Passkeys'],
          requestBody: jsonBody({
            type: 'object',
            required: ['retoId', 'respuesta'],
            properties: {
              retoId: { type: 'string', format: 'uuid' },
              respuesta: { type: 'object' },
              cara: { type: 'string', enum: ['academia', 'familia'] },
              dispositivo: { type: 'string', maxLength: 120 },
            },
          }),
          responses: {
            '200': { description: 'Sesión emitida con cookie httpOnly y token' },
            '401': { description: 'Reto vencido, passkey desconocida o firma inválida' },
            '403': { description: 'Sin acceso a ninguna cara o a la cara pedida' },
          },
        },
      },
      '/auth/passkeys': {
        get: {
          summary: 'Lista las passkeys registradas del usuario actual',
          tags: ['Passkeys'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Lista de passkeys (sin claves públicas)' } },
        },
      },
      '/auth/passkeys/{passkeyId}': {
        delete: {
          summary: 'Elimina una passkey propia del usuario actual',
          tags: ['Passkeys'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('passkeyId')],
          responses: {
            '204': { description: 'Passkey eliminada' },
            '404': { description: 'Passkey no encontrada' },
          },
        },
      },
      '/auth/invitado': {
        post: {
          summary: 'Canjea un enlace temporal de invitado por sesión de solo lectura a un equipo',
          tags: ['Sesión'],
          requestBody: jsonBody({
            type: 'object',
            required: ['token'],
            properties: { token: { type: 'string', minLength: 43, maxLength: 43 } },
          }),
          responses: {
            '200': { description: 'Sesión temporal creada' },
            '401': { description: 'Enlace inválido, revocado o vencido' },
          },
        },
      },
      '/academias/{academiaId}/equipos': {
        post: {
          summary: 'Crea un equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre', 'tiempos', 'minutos'],
            properties: EQUIPO_DATOS,
          }),
          responses: {
            '201': { description: 'Configuración del equipo' },
            '409': { description: '`nombre_repetido`' },
          },
        },
        get: {
          summary: 'Lista equipos de la academia con sede, categoría, plantilla y entrenadores',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            { name: 'q', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Lista de equipos' } },
        },
      },
      '/academias/{academiaId}/equipos/{equipoId}': {
        patch: {
          summary: 'Asigna o quita sede y categoría de un equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              sedeId: { type: ['string', 'null'], format: 'uuid' },
              categoriaId: { type: ['string', 'null'], format: 'uuid' },
            },
          }),
          responses: { '200': { description: 'Equipo actualizado' } },
        },
      },
      '/equipos/{equipoId}/asistencia': {
        get: {
          summary: 'Resumen de asistencia de las últimas sesiones del equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Asistencia del equipo' } },
        },
      },
      '/academias/{academiaId}/temporadas': {
        get: {
          summary: 'Años con partidos cerrados en los equipos visibles de la academia',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Lista de temporadas con datos' } },
        },
      },
      '/equipos/{equipoId}/jugadores': {
        post: {
          summary: 'Agrega un jugador, y su acudiente con la invitación lista',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody(JUGADOR_NUEVO),
          responses: {
            '201': { description: 'Jugador, acudientes e invitación' },
            '409': {
              description:
                '`posible_mismo` (con `candidatos`) o `dorsal_ocupado` (con `ocupadoPor`)',
            },
          },
        },
        get: {
          summary: 'Carrusel de jugadores activos del equipo con foto y stats de temporada',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('equipoId'),
            { name: 'temporada', in: 'query', required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Jugadores del equipo' } },
        },
      },
      '/equipos/{equipoId}/estadisticas': {
        get: {
          summary: 'Estadísticas agregadas de partidos y jugadores de la temporada',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('equipoId'),
            { name: 'temporada', in: 'query', required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Estadísticas del equipo' } },
        },
      },
      '/equipos/{equipoId}/partidos': {
        get: {
          summary:
            'Partidos del equipo: próximo, pendientes (con datos del torneo) y jugados; competenciaId = uuid o amistosos',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('equipoId'),
            { name: 'temporada', in: 'query', required: false, schema: { type: 'integer' } },
            {
              name: 'competenciaId',
              in: 'query',
              required: false,
              schema: { type: 'string' },
            },
          ],
          responses: { '200': { description: 'Lista de partidos del equipo' } },
        },
        post: {
          summary: 'Crea un partido. Sin competencia es un amistoso',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['rival', 'fecha', 'tiempos', 'minutos'],
            properties: {
              rival: { type: 'string', maxLength: 60 },
              fecha: { type: 'string', format: 'date' },
              competenciaId: idJson,
              competenciaNueva: { type: 'string', maxLength: 60 },
              tiempos: { type: 'integer', minimum: 1, maximum: 6 },
              minutos: { type: 'integer', minimum: 1, maximum: 60 },
            },
          }),
          responses: { '201': { description: 'El id del partido' } },
        },
      },
      '/equipos/{equipoId}/nuevo-partido': {
        get: {
          summary: 'Formato habitual y competencias, para el formulario de crear partido',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Lo que trae puesto el formulario' } },
        },
      },
      '/equipos/{equipoId}/nuevo-partido/leer': {
        post: {
          summary: 'Lee una frase con IA y devuelve los datos del partido, sin guardar nada',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['texto'],
            properties: { texto: { type: 'string', maxLength: 300 } },
          }),
          responses: {
            '200': { description: 'Lo que se entendió; lo demás viene en null' },
            '409': { description: 'Ya se usaron las consultas de hoy' },
          },
        },
      },
      '/equipos/{equipoId}/colaboradores': {
        get: {
          summary: 'Quién registra: los acudientes del equipo que usan Yako y los ya escogidos',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('equipoId'),
            { name: 'partidoId', in: 'query', required: false, schema: idJson },
          ],
          responses: { '200': { description: 'Escogidos y candidatos' } },
        },
        post: {
          summary: 'Escoge a un acudiente para un partido o, sin partidoId, para la temporada',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['usuarioId'],
            properties: { usuarioId: idJson, partidoId: idJson },
          }),
          responses: { '204': { description: 'Escogido y avisado' } },
        },
      },
      '/equipos/{equipoId}/colaboradores/{colaboradorId}': {
        delete: {
          summary: 'Deja de poder registrar; lo que ya registró se queda',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('colaboradorId')],
          responses: { '204': { description: 'Quitado' } },
        },
      },
      '/familia/registrar': {
        get: {
          summary: 'Los partidos que le encargaron registrar y los equipos de toda la temporada',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Partidos y temporadas' } },
        },
      },
      '/familia/registrar/partidos/{partidoId}/no-puedo': {
        post: {
          summary: 'Avisa al entrenador que no puede registrar ese partido',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('partidoId')],
          responses: { '204': { description: 'Avisado' } },
        },
      },
      '/familia/registrar/equipos/{equipoId}/no-puedo': {
        post: {
          summary: 'Avisa al entrenador que no puede registrar los de la temporada',
          tags: ['Partidos en vivo'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '204': { description: 'Avisado' } },
        },
      },
      '/partidos/{partidoId}/vivo': {
        get: enVivo('El partido para registrarlo: el entrenador o el acudiente escogido'),
      },
      '/partidos/{partidoId}/vivo/titulares': {
        put: enVivo('Los que empiezan', {
          cuerpo: {
            type: 'object',
            required: ['jugadorIds'],
            properties: { jugadorIds: listaIds },
          },
        }),
      },
      '/partidos/{partidoId}/vivo/iniciar': { post: enVivo('Empieza el primer tiempo') },
      '/partidos/{partidoId}/vivo/despues': {
        post: enVivo('Pasa a registrarse sin reloj, cuando ya se jugó'),
      },
      '/partidos/{partidoId}/vivo/tiempos': {
        post: enVivo('Empieza ese tiempo', { cuerpo: CUERPO_TIEMPO }),
      },
      '/partidos/{partidoId}/vivo/tiempos/fin': {
        post: enVivo('Termina ese tiempo', { cuerpo: CUERPO_TIEMPO }),
      },
      '/partidos/{partidoId}/vivo/participantes': {
        patch: enVivo('Corrige quiénes jugaron', {
          cuerpo: {
            type: 'object',
            required: ['agregar', 'quitar'],
            properties: { agregar: listaIds, quitar: listaIds },
          },
        }),
      },
      '/partidos/{partidoId}/vivo/eventos': {
        post: enVivo('Registra un evento, o pregunta si es el mismo que otro acaba de anotar', {
          cuerpo: {
            type: 'object',
            required: ['id', 'tipo', 'equipoOrigen'],
            properties: {
              id: { ...idJson, description: 'Lo pone el celular: reenviarlo no lo repite' },
              tipo: { type: 'string', enum: [...tipoEventoEnum.enumValues] },
              equipoOrigen: { type: 'string', enum: ['propio', 'rival'] },
              jugadorId: idJson,
              jugadorEntraId: idJson,
              haceSegundos: {
                type: 'integer',
                minimum: 0,
                description: 'Hace cuánto se tocó, si el celular estaba sin señal',
              },
              forzar: { type: 'boolean', description: 'Ya dijo que es otro' },
            },
          },
        }),
      },
      '/partidos/{partidoId}/vivo/eventos/{eventoId}': {
        patch: enVivo('Cambia de quién fue', {
          evento: true,
          cuerpo: {
            type: 'object',
            required: ['jugadorId'],
            properties: { jugadorId: idJson },
          },
        }),
        delete: enVivo('Quita un evento (también «Deshacer»)', { evento: true }),
      },
      '/partidos/{partidoId}/vivo/cerrar': {
        post: enVivo('Cierra con el marcador confirmado', {
          cuerpo: {
            type: 'object',
            required: ['propio', 'rival'],
            properties: {
              propio: { type: 'integer', minimum: 0, maximum: 99 },
              rival: { type: 'integer', minimum: 0, maximum: 99 },
            },
          },
        }),
      },
      '/partidos/{partidoId}/vivo/sincronizar': {
        post: enVivo(
          'Recibe en orden lo que se tocó en el celular, también si estuvo sin señal. Repetirlo no duplica nada',
          {
            cuerpo: {
              type: 'object',
              required: ['pasos'],
              properties: {
                pasos: {
                  type: 'array',
                  maxItems: 50,
                  items: {
                    type: 'object',
                    required: ['paso', 'haceMs'],
                    description:
                      'titulares: jugadorIds · empezar_tiempo y fin_tiempo: numero · evento: evento · borrar: eventoId · cerrar: marcador',
                    properties: {
                      paso: {
                        type: 'string',
                        enum: [
                          'titulares',
                          'iniciar',
                          'empezar_tiempo',
                          'fin_tiempo',
                          'evento',
                          'borrar',
                          'cerrar',
                        ],
                      },
                      haceMs: {
                        type: 'integer',
                        minimum: 0,
                        description: 'Hace cuánto se tocó, en milisegundos',
                      },
                      jugadorIds: listaIds,
                      numero: { type: 'integer', minimum: 1, maximum: 6 },
                      eventoId: idJson,
                      evento: {
                        type: 'object',
                        required: ['id', 'tipo', 'equipoOrigen'],
                        properties: {
                          id: idJson,
                          tipo: { type: 'string', enum: [...tipoEventoEnum.enumValues] },
                          equipoOrigen: { type: 'string', enum: ['propio', 'rival'] },
                          jugadorId: idJson,
                          jugadorEntraId: idJson,
                          vistos: {
                            ...listaIds,
                            description: 'Lo de otras personas que ya veía al tocar este',
                          },
                        },
                      },
                      marcador: {
                        type: 'object',
                        required: ['propio', 'rival', 'vistoPropio', 'vistoRival'],
                        properties: {
                          propio: { type: 'integer', minimum: 0, maximum: 99 },
                          rival: { type: 'integer', minimum: 0, maximum: 99 },
                          vistoPropio: { type: 'integer', minimum: 0 },
                          vistoRival: { type: 'integer', minimum: 0 },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ),
      },
      '/partidos/{partidoId}/vivo/repetidos/{eventoId}': {
        put: enVivo('Dice si dos anotaciones fueron lo mismo, también con el partido cerrado', {
          evento: true,
          cuerpo: {
            type: 'object',
            required: ['esElMismo'],
            properties: { esElMismo: { type: 'boolean' } },
          },
        }),
      },
      '/partidos/{partidoId}/vivo/reabrir': {
        post: enVivo('Reabre para corregir: el entrenador si lo cerró un acudiente; si no, admin'),
      },
      '/equipos/{equipoId}/partidos/{partidoId}': {
        get: {
          summary: 'Ficha completa de un partido jugado (mismos números que el PDF del bot)',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('partidoId')],
          responses: {
            '200': { description: 'Ficha del partido' },
            '404': { description: 'No es del equipo o todavía no se juega' },
          },
        },
      },
      '/equipos/{equipoId}/partidos/{partidoId}/pdf': {
        get: {
          summary: 'Descarga el PDF del partido (el mismo que manda el bot)',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('partidoId')],
          responses: { '200': { description: 'PDF del partido' } },
        },
      },
      '/academias/{academiaId}/partidos/proximos': {
        get: {
          summary: 'Próximos partidos de los equipos visibles (Inicio)',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            {
              name: 'dias',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1, maximum: 60 },
            },
          ],
          responses: { '200': { description: 'Partidos pendientes del período' } },
        },
      },
      '/academias/{academiaId}/partidos/recientes': {
        get: {
          summary: 'Últimos resultados de los equipos visibles (Inicio)',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            {
              name: 'limite',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1, maximum: 20 },
            },
          ],
          responses: { '200': { description: 'Partidos jugados más recientes' } },
        },
      },
      '/equipos/{equipoId}/alertas': {
        get: {
          summary: 'Alertas de rendimiento, minutos y racha del equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('equipoId'),
            { name: 'temporada', in: 'query', required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Alertas del equipo' } },
        },
      },
      '/equipos/{equipoId}/entrenamientos': {
        get: {
          summary: 'Lista sesiones de entrenamiento con objetivo, ejercicios y presentes',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Sesiones de entrenamiento' } },
        },
        post: {
          summary: 'Agrega un entrenamiento de un día, o los de todas las semanas desde una fecha',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['desde'],
            properties: {
              desde: { type: 'string', format: 'date' },
              dias: {
                type: 'array',
                items: { type: 'integer', minimum: 0, maximum: 6 },
                description: '0 = domingo. Sin días, es solo esa fecha',
              },
              objetivo: { type: ['string', 'null'], maxLength: 300 },
            },
          }),
          responses: {
            '200': { description: 'Los entrenamientos del equipo, como en `lista`' },
            '409': { description: 'Ya entrenan esos días' },
          },
        },
      },
      '/equipos/{equipoId}/lista': {
        get: {
          summary: 'Lo necesario para pasar lista: días, niños y entrenamientos recientes',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Días, niños y entrenamientos' } },
        },
      },
      '/equipos/{equipoId}/lista/{fecha}': {
        put: {
          summary: 'Junta lo que marcó esta persona: por cada niño queda la marca más nueva',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('equipoId'),
            {
              name: 'fecha',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'date' },
            },
          ],
          requestBody: jsonBody({
            type: 'object',
            required: ['marcas'],
            properties: {
              marcas: {
                type: 'array',
                minItems: 1,
                maxItems: 100,
                items: {
                  type: 'object',
                  required: ['jugadorId', 'presente'],
                  properties: {
                    jugadorId: { type: 'string', format: 'uuid' },
                    presente: { type: 'boolean' },
                    haceSegundos: {
                      type: 'integer',
                      minimum: 0,
                      description: 'Hace cuánto se tocó. Sin esto, nadie lo tocó',
                    },
                  },
                },
              },
            },
          }),
          responses: {
            '200': { description: 'Los entrenamientos del equipo, ya con esta lista' },
            '404': { description: 'Ese día no hay entrenamiento' },
          },
        },
      },
      '/equipos/{equipoId}/entrenamientos/{entrenamientoId}': {
        patch: {
          summary: 'Actualiza objetivo y ejercicios de una sesión de entrenamiento',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('entrenamientoId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              objetivo: { type: ['string', 'null'], maxLength: 300 },
              ejercicios: { type: ['string', 'null'], maxLength: 2000 },
            },
          }),
          responses: { '200': { description: 'Entrenamiento actualizado' } },
        },
      },
      '/academias/{academiaId}/ninos': {
        get: {
          summary: 'Directorio paginado de niños con filtros, pagos y asistencia',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            { name: 'q', in: 'query', required: false, schema: { type: 'string' } },
            {
              name: 'pestana',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['activos', 'salida', 'inactivos'] },
            },
            {
              name: 'equipo',
              in: 'query',
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
            {
              name: 'categoria',
              in: 'query',
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
            {
              name: 'pagos',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['al_dia', 'mora', 'riesgo'] },
            },
            {
              name: 'pagina',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1 },
            },
          ],
          responses: { '200': { description: 'Directorio de niños' } },
        },
      },
      '/academias/{academiaId}/ninos/duplicados': {
        get: {
          summary: 'Lista pares de niños posibles duplicados por nombre y fecha de nacimiento',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Pares duplicados' } },
        },
      },
      '/academias/{academiaId}/ninos/fusionar': {
        post: {
          summary: 'Fusiona una ficha duplicada dentro de la principal sin perder historial',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['principalId', 'duplicadoId'],
            properties: {
              principalId: { type: 'string', format: 'uuid' },
              duplicadoId: { type: 'string', format: 'uuid' },
            },
          }),
          responses: { '201': { description: 'Fichas fusionadas' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}': {
        patch: {
          summary: 'Edita a un niño y su dorsal en cada equipo',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              nombre: JUGADOR_NUEVO.properties.nombre,
              posicion: JUGADOR_NUEVO.properties.posicion,
              fechaNacimiento: JUGADOR_NUEVO.properties.fechaNacimiento,
              dorsales: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['equipoId', 'dorsal'],
                  properties: { equipoId: idJson, dorsal: JUGADOR_NUEVO.properties.dorsal },
                },
              },
            },
          }),
          responses: { '200': { description: 'Datos editables' } },
        },
        get: {
          summary: 'Ficha completa de un niño',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: { '200': { description: 'Ficha del niño' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/activar': {
        post: {
          summary: 'Activa a un niño inactivo o cancela una inactivación programada',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: { '201': { description: 'Estado actualizado' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/inactivar': {
        post: {
          summary: 'Programa la inactivación del niño para el cierre del mes',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: { '201': { description: 'Inactivación programada' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/cancelar-inactivacion': {
        post: {
          summary: 'Cancela una inactivación programada antes del cierre del mes',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: { '201': { description: 'Inactivación cancelada' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/historial': {
        get: {
          summary: 'Historial auditado de cambios de estado del niño',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: { '200': { description: 'Historial de cambios' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/acudientes': {
        put: {
          summary: 'Reemplaza la lista de acudientes de un niño',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['acudientes'],
            properties: {
              acudientes: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['nombre', 'celular'],
                  properties: {
                    nombre: { type: 'string', minLength: 1, maxLength: 80 },
                    celular: { type: 'string', minLength: 7, maxLength: 25 },
                    parentesco: { type: ['string', 'null'], maxLength: 40 },
                  },
                },
              },
            },
          }),
          responses: { '200': { description: 'Acudientes guardados' } },
        },
        post: {
          summary: 'Anota un acudiente (máximo 2 por niño) y saca su enlace para entrar',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          requestBody: jsonBody({
            ...ACUDIENTE,
            properties: { ...ACUDIENTE.properties, principal: { type: 'boolean' } },
          }),
          responses: {
            '201': { description: 'Lista de acudientes y enlace; sin enlace si no está activo' },
            '409': { description: 'Ya hay 2 o el celular está repetido' },
          },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/acudientes/{acudienteId}': {
        patch: {
          summary: 'Cambia los datos de un acudiente; si ya entró, conserva su cuenta',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId'), paramUuid('acudienteId')],
          requestBody: jsonBody(ACUDIENTE),
          responses: { '200': { description: 'Lista de acudientes' } },
        },
        delete: {
          summary: 'Quita un acudiente: deja de ver al niño de inmediato',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId'), paramUuid('acudienteId')],
          responses: { '204': { description: 'Quitado' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/acudientes/{acudienteId}/principal': {
        post: {
          summary: 'Lo deja como acudiente principal del niño; el que estaba deja de serlo',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId'), paramUuid('acudienteId')],
          responses: { '200': { description: 'Lista de acudientes' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/acudientes/{acudienteId}/invitacion': {
        post: {
          summary: 'El enlace vigente del acudiente (7 días, un uso), o uno nuevo',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId'), paramUuid('acudienteId')],
          requestBody: jsonBody({ type: 'object', properties: { nuevo: { type: 'boolean' } } }),
          responses: {
            '200': { description: 'Enlace, mensaje y botones de WhatsApp y Telegram' },
            '409': { description: 'Ya entró o el niño no está activo' },
          },
        },
      },
      '/acudiente-invitaciones/{token}': {
        get: {
          summary: 'Vista pública sin login del enlace de un acudiente',
          tags: ['Familia'],
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Estado; si sirve, nombres de pila y código' } },
        },
      },
      '/acudiente-invitaciones/{token}/ingreso': {
        post: {
          summary: 'Abre el ingreso con Telegram o WhatsApp; sigue con /auth/intento/{intentoId}',
          tags: ['Familia'],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { canal: { type: 'string', enum: ['telegram', 'whatsapp'] } },
                },
              },
            },
          },
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          responses: { '201': { description: 'Intento con el enlace al chat' } },
        },
      },
      '/acudiente-invitaciones/{token}/aceptar': {
        post: {
          summary: 'Suma el niño a la cuenta que ya tiene sesión',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Conectado' } },
        },
      },
      '/academias/{academiaId}/cartera': {
        get: {
          summary: 'Resumen de cartera y lista de niños con saldo pendiente',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Cartera de la academia' } },
        },
      },
      '/academias/{academiaId}/cobros/configuracion': {
        get: {
          summary: 'Configuración actual de cobros a familias',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Configuración de cobros' } },
        },
        put: {
          summary: 'Actualiza mensualidad, día de vencimiento, pronto pago e instrucciones',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              valorMensualidad: { type: 'integer', minimum: 1 },
              diaVencimiento: { type: 'integer', minimum: 1, maximum: 28 },
              prontoPago: {
                type: ['object', 'null'],
                required: ['porcentaje', 'hastaDia'],
                properties: {
                  porcentaje: { type: 'integer', minimum: 1, maximum: 50 },
                  hastaDia: { type: 'integer', minimum: 1, maximum: 28 },
                },
              },
              instruccionesPago: { type: ['string', 'null'], maxLength: 500 },
              sumarValorYako: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Configuración guardada' } },
        },
      },
      '/academias/{academiaId}/cobros/activar': {
        post: {
          summary: 'Activa el módulo de cobros a familias',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '201': { description: 'Cobros activados' } },
        },
      },
      '/academias/{academiaId}/cobros/pausar': {
        post: {
          summary: 'Pausa la emisión automática de mensualidades',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '201': { description: 'Cobros pausados' } },
        },
      },
      '/academias/{academiaId}/cobros/equipos/{equipoId}': {
        put: {
          summary: 'Define o limpia el valor de mensualidad específico de un equipo',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['valor'],
            properties: { valor: { type: ['integer', 'null'], minimum: 1 } },
          }),
          responses: { '200': { description: 'Valor por equipo actualizado' } },
        },
      },
      '/academias/{academiaId}/cobros/ninos/{personaId}/descuento': {
        put: {
          summary: 'Configura o quita beca, porcentaje o valor fijo para un niño',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['tipo'],
            properties: {
              tipo: { type: ['string', 'null'], enum: ['beca', 'porcentaje', 'valor_fijo', null] },
              valor: { type: ['integer', 'null'], minimum: 0 },
            },
          }),
          responses: { '200': { description: 'Descuento guardado' } },
        },
      },
      '/academias/{academiaId}/cobros/puntuales': {
        post: {
          summary: 'Emite un cobro puntual (matrícula, uniforme, torneo, viaje u otro)',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['concepto', 'valor', 'venceEn', 'alcance'],
            properties: {
              concepto: {
                type: 'string',
                enum: ['matricula', 'uniforme', 'torneo', 'viaje', 'otro'],
              },
              descripcion: { type: ['string', 'null'], maxLength: 100 },
              valor: { type: 'integer', minimum: 1 },
              venceEn: { type: 'string', format: 'date' },
              alcance: { type: 'string', enum: ['academia', 'equipo', 'nino'] },
              equipoId: { type: 'string', format: 'uuid' },
              personaId: { type: 'string', format: 'uuid' },
              solicitud: { type: 'string', format: 'uuid' },
            },
          }),
          responses: { '201': { description: 'Cobro puntual emitido' } },
        },
      },
      '/academias/{academiaId}/cobros/ninos/{personaId}/cuentas': {
        get: {
          summary: 'Lista las cuentas pendientes y pagos registrados de un niño',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: { '200': { description: 'Cuentas pendientes y pagos del niño' } },
        },
      },
      '/academias/{academiaId}/cobros/cuentas/{cuentaId}/pagos': {
        post: {
          summary: 'Registra un pago total o abono sobre una cuenta de cobro',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('cuentaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['monto', 'medio'],
            properties: {
              monto: { type: 'integer', minimum: 1 },
              medio: { type: 'string', enum: ['efectivo', 'transferencia', 'otro'] },
              fecha: { type: 'string', format: 'date' },
              referencia: { type: ['string', 'null'], maxLength: 120 },
            },
          }),
          responses: { '201': { description: 'Pago registrado' } },
        },
      },
      '/academias/{academiaId}/cobros/cuentas/{cuentaId}/anular': {
        post: {
          summary: 'Anula una cuenta de cobro o la anula y reemite por error',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('cuentaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['motivo'],
            properties: { motivo: { type: 'string', enum: ['no_cobrar', 'reemitir'] } },
          }),
          responses: { '201': { description: 'Cuenta anulada' } },
        },
      },
      '/academias/{academiaId}/cobros/pagos/{pagoId}/comprobante': {
        get: {
          summary: 'Descarga el comprobante de pago en PDF',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('pagoId')],
          responses: { '200': { description: 'Archivo PDF del comprobante' } },
        },
      },
      '/academias/{academiaId}/cobros/ninos/{personaId}/paz-y-salvo': {
        get: {
          summary: 'Descarga el paz y salvo del niño en PDF si está al día',
          tags: ['Cobros'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: {
            '200': { description: 'Archivo PDF del paz y salvo' },
            '409': { description: 'Tiene saldo vencido pendiente' },
          },
        },
      },
      '/academias/{academiaId}/facturacion': {
        get: {
          summary: 'Estado de cuenta, estimado del mes e historial de facturas Yako',
          tags: ['Facturación Yako'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Resumen de facturación' } },
        },
      },
      '/academias/{academiaId}/facturacion/facturas/{facturaId}': {
        get: {
          summary: 'Detalle de una factura Yako con niños facturados y pagos',
          tags: ['Facturación Yako'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('facturaId')],
          responses: { '200': { description: 'Detalle de factura' } },
        },
      },
      '/academias/{academiaId}/sedes': {
        get: {
          summary: 'Lista las sedes de la academia',
          tags: ['Estructura'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Sedes' } },
        },
        post: {
          summary: 'Crea una sede nueva',
          tags: ['Estructura'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre'],
            properties: {
              nombre: { type: 'string', minLength: 1, maxLength: 60 },
              direccion: { type: ['string', 'null'], maxLength: 160 },
            },
          }),
          responses: { '201': { description: 'Sede creada' } },
        },
      },
      '/academias/{academiaId}/categorias': {
        get: {
          summary: 'Lista las categorías de la academia',
          tags: ['Estructura'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Categorías' } },
        },
        post: {
          summary: 'Crea una categoría nueva',
          tags: ['Estructura'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre'],
            properties: {
              nombre: { type: 'string', minLength: 1, maxLength: 40 },
              orden: { type: 'integer', minimum: 0, maximum: 100 },
            },
          }),
          responses: { '201': { description: 'Categoría creada' } },
        },
      },
      '/academias/{academiaId}/entrenadores': {
        get: {
          summary: 'Lista entrenadores de la academia con equipos y días de entrenamiento',
          tags: ['Estructura'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Entrenadores' } },
        },
      },
      '/academias/{academiaId}/comunicados': {
        get: {
          summary: 'Lista comunicados enviados por la academia',
          tags: ['Comunicados'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Comunicados' } },
        },
        post: {
          summary:
            'Envía un comunicado de los preestablecidos a toda la academia, una sede, una categoría o un equipo',
          tags: ['Comunicados'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['tipo', 'datos', 'alcance'],
            properties: {
              tipo: { type: 'string', enum: [...tipoComunicadoEnum.enumValues] },
              datos: {
                type: 'object',
                description:
                  'cambio: fecha, hora, lugar, motivo · cancelado: fecha, motivo · citacion: partidoId, hora, llegada, lugar, uniforme · aplazado: partidoId, cambio, motivo · reunion: fecha, hora, lugar, tema · receso: desde, vuelven, motivo · documento: documento, fecha · torneo: torneo, desde, hasta, lugar, inscripcion (pesos por niño) · entrega: entrega, fecha, hora, lugar. Lo que se escoge sale de `/comunicados/opciones`',
              },
              alcance: { type: 'string', enum: ['academia', 'sede', 'categoria', 'equipo'] },
              sedeId: { type: 'string', format: 'uuid' },
              categoriaId: { type: 'string', format: 'uuid' },
              equipoId: { type: 'string', format: 'uuid' },
              soloPrincipal: SOLO_PRINCIPAL,
            },
          }),
          responses: {
            '201': {
              description:
                'Comunicado enviado. `whatsapp.sinSaldo`: a cuántos no les llega por WhatsApp porque se acabaron los mensajes del mes',
            },
          },
        },
      },
      '/academias/{academiaId}/comunicados/opciones': {
        get: {
          summary: 'Lo que se escoge al armar un comunicado',
          tags: ['Comunicados'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: {
            '200': {
              description:
                '`listas` (motivos, temas, documentos…), `sedes`, los próximos `partidos` y los `torneos` donde está inscrito alguno de sus equipos, con sus fechas y lugar',
            },
          },
        },
      },
      '/academias/{academiaId}/comunicados/alcance': {
        get: {
          summary: 'A cuántos les llegaría un comunicado y cuántos mensajes de WhatsApp gasta',
          tags: ['Comunicados'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            {
              name: 'alcance',
              in: 'query',
              required: true,
              schema: { type: 'string', enum: ['academia', 'sede', 'categoria', 'equipo'] },
            },
            ...['sedeId', 'categoriaId', 'equipoId'].map((name) => ({
              name,
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'uuid' },
            })),
            PARAM_SOLO_PRINCIPAL,
          ],
          responses: { '200': { description: '`personas` y `whatsapp` (`null` si está apagado)' } },
        },
      },
      '/academias/{academiaId}/anuncios': {
        get: {
          summary: 'Los anuncios enviados, el saldo y los paquetes que se pueden comprar',
          tags: ['Anuncios'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: {
            '200': {
              description:
                '`activo`, `saldo` (`total` y `usados` del plan del mes, `comprados`, `quedan`, `reinicia`), `paquetes`, `pedido` pendiente de pago, `instruccionesPago` y `enviados`',
            },
          },
        },
        post: {
          summary: 'Envía un anuncio por WhatsApp a quienes aceptaron recibirlos',
          tags: ['Anuncios'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['titulo', 'texto', 'alcance', 'imagenes', 'derechos'],
            properties: {
              titulo: { type: 'string', maxLength: MAX_TITULO_ANUNCIO },
              texto: { type: 'string', maxLength: MAX_TEXTO_ANUNCIO },
              alcance: { type: 'string', enum: ['academia', 'sede', 'categoria', 'equipo'] },
              sedeId: { type: 'string', format: 'uuid' },
              categoriaId: { type: 'string', format: 'uuid' },
              equipoId: { type: 'string', format: 'uuid' },
              soloPrincipal: SOLO_PRINCIPAL,
              imagenes: {
                type: 'array',
                minItems: 1,
                maxItems: MAX_IMAGENES_ANUNCIO,
                description: 'Una, o de 2 a 5 para el carrusel: ahí cada una lleva `texto`',
                items: {
                  type: 'object',
                  required: ['id'],
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    texto: { type: 'string', maxLength: MAX_TEXTO_IMAGEN },
                  },
                },
              },
              derechos: {
                type: 'boolean',
                description:
                  '`true`: las imágenes son suyas y las familias de los niños que salen autorizaron',
              },
            },
          }),
          responses: {
            '201': { description: '`id` y `destinatarios`' },
            '409': { description: 'No alcanza el saldo, o nadie ha aceptado recibir anuncios' },
          },
        },
      },
      '/academias/{academiaId}/anuncios/alcance': {
        get: {
          summary: 'A cuántos les llegaría un anuncio',
          tags: ['Anuncios'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            {
              name: 'alcance',
              in: 'query',
              required: true,
              schema: { type: 'string', enum: ['academia', 'sede', 'categoria', 'equipo'] },
            },
            ...['sedeId', 'categoriaId', 'equipoId'].map((name) => ({
              name,
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'uuid' },
            })),
            PARAM_SOLO_PRINCIPAL,
          ],
          responses: {
            '200': { description: '`personas`, cuántas `aceptan` anuncios, y el `saldo`' },
          },
        },
      },
      '/academias/{academiaId}/anuncios/imagenes': {
        post: {
          summary: 'Sube una imagen para un anuncio (el cuerpo es el JPG o PNG, hasta 5 MB)',
          tags: ['Anuncios'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '201': { description: '`id`. Sin usarla, se borra al otro día' } },
        },
      },
      '/academias/{academiaId}/anuncios/imagenes/{imagenId}': {
        get: {
          summary: 'La imagen de un anuncio',
          tags: ['Anuncios'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('imagenId')],
          responses: { '200': { description: 'La imagen' } },
        },
      },
      '/academias/{academiaId}/anuncios/paquetes': {
        post: {
          summary: 'Pide un paquete de anuncios; queda pendiente hasta que Yako confirme el pago',
          tags: ['Anuncios'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['mensajes'],
            properties: { mensajes: { type: 'integer' } },
          }),
          responses: {
            '201': { description: 'El pedido, con su `codigo`' },
            '409': { description: 'Ya hay uno pendiente' },
          },
        },
      },
      '/academias/{academiaId}/anuncios/paquetes/{paqueteId}': {
        delete: {
          summary: 'Cancela un pedido que no se ha activado',
          tags: ['Anuncios'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('paqueteId')],
          responses: { '204': { description: 'Cancelado' } },
        },
      },
      '/academias/{academiaId}/anuncios/paquetes/{paqueteId}/comprobante': {
        post: {
          summary: 'Manda la foto del comprobante al equipo de Yako (el cuerpo es la imagen)',
          tags: ['Anuncios'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('paqueteId')],
          responses: { '200': { description: 'El pedido, con `comprobanteEn`' } },
        },
      },
      '/academias/{academiaId}/whatsapp/mensajes': {
        get: {
          summary: 'Los mensajes de WhatsApp del mes: cuántos lleva la academia y cuántos quedan',
          tags: ['Comunicados'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: {
            '200': {
              description:
                'Con permiso de comunicados o de cobros: `activo`, `total`, `usados`, `quedan`, `ninos`, `porNino` y `reinicia`',
            },
          },
        },
      },
      '/academias/{academiaId}/invitados': {
        get: {
          summary: 'Lista enlaces temporales de invitado de la academia',
          tags: ['Invitados'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Invitados' } },
        },
        post: {
          summary: 'Crea un enlace temporal (1 a 7 días) de solo lectura para un equipo',
          tags: ['Invitados'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['equipoId', 'nombre', 'dias'],
            properties: {
              equipoId: { type: 'string', format: 'uuid' },
              nombre: { type: 'string', minLength: 1, maxLength: 80 },
              dias: { type: 'integer', minimum: 1, maximum: 7 },
              secciones: {
                type: 'array',
                minItems: 1,
                items: { type: 'string', enum: [...SECCIONES_INVITADO] },
                description: 'Qué ve del equipo. Sin esto, todo.',
              },
            },
          }),
          responses: { '201': { description: 'Enlace de invitado creado' } },
        },
      },
      '/academias/{academiaId}/invitados/{invitadoId}': {
        delete: {
          summary: 'Revoca inmediatamente un enlace de invitado y sus sesiones abiertas',
          tags: ['Invitados'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('invitadoId')],
          responses: { '204': { description: 'Invitado revocado' } },
        },
      },
      '/academias/{academiaId}/ia/preguntar': {
        post: {
          summary:
            'Pregunta a la IA de dirección sobre toda la academia (finanzas, cartera, retención, entrenadores y equipos)',
          tags: ['IA'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['pregunta'],
            properties: {
              pregunta: { type: 'string', minLength: 1, maxLength: 500 },
              temporada: { type: 'integer', minimum: 2020, maximum: 2100 },
              anteriores: {
                type: 'array',
                maxItems: 2,
                items: {
                  type: 'object',
                  required: ['pregunta', 'respuesta'],
                  properties: {
                    pregunta: { type: 'string' },
                    respuesta: { type: 'string' },
                  },
                },
              },
            },
          }),
          responses: {
            '200': { description: 'Respuesta de la IA con consultaId para calificar' },
            '429': { description: 'Tope diario alcanzado' },
            '503': { description: 'Asistente de IA deshabilitado' },
          },
        },
      },
      '/academias/{academiaId}/ia/consultas/{consultaId}/calificar': {
        post: {
          summary: 'Califica una respuesta de la IA de academia (1 = útil, -1 = no útil)',
          tags: ['IA'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('consultaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['calificacion'],
            properties: { calificacion: { type: 'integer', enum: [1, -1] } },
          }),
          responses: { '204': { description: 'Calificación registrada' } },
        },
      },
      '/familia/hijos': {
        get: {
          summary: 'Lista los hijos vinculados del padre o acudiente',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Hijos vinculados' } },
        },
      },
      '/familia/hijos/{personaId}': {
        get: {
          summary: 'Ficha deportiva y de asistencia de un hijo',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('personaId'),
            { name: 'temporada', in: 'query', required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Ficha del hijo' } },
        },
      },
      '/familia/hijos/{personaId}/partidos': {
        get: {
          summary: 'Partidos del equipo del hijo: próximo, pendientes y jugados',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('personaId'),
            { name: 'temporada', in: 'query', required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Partidos del equipo del hijo' } },
        },
      },
      '/familia/hijos/{personaId}/partidos/{partidoId}': {
        get: {
          summary: 'Ficha del partido para padres: el equipo y su hijo, sin otros niños (Ley 1581)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('partidoId')],
          responses: { '200': { description: 'Ficha recortada del partido' } },
        },
      },
      '/familia/hijos/{personaId}/insignias': {
        get: {
          summary: 'Nivel, puntos, insignias e historial del hijo en la temporada',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: { '200': { description: 'Uno por equipo, el mejor nivel primero' } },
        },
      },
      '/familia/hijos/{personaId}/equipos/{equipoId}/niveles': {
        get: {
          summary: 'Niveles del equipo del hijo: nombre corto o iniciales, sin puntos (Ley 1581)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('equipoId')],
          responses: {
            '200': { description: 'Lista del equipo; `activo: false` si la academia la apagó' },
          },
        },
      },
      '/familia/hijos/{personaId}/nombre-en-equipo': {
        put: {
          summary: 'Permite o no que las familias del equipo vean el nombre corto del hijo',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['visible'],
            properties: { visible: { type: 'boolean' } },
          }),
          responses: { '200': { description: 'Permiso actualizado' } },
        },
      },
      '/familia/hijos/{personaId}/equipos/{equipoId}/muro': {
        get: {
          summary: 'El muro del equipo, para la familia',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('equipoId'), ANTES_DE],
          responses: {
            '200': {
              description:
                'Publicaciones de la más reciente a la más vieja, con `siguiente` para pedir más',
            },
          },
        },
      },
      '/familia/hijos/{personaId}/equipos/{equipoId}/muro/partidos/{partidoId}': {
        get: {
          summary: 'Lo que hizo cada niño en un partido, para la familia',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('equipoId'), paramUuid('partidoId')],
          responses: {
            '200': {
              description:
                'El partido y un resumen por niño; en corrección no trae marcador ni resúmenes',
            },
          },
        },
      },
      '/familia/hijos/{personaId}/equipos/{equipoId}/muro/partidos/{partidoId}/figura': {
        get: {
          summary:
            'La ficha de su hijo, figura del partido en un equipo de familias, para compartir',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('equipoId'), paramUuid('partidoId')],
          responses: {
            '200': { description: 'La imagen, en PNG' },
            '403': { description: 'En un equipo de familias hace falta el plan Jugador o Equipo' },
            '404': { description: 'Su hijo no fue la figura' },
          },
        },
      },
      '/familia/hijos/{personaId}/equipos/{equipoId}/muro/jugadores/{jugadorId}': {
        get: {
          summary: 'El muro de un niño, para la familia',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('personaId'),
            paramUuid('equipoId'),
            paramUuid('jugadorId'),
            ANTES_DE,
          ],
          responses: { '200': { description: 'Sus publicaciones; 404 si no se puede ver' } },
        },
      },
      '/familia/hijos/{personaId}/equipos/{equipoId}/muro/publicaciones/{publicacionId}/reaccion': {
        put: {
          summary: 'Pone, cambia o quita la reacción a una publicación',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('equipoId'), paramUuid('publicacionId')],
          requestBody: REACCION,
          responses: {
            '200': { description: 'La reacción de quien mira' },
            '409': { description: 'El partido está en corrección' },
          },
        },
      },
      '/academias/{academiaId}/avisos': {
        get: {
          summary: 'Los avisos del personal: lo pendiente por resolver y lo demás por fecha',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            ANTES_DE,
            {
              name: 'grupo',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['deportivo', 'familias', 'finanzas', 'academia'] },
            },
          ],
          responses: {
            '200': {
              description:
                'Cada quien ve lo de sus permisos y equipos. `porResolver` (solo en la primera página), `avisos`, `siguiente` para pedir más, `leidoEn` para marcarlos vistos y `grupos`',
            },
          },
        },
      },
      '/academias/{academiaId}/avisos/sin-ver': {
        get: {
          summary: 'El número de la campana del personal (hasta 10)',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Cuántos no ha visto' } },
        },
      },
      '/academias/{academiaId}/avisos/vistos': {
        post: {
          summary: 'Marca vistos los avisos que había hasta `hasta`; lo pendiente sigue arriba',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: AVISOS_VISTOS,
          responses: { '204': { description: 'Listo' } },
        },
      },
      '/academias/{academiaId}/avisos/ajustes': {
        get: {
          summary: 'Qué avisos le llegan por Telegram y cuáles puede apagar',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: {
            '200': { description: '`telegram.conectado`, `ajustes` y los que llegan `siempre`' },
          },
        },
        put: {
          summary: 'Prende o apaga un aviso de Telegram; en Yako quedan siempre',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['id', 'activo'],
            properties: {
              id: { type: 'string', enum: [...AJUSTES_STAFF] },
              activo: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Los ajustes como quedaron' } },
        },
      },
      '/familia/avisos': {
        get: {
          summary: 'Los avisos de Comunidad del acudiente, del más nuevo al más viejo',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [ANTES_DE],
          responses: {
            '200': {
              description:
                'Avisos con su texto, los de sus `equipos` de familias en la primera página, `siguiente` para pedir más y `leidoEn` para marcarlos vistos',
            },
          },
        },
      },
      '/familia/avisos/sin-ver': {
        get: {
          summary: 'El número de la campana (hasta 10)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Cuántos no ha visto' } },
        },
      },
      '/familia/avisos/vistos': {
        post: {
          summary: 'Marca vistos los avisos que había hasta `hasta`',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          requestBody: AVISOS_VISTOS,
          responses: { '204': { description: 'Listo' } },
        },
      },
      '/familia/avisos/ajustes': {
        get: {
          summary: 'Qué avisos recibe por Telegram y si lo tiene conectado',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: {
            '200': {
              description:
                '`telegram.conectado`, `partido`, `dia` y `whatsapp` (`disponible`, `conectado`, `activo`, `partido`, `cobros`, `comunicados`, `anuncios`, `hayAnuncios`)',
            },
          },
        },
        put: {
          summary:
            'Prende o apaga los mensajes de Telegram y de WhatsApp; en Yako los avisos quedan siempre',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['partido', 'dia'],
            properties: {
              partido: { type: 'boolean' },
              dia: { type: 'boolean' },
              cobros: { type: 'boolean' },
              comunicados: { type: 'boolean' },
              whatsapp: {
                type: 'object',
                required: ['partido', 'cobros', 'comunicados'],
                properties: {
                  activo: { type: 'boolean' },
                  partido: { type: 'boolean' },
                  cobros: { type: 'boolean' },
                  comunicados: { type: 'boolean' },
                  anuncios: { type: 'boolean' },
                },
              },
            },
          }),
          responses: { '200': { description: 'Los ajustes guardados' } },
        },
      },
      '/familia/hijos/{personaId}/muro/autorizacion': {
        put: {
          summary:
            'La familia decide si su hijo aparece en el muro; si no, tampoco ven a los demás',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['autorizado'],
            properties: { autorizado: { type: 'boolean' } },
          }),
          responses: { '200': { description: 'Estado de la autorización' } },
        },
      },
      '/familia/hijos/{personaId}/acceso-jugador': {
        get: {
          summary: 'Si el hijo puede entrar a su propia vista y sus aparatos conectados',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: { '200': { description: 'Permiso y aparatos' } },
        },
        post: {
          summary: 'Autoriza el acceso del hijo y crea un enlace de un solo uso (15 minutos)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['autorizado'],
            properties: { autorizado: { type: 'boolean', const: true } },
          }),
          responses: {
            '201': { description: 'Token del enlace y su vencimiento; no se vuelve a mostrar' },
            '400': { description: 'Falta la autorización del acudiente' },
          },
        },
        delete: {
          summary: 'Quita todo el acceso del hijo y revoca la autorización',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: { '204': { description: 'Acceso quitado' } },
        },
      },
      '/familia/hijos/{personaId}/acceso-jugador/{accesoId}': {
        delete: {
          summary: 'Desconecta un aparato del hijo',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('accesoId')],
          responses: { '204': { description: 'Aparato desconectado' } },
        },
      },
      '/auth/jugador/vista': {
        post: {
          summary: 'De quién es el enlace del jugador, sin gastarlo',
          tags: ['Jugador'],
          requestBody: ENLACE_JUGADOR,
          responses: {
            '200': { description: 'Primer nombre, academia, equipo y nivel' },
            '404': { description: 'El enlace venció, ya se usó o no existe' },
          },
        },
      },
      '/auth/jugador': {
        post: {
          summary: 'Canjea el enlace por la sesión del niño en ese aparato (90 días)',
          tags: ['Jugador'],
          requestBody: ENLACE_JUGADOR,
          responses: {
            '200': { description: 'Token de la sesión del niño' },
            '404': { description: 'El enlace venció, ya se usó o no existe' },
          },
        },
      },
      '/jugador/yo': {
        get: {
          summary: 'Nombre, academia, equipos y foto del niño',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: { '200': { description: 'Datos del niño de la sesión' } },
        },
      },
      '/jugador/inicio': {
        get: {
          summary: 'Su ficha con promedios, lo que viene y su último partido',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: { '200': { description: 'Datos del niño de la sesión' } },
        },
      },
      '/jugador/partidos': {
        get: {
          summary: 'Sus partidos de la temporada con minutos y nota',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          parameters: [
            { name: 'temporada', in: 'query', required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Datos del niño de la sesión' } },
        },
      },
      '/jugador/partidos/{partidoId}': {
        get: {
          summary: 'Lo que hizo en un partido y los goles, sin nombres',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          parameters: [paramUuid('partidoId')],
          responses: { '200': { description: 'Datos del niño de la sesión' } },
        },
      },
      '/jugador/entrenos': {
        get: {
          summary: 'Entrenos de los próximos 14 días y asistencia',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: { '200': { description: 'Datos del niño de la sesión' } },
        },
      },
      '/jugador/insignias': {
        get: {
          summary: 'Su nivel, puntos, insignias e historial',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: { '200': { description: 'Datos del niño de la sesión' } },
        },
      },
      '/jugador/equipos/{equipoId}/muro': {
        get: {
          summary: 'El muro del equipo, para el niño',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          parameters: [paramUuid('equipoId'), ANTES_DE],
          responses: {
            '200': {
              description:
                'Publicaciones de la más reciente a la más vieja, con `siguiente` para pedir más',
            },
          },
        },
      },
      '/jugador/equipos/{equipoId}/muro/partidos/{partidoId}': {
        get: {
          summary: 'Lo que hizo cada niño en un partido, para el niño',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          parameters: [paramUuid('equipoId'), paramUuid('partidoId')],
          responses: {
            '200': {
              description:
                'El partido y un resumen por niño; en corrección no trae marcador ni resúmenes',
            },
          },
        },
      },
      '/jugador/equipos/{equipoId}/muro/jugadores/{jugadorId}': {
        get: {
          summary: 'El muro de un niño, para el niño',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId'), ANTES_DE],
          responses: { '200': { description: 'Sus publicaciones; 404 si no se puede ver' } },
        },
      },
      '/jugador/equipos/{equipoId}/muro/publicaciones/{publicacionId}/reaccion': {
        put: {
          summary: 'Pone, cambia o quita la reacción a una publicación',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          parameters: [paramUuid('equipoId'), paramUuid('publicacionId')],
          requestBody: REACCION,
          responses: {
            '200': { description: 'La reacción de quien mira' },
            '409': { description: 'El partido está en corrección' },
          },
        },
      },
      '/notificaciones': {
        get: {
          summary: 'En qué navegadores le suenan los avisos y por dónde los quiere',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          responses: {
            '200': {
              description:
                '`clave` para suscribir el navegador (`null` si están apagados) y `dispositivos`, con `yako`, `telegram` y `whatsapp`',
            },
          },
        },
        put: {
          summary: 'Escoge por dónde recibe los avisos; puede prender varios o ninguno',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            properties: {
              yako: { type: 'boolean' },
              telegram: { type: 'boolean' },
              whatsapp: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Los canales como quedaron' } },
        },
      },
      '/notificaciones/dispositivos': {
        post: {
          summary: 'Prende los avisos en este navegador',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody(SUSCRIPCION_PUSH),
          responses: {
            '201': { description: 'Los aparatos como quedaron' },
            '404': { description: 'Los avisos de Yako están apagados' },
          },
        },
        put: {
          summary: 'Al abrir Yako, pone al día la dirección del navegador',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            ...SUSCRIPCION_PUSH,
            // El service worker no sabe si Yako está instalado: sin `instalada` queda como estaba.
            required: ['endpoint', 'p256dh', 'auth'],
            properties: { ...SUSCRIPCION_PUSH.properties, anterior: { type: 'string' } },
          }),
          responses: {
            '200': { description: '`activo`: si ese navegador sigue siendo de esta persona' },
            '404': { description: 'Los avisos de Yako están apagados' },
          },
        },
      },
      '/notificaciones/dispositivos/{id}': {
        delete: {
          summary: 'Deja de avisar en ese aparato',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          responses: { '204': { description: 'Quitado' }, '404': { description: 'No es suyo' } },
        },
      },
      '/notificaciones/prueba': {
        post: {
          summary: 'Manda un aviso de prueba a todos sus aparatos',
          tags: ['Sesión'],
          security: SEGURIDAD_SESION,
          responses: {
            '200': { description: '`llegaron`: a cuántos salió' },
            '404': { description: 'Los avisos de Yako están apagados' },
            '429': { description: 'Acaba de pedir otra' },
          },
        },
      },
      '/jugador/notificaciones': {
        get: {
          summary: 'En qué navegadores le suenan los avisos',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: {
            '200': {
              description:
                '`clave` para suscribir el navegador (`null` si están apagados) y `dispositivos`',
            },
          },
        },
      },
      '/jugador/notificaciones/dispositivos': {
        post: {
          summary: 'Prende los avisos en este navegador',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          requestBody: jsonBody(SUSCRIPCION_PUSH),
          responses: {
            '201': { description: 'Los aparatos como quedaron' },
            '404': { description: 'Los avisos de Yako están apagados' },
          },
        },
        put: {
          summary: 'Al abrir Yako, pone al día la dirección del navegador',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          requestBody: jsonBody({
            ...SUSCRIPCION_PUSH,
            // El service worker no sabe si Yako está instalado: sin `instalada` queda como estaba.
            required: ['endpoint', 'p256dh', 'auth'],
            properties: { ...SUSCRIPCION_PUSH.properties, anterior: { type: 'string' } },
          }),
          responses: {
            '200': { description: '`activo`: si ese navegador sigue siendo de esta persona' },
            '404': { description: 'Los avisos de Yako están apagados' },
          },
        },
      },
      '/jugador/notificaciones/dispositivos/{id}': {
        delete: {
          summary: 'Deja de avisar en ese aparato',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          parameters: [paramUuid('id')],
          responses: { '204': { description: 'Quitado' }, '404': { description: 'No es suyo' } },
        },
      },
      '/jugador/notificaciones/prueba': {
        post: {
          summary: 'Manda un aviso de prueba a todos sus aparatos',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: {
            '200': { description: '`llegaron`: a cuántos salió' },
            '404': { description: 'Los avisos de Yako están apagados' },
            '429': { description: 'Acaba de pedir otra' },
          },
        },
      },
      '/jugador/avisos': {
        get: {
          summary: 'Los avisos de Comunidad del niño, del más nuevo al más viejo',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          parameters: [ANTES_DE],
          responses: {
            '200': {
              description:
                'Avisos con su texto, `siguiente` para pedir más y `leidoEn` para marcarlos vistos',
            },
          },
        },
      },
      '/jugador/avisos/sin-ver': {
        get: {
          summary: 'El número de la campana (hasta 10)',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: { '200': { description: 'Cuántos no ha visto' } },
        },
      },
      '/jugador/avisos/vistos': {
        post: {
          summary: 'Marca vistos los avisos que había hasta `hasta`',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          requestBody: AVISOS_VISTOS,
          responses: { '204': { description: 'Listo' } },
        },
      },
      '/jugador/foto': {
        get: {
          summary: 'La foto del niño',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: { '200': { description: 'Datos del niño de la sesión' } },
        },
      },
      '/jugador/salir': {
        post: {
          summary: 'Desconecta este aparato',
          tags: ['Jugador'],
          security: SEGURIDAD_JUGADOR,
          responses: { '204': { description: 'Aparato desconectado' } },
        },
      },
      '/equipos/{equipoId}/niveles': {
        get: {
          summary: 'Niveles del equipo con puntos, para el staff',
          tags: ['Insignias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Jugadores del nivel más alto al más bajo' } },
        },
      },
      '/equipos/{equipoId}/muro': {
        get: {
          summary: 'El muro del equipo, para el cuerpo técnico',
          tags: ['Muro'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), ANTES_DE],
          responses: {
            '200': {
              description:
                'Publicaciones de la más reciente a la más vieja, con `siguiente` para pedir más',
            },
          },
        },
      },
      '/equipos/{equipoId}/muro/partidos/{partidoId}': {
        get: {
          summary: 'Lo que hizo cada niño en un partido, para el cuerpo técnico',
          tags: ['Muro'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('partidoId')],
          responses: {
            '200': {
              description:
                'El partido y un resumen por niño; en corrección no trae marcador ni resúmenes',
            },
          },
        },
      },
      '/equipos/{equipoId}/muro/jugadores/{jugadorId}': {
        get: {
          summary: 'El muro de un niño, para el cuerpo técnico',
          tags: ['Muro'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId'), ANTES_DE],
          responses: { '200': { description: 'Sus publicaciones; 404 si no se puede ver' } },
        },
      },
      '/equipos/{equipoId}/muro/publicaciones/{publicacionId}/reaccion': {
        put: {
          summary: 'Pone, cambia o quita la reacción a una publicación',
          tags: ['Muro'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('publicacionId')],
          requestBody: REACCION,
          responses: {
            '200': { description: 'La reacción de quien mira' },
            '409': { description: 'El partido está en corrección' },
          },
        },
      },
      '/equipos/{equipoId}/muro/autorizaciones': {
        get: {
          summary: 'Quién aparece en el muro, quién falta y quién dijo que no',
          tags: ['Muro'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Un renglón por niño activo del equipo' } },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/muro/autorizacion': {
        post: {
          summary: 'Registra la autorización que el acudiente firmó en la matrícula',
          tags: ['Muro'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['firmadaPor', 'fechaFirma', 'confirmado'],
            properties: {
              firmadaPor: { type: 'string', minLength: 3, maxLength: 120 },
              fechaFirma: { type: 'string', format: 'date' },
              confirmado: { type: 'boolean', const: true },
            },
          }),
          responses: {
            '200': { description: 'Estado de la autorización' },
            '409': { description: 'La familia dijo que no' },
          },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/insignias': {
        get: {
          summary: 'Nivel, puntos, insignias e historial de un niño, para el staff',
          tags: ['Insignias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: { '200': { description: 'Uno por equipo, el mejor nivel primero' } },
        },
      },
      '/academias/{academiaId}/insignias/config': {
        get: {
          summary: 'Cuánto suma cada cosa, umbrales de los niveles y si las familias ven la lista',
          tags: ['Insignias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Configuración de insignias' } },
        },
        patch: {
          summary: 'Cambia los puntos, los umbrales o la lista de las familias (solo director)',
          tags: ['Insignias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody(CONFIG_INSIGNIAS),
          responses: { '200': { description: 'Configuración actualizada' } },
        },
      },
      '/academias/{academiaId}/insignias/config/simular': {
        post: {
          summary: 'Cuántos niños quedarían en cada nivel con esos ajustes, sin guardar',
          tags: ['Insignias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody(CONFIG_INSIGNIAS),
          responses: { '200': { description: 'Niños por nivel, hoy y con los cambios' } },
        },
      },
      '/familia/hijos/{personaId}/foto': {
        put: {
          summary: 'Actualiza o elimina la foto del hijo (exige autorización del padre)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['fotoUrl', 'autorizado'],
            properties: {
              fotoUrl: { type: ['string', 'null'], format: 'uri', maxLength: 500 },
              autorizado: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Foto actualizada' } },
        },
      },
      '/familia/hijos/{personaId}/foto/archivo': {
        post: {
          summary:
            'Sube una imagen binaria (JPG, PNG o WebP, máx. 5 MB) a Cloudflare R2 privado con autorización Ley 1581',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('personaId'),
            {
              name: 'autorizado',
              in: 'query',
              required: true,
              schema: { type: 'boolean' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'image/jpeg': { schema: { type: 'string', format: 'binary' } },
              'image/png': { schema: { type: 'string', format: 'binary' } },
              'image/webp': { schema: { type: 'string', format: 'binary' } },
            },
          },
          responses: {
            '201': { description: 'Foto almacenada en bucket privado R2' },
            '400': { description: 'Formato no soportado o sin autorización Ley 1581' },
            '413': { description: 'El archivo supera los 5 MB permitidos' },
            '503': { description: 'Almacenamiento R2 no configurado' },
          },
        },
      },
      '/personas/{personaId}/foto': {
        get: {
          summary:
            'Entrega autenticada de la foto de un menor guardada en R2 (familia, academia o invitado del equipo)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: {
            '200': { description: 'Bytes de la imagen autorizada' },
            '403': { description: 'Sin permiso para consultar la foto de este menor' },
            '404': { description: 'Foto no encontrada' },
          },
        },
      },
      '/familia/pagos': {
        get: {
          summary: 'Cuentas pendientes e historial de pagos de los hijos vinculados',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Pagos de la familia' } },
        },
      },
      '/familia/pagos/{pagoId}/comprobante': {
        get: {
          summary: 'Descarga el comprobante PDF de un pago de un hijo',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('pagoId')],
          responses: { '200': { description: 'PDF del comprobante' } },
        },
      },
      '/familia/hijos/{personaId}/paz-y-salvo': {
        get: {
          summary: 'Descarga el paz y salvo PDF de un hijo si está al día',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: {
            '200': { description: 'PDF del paz y salvo' },
            '409': { description: 'Tiene saldo vencido pendiente' },
          },
        },
      },
      '/familia/comunicados': {
        get: {
          summary: 'Comunicados relevantes para los equipos/sedes/categorías de los hijos',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: {
            '200': {
              description:
                '`comunicados`, y aparte los `anuncios`: todos si los tiene prendidos; si no, solo los que ya recibió',
            },
          },
        },
      },
      '/familia/anuncios/imagenes/{imagenId}': {
        get: {
          summary: 'La imagen de un anuncio que puede ver',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('imagenId')],
          responses: { '200': { description: 'La imagen' } },
        },
      },
      '/familia/autorizacion': {
        get: {
          summary: 'Estado de autorización Ley 1581 (preguntas cortas y encuestas) por hijo',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Estado de autorización por hijo' } },
        },
        put: {
          summary: 'Otorga o revoca autorización Ley 1581 para uno o todos los hijos vinculados',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['autorizado'],
            properties: {
              autorizado: { type: 'boolean' },
              personaId: { type: 'string', format: 'uuid' },
            },
          }),
          responses: { '200': { description: 'Autorización actualizada' } },
        },
      },
      '/familia/preguntas': {
        get: {
          summary:
            'Preguntas cortas, voz del niño y encuestas de salida pendientes para el panel de padres',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Preguntas y encuestas pendientes' } },
        },
      },
      '/familia/preguntas/{preguntaId}/responder': {
        post: {
          summary: 'Responde una pregunta corta o voz del niño desde el panel de padres',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('preguntaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['valorCodigo'],
            properties: {
              valorCodigo: { type: 'string', minLength: 1, maxLength: 40 },
              textoLibre: { type: ['string', 'null'], maxLength: 500 },
            },
          }),
          responses: { '201': { description: 'Respuesta guardada (con seguimiento opcional)' } },
        },
      },
      '/familia/encuestas-salida/{encuestaId}/responder': {
        post: {
          summary: 'Responde la encuesta de salida (motivo principal, disfrute y si volverían)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('encuestaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['motivoPrincipal', 'disfrute', 'volverian'],
            properties: {
              motivoPrincipal: { type: 'string', minLength: 1, maxLength: 40 },
              motivoOtro: { type: ['string', 'null'], maxLength: 400 },
              disfrute: { type: 'string', minLength: 1, maxLength: 40 },
              volverian: { type: 'string', minLength: 1, maxLength: 40 },
            },
          }),
          responses: { '201': { description: 'Encuesta de salida respondida' } },
        },
      },
      '/academias/{academiaId}/retencion/resumen': {
        get: {
          summary:
            'Conteo del semáforo de retención, alertas estructurales por equipo, voz del niño y motivos de retiro',
          tags: ['Retención'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Resumen de retención' } },
        },
      },
      '/academias/{academiaId}/retencion/familias': {
        get: {
          summary: 'Lista priorizada de familias por color y score de riesgo de salida',
          tags: ['Retención'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            {
              name: 'color',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['verde', 'amarillo', 'rojo'] },
            },
            {
              name: 'equipoId',
              in: 'query',
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
            {
              name: 'sedeId',
              in: 'query',
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: { '200': { description: 'Familias evaluadas' } },
        },
      },
      '/academias/{academiaId}/retencion/familias/{semaforoId}': {
        get: {
          summary:
            'Detalle de una familia: hijos, señales por pilar, respuestas recientes e historial de seguimientos',
          tags: ['Retención'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('semaforoId')],
          responses: { '200': { description: 'Detalle de retención de la familia' } },
        },
      },
      '/academias/{academiaId}/retencion/familias/{semaforoId}/seguimientos': {
        post: {
          summary:
            'Registra "Hablé con la familia" con una nota corta y apaga el re-aviso por 30 días',
          tags: ['Retención'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('semaforoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['nota'],
            properties: {
              nota: { type: 'string', minLength: 2, maxLength: 500 },
            },
          }),
          responses: { '201': { description: 'Seguimiento registrado' } },
        },
      },
      '/academias/{academiaId}/retencion/recalcular': {
        post: {
          summary:
            'Recalcula inmediatamente el semáforo de retención de la academia sin enviar avisos',
          tags: ['Retención'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '201': { description: 'Resultado del recálculo' } },
        },
      },
      '/academias/{academiaId}/retencion/configuracion': {
        get: {
          summary: 'Obtiene la configuración de retención y umbrales del semáforo de la academia',
          tags: ['Retención'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Configuración de retención' } },
        },
        put: {
          summary: 'Actualiza límites, toggles y umbrales de retención de la academia',
          tags: ['Retención'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              activo: { type: 'boolean' },
              maxPreguntasMes: { type: 'integer', minimum: 0, maximum: 10 },
              vozNinoActiva: { type: 'boolean' },
              encuestaSalidaActiva: { type: 'boolean' },
              entrenadorVeRespuestas: { type: 'boolean' },
              diasMoraAlerta: { type: 'integer', minimum: 1, maximum: 90 },
              pctAsistenciaAlerta: { type: 'integer', minimum: 10, maximum: 95 },
              partidosSinMinutosAlerta: { type: 'integer', minimum: 1, maximum: 15 },
            },
          }),
          responses: { '200': { description: 'Configuración actualizada' } },
        },
      },
      '/torneos': {
        get: {
          summary: 'Torneos donde el usuario es organizador o staff',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'OK' } },
        },
        post: {
          summary:
            'Crea un torneo (paso 1); con desdeTorneoId copia sedes, categorías y formatos, nunca fechas ni equipos; con desdePlantillaId las categorías sin formato arrancan el paso 3 con esa plantilla',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre'],
            properties: {
              academiaId: { type: 'string', format: 'uuid' },
              organizadorId: { type: 'string', format: 'uuid' },
              desdeTorneoId: { type: 'string', format: 'uuid' },
              desdePlantillaId: {
                type: 'string',
                format: 'uuid',
                description:
                  'Plantilla propia del mismo dueño; no se envía junto con desdeTorneoId',
              },
              nombre: { type: 'string' },
              descripcion: { type: 'string' },
              fechaInicio: { type: 'string', format: 'date' },
              fechaFin: { type: 'string', format: 'date' },
              diasJuego: {
                type: 'array',
                description: 'Días en que se juega; estiman las fechas disponibles del formato',
                items: {
                  type: 'string',
                  enum: ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'],
                },
              },
              reglamento: { type: 'string' },
              premiacion: { type: 'string' },
              instruccionesPago: { type: 'string' },
              inscripcionAbierta: { type: 'boolean' },
            },
          }),
          responses: {
            '201': { description: 'Torneo creado' },
            '404': { description: 'Sin permiso sobre la academia u organizador' },
          },
        },
      },
      '/torneos/{id}': {
        get: {
          summary:
            'Torneo con categorías (confirmados y pendientes), sedes y canchas y el rol del usuario',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          responses: { '200': { description: 'OK' } },
        },
        patch: {
          summary: 'Edita los datos del torneo o lo cancela (organizador)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              nombre: { type: 'string' },
              descripcion: { type: 'string' },
              fechaInicio: { type: 'string', format: 'date' },
              fechaFin: { type: 'string', format: 'date' },
              diasJuego: {
                type: 'array',
                description: 'Días en que se juega; estiman las fechas disponibles del formato',
                items: {
                  type: 'string',
                  enum: ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'],
                },
              },
              reglamento: { type: 'string' },
              premiacion: { type: 'string' },
              instruccionesPago: { type: 'string' },
              inscripcionAbierta: { type: 'boolean' },
              paginaPublica: { type: 'boolean' },
              estado: { type: 'string', enum: ['borrador', 'inscripcion', 'cancelado'] },
              plantillaId: {
                type: 'string',
                format: 'uuid',
                nullable: true,
                description: 'Plantilla del torneo para el paso 3; null la quita',
              },
            },
          }),
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/sedes-canchas': {
        post: {
          summary: 'Agrega una sede con sus canchas (staff)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          requestBody: jsonBody({
            type: 'object',
            required: ['sede', 'canchas'],
            properties: {
              sede: { type: 'string' },
              direccion: { type: 'string' },
              canchas: { type: 'array', items: { type: 'string' } },
            },
          }),
          responses: { '201': { description: 'Canchas creadas' } },
        },
      },
      '/torneos/{id}/sedes-canchas/{canchaId}': {
        delete: {
          summary: 'Quita una cancha (staff)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('canchaId')],
          responses: { '204': { description: 'Quitada' } },
        },
        patch: {
          summary: 'Días y franjas en que se puede jugar en la cancha (staff, paso 4)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('canchaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['disponibilidad'],
            properties: { disponibilidad: FRANJAS },
          }),
          responses: { '200': { description: 'OK' }, '400': { description: 'Franja inválida' } },
        },
      },
      '/torneos/{id}/calendario/generar': {
        post: {
          summary:
            'Genera grupos y partidos (llaves incluidas) de las categorías con formato y los agenda en las canchas (staff)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              categoriaIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
              duracionMinutos: { type: 'integer', minimum: 15, maximum: 240 },
              disponibilidad: FRANJAS,
              fechasPorDia: {
                type: 'integer',
                minimum: 1,
                maximum: 4,
                description:
                  'Fechas del torneo por día de juego (2 = dos partidos por equipo el mismo día)',
              },
            },
          }),
          responses: {
            '200': { description: 'El calendario (como GET /calendario)' },
            '400': { description: 'Sin fechas del torneo o sin formato' },
            '409': { description: 'Ya publicado, o el reparto manual quedó desactualizado' },
          },
        },
      },
      '/torneos/{id}/calendario': {
        get: {
          summary:
            'La grilla: partidos por fecha, cancha y hora, los sin programar y los choques (planillero)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            {
              name: 'fecha',
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'date' },
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/calendario/publicar': {
        post: {
          summary:
            'Publica el calendario: cada equipo de Yako recibe sus partidos y un aviso (staff)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              categoriaIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
            },
          }),
          responses: { '200': { description: 'Cuántas fases, partidos y filas de equipos' } },
        },
      },
      '/torneos/{id}/partidos/{pid}': {
        patch: {
          summary:
            'Mueve un partido (o lo deja sin programar con las tres en nulo); responde los choques. Si está publicado, avisa a los equipos',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('pid')],
          requestBody: jsonBody({
            type: 'object',
            required: ['fecha', 'hora', 'canchaId'],
            properties: {
              fecha: { type: ['string', 'null'], format: 'date' },
              hora: { type: ['string', 'null'], pattern: '^\\d{2}:\\d{2}$' },
              canchaId: { type: ['string', 'null'], format: 'uuid' },
            },
          }),
          responses: {
            '200': { description: 'El partido y sus choques' },
            '409': { description: 'Ya se jugó' },
          },
        },
      },
      '/torneos/{id}/categorias': {
        post: {
          summary: 'Crea una categoría; el valor de inscripción lo fija el organizador',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre'],
            properties: {
              nombre: { type: 'string' },
              anioNacimientoDesde: { type: 'integer' },
              anioNacimientoHasta: { type: 'integer' },
              cupo: { type: 'integer', minimum: 2 },
              valorInscripcion: { type: 'integer', minimum: 0 },
              cantidadTiempos: { type: 'integer' },
              minutosPorTiempo: { type: 'integer' },
              soloAlDia: { type: 'boolean' },
            },
          }),
          responses: { '201': { description: 'Categoría creada' } },
        },
      },
      '/torneos/{id}/categorias/{cid}': {
        patch: {
          summary: 'Edita una categoría: cupo, "solo al día", cerrar la inscripción, paso actual',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('cid')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              nombre: { type: 'string' },
              anioNacimientoDesde: { type: 'integer' },
              anioNacimientoHasta: { type: 'integer' },
              cupo: { type: 'integer', minimum: 2 },
              valorInscripcion: { type: 'integer', minimum: 0 },
              cantidadTiempos: { type: 'integer' },
              minutosPorTiempo: { type: 'integer' },
              soloAlDia: { type: 'boolean' },
              inscripcionCerrada: { type: 'boolean' },
              pasoActual: { type: 'integer', minimum: 1, maximum: 4 },
            },
          }),
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/invitaciones': {
        post: {
          summary:
            'Invita uno o varios equipos (paso 2); devuelve el enlace personal y el mensaje para WhatsApp y correo',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          requestBody: jsonBody({
            type: 'object',
            required: ['equipos'],
            properties: {
              equipos: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['nombreEquipo', 'categoriaIds'],
                  properties: {
                    nombreEquipo: { type: 'string' },
                    academiaId: { type: 'string', format: 'uuid' },
                    equipoId: {
                      type: 'string',
                      format: 'uuid',
                      description:
                        'Equipo de la academia organizadora: entra vinculado y confirmado (si hay cupo y no exige pago), sin invitación que responder',
                    },
                    categoriaIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
                    contactoNombre: { type: 'string' },
                    contactoCelular: { type: 'string' },
                    contactoCorreo: { type: 'string', format: 'email' },
                  },
                },
              },
            },
          }),
          responses: { '201': { description: 'Invitaciones creadas' } },
        },
      },
      '/torneos/{id}/invitaciones/{inv}': {
        patch: {
          summary: 'Edita el equipo o el contacto de una invitación',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('inv')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              nombreEquipo: { type: 'string' },
              contactoNombre: { type: 'string' },
              contactoCelular: { type: 'string' },
              contactoCorreo: { type: 'string', format: 'email' },
            },
          }),
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/invitaciones/{inv}/compartir': {
        get: {
          summary: 'Mensaje listo para compartir por WhatsApp (wa.me) o correo (mailto)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('inv')],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneo-invitaciones/{token}': {
        get: {
          summary:
            'Enlace personal de la invitación, sin ingreso: datos del paso 1; la marca como vista',
          tags: ['Campeonatos'],
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Invitación' }, '404': { description: 'No existe' } },
        },
      },
      '/torneo-invitaciones/{token}/equipos': {
        get: {
          summary:
            'Con sesión de admin de la academia invitada: sus categorías y los equipos de Yako que puede elegir',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'OK' }, '403': { description: 'Otra academia' } },
        },
        post: {
          summary:
            'Elige con qué equipos juega cada categoría, con nombre propio; los extra quedan como inscripciones pendientes',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          requestBody: jsonBody({
            type: 'object',
            required: ['categorias'],
            properties: {
              categorias: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['categoriaId', 'equipos'],
                  properties: {
                    categoriaId: { type: 'string', format: 'uuid' },
                    equipos: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['equipoId', 'nombre'],
                        properties: {
                          equipoId: { type: 'string', format: 'uuid' },
                          nombre: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
          responses: {
            '200': { description: 'Lo que devuelve el GET' },
            '409': { description: 'Equipo ya inscrito o inscripción cerrada' },
          },
        },
      },
      '/torneo-invitaciones/{token}/responder': {
        post: {
          summary: 'Acepta o rechaza la invitación (confirmar lo hace el organizador)',
          tags: ['Campeonatos'],
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          requestBody: jsonBody({
            type: 'object',
            required: ['aceptar'],
            properties: { aceptar: { type: 'boolean' } },
          }),
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/inscripciones': {
        get: {
          summary: 'Lista del paso 2: estado de la invitación, confirmación, pagado y saldo',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            {
              name: 'categoriaId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string' },
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/inscripciones/{iid}': {
        patch: {
          summary:
            'Confirma, marca no participa, retira o siembra un equipo (respeta cupo y "solo al día")',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('iid')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              estado: {
                type: 'string',
                enum: ['pendiente', 'confirmada', 'no_participa', 'retirada', 'descalificada'],
              },
              siembra: { type: 'integer' },
            },
          }),
          responses: {
            '200': { description: 'Actualizada' },
            '409': { description: 'Cupo completo o falta el pago' },
          },
        },
      },
      '/academias/{academiaId}/torneos/invitaciones': {
        get: {
          summary:
            'Invitaciones de otros organizadores que la academia aún debe responder (motivo responder) o en las que falta elegir el equipo de Yako (motivo elegir_equipos). Solo administradores; lleva el enlace personal',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: {
            '200': { description: 'Invitaciones pendientes, por fecha de inicio del torneo' },
            '403': { description: 'No es administrador de la academia' },
          },
        },
      },
      '/torneos/{id}/inscripciones/{iid}/equipo': {
        put: {
          summary:
            'La academia organizadora vincula uno de sus equipos a una inscripción suya sin equipo; lleva al equipo los partidos ya publicados',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('iid')],
          requestBody: jsonBody({
            type: 'object',
            required: ['equipoId'],
            properties: { equipoId: { type: 'string', format: 'uuid' } },
          }),
          responses: {
            '200': { description: 'Vinculada; devuelve cuántos partidos se crearon en el equipo' },
            '404': { description: 'Inscripción de otra academia o equipo ajeno' },
            '409': { description: 'Ya tiene otro equipo o el equipo ya juega en la categoría' },
          },
        },
      },
      '/torneos/{id}/inscripciones/{iid}/pagos': {
        get: {
          summary: 'Abonos de la inscripción',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('iid')],
          responses: { '200': { description: 'OK' } },
        },
        post: {
          summary: 'Registra un abono a la inscripción (organizador, pago manual)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('iid')],
          requestBody: jsonBody({
            type: 'object',
            required: ['valor', 'medio'],
            properties: {
              valor: { type: 'integer', minimum: 1 },
              medio: { type: 'string', enum: ['efectivo', 'transferencia', 'otro'] },
              pagadoEn: { type: 'string', format: 'date' },
              nota: { type: 'string' },
            },
          }),
          responses: { '201': { description: 'Abono registrado' } },
        },
      },
      '/torneos/{id}/inscripciones/{iid}/pagos/{pagoId}': {
        delete: {
          summary: 'Anula un abono (organizador)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('iid'), paramUuid('pagoId')],
          responses: { '204': { description: 'Anulado' } },
        },
      },
      '/torneos/{id}/codigos': {
        post: {
          summary: 'Código YAKO-XXXXXX: enlace abierto (equipo), staff o planillero (organizador)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          requestBody: jsonBody({
            type: 'object',
            required: ['proposito'],
            properties: {
              proposito: { type: 'string', enum: ['equipo', 'staff', 'planillero'] },
              categoriaId: { type: 'string', format: 'uuid' },
              usosMaximos: { type: 'integer' },
            },
          }),
          responses: { '201': { description: 'Código creado' } },
        },
      },
      '/torneos/canjear': {
        post: {
          summary:
            'Canjea un código: suma staff o planillero, o inscribe un equipo por el enlace abierto',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['codigo'],
            properties: {
              codigo: { type: 'string' },
              equipoId: { type: 'string', format: 'uuid' },
              nuevaAcademia: {
                type: 'object',
                required: ['nombreAcademia', 'nombreEquipo'],
                properties: {
                  nombreAcademia: { type: 'string' },
                  nombreEquipo: { type: 'string' },
                  cantidadTiempos: { type: 'integer' },
                  minutosPorTiempo: { type: 'integer' },
                },
              },
              categoriaIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
            },
          }),
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/categorias/{cid}/sugerencia': {
        get: {
          summary: 'Sugerencia de formato con alternativas y el esquema de cada una (paso 3)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            paramUuid('cid'),
            { name: 'fechas', in: 'query' as const, required: false, schema: { type: 'integer' } },
            {
              name: 'partidosPorFecha',
              in: 'query' as const,
              required: false,
              schema: { type: 'integer' },
            },
            { name: 'sorteo', in: 'query' as const, required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/categorias/{cid}/fases': {
        get: {
          summary:
            'Formato guardado de la categoría, su esquema, el reparto en grupos y el aviso si cambiaron los confirmados',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            paramUuid('cid'),
            { name: 'sorteo', in: 'query' as const, required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'OK' } },
        },
        put: {
          summary: 'Guarda el formato (respuestas del paso 3) como fases en borrador',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('cid')],
          requestBody: jsonBody({
            type: 'object',
            required: ['formato'],
            properties: { formato: { type: 'object' }, sorteo: { type: 'integer' } },
          }),
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/categorias/{cid}/aplicar-plantilla': {
        post: {
          summary: 'Aplica una plantilla propia a la categoría y la deja en el paso 3',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('cid')],
          requestBody: jsonBody({
            type: 'object',
            required: ['plantillaId'],
            properties: { plantillaId: { type: 'string', format: 'uuid' } },
          }),
          responses: { '201': { description: 'Formato aplicado' } },
        },
      },
      '/torneo-plantillas': {
        get: {
          summary: 'Tus plantillas (de la academia o del organizador)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            {
              name: 'academiaId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string' },
            },
            {
              name: 'organizadorId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string' },
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
        post: {
          summary:
            'Guarda una plantilla: reglas o el formato de una categoría; opcionalmente la aplica a otras',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre'],
            properties: {
              academiaId: { type: 'string', format: 'uuid' },
              organizadorId: { type: 'string', format: 'uuid' },
              nombre: { type: 'string' },
              config: { type: 'object' },
              torneoId: { type: 'string', format: 'uuid' },
              categoriaId: { type: 'string', format: 'uuid' },
              aplicarA: { type: 'array', items: { type: 'string', format: 'uuid' } },
            },
          }),
          responses: { '201': { description: 'Plantilla creada' } },
        },
      },
      '/torneo-plantillas/{tid}': {
        patch: {
          summary: 'Renombra o cambia las reglas de una plantilla',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('tid')],
          requestBody: jsonBody({
            type: 'object',
            properties: { nombre: { type: 'string' }, config: { type: 'object' } },
          }),
          responses: { '200': { description: 'OK' } },
        },
        delete: {
          summary: 'Borra una plantilla',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('tid')],
          responses: { '204': { description: 'Borrada' } },
        },
      },
      '/torneos/{id}/por-aprobar': {
        get: {
          summary: 'Cola de partidos por aprobar y en reclamo con versiones lado a lado (staff)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            {
              name: 'categoriaId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneo-partidos/{pid}/planilla': {
        post: {
          summary: 'Carga o actualiza la planilla del planillero para un partido del torneo',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('pid')],
          requestBody: jsonBody({
            type: 'object',
            required: ['golesLocal', 'golesVisitante'],
            properties: {
              golesLocal: { type: 'integer' },
              golesVisitante: { type: 'integer' },
              eventos: { type: 'array', items: { type: 'object' } },
            },
          }),
          responses: {
            '200': { description: 'Planilla guardada' },
            '400': { description: 'Eventos inválidos' },
            '403': { description: 'Partido fuera de las canchas asignadas al planillero' },
            '409': { description: 'Partido ya oficializado o sin equipos definidos' },
          },
        },
      },
      '/torneo-partidos/{pid}/aprobar': {
        post: {
          summary: 'Aprueba una planilla (fuente) o un marcador oficial corregido (staff)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('pid')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              fuente: { type: 'string', enum: ['local', 'visitante', 'planillero'] },
              golesLocal: { type: 'integer' },
              golesVisitante: { type: 'integer' },
              penalesLocal: { type: ['integer', 'null'] },
              penalesVisitante: { type: ['integer', 'null'] },
              eventos: { type: 'array', items: { type: 'object' } },
            },
          }),
          responses: {
            '200': { description: 'Resultado oficial aprobado' },
            '400': { description: 'Combinación inválida de fuente/marcador o penales' },
            '409': { description: 'Partido ya aprobado por otro usuario' },
          },
        },
      },
      '/torneo-partidos/{pid}/walkover': {
        post: {
          summary:
            'Declara walkover en un partido del torneo (cuenta en tabla, no en goleadores/valla)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('pid')],
          requestBody: jsonBody({
            type: 'object',
            required: ['ganador'],
            properties: {
              ganador: { type: 'string', enum: ['local', 'visitante'] },
              golesGanador: { type: 'integer' },
              golesPerdedor: { type: 'integer' },
            },
          }),
          responses: {
            '200': { description: 'Walkover aprobado' },
            '400': { description: 'Marcador de walkover inválido' },
            '409': { description: 'Partido ya aprobado' },
          },
        },
      },
      '/torneo-partidos/{pid}/reclamos': {
        post: {
          summary: 'Reclama un resultado aprobado dentro de las 48 horas (academia participante)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('pid')],
          requestBody: jsonBody({
            type: 'object',
            required: ['motivo'],
            properties: { motivo: { type: 'string' } },
          }),
          responses: {
            '200': { description: 'Reclamo registrado; vuelve a la cola' },
            '403': { description: 'Solo admins de academias participantes pueden reclamar' },
            '409': { description: 'Fuera del plazo de 48h o reclamo ya abierto' },
          },
        },
      },
      '/torneos/{id}/tabla': {
        get: {
          summary: 'Tabla de posiciones por categoría y grupo con desempates configurados',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            {
              name: 'categoriaId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/goleadores': {
        get: {
          summary:
            'Goleadores del torneo por categoría (excluye walkovers, nombres cortos Ley 1581)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            {
              name: 'categoriaId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/valla': {
        get: {
          summary:
            'Valla menos vencida y figura de la fecha/torneo por categoría (excluye walkovers)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            {
              name: 'categoriaId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/torneos/{id}/categorias/{cid}/cerrar-grupos': {
        post: {
          summary:
            'Cierra la fase de grupos (todos los partidos aprobados) y llena los cruces reales de cada copa (staff)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('cid')],
          responses: {
            '200': { description: 'Grupos cerrados y clasificados asignados a las llaves' },
            '400': { description: 'La categoría no tiene fase de grupos' },
            '409': { description: 'Faltan partidos de grupos por aprobar o ya estaba cerrada' },
          },
        },
      },
      '/torneos/{id}/llaves': {
        get: {
          summary:
            'Cuadro en vivo de llaves por categoría y copa (estado de grupos, rondas, cruces, penales y ganador)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('id'),
            {
              name: 'categoriaId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/academias/{academiaId}/estado-invitada': {
        get: {
          summary:
            'Estado del ciclo de academia invitada (prueba completa 30d, plan invitado, cierre o historial)',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/academias/{academiaId}/activar-yako': {
        post: {
          summary:
            'Activa Yako para una academia invitada: pasa a período de gracia normal y activa el referido del torneo',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: {
            '200': { description: 'Academia activada en período de gracia' },
            '409': { description: 'La academia ya tenía Yako activado' },
          },
        },
      },
      '/torneo-invitaciones/{token}/unirse-invitada': {
        post: {
          summary:
            'Crea una academia en estado invitada y su equipo inicial al aceptar una invitación personal de torneo',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          requestBody: jsonBody({
            type: 'object',
            required: ['nombreAcademia'],
            properties: {
              nombreAcademia: { type: 'string' },
              nombreEquipo: { type: 'string' },
              cantidadTiempos: { type: 'integer' },
              minutosPorTiempo: { type: 'integer' },
            },
          }),
          responses: { '201': { description: 'Academia invitada creada e invitación vinculada' } },
        },
      },
      '/organizadores': {
        post: {
          summary: 'Crea una cuenta de organizador aliado (sin academia) y vincula al usuario',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre'],
            properties: {
              nombre: { type: 'string' },
              celular: { type: 'string', nullable: true },
              correo: { type: 'string', nullable: true },
            },
          }),
          responses: { '201': { description: 'Cuenta de organizador creada' } },
        },
      },
      '/organizadores/{id}/aliado': {
        get: {
          summary:
            'Panel del organizador aliado: créditos, torneos con progreso hacia torneo gratis, referidas y movimientos',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id')],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/organizadores/{id}/torneos/{torneoId}/canjear-creditos': {
        post: {
          summary: 'Canjea créditos acumulados del organizador para pagar un torneo pendiente',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('torneoId')],
          responses: {
            '200': { description: 'Torneo cubierto con créditos' },
            '409': { description: 'Sin créditos suficientes o torneo ya cubierto/gratis' },
          },
        },
      },
      '/torneos/{id}/inscripciones/{iid}/pagos/{pagoId}/comprobante': {
        get: {
          summary: 'Comprobante PDF de un pago o abono de inscripción de torneo',
          tags: ['Campeonatos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('id'), paramUuid('iid'), paramUuid('pagoId')],
          responses: {
            '200': { description: 'PDF del comprobante de inscripción' },
            '404': { description: 'Comprobante no encontrado' },
          },
        },
      },
      '/torneos-publicos/{slug}': {
        get: {
          summary:
            'Página pública del campeonato sin ingreso: tabla, goleadores (Ley 1581), valla, esquema y calendario oficial',
          tags: ['Campeonatos'],
          parameters: [
            { name: 'slug', in: 'path' as const, required: true, schema: { type: 'string' } },
            {
              name: 'categoriaId',
              in: 'query' as const,
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: {
            '200': { description: 'Vista pública del torneo' },
            '404': { description: 'Torneo no encontrado o página pública apagada' },
          },
        },
      },
      '/sitio/plan': {
        get: {
          summary: 'Valores vigentes de Yako para sus páginas públicas (sin sesión)',
          tags: ['Sitio'],
          responses: {
            '200': {
              description:
                'Precio por niño, tramos y reparto con las familias, días de prueba y día de pago',
            },
          },
        },
      },
      '/sitio/municipios': {
        get: {
          summary: 'Municipios de Colombia con su código DANE y su departamento (sin sesión)',
          tags: ['Sitio'],
          responses: { '200': { description: 'La lista completa' } },
        },
      },
      '/sitio/academias': {
        post: {
          summary: 'Pide crear una academia; nace al confirmar en el chat (sin sesión)',
          tags: ['Sitio'],
          requestBody: jsonBody({
            type: 'object',
            required: ['academia', 'ciudad', 'nombre', 'celular', 'terminos'],
            properties: {
              ...CAMPOS_ACADEMIA,
              nombre: { type: 'string', minLength: 2, maxLength: 80 },
              canal: { type: 'string', enum: ['telegram', 'whatsapp'], default: 'whatsapp' },
            },
          }),
          responses: {
            '201': { description: 'Intento de ingreso, con el enlace al chat' },
            '400': { description: 'Falta un dato o no es válido' },
            '409': { description: 'Los términos cambiaron' },
            '429': { description: 'Demasiadas en la última hora con ese celular' },
          },
        },
      },
      '/sitio/academias/{intentoId}': {
        get: {
          summary: 'Qué pasó al confirmar: `creada`, `ya_dirige`, `prueba_usada` o `usa_telegram`',
          tags: ['Sitio'],
          parameters: [
            {
              name: 'intentoId',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
            { name: 'x-auth-secreto', in: 'header', required: true, schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Resultado y academia; `null` mientras no confirme' },
            '404': { description: 'No existe o el secreto no es el suyo' },
          },
        },
        delete: {
          summary: 'Anula la que falta confirmar, para corregirla o cambiar de chat',
          tags: ['Sitio'],
          parameters: [
            {
              name: 'intentoId',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
            { name: 'x-auth-secreto', in: 'header', required: true, schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'En qué quedó: `aprobado` si alcanzó a confirmarla' },
            '404': { description: 'No existe o el secreto no es el suyo' },
          },
        },
      },
      '/sitio/familias/plan': {
        get: {
          summary: 'Días gratis y precios de los planes de familia (sin sesión)',
          tags: ['Sitio'],
          responses: { '200': { description: 'Listo' } },
        },
      },
      '/sitio/equipos/{codigo}': {
        get: {
          summary: 'De qué equipo es un código y quién invita; ningún niño (sin sesión)',
          tags: ['Sitio'],
          parameters: [{ name: 'codigo', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Equipo, quién invita y planes' },
            '404': { description: 'El código no existe o ya lo cambiaron' },
          },
        },
      },
      '/sitio/familias': {
        post: {
          summary: 'Pide crear un equipo de familias; nace al confirmar en el chat (sin sesión)',
          tags: ['Sitio'],
          requestBody: jsonBody({
            type: 'object',
            required: ['equipo', 'tiempos', 'minutos', 'nino', 'nombre', 'celular', 'terminos'],
            properties: {
              equipo: { type: 'string' },
              tiempos: { type: 'integer' },
              minutos: { type: 'integer' },
              nino: { type: 'string' },
              dorsal: { type: ['integer', 'null'], minimum: 0, maximum: 99 },
              terminos: { type: 'string' },
              nombre: { type: 'string' },
              celular: { type: 'string' },
              canal: { type: 'string', enum: ['telegram', 'whatsapp'], default: 'whatsapp' },
            },
          }),
          responses: {
            '201': { description: 'Intento de ingreso, con el enlace al chat' },
            '409': { description: 'Los términos cambiaron' },
            '429': { description: 'Demasiadas en la última hora con ese celular' },
          },
        },
      },
      '/sitio/familias/codigo': {
        post: {
          summary:
            'Pide entrar con el código de un equipo; la cuenta nace al confirmar en el chat (sin sesión)',
          tags: ['Sitio'],
          requestBody: jsonBody({
            type: 'object',
            required: ['codigo', 'nombre', 'celular', 'terminos'],
            properties: {
              codigo: { type: 'string' },
              nombre: { type: 'string' },
              celular: { type: 'string' },
              terminos: { type: 'string' },
              canal: { type: 'string', enum: ['telegram', 'whatsapp'], default: 'whatsapp' },
            },
          }),
          responses: {
            '201': { description: 'Intento de ingreso, con el enlace al chat' },
            '404': { description: 'El código no existe o ya lo cambiaron' },
            '409': { description: 'Los términos cambiaron' },
            '429': { description: 'Demasiadas en la última hora con ese celular' },
          },
        },
      },
      '/sitio/familias/{intentoId}': {
        get: {
          summary: 'Qué pasó al confirmar: `lista` o `usa_telegram`',
          tags: ['Sitio'],
          parameters: [
            paramUuid('intentoId'),
            { name: 'x-auth-secreto', in: 'header', required: true, schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Resultado, equipo y código; `null` mientras no confirme' },
            '404': { description: 'No existe o el secreto no es el suyo' },
          },
        },
        delete: {
          summary: 'Anula la que falta confirmar',
          tags: ['Sitio'],
          parameters: [
            paramUuid('intentoId'),
            { name: 'x-auth-secreto', in: 'header', required: true, schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'En qué quedó' },
            '404': { description: 'No existe o el secreto no es el suyo' },
          },
        },
      },
      '/familias/equipos': {
        get: {
          summary: 'Mis equipos de familias y mis solicitudes',
          tags: ['Equipos de familias'],
          responses: { '200': { description: 'Listo' } },
        },
        post: {
          summary: 'Crea un equipo para quien ya entró',
          tags: ['Equipos de familias'],
          requestBody: jsonBody({
            type: 'object',
            required: ['equipo', 'tiempos', 'minutos', 'nino', 'terminos'],
            properties: {
              equipo: { type: 'string' },
              tiempos: { type: 'integer' },
              minutos: { type: 'integer' },
              nino: { type: 'string' },
              dorsal: { type: ['integer', 'null'], minimum: 0, maximum: 99 },
              terminos: { type: 'string' },
            },
          }),
          responses: {
            '201': { description: 'Equipo creado' },
            '409': { description: 'Los términos cambiaron, o ya tiene todos los que puede' },
          },
        },
      },
      '/familias/equipos/{equipoId}': {
        get: {
          summary: 'La lista y el estado del equipo. Con plan Jugador, solo su hijo',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          responses: {
            '200': { description: 'Equipo' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
        patch: {
          summary: 'Cambia el nombre y el formato',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['equipo', 'tiempos', 'minutos'],
            properties: {
              equipo: { type: 'string' },
              tiempos: { type: 'integer' },
              minutos: { type: 'integer' },
            },
          }),
          responses: {
            '200': { description: 'Equipo' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/ninos': {
        post: {
          summary: 'Agrega un niño, con el nombre como lo conozca',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre'],
            properties: {
              nombre: { type: 'string' },
              dorsal: { type: ['integer', 'null'], minimum: 0, maximum: 99 },
            },
          }),
          responses: {
            '201': { description: 'Agregado' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
            '409': { description: 'Ese número ya lo tiene otro, o el equipo está lleno' },
          },
        },
      },
      '/familias/equipos/{equipoId}/ninos/{jugadorId}': {
        patch: {
          summary: 'Corrige un niño: su familia, o el dueño si no tiene',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId')],
          requestBody: jsonBody({
            type: 'object',
            required: [],
            properties: {
              nombre: { type: 'string' },
              dorsal: { type: ['integer', 'null'], minimum: 0, maximum: 99 },
              posicion: { type: ['string', 'null'] },
              mostrarAlEquipo: { type: 'boolean' },
            },
          }),
          responses: {
            '204': { description: 'Guardado' },
            '403': { description: 'Eso lo decide su familia' },
          },
        },
        delete: {
          summary:
            'Lo saca. Si es su familia, no queda ni el nombre y sus goles quedan como «Gol del equipo»',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId')],
          responses: {
            '204': { description: 'Sacado' },
            '409': { description: 'Tiene familia en Yako: hay que quitarla primero' },
          },
        },
      },
      '/familias/equipos/{equipoId}/ninos/{jugadorId}/cifras': {
        get: {
          summary: 'Lo de un niño, partido por partido',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId')],
          responses: {
            '200': { description: 'Totales y partidos' },
            '404': { description: 'No existe, o con su plan no lo puede ver' },
          },
        },
      },
      '/familias/equipos/{equipoId}/familias/{familiaId}': {
        delete: {
          summary: 'El dueño quita a la persona que confirmó por error; el otro acudiente sigue',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('familiaId')],
          responses: {
            '204': { description: 'Quitada' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/ninos/{jugadorId}/mi-familia': {
        delete: {
          summary: 'Salir del equipo; lo que anotó se queda',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId')],
          responses: {
            '204': { description: 'Salió' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/plan': {
        put: {
          summary: 'Cambia el plan de un hijo',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['jugadorId', 'plan'],
            properties: {
              jugadorId: idJson,
              plan: { type: 'string', enum: ['jugador', 'equipo'] },
            },
          }),
          responses: {
            '204': { description: 'Cambiado' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/codigo': {
        get: {
          summary: 'El código para compartir; `null` si está apagado y no es el dueño',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Listo' } },
        },
        post: {
          summary: 'Cambia el código: el anterior deja de servir',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          responses: {
            '201': { description: 'Código nuevo' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
          },
        },
        put: {
          summary: 'Prende o apaga el código',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['activo'],
            properties: { activo: { type: 'boolean' } },
          }),
          responses: {
            '200': { description: 'Código' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
          },
        },
      },
      '/familias/codigo/{codigo}': {
        get: {
          summary: '«¿Cuál es tu hijo?»: los niños que se pueden escoger, con nombre corto',
          tags: ['Equipos de familias'],
          parameters: [{ name: 'codigo', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Equipo, planes y niños' },
            '404': { description: 'El código no existe o ya lo cambiaron' },
            '429': { description: 'Probó demasiados códigos que no existen' },
          },
        },
      },
      '/familias/solicitudes': {
        post: {
          summary: 'Pide entrar como familia de un niño, con su autorización',
          tags: ['Equipos de familias'],
          requestBody: jsonBody({
            type: 'object',
            required: ['codigo', 'nino', 'plan', 'autorizaDatos', 'mostrarAlEquipo', 'terminos'],
            properties: {
              codigo: { type: 'string' },
              jugadorId: { type: ['string', 'null'], format: 'uuid' },
              nino: { type: 'string' },
              dorsal: { type: ['integer', 'null'], minimum: 0, maximum: 99 },
              posicion: { type: ['string', 'null'] },
              plan: { type: 'string', enum: ['jugador', 'equipo'] },
              autorizaDatos: { type: 'boolean', const: true },
              mostrarAlEquipo: { type: 'boolean' },
              celular: { type: 'string' },
              terminos: { type: 'string' },
              traeEquipoId: { type: ['string', 'null'], format: 'uuid' },
            },
          }),
          responses: {
            '201': { description: 'Queda esperando a que el dueño confirme' },
            '409': { description: 'Ya la pidió, o el niño ya tiene a sus dos acudientes' },
          },
        },
      },
      '/familias/solicitudes/{solicitudId}': {
        delete: {
          summary: 'Cancela la solicitud',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('solicitudId')],
          responses: {
            '204': { description: 'Cancelada' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/solicitudes': {
        get: {
          summary: 'Quiénes piden entrar; del celular, solo cómo termina',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          responses: {
            '200': { description: 'Solicitudes' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/solicitudes/{solicitudId}/confirmar': {
        post: {
          summary: 'Sí es la familia de ese niño',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('solicitudId')],
          responses: {
            '204': { description: 'Entró' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/solicitudes/{solicitudId}/rechazar': {
        post: {
          summary: 'No es la familia de ese niño',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('solicitudId')],
          responses: {
            '204': { description: 'Rechazada' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/partidos': {
        get: {
          summary: 'Los partidos con su marcador',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          responses: {
            '200': { description: 'Partidos' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
        post: {
          summary:
            'Crea un partido; todas las familias anotan sobre ese mismo en `/partidos/{partidoId}/vivo`',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['rival', 'fecha'],
            properties: {
              rival: { type: 'string' },
              fecha: { type: 'string', format: 'date' },
              tiempos: { type: 'integer' },
              minutos: { type: 'integer' },
              esOtro: { type: 'boolean' },
            },
          }),
          responses: {
            '201': { description: 'Creado' },
            '409': { description: '`ya_existe`: hay uno igual ese día. Con `esOtro` se crea' },
          },
        },
      },
      '/familias/partidos/{partidoId}/match': {
        get: {
          summary:
            '«Coinciden 6 · Solo tú 2 · Solo Diana 3». Con plan Jugador, su hijo y los goles',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('partidoId')],
          responses: {
            '200': { description: 'Coinciden, solo tú y lo que falta' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
        post: {
          summary: '«Yo también lo vi»: no cambia el marcador',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('partidoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['eventoIds'],
            properties: { eventoIds: listaIds },
          }),
          responses: {
            '200': { description: 'El match otra vez' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/traspaso': {
        get: {
          summary: 'En qué va el paso a la academia y qué respondió por sus hijos',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          responses: {
            '200': { description: 'Estado, academia e hijos. El `token` solo lo ve el dueño' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
        post: {
          summary: '«Invita a tu academia»: el enlace `/a/{token}`, siempre el mismo',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          responses: {
            '200': { description: 'Lo mismo que el GET, con `token`' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
          },
        },
        delete: {
          summary: 'Apaga el enlace. Lo que la academia ya recibió se queda allá',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId')],
          responses: {
            '204': { description: 'Apagado' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
          },
        },
      },
      '/familias/equipos/{equipoId}/traspaso/ninos/{jugadorId}': {
        put: {
          summary: 'La familia dice si pasa lo de su hijo. Vale la última respuesta',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['permitido'],
            properties: { permitido: { type: 'boolean' } },
          }),
          responses: {
            '204': { description: 'Guardado' },
            '404': { description: 'No es su hijo' },
            '409': { description: 'Ninguna academia lo ha pedido' },
          },
        },
      },
      '/academias/{academiaId}/traspasos': {
        get: {
          summary: 'Los equipos de familias que pidió o recibió la academia',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('academiaId')],
          responses: {
            '200': { description: 'Del más nuevo al más viejo' },
            '403': { description: 'Esto lo hace la dirección' },
          },
        },
      },
      '/academias/{academiaId}/traspasos/{token}': {
        get: {
          summary: 'El equipo que le comparten: cantidades, y solo los niños con permiso',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('academiaId'), paramTokenTraspaso],
          responses: {
            '200': { description: 'Con `posibles`: quién podría ser ya en la academia' },
            '404': { description: 'Ese enlace ya no sirve' },
            '409': { description: 'Otra academia ya lo pidió' },
          },
        },
        delete: {
          summary: '«Ahora no»: el enlace queda abierto y se borra lo que respondieron',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('academiaId'), paramTokenTraspaso],
          responses: {
            '204': { description: 'Listo' },
            '409': { description: 'Ese equipo ya lo recibió' },
          },
        },
      },
      '/academias/{academiaId}/traspasos/{token}/pedir': {
        post: {
          summary: 'Quiere el equipo: se le pregunta a cada familia',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('academiaId'), paramTokenTraspaso],
          responses: {
            '200': { description: 'Lo mismo que el GET' },
            '409': { description: 'Otra academia ya lo pidió' },
          },
        },
      },
      '/academias/{academiaId}/traspasos/{token}/recibir': {
        post: {
          summary: 'Trae el equipo, o lo que falte. Repetirlo no duplica nada',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('academiaId'), paramTokenTraspaso],
          requestBody: jsonBody({
            type: 'object',
            required: ['ninos'],
            properties: {
              nombre: { type: 'string', description: 'Solo si el nombre ya está ocupado' },
              ninos: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['jugadorId'],
                  properties: {
                    jugadorId: idJson,
                    personaId: { ...idJson, nullable: true, description: 'Vacío: es otro niño' },
                  },
                },
              },
            },
          }),
          responses: {
            '200': { description: 'Equipo, cuántos llegaron y a qué familias falta invitar' },
            '409': {
              description: '`posible_mismo` (falta decir si es él) o `nombre_repetido`',
            },
          },
        },
      },
      '/familias/equipos/{equipoId}/juntar/{solicitudId}': {
        get: {
          summary: 'Las parejas de niños y partidos que Yako cree de dos equipos que eran el mismo',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('solicitudId')],
          responses: {
            '200': { description: 'Parejas para revisar' },
            '403': { description: 'Eso lo hace quien creó el equipo' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
        post: {
          summary: 'Los junta: copia lo que falta y el otro queda para mirar',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('solicitudId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['ninos', 'partidos'],
            properties: {
              ninos: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['suyo'],
                  properties: {
                    suyo: idJson,
                    nuestro: { type: ['string', 'null'], format: 'uuid' },
                  },
                },
              },
              partidos: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['suyo'],
                  properties: {
                    suyo: idJson,
                    nuestro: { type: ['string', 'null'], format: 'uuid' },
                  },
                },
              },
            },
          }),
          responses: {
            '204': { description: 'Juntos' },
            '400': { description: 'Una pareja repetida o que ya no está' },
            '409': { description: 'Ya se juntaron, o hay un partido en juego' },
          },
        },
        delete: {
          summary: 'No son el mismo equipo',
          tags: ['Equipos de familias'],
          parameters: [paramUuid('equipoId'), paramUuid('solicitudId')],
          responses: {
            '204': { description: 'Cada uno sigue por su lado' },
            '404': { description: 'No existe, o esa persona no está en el equipo' },
          },
        },
      },
      '/academias': {
        post: {
          summary: 'Crea una academia para quien ya entró',
          tags: ['Academia'],
          requestBody: jsonBody({
            type: 'object',
            required: ['academia', 'ciudad', 'celular', 'terminos'],
            properties: CAMPOS_ACADEMIA,
          }),
          responses: {
            '201': { description: 'La academia, con su prueba abierta' },
            '409': { description: 'Ya dirige una, ya usó su prueba o los términos cambiaron' },
          },
        },
      },
      '/academias/{academiaId}/opciones-equipo': {
        get: {
          summary: 'Formatos, categorías, sedes y entrenadores para un equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Opciones' } },
        },
      },
      '/academias/{academiaId}/equipos/archivados': {
        get: {
          summary: 'Equipos archivados, con sus partidos jugados',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Equipos archivados' } },
        },
      },
      '/academias/{academiaId}/equipos/{equipoId}/configuracion': {
        get: {
          summary: 'Lo que se edita de un equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('equipoId')],
          responses: { '200': { description: 'Configuración' } },
        },
        patch: {
          summary: 'Edita un equipo. El formato vale para los partidos que vengan',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('equipoId')],
          requestBody: jsonBody({ type: 'object', properties: EQUIPO_DATOS }),
          responses: {
            '200': { description: 'Configuración' },
            '409': { description: '`nombre_repetido` o `equipo_archivado`' },
          },
        },
      },
      '/academias/{academiaId}/equipos/{equipoId}/archivar': {
        get: {
          summary: 'Qué pasa si se archiva: lo que lo impide, sus niños y a dónde pueden ir',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('equipoId')],
          responses: { '200': { description: 'Impedimentos, niños y otros equipos' } },
        },
        post: {
          summary:
            'Archiva el equipo. Sus partidos y cifras quedan, y los niños siguen en la academia',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['ninos'],
            properties: {
              ninos: { type: 'string', enum: ['sin_equipo', 'otro_equipo'] },
              destinoId: idJson,
            },
          }),
          responses: {
            '200': { description: 'Archivado' },
            '409': {
              description: '`no_se_puede_archivar`: partido en juego o torneo sin terminar',
            },
          },
        },
      },
      '/academias/{academiaId}/equipos/{equipoId}/recuperar': {
        post: {
          summary: 'Recupera un equipo con los niños que quedaron sin equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('equipoId')],
          responses: { '200': { description: 'Configuración y cuántos vuelven' } },
        },
      },
      '/equipos/{equipoId}/jugadores/revisar': {
        post: {
          summary: 'Lee una lista pegada y dice qué falta resolver. No guarda nada',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['texto'],
            properties: { texto: { type: 'string', maxLength: 12000 } },
          }),
          responses: { '200': { description: 'Renglones leídos' } },
        },
      },
      '/equipos/{equipoId}/jugadores/lote': {
        post: {
          summary: 'Agrega varios. Cada uno se guarda por su lado',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['jugadores'],
            properties: {
              jugadores: { type: 'array', minItems: 1, maxItems: MAX_LOTE, items: JUGADOR_NUEVO },
            },
          }),
          responses: { '200': { description: 'Guardados y pendientes con su motivo' } },
        },
      },
      '/equipos/{equipoId}/jugadores/disponibles': {
        get: {
          summary: 'Niños de la academia que se pueden traer a este equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Niños con sus equipos' } },
        },
      },
      '/equipos/{equipoId}/jugadores/traer': {
        post: {
          summary: 'Trae niños de la academia. Siguen en los equipos donde estaban',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['personaIds'],
            properties: { personaIds: { ...listaIds, minItems: 1, maxItems: MAX_LOTE } },
          }),
          responses: { '200': { description: 'Jugadores traídos' } },
        },
      },
      '/equipos/{equipoId}/jugadores/salieron': {
        get: {
          summary: 'Los que ya no están en el equipo',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: { '200': { description: 'Jugadores que salieron' } },
        },
      },
      '/equipos/{equipoId}/jugadores/{jugadorId}': {
        delete: {
          summary: 'Saca al jugador del equipo. Sigue en la academia',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId')],
          responses: { '204': { description: 'Fuera del equipo' } },
        },
      },
      '/equipos/{equipoId}/jugadores/{jugadorId}/devolver': {
        post: {
          summary: 'Devuelve al equipo a uno que había salido',
          tags: ['Equipos'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId'), paramUuid('jugadorId')],
          responses: {
            '200': { description: 'Jugador' },
            '409': { description: '`retirado`: ya no está en la academia' },
          },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/edicion': {
        get: {
          summary: 'Lo que se edita de un niño, con su dorsal en cada equipo',
          tags: ['Niños'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId')],
          responses: { '200': { description: 'Datos editables' } },
        },
      },
      '/academias/{academiaId}/primeros-pasos': {
        get: {
          summary: 'Lo que le falta a una academia nueva y hasta cuándo va su prueba',
          tags: ['Academia'],
          parameters: [
            {
              name: 'academiaId',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: { '200': { description: 'Primer equipo, jugadores, personal y prueba' } },
        },
      },
      '/sitio/solicitudes': {
        post: {
          summary: 'Solicitud desde las páginas públicas: probar Yako u organizar un torneo',
          tags: ['Sitio'],
          requestBody: jsonBody({
            type: 'object',
            required: ['tipo', 'organizacion', 'nombre', 'whatsapp'],
            properties: {
              tipo: { type: 'string', enum: ['academia', 'torneo'] },
              organizacion: { type: 'string', minLength: 2, maxLength: 80 },
              nombre: { type: 'string', minLength: 2, maxLength: 80 },
              whatsapp: { type: 'string' },
              cantidad: { type: 'integer', minimum: 1, maximum: 9999 },
            },
          }),
          responses: {
            '202': { description: 'Recibida' },
            '400': { description: 'Falta un dato o el número no es válido' },
            '429': { description: 'Demasiadas solicitudes en la última hora' },
          },
        },
      },
      '/familia/torneos': {
        get: {
          summary:
            'Campeonatos donde participan los equipos de los hijos vinculados de la familia, con próximo partido y último resultado',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'OK' } },
        },
      },
      '/academias/{academiaId}/personal': {
        get: {
          summary:
            'Lista todo el personal y entrenadores de la academia (explícitos y heredados) con sus permisos y equipos',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Resumen y lista de personal' } },
        },
        post: {
          summary:
            'Da de alta un entrenador o miembro del staff con permisos personalizables por módulo, equipos preasignados e invitación',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre', 'rolBase', 'todosLosEquipos', 'permisos'],
            properties: {
              nombre: { type: 'string' },
              cargo: { type: ['string', 'null'] },
              celular: { type: ['string', 'null'] },
              correo: { type: ['string', 'null'], format: 'email' },
              notas: { type: ['string', 'null'] },
              rolBase: { type: 'string', enum: ['admin', 'editor', 'viewer'] },
              todosLosEquipos: { type: 'boolean' },
              permisos: { type: 'array', items: { type: 'string' } },
              equipos: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['equipoId'],
                  properties: {
                    equipoId: { type: 'string', format: 'uuid' },
                    rolEquipo: { type: 'string', enum: ['admin', 'editor', 'viewer'] },
                  },
                },
              },
            },
          }),
          responses: { '201': { description: 'Miembro creado con enlace y código de activación' } },
        },
      },
      '/academias/{academiaId}/personal/{personalId}': {
        patch: {
          summary: 'Actualiza datos, matriz de permisos y equipos asignados de un miembro',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personalId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              nombre: { type: 'string' },
              cargo: { type: ['string', 'null'] },
              celular: { type: ['string', 'null'] },
              correo: { type: ['string', 'null'], format: 'email' },
              notas: { type: ['string', 'null'] },
              rolBase: { type: 'string', enum: ['admin', 'editor', 'viewer'] },
              todosLosEquipos: { type: 'boolean' },
              permisos: { type: 'array', items: { type: 'string' } },
              equipos: { type: 'array', items: { type: 'object' } },
            },
          }),
          responses: {
            '200': { description: 'Miembro actualizado' },
            '409': { description: 'No se puede quitar personal_gestionar al último administrador' },
          },
        },
        delete: {
          summary: 'Elimina al miembro de la academia y revoca sus accesos en equipos',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personalId')],
          responses: {
            '204': { description: 'Eliminado' },
            '409': { description: 'Último administrador activo' },
          },
        },
      },
      '/academias/{academiaId}/personal/{personalId}/estado': {
        patch: {
          summary: 'Suspende o reactiva el acceso de un miembro del personal',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personalId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['estado'],
            properties: { estado: { type: 'string', enum: ['activo', 'suspendido'] } },
          }),
          responses: { '200': { description: 'Estado actualizado' } },
        },
      },
      '/academias/{academiaId}/personal/{personalId}/invitacion': {
        post: {
          summary: 'Regenera el enlace web y código de activación de un miembro pendiente',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personalId')],
          responses: { '201': { description: 'Invitación regenerada' } },
        },
      },
      '/academias/{academiaId}/equipos/{equipoId}/personal': {
        put: {
          summary: 'Asignación rápida de entrenadores responsables de un equipo puntual',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('equipoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['personalIds'],
            properties: {
              personalIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
            },
          }),
          responses: { '200': { description: 'Entrenadores actualizados' } },
        },
      },
      '/personal-invitaciones/{token}': {
        get: {
          summary: 'Vista pública sin login de una invitación de personal a una academia',
          tags: ['Personal'],
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Resumen de la invitación' } },
        },
      },
      '/personal-invitaciones/{token}/ingreso': {
        post: {
          summary: 'Abre el ingreso con Telegram o WhatsApp; sigue con /auth/intento/{intentoId}',
          tags: ['Personal'],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { canal: { type: 'string', enum: ['telegram', 'whatsapp'] } },
                },
              },
            },
          },
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          responses: { '201': { description: 'Intento con el enlace al chat' } },
        },
      },
      '/personal-invitaciones/{token}/aceptar': {
        post: {
          summary: 'Acepta una invitación de personal vinculando la cuenta autenticada',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [
            { name: 'token', in: 'path' as const, required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Vinculado y activado' } },
        },
      },
      '/academias/{academiaId}/pagos-personal': {
        get: {
          summary: 'Resumen de nómina/pagos a entrenadores de un periodo y balance del mes',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'KPIs, balance y listado de liquidaciones' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/esquemas/{personalId}': {
        put: {
          summary: 'Configura el acuerdo de pago de un entrenador o miembro del staff',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personalId')],
          requestBody: jsonBody({
            type: 'object',
            required: [
              'modalidad',
              'periodicidad',
              'valorFijo',
              'valorEntrenamiento',
              'valorPartido',
              'activo',
            ],
            properties: {
              modalidad: { type: 'string', enum: ['fijo', 'por_actividad', 'mixto'] },
              periodicidad: { type: 'string', enum: ['mensual', 'quincenal'] },
              valorFijo: { type: 'integer', minimum: 0 },
              valorEntrenamiento: { type: 'integer', minimum: 0 },
              valorPartido: { type: 'integer', minimum: 0 },
              datosBancarios: { type: ['string', 'null'], maxLength: 200 },
              activo: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Esquema guardado' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/preliquidar': {
        post: {
          summary:
            'Genera borradores de pre-liquidación calculando entrenamientos y partidos del periodo',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '201': { description: 'Pre-liquidaciones creadas' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/liquidaciones/{liquidacionId}': {
        get: {
          summary: 'Detalle completo de una liquidación con sesiones detectadas, ajustes y pagos',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('liquidacionId')],
          responses: { '200': { description: 'Detalle de liquidación' } },
        },
        patch: {
          summary: 'Ajusta sesiones, partidos u observaciones de una liquidación en borrador',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('liquidacionId')],
          responses: { '200': { description: 'Borrador actualizado' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/liquidaciones/{liquidacionId}/ajustes': {
        post: {
          summary: 'Agrega un bono o descuento a una liquidación en borrador',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('liquidacionId')],
          responses: { '201': { description: 'Ajuste agregado' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/liquidaciones/{liquidacionId}/ajustes/{ajusteId}': {
        delete: {
          summary: 'Elimina un bono o descuento de una liquidación en borrador',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('liquidacionId'), paramUuid('ajusteId')],
          responses: { '200': { description: 'Ajuste eliminado' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/liquidaciones/{liquidacionId}/aprobar': {
        post: {
          summary: 'Aprueba una liquidación en borrador congelando montos para pago',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('liquidacionId')],
          responses: { '201': { description: 'Liquidación aprobada' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/liquidaciones/{liquidacionId}/anular': {
        post: {
          summary: 'Anula una liquidación sin pagos registrados',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('liquidacionId')],
          responses: { '201': { description: 'Liquidación anulada' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/liquidaciones/{liquidacionId}/pagos': {
        post: {
          summary: 'Registra un pago total o abono parcial y notifica al entrenador por Telegram',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('liquidacionId')],
          responses: { '201': { description: 'Pago registrado' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/pagos/{pagoId}/anular': {
        post: {
          summary: 'Anula un desembolso y recalcula el saldo de la liquidación',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('pagoId')],
          responses: { '201': { description: 'Pago anulado' } },
        },
      },
      '/academias/{academiaId}/pagos-personal/pagos/{pagoId}/comprobante': {
        get: {
          summary: 'Descarga el comprobante PDF EGR-XXXX del pago (gestor o beneficiario)',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('pagoId')],
          responses: { '200': { description: 'Comprobante en PDF' } },
        },
      },
      '/academias/{academiaId}/mis-pagos': {
        get: {
          summary:
            'Vista privada de acuerdos, liquidaciones aprobadas/pagadas y comprobantes propios',
          tags: ['Personal'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Resumen personal de pagos' } },
        },
      },
      '/familia/datos/exportar': {
        get: {
          summary:
            'Exporta en JSON todos los datos personales del acudiente y sus hijos (Ley 1581)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Exportación completa de datos personales' } },
        },
      },
      '/familia/privacidad/solicitudes': {
        get: {
          summary: 'Lista las solicitudes de Habeas Data radicadas por la familia',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Solicitudes radicadas' } },
        },
        post: {
          summary:
            'Radica una solicitud de supresión, rectificación o revocatoria (plazo 15 días hábiles)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['tipo', 'motivo'],
            properties: {
              personaId: { type: 'string', format: 'uuid' },
              academiaId: { type: 'string', format: 'uuid' },
              tipo: { type: 'string', enum: ['supresion', 'rectificacion', 'revocatoria'] },
              motivo: { type: 'string', minLength: 10, maxLength: 1000 },
            },
          }),
          responses: { '201': { description: 'Solicitud radicada con número YKP-XXXXXX' } },
        },
      },
      '/academias/{academiaId}/terminos': {
        post: {
          summary:
            'Quien dirige acepta los términos y confirma las autorizaciones de los jugadores',
          tags: ['Privacidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['version', 'autorizaciones'],
            properties: {
              version: { type: 'string', example: 'v2' },
              autorizaciones: { type: 'boolean', enum: [true] },
            },
          }),
          responses: {
            '204': { description: 'Aceptados' },
            '409': { description: 'Esa ya no es la versión vigente' },
          },
        },
      },
      '/academias/{academiaId}/privacidad/solicitudes': {
        get: {
          summary: 'Lista las solicitudes de privacidad Ley 1581 de la academia',
          tags: ['Privacidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: { '200': { description: 'Resumen y solicitudes de privacidad' } },
        },
      },
      '/academias/{academiaId}/privacidad/solicitudes/{solicitudId}': {
        patch: {
          summary:
            'Responde o resuelve una solicitud de privacidad (con opción de anonimizar menor)',
          tags: ['Privacidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('solicitudId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['estado', 'respuesta'],
            properties: {
              estado: { type: 'string', enum: ['en_revision', 'atendida', 'rechazada'] },
              respuesta: { type: 'string', minLength: 5, maxLength: 1500 },
              anonimizarMenor: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Solicitud actualizada' } },
        },
      },
      '/familia/autorizaciones/foto-comunidad': {
        get: {
          summary: 'Estado de autorización Ley 1581 para fotos en Comunidad (`foto_comunidad`)',
          tags: ['Comunidad', 'Familia'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Estado por hijo' } },
        },
        put: {
          summary:
            'Otorga o revoca `foto_comunidad`; al revocar se ocultan de inmediato las fotos donde aparezca marcado el menor',
          tags: ['Comunidad', 'Familia'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['autorizado'],
            properties: {
              personaId: { type: 'string', format: 'uuid' },
              autorizado: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Estado actualizado' } },
        },
      },
      '/partidos/{partidoId}/fotos': {
        get: {
          summary: 'Fotos visibles de un partido en Comunidad y metadatos de subida',
          tags: ['Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('partidoId')],
          responses: { '200': { description: 'Fotos visibles del partido' } },
        },
        post: {
          summary:
            'Sube una foto ligada a un partido en curso o cerrado (JPG/PNG/WebP ≤ 5 MB, borra EXIF/GPS en servidor y exige `foto_comunidad`)',
          tags: ['Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('partidoId'),
            {
              name: 'personasIds',
              in: 'query',
              required: false,
              schema: {
                type: 'string',
                description: 'UUIDs de menores marcados separados por coma',
              },
            },
            {
              name: 'jugadorId',
              in: 'query',
              required: false,
              schema: { type: 'string', format: 'uuid' },
            },
            {
              name: 'sinNinos',
              in: 'query',
              required: false,
              schema: {
                type: 'boolean',
                description:
                  'Confirmación explícita de que no aparece ningún menor del equipo (obligatorio si personasIds viene vacío)',
              },
            },
          ],
          responses: {
            '201': { description: 'Foto subida' },
            '400': { description: 'Partido pendiente, imagen inválida o menor sin autorización' },
            '403': { description: 'Rol sin permiso de subida o suspendido por reincidencia' },
          },
        },
      },
      '/comunidad/fotos/{fotoId}': {
        get: {
          summary:
            'Entrega autenticada de los bytes de una foto visible de Comunidad desde R2 privado',
          tags: ['Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('fotoId')],
          responses: {
            '200': { description: 'Imagen binaria (JPG/PNG/WebP)' },
            '404': { description: 'Foto no visible, denunciada o con autorización revocada' },
          },
        },
      },
      '/comunidad/fotos/{fotoId}/reaccion': {
        put: {
          summary: 'Pone, cambia o quita (`null`) la reacción de un adulto sobre una foto visible',
          tags: ['Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('fotoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['tipo'],
            properties: {
              tipo: {
                type: ['string', 'null'],
                enum: ['aplauso', 'balon', 'fuerza', 'corazon', null],
              },
            },
          }),
          responses: { '200': { description: 'Reacción guardada' } },
        },
      },
      '/comunidad/fotos/{fotoId}/denunciar': {
        post: {
          summary: 'Denuncia una foto de Comunidad y la oculta de inmediato para todos',
          tags: ['Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('fotoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['motivo'],
            properties: {
              motivo: {
                type: 'string',
                enum: [
                  'inadecuada',
                  'mi_hijo_no_deberia_aparecer',
                  'ofensiva',
                  'caso_grave',
                  'otro',
                ],
              },
              detalle: { type: 'string', maxLength: 500 },
            },
          }),
          responses: { '201': { description: 'Denuncia registrada y foto ocultada' } },
        },
      },
      '/academias/{academiaId}/comunidad/denuncias': {
        get: {
          summary: 'Lista denuncias de fotos de Comunidad para moderación de la academia',
          tags: ['Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('academiaId'),
            {
              name: 'estado',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['pendiente', 'restaurada', 'retirada'] },
            },
          ],
          responses: { '200': { description: 'Denuncias de la academia' } },
        },
      },
      '/academias/{academiaId}/comunidad/denuncias/{denunciaId}/foto': {
        get: {
          summary:
            'Entrega la foto denunciada o evidencia retenida exclusivamente para la academia',
          tags: ['Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('denunciaId')],
          responses: { '200': { description: 'Imagen binaria en revisión o evidencia' } },
        },
      },
      '/academias/{academiaId}/comunidad/denuncias/{denunciaId}': {
        patch: {
          summary: 'Resuelve una denuncia de foto (restaurar, retirar o escalar caso grave)',
          tags: ['Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('denunciaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['accion'],
            properties: {
              accion: { type: 'string', enum: ['restaurar', 'retirar', 'escalar_caso_grave'] },
              nota: { type: 'string', maxLength: 500 },
            },
          }),
          responses: { '200': { description: 'Denuncia resuelta y reincidencia actualizada' } },
        },
      },
      '/yako/comunidad/casos-graves': {
        get: {
          summary:
            'Operación interna Yako: lista denuncias de caso grave y bloqueos activos (incluye `bloqueoId`)',
          tags: ['Comunidad'],
          responses: {
            '200': { description: 'Listado de casos graves y bloqueos activos' },
            '401': { description: 'Secreto interno de Yako inválido o ausente' },
          },
        },
      },
      '/yako/comunidad/denuncias/{denunciaId}/descartar-grave': {
        post: {
          summary:
            'Operación interna Yako: descarta un reporte `caso_grave` erróneo y restaura la foto si no hay otras pendientes',
          tags: ['Comunidad'],
          parameters: [paramUuid('denunciaId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              nota: { type: 'string', maxLength: 500 },
            },
          }),
          responses: { '200': { description: 'Caso grave descartado' } },
        },
      },
      '/yako/comunidad/bloqueos/{bloqueoId}/levantar': {
        post: {
          summary:
            'Operación interna Yako: levanta un bloqueo grave y restaura únicamente la ficha de personal suspendida por ese bloqueo',
          tags: ['Comunidad'],
          parameters: [paramUuid('bloqueoId')],
          responses: { '200': { description: 'Bloqueo levantado' } },
        },
      },
      '/familia/hijos/{personaId}/familiares': {
        get: {
          summary: 'Los familiares que siguen al hijo, con su estado y los cupos libres',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: {
            '200': {
              description:
                'Hasta 6 por niño; los que quitó la academia salen 30 días con el motivo',
            },
          },
        },
        post: {
          summary: 'Invita a un familiar y crea su enlace de un solo uso (3 días)',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['nombre', 'parentesco', 'autorizado'],
            properties: {
              nombre: { type: 'string', minLength: 2, maxLength: 60 },
              parentesco: { type: 'string', enum: [...PARENTESCOS_FAMILIAR] },
              autorizado: { type: 'boolean', const: true },
            },
          }),
          responses: {
            '201': { description: 'Token del enlace y su vencimiento; no se vuelve a mostrar' },
            '400': { description: 'Falta el nombre, el parentesco o la autorización' },
            '409': { description: 'Ya son 6' },
          },
        },
      },
      '/familia/hijos/{personaId}/familiares/{invitadoId}/enlace': {
        post: {
          summary: 'Otro enlace para el mismo familiar: el anterior y su celular se desconectan ya',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('invitadoId')],
          responses: {
            '201': { description: 'Token del enlace y su vencimiento; no se vuelve a mostrar' },
          },
        },
      },
      '/familia/hijos/{personaId}/familiares/{invitadoId}': {
        delete: {
          summary: 'Quita al familiar de inmediato y libera el cupo',
          tags: ['Familia'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('invitadoId')],
          responses: {
            '204': { description: 'Acceso quitado' },
          },
        },
      },
      '/equipos/{equipoId}/muro/familiares': {
        get: {
          summary: 'Los familiares invitados de los niños activos del equipo',
          tags: ['Muro'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('equipoId')],
          responses: {
            '200': { description: 'Familiar, a quién sigue, quién lo invitó y su última entrada' },
          },
        },
      },
      '/academias/{academiaId}/ninos/{personaId}/familiares/{invitadoId}/quitar': {
        post: {
          summary:
            'La academia quita a un familiar invitado; el motivo lo ve la familia, no el familiar',
          tags: ['Muro'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId'), paramUuid('personaId'), paramUuid('invitadoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['motivo'],
            properties: { motivo: { type: 'string', minLength: 3, maxLength: 300 } },
          }),
          responses: {
            '204': { description: 'Acceso quitado' },
          },
        },
      },
      '/auth/familiar/vista': {
        post: {
          summary: 'Quién invita y a seguir a qué niño, sin gastar el enlace',
          tags: ['Familiar invitado'],
          requestBody: ENLACE_JUGADOR,
          responses: {
            '200': { description: 'Primeros nombres, academia, equipo y dorsal' },
            '404': { description: 'El enlace venció, ya se usó o no existe' },
          },
        },
      },
      '/auth/familiar': {
        post: {
          summary: 'Canjea el enlace por la sesión de ese celular (90 días)',
          tags: ['Familiar invitado'],
          requestBody: jsonBody({
            type: 'object',
            required: ['token', 'compromiso'],
            properties: {
              token: { type: 'string', minLength: 43, maxLength: 43 },
              compromiso: { type: 'boolean', const: true },
            },
          }),
          responses: {
            '200': { description: 'Token de la sesión del familiar' },
            '400': { description: 'Falta el compromiso de no reenviar ni publicar las fotos' },
            '404': { description: 'El enlace venció, ya se usó o no existe' },
          },
        },
      },
      '/familiar/yo': {
        get: {
          summary: 'Quién es, quién lo invitó, a quién sigue y los equipos del niño',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          responses: {
            '200': { description: 'Datos de la sesión' },
            '401': {
              description:
                'El acceso venció (`causa: vencido`) o se lo quitaron (`causa: retirado`)',
            },
          },
        },
      },
      '/familiar/equipos/{equipoId}/muro': {
        get: {
          summary: 'El muro del niño y los partidos de su equipo, sin nada de los demás niños',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          parameters: [paramUuid('equipoId'), ANTES_DE],
          responses: {
            '200': {
              description: 'Con el muro de la familia apagado, solo lo del niño y sin marcadores',
            },
          },
        },
      },
      '/familiar/equipos/{equipoId}/muro/partidos/{partidoId}': {
        get: {
          summary: 'Un partido con lo que hizo su niño',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          parameters: [paramUuid('equipoId'), paramUuid('partidoId')],
          responses: {
            '200': { description: 'El partido y, si jugó, el resumen de su niño' },
            '404': { description: 'No es de su equipo o la familia apagó el muro' },
          },
        },
      },
      '/familiar/equipos/{equipoId}/muro/publicaciones/{publicacionId}/reaccion': {
        put: {
          summary: 'Pone, cambia o quita la reacción a una publicación',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          parameters: [paramUuid('equipoId'), paramUuid('publicacionId')],
          requestBody: REACCION,
          responses: {
            '200': { description: 'La reacción de quien mira' },
            '409': { description: 'El partido está en corrección' },
          },
        },
      },
      '/familiar/partidos/{partidoId}/fotos': {
        get: {
          summary: 'Fotos visibles de un partido, sin nombres de otros niños ni de sus familias',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          parameters: [paramUuid('partidoId')],
          responses: {
            '200': { description: 'Fotos visibles del partido' },
          },
        },
      },
      '/familiar/fotos/{fotoId}': {
        get: {
          summary: 'Entrega autenticada de una foto visible',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          parameters: [paramUuid('fotoId')],
          responses: {
            '200': { description: 'Imagen binaria' },
          },
        },
      },
      '/familiar/fotos/{fotoId}/reaccion': {
        put: {
          summary: 'Pone, cambia o quita la reacción a una foto',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          parameters: [paramUuid('fotoId')],
          requestBody: REACCION,
          responses: {
            '200': { description: 'La reacción de quien mira' },
          },
        },
      },
      '/familiar/fotos/{fotoId}/denunciar': {
        post: {
          summary: 'Denuncia una foto: se oculta al instante',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          parameters: [paramUuid('fotoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['motivo'],
            properties: {
              motivo: {
                type: 'string',
                enum: [
                  'inadecuada',
                  'mi_hijo_no_deberia_aparecer',
                  'ofensiva',
                  'caso_grave',
                  'otro',
                ],
              },
              detalle: { type: 'string', maxLength: 500 },
            },
          }),
          responses: {
            '201': { description: 'Denuncia registrada y foto ocultada' },
            '409': { description: 'Ya la denunció un familiar de ese niño' },
          },
        },
      },
      '/familiar/salir': {
        post: {
          summary: 'Cierra la sesión; para volver necesita otro enlace',
          tags: ['Familiar invitado'],
          security: SEGURIDAD_FAMILIAR,
          responses: {
            '204': { description: 'Sesión cerrada' },
          },
        },
      },
      '/jugador/partidos/{partidoId}/fotos': {
        get: {
          summary: 'Fotos visibles de un partido del equipo en la vista del jugador',
          tags: ['Jugador', 'Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('partidoId')],
          responses: { '200': { description: 'Fotos visibles del partido' } },
        },
      },
      '/jugador/fotos/{fotoId}': {
        get: {
          summary: 'Entrega autenticada de una foto visible de Comunidad para la vista del jugador',
          tags: ['Jugador', 'Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('fotoId')],
          responses: { '200': { description: 'Imagen binaria' } },
        },
      },
      '/jugador/fotos/{fotoId}/reaccion': {
        put: {
          summary: 'Pone, cambia o quita (`null`) la reacción del niño sobre una foto de su equipo',
          tags: ['Jugador', 'Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('fotoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['tipo'],
            properties: {
              tipo: {
                type: ['string', 'null'],
                enum: ['aplauso', 'balon', 'fuerza', 'corazon', null],
              },
            },
          }),
          responses: { '200': { description: 'Reacción guardada' } },
        },
      },
      '/jugador/fotos/{fotoId}/denunciar': {
        post: {
          summary:
            'Denuncia una foto de su equipo desde la vista del jugador (se oculta al instante)',
          tags: ['Jugador', 'Comunidad'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('fotoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['motivo'],
            properties: {
              motivo: {
                type: 'string',
                enum: [
                  'inadecuada',
                  'mi_hijo_no_deberia_aparecer',
                  'ofensiva',
                  'caso_grave',
                  'otro',
                ],
              },
              detalle: { type: 'string', maxLength: 500 },
            },
          }),
          responses: { '201': { description: 'Denuncia registrada y foto ocultada' } },
        },
      },
      '/admin/inicio': {
        get: {
          summary:
            'Inicio de administración de Yako: conteos agregados, academias por resolver y altas de hoy (requiere superadmin + passkey)',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          responses: {
            '200': { description: 'Resumen de administración' },
            '403': { description: 'Sesión sin passkey (huella o rostro)' },
            '404': { description: 'No es superadmin' },
          },
        },
      },
      '/admin/academias': {
        get: {
          summary: 'Listado de todas las academias con conteos agregados y estado de cuenta',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Resumen y lista de academias' } },
        },
      },
      '/admin/academias/{academiaId}': {
        get: {
          summary:
            'Detalle de una academia con facturas, conteos agregados y datos de quien la dirige (sin datos de niños)',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          responses: {
            '200': { description: 'Detalle de academia' },
            '404': { description: 'Academia no encontrada' },
          },
        },
      },
      '/admin/academias/{academiaId}/pagos': {
        post: {
          summary: 'Registra un pago manual de una factura de la academia',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['facturaId', 'monto', 'referencia'],
            properties: {
              facturaId: idJson,
              monto: { type: 'integer', minimum: 1 },
              referencia: { type: 'string', minLength: 1, maxLength: 120 },
            },
          }),
          responses: {
            '201': { description: 'Pago registrado y estado actualizado' },
            '409': { description: 'Factura ya pagada, anulada o referencia repetida' },
          },
        },
      },
      '/admin/academias/{academiaId}/dias': {
        post: {
          summary: 'Otorga más días de prueba o plazo sobre facturas pendientes de la academia',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['dias'],
            properties: {
              dias: { type: 'integer', minimum: 1, maximum: 180 },
              motivo: { type: 'string', maxLength: 200 },
            },
          }),
          responses: { '201': { description: 'Plazo extendido' } },
        },
      },
      '/admin/academias/{academiaId}/precio': {
        put: {
          summary: 'Actualiza el precio especial por niño o la exención de cobro de una academia',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('academiaId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              precioPorNino: { type: ['integer', 'null'], minimum: 0, maximum: 500000 },
              exenta: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Tarifa actualizada' } },
        },
      },
      '/admin/acceso': {
        get: {
          summary: 'Lista quién administra Yako y los últimos cambios de auditoría',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Administradores y bitácora de cambios' } },
        },
        post: {
          summary: 'Agrega una persona al equipo que administra Yako',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            properties: {
              usuarioId: idJson,
              celular: { type: 'string', minLength: 7, maxLength: 24 },
            },
          }),
          responses: {
            '201': { description: 'Administrador agregado' },
            '404': { description: 'Cuenta de Yako no encontrada' },
          },
        },
      },
      '/admin/acceso/{usuarioId}': {
        delete: {
          summary: 'Revoca el acceso de administración a una persona',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('usuarioId')],
          responses: {
            '200': { description: 'Acceso revocado' },
            '409': { description: 'Administrador definido en variables de entorno' },
          },
        },
      },
      '/admin/retos/semanas': {
        get: {
          summary: 'Programación de retos e insignia sorpresa de las próximas 4 semanas',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Semanas, biblioteca activa e insignias sorpresa' } },
        },
      },
      '/admin/retos/semanas/{semana}': {
        put: {
          summary: 'Programa o limpia casillas de una semana futura (lunes YYYY-MM-DD)',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [
            {
              name: 'semana',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'date' },
            },
          ],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              retoSemanaId: { type: ['string', 'null'], format: 'uuid' },
              retoArqueroId: { type: ['string', 'null'], format: 'uuid' },
              retoDefensaId: { type: ['string', 'null'], format: 'uuid' },
              retoMedioId: { type: ['string', 'null'], format: 'uuid' },
              retoDelanteroId: { type: ['string', 'null'], format: 'uuid' },
              insigniaSorpresaClave: { type: ['string', 'null'] },
            },
          }),
          responses: {
            '200': { description: 'Semana programada' },
            '409': { description: 'La semana ya empezó y no se puede cambiar' },
          },
        },
      },
      '/admin/retos': {
        get: {
          summary: 'Biblioteca completa de retos (activos y archivados)',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Lista de retos' } },
        },
        post: {
          summary: 'Crea un reto en la biblioteca',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: [
              'nombre',
              'comoSeHace',
              'posiciones',
              'edad',
              'meta',
              'unidad',
              'puntos',
              'esDestacado',
            ],
            properties: {
              nombre: { type: 'string' },
              comoSeHace: { type: 'string' },
              posiciones: { type: 'array', items: { type: 'string' } },
              edad: { type: 'string', enum: ['todas', '6_11', '12_17'] },
              meta: { type: 'integer', minimum: 1 },
              unidad: { type: 'string', enum: ['repeticiones', 'minutos', 'dias', 'una_vez'] },
              puntos: { type: 'integer', minimum: 0, maximum: 500 },
              esDestacado: { type: 'boolean' },
            },
          }),
          responses: { '201': { description: 'Reto creado' } },
        },
      },
      '/admin/retos/{retoId}': {
        get: {
          summary: 'Obtiene el detalle de un reto de la biblioteca para editarlo',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('retoId')],
          responses: {
            '200': { description: 'Reto encontrado' },
            '404': { description: 'Reto no encontrado' },
          },
        },
        patch: {
          summary: 'Edita o archiva/reactiva un reto de la biblioteca',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('retoId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              nombre: { type: 'string' },
              comoSeHace: { type: 'string' },
              archivado: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Reto actualizado' } },
        },
      },
      '/admin/insignias': {
        get: {
          summary: 'Galería de insignias del catálogo con conteo agregado de ganadores',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Catálogo de insignias' } },
        },
        post: {
          summary: 'Crea una insignia nueva en el catálogo',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: [
              'nombre',
              'icono',
              'posiciones',
              'metrica',
              'cantidad',
              'ventana',
              'puntos',
              'sorpresa',
            ],
            properties: {
              nombre: { type: 'string' },
              icono: {
                type: 'string',
                enum: ['balon', 'escudo', 'mano', 'arco', 'rayo', 'corona'],
              },
              posiciones: { type: 'array', items: { type: 'string' } },
              metrica: { type: 'string' },
              cantidad: { type: 'integer', minimum: 1 },
              ventana: { type: 'string', enum: ['partido', 'semana', 'mes', 'temporada'] },
              puntos: { type: 'integer', minimum: 0, maximum: 500 },
              sorpresa: { type: 'boolean' },
            },
          }),
          responses: { '201': { description: 'Insignia creada' } },
        },
      },
      '/admin/insignias/simular': {
        post: {
          summary: 'Simula cuántos niños habrían ganado una insignia el mes pasado',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['metrica', 'cantidad', 'ventana', 'posiciones'],
            properties: {
              metrica: { type: 'string' },
              cantidad: { type: 'integer', minimum: 1 },
              ventana: { type: 'string', enum: ['partido', 'semana', 'mes', 'temporada'] },
              posiciones: { type: 'array', items: { type: 'string' } },
            },
          }),
          responses: { '201': { description: 'Conteo estimado de ganadores' } },
        },
      },
      '/admin/insignias/{clave}': {
        patch: {
          summary: 'Edita o archiva una insignia sin afectar a quienes ya la ganaron',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [{ name: 'clave', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              nombre: { type: 'string' },
              cantidad: { type: 'integer', minimum: 1 },
              puntos: { type: 'integer', minimum: 0, maximum: 500 },
              archivada: { type: 'boolean' },
            },
          }),
          responses: { '200': { description: 'Insignia actualizada' } },
        },
      },
      '/familias/ninos/{personaId}/racha': {
        get: {
          summary: 'Estado de la racha deportiva y retos seguros de esta semana para el niño',
          tags: ['Familias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: {
            '200': { description: 'Racha actual, últimos 7 días, comodines, insignias y misiones' },
            '404': { description: 'Niño no encontrado o sin permiso' },
          },
        },
      },
      '/familias/ninos/{personaId}/racha/config': {
        put: {
          summary:
            'Configura días de entreno (mínimo 1 de descanso), rango de edad y pausa por lesión',
          tags: ['Familias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              diasEntreno: {
                type: 'array',
                maxItems: 6,
                items: { type: 'integer', minimum: 0, maximum: 6 },
              },
              rangoEdad: {
                type: ['string', 'null'],
                enum: ['6_8', '9_11', '12_14', '15_mas', null],
              },
              pausada: { type: 'boolean' },
              pausadaDesde: { type: ['string', 'null'], format: 'date' },
              pausadaMotivo: { type: ['string', 'null'], maxLength: 80 },
            },
          }),
          responses: {
            '200': { description: 'Configuración actualizada y estado de la racha' },
            '400': { description: 'Configuración inválida (p. ej. sin día de descanso)' },
            '403': { description: 'Requiere Yako Plus en academia' },
          },
        },
      },
      '/familias/ninos/{personaId}/racha/dias/{fecha}': {
        put: {
          summary:
            'Marca o limpia un día dentro de los últimos 7 días (entrene, jugue, descanse, reto o comodin)',
          tags: ['Familias'],
          security: SEGURIDAD_SESION,
          parameters: [
            paramUuid('personaId'),
            {
              name: 'fecha',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'date' },
            },
          ],
          requestBody: jsonBody({
            type: 'object',
            required: ['marca'],
            properties: {
              marca: {
                type: ['string', 'null'],
                enum: ['entrene', 'jugue', 'descanse', 'reto', 'comodin', null],
              },
              origen: { type: 'string', enum: ['familia', 'jugador'] },
            },
          }),
          responses: {
            '200': { description: 'Día actualizado y estado recalculado de la racha' },
            '400': { description: 'Fecha fuera de los últimos 7 días' },
            '409': { description: 'Sin comodines disponibles en ese mes' },
          },
        },
      },
      '/familias/ninos/{personaId}/retos/{retoId}/completar': {
        post: {
          summary: 'Marca un reto semanal seguro como completado y suma +1 a la racha del día',
          tags: ['Familias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId'), paramUuid('retoId')],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              origen: { type: 'string', enum: ['familia', 'jugador'] },
            },
          }),
          responses: {
            '201': { description: 'Reto registrado y racha actualizada' },
            '400': { description: 'Reto no seguro para la edad del niño' },
            '403': { description: 'Reto de posición requiere Yako Plus' },
          },
        },
      },
      '/familias/planes-publicos': {
        get: {
          summary: 'Tarifas públicas y reglas Freemium de los planes de familias (leídas de .env)',
          tags: ['Familias'],
          responses: {
            '200': { description: 'Precios anuales/mensuales, Nequi y regla de referidos' },
          },
        },
      },
      '/familias/ninos/{personaId}/plan': {
        get: {
          summary: 'Plan efectivo del niño, historial de pagos Nequi y progreso de referidos',
          tags: ['Familias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: {
            '200': { description: 'Estado efectivo del plan, pagos y referidos' },
            '404': { description: 'Niño no encontrado' },
          },
        },
      },
      '/familias/ninos/{personaId}/historia-unida': {
        get: {
          summary:
            'Historia unida (equipo de barrio + entrenos por fuera) y plan del niño en academia',
          tags: ['Familias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: {
            '200': {
              description: 'Plan efectivo, entrenos por fuera e historia del equipo de barrio',
            },
            '404': { description: 'Niño no encontrado' },
          },
        },
      },
      '/familias/ninos/{personaId}/pagos': {
        post: {
          summary: 'Reporta un pago por Nequi para activar plan Jugador o Equipo (anual o mensual)',
          tags: ['Familias'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['plan', 'periodo', 'referencia'],
            properties: {
              plan: { type: 'string', enum: ['jugador', 'equipo'] },
              periodo: { type: 'string', enum: ['anual', 'mensual'] },
              referencia: { type: 'string', minLength: 3, maxLength: 120 },
            },
          }),
          responses: { '201': { description: 'Pago registrado en revisión' } },
        },
      },
      '/admin/familias': {
        get: {
          summary:
            'Panel de administración de familias que pagan, comprobantes Nequi pendientes y referidos (sin datos de menores)',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Resumen, pagos pendientes y suscripciones' } },
        },
      },
      '/admin/familias/pagos/{pagoId}/aprobar': {
        post: {
          summary:
            'Aprueba un pago Nequi en 1 clic, extiende vigencia y acredita referidos si aplica',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('pagoId')],
          responses: { '201': { description: 'Pago aprobado y plan actualizado' } },
        },
      },
      '/admin/familias/pagos/{pagoId}/rechazar': {
        post: {
          summary: 'Rechaza un comprobante Nequi indicando el motivo',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('pagoId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['motivo'],
            properties: { motivo: { type: 'string', minLength: 3, maxLength: 200 } },
          }),
          responses: { '201': { description: 'Pago rechazado' } },
        },
      },
      '/admin/familias/planes/{personaId}/regalar-dias': {
        post: {
          summary: 'Regala días a una suscripción familiar extendiendo su fecha de vigencia',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['dias'],
            properties: {
              dias: { type: 'integer', minimum: 1, maximum: 365 },
              plan: { type: 'string', enum: ['jugador', 'equipo'] },
              motivo: { type: 'string', maxLength: 120 },
            },
          }),
          responses: { '201': { description: 'Días acreditados' } },
        },
      },
      '/admin/familias/planes/{personaId}/cancelar': {
        post: {
          summary: 'Baja una suscripción familiar a Gratis ($0) sin borrar datos',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('personaId')],
          responses: { '201': { description: 'Plan pasado a Gratis' } },
        },
      },
      '/admin/denuncias': {
        get: {
          summary: 'Fotos denunciadas en equipos de familias. No dice quién denunció',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [
            {
              name: 'estado',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['pendiente', 'restaurada', 'retirada'] },
            },
          ],
          responses: { '200': { description: 'Por defecto, las pendientes' } },
        },
      },
      '/admin/denuncias/{denunciaId}/foto': {
        get: {
          summary: 'La foto denunciada en un equipo de familias',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('denunciaId')],
          responses: { '200': { description: 'Imagen binaria' } },
        },
      },
      '/admin/denuncias/{denunciaId}': {
        patch: {
          summary: 'Decide si la foto vuelve, se retira o es un caso grave (bloquea la cuenta)',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          parameters: [paramUuid('denunciaId')],
          requestBody: jsonBody({
            type: 'object',
            required: ['accion'],
            properties: {
              accion: { type: 'string', enum: ['restaurar', 'retirar', 'escalar_caso_grave'] },
              nota: { type: 'string', maxLength: 500 },
            },
          }),
          responses: {
            '200': { description: 'Resuelta' },
            '409': { description: 'Ya fue resuelta' },
          },
        },
      },
      '/admin/planes': {
        get: {
          summary: 'Lee la configuración editable de planes de familias y academias',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          responses: { '200': { description: 'Parámetros vigentes de planes' } },
        },
      },
      '/admin/planes/familias': {
        put: {
          summary: 'Actualiza precios, reglas y Nequi de los planes de familias',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: [
              'partidosCompletosGratis',
              'jugadorMes',
              'jugadorAnio',
              'equipoMes',
              'equipoAnio',
              'referidosParaMesGratis',
              'nequiTitular',
            ],
            properties: {
              partidosCompletosGratis: { type: 'integer', minimum: 0, maximum: 1 },
              jugadorMes: { type: 'integer', minimum: 0 },
              jugadorAnio: { type: 'integer', minimum: 0 },
              equipoMes: { type: 'integer', minimum: 0 },
              equipoAnio: { type: 'integer', minimum: 0 },
              referidosParaMesGratis: { type: 'integer', minimum: 1, maximum: 50 },
              nequiNumero: { type: 'string', nullable: true },
              nequiTitular: { type: 'string', minLength: 1 },
            },
          }),
          responses: { '200': { description: 'Parámetros actualizados' } },
        },
      },
      '/admin/planes/academias': {
        put: {
          summary: 'Actualiza la tarifa base, días de prueba e instrucciones de pago de academias',
          tags: ['Admin'],
          security: SEGURIDAD_SESION,
          requestBody: jsonBody({
            type: 'object',
            required: ['precioPorNino', 'diasGracia', 'diaVencimiento', 'diaSoloLectura'],
            properties: {
              precioPorNino: { type: 'integer', minimum: 0 },
              diasGracia: { type: 'integer', minimum: 1, maximum: 365 },
              diaVencimiento: { type: 'integer', minimum: 1, maximum: 28 },
              diaSoloLectura: { type: 'integer', minimum: 1, maximum: 28 },
              instruccionesPago: { type: 'string', nullable: true },
            },
          }),
          responses: { '200': { description: 'Parámetros actualizados' } },
        },
      },
      '/openapi.json': {
        get: {
          summary: 'Documento OpenAPI 3.1 de la API del panel',
          tags: ['Meta'],
          responses: { '200': { description: 'Especificación OpenAPI 3.1' } },
        },
      },
    },
  };
}
