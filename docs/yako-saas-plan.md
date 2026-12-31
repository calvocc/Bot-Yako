# Yako SaaS: versión final del plan de trabajo

> Definición de producto: [`yako-saas-producto.md`](yako-saas-producto.md).

## Contexto

La definición de producto establece el SaaS: cobro por niño activo, mes vencido, sin plan gratis, cobros a familias, retención y campeonatos con organizadores aliados. Este plan compara esa definición con lo que hay hoy en el código y fija el orden de trabajo. **Reemplaza** el plan anterior de "planes gratis, academia y pro con límites": ya no hay planes ni límites por función. Todo está incluido y se cobra por los niños activos del mes.

Decisiones que siguen vigentes:

- Colombia y Wompi (PSE, Nequi, tarjeta).
- Panel en Next.js que consume la API de Yako (NestJS), nunca la base directo. Vive en su propio repositorio: calvocc/yako-panel (sección 3g).
- Postgres portable: nada de Supabase Auth, Storage ni PostgREST en código nuevo. El código no usa nada de Supabase, y desde el 31 de diciembre de 2026 la base de producción está en Dokploy (`yako-db`), con copias a R2 cada 6 horas (`docs/despliegue.md`).

## Estado al 30 de diciembre de 2026: qué está listo y qué falta

### Listo (fusionado en `main`)

| Entrega                                                             | PR                                                                                   | Qué trae                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Migraciones      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Fase 1A, sprint 1: niños activos por academia                       | calvocc/Bot-Yako#69                                                                  | Persona por academia, estado activo o inactivo, inactivación programada al cierre del mes, historial de cambios, `/ninos`                                                                                                                                                                                                                                                                                                                                                                               | 0024, 0025       |
| Fase 1A, sprint 2: facturación de Yako a la academia                | calvocc/Bot-Yako#70                                                                  | Cuentas de academia (gracia, al día, vencida, solo lectura, exenta), factura mensual con detalle por niño, `/facturacion`, pago manual, avisos a los admins, tarea diaria `POST /tareas/diarias`                                                                                                                                                                                                                                                                                                        | 0026             |
| Fase 1B, entrega 1: mensualidades a las familias                    | calvocc/Bot-Yako#71                                                                  | `/cobros`, `/cartera`, `/mispagos`, valor por equipo, becas y descuentos, pronto pago, abonos, pago manual                                                                                                                                                                                                                                                                                                                                                                                              | 0027             |
| Fase 1B, entrega 2a                                                 | calvocc/Bot-Yako#72                                                                  | Cobros puntuales, fecha real del pago, anular o corregir una mensualidad, recordatorios                                                                                                                                                                                                                                                                                                                                                                                                                 | 0028             |
| Fase 1B, entrega 2b                                                 | calvocc/Bot-Yako#73                                                                  | Valor de Yako en la mensualidad, comprobante y paz y salvo en PDF, "suele pagar tarde" en la cartera                                                                                                                                                                                                                                                                                                                                                                                                    | 0029             |
| Fase 2: diseño del panel aprobado y plan                            | calvocc/Bot-Yako#74                                                                  | Diseño del panel (escritorio, celular, modo claro, padres, acceso y API) y este plan actualizado                                                                                                                                                                                                                                                                                                                                                                                                        | —                |
| Estadísticas y carga en vivo                                        | calvocc/Bot-Yako#75                                                                  | Nota por posición con bonos colectivos, bloqueos y salidas del arquero, atajos al cargar goles y atajadas, ajustes en los PDF, Carta MVP en PNG                                                                                                                                                                                                                                                                                                                                                         | 0030, 0031       |
| Carga en vivo rápida                                                | calvocc/Bot-Yako#76                                                                  | Caché en memoria (Redis opcional), guardado optimista en cola por partido, menos consultas por toque                                                                                                                                                                                                                                                                                                                                                                                                    | —                |
| Fase 1A cerrada: duplicados y alerta de cambios                     | calvocc/Bot-Yako#77                                                                  | Duplicados por nombre y fecha de nacimiento con fusión (cobra una sola vez), alerta interna por cambios de estado repetidos                                                                                                                                                                                                                                                                                                                                                                             | 0032             |
| Fase 2, entrega 1: API base del panel                               | calvocc/Bot-Yako#78                                                                  | Sesiones, permisos, equipos, directorio y ficha de niños, acudientes, sedes, categorías, asistencia, cartera                                                                                                                                                                                                                                                                                                                                                                                            | 0033             |
| Fase 2: API completa del panel                                      | calvocc/Bot-Yako#79                                                                  | Activar, inactivar, duplicados, fusión e historial de niños; estadísticas, alertas y entrenamientos (objetivos y ejercicios); cobros, pagos, comprobante y paz y salvo; facturación Yako; entrenadores; comunicados; invitados; portal de familias `/familia/*`; OpenAPI                                                                                                                                                                                                                                | 0034             |
| Invitados desde el bot                                              | calvocc/Bot-Yako#80                                                                  | `/invitado`: enlaces temporales de solo lectura a un equipo (1 a 7 días)                                                                                                                                                                                                                                                                                                                                                                                                                                | —                |
| IA a nivel academia                                                 | calvocc/Bot-Yako#81                                                                  | `/academia` y `POST /academias/:id/ia/preguntar`: resumen, comparar equipos, alertas, cartera y actividad de entrenadores, con alias para menores                                                                                                                                                                                                                                                                                                                                                       | 0035             |
| Fase 2, entrega 3: panel en Next.js                                 | calvocc/Bot-Yako#82, #83                                                             | Panel en calvocc/yako-panel: Equipos, Niños (ficha y acudientes), Asistencia, Cartera y Sedes; publicado en Dokploy con despliegue automático                                                                                                                                                                                                                                                                                                                                                           | —                |
| Fase 2, entrega 2: ingreso sin contraseña (Telegram y Passkeys)     | calvocc/Bot-Yako#85, calvocc/yako-panel#1                                            | Ingreso por Telegram (`/start login_<codigo>` con confirmación por botón, QR y polling), passkeys WebAuthn (huella / Face ID, registro, ingreso discoverable y pantalla `Acceso y huella`), cambio de cara y base lista para conectar el webhook de WhatsApp                                                                                                                                                                                                                                            | 0036             |
| Fase 2, entrega 4: modernización UI del panel                       | calvocc/yako-panel#2                                                                 | Migración a Tailwind CSS v4, librería UI reutilizable, gráficos interactivos, skeletons de carga, imágenes WebP y cabeceras CSP                                                                                                                                                                                                                                                                                                                                                                         | —                |
| Fase 2, entrega 5: operación deportiva e invitados                  | calvocc/yako-panel#3                                                                 | Inicio del director, Niños completo (estados, duplicados y fusión, historial), Equipos completo (carrusel, estadísticas, alertas, entrenamientos con objetivos/ejercicios, enlaces de invitados) y vista pública `/invitado`                                                                                                                                                                                                                                                                            | —                |
| Fase 2, entrega 6: administración, cobros e IA                      | calvocc/Bot-Yako#87, calvocc/yako-panel#4                                            | Endpoint de cuentas por niño; Configurar cobros, pagos manuales, anulación/reemisión y PDFs vía BFF (comprobante y paz y salvo); Facturación Yako; Sedes y entrenadores; Comunicados; Asistente IA de la academia                                                                                                                                                                                                                                                                                       | —                |
| Fase 2, entrega 7: portal de padres y cambio de cara                | calvocc/yako-panel#5                                                                 | Ingreso de familias (cookie 90 días), selector de perfil para cuentas duales, cambio de cara `Academia ↔ Familia`, portal completo `/familia` (Inicio, Ficha del hijo con foto autorizada Ley 1581, Pagos, Mensajes y Seguridad)                                                                                                                                                                                                                                                                        | —                |
| Fase 2, cierre: alineación visual al diseño aprobado                | calvocc/yako-panel#6, #7, #8                                                         | Ilustraciones WebP del artifact, componente `Drawer`, Inicio editorial con hero de partido y "El mes en cifras", Niños Lista/Cuadrícula + drawer, Equipos con carrusel de 3 cartas inclinadas y franjas de cancha, Asistencia + Alertas con anillo SVG, Cartera con marcador de dígitos + drawer BFF, Cobros con switches píldora + vista previa sticky, Facturación con balón + acordeón inline BFF, Comunicados con vista previa en chat, Sedes por categoría y Portal de Familias horizontal + móvil | —                |
| Fase 3A: motor de riesgo, semáforo y API de retención               | calvocc/Bot-Yako#90                                                                  | Motor híbrido de riesgo familiar (0–100 en 4 pilares + overrides), agrupación familiar Union-Find, semáforo diario (`POST /tareas/diarias`) con avisos al director por Telegram, API `/retencion/*`, bloque en `/alertas` y semáforo anonimizado para la IA de academia                                                                                                                                                                                                                                 | 0037             |
| Fase 3B: encuestas, voz del niño, salida y Ley 1581                 | calvocc/Bot-Yako#91                                                                  | Reglas puras de encuestas/enfriamientos/límites, consentimiento Ley 1581 (`autorizaciones_acudiente`), bus de eventos de dominio (voz del niño tras entrenar, pocos/cero minutos tras partido y encuesta de salida al retirar), respuestas de 1 toque en Telegram (`enc`, `sal`, `aut`), API `/familia/*` (autorización, preguntas y encuesta de salida) y tracking silencioso `actividad_familia`                                                                                                      | —                |
| Fase 3C: panel de Retención y encuestas en Portal de padres         | calvocc/yako-panel#9                                                                 | Sección Retención (`/a/[academiaId]/retencion`) con marcador 🔴/🟡/🟢/Salida prog., alertas estructurales, pestañas Familias/Tendencias/Configuración y Drawer lateral con "Hablé con la familia"; pulso en Inicio; bloque familiar en Drawer de Niños; tarjetas de preguntas 1 toque, encuesta de salida y switch Ley 1581 en `/familia`                                                                                                                                                               | —                |
| Fase 4A-1: modelo de campeonatos, formato y API pasos 1-3           | calvocc/Bot-Yako#95                                                                  | 18 tablas de campeonatos con RLS + columnas aditivas en `partidos`, motor puro de formato (liga, copas, llaves con _byes_, sugerencia, sorteo, plantillas) y API completa de pasos 1, 2, 3, códigos, plantillas e invitación pública sin login                                                                                                                                                                                                                                                          | 0038             |
| Fase 4A-2 a 4A-4: calendario, resultados, tablas y pantallas        | calvocc/Bot-Yako#96, #98, #101, #104; calvocc/yako-panel#10, #11, #13, #18, #20, #22 | Calendario editable con días de juego y 2 fechas/día, partidos agendados en cada equipo, `/torneo`, planillas automáticas al cerrar partido, cola de aprobación con `FOR UPDATE`, reclamos (48h), `/torneoaprobar`, tabla/goleadores/valla/figura, acciones en lote y pasos 1–4 rediseñados en el panel                                                                                                                                                                                                 | 0039, 0040, 0042 |
| Fase 4B: llaves en vivo, cierre de grupos y fases editables         | calvocc/Bot-Yako#99; calvocc/yako-panel#14                                           | Cierre de grupos con mejores siguientes, fases de llaves editables tras publicar, penales y gol de visitante, avance automático a siguiente ronda y 3.º puesto, protección de reclamos y cuadro de llaves en vivo en el panel                                                                                                                                                                                                                                                                           | —                |
| Fase 4C: academia invitada, prueba 30d y activar Yako               | calvocc/Bot-Yako#100; calvocc/yako-panel#17                                          | Estado `invitada`, ciclo puro (`prueba_completa` 30d → `plan_invitado` → `cierre` 30d → `historial`), tope semanal de IA (5/sem), banner y vistas de muestra `EJEMPLO`, activación con `POST /academias/:id/activar-yako` y trazabilidad de referidos (`torneo_referidos`)                                                                                                                                                                                                                              | 0041             |
| Fase 4D: organizadores aliados, créditos y comprobante PDF          | calvocc/Bot-Yako#102, #103; calvocc/yako-panel#21                                    | Cuentas de organizador aliado, cobro por torneo y regla de torneo gratis configurables desde `.env`, acreditación y canje/devolución de créditos, comprobante PDF de abonos de inscripción y cara completa `/o/[organizadorId]`                                                                                                                                                                                                                                                                         | 0043             |
| Fase 4E: página pública del torneo (Ley 1581) y avisos familias     | calvocc/Bot-Yako#105, #106; calvocc/yako-panel#23                                    | Página pública sin login (`/torneos/[slug]`) con privacidad Ley 1581 (nombres cortos o solo equipos), sección Campeonatos en `/familia`, avisos a familias al publicar calendario/aprobar resultados y recordatorio diario >48h                                                                                                                                                                                                                                                                         | 0044             |
| Gestión de entrenadores y personal del staff                        | calvocc/Bot-Yako#107; calvocc/yako-panel#24                                          | Ficha de personal por academia con matriz personalizable de 12 permisos por módulo + 5 perfiles rápidos, acceso a todos o equipos puntuales, activación por enlace web (`/personal/invitacion/[token]`) o `/unirme`, sección `Personal`, accesos rápidos desde Sedes/Equipos y retrocompatibilidad con `usuarios_equipos`                                                                                                                                                                               | 0045             |
| Temporadas con datos reales en API y panel                          | calvocc/Bot-Yako#108; calvocc/yako-panel#25                                          | `temporadasDisponibles` calculadas desde partidos cerrados reales en equipo, familia y `GET /academias/:id/temporadas`, eliminando listas fijas de años vacíos en Equipos, Invitado, IA y Ficha del hijo                                                                                                                                                                                                                                                                                                | —                |
| Privacidad y Ley 1581 completa en producto                          | calvocc/Bot-Yako#109; calvocc/yako-panel#27                                          | Páginas públicas `/privacidad` y `/terminos`, consentimiento 1 toque en onboarding (`/invitarjugador` → `/unirme`), comando `/privacidad`, exportación JSON de datos (`/api/familia/datos/exportar`), radicación de solicitudes Habeas Data (`YKP-XXXXXX`, plazo 15 días hábiles) y gestión del director con anonimización segura preservando integridad histórica                                                                                                                                      | 0046             |
| Aviso de invitaciones a torneos en el panel                         | calvocc/Bot-Yako#113; calvocc/yako-panel#30                                          | La academia invitada ve en Inicio, en Campeonatos y en el menú (con contador) las invitaciones de otros organizadores que debe responder o en las que falta elegir el equipo de Yako (`GET /academias/:academiaId/torneos/invitaciones`, solo lectura). La página de la invitación ya no preselecciona un equipo de otra categoría                                                                                                                                                                      | —                |
| Torneo desde una plantilla guardada                                 | calvocc/Bot-Yako#114; calvocc/yako-panel#31                                          | En el Paso 1 se elige una plantilla propia (`desdePlantillaId`); el torneo la guarda en `torneos.plantilla_id` y cada categoría sin formato arranca el Paso 3 con ella preseleccionada (chip «DEL TORNEO»). Sin escribir fases al crear; el uso se cuenta al aplicarla                                                                                                                                                                                                                                  | 0047             |
| Pestaña Partidos en `/invitado`                                     | calvocc/yako-panel#32                                                                | Vista pública del equipo invitado con pestaña Partidos, ficha completa y descarga de PDF                                                                                                                                                                                                                                                                                                                                                                                                                | —                |
| Fotos de menores en almacenamiento privado                          | calvocc/Bot-Yako#115; calvocc/yako-panel#33                                          | Subida directa desde galería/cámara y `/editarjugador` a Cloudflare R2 privado, con limpieza automática al reemplazar/revocar/anonimizar                                                                                                                                                                                                                                                                                                                                                                | —                |
| Pagos al personal                                                   | calvocc/Bot-Yako#116; calvocc/yako-panel#34                                          | Esquemas de pago (fijo/actividad/mixto), pre-liquidación automática, ajustes, desembolsos con comprobante PDF (`EGR-XXXX`), balance mensual y vista «Mis pagos»                                                                                                                                                                                                                                                                                                                                         | 0048             |
| Niveles e insignias para jugadores                                  | calvocc/Bot-Yako#118, #120, #122; calvocc/yako-panel#35, #36                         | 5 niveles por temporada con nombres de fútbol, insignias y lista del equipo con privacidad; el director decide cuánto suma cada cosa (sección 3l)                                                                                                                                                                                                                                                                                                                                                       | 0049, 0050, 0051 |
| Crear partidos con IA en el bot                                     | calvocc/Bot-Yako#119                                                                 | «partido el sábado contra Halcones, 2 tiempos de 25»: lee los datos, pregunta solo lo que falta y confirma antes de guardar                                                                                                                                                                                                                                                                                                                                                                             | —                |
| Vista del jugador (`/jugador`)                                      | calvocc/Bot-Yako#123; calvocc/yako-panel#37                                          | Acceso propio del niño por enlace/QR autorizado por el acudiente: ficha estilo Carta MVP, sus partidos, sus entrenos y su nivel, sin ver pagos ni datos de adultos (sección 3m)                                                                                                                                                                                                                                                                                                                         | 0052             |
| Comunidad, entrega 1: el muro del equipo                            | calvocc/Bot-Yako#127; calvocc/yako-panel#38                                          | Muro por equipo y por niño que se publica solo (partidos, niveles e insignias), autorización del acudiente por panel o firmada en la matrícula, reacciones y pestaña MURO para la familia, el niño y la academia                                                                                                                                                                                                                                                                                        | 0053, 0054       |
| Comunidad, entrega 2: fotos y denuncias                             | calvocc/Bot-Yako#128; calvocc/yako-panel#39                                          | Fotos por partido subidas por el entrenador y las familias, con permiso aparte del acudiente (`foto_comunidad`) y marcado de los niños que salen; denuncias que ocultan la foto de inmediato, bandeja de la academia, reincidencia y casos graves con revisión de Yako                                                                                                                                                                                                                                  | 0055             |
| Comunidad, entrega 3: familiares invitados                          | calvocc/Bot-Yako#131; calvocc/yako-panel#40                                          | Hasta 6 familiares por niño, invitados por sus acudientes con un enlace de un solo uso; ven a su niño, el marcador y las fotos del equipo, sin nombres de otros niños                                                                                                                                                                                                                                                                                                                                   | 0056             |
| Comunidad: reacciones con número y menos espera                     | calvocc/Bot-Yako#132, #133; calvocc/yako-panel#41, #42                               | Cuántas personas pusieron cada reacción, en publicaciones y fotos, con un salto al reaccionar; menos viajes a la base en cada pedido                                                                                                                                                                                                                                                                                                                                                                    | —                |
| Comunidad, entrega 4: avisos de la familia y del niño               | calvocc/Bot-Yako#134; calvocc/yako-panel#45                                          | Campana, lista por día y ajustes; por Telegram, el partido que terminó y un resumen a las 7 p. m. (sección 3n)                                                                                                                                                                                                                                                                                                                                                                                          | 0057             |
| Invitación a un acudiente                                           | calvocc/Bot-Yako#135; calvocc/yako-panel#44                                          | Enlace de un solo uso para entrar a Yako y seguir a su hijo; acudientes en lista con edición, máximo 2 por niño (sección 3f)                                                                                                                                                                                                                                                                                                                                                                            | 0058             |
| Reloj de las tareas dentro del bot                                  | calvocc/Bot-Yako#136                                                                 | La tarea de cada hora y la diaria de las 7 a. m. corren solas, con reintentos, sin un cron externo (`docs/despliegue.md`)                                                                                                                                                                                                                                                                                                                                                                               | —                |
| Avisos del personal                                                 | calvocc/Bot-Yako#137; calvocc/yako-panel#46                                          | Campana, «Por resolver», lista por día y ajustes de Telegram, según los permisos y los equipos de cada persona (sección 3n)                                                                                                                                                                                                                                                                                                                                                                             | 0059             |
| Comunidad: fotos al terminar el partido                             | calvocc/Bot-Yako#139; calvocc/yako-panel#47                                          | El aviso de partido terminado invita a subir fotos y las listas de partidos muestran cuántas tiene cada uno (sección 3n)                                                                                                                                                                                                                                                                                                                                                                                | —                |
| WhatsApp para las familias                                          | calvocc/Bot-Yako#141, #142, #143; calvocc/yako-panel#48, #49                         | Entrar a Yako, consultas y preguntas a la IA por WhatsApp. Los avisos están construidos y apagados (sección 3f)                                                                                                                                                                                                                                                                                                                                                                                         | 0060             |
| Dominio yako.futbol y personal por WhatsApp                         | calvocc/Bot-Yako#144, #145; calvocc/yako-panel#50, #51                               | El panel, la API y los correos en el dominio propio; el personal también entra por WhatsApp                                                                                                                                                                                                                                                                                                                                                                                                             | —                |
| Comunicados, anuncios y acudiente principal                         | calvocc/Bot-Yako#146, #147, #149, #150; calvocc/yako-panel#52, #53                   | Comunicados preestablecidos, publicidad con paquetes de mensajes y un acudiente principal por niño (sección 3f)                                                                                                                                                                                                                                                                                                                                                                                         | 0061, 0062, 0063 |
| Rediseño del panel y enlaces de invitado                            | calvocc/Bot-Yako#151, #152; calvocc/yako-panel#55, #56, #57, #58                     | Menú de cinco grupos, logo nuevo y enlaces que dan acceso solo a las secciones y el tiempo que se escojan                                                                                                                                                                                                                                                                                                                                                                                               | 0064             |
| Páginas públicas y solicitudes                                      | calvocc/Bot-Yako#153, #154; calvocc/yako-panel#59                                    | Página de inicio y página de torneos, solicitudes que llegan por correo, y el PDF y la imagen de la figura con el logo nuevo                                                                                                                                                                                                                                                                                                                                                                            | 0065             |
| Partidos en vivo desde el panel                                     | calvocc/Bot-Yako#155; calvocc/yako-panel#60                                          | Crear el partido y registrarlo en vivo o después de jugado desde el panel, con acudientes escogidos por el entrenador e insignia «Familia colaboradora» (sección 3o)                                                                                                                                                                                                                                                                                                                                    |
| Precios por tramos y reparto con las familias                       | calvocc/Bot-Yako#157; calvocc/yako-panel#61                                          | Precio por niño que baja por tramos, o cobro a las familias repartido entre Yako y la academia (sección 4)                                                                                                                                                                                                                                                                                                                                                                                              | 0067             |
| La app de Yako: instalar, avisos y uso sin señal                    | calvocc/Bot-Yako#158, #159, #160; calvocc/yako-panel#62, #63, #64, #65               | Yako se instala en el celular, avisa al momento, y permite pasar lista y registrar un partido completo sin internet (sección 3p)                                                                                                                                                                                                                                                                                                                                                                        | 0068, 0069, 0070 |
| Crear la academia, sus equipos, jugadores y acudientes desde la app | calvocc/Bot-Yako#162, #163, #164; calvocc/yako-panel#66                              | Una academia nace desde la página principal o el perfil y arma su plantilla sin usar Telegram (sección 3q)                                                                                                                                                                                                                                                                                                                                                                                              | 0071, 0072       |
| Administración de Yako, entregas A y B                              | calvocc/Bot-Yako#167, #169; calvocc/yako-panel#67, #69                               | Área solo para quien maneja Yako: entrada con huella, registro de cambios, academias, y el catálogo de retos e insignias (sección 3s)                                                                                                                                                                                                                                                                                                                                                                   | `0073`, `0074`   |
| Yako para familias, entrega 1: equipo de familias                   | calvocc/Bot-Yako#168; calvocc/yako-panel#68                                          | Una familia crea su equipo sin academia, invita con un código, confirma a cada familia y juntan lo que anotó cada una (sección 3r)                                                                                                                                                                                                                                                                                                                                                                      | `0075`           |

Detallado por entrega en las secciones 3, 3b, 3c, 3d, 3e, 3f, 3g, 3h, 3i, 3j, 3k, 3l, 3m, 3n, 3o, 3p, 3q, 3r y 3s (y en `docs/plan-torneos-saas.md` para Fase 4 y `docs/yako-comunidad.md` para Comunidad); para #75, #76, #77, #79, #80 y #81, en la descripción de cada PR.

### Diseño del panel (aprobado)

El diseño está publicado en un artifact (lienzo de diseño): https://claude.ai/artifact/84CnKL7Sd3UWCH5nTeDWsx. **Diseño aprobado por el usuario el 15 de diciembre de 2026.** Desde aquí se puede escribir el código de la Fase 2, por entregas y con un PR por entrega; la regla de la sección 0 (datos existentes intocables, migraciones solo aditivas) sigue vigente.

- Estilo "noche y dorado": fondo de estadio de noche, dorado como único acento, Montserrat en mayúsculas, una protagonista por pantalla. Los niños aparecen con iniciales y siluetas; solo la ficha del niño muestra la foto que suben los padres.
- **Modo claro en todo el diseño**: cada pantalla tiene un botón "Modo claro / Modo oscuro". El claro conserva el estilo (mismo dorado, más oscuro para leerse sobre fondo claro, y el menú lateral queda oscuro). En el lienzo, la sección "Modo claro" repite todas las pantallas.
- **Selector de equipo con autocompletar** en todas las pantallas donde se elige un equipo (Niños, Equipos, Asistencia y Comunicados), porque una academia puede tener muchos equipos: se escribe parte del nombre, la categoría, la sede o el entrenador ("sub 11" trae Sub-11, Sub-11 B y Sub-11 C); sin texto, la lista sale agrupada por sede; se maneja con flechas, Enter y Escape. En Niños también busca categorías, y en Comunicados el destino es toda la academia, una sede, o un equipo o categoría elegido con el selector.
- **Niños** es un directorio en tabla, porque pueden ser muchos: buscador por niño, acudiente o celular; filtros por equipo o categoría (con el selector) y por pagos (al día, mora, riesgo); vista de lista o cuadrícula; 20 por página; pestañas de activos, salida programada e inactivos. Al tocar un niño se abre su ficha.
- **Equipos** reúne los equipos con el carrusel: primero aparecen todos los equipos (filtro por sede); al elegir uno, el carrusel muestra solo los niños de ese equipo, con su ficha, y la pestaña de estadísticas del equipo.
- Se probó y se descartó un "modo operativo" aparte (pantallas grises más planas): se mantiene un solo estilo.
- Pantallas de escritorio: Inicio, Niños, Equipos, Asistencia y alertas, Cartera, Configurar cobros, Facturación Yako, Sedes y entrenadores, Comunicados.
- Acceso: ingreso con WhatsApp enviado por el propio usuario, huella y sesión larga; acceso de invitados con enlace temporal (ver Fase 2).
- **Padres de familia**: inicio, ficha del hijo, pagos y mensajes, en celular y escritorio (ver Fase 2).
- Versión para celular de todas las pantallas, con barra inferior (Inicio, Niños, Equipos, Cartera y "Más").
- Página de la API: endpoints `/api/v1` por pantalla, con el rol mínimo y el servicio que reutilizan.

### Falta (por prioridad)

1. **Probar lo nuevo en celulares reales:** instalar, los avisos y el uso sin señal en iPhone; pasar lista y un partido completo sin señal; un partido real con un acudiente escogido; crear una academia con WhatsApp y otra con Telegram; y crear un equipo de familias y entrar con el código desde otro celular (secciones 3o, 3p, 3q y 3r).
2. **Encender los avisos y los anuncios por WhatsApp:** el número está conectado y las consultas funcionan. Siguen apagados hasta que un abogado revise la política de privacidad.
3. **Wompi (pagos en línea):** pago en línea de la factura de Yako (cuenta de Yako), mensualidades de familias (cuenta de cada academia) e inscripciones de torneos. Se activa cuando haya cuenta verificada.
4. **Correo transaccional:** la subida directa de fotos de menores a Cloudflare R2 privado ya está (`Bot-Yako#115`, `yako-panel#33`).
   - **Correo (ej. Resend):** envío automático de invitaciones a torneos y personal por email (hoy se comparten por enlace / WhatsApp). Las solicitudes de la página pública ya llegan por correo con Resend.
5. **Producción y la regla de la sección 0:** sacar una copia completa de `yako-db` a R2 y guardarla aparte, con verificación de huella, antes de aplicar las migraciones nuevas en producción (la última es `0080`).
6. **Mejoras de IA en entrenamientos (sin dependencias externas):** la creación de partidos escribiéndolos en el bot ya está (`docs/yako-flujo-conversacion.md`, sección 3).
   - **Sugerencia de ejercicios con IA** para sesiones de entrenamiento.
7. **Revisión legal final y valores definitivos de negocio:** todo el producto Ley 1581 ya quedó implementado (`Bot-Yako#109` y `yako-panel#27`); solo falta la validación formal con abogado de los textos de `/privacidad` (`v1`) y `/terminos` (`v2`, con la cláusula «Nombres de los jugadores»), y fijar los valores definitivos de la sección 4 (`parametros_facturacion` y `.env` de organizadores aliados).
8. **Comunidad, entrega 5: el perfil viaja con el niño.** Las entregas 1 a 4 están en producción (sección 3n). Antes del piloto faltan los puntos del final de esa sección.
9. **Yako para familias, entrega 2: racha y retos.** Los retos ya se crean en la administración; falta que los niños los vean y los marquen (sección 3r).

## 0. Regla obligatoria: los datos existentes no se pierden ni se modifican

La base de producción tiene **datos reales** del equipo con el que se probó el prototipo: academia, equipos, jugadores, partidos, eventos, entrenamientos, asistencia, consultas a la IA y PDF. Se van a usar para **mostrarle Yako a las academias**. Aplica a todas las fases y a todos los PR:

- **Solo migraciones aditivas**: tablas nuevas y columnas nuevas que admiten nulo o traen un valor por defecto. Nunca `DROP`, `TRUNCATE` ni `DELETE`, y nunca un `UPDATE` que cambie valores ya cargados (nombres, dorsales, marcadores, eventos, fechas, asistencia). Tampoco cambios de tipo o de restricciones que obliguen a reescribir filas.
- **Rellenar no es modificar**: solo se permite **llenar columnas nuevas** o **crear filas nuevas** derivadas. Por ejemplo, crear la `persona` de cada jugador y llenar `jugadores.persona_id`, que hoy está vacío. Ningún dato existente cambia de valor.
- **Respaldo antes de cada migración en producción** (copia completa, guardada fuera del servidor de Dokploy), con la prueba de que se puede restaurar.
- **Ensayo en una copia**: cada migración se corre primero contra una copia restaurada de producción, comparando el conteo de filas y una muestra de valores por tabla antes y después. Si algo difiere, no se aplica.
- **La academia del prototipo no se bloquea ni se factura**: su cuenta se crea como `exenta` (o en gracia indefinida) para que nunca pase a solo lectura ni se le cobre, y para que sirva de demo.
- **Los cambios de comportamiento no reinterpretan el historial**: las nuevas reglas de niño activo o inactivo no ocultan partidos, eventos ni estadísticas pasadas. Todo niño del prototipo con alguna ficha activa arranca **activo**; los que ya estaban de baja en todos sus equipos arrancan **inactivos** (no se cobran), como hace la migración 0024.
- En la Fase 1A, `jugadores.activo` **no se modifica**. Solo se suma la regla de la persona a nivel academia.
- **Notas y MVP de los partidos (decisión del usuario, 17 de diciembre de 2026):** se calculan siempre con la fórmula vigente (`src/eventos/puntaje.ts`), también para los partidos ya jugados. Cambiar la fórmula cambia el historial que se ve, como pasó con calvocc/Bot-Yako#75, pero no toca ningún dato guardado. Se aceptó así y las notas no se congelan.
- La regla queda escrita en `docs/yako-saas-plan.md` y en la plantilla o descripción de cada PR que toque la base de datos.

## 1. Comparación: definición de producto contra código actual

| Módulo (doc)                                    | Lo que hay en el código                                                                                                                                                                                                                                                                                                                                                                          | Brecha                                                                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| 1. Academia, equipos, personal y pagos al staff | ✅ Sedes, categorías, gestión completa de entrenadores y personal del staff con permisos por módulo, perfiles rápidos, asignación de equipos, pagos a entrenadores con pre-liquidación/PDF y «Mis pagos», vínculo padre-hijo, panel del director y comunicados (`Bot-Yako#78, #79, #107, #116`, `yako-panel#3` a `#8`, `#24`, `#34`)                                                             | —                                                                                                                  |
| Niño activo/inactivo                            | ✅ Persona por academia con estado activo/inactivo/archivado, salida programada, historial, duplicados por nombre y fecha con fusión (PR #69, #77, #79, `yako-panel#3`)                                                                                                                                                                                                                          | —                                                                                                                  |
| 2. Entrenamientos                               | ✅ Sesiones, recurrencia por días, asistencia, objetivos y ejercicios por sesión en API y panel (PR #79, `yako-panel#3`)                                                                                                                                                                                                                                                                         | Sugerencia de ejercicios con IA queda para después                                                                 |
| 3. Partidos en vivo y estadísticas              | ✅ Completo: varios registradores, reloj, minuto, deduplicación, minutos jugados, modo post partido, nota por posición, Carta MVP, carga rápida y creación de partidos con IA en el bot (`Bot-Yako#75, #76, #119`), y lo mismo desde el panel, con acudientes que ayudan a registrar (`Bot-Yako#155`, `yako-panel#60`)                                                                           | —                                                                                                                  |
| 4. Análisis con IA                              | ✅ Herramientas por equipo, jugador y **a nivel academia** (cartera, retención, entrenadores) con alias para menores y pantalla en el panel (PR #81, `yako-panel#4`)                                                                                                                                                                                                                             | —                                                                                                                  |
| 5. Reportes                                     | ✅ PDF de equipo, jugador y partido, resumen por campeonato y pestaña Partidos en `/invitado`; tracking silencioso en `/familia` (`Bot-Yako#91`, `yako-panel#28, #32`)                                                                                                                                                                                                                           | Confirmar apertura de PDFs enviados fuera del portal (mensajería)                                                  |
| 6. Cobros a familias                            | ✅ Mensualidades, cobros puntuales, pronto pago, abonos, cartera, recordatorios, comprobante y paz y salvo, con pago manual en bot y panel (PR #71, #72, #73, #87, `yako-panel#4`, `#7`)                                                                                                                                                                                                         | Pago con Wompi (cuenta de cada academia)                                                                           |
| Facturación Yako → academia                     | ✅ Cuentas, gracia, factura mensual, solo lectura, `/facturacion`, pago manual, tarea diaria y pantalla en panel (PR #70, #79, `yako-panel#4`, `#7`)                                                                                                                                                                                                                                             | Pago con Wompi                                                                                                     |
| 7. Satisfacción y retención                     | ✅ **Fase 3 completada** (`Bot-Yako#90`, `#91` y `yako-panel#9`): motor híbrido de riesgo familiar (0–100 + overrides), semáforo diario, avisos al director, preguntas cortas, voz del niño, encuesta de salida, Ley 1581, panel Retención y tarjetas en `/familia`                                                                                                                              | Envío por WhatsApp cuando haya cuenta verificada en Meta                                                           |
| 8. Campeonatos                                  | ✅ **Fase 4 completada (4A–4E + plantillas y avisos)** (`Bot-Yako#95` a `#106`, `#113`, `#114`; `yako-panel#10` a `#23`, `#30`, `#31`): torneos paso a paso, formatos/plantillas, calendario editable, planillas y cola de aprobación, llaves en vivo, academia invitada, organizadores aliados con créditos, página pública Ley 1581 y avisos a familias                                        | Correo automático (Resend)                                                                                         |
| 9. Niveles, insignias y Vista del jugador       | ✅ **Completado** (`Bot-Yako#118, #120, #122, #123`; `yako-panel#35, #36, #37`): 5 niveles configurables con nombres de fútbol, insignias, lista del equipo con privacidad y vista propia `/jugador` con enlace/QR autorizado por el acudiente                                                                                                                                                   | —                                                                                                                  |
| 10. Comunidad (red privada por equipo)          | ⏳ **5 entregas; de la 1 a la 4 están en producción** (`Bot-Yako#127, #128, #131, #134, #137, #139`; `yako-panel#38, #39, #40, #45, #46, #47`; `docs/yako-comunidad.md`, sección 3n): muro automático por equipo y jugador, reacciones, fotos con autorización y denuncias, familiares invitados (base para un futuro plan premium) y avisos para la familia, el niño y el personal              | Entrega 5: el perfil viaja con el niño                                                                             |
| Panel web                                       | ✅ **Fases 2–5 completadas** (`Bot-Yako#78` a `#139`, `yako-panel#1` a `#47`): academia completa, Personal y pagos, Retención, Campeonatos, Niveles, cara Organizador `/o`, `/invitado`, portal `/familia` con subida de fotos a R2, vista `/jugador`, `/familiar` para los invitados, avisos con campana, `/torneos/[slug]`, `/privacidad`, `/terminos`, modo claro/oscuro, Telegram + Passkeys | Sumar canal WhatsApp (Meta verificado) y las pantallas de la entrega 5 de Comunidad                                |
| Canal                                           | Telegram; el ingreso por WhatsApp está en la API, apagado                                                                                                                                                                                                                                                                                                                                        | WhatsApp para familias (decidido); primero solo la entrada y el ingreso                                            |
| Legal                                           | ✅ **Producto Ley 1581 completo** (`Bot-Yako#90, #91, #109, #115, #123`, `yako-panel#9, #27, #33, #37`): `/privacidad`, `/terminos`, consentimiento en onboarding, `/privacidad` en bot, R2 privado, exportación JSON y solicitudes Habeas Data con anonimización segura                                                                                                                         | Revisión legal formal con abogado de `/privacidad`, `/terminos`, autorizaciones de Comunidad y Decreto 769 de 2026 |

## 2. Orden de trabajo final

Sigue la hoja de ruta del doc (sección 12) partida en entregas que se pueden usar solas. La **Fase 1A va primero**: sin ella Yako no puede facturar.

### Fase 1A: Niño activo por academia y facturación de Yako (lo primero)

**Modelo de datos** (migración nueva):

- `personas` gana `academia_id` (obligatorio), `fecha_nacimiento`, `estado` (`activo` | `inactivo` | `archivado`) e `inactivacion_programada_para` (fecha o null). Pasa a ser **el niño de la academia**: la unidad que se cobra.
- Migración de datos: a cada `jugador` sin `persona_id` se le crea su persona (dentro de la academia de su equipo). Así `jugadores.persona_id` queda siempre lleno.
- `personas_cambios_estado` (auditoría): persona, estado anterior y nuevo, efectivo desde, quién y cuándo.
- `personas_dias_activos` (o rangos `activo_desde` / `activo_hasta`): de ahí se calcula "estuvo activo al menos un día del período".
- `cuentas_academia`: academia, `gracia_hasta`, `estado` (`gracia` | `al_dia` | `vencida` | `solo_lectura` | `exenta`; la academia del prototipo queda en `exenta`) y el precio por niño que le aplica.
- `facturas`: academia, período (año y mes), cantidad de niños, precio unitario, total, vence (día 5), estado y referencia de pago. `facturas_detalle`: persona y días activos.
- `pagos_yako`: transacción de Wompi o pago manual. El webhook es idempotente gracias a una referencia única.
- `parametros_facturacion`: precio por niño, días de gracia, día de vencimiento (5) y día de paso a solo lectura. Va en la base de datos y no en el código, porque son valores **por definir** (doc, sección 13).

**Reglas** (servicio `FacturacionService`, más funciones puras con su spec, igual que `puntaje.ts`):

- Activar tiene efecto inmediato y cuenta en el mes en curso.
- Inactivar se **programa** para fin de mes y se puede cancelar antes del cierre. El niño sigue activo hasta ese día.
- Se cobra todo niño activo **≥1 día del período**, una sola vez. Archivar no evita el cobro.
- Al cierre (día 1): se aplican las inactivaciones programadas, se genera la factura con su detalle y se avisa a los admins.
- Del día 6 al día X: recordatorios. Desde el día X: `solo_lectura`. Al pagar se reactiva al instante.
- Durante la gracia no se cobra. El primer período cobrado empieza el primer día del mes siguiente a la gracia.
- Alerta interna: muchos cambios de estado de los mismos niños.

**Integración con lo que ya existe** (cambios chicos):

- `jugadores.activo` deja de ser la fuente de verdad. "Activo en el equipo" pasa a ser `jugadores.activo` **y** la persona activa. Los filtros que ya usan `activo` (`membresias.service.ts:82,120,216`, `entrenamientos.service.ts:368`, `rendimiento.ts`, `alertas.ts`, el listado de plantilla) pasan por un helper único en `JugadoresService`. Así un niño inactivo desaparece en todos lados.
- `/plantilla` "dar de baja" dentro del equipo sigue funcionando: saca al niño del equipo sin inactivarlo en la academia. Nuevo comando **`/ninos`** (solo admin) para activar e inactivar en la academia, con avisos y la inactivación programada visible. Al dar de alta un niño en la plantilla se buscan duplicados (mismo nombre y misma fecha de nacimiento) y se ofrece fusionarlos.
- **Solo lectura**: un guard en `src/conversacion/router.service.ts` (`resolver`, línea 108) bloquea los comandos que escriben (`rolMinimo` editor o admin) cuando la cuenta está en `solo_lectura`, y responde con el enlace de pago. La lectura sigue funcionando.
- **`/facturacion`** (solo admin): factura estimada del mes en curso, facturas anteriores y botón de pago.
- `AcademiasService.crear` (`academias.service.ts:10`) abre la cuenta en gracia.
- **Pago**: enlace del checkout de Wompi con firma de integridad, más `POST /webhook/wompi` con verificación de checksum. También un script `pnpm admin:pago-manual` para pagos por transferencia.
- **Tareas diarias**: `POST /tareas/diarias`, protegido con un secreto. Hace el cierre de mes, los recordatorios y el paso a solo lectura. Lo corre el reloj del propio bot a las 7 a. m. de Colombia (`Bot-Yako#136`).

### Fase 1B: Cobros a las familias

- Tablas:
  - `conceptos_cobro`: mensualidad, matrícula, uniforme, torneo, viaje, otro.
  - `familias`: agrupa a los tutores (`usuarios_jugadores`) y a los hermanos.
  - `planes_familia`: valor, descuento por hermanos, beca.
  - `cuentas_familia`: cuentas por período o puntuales. `pagos_familia`: Wompi o registro manual.
- Generación mensual de las cuentas de cada familia con niño activo. Opción de **sumar el valor de Yako** a la mensualidad.
- **Descuento por pronto pago (lo configura cada academia):**
  - En `configuracion_cobros_academia` (una fila por academia, editable desde `/cobros` y luego desde el panel) se guardan `pronto_pago_activo`, `pronto_pago_porcentaje` (por ejemplo 10) y `pronto_pago_hasta_dia` (por ejemplo 5: pagar entre el día 1 y el 5 del mes). Cada academia elige sus valores o no usa el descuento.
  - Se puede limitar a ciertos conceptos (`conceptos_cobro.admite_pronto_pago`, por defecto solo la mensualidad).
  - Al generar cada cuenta se **congelan** las condiciones vigentes: `pronto_pago_porcentaje`, `pronto_pago_fecha_limite`, `valor_base`, `valor_con_pronto_pago`. Si la academia cambia la configuración después, no se alteran las cuentas que ya salieron.
  - Al registrar el pago (con Wompi, por la fecha de la transacción aprobada; si es manual, por la fecha que se registra) se marca `modalidad_pago` (`pronto_pago` | `en_fecha` | `tardio`), junto con el `descuento_aplicado` y el `valor_pagado`.
  - El enlace de pago cobra el valor con descuento hasta la fecha límite y el valor completo después. Si una transacción empezó a tiempo pero se aprobó tarde, vale la fecha de aprobación (por definir con la academia).
  - Cartera, comprobante y reportes muestran si cada mensualidad se pagó **con pronto pago o después de la fecha**, y cuánto se descontó. El recordatorio previo avisa "paga hasta el día X y ahorras Y".
  - Con descuentos por hermanos o becas: el pronto pago se calcula sobre el valor que queda después de esos descuentos (orden configurable más adelante).
  - Specs puras para el cálculo: pago dentro y fuera del plazo, configuración cambiada después de generar la cuenta, academia sin descuento.
- Enlace de pago con Wompi. Se usa **la cuenta de Wompi de la academia** (cada academia carga sus llaves) para que el dinero no pase por Yako. Hay que validarlo en lo legal y tributario.
- Recordatorios antes y después del vencimiento, cartera (quién debe, cuánto, desde cuándo), comprobante y paz y salvo en PDF (reutiliza `src/pdf/`).
- Comandos: `/cobros` (admin), `/cartera` (admin), `/mispagos` (familia).
- Los atrasos se guardan como señal para la Fase 3.

### Fase 2: API, panel del director y academia completa

> **Condición para arrancar: diseño aprobado antes de escribir código.** Antes de cualquier código de esta fase (API `/api/v1`, Next.js, sedes, categorías, entrenadores, comunicados) se publica el **diseño del panel en un artifact**: mockups navegables de cada pantalla (niños activos, inactivación programada e inactivos; facturación y cartera; equipos y estadísticas; asistencia y alertas; configuración de cobros y pronto pago; sedes, categorías y entrenadores), el flujo de inicio de sesión, el panel de padres y la lista de endpoints que necesita cada pantalla.
> El usuario lo revisa y lo comenta en el artifact. **No se escribe código de la Fase 2 hasta que el usuario apruebe el diseño de forma explícita.** Los cambios pedidos se iteran sobre el mismo artifact. Esta regla queda escrita también en `docs/yako-saas-plan.md`.
>
> Estado: ✅ **Fase 2 completada y alineada al diseño aprobado** (`Bot-Yako#78`, `#79`, `#85`, `#87` y `yako-panel#1` a `#8`, diseño aprobado el 15 de diciembre de 2026 en https://claude.ai/artifact/84CnKL7Sd3UWCH5nTeDWsx). Solo queda pendiente conectar el canal WhatsApp cuando haya número verificado en Meta.

- **API** `/api/v1` en el mismo NestJS (controladores encima de los servicios que ya existen):
  - **Ingreso sin contraseña.** Los padres en Colombia usan WhatsApp, así que el ingreso es por WhatsApp (Telegram queda para registrar partidos en vivo). Se combinan tres cosas para tener respaldo:
    1. **Código que envía el propio usuario**: la web crea un intento con un código (`YAKO 4829`) y abre `wa.me/<número de Yako>` con el mensaje ya escrito; en el computador se muestra un QR. El usuario solo toca enviar. El webhook de WhatsApp recibe el mensaje, toma el número que lo envió (ya verificado por WhatsApp) y la web entra. Lo que escribe el usuario no se cobra; lo que Yako le responde sale de los 1.000 mensajes gratis al mes del número y después se cobra (regla de Meta desde octubre de 2026; falta confirmar la tarifa para Colombia). El intento vence en 5 minutos.
    2. **Huella o Face ID** (passkey, WebAuthn) desde el segundo ingreso en ese dispositivo. Gratis.
    3. **Sesión larga**: cookie httpOnly de 90 días para padres y 30 para la academia, que se renueva al usarla.
  - **Último recurso pagado**: si lo anterior no funciona, Yako envía un código por WhatsApp (plantilla de autenticación). Máximo 3 al día por número y nunca a un dispositivo que ya tiene huella registrada.
  - **Vincular a los padres con su hijo, por dos caminos**: (a) la academia anota el celular del acudiente en la ficha del niño y, cuando ese número entra, queda vinculado solo; (b) si no está anotado, entra con el enlace de invitación del niño (ya existe `invitaciones_jugador`). Un número sin vínculo no ve nada.
  - **Varias caras**: si un número es de la academia y también de un acudiente, elige cómo entrar ("Academia" o "Padre de familia") y puede cambiar desde el menú. La academia (director y entrenadores) entra igual que los padres.
  - **Requisitos de Meta**: número de empresa verificado en WhatsApp Cloud API y el webhook de entrada (firma `X-Hub-Signature-256`). Se adelanta solo esta parte de WhatsApp (entrada e ingreso), no todo el bot.
  - Endpoints: `POST /auth/intento`, `GET /auth/intento/:id` (la web pregunta hasta que el webhook confirma), `POST /webhook/whatsapp`, `POST /auth/passkey/registro`, `POST /auth/passkey/ingreso`, `POST /auth/codigo` y `POST /auth/verificar` (último recurso), `POST /auth/salir` y `GET /yo` (devuelve las caras del usuario). Para el acudiente: `PUT /academias/:id/ninos/:personaId/acudientes`.
  - **Tablas nuevas, solo aditivas** (sección 0): `acudientes_contacto` (persona, celular E.164, nombre, quién lo anotó), `passkeys` (usuario, credencial, clave pública, contador, dispositivo), `intentos_ingreso` (código, estado, vence, número que respondió) y `sesiones` (usuario, cara, vence, dispositivo). No se toca nada de lo existente.
  - **Acceso de invitados** (el enlace temporal): el admin usa `/invitado` en el bot, elige un equipo y de 1 a 7 días, y recibe un enlace. El invitado ve solo ese equipo, sin poder cambiar nada, hasta que vence o el admin lo revoca. Desde el panel (Tu perfil → «Enlaces de invitado») también se escoge **qué ve**: plantilla, partidos, cifras, alertas o entrenamientos (`invitados_acceso.secciones`, migración `0064`). Lo decide la API, y sin «cifras» no recibe notas, minutos ni el PDF. Los enlaces del bot y los de antes ven todo. Endpoints: `POST /academias/:id/invitados`, `DELETE /academias/:id/invitados/:invId`, `POST /auth/invitado`.
  - Permisos con `MembresiasService`, `rolEn` y `cumpleRol`.
  - OpenAPI para generar el cliente.
- **Panel para padres** (rol acudiente; solo ve a sus hijos vinculados, nunca la cartera ni otros niños):
  - Pantallas: inicio (próximo partido o entrenamiento y aviso de pago con pronto pago), ficha del hijo (foto que suben los padres con su autorización, asistencia, minutos, nota, últimos partidos), pagos (pendientes con la línea de Yako aparte, comprobantes y paz y salvo; "Pagar en línea" queda deshabilitado hasta Wompi) y mensajes de la academia.
  - Endpoints: `GET /familia/hijos`, `GET /familia/hijos/:personaId` (`EstadisticasService.deJugador`, `EntrenamientosService.asistenciaPorJugador`), `GET /familia/pagos` (`CobrosService.pendientesDe` e historial), comprobante y paz y salvo (`ComprobantesService`), `GET /familia/comunicados` y `PUT /ninos/:personaId/foto`.
- **Next.js (Dokploy, repo calvocc/yako-panel)**, solo contra la API. Pantallas:
  - Niños: directorio en tabla con buscador y filtros (`GET /academias/:id/ninos?q=&categoria=&estado=&pagina=`); activos, con inactivación programada, inactivos, historial.
  - Facturación y cartera.
  - Equipos: lista de equipos y, al elegir uno, el carrusel con su plantilla y sus estadísticas.
  - Asistencia y alertas.
  - Selector de equipo: `GET /academias/:id/equipos?q=` busca por nombre, categoría, sede o entrenador y devuelve la sede y el número de niños de cada equipo.
- **Sedes y categorías**: `sedes` y `categorias` como entidades nuevas. `equipos` gana `sede_id` y `categoria_id`, opcionales para no romper nada.
- **Entrenadores**: ficha con equipos y horarios, a partir de `usuarios_equipos` con rol editor.
- **Comunicados** a la academia, a una categoría o a un equipo, por el canal.
- Objetivos y ejercicios en `entrenamientos`.

### Fase 3: Retención

> Estado: ✅ **Completada y fusionada en `main`** (`Bot-Yako#90`, `Bot-Yako#91` y `yako-panel#9`). Detalle en `docs/yako-satisfaccion-retencion.md` y resumen de entregas en la sección 3j.

- Señales automáticas: asistencia, minutos, pagos atrasados, actividad/reportes en `/familia` y respuestas de satisfacción.
- Preguntas cortas en momentos clave y "¿cómo se sintió hoy?" (voz del niño) por Telegram y `/familia` (listo para WhatsApp al activar Meta).
- Semáforo por familia (Score híbrido 0–100 + overrides) con aviso al director, acción sugerida, registro de seguimiento ("Hablé con la familia") y vista anonimizada en la IA de academia.
- Encuesta de salida, que se dispara al inactivar o programar la salida de un niño (enganchada con la Fase 1A).

### Fase 4: Campeonatos y organizadores aliados

> **Documento redefinido el 17 de diciembre de 2026 (`docs/plan-torneos-saas.md`); **aprobado por el usuario el mismo día**, igual que el diseño de las pantallas. En construcción: 4A-1 en revisión.** Decisiones:
>
> - crean torneos tanto las academias como las cuentas de organizador;
> - todos los equipos entran con código; las academias que no usan Yako entran como **invitadas**, con prueba de 30 días y luego plan invitado gratis limitado al equipo del torneo;
> - el organizador aprueba siempre cada resultado;
> - los equipos y los planilleros cargan las planillas;
> - varias categorías, con plantillas y fases editables;
> - inscripción con pago manual.
>
> **Condición para arrancar: redefinir antes de construir.** `docs/plan-torneos-saas.md` se escribió cuando solo existía el bot. Antes de iniciar esta fase hay que **definirla de nuevo y actualizar ese documento** con el usuario, con este criterio: **los torneos se organizan desde el panel web y también desde el bot**.
>
> - **Panel web** (lo pesado): crear el torneo, formato, categorías, canchas y fechas; generar y editar el calendario; ver y aprobar a los inscritos; cobrar la inscripción; resolver resultados; ver el panel del aliado (referidos y créditos).
> - **Bot** (lo rápido y en la cancha): inscribirse con el código, ver los partidos agendados, cargar resultados en vivo, consultar tabla y goleadores, recibir avisos de cambio de fecha, y acciones rápidas del organizador (aprobar un resultado, mover un partido).
> - El documento actualizado define qué se hace en cada superficie, la API compartida y las decisiones pendientes (aprobación del resultado o publicación directa; precio por torneo; regla de torneo gratis o créditos; ventana de referidos).
> - Como esta fase tiene panel web, sus pantallas también pasan por un **diseño en artifact aprobado por el usuario** antes de escribir código, igual que la Fase 2.
> - No se escribe código de la Fase 4 hasta que el documento actualizado y el diseño estén aprobados.

Ideas de partida para esa redefinición:

- Reutiliza `docs/plan-torneos-saas.md` con estos ajustes del doc:
  - El organizador **arma el calendario** y cada equipo inscrito con el código recibe los **partidos ya creados** en `partidos` (con `torneo_partido_id`).
  - Los cambios de fecha se propagan solos.
  - Página pública del torneo: tabla, goleadores, valla menos vencida y figura del partido.
  - Cobro de inscripción.
- **Aliados**: `organizadores`, academia referida por código de torneo con ventana de N días, regla de torneo gratis o créditos, panel del organizador.
- Pendiente de decidir: si se mantiene la aprobación obligatoria del resultado por el organizador (diseño anterior) o si el resultado registrado en vivo alimenta la tabla directamente (como dice el doc).

### Transversal (en paralelo, antes de vender en serio)

- **Legal**: autorización de los padres en `/invitarjugador` y en el onboarding (`aceptado_terminos_en`), política de privacidad y términos, exportar y borrar datos. Revisión con un abogado.
- **Canal para familias**: WhatsApp (`WhatsappAdapter` sobre `ChannelAdapter` y `whatsapp.render.ts`) o una PWA. Conviene decidirlo con lo que salga de las entrevistas.

## 3. Primer sprint (dónde empezar mañana)

1. Migración de `personas` por academia, con datos para los jugadores que ya existen, más `personas_cambios_estado` y rangos activos.
2. Funciones puras de facturación: días activos por período, niños facturables, estado de la cuenta según la fecha. Con specs que cubran el caso de Juan del doc (sección 6.4) y el de un niño en dos equipos.
3. Helper "niño visible" en `JugadoresService` y cambio de los filtros que ya existen para usarlo.
4. `/ninos` con inactivación programada y cancelable.
5. Un e2e: activar, programar la inactivación, ver que sigue apareciendo en asistencia hasta el cierre, cerrar el mes y verificar la factura y que el niño ya no aparece.

Después: cuentas de academia, gracia, `/facturacion`, Wompi, tareas diarias y solo lectura.

> ✅ Sprint 1 hecho: PR calvocc/Bot-Yako#69.

## 3b. Sprint 2: facturación de Yako a la academia (pago manual; Wompi en el PR siguiente)

**Contexto**: el sprint 1 dejó los niños activos e inactivos por academia y la regla de cobro (`src/facturacion/periodos.ts`). Falta que Yako **le facture** a la academia. Decisiones del usuario:

- **Exentas**: toda academia que ya exista al aplicar la migración queda `exenta` (el prototipo y las de prueba). Las nuevas entran en gracia.
- **Valores iniciales**: $5.000 por niño al mes, 30 días de gracia, solo lectura desde el día 10. Se guardan en la base y se pueden cambiar sin desplegar.
- **Pago manual primero.** Wompi va en el siguiente PR, cuando haya cuenta.

Va en su propio PR, encima del PR #69 (sprint 1). Se respeta la sección 0: migración solo aditiva, ensayada contra una copia con datos y comparada con huellas por tabla, como en el sprint 1.

**Migración 0026** (`src/db/schema/facturacion.ts`, nuevo):

- `parametros_facturacion` (una sola fila): `precio_por_nino` (5000), `dias_gracia` (30), `dia_vencimiento` (5), `dia_solo_lectura` (10), `instrucciones_pago` (texto, null). Se carga en la misma migración.
- `cuentas_academia`:
  - `academia_id` (único), `estado` (`gracia` | `al_dia` | `vencida` | `solo_lectura` | `exenta`), `gracia_hasta`, `precio_por_nino` (null = el general).
  - Llenado: una fila `exenta` por cada academia existente. Filas nuevas; ninguna academia cambia.
- `facturas`:
  - Columnas: `academia_id`, `anio`, `mes`, `cantidad_ninos`, `precio_unitario`, `total`, `vence_en`, `estado` (`pendiente` | `pagada` | `anulada`), `pagada_en`.
  - Único por `(academia_id, anio, mes)`: generar dos veces no duplica.
- `facturas_detalle`: `factura_id`, `persona_id`, `nombre` (congelado), `dias_activos`.
- `pagos_yako`: `factura_id`, `monto`, `medio` (`manual` | `wompi`), `referencia` (única), `registrado_por`, `creado_en`.
- RLS activo sin policies, como las demás.

**Servicio `FacturacionService`** (`src/facturacion/facturacion.service.ts`), sobre las funciones puras de `periodos.ts` y `NinosService.aplicarCierres`:

- `abrirCuenta(academiaId, hoy, tx)`: deja la cuenta en `gracia`, con `gracia_hasta = hoy + dias_gracia`. Lo llama `AcademiasService.crear` (`src/academias/academias.service.ts`) dentro de una transacción.
- `estimado(academiaId, hoy)`: los niños activos del mes en curso y el total que llevan.
- `cerrarPeriodo(periodo, hoy)`:
  - Primero aplica `aplicarCierres`. Después, por cada academia no exenta cuyo mes ya pasó la gracia, genera la factura y su detalle con `ninosFacturables` (lee `personas_periodos_activos`) y avisa a los admins.
  - Idempotente gracias al índice único.
  - Los meses de gracia no se facturan. El primer mes cobrado es el siguiente al fin de la gracia, como dice la definición de producto.
- `actualizarEstados(hoy)`, a partir de la factura pendiente más vieja:
  - Si vence el día 5, pasa a `vencida` desde el día 6.
  - Desde el día 10 (`dia_solo_lectura`), pasa a `solo_lectura`.
  - Si no hay facturas pendientes, queda `al_dia` (o `gracia`).
- `registrarPago(facturaId, monto, referencia, usuarioId)`: marca la factura como pagada, recalcula el estado (sale de solo lectura al instante) y avisa.
- Una función pura `estadoCuenta(...)` en `periodos.ts` (o en `cuenta.ts`) para que las reglas de estado se prueben sin base de datos.

**Solo lectura** (cuenta en `solo_lectura`):

- `pasoSelectorEquipo` (`src/conversacion/pasos-comunes/selector-equipo.ts`): con `rolMinimo` editor o admin, deja afuera los equipos de academias en solo lectura y explica por qué.
- `Router.resolver` (`src/conversacion/router.service.ts:108`): un comando con `rolMinimo` editor o admin (en `COMANDOS`, `comandos.ts`) cuyo usuario solo puede escribir en academias en solo lectura responde con el aviso de pago. Las consultas (`/stats`, `/partidos`, la IA) siguen funcionando y no se borra nada.
- `/facturacion` y `/ninos` nunca se bloquean.

**Comando `/facturacion`** (solo admin, `src/facturacion/facturacion.flujo.ts`):

- Muestra el estado de la cuenta, la factura estimada del mes en curso y las facturas anteriores, con su detalle por niño y los días activos.
- Mientras no esté Wompi, explica cómo pagar (datos de transferencia configurables en `parametros_facturacion.instrucciones_pago`).

**Avisos**: salen a quien tiene el permiso `facturacion_yako`, por la campana del panel y Telegram (`src/api/avisos-staff.service.ts`). Avisa cuando:

- se genera la factura;
- quedan 3 días para el vencimiento, y vence hoy;
- la cuenta pasa a solo lectura;
- se registra un pago.

**Tarea diaria**: `POST /tareas/diarias` (`src/tareas/tareas.controller.ts`), protegida con el encabezado `X-Tareas-Secreto` comparado en tiempo constante (mismo patrón que `TelegramController.verificarSecreto`). Corre `aplicarCierres`, `cerrarPeriodo` del mes anterior (todos los días: si el cron falla el día 1, el siguiente se pone al día sin duplicar) y `actualizarEstados`. Es idempotente. Se dispara desde un cron diario (`curl`, en Dokploy o externo); queda documentado en `docs/despliegue.md`. Variable nueva: `TAREAS_SECRETO` (opcional; sin ella el endpoint responde 404).

**Pago manual**: `pnpm build && pnpm admin:pago <facturaId> <monto> <referencia>` (`src/scripts/registrar-pago.ts`; corre desde `dist/` porque la inyección de Nest necesita la metadata de los decoradores). Usa `registrarPago`.

**Textos**: `src/textos/facturacion.ts` con su spec, registrado en `src/textos/index.ts`.

**Verificación**:

- Specs puras de los estados de la cuenta (gracia → al día → vencida el día 6 → solo lectura el día 10 → al día al pagar; exenta nunca cambia) y del primer mes facturado después de la gracia.
- E2E (`test/facturacion.e2e-spec.ts`, con `hoy` inyectado):
  - academia nueva en gracia;
  - cierre de mes con la factura y el detalle correctos (el caso de Juan);
  - generar dos veces no duplica;
  - el día 10 queda en solo lectura (bloquea `/nuevopartido` y deja `/stats`);
  - el pago la reactiva;
  - las academias exentas no se facturan.
- Tarea diaria: 401 con un secreto incorrecto, 404 sin secreto configurado, 200 idempotente.
- Ensayo de la migración 0026 en una copia con datos y huellas por tabla, como en el sprint 1.
- `pnpm test`, `pnpm test:e2e`, `pnpm lint`, `pnpm format:check`, `pnpm db:check` y `pnpm build`.

> ✅ Sprint 2 hecho (pago manual): PR calvocc/Bot-Yako#70. Falta Wompi.

## 3c. Fase 1B, entrega 1: mensualidades a las familias con pago manual

Wompi todavía no se vincula: los pagos se registran a mano desde el bot. Decisiones del usuario:

- **La cuenta es por niño**, no por familia. Funciona aunque los papás no usen el bot. El descuento por hermanos se carga como descuento de cada hermano.
- **Valor por equipo con ajuste por niño**: mensualidad general de la academia, valor propio por equipo o categoría (un niño en dos equipos paga el más alto) y, por niño, beca completa, porcentaje o valor fijo.
- **Mes anticipado**: el día 1 sale la mensualidad del mes que empieza. Vence el día que elija la academia (por defecto el 10). El pronto pago va del día 1 al día que elija la academia, que no puede pasar del vencimiento.
- **Abonos**: se registran varios pagos por cuenta y queda el saldo. El pronto pago aplica si lo pagado hasta la fecha límite cubre el valor con descuento; si no, hay que cubrir el valor completo y la cuenta queda "en fecha" o "tardía" según el día en que se completó.

Qué trae:

- Migración `0027_cobros_familias`, solo tablas nuevas: `configuracion_cobros`, `mensualidades_equipo`, `descuentos_nino`, `cuentas_cobro` (condiciones congeladas, modalidad de pago y descuento aplicado) y `pagos_cobro`. **Ninguna academia cobra hasta configurar y activar `/cobros`**: la del prototipo no recibe mensualidades ni avisos.
- `src/cobros/calculo.ts` con las reglas puras y sus specs.
- `/cobros` (admin): mensualidad general, vencimiento, pronto pago, valor por equipo, becas y descuentos, cómo pagar, activar o pausar, registrar pagos y abonos (efectivo, transferencia u otro) y anular una mensualidad sin abonos. Activar el día 1 cobra ese mes; cualquier otro día, desde el mes siguiente.
- `/cartera` (admin, también en solo lectura): quién debe, cuánto y cuántos días de atraso, y cómo se pagó el mes (con pronto pago, en fecha o tarde, y cuánto se descontó).
- `/mispagos` (papás): las mensualidades pendientes de cada hijo, cuánto ahorran si pagan a tiempo y las últimas pagadas.
- La tarea diaria genera las mensualidades del mes (un niño activado a mitad de mes recibe la suya al día siguiente) y avisa a los papás vinculados por el chat privado: al salir la mensualidad y al registrar un pago.
- El pago manual vale con la fecha en que se registra.

## 3d. Fase 1B, entrega 2a: cobros puntuales, fecha real del pago, corregir una mensualidad y recordatorios

Todo desde `/cobros`, sin pasarela, sobre las mismas cuentas de la entrega 1. Migración `0028_cobros_entrega_2a`, solo aditiva: columnas nuevas en `cuentas_cobro` (`motivo_anulacion`, `reemplaza_a`, `creado_por`, `solicitud`), la tabla `recordatorios_cobro`, dos índices y dos checks nuevos, y el índice único de la mensualidad recreado con una condición más amplia (no cambia ninguna fila). Se ensayó en una copia con datos y huellas por tabla: las tablas existentes quedan idénticas.

- **Cobros puntuales** (➕ Cobro puntual): matrícula, uniforme, torneo, viaje u otro, con detalle opcional (obligatorio en "otro"), valor por niño y vencimiento. Se le cobra a un niño, a un equipo (los que tienen ficha activa en él) o a toda la academia (todo niño activo, como la mensualidad). Sin pronto pago ni becas; admiten abonos, salen en `/cartera` y `/mispagos` y les llega un aviso a los papás (una consulta y envíos en paralelo acotado, no uno por niño en serie). Cada pantalla de confirmación tiene su id (`solicitud`): un doble toque en Crear o un reintento del webhook no duplica el lote. El resumen del mes de `/cartera` sigue contando solo mensualidades.
- **Fecha real del pago**: al registrar un pago se pregunta qué día pagó la familia (hoy, ayer o una fecha de hasta 90 días atrás, nunca futura). Esa fecha decide el pronto pago y si fue tardío, y el saldo que se muestra es el de ese día: un pago del día 4 anotado el 8 vale con descuento. Ese saldo nunca pasa de lo que falta para el valor completo (si ya abonaron después del plazo, el descuento no aplica).
- **Anular o corregir**: anular pregunta el motivo. _No cobrar_ la deja anulada y la tarea diaria no la vuelve a generar. _Corregir y volver a generar_ (solo mensualidades sin abonos) la anula y genera la del mismo mes con la configuración de hoy (valor del equipo, beca o descuento, pronto pago y vencimiento), enlazada con `reemplaza_a`, y avisa a los papás. Se puede corregir la de un mes pasado aunque el niño hoy esté inactivo. Si con esa configuración no hay nada que cobrar, queda anulada como _no cobrar_.
- **Recordatorios** (tarea diaria `recordatorios_cobro`, después de las mensualidades): en los tres últimos días del pronto pago ("si pagas hasta el 5 ahorras…"), el día antes del vencimiento y ese día, y a los 3, 10 y 30 días de atraso. Cada tipo sale una sola vez por cuenta (`recordatorios_cobro`), aunque la tarea corra dos veces; si nadie lo recibió (papás sin vincular), no queda registrado y sale cuando se vinculen. Ninguna cuenta recibe recordatorio el día en que se crea, y no salen en academias en solo lectura.

## 3e. Fase 1B, entrega 2b: valor de Yako, comprobante y paz y salvo en PDF, y atrasos

Migración `0029_cobros_entrega_2b`, solo aditiva: columnas nuevas `configuracion_cobros.sumar_valor_yako` y `ultimo_comprobante`, `cuentas_cobro.valor_yako` (0 en todas las existentes) y `pagos_cobro.numero`, tres checks nuevos (`valor_yako` solo en mensualidades, número y contador positivos) y el check de valores recreado con `valor = valor_base − descuento_nino + valor_yako`, que las filas existentes ya cumplen. El relleno solo llena columnas nuevas: cada pago ya registrado recibe su número de comprobante (consecutivo por academia, en el orden en que se anotó) y el contador de la academia queda en el último; una academia con pagos y sin fila de configuración recibe una fila nueva con los cobros apagados. Se ensayó en una copia con datos y huellas por tabla.

- **Valor de Yako en la mensualidad** (➕ Sumar valor Yako en `/cobros`, apagado por defecto): cada mensualidad nueva suma lo que Yako le cobra a la academia por niño (su precio propio o el general de `parametros_facturacion`). La familia lo ve en una línea aparte ("$85.000 (mensualidad $80.000 + plataforma Yako $5.000)") en el aviso, en `/mispagos` y en el comprobante. El pronto pago descuenta solo la mensualidad, nunca la parte de Yako. A un niño becado no se le cobra nada, y a una academia exenta (o sin cuenta con Yako) no se le suma nada: Yako no le cobra, y en `/cobros` ni siquiera ve el botón. Se congela en la cuenta (`valor_yako`): cambiar la opción no toca las que ya salieron. Corregir una mensualidad usa la opción de hoy.
- **Comprobante por pago** (PDF): uno por cada pago o abono, con número consecutivo por academia (`Nº 0012`), niño, concepto, fecha, medio, referencia, monto, el desglose de Yako y cómo quedó la cuenta: pagada y con qué modalidad y descuento, o el saldo pleno y, aparte, el saldo con pronto pago con su fecha límite. Un abono anotado con fecha atrasada no reabre un pronto pago que ya se había vencido. Sale con el botón "🧾 Comprobante del pago" al registrarlo en `/cobros`, y los papás tienen los de sus últimos 3 pagos por niño en `/mispagos`. El aviso de pago a los papás dice que el comprobante está en `/mispagos`.
- **Paz y salvo** (PDF): se da si el niño no tiene nada vencido; lo que todavía no vence aparece en el documento ("por vencer", con el saldo pleno) pero no lo impide. Lo pide el papá en `/mispagos` y el admin en `/cartera` (📄 Paz y salvo → lista de los niños sin nada vencido: los activos y también los que ya se retiraron, marcados como inactivos, porque el paz y salvo se pide sobre todo al retirarse). Trae los últimos pagos y aclara que es válido para la fecha de emisión.
- Los dos PDF se dibujan al tocar el botón, desde la base (`cmd:comprobante:<pagoId>`, `cmd:pazysalvo:<personaId>`), sin guardar nada: sirven en mensajes viejos. Los ve el admin de la academia y los papás vinculados al niño; nadie más. Siguen andando en solo lectura y no cortan el flujo en curso. Llevan la nota de que no son factura electrónica.
- **Atrasos como señal** (para la Fase 3): por niño se miran sus últimas 6 cuentas pagadas; "suele pagar tarde" si al menos 2 se pagaron después del vencimiento y son al menos la mitad. `/cartera` marca con ⏰ a los deudores que suelen pagar tarde y lista aparte a los niños activos con ese hábito (deban hoy o no), los más graves primero, con cuántas tardías y el atraso promedio. Sin tablas nuevas: sale de `cuentas_cobro` (`CobrosService.historialesDePago`), listo para el semáforo de retención.

Wompi (con la cuenta de cada academia) va cuando se vincule.

## 3f. Fase 2, entrega 1: API base del panel

Diseño aprobado el 15 de diciembre de 2026. Entregas de la Fase 2, un PR por entrega: (1) API base con sedes, categorías y acudientes; (2) ingreso con WhatsApp, huella y sesión larga (necesita el número de empresa verificado en Meta); (3) panel en Next.js; (4) comunicados y entrenadores, y el panel para padres (`/familia/*`).

Migración `0033_panel_api_base`, solo aditiva: tablas nuevas `sedes`, `categorias`, `acudientes_contacto` y `sesiones` (RLS activo sin policies), y columnas nuevas opcionales `equipos.sede_id` y `equipos.categoria_id` (null en todos los equipos existentes). Ningún valor existente cambia. Se ensayó en una copia con datos: las 37 tablas que ya había quedaron con la misma huella (en `equipos`, comparando las columnas originales).

- **Sesiones** (`src/api/sesiones.service.ts`): token aleatorio de 32 bytes que viaja en `Authorization: Bearer` o en la cookie httpOnly `yako_sesion` (SameSite=Lax, Secure en producción); la base guarda solo su SHA-256. Vence a los 30 días (academia) o 90 (familia) y se renueva una vez al día al usarla. Con cookie, todo pedido que escribe exige el encabezado `X-Yako-Panel: 1` (CSRF). CORS solo para `PANEL_ORIGEN`. Mientras llega el ingreso con WhatsApp, `pnpm admin:sesion` abre una sesión a mano.
- **Permisos** (`AccesoService`): cuenta el rol directo en `usuarios_equipos`; ser papá no abre el panel de la academia, y una sesión de familia no entra a estas rutas. Academia ajena: 404. Rol insuficiente: 403. Escribir exige además que la academia no esté en solo lectura.
- **Endpoints**:
  - `GET /api/v1/yo` (usuario, cara, academias con su rol) y `POST /api/v1/auth/salir`.
  - `GET /academias/:id/equipos?q=` (cualquier rol; el admin ve todos, los demás solo los suyos): sede, categoría, niños activos y entrenadores; `q` busca sin tildes en nombre, sede, categoría y entrenador (el selector con autocompletar del diseño). `PATCH /academias/:id/equipos/:equipoId` asigna sede y categoría (admin).
  - `GET /academias/:id/ninos?q=&pestana=&equipo=&categoria=&pagos=&pagina=` (admin): pestañas activos, salida programada e inactivos con su conteo, filtros por equipo, categoría y pagos (al día, mora, riesgo = suele pagar tarde), búsqueda por niño, equipo, acudiente o celular, 25 por página. `GET /academias/:id/ninos/:personaId`: la ficha con equipos, acudientes y pagos.
  - `PUT /academias/:id/ninos/:personaId/acudientes` (admin): hasta 2 (quien ya tenía 3 o 4 los conserva, pero no suma otro), celular normalizado a E.164 (un número de 10 dígitos que empieza por 3 se toma como celular colombiano), sin repetidos. Quien sigue en la lista conserva su vínculo. El panel usa las rutas de a uno (`POST`, `PATCH`, `DELETE`) y `POST …/acudientes/:acudienteId/invitacion`, que da el enlace para entrar: ver «Invitación a un acudiente».
  - `GET|POST /academias/:id/sedes` y `/categorias` (leer cualquier rol, crear admin).
  - `GET /equipos/:equipoId/asistencia`: plantilla, promedio y las últimas 12 sesiones.
  - **Partidos** (`PartidosPanelService`, solo lectura, sin migración):
    - `GET /equipos/:equipoId/partidos?temporada=&competenciaId=` (cualquier rol con acceso al equipo): próximo, pendientes y jugados de la temporada, con el balance y las competencias. `competenciaId` acepta un uuid o `amistosos`. Un partido de campeonato trae además torneo, etapa ("Grupo A · Fecha 2"), hora, sede y cancha.
    - `GET /equipos/:equipoId/partidos/:partidoId`: la ficha completa con los mismos cálculos que `documentoPartido`: goles por tiempo, línea de goles, figura con las 4 estadísticas de la Carta MVP, tiros y atajadas, juego, defensa, tarjetas, minuto a minuto y plantel por nota. Si el partido es de otro equipo o está pendiente, responde 404.
    - `GET /equipos/:equipoId/partidos/:partidoId/pdf`: el mismo PDF que manda el bot.
    - `GET /academias/:id/partidos/proximos?dias=14` y `/partidos/recientes?limite=6`: los bloques del Inicio, con los equipos que el usuario puede ver.
    - `GET /familia/hijos/:personaId/partidos` y `/partidos/:partidoId`: los partidos del equipo del hijo. La ficha va recortada por la Ley 1581: los goles de otros niños salen como "Gol del equipo" y solo se muestra la línea del hijo (minutos, goles, asistencias, tarjetas, nota y si fue la figura).
  - `GET /academias/:id/cartera` (admin): la misma cartera de `/cartera`.
- Pendiente para las entregas siguientes: el código pago de respaldo (el canal WhatsApp en el ingreso está en la sección «WhatsApp para las familias»). El OpenAPI (`GET /api/v1/openapi.json`) y la asistencia por niño en el directorio los trajo #79; el ingreso por Telegram, passkeys WebAuthn y las tablas `intentos_ingreso`, `passkeys` y `retos_passkey` los trajo #85 (sección 3h).

### WhatsApp para las familias

Decidido el 23 de diciembre de 2026. Un solo número de Yako para todas las academias; cada mensaje dice de cuál viene. Los partidos en vivo (también en el panel, sección 3o) y los avisos del personal siguen en Telegram. Tres partes, un PR por parte:

1. **Recibir, responder y entrar** (en producción con el número de Yako; `WHATSAPP_ENABLED`). Sin migración.
2. **Consultas y preguntas a la IA** (en producción): botones de próximo partido, último resultado, mis pagos y abrir Yako, y preguntas libres sobre su hijo con el tope de 5 al día por persona. Sin migración.
3. **Avisos** (API construida, apagada con `WHATSAPP_AVISOS_ENABLED=false`): partido terminado, cobros y pagos, y comunicados. Fotos y reacciones siguen solo en el panel. Migración `0060_whatsapp_avisos`, solo aditiva: dos tablas nuevas con RLS y un tipo de aviso más para el personal.

**Costo.** Cuando un papá escribe se abren 24 horas para contestarle sin plantilla, y cada mensaje suyo las reinicia. Esas respuestas salen de 1.000 gratis al mes por número. Una plantilla se cobra siempre, incluso dentro de las 24 horas. Por eso un aviso sale como mensaje normal si la ventana está abierta y como plantilla solo si está cerrada.

**Reglas del ingreso (parte 1):**

- El mensaje lleva un código que vence en 5 minutos. Nunca entra sin tocar «Sí, soy yo», viendo en qué aparato: el enlace se puede reenviar.
- **Primera vez:** se reconoce por el celular que anotó la academia («¿Eres Ana, acudiente de Liam en …?») y al confirmar se conectan los niños que se le mostraron. Si después anotan a otro niño, ese entra con su enlace de invitación.
- **Celular oculto:** se pide con el botón oficial de WhatsApp. Un contacto reenviado no sirve.
- **Con cuenta de Telegram:** se suma a ella solo si es únicamente de familia y todos sus niños tienen anotado ese celular. Si no, entra por Telegram. Así un celular mal escrito no abre la cuenta de otra persona.
- **Sin vínculo:** no ve nada ni se le crea cuenta.
- No pasa por el `Router`: ningún comando del bot existe por WhatsApp. Máximo 20 respuestas por hora a cada persona.

**El personal por WhatsApp** (aprobado el 23 de diciembre de 2026; solo para entrar al panel):

- **Conectar:** quien ya entra con Telegram pide sumar su WhatsApp en Seguridad, manda el código y confirma en el chat, que le dice a qué cuenta. También al revés: quien solo usa WhatsApp suma su Telegram para registrar partidos. Nunca se reconoce a alguien del personal solo por el celular anotado.
- **Desconectar:** solo WhatsApp, y no si es lo único con lo que puede entrar. Después ese celular no vuelve a entrar por estar anotado en la ficha del niño: solo se suma otra vez desde Seguridad. Tampoco un celular anotado distinto del WhatsApp que la cuenta ya usa.
- **Invitación:** el enlace se acepta desde WhatsApp o Telegram y de una entra, con el cargo y los equipos que le dio la academia. «No soy yo» anula el enlace. Por WhatsApp, a quien no tiene cuenta se le pregunta si ya entra con Telegram, para que no quede con dos. Quien ya era del equipo entra igual.
- Un chat de una cuenta en uso no se cambia, aunque hoy esté suspendida o su hijo inactivo. La cuenta vacía que el bot de Telegram le crea a cualquiera no cuenta.
- La conexión usa `intentos_ingreso` con dueño desde el comienzo, sin migración: nunca se puede canjear por una sesión.

**Reglas de las consultas (parte 2):**

- Solo para quien ya tiene a su hijo conectado. Los niños se buscan en cada mensaje: si la academia lo quita, un botón viejo no muestra nada.
- **Una respuesta por mensaje**, que cabe en un solo envío. «Gracias» u «ok» no se contestan. Tope de 20 respuestas por hora y 40 al día por persona; al llegar se avisa una vez y después hay silencio.
- «¿Cuándo juega?» y «¿cuánto debo?» se contestan sin IA: ella solo ve partidos jugados, y así no gastan una de las 5 preguntas.
- Con varios hijos pregunta de cuál, salvo que lo nombre. En la IA sigue con el mismo hasta que nombre a otro.
- «Mis pagos» no aparece si la academia no cobra con Yako.
- **Otros niños:** los rankings de la IA (goleadores, asistencias…) traen los nombres del equipo, igual que por Telegram. Es una excepción aprobada por el usuario el 23 de diciembre de 2026, e incluye a los niños de familias que no autorizaron el muro de Comunidad: revisarla con el abogado antes del piloto. La ficha detallada, los partidos y los pagos siguen siendo solo de su hijo (lo hace cumplir el código), y a la IA solo le llegan alias.

**Reglas de los avisos (parte 3):**

- **Permiso:** al conectarse, el mismo mensaje pregunta si quiere avisos. Sin un «sí» no sale ninguno. «No más avisos» o «parar» los apaga al instante; «avisos» vuelve a preguntar. Se guarda cuándo respondió y qué texto vio.
- **Nunca por los dos canales:** a quien aceptó le llega por WhatsApp. Si apaga un tipo, no hay saldo o Meta no lo entrega, vuelve a Telegram; si tampoco tiene, lo ve en el panel.
- **Se arma al salir**, con los datos de ese momento: lo que ya se pagó o el niño que quitaron no sale. De 9 p. m. a 8 a. m. no sale nada. Los hermanos van juntos si es el mismo partido, comunicado o cobro con igual vencimiento.
- **Partido corregido:** WhatsApp no deja editar, así que va otro mensaje, a lo sumo uno por partido.
- Hasta 3 intentos, y nada después de 36 horas. En la base no se guarda el texto; los envíos se borran a los 90 días.
- **La bolsa:** cada academia puede mandar al mes sus niños activos × `WHATSAPP_MENSAJES_POR_NINO` (50). Es de toda la academia, no un tope por niño. Solo gastan las plantillas; lo que no se entrega se devuelve, y vuelve a empezar el día 1. La ven quienes tienen permiso de comunicados o de cartera (`GET /academias/:id/whatsapp/mensajes`), que también reciben un aviso al 80 % y al acabarse.
- Las plantillas están en `src/channels/whatsapp/plantillas.ts`. En los cobros, el botón trae el detalle al chat; en partidos y comunicados abre Yako.
- **Partido terminado** (28 de diciembre de 2026): dice el resultado, la nota del niño y su promedio de la temporada. Si no jugó, solo el resultado. El botón abre ese partido en la ficha de su hijo. Por Telegram y en la campana sigue diciendo lo que hizo.
- **Comunicados preestablecidos** (28 de diciembre de 2026): sin texto libre, para que no se usen como publicidad. Son nueve: cambio de entrenamiento, entrenamiento cancelado, citación, partido aplazado o cancelado, reunión, receso, documento pendiente, nuevo torneo y entrega de uniformes. La academia llena los datos y Yako arma el mensaje (`src/api/comunicados-tipos.ts`); por WhatsApp nombra a los hijos de cada familia. Citación y aplazado salen de un partido pendiente y van solo a ese equipo. El valor del torneo en Yako es por equipo, así que lo que paga cada niño lo escribe la academia. Migración `0061_comunicados_por_tipo`, solo aditiva: los comunicados viejos quedan igual, sin tipo.
- **Anuncios** (28 de diciembre de 2026, apagados con `WHATSAPP_ANUNCIOS_ENABLED=false`): la publicidad de la academia, con título, texto y una imagen, o un carrusel de 2 a 5. Solo le llegan a quien aceptó anuncios, un permiso aparte de los avisos que empieza apagado y se quita con «No más anuncios». Migración `0062_anuncios`, solo aditiva.
  - **Saldo aparte:** 4 al mes por niño activo (`WHATSAPP_ANUNCIOS_POR_NINO`), que no se acumulan, y después los paquetes comprados (`WHATSAPP_PAQUETES_ANUNCIOS`), que duran hasta que se gastan. No hay tope de frecuencia. Los paquetes son Promesa (200), Talento (450), Crack (900), Estrella (1.900) y Leyenda (4.200). Solo se cuenta lo entregado: se aparta al enviar y vuelve lo que falla o lleva 3 días sin confirmarse.
  - **Paquetes:** se piden en el panel, se pagan por transferencia y el comprobante llega al chat interno de Yako, donde se activan con `/facturacion`.
  - **Quién los envía:** quien administra la academia, y a quien le dé el permiso `anuncios_enviar`. Confirma que las imágenes son suyas y que las familias de los niños que salen lo autorizaron.
  - Siempre van con plantilla de marketing y nunca por Telegram. La familia los ve en Mensajes.
- **Todos los acudientes o solo el principal:** se escoge en cada comunicado y en cada anuncio (`soloPrincipal`). El principal se marca en la ficha del niño (`POST …/acudientes/:acudienteId/principal`); si nadie lo ha marcado, es el primero anotado. Si no ha entrado a Yako, le llega al otro. Los demás lo leen en Mensajes. Partidos y cobros siguen llegando a todos. Migración `0063_acudiente_principal`, solo aditiva: una columna, sin tocar los datos que ya están.
- Un comunicado llega una sola vez a quien tiene varios hijos, también por Telegram.

Falta para encenderlo: el número, las claves, el webhook y la publicación de la app en Meta (`docs/despliegue.md`). Para los avisos, además, aprobar las plantillas y las pantallas del panel (ajustes de la familia y saldo de mensajes).

### Invitación a un acudiente

Diseño aprobado el 23 de diciembre de 2026. Migración `0058_acudientes_invitaciones`, solo aditiva: una tabla nueva con RLS. Antes, anotar a un acudiente no le daba forma de entrar.

- **Un enlace por acudiente:** sirve una vez y vence a los 7 días (el de personal dura 14; este da acceso a datos de un niño). Sacar otro anula el anterior. La academia lo manda por WhatsApp o Telegram, o lo copia; el acudiente entra con Telegram.
- **Máximo 2 por niño.** Quien ya tenía 3 o 4 los conserva, pero no se suma otro hasta quedar en menos de 2.
- **Aceptar:** `/acudiente/:token` abre `t.me/Bot?start=acu_<código>_<ingreso>`. El bot pregunta si es esa persona y le dice en qué aparato va a entrar; al confirmar se conecta la cuenta y entra la página que estaba esperando. «No soy yo» anula el enlace y la academia lo ve. También sirve `/unirme <código>`. Quien ya tiene sesión acepta en la página.
- **Dos vínculos:** `acudientes_contacto.usuario_id` (el panel) y `usuarios_jugadores` (el bot). Entrar como familia ya acepta cualquiera de los dos.
- **Editar:** quien ya entró conserva su cuenta aunque cambie el celular. Si no ha entrado y cambia el celular, su enlace se anula.
- **Quitar:** deja de ver al niño de inmediato, en el panel y en el bot, y también los familiares que invitó. Su cuenta no se borra.
- **Privacidad:** la vista pública solo dice nombres de pila, y un enlace que ya no sirve no dice de quién era.

## 3g. Fase 2, entrega 3: panel en Next.js (repositorio aparte)

El panel vive en **calvocc/yako-panel** (no en este repositorio), con su propio `package.json`, lockfile y CI (formato, lint, tipos, vitest y build). Está publicado en Dokploy, en el proyecto Yako junto a `yako-bot` (app `yako-panel`, `Dockerfile` con Next.js standalone, variable `API_URL` = URL de `yako-bot`). Detalle en `docs/despliegue.md`.

- Next.js 16 (App Router). El navegador nunca habla con la API: el servidor del panel llama a `API_URL/api/v1` con `Authorization: Bearer`, tomando el token de su propia cookie httpOnly `yako_panel`. Por eso no depende de cookies entre sitios ni de CORS, y `PANEL_ORIGEN` no hace falta en este modo.
- Pantallas, sobre los endpoints de la entrega 1: Equipos (por sede, con buscador y detalle para asignar sede y categoría), Niños (directorio con pestañas, búsqueda, selector de equipo o categoría con autocompletar, filtro de pagos, paginación y ficha con acudientes), Asistencia, Cartera y Sedes. El entrenador (editor) solo ve Equipos, Asistencia y Sedes.
- Modo oscuro y claro, menú lateral en escritorio y barra inferior en celular.
- **Ingreso:** reemplazado en `yako-panel#1` por el ingreso sin contraseña con Telegram (QR + confirmación por botón) y passkeys WebAuthn (sección 3h). El ingreso por token (`pnpm admin:sesion`) queda plegado como respaldo administrativo.

## 3h. Fase 2, entrega 2: ingreso sin contraseña (Telegram + Passkeys WebAuthn)

Entregado y funcionando en producción en **calvocc/Bot-Yako#85** y **calvocc/yako-panel#1**, con diseño agnóstico de canal para sumar WhatsApp más adelante sin migrar datos ni rehacer endpoints.

- **Migración `0036_auth_intentos_y_passkeys`** (solo aditiva, RLS activo en las 3 tablas): `intentos_ingreso` (con `canal: telegram | whatsapp`, código corto de 8 caracteres, `secreto_hash` y vencimiento a 5 minutos), `passkeys` (credencial WebAuthn, clave pública COSE y contador anti-clonado) y `retos_passkey` (challenges de un solo uso con consumo atómico).
- **Confirmación con botón en Telegram (`src/auth/autorizar-ingreso.flujo.ts`):** `/start login_<codigo>` abre un flujo que muestra el dispositivo resumido y las caras disponibles, y exige tocar **✅ Sí, soy yo** o **❌ No fui yo** (editando el mensaje al resolver para retirar los botones). Separación estricta por canal y `aprobarPorCodigo(..., 'whatsapp', ...)` listo para el futuro webhook.
- **API `/api/v1/auth/*` y OpenAPI 3.1 (`src/auth/`):** `POST /auth/intento`, `GET /auth/intento/:id` (`X-Auth-Secreto`), `POST /auth/intento/:id/canjear`, `POST /auth/cambiar-cara`, `POST /auth/passkey/registro/{opciones,verificar}`, `POST /auth/passkey/ingreso/{opciones,verificar}`, `GET /auth/passkeys` y `DELETE /auth/passkeys/:id`, todos con `Cache-Control: no-store`. `GET /yo` incluye `carasDisponibles`. WebAuthn toma `PANEL_ORIGEN` por defecto (con overrides opcionales `WEBAUTHN_ORIGIN` y `WEBAUTHN_RP_ID`).
- **Panel (`calvocc/yako-panel#1`):** BFF en `/api/auth/*` (protegido con `X-Yako-Panel: 1` en escrituras autenticadas, QR generado localmente con `qrcode` y cookie httpOnly `yako_panel` sin exponer el token al navegador), pantalla `/ingresar` con Telegram + QR + polling serializado + Passkeys (`@simplewebauthn/browser`), y nueva pantalla `/a/[academiaId]/seguridad` (`Acceso y huella`) para activar, listar y quitar passkeys.
- **WhatsApp:** ver «WhatsApp para las familias». Falta el respaldo pago de código.

## 3i. Fase 2 cerrada: panel completo y alineación al diseño aprobado

Toda la funcionalidad web de la Fase 2 y su alineación visual contra el artifact aprobado quedaron fusionadas en `main` de **calvocc/yako-panel** (con respaldo del endpoint de cuentas por niño en **calvocc/Bot-Yako#87**):

- **Modernización técnica (`yako-panel#2`):** Tailwind CSS v4 (tokens "noche y dorado" + modo claro), librería UI reutilizable, gráficos interactivos, skeletons de carga, assets en WebP y CSP estricta.
- **Operación deportiva e invitados (`yako-panel#3` y `#6`):** Inicio del director (escudo, hero protagonista de partido con ilustración sobre cancha y franja "El mes en cifras" con pendientes), Niños completo (Lista/Cuadrícula, drawer lateral de ficha, cambios de estado, salida programada, historial y detección/fusión de duplicados), Equipos (tarjetas con 3 KPIs, selector rápido, carrusel de 3 cartas inclinadas con drawer, estadísticas con goles gigantes sobre franjas de cancha y drawer de rendimiento, entrenamientos con objetivo/ejercicios, enlaces de invitados), vista pública `/invitado` con cookie separada, y Asistencia + Alertas unificadas con anillo SVG `220×220` y círculos táctiles de sesiones.
- **Administración, finanzas e IA (`Bot-Yako#87`, `yako-panel#4` y `#7`):** Cartera con marcador de dígitos en recuadros dorados, `Suelen pagar tarde` y drawer de familia con BFF de cuentas y PDFs; Configurar cobros con bloques numerados, switches tipo píldora y vista previa sticky **Así lo ve la familia** (más tarifas por equipo, becas/descuentos y cobros puntuales); Facturación Yako con estado gigante, balón flotante y acordeón inline vía BFF; Comunicados con vista previa en vivo tipo burbuja de chat; Sedes agrupadas por categoría con avatares y horarios; y Asistente IA de la academia con calificación.
- **Portal de familias e ingreso (`yako-panel#5` y `#8`):** cabecera horizontal en escritorio y barra móvil fija, Inicio de familia con selector por hijo y panel lateral de pagos/mensajes, Ficha del hijo con foto autorizada (Ley 1581) y 3 círculos de stats, Pagos con línea Plataforma Yako discriminada y descarga de comprobantes/paz y salvo en PDF, Mensajes, Seguridad/Passkeys, cambio de cara `Academia ↔ Familia` (cookie 90 días para familias) e ingreso en 2 columnas.

## 3j. Fase 3 cerrada: satisfacción de las familias y alerta de retiro

Entregada en tres PRs limpios (**calvocc/Bot-Yako#90**, **calvocc/Bot-Yako#91** y **calvocc/yako-panel#9**), siguiendo `docs/yako-satisfaccion-retencion.md`, con las decisiones de su sección 10 cerradas y prototipo visual aprobado antes de escribir el frontend.

- **Decisiones aplicadas:** motor híbrido Score 0–100 en 4 pilares + overrides directos; tope de 2 preguntas cortas al mes por mensajería con respaldo sin límite de costo en `/familia`; enfriamientos de 7 días entre preguntas por familia y 60 días por misma pregunta; voz del niño cada 7 días (Telegram/panel) y 14 días (WhatsApp); entrenador sin acceso a respuestas individuales por defecto (solo agregados, configurable); toggles independientes por academia para voz del niño y encuesta de salida; niños sin acudiente incluidos como `per:<personaId>`.
- **PR 3A — Motor de riesgo, semáforo y API (`Bot-Yako#90`, migración `0037_retencion_y_satisfaccion`):**
  - Migración solo aditiva con 9 tablas nuevas (todas con RLS activo): `configuracion_retencion`, `autorizaciones_acudiente`, `semaforo_familia`, `semaforo_familia_historial`, `seguimientos_familia`, `preguntas_familia`, `respuestas_familia`, `encuestas_salida` y `actividad_familia`.
  - Motor puro (`src/retencion/calculo-riesgo.ts`), agrupación familiar Union-Find (`src/retencion/familias.ts`), cálculo diario en `POST /tareas/diarias` (`retencion_semaforo`) con avisos al director por Telegram (enfriamiento 30 días salvo empeoramiento ≥ 15 pts), migración automática de historial/seguimientos cuando cambia `clave_familia`, endpoints `/api/v1/academias/:academiaId/retencion/*` con OpenAPI 3.1, bloque de retención en `/alertas` y semáforo anonimizado vía `Seudonimos` en la IA de academia.
- **PR 3B — Encuestas, eventos de dominio y Ley 1581 (`Bot-Yako#91`):**
  - Reglas puras (`src/retencion/reglas-preguntas.ts`) validando límites de mensajería (`≤ 20` chars en etiquetas WhatsApp y `≤ 64` bytes en `callback_data` Telegram).
  - Consentimiento Ley 1581 (`AutorizacionesService`), bus liviano `EventosDominio` conectado a `EntrenamientosService` (voz del niño), `PartidosService` (pocos/cero minutos) y `NinosService` (encuesta de salida deduplicada 1 vez por retiro en 45 días con `score_al_salir`), tarea diaria `retencion_preguntas_diarias`, comandos de 1 toque en Telegram (`enc`, `sal`, `aut` sin cortar flujos en curso), endpoints de familia (`/api/v1/familia/autorizacion`, `/preguntas`, `/preguntas/:id/responder`, `/encuestas-salida/:id/responder`) y tracking silencioso en `actividad_familia`.
- **PR 3C — Panel Retención y Portal de padres (`yako-panel#9`):**
  - Nueva sección `/a/[academiaId]/retencion` con marcador editorial 🔴/🟡/🟢/Salida programada, alertas estructurales por equipo/categoría, pestañas **Familias**, **Tendencias** y **Configuración**, y Drawer lateral con desglose de señales, historial y formulario **"Hablé con la familia"**.
  - Integración del pulso de retención en Inicio del director y bloque de semáforo familiar en el Drawer de Niños.
  - Tarjetas interactivas de preguntas a 1 toque (con seguimiento automático cuando la respuesta es baja), encuesta de salida y switch de autorización Ley 1581 en `/familia`.

## 3k. Cierre de Fase 4 (Campeonatos), Gestión de Personal y Privacidad Ley 1581

Cerrado el 17–18 de diciembre de 2026 con migraciones 100% aditivas (`0038` a `0046`):

- **Fase 4 completa (4A–4E, `Bot-Yako#95`–`#106` y `yako-panel#10`–`#23`):** detallada entrega por entrega en [`docs/plan-torneos-saas.md`](plan-torneos-saas.md) §13 (modelo de torneos, formatos y plantillas, calendario editable con días de juego, planillas y aprobación concurrente, llaves en vivo con penales/gol de visitante, academia invitada con ciclo 30d/plan invitado, organizadores aliados `/o/[organizadorId]` con créditos y comprobante PDF, página pública `/torneos/[slug]` con privacidad Ley 1581 y avisos a familias).
- **Gestión de entrenadores y personal del staff (`Bot-Yako#107`, `yako-panel#24`, migración `0045`):** tablas `academia_personal`, `academia_personal_equipos` y `academia_personal_invitaciones`; matriz personalizable de 12 permisos por módulo + 5 perfiles rápidos (Director, Coordinador, Administrativo, Entrenador, Auxiliar); control granular en todos los controladores API y rutas del panel; sección `Personal`, accesos rápidos en Sedes y Equipos, y activación por enlace web (`/personal/invitacion/[token]`) o `/unirme YAKO-XXXXXX` con retrocompatibilidad automática sobre `usuarios_equipos`.
- **Temporadas reales (`Bot-Yako#108`, `yako-panel#25`):** la API expone `temporadasDisponibles` desde partidos cerrados reales (equipo, familia y `GET /academias/:id/temporadas`) para no mostrar años sin datos en el panel.
- **Privacidad y Ley 1581 completa en producto (`Bot-Yako#109`, `yako-panel#27`, migración `0046`):** tabla `solicitudes_privacidad` (radicados `YKP-XXXXXX`, plazo legal 15 días hábiles); páginas públicas `/privacidad` y `/terminos`; consentimiento Ley 1581 en el onboarding de padres (`/invitarjugador` → `/unirme`) y comando `/privacidad`; exportación JSON de datos en 1 clic (`/api/familia/datos/exportar`, ocultando teléfonos de terceros); y gestión de solicitudes para directores con anonimización segura del menor preservando partidos, eventos y facturas históricas.

## 3l. Niveles e insignias para jugadores

> **Estado (22 de diciembre de 2026):** Parte 0 (diseño) aprobada, Parte 1 (API) hecha, Parte 2 (panel) hecha. En producción con `Bot-Yako#118` y `yako-panel#35`.
>
> **Puntos configurables (22 de diciembre de 2026):** hecho, en producción con `Bot-Yako#120` (migración aditiva `0050_insignias_puntos`) y `yako-panel#36`. Los niveles pasan a llamarse Promesa, Talento, Crack, Estrella y Leyenda, con escudos nuevos.

### Contexto y decisiones

Son niveles ganables, al estilo de los rangos de vendedores (plata, oro, platino, diamante), para motivar a los niños y a sus familias a usar Yako. Las decisiones del usuario fueron:

- Sube de nivel **solo el niño**: la familia no suma puntos directos.
- El rendimiento deportivo cuenta, **con tope**, para que la constancia pese más que el talento.
- Hay **ranking del equipo**, con privacidad: ver más abajo.
- El nivel va **por temporada**. Cada temporada se arranca de cero y el nivel final queda en el historial («Crack 2026»).

**No hay que capturar nada nuevo.** Todo lo que se mide ya se registra:

- asistencia (`entrenamiento_presentes`);
- titulares, cambios y minutos (`partido_titulares`, `partido_tiempos`);
- eventos de partido (`eventos`);
- nota del partido (`src/eventos/puntaje.ts`) y figura del partido (carta MVP);
- partidos de torneo.

Los padres ven en el panel el nivel de su hijo y lo que le falta para subir. Cuando WhatsApp esté conectado, reciben el aviso «subiste a Crack».

### Los 5 niveles

**Promesa → Talento → Crack → Estrella → Leyenda.**

- En la base y en la API las claves siguen siendo `bronce`, `plata`, `oro`, `platino` y `diamante`: solo cambia el texto que se lee.
- Todos empiezan en Promesa al primer entrenamiento de la temporada.
- La temporada es el año calendario (`temporadaActual()` en `src/estadisticas/estadisticas.service.ts`).

### Puntos de la temporada

El director decide cuánto suma cada cosa en su academia. Estos son los valores de Yako, con los que arranca:

| Grupo          | Qué suma                                                  | Puntos        |
| -------------- | --------------------------------------------------------- | ------------- |
| **Compromiso** | Entrenamiento / cada 4 seguidos sin faltar / mes perfecto | 10 / 20 / 30  |
| **Partidos**   | Jugar / cada 10 minutos / sin tarjetas                    | 15 / 2 / 5    |
| **Arco**       | Atajada / penal atajado / salida o centro cortado         | 2 / 8 / 3     |
| **Defensa**    | Recuperación / rechazo / bloqueo / valla invicta          | 4 / 3 / 4 / 5 |
| **Mediocampo** | Asistencia / regate / pase                                | 5 / 2 / 1     |
| **Ataque**     | Gol / tiro al arco                                        | 5 / 1         |
| **Todos**      | Figura del partido / cada punto de nota sobre 6           | 10 / 0        |
| **Restan**     | Roja / amarilla                                           | 10 / 0        |

- **Por qué cambió:** antes las acciones de defensa y mediocampo solo contaban dentro de la nota, donde pesaban poco y los goles recibidos las borraban. Los atacantes y los arqueros tenían ventaja.
- **Una acción vale lo mismo para todos los niños.** Los grupos solo ordenan la pantalla: la recuperación de un delantero vale igual que la de un defensa.
- **La nota arranca en 0** porque ya incluye esas mismas acciones: con las dos se contaría doble. El director puede activarla.
- **Tope:** las acciones no pasan del 30 % del total (el director elige de 0 a 60 %), para que la constancia pese más que el talento.
- **Valla invicta:** sin goles en contra mientras jugó, y al menos medio partido.
- Faltas, tiros afuera y autogoles no suman ni restan. El total nunca baja de 0.
- **Límites:** enteros de 0 a 100, y entrenar o jugar tiene que dar puntos. Se guardan en `configuracion_insignias.puntos`; vacío significa los valores de Yako (`src/insignias/valores.ts`).
- **Cambiar los valores no baja a nadie:** antes de guardar se registra lo ganado con los anteriores. El director puede simular cuántos niños quedarían en cada nivel sin guardar nada.
- La nota del partido, la figura y `/stats` no cambian.

- Un entrenamiento sin ningún presente es una lista sin tomar: no cuenta ni corta rachas.
- El mes perfecto pide al menos 4 entrenamientos y se gana cuando el mes termina.
- Un partido sin reloj no da puntos por minutos, y tampoco se exigen. Con reloj, los minutos cuentan hasta la duración pactada: uno olvidado corriendo no regala puntos.
- Un suplente que no entró no suma el partido, aunque haya visto una tarjeta en el banco.

### Umbrales relativos

Cada nivel pide un porcentaje de los **puntos posibles**: lo que sumaría un niño que no falta nunca, con rachas y meses perfectos, que juega todos los partidos completos y sin tarjetas, y que llega al tope de las acciones. Así una categoría que entrena 2 veces por semana no queda en desventaja frente a una que entrena 4.

Los umbrales de Yako son Talento 15 %, Crack 35 %, Estrella 55 % y Leyenda 75 %.

- **Las acciones entran en el máximo (desde la migración `0051`):** al máximo de los partidos se le suma lo que las acciones pueden aportar sobre ellos (con el tope en 30 %, 30/70). Los entrenamientos no aumentan las jugadas que se piden. Antes sumaban sin estar en el máximo, y en un equipo que solo jugaba partidos 8 de 19 niños ya eran Leyenda. A un equipo que solo juega, no faltar nunca le da el 70 % (Estrella con los umbrales de Yako); Leyenda pide también jugadas. Si ninguna acción da puntos, no se exigen.
- **Los niveles guardados de 2026 se rehacen** con esta fórmula, por decisión del usuario: la migración `0051` los borra y se calculan de nuevo. Es la única excepción a «nadie baja»; partidos, eventos y jugadores no se tocan.
- **Un equipo que solo juega** (sin reglas ni entrenamientos y con un mes de partidos) se mide con los partidos que faltan a su ritmo, no con entrenamientos supuestos.
- **Por qué no 20 / 45 / 70 / 90 %:** el primer plan no contaba las rachas entre los puntos posibles. Al simularlo, con 70 % de asistencia ya se llegaba a Leyenda.
- **Lo que falta del año** sale de las reglas de entrenamiento activas y los partidos programados. Sin reglas, o si el equipo entrena menos de lo que dicen, se usa el ritmo que lleva. Sin reglas y con menos de un mes de historia, 2 por semana.
- **Quien entra a mitad de año** se mide desde su primer entrenamiento o partido, con un piso de 300 puntos sin contar las acciones (a la escala de los valores de la academia) para que un par de entrenamientos en diciembre no den Leyenda.
- **Nadie baja** de un nivel ya ganado en la temporada, tampoco si cambia de equipo o se unen dos fichas suyas. Las insignias sueltas sí siguen a los datos: si se corrige un partido, se corrigen.
- **Niño en dos equipos:** un nivel por equipo; su ficha muestra primero el más alto.
- Los porcentajes se cambian por academia.
- **Cuándo se guardan:** al cerrar un partido y una vez al día. En enero la tarea diaria repasa también la temporada anterior, para que cuente el mes perfecto de diciembre.

### Insignias sueltas

Son coleccionables y no cambian el nivel. Cada una se gana una vez por temporada y queda guardada:

- Primer gol, Hat-trick, Muro (5 atajadas en un partido) y Figura del partido.
- Racha de 10, Mes perfecto y Juego limpio (10 partidos sin tarjetas).
- Debut en torneo y Campeón de copa.
- Familia colaboradora, en tres grados (sección 3o). No suma puntos.

### Ranking del equipo y privacidad

Aplican la regla de padres (cada familia ve solo los datos de su hijo y los del equipo) y la Ley 1581:

- **Familias:** ven una tabla por equipo con el nombre corto («Juan C.»), el nivel y la barra de avance de cada niño, sin ids. Los puntos y su detalle solo los ve la familia de cada niño.
- **Orden:** por nivel y avance, no por puntos, para que quien llegó a mitad de año compita en igualdad.
- **Staff:** ve el ranking completo, con puntos.
- **Sin autorización:** el acudiente decide si su hijo sale con nombre corto (`autorizaciones_acudiente`, tipo `nombre_en_equipo`). Apagado por defecto: salen iniciales.
- **Academia:** puede apagar el ranking.
- **En Comunidad (sección 3n):** las subidas de nivel y las insignias se publican en el muro del equipo, con su propia autorización y sin puntos ni posiciones.

### Parte 0: diseño en el lienzo (aprobación antes del código)

1. **`PHijo`, la ficha del hijo para padres (celular y escritorio):**
   - tarjeta de nivel con la insignia, la barra «te faltan N puntos para Estrella» y el desglose de las 3 bolsas;
   - insignias ganadas, y las que faltan en gris;
   - historial de temporadas.
2. **Ranking del equipo:** una pestaña para padres y otra en `Equipos` para el staff, con puntos.
3. **Ficha del niño en `Equipos` (staff):** la misma tarjeta de nivel.
4. **Arte de las 5 insignias** en el estilo «noche y dorado», en modo oscuro y claro.

### Parte 1: API (hecha)

- **Motor puro en `src/insignias/`**, con specs: `puntos.ts` (bolsas, tope, rachas), `niveles.ts` (puntos posibles y umbrales), `logros.ts` (insignias sueltas) y `nombres.ts`.
- **Migración aditiva `0049_insignias`**, con RLS:
  - `insignias_niveles`: una fila por jugador, temporada y nivel alcanzado. Sirve para el historial, para no bajar a nadie y para avisar una sola vez.
  - `insignias_logros`: jugador, temporada, logro, fecha y partido de origen.
  - `configuracion_insignias`: umbrales y `ranking_activo` por academia.
- **`InsigniasService`:** calcula al leer, con los mismos partidos y notas de `/stats`, y solo escribe en sus tablas. Registra las subidas al cerrar un partido y en la tarea diaria `insignias_niveles`, que se puede repetir.
- **Endpoints:**
  - `GET /familia/hijos/:personaId/insignias`: nivel, puntos, insignias e historial.
  - `GET /familia/hijos/:personaId/equipos/:equipoId/niveles`: la lista del equipo, sin puntos. Con la lista apagada, `activo: false`.
  - `PUT /familia/hijos/:personaId/nombre-en-equipo`: el permiso del acudiente.
  - `GET /equipos/:equipoId/niveles`: para el staff, con puntos e insignias.
  - `GET /academias/:id/ninos/:personaId/insignias`: para el staff con `ninos_ver`.
  - `GET` y `PATCH /academias/:id/insignias/config`: lee el staff y cambia solo el director.
- **Telegram:** al cerrar un partido llega «Subieron de nivel: …». El primer cálculo de cada temporada no se anuncia. El aviso a las familias espera a WhatsApp.
- **Ley 1581:** anonimizar a un menor borra sus niveles e insignias.

### Parte 2: panel (`calvocc/yako-panel`, una PR)

- Las pantallas aprobadas en la Parte 0: tarjeta de nivel, insignias y ranking, para familia y staff, en celular y escritorio, en modo claro y oscuro.
- En la configuración de la academia: los umbrales y el interruptor del ranking.

### Verificación

1. **Specs del motor:**
   - tope del 30 %;
   - rachas y mes perfecto;
   - umbrales con equipos de 2 y de 4 entrenamientos por semana;
   - cambio de temporada;
   - una roja nunca deja los puntos en negativo.
2. **E2E:**
   - un niño con 90 % de asistencia llega a Leyenda sin goles;
   - un goleador que falta mucho no pasa de Oro;
   - un padre no ve los puntos de otro niño;
   - el ranking oculta los nombres sin autorización;
   - con el ranking apagado, no hay ranking;
   - cada subida se registra una sola vez.
3. **Local con Playwright:** con la semilla de Semillas FC, se cargan asistencias y un partido, y se revisan la ficha y el ranking en celular a 390 px y en modo claro.
4. **Producción:**
   - `pg_dump` antes de fusionar;
   - huella antes y después del despliegue, que debe salir idéntica porque solo hay tablas nuevas;
   - los niveles de los jugadores reales salen de sus datos actuales, sin escribir nada en ellos.
5. **Fusión:** nada se fusiona sin el pedido explícito del usuario.

## 3m. Vista del jugador

> **Estado (22 de diciembre de 2026):** Parte 0 (diseño) aprobada, Parte 1 (API) hecha, Parte 2 (panel) hecha. En producción con `Bot-Yako#123` y `yako-panel#37`.

El niño entra a ver su proceso sin usar la cuenta de sus papás. Los niveles se hicieron para motivarlo a él.

### Decisiones

- **El acceso lo da su acudiente** desde la ficha del hijo, con autorización expresa (Ley 1581), y lo quita cuando quiera.
- **Ve la nota** de cada partido, igual que la familia.
- **Solo ve lo suyo:** ni la lista de niveles del equipo ni los nombres de sus compañeros.
- **Solo mira:** no escribe nada en Yako, salvo su reacción en el muro y la denuncia de una foto.
- **Lo que cambia con Comunidad (sección 3n):** en el muro ve a los compañeros autorizados y las fotos de los partidos, y puede reaccionar y denunciar una foto. No sube fotos. El resto de su vista sigue igual.

### Qué ve y qué no

- **Mi inicio:** su ficha al estilo de la carta MVP (foto o silueta, nota promedio y sus cuatro jugadas más destacadas), su nivel, lo que viene y su último partido.
- **Mis partidos:** próximos y jugados, con minutos, nota y jugadas. En los goles sale «Gol tuyo», «Gol del equipo» o «Gol del rival».
- **Mis entrenos:** los próximos 14 días y su asistencia, que cuenta desde que llegó al equipo.
- **Mi nivel:** puntos, insignias e historial.
- **No ve:** pagos, comunicados, encuestas, autorizaciones, datos de sus papás, celulares ni otros niños.

### Cómo entra

1. El acudiente autoriza y sale un enlace (y su QR) de un solo uso que vence en 15 minutos.
2. El niño lo abre y toca **ENTRAR**. Ver la vista previa no gasta el enlace.
3. Ese aparato queda conectado 90 días, que se renuevan al usarlo.

El acceso se corta al instante si el acudiente lo quita, si el niño se retira o se anonimiza, si se revoca la autorización o si quien lo autorizó deja de ser su acudiente. Volver a autorizar no revive los aparatos de antes.

### Parte 1: API (hecha)

- **Migración aditiva `0052_accesos_jugador`:** tabla `accesos_jugador`, con RLS, y el tipo de autorización `acceso_jugador`. No toca ninguna fila existente. Solo guarda el SHA-256 de los tokens y un nombre corto del aparato.
- **Sesión aparte:** el niño no es un usuario, así que no usa `sesiones`. `JugadorGuard` solo acepta su token, y ese token no sirve en ninguna otra ruta.
- **Rutas del acudiente:** `GET`, `POST` y `DELETE /familia/hijos/:personaId/acceso-jugador`, y `DELETE …/acceso-jugador/:accesoId` para un solo aparato.
- **Entrada:** `POST /auth/jugador/vista` (de quién es el enlace) y `POST /auth/jugador` (entrar).
- **Rutas del niño:** `GET /jugador/yo`, `inicio`, `partidos`, `partidos/:id`, `entrenos`, `insignias` y `foto`, y `POST /jugador/salir`. Ninguna recibe a quién mirar.
- **Privacidad:** la exportación de datos lista los aparatos y anonimizar al niño los borra.
- **Prueba de seguridad:** `test/jugador.e2e-spec.ts` recorre todas las rutas reales de la API con el token del niño y exige 401 en las de adultos. Una ruta nueva queda cubierta sola.

### Parte 2: panel (`calvocc/yako-panel`, una PR)

- `app/jugador/*` con las pantallas aprobadas y cookie propia (`yako_jugador`), aparte de la de los adultos.
- La tarjeta «Acceso de tu hijo» en la ficha del hijo.
- El texto de la foto y `/privacidad` dicen que el niño también ve su foto.

## 3n. Comunidad: el muro del equipo

> **Estado (23 de diciembre de 2026):** entregas 1 a 4 en producción, API y panel. Falta la 5, planeada. El detalle está en [`docs/yako-comunidad.md`](yako-comunidad.md).

Una red privada por equipo. Yako publica solo los partidos, los niveles y las insignias; las familias y el entrenador suben fotos, y todos reaccionan.

### Decisiones

- **Los compañeros se ven entre sí**, con goles, faltas, tarjetas y autogoles. Es la única excepción a la regla de «cada familia y cada niño ven solo lo suyo», y vale solo dentro del muro. La ficha del partido sigue sin mostrar minutos ni notas de otros niños.
- **Con autorización del acudiente** (tipo nuevo, `muro_equipo`): la registra la academia en la matrícula o la da la familia al entrar. Sin ella, el niño no aparece ante los demás, y ni él ni su familia ven a los otros niños.
- **Los niveles y las insignias se publican solos** en el muro del niño y en el del equipo, sin puntos ni posiciones.
- **El familiar invitado** ve solo lo de su jugador, más el marcador y las fotos del equipo.
- **Las fotos necesitan los dos permisos** (`muro_equipo` y `foto_comunidad`) de cada niño marcado. Si la familia apaga el muro, los demás dejan de ver esas fotos, pero el niño y su familia siguen viendo las suyas.
- **Ante otras familias y niños**, quien sube una foto sale como «Familia de Mateo S.». El nombre del adulto solo lo ve el cuerpo técnico.
- **Un caso grave lo confirma la academia y solo Yako lo deshace:** descartarlo o levantar el bloqueo de la cuenta es revisión de Yako.
- **Arranca con la historia de 2026**, sin avisos y sin cambiar ningún dato existente.

### Entregas

Cada una lleva diseño aprobado en el lienzo, luego API y luego panel, un PR por parte. Las migraciones solo agregan.

1. **Muro y reacciones**, con niveles, insignias, autorización e historia de 2026.
2. **Fotos con autorización y denuncias**, siempre juntas.
3. **Familiares invitados.**
4. **Avisos agrupados**, en el panel y por Telegram. Por WhatsApp cuando esté conectado.
5. **El perfil viaja con el niño** entre academias: enlaza las dos fichas con permiso de la familia, sin mover datos.

### Entrega 1: API (hecha)

- **Migración aditiva `0053_comunidad_muro`:** tablas `publicaciones` y `reacciones`, con RLS, el tipo de autorización `muro_equipo` y las columnas `registrada_por` y `firmada_por`, que admiten nulo. No toca ninguna fila existente. Ensayada con datos inventados: las 89 tablas quedaron con la misma huella después de migrar y después de crear la historia.
- **Migración `0054_rls_faltantes`:** completa el RLS en las tablas de personal y privacidad. `test/rls.e2e-spec.ts` revisa que todas las tablas lo tengan.
- **`src/comunidad/`** crea las publicaciones al cerrar un partido y en la tarea diaria, después de los niveles. Solo escribe en `publicaciones`, y repetirlo no duplica nada.
- **`src/api/muro.service.ts`** aplica en cada lectura quién ve a quién. La autorización tiene efecto inmediato en los dos sentidos.
- **Rutas de la familia:** `GET /familia/hijos/:personaId/equipos/:equipoId/muro`, `…/partidos/:partidoId`, `…/jugadores/:jugadorId`, `PUT …/publicaciones/:publicacionId/reaccion` y `PUT /familia/hijos/:personaId/muro/autorizacion`.
- **Rutas del niño:** las mismas de lectura y reacción, en `/jugador/equipos/:equipoId/muro`.
- **Rutas del cuerpo técnico y la academia:** las mismas en `/equipos/:equipoId/muro`, más `GET …/autorizaciones` y `POST /academias/:academiaId/ninos/:personaId/muro/autorizacion`.
- **Privacidad:** exportar los datos trae las publicaciones y las reacciones, y anonimizar las borra.
- **Panel:** `/familia/muro` y `/jugador/muro`, y la pestaña MURO del equipo con la lista de autorizaciones. Las tres caras comparten `components/muro/`.

### Entrega 2: fotos y denuncias (hecha)

- **Migración aditiva `0055_comunidad_fotos`:** tablas `fotos`, `foto_personas`, `denuncias_foto` y `comunidad_bloqueos_graves`, con RLS, el tipo de autorización `foto_comunidad` y `foto_id` en `reacciones` (su `publicacion_id` ahora admite nulo). No toca ninguna fila existente: la huella de producción salió igual antes y después del despliegue.
- **`src/comunidad/comunidad-fotos.service.ts`** guarda las fotos en el R2 privado, sin ubicación ni datos del aparato, y revisa los permisos en cada consulta. También resuelve denuncias, y su tarea diaria borra la evidencia vencida; si el depósito falla, lo reintenta al día siguiente.
- **Reincidencia:** primera foto retirada, aviso; segunda, 30 días sin subir; tercera, pierde el permiso.
- **Caso grave:** al confirmarlo, la academia bloquea la cuenta, que pierde el acceso y deja de recibir avisos. También puede retirar la foto sin bloquear. Al levantar el bloqueo vuelven la ficha y los equipos que tenía.
- **Rutas de fotos:** `GET` y `POST /partidos/:partidoId/fotos`, `GET /comunidad/fotos/:fotoId`, `PUT …/reaccion` y `POST …/denunciar`. El niño tiene las suyas en `/jugador`, sin subir.
- **Rutas de la academia:** `GET /academias/:academiaId/comunidad/denuncias`, `GET …/:denunciaId/foto` y `PATCH …/:denunciaId`.
- **Rutas de Yako** (con `YAKO_ADMIN_SECRETO`; sin él responden 404): `GET /yako/comunidad/casos-graves`, `POST …/denuncias/:denunciaId/descartar-grave` y `POST …/bloqueos/:bloqueoId/levantar`. No tienen pantalla.
- **Configuración:** `COMUNIDAD_EVIDENCIA_DIAS` (90) y `COMUNIDAD_EVIDENCIA_GRAVE_DIAS` (365), hasta que el abogado defina los plazos.
- **Panel:** pestaña Fotos en el partido para la familia, el niño y la academia, subida, visor, permiso de fotos y la sección «Fotos denunciadas». Las piezas están en `components/fotos/`.

### Entrega 3: familiares invitados (hecha)

- **Migración aditiva `0056_familiares_invitados`:** tabla `familiares_invitados`, con RLS, y la columna `invitado_id`, que admite nulo, en `reacciones` y `denuncias_foto`. Las dos reglas de «un solo autor» se cambian para contar también al invitado. No toca ninguna fila: ensayada con filas inventadas, quedaron iguales.
- **`src/api/familiares-invitados.service.ts`** maneja el enlace, la sesión y los cupos. En cada pedido comprueba que nadie le haya quitado el acceso, que el niño siga activo y que quien lo invitó siga siendo su acudiente.
- **El muro y las fotos** reconocen una cuarta cara, `invitado`: sus respuestas no llevan nombres ni identificadores de otros niños o de sus familias.
- **Rutas de la familia:** `GET` y `POST /familia/hijos/:personaId/familiares`, `POST …/:invitadoId/enlace` y `DELETE …/:invitadoId`.
- **Rutas de la academia:** `GET /equipos/:equipoId/muro/familiares` (la ve quien ve el equipo) y `POST /academias/:academiaId/ninos/:personaId/familiares/:invitadoId/quitar`, con motivo y el permiso `ninos_editar`.
- **Rutas del familiar:** `POST /auth/familiar/vista` y `POST /auth/familiar` para entrar, y `/familiar/yo`, `/familiar/equipos/:equipoId/muro`, `/familiar/partidos/:partidoId/fotos`, `/familiar/fotos/:fotoId` y `/familiar/salir`. Su token no sirve en ninguna otra ruta. Un 401 trae `causa`: `retirado` o `vencido`.
- **Privacidad:** salen al exportar los datos, se borran al anonimizar al niño y pasan a la ficha que queda al fusionar duplicados, junto con los acudientes del niño.
- **Panel:** los acudientes invitan y quitan desde la ficha del hijo, el familiar entra a su propia vista y la academia ve la lista en la pestaña MURO.

### Entrega 4: avisos (hecha)

Las reglas completas están en [`docs/yako-comunidad.md`](yako-comunidad.md), sección 8.

- **Familia y niño** (migración aditiva `0057_comunidad_avisos`): el partido al terminar y un resumen diario de fotos y reacciones. La familia también los recibe por Telegram; el niño, solo en Yako.
- **Personal** (migración aditiva `0059_avisos_staff`): a quién le llega lo deciden sus permisos y sus equipos, no su cargo. Lo que está por resolver sigue arriba hasta que alguien lo atiende.
- **Panel:** campana, lista y ajustes en `/familia/avisos` y `/a/[academiaId]/avisos`; el niño tiene la campana y la lista, sin ajustes. Las piezas comunes están en `components/avisos/`.
- **Dependen del reloj del bot** (`Bot-Yako#136`), que corre cada hora.
- **Falta** mandarlos por WhatsApp cuando esté conectado.

### Fotos al terminar el partido (hecho)

Son los dos detalles de fotos que faltaban de [`docs/yako-comunidad.md`](yako-comunidad.md) (4.1, 4.2 y 8). Sin migraciones: no guardan nada nuevo.

- **Invitación a subir fotos:** va en el mismo mensaje de Telegram de «partido terminado», con el botón «Subir fotos» para quien puede subir. No hay mensajes nuevos ni recordatorio. Quien cierra el partido la recibe en el chat, después del resumen.
- **Cantidad de fotos:** campo `fotos` en los partidos jugados de `GET /equipos/:equipoId/partidos`, `GET /familia/hijos/:personaId/partidos` y `GET /jugador/partidos`. Cada quien cuenta solo las que puede ver, con la misma regla de la galería. Un enlace temporal de invitado no la recibe.
- **Panel:** la cámara con el número abre las fotos de ese partido. El panel lateral ya abre bien al entrar directo por un enlace, como el que recibe el entrenador.

### Antes del piloto

- Subir una foto real desde un celular y comprobar que se ve en el partido y en el muro: en producción todavía no se ha subido ninguna.
- Cerrar un partido real y comprobar en un teléfono que llega «Subir fotos» y que abre la pantalla de subir.
- Hacer una invitación real de principio a fin: a un acudiente y a un familiar.
- Vincular a las familias de 2015 Azul con la invitación a acudientes. Al 23 de diciembre de 2026 ninguno ha conectado su cuenta.
- Revisar con el abogado las autorizaciones, el compromiso del familiar invitado con las fotos, el texto nuevo de `/privacidad`, los niños del equipo rival en las fotos, los plazos de evidencia, el reporte a las autoridades y el Decreto 769 de 2026.

## 3o. Partidos en vivo desde el panel y familias colaboradoras

En producción desde el 29 de diciembre de 2026 (`Bot-Yako#155`, `yako-panel#60`). El bot sigue igual y los dos se pueden usar a la vez en el mismo partido.

### Decisiones

- El entrenador escoge acudientes **para un partido o para toda la temporada**. No pasan a ser personal: no ven fichas, cobros ni nada más de la academia.
- El acudiente puede hacer **todo, también cerrar** el partido. No puede crear, escoger a otros ni reabrir.
- **Sin puntos, solo insignia:** el nivel depende solo de lo que hace el niño.
- Lo que cierra un acudiente lo reabre el entrenador; los demás partidos cerrados, solo el director.
- Quien registra ve dorsal y **nombre completo** desde que la academia acepta los términos `v2` (sección 3p). Antes de eso, nombre corto, o iniciales si esa familia no autorizó `nombre_en_equipo`.

### Cómo funciona

- **Crear:** con formulario o escribiéndolo en una frase que la IA convierte en datos. Los de campeonato siguen saliendo del calendario.
- **En vivo:** la misma pantalla para entrenador y acudiente, con las reglas del bot: titulares, reloj, cambios, deshacer y corregir. Lo que anotan dos personas se une solo (sección 3p). También después de jugado, sin reloj.
- **Mala señal:** desde la sección 3p, todo el partido se puede registrar y cerrar sin internet.
- **Protecciones:** no se anota nada a quien está en la banca con el reloj andando; un tiempo que nadie terminó en 3 horas se cierra con lo que duraba; y no se cierra con un marcador que cambió mientras se confirmaba.
- **Avisos:** al escogido, por la campana y Telegram, con «No puedo», que le avisa al entrenador. Por WhatsApp no sale solo: el entrenador manda el enlace desde el suyo.
- **Insignia «Familia colaboradora»:** 1, 5 y 10 partidos cerrados en la temporada con al menos un evento registrado por la familia. Dos acudientes en el mismo partido cuentan una vez. No cuenta partidos de antes.

### Dónde está

- Migración `0066_colaboradores`, solo aditiva: tabla `partido_colaboradores` con RLS y los tipos de aviso `registrar` y `colaborador_no_puede`.
- API: `src/api/partido-vivo.service.ts` (acceso comprobado en cada petición) y `src/partidos/colaboradores.service.ts`.
- Panel: `components/vivo/` y `lib/vivo.ts`.

### Falta

- Registrar un partido real desde un celular en la cancha, con un acudiente escogido.

## 3p. La app de Yako: instalar, avisos y uso sin señal

En producción desde el 29 de diciembre de 2026, en tres partes. Es la misma página de siempre: no pasa por las tiendas de aplicaciones.

### Parte 1: instalar y avisos (`Bot-Yako#158`, `yako-panel#62`)

- **Instalar:** en Android, con el botón «Instalar Yako»; en iPhone, desde Safari con «Agregar a inicio». Dentro de WhatsApp y otras aplicaciones se pide abrirlo en el navegador.
- **Avisos al celular o al computador (push):** no tienen costo por mensaje. En Android y computador llegan sin instalar; en iPhone hay que instalarla (iOS 16.4 o más). Los textos son cortos, sin montos ni datos delicados de los niños.
- **Cada persona escoge por dónde:** Yako, WhatsApp y Telegram en cualquier combinación, o ninguno. La campana guarda todo siempre. El silencio de 9 p. m. a 8 a. m. y la agrupación de hermanos siguen igual.
- Las claves van en `PUSH_VAPID_PUBLICA` y `PUSH_VAPID_PRIVADA`. Cambiarlas obliga a todos a volver a activar los avisos.

### Parte 2: pasar lista (`Bot-Yako#159`, `yako-panel#63`)

- Se pasa lista y se agregan entrenamientos desde el panel, con o sin señal. El bot sigue funcionando.
- Si dos personas pasan la misma lista, vale la última marca de cada niño.

### Parte 3: partido sin señal (`Bot-Yako#160`, `yako-panel#64`)

- **Un partido completo sin internet:** titulares, tiempos, eventos y cierre. Hay que abrirlo antes una vez con señal, hasta ver «Listo para usar sin señal». Sale solo al volver la conexión, con el minuto en que se tocó cada cosa.
- **Repetidos, por reglas y sin IA:** lo mismo anotado por dos personas con menos de un minuto de diferencia se une solo y se puede separar. Un gol con más diferencia que pudo ser el mismo no cuenta hasta que alguien responda «¿Fue el mismo gol?».
- **Partido ya cerrado:** lo que otra persona tenía sin enviar todavía entra hasta dos días después del cierre, si se tocó antes de cerrar o en los 15 minutos siguientes. Después, el resultado solo cambia reabriendo el partido.
- **Nombres completos:** los ve quien registra desde que la academia acepta los términos `v2`, donde confirma que tiene la autorización de cada jugador o de su acudiente. No reemplaza esa autorización. El muro, las fotos y los torneos públicos conservan la suya.
- **En el celular:** los nombres guardados se borran al cerrar sesión, y Yako avisa antes si queda algo por enviar. En iPhone solo se envía al abrir Yako.

### Dónde está

- Migraciones, solo aditivas y con RLS en las tablas nuevas: `0068_avisos_push`, `0069_lista_entrenamiento` y `0070_partido_sin_senal`.
- API: `src/api/sincronizar-vivo.service.ts` y `src/eventos/repetidos.ts`.
- Panel: `public/sw.js`, `components/app/`, `components/lista/`, `components/vivo/` y `lib/vivo.ts`.

### Falta

- Probar en iPhone real los avisos, pasar lista y el partido sin señal. En Android ya se probaron los avisos.
- Que un abogado revise la cláusula «Nombres de los jugadores».

## 3q. Lo que todavía no se puede desde la app

Salió del resumen de funciones por canal del 29 de diciembre. El orden es el de prioridad. Los puntos 1 y 2 están en producción desde ese mismo día; faltan el 3 y el 4.

### 1. Crear la academia desde la página principal (hecho)

En producción (`Bot-Yako#162`, `#164`; `yako-panel#66`). Antes una academia solo nacía por Telegram, y la página principal apenas recibía una solicitud que alguien de Yako atendía. Diseño en el lienzo, fila «Lo primero: crear la academia y a quien la dirige».

Decidido:

- La academia se crea desde la página principal, junto con la cuenta de quien la dirige.
- Se piden la ciudad y el celular. La ciudad es un selector que autocompleta con todos los municipios de Colombia.
- **El bot de Telegram pide los mismos datos y aplica las mismas reglas.** Una sola pieza crea la academia, venga de la página, del perfil o del bot (`src/academias/fundar-academia.service.ts`).

Reglas aprobadas:

- **Datos:** nombre de la academia, ciudad, nombre de la persona, celular y aceptación de los términos.
- **Ciudad:** los 1.122 municipios, islas y áreas no municipalizadas de la DIVIPOLA del DANE, con su departamento, porque hay nombres repetidos (La Unión está en cuatro). Busca sin importar tildes. Se guarda el código, no el texto. La lista va en el repositorio.
- **Celular:** es el dato de contacto de quien dirige. Lo que da acceso es la confirmación en el chat, no el número escrito.
- **Migración solo aditiva:** la ciudad de la academia, vacía en las que ya existen, y la tabla `altas_academia` (`0071`). El celular queda en la ficha de quien dirige. Un formulario que nadie confirma se borra al día siguiente.
- **Confirmar en el chat:** por WhatsApp o Telegram, con el mismo código que ya usan las invitaciones. La academia, la cuenta y el cargo de dirección se crean juntos al confirmar, nunca antes: un formulario a medias no deja nada.
- **Al entrar:** tres pasos que se marcan solos (equipo, jugadores, personal) y la fecha en que termina la prueba. Usa los días de `YAKO_DIAS_PRUEBA`.
- **Quien ya usa Yako** la crea desde su perfil, con la misma cuenta.
- **Una prueba por persona.** Si ya dirige una academia, entra a esa; para otra, pide ayuda.
- **La solicitud de hoy se conserva** como «Prefiero que me ayuden».
- **Contra abusos:** la confirmación desde un chat real, un campo trampa y un máximo de 5 intentos por hora con el mismo celular. No hay un tope general: un robot dejaría a todos sin poder crear la suya.
- **Una sola cuenta.** Al confirmar por WhatsApp, a quien ya está en Yako con ese celular (acudiente o personal) se le pide entrar como siempre, y quien ya usa Telegram puede decirlo con un botón.
- **Corregir los datos o cambiar de chat** anula la solicitud anterior, para que no nazca una academia con el error. Si ya la habían confirmado, vale esa.

Dónde está: `/crear-academia` en el panel (`components/crear-academia/`) y `src/auth/alta-academia.service.ts` en la API.

Falta probar la confirmación con un WhatsApp y un Telegram reales: hasta ahora se simuló.

### 2. Equipos, jugadores y acudientes (hecho)

En producción (`Bot-Yako#163`; `yako-panel#66`). Es lo que sigue después de crear la academia. Antes los equipos y los jugadores solo se creaban por Telegram, así que una academia que usara solo la app no podía armar su plantilla. Diseño en el lienzo, filas «Equipos: crear, editar y archivar» y «Jugadores y acudientes desde la app».

Decidido:

- Crear, editar y «eliminar» equipos y jugadores desde la app. Eliminar nunca borra: archiva y se puede recuperar.
- El acudiente se crea ahí mismo, al agregar al jugador.

Reglas aprobadas:

- **Equipo:** nombre, formato, categoría, sede y entrenador. Archivarlo pregunta si sus niños pasan a otro equipo o quedan sin equipo. No se archiva con un partido en juego ni con un torneo sin terminar.
- **Jugador:** uno por uno, pegando una lista que se revisa antes de guardar, o trayéndolo de otro equipo. Si ya está en la academia, se pregunta si es el mismo, para no duplicarlo ni cobrarlo dos veces.
- **Sacar del equipo no es retirar de la academia.** Lo primero libera el dorsal y conserva sus cifras. Lo segundo sigue como hoy: deja de cobrarse al cierre del mes.
- **Acudiente:** nombre, celular y parentesco, con el enlace de invitación listo para enviar. Se mantiene el máximo de 2 por niño.
- **Permisos:** crear y archivar equipos, quien edita equipos y tiene todos los de la academia. Agregar y editar jugadores, quien edita ese equipo. Anotar acudientes, quien edita niños.
- **Migración solo aditiva (`0072`):** la fecha de archivado del equipo y una marca en los niños que salieron por eso, para que vuelvan si se recupera. Las listas, los avisos, los cobros y el bot dejan de ofrecer los archivados; las cifras y los partidos se conservan.

Cómo quedó la API:

- **Equipos** (`src/api/equipos-panel.service.ts`): crear, editar, ver qué impide archivar, archivar, listar archivados y recuperar. Un equipo archivado se consulta, pero no se le escribe. Conserva su nombre: para reusarlo hay que recuperarlo.
- **Jugadores** (`src/api/plantilla.service.ts`): agregar con su acudiente e invitación, revisar una lista pegada, guardar varios (el que falla no detiene a los demás), traer de otro equipo, sacar, devolver y editar. Quien no tiene todos los equipos a cargo solo sabe que un niño de otro equipo ya existe (`vinculable: false`, sin fecha ni equipos): lo agrega la dirección.
- **Entrenadores del equipo:** solo se escoge a quien ya puede editar equipos. Dar ese permiso sigue siendo de quien maneja el personal.
- **Volver a agregar a un retirado** lo reactiva y se cobra de nuevo, así que lo hace solo quien edita niños.
- **Mensualidad propia:** si el equipo archivado tenía un valor propio, sus niños pasan a pagar el general, o el del equipo al que pasen. La pantalla lo dice antes de archivar.
- **En el bot,** quien coordina y crea un equipo ya no queda como director de toda la academia.

Cómo quedó el panel (`components/plantilla/`, `lib/plantilla.ts`):

- **La lista pegada** se guarda por partes: lo que está bien entra y lo que falta se corrige ahí mismo, sin repetir a los ya guardados. Una fecha que no se entiende se muestra como venía.
- **Traer de otro equipo** no tiene tope: el panel los manda en tandas de 60.
- **«Sin acudiente»** sale junto a cada niño que no tiene, para que quien dirige sepa a quién le falta.
- **Al archivar todos los equipos,** la academia conserva su inicio, con pagos e invitaciones por resolver.

### 3. Preguntarle a la IA desde la app

Las familias preguntan por su hijo en Telegram y WhatsApp, y el personal por un equipo en Telegram. Falta llevar las dos cosas a la app, con los mismos límites y la misma privacidad.

### 4. Avisos por WhatsApp y pago en línea

- Los avisos por WhatsApp están construidos y apagados. Se encienden cuando un abogado revise la política.
- Pagar en línea (Wompi) no existe todavía. Hoy la academia registra cada pago.

## 3r. Yako para familias (entrega 1 construida, en piloto cerrado)

Vender también al padre que quiere llevar el avance de su hijo, sin que su academia use Yako. El detalle está en [`yako-familias.md`](yako-familias.md).

- **Gratis siempre, con el primer partido completo, y dos planes pagos:** Jugador y Equipo. Un código compartido por WhatsApp junta lo que anotan varias familias en el mismo partido.
- **Racha deportiva,** en la que descansar también cuenta, con retos e insignias.
- **Si la academia se une, el plan de la familia no cambia:** quien ya pagó sigue con todo hasta su fecha, sin descuentos ni abonos. Las demás familias de la academia tienen el Gratis un poco ampliado: todo lo que ven hoy, más la racha básica y el reto de la semana. Pagar no da ventaja en el ranking.
- **Precios y reglas de referidos en el `.env`,** aparte de los de academias.
- **Antes de abrirlo al público:** revisión legal de los datos de niños de otras familias. Se cobra primero por Nequi; Wompi va después.

**Construido en la entrega 1:**

- Crear el equipo en `yako.futbol/crear-equipo`, confirmando por WhatsApp o Telegram. Ninguna página pública lleva todavía allá.
- Código para invitar, que se cambia o se apaga, con límite de intentos. El dueño confirma a cada familia y ve si su celular está comprobado.
- Partidos en vivo o después de jugados. Cada familia anota según su plan, y la pantalla de match suma lo que falte.
- Juntar dos equipos creados por separado, sin borrar nada.
- Los 30 días gratis que cuenta el código no bloquean nada y salen en la entrega 3, con el plan Gratis.
- Estos equipos no entran en facturación, cobros, torneos, tareas diarias de academias ni en la administración.

Entregas: 0 diseño (lista), 1 equipo de familias y match (lista), 2 racha y retos, 3 planes y cobro, 4 paso a la academia. Entre la 2 y la 3 hay un piloto con unas 25 familias.

## 3s. Administración de Yako (entregas A y B construidas)

Área del panel solo para quien maneja Yako: retos por semana y posición, insignias (también sorpresa), academias registradas y familias que pagan. Sin nombres ni cifras de niños. El detalle está en [`yako-administracion.md`](yako-administracion.md).

Entregas: A acceso y academias (lista), B retos e insignias (lista), C familias que pagan. C va después de la entrega 3 de familias.

## 4. Valores por definir (van en `parametros_facturacion`, no en el código)

- Precio por niño: ya definido (`Bot-Yako#157`). Base de $2.500 (`YAKO_PRECIO_POR_NINO`): los primeros 100 niños al 100 %, del 101 al 250 al 80 % y desde el 251 al 60 %. O cobro a las familias, 60 % para Yako y 40 % para la academia (`YAKO_PORCENTAJE_REPARTO`). Un precio especial manda sobre los tramos.
- Días de gracia: 30 a 60.
- Día de paso a solo lectura: 10 o 15.
- Ventana de referidos y regla de torneo gratis.
- Precio por torneo, valor del crédito y tope de IA del plan invitado (`plan-torneos-saas.md` §14).

## 5. Archivos críticos

- Nuevos:
  - `src/db/schema/facturacion.ts`, `src/db/schema/cobros.ts`, `src/db/schema/retencion.ts`
  - `src/facturacion/*`, `src/cobros/*`, `src/retencion/*`, `src/core/eventos-dominio/*`, `src/pagos/wompi.*`, `src/api/*`, `src/auth/*`, `src/tareas/*`
  - `src/textos/facturacion.ts`, `src/textos/retencion.ts`
- Se modifican:
  - Esquema y servicios: `src/db/schema/organizacion.ts` (`personas`), `src/jugadores/jugadores.service.ts`, `src/academias/academias.service.ts`.
  - Filtros de niño activo: `src/identidad/membresias.service.ts`, `src/entrenamientos/entrenamientos.service.ts`.
  - Bot y configuración: `src/conversacion/router.service.ts` (solo lectura), `src/conversacion/comandos.ts`, `src/config/env.schema.ts`, `src/app.module.ts`.
- Documentación: guardar la definición de producto como `docs/yako-saas-producto.md` y este plan como `docs/yako-saas-plan.md`, y corregir la tabla "Estado" del README.

## 6. Verificación

- En cada PR: `pnpm test`, `pnpm test:e2e`, `pnpm lint`, `tsc --noEmit` y `pnpm db:check`.
- Facturación: specs puras de las reglas de la sección 6.4, más un e2e del ciclo mensual con el reloj inyectado.
- Webhook de Wompi: eventos firmados válidos, con firma inválida y duplicados, más una prueba en el sandbox.
- El trabajo se sube a la rama `claude/dazzling-faraday-tsqa7q`, un PR por entrega cuando lo pidas.
