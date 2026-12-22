import type { Posicion } from '../jugadores/posicion';
import type { TipoEvento } from './evento.tipos';
import type { EventoCargado } from './eventos.service';

/**
 * Nota por partido (1.0–10.0), con pesos diferenciados por posición, nota base
 * según porcentaje de minutos jugados y bonos/penalizaciones colectivas al
 * cierre (valla invicta, goles recibidos en cancha y resultado del partido).
 *
 * Todos los pesos viven en `PESOS_EVENTO` para poder ajustarlos en un solo
 * lugar sin tocar la lógica de cálculo.
 */
export const PESOS_EVENTO: Record<TipoEvento, Record<Posicion, number>> = {
  gol: { delantero: 1.2, mediocampista: 1.4, defensa: 1.6, arquero: 2.0 },
  gol_penal: { delantero: 1.2, mediocampista: 1.4, defensa: 1.6, arquero: 2.0 },
  gol_tiro_libre: { delantero: 1.2, mediocampista: 1.4, defensa: 1.6, arquero: 2.0 },
  asistencia: { delantero: 0.8, mediocampista: 0.9, defensa: 1.0, arquero: 1.2 },
  penal_atajado: { delantero: 0, mediocampista: 0, defensa: 0, arquero: 2.0 },
  atajada: { delantero: 0, mediocampista: 0, defensa: 0.5, arquero: 0.45 },
  bloqueo: { delantero: 0.15, mediocampista: 0.3, defensa: 0.4, arquero: 0.2 },
  salida_centro: { delantero: 0, mediocampista: 0, defensa: 0, arquero: 0.35 },
  recuperacion: { delantero: 0.15, mediocampista: 0.25, defensa: 0.3, arquero: 0.2 },
  rechazo: { delantero: 0.05, mediocampista: 0.1, defensa: 0.2, arquero: 0.15 },
  tiro_al_arco: { delantero: 0.2, mediocampista: 0.25, defensa: 0.25, arquero: 0.3 },
  tiro_afuera: { delantero: -0.05, mediocampista: -0.05, defensa: 0, arquero: 0 },
  regate: { delantero: 0.2, mediocampista: 0.2, defensa: 0.15, arquero: 0.1 },
  pase: { delantero: 0.05, mediocampista: 0.08, defensa: 0.06, arquero: 0.08 },
  falta_recibida: { delantero: 0.1, mediocampista: 0.1, defensa: 0.08, arquero: 0.15 },
  falta_cometida: { delantero: -0.1, mediocampista: -0.1, defensa: -0.12, arquero: -0.15 },
  tarjeta_amarilla: { delantero: -0.4, mediocampista: -0.4, defensa: -0.4, arquero: -0.4 },
  tarjeta_roja: { delantero: -1.5, mediocampista: -1.5, defensa: -1.5, arquero: -1.5 },
  autogol: { delantero: -0.8, mediocampista: -0.8, defensa: -0.8, arquero: -0.8 },
  cambio: { delantero: 0, mediocampista: 0, defensa: 0, arquero: 0 },
};

/**
 * Perfil neutro cuando el jugador todavía no tiene posición cargada con
 * `/editarjugador`: usa los pesos equilibrados de mediocampista.
 */
export const POSICION_POR_DEFECTO: Posicion = 'mediocampista';

export const NOTA_BASE_TITULAR = 6.0;
export const NOTA_BASE_POCO_TIEMPO = 5.5;
export const RATIO_MINIMO_BASE_COMPLETA = 0.25;
export const RATIO_MINIMO_VALLA_INVICTA = 0.5;
export const NOTA_MIN = 1.0;
export const NOTA_MAX = 10.0;

export const BONO_VALLA_INVICTA: Record<Posicion, number> = {
  arquero: 0.8,
  defensa: 0.5,
  mediocampista: 0.2,
  delantero: 0,
};

export const PENALIZACION_GOL_RECIBIDO: Record<Posicion, number> = {
  arquero: 0.25,
  defensa: 0.15,
  mediocampista: 0,
  delantero: 0,
};

export type ResultadoColectivo = 'victoria' | 'empate' | 'derrota';

export const BONO_RESULTADO: Record<ResultadoColectivo, number> = {
  victoria: 0.3,
  empate: 0.1,
  derrota: 0,
};

/** Contexto colectivo y de minutos del partido para calcular la nota final. */
export interface ContextoCalificacion {
  /** Duración total del partido en minutos; `0` si no tuvo reloj (post partido). */
  minutoFinal?: number;
  /** Minutos jugados por jugador; vacío si el partido no tuvo reloj. */
  minutos?: ReadonlyMap<string, number>;
  /** Goles en contra recibidos mientras cada jugador estuvo en cancha. */
  golesEnContraPorJugador?: ReadonlyMap<string, number>;
  /** Resultado del equipo en el partido. */
  resultado?: ResultadoColectivo;
}

/** Para que aparezca en la nota aunque no haya tenido ningún evento. */
export interface JugadorParticipante {
  jugadorId: string;
  nombre: string;
  dorsal: number | null;
  posicion: Posicion | null;
}

/** Entrada directa para calcular la nota de un jugador en un partido. */
export interface EntradaNotaJugador {
  posicion: Posicion | null;
  minutosJugados: number;
  minutosTotales: number;
  eventos: readonly TipoEvento[];
  golesEnContraEnCancha?: number;
  resultado?: ResultadoColectivo;
}

export interface NotaJugador {
  jugadorId: string;
  nombre: string;
  dorsal: number | null;
  posicion: Posicion | null;
  /** Suma de deltas (eventos + bonos/penalizaciones) sin acotar, para rankings y desempates. */
  puntosBrutos: number;
  nota: number;
  /** Minutos jugados en el partido (`0` si no tuvo reloj). */
  minutos: number;
  goles: number;
  asistencias: number;
  amarillas: number;
  rojas: number;
  autogoles: number;
  recuperaciones: number;
  rechazos: number;
  bloqueos: number;
  salidasCentro: number;
  regates: number;
  tirosAlArco: number;
  tirosAfuera: number;
  pases: number;
  faltasRecibidas: number;
  faltasCometidas: number;
  atajadas: number;
  penalesAtajados: number;
  /** De los `goles`, cuántos fueron de penal y de tiro libre (ya incluidos en `goles`). */
  golesPenal: number;
  golesTiroLibre: number;
}

/** Hizo algo en la cancha; las tarjetas no cuentan, se pueden ver en el banco. */
export function tuvoJugadas(n: NotaJugador): boolean {
  return [
    n.goles,
    n.asistencias,
    n.autogoles,
    n.recuperaciones,
    n.rechazos,
    n.bloqueos,
    n.salidasCentro,
    n.regates,
    n.tirosAlArco,
    n.tirosAfuera,
    n.pases,
    n.faltasRecibidas,
    n.faltasCometidas,
    n.atajadas,
    n.penalesAtajados,
  ].some((veces) => veces > 0);
}

export function posicionEfectiva(posicion: Posicion | null): Posicion {
  return posicion ?? POSICION_POR_DEFECTO;
}

/** Acota una puntuación al rango `[1.0, 10.0]` con un decimal. */
export function acotarNota(puntaje: number): number {
  const acotada = Math.min(NOTA_MAX, Math.max(NOTA_MIN, puntaje));

  return Math.round(acotada * 10) / 10;
}

function redondearCentecimas(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/**
 * Calcula la nota final de un jugador en un partido (1.0–10.0 con 1 decimal;
 * `0` si el partido tuvo reloj, jugó 0 minutos y no registró eventos).
 */
export function calcularNotaJugador(entrada: EntradaNotaJugador): {
  nota: number;
  puntosBrutos: number;
} {
  const { posicion, minutosJugados, minutosTotales, eventos, golesEnContraEnCancha, resultado } =
    entrada;
  const conReloj = minutosTotales > 0;

  if (conReloj && minutosJugados <= 0 && eventos.length === 0) {
    return { nota: 0, puntosBrutos: 0 };
  }

  const pos = posicionEfectiva(posicion);
  const ratio = conReloj ? minutosJugados / minutosTotales : 1;
  const base = ratio >= RATIO_MINIMO_BASE_COMPLETA ? NOTA_BASE_TITULAR : NOTA_BASE_POCO_TIEMPO;

  let delta = 0;

  // 1. Suma de eventos individuales según posición.
  for (const tipo of eventos) {
    delta += PESOS_EVENTO[tipo]?.[pos] ?? 0;
  }

  // 2. Bonos / penalizaciones defensivas.
  if (golesEnContraEnCancha !== undefined) {
    if (golesEnContraEnCancha === 0 && ratio >= RATIO_MINIMO_VALLA_INVICTA) {
      delta += BONO_VALLA_INVICTA[pos];
    } else if (golesEnContraEnCancha > 0) {
      delta -= golesEnContraEnCancha * PENALIZACION_GOL_RECIBIDO[pos];
    }
  }

  // 3. Bono por resultado colectivo.
  if (resultado) {
    delta += BONO_RESULTADO[resultado];
  }

  const puntosBrutos = redondearCentecimas(delta);

  return { nota: acotarNota(base + puntosBrutos), puntosBrutos };
}

/**
 * La nota de todos los que jugaron, de mayor a menor.
 *
 * Sembrada con `participantes` (titulares + cambios) para que aparezca
 * hasta quien no tuvo ningún evento, con su nota base y bonos colectivos.
 * Los eventos del equipo propio con jugador identificado se acumulan encima.
 * `puntaje.ts` no toca la base de datos: participantes y contexto los arma
 * `ResumenService`.
 */
export function calcularNotas(
  eventos: readonly EventoCargado[],
  participantes: readonly JugadorParticipante[] = [],
  contexto: ContextoCalificacion = {},
): NotaJugador[] {
  const acumulados = new Map<string, { nota: NotaJugador; eventos: TipoEvento[] }>();

  const asegurar = (
    jugadorId: string,
    datos: { nombre: string; dorsal: number | null; posicion: Posicion | null },
  ): { nota: NotaJugador; eventos: TipoEvento[] } => {
    const existente = acumulados.get(jugadorId);

    if (existente) return existente;

    const nuevo: NotaJugador = {
      jugadorId,
      nombre: datos.nombre,
      dorsal: datos.dorsal,
      posicion: datos.posicion,
      puntosBrutos: 0,
      nota: NOTA_BASE_TITULAR,
      minutos: 0,
      goles: 0,
      asistencias: 0,
      amarillas: 0,
      rojas: 0,
      autogoles: 0,
      recuperaciones: 0,
      rechazos: 0,
      bloqueos: 0,
      salidasCentro: 0,
      regates: 0,
      tirosAlArco: 0,
      tirosAfuera: 0,
      pases: 0,
      faltasRecibidas: 0,
      faltasCometidas: 0,
      atajadas: 0,
      penalesAtajados: 0,
      golesPenal: 0,
      golesTiroLibre: 0,
    };
    const registro = { nota: nuevo, eventos: [] as TipoEvento[] };

    acumulados.set(jugadorId, registro);

    return registro;
  };

  for (const participante of participantes) {
    asegurar(participante.jugadorId, participante);
  }

  for (const evento of eventos) {
    if (evento.equipoOrigen !== 'propio' || !evento.jugadorId) continue;

    const registro = asegurar(evento.jugadorId, {
      nombre: evento.jugadorNombre ?? 'Sin nombre',
      dorsal: evento.jugadorDorsal,
      posicion: evento.jugadorPosicion,
    });
    const actual = registro.nota;

    // Un evento puede llegar con la posición actual del jugador aunque se
    // haya sembrado antes (por `participantes`) sin ella, o al revés: se
    // toma la que venga con dato, sin pisar una posición conocida con null.
    if (actual.posicion === null && evento.jugadorPosicion !== null) {
      actual.posicion = evento.jugadorPosicion;
    }

    registro.eventos.push(evento.tipo);

    switch (evento.tipo) {
      // Cualquier variante de gol cuenta para el mismo total; penal y tiro
      // libre además se cuentan aparte, para el ranking "Por jugada".
      case 'gol':
        actual.goles += 1;
        break;
      case 'gol_penal':
        actual.goles += 1;
        actual.golesPenal += 1;
        break;
      case 'gol_tiro_libre':
        actual.goles += 1;
        actual.golesTiroLibre += 1;
        break;
      case 'asistencia':
        actual.asistencias += 1;
        break;
      case 'tarjeta_amarilla':
        actual.amarillas += 1;
        break;
      case 'tarjeta_roja':
        actual.rojas += 1;
        break;
      case 'autogol':
        actual.autogoles += 1;
        break;
      case 'recuperacion':
        actual.recuperaciones += 1;
        break;
      case 'rechazo':
        actual.rechazos += 1;
        break;
      case 'bloqueo':
        actual.bloqueos += 1;
        break;
      case 'salida_centro':
        actual.salidasCentro += 1;
        break;
      case 'regate':
        actual.regates += 1;
        break;
      case 'tiro_al_arco':
        actual.tirosAlArco += 1;
        break;
      case 'tiro_afuera':
        actual.tirosAfuera += 1;
        break;
      case 'pase':
        actual.pases += 1;
        break;
      case 'falta_recibida':
        actual.faltasRecibidas += 1;
        break;
      case 'falta_cometida':
        actual.faltasCometidas += 1;
        break;
      case 'atajada':
        actual.atajadas += 1;
        break;
      case 'penal_atajado':
        actual.penalesAtajados += 1;
        break;
      case 'cambio':
        break;
    }
  }

  const tieneReloj = (contexto.minutoFinal ?? 0) > 0 && (contexto.minutos?.size ?? 0) > 0;
  const minutosTotales = tieneReloj ? (contexto.minutoFinal ?? 0) : 0;
  const lista: NotaJugador[] = [];

  for (const { nota: jugador, eventos: eventosJugador } of acumulados.values()) {
    const minutosJugados = tieneReloj ? (contexto.minutos?.get(jugador.jugadorId) ?? 0) : 0;
    const golesEnContra = contexto.golesEnContraPorJugador?.get(jugador.jugadorId);
    const calculada = calcularNotaJugador({
      posicion: jugador.posicion,
      minutosJugados,
      minutosTotales,
      eventos: eventosJugador,
      golesEnContraEnCancha: golesEnContra,
      resultado: contexto.resultado,
    });

    jugador.minutos = minutosJugados;
    jugador.nota = calculada.nota;
    jugador.puntosBrutos = calculada.puntosBrutos;
    lista.push(jugador);
  }

  lista.sort(compararNotasMvp);

  return lista;
}

/**
 * Orden de ranking y criterio de desempate MVP:
 * 1. Mayor nota
 * 2. Goles + Asistencias + Penales atajados
 * 3. Recuperaciones + Bloqueos + Atajadas
 * 4. Minutos jugados
 * 5. Puntos brutos sin acotar y menor dorsal (desempate determinista)
 */
export function compararNotasMvp(a: NotaJugador, b: NotaJugador): number {
  if (b.nota !== a.nota) return b.nota - a.nota;

  const impactoDecisivoA = a.goles + a.asistencias + a.penalesAtajados;
  const impactoDecisivoB = b.goles + b.asistencias + b.penalesAtajados;

  if (impactoDecisivoB !== impactoDecisivoA) return impactoDecisivoB - impactoDecisivoA;

  const impactoDefensivoA = a.recuperaciones + a.bloqueos + a.atajadas;
  const impactoDefensivoB = b.recuperaciones + b.bloqueos + b.atajadas;

  if (impactoDefensivoB !== impactoDefensivoA) return impactoDefensivoB - impactoDefensivoA;

  if (b.minutos !== a.minutos) return b.minutos - a.minutos;
  if (b.puntosBrutos !== a.puntosBrutos) return b.puntosBrutos - a.puntosBrutos;

  // Menor dorsal desempata; sin dorsal queda de último.
  if (a.dorsal === null) return b.dorsal === null ? 0 : 1;
  if (b.dorsal === null) return -1;

  return a.dorsal - b.dorsal;
}

function tieneAccionPositiva(n: NotaJugador): boolean {
  return (
    n.goles +
      n.asistencias +
      n.atajadas +
      n.penalesAtajados +
      n.bloqueos +
      n.salidasCentro +
      n.recuperaciones +
      n.rechazos +
      n.regates +
      n.tirosAlArco +
      n.pases +
      n.faltasRecibidas >
    0
  );
}

/**
 * ¿Corresponde destacar a este jugador? Con la base de 6.0 cualquiera queda
 * con una nota "aprobada" así no haya aportado nada bueno -- se exige puntaje
 * bruto neto positivo, no solo la nota más alta. Además, un mero bono por
 * resultado colectivo (victoria +0.30 / empate +0.10) sin jugadas positivas
 * ni valla invicta relevante no convierte a nadie en MVP.
 */
export function esDestacable(candidato: NotaJugador | null | undefined): candidato is NotaJugador {
  if (candidato == null || candidato.puntosBrutos <= 0) return false;

  return tieneAccionPositiva(candidato) || candidato.puntosBrutos > BONO_RESULTADO.victoria;
}

/** El destacado del partido: quien terminó con la nota más alta, si corresponde destacarlo. */
export function calcularMvp(
  eventos: readonly EventoCargado[],
  participantes: readonly JugadorParticipante[] = [],
  contexto: ContextoCalificacion = {},
): NotaJugador | null {
  const [primero] = calcularNotas(eventos, participantes, contexto);

  return esDestacable(primero) ? primero : null;
}

/** "Jacob (8.5) — 2 goles, 1 asistencia". Solo lista lo que sumó o restó. */
export function describirMvp(destacado: NotaJugador): string {
  const detalle = [
    contarSi(destacado.goles, 'gol', 'goles'),
    contarSi(destacado.asistencias, 'asistencia', 'asistencias'),
    contarSi(destacado.atajadas, 'atajada', 'atajadas'),
    contarSi(destacado.penalesAtajados, 'penal atajado', 'penales atajados'),
    contarSi(destacado.salidasCentro, 'salida / centro', 'salidas / centros'),
    contarSi(destacado.bloqueos, 'bloqueo', 'bloqueos'),
    contarSi(destacado.recuperaciones, 'recuperación', 'recuperaciones'),
    contarSi(destacado.rechazos, 'rechazo', 'rechazos'),
    contarSi(destacado.regates, 'regate', 'regates'),
    contarSi(destacado.tirosAlArco, 'tiro al arco', 'tiros al arco'),
    contarSi(destacado.tirosAfuera, 'tiro afuera', 'tiros afuera'),
    contarSi(destacado.pases, 'pase', 'pases'),
    contarSi(destacado.faltasRecibidas, 'falta recibida', 'faltas recibidas'),
    contarSi(destacado.faltasCometidas, 'falta cometida', 'faltas cometidas'),
    contarSi(destacado.amarillas, 'amarilla', 'amarillas'),
    contarSi(destacado.rojas, 'roja', 'rojas'),
    contarSi(destacado.autogoles, 'autogol', 'autogoles'),
  ].filter((linea): linea is string => linea !== null);

  const resumen = detalle.length > 0 ? ` — ${detalle.join(', ')}` : '';

  return `${destacado.nombre} (${destacado.nota.toFixed(1)})${resumen}`;
}

function contarSi(cantidad: number, singular: string, plural: string): string | null {
  if (cantidad === 0) return null;

  return `${cantidad} ${cantidad === 1 ? singular : plural}`;
}
