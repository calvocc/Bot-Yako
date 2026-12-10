import { documentoDesdeTexto, type BloquePdf, type DocumentoPdf } from '../pdf/documento';
import { marcaDePuesto, nombreConDorsal } from '../textos/estadisticas';
import type { FilaRendimiento, ResumenRival } from './rendimiento';

/**
 * Los PDF de `/stats`. Cada pantalla arma su documento desde el mismo texto
 * o los mismos datos con los que arma el mensaje de Telegram, así el PDF
 * nunca dice otra cosa. Las fichas van en dos columnas y las listas
 * (jugadores, rankings, rivales, minutos, asistencia) en tablas.
 */

const encabezado = (equipoNombre: string) => `Yako · ${equipoNombre}`;

/** Una pantalla de texto (equipo, campeonato, resumen de un partido, partidos contra un rival). */
export function documentoDeTexto(
  texto: string,
  equipoNombre: string,
  subtitulo?: string,
): DocumentoPdf {
  return documentoDesdeTexto(texto, { encabezado: encabezado(equipoNombre), subtitulo });
}

/** Una ficha de jugador: sus secciones en dos columnas. */
export function documentoFicha(
  texto: string,
  equipoNombre: string,
  subtitulo?: string,
): DocumentoPdf {
  return documentoDesdeTexto(texto, {
    encabezado: encabezado(equipoNombre),
    subtitulo,
    dosColumnas: true,
  });
}

/**
 * "👥 Jugadores": los destacados y la portería como en el mensaje, y el
 * listado de jugadores como tabla (el texto de Telegram lo tiene en
 * renglones, cortado en "👥 JUGADORES").
 */
export function documentoRendimiento(
  texto: string,
  equipoNombre: string,
  subtitulo: string,
  filas: readonly FilaRendimiento[],
): DocumentoPdf {
  const corte = texto.indexOf('\n👥 JUGADORES');
  const documento = documentoDeTexto(
    corte >= 0 ? texto.slice(0, corte) : texto,
    equipoNombre,
    subtitulo,
  );
  let puesto = 0;

  documento.bloques.push({
    tipo: 'tabla',
    titulo: '👥 JUGADORES',
    columnas: [
      { titulo: 'Pto', ancho: 0.7 },
      { titulo: 'Jugador', ancho: 3, alinear: 'left' },
      { titulo: 'PJ' },
      { titulo: '⚽' },
      { titulo: '🅰️' },
      { titulo: '🛡️' },
      { titulo: '🧤' },
      { titulo: '🟨' },
      { titulo: '🟥' },
      { titulo: '⭐', ancho: 1.1 },
    ],
    filas: filas.map((f) => {
      const jugo = f.partidos > 0;
      const valor = (n: number) => (jugo ? String(n) : '–');

      return [
        f.promedio !== null ? marcaDePuesto(++puesto) : '',
        nombreConDorsal(f),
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
  });

  return documento;
}

/** Un ranking de "🎯 Por jugada". */
export function documentoRanking(
  rotulo: string,
  equipoNombre: string,
  subtitulo: string,
  filas: readonly { nombre: string; dorsal: number | null; valor: number }[],
): DocumentoPdf {
  return {
    encabezado: encabezado(equipoNombre),
    titulo: `${rotulo} — ${equipoNombre}`,
    subtitulo,
    bloques:
      filas.length === 0
        ? [{ tipo: 'seccion', lineas: ['Nadie tiene esta jugada cargada todavía.'] }]
        : [
            {
              tipo: 'tabla',
              columnas: [
                { titulo: 'Pto', ancho: 0.7 },
                { titulo: 'Jugador', ancho: 4, alinear: 'left' },
                { titulo: rotulo, ancho: 1.6 },
              ],
              filas: filas.map((f, i) => [
                marcaDePuesto(i + 1),
                nombreConDorsal(f),
                String(f.valor),
              ]),
            },
          ],
  };
}

/** "🆚 Rivales": una fila por rival. */
export function documentoRivales(
  equipoNombre: string,
  subtitulo: string,
  rivales: readonly ResumenRival[],
): DocumentoPdf {
  return {
    encabezado: encabezado(equipoNombre),
    titulo: `🆚 Rivales — ${equipoNombre}`,
    subtitulo,
    bloques: [
      {
        tipo: 'tabla',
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

/** "⏱️ Minutos": el resumen de partidos con reloj y la tabla de minutos. */
export function documentoMinutos(
  equipoNombre: string,
  subtitulo: string,
  resumen: string[],
  filas: readonly { nombre: string; dorsal: number | null; minutos: number; porcentaje: number }[],
): DocumentoPdf {
  const bloques: BloquePdf[] = [{ tipo: 'seccion', lineas: resumen }];

  if (filas.length > 0) {
    bloques.push({
      tipo: 'tabla',
      columnas: [
        { titulo: 'Pto', ancho: 0.7 },
        { titulo: 'Jugador', ancho: 3.5, alinear: 'left' },
        { titulo: 'Minutos', ancho: 1.3 },
        { titulo: '% posible', ancho: 1.3 },
      ],
      filas: filas.map((f, i) => [
        marcaDePuesto(i + 1),
        nombreConDorsal(f),
        String(f.minutos),
        `${f.porcentaje}%`,
      ]),
    });
  }

  return {
    encabezado: encabezado(equipoNombre),
    titulo: `⏱️ Minutos — ${equipoNombre}`,
    subtitulo,
    bloques,
  };
}

/** "📅 Entrenamientos": sesiones, promedio y la tabla de asistencia. */
export function documentoEntrenamientos(
  equipoNombre: string,
  temporada: number,
  sesiones: number,
  resumen: string,
  filas: readonly { nombre: string; dorsal: number | null; presentes: number }[],
): DocumentoPdf {
  const bloques: BloquePdf[] = [{ tipo: 'seccion', lineas: [resumen] }];

  if (sesiones > 0) {
    bloques.push({
      tipo: 'tabla',
      columnas: [
        { titulo: 'Pto', ancho: 0.7 },
        { titulo: 'Jugador', ancho: 3.5, alinear: 'left' },
        { titulo: 'Asistió', ancho: 1.3 },
        { titulo: '%', ancho: 1 },
      ],
      filas: filas.map((f, i) => [
        marcaDePuesto(i + 1),
        nombreConDorsal(f),
        `${f.presentes}/${sesiones}`,
        `${Math.round((f.presentes / sesiones) * 100)}%`,
      ]),
    });
  }

  return {
    encabezado: encabezado(equipoNombre),
    titulo: `📅 Entrenamientos — ${equipoNombre}`,
    subtitulo: `Temporada ${temporada}`,
    bloques,
  };
}

/**
 * `/stats <nombre>`: una ficha por equipo donde aparece y, si suma en
 * varios, el "Total". La primera da el título; cada una de las siguientes
 * arranca con su propio título como sección.
 */
export function documentoFichas(fichas: readonly string[], equipoNombre: string): DocumentoPdf {
  const [primera, ...resto] = fichas.map((texto) => documentoFicha(texto, equipoNombre));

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
