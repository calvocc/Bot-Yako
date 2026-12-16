# Yako — Satisfacción de las familias y alerta de retiro (Fase 3)

> **Documento aprobado por el usuario el 16 de diciembre de 2026.** Diseño de la Fase 3 de `yako-saas-plan.md`. Antes del código faltan: decidir los puntos de la sección 10 y aprobar el diseño de las pantallas (mismo criterio que la Fase 2).
> Relacionado con: `yako-saas-producto.md` §3.5 (resumen), `yako-saas-plan.md` (plan técnico).

> **Regla de datos:** los datos que ya existen en producción no se pierden ni se modifican (sección 0 de `yako-saas-plan.md`). Todo lo de esta fase son tablas nuevas y señales calculadas; nada reescribe asistencia, pagos, partidos ni eventos.

---

## 1. Objetivo

Una academia pierde plata cuando una familia se va sin avisar. Casi siempre hubo señales antes: el niño dejó de ir, juega poco, la familia se atrasó en los pagos o simplemente no se está divirtiendo.

Yako tiene que:

1. **Avisarle al director antes de que la familia se vaya**, con el motivo probable y una acción concreta.
2. **Medir la satisfacción sin cansar a las familias**: pocas preguntas, en el momento justo, con un toque.
3. **Aprender de cada retiro**: por qué se fue, para corregir lo que se repite (un equipo, un horario, un entrenador).

## 2. Señales que Yako ya tiene

No hace falta preguntar lo que Yako ya sabe. Estas señales existen hoy en el código:

| Señal                   | De dónde sale                                                                                              | Regla actual                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Baja asistencia         | Asistencia a entrenamientos por niño (`asistenciaNinos` en `src/ia/herramientas/herramientas-academia.ts`) | Menos de 60 % con al menos 3 sesiones                                  |
| Salida programada       | `personas.inactivacion_programada_para` (Fase 1A)                                                          | La academia ya programó su retiro a fin de mes                         |
| En mora                 | Cuentas de cobro con días de atraso (`CobrosService.pagosDeNino`)                                          | Saldo vencido mayor a 0                                                |
| Suele pagar tarde       | `CobrosService.historialesDePago`                                                                          | Al menos 2 de las últimas 6 cuentas pagadas tarde, y al menos la mitad |
| Pocos minutos o ninguno | Alertas del equipo (`src/estadisticas/alertas.ts`: `sin_minutos`, `pocos_minutos`)                         | Menos de la mitad de los minutos posibles en los últimos partidos      |
| Riesgo compuesto        | `alertas_academia` de la IA de academia (calvocc/Bot-Yako#81)                                              | El niño combina 2 o más de las señales anteriores                      |

Señal que **falta** y conviene registrar: **si la familia abre los reportes** (PDF del niño, resumen del partido, Carta MVP). Hoy se envían pero no se sabe si se ven. Con el panel de padres se puede registrar la apertura de la ficha y de los PDF.

## 3. Preguntas cortas a las familias

Una sola pregunta, en un momento clave, con respuesta de un toque (botones). Nunca más de **una pregunta por semana por familia**, y nunca a una familia que ya respondió esa misma pregunta en los últimos 60 días.

| Momento                                               | Pregunta                                                        | Respuestas                                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Al cumplir el primer mes en la academia               | "¿Cómo va [alias] en la academia?"                              | 😀 Muy bien · 🙂 Bien · 😕 Regular · 😞 Mal                                     |
| Después de un partido en que el niño jugó poco o nada | "¿[alias] se sintió bien con el partido de hoy?"                | Sí · Más o menos · No                                                           |
| A mitad de temporada (cada 3 meses)                   | "Del 1 al 5, ¿qué tan probable es que recomienden la academia?" | 1 · 2 · 3 · 4 · 5                                                               |
| Si la respuesta fue negativa                          | "¿Qué podríamos mejorar?"                                       | Horarios · Minutos de juego · Entrenador · Precio · Otro (texto libre opcional) |

- La pregunta usa el nombre corto del niño solo en el mensaje privado a su familia. En reportes y en la IA, alias (igual que hoy).
- Una respuesta negativa vale más que cualquier señal automática: pone a la familia en amarillo o rojo de inmediato (sección 5).

## 4. La voz del niño

Después del entrenamiento, una vez por semana como máximo, el acudiente recibe: **"¿[alias] se divirtió hoy?"** con tres botones: 😀 · 😐 · 😞. La idea es que la familia le pregunte al niño y toque lo que él diga.

- Se muestra al director como tendencia por equipo ("Sub-11: 80 % 😀 este mes"), no como respuestas sueltas.
- Tres 😞 seguidos del mismo niño cuentan como señal de riesgo.

## 5. Semáforo por familia

Cada familia (todos los niños que comparte un acudiente) tiene un color, que se recalcula en la tarea diaria (`POST /tareas/diarias`):

| Color       | Cuándo                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🟢 Verde    | Ninguna señal, o una sola señal leve (por ejemplo, un pago tarde aislado)                                                                             |
| 🟡 Amarillo | Una señal fuerte (baja asistencia, mora de más de 15 días, 3 partidos sin minutos), o una respuesta "Regular" / "Más o menos" / 3 en la recomendación |
| 🔴 Rojo     | Dos o más señales, o una respuesta "Mal" / "No" / 1–2 en la recomendación, o tres 😞 seguidos                                                         |

La salida programada no pinta rojo por sí sola (ya es un retiro decidido): dispara la encuesta de salida (sección 6).

**Aviso al director**: cuando una familia pasa a rojo, una sola vez (enfriamiento de 30 días salvo que empeore, igual que la alerta de cambios de estado de #77), con el motivo y una **acción sugerida**:

| Causa principal    | Acción sugerida                                          |
| ------------------ | -------------------------------------------------------- |
| Pocos minutos      | Hablar con el entrenador del equipo; revisar rotación    |
| Baja asistencia    | Llamar a la familia; preguntar por horario o transporte  |
| Mora o pagos tarde | Ofrecer acuerdo de pago o recordar el pronto pago        |
| Respuesta negativa | Llamar a la familia en la semana; registrar qué se habló |

El director puede marcar "Hablé con la familia" con una nota corta; eso queda en el historial y apaga el aviso.

## 6. Encuesta de salida

Se dispara cuando la academia **inactiva a un niño o programa su salida** (`NinosService`). La familia recibe tres preguntas:

1. "¿Cuál fue el motivo principal?" Horarios · Precio · Minutos de juego · Entrenador · Cambio de ciudad o colegio · Otro deporte · Otro
2. "¿Qué tanto disfrutó [alias] su tiempo en la academia?" 😀 · 🙂 · 😐 · 😞
3. "¿Volverían más adelante?" Sí · Tal vez · No

- Resultados agregados por equipo, sede y entrenador ("este semestre se fueron 4 del Sub-11; 3 por minutos de juego").
- La encuesta es opcional y se envía una sola vez por retiro.

## 7. Canal y costos

- **WhatsApp** es el canal para las familias (decidido). Mientras no esté el adaptador de WhatsApp, se usa Telegram con quien ya lo tenga.
- En WhatsApp, un mensaje que inicia Yako fuera de la ventana de 24 horas necesita una **plantilla aprobada por Meta y tiene costo**. Para controlarlo:
  - las preguntas se envían, cuando se puede, dentro de la ventana abierta por la familia (por ejemplo, justo después de que consulta pagos o abre la ficha);
  - límite global de preguntas por familia por mes (configurable por academia, por defecto 2);
  - en el panel de padres, la pregunta aparece como tarjeta al entrar, sin costo de mensaje.

## 8. Privacidad y datos

- Las respuestas requieren la **autorización del acudiente** (Ley 1581), la misma de la Fase transversal de legal. Sin autorización, no se pregunta.
- Las respuestas las ve solo la academia (director). Si el entrenador las ve está por decidir (sección 10).
- En la IA y en reportes agregados, alias para los menores, como hoy.
- **Tablas nuevas, solo aditivas** (con RLS activo, como las demás):
  - `preguntas_familia`: qué se preguntó, a quién, cuándo y por qué canal.
  - `respuestas_familia`: la respuesta, con fecha.
  - `semaforo_familia`: color actual, causas y última vez que se avisó.
  - `seguimientos_familia`: "Hablé con la familia" y su nota.
  - `encuestas_salida`: respuestas de la encuesta, ligadas a la persona y al cambio de estado.
- No se modifica ninguna tabla existente ni ningún dato cargado.

## 9. Dónde se ve

- **Panel del director**:
  - Inicio: conteo de familias en rojo y amarillo, con acceso a la lista.
  - Sección Retención: lista por color, filtro por equipo y sede, motivo y acción sugerida, botón "Hablé con la familia".
  - Ficha del niño: su color, sus señales y las respuestas de la familia.
  - Tendencias: "¿se divirtió?" por equipo y motivos de retiro.
- **Bot**: aviso al director cuando una familia pasa a rojo; las señales también salen en `/alertas`.
- **IA de academia** (`/academia`): suma el semáforo y las respuestas a `alertas_academia`, para preguntas como "¿qué familias están por irse y por qué?".
- **Panel de padres**: la pregunta pendiente como tarjeta.

## 10. Por decidir con el usuario

- Frecuencia exacta de las preguntas y el límite mensual por defecto.
- Umbrales del semáforo (días de mora, partidos sin minutos, porcentaje de asistencia).
- Si el entrenador ve las respuestas de las familias de su equipo, o solo el director.
- Texto final de las plantillas de WhatsApp y su costo por academia.
- Si la academia puede apagar la voz del niño o la encuesta de salida.
