import type { Boton, MensajeEntrante, RespuestaBot } from '../channels/channel.types';
import { parsearComando } from '../conversacion/comandos';
import type { ContextoFlujo, Entrada, Paso, Transicion } from '../conversacion/flow.types';
import { leerNumero, leerTexto } from '../conversacion/flow.types';
import type { EquiposService } from '../equipos/equipos.service';
import { clasificarCoincidencia, type TipoCoincidenciaDuplicado } from '../ninos/duplicados';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/jugadores';
import { DorsalOcupadoError, describirJugador, parsearPlantilla } from './jugadores.service';
import type { CandidatoAcademia, Jugador, JugadoresService } from './jugadores.service';

export const CLAVE_ALTAS = 'jugadoresCargados';
export const CLAVE_AVISO_PLANTILLA = 'plantillaAviso';
export const COMANDO_LISTO_PLANTILLA = '/listo';

export interface DuplicadoDetectadoEnAlta {
  academiaId: string;
  creadoNombre: string;
  creadoPersonaId: string;
  candidatoPersonaId: string;
  candidatoEquipoNombre: string;
  fechaNacimiento: string | null;
  coincidencia: TipoCoincidenciaDuplicado;
}

/**
 * Reconoce el fin de carga con el mismo parser que usa el router, que quita el
 * `@NombreDelBot` que Telegram agrega en los grupos.
 */
function esComandoDeTerminar(texto: string): boolean {
  const comando = parsearComando({ texto } as MensajeEntrante);

  return comando?.nombre === COMANDO_LISTO_PLANTILLA.slice(1);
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
  /**
   * Permite ofrecer botones (por ejemplo, fusionar duplicados detectados en
   * este lote) y guardar en `datos` lo necesario para manejar el clic.
   */
  alDetectarDuplicados?: (
    ctx: ContextoFlujo,
    duplicados: readonly DuplicadoDetectadoEnAlta[],
  ) => Promise<{ botones?: Boton[]; datos?: Record<string, unknown> }>;
  /** Maneja toques de botón en este paso antes de interpretar texto libre. */
  alRecibirSeleccion?: (ctx: ContextoFlujo, seleccionId: string) => Promise<Transicion | null>;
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
  const { claveEquipoId, alTerminar, puedeEscribir, alDetectarDuplicados, alRecibirSeleccion } =
    opciones;

  return {
    id,

    entrar(ctx: ContextoFlujo): Promise<Entrada> {
      const aviso = leerTexto(ctx.datos, CLAVE_AVISO_PLANTILLA);
      if (aviso) {
        ctx.datos[CLAVE_AVISO_PLANTILLA] = '';
        return Promise.resolve({ respuesta: { texto: aviso } });
      }

      return Promise.resolve({
        respuesta: { texto: textos.cargarPlantilla.instrucciones(COMANDO_LISTO_PLANTILLA) },
      });
    },

    async recibir(ctx: ContextoFlujo): Promise<Transicion> {
      const seleccion = ctx.mensaje.seleccionId;

      if (seleccion && alRecibirSeleccion) {
        const manejado = await alRecibirSeleccion(ctx, seleccion);
        if (manejado) return manejado;
      }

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
          respuesta: { texto: textos.cargarPlantilla.esComando(COMANDO_LISTO_PLANTILLA) },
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
          respuesta: { texto: textos.cargarPlantilla.noEntendido(COMANDO_LISTO_PLANTILLA) },
        };
      }

      // Se busca la academia una vez por lote, no por jugador: es la misma
      // para todos los nombres de este mensaje.
      const equipo = await equipos.obtener(equipoId);
      const { agregados, reactivados, yaEnPlantilla, problemas, avisos, duplicados } =
        await altaEnLote(jugadores, equipoId, equipo?.academiaId, parseados);
      // Reactivar a alguien que estaba de baja también cuenta para el total:
      // vuelve a ser un jugador activo de la plantilla, aunque no sea una
      // ficha nueva. Uno que ya estaba activo no suma nada, porque ya contaba.
      const total = yaCargados + agregados.length + reactivados.length;
      const extraDuplicados =
        duplicados.length > 0 && alDetectarDuplicados
          ? await alDetectarDuplicados(ctx, duplicados)
          : undefined;

      return {
        tipo: 'repetir',
        respuesta: {
          texto: resumenDeAlta(agregados, reactivados, yaEnPlantilla, problemas, avisos, total),
          ...(extraDuplicados?.botones && extraDuplicados.botones.length > 0
            ? { botones: extraDuplicados.botones }
            : {}),
        },
        datos: { [CLAVE_ALTAS]: total, ...(extraDuplicados?.datos ?? {}) },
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
  duplicados: DuplicadoDetectadoEnAlta[];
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
      const creado = jugador.fechaNacimiento
        ? await jugadores.crear(
            equipoId,
            jugador.nombre,
            jugador.dorsal,
            undefined,
            undefined,
            jugador.fechaNacimiento,
          )
        : await jugadores.crear(equipoId, jugador.nombre, jugador.dorsal);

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

  const { avisos, duplicados } = academiaId
    ? await avisosDeDuplicado(jugadores, academiaId, equipoId, creados)
    : { avisos: [], duplicados: [] };

  return { agregados, reactivados, yaEnPlantilla, problemas, avisos, duplicados };
}

/**
 * Aviso, no bloqueo: quien pega una lista de veinte no puede confirmar uno
 * por uno si son la misma persona. Cruza nombre normalizado + fecha de
 * nacimiento (si ambos tienen fecha distinta, no avisa falso positivo) y
 * devuelve también los duplicados accionables para ofrecer fusionarlos.
 */
async function avisosDeDuplicado(
  jugadores: JugadoresService,
  academiaId: string,
  equipoId: string,
  creados: readonly Jugador[],
): Promise<{ avisos: string[]; duplicados: DuplicadoDetectadoEnAlta[] }> {
  if (creados.length === 0) return { avisos: [], duplicados: [] };

  const algunoConFecha = creados.some((j) => Boolean(j.fechaNacimiento));
  const candidatos = await jugadores.buscarVariosEnAcademia(
    academiaId,
    algunoConFecha
      ? creados.map((j) => ({ nombre: j.nombre, fechaNacimiento: j.fechaNacimiento ?? null }))
      : creados.map((j) => j.nombre),
    equipoId,
    { incluirInactivosEnAcademia: true },
  );

  const avisos: string[] = [];
  const duplicados: DuplicadoDetectadoEnAlta[] = [];

  for (const creado of creados) {
    const mejor = elegirMejorCandidato(creado, candidatos);

    if (!mejor) continue;

    const fechaCoincidente =
      mejor.coincidencia === 'nombre_y_fecha'
        ? (creado.fechaNacimiento ?? mejor.candidato.fechaNacimiento)
        : null;

    avisos.push(
      textos.cargarPlantilla.posibleDuplicado(
        creado.nombre,
        mejor.candidato.equipoNombre,
        fechaCoincidente,
      ),
    );

    if (
      creado.personaId &&
      mejor.candidato.personaId &&
      creado.personaId !== mejor.candidato.personaId
    ) {
      duplicados.push({
        academiaId,
        creadoNombre: creado.nombre,
        creadoPersonaId: creado.personaId,
        candidatoPersonaId: mejor.candidato.personaId,
        candidatoEquipoNombre: mejor.candidato.equipoNombre,
        fechaNacimiento: fechaCoincidente,
        coincidencia: mejor.coincidencia,
      });
    }
  }

  return { avisos, duplicados };
}

function elegirMejorCandidato(
  creado: Jugador,
  candidatos: readonly CandidatoAcademia[],
): { candidato: CandidatoAcademia; coincidencia: TipoCoincidenciaDuplicado } | null {
  let porNombre: CandidatoAcademia | null = null;

  for (const candidato of candidatos) {
    const coincidencia = clasificarCoincidencia(
      { nombre: creado.nombre, fechaNacimiento: creado.fechaNacimiento ?? null },
      { nombre: candidato.nombre, fechaNacimiento: candidato.fechaNacimiento ?? null },
    );

    if (coincidencia === 'nombre_y_fecha') {
      return { candidato, coincidencia };
    }

    if (coincidencia === 'solo_nombre' && !porNombre) {
      porNombre = candidato;
    }
  }

  return porNombre ? { candidato: porNombre, coincidencia: 'solo_nombre' } : null;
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

  lineas.push('', textos.cargarPlantilla.resumenAlta(total, COMANDO_LISTO_PLANTILLA));

  return lineas.join('\n');
}

export function respuestaPlantillaLista(cargados: number, siguiente: string): RespuestaBot {
  return { texto: textos.cargarPlantilla.listaLista(cargados, siguiente) };
}
