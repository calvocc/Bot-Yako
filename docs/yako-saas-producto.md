# Yako SaaS — Definición del producto

> Documento de producto y negocio. Los valores exactos (precio por niño, días de gracia, reglas de organizadores) están **por definir y validar** con academias reales.
> Relacionado con: `yako-saas-plan.md` (plan de trabajo técnico), `yako-ia-vision.md` (qué analiza la IA), `yako-satisfaccion-retencion.md` (satisfacción de padres y alerta de retiro), `yako-requerimientos.md` (bot actual).

> **Regla de datos:** los datos que ya existen en producción (academia, equipos, jugadores, partidos, eventos, entrenamientos y asistencia del equipo con el que se probó el prototipo) **no se pierden ni se modifican**. Son datos reales que se usan para mostrarle Yako a las academias. Ver la sección 0 de `yako-saas-plan.md`.

---

## 1. En una frase

**Yako es la plataforma para manejar una academia de fútbol infantil de punta a punta:** cobros, equipos, entrenadores, entrenamientos, partidos, campeonatos, análisis con IA y la relación con las familias, todo desde el celular.

**Promesa:** *"Tu academia organizada, tus familias contentas y cada niño progresando, con datos."*

---

## 2. El problema

**Academias**
- Cobran mensualidades a mano: listas en Excel, transferencias por Nequi y capturas de pantalla por WhatsApp. La cartera morosa se pierde.
- Gestionan equipos, entrenadores y horarios en grupos de chat.
- **Pierden niños sin verlo venir.** Una familia molesta no se queja, simplemente se va a otra escuela. Es de los problemas más costosos del negocio.
- No tienen datos de los partidos ni pueden mostrar a las familias el valor de lo que pagan.
- Organizar un campeonato es un caos de planillas y mensajes.

**Entrenadores**
- Planifican y registran asistencia en papel o de memoria.
- Deciden cambios y rotaciones "a ojo".

**Familias**
- Quieren saber cómo va su hijo más allá de "jugó bien".
- No tienen un canal formal para decir lo que les molesta antes de que sea tarde.

---

## 3. Módulos del producto

Todas las academias tienen acceso a **todos** los módulos, y todas las familias de una academia cliente también.

| # | Módulo | Estado | Qué hace |
|---|---|---|---|
| 1 | **Academia, equipos y entrenadores** | Base hecha, por ampliar | Academias, sedes, categorías y equipos; plantillas de jugadores; niños activos/inactivos; asignación de entrenadores; roles y permisos |
| 2 | **Entrenamientos** | ✅ Hecho | Planificación de sesiones, asistencia de los niños |
| 3 | **Partidos en vivo y estadísticas** | ✅ Hecho | Registro colaborativo en vivo, minuto automático, detección de duplicados, minutos jugados |
| 4 | **Análisis con IA y consejos** | ✅ Hecho | Interpretación de datos, consejos de mejora por niño, equipo y academia |
| 5 | **Reportes** | ✅ Hecho | PDF de equipo y jugador, resúmenes de partido y torneo |
| 6 | **Cobros a las familias** | ⏳ Pendiente | Mensualidades, matrículas, uniformes y viajes; links de pago; descuento por pronto pago; recordatorios; cartera |
| 7 | **Satisfacción de las familias y alerta de retiro** | 💡 En diseño | Medir qué tan contentos están los papás, detectar a tiempo las familias en riesgo de irse |
| 8 | **Campeonatos** | 💡 Por construir | Crear y gestionar torneos desde el panel web y el bot: inscripciones con código, calendario, resultados en vivo, tablas, goleadores |

### 3.1 Academia, equipos y entrenadores
- Estructura: Academia → sedes → categorías → equipos → jugadores.
- **Niños activos e inactivos:** el administrador de la academia decide qué niños están activos. Los niños activos de cada período definen lo que paga la academia (ver sección 6).
- **Fichas de entrenador:** equipos a cargo, horarios, asistencia del entrenador, y más adelante su indicador de satisfacción de familias y de retención de su equipo.
- Panel del director: todos los equipos, sus resultados, asistencia, minutos, cobros y alertas en una sola vista.
- Comunicados de la academia a todas las familias, a una categoría o a un equipo.

### 3.2 Entrenamientos (hecho)
- Sesiones planificadas con objetivos y ejercicios.
- Asistencia por niño (solo niños activos), que alimenta el análisis y la alerta de retiro.
- Siguiente paso: que la IA sugiera ejercicios según lo que falló en los partidos (ver `yako-ia-vision.md`).

### 3.3 Partidos, análisis y reportes (hecho)
Ver `yako-ia-vision.md`.

### 3.4 Cobros (pendiente)
- **Conceptos:** mensualidad, matrícula, uniforme, torneos, viajes, rifas y otros cobros puntuales.
- **Cobro automático:** cada mes se genera la cuenta de cada familia con niño activo, con descuentos por hermanos, becas y planes especiales.
- **Descuento por pronto pago, definido por cada academia:** la academia elige el **porcentaje de descuento** (por ejemplo 10%) y **hasta qué día del mes** aplica (por ejemplo, del día 1 al 5). Cada academia define sus propios valores, o no usa el descuento. Las condiciones se congelan al generar cada cuenta, y en la cuenta y la cartera queda registrado si la familia **pagó con pronto pago o después de la fecha**, y cuánto se le descontó.
- **El valor de Yako puede ir incluido en la mensualidad** que la academia cobra a cada familia (ver sección 6).
- **Pago fácil:** link de pago por PSE, Nequi, Daviplata o tarjeta mediante una pasarela local (Wompi, Mercado Pago, PayU). También se puede registrar a mano un pago en efectivo o una transferencia.
- **Recordatorios amables y automáticos** antes y después del vencimiento (por ejemplo: "paga hasta el día 5 y ahorras $X").
- **Cartera:** quién debe, cuánto y desde cuándo, con un reporte para el director.
- **Comprobantes** y paz y salvo descargables.
- **Conexión con retención:** un atraso en el pago es una de las señales de riesgo de retiro.

### 3.5 Satisfacción de las familias y alerta de retiro (en diseño)
Detalle completo en `yako-satisfaccion-retencion.md`. En resumen:
- **Señales que ya tiene Yako:** asistencia, minutos jugados, pagos, apertura de reportes, convocatorias.
- **Preguntas cortas en el chat:** 1 pregunta en momentos clave.
- **La voz del niño:** "¿te divertiste hoy?" con emojis.
- **Semáforo de riesgo por familia** con aviso al director y una acción sugerida.
- **Encuesta de salida** cuando un niño se retira.

### 3.6 Campeonatos
> **Redefinido el 17 de diciembre de 2026; falta aprobarlo.** El detalle está en `plan-torneos-saas.md`. Lo pesado (crear el torneo, categorías, formato, calendario, inscripciones, cobro y aprobar resultados) se hace en el panel web. Lo rápido y en la cancha (inscribirse con código, ver partidos agendados, cargar en vivo, consultar tablas, aprobar un resultado o mover un partido) se hace en el bot. Antes del código falta aprobar el documento y el diseño.

**Para el organizador:**
- Crear un torneo con **varias categorías**. Cada categoría elige una plantilla (liga, grupos con eliminación o eliminación directa) y la ajusta por fases: grupos, clasificados, ida y vuelta, puntos, desempates, empates y tercer puesto.
- Sumar **staff** (arma formatos, mueve partidos y aprueba) y **planilleros** por cancha.
- **Aprobar cada resultado**: ninguno cuenta para la tabla ni para los goleadores sin aprobación del organizador o su staff, aunque los dos equipos coincidan.
- Generación del calendario de partidos.
- Cobro de la inscripción a los equipos.
- Página pública del torneo: resultados, tabla de posiciones, goleadores, valla menos vencida y figura del partido.

**Para las academias: inscripción con código de torneo**
- El organizador comparte un **código de torneo**.
- La academia (o el equipo) ingresa el código en Yako y queda inscrita.
- El torneo **aparece como una opción** entre los torneos que está jugando ese equipo.
- **Los partidos le aparecen ya agendados** con las fechas, horas y canchas que definió el organizador. El entrenador no tiene que crearlos.
- Los resultados que se registran en vivo alimentan las estadísticas del niño y del equipo. La tabla del torneo usa el resultado que aprueba el organizador.
- **Academias que no usan Yako** entran como **invitadas** y no se les cobra Yako:
  - prueba completa de 30 días;
  - después, gratis mientras dure el torneo, solo con el equipo inscrito; el resto de Yako lo ven con datos de ejemplo y el botón "Activar Yako";
  - si activan, quedan como referidas del organizador.
- Si el organizador cambia una fecha, el cambio llega automáticamente a los equipos inscritos.

**Valor estratégico:**
- Cada torneo pone a Yako frente a decenas de academias.
- El mismo código de torneo sirve para saber qué academias llegaron gracias a cada organizador (ver sección 7).

---

## 4. Diferenciales

| | Software de gestión de clubes | Apps de estadísticas | **Yako** |
|---|---|---|---|
| Cobros y cartera en pesos | Algunos (muchos en dólares/euros) | No | **Sí, con PSE/Nequi** |
| Registro de partidos en vivo por varias personas | No | Pocas | **Sí** |
| Minutos jugados y análisis con IA | No | Limitado | **Sí** |
| Alerta temprana de retiro de niños | No | No | **Sí** |
| Campeonatos con partidos ya agendados para cada equipo | Algunos | No | **Sí** |
| Todo incluido, se paga solo por los niños activos del mes | Rara vez | — | **Sí** |
| Desde el chat del celular | No | No | **Sí** |

**El foso a largo plazo:** el historial de cada niño a lo largo de varias temporadas y el historial de pagos y satisfacción de cada familia. Mientras más tiempo usa Yako una academia, más difícil es cambiarse.

---

## 5. Clientes

| Quién | Rol en el negocio |
|---|---|
| **Academias y escuelas de fútbol** | **Único cliente que paga una suscripción.** Una suscripción por academia, cobrada según los niños activos del período |
| **Familias** | Usuarios. Tienen acceso completo a través de su academia; no le pagan nada a Yako directamente |
| **Entrenadores** | Usuarios, gestionados por la academia |
| **Organizadores de torneos** | **Aliados comerciales.** Pagan por torneo, o no pagan si ayudan a llevar academias a Yako (sección 7) |
| **Equipos independientes** (un solo equipo, sin academia) | Entran como una academia de un solo equipo, con el mismo modelo de precio |

---

## 6. Modelo de precios para academias

### 6.1 Reglas
1. **No hay plan gratis.** Cada academia nueva entra con un **período de gracia** para probar Yako completo.
2. **La suscripción es por academia**, no por niño.
3. **El valor se calcula con la cantidad exacta de niños activos del período:** si tuvo 51 niños activos, paga 51. Ni más ni menos.
4. **Precio por niño activo:** entre **$3.000 y $5.000 COP al mes** (por definir).
5. **Se paga mes vencido**, como los recibos de servicios públicos: a comienzo de mes se factura el mes que terminó.
6. **Plazo de pago: hasta el día 5** de cada mes, igual que las mensualidades que las academias cobran a las familias.
7. **La academia suma el valor por niño a la mensualidad** de cada familia. En la práctica lo pagan las familias, pero Yako le cobra el total a la academia.
8. **Todas las funcionalidades están incluidas** para todas las academias y para todas sus familias. No hay planes ni módulos aparte.

### 6.2 Ciclo de facturación

- **Período:** el mes calendario (del 1 al último día del mes).
- **Día 1 del mes siguiente:** Yako cierra el período, cuenta los niños activos y genera la factura de la academia.
- **Hasta el día 5:** la academia paga.
- La academia recibe la factura con el **detalle de los niños** que se cobraron.

**Ejemplo con $4.000 por niño:**
- Durante enero la academia tuvo 51 niños activos.
- El 1 de febrero recibe la factura de enero: 51 × $4.000 = **$204.000**.
- Paga hasta el 5 de febrero.

| Niños activos en el período | Valor de la factura |
|---|---|
| 12 | $48.000 |
| 51 | $204.000 |
| 80 | $320.000 |
| 150 | $600.000 |

**Encaja con el flujo de caja de la academia:** las familias le pagan la mensualidad hasta el día 5, y la academia paga a Yako en el mismo plazo, con plata que ya recaudó.

### 6.3 Niños activos e inactivos

**La academia decide quién está activo.** El administrador activa o inactiva a cada niño desde su panel.

**Un niño inactivo:**
- No le aparece al entrenador para tomar asistencia.
- No aparece en los listados para registrar eventos en vivo ni en convocatorias.
- No aparece en ninguna parte del bot.
- No genera cuentas de cobro mensual (a definir con el módulo de cobros).
- **No se cobra.**
- El administrador lo sigue viendo en su panel, marcado como **inactivo**, con todo su historial guardado.

**Un niño activo:**
- Aparece en todo el sistema.
- **Cuenta para la factura del período.**

**Las inactivaciones se aplican al cierre del ciclo de facturación:**
- Cuando el administrador inactiva a un niño, Yako le **notifica** que el niño quedará inactivo **al cierre del período actual** (fin de mes).
- Hasta ese día el niño **sigue activo** y apareciendo en todo el sistema, porque ese período ya cuenta en la factura.
- Desde el primer día del período siguiente queda inactivo y **ya no se cobra**.
- Si el administrador cambia de opinión antes del cierre, puede cancelar la inactivación.

**Activaciones:**
- Un niño que se activa durante el período **cuenta en la factura de ese período** (mes completo, sin proporciones).
- Si se reactiva a un niño que estaba inactivo, recupera todo su historial.

**Panel del administrador:**
- Niños activos.
- Niños con **inactivación programada** para el cierre del período.
- Niños inactivos.
- **Factura estimada del período en curso:** cuántos niños activos lleva y cuánto va a pagar.

**Ventajas de este modelo:**
- Es justo y fácil de explicar: se paga exactamente por los niños activos del mes.
- Funciona como algo que todo el mundo conoce: los recibos de servicios públicos y suscripciones como Netflix.
- Una sola factura al mes por academia, fácil de revisar.
- Coincide con el calendario de pagos de las academias (hasta el 5).
- **Se autorregula:** la academia no gana nada inactivando a un niño que sigue entrenando, porque ese niño deja de existir en el día a día (asistencia, partidos, reportes, cobros).

### 6.4 Reglas contra la evasión

**El riesgo:** una academia activa a un niño, lo inactiva antes del corte, lo vuelve a activar después de facturado, y repite el ciclo para no pagar por algunos niños.

**La regla que lo cierra: se cobra todo niño que haya estado activo al menos un día del período.**
- No importa en qué estado esté el niño el día del corte.
- No importa cuántas veces se active o se inactive dentro del mes.
- Si estuvo activo **cualquier día** del mes, ese mes se cobra **una sola vez** (nunca dos veces el mismo niño en el mismo mes).

**Por qué con esto la evasión no funciona:**
- Inactivar a un niño **no tiene efecto inmediato**: sigue activo hasta el fin de mes, así que ese mes ya cuenta.
- Al reactivarlo al mes siguiente, ese nuevo mes también cuenta.
- Resultado: **cada mes en que el niño se usó, se cobra.** No hay ningún momento en que el niño pueda usarse sin contar.

**Ejemplo:**

| Fecha | Acción de la academia | Qué pasa en Yako |
|---|---|---|
| 3 de marzo | Activa a Juan | Juan cuenta para la factura de marzo |
| 25 de marzo | Inactiva a Juan | Juan sigue activo hasta el 31 de marzo; marzo ya se cobra |
| 1 de abril | — | Factura de marzo: Juan incluido. Juan queda inactivo |
| 2 de abril | Reactiva a Juan | Juan cuenta para la factura de abril |
| 30 de abril | Inactiva a Juan | Juan sigue activo hasta el 30 de abril; abril ya se cobra |

Juan se usó en marzo y en abril, y se cobró marzo y abril. No hay forma de saltarse un mes.

**Protecciones adicionales:**
- **Historial de cambios (auditoría):** cada activación e inactivación queda registrada con fecha, hora y quién la hizo. La academia ve en su factura los días en que cada niño estuvo activo.
- **Eliminar no es una salida:** un niño no se borra de verdad, solo se archiva. Si se eliminó o archivó un niño que estuvo activo en el período, igual cuenta.
- **Crear un niño nuevo cuenta igual:** si la academia crea "otro" niño en lugar de reactivar al anterior, ese niño nuevo también está activo y se cobra. Además, Yako puede detectar posibles duplicados (mismo nombre y fecha de nacimiento) y sugerir fusionarlos para no perder el historial.
- **Uso de un niño inactivo:** no es posible, porque un niño inactivo no aparece en asistencia, partidos ni cobros. La única forma de usarlo es activarlo, y activarlo cuenta.
- **Alerta interna para Yako:** si una academia tiene muchos cambios de estado de los mismos niños mes a mes, se marca para revisión.

### 6.5 Período de gracia
- Se sugieren **30 a 60 días**, o "hasta terminar el primer torneo". Tiene que ser lo bastante largo para que la academia vea el primer reporte con IA y el primer ciclo de cobros.
- Durante la gracia los niños activos no se cobran.
- **El primer período facturado** empieza al terminar la gracia (conviene que coincida con el inicio de un mes, para simplificar).

### 6.6 Si la academia no paga
Como el cobro es mes vencido, Yako ya prestó el servicio cuando factura. Por eso hace falta una regla clara:
- **Días 1–5:** plazo normal de pago, con recordatorios.
- **Después del día 5:** recordatorios más insistentes y aviso de suspensión.
- **A partir del día X (por definir, por ejemplo el 10 o el 15):** la cuenta pasa a **solo lectura**. No se pueden registrar partidos, asistencias ni cobros nuevos, pero no se borra nada.
- Al pagar, la cuenta se reactiva de inmediato.

### 6.7 Cómo cobra Yako a la academia
- Factura mensual con link de pago (PSE, Nequi, tarjeta), o débito automático.
- Si la academia usa el módulo de cobros, se puede descontar automáticamente de lo que recauda (opción a evaluar).
- Pago anual opcional con descuento, por ejemplo 2 meses gratis (a evaluar, porque el valor cambia cada mes según los niños activos).

### 6.8 Cómo se lo explica la academia a las familias
- *"La mensualidad incluye Yako: estadísticas de cada partido, reportes del progreso de tu hijo con IA y pagos en línea."*
- $3.000–5.000 sobre una mensualidad de $60.000–175.000 es un aumento pequeño (2–8%) por un beneficio que la familia ve cada mes.

### 6.9 Argumento de venta
Si Yako evita que se vayan **1 o 2 niños al año**, ya se pagó solo. Y en la práctica no le cuesta a la academia, porque el valor lo cubren las familias dentro de la mensualidad.

---

## 7. Organizadores de torneos: aliados comerciales

### 7.1 La idea
Los organizadores de torneos tienen relación con muchas academias a la vez. En lugar de verlos como clientes, se convierten en **aliados que llevan Yako a las academias**.

### 7.2 Quién paga y quién no
- **Organizador con academia propia que ya es cliente de Yako:** sus torneos están **incluidos**, no paga nada adicional.
- **Organizador sin academia:** paga **por cada torneo** que organiza en Yako, **salvo** que ayude a que academias usen Yako (7.3).

### 7.3 Regla para que el torneo salga gratis (propuesta)
Un torneo no se cobra si se cumple **alguna** de estas condiciones:
- **Academias ya clientes:** al menos X academias participantes del torneo ya usan Yako (por ejemplo, 3 o el 30% de los equipos inscritos).
- **Academias nuevas:** el organizador trae al menos 1–2 academias nuevas que **activan su suscripción** (pasan el período de gracia y pagan su primera factura).

Variante más flexible:
- **Créditos:** cada academia nueva que llega por el organizador le da créditos, y cada torneo cuesta cierta cantidad de créditos. Si trae suficientes academias, nunca paga, y puede acumular créditos para torneos futuros.

### 7.4 Cómo se sabe qué academias trajo cada organizador
- Con el **código de torneo** (sección 3.6).
- Una academia que se crea en Yako ingresando el código de un torneo entra como **academia invitada** y queda **asociada a ese organizador**. Cuenta como referida cuando activa Yako.
- Una academia que ya era cliente e ingresa el código cuenta como "academia cliente participante" para ese torneo.

### 7.5 Por qué le conviene al organizador
- Su torneo se ve profesional: calendario, resultados en vivo, tablas, goleadores y página pública.
- Los equipos reciben los partidos ya agendados, así que hay menos confusión con fechas y canchas.
- Menos trabajo administrativo: inscripciones y cobros en un solo lugar.
- Puede no pagar nada si su red de academias usa Yako.
- En su panel ve cuántas academias participantes usan Yako y cuánto le falta para que su torneo sea gratis.

### 7.6 Qué hay que definir
- Precio por torneo (puede depender del número de equipos inscritos).
- Cuántas academias clientes o nuevas hacen falta para que el torneo sea gratis.
- Cuánto tiempo después del torneo cuenta una academia nueva como referida del organizador (por ejemplo, 60 días).

---

## 8. Canales de entrada al mercado

1. **Piloto propio:** el 2015 Azul y su academia como caso de éxito.
2. **Organizadores de torneos como aliados** (sección 7): cada torneo pone a Yako frente a muchas academias, y el organizador tiene incentivo para venderlo.
3. **Los papás como embajadores:** ya lo recomiendan. Pueden presentar Yako en su academia; la recompensa puede ir para la academia (por ejemplo, un mes sin costo).
4. **Venta directa:** demo de 15 minutos con un reporte real (anonimizado) y el panel de cobros, seguida del período de gracia.
5. **Contenido:** el proyecto de redes de Jacob muestra el producto en acción.
6. **Alianzas:** ligas, cajas de compensación, clubes profesionales con escuelas.

**Mensajes de venta:**
- *"Cobra sin perseguir a nadie."*
- *"Entérate de que una familia está molesta antes de que se vaya."*
- *"Muéstrales a los papás, con datos, cómo progresa su hijo."*
- *"Todo incluido, pagas mes vencido solo por los niños activos, y lo cubre la mensualidad."*

---

## 9. Experiencia por usuario

**Director / administrador:** panel con cartera, asistencia, satisfacción y alertas de retiro, resultados y minutos. Activa e inactiva niños y ve las inactivaciones programadas para el cierre del mes. Ve la factura estimada del período en curso, las facturas anteriores y el historial de cambios de estado de cada niño. Configura el descuento por pronto pago. Aprueba reportes y comunicados.

**Entrenador:** ve solo a los niños activos. Planifica entrenamientos, toma asistencia, arma convocatorias, recibe los partidos de torneos ya agendados, registra partidos y recibe el análisis con IA y los ejercicios sugeridos.

**Papá que registra partidos:** entra con un código y registra eventos con botones.

**Familia:** paga desde un link (con descuento si paga dentro del plazo de pronto pago), recibe recordatorios, ve solo la información de su hijo, responde preguntas cortas de satisfacción y recibe los reportes. Todo incluido en su mensualidad.

**Organizador de torneos:** desde el panel web y el bot crea el torneo, comparte el código, ve a los equipos inscritos, cobra la inscripción y publica resultados y tablas en vivo. Ve cuántas academias participantes usan Yako y cuánto le falta para que su torneo sea gratis.

---

## 10. Métricas del negocio

- **Conversión de la gracia:** % de academias que pagan su primera factura.
- **Activación durante la gracia:** academias que cargan plantillas, generan cobros y registran partidos.
- **Niños activos facturados** e **ingreso por academia** cada mes.
- **Inactivaciones programadas por mes:** señal temprana de academias que están perdiendo niños.
- **Cambios de estado repetidos:** academias con muchas activaciones/inactivaciones de los mismos niños (revisión).
- **Pago a tiempo:** % de academias que pagan antes del día 5; cuentas en solo lectura.
- **Cobros a familias:** % de cartera recuperada, días promedio de pago, % pagado por link, % pagado con pronto pago.
- **Retención de niños en las academias clientes:** el indicador que demuestra el valor de Yako.
- **Retención de academias:** a 3, 6 y 12 meses.
- **Organizadores:** academias nuevas traídas con cada código de torneo, torneos realizados, torneos gratis vs pagados.
- **Satisfacción:** NPS de familias y de directores.

---

## 11. Riesgos y cómo mitigarlos

| Riesgo | Mitigación |
|---|---|
| Sin plan gratis, cuesta más que una academia pruebe | Período de gracia con acompañamiento: ayudar a cargar la plantilla y registrar los primeros partidos |
| La academia no quiere subir la mensualidad | Mostrar que el aumento es pequeño (2–8%) y que la familia recibe algo visible cada mes; material listo para comunicárselo a los papás |
| Cobro mes vencido: la academia usa el servicio y no paga | Plazo hasta el día 5, recordatorios, cuenta en solo lectura después del día X; los datos no se borran, así que tiene incentivo para pagar |
| La academia activa e inactiva niños para evadir el cobro | Se cobra todo niño activo al menos un día del período; las inactivaciones aplican al cierre del mes; historial de cambios; borrar no evita el cobro (sección 6.4) |
| La academia inactiva niños que sí asisten, para pagar menos | Un niño inactivo desaparece de asistencia, partidos, reportes y cobros, así que no le sirve; factura con detalle por niño |
| Dudas sobre cuántos niños se cobraron | Factura con la lista de niños activos del período, los días que estuvo activo cada uno y factura estimada visible durante el mes |
| Organizadores que no traen academias | Precio por torneo como respaldo; créditos acumulables como incentivo |
| El alcance es grande (cobros + gestión + torneos + IA) | Construir por fases (sección 12); en la venta, resaltar cobros + reportes |
| Nadie registra los partidos en vivo | Registro rápido con botones, varios registradores, modo post-partido |
| Telegram es poco usado en Colombia | Evaluar WhatsApp Business o una web/PWA para familias |
| Datos de menores y datos de pago | Ley 1581 de 2012 (habeas data): autorización de los papás, política de privacidad; pagos por pasarela certificada, Yako nunca guarda tarjetas. Validar con un abogado |
| Medir satisfacción puede generar conflictos con entrenadores | Respuestas agregadas, mínimo de respuestas para mostrar datos, enfoque en mejorar y no en castigar |
| Perder o alterar los datos reales del prototipo | Solo migraciones aditivas, respaldo y ensayo en copia antes de cada migración, academia del prototipo exenta (sección 0 de `yako-saas-plan.md`) |

---

## 12. Hoja de ruta

| Fase | Objetivo | Qué se construye |
|---|---|---|
| **0 — Hoy** | Validar con el equipo propio | Partidos en vivo, entrenamientos, análisis con IA, reportes |
| **1 — Cobros y facturación** | Lo que más rápido justifica pagar | Niños activos/inactivos con inactivación al cierre del período, historial de cambios de estado, factura mensual mes vencido, solo lectura por no pago; cuentas por familia, descuento por pronto pago, link de pago, recordatorios, cartera |
| **2 — Academia completa** | Gestión del día a día | Panel del director, entrenadores, sedes, comunicados. **El diseño del panel se aprueba en un artifact antes de escribir código** |
| **3 — Retención** | El diferencial | Señales automáticas, preguntas cortas, semáforo de riesgo, encuesta de salida |
| **4 — Campeonatos y aliados** | Crecimiento | Torneos gestionados desde el panel web y el bot, con código de inscripción, partidos agendados automáticamente, resultados en vivo, página pública, programa de organizadores aliados. **Se redefine y se aprueba (documento y diseño) antes de escribir código** |

---

## 13. Próximos pasos de validación

1. **10 entrevistas con directores:** ¿cuántos niños se les van al año?, ¿cómo cobran hoy?, ¿aceptarían sumar $3.000–5.000 a la mensualidad?, ¿usan descuento por pronto pago?
2. **2–3 entrevistas con organizadores de torneos:** ¿les interesa el modelo de aliado?, ¿cuántas academias mueven por torneo?
3. **Piloto** con 2–3 academias durante el período de gracia: cobros + partidos + preguntas de satisfacción.
4. **Definir** el precio por niño ($3.000 o $5.000), los días de gracia y el día en que una cuenta sin pago pasa a solo lectura.
5. **Revisión legal** de datos de menores y de pagos.

---

## Fuentes de referencia
- Mensualidades de escuelas de fútbol en Colombia: La República, Semana.
- Apps y software existentes: TeamStats, My Coach Football, BW Formations, GolStats, Scoutium, OneClub, MonClubSportif (App Store / Capterra).
