# Yako para familias: venta directa a padres y jugadores

> Aprobado el 30 de diciembre de 2026. **Nada de esto está construido.** Sigue la entrega 0: el diseño en el lienzo.
> Relacionado con: [`yako-saas-producto.md`](yako-saas-producto.md), [`yako-saas-plan.md`](yako-saas-plan.md) (sección 3r) y [`yako-comunidad.md`](yako-comunidad.md).

## Contexto

Vender solo a academias es lento y hay competencia. La idea es venderle también al padre que quiere llevar el avance de su hijo. Ese padre invita a otros con un código, el equipo se llena, y la academia termina llegando porque sus familias ya usan Yako.

**Conclusión: es viable y conviene hacerlo en la misma app.** Lo más costoso ya existe: registro en vivo, uso sin señal, unir lo que anotan dos personas, niveles, insignias, avisos y portal de familias. Lo nuevo es el equipo sin academia, el código, la racha, los planes y el paso a una academia. Lo que hay que resolver antes de cobrar es **Wompi** y la **revisión legal** sobre datos de niños de otras familias.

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

- **30 días gratis con todo abierto**; después, plan. Por defecto, **Jugador $9.900** y **Equipo $19.900** al mes; por año, $79.900 y $159.900.
- Los días gratis y todos los precios **se cambian desde el `.env`**, como hoy los de las academias.
- Descuento cada mes por cada persona que entró con su código **y compró**. En el perfil se ve cuántos se registraron y cuántos compraron.
- **La racha es deportiva, no de uso de la app.** Descansar también cuenta, y se puede marcar toda la semana en un solo día.
- **Cuando la academia se une, pagan los dos:** la academia por sus niños, y la familia sigue con su plan, con descuento, por las funciones premium.
- El dueño del equipo anota a los demás niños como los conozca: dorsal y nombre, sin foto. Al entrar con el código, cada familia escoge a su hijo, completa sus datos y autoriza.

## Cómo funciona

**1. Empezar.** El padre crea su equipo en yako.futbol: nombre, formato y su hijo. No necesita academia.

**2. Los dos planes**

|                                 | Jugador                                                 | Equipo                             |
| ------------------------------- | ------------------------------------------------------- | ---------------------------------- |
| Anota                           | Lo de su hijo y el marcador                             | Lo de todos                        |
| Ve                              | Lo de su hijo, lo haya anotado quien sea, y el marcador | Todo el equipo                     |
| Comparte el código y hace match | Sí                                                      | Sí                                 |
| Racha, retos, nivel e insignias | De su hijo                                              | De su hijo; del equipo, las cifras |

- El plan es por niño y cubre a sus dos acudientes.
- Un equipo puede tener varios padres con plan Equipo.

**3. El código.** Se comparte por WhatsApp. Quien lo recibe escoge plan y cuál es su hijo. **El dueño confirma** que sí es la familia de ese niño: sin eso, cualquiera con el código vería datos de un menor. El código se puede cambiar o apagar.

**4. El match.** Todos anotan sobre el mismo partido del equipo:

- Lo igual en menos de 1 minuto se une solo, la regla de `src/eventos/repetidos.ts`.
- Al terminar sale una pantalla tipo Panini: **«Coinciden 6 · Solo tú 2 · Solo Diana 3»**, y se suma lo que falte con un toque. Con plan Jugador solo compara lo de su hijo y los goles del marcador.
- Si dos padres ya habían creado el mismo equipo por separado, el match empareja niños y partidos («¿Es el mismo?») y copia lo que falta. No borra nada.

**5. La racha deportiva**

- La familia arma la semana: qué días entrena y cuáles descansa.
- Cada día queda como **Entrené, Jugué, Descansé** o **Hice el reto**. En un día de descanso, descansar suma.
- Se rompe solo si un día de entreno pasa sin cumplir y sin comodín. Hay **2 comodines al mes**. Enfermedad o lesión **pausan** la racha.
- Los últimos 7 días se pueden marcar después: entrar solo el domingo funciona.
- Mínimo un día de descanso por semana. Un solo recordatorio semanal, sin mensajes de «vas a perder tu racha».
- Lo marca el padre o el niño, y se nota que lo marcó la familia.

**6. Retos, insignias y niveles**

- Retos cortos cada semana (técnica, pase, hábitos) e insignias de racha de 7, 30, 100 y 365 días. Los retos salen **según la posición del niño** y los administra Yako desde el panel (punto 9).
- Los cinco niveles, de Promesa a Leyenda, usan la fórmula actual con los entrenamientos marcados por la familia, más los puntos de retos e insignias (punto 9).
- En una academia, la racha de casa da insignias pero **no suma puntos ni cambia el ranking**: allá el entrenador es quien toma lista. Una insignia de racha creada en la administración tampoco da puntos allá.

**7. Gratis, planes y referidos** (los descuentos por referido, por validar)

- **30 días con todo abierto**, sin tarjeta: unos 4 partidos. Una vez por niño.
- Al terminar, **lo suyo se sigue viendo y se puede descargar**; para anotar más, escoge plan. Nunca se borra ni se esconde la historia del niño.
- **10 % de descuento por cada referido que esté pagando, hasta 50 %.** Si deja de pagar, ese descuento termina.
- En el perfil: «12 se registraron · 4 compraron · tu descuento: 40 %», sin mostrar quién no compró.

**8. La academia se une: pagan los dos**

La regla para que nadie sienta que paga dos veces: **la academia paga por lo que pasa en la academia; la familia, por lo que el niño hace por fuera y por llevar su historia.**

| Incluido por la academia (la familia no paga) | **Yako Plus** (lo paga la familia)                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Partidos, cifras y ficha de su hijo           | **Racha deportiva** y armar la semana                                                      |
| Asistencia a los entrenos de la academia      | **Entrenos por fuera**: en casa, en el parque, con otro profe                              |
| Nivel, insignias de la academia y muro        | **Retos** semanales y sus insignias                                                        |
| Registrar partidos si el entrenador lo escoge | **Sus apuntes** del partido de su hijo, solo para la familia; el entrenador puede sumarlos |
| Avisos, pagos y comunicados                   | **Historia completa**: academia, equipo de barrio y años anteriores en un solo perfil      |
| Consultas a la IA de hoy                      | **Resumen del mes con IA** y álbum de la temporada para descargar                          |

- **Precio de Plus con academia: $4.900 al mes o $39.900 al año**, la mitad del plan Jugador. Baja solo el día que la academia se une, y lo ya pagado se abona.
- **Se le ofrece a todas las familias de la academia**, no solo a las que ya pagaban, con los mismos 30 días gratis. Ahí está el ingreso nuevo.
- Quien tenía plan **Equipo** pasa a Plus en el equipo de la academia: allá lo de todos lo lleva el entrenador y cada familia ve lo suyo. Si tiene otro equipo por fuera, lo conserva con su plan.
- Los descuentos no se suman: vale el mayor entre el de academia y el de referidos.
- Si la academia se va o el niño se retira, la familia vuelve al plan Jugador si quiere, con toda su historia.

Tres límites que no se cruzan:

1. **No quitar nada de lo que hoy ven gratis** las familias de una academia. A la academia se le vende «todo incluido»; si su familia encuentra cobros en lo básico, la que se queja es la academia. Por eso los entrenos **de la academia** siguen incluidos y los premium son los de por fuera.
2. **Pagar nunca da puntos ni sube de nivel.** Un niño sin Plus compite igual.
3. **La academia lo sabe antes de unirse** y puede pedir que no se ofrezca Plus dentro de sus avisos.

**Cómo entra la academia**

- Botón **«Invita a tu academia»**: un mensaje listo para WhatsApp con cuántas familias la usan, sin datos de niños.
- La dirección recibe el equipo, empareja a los niños con los suyos y aprueba. Pasa lo de los niños cuya familia da permiso; lo demás queda como «Gol del equipo».
- Los datos **se copian con su origen marcado**. Lo de la familia queda intacto, y los partidos traídos no cambian el ranking de la academia.
- El argumento para el padre: «si tu academia entra, tu plan baja a la mitad y además ves lo que anota el entrenador».

**9. La administración de Yako (superadministrador)**

Un área del panel solo para quien maneja Yako, aparte de las academias, con cinco secciones: Inicio, Retos, Insignias, Academias y Familias.

_Retos_

- Hay una **biblioteca**: cada reto tiene nombre, cómo se hace, posición (todos, arqueros, defensas, medios o delanteros, una o varias), edad, y una meta en repeticiones, minutos, días o una sola vez.
- Se programan por **semana**: un **reto de la semana** destacado para todos, uno por posición y, si se quiere, una insignia sorpresa. Se puede dejar listo varias semanas adelante.
- Si algo queda sin escoger, Yako repite uno de la biblioteca que haga más tiempo no sale. Una semana nunca sale vacía.
- La semana que ya empezó no se cambia: los niños llevan avance.
- Un niño sin posición recibe el reto de la semana y los de «todos».

_Insignias_

- Se crean escogiendo **qué se cuenta** (goles, asistencias, atajadas, recuperaciones, bloqueos, regates, pases, partidos sin recibir gol, días de racha o retos cumplidos), cuántos, en cuánto tiempo y para qué posición. Solo se ofrece lo que Yako ya mide. Una cuenta nueva sí necesita código.
- **Sorpresa:** la familia solo ve «Hay una insignia sorpresa esta semana» hasta que el niño la gana. La API no manda la condición a la familia.
- Antes de guardar se ve cuántos niños la habrían ganado el mes pasado, para no hacerla ni imposible ni regalada.
- Las insignias de hoy pasan al catálogo tal como están. **Cambiar o archivar una nunca le quita la insignia a quien ya la ganó**, y la regla nueva cuenta desde ese día.
- Las que existen hoy empiezan en 0 puntos, como están; si se les pone un valor, cuenta para las que se ganen desde ese día.

_Puntos_

- **Cada reto e insignia tiene sus puntos, y suman para subir de nivel.** Por defecto 10 un reto, 20 el reto de la semana y 30 una insignia (un entrenamiento vale 10). Se cambian al crearlos.
- Los puntos quedan guardados con lo ganado: cambiar el valor después no le sube ni le baja a quien ya lo ganó.
- **Tope:** los retos y las insignias pueden aportar hasta el 20 % de los puntos de la temporada. Así ayudan a llegar a Leyenda, pero no reemplazan entrenar y jugar. Es el mismo mecanismo del tope de las acciones (`topeAcciones`).
- **En una academia** las insignias de partido suman para todos y cuentan en el ranking, porque salen de lo que anotó el entrenador o quien él designó. Si los retos, que marca la familia, también suman allá está **por decidir** (ver «Tres límites», punto 2).
- En las academias, las insignias de partidos nuevas aplican para todos los niños; los retos y la racha son de Plus.

_Academias y familias_

- **Academias:** registradas, niños activos, estado de la cuenta, lo que pagan, última vez que la usaron. Desde ahí se registra un pago, se dan más días y se cambia el precio, lo que hoy se hace con `/facturacion` en el chat interno, que sigue funcionando.
- **Familias:** plan, estado, próximo pago, rechazos y referidos. Se le pueden regalar días o cancelar el plan.
- **No muestra nombres, cifras ni fotos de niños.** Solo cantidades, y los datos de quien dirige o paga.

_Acceso_

- El primer administrador se define en el servidor (`YAKO_SUPERADMINS`), no desde el panel. Ese administrador puede agregar a otros.
- Se entra con la sesión de Yako y **siempre con huella o rostro (passkey)**. Sin eso, las rutas `/api/v1/admin/*` no responden, aunque la persona dirija una academia.
- Queda registro de quién cambió qué y cuándo.

## Las cuentas

- La comisión publicada de Wompi es [2,65 % + $700 más IVA](https://www.enter.co/?p=587327), por confirmar con ellos. De $9.900 mensuales se van unos $1.150 (12 %); de $79.900 anuales, unos $3.350 (4 %). Por eso conviene empujar el pago anual.
- 100 planes Jugador y 20 Equipo suman $1.388.000 al mes, cerca de $1.244.000 después de la comisión y antes de impuestos y referidos. Es lo que dejan unos 500 niños de academias a $2.500.
- **Con los dos ingresos**, en una academia de 100 niños:

|                                      | Academia | Familias | Total al mes |
| ------------------------------------ | -------- | -------- | ------------ |
| Antes: 5 familias con plan Jugador   | —        | $49.500  | $49.500      |
| Se une y las familias dejan de pagar | $250.000 | —        | $250.000     |
| Se une y 5 siguen con Plus           | $250.000 | $24.500  | $274.500     |
| Se une y 20 toman Plus               | $250.000 | $98.000  | **$348.000** |

- Son escenarios, no pronósticos: cuántas toman Plus se mide en el piloto. De $4.900 mensuales, la comisión se lleva unos $990 (20 %); del pago anual, unos $2.100 (5 %). **Plus con academia conviene venderlo por año.**
- Más adelante se le puede dar a la academia una parte de cada Plus para que lo promueva, como el reparto 60/40 que ya existe. No va al inicio: primero hay que ver si se vende solo.

### Lo que se cambia desde el `.env`

Con estos valores por defecto si la variable no está, igual que `YAKO_PRECIO_POR_NINO` y `YAKO_DIAS_PRUEBA` en `src/config/env.schema.ts`. Van aparte de los de academias: cambiar uno no mueve el otro.

| Variable                                             | Por defecto      |
| ---------------------------------------------------- | ---------------- |
| `YAKO_FAMILIA_DIAS_GRATIS`                           | 30               |
| `YAKO_JUGADOR_MES` / `YAKO_JUGADOR_ANIO`             | 9900 / 79900     |
| `YAKO_EQUIPO_MES` / `YAKO_EQUIPO_ANIO`               | 19900 / 159900   |
| `YAKO_PLUS_MES` / `YAKO_PLUS_ANIO` (con academia)    | 4900 / 39900     |
| `YAKO_REFERIDO_DESCUENTO` / `YAKO_REFERIDO_TOPE` (%) | 10 / 50          |
| `YAKO_SUPERADMINS` (usuarios que administran Yako)   | sin valor: nadie |

- Las páginas y pantallas leen el valor de la API: ningún precio queda escrito en el panel.
- **Un cambio vale para compras nuevas y para la siguiente renovación, con aviso previo.** Lo ya pagado no cambia, y quien está en sus días gratis conserva la fecha que se le dijo.

## Riesgos

1. **Datos de niños de otras familias.** La ley exceptúa lo de uso solo doméstico, pero al compartirse con otros probablemente ya no aplica. Hace falta que un abogado lo apruebe **antes de abrirlo al público**. Mientras tanto: sin foto ni fecha de nacimiento, visible solo dentro del equipo, y cualquier familia puede pedir que quiten a su hijo.
2. **Wompi:** sin cuenta verificada no se cobra. Tiene que estar lista antes de abrir al público: los 30 días gratis no dan más margen. También hay que ver con el contador el IVA y la factura electrónica.
3. **Equipos con un solo padre:** el código no sirve si nadie más entra. Por eso el plan Jugador debe valer la pena solo.
4. **Molestar a las academias:** no se usan su escudo ni se dice que son clientes. El tono es «tus familias ya la usan».
5. **Que parezca doble cobro:** se evita con la tabla de arriba y mostrando en el perfil «Esto lo incluye tu academia» y «Esto es de tu Plus».
6. **Presión sobre el niño:** sin ranking entre niños en estos equipos; los demás ven cifras, no puntos.

## Construcción

**Un equipo de familias es una fila de `academias` con `tipo = 'familia'`.** Así partidos, eventos, niveles, muro, avisos y uso sin señal funcionan sin copiarlos. Lo delicado es que nunca entre donde no toca: facturación, retención, cobros, torneos, WhatsApp de academias y tareas diarias. Se filtra en un solo punto y se prueba uno por uno.

Se reutiliza:

- `src/eventos/repetidos.ts` (`buscarRepetido`) para el match.
- `src/api/partido-vivo.service.ts` (`exigirRegistrador`): se agrega el permiso por plan; `components/vivo/` y `lib/vivo.ts` en el panel.
- `src/insignias/logros.ts`, `puntos.ts` y `niveles.ts`; el catálogo de insignias y los retos pasan a la base (punto 9), cargados con lo que hoy está en el código.
- `src/api/plantilla.service.ts` y `components/plantilla/es-el-mismo.tsx` para emparejar niños.
- `src/auth/alta-academia.service.ts` como modelo del registro confirmado por chat, y las autorizaciones que ya existen en `src/privacidad/`.

Las migraciones son **solo aditivas** (desde `0073`) y no tocan los datos actuales. Las familias de una academia conservan gratis todo lo que ven hoy.

El plan de la familia va en su propia tabla, **por niño y no por academia**, y no toca `facturas` ni `cuentas_academia`. Un solo servicio responde qué tiene cada niño (incluido, Plus, prueba o plan) y tanto la API como las pantallas le preguntan a él.

| Entrega               | Qué incluye                                                                                             | Se publica                          |
| --------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 0. Documento y diseño | `docs/yako-familias.md` y pantallas en el lienzo                                                        | No tiene código                     |
| 1. Equipo de familias | Crear equipo, código, confirmar al hijo, anotar por plan y match                                        | Piloto cerrado                      |
| 2a. Administración    | Acceso de superadministrador, retos por semana y posición, insignias, lista de academias y de familias  | Solo Yako                           |
| 2b. Racha y retos     | Semana, comodines, retos e insignias nuevas                                                             | Piloto cerrado                      |
| 3. Planes             | 30 días gratis, referidos, cobro con Wompi, página `/familias` y pagos de familias en la administración | Abierto, con abogado y Wompi listos |
| 4. Paso a la academia | Invitarla, emparejar, copiar, bajar el precio y ofrecer Plus a sus familias                             | Abierto                             |

Cada entrega es API y después panel, un PR por parte.

**Piloto antes de la entrega 3:** 3 o 4 equipos y unas 25 familias, empezando por conocidos. Dura 60 días y es gratis para ellas: en el piloto todavía no se cobra. Seguimos si al final la mitad anotó al menos 4 partidos, cada equipo tiene 3 familias o más, y al menos 1 de cada 5 dice que pagaría. Si no, ajustamos antes de gastar en cobros.

## Verificación

- Un equipo de familias no aparece en facturas, retención, torneos ni tareas diarias.
- Con plan Jugador no se ven datos de otro niño, tampoco pidiéndolos directo a la API. Sin confirmación del dueño no se ve nada.
- Match con dos personas, sin señal y con dos equipos creados por separado: ni goles repetidos ni perdidos.
- Racha: descanso, comodín, lesión, marcar 7 días atrás y cambio de mes.
- Paso a la academia: repetirlo no duplica y los datos de la familia quedan idénticos.
- Familia de academia sin Plus: ve exactamente lo mismo que hoy, y su nivel es igual con o sin Plus.
- Al unirse la academia baja el precio y se abona lo pagado; al salir, vuelve sin perder la racha ni la historia.
- Cambiar cada valor en el `.env` se refleja en la API y en las pantallas, sin mover lo ya pagado ni los días gratis en curso.
- Referidos y cobros: pago repetido, rechazado y cancelado en el ambiente de pruebas de Wompi.
- Administración: quien dirige una academia no entra ni por el panel ni por la API; tampoco un administrador sin passkey. Ninguna respuesta trae nombres o cifras de niños.
- Catálogo: al pasar las insignias a la base, cada niño queda con las mismas que tenía. Cambiar, archivar o programar no quita ninguna ni baja puntos o niveles, y el tope del 20 % se respeta.
- La condición de una insignia sorpresa no sale en ninguna respuesta a la familia antes de ganarla.
- Una semana sin programar, un niño sin posición y un cambio de posición a mitad de semana.
- Todas las pruebas de los dos repositorios. Antes de fusionar migraciones, dump de producción y huella antes y después.
