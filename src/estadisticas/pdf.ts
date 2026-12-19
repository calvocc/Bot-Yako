import { esGol } from '../eventos/evento.tipos';
import type { EventoCargado } from '../eventos/eventos.service';
import { esDestacable, type NotaJugador } from '../eventos/puntaje';
import { marcadorDe, type Partido } from '../partidos/partido.mapper';
import type {
  AnilloPdf,
  BloquePdf,
  CifraPdf,
  DocumentoPdf,
  GolPdf,
  LiderPdf,
  MarcadorPdf,
} from '../pdf/documento';
import {
  detalleDelRanking,
  marcaDePuesto,
  nombreConDorsal,
  notaDelRanking,
  textosAnalisis,
  tituloPocaMuestra,
  valorDelRanking,
} from '../textos/estadisticas';
import type { RankingDeJugada } from './rendimiento';
import { MINUTOS_MINIMOS_POR_SESENTA, tirosTotales } from './analitica';
import type { AnalisisJugador } from './analisis';
import { formatearCambio, type ComparacionCadaSesenta } from './reporte';
import type { TorneoJugador } from './ambito';
import {
  destacados,
  type FilaRendimiento,
  type ResultadosEquipo,
  type ResumenRival,
} from './rendimiento';

/**
 * Los PDF de `/stats`, con el diseño deportivo de `pdf/render.ts`: cada
 * pantalla arma su documento desde los mismos datos con los que arma el
 * mensaje de Telegram, así el PDF nunca dice otra cosa. Portada con el
 * título gigante, tableros, líderes, la figura con su nota y las listas en
 * tablas con barra.
 */

const encabezado = (equipoNombre: string) => `Yako · ${equipoNombre}`;

/** Conectores que van en minúscula en español salvo al inicio del título. */
const CONECTORES_TITLE_CASE = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'en', 'a']);

/**
 * Normaliza nombres de jugadores y torneos a Title Case respetando acentos y
 * conectores españoles: `"josé riaño"` → `"José Riaño"`,
 * `"COLOMBIA SOCCER CUP"` → `"Colombia Soccer Cup"`,
 * `"Liga del Atlántico"` → `"Liga del Atlántico"`.
 */
export function aTitleCase(texto: string): string {
  const limpio = texto.trim();

  if (!limpio) return limpio;

  return limpio
    .split(/\s+/)
    .map((palabra, indice) => {
      const minuscula = palabra.toLocaleLowerCase('es');

      if (indice > 0 && CONECTORES_TITLE_CASE.has(minuscula)) return minuscula;

      return minuscula
        .split('-')
        .map((tramo) => (tramo ? tramo[0].toLocaleUpperCase('es') + tramo.slice(1) : tramo))
        .join('-');
    })
    .join(' ');
}

function nombreConDorsalFormateado(fila: { nombre: string; dorsal: number | null }): string {
  return nombreConDorsal({ ...fila, nombre: aTitleCase(fila.nombre) });
}

/** Para un círculo o una etiqueta corta: el primer nombre en Title Case. */
const primerNombre = (nombre: string) => aTitleCase(nombre.trim().split(/\s+/)[0] ?? nombre);

const porcentaje = (parte: number, total: number) =>
  total > 0 ? Math.round((parte / total) * 100) : 0;

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

const conBloques = (...bloques: (BloquePdf | null)[]) =>
  bloques.filter((b): b is BloquePdf => b !== null);

/** Récord, % de victorias y goles: la fila de números del equipo. */
function tableroDeResultados(resultados: ResultadosEquipo): BloquePdf {
  const diferencia = resultados.golesFavor - resultados.golesContra;

  return {
    tipo: 'tablero',
    anillo: {
      valor: `${porcentaje(resultados.ganados, resultados.partidos)}%`,
      rotulo: 'Victorias',
      fraccion: resultados.partidos > 0 ? resultados.ganados / resultados.partidos : 0,
    },
    barras: {
      items: [{ valor: resultados.golesFavor, resaltado: true }, { valor: resultados.golesContra }],
      leyenda: 'Goles a favor · en contra',
    },
    cifras: [
      { valor: diferencia > 0 ? `+${diferencia}` : String(diferencia), rotulo: 'Diferencia' },
      {
        valor:
          resultados.partidos > 0 ? (resultados.golesFavor / resultados.partidos).toFixed(1) : '—',
        rotulo: 'Goles / PJ',
      },
    ],
  };
}

const record = (r: ResultadosEquipo): CifraPdf => ({
  valor: `${r.ganados}-${r.empatados}-${r.perdidos}`,
  rotulo: 'Ganados · Empates · Perdidos',
});

type CampoLider = 'goles' | 'asistencias' | 'recuperaciones' | 'atajadas';

/** Quien más tiene de `campo`, si alguien tiene algo (empate: menor dorsal). */
function liderDe(
  filas: readonly FilaRendimiento[],
  campo: CampoLider,
  categoria: string,
): LiderPdf | null {
  const lider = [...filas]
    .filter((f) => f[campo] > 0)
    .sort(
      (a, b) =>
        b[campo] - a[campo] ||
        (a.dorsal ?? Number.MAX_SAFE_INTEGER) - (b.dorsal ?? Number.MAX_SAFE_INTEGER),
    )[0];

  return lider
    ? {
        categoria,
        nombre: primerNombre(lider.nombre),
        dorsal: lider.dorsal,
        valor: String(lider[campo]),
      }
    : null;
}

function lideresDe(filas: readonly FilaRendimiento[]): BloquePdf | null {
  const items = [
    liderDe(filas, 'goles', 'Goles'),
    liderDe(filas, 'asistencias', 'Asistencias'),
    liderDe(filas, 'recuperaciones', 'Recuperaciones'),
    liderDe(filas, 'atajadas', 'Atajadas'),
  ].filter((l): l is LiderPdf => l !== null);

  return items.length > 0 ? { tipo: 'lideres', titulo: 'Líderes', items } : null;
}

/**
 * "👥 Jugadores": récord, líderes, el mejor promedio como figura, la
 * portería y el plantel con la nota en barra.
 */
export function documentoRendimiento(datos: {
  equipoNombre: string;
  ambito: string;
  resultados: ResultadosEquipo;
  filas: readonly FilaRendimiento[];
}): DocumentoPdf {
  const { equipoNombre, ambito, resultados, filas } = datos;
  const { mejorPromedio, arqueros } = destacados(filas);

  return {
    encabezado: encabezado(equipoNombre),
    titulo: `📈 Rendimiento — ${equipoNombre}`,
    subtitulo: ambito,
    portada: {
      etiqueta: equipoNombre,
      titulo: 'Rendimiento',
      linea: `${ambito} · ${plural(resultados.partidos, 'partido cerrado', 'partidos cerrados')}`,
      destacado: record(resultados),
    },
    bloques: conBloques(
      tableroDeResultados(resultados),
      lideresDe(filas),
      mejorPromedio && mejorPromedio.promedio !== null
        ? {
            tipo: 'figura',
            titulo: 'Jugador destacado',
            etiqueta: 'Mejor promedio',
            nombre: aTitleCase(mejorPromedio.nombre),
            dorsal: mejorPromedio.dorsal,
            nota: mejorPromedio.promedio.toFixed(1),
            datos: [
              { rotulo: 'Partidos', valor: String(mejorPromedio.partidos) },
              { rotulo: 'Goles', valor: String(mejorPromedio.goles) },
              { rotulo: 'Asistencias', valor: String(mejorPromedio.asistencias) },
            ],
          }
        : null,
      arqueros.length > 0
        ? {
            tipo: 'seccion',
            titulo: `Portería — ${plural(resultados.golesContra, 'gol recibido', 'goles recibidos')}`,
            lineas: arqueros.map(
              (a) =>
                `🧤 ${nombreConDorsalFormateado(a)} · ${plural(a.golesRecibidos ?? 0, 'gol', 'goles')} en ${plural(a.partidosAtajados, 'partido', 'partidos')}`,
            ),
          }
        : null,
      tablaDePlantel(filas),
    ),
  };
}

/**
 * El plantel de mejor a peor (las filas ya vienen ordenadas, ver
 * `ordenarPorPromedio`) con lo que más dice de cada uno; quien no jugó,
 * al final y sin números.
 */
function tablaDePlantel(filas: readonly FilaRendimiento[]): BloquePdf {
  let puesto = 0;

  return {
    tipo: 'tabla',
    titulo: 'Plantel',
    columnas: [
      { titulo: 'Pto', ancho: 0.7 },
      { titulo: 'Jugador', ancho: 3.1, alinear: 'left' },
      { titulo: 'PJ', ancho: 0.75 },
      { titulo: 'Gol', ancho: 0.75 },
      { titulo: 'Asi', ancho: 0.75 },
      { titulo: 'Rec', ancho: 0.75 },
      { titulo: 'Ata', ancho: 0.75 },
      { titulo: '🟨', ancho: 0.65 },
      { titulo: '🟥', ancho: 0.65 },
      { titulo: 'Nota', ancho: 2.6, alinear: 'left', barra: 10 },
    ],
    filas: filas.map((f) => {
      const jugo = f.partidos > 0;
      const valor = (n: number) => (jugo ? String(n) : '–');

      return [
        f.promedio !== null ? marcaDePuesto(++puesto) : '',
        nombreConDorsalFormateado(f),
        String(f.partidos),
        valor(f.goles),
        valor(f.asistencias),
        valor(f.recuperaciones),
        valor(f.atajadas),
        valor(f.amarillas),
        valor(f.rojas),
        f.promedio !== null ? f.promedio.toFixed(1) : '–',
      ];
    }),
  };
}

export interface CampeonatoPdf {
  nombre: string;
  resultados: ResultadosEquipo;
  goleador: { nombre: string; goles: number } | null;
  mvp: { nombre: string } | null;
}

/** Los totales del equipo que muestran "🏷️ Equipo" y "🏆 Campeonatos". */
export interface TotalesEquipo {
  goles: number;
  asistencias: number;
  tirosAlArco: number;
  tirosAfuera: number;
  regates: number;
  recuperaciones: number;
  rechazos: number;
  bloqueos?: number;
  salidasCentro?: number;
  atajadas: number;
  penalesAtajados: number;
  amarillas: number;
  rojas: number;
  autogoles: number;
}

function tarjetasDe(campos: { amarillas: number; rojas: number; autogoles: number }): BloquePdf {
  return {
    tipo: 'tarjetas',
    titulo: 'Disciplina',
    items: [
      { tipo: 'amarilla', valor: String(campos.amarillas), rotulo: 'Amarillas' },
      { tipo: 'roja', valor: String(campos.rojas), rotulo: 'Rojas' },
      { tipo: 'autogol', valor: String(campos.autogoles), rotulo: 'Autogoles' },
    ],
  };
}

/** "🏷️ Equipo" y "🏆 Campeonatos", en la temporada o en un campeonato. */
export function documentoEquipo(datos: {
  equipoNombre: string;
  ambito: string;
  titulo: string;
  resultados: ResultadosEquipo;
  campeonatos: CampeonatoPdf[];
  totales: TotalesEquipo;
  /** De mejor a peor (`ordenarPorPromedio`). */
  filas: readonly FilaRendimiento[];
}): DocumentoPdf {
  const { equipoNombre, ambito, resultados, totales } = datos;

  return {
    encabezado: encabezado(equipoNombre),
    titulo: `📋 ${equipoNombre}`,
    subtitulo: ambito,
    portada: {
      etiqueta: equipoNombre,
      titulo: datos.titulo,
      linea: `${ambito} · ${plural(resultados.partidos, 'partido cerrado', 'partidos cerrados')}`,
      destacado: record(resultados),
    },
    bloques: conBloques(
      tableroDeResultados(resultados),
      datos.campeonatos.length > 0
        ? {
            tipo: 'tabla',
            titulo: 'Por campeonato',
            columnas: [
              { titulo: 'Campeonato', ancho: 2.6, alinear: 'left' },
              { titulo: 'PJ', ancho: 0.6 },
              { titulo: '🟢 G', ancho: 0.7 },
              { titulo: '🟡 E', ancho: 0.7 },
              { titulo: '🔴 P', ancho: 0.7 },
              { titulo: 'GF', ancho: 0.6 },
              { titulo: 'Goleador', ancho: 2, alinear: 'left' },
              { titulo: 'MVP', ancho: 1.6, alinear: 'left' },
            ],
            filas: datos.campeonatos.map((c) => [
              aTitleCase(c.nombre),
              String(c.resultados.partidos),
              String(c.resultados.ganados),
              String(c.resultados.empatados),
              String(c.resultados.perdidos),
              String(c.resultados.golesFavor),
              c.goleador ? `${aTitleCase(c.goleador.nombre)} (${c.goleador.goles})` : '–',
              c.mvp ? aTitleCase(c.mvp.nombre) : '–',
            ]),
          }
        : null,
      {
        tipo: 'barras',
        titulo: 'Aportes del equipo',
        grupos: [
          {
            titulo: 'Ataque',
            items: [
              { rotulo: 'Goles', valor: totales.goles },
              { rotulo: 'Asistencias', valor: totales.asistencias },
              { rotulo: 'Tiros al arco', valor: totales.tirosAlArco },
              { rotulo: 'Tiros afuera', valor: totales.tirosAfuera },
              { rotulo: 'Regates', valor: totales.regates },
            ],
          },
          {
            titulo: 'Defensa',
            items: [
              { rotulo: 'Recuperaciones', valor: totales.recuperaciones },
              { rotulo: 'Rechazos', valor: totales.rechazos },
              { rotulo: 'Bloqueos', valor: totales.bloqueos ?? 0 },
              { rotulo: 'Salidas', valor: totales.salidasCentro ?? 0 },
              { rotulo: 'Atajadas', valor: totales.atajadas },
              { rotulo: 'Penales atajados', valor: totales.penalesAtajados },
            ],
          },
        ],
      },
      tarjetasDe(totales),
      datos.filas.length > 0 ? tablaDePlantel(datos.filas) : null,
    ),
  };
}

/** Un gol a favor: uno propio o un autogol del rival (mismo criterio del trigger). */
export const esGolAFavor = (e: EventoCargado) =>
  (e.equipoOrigen === 'propio' && esGol(e.tipo)) ||
  (e.equipoOrigen === 'rival' && e.tipo === 'autogol');
export const esGolEnContra = (e: EventoCargado) =>
  (e.equipoOrigen === 'rival' && esGol(e.tipo)) ||
  (e.equipoOrigen === 'propio' && e.tipo === 'autogol');

/** "#10 Jacob", el rival o "Autogol Tomás". */
export function quien(e: EventoCargado, rival: string): string {
  if (e.tipo === 'autogol') {
    return e.jugadorNombre ? `Autogol ${primerNombre(e.jugadorNombre)}` : 'Autogol';
  }

  if (e.equipoOrigen === 'rival') return rival;

  if (!e.jugadorNombre) return 'Sin jugador';

  return `${e.jugadorDorsal !== null ? `#${e.jugadorDorsal} ` : ''}${primerNombre(e.jugadorNombre)}`;
}

/**
 * "🏷️ Equipo" en un partido: el marcador (con los goles por tiempo si los
 * eventos cuadran con él), la línea de tiempo, la figura, los números del
 * equipo, las tarjetas y las notas.
 */
export function documentoPartido(datos: {
  equipoNombre: string;
  partido: Partido;
  ambito: string;
  eventos: readonly EventoCargado[];
  notas: readonly NotaJugador[];
  minutoFinal: number;
  minutos: ReadonlyMap<string, number>;
}): DocumentoPdf {
  const { equipoNombre, partido, eventos, notas, minutoFinal } = datos;
  const marcador = marcadorDe(partido);
  const aFavor = eventos.filter(esGolAFavor);
  const enContra = eventos.filter(esGolEnContra);
  const cuadra =
    aFavor.length === marcador.propio &&
    enContra.length === marcador.rival &&
    [...aFavor, ...enContra].every((e) => e.tiempo !== null);
  const tiempos: MarcadorPdf['tiempos'] =
    cuadra && partido.cantidadTiempos > 1
      ? Array.from({ length: partido.cantidadTiempos }, (_, i) => ({
          rotulo: `Tiempo ${i + 1}`,
          propio: aFavor.filter((e) => e.tiempo === i + 1).length,
          rival: enContra.filter((e) => e.tiempo === i + 1).length,
        }))
      : [];
  const goles: GolPdf[] = [...aFavor, ...enContra]
    .filter((e) => e.minutoCalculado !== null)
    .sort((a, b) => (a.minutoCalculado ?? 0) - (b.minutoCalculado ?? 0))
    .map((e) => ({
      minuto: e.minutoCalculado ?? 0,
      texto: quien(e, partido.rival),
      propio: esGolAFavor(e),
    }));
  const propios = eventos.filter((e) => e.equipoOrigen === 'propio');
  const cuenta = (tipo: string) => propios.filter((e) => e.tipo === tipo).length;
  const tirosAlArco = cuenta('tiro_al_arco');
  const tiros = tirosTotales({ tirosAlArco, tirosAfuera: cuenta('tiro_afuera') });
  const atajadas = cuenta('atajada') + cuenta('penal_atajado');
  const figura = notas[0];
  const tarjetas = propios.filter(
    (e) => e.tipo === 'tarjeta_amarilla' || e.tipo === 'tarjeta_roja',
  );
  const anillos: AnilloPdf[] = [];
  const conReloj = datos.minutos.size > 0;

  if (tiros > 0) {
    anillos.push({
      valor: `${porcentaje(tirosAlArco, tiros)}%`,
      rotulo: 'Tiros al arco',
      detalle: `${tirosAlArco} de ${tiros}`,
      fraccion: tirosAlArco / tiros,
    });
  }

  if (atajadas > 0) {
    anillos.push({
      valor: String(atajadas),
      rotulo: 'Atajadas',
      detalle: `${atajadas} de ${atajadas + marcador.rival} al arco`,
      fraccion: atajadas / (atajadas + marcador.rival),
    });
  }

  return {
    encabezado: encabezado(equipoNombre),
    titulo: `⚽ ${equipoNombre} ${marcador.propio}-${marcador.rival} ${partido.rival}`,
    subtitulo: datos.ambito,
    portada: {
      titulo: `${equipoNombre} vs ${partido.rival}`,
      linea: datos.ambito,
      marcador: {
        propio: { nombre: equipoNombre, goles: marcador.propio },
        rival: { nombre: partido.rival, goles: marcador.rival },
        tiempos,
      },
    },
    bloques: conBloques(
      goles.length > 0 && minutoFinal > 0
        ? {
            tipo: 'lineaDeTiempo',
            titulo: 'Goles',
            duracion: Math.max(minutoFinal, ...goles.map((g) => g.minuto)),
            cortes: Array.from(
              { length: Math.max(partido.cantidadTiempos - 1, 0) },
              (_, i) => (i + 1) * partido.minutosPorTiempo,
            ).filter((m) => m < minutoFinal),
            goles,
          }
        : null,
      esDestacable(figura)
        ? {
            tipo: 'figura',
            titulo: 'Figura del partido',
            nombre: aTitleCase(figura.nombre),
            dorsal: figura.dorsal,
            nota: figura.nota.toFixed(1),
            datos: [
              { rotulo: 'Goles', valor: String(figura.goles) },
              { rotulo: 'Asistencias', valor: String(figura.asistencias) },
              conReloj
                ? { rotulo: 'Minutos', valor: String(datos.minutos.get(figura.jugadorId) ?? 0) }
                : { rotulo: 'Recuperaciones', valor: String(figura.recuperaciones) },
            ],
          }
        : null,
      anillos.length > 0 ? { tipo: 'anillos', titulo: 'Números del equipo', items: anillos } : null,
      propios.length > 0
        ? {
            tipo: 'barras',
            titulo: anillos.length > 0 ? undefined : 'Números del equipo',
            grupos: [
              {
                items: [
                  { rotulo: 'Regates', valor: cuenta('regate') },
                  { rotulo: 'Pases', valor: cuenta('pase') },
                  { rotulo: 'Faltas recib.', valor: cuenta('falta_recibida') },
                ],
              },
              {
                items: [
                  { rotulo: 'Recuperaciones', valor: cuenta('recuperacion') },
                  { rotulo: 'Rechazos', valor: cuenta('rechazo') },
                  { rotulo: 'Bloqueos', valor: cuenta('bloqueo') },
                  { rotulo: 'Salidas', valor: cuenta('salida_centro') },
                  { rotulo: 'Faltas comet.', valor: cuenta('falta_cometida') },
                ],
              },
            ],
          }
        : null,
      tarjetas.length > 0
        ? {
            tipo: 'tarjetas',
            titulo: 'Tarjetas',
            items: tarjetas.map((e) => ({
              tipo: e.tipo === 'tarjeta_roja' ? ('roja' as const) : ('amarilla' as const),
              valor: e.minutoCalculado !== null ? `${e.minutoCalculado}'` : '–',
              rotulo: quien(e, partido.rival),
            })),
          }
        : null,
      notas.length > 0
        ? {
            tipo: 'tabla',
            titulo: 'Plantel',
            columnas: [
              { titulo: 'Pto', ancho: 0.7 },
              { titulo: 'Jugador', ancho: 3.1, alinear: 'left' },
              ...(conReloj ? [{ titulo: 'Min', ancho: 0.75 }] : []),
              { titulo: 'Gol', ancho: 0.75 },
              { titulo: 'Asi', ancho: 0.75 },
              { titulo: 'Rec', ancho: 0.75 },
              { titulo: 'Ata', ancho: 0.75 },
              { titulo: '🟨', ancho: 0.65 },
              { titulo: '🟥', ancho: 0.65 },
              { titulo: 'Nota', ancho: 2.6, alinear: 'left', barra: 10 },
            ],
            filas: notas.map((n, i) => [
              marcaDePuesto(i + 1),
              nombreConDorsalFormateado(n),
              ...(conReloj ? [String(datos.minutos.get(n.jugadorId) ?? 0)] : []),
              String(n.goles),
              String(n.asistencias),
              String(n.recuperaciones),
              String(n.atajadas + n.penalesAtajados),
              String(n.amarillas),
              String(n.rojas),
              n.nota.toFixed(1),
            ]),
          }
        : null,
    ),
  };
}

/** Lo que muestra la ficha de un jugador, venga de donde venga. */
export interface CamposFichaPdf {
  goles: number;
  asistencias: number;
  tirosAlArco: number;
  tirosAfuera: number;
  regates: number;
  faltasRecibidas: number;
  pases: number;
  recuperaciones: number;
  rechazos: number;
  bloqueos?: number;
  salidasCentro?: number;
  atajadas: number;
  penalesAtajados: number;
  amarillas: number;
  rojas: number;
  autogoles: number;
  faltasCometidas: number;
  esArquero: boolean;
}

/**
 * La ficha de un jugador: nombre gigante con el dorsal de fondo, anillos de
 * ataque, barras de juego y defensa, la disciplina, el desglose por torneo (si
 * jugó más de uno) y el recuadro de Coach IA si se generó análisis.
 */
export function documentoFicha(datos: {
  equipoNombre: string;
  /** "Temporada 2026", "Liga del Atlántico · 2026", "vs Tigres · 14/09/2026". */
  ambito: string;
  nombre: string;
  dorsal: number | null;
  campos: CamposFichaPdf;
  cifras: CifraPdf[];
  /** Solo en la temporada: con uno solo repetiría la ficha, y no se muestra. */
  torneos?: readonly TorneoJugador[];
  /** Resumen corto (3 líneas) generado por el LLM para el recuadro Coach IA. */
  coachIa?: string;
}): DocumentoPdf {
  const { campos } = datos;
  const nombreFormateado = aTitleCase(datos.nombre);
  const torneos = datos.torneos ?? [];
  const aportes = campos.goles + campos.asistencias;
  // Fórmula unificada de tiros: estrictamente tiros al arco + tiros afuera.
  const tiros = tirosTotales(campos);
  const escala = Math.max(aportes, 1);
  const anillos: AnilloPdf[] = [
    { valor: String(campos.goles), rotulo: 'Goles', fraccion: campos.goles / escala },
    {
      valor: String(campos.asistencias),
      rotulo: 'Asistencias',
      fraccion: campos.asistencias / escala,
    },
    { valor: String(aportes), rotulo: 'Aportes de gol', fraccion: aportes > 0 ? 1 : 0 },
  ];

  if (tiros > 0) {
    anillos.push({
      valor: `${porcentaje(campos.tirosAlArco, tiros)}%`,
      rotulo: 'Tiros al arco',
      detalle: `${campos.tirosAlArco} de ${tiros}`,
      fraccion: campos.tirosAlArco / tiros,
    });
  }

  const dorsal = datos.dorsal !== null ? ` #${datos.dorsal}` : '';

  return {
    encabezado: encabezado(datos.equipoNombre),
    titulo: `📊 ${nombreFormateado}${dorsal} — ${datos.equipoNombre}`,
    subtitulo: datos.ambito,
    portada: {
      etiqueta: `${datos.equipoNombre} · ${datos.ambito}`,
      titulo: nombreFormateado,
      dorsal: datos.dorsal !== null ? String(datos.dorsal) : undefined,
      cifras: datos.cifras,
    },
    bloques: [
      { tipo: 'anillos', titulo: 'Ataque', items: anillos },
      {
        tipo: 'barras',
        grupos: [
          {
            titulo: 'En juego',
            items: [
              { rotulo: 'Tiros', valor: tiros },
              { rotulo: 'Regates', valor: campos.regates },
              { rotulo: 'Pases', valor: campos.pases },
              { rotulo: 'Faltas recib.', valor: campos.faltasRecibidas },
              { rotulo: 'Faltas comet.', valor: campos.faltasCometidas },
            ],
          },
          {
            titulo: campos.esArquero ? 'Defensa y arco' : 'Defensa',
            items: [
              { rotulo: 'Recuperaciones', valor: campos.recuperaciones },
              { rotulo: 'Rechazos', valor: campos.rechazos },
              { rotulo: 'Bloqueos', valor: campos.bloqueos ?? 0 },
              { rotulo: 'Salidas', valor: campos.salidasCentro ?? 0 },
              { rotulo: 'Atajadas', valor: campos.atajadas },
              ...(campos.esArquero
                ? [{ rotulo: 'Penales atajados', valor: campos.penalesAtajados }]
                : []),
            ],
          },
        ],
      },
      tarjetasDe(campos),
      ...(torneos.length > 1 ? [tablaDeTorneos(torneos)] : []),
      ...(datos.coachIa
        ? [{ tipo: 'coachIa' as const, titulo: 'Coach IA', texto: datos.coachIa }]
        : []),
    ],
  };
}

function tablaDeTorneos(torneos: readonly TorneoJugador[]): BloquePdf {
  return {
    tipo: 'tabla',
    titulo: 'Por torneo',
    columnas: [
      { titulo: 'Torneo', ancho: 3, alinear: 'left' },
      { titulo: 'PJ', ancho: 1.2 },
      { titulo: 'Min' },
      { titulo: 'Gol' },
      { titulo: 'Asi' },
      { titulo: 'Rec' },
      { titulo: 'Nota', ancho: 2.6, alinear: 'left', barra: 10 },
    ],
    filas: torneos.map((t) => [
      aTitleCase(t.nombre),
      `${t.partidos} de ${t.total}`,
      t.minutos !== null ? String(t.minutos) : '–',
      String(t.goles),
      String(t.asistencias),
      String(t.recuperaciones),
      t.promedio !== null ? t.promedio.toFixed(1) : '–',
    ]),
  };
}

/**
 * La página 2 de la ficha: el análisis redactado por la IA (resumen, lo que
 * hizo bien, para seguir creciendo y la meta) y la tabla cada 60' contra sí
 * mismo, que calcula el bot. Sin minutos suficientes, en lugar de la tabla
 * va una nota: el reporte se manda igual.
 */
export function paginaDeAnalisis(datos: {
  equipoNombre: string;
  /** "Copa Verano · 2026" o "Temporada 2026". */
  ambito: string;
  esTemporada: boolean;
  nombre: string;
  analisis: AnalisisJugador;
  comparacion: ComparacionCadaSesenta;
}): BloquePdf[] {
  const pila = datos.nombre.split(/\s+/)[0] || datos.nombre;
  const { analisis, comparacion } = datos;
  const conTabla = comparacion.filas.length > 0;
  const titulo = 'Cada 60 minutos · contra sí mismo';
  const nota = textosAnalisis.notaCadaSesenta(pila, conTabla, MINUTOS_MINIMOS_POR_SESENTA);

  return [
    {
      tipo: 'pagina',
      rotulo: 'Ficha de jugador · Análisis',
      etiqueta: `${datos.equipoNombre} · ${datos.ambito}`,
      titulo: pila,
      pieIa: true,
    },
    {
      tipo: 'parrafo',
      titulo: `${datos.esTemporada ? 'La temporada' : 'El torneo'} de ${pila}`,
      texto: analisis.resumen,
    },
    { tipo: 'fortalezas', titulo: 'Lo que hizo bien', items: analisis.fortalezas },
    {
      tipo: 'crecer',
      mejorar: { titulo: 'Para seguir creciendo', texto: analisis.mejorar },
      meta: {
        titulo: datos.esTemporada ? 'Meta para lo que sigue' : 'Meta del próximo torneo',
        texto: analisis.meta,
      },
    },
    conTabla
      ? {
          tipo: 'tabla',
          titulo,
          columnas: [
            { titulo: 'Jugada', ancho: 2.4, alinear: 'left' },
            { titulo: comparacion.anterior },
            { titulo: comparacion.actual },
            { titulo: 'Cambio', cambio: true },
          ],
          filas: comparacion.filas.map((f) => [
            f.jugada,
            f.antes.toFixed(1),
            f.ahora.toFixed(1),
            formatearCambio(f.cambio),
          ]),
        }
      : { tipo: 'seccion', titulo, lineas: [] },
    { tipo: 'nota', texto: nota },
  ];
}

/**
 * `/stats <nombre>`: una ficha por equipo y el "Total". La primera da la
 * portada; cada una de las siguientes arranca con su nombre como título.
 */
export function documentoFichas(fichas: readonly DocumentoPdf[]): DocumentoPdf {
  const [primera, ...resto] = fichas;

  return {
    ...primera,
    encabezado: fichas.length > 1 ? 'Yako' : primera.encabezado,
    bloques: [
      ...primera.bloques,
      ...resto.flatMap((d): BloquePdf[] => [
        {
          tipo: 'seccion',
          titulo: d.subtitulo ? `${d.titulo} · ${d.subtitulo}` : d.titulo,
          lineas: [],
        },
        ...d.bloques,
      ]),
    ],
  };
}

/** Los tres primeros de una lista, en círculos. */
function podio(
  filas: readonly { nombre: string; dorsal: number | null; valor: string }[],
): LiderPdf[] {
  const puestos = ['1º', '2º', '3º'];

  return filas.slice(0, 3).map((f, i) => ({
    categoria: puestos[i],
    nombre: primerNombre(f.nombre),
    dorsal: f.dorsal,
    valor: f.valor,
  }));
}

/** Un ranking de "🎯 Por jugada". */
export function documentoRanking(
  rotulo: string,
  equipoNombre: string,
  ambito: string,
  filas: readonly { nombre: string; dorsal: number | null; valor: number }[],
): DocumentoPdf {
  const nombre = rotulo.replace(/^\S+\s/, '');
  const maximo = Math.max(...filas.map((f) => f.valor), 1);
  const total = filas.reduce((suma, f) => suma + f.valor, 0);

  return {
    encabezado: encabezado(equipoNombre),
    titulo: `${rotulo} — ${equipoNombre}`,
    subtitulo: ambito,
    portada: {
      etiqueta: equipoNombre,
      titulo: nombre,
      linea: ambito,
      destacado: { valor: String(total), rotulo: 'En total' },
    },
    bloques:
      filas.length === 0
        ? [{ tipo: 'seccion', lineas: ['Nadie tiene esta jugada cargada todavía.'] }]
        : [
            {
              tipo: 'lideres',
              titulo: 'Podio',
              items: podio(filas.map((f) => ({ ...f, valor: String(f.valor) }))),
            },
            {
              tipo: 'tabla',
              titulo: 'Ranking',
              columnas: [
                { titulo: 'Pto', ancho: 0.7 },
                { titulo: 'Jugador', ancho: 3.4, alinear: 'left' },
                { titulo: nombre, ancho: 2.6, alinear: 'left', barra: maximo },
              ],
              filas: filas.map((f, i) => [
                marcaDePuesto(i + 1),
                nombreConDorsalFormateado(f),
                String(f.valor),
              ]),
            },
          ],
  };
}

const MEDIDA_CORTA: Record<RankingDeJugada['medida'], string> = {
  cada60: 'Cada 60 minutos, ajustado',
  porcentaje: 'Sobre sus tiros, ajustado',
  porPartido: 'Por partido, ajustado',
};

/** "🎯 Por jugada" ajustado por minutos o tiros: el mismo diseño, con la cifra que ordena. */
export function documentoRankingAjustado(
  rotulo: string,
  equipoNombre: string,
  ambito: string,
  total: number,
  ranking: RankingDeJugada,
): DocumentoPdf {
  const nombre = rotulo.replace(/^\S+\s/, '');
  const medida = ranking.medida;
  const maximo = Math.max(...ranking.filas.map((f) => f.valor), 0.1);
  const valor = (v: number) => valorDelRanking(medida, v);
  const columnaValor =
    medida === 'cada60'
      ? "Cada 60' (ajustado)"
      : medida === 'porcentaje'
        ? '% (ajustado)'
        : 'Por PJ (ajustado)';
  const columnaConteo = medida === 'porcentaje' ? 'Aciertos' : 'Total';
  const columnaMuestra = medida === 'cada60' ? 'Min' : medida === 'porcentaje' ? 'Tiros' : 'PJ';
  const vacio = ranking.filas.length === 0 && ranking.pocaMuestra.length === 0;

  return {
    encabezado: encabezado(equipoNombre),
    titulo: `${rotulo} — ${equipoNombre}`,
    subtitulo: ambito,
    portada: {
      etiqueta: equipoNombre,
      titulo: nombre,
      linea: `${ambito} · ${MEDIDA_CORTA[medida]}`,
      destacado: { valor: String(total), rotulo: 'En total' },
    },
    bloques: vacio
      ? [{ tipo: 'seccion', lineas: ['Nadie tiene esta jugada cargada todavía.'] }]
      : [
          ...(ranking.filas.length > 0
            ? ([
                {
                  tipo: 'lideres',
                  titulo: 'Podio',
                  items: podio(ranking.filas.map((f) => ({ ...f, valor: valor(f.valor) }))),
                },
                {
                  tipo: 'tabla',
                  titulo: 'Ranking',
                  columnas: [
                    { titulo: 'Pto', ancho: 0.7 },
                    { titulo: 'Jugador', ancho: 3.2, alinear: 'left' },
                    { titulo: columnaValor, ancho: 2.8, alinear: 'left', barra: maximo },
                    { titulo: columnaConteo, ancho: 1 },
                    { titulo: columnaMuestra, ancho: 1 },
                  ],
                  filas: ranking.filas.map((f, i) => [
                    marcaDePuesto(i + 1),
                    nombreConDorsalFormateado(f),
                    valor(f.valor),
                    String(f.conteo),
                    medida === 'cada60' ? `${f.muestra}'` : String(f.muestra),
                  ]),
                },
              ] satisfies BloquePdf[])
            : []),
          ...(ranking.pocaMuestra.length > 0
            ? ([
                {
                  tipo: 'seccion',
                  titulo: tituloPocaMuestra(ranking).split(':')[0],
                  lineas: ranking.pocaMuestra.map(
                    (f) =>
                      `${nombreConDorsalFormateado(f)} · ${detalleDelRanking(medida, f)} · todavía no alcanza para el ranking`,
                  ),
                },
              ] satisfies BloquePdf[])
            : []),
          { tipo: 'nota', texto: notaDelRanking(ranking) },
        ],
  };
}

/** "🆚 Rivales": una fila por rival. */
export function documentoRivales(
  equipoNombre: string,
  ambito: string,
  rivales: readonly ResumenRival[],
): DocumentoPdf {
  return {
    encabezado: encabezado(equipoNombre),
    titulo: `🆚 Rivales — ${equipoNombre}`,
    subtitulo: ambito,
    portada: {
      etiqueta: equipoNombre,
      titulo: 'Rivales',
      linea: ambito,
      destacado: { valor: String(rivales.length), rotulo: 'Rivales enfrentados' },
    },
    bloques: [
      {
        tipo: 'tabla',
        titulo: 'Contra cada rival',
        columnas: [
          { titulo: 'Rival', ancho: 3.5, alinear: 'left' },
          { titulo: 'PJ' },
          { titulo: '🟢 G' },
          { titulo: '🟡 E' },
          { titulo: '🔴 P' },
          { titulo: 'GF-GC', ancho: 1.3 },
        ],
        filas: rivales.map((r) => [
          r.nombre,
          String(r.partidos),
          String(r.ganados),
          String(r.empatados),
          String(r.perdidos),
          `${r.golesFavor}-${r.golesContra}`,
        ]),
      },
    ],
  };
}

/** `2026-09-14` → `14/09/2026`. */
function fechaCorta(fecha: string): string {
  const [anio, mes, dia] = fecha.split('-');

  return dia && mes && anio ? `${dia}/${mes}/${anio}` : fecha;
}

/** Los partidos contra un rival, con el resultado en color. */
export function documentoPartidosRival(datos: {
  equipoNombre: string;
  ambito: string;
  rival: string;
  partidos: readonly { fecha: string; propio: number; rival: number; competencia: string | null }[];
}): DocumentoPdf {
  const ganados = datos.partidos.filter((p) => p.propio > p.rival).length;
  const empatados = datos.partidos.filter((p) => p.propio === p.rival).length;

  return {
    encabezado: encabezado(datos.equipoNombre),
    titulo: `🆚 ${datos.equipoNombre} vs ${datos.rival}`,
    subtitulo: datos.ambito,
    portada: {
      etiqueta: datos.equipoNombre,
      titulo: `vs ${datos.rival}`,
      linea: datos.ambito,
      destacado: {
        valor: `${ganados}-${empatados}-${datos.partidos.length - ganados - empatados}`,
        rotulo: 'Ganados · Empates · Perdidos',
      },
    },
    bloques: [
      {
        tipo: 'tabla',
        titulo: 'Partidos',
        columnas: [
          { titulo: 'Fecha', ancho: 1.4, alinear: 'left' },
          { titulo: 'Resultado', ancho: 1.2 },
          { titulo: 'Campeonato', ancho: 3, alinear: 'left' },
        ],
        filas: datos.partidos.map((p) => [
          fechaCorta(p.fecha),
          `${p.propio > p.rival ? '🟢' : p.propio === p.rival ? '🟡' : '🔴'} ${p.propio}-${p.rival}`,
          p.competencia ? aTitleCase(p.competencia) : '–',
        ]),
      },
    ],
  };
}

/** "⏱️ Minutos": el podio, los avisos y la tabla de minutos. */
export function documentoMinutos(datos: {
  equipoNombre: string;
  ambito: string;
  posibles: number;
  avisos: string[];
  filas: readonly { nombre: string; dorsal: number | null; minutos: number; porcentaje: number }[];
}): DocumentoPdf {
  return {
    encabezado: encabezado(datos.equipoNombre),
    titulo: `⏱️ Minutos — ${datos.equipoNombre}`,
    subtitulo: datos.ambito,
    portada: {
      etiqueta: datos.equipoNombre,
      titulo: 'Minutos',
      linea: datos.ambito,
      destacado: { valor: String(datos.posibles), rotulo: 'Minutos posibles' },
    },
    bloques: conBloques(
      datos.filas.length > 0
        ? {
            tipo: 'lideres',
            titulo: 'Más minutos',
            items: podio(datos.filas.map((f) => ({ ...f, valor: `${f.minutos}'` }))),
          }
        : null,
      datos.avisos.length > 0 ? { tipo: 'seccion', lineas: datos.avisos } : null,
      datos.filas.length > 0
        ? {
            tipo: 'tabla',
            titulo: 'Plantel',
            columnas: [
              { titulo: 'Pto', ancho: 0.7 },
              { titulo: 'Jugador', ancho: 3.2, alinear: 'left' },
              { titulo: 'Minutos', ancho: 1.1 },
              { titulo: '% posible', ancho: 2.4, alinear: 'left', barra: 100 },
            ],
            filas: datos.filas.map((f, i) => [
              marcaDePuesto(i + 1),
              nombreConDorsalFormateado(f),
              String(f.minutos),
              `${f.porcentaje}%`,
            ]),
          }
        : null,
    ),
  };
}

/** "📅 Entrenamientos": sesiones, promedio y la asistencia de cada uno. */
export function documentoEntrenamientos(datos: {
  equipoNombre: string;
  temporada: number;
  sesiones: number;
  filas: readonly { nombre: string; dorsal: number | null; presentes: number }[];
}): DocumentoPdf {
  const { sesiones, filas } = datos;
  const promedio =
    sesiones > 0 && filas.length > 0
      ? Math.round(
          filas.reduce((suma, f) => suma + porcentaje(f.presentes, sesiones), 0) / filas.length,
        )
      : 0;

  return {
    encabezado: encabezado(datos.equipoNombre),
    titulo: `📅 Entrenamientos — ${datos.equipoNombre}`,
    subtitulo: `Temporada ${datos.temporada}`,
    portada: {
      etiqueta: datos.equipoNombre,
      titulo: 'Entrenamientos',
      linea: `Temporada ${datos.temporada}`,
      destacado: { valor: String(sesiones), rotulo: sesiones === 1 ? 'Sesión' : 'Sesiones' },
    },
    bloques:
      sesiones === 0
        ? [
            {
              tipo: 'seccion',
              lineas: ['Todavía no hay entrenamientos registrados esta temporada.'],
            },
          ]
        : [
            {
              tipo: 'tablero',
              anillo: {
                valor: `${promedio}%`,
                rotulo: 'Asistencia promedio',
                fraccion: promedio / 100,
              },
            },
            {
              tipo: 'tabla',
              titulo: 'Asistencia',
              columnas: [
                { titulo: 'Pto', ancho: 0.7 },
                { titulo: 'Jugador', ancho: 3.2, alinear: 'left' },
                { titulo: 'Asistió', ancho: 1.1 },
                { titulo: '%', ancho: 2.4, alinear: 'left', barra: 100 },
              ],
              filas: filas.map((f, i) => [
                marcaDePuesto(i + 1),
                nombreConDorsalFormateado(f),
                `${f.presentes}/${sesiones}`,
                `${porcentaje(f.presentes, sesiones)}%`,
              ]),
            },
          ],
  };
}
