import type { Boton } from '../channels/channel.types';
import { describirMinuto, type Minuto } from '../partidos/minuto';
import type { Partido } from '../partidos/partido.mapper';
import { describirMarcador } from '../partidos/partido.mapper';
import { definicionDe, EVENTOS_PANEL, mueveElMarcador, type EquipoOrigen } from './evento.tipos';
import type { EventoCargado, Marcador } from './eventos.service';

export const PREFIJO_EVENTO = 'ev:';
export const PREFIJO_JUGADOR = 'jg:';
export const PREFIJO_ORIGEN = 'or:';

export const ID_JUGADOR_OTRO = 'jg:otro';
export const ID_JUGADOR_SIN_IDENTIFICAR = 'jg:nadie';
export const ID_FINALIZAR_TIEMPO = 'pa:fintiempo';
export const ID_DESHACER = 'pa:deshacer';
export const ID_FINALIZAR_PARTIDO = 'pa:finpartido';
export const ID_RESUMEN = 'pa:resumen';
export const ID_CORREGIR = 'pa:corregir';
export const ID_ES_OTRO = 'du:otro';
export const ID_YA_ESTABA = 'du:mismo';
export const ID_SI = 'ok:si';
export const ID_NO = 'ok:no';
/** Subtipos de gol en el selector de jugador tras tocar `⚽ Gol`. */
export const ID_GOL_PENAL = 'go:penal';
export const ID_GOL_TIRO_LIBRE = 'go:libre';
/** Fila inline de confirmación tras guardar un gol propio. */
export const ID_AGREGAR_ASISTENCIA = 'pa:asistir';
export const ID_SIN_ASISTENCIA = 'pa:sinasist';
/** Botón temporal tras auto-asignar atajada/penal atajado/salida al único arquero en cancha. */
export const ID_CAMBIAR_JUGADOR = 'pa:cambiarjg';

const DIGITOS_NEGRITA = ['𝟬', '𝟭', '𝟮', '𝟯', '𝟰', '𝟱', '𝟲', '𝟳', '𝟴', '𝟵'] as const;

function dorsalNegrita(dorsal: number): string {
  return String(dorsal).replace(/\d/g, (d) => DIGITOS_NEGRITA[Number(d)] ?? d);
}

const MAX_LARGO_NOMBRE_BOTON = 12;

/**
 * Etiqueta compacta para los botones de selección de jugador en vivo (2 columnas):
 * destaca el dorsal con dígitos en negrita Unicode (`𝟭𝟬 · Jacob`) y acorta
 * nombres largos (`𝟯 · Liam B.`, `𝟭𝟰 · Maximiliano…`) para que nunca se trunque
 * el dorsal ni el nombre en pantalla móvil.
 */
export function etiquetaBotonJugador(jugador: { nombre: string; dorsal: number | null }): string {
  const limpio = jugador.nombre.trim().replace(/\s+/g, ' ');
  const partes = limpio.split(' ');
  const abreviado =
    limpio.length > MAX_LARGO_NOMBRE_BOTON && partes.length >= 2
      ? `${partes[0]} ${partes[1][0].toLocaleUpperCase('es')}.`
      : limpio;
  const nombreCorto =
    abreviado.length > MAX_LARGO_NOMBRE_BOTON
      ? `${abreviado.slice(0, MAX_LARGO_NOMBRE_BOTON - 1).trimEnd()}…`
      : abreviado;

  return jugador.dorsal !== null
    ? `${dorsalNegrita(jugador.dorsal)} · ${nombreCorto}`
    : `· ${nombreCorto}`;
}

export interface EstadoPanel {
  partido: Partido;
  equipoNombre: string;
  minuto: Minuto;
  /** Nota efímera arriba del panel: "▶️ Se inició el Tiempo 2 automáticamente." */
  aviso?: string;
  /** Muestra el atajo `[🔄 Cambiar jugador]` tras una auto-asignación al arquero. */
  mostrarCambiarJugador?: boolean;
}

/** Un partido reabierto con `/reabrir`: se ofrece corregir lo ya cargado. */
export function esCorregible(partido: Partido): boolean {
  return partido.reabiertoEn !== null;
}

/**
 * El panel de carga en vivo.
 *
 * Es un solo mensaje que se edita en el sitio en vez de uno nuevo por
 * interacción: durante un partido, veinte paneles apilados hacen que nadie
 * encuentre el de arriba.
 */
export function panelEnVivo(estado: EstadoPanel): {
  texto: string;
  botones: Boton[];
  columnas: 2;
} {
  const { partido, equipoNombre, minuto, aviso, mostrarCambiarJugador } = estado;

  const encabezado = `⚡ ${equipoNombre} vs ${partido.rival}`;
  const reloj =
    partido.tiempoEstado === 'en_curso'
      ? `Tiempo ${partido.tiempoActual} · min ${describirMinuto(minuto)}`
      : descripcionSinReloj(partido);

  const lineas = [aviso, encabezado, `${reloj} · ${describirMarcador(partido)}`].filter(Boolean);
  // 9 filas de eventos (18 botones) + 2 filas de controles = 11 filas exactas
  // para evitar scroll en el teléfono. Si hubo auto-asignación al arquero, el
  // atajo `Cambiar jugador` va al final para no desplazar las 11 filas.
  const botones = [
    ...botonesDeEvento(),
    ...botonesDeControl(partido),
    ...(mostrarCambiarJugador ? [{ id: ID_CAMBIAR_JUGADOR, texto: '🔄 Cambiar jugador' }] : []),
  ];

  return {
    texto: lineas.join('\n'),
    botones,
    // Dos por fila aunque "Falta recibida" o "Fin del tiempo" pasen del
    // corte de una columna: con 18 eventos es la mitad de desplazamiento.
    columnas: 2,
  };
}

function descripcionSinReloj(partido: Partido): string {
  if (partido.tiempoEstado === 'no_iniciado') return 'Sin empezar';

  return partido.tiempoActual >= partido.cantidadTiempos
    ? `Tiempo ${partido.tiempoActual} finalizado (era el último)`
    : `Tiempo ${partido.tiempoActual} finalizado`;
}

/** Los 18 tipos de evento visibles en el panel principal, en el orden de `EVENTOS_PANEL`. */
export function botonesDeEvento(): Boton[] {
  return EVENTOS_PANEL.map((e) => ({ id: `${PREFIJO_EVENTO}${e.tipo}`, texto: e.boton }));
}

export function botonesDeControl(partido: Partido): Boton[] {
  const botones: Boton[] = [];

  if (partido.tiempoEstado === 'en_curso') {
    botones.push({ id: ID_FINALIZAR_TIEMPO, texto: '⏸️ Fin del tiempo' });
  } else if (partido.tiempoActual < partido.cantidadTiempos) {
    botones.push({ id: ID_FINALIZAR_TIEMPO, texto: `▶️ Tiempo ${partido.tiempoActual + 1}` });
  }

  botones.push(
    { id: ID_DESHACER, texto: '↩️ Deshacer' },
    { id: ID_RESUMEN, texto: '📋 Ver resumen' },
  );

  // Solo en un partido reabierto: corregir quién jugó o borrar un evento
  // que no es el último (para el último alcanza con "Deshacer").
  if (esCorregible(partido)) {
    botones.push({ id: ID_CORREGIR, texto: '✏️ Corregir' });
  }

  botones.push({ id: ID_FINALIZAR_PARTIDO, texto: '🏁 Finalizar' });

  return botones;
}

/**
 * La línea de bitácora que queda en el chat.
 *
 * Es lo que va quedando de crónica del partido —y lo que un papá reenvía al
 * grupo— así que un cambio se cuenta distinto: no hay "un" protagonista, hay
 * quien sale y quien entra.
 */
export function lineaDeBitacora(
  evento: EventoCargado,
  marcador: Marcador,
  equipoNombre: string,
  rival: string,
): string {
  const resultado = mueveElMarcador(evento.tipo) ? ` — ${marcador.propio}-${marcador.rival}` : '';

  return `${describirEvento(evento, equipoNombre, rival)}${resultado}`;
}

/**
 * El evento en una línea, sin marcador: "⚽ Gol de Jacob #10, min 12". Lo
 * usan la bitácora (que le suma el marcador) y la lista de "✏️ Corregir".
 */
export function describirEvento(
  evento: EventoCargado,
  equipoNombre: string,
  rival: string,
): string {
  const cuando = evento.minutoCalculado === null ? '' : `, min ${evento.minutoCalculado}`;

  if (evento.tipo === 'cambio') {
    const sale = protagonista(evento, equipoNombre, rival);
    const entra = protagonistaEntra(evento);

    return `🔄 Cambio: sale ${sale}, entra ${entra}${cuando}`;
  }

  const definicion = definicionDe(evento.tipo);

  return `${definicion.emoji} ${definicion.sustantivo} de ${protagonista(evento, equipoNombre, rival)}${cuando}`;
}

function nombrarJugador(nombre: string | null, dorsal: number | null): string | null {
  if (!nombre) return null;

  return dorsal === null ? nombre : `${nombre} #${dorsal}`;
}

/** A quién se le atribuye el evento: el jugador si está identificado, si no el equipo. */
export function protagonista(
  evento: Pick<EventoCargado, 'jugadorNombre' | 'jugadorDorsal' | 'equipoOrigen'>,
  equipoNombre: string,
  rival: string,
): string {
  return (
    nombrarJugador(evento.jugadorNombre, evento.jugadorDorsal) ??
    (evento.equipoOrigen === 'propio' ? equipoNombre : rival)
  );
}

/**
 * Quién entra en un cambio. A diferencia de `protagonista`, no tiene
 * respaldo de equipo: el check de la base exige que siempre esté
 * identificado, así que si no lo está es un dato inconsistente, no un rival
 * sin ficha.
 */
export function protagonistaEntra(
  evento: Pick<EventoCargado, 'jugadorEntraNombre' | 'jugadorEntraDorsal'>,
): string {
  return nombrarJugador(evento.jugadorEntraNombre, evento.jugadorEntraDorsal) ?? 'alguien';
}

export function botonesDeOrigen(equipoNombre: string, rival: string): Boton[] {
  return [
    { id: `${PREFIJO_ORIGEN}propio`, texto: recortar(equipoNombre, 20) },
    { id: `${PREFIJO_ORIGEN}rival`, texto: recortar(rival, 20) },
  ];
}

export function origenDesdeBoton(seleccion: string): EquipoOrigen | null {
  if (seleccion === `${PREFIJO_ORIGEN}propio`) return 'propio';
  if (seleccion === `${PREFIJO_ORIGEN}rival`) return 'rival';

  return null;
}

/** Texto de la advertencia de posible duplicado (RF-3.5). */
export function avisoDeDuplicado(
  reciente: EventoCargado,
  segundos: number,
  equipoNombre: string,
  rival: string,
): string {
  const cuando = reciente.minutoCalculado === null ? '' : `, min ${reciente.minutoCalculado}`;
  const autor = reciente.reportanteNombre ?? 'Alguien';

  const detalle =
    reciente.tipo === 'cambio'
      ? `Cambio: sale ${protagonista(reciente, equipoNombre, rival)}, entra ${protagonistaEntra(reciente)}`
      : `${definicionDe(reciente.tipo).sustantivo} de ${protagonista(reciente, equipoNombre, rival)}${cuando}`;

  return [
    `⚠️ Hace ${segundos} segundos, ${autor} ya registró:`,
    detalle,
    '',
    '¿Lo tuyo es otro evento o es el mismo que ya se cargó?',
  ].join('\n');
}

export function recortar(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo - 1)}…`;
}
