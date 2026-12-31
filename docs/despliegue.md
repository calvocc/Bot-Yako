# Despliegue

Yako corre como un servicio Node en **Dokploy**, con su Postgres también en Dokploy y sin Redis.

| Recurso       | Dónde                                                                   |
| ------------- | ----------------------------------------------------------------------- |
| Servicio      | Dokploy (`dokploy.togoapp.co`) · aplicación `yako-bot`                  |
| URL pública   | `https://api.yako.futbol`                                               |
| Base de datos | Dokploy · proyecto Yako, servicio `yako-db` (Postgres 17, sin acceso externo) |
| Redis         | Sin configurar — el bot funciona sin él (`redis: "no_configurado"`)     |

```
Telegram ──webhook──▶ Dokploy (app yako-bot) ──▶ yako-db (Postgres 17)
                                                        └─ copia cada 6 h ──▶ Cloudflare R2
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
| `DATABASE_URL`                 |     ✅      | Dokploy → `yako-db` → **Internal Connection URL**            |
| `DATABASE_MIGRATION_URL`       |     ✅      | La misma URL. Solo la usan las migraciones                                              |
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

### La base de datos

Desde el 31 de diciembre de 2026 (UTC) la base vive en Dokploy: proyecto **Yako**, servicio
`yako-db`, Postgres 17, en el mismo servidor que la aplicación. Antes estaba en Supabase. Al
cambiar se compararon todas las tablas, filas y reglas de las dos bases, sin diferencias.

- **Solo se llega desde la red interna de Dokploy.** No tiene puerto externo y no hay que abrirlo:
  tiene datos de niños. Por eso no se puede usar desde un computador propio.
- **Las dos URLs son la misma.** `DATABASE_URL` la usa la aplicación y `DATABASE_MIGRATION_URL` las
  migraciones. Se conservan separadas por si algún día vuelve a haber un pooler; por lo mismo, el
  cliente sigue con `prepare: false`.
- **Es independiente de las demás bases del servidor:** otro contenedor, otro disco y otro usuario.
  Tiene un límite de 512 MB de memoria. Si se acerca, se sube en `yako-db` → Advanced.
- **Supabase queda de respaldo, sin uso**, con los datos hasta el momento del cambio. Las conexiones
  anteriores están comentadas en las variables de `yako-bot`. Volver a ella pierde lo registrado
  después, salvo que se copie de vuelta. Cuando se elimine el proyecto, se borran esas líneas.

### Copias de seguridad

Dokploy copia `yako-db` a Cloudflare R2 cada 6 horas (`30 */6 * * *`, hora UTC: 1:30 y 7:30, a. m. y
p. m., en Colombia) y guarda las últimas 28, que son 7 días. Se ven en `yako-db` → **Backups**, donde
también se puede sacar una en el momento.

- El espacio de R2 debe ser **privado**: sin dominio público y con la _Public Development URL_
  desactivada.
- Terminan en `.sql.gz`, pero por dentro son un dump en formato _custom_: se descomprimen y se
  restauran con `pg_restore`, no con `psql`.
- La primera se restauró en una base temporal y salió idéntica. Conviene repetir esa prueba cada
  tanto: una copia que nunca se ha restaurado no es un respaldo.
- Si el servidor se daña, se puede perder lo registrado desde la última copia: hasta 6 horas.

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
Webhook registrado en https://api.yako.futbol
Yako escuchando en el puerto 3000
```

### Pendientes

1. **Rotar las credenciales.** El token del bot y la contraseña de la base se compartieron por chat
   durante la puesta en marcha, así que hay que darlos por comprometidos: `/revoke` en BotFather.
   Después se actualiza en Dokploy → Applications → `yako-bot` → Environment. La base ya quedó con
   una contraseña nueva al pasar a Dokploy; la de Supabase se cambia con _Reset database password_
   mientras el proyecto exista.
2. **Redis** (opcional, y hoy no aporta gran cosa). Ahorra una consulta a Postgres por
   toque de botón, de las ~25-30 que hace cargar un gol; el peso real está en la latencia de región,
   no en la caché. Revisarlo si algún día hace falta pub/sub para sincronizar paneles, rate limiting,
   o si crece la carga.
3. **Rama por defecto en GitHub.** Ya es `main`. Todavía se puede borrar
   `claude/football-stats-bot-i95v3b`, cuyos commits ya viven en las ramas de fase.

---

## Puesta en marcha

### 1. Base de datos

`yako-db` ya está creada. Para montarla de cero: en el proyecto Yako de Dokploy, **Create Service →
Database → PostgreSQL**, imagen `postgres:17`, base y usuario `yako`, sin puerto externo. Su
**Internal Connection URL** va en las dos variables de la tabla de arriba, y se programan las copias a
R2. Las tablas las crean las migraciones al arrancar, o llegan al restaurar una copia.

### 2. Upstash (Redis)

1. Crear cuenta en [upstash.com](https://upstash.com) y una base **Redis** nueva.
2. Región `us-east-1`, para que quede cerca de Dokploy.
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
curl https://api.yako.futbol/health
```

- `{"estado":"ok", "redis":"no_configurado"}` — lo normal hoy: no hay Redis y no hace falta.
- `{"estado":"ok", "redis":"ok"}` — hay Redis y responde.
- `{"estado":"degradado", "redis":"caido"}` — hay `REDIS_URL` pero no responde. El bot funciona
  contra Postgres; conviene revisarlo, pero no es una caída.
- `{"postgres":"caido"}` — esto sí es grave: revisar `DATABASE_URL`.

Y la prueba de verdad: escribirle `/ayuda` al bot en Telegram.

---

## Facturación: tarea diaria y pagos

El bot tiene su propio reloj (`src/tareas/reloj-tareas.ts`): **no hay que programar nada en Dokploy**.
Solo se enciende con `NODE_ENV=production` (ya viene en el `Dockerfile`) y `TAREAS_SECRETO`
(`openssl rand -hex 32`) en el entorno. Sin el secreto no corre ninguna tarea y las rutas responden 404.

La tarea diaria corre a las 7 a. m. de Colombia: aplica las inactivaciones programadas, factura el mes
anterior (todos los días, no solo el 1: si un día falla, el siguiente se pone al día sin duplicar) y
recalcula el estado de cada cuenta (recordatorios, vencida, solo lectura). Si falla, se reintenta cada
hora hasta las 7 p. m. Si el bot estuvo apagado durante toda esa hora, corre al día siguiente.

El log dice `Reloj de tareas encendido` al arrancar y `Tareas del <fecha>: …` con lo que hizo. Para
correrla a mano:

```bash
curl -fsS -X POST -H "X-Tareas-Secreto: $TAREAS_SECRETO" https://<dominio-del-bot>/tareas/diarias
```

La respuesta dice qué se hizo:
`{"hoy":"…","inactivacionesAplicadas":0,"facturasCreadas":0,"otras":{"mensualidades":0,"recordatorios_cobro":0}}`
(`otras` son las tareas de otros módulos: las mensualidades de las familias y los recordatorios de
pago a los papás). Correrlo dos veces el mismo
día no duplica facturas, mensualidades ni recordatorios. Si alguna tarea falla, las demás igual corren
y el endpoint responde **500** con el nombre de la que falló (el detalle queda en el log del bot). El
recordatorio de partidos de torneo por aprobar es el único que podría repetirse, y solo si el bot se
reinicia entre las 7 y las 8 a. m.

### Avisos de Comunidad: tarea de cada hora

El mismo reloj corre en cada hora en punto, y dos minutos después de arrancar, el resumen de las
7 p. m., los mensajes que esperan a las 8 a. m. y los que Telegram no aceptó (hasta tres intentos). El
aviso de un partido que termina de día no espera al reloj. Correrla de más no duplica nada; a mano:

```bash
curl -fsS -X POST -H "X-Tareas-Secreto: $TAREAS_SECRETO" https://<dominio-del-bot>/tareas/cada-hora
```

Para que los mensajes lleven el botón que abre el panel, `PANEL_ORIGEN` tiene que ser `https`.

**Pagos manuales** (transferencia, mientras no esté Wompi), desde una máquina con acceso a la base:

```bash
pnpm build && pnpm admin:pago <facturaId> <monto> <referencia>
```

La referencia (número de comprobante) no se puede repetir. Al registrar el pago la cuenta sale de
solo lectura en el acto y los admins reciben el aviso. Los valores de cobro (precio por niño, días
de gracia, día de vencimiento y de solo lectura, instrucciones de pago) están en la tabla
`parametros_facturacion` y se cambian sin desplegar. `YAKO_PRECIO_POR_NINO` y `YAKO_DIAS_PRUEBA`, si
están en el entorno, mandan sobre los de la tabla: con ellos se factura y son los que muestra la
página de inicio. Una factura ya emitida no cambia. Las academias que existían al aplicar la
migración 0026 quedaron `exentas`: nunca se facturan ni se bloquean.

**Equipos de familias**: `YAKO_FAMILIA_DIAS_GRATIS` (30), `YAKO_JUGADOR_MES` y `YAKO_JUGADOR_ANIO`
(9900 / 79900), `YAKO_EQUIPO_MES` y `YAKO_EQUIPO_ANIO` (19900 / 159900). Son opcionales, van aparte de
los precios de academia y por ahora solo se muestran: todavía no se cobra. Estos equipos son filas de
`academias` con `tipo = 'familia'` y no entran en facturas, cobros, encuestas ni torneos.

## Avisos en el navegador y en la app instalada

Suenan en el celular o el computador de cada persona, con la app instalada o sin ella (en iPhone,
solo instalada). No cuestan por mensaje. Van apagados hasta poner las llaves:

1. En un computador, correr `npx web-push generate-vapid-keys`. Salen dos llaves, juntas.
2. Ponerlas **directamente en Dokploy**, en las variables de `yako-bot`: `PUSH_VAPID_PUBLICA` y
   `PUSH_VAPID_PRIVADA`. La privada no va en chats, correos ni en el repositorio.
3. Desplegar. En los ajustes de avisos del panel aparece «Dónde suena».

`PUSH_CONTACTO` es opcional (por defecto `mailto:hola@yako.futbol`): a ese correo escriben Google o
Apple si algo falla. Si se cambian las llaves, cada persona tiene que prenderlos otra vez.

## Solicitudes de las páginas públicas

Los formularios de `yako.futbol` y `yako.futbol/torneos` guardan cada solicitud en
`solicitudes_sitio` y la mandan a `SOLICITUDES_CORREO` (por defecto `hola@yako.futbol`) con Resend.
Para que salga el correo: verificar `yako.futbol` en Resend y poner `RESEND_API_KEY`. Mientras falte
la clave no se pierde ninguna: quedan guardadas y salen en la primera vuelta de cada hora.

## WhatsApp (familias)

Apagado mientras `WHATSAPP_ENABLED` no sea `true`: `/webhook/whatsapp` responde 404 y el panel no
debe ofrecerlo (`GET /api/v1/auth/canales`). Para encenderlo:

1. Registrar en Meta un número que no esté en uso en la app de WhatsApp, con método de pago.
2. Poner en el servidor `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`,
   `WHATSAPP_VERIFY_TOKEN` (una palabra larga inventada) y `WHATSAPP_NUMERO` (con indicativo y solo
   dígitos), y después `WHATSAPP_ENABLED=true`. Si falta una, el servicio no arranca.
3. En la app de Meta, apuntar el webhook a `https://<dominio del bot>/webhook/whatsapp` con esa misma
   palabra, y suscribir el campo `messages`.
4. Publicar la app de Meta: en desarrollo solo llegan los mensajes de los números de prueba.

Nada de esto va en el repositorio ni en un chat.

**Avisos.** Con lo anterior solo se responde a quien escribe. Para que también salgan los avisos:

1. Crear en Meta las plantillas de `src/channels/whatsapp/plantillas.ts`, tal cual: idioma español
   (`es`) y categoría de utilidad. Las que tienen `url` llevan un botón que abre esa dirección; las
   demás, uno de respuesta rápida. Si alguna no está aprobada, Meta rechaza ese aviso y vuelve a
   Telegram. La dirección queda guardada en Meta: si cambia el dominio del panel, hay que crearlas
   de nuevo con otro nombre.
2. Revisar cuántos mensajes cobrados puede mandar cada academia al mes: sus niños activos por
   `WHATSAPP_MENSAJES_POR_NINO` (50 si no se pone; el mismo para todas).
3. Poner `WHATSAPP_AVISOS_ENABLED=true`. Solo le llegan a quien dijo que sí en el chat o en el panel.

**Anuncios.** La publicidad de cada academia va aparte de los avisos: otro permiso de la familia, otro
saldo y otras plantillas. Con los avisos ya funcionando:

1. Crear en Meta las cinco plantillas de `src/channels/whatsapp/anuncio-plantilla.ts` en categoría de
   marketing y español (`es`): `anuncio_imagen`, con una imagen de encabezado, y
   `anuncio_carrusel_2`, `_3`, `_4` y `_5`, una por cada cantidad de tarjetas. Las crea este comando,
   en la terminal del servicio: `node dist/scripts/crear-plantillas-anuncio.js`. Así solo dice qué haría;
   con `--confirmar` crea las que falten.
2. Tener configurado R2 (guarda las imágenes) y `YAKO_ALERTAS_CHAT_ID`: a ese chat llegan los pedidos
   de paquetes y los comprobantes, y ahí se activan con `/facturacion`. Quien esté en ese chat puede
   activarlos. Sin él, los paquetes no se ofrecen.
3. Revisar `WHATSAPP_ANUNCIOS_POR_NINO` (4 al mes por niño activo, no se acumulan) y
   `WHATSAPP_PAQUETES_ANUNCIOS` (`nombre:mensajes:pesos`, separados por comas). Cambiar un precio no toca los
   paquetes ya pedidos. Los comprados duran hasta que se gastan.
4. Poner `WHATSAPP_ANUNCIOS_ENABLED=true`.

Se aparta un mensaje por persona al enviar el anuncio, y vuelve si no se entrega. Meta no avisa cuando se
rinde: lo que lleva 3 días sin confirmar vuelve al saldo, y se cuenta solo si después llega. Meta limita cuánta
publicidad recibe cada persona: esos no se insisten.

Los avisos del momento salen enseguida. Los de la noche, y los reintentos, dependen de la tarea de
cada hora.
Si Meta recibe un aviso y no contesta a tiempo, no se repite: podría llegar y cobrarse dos veces.

## API del panel (`/api/v1`)

La API del panel web vive en el mismo proceso que el bot. Toda ruta pide sesión: el token va en
`Authorization: Bearer <token>` o en la cookie httpOnly `yako_sesion`. Con cookie, los pedidos que
escriben deben llevar además `X-Yako-Panel: 1` (defensa contra CSRF). La base guarda solo el hash
del token. La sesión dura 30 días (academia) o 90 (familia) y se renueva al usarla.

Para soporte, una sesión también se abre a mano desde una máquina con acceso a la base:

```bash
pnpm build && pnpm admin:sesion <usuarioId | telegram:<id de Telegram>> [academia|familia]
```

Imprime el token una sola vez. Para cerrarla: `POST /api/v1/auth/salir` con ese token. Si el panel
corre en otro dominio, definir `PANEL_ORIGEN` para que el navegador pueda llamar a la API con la
cookie; sin esa variable no se habilita CORS.

**El panel y la API deben ser del mismo sitio.** La cookie es `SameSite=Lax`: el navegador la manda
entre subdominios del mismo dominio raíz (`yako.futbol` → `api.yako.futbol`), pero **no** en un
`fetch(..., { credentials: 'include' })` entre sitios distintos (por ejemplo `yako.vercel.app` →
`api.yako.futbol`). Opciones válidas:

- panel y API en subdominios del mismo dominio propio (recomendado), o
- el panel reenvía `/api/*` a la API desde su propio servidor (rewrite o proxy de Next.js), así el
  navegador solo habla con el dominio del panel.

No se relaja a `SameSite=None`: abriría la puerta al CSRF que hoy frena `X-Yako-Panel` más la
cookie `Lax`.

Cuando la sesión se renueva (una vez al día de uso), la API reemite la cookie con el vencimiento
nuevo, para que el navegador no la borre en la fecha original.

---

## Dominio `yako.futbol`

Comprado en Cloudflare. El panel vive en la raíz y la API del bot en un subdominio:

| Registro DNS (tipo A) | Lleva a                               | Aplicación en Dokploy |
| --------------------- | ------------------------------------- | --------------------- |
| `@`                   | la IP del servidor                    | `yako-panel`          |
| `www`                 | la IP del servidor; el panel redirige | `yako-panel`          |
| `api`                 | la IP del servidor                    | `yako-bot`            |

- Los tres van en **Solo DNS** (nube gris): así Let's Encrypt emite el certificado y Telegram y Meta
  llegan directo al bot.
- En Dokploy cada dominio usa HTTPS, puerto 3000 y certificado Let's Encrypt. Se agregan **después**
  de crear los registros, o el certificado falla.
- Variables de `yako-bot`: `TELEGRAM_WEBHOOK_URL=https://api.yako.futbol`,
  `PANEL_ORIGEN=https://yako.futbol` y `WEBAUTHN_ORIGIN=https://yako.futbol`. De `yako-panel`:
  `API_URL=https://api.yako.futbol`. Se cambian cuando los dominios ya responden.
- Las direcciones `sslip.io` anteriores se dejan en Dokploy: los enlaces ya enviados siguen abriendo.
  Para volver atrás basta con devolver esas variables y desplegar.
- `privacidad@yako.futbol` se recibe con Email Routing de Cloudflare, que lo reenvía a un buzón real.

---

## Panel web (`yako-panel`)

El panel Next.js vive en su propio repositorio, **calvocc/yako-panel**, y corre en Dokploy en el
mismo proyecto **Yako**, como la aplicación `yako-panel`:

| Qué       | Valor                                                                        |
| --------- | ---------------------------------------------------------------------------- |
| Dominio   | `https://yako.futbol`                                                        |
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
  #78, porque `yako-bot` migra al arrancar. Antes de la próxima migración: copia completa,
  como pide la regla de datos del plan.

---

## Migraciones

Corren **al arrancar** cada despliegue, con el `CMD` del `Dockerfile`
(`pnpm db:migrate && node dist/main`). Si una migración falla, el contenedor no levanta y la
versión anterior sigue sirviendo.

> El esquema inicial se aplicó directamente sobre la base (entonces en Supabase), así que las cuatro migraciones quedaron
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

1. **Respaldo.** En Dokploy, `yako-db` → **Backups** → correr la copia a mano, y confirmar que
   aparece en R2 con la fecha de hoy. Como las copias automáticas se borran a los 7 días, la de antes
   de una migración se descarga y se guarda aparte.

   El archivo tiene datos de niños: va a un lugar privado y no se comparte.

2. **Huella.** Se corre `scripts/huella-produccion.sql` en la terminal de `yako-db` en Dokploy
   (`psql -U yako yako`, y se pega el contenido) y se guarda el resultado. Solo devuelve conteos y
   hashes por tabla, no datos personales.

3. **Ensayo (opcional, recomendado).** Sobre una copia local del dump, en la rama a fusionar:

   ```bash
   gunzip -c ARCHIVO.sql.gz > yako-produccion-AAAA-MM-DD.dump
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
