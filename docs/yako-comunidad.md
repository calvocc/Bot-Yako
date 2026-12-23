# Yako — Módulo Comunidad (red social de la academia)

> Primera versión: diciembre de 2026. **Ajustada el 22 de diciembre de 2026** contra lo que Yako ya tiene construido, con las decisiones del usuario (sección 15).
> Estado (23 de diciembre de 2026): entregas 1 a 4 en producción. Falta la 5, planeada. Las entregas están en la sección 12 y en [`yako-saas-plan.md`](yako-saas-plan.md), sección 3n.
> Relacionado con: [`yako-saas-producto.md`](yako-saas-producto.md) y `yako-ia-vision.md` (este último no está en el repositorio).

---

## 1. La idea

Una **red privada por equipo**, alimentada por los partidos y los niveles que ya se registran en Yako. Al finalizar un partido, Yako publica el resultado y lo que hizo cada jugador. Cuando un niño sube de nivel o gana una insignia, también lo publica. Las familias suben las fotos, y todos reaccionan.

**Principios**

1. Yako publica; las personas suben fotos y reaccionan.
2. Todo contenido sale de un partido o de un nivel o insignia ganados. Las fotos siempre pertenecen a un partido.
3. Se celebra a cada niño. El muro no tiene rankings ni comparaciones.
4. Nada es público en internet.

---

## 2. Quién entra y qué puede hacer

|                                    | Niño                     | Papás                          | Familiar invitado      | Entrenador       | Academia          |
| ---------------------------------- | ------------------------ | ------------------------------ | ---------------------- | ---------------- | ----------------- |
| Ver el muro del equipo             | Sí                       | Sí                             | Solo marcador y fotos  | Sí               | Todos los equipos |
| Ver el muro de un jugador          | El suyo y los del equipo | El de su hijo y los del equipo | Solo el de su jugador  | Los de su equipo | Todos             |
| Ver niveles e insignias publicados | Los del equipo           | Los del equipo                 | Solo los de su jugador | Los de su equipo | Todos             |
| Reaccionar                         | Sí                       | Sí                             | Sí, a lo que ve        | Sí               | Sí                |
| Subir fotos                        | No                       | Sí                             | No                     | Sí               | No, por ahora     |
| Denunciar una foto                 | Sí                       | Sí                             | Sí                     | Sí               | Sí                |
| Resolver denuncias                 | No                       | No                             | No                     | No               | Sí                |
| Invitar familiares                 | No                       | Sí                             | No                     | No               | No                |

- **Los compañeros se ven entre sí.** Es una excepción a la regla de «cada familia y cada niño ven solo lo suyo», y vale únicamente dentro del muro. La ficha del partido sigue sin mostrar minutos ni notas de otros niños.
- Un compañero aparece solo si tiene autorización, y solo así él y su familia ven a los demás (sección 2.1).
- El ingreso de los jugadores **ya está desarrollado**. Hoy es de solo lectura: este módulo le agrega ver el muro, reaccionar y denunciar una foto.
- Un usuario puede tener varios hijos en equipos distintos: ve el muro de cada uno.
- Nadie ve en el muro pagos, comunicados, asistencia ni datos de los adultos.

### 2.1 Autorización para aparecer en el muro

Son datos de menores, así que hace falta autorización del acudiente (Ley 1581).

- Es un tipo nuevo, `muro_equipo`. No sirven las que ya existen: `nombre_en_equipo` cubre la lista de niveles y `foto_menor` la foto de la ficha privada.
- **Se puede dar de dos formas:** la academia la registra en la matrícula, o la familia la da en el panel. A quien no la tenga se le pide la primera vez que entra, explicando qué se ve y quién lo ve, incluidos faltas, tarjetas, autogoles, niveles e insignias.
- Queda guardado quién la registró. **Lo que decida la familia manda** sobre lo que registró la academia.
- **Sin autorización**, el partido sale sin ese niño: sus goles aparecen como «Gol del equipo» y no se publican sus niveles ni insignias. Su familia, él mismo y el cuerpo técnico sí ven lo suyo.
- **Quien no aparece, tampoco ve a los demás.** Sin autorización, la familia y el niño no ven el muro del equipo: solo lo propio, con el marcador de sus partidos. Aplica igual si todavía falta la autorización o si la familia dijo que no. Va por niño y por equipo: quien tiene dos hijos puede ver el muro de uno y no el del otro. El cuerpo técnico y la academia no cambian.
- Darla o quitarla tiene efecto inmediato en todo el muro, en los dos sentidos. La API es la que lo impide, no solo la pantalla.
- **Un niño que ya no está en el equipo o está inactivo deja de salir** ante las demás familias, aunque haya autorizado: su familia ya no tendría dónde quitarlo.
- **Un acceso de invitado temporal** (el enlace de 1 a 7 días para ver un equipo) no entra al muro.
- Las fotos llevan otra autorización aparte (sección 4.3).

---

## 3. Publicaciones automáticas

### 3.1 Al finalizar un partido

- **Muro del equipo:** una publicación del partido con rival, marcador, competencia y fecha. Al abrirla se ven el resumen de cada jugador autorizado y las fotos.
- **Muro de cada jugador:** **una sola publicación** con todo lo que hizo en ese partido. No se publica un evento por separado.
- Si el jugador no tuvo nada para mostrar, **no se publica nada** en su muro.

**Ejemplo**

> ⚽ **Juan #10** — vs Deportivo Norte (3-1)
> 1 gol · 1 asistencia · 4 recuperaciones · 2 faltas · 1 amarilla

### 3.2 Qué eventos se muestran

**Todos los eventos del partido** alimentan el resumen y **todos los del equipo los ven**, incluidas tarjetas, faltas y autogoles (decidido).

**Cómo se presentan**

- Primero los aportes (goles, asistencias, atajadas, recuperaciones) y al final faltas, tarjetas y autogoles.
- En texto neutro, sin título, color ni ícono que los resalte, y sin aviso propio en las notificaciones.
- Un cambio (entrar o salir) no genera por sí solo una publicación.

Los minutos jugados, la nota y el análisis con IA quedan solo para la familia del niño y el cuerpo técnico, porque son la principal causa de comparaciones entre papás. El niño sigue viendo los suyos en su vista.

### 3.3 Correcciones

- Si se reabre un partido y se corrige, al cerrarlo de nuevo **se actualiza la misma publicación**. Nunca se duplica.
- Se conservan las reacciones y las fotos.
- Si después de la corrección un jugador ya no tiene nada que mostrar, su publicación se oculta.
- Si vuelve a tener eventos, reaparece la misma publicación.
- Una corrección no envía otra notificación.
- Mientras el partido está reabierto, la publicación dice «En corrección» y no muestra el marcador ni los resúmenes.

### 3.4 Niveles e insignias

Lo que un niño gana se comparte solo, para que la motivación sea de todo el equipo.

- **Qué se publica:** cada subida de nivel (Talento, Crack, Estrella y Leyenda) y cada insignia ganada (Primer gol, Hat-trick, Muro, Figura del partido, Racha de 10, Mes perfecto, Juego limpio, Debut en torneo y Campeón de copa). Promesa no se publica, porque es el punto de partida de todos.
- **Dónde:** en el muro del niño y en el del equipo.
- **Una sola publicación por niño y por día**, con todo lo que ganó, para no llenar el muro.
- **No muestra** puntos, posición ni cuánto le falta. La lista de niveles del equipo (sección 3l del plan) sigue aparte y con sus reglas.
- Si una corrección quita una insignia, sale de la publicación, y si no queda nada la publicación se oculta. Los niveles ganados no bajan.

**Ejemplo**

> ⭐ **Juan #10** subió a **Crack** y ganó **Racha de 10**

### 3.5 La historia de 2026

El muro arranca con lo que ya está registrado, **sin enviar avisos**. Solo se crean publicaciones nuevas: ningún partido, evento, nivel ni insignia existente cambia.

- Los partidos cerrados y las insignias salen con su fecha real.
- **De los niveles se publica solo el actual de cada niño**, con la fecha en que quedó guardado. La fecha en que subió a cada uno no se conoce, porque los niveles de 2026 se recalcularon en diciembre.
- También aplica la autorización: sin ella, los compañeros no ven la historia de ese niño.

---

## 4. Fotos

### 4.1 Reglas

- **Toda foto pertenece a un partido.** No se puede subir una foto suelta.
- Solo se permite en partidos en curso o cerrados.
- **Siempre se muestra quién la subió** y cuándo. Ante otras familias y niños sale «Familia de Mateo S.»; el nombre del adulto solo lo ve el cuerpo técnico.
- La foto queda en tres lugares:
  1. En el **partido**, donde se encuentran todas sus fotos.
  2. En el **muro del equipo**, dentro de la publicación del partido.
  3. En el **muro del hijo** de quien la subió.
- Si el papá tiene dos hijos en ese equipo, elige a cuál se enlaza.
- **Fotos del entrenador:** quedan en el partido y en el muro del equipo, sin enlazarse al muro de un jugador. Cumplen las mismas reglas de autorización y denuncia.
- Suben sobre todo las familias; el entrenador, casi nunca. Al terminar el partido, el mismo aviso que ya les llega dice que el resumen está en el muro y trae el botón «Subir fotos» (sección 8). No hay recordatorio.
- Las fotos subidas durante el partido se unen a la publicación cuando esta se crea.

### 4.2 Cómo se encuentran

Perfil del equipo → Partidos → partido → pestaña **Fotos**. En la lista, cada partido jugado muestra cuántas fotos tiene: en los partidos del equipo, los del niño y la ficha del hijo.

- Cada quien cuenta solo las que puede ver, con la misma regla de la galería (`ComunidadFotosService.conCantidadDeFotos`). Con el muro apagado, la familia y el niño cuentan solo las suyas.
- Sin fotos no se muestra nada. Un enlace temporal de invitado no entra a las fotos y tampoco recibe la cantidad.

### 4.3 Autorización

- Cada familia autoriza o no que su hijo aparezca en fotos (tipo nuevo, `foto_comunidad`). La autorización debe decir que **las verán también los familiares invitados** de otras familias.
- La autorización de la foto de perfil que ya existe **no sirve para esto**: solo cubre la ficha privada.
- Quien sube marca qué niños del equipo aparecen. Si alguno no tiene autorización, no se puede publicar.
- Si una familia la quita después, las fotos donde su hijo está marcado se ocultan de inmediato.
- **También hace falta la autorización del muro.** Con el muro apagado, los demás no ven las fotos del niño, pero él y su familia siguen viendo las suyas.
- Se pide encuadrar al equipo propio: **los niños del equipo rival no han dado autorización**. Punto para revisar con el abogado.
- **El servidor borra siempre los datos ocultos** de la foto (ubicación GPS y dispositivo). Lo hace la API al recibirla, sin depender del navegador.

### 4.4 Denuncias

1. Cualquiera toca **Denunciar** y elige un motivo: inadecuada, mi hijo no debería aparecer, ofensiva, caso grave, otro.
2. La foto **se oculta de inmediato** para todos mientras se revisa.
3. La academia recibe el aviso, con la foto, el motivo y quién la subió.
4. Decide: restaurarla o retirarla.
5. Si se retira, quien la subió recibe un llamado de atención con el motivo.

- **Reincidencia:** primera vez, llamado de atención; segunda, 30 días sin subir fotos; tercera, pierde el permiso.
- Quien subió la foto **no ve quién la denunció**; la academia sí.
- La foto retirada se conserva oculta como evidencia por un tiempo definido, no se borra al instante.
- **Caso grave** (contenido sexual o que ponga en riesgo a un menor): se bloquea la cuenta, se avisa a Yako y se reporta a las autoridades. No lo resuelve solo la academia: puede confirmarlo o retirar la foto sin bloquear, pero descartarlo o levantar el bloqueo solo lo hace Yako.

---

## 5. Reacciones

- **Todo lo publicado permite reaccionar:** partido, resumen del jugador, nivel o insignia, y foto.
- Opciones: 👏 ⚽ 💪 ❤️. Solo positivas.
- Una reacción por persona en cada publicación; se puede cambiar o quitar.
- Cada emoji muestra cuántas personas lo tocaron, en todo lo publicado. Si nadie lo tocó, sale sin número: nunca «0».
- Quiénes fueron lo ve solo la familia del niño.

---

## 6. Familiares invitados

### 6.1 Versión básica

- Los papás envían un **enlace personal**, de un solo uso y con vencimiento.
- El invitado queda asociado a **un jugador**. Ve el muro de ese jugador y, del equipo, solo el marcador y las fotos de cada partido.
- **No ve** el resumen, los niveles ni las insignias de los compañeros, ni sus perfiles, estadísticas, pagos o análisis.
- Los papás pueden retirar el acceso cuando quieran; la academia también.
- Máximo 6 invitados por jugador.
- No cuentan para la factura de la academia.
- Si el niño cambia de equipo, el invitado pasa a ver el equipo nuevo y deja de ver el anterior.
- **Es un acceso nuevo.** El invitado que ya existe en Yako es otra cosa: lo crea la academia, ve todo un equipo entre 1 y 7 días y usa la sesión de quien lo invitó. Este tiene sesión propia, como la del jugador.

**Decidido con el diseño (22 de diciembre de 2026):**

- El enlace dura **3 días**, sirve una sola vez y para un solo celular. Si el familiar cambia de celular, los papás sacan otro enlace y el anterior se desconecta al instante.
- Los **6 cupos son del niño**, compartidos entre sus acudientes. Un enlace sin abrir o vencido ocupa cupo hasta que lo quiten.
- **No ve el nombre de otros niños ni de sus familias:** la foto de otra familia dice «Una familia del equipo», no salen los goles de los compañeros y solo se nombra a su niño entre los marcados.
- **Con el muro de la familia apagado** ve solo lo de su niño, sin marcadores ni fotos de los demás.
- **Con dos nietos** usa un enlace por niño y cambia de uno a otro en la misma pantalla.
- **Si lo quita la academia**, dice el motivo: lo ve la familia durante 30 días, el familiar no. Puede quitarlo aunque esté en solo lectura por no pagar.
- **Al entrar se compromete** a no reenviar ni publicar las fotos. Queda guardada la fecha y la versión del texto.
- **Una denuncia por foto entre los familiares de un niño**, aunque después quiten a uno e inviten a otro. Así no se vuelve a ocultar una foto que la academia ya revisó.
- **Responde quien lo invitó:** si deja de ser acudiente del niño o le bloquean la cuenta por un caso grave, el acceso se corta. Otro acudiente lo recupera sacando un enlace nuevo.

### 6.2 Versión premium (más adelante)

Suscripción mensual que el invitado paga **directamente a Yako**. Sería un ingreso nuevo: hoy el único cliente que paga suscripción es la academia.

**Ideas para vender**

- Seguir el partido en vivo, minuto a minuto. Es la más atractiva para quien vive lejos.
- Aviso inmediato cuando su jugador hace un gol.
- Álbum de la temporada, digital o impreso.
- Resumen mensual de su jugador.
- Estadísticas de su jugador, si los papás lo autorizan.

**Límites**

- Pagar **nunca** da acceso a más información de otros niños.
- Los papás deciden qué puede ver el invitado, aunque pague.
- Denunciar y reaccionar no se cobran.
- Lo que hoy es gratis no se quita después.

**Para la entrega 3:** guardar el campo `plan` y medir qué hacen los invitados. Aún no se cobra.

---

## 7. El perfil es de la familia (entrega 5)

- El perfil deportivo **viaja con el niño** si cambia de academia.
- Se quedan en la academia: pagos, asistencia, notas internas y alertas de retiro.
- **Niño inactivo:** desaparece del muro del equipo hacia adelante, y la familia conserva su perfil en solo lectura.
- **Fotos al cambiar de academia:** la familia conserva en el perfil las fotos donde aparece solo su hijo. Las grupales se quedan en el partido.

**Por qué va al final.** Hoy cada persona se crea dentro de una academia (`personas.academia_id`), y de eso dependen los cobros, la factura de Yako, los permisos y la privacidad. Además, solo se nota cuando un niño pasa entre dos academias que usan Yako, y hoy hay una.

**Cómo se hará.** Cada academia conserva su propia ficha. Con permiso de la familia, un enlace une las dos fichas del mismo niño y su perfil muestra la historia de ambas. Ninguna fila se mueve ni se mezcla, y ninguna academia ve los pagos, la asistencia ni las notas internas de la otra. El muro se construye por jugador y partido, así que no habrá que rehacerlo.

---

## 8. Notificaciones

- **Partido finalizado:** un solo aviso por familia, con el resultado y el resumen de su hijo, y lo que ganó si subió de nivel.
- **Fotos nuevas:** agrupadas, máximo un aviso por partido al día.
- **Reacciones:** un resumen diario, no una por una.
- **Por dónde:** en el panel, y por Telegram para quien lo tenga vinculado. Por WhatsApp cuando esté conectado.

**Cómo quedó** (entrega 4, migración `0057_comunidad_avisos`; `src/api/avisos.service.ts`)

- El aviso no guarda su texto: se arma al leerlo con los permisos de ese momento. Con el muro apagado solo llega lo del propio hijo, y sin nombres de quién reaccionó.
- **A quién:** a los acudientes, y al niño que entra con su propio acceso (solo en Yako y sin decirle quién reaccionó). Los familiares invitados no reciben avisos por ahora.
- **Partido:** al cerrarlo. Si se corrige, se cambia el mismo mensaje de Telegram, sin volver a sonar. Cargar hoy un partido de hace más de 7 días no avisa.
- **Invitación a subir fotos**, en ese mismo mensaje de Telegram:
  - Con el muro autorizado: «El resumen ya está en el muro del equipo. ¿Tomaste fotos?…», con los botones «Subir fotos» y «Ver el partido». Quien está suspendido, o tiene la academia en solo lectura, solo lee que el resumen está en el muro.
  - Si la familia no ha respondido la autorización, se le invita a darla. Si dijo que no, no se le insiste.
  - Que cambie un permiso no edita un mensaje que ya salió; solo lo edita una corrección del partido.
- **Fotos y reacciones:** a las 7 p. m., lo de las últimas 24 horas en un solo mensaje. Si no hubo nada, no llega. No cuentan las fotos ni las reacciones de quien lo recibe.
- **De noche no se escribe:** lo que sale desde las 9 p. m. llega a las 8 a. m.
- **Ajustes:** cada acudiente apaga por separado los de Telegram («Al terminar un partido» y «Resumen del día»). En Yako quedan siempre.
- Se borran a los 90 días. Los partidos y las fotos no se tocan.
- Necesita la tarea de cada hora (`docs/despliegue.md`).

**Avisos del personal** (migración `0059_avisos_staff`; `src/api/avisos-staff.service.ts` y `src/comunidad/avisos-staff.ts`)

- **A quién:** decide el permiso y los equipos de cada persona, no su cargo. Nadie recibe lo que hizo ella misma. Quien además es acudiente tiene su otra campana en la vista de familia.
- **Por resolver:** foto denunciada, partido sin cerrar, familias en rojo, solicitud de datos e invitación a un torneo. Verlos no los quita: salen de la lista cuando alguien los atiende.

| Aviso                                       | Quién lo recibe                      | Cuándo por Telegram                                        |
| ------------------------------------------- | ------------------------------------ | ---------------------------------------------------------- |
| Foto denunciada                             | `ninos_editar`, menos quien la subió | Al momento; el caso grave, también de noche                |
| Partido sin cerrar                          | `equipos_editar`                     | 8 a. m. del día siguiente                                  |
| Familias que pasan a rojo                   | `retencion`                          | Al recalcular el semáforo, sin nombres; de noche, 8 a. m.  |
| Solicitud de datos personales               | Administradores                      | Al momento                                                 |
| Invitación a un torneo                      | `campeonatos` y todos los equipos    | Al momento                                                 |
| Partido terminado                           | `equipos_ver`                        | Al momento; a quien tiene todos los equipos, en el resumen |
| Resumen del día                             | `equipos_ver`                        | 7 p. m.                                                    |
| Calendario, cambio o resultado de un torneo | `equipos_ver`                        | Al momento                                                 |
| Entró un acudiente                          | `ninos_editar`                       | Al momento                                                 |
| Entró alguien del personal                  | `personal_gestionar`                 | Al momento                                                 |
| Cartera de la semana                        | `cobros_cartera`                     | Lunes 8 a. m.                                              |
| Factura de Yako                             | `facturacion_yako`                   | Al llegar, 3 días antes, el día que vence y al pagarla     |
| Academia en solo lectura                    | `facturacion_yako`                   | Al momento                                                 |
| Pago que le registran                       | Solo esa persona                     | Al momento                                                 |

- **Ajustes:** cada quien apaga los de Telegram que le corresponden. Siempre llegan las denuncias, las solicitudes de datos, el paso a solo lectura y los pagos propios.
- **Partido terminado** lleva la misma invitación. El botón «Subir fotos» solo le sale a quien puede subir en ese equipo.
- **Quien cierra el partido** no recibe el aviso: la invitación le llega en el chat, después del resumen. No sale al corregir, ni con un partido de hace más de 7 días, ni si su mensaje de familia ya la trae.
- Las novedades se buscan en la base cada hora y al momento cuando un servicio llama a `EventosDominio.emitirNovedadStaff`. Repetir la búsqueda no repite avisos.
- De noche no se escribe y a los 90 días se borran, igual que los de familia.

---

## 9. Datos

Revisado contra el esquema real (`src/db/schema/`). Rige la regla de la sección 0 del plan: **los datos existentes no se pierden ni se modifican**, y las migraciones solo agregan. Todas las tablas nuevas llevan RLS.

**No hace falta cambiar lo existente**

- Todas las fichas de `jugadores` ya tienen `persona_id`. No se vuelve obligatorio: no aporta nada y cambiaría una restricción sobre datos reales.
- `usuarios` ya no guarda el id de Telegram: vive en `identidades_usuario`.
- La relación con el acudiente ya se resuelve por persona, sumando `acudientes_contacto` y `usuarios_jugadores`.

**Se agrega a lo existente**

- Dos tipos en `tipo_autorizacion_acudiente`: `muro_equipo` (entrega 1) y `foto_comunidad` (entrega 2). La tabla `autorizaciones_acudiente` ya guarda versión del texto, fecha y revocación, así que no se crea otra.
- Dos columnas que admiten nulo en `autorizaciones_acudiente`: `registrada_por` (quién de la academia la registró) y `firmada_por` (el acudiente que firmó en papel).
- El «no» de la familia también se guarda, como un permiso ya revocado, para que la academia no lo pueda pisar.

**Tablas nuevas** (las de las entregas 1 y 2 ya están, en las migraciones `0053_comunidad_muro` y `0055_comunidad_fotos`; las demás se cierran al construir cada entrega)

```sql
-- Entrega 1
create type tipo_publicacion as enum ('partido', 'jugador_partido', 'jugador_logros');
create type tipo_reaccion    as enum ('aplauso', 'balon', 'fuerza', 'corazon');

create table publicaciones (
  id           uuid primary key default gen_random_uuid(),
  tipo         tipo_publicacion not null,
  equipo_id    uuid not null references equipos(id) on delete cascade,
  partido_id   uuid references partidos(id) on delete cascade,
  jugador_id   uuid references jugadores(id) on delete cascade,
  fecha        date not null,          -- la del partido o la del logro
  oculta_en    timestamptz,
  creado_en    timestamptz not null default now(),
  check ((tipo = 'jugador_logros') = (partido_id is null)),
  check ((tipo = 'partido') = (jugador_id is null))
);

-- Garantizan que una corrección actualice y nunca duplique
create unique index uq_publicacion_partido
  on publicaciones(partido_id) where tipo = 'partido';
create unique index uq_publicacion_jugador
  on publicaciones(partido_id, jugador_id) where tipo = 'jugador_partido';
create unique index uq_publicacion_logros
  on publicaciones(jugador_id, fecha) where tipo = 'jugador_logros';

create table reacciones (
  id              uuid primary key default gen_random_uuid(),
  publicacion_id  uuid not null references publicaciones(id) on delete cascade,
  usuario_id      uuid references usuarios(id) on delete cascade,
  persona_id      uuid references personas(id) on delete cascade, -- el niño no es un usuario
  tipo            tipo_reaccion not null,
  creado_en       timestamptz not null default now(),
  check (num_nonnulls(usuario_id, persona_id) = 1),
  unique (publicacion_id, usuario_id),
  unique (publicacion_id, persona_id)
);

-- Entrega 2 (resumen; lo exacto está en src/db/schema, junto con comunidad_bloqueos_graves)
create type estado_foto     as enum ('visible', 'en_revision', 'retirada');
create type estado_denuncia as enum ('pendiente', 'restaurada', 'retirada');

create table fotos (
  id          uuid primary key default gen_random_uuid(),
  partido_id  uuid not null references partidos(id) on delete cascade,
  jugador_id  uuid references jugadores(id), -- hijo de quien la sube; vacío si la sube el entrenador
  subida_por  uuid not null references usuarios(id),
  clave_r2    text not null,
  estado      estado_foto not null default 'visible',
  creado_en   timestamptz not null default now()
);

create table foto_personas (            -- niños que aparecen
  foto_id     uuid not null references fotos(id) on delete cascade,
  persona_id  uuid not null references personas(id) on delete cascade,
  primary key (foto_id, persona_id)
);

create table denuncias_foto (
  id            uuid primary key default gen_random_uuid(),
  foto_id       uuid not null references fotos(id) on delete cascade,
  usuario_id    uuid references usuarios(id) on delete set null,
  persona_id    uuid references personas(id) on delete set null,
  motivo        text not null,
  estado        estado_denuncia not null default 'pendiente',
  resuelta_por  uuid references usuarios(id) on delete set null,
  resuelta_en   timestamptz,
  creado_en     timestamptz not null default now()
);
-- `reacciones` suma `foto_id`: cada reacción es de una publicación o de una foto.

-- Entrega 3
create type plan_invitado as enum ('basico', 'premium');

create table familiares_invitados (
  id               uuid primary key default gen_random_uuid(),
  persona_id       uuid not null references personas(id) on delete cascade,
  invitado_por     uuid not null references usuarios(id) on delete cascade,
  nombre           text not null,
  parentesco       text not null,
  plan             plan_invitado not null default 'basico',
  version_texto    text not null,
  enlace_hash      text not null unique,   -- SHA-256: el enlace no se guarda
  enlace_vence_en  timestamptz not null,
  canjeado_en      timestamptz,
  sesion_hash      text unique,            -- SHA-256
  sesion_vence_en  timestamptz,
  compromiso_en    timestamptz,            -- no reenviar ni publicar las fotos
  ultimo_uso_en    timestamptz,
  revocado_en      timestamptz,
  revocado_por     uuid references usuarios(id) on delete set null,
  motivo_academia  text,                   -- solo si lo quitó la academia
  creado_en        timestamptz not null default now()
);
-- `reacciones` y `denuncias_foto` suman `invitado_id` como tercer autor posible.
```

- **`publicaciones` no guarda el contenido.** El resumen se calcula al abrirla, desde los eventos, los niveles y las insignias. Así una corrección o una anonimización se refleja sola y no quedan copias con datos del niño.
- **`familiares_invitados` funciona como `accesos_jugador`:** enlace de un solo uso, sesión propia y corte inmediato.
- **La reincidencia** sale de contar las fotos retiradas de cada persona.

**Flujo al cerrar un partido**

1. El partido pasa a `cerrado` y avisa por `EventosDominio.alCerrarPartido`, como ya hacen los niveles y las encuestas. Comunidad va **después** de calcular los niveles.
2. Crea las publicaciones que falten con `insert ... on conflict do nothing` sobre los índices únicos, o vuelve a mostrar las que estaban ocultas.
3. Oculta las de jugadores que ya no tienen nada que mostrar.
4. Notifica solo si la publicación del partido es nueva (entrega 4: la entrega 1 no avisa).
5. **La tarea diaria repasa y crea lo que falte.** Yako no tiene cola de trabajos, y un fallo al cerrar solo queda en el registro. De ahí salen también las insignias que se ganan entrenando.

**La historia de 2026** la crea la tarea diaria, o la primera persona que abre el muro de un equipo. No hace falta correr nada a mano.

**Quién reaccionó** lo ve solo la familia del niño. Sale el nombre del cuerpo técnico, «Familia de Mateo S.» (nunca el nombre del adulto) y el nombre corto de los compañeros. Quien deja de aparecer en el muro también sale de esa lista.

**Cuántos reaccionaron** (`conteo`) llega a todas las vistas, sin nombres, en publicaciones y fotos. Cuenta también a quien mira. No cuenta al familiar invitado que perdió el acceso. Puede ser mayor que la lista de nombres, porque una familia que dejó de aparecer se cuenta pero no se nombra.

**Seguridad:** las fotos van en el almacenamiento privado (R2) que ya se usa, y se entregan a través de la API, que revisa el permiso en cada consulta, no solo en la pantalla.

**Privacidad:** al exportar o anonimizar los datos de un niño (`src/privacidad/privacidad.service.ts`) hay que incluir sus publicaciones, reacciones, fotos e invitados.

---

## 10. Menores de edad

- Ley 1581 de 2012 y Decreto 769 de 2026 (entornos digitales para niños y adolescentes): privacidad por defecto, control parental, verificación de edad, canal de quejas y evitar diseños que generen uso compulsivo. **El contenido del decreto está por verificar con el abogado.**
- El muro va en orden cronológico, sin algoritmo que busque retener.
- **Para el abogado:** autorización para aparecer en el muro, incluidos faltas, tarjetas y autogoles de un menor a la vista de otras familias; si vale la que registra la academia en la matrícula; el texto con el que el familiar invitado se compromete a no reenviar ni publicar las fotos; si se puede condicionar ver el muro a autorizar que el niño aparezca (la autorización debe ser libre); ingreso de los niños que ya está desarrollado; autorización de imagen; niños del equipo rival; acceso de invitados; tiempo de conservación de fotos retiradas y suscripción premium.
- El texto de `/privacidad` del panel ya explica el muro (entrega 1). También el de las fotos y las denuncias (entrega 2).

---

## 11. Fuera del módulo por ahora

Comentarios, chat, videos, publicaciones escritas, perfiles públicos, seguir a otras academias, visores y cobro premium.

---

## 12. Orden de construcción

Cada entrega lleva primero el diseño aprobado en el lienzo, luego la API y luego el panel, un PR por parte.

1. **Muro y reacciones:** muro del equipo y del jugador, publicaciones de partidos, niveles e insignias, reacciones, autorización `muro_equipo` e historia de 2026.
2. **Fotos por partido, autorización y denuncias** (juntas: no se lanzan fotos sin denuncias).
3. **Familiares invitados.**
4. **Notificaciones agrupadas.**
5. **El perfil viaja con el niño.**

---

## 13. Criterios de aceptación

1. Al cerrar un partido hay una publicación del equipo y máximo una por jugador.
2. Reabrir, corregir y cerrar no crea publicaciones nuevas ni borra reacciones.
3. Subir de nivel o ganar una insignia crea máximo una publicación por niño y por día, visible en su muro y en el del equipo.
4. Un niño sin autorización no aparece con nombre ante otras familias, ni en partidos, ni en niveles, ni en la historia. Al quitarla, desaparece de inmediato. Su familia y él no ven a los demás niños, ni con el enlace directo.
5. El muro nunca muestra minutos, notas ni puntos de otro niño.
6. Crear la historia de 2026 no envía avisos ni cambia ninguna fila existente, y repetirla no duplica nada.
7. No existe forma de subir una foto sin partido.
8. Toda foto muestra quién la subió.
9. Una foto denunciada deja de verse de inmediato en todos los lugares donde aparece.
10. No se publica una foto donde aparece un niño marcado sin autorización.
11. Ninguna foto guardada conserva ubicación ni datos del dispositivo.
12. Un invitado no puede ver el resumen, los niveles ni el perfil de otro niño, ni con el enlace directo.
13. Al retirar un invitado, pierde el acceso de inmediato.

---

## 14. Piloto y medición

Equipo 2015 Azul, 4 a 6 semanas.

**Antes de empezar:** vincular a las familias. Al 22 de diciembre de 2026 ningún niño tiene un acudiente con cuenta en Yako, y sin familias no hay a quién mostrarle el muro.

- Familias que entran cada semana, **incluso sin partido**. Meta inicial: la mitad.
- Familias que autorizan que su hijo aparezca en el muro.
- Partidos con al menos una foto, y cuántas sube el entrenador frente a los papás.
- Reacción de las familias a ver faltas, tarjetas y autogoles en el muro: preguntarles al final del piloto.
- Publicaciones con al menos una reacción, y si las de niveles e insignias reciben más que las de partidos.
- Invitados por jugador y cuántos vuelven cada semana (indica si la versión premium tiene futuro). Sale de `familiares_invitados`: los que tienen `ultimo_uso_en` en los últimos 7 días, que se actualiza una vez al día.
- Fotos denunciadas y tiempo de respuesta de la academia.

---

## 15. Decisiones

**Decidido el 22 de diciembre de 2026**

1. Los compañeros se ven entre sí en el muro, con autorización.
2. Todo el equipo ve goles, faltas, tarjetas y autogoles. Los aportes van primero y lo demás al final, en tono neutro.
3. El invitado ve solo lo de su jugador, más el marcador y las fotos del equipo.
4. Minutos, nota y análisis quedan para la familia y el cuerpo técnico.
5. Reacciones con el número de cada emoji en todo lo publicado (antes: sin conteo). Los nombres, solo para la familia del niño.
6. Máximo 6 invitados por jugador, y la regla de reincidencia de la sección 4.4.
7. La academia no sube fotos por ahora.
8. Los niveles y las insignias se publican solos en el muro del niño y en el del equipo.
9. La autorización la registra la academia en la matrícula o la da la familia al entrar. Quien no autoriza tampoco ve a los demás niños.
10. El muro arranca con la historia de 2026, sin avisos.
11. El perfil que viaja con el niño es la entrega 5.

**Ya estaba decidido:** el invitado básico puede reaccionar y el entrenador sube fotos.

**Por confirmar**

1. Qué se ve mientras un partido está reabierto (sección 3.3). Se define en el diseño de la entrega 1.
2. Cuánto tiempo se conserva una foto retirada. Mientras lo define el abogado son 90 días, y 365 en casos graves.
