# Yako para familias: venta directa a padres y jugadores

> Aprobado el 30 de diciembre de 2026. Diseño aprobado el mismo día. La entrega 1 está construida (migración `0075`) y la entrega 2 (racha deportiva y retos con filtros de seguridad, migración `0076`) está en curso en piloto cerrado.
> Relacionado con: [`yako-saas-producto.md`](yako-saas-producto.md), [`yako-saas-plan.md`](yako-saas-plan.md) (sección 3r) y [`yako-comunidad.md`](yako-comunidad.md).

## Contexto

Vender solo a academias es lento y hay competencia. La idea es venderle también al padre que quiere llevar el avance de su hijo. Ese padre invita a otros con un código, el equipo se llena, y la academia termina llegando porque sus familias ya usan Yako.

**Conclusión: es viable y conviene hacerlo en la misma app.** Lo más costoso ya existe: registro en vivo, uso sin señal, unir lo que anotan dos personas, niveles, insignias, avisos y portal de familias. Lo nuevo es el equipo sin academia, el código, la racha, los planes y el paso a una academia. Lo que hay que resolver antes de cobrar es la **revisión legal** sobre datos de niños de otras familias.

## Qué existe hoy

Búsqueda del 30 de diciembre de 2026 en tiendas y sitios. No se instalaron las apps: esto sale de lo que ellas publican.

| Quién                                                                                                                                                                                                                                   | Qué hace                                                                                                                                                                                                                                       | Qué le falta frente a esta idea                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [GameChanger](https://gc.com/pricing) (EE. UU.)                                                                                                                                                                                         | Gratis para quien lleva el equipo; las familias pagan por ver más (cerca de US$15 al mes). Reportan [más de US$100 millones al año](https://youthsportsbusinessreport.com/exclusive-gamechanger-unveils-largest-product-overhaul-in-15-years/) | Pensada para EE. UU. y fuerte en béisbol                       |
| [SEV7N](https://play.google.com/store/apps/details?id=app.sev7n.my) y [PlayState](https://www.playstate.ai/)                                                                                                                            | Diario y marcador de fútbol juvenil para familias. En SEV7N anotan el padre, otro padre o el entrenador                                                                                                                                        | No se vio que unan lo anotado y muestren solo al hijo          |
| [DadStats](https://github.com/raymondoooo/dadstats)                                                                                                                                                                                     | Une lo que marcan dos celulares                                                                                                                                                                                                                | Cada quien lo instala en su servidor, con una clave para todos |
| [Soccer Simple Stats](https://apps.apple.com/us/app/soccer-simple-stats-tracker/id6702014811), [Statforge](https://apps.apple.com/app/statforge-soccer/id6765792513), [5StarKidz](https://apps.apple.com/au/app/5starkidz/id6670558988) | Un padre lleva las cifras de su hijo                                                                                                                                                                                                           | Sin planes por jugador y equipo que se junten                  |
| [FlickTec](https://apps.apple.com/xk/app/flicktec/id6476773255), [Solo Touches](https://apps.apple.com/us/app/id6761281916)                                                                                                             | Entrenar en casa con insignias y rachas                                                                                                                                                                                                        | No registran los partidos del equipo                           |

- **No se encontró** una que junte las cinco partes: código para juntar jugadas, dos planes, racha deportiva, paso a la academia y todo en español para Colombia. No prueba que no exista.
- Cada parte por separado **sí existe**. La ventaja está en juntarlas y en la academia al final, no en anotar goles.
- GameChanger muestra que cobrarle a la familia funciona, en otro mercado y con otro poder de compra.

## Decisiones

- **Estrategia Freemium ($0 siempre gratis) + primer partido completo abierto** para maximizar viralidad sin fricción. Planes pagos por defecto: **Jugador $79.900/año** ($9.900/mes) y **Equipo $159.900/año** ($19.900/mes). En todas las pantallas viene seleccionada por defecto la **Temporada completa (anual)**, con opción manual de cambiar a mensual.
- Todos los precios y reglas de referidos **se cambian desde el `.env`**, como hoy los de las academias.
- **Referidos:** **+1 mes gratis por cada 5 familias invitadas que paguen.** Si ya tiene plan anual (o mensual) activo, ese mes **se acumula extendiendo automáticamente su próxima fecha de renovación** (y si está en Gratis, activa 1 mes de plan Jugador). En el perfil se ve cuántos se registraron y el avance hacia el próximo mes gratis, sin mostrar quién no compró.
- **Cobro por etapas:** Fase 1 con **Nequi / transferencia + comprobante y aprobación en 1 clic desde `/admin/familias`** (cero comisión y arranque inmediato, empujando el plan anual); Fase 2 conecta **Wompi** sobre la misma tabla de suscripciones y pagos al escalar volumen.
- **La racha es deportiva, no de uso de la app.** Descansar también cuenta, y se puede marcar toda la semana en un solo día.
- **Si la academia se une, el plan de la familia no cambia:** quien ya pagó sigue con acceso a todo hasta que se le termine lo pagado. Sin descuentos, sin abonos y sin cambio de plan.
- **Las familias son el producto principal de la página:** `yako.futbol` abre la de familias y la de academias queda en `yako.futbol/academias`. A la academia se le vende a partir de las familias que ya usan Yako. `/familias` sigue abriendo la misma página del inicio, para los enlaces ya compartidos.
- **Las familias de las academias tienen el mismo plan Gratis, un poco ampliado:** todo lo que su academia ya les incluye más lo del plan Gratis. No hay un plan aparte para ellas.
- El dueño del equipo anota a los demás niños como los conozca: dorsal y nombre, sin foto. Al entrar con el código, cada familia escoge a su hijo, completa sus datos y autoriza.

## Cómo funciona

**1. Empezar.** El padre crea su equipo en yako.futbol: nombre, formato y su hijo. No necesita academia ni tarjeta.

**2. Los tres planes (Freemium)**

|                                                | Gratis ($0 siempre)                                                                                                                                                                                                    | Jugador ($9.900/mes · $79.900/año)                                     | Equipo ($19.900/mes · $159.900/año)         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------- |
| Crear equipo y código                          | Sí (motor viral)                                                                                                                                                                                                       | Sí                                                                     | Sí                                          |
| Primer partido                                 | **Completo abierto** (prueba todos los eventos una vez)                                                                                                                                                                | Completo                                                               | Completo                                    |
| Registro en vivo (partido 2+)                  | **Básico:** gol del equipo (eligiendo si lo anotó su hijo u otro chico del equipo), gol rival, **recuperación**, **tarjetas** y **cambio**. Los demás eventos salen visibles con candado 🔒; al tocarlos ofrece el plan | **Todos los eventos** de su hijo + nota del partido                    | **Todos los eventos** de **todo el equipo** |
| Match entre familias                           | Ve cuántas jugadas anotaron otros (detalle con candado 🔒)                                                                                                                                                              | Match completo de su hijo                                              | Match completo de todo el equipo            |
| Racha, retos, nivel e insignias                | Racha básica visible + reto de la semana; comodines, pausa, retos de posición, nivel e insignias por desbloquear 🔒                                                                                                     | Racha completa, comodines, pausa, retos de posición, nivel e insignias | Igual + cifras completas de todo el equipo  |
| Entrenos por fuera                             | No                                                                                                                                                                                                                     | Sí: en casa, en el parque, con otro profe                              | Sí                                          |
| Historia de la academia y del equipo de barrio | Por separado                                                                                                                                                                                                           | Unida en un solo perfil                                                | Unida en un solo perfil                     |

- El plan es por niño y cubre a sus dos acudientes.
- Un equipo puede tener varios padres con plan Equipo.
- Si un plan pago vence, el niño vuelve automáticamente a **Gratis** sin perder ningún dato ni partido.

**3. El código.** Se comparte por WhatsApp. Quien lo recibe escoge plan y cuál es su hijo. **El dueño confirma** que sí es la familia de ese niño: sin eso, cualquiera con el código vería datos de un menor. El código se puede cambiar o apagar.

- **El dueño ve si el celular está comprobado.** Es el del WhatsApp con el que esa persona entró; si lo escribió a mano, se le dice que pregunte antes de confirmar.
- **La solicitud y la respuesta quedan en la campana de Yako.** Quien usa Telegram o activó las notificaciones además recibe el aviso.
- **Nadie adivina códigos:** 10 que no existan por persona y por hora; sin cuenta, 200 por hora para cada palabra (`TUCAN-…`).
- El segundo acudiente queda con el plan que el niño ya tiene. El dueño puede quitar a uno sin quitar al otro.

**4. El match.** Todos anotan sobre el mismo partido del equipo:

- Lo igual en menos de 1 minuto se une solo, la regla de `src/eventos/repetidos.ts`.
- Al terminar sale una pantalla tipo Panini: **«Coinciden 6 · Solo tú 2 · Solo Diana 3»**, y se suma lo que falte con un toque. Con plan Jugador solo compara lo de su hijo y los goles del marcador.
- Si alguien borra lo que anotó y otra persona también lo vio, queda lo de esa otra y el marcador no baja.
- Si dos padres ya habían creado el mismo equipo por separado, el match empareja niños y partidos («¿Es el mismo?») y copia lo que falta. No borra nada.

**5. La racha deportiva**

- La familia arma la semana: qué días entrena y cuáles descansa.
- Cada día queda como **Entrené, Jugué, Descansé** o **Hice el reto**. En un día de descanso, descansar suma.
- Se rompe solo si un día de entreno pasa sin cumplir y sin comodín. Hay **2 comodines al mes**. Enfermedad o lesión **pausan** la racha.
- Los últimos 7 días se pueden marcar después: entrar solo el domingo funciona.
- Mínimo un día de descanso por semana. Un solo recordatorio semanal, sin mensajes de «vas a perder tu racha».
- Lo marca el padre o el niño, y se nota que lo marcó la familia.

**6. Retos, insignias y niveles**

- **Concepto:** micro-retos individuales de «trabajo invisible» (10 a 15 minutos en casa o parque con balón, pared y 2 botellas). Complementan al entrenador sin reemplazarlo: Yako trabaja la técnica individual y los hábitos; el entrenador conserva la táctica colectiva y el modelo de juego.
- **Los 3 filtros inteligentes** sobre el catálogo de retos ([`yako-administracion.md`](yako-administracion.md)):

  | Campo              | Valores                                                    | Prioridad / Función                                                                        |
  | ------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
  | `edad`             | `todas`, `6_8`, `9_11`, `12_14`, `15_mas`                  | **Prioridad 1 (Seguridad):** filtra según la edad del niño.                                |
  | `nivel_impacto`    | `bajo` (técnica), `medio` (agilidad), `alto` (pliometría)  | **Regla de oro:** `alto` nunca se muestra a menores de 12 años ni sin edad confirmada.     |
  | `tipo_superficie`  | `cualquiera`, `pared`, `blanda` (césped/superficie blanda) | Evita saltos o impactos fuertes en baldosa o cemento (muestra aviso claro).                |
  | `posiciones`       | `arquero`, `defensa`, `medio`, `delantero` o todas         | **Prioridad 2 (Pertinencia):** alinea el reto con la posición del jugador.                 |
  | `nivel_dificultad` | `basico`, `intermedio`, `avanzado`                         | **Prioridad 3 (Progresión):** ajusta exigencia según el nivel de Yako (Promesa a Leyenda). |

- **Reglas de seguridad (edad y pliometría):**
  - **6 a 8 años:** 100 % técnica básica y coordinación lúdica (`nivel_impacto = bajo`). Cero pliometría.
  - **9 a 11 años:** control orientado, ambos perfiles, escaneo visual y saltitos suaves sin impacto fuerte (`bajo` o `medio`).
  - **12+ años:** misiones táctico-técnicas más rápidas y pliometría de baja intensidad (`bajo`, `medio` o `alto`), siempre con aviso de superficie blanda/césped cuando aplica.
  - **Prioridad absoluta:** la edad siempre manda sobre el nivel. Un niño de 9 años con nivel _Crack_ nunca recibirá ejercicios de impacto alto. Si el reto programado de la semana no pasa el filtro seguro para ese niño, Yako elige automáticamente un reto seguro de la biblioteca.
- **Formato de presentación (comprensible en menos de 10 segundos):**
  1. **Título épico:** por ejemplo, `🎯 Misión DEL: Control y disparo`.
  2. **Visual:** fase 1 con tarjeta infográfica oscura/neón de Yako; fase 2 con loop breve sin audio para movimientos complejos.
  3. **3 viñetas cortas:** _Material_ · _Cómo se hace_ · _Meta_ (series × repeticiones o tiempo).
  4. **Botón de cierre:** `[ ✅ ¡Misión completada! (+1 Racha) ]` — al marcarla, registra el reto cumplido y marca automáticamente el día en la racha.
- **Insignias de racha y niveles:** insignias de racha de **7, 30, 100 y 365 días** (siempre 0 puntos). Los cinco niveles, de Promesa a Leyenda, usan la fórmula actual más los puntos de retos e insignias (con tope del 20 %).
- En una academia, la racha de casa da insignias pero **no suma puntos ni cambia el ranking**: allá el entrenador es quien toma lista. Los retos sí suman, con las reglas de «Tres límites», punto 2.

**7. Freemium, cobro por Nequi y referidos**

- **Gratis para siempre ($0)** + **primer partido completo abierto**, sin tarjeta. Desde el segundo partido aplican los candados del plan Gratis.
- Al vencer un plan pago, **vuelve a Gratis** y todo lo suyo se sigue viendo y descargando. Nunca se borra ni se esconde la historia del niño.
- **Cobro Fase 1 (Nequi / transferencia):** la pantalla muestra seleccionada por defecto la **Temporada completa (anual)** (con opción manual de pasar a mensual) para reducir la carga operativa de comprobantes. La familia ve el valor exacto, transfiere por Nequi, sube el comprobante y Yako lo aprueba en 1 clic desde `/admin/familias` (recordatorio automático 3 días antes de vencer). Sin comisión de pasarela. En **Fase 2** se conecta **Wompi** sobre la misma tabla de suscripciones y pagos.
- **Referidos:** **+1 mes gratis por cada 5 familias invitadas que paguen** (configurable desde `.env`). En planes anuales, los meses ganados **se acumulan alargando la fecha de vencimiento de la temporada** (para el siguiente pago del próximo año), sin complicar el monto a transferir por Nequi. Si quien invitó está en Gratis, recibe 1 mes de plan Jugador.
- En el perfil: «8 se registraron · 3 de 5 familias pagando para tu próximo mes gratis (+1 mes ya abonado a tu renovación)», sin mostrar quién no compró.

**7a. El muro y la figura del partido**

- **El muro del equipo es para todos, también en Gratis.** Con Gratis se ve completo y se puede reaccionar, pero no se suben fotos y no se abre el muro de su hijo.
- **Ver y alimentar el muro de su hijo es de los planes pagos** (Jugador o Equipo).
- Esto aplica solo en los equipos de familias: en una academia el muro sigue como hoy.
- El muro del equipo muestra todo lo del muro: marcadores, lo que hizo cada niño, niveles, insignias y reacciones.
- **Si solo anota una familia, el muro igual sirve:** ve cuánto quedó cada partido, los logros del equipo y, con un plan, el muro de su hijo.
- La ficha lleva la nota, así que cada familia solo saca la de su hijo. De los demás niños, el muro dice quién fue la figura.
- El plan Equipo se diferencia en que **anota** todas las jugadas de todos y ve las cifras completas, la nota y el detalle de cada niño.
- Siguen las reglas del muro (`docs/yako-comunidad.md`): solo lo ve el equipo, y un niño aparece con nombre y dorsal, sin foto, solo si su familia lo autorizó. Lo de los demás sale como «Gol del equipo».
- **Al terminar cada partido Yako escoge la figura** con la misma regla de hoy (la nota más alta, si hizo algo bueno) y arma su ficha para compartir.
- Si solo hay jugadas anotadas de un niño, no hubo con quién comparar: la ficha dice «Su partido» y no «Figura del partido».

**8. La academia se une**

La academia paga por sus niños, como hoy. A la familia no se le mueve nada:

- **Con un plan pagado (Jugador o Equipo):** sigue igual, con acceso a todo, hasta la fecha que ya pagó. No se le baja el precio, no se le abona nada y no pasa a otro plan. Los meses ganados por referidos tampoco cambian.
- **Al terminar lo pagado:** renueva su plan si quiere, al precio normal, o queda con el Gratis de su academia.
- **Sin plan:** queda con el Gratis de su academia, que se activa solo.
- **Si la academia se va o el niño se retira:** conserva su plan pagado, o vuelve al Gratis de siempre, con toda su historia.

**Los tres, lado a lado**

La diferencia es quién lleva los datos: sin academia los anota la familia; con academia los lleva el entrenador, y la academia ya paga por el niño.

|                                                | Gratis sin academia                              | Gratis en academia                               | Jugador                                |
| ---------------------------------------------- | ------------------------------------------------ | ------------------------------------------------ | -------------------------------------- |
| Quién paga                                     | Nadie                                            | La academia, por sus niños                       | La familia                             |
| Anotar partidos                                | El primero completo; después, el registro básico | Completos, si el entrenador escoge a esa familia | Todo lo de su hijo, siempre            |
| Juntar lo que anotan otras familias            | Ve cuántas jugadas hay, sin el detalle           | No aplica: el partido lo lleva la academia       | Todo lo de su hijo                     |
| Asistencia, pagos, comunicados e IA            | No                                               | Sí, como hoy                                     | Solo si su academia usa Yako           |
| Muro del equipo | Lo ve completo y reacciona; no sube fotos | Sí, como hoy | Sí, ve, reacciona y sube fotos |
| Muro de su hijo | Con candado 🔒 | Sí, como hoy | Sí, lo ve y lo alimenta |
| Figura del partido con su ficha | La ve en el muro del equipo | Sí, como hoy | Sí, con la ficha para compartir |
| Nivel e insignias de partidos                  | Con candado 🔒                                    | Sí                                               | Sí                                     |
| Reto de la semana                              | Sí                                               | Sí                                               | Sí                                     |
| Racha                                          | Básica                                           | Básica                                           | Completa: comodines, pausa e insignias |
| Retos de su posición                           | Con candado 🔒                                    | Con candado 🔒                                    | Sí                                     |
| Entrenos por fuera                             | No                                               | No                                               | Sí                                     |
| Historia de la academia y del equipo de barrio | Por separado                                     | Por separado                                     | Unida en un solo perfil                |

- **Quien paga y además está en una academia suma las dos cosas:** todo lo de la academia más lo de su plan.
- El plan **Equipo** abre todo en el equipo de la familia. En el de la academia cada familia ve lo suyo, porque lo de todos lo lleva el entrenador.
- Los candados del plan Gratis (registro básico desde el segundo partido, match con detalle cerrado) **son solo para los equipos de familias**. En una academia no aplican.

Tres límites que no se cruzan:

1. **No quitar nada de lo que hoy ven gratis** las familias de una academia. A la academia se le vende «todo incluido»; si su familia encuentra cobros en lo básico, la que se queja es la academia. Por eso los entrenos **de la academia** siguen incluidos y los premium son los de por fuera.
2. **Pagar nunca da ventaja en el ranking.** Dentro de una academia:

   |                                      | Todos los niños                          | Con plan pagado              |
   | ------------------------------------ | ---------------------------------------- | ---------------------------- |
   | Reto de la semana                    | Sí, da puntos                            | Sí, da puntos                |
   | Retos de su posición                 | Los ve con candado                       | Sí, dan puntos para su nivel |
   | Racha                                | Básica, sin puntos                       | Completa y con insignias, sin puntos |
   | Tope de puntos por retos e insignias | 20 %                                     | 20 %                         |
   | Cuenta en el ranking                 | Reto de la semana e insignias de partido | Lo mismo                     |

   Con un plan pagado se sube de nivel más rápido, pero el tope es igual para todos: con el Gratis también se llega a Leyenda. El ranking se ordena sin los puntos de los retos de posición.

3. **La academia lo sabe antes de unirse** y puede pedir que no se ofrezcan los planes dentro de sus avisos.

**Cómo entra la academia**

- Botón **«Invita a tu academia»**: un mensaje listo para WhatsApp con cuántas familias la usan, sin datos de niños.
- La dirección recibe el equipo, empareja a los niños con los suyos y aprueba. Pasa lo de los niños cuya familia da permiso; lo demás queda como «Gol del equipo».
- Los datos **se copian con su origen marcado**. Lo de la familia queda intacto, y los partidos traídos no cambian el ranking de la academia.
- El argumento para el padre: «si tu academia entra, además ves lo que anota el entrenador, y tu plan sigue igual».

## Las cuentas

- La comisión publicada de Wompi es [2,65 % + $700 más IVA](https://www.enter.co/?p=587327), por confirmar con ellos. De $9.900 mensuales se van unos $1.150 (12 %); de $79.900 anuales, unos $3.350 (4 %). Por eso conviene empujar el pago anual.
- 100 planes Jugador y 20 Equipo suman $1.388.000 al mes, cerca de $1.244.000 después de la comisión y antes de impuestos y referidos. Es lo que dejan unos 500 niños de academias a $2.500.
- **Con los dos ingresos**, en una academia de 100 niños:

|                                      | Academia | Familias | Total al mes |
| ------------------------------------ | -------- | -------- | ------------ |
| Antes: 5 familias con plan Jugador   | —        | $49.500  | $49.500      |
| Se une y las familias dejan de pagar | $250.000 | —        | $250.000     |
| Se une y 5 renuevan su plan          | $250.000 | $49.500  | $299.500     |
| Se une y 20 tienen plan Jugador      | $250.000 | $198.000 | **$448.000** |

- Son escenarios, no pronósticos: cuántas familias de academia pagan se mide en el piloto.
- Más adelante se le puede dar a la academia una parte de cada plan para que lo promueva, como el reparto 60/40 que ya existe. No va al inicio: primero hay que ver si se vende solo.

### Lo que se cambia desde el `.env`

Con estos valores por defecto si la variable no está, igual que `YAKO_PRECIO_POR_NINO` y `YAKO_DIAS_PRUEBA` en `src/config/env.schema.ts`. Van aparte de los de academias: cambiar uno no mueve el otro.

| Variable                                      | Por defecto    |
| --------------------------------------------- | -------------- |
| `YAKO_FAMILIA_PARTIDOS_COMPLETOS_GRATIS`      | 1              |
| `YAKO_JUGADOR_MES` / `YAKO_JUGADOR_ANIO`      | 9900 / 79900   |
| `YAKO_EQUIPO_MES` / `YAKO_EQUIPO_ANIO`        | 19900 / 159900 |
| `YAKO_REFERIDOS_PARA_MES_GRATIS`              | 5              |

- Las páginas y pantallas leen el valor de la API: ningún precio queda escrito en el panel.
- **Un cambio vale para compras nuevas y para la siguiente renovación, con aviso previo.** Lo ya pagado no cambia.
- `YAKO_FAMILIA_DIAS_GRATIS` **sale en la entrega 3**: ya no hay 30 días gratis, tampoco para quienes entraron en el piloto. Al publicar los planes pasan a Gratis.

## Riesgos

1. **Datos de niños de otras familias.** La ley exceptúa lo de uso solo doméstico, pero al compartirse con otros probablemente ya no aplica. Hace falta que un abogado lo apruebe **antes de abrirlo al público**. Mientras tanto: sin foto ni fecha de nacimiento, visible solo dentro del equipo, y cualquier familia puede pedir que quiten a su hijo.
2. **Cobro y operación manual:** arrancar con **Nequi + aprobación en `/admin/familias`** evita bloquearse esperando Wompi y ahorra 12–20 % de comisión en tickets bajos; al pasar de ~80–100 pagos mensuales conviene conectar Wompi sobre la misma estructura. También hay que revisar con el contador el IVA y la factura electrónica.
3. **Equipos con un solo padre:** el código no sirve si nadie más entra. Por eso el plan Jugador debe valer la pena solo.
4. **Molestar a las academias:** no se usan su escudo ni se dice que son clientes. El tono es «tus familias ya la usan».
5. **Que parezca doble cobro:** se evita con la tabla de arriba y mostrando en el perfil «Esto lo incluye tu academia» y «Esto es de tu plan».
6. **Presión sobre el niño:** sin ranking entre niños en estos equipos; los demás ven cifras, no puntos.

## Construcción

**Un equipo de familias es una fila de `academias` con `tipo = 'familia'`.** Así partidos, eventos, niveles, muro, avisos y uso sin señal funcionan sin copiarlos. Lo delicado es que nunca entre donde no toca: facturación, retención, cobros, torneos, WhatsApp de academias y tareas diarias. Se filtra en un solo punto y se prueba uno por uno.

Se reutiliza:

- `src/eventos/repetidos.ts` (`buscarRepetido`) para el match.
- `src/api/partido-vivo.service.ts` (`exigirRegistrador`): se agrega el permiso por plan; `components/vivo/` y `lib/vivo.ts` en el panel.
- `src/insignias/logros.ts`, `puntos.ts` y `niveles.ts`; el catálogo de insignias y los retos salen de la administración de Yako ([`yako-administracion.md`](yako-administracion.md)).
- `src/api/plantilla.service.ts` y `components/plantilla/es-el-mismo.tsx` para emparejar niños.
- `src/auth/alta-academia.service.ts` como modelo del registro confirmado por chat, y las autorizaciones que ya existen en `src/privacidad/`.

Las migraciones son **solo aditivas** (desde `0075`) y no tocan los datos actuales. Las familias de una academia conservan gratis todo lo que ven hoy.

El plan de la familia va en su propia tabla, **por niño y no por academia**, y no toca `facturas` ni `cuentas_academia`. Un solo servicio responde qué tiene cada niño (Gratis, Gratis de academia, Jugador o Equipo, y hasta qué fecha) y tanto la API como las pantallas le preguntan a él.

El niño tiene una ficha en el equipo de familias y otra en la academia. Al recibir el equipo, las dos quedan unidas para que el plan pagado valga en ambas hasta su fecha.

| Entrega               | Qué incluye                                                                 | Se publica                          |
| --------------------- | --------------------------------------------------------------------------- | ----------------------------------- |
| 0. Documento y diseño | `docs/yako-familias.md` y pantallas en el lienzo                            | No tiene código                     |
| 1. Equipo de familias | Crear equipo, código, confirmar al hijo, anotar por plan y match            | Piloto cerrado                      |
| 2. Racha y retos      | Semana, comodines, retos e insignias nuevas                                 | Piloto cerrado                      |
| 3. Planes             | Gratis, primer partido abierto, planes pagos, Nequi, referidos y `/familias` | Abierto, con abogado listo          |
| 4. Paso a la academia | Invitarla, dar permiso, emparejar, copiar y el Gratis de academia           | Abierto                             |

Cada entrega es API y después panel, un PR por parte.

La entrega 2 necesita antes las entregas A y B de la administración, que es un plan aparte: [`yako-administracion.md`](yako-administracion.md).

**Piloto antes de la entrega 3:** 3 o 4 equipos y unas 25 familias, empezando por conocidos. Dura 60 días y es gratis para ellas: en el piloto todavía no se cobra. Seguimos si al final la mitad anotó al menos 4 partidos, cada equipo tiene 3 familias o más, y al menos 1 de cada 5 dice que pagaría. Si no, ajustamos antes de gastar en cobros.

## Verificación

- Un equipo de familias no aparece en facturas, retención, torneos ni tareas diarias.
- Con plan Jugador no se ven datos de otro niño, tampoco pidiéndolos directo a la API. Sin confirmación del dueño no se ve nada.
- Match con dos personas, sin señal y con dos equipos creados por separado: ni goles repetidos ni perdidos.
- Racha: descanso, comodín, lesión, marcar 7 días atrás y cambio de mes.
- Seguridad de retos: ningún menor de 12 años (ni sin edad registrada) recibe retos de impacto alto, sin importar su nivel; menores de 9 años solo reciben impacto bajo; al completar un reto suma `+1 Racha` automáticamente.
- Paso a la academia: repetirlo no duplica y los datos de la familia quedan idénticos.
- Familia de academia sin plan: ve todo lo de hoy más la racha básica y el reto de la semana, y su puesto en el ranking es igual con o sin plan.
- Al unirse la academia, un plan pagado conserva el acceso, el precio y la fecha; al terminar queda en el Gratis de academia sin perder la racha ni la historia.
- Cambiar cada valor en el `.env` se refleja en la API y en las pantallas, sin mover lo ya pagado.
- Referidos y cobros: comprobante repetido, rechazado y aprobado dos veces no suman tiempo de más.
- Todas las pruebas de los dos repositorios. Antes de fusionar migraciones, dump de producción y huella antes y después.
