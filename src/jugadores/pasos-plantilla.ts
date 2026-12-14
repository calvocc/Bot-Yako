import type { MensajeEntrante, RespuestaBot } from '../channels/channel.types';
import { parsearComando } from '../conversacion/comandos';
import type { ContextoFlujo, Entrada, Paso, Transicion } from '../conversacion/flow.types';
import { leerNumero, leerTexto } from '../conversacion/flow.types';
import type { EquiposService } from '../equipos/equipos.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/jugadores';
import { DorsalOcupadoError, describirJugador, parsearPlantilla } from './jugadores.service';
import type { CandidatoAcademia, Jugador, JugadoresService } from './jugadores.service';

export const CLAVE_ALTAS = 'jugadoresCargados';

const COMANDO_LISTO = '/listo';

/**
 * Reconoce el fin de carga con el mismo parser que usa el router, que quita el
 * `@NombreDelBot` que Telegram agrega en los grupos.
 */
function esComandoDeTerminar(texto: string): boolean {
  const comando = parsearComando({ texto } as MensajeEntrante);

  return comando?.nombre === COMANDO_LISTO.slice(1);
}

export interface OpcionesPasoPlantilla {
  /** De dónde sale el equipo al que se cargan los jugadores. */
  claveEquipoId: string;
  /** Qué hacer cuando el usuario termina. */
  alTerminar: (ctx: ContextoFlujo, cargados: number) => Transicion;
  /**
   * Se consulta antes de cada lote. La sesión dura una hora y el teclado sigue
   * ahí: sin esto, alguien a quien le revocaron el rol podría seguir cargando.
   * Los flujos que acaban de crear el equipo no lo necesitan — su creador es
   * admin por construcción.
   */
  puedeEscribir?: (ctx: ContextoFlujo) => Promise<boolean>;
}

/**
 * Carga de plantilla: acepta un jugador por mensaje o una lista pegada de una
 * vez, y termina con /listo.
 *
 * Aceptar varias líneas de golpe importa más de lo que parece: la plantilla
 * suele existir ya en una nota o un chat, y obligar a teclear veinte nombres
 * de a uno es la clase de fricción que hace que nadie cargue nada.
 */
export function pasoCargarPlantilla(
  id: string,
  jugadores: JugadoresService,
  equipos: EquiposService,
  opciones: OpcionesPasoPlantilla,
): Paso {
  const { claveEquipoId, alTerminar, puedeEscribir } = opciones;

  return {
    id,

    entrar(): Promise<Entrada> {
      return Promise.resolve({
        respuesta: { texto: textos.cargarPlantilla.instrucciones(COMANDO_LISTO) },
      });
    },

    async recibir(ctx: ContextoFlujo): Promise<Transicion> {
      const texto = ctx.mensaje.texto?.trim() ?? '';
      const yaCargados = leerNumero(ctx.datos, CLAVE_ALTAS);

      if (esComandoDeTerminar(texto)) {
        return alTerminar(ctx, yaCargados);
      }

      // Cualquier otra cosa con barra es un comando, no el nombre de nadie.
      // Sin esto, "/listo@YakoBot" en un grupo se guardaba como jugador y no
      // había forma de salir del paso.
      if (texto.startsWith('/')) {
        return {
          tipo: 'repetir',
          respuesta: { texto: textos.cargarPlantilla.esComando(COMANDO_LISTO) },
        };
      }

      if (puedeEscribir && !(await puedeEscribir(ctx))) {
        return {
          tipo: 'finalizar',
          respuesta: { texto: textosComunes.sinPermisoPara('editar esta plantilla') },
        };
      }

      const equipoId = leerTexto(ctx.datos, claveEquipoId);
      const parseados = parsearPlantilla(texto);

      if (parseados.length === 0) {
        return {
          tipo: 'repetir',
          respuesta: { texto: textos.cargarPlantilla.noEntendido(COMANDO_LISTO) },
        };
      }

      // Se busca la academia una vez por lote, no por jugador: es la misma
      // para todos los nombres de este mensaje.
      const equipo = await equipos.obtener(equipoId);
      const { agregados, reactivados, yaEnPlantilla, problemas, avisos } = await altaEnLote(
        jugadores,
        equipoId,
        equipo?.academiaId,
        parseados,
      );
      // Reactivar a alguien que estaba de baja también cuenta para el total:
      // vuelve a ser un jugador activo de la plantilla, aunque no sea una
      // ficha nueva. Uno que ya estaba activo no suma nada, porque ya contaba.
      const total = yaCargados + agregados.length + reactivados.length;

      return {
        tipo: 'repetir',
        respuesta: {
          texto: resumenDeAlta(agregados, reactivados, yaEnPlantilla, problemas, avisos, total),
        },
        datos: { [CLAVE_ALTAS]: total },
      };
    },
  };
}

async function altaEnLote(
  jugadores: JugadoresService,
  equipoId: string,
  academiaId: string | undefined,
  parseados: ReturnType<typeof parsearPlantilla>,
): Promise<{
  agregados: string[];
  reactivados: string[];
  yaEnPlantilla: string[];
  problemas: string[];
  avisos: string[];
}> {
  const agregados: string[] = [];
  const reactivados: string[] = [];
  const yaEnPlantilla: string[] = [];
  const problemas: string[] = [];
  const creados: Jugador[] = [];

  for (const jugador of parseados) {
    // Si ya está en la plantilla de este mismo equipo (mismo nombre) no se
    // crea una ficha nueva: quedaría repetido, con las estadísticas de la
    // misma persona repartidas entre dos jugadorId distintos. Por nombre
    // exacto solamente -- no por dorsal como `buscarEnEquipo`, que confundiría
    // a dos personas distintas del lote pidiendo sin querer el mismo dorsal
    // (ver el comentario de `buscarPorNombreEnEquipo`). Se busca antes de
    // cada alta (no solo al principio del lote) para que pegar el mismo
    // nombre dos veces en una sola lista tampoco lo duplique.
    const existente = await jugadores.buscarPorNombreEnEquipo(equipoId, jugador.nombre);

    if (existente) {
      if (existente.inactivoEnAcademia) {
        // Reactivarlo en el equipo no lo haría visible: la decisión de cobrarlo
        // es del admin de la academia, no de quien carga la plantilla.
        problemas.push(textos.cargarPlantilla.inactivoEnAcademia(describirJugador(existente)));
      } else if (existente.activo) {
        yaEnPlantilla.push(textos.cargarPlantilla.yaEnPlantilla(describirJugador(existente)));
      } else {
        await jugadores.reactivar(equipoId, existente.id);
        reactivados.push(textos.cargarPlantilla.reactivado(describirJugador(existente)));
      }

      continue;
    }

    try {
      const creado = await jugadores.crear(equipoId, jugador.nombre, jugador.dorsal);

      agregados.push(describirJugador(creado));
      creados.push(creado);
    } catch (error) {
      // Un dorsal repetido no debe abortar el resto del lote: se informa y se
      // sigue, que es lo que espera quien pegó una lista de veinte.
      problemas.push(
        error instanceof DorsalOcupadoError
          ? `${jugador.nombre}: ${error.message}`
          : `${jugador.nombre}: no se pudo agregar`,
      );
    }
  }

  const avisos = academiaId
    ? await avisosDeDuplicado(jugadores, academiaId, equipoId, creados)
    : [];

  return { agregados, reactivados, yaEnPlantilla, problemas, avisos };
}

/**
 * Aviso, no bloqueo: quien pega una lista de veinte no puede confirmar uno
 * por uno si son la misma persona. Se avisa y se deja para arreglar a mano
 * con "Agregar" → "Ya en otro equipo", que sí pregunta antes de vincular.
 *
 * Una sola consulta para todo el lote (`buscarVariosEnAcademia`), no una por
 * jugador: pegar veinte nombres no puede costar veinte consultas aparte de
 * las veinte altas.
 */
async function avisosDeDuplicado(
  jugadores: JugadoresService,
  academiaId: string,
  equipoId: string,
  creados: readonly Jugador[],
): Promise<string[]> {
  if (creados.length === 0) return [];

  const candidatos = await jugadores.buscarVariosEnAcademia(
    academiaId,
    creados.map((j) => j.nombre),
    equipoId,
  );

  const porNombre = new Map<string, CandidatoAcademia>();

  for (const candidato of candidatos) {
    const clave = candidato.nombre.trim().toLowerCase();

    if (!porNombre.has(clave)) porNombre.set(clave, candidato);
  }

  const avisos: string[] = [];

  for (const creado of creados) {
    const candidato = porNombre.get(creado.nombre.trim().toLowerCase());

    if (candidato) {
      avisos.push(textos.cargarPlantilla.posibleDuplicado(creado.nombre, candidato.equipoNombre));
    }
  }

  return avisos;
}

function resumenDeAlta(
  agregados: string[],
  reactivados: string[],
  yaEnPlantilla: string[],
  problemas: string[],
  avisos: string[],
  total: number,
): string {
  const lineas: string[] = [];

  if (agregados.length > 0) {
    lineas.push(`✅ ${agregados.join(', ')}`);
  }

  if (reactivados.length > 0) {
    lineas.push(...reactivados.map((linea) => `🔄 ${linea}`));
  }

  if (yaEnPlantilla.length > 0) {
    lineas.push(...yaEnPlantilla.map((linea) => `ℹ️ ${linea}`));
  }

  if (problemas.length > 0) {
    lineas.push(`⚠️ ${problemas.join(' · ')}`);
  }

  if (avisos.length > 0) {
    lineas.push(...avisos.map((aviso) => `❓ ${aviso}`));
  }

  lineas.push('', textos.cargarPlantilla.resumenAlta(total, COMANDO_LISTO));

  return lineas.join('\n');
}

export function respuestaPlantillaLista(cargados: number, siguiente: string): RespuestaBot {
  return { texto: textos.cargarPlantilla.listaLista(cargados, siguiente) };
}
