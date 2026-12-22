# Yako — Módulo Comunidad (red social de la academia)

> Primera entrega. Decisiones tomadas en diciembre de 2026.
> Lo marcado con 🔶 es una propuesta que falta confirmar.
> Relacionado con: `claude/yako-saas-producto.md`, `claude/yako-ia-vision.md`, `yako-schema.sql`.

---

## 1. La idea

Una **red privada por equipo**, alimentada por los partidos que ya se registran en Yako. Al finalizar un partido, Yako publica el resultado y lo que hizo cada jugador. Las familias suben las fotos, y todos reaccionan.

**Principios**
1. Yako publica; las personas suben fotos y reaccionan.
2. Todo contenido pertenece a un partido.
3. Se celebra a cada niño. No hay rankings ni comparaciones.
4. Nada es público en internet.

---

## 2. Quién entra y qué puede hacer

| | Niño | Papás | Familiar invitado | Entrenador | Academia |
|---|---|---|---|---|---|
| Ver el muro del equipo | Sí | Sí | Sí, el de su jugador | Sí | Todos los equipos |
| Ver el muro de un jugador | El suyo y los de su equipo | El de su hijo y los del equipo | Solo el de su jugador | Los de su equipo | Todos |
| Reaccionar | Sí | Sí | Sí | Sí | Sí |
| Subir fotos | No | Sí | No | Sí | No 🔶 |
| Denunciar una foto | Sí | Sí | Sí | Sí | Sí |
| Resolver denuncias | No | No | No | No | Sí |
| Invitar familiares | No | Sí | No | No | No |

- El ingreso de los jugadores **ya está desarrollado**; este módulo lo reutiliza.
- Un usuario puede tener varios hijos en equipos distintos: ve el muro de cada uno.

---

## 3. Publicaciones automáticas

### 3.1 Al finalizar un partido
- **Muro del equipo:** una publicación del partido con rival, marcador, competencia y fecha. Al abrirla se ven el resumen de cada jugador y las fotos.
- **Muro de cada jugador:** **una sola publicación** con todo lo que hizo en ese partido. No se publica un evento por separado.
- Si el jugador no tuvo nada para mostrar, **no se publica nada** en su muro.

**Ejemplo**
> ⚽ **Juan #10** — vs Deportivo Norte (3-1)
> 1 gol · 1 asistencia · 4 recuperaciones · 2 faltas · 1 amarilla

### 3.2 Qué eventos se muestran
**Todos los eventos del partido** alimentan el resumen, **incluidas tarjetas, faltas y autogoles** (decidido).

**Cómo se presentan** 🔶
- Primero los aportes (goles, asistencias, atajadas, recuperaciones) y al final faltas, tarjetas y autogoles.
- En texto neutro, sin título, color ni ícono que los resalte, y sin aviso propio en las notificaciones.
- Un cambio (entrar o salir) no genera por sí solo una publicación.

🔶 Los minutos jugados y el análisis con IA también quedan solo para la familia y el entrenador, porque son la principal causa de comparaciones entre papás.

### 3.3 Correcciones
- Si se reabre un partido y se corrige, al cerrarlo de nuevo **se actualiza la misma publicación**. Nunca se duplica.
- Se conservan las reacciones y las fotos.
- Si después de la corrección un jugador ya no tiene nada que mostrar, su publicación se oculta.
- Si vuelve a tener eventos, reaparece la misma publicación.
- Una corrección no envía otra notificación.

---

## 4. Fotos

### 4.1 Reglas
- **Toda foto pertenece a un partido.** No se puede subir una foto suelta.
- Solo se permite en partidos en curso o cerrados.
- **Siempre se muestra quién la subió** y cuándo.
- La foto queda en tres lugares:
  1. En el **partido**, donde se encuentran todas sus fotos.
  2. En el **muro del equipo**, dentro de la publicación del partido.
  3. En el **muro del hijo** de quien la subió.
- Si el papá tiene dos hijos en ese equipo, elige a cuál se enlaza.
- **Fotos del entrenador:** quedan en el partido y en el muro del equipo, sin enlazarse al muro de un jugador. Cumplen las mismas reglas de autorización y denuncia.
- Se espera que el entrenador sea quien más suba, para motivar al equipo: al cerrar el partido, Yako le ofrece un botón directo para subir las fotos.
- Las fotos subidas durante el partido se unen a la publicación cuando esta se crea.

### 4.2 Cómo se encuentran
Perfil del equipo → Partidos → partido → pestaña **Fotos**. En la lista, cada partido muestra cuántas fotos tiene.

### 4.3 Autorización
- Cada familia autoriza o no que su hijo aparezca en fotos. La autorización debe decir que **las verán también los familiares invitados** de otras familias.
- Quien sube marca qué niños del equipo aparecen. Si alguno no tiene autorización, no se puede publicar.
- Se pide encuadrar al equipo propio: **los niños del equipo rival no han dado autorización**. Punto para revisar con el abogado.
- Al subir se borran los datos ocultos de la foto (ubicación GPS y dispositivo).

### 4.4 Denuncias
1. Cualquiera toca **Denunciar** y elige un motivo: inadecuada, mi hijo no debería aparecer, ofensiva, otro.
2. La foto **se oculta de inmediato** para todos mientras se revisa.
3. La academia recibe el aviso, con la foto, el motivo y quién la subió.
4. Decide: restaurarla o retirarla.
5. Si se retira, quien la subió recibe un llamado de atención con el motivo.

- **Reincidencia** 🔶: primera vez, llamado de atención; segunda, 30 días sin subir fotos; tercera, pierde el permiso.
- Quien subió la foto **no ve quién la denunció**; la academia sí.
- La foto retirada se conserva oculta como evidencia por un tiempo definido, no se borra al instante.
- **Caso grave** (contenido sexual o que ponga en riesgo a un menor): se bloquea la cuenta, se avisa a Yako y se reporta a las autoridades. No lo resuelve solo la academia.

---

## 5. Reacciones

- **Todo lo publicado permite reaccionar:** partido, resumen del jugador y foto.
- Opciones: 👏 ⚽ 💪 ❤️. Solo positivas.
- Una reacción por persona en cada publicación; se puede cambiar o quitar.
- 🔶 Sin conteo visible. La familia del niño sí ve quién reaccionó.

---

## 6. Familiares invitados

### 6.1 Versión básica (esta entrega)
- Los papás envían un **enlace personal**, de un solo uso y con vencimiento.
- El invitado queda asociado a **un jugador** y ve dos muros: el de ese jugador y el de su equipo.
- **No ve** los perfiles de los compañeros, estadísticas, pagos ni análisis.
- Los papás pueden retirar el acceso cuando quieran; la academia también.
- 🔶 Máximo 6 invitados por jugador.
- No cuentan para la factura de la academia.
- Si el niño cambia de equipo, el invitado pasa a ver el equipo nuevo y deja de ver el anterior.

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

**Para esta entrega:** guardar el campo `plan` y medir qué hacen los invitados. Aún no se cobra.

---

## 7. El perfil es de la familia

- El perfil deportivo **viaja con el niño** si cambia de academia.
- Se quedan en la academia: pagos, asistencia, notas internas y alertas de retiro.
- **Niño inactivo:** desaparece del muro del equipo hacia adelante, y la familia conserva su perfil en solo lectura.
- **Fotos al cambiar de academia:** la familia conserva en el perfil las fotos donde aparece solo su hijo. Las grupales se quedan en el partido.

---

## 8. Notificaciones

- **Partido finalizado:** un solo aviso por familia, con el resultado y el resumen de su hijo.
- **Fotos nuevas:** agrupadas, máximo un aviso por partido al día.
- **Reacciones:** un resumen diario, no una por una.

---

## 9. Datos

El esquema guardado ya tiene `personas`, y `jugadores` funciona como la inscripción de una persona en un equipo. Validar contra la base real antes de migrar.

**Cambios a lo existente**
- `jugadores.persona_id` pasa a ser obligatorio (primero hay que completar los registros vacíos).
- `usuarios.telegram_id` no puede ser obligatorio si el usuario entra solo por la web.
- La relación papá–niño debe apuntar a `personas`, no a `jugadores`, para que sobreviva al cambio de academia.

```sql
create type tipo_publicacion as enum ('partido', 'jugador_partido');
create type tipo_reaccion    as enum ('aplauso', 'balon', 'fuerza', 'corazon');
create type estado_foto      as enum ('visible', 'en_revision', 'retirada');
create type estado_denuncia  as enum ('pendiente', 'restaurada', 'retirada');
create type plan_invitado    as enum ('basico', 'premium');

create table publicaciones (
  id              uuid primary key default gen_random_uuid(),
  tipo            tipo_publicacion not null,
  partido_id      uuid not null references partidos(id) on delete cascade,
  jugador_id      uuid references jugadores(id),
  contenido       jsonb not null,
  oculta_en       timestamptz,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now(),
  check ((tipo = 'jugador_partido') = (jugador_id is not null))
);

-- Garantizan que una corrección actualice y nunca duplique
create unique index uq_publicacion_partido
  on publicaciones(partido_id) where tipo = 'partido';
create unique index uq_publicacion_jugador
  on publicaciones(partido_id, jugador_id) where tipo = 'jugador_partido';

create table fotos (
  id            uuid primary key default gen_random_uuid(),
  partido_id    uuid not null references partidos(id),
  jugador_id    uuid references jugadores(id), -- hijo de quien la sube; vacío si la sube el entrenador
  subida_por    uuid not null references usuarios(id),
  storage_path  text not null,
  estado        estado_foto not null default 'visible',
  creado_en     timestamptz not null default now()
);
create index idx_fotos_partido on fotos(partido_id, creado_en) where estado = 'visible';
create index idx_fotos_jugador on fotos(jugador_id, creado_en desc) where estado = 'visible';

create table foto_personas (            -- niños que aparecen
  foto_id     uuid not null references fotos(id) on delete cascade,
  persona_id  uuid not null references personas(id),
  primary key (foto_id, persona_id)
);

create table autorizaciones_imagen (
  id              uuid primary key default gen_random_uuid(),
  persona_id      uuid not null references personas(id),
  autorizado      boolean not null,
  version_texto   text not null,
  registrado_por  uuid not null references usuarios(id),
  creado_en       timestamptz not null default now()  -- vale la más reciente
);

create table reacciones (
  id              uuid primary key default gen_random_uuid(),
  usuario_id      uuid not null references usuarios(id) on delete cascade,
  publicacion_id  uuid references publicaciones(id) on delete cascade,
  foto_id         uuid references fotos(id) on delete cascade,
  tipo            tipo_reaccion not null,
  creado_en       timestamptz not null default now(),
  check (num_nonnulls(publicacion_id, foto_id) = 1),
  unique (usuario_id, publicacion_id),
  unique (usuario_id, foto_id)
);

create table denuncias_foto (
  id              uuid primary key default gen_random_uuid(),
  foto_id         uuid not null references fotos(id),
  denunciada_por  uuid not null references usuarios(id),
  motivo          text not null,
  estado          estado_denuncia not null default 'pendiente',
  resuelta_por    uuid references usuarios(id),
  resuelta_en     timestamptz,
  creado_en       timestamptz not null default now()
);

create table familiares_invitados (
  id            uuid primary key default gen_random_uuid(),
  persona_id    uuid not null references personas(id),
  usuario_id    uuid references usuarios(id),   -- vacío hasta que acepta
  invitado_por  uuid not null references usuarios(id),
  codigo        text not null unique,
  parentesco    text,
  plan          plan_invitado not null default 'basico',
  expira_en     timestamptz not null,
  revocado_en   timestamptz,
  creado_en     timestamptz not null default now(),
  unique (persona_id, usuario_id)
);
```

**Flujo al cerrar un partido**
1. El partido pasa a `cerrado` y se encola un trabajo.
2. El trabajo calcula el resumen del partido y de cada jugador con los eventos no eliminados.
3. Guarda con `insert ... on conflict do update` sobre los índices únicos.
4. Oculta las publicaciones de jugadores que ya no tienen nada que mostrar.
5. Notifica solo si es el primer cierre.

**Seguridad:** las fotos van en almacenamiento privado, con enlaces temporales. El backend valida el permiso en cada consulta, no solo en la pantalla.

---

## 10. Menores de edad

- Ley 1581 de 2012 y Decreto 769 de 2026 (entornos digitales para niños y adolescentes): privacidad por defecto, control parental, verificación de edad, canal de quejas y evitar diseños que generen uso compulsivo.
- El muro va en orden cronológico, sin algoritmo que busque retener.
- **Para el abogado:** ingreso de los niños que ya está desarrollado, autorización de imagen, niños del equipo rival, acceso de invitados, tiempo de conservación de fotos retiradas y suscripción premium.

---

## 11. Fuera de esta entrega

Comentarios, chat, videos, publicaciones escritas, perfiles públicos, seguir a otras academias, visores y cobro premium.

---

## 12. Orden de construcción

1. Ajustes a `personas`, relación papá–niño e ingreso web.
2. Publicaciones automáticas y su actualización.
3. Muro del equipo y muro del jugador.
4. Reacciones.
5. Fotos por partido, autorización y denuncias (juntas: no se lanzan fotos sin denuncias).
6. Familiares invitados.
7. Notificaciones.

---

## 13. Criterios de aceptación

1. Al cerrar un partido hay una publicación del equipo y máximo una por jugador.
2. Reabrir, corregir y cerrar no crea publicaciones nuevas ni borra reacciones.
3. No existe forma de subir una foto sin partido.
4. Toda foto muestra quién la subió.
5. Una foto denunciada deja de verse de inmediato en todos los lugares donde aparece.
6. No se publica una foto donde aparece un niño marcado sin autorización.
7. Un invitado no puede abrir el perfil de otro niño, ni con el enlace directo.
8. Al retirar un invitado, pierde el acceso de inmediato.

---

## 14. Piloto y medición

Equipo 2015 Azul, 4 a 6 semanas.

- Familias que entran cada semana, **incluso sin partido**. Meta inicial: la mitad.
- Partidos con al menos una foto, y cuántas sube el entrenador frente a los papás.
- Reacción de las familias a ver faltas, tarjetas y autogoles en el muro: preguntarles al final del piloto.
- Publicaciones con al menos una reacción.
- Invitados por jugador y cuántos vuelven cada semana (indica si la versión premium tiene futuro).
- Fotos denunciadas y tiempo de respuesta de la academia.

---

## 15. Por confirmar

1. Minutos y análisis visibles solo para la familia y el entrenador.
2. Si la academia (administrador) también sube fotos.
3. Reacciones sin conteo.
4. Máximo de invitados por jugador y regla de reincidencia.
5. Orden y tono con que se presentan faltas, tarjetas y autogoles.

**Ya decidido:** tarjetas, faltas y autogoles se muestran; el invitado básico puede reaccionar; el entrenador sube fotos.
