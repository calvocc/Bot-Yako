import { Injectable } from '@nestjs/common';

/**
 * Crear un partido escribiéndolo: "partido el sábado contra Halcones, 2
 * tiempos de 25". Acá vive lo que no necesita IA —reconocer el pedido, el
 * equipo y la competencia— y el enchufe donde se registra quien lee el resto.
 */

/** Sin tildes, en minúsculas y solo palabras: "Sub-11" y "sub11" son lo mismo. */
export function palabrasDe(texto: string): string[] {
  return (
    texto
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .match(/[a-zñ]+|\d+/g) ?? []
  );
}

const DETERMINANTES = '(?:me |un |el |otro |nuevo |este |uno |una )*';
const PEDIDO_DIRECTO = new RegExp(
  `\\b(?:crea|crear|creame|agrega|agregar|agregame|programa|programar|programame|agenda|agendar|agendame|arma|armar|armame|registra|registrar|registrame|anota|anotar|anotame) ${DETERMINANTES}(?:partido|amistoso)\\b`,
);
const EMPIEZA_CON_PARTIDO =
  /^(?:hola |buenas |tenemos |hay |jugamos )*(?:un |otro )?(?:nuevo )?(?:partido|amistoso)\b/;
const DICE_CONTRA_QUIEN_O_CUANDO =
  /\b(?:contra|vs|versus|hoy|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/;
const ES_UNA_PREGUNTA =
  /\b(?:como|cuant[oa]s?|quien|quienes|cual|cuales|cuando|por que|que tal|que paso|resumen|analisis|estadisticas?|gol|goles|gano|ganamos|perdimos|empatamos|resultado|marcador)\b/;

/**
 * ¿Este texto suelto pide crear un partido, o es una pregunta para la IA?
 * Conservador a propósito: ante la duda es una pregunta, que es lo que el
 * texto suelto siempre fue.
 */
export function esPedidoDePartido(texto: string): boolean {
  const limpio = palabrasDe(texto).join(' ');

  if (PEDIDO_DIRECTO.test(limpio)) return true;

  return (
    EMPIEZA_CON_PARTIDO.test(limpio) &&
    DICE_CONTRA_QUIEN_O_CUANDO.test(limpio) &&
    !/[?¿]/.test(texto) &&
    !ES_UNA_PREGUNTA.test(limpio)
  );
}

const ANTES_DEL_RIVAL = /\b(?:contra|vs|versus)(?: (?:el|la|los|las))?$/;

/**
 * El equipo propio que nombra el texto, si es uno solo. Lo decide el código y
 * no la IA: de esto dependen los permisos y a quién se le carga el partido.
 * Con varios posibles (dos academias con "Sub-11") devuelve `null` y se
 * pregunta. Un nombre justo después de "contra" es el rival, no el equipo.
 */
export function equipoNombradoEn<T extends { equipoNombre: string }>(
  equipos: readonly T[],
  texto: string,
): T | null {
  const limpio = palabrasDe(texto).join(' ');
  const nombrados = equipos
    .map((equipo) => ({ equipo, nombre: palabrasDe(equipo.equipoNombre).join(' ') }))
    .filter(({ nombre }) => {
      if (!nombre) return false;

      const apariciones = ` ${limpio} `.split(` ${nombre} `).slice(0, -1);

      return apariciones.some((antes) => !ANTES_DEL_RIVAL.test(antes));
    });
  // "2015 Azul" gana sobre "2015": el corto está adentro del largo.
  const elegidos = nombrados.filter(
    ({ nombre }) =>
      !nombrados.some(
        (otro) => otro.nombre !== nombre && ` ${otro.nombre} `.includes(` ${nombre} `),
      ),
  );

  return elegidos.length === 1 ? elegidos[0].equipo : null;
}

const GENERICAS = new Set(['torneo', 'copa', 'liga', 'campeonato']);
const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las']);

/**
 * La competencia de la academia que corresponde a lo escrito. Tolera que
 * falte o sobre "torneo"/"copa" ("DBS" es "Torneo DBS"), para no volver a
 * partir un mismo torneo en dos; si más de una sirve, no adivina.
 */
export function competenciaParecida<T extends { nombre: string }>(
  lista: readonly T[],
  texto: string,
): T | null {
  const utiles = (valor: string) => palabrasDe(valor).filter((p) => !VACIAS.has(p));
  const buscadas = utiles(texto);

  if (buscadas.length === 0) return null;

  const exacta = lista.find((c) => utiles(c.nombre).join(' ') === buscadas.join(' '));

  if (exacta) return exacta;

  const parecidas = lista.filter((c) => {
    const suyas = utiles(c.nombre);

    if (suyas.length === 0) return false;

    return (
      buscadas.every((p) => suyas.includes(p)) ||
      (suyas.every((p) => buscadas.includes(p)) &&
        buscadas.every((p) => suyas.includes(p) || GENERICAS.has(p)))
    );
  });

  return parecidas.length === 1 ? parecidas[0] : null;
}

/** Lo que se pudo leer; lo que no estaba en el mensaje, no viene. */
export interface PartidoInterpretado {
  rival?: string;
  /** Tal como lo escribieron ("el sábado"): la fecha la calcula el código. */
  fecha?: string;
  /** Escribieron de un partido que ya pasó: "el sábado" es el anterior. */
  yaSeJugo: boolean;
  competencia?: string;
  tiempos?: number;
  minutos?: number;
}

export type ResultadoInterpretacion =
  { tipo: 'leido'; partido: PartidoInterpretado } | { tipo: 'cuota' } | { tipo: 'error' };

export type Interprete = (pedido: {
  equipoId: string;
  usuarioId?: string;
  texto: string;
}) => Promise<ResultadoInterpretacion>;

/**
 * Dónde se enchufa quien lee el pedido. Igual que `RegistroAnalisis`: los
 * partidos no saben nada de IA, y sin ella `/nuevopartido` pregunta todo.
 */
@Injectable()
export class RegistroInterprete {
  private interprete: Interprete | null = null;

  registrar(interprete: Interprete): void {
    this.interprete = interprete;
  }

  get disponible(): boolean {
    return this.interprete !== null;
  }

  interpretar(pedido: Parameters<Interprete>[0]): Promise<ResultadoInterpretacion> {
    return this.interprete ? this.interprete(pedido) : Promise.resolve({ tipo: 'error' });
  }
}
