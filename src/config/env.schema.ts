import { z } from 'zod';

const booleanoDesdeTexto = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const PAQUETES_ANUNCIOS =
  'Promesa:200:18900,Talento:450:39900,Crack:900:75900,Estrella:1900:151900,Leyenda:4200:319900';

/** `200:20000,500:45000` → mensajes y precio en pesos, del más pequeño al más grande. */
const paquetesDesdeTexto = z
  .string()
  .regex(
    /^[^:,]{1,30}:\s*[1-9]\d{0,5}\s*:\s*\d{1,9}\s*(,[^:,]{1,30}:\s*[1-9]\d{0,5}\s*:\s*\d{1,9}\s*)*$/,
    'WHATSAPP_PAQUETES_ANUNCIOS va como nombre:mensajes:pesos separados por comas, por ejemplo Promesa:200:18900,Talento:450:39900',
  )
  .transform((texto) =>
    texto
      .split(',')
      .map((p) => p.split(':').map((dato) => dato.trim()))
      .map(([nombre, mensajes, precio]) => ({
        nombre,
        mensajes: Number(mensajes),
        precio: Number(precio),
      }))
      .sort((a, b) => a.mensajes - b.mensajes),
  );

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z.enum(['error', 'warn', 'log', 'debug', 'verbose']).default('log'),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL es obligatoria'),
    DATABASE_MIGRATION_URL: z.string().optional(),

    /**
     * Opcional a propósito. Redis acelera el partido en vivo pero no es fuente
     * de verdad: sin él, el bot arranca igual y `/health` reporta `degradado`.
     * Exigirlo impediría desplegar antes de tener el Redis listo, sin ninguna
     * ganancia de seguridad.
     */
    REDIS_URL: z.string().min(1).optional(),

    TELEGRAM_BOT_TOKEN: z.string().min(1, 'TELEGRAM_BOT_TOKEN es obligatorio'),
    TELEGRAM_WEBHOOK_SECRET: z
      .string()
      .min(16, 'TELEGRAM_WEBHOOK_SECRET debe tener al menos 16 caracteres')
      .max(256),
    TELEGRAM_WEBHOOK_URL: z.string().url().optional(),
    /**
     * Usuario del bot, sin @. Solo se usa para armar el enlace de invitación
     * `t.me/<usuario>?start=inv_…`; sin él, la invitación se comparte como
     * código y todo lo demás sigue igual.
     */
    TELEGRAM_BOT_USERNAME: z
      .string()
      .regex(/^[A-Za-z0-9_]{4,32}$/, 'TELEGRAM_BOT_USERNAME debe ser el usuario del bot, sin @')
      .optional(),

    /**
     * Enciende el reloj de tareas en producción (cierre de mes, recordatorios,
     * solo lectura y avisos) y protege las rutas `/tareas/*` para correrlas a
     * mano. Sin él no existen (404) y no se factura sola ninguna academia.
     */
    TAREAS_SECRETO: z
      .string()
      .min(16, 'TAREAS_SECRETO debe tener al menos 16 caracteres')
      .max(256)
      .optional(),

    /**
     * Origen del panel web (por ejemplo https://panel.yako.co). Con él, la
     * API acepta pedidos de ese origen con credenciales (CORS). Sin él no se
     * habilita CORS: el panel debe llamar desde el mismo sitio o por su
     * servidor.
     */
    PANEL_ORIGEN: z.string().url().optional(),

    /**
     * WebAuthn (passkeys: huella / Face ID). Todos opcionales: si no se definen,
     * `rpID` y `origin` se derivan de `PANEL_ORIGEN` (o `localhost` en dev/test).
     * `WEBAUTHN_ORIGIN` admite varios orígenes separados por coma.
     */
    WEBAUTHN_RP_ID: z.string().min(1).optional(),
    WEBAUTHN_RP_NAME: z.string().min(1).default('Yako'),
    WEBAUTHN_ORIGIN: z
      .string()
      .min(1)
      .refine(
        (valor) => {
          const origenes = valor
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean);
          if (origenes.length === 0) return false;
          return origenes.every((o) => {
            try {
              const url = new URL(o);
              return url.protocol === 'https:' || url.protocol === 'http:';
            } catch {
              return false;
            }
          });
        },
        { message: 'WEBAUTHN_ORIGIN debe contener una o más URLs http(s) separadas por coma' },
      )
      .optional(),

    /**
     * Chat de Telegram (privado o grupo) del equipo de Yako para alertas
     * internas (por ejemplo, academias con muchos cambios de estado repetidos).
     * Opcional: sin él, la alerta queda igualmente guardada en BD y en el log.
     */
    YAKO_ALERTAS_CHAT_ID: z.string().min(1).optional(),

    /**
     * Precio al mes por niño activo (tarifa base de tramo 1: 1–100; tramo 2: 80%; tramo 3: 60%),
     * porcentaje de reparto para Yako al trasladar el cobro a familias, y días de prueba.
     * Son los que se facturan y los que muestra la página de inicio. Sin precio o días en `.env`
     * valen los de la tabla `parametros_facturacion`.
     */
    YAKO_PRECIO_POR_NINO: z.coerce.number().int().min(0).optional(),
    YAKO_PORCENTAJE_REPARTO: z.coerce.number().int().min(1).max(100).optional(),
    YAKO_DIAS_PRUEBA: z.coerce.number().int().min(1).max(365).optional(),

    /**
     * Los planes de los equipos de familias, aparte de lo que pagan las academias:
     * Freemium ($0 siempre) + primer partido completo abierto, precios anuales/mensuales,
     * referidos (1 mes gratis cada N familias que paguen) y datos de Nequi Fase 1.
     */
    YAKO_FAMILIA_DIAS_GRATIS: z.coerce.number().int().min(1).max(365).default(30),
    YAKO_FAMILIA_PARTIDOS_COMPLETOS_GRATIS: z.coerce.number().int().min(0).max(20).default(1),
    YAKO_JUGADOR_MES: z.coerce.number().int().min(0).default(9_900),
    YAKO_JUGADOR_ANIO: z.coerce.number().int().min(0).default(79_900),
    YAKO_EQUIPO_MES: z.coerce.number().int().min(0).default(19_900),
    YAKO_EQUIPO_ANIO: z.coerce.number().int().min(0).default(159_900),
    YAKO_PLUS_MES: z.coerce.number().int().min(0).default(4_900),
    YAKO_PLUS_ANIO: z.coerce.number().int().min(0).default(39_900),
    YAKO_REFERIDOS_PARA_MES_GRATIS: z.coerce.number().int().min(1).max(50).default(5),
    YAKO_NEQUI_NUMERO: z.string().min(1).optional(),
    YAKO_NEQUI_TITULAR: z.string().min(1).default('Yako'),

    /** Correo que recibe las solicitudes de las páginas públicas. */
    SOLICITUDES_CORREO: z.email().default('hola@yako.futbol'),
    /** Clave de Resend para mandar correos. Sin ella las solicitudes solo quedan guardadas. */
    RESEND_API_KEY: z.string().min(1).optional(),
    RESEND_API_URL: z.string().url().default('https://api.resend.com'),
    /** Quién firma el correo: su dominio debe estar verificado en Resend. */
    CORREO_REMITENTE: z.string().min(3).default('Yako <avisos@yako.futbol>'),

    /**
     * Avisos en el navegador y en la app instalada (Web Push). Las dos llaves salen de
     * `npx web-push generate-vapid-keys`; sin ellas quedan apagados. Cambiarlas
     * obliga a cada persona a prenderlos otra vez.
     */
    PUSH_VAPID_PUBLICA: z
      .string()
      .regex(/^[A-Za-z0-9_-]{87}$/, 'PUSH_VAPID_PUBLICA debe ser la llave pública VAPID')
      .optional(),
    PUSH_VAPID_PRIVADA: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/, 'PUSH_VAPID_PRIVADA debe ser la llave privada VAPID')
      .optional(),
    /** A quién le escriben Google o Apple si algo falla. */
    PUSH_CONTACTO: z
      .string()
      .regex(/^(mailto:|https:\/\/)\S+$/, 'PUSH_CONTACTO va como mailto:correo o https://…')
      .default('mailto:hola@yako.futbol'),

    WHATSAPP_ENABLED: booleanoDesdeTexto,
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_VERIFY_TOKEN: z.string().optional(),
    WHATSAPP_APP_SECRET: z.string().optional(),
    /** Número público de Yako con indicativo (573001234567), para armar los enlaces `wa.me`. */
    WHATSAPP_NUMERO: z
      .string()
      .regex(/^\d{8,15}$/, 'WHATSAPP_NUMERO va con indicativo y solo dígitos, como 573001234567')
      .optional(),
    /** Avisos a las familias (partidos, cobros y comunicados). Necesita las plantillas aprobadas. */
    WHATSAPP_AVISOS_ENABLED: booleanoDesdeTexto,
    /** La bolsa mensual de mensajes cobrados de una academia: sus niños activos por este número. */
    WHATSAPP_MENSAJES_POR_NINO: z.coerce.number().int().min(0).default(50),
    /** Publicidad de las academias. Necesita los avisos prendidos, R2 y sus plantillas aprobadas. */
    WHATSAPP_ANUNCIOS_ENABLED: booleanoDesdeTexto,
    /** Los anuncios que trae el plan cada mes: niños activos por este número. No se acumulan. */
    WHATSAPP_ANUNCIOS_POR_NINO: z.coerce.number().int().min(0).default(4),
    /** Paquetes que se pueden comprar, como `nombre:mensajes:pesos` separados por comas. */
    WHATSAPP_PAQUETES_ANUNCIOS: paquetesDesdeTexto.prefault(PAQUETES_ANUNCIOS),
    WHATSAPP_API_URL: z.string().url().default('https://graph.facebook.com'),
    WHATSAPP_API_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default('v27.0'),

    /**
     * IA (preguntas por texto libre). Todo opcional: sin la clave del proveedor elegido el
     * texto libre no va a la IA y el resto del bot sigue igual. Cambiar de
     * proveedor o de modelo es solo cambiar estas variables (ver `src/ia`).
     */
    IA_PROVEEDOR: z.enum(['openai', 'meta']).default('openai'),
    /** Sin esto, el modelo por defecto del proveedor (`MODELO_POR_DEFECTO`). */
    IA_MODELO: z.string().min(1).optional(),
    OPENAI_API_KEY: z.string().min(1).optional(),
    /** Meta Model API (Muse), para `IA_PROVEEDOR=meta`. */
    META_API_KEY: z.string().min(1).optional(),
    /** Cuánto razona Muse (solo Meta). `low` responde rápido; subir si las respuestas son flojas. */
    IA_ESFUERZO: z.enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']).default('low'),
    /** Preguntas del staff por equipo y por día: tope de costo. */
    IA_PREGUNTAS_POR_DIA: z.coerce.number().int().positive().default(30),
    /** Preguntas del director a nivel academia por día: tope de costo. */
    IA_PREGUNTAS_ACADEMIA_POR_DIA: z.coerce.number().int().positive().default(20),
    /** Preguntas de cada familia por día (sobre su hijo), aparte del tope del staff. */
    IA_PREGUNTAS_FAMILIA_POR_DIA: z.coerce.number().int().positive().default(5),

    /**
     * Campeonatos — programa de organizadores aliados y cobro por torneo (Fase 4D).
     * Todos opcionales con valores por defecto; editables desde `.env` sin tocar código.
     */
    /** Precio base en COP por torneo para un organizador sin academia (0 = gratis). */
    TORNEO_PRECIO_ORGANIZADOR: z.coerce.number().int().min(0).default(150_000),
    /** Mínimo de academias cliente de Yako confirmadas para que el torneo salga gratis. */
    TORNEO_GRATIS_MIN_CLIENTES: z.coerce.number().int().positive().default(5),
    /** Mínimo de academias referidas activadas en ventana para que el torneo salga gratis. */
    TORNEO_GRATIS_MIN_REFERIDAS: z.coerce.number().int().positive().default(2),
    /** Créditos que gana el organizador por cada academia referida que activa Yako. */
    TORNEO_CREDITOS_POR_REFERIDA: z.coerce.number().int().positive().default(1),
    /** Créditos necesarios para canjear un torneo gratis. */
    TORNEO_CREDITOS_COSTO: z.coerce.number().int().positive().default(2),
    /** Ventana en días desde la creación del referido para que su activación cuente. */
    TORNEO_VENTANA_REFERIDOS_DIAS: z.coerce.number().int().positive().default(90),

    /**
     * Almacenamiento de objetos privado (Cloudflare R2, compatible con S3) para
     * fotos autorizadas de menores (Ley 1581). Todas opcionales: si no se definen,
     * el servicio arranca normal y la subida directa de archivos queda apagada.
     */
    R2_ACCOUNT_ID: z.string().min(1).optional(),
    /** Override opcional del endpoint S3 (útil para pruebas locales o MinIO). */
    R2_ENDPOINT: z.string().url().optional(),
    R2_ACCESS_KEY_ID: z.string().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    R2_BUCKET: z.string().min(1).optional(),

    /**
     * Módulo Comunidad — días que se conserva oculta en R2 una foto retirada
     * como evidencia antes de purgarla automáticamente (editable desde `.env`).
     */
    COMUNIDAD_EVIDENCIA_DIAS: z.coerce.number().int().positive().default(90),
    /** Plazo de retención de evidencia para casos graves (reporte a autoridades). */
    COMUNIDAD_EVIDENCIA_GRAVE_DIAS: z.coerce.number().int().positive().default(365),
    /**
     * Secreto del equipo interno de Yako para operar casos graves de Comunidad
     * (descartar falsos reportes graves y levantar bloqueos). Sin él devuelve 404.
     */
    YAKO_ADMIN_SECRETO: z
      .string()
      .min(16, 'YAKO_ADMIN_SECRETO debe tener al menos 16 caracteres')
      .max(256)
      .optional(),

    /**
     * UUIDs de los superadministradores iniciales de Yako (`/admin` y `/api/v1/admin/*`),
     * separados por coma. Si está vacío nadie entra desde `.env`.
     */
    YAKO_SUPERADMINS: z
      .string()
      .optional()
      .transform((valor) =>
        valor
          ? valor
              .split(',')
              .map((id) => id.trim())
              .filter(Boolean)
          : [],
      )
      .refine(
        (ids) =>
          ids.every((id) =>
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
          ),
        { message: 'YAKO_SUPERADMINS debe contener UUIDs válidos separados por coma' },
      ),
  })
  // Si alguien enciende WhatsApp, exigimos la config completa en el arranque
  // en vez de fallar en el primer mensaje entrante.
  .refine(
    (env) =>
      !env.WHATSAPP_ENABLED ||
      Boolean(
        env.WHATSAPP_PHONE_NUMBER_ID &&
        env.WHATSAPP_ACCESS_TOKEN &&
        env.WHATSAPP_VERIFY_TOKEN &&
        env.WHATSAPP_APP_SECRET &&
        env.WHATSAPP_NUMERO,
      ),
    {
      message:
        'WHATSAPP_ENABLED=true requiere WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN, WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET y WHATSAPP_NUMERO',
      path: ['WHATSAPP_ENABLED'],
    },
  )
  .refine((env) => Boolean(env.PUSH_VAPID_PUBLICA) === Boolean(env.PUSH_VAPID_PRIVADA), {
    message: 'PUSH_VAPID_PUBLICA y PUSH_VAPID_PRIVADA van juntas',
    path: ['PUSH_VAPID_PRIVADA'],
  })
  // Si se configura alguna variable de R2, exigir el conjunto completo al arrancar.
  .refine(
    (env) => {
      const alguna = Boolean(
        env.R2_ACCOUNT_ID ||
        env.R2_ENDPOINT ||
        env.R2_ACCESS_KEY_ID ||
        env.R2_SECRET_ACCESS_KEY ||
        env.R2_BUCKET,
      );
      if (!alguna) return true;
      return Boolean(
        (env.R2_ACCOUNT_ID || env.R2_ENDPOINT) &&
        env.R2_ACCESS_KEY_ID &&
        env.R2_SECRET_ACCESS_KEY &&
        env.R2_BUCKET,
      );
    },
    {
      message:
        'Configurar R2 requiere R2_ACCOUNT_ID (o R2_ENDPOINT), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY y R2_BUCKET',
      path: ['R2_BUCKET'],
    },
  );

export type Env = z.infer<typeof envSchema>;

/**
 * Valida el entorno al arrancar. Preferimos que el proceso no levante a que
 * descubra una variable faltante en medio de un partido.
 *
 * Antes de validar se descartan las claves con cadena vacía: dotenv convierte
 * una línea `CLAVE=` en `''`, y `''` no pasa `.url()` ni `.min(1)`. Sin esto,
 * copiar `.env.example` —que trae varias así— impediría arrancar, cuando la
 * intención evidente de esa línea es "no configurada".
 */
export function validarEnv(config: Record<string, unknown>): Env {
  const sinVacias = Object.fromEntries(Object.entries(config).filter(([, valor]) => valor !== ''));

  const resultado = envSchema.safeParse(sinVacias);

  if (!resultado.success) {
    const detalle = resultado.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(raiz)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuracion de entorno invalida:\n${detalle}`);
  }

  return resultado.data;
}
