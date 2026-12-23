# Despliegue

Yako corre como un servicio Node en **Dokploy**, con Postgres en **Supabase** y sin Redis.

| Recurso       | Dónde                                                                   |
| ------------- | ----------------------------------------------------------------------- |
| Servicio      | Dokploy (`dokploy.togoapp.co`) · aplicación `yako-bot`                  |
| URL pública   | `https://yako-bot-f1c8ea-204-168-171-148.sslip.io`                      |
| Base de datos | Supabase · proyecto `yako` (`hooyfaxknoetfmweazmy`, región `us-east-1`) |
| Redis         | Sin configurar — el bot funciona sin él (`redis: "no_configurado"`)     |

```
Telegram ──webhook──▶ Dokploy (app yako-bot) ──▶ Supabase (Postgres)
```

Dokploy sigue la rama `main` del repo (`customGitBranch: main`, `autoDeploy` ante
`push`): cada merge dispara un despliegue solo, que construye la imagen con el
`Dockerfile` y la levanta.

## Releases

1. Mergear a `main` (el despliegue es automático).
2. Crear el tag anotado y la GitHub Release: `git tag -a vX.Y.Z && git push origin vX.Y.Z`
   y `gh release create vX.Y.Z`.
3. `/health` reporta la versión de `package.json` (o `APP_VERSION` si está definida),
   así que el bump de versión va en el mismo cambio: tag y `package.json` no pueden
   divergir sin que `/health` mienta.

---

## Variables de entorno

| Variable                       | Obligatoria | De dónde sale                                                                                        |
| ------------------------------ | :---------: | ---------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                     |      —      | `production`                                                                                         |
| `PORT`                         |      —      | El contenedor escucha 3000; Dokploy publica el dominio hacia ese puerto                              |
| `APP_VERSION`                  |      —      | Opcional: si se define, `/health` la reporta en vez de la de `package.json`                          |
| `DATABASE_URL`                 |     ✅      | Supabase → Settings → Database → Connection string → **Transaction pooler** (puerto 6543)            |
| `DATABASE_MIGRATION_URL`       |     ✅      | La misma pantalla → **Direct connection** (puerto 5432)                                              |
| `TELEGRAM_BOT_TOKEN`           |     ✅      | BotFather                                                                                            |
| `TELEGRAM_WEBHOOK_SECRET`      |     ✅      | Cadena aleatoria: `openssl rand -hex 32`                                                             |
| `TELEGRAM_WEBHOOK_URL`         |      —      | El dominio público de Dokploy                                                                        |
| `REDIS_URL`                    |      —      | Upstash → la URL `rediss://…`                                                                        |
| `OPENAI_API_KEY`               |      —      | platform.openai.com → API keys. Sin ella, la IA queda apagada                                        |
| `META_API_KEY`                 |      —      | dev.meta.ai → API keys. Para `IA_PROVEEDOR=meta`                                                     |
| `IA_ESFUERZO`                  |      —      | Solo Meta: cuánto razona Muse (`low` por defecto; `medium` si responde flojo)                        |
| `IA_PROVEEDOR`                 |      —      | `openai` (por defecto) o `meta` (Muse). Se usa solo el elegido                                       |
| `IA_MODELO`                    |      —      | Por defecto `gpt-4o-mini` (openai) o `muse-ember-1.1` (meta). Cambiar de modelo es esto              |
| `IA_PREGUNTAS_POR_DIA`         |      —      | Tope de preguntas y análisis del staff por equipo y por día (por defecto 30)                         |
| `IA_PREGUNTAS_FAMILIA_POR_DIA` |      —      | Tope de preguntas y análisis de cada familia por día, aparte del staff (por defecto 5)               |
| `PANEL_ORIGEN`                 |  Con panel  | Origen del panel (`https://panel…`): CORS con cookie, origen de las passkeys y enlace de `/invitado` |
| `WEBAUTHN_ORIGIN`              |      —      | Orígenes de las passkeys, separados por coma. Si falta, se usa `PANEL_ORIGEN`                        |
| `WEBAUTHN_RP_ID`               |      —      | Dominio de las passkeys. Si falta, sale del primer origen                                            |

Las cuatro obligatorias se validan al arrancar: si falta alguna, el proceso no levanta y el log dice
cuál. Es deliberado — es preferible un despliegue que falla claro a un bot a medio configurar
respondiéndole mal a la gente en mitad de un partido.

### La IA es opcional

No hay comando: lo que se escribe sin `/` y fuera de otra conversación es una pregunta para la IA.
El staff (Editor o Admin) pregunta sobre todo el equipo; una familia vinculada a un jugador, solo
sobre su hijo (las herramientas de plantel no se le ofrecen ni se ejecutan, y la ficha de otro
chico vuelve como error). Necesita la clave del proveedor elegido (`OPENAI_API_KEY` para
`IA_PROVEEDOR=openai`, `META_API_KEY` para `IA_PROVEEDOR=meta`). Los dos pueden tener su clave
cargada a la vez; se usa solo el de `IA_PROVEEDOR`, y pasar de uno a otro es cambiar esa variable
(y `IA_MODELO`, si no sirve el de por defecto) y redesplegar. Sin ella el texto suelto se responde como siempre, `/ayuda` no la menciona
y el log de arranque dice `IA apagada`. Con ella dice `IA activa: openai / gpt-4o-mini`. A la IA nunca le llegan nombres de
chicos (van como alias, `J19`), y cada respuesta queda en `consultas_ia`, también con alias, para
comparar modelos y ver las calificaciones 👍/👎.

### Por qué dos URLs, y por qué las dos van por el pooler

La aplicación usa el **pooler en modo transaction** (puerto 6543), que aguanta muchas conexiones
cortas pero no soporta prepared statements — por eso el cliente va con `prepare: false`. Las
**migraciones** usan el **pooler en modo session** (puerto 5432), que sí mantiene una sesión larga
para ejecutar DDL.

> **No uses la conexión directa (`db.<ref>.supabase.co`).** En el plan gratuito de Supabase ese host
> resuelve **solo a IPv6**, y desde Dokploy no es alcanzable: el despliegue se queda ~40 segundos
> intentando conectar y falla por timeout. El pooler sí tiene IPv4.
>
> Ambas URLs usan el host `aws-0-us-east-1.pooler.supabase.com` y el usuario
> `postgres.<ref-del-proyecto>`. Si el host no es el correcto, el error es explícito:
> `tenant/user postgres.<ref> not found`. La cadena buena está siempre en
> Settings → Database → Connection string.

### Redis es opcional a propósito

Sin `REDIS_URL` el bot arranca igual y `/health` responde `redis: "no_configurado"` con
`estado: "ok"`. Redis acelera la lectura de sesión y descarta reentregas del webhook, pero no es
fuente de verdad: la detección de goles duplicados vive en Postgres desde la Fase 3
([ADR-0004](adr/0004-dedup-atomico-en-postgres.md)) y el estado conversacional se escribe siempre en
Postgres. Exigirlo solo lograría que una caída de la caché tumbara el bot.

`degradado` está reservado para cuando algo que **esperábamos** que funcione no funciona: un Redis
configurado que deja de responder. No haberlo configurado es una decisión, no una avería — y marcarla
como tal convertía el estado normal del servicio en una alarma permanente.

---

## Estado

El servicio está **desplegado y funcionando**. El arranque deja esta traza:

```
Aplicando migraciones... → Migraciones aplicadas.
Mapped {/health, GET} · Mapped {/webhook/telegram, POST}
Webhook registrado en https://yako-bot-f1c8ea-204-168-171-148.sslip.io
Yako escuchando en el puerto 3000
```

### Pendientes

1. **Rotar las credenciales.** El token del bot y la contraseña de la base se compartieron por chat
   durante la puesta en marcha, así que hay que darlos por comprometidos: `/revoke` en BotFather y
   _Reset database password_ en Supabase. Después se actualizan en Dokploy → Applications →
   `yako-bot` → Environment.
2. **Redis** (opcional, y hoy no aporta gran cosa). Ahorra una consulta a Postgres por
   toque de botón, de las ~25-30 que hace cargar un gol; el peso real está en la latencia de región,
   no en la caché. Revisarlo si algún día hace falta pub/sub para sincronizar paneles, rate limiting,
   o si crece la carga.
3. **Rama por defecto en GitHub.** Ya es `main`. Todavía se puede borrar
   `claude/football-stats-bot-i95v3b`, cuyos commits ya viven en las ramas de fase.

---

## Puesta en marcha

### 1. Supabase

Proyecto creado y migraciones aplicadas. Para obtener las cadenas de conexión:
**Settings → Database → Connection string**, y copiar las dos variantes de la tabla de arriba.

Al copiarlas hay que reemplazar `[YOUR-PASSWORD]` por la contraseña de la base de datos.

### 2. Upstash (Redis)

1. Crear cuenta en [upstash.com](https://upstash.com) y una base **Redis** nueva.
2. Región `us-east-1`, para que quede cerca de Dokploy y Supabase.
3. Copiar la URL que empieza con `rediss://` (con doble `s`: es la que usa TLS).

El plan gratuito da 256 MB y 500.000 comandos al mes. Yako consume muy poco: solo trabaja durante los
partidos, y son unos pocos comandos por evento.

### 3. Dokploy

La aplicación `yako-bot` ya está creada y conectada al repositorio (rama `main`, despliegue
automático ante `push`). Los secretos viven en **Applications → `yako-bot` → Environment**;
al guardarlos, Dokploy redespliega solo.

### 4. Webhook de Telegram

No hay que hacer nada a mano: al arrancar, el bot registra el webhook contra
`TELEGRAM_WEBHOOK_URL` pasando el `TELEGRAM_WEBHOOK_SECRET`. En el log aparece
`Webhook registrado en …`.

Para comprobarlo desde fuera:

```bash
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```

Debe mostrar la URL pública y `pending_update_count` en 0, sin `last_error_message`.

---

## Comprobar que quedó bien

```bash
curl https://yako-bot-f1c8ea-204-168-171-148.sslip.io/health
```

- `{"estado":"ok", "redis":"no_configurado"}` — lo normal hoy: no hay Redis y no hace falta.
- `{"estado":"ok", "redis":"ok"}` — hay Redis y responde.
- `{"estado":"degradado", "redis":"caido"}` — hay `REDIS_URL` pero no responde. El bot funciona
  contra Postgres; conviene revisarlo, pero no es una caída.
- `{"postgres":"caido"}` — esto sí es grave: revisar `DATABASE_URL`.

Y la prueba de verdad: escribirle `/ayuda` al bot en Telegram.

---

## Facturación: tarea diaria y pagos

La facturación de Yako a las academias (ver `docs/yako-saas-plan.md`, sección 3b) necesita que algo
llame una vez al día a `POST /tareas/diarias`. Esa llamada aplica las inactivaciones programadas,
factura el mes anterior (todos los días, no solo el 1: si un día falla, el siguiente se pone al día
sin duplicar) y recalcula el estado de cada cuenta (recordatorios, vencida, solo lectura).

1. Generar el secreto (`openssl rand -hex 32`) y cargarlo como `TAREAS_SECRETO` en el entorno del bot.
   Sin esa variable el endpoint responde 404 y no se factura nada.
2. Programar el cron diario (Dokploy → Schedules, o cualquier cron externo), a primera hora de
   Colombia, por ejemplo `15 6 * * *` en `America/Bogota`:

```bash
curl -fsS -X POST -H "X-Tareas-Secreto: $TAREAS_SECRETO" https://<dominio-del-bot>/tareas/diarias
```

La respuesta dice qué se hizo:
`{"hoy":"…","inactivacionesAplicadas":0,"facturasCreadas":0,"otras":{"mensualidades":0,"recordatorios_cobro":0}}`
(`otras` son las tareas de otros módulos: las mensualidades de las familias y los recordatorios de
pago a los papás). Correrlo dos veces el mismo
día no duplica facturas, mensualidades ni recordatorios. Si alguna tarea falla, las demás igual corren
y el endpoint responde **500** con el nombre de la que falló: con `curl -f` el cron lo marca como
error (el detalle queda en el log del bot).

### Avisos de Comunidad: tarea de cada hora

El resumen de las 7 p. m. y los mensajes que esperan a las 8 a. m. necesitan una segunda llamada, a
`POST /tareas/cada-hora`, con el mismo secreto. Programarla en Dokploy → Schedules con `0 * * * *` en
`America/Bogota`:

```bash
curl -fsS -X POST -H "X-Tareas-Secreto: $TAREAS_SECRETO" https://<dominio-del-bot>/tareas/cada-hora
```

Las horas las decide el bot; la llamada solo le pregunta si hay algo por hacer. Correrla de más no
duplica nada, y también reintenta los mensajes que Telegram no aceptó (hasta tres veces). Sin ella, el
aviso de un partido que termina de día sale igual, pero no hay resumen del día ni salen los de la
noche. Para que los mensajes lleven el botón que abre el panel, `PANEL_ORIGEN` tiene que ser `https`.

**Pagos manuales** (transferencia, mientras no esté Wompi), desde una máquina con acceso a la base:

```bash
pnpm build && pnpm admin:pago <facturaId> <monto> <referencia>
```

La referencia (número de comprobante) no se puede repetir. Al registrar el pago la cuenta sale de
solo lectura en el acto y los admins reciben el aviso. Los valores de cobro (precio por niño, días
de gracia, día de vencimiento y de solo lectura, instrucciones de pago) están en la tabla
`parametros_facturacion` y se cambian sin desplegar. Las academias que existían al aplicar la
migración 0026 quedaron `exentas`: nunca se facturan ni se bloquean.

## API del panel (`/api/v1`)

La API del panel web vive en el mismo proceso que el bot. Toda ruta pide sesión: el token va en
`Authorization: Bearer <token>` o en la cookie httpOnly `yako_sesion`. Con cookie, los pedidos que
escriben deben llevar además `X-Yako-Panel: 1` (defensa contra CSRF). La base guarda solo el hash
del token. La sesión dura 30 días (academia) o 90 (familia) y se renueva al usarla.

Mientras no esté el ingreso con WhatsApp (Fase 2, entrega 2), una sesión se abre a mano desde una
máquina con acceso a la base:

```bash
pnpm build && pnpm admin:sesion <usuarioId | telegram:<id de Telegram>> [academia|familia]
```

Imprime el token una sola vez. Para cerrarla: `POST /api/v1/auth/salir` con ese token. Si el panel
corre en otro dominio, definir `PANEL_ORIGEN` para que el navegador pueda llamar a la API con la
cookie; sin esa variable no se habilita CORS.

**El panel y la API deben ser del mismo sitio.** La cookie es `SameSite=Lax`: el navegador la manda
entre subdominios del mismo dominio raíz (`panel.yako.co` → `api.yako.co`), pero **no** en un
`fetch(..., { credentials: 'include' })` entre sitios distintos (por ejemplo `yako.vercel.app` →
`api.yako.co`). Opciones válidas:

- panel y API en subdominios del mismo dominio propio (recomendado), o
- el panel reenvía `/api/*` a la API desde su propio servidor (rewrite o proxy de Next.js), así el
  navegador solo habla con el dominio del panel.

No se relaja a `SameSite=None`: abriría la puerta al CSRF que hoy frena `X-Yako-Panel` más la
cookie `Lax`.

Cuando la sesión se renueva (una vez al día de uso), la API reemite la cookie con el vencimiento
nuevo, para que el navegador no la borre en la fecha original.

---

## Panel web (`yako-panel`)

El panel Next.js vive en su propio repositorio, **calvocc/yako-panel**, y corre en Dokploy en el
mismo proyecto **Yako**, como la aplicación `yako-panel`:

| Qué       | Valor                                                                        |
| --------- | ---------------------------------------------------------------------------- |
| Dominio   | `https://yako-panel-t5n7zc-465980-204-168-171-148.sslip.io`                  |
| Fuente    | `git@github.com:calvocc/yako-panel.git`, rama `main`, llave SSH de Dokploy   |
| Build     | `Dockerfile` del repo (Next.js standalone, puerto 3000)                      |
| Variables | `NODE_ENV=production`, `API_URL` = URL pública de `yako-bot` (sin `/api/v1`) |

- El repositorio es privado: Dokploy lo lee con la llave `yako-panel (deploy key GitHub)`, cargada en
  GitHub como deploy key **de solo lectura** (`Dokploy yako-panel`). Para cambiarla, generar otra en
  Dokploy → SSH Keys y reemplazarla en GitHub → Settings → Deploy keys.
- **Redespliegue automático**: cada push a `main` de yako-panel lo despliega solo. GitHub avisa a
  Dokploy con un webhook (yako-panel → Settings → Webhooks, evento `push`, JSON) cuya URL es la que
  muestra Dokploy en la pestaña Deployments; esa URL dispara despliegues, así que no se comparte. Si
  se regenera en Dokploy, hay que actualizarla en GitHub. También se puede lanzar a mano con Deploy.
- El servidor del panel llama a la API con `Authorization: Bearer`, así que no le aplican las
  restricciones de cookie entre sitios de la sección anterior.
- Aun así, `yako-bot` **necesita `PANEL_ORIGEN`** con el dominio del panel: es el origen de las
  passkeys (huella o Face ID; sin él o sin `WEBAUTHN_ORIGIN`, la API no arranca las passkeys en
  producción) y arma el enlace que entrega `/invitado`. Hoy `PANEL_ORIGEN` y `WEBAUTHN_ORIGIN`
  apuntan al dominio del panel. Si el panel cambia de dominio, hay que cambiar las dos; las
  passkeys ya registradas quedan atadas al dominio anterior y cada usuario tendrá que registrar la
  suya de nuevo.
- **Ingreso provisional**: se abre una sesión desde la terminal de `yako-bot` en Dokploy
  (`node dist/scripts/crear-sesion.js telegram:<id de Telegram>`) y se pega el token en `/ingresar`.
- La migración `0033_panel_api_base` (tablas del panel) ya corrió en producción al desplegar el PR
  #78, porque `yako-bot` migra al arrancar. Antes de la próxima migración: `pg_dump` completo, como
  pide la regla de datos del plan.

---

## Migraciones

Corren **al arrancar** cada despliegue, con el `CMD` del `Dockerfile`
(`pnpm db:migrate && node dist/main`). Si una migración falla, el contenedor no levanta y la
versión anterior sigue sirviendo.

> El esquema inicial se aplicó directamente sobre Supabase, así que las cuatro migraciones quedaron
> registradas a mano en `drizzle.__drizzle_migrations`. Sin ese registro, el primer `db:migrate`
> intentaría crear todo de nuevo y fallaría. De aquí en adelante el flujo es el normal: Drizzle
> aplica solo lo pendiente.

Al cambiar el esquema en `src/db/schema/`:

```bash
pnpm db:generate     # genera el SQL a partir del esquema
pnpm db:check        # confirma que esquema y migraciones no divergieron
```

Hay que revisar el SQL generado antes de commitearlo, sobre todo si toca datos existentes.

### Antes de fusionar una migración: respaldo, huella y ensayo

Los datos de producción son los reales del prototipo y no se pueden perder ni modificar. Toda
migración es aditiva, y antes de fusionarla se hacen estos pasos:

1. **Respaldo.** Desde un computador propio (no desde el servidor), con `pg_dump` de la misma
   versión que Supabase (17) o una más nueva, por el _Session pooler_. La contraseña es la de
   `DATABASE_MIGRATION_URL`:

   ```bash
   pg_dump "postgresql://postgres.hooyfaxknoetfmweazmy:CONTRASEÑA@aws-0-us-east-1.pooler.supabase.com:5432/postgres" \
     --format=custom --no-owner --no-privileges --file yako-produccion-AAAA-MM-DD.dump
   ```

   El archivo tiene datos de niños: va a un lugar privado y no se comparte.

2. **Huella.** Se corre `scripts/huella-produccion.sql` en el _SQL Editor_ de Supabase y se
   guarda el resultado. Solo devuelve conteos y hashes por tabla, no datos personales.

3. **Ensayo (opcional, recomendado).** Sobre una copia local del dump, en la rama a fusionar:

   ```bash
   scripts/ensayar-migracion.sh yako-produccion-AAAA-MM-DD.dump
   ```

   El script levanta un Postgres desechable con Docker (o usa `ENSAYO_URL`), restaura el dump,
   toma la huella de cada tabla, corre `pnpm db:migrate`, vuelve a tomarla y compara. Debe
   terminar en `SIN DIFERENCIAS`; si no, sale con código 1 y dice qué tabla cambió. No se conecta
   a producción.

4. **Después del despliegue.** Se revisan `/health` y los logs de Dokploy, y se corre otra vez la
   huella: las tablas de datos reales deben dar las mismas filas y el mismo hash. Las que se
   mueven solas con el uso (`sesiones`, `intentos_ingreso`, `retos_passkey`, `consultas_ia`)
   pueden cambiar sin que sea un problema.

---

## Seguridad

- **Ningún secreto va al repositorio.** `.env` está en `.gitignore`; lo versionado es `.env.example`,
  solo con los nombres.
- **El webhook está autenticado.** Valida el header `X-Telegram-Bot-Api-Secret-Token` con comparación
  de tiempo constante y responde 401 si no coincide. Sin esto cualquiera podría inyectar mensajes
  falsos y cargar goles haciéndose pasar por otra persona.
- **Si un token se expone** (por ejemplo, al pegarlo en un chat), hay que revocarlo con `/revoke` en
  BotFather. Invalida el viejo en el acto y entrega uno nuevo, que se actualiza en Dokploy →
  Applications → `yako-bot` → Environment.
- **RLS activo en todas las tablas**, sin policies: el backend accede como dueño de las tablas, y
  cualquier otra credencial que se filtre no lee nada.
