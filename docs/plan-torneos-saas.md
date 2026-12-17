# Yako: campeonatos y organizadores aliados (Fase 4)

> **Borrador para aprobar**, redefinido con el usuario el 17 de diciembre de 2026. Reemplaza el diseño anterior, que era solo para el bot. Es la Fase 4 de `yako-saas-plan.md`.
>
> **Orden:** primero se aprueba este documento; después, el diseño de las pantallas en el artifact (mismo criterio que la Fase 2). No se escribe código hasta que los dos estén aprobados.
>
> **Regla de datos (sección 0 del plan):** los datos que ya existen en producción no se pierden ni se modifican.
>
> - Todo lo de esta fase son tablas nuevas, columnas nuevas que admiten nulo y valores nuevos en los enums.
> - `competencias` (la etiqueta de hoy para filtrar estadísticas) no se toca, y los partidos ya jugados no cambian.
>
> Relacionado con: `yako-saas-producto.md` §3.6 y §7 (producto y aliados) y `yako-saas-plan.md` (plan técnico).

---

## 1. Objetivo

Que un organizador arme un campeonato completo (categorías, formato, canchas, calendario, inscripción y resultados) desde el panel web. Las academias participantes juegan sus partidos con el bot como hoy y los partidos les llegan ya agendados. Además, cada campeonato pone a Yako frente a academias que todavía no lo usan, y les deja probarlo.

## 2. Decisiones tomadas

| #   | Tema                    | Decisión                                                                                                                                                                                                   |
| --- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Quién crea campeonatos  | Una **academia cliente**: sus torneos van incluidos, sin costo adicional. Un **organizador sin academia**: tiene su propia cuenta de organizador y paga por torneo o con créditos (§7 del producto).       |
| 2   | Cómo entran los equipos | Todos entran con el **código del torneo**. Si la academia no usa Yako, entra como **academia invitada**: no se le cobra Yako y se le ofrece activarlo desde el panel.                                      |
| 3   | Academia invitada       | Prueba completa de 30 días. Después, **plan invitado** gratis mientras dure el torneo, limitado al equipo inscrito. Al terminar el torneo: 30 días de solo lectura y luego queda el historial (sección 4). |
| 4   | Resultados              | **Siempre los aprueba el organizador** o su staff, aunque los dos equipos coincidan. Nada cuenta para la tabla ni para los goleadores sin aprobación.                                                      |
| 5   | Quién registra          | Cada equipo carga en vivo con el bot, como hoy. El organizador también puede asignar un **planillero** por cancha. El organizador aprueba la versión oficial: elige una versión o la corrige.              |
| 6   | Estructura y formato    | Un campeonato tiene **varias categorías**. Cada categoría elige una **plantilla** (liga, grupos con eliminación, eliminación directa) y luego la edita **por fases**. Lo arma el organizador o su staff.   |
| 7   | Inscripción             | Se cobra con Yako, con **pago manual** en la primera versión. El valor va por equipo y se puede fijar uno distinto por categoría. Wompi llega después.                                                     |
| 8   | Superficies             | Lo pesado se hace en el **panel web** y lo rápido en el **bot** (sección 9).                                                                                                                               |

## 3. Actores y permisos

| Actor                     | Quién es                                                                                     | Qué puede hacer                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Organizador**           | Un admin de la academia organizadora, o un miembro de la cuenta de organizador               | Todo: crear y editar el torneo, categorías, formato, calendario, inscripciones, cobro, staff, aprobar resultados, cancelar             |
| **Staff del torneo**      | Persona que el organizador suma con un código de staff                                       | Armar formatos y calendario, mover partidos, aprobar resultados y walkovers. No cobra, no cancela el torneo y no suma staff            |
| **Planillero**            | Persona que el organizador suma con un código de planillero, asignada a una o varias canchas | Cargar en vivo los partidos de sus canchas (una planilla más). No aprueba                                                              |
| **Academia participante** | Academia con un equipo inscrito (cliente o invitada)                                         | Ver sus partidos agendados, cargarlos en vivo, ver tabla, goleadores y el calendario completo de su categoría, y reclamar un resultado |
| **Familias**              | Acudientes de los niños inscritos                                                            | Ver el calendario, los resultados aprobados, la tabla y las estadísticas de su hijo en el torneo                                       |
| **Público**               | Cualquiera con el enlace                                                                     | Página pública del torneo (sección 10)                                                                                                 |

- Los roles siguen el molde jerárquico de `src/identidad/roles.ts`: `planillero < staff < organizador`.
- El rol de organizador se **deriva**: es admin de la academia organizadora, o es miembro de la cuenta de organizador. Solo se guardan las filas de staff y de planillero.
- Ver un torneo no da acceso a nada más del equipo rival: ni su plantilla completa, ni sus cobros, ni sus otros partidos. La única puerta nueva entre academias es la consulta del torneo.

## 4. Cuentas: organizador y academia invitada

### 4.1 Cuenta de organizador

- Es nueva y está aparte de `academias`. La tiene quien organiza torneos y no tiene academia (una liga o una empresa de eventos).
- Una academia cliente no necesita esta cuenta: organiza como academia, y sus torneos van incluidos.
- El organizador sin academia paga **por torneo**, salvo que cumpla la regla de torneo gratis o tenga créditos (sección 11). El cobro es manual en la primera versión, como la factura de Yako.

### 4.2 Academia invitada

Una academia que canjea el código de un torneo y no usa Yako se crea con la cuenta en el estado nuevo **`invitada`**. Es un valor que se agrega al enum `estado_cuenta_academia`. **No se le cobra Yako mientras sea invitada.**

| Etapa                  | Cuándo                                        | Qué tiene                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Prueba completa** | 30 días desde el primer ingreso               | Yako completo con sus propios datos: todos sus equipos, cobros a familias, retención, IA y PDF                                                                                                                                                                                                                                                                                      |
| **2. Plan invitado**   | Del día 31 hasta que termina su último torneo | **Solo el equipo inscrito.** Incluye: partidos del torneo en vivo, estadísticas, tabla, asistencia y entrenamientos de ese equipo, PDF de sus partidos del torneo con marca Yako, e IA con un tope bajo (por ejemplo, 5 preguntas por semana). No incluye otros equipos, cobros a familias ni retención: esas pantallas muestran **datos de ejemplo** y el botón **"Activar Yako"** |
| **3. Cierre**          | 30 días después de terminar su último torneo  | Solo lectura de todo lo que cargó                                                                                                                                                                                                                                                                                                                                                   |
| **4. Historial**       | Después del cierre                            | Solo el historial de sus torneos. Sus datos se guardan y no se borran                                                                                                                                                                                                                                                                                                               |

- **Torneo largo (una liga de un año):** el límite no es de tiempo sino de alcance. La academia sigue jugando todo el año gratis, pero solo con el equipo del torneo. Lo demás de Yako lo ve como muestra.
- **Datos de ejemplo:** son ficticios y fijos, nunca de otra academia. Llevan una marca visible: "Ejemplo".
- **Lo que queda bloqueado** usa el mismo mecanismo que el modo solo lectura (`exigirEscritura` en `src/api/acceso.service.ts`), con un motivo nuevo (`plan_invitado`), para que el panel muestre la muestra en vez de un error.
- **Activar Yako:**
  - la academia pasa al **período de gracia normal** (Fase 1A) sin perder nada;
  - queda registrada como **academia referida** del organizador del torneo (sección 11);
  - desde ahí paga como cualquier academia, por niño activo y mes vencido.
- **Academia que ya es cliente** y canjea un código: no cambia nada en su cuenta, inscribe su equipo y cuenta como "academia cliente participante" para la regla de torneo gratis.
- **Familias de una academia invitada:** pueden entrar al portal y ver el torneo y las estadísticas de su hijo en el torneo. Los cobros y las encuestas no les llegan hasta que la academia active Yako.

## 5. Estructura: torneo, categorías y fases

```
Torneo (nombre, organizador, fechas, sedes y canchas, estado)
 └─ Categoría (Sub-9, Sub-11 femenino…; valor de inscripción, cupos)
     └─ Fase 1, Fase 2… (grupos, liga, llaves)
         └─ Grupo A, B… / Llave
             └─ Partido del torneo (fecha, hora, cancha, local, visitante)
```

### 5.1 Plantillas

Al crear una categoría, el organizador elige una plantilla y luego la ajusta.

| Plantilla                | Fases que crea                  | Ejemplo                                                     |
| ------------------------ | ------------------------------- | ----------------------------------------------------------- |
| **Liga**                 | 1 fase todos contra todos       | 10 equipos, ida y vuelta                                    |
| **Grupos y eliminación** | Fase de grupos + fase de llaves | 4 grupos de 4; pasan los 2 primeros; cuartos, semis y final |
| **Eliminación directa**  | 1 fase de llaves                | 16 equipos, partido único, con tercer puesto                |

### 5.2 Qué se edita por fase

| Ajuste             | Fases de grupos o liga                                                                            | Fases de llaves                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Cantidad de grupos | 1 (liga) a N; reparto automático, por sorteo o manual                                             | —                                                                                  |
| Partidos por cruce | Ida, o ida y vuelta                                                                               | Partido único, o ida y vuelta                                                      |
| Puntos             | Ganar, empatar y perder (por defecto 3 / 1 / 0); punto extra por ganar en penales (opcional)      | —                                                                                  |
| Desempates         | Orden editable: puntos, diferencia de goles, goles a favor, duelo directo, menos tarjetas, sorteo | —                                                                                  |
| Clasificados       | Cuántos pasan por grupo, y los mejores terceros (opcional)                                        | —                                                                                  |
| Cruces             | —                                                                                                 | Automáticos (1.º A contra 2.º B…), por siembra o manuales                          |
| Empate             | Vale como empate                                                                                  | Penales (se cargan aparte), gol de visitante (opcional) o lo decide el organizador |
| Tercer puesto      | —                                                                                                 | Sí o no                                                                            |
| Tiempos            | Duración y número de tiempos (fútbol infantil: 2 × 20, 2 × 25…)                                   | Igual                                                                              |

- La configuración de cada fase se guarda como JSON y se valida con un esquema (zod). Así se pueden agregar ajustes sin migrar.
- Las reglas de generación son **funciones puras con pruebas**:
  - liga: método del círculo, con número de equipos par o impar (en impar, un equipo descansa cada fecha);
  - llaves: cuadro de potencia de 2 con _byes_ para los mejores sembrados;
  - grupos: el mismo generador de liga, una vez por grupo.
- **Calendario:**
  - el generador propone las fechas según los días, horas y canchas disponibles que define el organizador;
  - el organizador **arrastra y edita** cualquier partido: fecha, hora y cancha;
  - Yako avisa si un equipo tiene dos partidos a la misma hora, o si una cancha tiene dos partidos a la misma hora.
- **Cambiar el formato:**
  - antes del primer partido aprobado de la categoría, se puede cambiar todo;
  - después, solo se pueden editar las **fases que no han empezado**. Lo aprobado nunca se recalcula con reglas nuevas.

## 6. El partido del torneo, de punta a punta

1. **Agendado:**
   - al publicar el calendario, cada equipo inscrito recibe **su partido ya creado** en `partidos` (con `torneo_partido_id`), con fecha, hora, cancha y rival. El entrenador no lo crea;
   - si el rival también usa Yako, se guarda su `equipo_rival_id`;
   - en las llaves, los partidos de rondas futuras se muestran como "Ganador de Cuartos 1" y se completan solos.
2. **Cambio de fecha:** el organizador mueve el partido y el cambio llega solo a los dos equipos, con aviso a los entrenadores y a las familias.
3. **En vivo:** cada equipo carga con el bot, como hoy (goles, tarjetas, cambios, minutos). El planillero, si lo hay, carga la suya. Cada una es una **planilla**: local, visitante y planillero.
4. **Cola de aprobación:**
   - al cerrar las planillas, el partido pasa a "Por aprobar";
   - el organizador o su staff ve las versiones **lado a lado**, con las diferencias marcadas;
   - el organizador puede aprobar una versión con un toque, corregir y aprobar, o declarar walkover;
   - si una sola planilla llegó, igual se puede aprobar.
5. **Reclamo:** una academia puede reclamar un resultado aprobado dentro de las 48 horas siguientes. El partido vuelve a la cola con el motivo, y el organizador decide.
6. **Después de aprobar:**
   - el resultado oficial alimenta la tabla, los goleadores, la valla menos vencida y la figura del partido;
   - cuando el partido es de llaves, completa el siguiente cruce;
   - las estadísticas propias de cada equipo y de cada niño siguen saliendo de su propia planilla, como hoy. El torneo usa la versión oficial.
7. **Recordatorios:** Yako avisa al organizador y al staff cuando hay partidos por aprobar hace más de X días. Nunca se aprueba solo.

Garantías en la base:

- un CHECK impide que un partido del torneo quede `confirmado` o `walkover` sin `aprobado_por`;
- un índice único parcial `(torneo_partido_id, equipo_id)` en `partidos` impide que un equipo duplique su fila del mismo partido;
- la aprobación usa `select … for update` sobre el partido del torneo, igual que `PartidosService.cerrar()`.

## 7. Modelo de datos (todo nuevo; migración solo aditiva)

| Tabla                          | Para qué                                                                                                                                                                                                                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizadores`                | Cuenta de organizador sin academia: nombre, contacto, estado de cuenta y créditos                                                                                                                                                                                                            |
| `usuarios_organizadores`       | Quién administra cada cuenta de organizador                                                                                                                                                                                                                                                  |
| `torneos`                      | Nombre, organizador (`academia_organizadora_id` **o** `organizador_id`, con un CHECK que exige exactamente uno), fechas, estado (`borrador` → `inscripcion` → `en_curso` → `finalizado` / `cancelado`), enlace público                                                                       |
| `torneo_categorias`            | Categoría del torneo: nombre, rango de edad o año de nacimiento, cupos, valor de inscripción                                                                                                                                                                                                 |
| `torneo_fases`                 | Fase de una categoría: orden, tipo (`grupos` / `llaves`), configuración JSON validada (sección 5.2), estado                                                                                                                                                                                  |
| `torneo_grupos`                | Grupos de una fase y sus equipos                                                                                                                                                                                                                                                             |
| `torneo_sedes_canchas`         | Sedes y canchas del torneo, con su disponibilidad                                                                                                                                                                                                                                            |
| `torneo_inscripciones`         | Equipo inscrito en una categoría: estado (`pendiente` / `aprobada` / `retirada` / `descalificada`), siembra, cobro de inscripción                                                                                                                                                            |
| `torneo_codigos` (+ `_canjes`) | Código `YAKO-XXXXXX` con propósito `equipo`, `staff` o `planillero` y categoría opcional; mismo molde que `invitaciones`                                                                                                                                                                     |
| `torneo_partidos`              | El partido compartido: fase, grupo o llave, fecha, cancha, local y visitante (pueden ser nulos en las llaves), punteros de avance, estado (`pendiente_equipos` → `programado` → `por_aprobar` / `en_reclamo` → `confirmado` / `walkover`), resultado oficial, penales, aprobado por y cuándo |
| `torneo_planillas`             | Una versión por fuente (local, visitante o planillero): marcador y eventos, con referencia al `partidos` de esa academia cuando aplica                                                                                                                                                       |
| `usuarios_torneos`             | Staff y planilleros del torneo, con sus canchas asignadas                                                                                                                                                                                                                                    |
| `torneo_referidos`             | Academia que llegó por el código de un torneo: organizador, fecha, estado (`invitada` / `activada`)                                                                                                                                                                                          |

- **Cambios en tablas que ya existen:** son solo aditivos.
  - `partidos` recibe `torneo_partido_id` y `equipo_rival_id`, que admiten nulo, más el índice único parcial.
  - `estado_cuenta_academia` recibe el valor `invitada`.
  - `conceptos_cobro` recibe el valor `inscripcion_torneo`, si se cobra con el módulo de cobros (sección 11).
- **Vistas:** tabla de posiciones, goleadores, valla menos vencida y figura, siguiendo el molde de `drizzle/0011_estadisticas_por_competencia.sql`. Solo cuentan partidos `confirmado` o `walkover`.
- **RLS activo** en todas las tablas nuevas, como en las demás.

## 8. Código que se reutiliza

- Código y canje: `src/invitaciones/invitaciones.service.ts`.
- Roles: `src/identidad/roles.ts` y `membresias.service.ts` (`esAdminDeAcademia`, `cumpleRol`).
- Solo lectura y motivo del bloqueo: `src/api/acceso.service.ts` (`exigirEscritura`) y `src/facturacion` (estados de cuenta).
- Cobro de inscripción: las reglas y el patrón de `src/cobros` (cuentas, abonos, comprobante en PDF).
- Carga en vivo: `src/partidos/partidos.service.ts` y `src/eventos/cargar.flujo.ts`.
- Cierre del partido hacia el torneo: el bus `src/core/eventos-dominio`, que ya usa retención. `TorneosModule` escucha y `PartidosModule` no lo conoce.
- Alias de menores en la página pública y en la IA: `Seudonimos`.

## 9. Qué se hace en cada superficie

| Tarea                                                 | Panel web | Bot (Telegram, luego WhatsApp) |
| ----------------------------------------------------- | :-------: | :----------------------------: |
| Crear torneo, categorías, sedes y canchas             |    ✅     |               —                |
| Formato por categoría (plantilla y fases)             |    ✅     |               —                |
| Generar, editar y publicar el calendario              |    ✅     |               —                |
| Generar códigos (equipo, staff, planillero)           |    ✅     |         ✅ (compartir)         |
| Canjear el código e inscribir un equipo               |    ✅     |               ✅               |
| Aprobar inscripciones y cobro de inscripción          |    ✅     |               —                |
| Ver los partidos agendados de mi equipo               |    ✅     |               ✅               |
| Cargar el partido en vivo (equipo o planillero)       |     —     |               ✅               |
| Cola de aprobación con las versiones lado a lado      |    ✅     |   ✅ (aprobar con un toque)    |
| Mover un partido                                      |    ✅     |          ✅ (rápido)           |
| Tabla, goleadores, valla y figura                     |    ✅     |               ✅               |
| Reclamar un resultado                                 |    ✅     |               ✅               |
| Panel del aliado (referidas, créditos, torneo gratis) |    ✅     |               —                |

- **Panel web:** una sección nueva, **Campeonatos**, en la cara de academia, y una cara nueva, **Organizador**, para la cuenta de organizador. La academia invitada usa la cara de academia, con las restricciones de la sección 4.2.
- **Bot:** comandos `/torneo` (centro: mis partidos, tabla, goleadores), `/torneounirse <código>` y, para organizador y staff, `/torneoaprobar` y `/torneomover`. La carga en vivo reutiliza el flujo de hoy, con los datos ya llenos.

## 10. Página pública del torneo

- Es un enlace sin ingreso: calendario, resultados aprobados, tabla por categoría, goleadores, valla menos vencida y figura del partido.
- **Menores (Ley 1581):** nombre corto e inicial del apellido (por ejemplo, "Juan P."). Nunca foto, fecha de nacimiento ni documento.
- El organizador puede apagar la página pública, o mostrar solo los equipos sin los niños.
- La página lleva "Hecho con Yako" y un botón para academias, como canal de adquisición.

## 11. Cobros y aliados

- **Inscripción (pago manual):**
  - el organizador fija el valor por equipo, y puede fijar uno distinto por categoría;
  - marca quién pagó, con abonos;
  - Yako emite el comprobante en PDF;
  - se reutilizan las reglas de `src/cobros`, donde el que cobra es el organizador y el que paga es la academia participante;
  - una inscripción sin pagar puede bloquear la aprobación del equipo si el organizador lo elige.
- **Precio del torneo:**
  - una academia cliente no paga nada adicional;
  - un organizador sin academia paga por torneo, salvo que cumpla la regla de torneo gratis o pague con créditos.
- **Torneo gratis o créditos (propuesta del producto, §7.3):**
  - el torneo sale gratis con X academias cliente participantes o con N academias nuevas que activan su suscripción;
  - cada academia referida que activa Yako le da créditos al organizador.
- **Referidos:** una academia que se crea con el código de un torneo queda en `torneo_referidos`. Cuenta para el organizador si activa Yako dentro de la ventana de N días.
- **Panel del aliado:** academias participantes, cuántas usan Yako, referidas, créditos, y cuánto le falta para que su torneo salga gratis.

## 12. API compartida

Endpoints `/api/v1` que comparten el panel y el bot. El rol mínimo va entre paréntesis.

- `GET/POST /torneos`, `GET/PATCH /torneos/:id` (organizador)
- `POST /torneos/:id/categorias`, `PATCH /torneos/:id/categorias/:cid` (staff)
- `PUT /torneos/:id/categorias/:cid/fases` (staff): plantilla y ajustes
- `POST /torneos/:id/categorias/:cid/calendario/generar`, `PATCH /torneo-partidos/:pid` (staff)
- `POST /torneos/:id/codigos` (organizador)
- `POST /torneos/canjear` (admin de la academia que inscribe)
- `GET /torneos/:id/inscripciones`, `PATCH /torneos/:id/inscripciones/:iid` (organizador)
- `POST /torneos/:id/inscripciones/:iid/pagos` (organizador)
- `GET /torneos/:id/por-aprobar`, `POST /torneo-partidos/:pid/aprobar`, `POST /torneo-partidos/:pid/walkover` (staff)
- `POST /torneo-partidos/:pid/reclamos` (academia participante)
- `GET /torneos/:id/tabla`, `/goleadores`, `/valla`, `/calendario` (participante; versión pública sin ingreso)
- `GET /organizadores/:id/aliado` (organizador)

Todos se documentan en OpenAPI, como los demás endpoints del panel.

## 13. Entregas propuestas (un PR por entrega)

| Entrega | Qué trae                                                                                                                                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **4A**  | Modelo completo (una sola migración aditiva), cuenta de organizador, códigos, categorías con plantilla **liga**, calendario editable, partidos agendados en cada equipo, planillas, cola de aprobación, tabla y goleadores; panel y bot |
| **4B**  | Plantillas **grupos con eliminación** y **eliminación directa**, fases editables, penales, tercer puesto y avance automático de llaves                                                                                                  |
| **4C**  | **Academia invitada**: prueba de 30 días, plan invitado, pantallas de muestra, "Activar Yako" y referidos                                                                                                                               |
| **4D**  | Cobro de inscripción, precio por torneo, regla de torneo gratis, créditos y panel del aliado                                                                                                                                            |
| **4E**  | Página pública del torneo y avisos a las familias                                                                                                                                                                                       |

- **Piloto:** antes de 4B, correr un torneo real chico (2 a 4 academias) con lo de 4A.
- **4C y 4A:** se pueden adelantar juntas si el piloto incluye academias que no usan Yako. Mientras 4C no exista, esas academias entran con la prueba de 30 días y después con acceso solo al torneo.

## 14. Por decidir

- Precio por torneo para el organizador sin academia, y si depende del número de equipos.
- Regla exacta de torneo gratis: cuántas academias cliente o nuevas.
- Valor de un crédito y cuántos cuesta un torneo.
- Ventana de referidos (N días).
- Tope de IA del plan invitado.
- Plazo para reclamar un resultado (propuesta: 48 horas) y días antes del recordatorio de partidos por aprobar.
- Si un organizador sin academia puede convertir su cuenta en academia más adelante.

## 15. Cómo se valida

- **Pruebas unitarias de las funciones puras:**
  - generadores de liga (par e impar, ida y vuelta), de grupos y de llaves (con _byes_);
  - desempates;
  - avance de llaves;
  - ciclo de la academia invitada.
- **Pruebas de la cola de aprobación:**
  - una sola planilla;
  - dos planillas que coinciden: igual queda por aprobar;
  - dos planillas distintas;
  - reclamo;
  - dos aprobaciones al mismo tiempo.
- **Prueba de punta a punta:** un torneo de 4 equipos de 2 academias, una de ellas invitada creada con el código. Se cargan las dos planillas y se verifica que la tabla no cambia hasta que el staff aprueba.
- **Migración:** se ensaya en una copia de producción, con conteo de filas antes y después (sección 0), y `pg_dump` antes de correrla.
