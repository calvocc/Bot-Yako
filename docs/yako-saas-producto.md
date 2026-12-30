# Yako SaaS — Definición del producto

> Documento de producto y negocio. **Actualizado el 22 de diciembre de 2026** con el estado real construido en `main` y la incorporación del módulo **Comunidad** (`yako-comunidad.md`). Los valores exactos (precio por niño, días de gracia, reglas de organizadores) están **por definir y validar** con academias reales.
> Relacionado con: [`yako-saas-plan.md`](yako-saas-plan.md) (plan de trabajo técnico), [`yako-comunidad.md`](yako-comunidad.md) (módulo Comunidad: muro privado del equipo, fotos, reacciones y familiares invitados), [`plan-torneos-saas.md`](plan-torneos-saas.md) (campeonatos), [`yako-satisfaccion-retencion.md`](yako-satisfaccion-retencion.md) (satisfacción de padres y alerta de retiro), [`yako-requerimientos.md`](yako-requerimientos.md) (bot actual) y `yako-ia-vision.md` (qué analiza la IA; fuera del repositorio).

> **Regla de datos:** los datos que ya existen en producción (academia, equipos, jugadores, partidos, eventos, entrenamientos y asistencia del equipo con el que se probó el prototipo) **no se pierden ni se modifican**. Son datos reales que se usan para mostrarle Yako a las academias. Ver la sección 0 de `yako-saas-plan.md`.

---

## 1. En una frase

**Yako es la plataforma para manejar una academia de fútbol infantil de punta a punta:** cobros a familias, pagos a entrenadores, equipos, personal, entrenamientos, partidos, campeonatos, análisis con IA, motivación de los niños, comunidad privada por equipo y relación con las familias, todo desde el celular y la web.

**Promesa:** _"Tu academia organizada, tus familias contentas y cada niño progresando, con datos."_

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

| #   | Módulo                                              | Estado                              | Qué hace                                                                                                                                                                                                                                                      |
| --- | --------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Academia, equipos, personal y pagos al staff**    | ✅ Hecho                            | Academias, sedes, categorías y equipos; niños activos/inactivos y duplicados; gestión de entrenadores y personal con matriz de permisos y equipos asignados; liquidación y pagos a entrenadores con comprobantes PDF                                          |
| 2   | **Entrenamientos**                                  | ✅ Hecho                            | Planificación de sesiones con objetivos y ejercicios, recurrencia y asistencia de los niños (sugerencia de ejercicios con IA pendiente)                                                                                                                       |
| 3   | **Partidos en vivo y estadísticas**                 | ✅ Hecho                            | Registro colaborativo en vivo, minuto automático, detección de duplicados, minutos jugados, creación de partidos en lenguaje natural con IA, nota por posición y Carta MVP                                                                                    |
| 4   | **Análisis con IA y consejos**                      | ✅ Hecho                            | Interpretación de datos, consejos de mejora por niño, equipo y a nivel academia (con alias para menores)                                                                                                                                                      |
| 5   | **Reportes**                                        | ✅ Hecho                            | PDF de equipo, jugador y partido, resúmenes por campeonato y vista temporal para invitados de academia                                                                                                                                                        |
| 6   | **Cobros a las familias y facturación Yako**        | ✅ Base hecha (Wompi pendiente)     | Mensualidades, cobros puntuales, becas, pronto pago, abonos, recordatorios, cartera, comprobantes y paz y salvo en PDF; facturación mes vencido de Yako a la academia. Pago manual operativo; links de pago con Wompi pendientes de cuenta verificada         |
| 7   | **Satisfacción de las familias y alerta de retiro** | ✅ Hecho                            | Motor híbrido de riesgo familiar (0–100), semáforo diario, avisos al director, preguntas cortas, voz del niño y encuesta de salida (envío por Telegram y panel; WhatsApp pendiente de cuenta Meta)                                                            |
| 8   | **Campeonatos**                                     | ✅ Hecho                            | Torneos paso a paso desde el panel y el bot: categorías, plantillas guardadas, calendario editable, inscripciones con código, planillas y aprobación, llaves en vivo, academias invitadas, organizadores aliados con créditos y página pública Ley 1581       |
| 9   | **Niveles, insignias y Vista del jugador**          | ✅ Hecho                            | 5 niveles por temporada con nombres de fútbol, puntos configurables por academia, insignias coleccionables, lista del equipo con privacidad y acceso propio del niño (`/jugador`) autorizado por su acudiente                                                 |
| 10  | **Privacidad y Ley 1581**                           | ✅ Hecho (revisión legal pendiente) | `/privacidad`, `/terminos`, consentimientos granulares del acudiente, almacenamiento privado de fotos de menores en Cloudflare R2, exportación JSON y solicitudes Habeas Data con anonimización segura                                                        |
| 11  | **Comunidad (red privada por equipo)**              | 💡 Planeado (5 entregas)            | Muro privado por equipo y por jugador alimentado por partidos, niveles e insignias; fotos por partido con autorización y denuncias; reacciones positivas sin conteo; familiares invitados (básico gratis y futuro plan premium); perfil que viaja con el niño |

### 3.1 Academia, equipos, personal y pagos al staff (hecho)

- Estructura: Academia → sedes → categorías → equipos → jugadores.
- **Niños activos e inactivos:** el administrador decide qué niños están activos (con inactivación programada al cierre del mes, historial de cambios y detección/fusión de duplicados). Los niños activos de cada período definen lo que paga la academia (ver sección 6).
- **Gestión de entrenadores y personal del staff:** ficha de personal por academia con matriz personalizable de permisos por módulo, perfiles rápidos (director, coordinador, entrenador, tesorero, etc.), asignación a todos o a equipos puntuales e invitación por enlace web o `/unirme`.
- **Pagos a entrenadores y personal:** esquemas de pago (fijo, por actividad o mixto; mensual o quincenal), pre-liquidación automática a partir de entrenamientos y partidos cerrados, bonos y descuentos en borrador, aprobación, registro de desembolsos con comprobante PDF (`EGR-XXXX`), balance mensual ingresos vs. nómina y vista privada «Mis pagos» para cada entrenador.
- Panel del director en Next.js (`yako-panel`): todos los equipos, resultados, asistencia, minutos, cobros, pagos a entrenadores, retención, campeonatos, alertas y comunicados (a toda la academia, sede, categoría o equipo), con ingreso sin contraseña vía Telegram y Passkeys (huella / Face ID).

### 3.2 Entrenamientos (hecho)

- Sesiones planificadas con recurrencia, objetivos y ejercicios en bot y panel.
- Asistencia por niño (solo niños activos), que alimenta las estadísticas, los niveles y la alerta de retiro.
- Siguiente paso: que la IA sugiera ejercicios según lo que falló en los partidos (ver `yako-ia-vision.md`).

### 3.3 Partidos, análisis y reportes (hecho)

- Registro colaborativo en vivo con reloj, minuto automático, deduplicación, modo post-partido, notas por posición y Carta MVP en PNG.
- Creación de partidos en lenguaje natural con IA desde el bot (completa los datos provistos, pregunta solo lo que falta y confirma antes de guardar).
- Análisis con IA por niño, por equipo y a nivel academia (cartera, retención, entrenadores y comparación de equipos, con alias para menores).
- Reportes PDF por equipo, jugador, partido y campeonato, además de enlaces temporales de solo lectura para invitados de la academia.

### 3.4 Cobros a las familias (hecho en pago manual; Wompi pendiente)

- **Conceptos:** mensualidad, matrícula, uniforme, torneos, viajes, rifas y otros cobros puntuales.
- **Cobro automático:** cada mes se genera la cuenta de cada familia con niño activo, con descuentos por hermanos, becas y planes especiales.
- **Descuento por pronto pago, definido por cada academia:** la academia elige el **porcentaje de descuento** (por ejemplo 10%) y **hasta qué día del mes** aplica (por ejemplo, del día 1 al 5). Cada academia define sus propios valores, o no usa el descuento. Las condiciones se congelan al generar cada cuenta, y en la cuenta y la cartera queda registrado si la familia **pagó con pronto pago o después de la fecha**, y cuánto se le descontó.
- **El valor de Yako puede ir incluido en la mensualidad** que la academia cobra a cada familia (ver sección 6).
- **Pago fácil:** hoy opera el registro manual (efectivo, transferencia, Nequi) con comprobante y paz y salvo en PDF; queda pendiente activar los links de pago en línea por PSE, Nequi, Daviplata o tarjeta con **Wompi** cuando haya cuenta verificada.
- **Recordatorios amables y automáticos** antes y después del vencimiento (por ejemplo: "paga hasta el día 5 y ahorras $X").
- **Cartera:** quién debe, cuánto y desde cuándo, indicador de "suele pagar tarde" y reporte para el director.
- **Comprobantes** y paz y salvo descargables en PDF desde el bot y el panel.
- **Conexión con retención:** un atraso en el pago es una de las señales de riesgo de retiro.

### 3.5 Satisfacción de las familias y alerta de retiro (hecho)

Detalle completo en [`yako-satisfaccion-retencion.md`](yako-satisfaccion-retencion.md). En resumen:

- **Señales que ya tiene Yako:** asistencia, minutos jugados, pagos, actividad en el portal de familias y convocatorias.
- **Preguntas cortas de 1 toque:** en Telegram y en el portal de familias (`/familia`), respetando enfriamientos y límites.
- **La voz del niño:** "¿te divertiste hoy?" con emojis tras entrenar.
- **Semáforo de riesgo por familia** (0–100 en 4 pilares + overrides) con aviso diario al director, vista de Retención en el panel y seguimiento ("Hablé con la familia").
- **Encuesta de salida** cuando un niño se retira.
- _Pendiente de canal externo:_ replicar el envío por WhatsApp cuando exista cuenta verificada en Meta.

### 3.6 Campeonatos (hecho)

> **Construido y en producción (`plan-torneos-saas.md`, Fases 4A–4E + plantillas guardadas y avisos de invitaciones).** Lo pesado (crear el torneo, categorías, formato, calendario, inscripciones, cobro y aprobar resultados) se hace en el panel web. Lo rápido y en la cancha (inscribirse con código, ver partidos agendados, cargar en vivo, consultar tablas, aprobar un resultado o mover un partido) se hace en el bot.

**Para el organizador:**

- Crear un torneo con **varias categorías**, incluso partiendo de una **plantilla guardada** propia. Cada categoría elige una plantilla (liga, grupos con eliminación o eliminación directa) y la ajusta por fases: grupos, clasificados, ida y vuelta, puntos, desempates, empates y tercer puesto.
- Sumar **staff** (arma formatos, mueve partidos y aprueba) y **planilleros** por cancha.
- **Aprobar cada resultado** (con cola de aprobación y ventana de reclamos de 48h): ninguno cuenta para la tabla ni para los goleadores sin aprobación del organizador o su staff, aunque los dos equipos coincidan.
- Generación y edición del calendario de partidos (días de juego, hasta 2 fechas por día) y llaves en vivo con cierre automático de grupos, penales, gol de visitante y tercer puesto.
- Cobro de la inscripción a los equipos con comprobante PDF de abonos.
- Página pública del torneo sin login (`/torneos/[slug]`): resultados, tabla de posiciones, goleadores, valla menos vencida y figura del partido, respetando privacidad Ley 1581.

**Para las academias: inscripción con código de torneo**

- El organizador comparte un **código de torneo** (y el panel avisa en Inicio, Campeonatos y menú cuando hay invitaciones pendientes por responder).
- La academia (o el equipo) ingresa el código en Yako y queda inscrita.
- El torneo **aparece como una opción** entre los torneos que está jugando ese equipo.
- **Los partidos le aparecen ya agendados** con las fechas, horas y canchas que definió el organizador. El entrenador no tiene que crearlos.
- Los resultados que se registran en vivo alimentan las estadísticas del niño y del equipo. La tabla del torneo usa el resultado que aprueba el organizador.
- **Academias que no usan Yako** entran como **invitadas** y no se les cobra Yako:
  - prueba completa de 30 días;
  - después, gratis mientras dure el torneo, solo con el equipo inscrito; el resto de Yako lo ven con datos de ejemplo y el botón "Activar Yako";
  - si activan, quedan como referidas del organizador.
- Si el organizador cambia una fecha, el cambio llega automáticamente a los equipos inscritos y a las familias.

**Valor estratégico:**

- Cada torneo pone a Yako frente a decenas de academias.
- El mismo código de torneo sirve para saber qué academias llegaron gracias a cada organizador (ver sección 7).

### 3.7 Niveles, insignias y Vista del jugador (hecho)

Detalle técnico en [`yako-saas-plan.md`](yako-saas-plan.md), secciones 3l y 3m.

- **5 niveles por temporada con nombres de fútbol:** Promesa, Talento, Crack, Estrella y Leyenda. El director configura cuántos puntos suma cada actividad en la pantalla _Puntos y niveles_, priorizando constancia (asistencia, partidos jugados, juego limpio) con un tope para el rendimiento deportivo, de modo que un niño constante siempre puede llegar a Leyenda.
- **Insignias coleccionables:** Primer gol, Hat-trick, Muro, Figura del partido, Racha de 10, Mes perfecto, Juego limpio, Debut en torneo y Campeón de copa.
- **Lista del equipo con privacidad:** opcional por academia; cada familia decide si aparece el nombre de su hijo (`nombre_en_equipo`) y los padres nunca ven los puntos de otros niños.
- **Vista propia del jugador (`/jugador`):** el niño entra desde su propio celular o tablet sin usar la cuenta de sus papás, mediante un enlace/QR de un solo uso autorizado por su acudiente (sesión de 90 días revocable al instante). Ve su ficha estilo Carta MVP, sus partidos, sus entrenamientos y su nivel, sin acceso a pagos, comunicados ni datos de adultos.

### 3.8 Privacidad y Ley 1581 (hecho; pendiente revisión legal formal)

- Páginas públicas `/privacidad` y `/terminos` (`v1`), consentimiento expreso de 1 toque en el onboarding del bot y comando `/privacidad`.
- Autorizaciones granulares por menor (`autorizaciones_acudiente`), foto autorizada del menor almacenada en **Cloudflare R2 privado** (subida directa desde galería/cámara en el panel o desde `/editarjugador` en el bot, servida siempre detrás de validación de permisos).
- Exportación de datos en JSON para familias y canal de solicitudes Habeas Data (`YKP-XXXXXX`, plazo de 15 días hábiles) con anonimización segura que preserva la integridad histórica de los partidos.

### 3.9 Comunidad — red privada por equipo (planeado, 5 entregas)

> **Definido y ajustado contra Yako el 22 de diciembre de 2026.** Detalle completo en [`yako-comunidad.md`](yako-comunidad.md) y hoja de entregas en [`yako-saas-plan.md`](yako-saas-plan.md), sección 3n.

Una **red social privada por equipo**, en orden cronológico y sin nada público en internet, diseñada para celebrar el proceso de cada niño e involucrar a toda la familia sin fomentar comparaciones ni uso compulsivo.

**Principios:**

- **Yako publica automáticamente; las personas suben fotos y reaccionan.** No hay comentarios abiertos, chat, videos ni publicaciones escritas sueltas.
- **Todo contenido sale de un partido o de un logro:** al cerrar un partido se publica el resultado en el muro del equipo y un resumen único por jugador (goles, asistencias, atajadas, recuperaciones y, al final en tono neutro, faltas, tarjetas y autogoles; nunca minutos, notas ni análisis con IA de otros niños). Cuando un niño sube de nivel (desde Talento) o gana una insignia, Yako crea como máximo una publicación diaria por niño.
- **Correcciones sin duplicar:** si se reabre y corrige un partido, la misma publicación se actualiza conservando fotos y reacciones. El muro arranca con la historia de 2026 sin enviar avisos.
- **Autorización por menor (Ley 1581):** nuevo tipo `muro_equipo` (registrable por la academia en la matrícula o por la familia al entrar; siempre manda la familia). Sin autorización, el niño no aparece con nombre ante otras familias y revocarla tiene efecto inmediato.
- **Fotos por partido, autorización y denuncias (siempre juntas):** solo familias y entrenadores suben fotos, siempre ligadas a un partido en curso o cerrado, en Cloudflare R2 privado y borrando metadatos EXIF/GPS en el servidor. Requieren autorización separada `foto_comunidad` por cada niño marcado. Cualquier persona (incluido el niño y el invitado) puede denunciar una foto: se oculta al instante para todos hasta que la academia la restaura o retira, con regla de reincidencia (llamado de atención → 30 días sin subir → pérdida de permiso) y escalamiento en casos graves.
- **Reacciones solo positivas y sin conteo visible:** 👏 ⚽ 💪 ❤️ (la familia sí ve quién reaccionó).
- **Familiares invitados (versión básica gratis + futuro plan premium):** los papás comparten un enlace personal de un solo uso (máximo 6 invitados por jugador, con sesión propia revocable al instante, sin contar en la factura de la academia). El invitado ve el muro de su jugador y, del equipo, solo marcador y fotos (nunca resúmenes, niveles ni perfiles de compañeros). Más adelante se habilitará una **suscripción mensual premium pagada directamente a Yako** por el invitado (partido en vivo minuto a minuto, aviso inmediato de gol, álbum de temporada, resumen mensual y estadísticas si los papás lo autorizan), sin que pagar otorgue jamás acceso a otros niños.
- **El perfil es de la familia (entrega 5):** si un niño cambia entre academias que usan Yako, su historial deportivo (y las fotos donde aparece solo) viaja con él enlazando sus fichas con permiso familiar, mientras pagos, asistencia y notas internas se quedan en cada academia.
- **Notificaciones agrupadas:** un aviso por familia al cerrar partido, fotos nuevas agrupadas (máx. 1/día por partido) y resumen diario de reacciones en panel y Telegram (y WhatsApp cuando esté activo).

**Entregas previstas** (cada una: diseño aprobado en lienzo → API → panel):

1. Muro del equipo y del jugador, publicaciones automáticas (partidos, niveles, insignias), reacciones, autorización `muro_equipo` e historia de 2026.
2. Fotos por partido, autorización `foto_comunidad` y denuncias.
3. Familiares invitados (base con campo `plan` y medición; sin cobro aún).
4. Notificaciones agrupadas.
5. Perfil que viaja con el niño entre academias.

---

## 4. Diferenciales

|                                                               | Software de gestión de clubes     | Apps de estadísticas | **Yako**                                 |
| ------------------------------------------------------------- | --------------------------------- | -------------------- | ---------------------------------------- |
| Cobros a familias y pagos a entrenadores en pesos             | Algunos (muchos en dólares/euros) | No                   | **Sí, con PSE/Nequi y comprobantes PDF** |
| Registro de partidos en vivo por varias personas              | No                                | Pocas                | **Sí**                                   |
| Minutos jugados y análisis con IA                             | No                                | Limitado             | **Sí**                                   |
| Alerta temprana de retiro de niños                            | No                                | No                   | **Sí**                                   |
| Campeonatos con partidos ya agendados para cada equipo        | Algunos                           | No                   | **Sí**                                   |
| Niveles, vista propia del niño y comunidad privada por equipo | No                                | No                   | **Sí**                                   |
| Todo incluido, se paga solo por los niños activos del mes     | Rara vez                          | —                    | **Sí**                                   |
| Desde el chat del celular y panel web                         | No                                | No                   | **Sí**                                   |

**El foso a largo plazo:** el historial de cada niño a lo largo de varias temporadas (partidos, niveles, insignias, fotos autorizadas y comunidad familiar) junto con el historial de pagos y satisfacción de cada familia. Mientras más tiempo usan Yako las academias y las familias, más valioso es no perder esa memoria.

---

## 5. Clientes

| Quién                                                     | Rol en el negocio                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Academias y escuelas de fútbol**                        | **Cliente principal de suscripción.** Una suscripción por academia, cobrada mes vencido según los niños activos del período                                                                                                                                                                                                                                         |
| **Familias (acudientes)**                                 | Usuarios. Tienen acceso completo a través de su academia (incluido el portal `/familia`, autorizaciones y Comunidad); no le pagan nada a Yako directamente                                                                                                                                                                                                          |
| **Niños / jugadores**                                     | Usuarios con vista propia (`/jugador`) autorizada por su acudiente: ficha, partidos, entrenos, niveles y muro privado del equipo                                                                                                                                                                                                                                    |
| **Familiares invitados**                                  | **Usuarios con potencial ingreso nuevo (B2C).** Invitados por los papás (hasta 6 por niño, no cuentan en la factura de la academia). Versión básica gratis; a futuro pueden pagar a Yako una suscripción mensual **premium** opcional (seguimiento en vivo, alertas de gol, álbum de temporada) sin afectar la privacidad de otros niños (`yako-comunidad.md` §6.2) |
| **Entrenadores y staff**                                  | Usuarios gestionados por la academia (con permisos por módulo, equipos asignados y vista privada «Mis pagos»)                                                                                                                                                                                                                                                       |
| **Organizadores de torneos**                              | **Aliados comerciales.** Pagan por torneo, o no pagan si ayudan a llevar academias a Yako (sección 7)                                                                                                                                                                                                                                                               |
| **Equipos independientes** (un solo equipo, sin academia) | Entran como una academia de un solo equipo, con el mismo modelo de precio                                                                                                                                                                                                                                                                                           |

---

## 6. Modelo de precios para academias

### 6.1 Reglas

1. **No hay plan gratis.** Cada academia nueva entra con un **período de gracia** (30 días) para probar Yako completo.
2. **La suscripción es por academia**, sin piso mínimo mensual ni permanencia.
3. **El valor se calcula con la cantidad exacta de niños activos del período:** si tuvo 51 niños activos, paga 51. Ni más ni menos.
4. **Todas las funcionalidades están incluidas** para todas las academias y sus familias (incluyendo la bolsa mensual de 50 mensajes utility y 4 anuncios de WhatsApp por niño activo).
5. **Se paga mes vencido**, como los recibos de servicios públicos: el día 1 se factura el mes que terminó, con plazo hasta el **día 5**.
6. **Tarifa base configurable en entorno (`YAKO_PRECIO_POR_NINO`, por defecto \$2.500 COP):** permite ajustar el precio base sin desplegar código.

### 6.2 Dos modalidades de cobro (según decida la academia)

**A) La academia absorbe el costo (tramos progresivos por volumen):**

| Tramo de niños activos | Porcentaje del base | Con base \$2.500 COP |
| ---------------------- | ------------------- | -------------------- |
| 1 a 100 niños          | 100 %               | **\$2.500 / niño**   |
| 101 a 250 niños        | 80 %                | **\$2.000 / niño**   |
| 251 niños en adelante  | 60 %                | **\$1.500 / niño**   |

Ejemplos de factura mensual (con base \$2.500):

| Niños activos en el período | Cálculo por tramos                                 | Valor de la factura | Promedio / niño |
| --------------------------- | -------------------------------------------------- | ------------------: | --------------: |
| 30                          | 30 × \$2.500                                       |        **\$75.000** |         \$2.500 |
| 50                          | 50 × \$2.500                                       |       **\$125.000** |         \$2.500 |
| 100                         | 100 × \$2.500                                      |       **\$250.000** |         \$2.500 |
| 150                         | (100 × \$2.500) + (50 × \$2.000)                   |       **\$350.000** |         \$2.333 |
| 300                         | (100 × \$2.500) + (150 × \$2.000) + (50 × \$1.500) |       **\$625.000** |         \$2.083 |

**B) La academia traslada el cobro al padre (`sumarValorYako` con reparto 60/40):**

- La academia puede sumar una línea aparte de plataforma digital a la mensualidad de cada familia eligiendo el valor `V` que desee cobrar.
- El valor se reparte **60 % para Yako / 40 % de ganancia para la academia**.
- **Valor mínimo permitido al padre:** el múltiplo de \$100 que garantice al menos el valor base para Yako (con base \$2.500 → mínimo **\$4.200/niño**: \$2.520 para Yako y \$1.680 para la academia; si cobran \$5.000 → \$3.000 Yako y \$2.000 academia).
- Yako factura su parte (60 %) mes vencido por cada niño activo.

### 6.3 Ciclo de facturación

- **Período:** el mes calendario (del 1 al último día del mes).
- **Día 1 del mes siguiente:** Yako cierra el período, cuenta los niños activos y genera la factura de la academia.
- **Hasta el día 5:** la academia paga.
- La academia recibe la factura con el **detalle de los niños** que se cobraron.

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

| Fecha       | Acción de la academia | Qué pasa en Yako                                          |
| ----------- | --------------------- | --------------------------------------------------------- |
| 3 de marzo  | Activa a Juan         | Juan cuenta para la factura de marzo                      |
| 25 de marzo | Inactiva a Juan       | Juan sigue activo hasta el 31 de marzo; marzo ya se cobra |
| 1 de abril  | —                     | Factura de marzo: Juan incluido. Juan queda inactivo      |
| 2 de abril  | Reactiva a Juan       | Juan cuenta para la factura de abril                      |
| 30 de abril | Inactiva a Juan       | Juan sigue activo hasta el 30 de abril; abril ya se cobra |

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

- _"La mensualidad incluye Yako: estadísticas de cada partido, reportes del progreso de tu hijo con IA y pagos en línea."_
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
3. **Los papás y la comunidad familiar como embajadores:** ya recomiendan Yako. Con Comunidad y los enlaces a familiares invitados (abuelos, tíos, familia lejos), cada partido y cada subida de nivel multiplican la visibilidad orgánica y hacen que otras academias pregunten por Yako; la recompensa por referir una academia puede ir para la academia que recomienda (por ejemplo, un mes sin costo).
4. **Venta directa:** demo de 15 minutos con un reporte real (anonimizado) y el panel de cobros, seguida del período de gracia.
5. **Contenido:** el proyecto de redes de Jacob muestra el producto en acción.
6. **Alianzas:** ligas, cajas de compensación, clubes profesionales con escuelas.

**Mensajes de venta:**

- _"Cobra sin perseguir a nadie."_
- _"Entérate de que una familia está molesta antes de que se vaya."_
- _"Muéstrales a los papás, con datos, cómo progresa su hijo."_
- _"Todo incluido, pagas mes vencido solo por los niños activos, y lo cubre la mensualidad."_

---

## 9. Experiencia por usuario

**Director / administrador:** panel con cartera, asistencia, satisfacción y alertas de retiro, resultados, minutos, gestión de personal y pagos a entrenadores. Activa e inactiva niños y ve las inactivaciones programadas para el cierre del mes. Ve la factura estimada del período en curso, las facturas anteriores y el historial de cambios de estado de cada niño. Configura el descuento por pronto pago, los puntos de niveles y resuelve denuncias de fotos en Comunidad. Aprueba reportes y comunicados.

**Entrenador:** ve solo a los niños activos de sus equipos asignados. Planifica entrenamientos, toma asistencia, arma convocatorias, recibe los partidos de torneos ya agendados, registra partidos (o los crea escribiéndolos con IA), sube fotos del partido al muro del equipo, recibe el análisis con IA y consulta sus liquidaciones y comprobantes en «Mis pagos».

**Papá que registra partidos:** entra con un código y registra eventos con botones.

**Familia (acudientes):** entra al portal web (`/familia`) y al bot; paga su mensualidad (con descuento si paga dentro del plazo de pronto pago), descarga comprobantes y paz y salvo, recibe recordatorios, gestiona autorizaciones Ley 1581 (acceso del hijo, foto, muro del equipo, fotos de comunidad), sigue el muro privado del equipo, sube fotos de partidos, reacciona, invita hasta 6 familiares, responde preguntas cortas de satisfacción y recibe los reportes. Todo incluido en su mensualidad.

**Niño / jugador:** entra a `/jugador` con el enlace o QR que autoriza su acudiente. Ve su ficha estilo Carta MVP, sus partidos, sus entrenamientos y su nivel e insignias; en Comunidad ve el muro del equipo (compañeros autorizados), reacciona y puede denunciar una foto. Nunca ve pagos ni datos de adultos.

**Familiar invitado (abuelos, tíos, familia lejos):** entra con un enlace personal de un solo uso enviado por los papás. Ve el muro de su jugador y, del equipo, solo el marcador y las fotos de cada partido; puede reaccionar y denunciar fotos. Nunca ve perfiles, estadísticas ni niveles de otros niños.

**Organizador de torneos:** desde el panel web (`/o`) y el bot crea el torneo (incluso desde plantillas guardadas), comparte el código, ve a los equipos inscritos, cobra la inscripción con comprobante PDF, aprueba resultados y publica tablas y llaves en vivo. Ve cuántas academias participantes usan Yako y cuánto le falta para que su torneo sea gratis.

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
- **Comunidad y retención semanal:** familias que entran cada semana (incluso sin partido), % de niños con autorización en el muro, partidos con al menos una foto, publicaciones con reacciones, familiares invitados activos por jugador (señal de demanda para el plan premium) y tiempo de respuesta a denuncias de fotos.

---

## 11. Riesgos y cómo mitigarlos

| Riesgo                                                                         | Mitigación                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sin plan gratis, cuesta más que una academia pruebe                            | Período de gracia con acompañamiento: ayudar a cargar la plantilla y registrar los primeros partidos                                                                                                                                                                                                                                 |
| La academia no quiere subir la mensualidad                                     | Mostrar que el aumento es pequeño (2–8%) y que la familia recibe algo visible cada mes; material listo para comunicárselo a los papás                                                                                                                                                                                                |
| Cobro mes vencido: la academia usa el servicio y no paga                       | Plazo hasta el día 5, recordatorios, cuenta en solo lectura después del día X; los datos no se borran, así que tiene incentivo para pagar                                                                                                                                                                                            |
| La academia activa e inactiva niños para evadir el cobro                       | Se cobra todo niño activo al menos un día del período; las inactivaciones aplican al cierre del mes; historial de cambios; borrar no evita el cobro (sección 6.4)                                                                                                                                                                    |
| La academia inactiva niños que sí asisten, para pagar menos                    | Un niño inactivo desaparece de asistencia, partidos, reportes y cobros, así que no le sirve; factura con detalle por niño                                                                                                                                                                                                            |
| Dudas sobre cuántos niños se cobraron                                          | Factura con la lista de niños activos del período, los días que estuvo activo cada uno y factura estimada visible durante el mes                                                                                                                                                                                                     |
| Organizadores que no traen academias                                           | Precio por torneo como respaldo; créditos acumulables como incentivo                                                                                                                                                                                                                                                                 |
| El alcance es grande (cobros + gestión + torneos + IA)                         | Construir por fases (sección 12); en la venta, resaltar cobros + reportes                                                                                                                                                                                                                                                            |
| Nadie registra los partidos en vivo                                            | Registro rápido con botones, varios registradores, modo post-partido                                                                                                                                                                                                                                                                 |
| Telegram es poco usado en Colombia                                             | Ya existe portal web para familias y niños con ingreso sin contraseña (Telegram + Passkeys); falta conectar WhatsApp Business cuando haya cuenta verificada en Meta                                                                                                                                                                  |
| Datos de menores y datos de pago                                               | Ley 1581 de 2012 y Decreto 769 de 2026: autorizaciones granulares de los papás, política `/privacidad`, exportación y anonimización Habeas Data ya implementadas; pagos por pasarela certificada (Wompi), Yako nunca guarda tarjetas. Falta validación final con abogado                                                             |
| Moderación y privacidad en Comunidad (fotos y datos de menores entre familias) | Red cerrada por equipo y orden cronológico sin algoritmo adictivo; autorizaciones separadas (`muro_equipo` y `foto_comunidad`) donde siempre manda la familia; fotos en R2 privado sin EXIF/GPS; denuncia con ocultamiento inmediato, regla de reincidencia y escalamiento en casos graves; invitados nunca ven datos de otros niños |
| Medir satisfacción puede generar conflictos con entrenadores                   | Respuestas agregadas, mínimo de respuestas para mostrar datos, enfoque en mejorar y no en castigar                                                                                                                                                                                                                                   |
| Perder o alterar los datos reales del prototipo                                | Solo migraciones aditivas, respaldo y ensayo en copia antes de cada migración, academia del prototipo exenta (sección 0 de `yako-saas-plan.md`)                                                                                                                                                                                      |

---

## 12. Hoja de ruta

| Fase                                                | Estado                               | Objetivo                            | Qué se construye                                                                                                                                                                                                                                                         |
| --------------------------------------------------- | ------------------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **0 — Prototipo**                                   | ✅ Hecha                             | Validar con el equipo propio        | Partidos en vivo, entrenamientos, análisis con IA, reportes                                                                                                                                                                                                              |
| **1 — Cobros y facturación**                        | ✅ Base hecha (Wompi pendiente)      | Lo que más rápido justifica pagar   | Niños activos/inactivos con inactivación al cierre del período, historial, duplicados, factura mensual mes vencido, solo lectura por no pago; cuentas por familia, pronto pago, abonos, comprobantes y paz y salvo en PDF, recordatorios, cartera (falta activar Wompi)  |
| **2 — Academia completa y portal web**              | ✅ Hecha                             | Gestión del día a día               | Panel web del director y portal de familias (`/familia`), ingreso sin contraseña (Telegram + Passkeys), sedes, comunicados, IA a nivel academia e invitados de academia                                                                                                  |
| **3 — Retención**                                   | ✅ Hecha                             | El diferencial                      | Motor de riesgo familiar, preguntas cortas, voz del niño, semáforo de riesgo, encuesta de salida y panel de Retención (WhatsApp pendiente de cuenta Meta)                                                                                                                |
| **4 — Campeonatos y aliados**                       | ✅ Hecha                             | Crecimiento                         | Torneos desde panel y bot (Fases 4A–4E), plantillas guardadas, avisos de invitaciones, código de inscripción, calendario editable, aprobación de resultados, llaves en vivo, página pública Ley 1581 y organizadores aliados con créditos                                |
| **5 — Operación avanzada, privacidad y motivación** | ✅ Hecha                             | Profundidad y compromiso del niño   | Gestión de entrenadores y staff con permisos, pagos a entrenadores con pre-liquidación y PDFs, Ley 1581 completa, almacenamiento privado R2, creación de partidos con IA, Niveles e insignias configurables y Vista propia del jugador (`/jugador`)                      |
| **6 — Comunidad (red privada por equipo)**          | 💡 Planeada (5 entregas)             | Hábito semanal y viralidad familiar | Muro automático por equipo y jugador (partidos, niveles e insignias) con reacciones, fotos por partido con autorización y denuncias, familiares invitados (base para futuro plan premium), notificaciones agrupadas y perfil que viaja con el niño (`yako-comunidad.md`) |
| **Transversal pendiente**                           | ⏳ En curso / bloqueado por terceros | Cierre comercial                    | Canal WhatsApp (cuenta verificada en Meta), pagos en línea Wompi, correo transaccional (Resend), sugerencia de ejercicios con IA y revisión legal final con abogado                                                                                                      |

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
