import type { MensajeEntrante, RespuestaBot } from '../channels/channel.types';
import { cumpleRol, type Rol } from '../identidad/roles';
import { textos as textosComunes } from '../textos/comunes';

/**
 * Catálogo de comandos. Es la fuente de `/ayuda` y del menú que se registra en
 * BotFather, así que agregar un comando en un solo lugar lo hace visible en los
 * dos.
 *
 * Los nombres no llevan espacios: el menú de comandos de Telegram no los admite,
 * así que `/partido nuevo` funcionaba como texto pero nunca aparecía en el
 * autocompletado (C8).
 */
export interface DefinicionComando {
  nombre: string;
  descripcion: string;
  /** Rol mínimo, tal como se muestra en /ayuda. */
  rolMinimo: 'cualquiera' | 'viewer' | 'editor' | 'admin';
  /** Sirve a quien dirige una academia que todavía no tiene equipos. */
  sinEquipos?: boolean;
  /** Si es false, no se ofrece en el menú (pero sigue funcionando). */
  visible?: boolean;
}

export const COMANDOS: readonly DefinicionComando[] = [
  {
    nombre: 'start',
    descripcion: '👋 Crear tu academia o entrar con un código',
    rolMinimo: 'cualquiera',
  },
  { nombre: 'ayuda', descripcion: '❓ Ver qué puedo hacer', rolMinimo: 'cualquiera' },
  {
    nombre: 'unirme',
    descripcion: '🔑 Sumarte a otro equipo con un código',
    rolMinimo: 'cualquiera',
  },
  { nombre: 'equipos', descripcion: '🏷️ Ver tus equipos', rolMinimo: 'viewer' },
  {
    nombre: 'mishijos',
    descripcion: '👨‍👩‍👧 Ver los jugadores a los que estás vinculado',
    rolMinimo: 'cualquiera',
  },
  {
    nombre: 'nuevoequipo',
    descripcion: '🏷️ Crear un equipo o categoría',
    rolMinimo: 'admin',
    sinEquipos: true,
  },
  { nombre: 'plantilla', descripcion: '📋 Ver o editar los jugadores', rolMinimo: 'viewer' },
  {
    nombre: 'editarjugador',
    descripcion: '✏️ Cargar posición y datos de un jugador',
    rolMinimo: 'editor',
  },
  { nombre: 'invitar', descripcion: '🔑 Generar un código de invitación', rolMinimo: 'admin' },
  {
    nombre: 'invitado',
    descripcion: '🔗 Enlace temporal de solo lectura para un equipo',
    rolMinimo: 'admin',
  },
  {
    nombre: 'invitarjugador',
    descripcion: '🔑 Vincular a un papá/tutor con un jugador puntual',
    rolMinimo: 'editor',
  },
  { nombre: 'permisos', descripcion: '🔒 Cambiar el rol de alguien', rolMinimo: 'admin' },
  {
    nombre: 'cobros',
    descripcion: '💵 Mensualidades, becas y pagos de las familias',
    rolMinimo: 'admin',
  },
  { nombre: 'cartera', descripcion: '📒 Quién debe y cuánto', rolMinimo: 'admin' },
  {
    nombre: 'mispagos',
    descripcion: '🧾 Ver las mensualidades de tus hijos',
    rolMinimo: 'cualquiera',
  },
  {
    nombre: 'ninos',
    descripcion: '👥 Activar o inactivar niños de la academia',
    rolMinimo: 'admin',
  },
  {
    nombre: 'facturacion',
    descripcion: '💳 Ver la facturación de Yako y cómo pagar',
    rolMinimo: 'admin',
    sinEquipos: true,
  },
  {
    nombre: 'academia',
    descripcion: '🧠 Preguntar a la IA sobre toda la academia (finanzas, retención y equipos)',
    rolMinimo: 'admin',
  },
  { nombre: 'nuevopartido', descripcion: '🆚 Crear un partido', rolMinimo: 'editor' },
  { nombre: 'partidos', descripcion: '🗓️ Ver los últimos partidos', rolMinimo: 'viewer' },
  { nombre: 'torneo', descripcion: '🏆 Ver los partidos de torneo', rolMinimo: 'viewer' },
  {
    nombre: 'torneoaprobar',
    descripcion: '✅ Aprobar resultados pendientes de tus torneos',
    rolMinimo: 'editor',
  },
  { nombre: 'cargar', descripcion: '🔴 Cargar eventos de un partido', rolMinimo: 'editor' },
  {
    nombre: 'finalizar',
    descripcion: '🏁 Cerrar el partido y generar el resumen',
    rolMinimo: 'editor',
  },
  { nombre: 'reabrir', descripcion: '↩️ Reabrir un partido cerrado', rolMinimo: 'admin' },
  {
    nombre: 'deshacer',
    descripcion: '↩️ Borrar el último evento que cargaste',
    rolMinimo: 'editor',
  },
  {
    nombre: 'stats',
    descripcion: '📊 Estadísticas: equipo, jugadores, campeonatos y más',
    rolMinimo: 'viewer',
  },
  {
    nombre: 'alertas',
    descripcion: '🔔 Alertas: minutos, goles en contra y registro',
    rolMinimo: 'editor',
  },
  {
    nombre: 'nuevoentrenamiento',
    descripcion: '🏃 Crear un entrenamiento (o hacerlo recurrente)',
    rolMinimo: 'editor',
  },
  {
    nombre: 'asistencia',
    descripcion: '✅ Tomar asistencia del entrenamiento',
    rolMinimo: 'editor',
  },
  {
    nombre: 'asistencias',
    descripcion: '📋 Ver la asistencia a entrenamientos',
    rolMinimo: 'viewer',
  },
  {
    nombre: 'privacidad',
    descripcion: '🛡️ Privacidad, autorizaciones y tus datos (Ley 1581)',
    rolMinimo: 'cualquiera',
  },
  { nombre: 'cancelar', descripcion: '🚫 Salir de lo que estés haciendo', rolMinimo: 'cualquiera' },
];

export interface ComandoParseado {
  nombre: string;
  /** Lo que vino después del comando: `/stats Jacob` → `Jacob`. */
  argumento?: string;
}

/**
 * Reconoce un comando al principio del texto.
 *
 * Acepta la forma con mención que usa Telegram en grupos (`/ayuda@YakoBot`) y
 * es indiferente a mayúsculas.
 */
export function parsearComando(mensaje: MensajeEntrante): ComandoParseado | null {
  const texto = mensaje.texto?.trim();

  if (!texto?.startsWith('/')) return null;

  const [crudo, ...resto] = texto.slice(1).split(/\s+/);
  const nombre = crudo.split('@')[0].toLowerCase();

  if (!nombre) return null;

  const argumento = resto.join(' ').trim();

  return argumento ? { nombre, argumento } : { nombre };
}

/**
 * Palabras con barra que pertenecen a un flujo, no al bot.
 *
 * `/listo` solo significa algo dentro de la carga de plantilla. Sin esta lista
 * el router las tomaría por comandos desconocidos y respondería "no conozco
 * ese comando" en vez de entregárselas al flujo abierto — que es justo el
 * momento en que el usuario está siguiendo una instrucción del propio bot.
 */
export const COMANDOS_DE_FLUJO: readonly string[] = ['listo', 'ninguna', 'ninguno', 'saltar'];

export function esComandoDeFlujo(nombre: string): boolean {
  return COMANDOS_DE_FLUJO.includes(nombre.toLowerCase());
}

/**
 * Prefijo de los botones que disparan un comando. Permite ofrecer
 * "Ver qué puedo hacer" como botón sin obligar al usuario a escribir `/ayuda`.
 */
export const PREFIJO_BOTON_COMANDO = 'cmd:';

/**
 * `argumento` viaja tal cual en el id del botón (lo separa `comandoDesdeBoton`
 * al volver), así que tiene que ser corto -- ideal un id, no texto libre: el
 * límite real es el de Telegram para `callback_data` (`LIMITE_BYTES_ID_BOTON`,
 * 64 bytes en total).
 */
export function botonComando(
  nombre: string,
  texto: string,
  argumento?: string,
): { id: string; texto: string } {
  const sufijo = argumento ? `:${argumento}` : '';

  return { id: `${PREFIJO_BOTON_COMANDO}${nombre}${sufijo}`, texto };
}

/**
 * `/equipos`, `/partidos`, `/stats`: mismo aviso, mismo botón,
 * cuando el usuario todavía no pertenece a ningún equipo.
 *
 * Vive acá (no en `textos/comunes.ts`) porque ese catálogo no puede traer un
 * `Boton` con id de ruteo sin abrir un ciclo de imports (`conversacion` →
 * `textos` → `conversacion`); acá sí se puede armar el texto y el botón
 * juntos, que es lo que los cuatro handlers necesitaban por separado.
 */
export function respuestaSinEquipos(): RespuestaBot {
  return {
    texto: textosComunes.sinEquipos(),
    botones: [botonComando('start', textosComunes.botonEmpezar())],
  };
}

/**
 * Comandos del catálogo que además están implementados.
 *
 * El catálogo describe el MVP completo, pero cada fase habilita solo una parte.
 * Anunciar los que todavía no existen —en el menú de Telegram o en /ayuda— hace
 * que el bot prometa cosas que responden "No conozco el comando". Filtrando por
 * lo que el router tiene registrado, cada fase los va habilitando sola.
 */
export function comandosDisponibles(registrados: readonly string[]): DefinicionComando[] {
  const activos = new Set(registrados.map((nombre) => nombre.toLowerCase()));

  return COMANDOS.filter(
    (comando) => comando.visible !== false && activos.has(comando.nombre.toLowerCase()),
  );
}

/**
 * Como `comandosDisponibles`, pero además filtrado por lo que el usuario
 * puede hacer hoy: un comando con `rolMinimo` distinto de `cualquiera` solo
 * se ofrece si alcanza ese rol en al menos uno de sus equipos.
 *
 * Sin equipos (cuenta nueva, o `usuarioId` ausente) esto deja solo lo que es
 * `cualquiera` -- exactamente lo que alguien puede hacer antes de crear o
 * unirse a una academia -- y, si ya dirige una, lo que no necesita equipos. Es la base tanto de `/ayuda` como del menú nativo
 * de Telegram (por chat, ver `ChannelAdapter.actualizarMenu`).
 */
export function comandosParaUsuario(
  registrados: readonly string[],
  equiposDelUsuario: readonly { rol: Rol }[],
  dirigeAcademia = false,
): DefinicionComando[] {
  return comandosDisponibles(registrados).filter((comando) => {
    if (comando.rolMinimo === 'cualquiera') return true;
    if (dirigeAcademia && comando.sinEquipos) return true;

    // Recién acá `rolMinimo` quedó angosto a `Rol`: capturarlo en una
    // constante evita que se pierda el estrechamiento al entrar al closure
    // de `some`, algo que TypeScript no propaga solo.
    const minimo = comando.rolMinimo;

    return equiposDelUsuario.some((equipo) => cumpleRol(equipo.rol, minimo));
  });
}
