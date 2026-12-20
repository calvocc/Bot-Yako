# Yako: campeonatos y organizadores aliados (Fase 4)

> **Documento aprobado por el usuario el 17 de diciembre de 2026**, con un ajuste del mismo día: el torneo se arma por pasos (sección 5). Reemplaza el diseño anterior, que era solo para el bot. Es la Fase 4 de `yako-saas-plan.md`.
>
> **Orden:** el documento y el **diseño de las pantallas están aprobados** (17 de diciembre de 2026, lienzo del panel, sección Campeonatos: pasos 1 a 4, esquema en vivo en el formato, plantillas propias y pestaña Esquema en la página pública). **4A y 4B están fusionadas en `main`**; **4C está en revisión**.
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

| #   | Tema                    | Decisión                                                                                                                                                                                                                                                                                                                                        |
| --- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Quién crea campeonatos  | Una **academia cliente**: sus torneos van incluidos, sin costo adicional. Un **organizador sin academia**: tiene su propia cuenta de organizador y paga por torneo o con créditos (§7 del producto).                                                                                                                                            |
| 2   | Cómo entran los equipos | El organizador **invita a cada equipo** (nombre, categorías, contacto) y cada invitación tiene su enlace personal. Si quiere, también activa un **enlace abierto** (el código del torneo) para que otros equipos pidan inscribirse. Si la academia no usa Yako, entra como **academia invitada**: no se le cobra Yako y se le ofrece activarlo. |
| 3   | Academia invitada       | Prueba completa de 30 días. Después, **plan invitado** gratis mientras dure el torneo, limitado al equipo inscrito. Al terminar el torneo: 30 días de solo lectura y luego queda el historial (sección 4).                                                                                                                                      |
| 4   | Resultados              | **Siempre los aprueba el organizador** o su staff, aunque los dos equipos coincidan. Nada cuenta para la tabla ni para los goleadores sin aprobación.                                                                                                                                                                                           |
| 5   | Quién registra          | Cada equipo carga en vivo con el bot, como hoy. El organizador también puede asignar un **planillero** por cancha. El organizador aprueba la versión oficial: elige una versión o la corrige.                                                                                                                                                   |
| 6   | Estructura y formato    | Un campeonato tiene **varias categorías**. El torneo **se arma por pasos** (sección 5): el formato no se elige al crear la categoría, sino que **Yako lo sugiere según los equipos confirmados**, y el organizador o su staff lo edita por fases.                                                                                               |
| 7   | Inscripción             | Se cobra con Yako, con **pago manual** en la primera versión. El valor se fija por categoría. **Confirmar y pagar van por separado**: Yako muestra quién no ha pagado, y el organizador puede activar "solo confirmar equipos al día". Wompi llega después.                                                                                     |
| 8   | Superficies             | Lo pesado se hace en el **panel web** y lo rápido en el **bot** (sección 9). Por ahora, las invitaciones se **comparten** desde el WhatsApp o el correo del organizador, con el mensaje ya escrito.                                                                                                                                             |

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
- **Familias de una academia invitada:** pueden entrar al portal y ver el torneo y las estadísticas de su hijo en el torneo. Fuera de la prueba completa de 30 días, los cobros y las encuestas no se generan ni llegan a las familias hasta que la academia active Yako.

## 5. El torneo se arma por pasos

En la vida real, el formato sale de cuántos equipos se confirman. Por eso el panel guía al organizador con un asistente de 4 pasos, con el avance visible. **Cada categoría avanza a su ritmo**: Sub-9 puede estar en el paso 4 mientras Sub-11 sigue confirmando equipos.

| Paso                         | Qué se hace                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Datos del torneo**      | Nombre, descripción, fechas, sedes y canchas, reglamento (texto o PDF), premiación. **Categorías**, con edad, cupo máximo y **valor de inscripción** de cada una. Instrucciones para pagar la inscripción.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **2. Invitar y confirmar**   | El organizador agrega cada equipo: nombre, academia, categorías, y el nombre, celular y correo de contacto. También puede pegar una lista. Cada invitación lleva **todo lo del paso 1** y un enlace personal. Botones **"Compartir por WhatsApp"** y **"Compartir por correo"** (abren la app del organizador con el mensaje ya escrito) y "Copiar enlace". El enlace abierto es opcional y sus solicitudes salen en la misma lista. En esa **misma lista**, cada equipo muestra el estado de la invitación (enviada → vista → aceptada o rechazada), un botón **Confirmar** y la marca **pagó / no pagó** (con abonos). Arriba, cuántos van confirmados por categoría y el interruptor "solo confirmar equipos al día"; abajo, cerrar la inscripción de la categoría. |
| **3. Formato sugerido**      | Con los equipos confirmados de la categoría, Yako propone **la mejor opción y 1 o 2 alternativas**. Cada una dice cuántos partidos son, cuántas fechas necesita y si cabe en las fechas y canchas del paso 1. El organizador la ajusta **respondiendo preguntas** (5.3) mientras al lado se dibuja el **mapa del torneo**: grupos, copas y llaves. Es solo una sugerencia: nada se aplica sin que el organizador la acepte.                                                                                                                                                                                                                                                                                                                                            |
| **4. Calendario y publicar** | El calendario editable (5.2). Al publicarlo, los partidos llegan a cada equipo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

```
Torneo (nombre, organizador, fechas, sedes y canchas, reglamento, estado)
 └─ Categoría (Sub-9, Sub-11 femenino…; valor de inscripción, cupo, paso actual)
     ├─ Invitaciones y equipos confirmados
     └─ Fase 1, Fase 2… (grupos, liga, llaves)
         └─ Grupo A, B… / Llave
             └─ Partido del torneo (fecha, hora, cancha, local, visitante)
```

### 5.0 Cómo sugiere Yako el formato

Es una función pura, con pruebas. Recibe: equipos confirmados, fechas disponibles, canchas por fecha y duración del partido.

| Equipos confirmados | Sugerencia                                                   | Alternativa                                            |
| ------------------- | ------------------------------------------------------------ | ------------------------------------------------------ |
| 3 a 6               | Liga ida y vuelta                                            | Liga solo ida, más final entre 1.º y 2.º               |
| 7 a 10              | Liga solo ida                                                | 2 grupos, más semis y final                            |
| 11 a 20             | Grupos de 4 (de 5 si no da exacto), más **copas por puesto** | Grupos y eliminación; o grupos de 3, más llaves        |
| Más de 20           | Grupos de 4 o 5, más copas por puesto desde octavos          | Grupos y eliminación; o eliminación directa con _byes_ |

- Si la opción no cabe en las fechas disponibles, Yako baja a la siguiente y explica por qué ("necesita 9 fechas y tienes 6").
- **Fechas disponibles:** en el paso 1 se marcan los **días de juego** del torneo (`torneos.dias_juego`, por ejemplo sábado y domingo). Yako cuenta una fecha por cada día entre el inicio y el fin que cae en esos días; un torneo de 4 días seguidos con los 4 días marcados da 4 fechas. Si no se marcaron días, cuenta una fecha por semana, como antes. En el paso 3 se puede indicar otro número a mano (`?fechas=`). Es un **estimado para avisar**, no un bloqueo: el paso 4 programa con los horarios reales de las canchas y puede poner dos fechas el mismo día.
- Prefiere que cada equipo juegue **al menos 3 partidos**, porque en fútbol infantil importa jugar. Por eso, con grupos, la sugerencia por defecto es **que nadie quede eliminado**: todos siguen en alguna copa según su puesto.
- Con un número impar de equipos en una liga, uno descansa en cada fecha.
- Más adelante, la IA puede explicar la sugerencia en palabras; la regla sigue siendo determinista.

### 5.1 Plantillas

Son el punto de partida que usa la sugerencia del paso 3. El organizador acepta la sugerida o elige otra, y luego la ajusta.

| Plantilla                     | Fases que crea                               | Ejemplo                                                                                       |
| ----------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **Liga**                      | 1 fase todos contra todos                    | 10 equipos, ida y vuelta                                                                      |
| **Grupos y eliminación**      | Fase de grupos + fase de llaves              | 4 grupos de 4; pasan los 2 primeros; cuartos, semis y final                                   |
| **Grupos y copas por puesto** | Fase de grupos + una fase de llaves por copa | 4 grupos de 4; 1.º y 2.º a la Copa 1, 3.º a la Copa 2, 4.º a la Copa 3; nadie queda eliminado |
| **Eliminación directa**       | 1 fase de llaves                             | 16 equipos, partido único, con tercer puesto                                                  |

**Plantillas propias.** Además de las cuatro de Yako, el organizador tiene "Tus plantillas":

- **Guardar como plantilla:** desde el paso 3, el formato que armó se guarda con un nombre. Se guardan **las reglas, no los equipos**: tamaño de grupo, partidos por cruce, cuántos pasan, a qué copa va cada puesto, nombres de las copas, partido único o ida y vuelta, y tercer puesto. Al usarla con otro número de equipos, Yako arma grupos del mismo tamaño y recalcula partidos y fechas.
- **Aplicarla a otras categorías:** al guardarla se pueden marcar otras categorías del mismo torneo para aplicarla de una vez; cada una queda en su paso 3 para revisarla.
- **Empezar desde un torneo anterior:** en el paso 1 se elige "en blanco", un torneo anterior o una plantilla guardada. De un torneo anterior se copian sedes y canchas, categorías con su valor, reglamento, premiación, instrucciones de pago y el formato de cada categoría. **Nunca se copian fechas, equipos ni resultados**, y el torneo anterior no cambia.

### 5.2 Qué se edita por fase

| Ajuste             | Fases de grupos o liga                                                                                          | Fases de llaves                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Cantidad de grupos | 1 (liga) a N; reparto automático, por sorteo o manual                                                           | —                                                                                       |
| Partidos por cruce | Ida, o ida y vuelta                                                                                             | Partido único, o ida y vuelta                                                           |
| Puntos             | Ganar, empatar y perder (por defecto 3 / 1 / 0); punto extra por ganar en penales (opcional)                    | —                                                                                       |
| Desempates         | Orden editable. Por defecto: puntos, diferencia de goles, goles a favor, duelo directo, menos tarjetas, sorteo  | —                                                                                       |
| Walkover           | Marcador editable, 3–0 por defecto (ver abajo)                                                                  | Igual                                                                                   |
| Clasificados       | **Destino de cada puesto** del grupo: una copa (Copa 1, Copa 2…) o eliminado; los mejores siguientes (opcional) | —                                                                                       |
| Cruces             | —                                                                                                               | Siembra estándar (1.º contra el último), sin cruces del mismo grupo en la primera ronda |
| Empate             | Vale como empate                                                                                                | Penales (se cargan aparte), gol de visitante (opcional) o lo decide el organizador      |
| Tercer puesto      | —                                                                                                               | Sí o no; la final y el tercer puesto son siempre a partido único                        |
| Tiempos            | Duración y número de tiempos (fútbol infantil: 2 × 20, 2 × 25…)                                                 | Igual                                                                                   |

- La configuración de cada fase se guarda como JSON y se valida con un esquema (zod). Así se pueden agregar ajustes sin migrar.
- Las reglas de generación son **funciones puras con pruebas**:
  - liga: método del círculo, con número de equipos par o impar (en impar, un equipo descansa cada fecha);
  - llaves: cuadro de potencia de 2 con _byes_ para los mejores sembrados;
  - grupos: el mismo generador de liga, una vez por grupo.
- **Calendario:**
  - el generador propone las fechas según los días, horas y canchas disponibles que define el organizador;
  - el organizador **arrastra y edita** cualquier partido: fecha, hora y cancha;
  - Yako avisa si un equipo tiene dos partidos a la misma hora, o si una cancha tiene dos partidos a la misma hora.
- **Reglas de la tabla (las usa 4A-3):**
  - **walkover:** el marcador por defecto es 3–0 y se puede editar. Esos goles cuentan para la tabla (diferencia y goles a favor), pero **no** para goleadores ni para la valla menos vencida;
  - **desempates:** se aplican en el orden guardado; "sorteo" va al final.
- **Llaves:**
  - **siembra estándar:** para 8 lugares, 1 contra 8, 4 contra 5, 2 contra 7 y 3 contra 6. Así el 1.º y el 2.º sembrado solo se cruzan en la final, y los _byes_ caen en los mejores;
  - con 2 grupos o más, **ningún cruce de la primera ronda junta dos equipos del mismo grupo**: se cambia el rival con el cruce vecino del mismo nivel cuando se puede;
  - con ida y vuelta, **la final y el tercer puesto son siempre a partido único**.
- **Reparto en grupos:**
  - los sembrados van primero, en su orden; el resto, en el orden del **sorteo**. El sorteo usa una semilla guardada con el formato, así el reparto se puede volver a dibujar igual;
  - la serpentina se corrige con intercambios para que **dos equipos de la misma academia no caigan en el mismo grupo** cuando hay grupos suficientes. Los cabezas de grupo no se mueven;
  - el reparto manual (grupos armados a mano) se guarda con el formato. Si después se confirma o se retira un equipo, `GET .../fases` avisa la diferencia. Sin reparto manual, el reparto se recalcula solo con la semilla. Con reparto manual desactualizado, generar el calendario responde 409 hasta reajustarlo en el paso 3.
- **Cambiar el formato:**
  - antes del primer partido aprobado de la categoría, se puede cambiar todo;
  - después, solo se pueden editar las **fases que no han empezado**. Lo aprobado nunca se recalcula con reglas nuevas.

### 5.3 Armar el formato respondiendo preguntas

En el paso 3, el organizador no llena un formulario de fases: responde preguntas en orden, y a la derecha se dibuja el **mapa del torneo** con cada respuesta.

1. ¿Cómo empiezan a jugar? En grupos, **todos contra todos (liga)** o eliminación directa. La liga es una de las cuatro plantillas de partida; si se quiere cerrar con final o semifinal, se dice en la pregunta 4 cuántos de la tabla pasan.
2. ¿En cuántos grupos repartes los N equipos? **Se escribe el número.** Si no da exacto, los grupos quedan desparejos (por ejemplo 5, 5 y 6) y el mapa lo muestra.
3. ¿Cuántas veces se enfrentan dentro del grupo? (una vez / ida y vuelta)
4. ¿Cuántos de cada grupo pasan a la copa principal? **Se escribe el número**, de 0 al tamaño del grupo más pequeño. Con 0 no hay copa: la tabla del grupo define el campeón. Si `grupos × pasan` no es potencia de 2, se ofrece **completar el cuadro con los X mejores siguientes** ("mejores terceros"): entran a la Copa 1 después de los clasificados directos, y los demás de ese puesto siguen a su destino. Por ejemplo, 12 equipos en 3 grupos, pasan 2 y 2 mejores terceros dan cuartos de final; 24 en 6 grupos con 4 mejores dan octavos. La sugerencia de 5.0 ya lo propone. Los mejores no pueden ser más que los grupos.
5. ¿Y los que no pasan? Siguen jugando en otras copas, o quedan eliminados. Si siguen, cada puesto restante elige su copa (Copa 2, Copa 3, Copa 4) o "eliminado". Dos puestos pueden ir a la misma copa. **Las copas se llaman Copa 1, Copa 2… por defecto, y el organizador les pone el nombre que quiera** escribiéndolo sobre el mapa.
6. ¿Cómo se juegan las llaves? Partido único o ida y vuelta (la final y el tercer puesto, siempre a partido único), y con o sin tercer puesto.

**El esquema del torneo** se dibuja al lado, tal como va a quedar, y cambia con cada respuesta. Así el organizador ve si es lo que imaginaba y lo corrige antes de seguir:

- el total de partidos y de fechas, y si cabe en las fechas del paso 1;
- los grupos con los **equipos confirmados ya sorteados** (botón "Sortear de nuevo"; después se pueden mover a mano), y abajo a qué copa va cada puesto, con su color;
- **cada copa como un cuadro de llaves** (cuartos, semifinal, final), con los cruces escritos ("1.º A contra 2.º D", "Ganador P1") y la **fecha estimada** de cada ronda ("Fecha 4 · sáb 6 mar"). Si una copa no tiene potencia de 2, los mejores sembrados pasan directo (_bye_).

Las tres sugerencias de 5.0 solo cargan respuestas iniciales; el organizador puede cambiar cualquiera.

**Modelo:** cada copa es una fase de llaves (`torneo_fases`, tipo `llaves`) con `copa` (nombre y orden). La configuración JSON de la fase de grupos guarda `destinos`: para cada puesto, la copa o `eliminado`. Al cerrar los grupos, una función pura arma los cruces de cada copa a partir de esos destinos.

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

| Tabla                          | Para qué                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizadores`                | Cuenta de organizador sin academia: nombre, contacto, estado de cuenta y créditos                                                                                                                                                                                                                                                                                                               |
| `usuarios_organizadores`       | Quién administra cada cuenta de organizador                                                                                                                                                                                                                                                                                                                                                     |
| `torneos`                      | Nombre, organizador (`academia_organizadora_id` **o** `organizador_id`, con un CHECK que exige exactamente uno), descripción, fechas, `reglamento`, `premiacion`, `instrucciones_pago`, `inscripcion_abierta` (el enlace abierto), `copiado_de_torneo_id` (opcional: el torneo del que se copió), estado (`borrador` → `inscripcion` → `en_curso` → `finalizado` / `cancelado`), enlace público |
| `torneo_categorias`            | Categoría del torneo: nombre, rango de edad o año de nacimiento, cupo, valor de inscripción, paso actual (1 a 4), `inscripcion_cerrada`                                                                                                                                                                                                                                                         |
| `torneo_fases`                 | Fase de una categoría: orden, tipo (`grupos` / `llaves`), `copa` (orden y nombre que pone el organizador; por defecto "Copa 1", "Copa 2"…, solo en llaves), configuración JSON validada (secciones 5.2 y 5.3, con los `destinos` por puesto), estado                                                                                                                                            |
| `torneo_grupos`                | Grupos de una fase y sus equipos                                                                                                                                                                                                                                                                                                                                                                |
| `torneo_sedes_canchas`         | Sedes y canchas del torneo, con su disponibilidad                                                                                                                                                                                                                                                                                                                                               |
| `torneo_invitaciones`          | Una por equipo invitado: nombre del equipo, academia (si ya existe), categorías, contacto (nombre, celular, correo), enlace personal, estado (`enviada` / `vista` / `aceptada` / `rechazada`)                                                                                                                                                                                                   |
| `torneo_inscripciones`         | Equipo en una categoría (llega por invitación o por el enlace abierto): estado (`pendiente` / `confirmada` / `no_participa` / `retirada` / `descalificada`), quién confirmó, siembra, cobro de inscripción                                                                                                                                                                                      |
| `torneo_codigos` (+ `_canjes`) | Código `YAKO-XXXXXX` con propósito `equipo` (el enlace abierto), `staff` o `planillero` y categoría opcional; mismo molde que `invitaciones`                                                                                                                                                                                                                                                    |
| `torneo_partidos`              | El partido compartido: fase, grupo o llave, fecha, cancha, local y visitante (pueden ser nulos en las llaves), punteros de avance, estado (`pendiente_equipos` → `programado` → `por_aprobar` / `en_reclamo` → `confirmado` / `walkover`), resultado oficial, penales, aprobado por y cuándo                                                                                                    |
| `torneo_planillas`             | Una versión por fuente (local, visitante o planillero): marcador y eventos, con referencia al `partidos` de esa academia cuando aplica                                                                                                                                                                                                                                                          |
| `usuarios_torneos`             | Staff y planilleros del torneo, con sus canchas asignadas                                                                                                                                                                                                                                                                                                                                       |
| `torneo_plantillas`            | Plantilla propia: dueño (`academia_id` **o** `organizador_id`, con CHECK), nombre, configuración JSON validada con el mismo esquema zod de las fases (sección 5.2), veces usada, creada y actualizada                                                                                                                                                                                           |
| `torneo_referidos`             | Academia que llegó por el código de un torneo: organizador, fecha, estado (`invitada` / `activada`)                                                                                                                                                                                                                                                                                             |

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
| Crear torneo, categorías, sedes y canchas (paso 1)    |    ✅     |               —                |
| Invitar, compartir y confirmar equipos (paso 2)       |    ✅     |    ✅ (compartir el enlace)    |
| Formato sugerido y editable (paso 3)                  |    ✅     |               —                |
| Generar, editar y publicar el calendario              |    ✅     |               —                |
| Generar códigos (equipo, staff, planillero)           |    ✅     |         ✅ (compartir)         |
| Aceptar la invitación o pedir inscripción             |    ✅     |               ✅               |
| Cobro de inscripción                                  |    ✅     |               —                |
| Ver los partidos agendados de mi equipo               |    ✅     |               ✅               |
| Cargar el partido en vivo (equipo o planillero)       |     —     |               ✅               |
| Cola de aprobación con las versiones lado a lado      |    ✅     |   ✅ (aprobar con un toque)    |
| Mover un partido                                      |    ✅     |          ✅ (rápido)           |
| Tabla, goleadores, valla y figura                     |    ✅     |               ✅               |
| Esquema del torneo: grupos y el cuadro de cada copa   |    ✅     |      ✅ (enlace o imagen)      |
| Reclamar un resultado                                 |    ✅     |               ✅               |
| Panel del aliado (referidas, créditos, torneo gratis) |    ✅     |               —                |

- **Panel web:** una sección nueva, **Campeonatos**, en la cara de academia, y una cara nueva, **Organizador**, para la cuenta de organizador. La academia invitada usa la cara de academia, con las restricciones de la sección 4.2.
- **Bot:** comandos `/torneo` (centro: mis partidos, tabla, goleadores), `/torneounirse <código>` y, para organizador y staff, `/torneoaprobar` y `/torneomover`. La carga en vivo reutiliza el flujo de hoy, con los datos ya llenos.

## 10. Página pública del torneo

- Es un enlace sin ingreso: calendario, resultados aprobados, tabla por categoría, goleadores, valla menos vencida y figura del partido.
- **Esquema del torneo:** los grupos, con el color de la copa a la que pasó cada equipo, y el cuadro de llaves de cada copa con el nombre que le puso el organizador. Los cruces se llenan solos al aprobar cada resultado ("Ganador semi 1" pasa a ser el equipo). Es el mismo esquema que el organizador vio al armar el formato (paso 3), ahora con equipos y resultados. Va en una pestaña "Esquema" de la página pública y se puede compartir por WhatsApp.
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
  - el paso a gratis es automático: se revisa al confirmar o cambiar una inscripción, al activar Yako una academia y al canjear créditos. No depende de que alguien abra el panel. Cuentan solo las academias cliente con inscripción confirmada;
  - el pago manual de soporte no se registra si el torneo ya califica gratis: avisa el motivo y lo deja gratis;
  - si se cancela un torneo pagado con créditos, los créditos vuelven al organizador (movimiento `ajuste_manual`). Un pago por transferencia se devuelve por fuera;
- **Comprobante de inscripción:** la nota del pago es del organizador; el comprobante que descarga la academia participante no la muestra.
- **Referidos:** una academia que se crea con el código de un torneo queda en `torneo_referidos`. Cuenta para el organizador si activa Yako dentro de la ventana de N días.
- **Panel del aliado:** academias participantes, cuántas usan Yako, referidas, créditos, y cuánto le falta para que su torneo salga gratis.

## 12. API compartida

Endpoints `/api/v1` que comparten el panel y el bot. El rol mínimo va entre paréntesis.

- `GET/POST /torneos` (con `desde_torneo_id` o `desde_plantilla_id` opcional), `GET/PATCH /torneos/:id` (organizador)
- `GET/POST /torneo-plantillas`, `PATCH/DELETE /torneo-plantillas/:tid` (organizador): tus plantillas
- `POST /torneos/:id/categorias/:cid/aplicar-plantilla` (staff): aplica una plantilla a una categoría y la deja en el paso 3
- `POST /torneos/:id/categorias`, `PATCH /torneos/:id/categorias/:cid` (staff)
- `POST /torneos/:id/invitaciones`, `PATCH /torneos/:id/invitaciones/:inv` (staff): agregar equipos o pegar una lista; devuelve el enlace y el texto listo para compartir. Con `equipoId` (un equipo de la academia organizadora) el equipo entra vinculado y confirmado, sin invitación que responder
- `GET /invitaciones/:token`, `POST /invitaciones/:token/responder` (la academia invitada): ver la invitación y aceptarla o rechazarla
- `GET /torneos/:id/categorias/:cid/sugerencia` (staff): la sugerencia de formato con sus alternativas
- `PUT /torneos/:id/categorias/:cid/fases` (staff): plantilla elegida y ajustes
- `PATCH /torneos/:id/sedes-canchas/:canchaId` (staff): la disponibilidad de la cancha, `[{ dia, desde, hasta }]`
- `POST /torneos/:id/calendario/generar`, `POST /torneos/:id/calendario/publicar`, `PATCH /torneos/:id/partidos/:pid` (staff); `GET /torneos/:id/calendario` (planillero)
- `GET/POST /torneo-invitaciones/:token/equipos` (admin de la academia invitada, con sesión): elegir con qué equipos de Yako juega cada categoría
- `GET /academias/:academiaId/torneos/invitaciones` (admin de la academia invitada): el aviso del panel. Lista las invitaciones de otros organizadores que la academia aún debe responder (`motivo: responder`, estado `enviada` o `vista`) o que aceptó sin elegir el equipo de Yako en alguna categoría activa (`motivo: elegir_equipos`). No incluye rechazadas, torneos cancelados o finalizados, ni torneos que organiza la propia academia (esos se vinculan en el paso 2). Trae el enlace personal, el organizador, las fechas y cada categoría con su equipo o `null`, ordenadas por fecha de inicio. Solo lee: no marca la invitación como vista
- `POST /torneos/:id/codigos` (organizador)
- `POST /torneos/canjear` (admin de la academia que inscribe): el enlace abierto
- `GET /torneos/:id/inscripciones`, `PATCH /torneos/:id/inscripciones/:iid` (staff): confirmar, no participa o retirar
- `POST /torneos/:id/inscripciones/:iid/pagos` (organizador)
- `PUT /torneos/:id/inscripciones/:iid/equipo` (staff y admin de la academia organizadora): vincula uno de sus equipos a una inscripción suya que quedó sin equipo; si el calendario ya está publicado, el equipo recibe sus partidos
- `POST /torneos/:id/inscripciones/lote` (staff; `pagar`, solo el organizador): la selección masiva del paso 2. Una acción (`confirmar`, `quitar_confirmacion`, `no_participa` o `pagar`) para varias inscripciones en una transacción. No falla por un equipo: devuelve `aplicadas` y `saltadas` con su motivo (`falta_pago`, `cupo_completo`, `al_dia`, `no_participa`, `sin_cambio`). `pagar` registra el saldo de cada equipo como un abono, con el mismo medio, fecha y nota
- `GET /torneos/:id/por-aprobar`, `POST /torneo-partidos/:pid/aprobar`, `POST /torneo-partidos/:pid/walkover` (staff)
- `POST /torneo-partidos/:pid/reclamos` (academia participante)
- `GET /torneos/:id/tabla`, `/goleadores`, `/valla`, `/calendario` (participante; versión pública sin ingreso)
- `GET /organizadores/:id/aliado` (organizador)

Todos se documentan en OpenAPI, como los demás endpoints del panel.

## 13. Entregas propuestas (un PR por entrega)

| Entrega | Qué trae                                                                                                                                                                                                                                                                                                                            |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **4A**  | Modelo completo (una sola migración aditiva), cuenta de organizador, **pasos 1 y 2** (datos; invitaciones que se comparten, con confirmación y pago en la misma lista), **sugerencia de formato para liga**, calendario editable, partidos agendados en cada equipo, planillas, cola de aprobación, tabla y goleadores; panel y bot |
| **4B**  | Operación de llaves y copas: cierre de grupos, cruces reales con los clasificados y los mejores siguientes, fases editables después de publicar, penales y avance automático del ganador (las sugerencias y plantillas de las 4 formas ya llegaron en 4A-1)                                                                         |
| **4C**  | **Academia invitada**: prueba de 30 días, plan invitado, pantallas de muestra, "Activar Yako" y referidos                                                                                                                                                                                                                           |
| **4D**  | Cobro de inscripción, precio por torneo, regla de torneo gratis, créditos y panel del aliado                                                                                                                                                                                                                                        |
| **4E**  | Página pública del torneo y avisos a las familias                                                                                                                                                                                                                                                                                   |

**La 4A va en partes, un PR cada una:**

| Parte               | Qué trae                                                                                                                                                                                                                                                                                                                                 | Estado                          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **4A-1**            | Migración `0038_torneos` (todo el modelo de la sección 7); funciones puras de formato (`src/torneos/formato`: liga por el círculo, esquema con copas y _byes_, sorteo, plantillas, y la sugerencia de 5.0 con las 4 plantillas, no solo liga); API de los pasos 1 y 2, sugerencia, guardar el formato y plantillas propias               | Listo (`calvocc/Bot-Yako#95`)   |
| **4A-2**            | Calendario: generar, editar y publicar; partidos agendados en `partidos` de cada equipo; vincular equipos; bot `/torneo`                                                                                                                                                                                                                 | Listo (`calvocc/Bot-Yako#96`)   |
| **4A-4 (parte 1)**  | Pantallas en `yako-panel` conectadas a la API de 4A-1: listado de Campeonatos, resumen del torneo, pasos 1, 2 y 3 (mapa en vivo + plantillas) e invitación pública sin login                                                                                                                                                             | Listo (`calvocc/yako-panel#10`) |
| **4A-3**            | Migración `0040_torneos_resultados`; planillas automáticas al cerrar partido (`EventosDominio`), carga de planillero, cola de aprobación (`FOR UPDATE`), walkover, reclamos (48h), tabla con desempates, goleadores, valla, figura y bot `/torneoaprobar`                                                                                | Listo (`calvocc/Bot-Yako#98`)   |
| **4A-4 (parte 2a)** | Pantallas en `yako-panel`: Paso 4 (Calendario editable) y vincular equipos en la invitación                                                                                                                                                                                                                                              | Listo (`calvocc/yako-panel#11`) |
| **4A-4 (parte 2b)** | Pantallas en `yako-panel`: Resultados por aprobar (lado a lado) y Tabla/goleadores/valla/figura                                                                                                                                                                                                                                          | Listo (`calvocc/yako-panel#13`) |
| **4B (backend)**    | Cierre de grupos con mejores siguientes, fases editables después de publicar (solo fases no empezadas), penales/gol de visitante en llaves, avance automático a siguiente ronda y 3.º puesto, `GET /torneos/:id/llaves` y protección de reclamos                                                                                         | Listo (`calvocc/Bot-Yako#99`)   |
| **4B (panel)**      | Pantallas en `yako-panel`: cuadro de llaves en vivo, cierre de grupos, penales en llaves (incluyendo empate global), `empateLlaves` y bloqueos progresivos en Paso 3                                                                                                                                                                     | Listo (`calvocc/yako-panel#14`) |
| **4C (backend)**    | Migración `0041_academia_invitada`; estado `invitada`, ciclo puro (`prueba_completa` 30d → `plan_invitado` → `cierre` 30d → `historial`), ingreso por código o invitación personal, bloqueos con código `plan_invitado`, tope semanal de IA (5/sem), filtro familias y `POST /academias/:id/activar-yako` (`torneo_referidos`)           | Listo (`calvocc/Bot-Yako#100`)  |
| **4C (panel)**      | Banner de etapa invitada + modal `Activar Yako`, Facturación e IA adaptados, modo muestra `EJEMPLO` en Cobros/Cartera/Retención e ingreso como academia invitada por invitación y código                                                                                                                                                 | Listo (`calvocc/yako-panel#17`) |
| **4D (backend)**    | Migración `0043_organizadores_aliados`; parámetros configurables desde `.env`, cuentas de organizador aliado, cobro por torneo, regla de torneo gratis (clientes o referidas en ventana), acreditación automática de créditos al activar Yako, canje de créditos, comprobante PDF de abonos de inscripción y `/organizadores/:id/aliado` | Listo (`calvocc/Bot-Yako#102`)  |
| **4D (panel)**      | Cara de organizador aliado (`/o/[organizadorId]`): panel aliado, progreso de torneo gratis, canje de créditos, gestión completa de campeonatos sin academia, seguridad/passkeys y botón `PDF` de comprobante en pagos de inscripción                                                                                                     | Listo (`calvocc/yako-panel#21`) |
| **4E (backend)**    | Migración `0044_torneos_publico`; página pública sin login (`GET /torneos-publicos/:slug`) con privacidad Ley 1581 y modo solo-equipos (`mostrarJugadoresPublico`), `GET /familia/torneos`, avisos a familias al publicar calendario y aprobar resultados, y recordatorio diario de partidos por aprobar (>48 h)                         | Listo (`calvocc/Bot-Yako#105`)  |
| **4E (panel)**      | Página pública sin login (`/torneos/[slug]`) con tabla, destinos de copa, goleadores/figuras (Ley 1581), valla, esquema/llaves, calendario oficial, reglamento, compartir por WhatsApp y pie "Hecho con Yako"; controles de página pública y privacidad en el resumen del torneo; sección Campeonatos en `/familia`                      | Listo (`calvocc/yako-panel#23`) |

**Notas de 4A-4 (estado de pantallas en `yako-panel`):**

- **Pantallas listas (`calvocc/yako-panel#10`, conectadas a API 4A-1, modo oscuro y claro, escritorio y móvil):**
  - **Campeonatos (`/a/[academiaId]/campeonatos`):** listado con pestañas `ORGANIZO` y `STAFF / OTROS`, campo rápido `CÓDIGO DE UN TORNEO` + `UNIRME` (staff, planillero o enlace abierto con selector de equipo), botón `+ CREAR CAMPEONATO` y tarjeta lateral `INCLUIDO EN TU PLAN`.
  - **Resumen del torneo (`/a/[academiaId]/campeonatos/[torneoId]`):** cabecera con estado y sedes, pestaña **Categorías** con barra segmentada de 4 pasos, pestaña **Enlace y códigos** (`ENLACE ABIERTO`, `STAFF`, `PLANILLERO` con copiar y WhatsApp) y **Opciones** (página pública y cancelar torneo).
  - **Paso 1 · Datos del torneo (`/nuevo` y `/[torneoId]/datos`):** barra de 4 pasos, selector _"¿Empiezas de cero o desde un torneo anterior?"_ (`desdeTorneoId`), datos generales, gestión de sedes/canchas, tabla y edición de categorías (valor solo editable por organizador), reglamento, premiación e instrucciones de pago.
  - **Paso 2 · Invitar y confirmar (`/[torneoId]/invitar`):** agregar equipo individual o `PEGAR UNA LISTA`, filtros por categoría, switch `SOLO CONFIRMAR EQUIPOS AL DÍA`, confirmación, **Drawer lateral de abonos** (registrar/anular pagos), cierre/reapertura de inscripción, vista previa `ASÍ LLEGA LA INVITACIÓN` (burbuja verde, editar contacto, WhatsApp, correo y copiar enlace) y tarjeta `ENLACE ABIERTO`.
  - **Paso 3 · Formato, mapa en vivo y plantillas (`/[torneoId]/categorias/[categoriaId]/formato`):** tarjetas de sugerencia (`SUGERIDA`/`ALTERNATIVA`, `CABE`/`NO CABE`), sección `TUS PLANTILLAS` (probar, aplicar, eliminar y guardar formato actual aplicándolo a otras categorías), las 6 preguntas interactivas y el mapa en vivo (grupos sorteados con `SORTEAR DE NUEVO`, destinos por puesto, nombres de copas editables inline y cuadros de llaves con conectores).
  - **Invitación pública sin login (`/torneos/invitacion/[token]`):** ruta liberada en `proxy.ts`, ficha del campeonato con reglamento desplegable, botones `ACEPTAR LA INVITACIÓN` / `NO PARTICIPAMOS`, pantalla 404 amigable y alternador de tema.
- **Pantallas completadas en entregas posteriores (`yako-panel` — Fase 4 completa al 100%):**
  - **4A-4 parte 2a (`calvocc/yako-panel#11`):** Paso 4 · Calendario editable por canchas con aviso de choques y flujo autenticado de vincular equipos desde la invitación.
  - **4A-4 parte 2b (`calvocc/yako-panel#13`):** Resultados por aprobar (versiones lado a lado) y Tabla, goleadores, valla y figura.
  - **4B (`calvocc/yako-panel#14`):** Cuadro de llaves en vivo, cierre de grupos, definición por penales / gol de visitante y bloqueos progresivos en el Paso 3.
  - **4C (`calvocc/yako-panel#17`):** Pantallas de academia invitada (prueba de 30 días, plan invitado, vistas de muestra "Ejemplo" y modal `Activar Yako`).
  - **4D (`calvocc/yako-panel#21`):** Cara de organizador aliado (`/o/[organizadorId]`) con progreso de torneo gratis, referidos, canje de créditos, gestión de campeonatos sin academia, passkeys y PDF de comprobante de inscripción.
  - **4E (`calvocc/yako-panel#23`):** Página pública sin login (`/torneos/[slug]`) con tabla, goleadores, valla, esquema/llaves, calendario oficial y reglamento; botón `PÁGINA PÚBLICA ↗` y control Ley 1581 en el resumen del torneo; y sección **Campeonatos** en el portal de familias (`/familia`).

**Notas de 4A-1:**

- El enlace personal de la invitación es `GET /torneo-invitaciones/:token` y `POST /torneo-invitaciones/:token/responder`, sin ingreso. Se llama así, y no `/invitaciones/:token`, para no confundirlo con las invitaciones a equipos del bot.
- Aceptar la invitación no confirma: confirmar lo hace siempre el organizador o su staff. Rechazarla deja sus inscripciones en "no participa".
- Las inscripciones se crean al invitar, una por categoría, y son la lista del paso 2. Los abonos van en `torneo_inscripciones_pagos`.
- `PUT /torneos/:id/categorias/:cid/fases` guarda las respuestas del paso 3 como fases en borrador: una de grupos y una de llaves por copa.
- **Torneo desde una plantilla:** `POST /torneos` acepta `desdePlantillaId` (una plantilla propia del mismo dueño; 404 si no, 400 si llega junto con `desdeTorneoId`). Se guarda en `torneos.plantilla_id` (`0047`, nula, `on delete set null`) y `PATCH /torneos/:id` la cambia o la quita con `plantillaId`. No escribe fases ni cuenta un uso: el paso 3 de cada categoría sin formato arranca con ella y el uso se cuenta al guardarla. Copiar un torneo hereda su plantilla si es del mismo dueño.
- Pendiente para después: los valores de enum `invitada` (4C) e `inscripcion_torneo` (4D): no hacen falta todavía y se agregan cuando se usen.
- **Ensayo de la migración:** sobre una base en `0037` con datos (30 partidos, 360 eventos, 45 jugadores y sus estadísticas), se aplicó `0038` y se compararon las 61 tablas existentes, filas y contenido: sin diferencias. Antes de desplegar, igual se hace el `pg_dump` de producción.
- **Huella de producción antes de desplegar** (17 de diciembre de 2026, `scripts/huella-produccion.sql`): 57 tablas, 1.361 filas, 38 migraciones aplicadas. Tablas de referencia: `partidos` 30 (`b7498899…`), `eventos` 718 (`eba246dd…`), `jugadores` 33 (`baa858de…`), `personas` 33 (`02b6d511…`), `partido_titulares` 279 (`0c0f0be9…`), `partido_tiempos` 53 (`59e99cdd…`). Después del despliegue deben dar lo mismo.

**Notas de 4A-2:**

- **Ajustes al formato del paso 3** (antes del calendario): mejores siguientes, siembra estándar sin cruces del mismo grupo, sorteo y reparto manual guardados con aviso si cambian los confirmados, desempates y walkover por defecto, y equipos de la misma academia en grupos distintos (5.2 y 5.3). `GET .../fases` devuelve además el reparto (`automatico`, `manual` o `manual_desactualizado`) y el aviso.
- **Migración `0039_torneos_calendario`** (aditiva): `torneo_partidos` suma `llave`, `vuelta` y `etiqueta_local` / `etiqueta_visitante` ("Ganador P3", "1.º A", "Perdedor semi 1"), que ocupan el lugar del equipo mientras no se sabe quién juega.
- **El calendario incluye las llaves:** semis, final, copas y tercer puesto quedan creados, conectados (`siguiente_partido_id` y lado; con ida y vuelta, el puntero va en la vuelta) y agendados. El avance automático del ganador llega con 4B.
- **Agenda:** los días de juego son los días entre el inicio y el fin del torneo en que alguna cancha tiene disponibilidad; la fecha k del torneo va al k-ésimo día de juego. Cada cancha se parte en turnos de `duracionMinutos` (60 por defecto) y los partidos de todas las categorías se reparten sin pisar lo ya ocupado y sin que un equipo juegue dos a la vez. Con `fechasPorDia` = 2, las fechas 1 y 2 van al primer día de juego, la 3 y 4 al segundo, y así: un equipo puede jugar dos partidos el mismo día, nunca a la vez. Lo que no cabe queda **sin programar**. Regenerar reemplaza lo generado; después de publicar, regenerar responde 409 y solo se mueven partidos.
- **Vincular equipos:** al abrir su invitación con sesión, el admin de la academia elige con cuáles de sus equipos juega cada categoría, con nombre propio ("Halcones 2015-A", "Halcones 2015-B"). El primero completa la inscripción que ya existía y cada uno más es una inscripción nueva, pendiente de confirmar. Todos los equipos de una invitación son de la misma academia.
- **Filas en `partidos`:** al publicar, cada lado con equipo de Yako recibe su fila (rival, `equipo_rival_id` si el rival también usa Yako, competencia con el nombre del torneo en esa academia, tiempos de la categoría). Mover un partido publicado actualiza la fecha y avisa al equipo y a sus familias. Si queda sin fecha o cambia el equipo, se borra solo la fila de torneo que sigue `pendiente`; nunca una ya cargada ni una que no sea de torneo.
- `/cargar` no muestra los partidos de torneo antes de su día. `/torneo` (viewer) muestra los partidos de torneo de cada equipo: próximos con hora, cancha y etapa, y los últimos jugados.

**Notas de 4A-3:**

- **Migración `0040_torneos_resultados`** (aditiva sobre `torneo_partidos`): agrega `fuente_oficial`, `eventos_oficiales` (snapshot congelado al aprobar; vacío en walkover) y columnas de reclamo (`reclamo_motivo`, `reclamo_por`, `reclamo_inscripcion_id`, `reclamo_en`).
- **Cierre automático → planilla:** `TorneosModule` escucha `EventosDominio.alCerrarPartido` (sin acoplar `PartidosModule`); cuando cierra un partido de torneo de un equipo, guarda su `torneo_planillas` (`local` o `visitante`) con marcador y eventos (nombres cortos Ley 1581) y pasa `torneo_partidos` a `por_aprobar`.
- **Aprobación y concurrencia:** `POST /torneo-partidos/:pid/aprobar` y `.../walkover` toman `SELECT ... FOR UPDATE` sobre `torneo_partidos` (dos aprobaciones simultáneas nunca se pisan: la segunda recibe `409`).
- **Reclamos:** `POST /torneo-partidos/:pid/reclamos` permite a un admin de una academia participante reclamar dentro de las 48h siguientes a `aprobado_en`, devolviendo el partido a `en_reclamo` en la cola.
- **Tabla, goleadores, valla y figura:** `GET /torneos/:id/tabla`, `/goleadores` y `/valla` aplican los desempates en el orden guardado (incluyendo duelo directo y menos tarjetas), cuentan walkovers en la tabla pero los excluyen de goleadores, valla y figura.
- **Bot:** comando `/torneoaprobar` muestra los partidos pendientes/en reclamo con las planillas y botones de aprobación con un toque.

**Notas de 4B:**

- **Sin migración de base de datos:** reutiliza `siguiente_partido_id`, `siguiente_lado`, `llave`, `vuelta`, `etiqueta_local`, `etiqueta_visitante`, `penales_local`, `penales_visitante` y el JSON `torneo_fases.config` (donde se añade `empateLlaves: 'penales' | 'gol_visitante'`, por defecto `'penales'`).
- **Cierre de grupos (`POST /torneos/:id/categorias/:cid/cerrar-grupos`):** exige que todos los partidos de grupos estén aprobados (`confirmado`/`walkover`), calcula tablas y mejores siguientes (por promedio por partido si los grupos son desparejos), evita choques del mismo grupo con "Mejor X.º", puebla las llaves (ida y vuelta si aplica) y sincroniza `partidos` de los equipos de Yako.
- **Avance automático y penales:** al aprobar o declarar walkover en llaves, exige penales (`400`) si el cruce (o global en ida y vuelta) queda empatado sin ganador; avanza al ganador a `siguiente_partido_id` (y pareja de vuelta) y al perdedor de semifinal al partido de 3.º puesto, sincronizando `partidos`.
- **Fases editables tras publicar:** `PUT /torneos/:id/categorias/:cid/fases` permite cambiar todo el formato antes del primer partido iniciado/aprobado, y después permite editar únicamente las fases de llaves no empezadas (conservando los grupos intactos) y regenerar su agenda con `POST /calendario/generar`.
- **Protección de reclamos:** `reclamar()` bloquea (`409`) si la siguiente ronda o las llaves ya comenzaron.
- **Cuadro en vivo (`GET /torneos/:id/llaves`):** entrega estado de grupos (`en_curso`, `listo_para_cerrar`, `cerrados`), copas, rondas, cruces ida/vuelta, penales y ganadores.

**Notas de 4C, 4D y 4E:**

- **4C (`0041_academia_invitada`):** ciclo de vida `prueba_completa` (30 días) → `plan_invitado` → `cierre` (30 días) → `historial`, ingreso como academia invitada desde código o invitación personal, tope semanal de IA (5 consultas/semana), vistas de ejemplo en cobros/cartera/retención y activación con `POST /academias/:id/activar-yako` (registrando referido en `torneo_referidos`).
- **4D (`0043_organizadores_aliados`):** cobro por torneo y regla de torneo gratis parametrizables desde `.env` (precio por torneo, mínimo de academias cliente o referidas activadas en ventana, créditos otorgados y costo de canje), acreditación automática de créditos al activar Yako, canje de créditos en `/organizadores/:id/aliado`, comprobante PDF de abonos de inscripción y cara completa `/o/[organizadorId]` en `yako-panel`.
- **4E (`0044_torneos_publico`):** columna `mostrar_jugadores_publico` (por defecto `true`), endpoint público sin login `GET /api/v1/torneos-publicos/:slug` (nunca expone partidos en borrador, `por_aprobar` ni `en_reclamo`, y aplica Ley 1581 mostrando solo primer nombre + inicial o modo solo equipos), endpoint `GET /api/v1/familia/torneos`, avisos a familias al publicar calendario y aprobar resultados con enlace público (`PANEL_ORIGEN`), recordatorio diario `torneos_por_aprobar` (>48 h), página pública `/torneos/[slug]` con `React.cache` y sección **Campeonatos** en `/familia`.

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
- Envío automático de invitaciones: con la cuenta de WhatsApp de Meta y un proveedor de correo (por ejemplo, Resend). Mientras tanto, se comparten desde el teléfono del organizador.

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
