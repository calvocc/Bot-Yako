# Administración de Yako (superadministrador)

Un área del panel solo para quien maneja Yako, con cinco secciones: Inicio, Retos, Insignias, Academias y Familias. No es parte del producto que usan las academias ni las familias.

Es un plan aparte de [`yako-familias.md`](yako-familias.md). Se relacionan en dos puntos: los retos que se crean aquí los juegan los niños allá, y aquí se ven las familias que pagan. Diseño aprobado el 30 de diciembre de 2026. Las entregas A y B están construidas; falta la C.

## Retos

- Hay una **biblioteca**: cada reto tiene nombre, cómo se hace, posición (todos, arqueros, defensas, medios o delanteros, una o varias), edad, y una meta en repeticiones, minutos, días o una sola vez.
- Se programan por **semana**: un **reto de la semana** destacado para todos, uno por posición y, si se quiere, una insignia sorpresa. Se puede dejar listo varias semanas adelante.
- Si algo queda sin escoger, Yako repite uno de la biblioteca que haga más tiempo no sale. Una semana nunca sale vacía.
- La semana que ya empezó no se cambia: los niños llevan avance.
- Un niño sin posición recibe el reto de la semana y los de «todos».

## Insignias

- Se crean escogiendo **qué se cuenta** (goles, asistencias, atajadas, recuperaciones, bloqueos, regates, pases, partidos sin recibir gol, días de racha o retos cumplidos), cuántos, en cuánto tiempo y para qué posición. Solo se ofrece lo que Yako ya mide. Una cuenta nueva sí necesita código.
- **Sorpresa:** la familia solo ve «Hay una insignia sorpresa esta semana» hasta que el niño la gana. La API no manda la condición a la familia.
- Antes de guardar se ve cuántos niños la habrían ganado el mes pasado, para no hacerla ni imposible ni regalada.
- Las insignias de hoy pasan al catálogo tal como están. **Cambiar o archivar una nunca le quita la insignia a quien ya la ganó**, y la regla nueva cuenta desde ese día.
- Las que existen hoy empiezan en 0 puntos, como están; si se les pone un valor, cuenta para las que se ganen desde ese día.

## Puntos

- **Cada reto e insignia tiene sus puntos, y suman para subir de nivel.** Por defecto 10 un reto, 20 el reto de la semana y 30 una insignia (un entrenamiento vale 10). Se cambian al crearlos.
- Los puntos quedan guardados con lo ganado: cambiar el valor después no le sube ni le baja a quien ya lo ganó.
- **Tope:** los retos y las insignias pueden aportar hasta el 20 % de los puntos de la temporada. Así ayudan a llegar a Leyenda, pero no reemplazan entrenar y jugar. Es el mismo mecanismo del tope de las acciones (`topeAcciones`).
- **En una academia** las insignias de partido suman para todos y cuentan en el ranking, porque salen de lo que anotó el entrenador o quien él designó. El reto de la semana también: lo pueden hacer todos. Los retos por posición son de los planes pagos: suben el nivel, pero no cuentan en el ranking. Las insignias de racha se ganan sin puntos (ver [`yako-familias.md`](yako-familias.md), «Tres límites», punto 2).

## Academias y familias

- **Academias:** registradas, niños activos, estado de la cuenta, lo que pagan, última vez que la usaron. Desde ahí se registra un pago, se dan más días y se cambia el precio, lo que hoy se hace con `/facturacion` en el chat interno, que sigue funcionando.
- **Familias:** plan, estado, próximo pago, rechazos y referidos. Se le pueden regalar días o cancelar el plan.
- **No muestra nombres, cifras ni fotos de niños.** Solo cantidades, y los datos de quien dirige o paga.
- **Única excepción: una foto denunciada en un equipo de familias.** Ahí no hay academia que la revise, así que Yako la ve para decidir si vuelve o se retira. No dice quién la denunció y cada decisión queda en el registro de cambios.

## Acceso

- El primer administrador se define en el servidor (`YAKO_SUPERADMINS`), no desde el panel. Ese administrador puede agregar a otros.
- Se entra con la sesión de Yako y **siempre con huella o rostro (passkey)**. Sin eso, las rutas `/api/v1/admin/*` no responden, aunque la persona dirija una academia.
- Queda registro de quién cambió qué y cuándo.

## Construcción

- El catálogo de insignias y los retos pasan a la base, cargados con lo que hoy está en `src/insignias/logros.ts`. Migraciones solo aditivas.
- Variable nueva en el `.env`: `YAKO_SUPERADMINS`, los usuarios que administran Yako. Sin valor, nadie entra.

| Entrega               | Qué incluye                                                  | Necesita                               |
| --------------------- | ------------------------------------------------------------ | -------------------------------------- |
| A. Acceso y academias | Entrada con passkey, registro de cambios, Inicio y Academias | Nada: sirve desde ya                   |
| B. Retos e insignias  | Biblioteca, semanas, posiciones, sorpresa y puntos           | A                                      |
| C. Familias que pagan | Plan, pagos, rechazos, referidos, regalar días               | Entrega 3 de familias (planes y Nequi) |

Cada entrega es API y después panel, un PR por parte. B va antes de la entrega 2 de familias (racha y retos).

## Verificación

- Administración: quien dirige una academia no entra ni por el panel ni por la API; tampoco un administrador sin passkey. Ninguna respuesta trae nombres o cifras de niños.
- Catálogo: al pasar las insignias a la base, cada niño queda con las mismas que tenía. Cambiar, archivar o programar no quita ninguna ni baja puntos o niveles, y el tope del 20 % se respeta.
- La condición de una insignia sorpresa no sale en ninguna respuesta a la familia antes de ganarla.
- En una academia, un niño sin plan recibe el reto de la semana y no puede marcar los de su posición, tampoco por la API. Dos niños iguales, uno con plan y otro sin, quedan con los mismos puntos de ranking.
- Una semana sin programar, un niño sin posición y un cambio de posición a mitad de semana.
- Todas las pruebas de los dos repositorios. Antes de fusionar migraciones, dump de producción y huella antes y después.
