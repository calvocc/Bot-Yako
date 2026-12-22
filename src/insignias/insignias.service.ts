import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNotNull, lt, lte, max, ne, sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  configuracionInsignias,
  entrenamientos,
  equipos,
  insigniasLogros,
  insigniasNiveles,
  jugadores,
  partidos,
  personas,
  torneoCategorias,
  torneoFases,
  torneoInscripciones,
  torneoPartidos,
} from '../db/schema';
import { EntrenamientosService } from '../entrenamientos/entrenamientos.service';
import { AmbitoService, type DatosAmbito } from '../estadisticas/ambito';
import { temporadaActual } from '../estadisticas/estadisticas.service';
import { esDestacable } from '../eventos/puntaje';
import { hoyLocal } from '../partidos/fechas';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { formatoSchema } from '../torneos/formato/config';
import { resolverLlave } from '../torneos/llaves';
import { calcularLogros, type LogroGanado } from './logros';
import {
  calcularNivel,
  claveNivel,
  entrenamientosQueFaltan,
  nombreNivel,
  puntosPosibles,
  UMBRALES_POR_DEFECTO,
  umbralesValidos,
  type AvanceNivel,
  type Nivel,
  type Umbrales,
} from './niveles';
import { iniciales, nombreCortoEnEquipo } from './nombres';
import {
  calcularPuntos,
  type EntrenamientoJugador,
  type PartidoJugado,
  type PuntosTemporada,
} from './puntos';

export interface ConfiguracionInsignias {
  /** Si las familias ven la lista de niveles del equipo. */
  rankingActivo: boolean;
  umbrales: Umbrales;
}

export interface NivelVista {
  nivel: Nivel;
  /** 1 a 5. */
  numero: number;
  /** 0 a 100 dentro del nivel. */
  avance: number;
}

export interface InsigniasEnEquipo extends NivelVista {
  equipoId: string;
  equipoNombre: string;
  puntos: PuntosTemporada;
  /** Puntos desde los que empieza cada uno de los 5 niveles. */
  metas: number[];
  faltan: number | null;
  logros: LogroGanado[];
}

export interface InsigniasJugador {
  temporada: number;
  /** Uno por equipo, el mejor nivel primero. Vacío si aún no entrena ni juega. */
  equipos: InsigniasEnEquipo[];
  historial: { temporada: number; nivel: Nivel; numero: number }[];
}

export interface FilaNivelesStaff {
  jugadorId: string;
  personaId: string | null;
  nombre: string;
  dorsal: number | null;
  /** `null` si aún no entrena ni juega en la temporada. */
  progreso: (NivelVista & Pick<InsigniasEnEquipo, 'puntos' | 'faltan' | 'logros'>) | null;
}

export interface FilaNivelesFamilia extends NivelVista {
  puesto: number;
  nombre: string;
  esHijo: boolean;
}

export interface SubidaNivel {
  jugadorId: string;
  nombre: string;
  nivel: number;
}

interface FilaCalculada {
  jugadorId: string;
  personaId: string | null;
  nombre: string;
  dorsal: number | null;
  /** `null` hasta su primer entrenamiento o partido de la temporada. */
  calculo: { puntos: PuntosTemporada; avance: AvanceNivel; logros: LogroGanado[] } | null;
}

/**
 * Niveles e insignias de los jugadores (`docs/yako-saas-plan.md` §3l). Los
 * puntos se calculan al leer, con los mismos partidos y notas de `/stats`;
 * este servicio solo escribe en sus propias tablas.
 */
@Injectable()
export class InsigniasService {
  private readonly logger = new Logger(InsigniasService.name);

  constructor(
    private readonly db: DbService,
    private readonly ambitos: AmbitoService,
    private readonly entrenamientosSvc: EntrenamientosService,
    private readonly autorizaciones: AutorizacionesService,
  ) {}

  async configuracion(academiaId: string): Promise<ConfiguracionInsignias> {
    const [fila] = await this.db.db
      .select()
      .from(configuracionInsignias)
      .where(eq(configuracionInsignias.academiaId, academiaId))
      .limit(1);

    if (!fila) return { rankingActivo: true, umbrales: { ...UMBRALES_POR_DEFECTO } };

    return {
      rankingActivo: fila.rankingActivo,
      umbrales: {
        plata: fila.pctPlata,
        oro: fila.pctOro,
        platino: fila.pctPlatino,
        diamante: fila.pctDiamante,
      },
    };
  }

  async actualizarConfiguracion(
    academiaId: string,
    entrada: { rankingActivo?: boolean; umbrales?: Umbrales },
    usuarioId: string,
  ): Promise<ConfiguracionInsignias> {
    const actual = await this.configuracion(academiaId);
    const siguiente: ConfiguracionInsignias = {
      rankingActivo: entrada.rankingActivo ?? actual.rankingActivo,
      umbrales: entrada.umbrales ?? actual.umbrales,
    };

    if (!umbralesValidos(siguiente.umbrales)) {
      throw new BadRequestException('Cada nivel debe pedir más que el anterior, entre 1 y 100 %');
    }

    // Antes de mover los umbrales se guarda lo ganado con los de hoy: así
    // subirlos no le quita a nadie un nivel que todavía no se había registrado.
    if (entrada.umbrales) await this.recalcularAcademia(academiaId);

    const valores = {
      rankingActivo: siguiente.rankingActivo,
      pctPlata: siguiente.umbrales.plata,
      pctOro: siguiente.umbrales.oro,
      pctPlatino: siguiente.umbrales.platino,
      pctDiamante: siguiente.umbrales.diamante,
      actualizadoPor: usuarioId,
      actualizadoEn: new Date(),
    };

    await this.db.db
      .insert(configuracionInsignias)
      .values({ academiaId, ...valores })
      .onConflictDoUpdate({ target: configuracionInsignias.academiaId, set: valores });

    if (entrada.umbrales) await this.recalcularAcademia(academiaId);

    return siguiente;
  }

  /** Nivel, puntos, insignias e historial de un niño en sus equipos activos. */
  async deNino(
    academiaId: string,
    personaId: string,
    hoy: string = hoyLocal(),
  ): Promise<InsigniasJugador> {
    const temporada = Number(hoy.slice(0, 4));
    const fichas = await this.db.db
      .select({
        jugadorId: jugadores.id,
        activo: jugadores.activo,
        equipoId: equipos.id,
        equipoNombre: equipos.nombre,
      })
      .from(jugadores)
      .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
      .where(and(eq(jugadores.personaId, personaId), eq(equipos.academiaId, academiaId)));

    if (fichas.length === 0) return { temporada, equipos: [], historial: [] };

    const porEquipo: InsigniasEnEquipo[] = [];

    for (const ficha of fichas.filter((f) => f.activo)) {
      const { filas } = await this.calcularEquipo(ficha.equipoId, temporada, hoy);
      const calculo = filas.find((f) => f.jugadorId === ficha.jugadorId)?.calculo;
      if (!calculo) continue;

      porEquipo.push({
        equipoId: ficha.equipoId,
        equipoNombre: ficha.equipoNombre,
        ...vistaNivel(calculo.avance),
        puntos: calculo.puntos,
        metas: calculo.avance.metas,
        faltan: calculo.avance.faltan,
        logros: calculo.logros,
      });
    }

    const historial = await this.db.db
      .select({ temporada: insigniasNiveles.temporada, nivel: max(insigniasNiveles.nivel) })
      .from(insigniasNiveles)
      .where(
        and(
          inArray(
            insigniasNiveles.jugadorId,
            fichas.map((f) => f.jugadorId),
          ),
          lt(insigniasNiveles.temporada, temporada),
        ),
      )
      .groupBy(insigniasNiveles.temporada)
      .orderBy(desc(insigniasNiveles.temporada));

    return {
      temporada,
      equipos: porEquipo.sort((a, b) => b.numero - a.numero || b.avance - a.avance),
      historial: historial.map((h) => ({
        temporada: h.temporada,
        nivel: claveNivel(h.nivel ?? 1),
        numero: h.nivel ?? 1,
      })),
    };
  }

  /** La lista del equipo para el staff, con puntos. */
  async nivelesParaStaff(
    equipoId: string,
    hoy: string = hoyLocal(),
  ): Promise<{ temporada: number; filas: FilaNivelesStaff[] }> {
    const temporada = Number(hoy.slice(0, 4));
    const { filas } = await this.calcularEquipo(equipoId, temporada, hoy);

    return {
      temporada,
      filas: filas.map(({ calculo, ...fila }) => ({
        ...fila,
        progreso: calculo && {
          ...vistaNivel(calculo.avance),
          puntos: calculo.puntos,
          faltan: calculo.avance.faltan,
          logros: calculo.logros,
        },
      })),
    };
  }

  /**
   * La lista del equipo para una familia: nombre corto (o iniciales sin
   * permiso del acudiente), nivel y avance. Nunca puntos ni ids de otros
   * niños (Ley 1581). Quien llama ya validó que el hijo juega en el equipo.
   */
  async nivelesParaFamilia(
    equipoId: string,
    hijoPersonaId: string,
    hoy: string = hoyLocal(),
  ): Promise<{
    temporada: number;
    activo: boolean;
    nombreVisible: boolean;
    filas: FilaNivelesFamilia[];
  }> {
    const temporada = Number(hoy.slice(0, 4));
    const academiaId = await this.academiaDe(equipoId);
    const [{ rankingActivo }, nombreVisible] = await Promise.all([
      this.configuracion(academiaId),
      this.autorizaciones.tieneAutorizacionVigente(academiaId, hijoPersonaId, 'nombre_en_equipo'),
    ]);

    if (!rankingActivo) return { temporada, activo: false, nombreVisible, filas: [] };

    const { filas } = await this.calcularEquipo(equipoId, temporada, hoy);
    const conNombre = await this.autorizaciones.personasAutorizadas(
      academiaId,
      filas.flatMap((f) => f.personaId ?? []),
      'nombre_en_equipo',
    );

    return {
      temporada,
      activo: true,
      nombreVisible,
      filas: filas.flatMap((fila, i) => {
        if (!fila.calculo) return [];
        const esHijo = fila.personaId === hijoPersonaId;
        const visible = esHijo || (fila.personaId !== null && conNombre.has(fila.personaId));

        return [
          {
            puesto: i + 1,
            nombre: visible ? nombreCortoEnEquipo(fila.nombre) : iniciales(fila.nombre),
            esHijo,
            ...vistaNivel(fila.calculo.avance),
          },
        ];
      }),
    };
  }

  /** Recalcula la temporada en que se jugó el partido y devuelve quién subió. */
  async procesarPartidoCerrado(partidoId: string): Promise<SubidaNivel[]> {
    const [partido] = await this.db.db
      .select({ equipoId: partidos.equipoId, fecha: partidos.fecha })
      .from(partidos)
      .where(eq(partidos.id, partidoId))
      .limit(1);

    return partido
      ? this.recalcularEquipo(partido.equipoId, Number(partido.fecha.slice(0, 4)))
      : [];
  }

  async procesarAsistencia(entrenamientoId: string): Promise<SubidaNivel[]> {
    const [sesion] = await this.db.db
      .select({ equipoId: entrenamientos.equipoId, fecha: entrenamientos.fecha })
      .from(entrenamientos)
      .where(eq(entrenamientos.id, entrenamientoId))
      .limit(1);

    return sesion ? this.recalcularEquipo(sesion.equipoId, Number(sesion.fecha.slice(0, 4))) : [];
  }

  /** Tarea diaria: todos los equipos. Un equipo que falla no frena a los demás. */
  async recalcularTodos(hoy: string): Promise<number> {
    const lista = await this.db.db.select({ id: equipos.id }).from(equipos);

    return this.recalcularLista(
      lista.map((e) => e.id),
      hoy,
    );
  }

  private async recalcularAcademia(academiaId: string): Promise<void> {
    const lista = await this.db.db
      .select({ id: equipos.id })
      .from(equipos)
      .where(eq(equipos.academiaId, academiaId));

    for (const equipo of lista) await this.recalcularEquipo(equipo.id, temporadaActual());
  }

  private async recalcularLista(equipoIds: readonly string[], hoy: string): Promise<number> {
    let subidas = 0;
    let fallidos = 0;

    for (const equipoId of equipoIds) {
      try {
        subidas += (await this.recalcularEquipo(equipoId, Number(hoy.slice(0, 4)), hoy)).length;
      } catch (error) {
        fallidos += 1;
        this.logger.error(
          `No se pudieron calcular los niveles del equipo ${equipoId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    if (fallidos > 0) throw new Error(`Fallaron los niveles de ${fallidos} equipos`);

    return subidas;
  }

  /**
   * Guarda los niveles e insignias que falten. Repetirlo no duplica nada.
   * Devuelve quién subió, salvo en el primer cálculo del equipo en la
   * temporada: ahí todo el historial aparecería como subidas nuevas.
   */
  async recalcularEquipo(
    equipoId: string,
    temporada: number,
    hoy: string = hoyLocal(),
  ): Promise<SubidaNivel[]> {
    const { filas, yaCalculado } = await this.calcularEquipo(equipoId, temporada, hoy);
    const conCalculo = filas.flatMap((f) => (f.calculo ? [{ ...f, calculo: f.calculo }] : []));

    if (conCalculo.length === 0) return [];

    return this.db.db.transaction(async (tx) => {
      const nuevos = await tx
        .insert(insigniasNiveles)
        .values(
          conCalculo.flatMap((f) =>
            Array.from({ length: f.calculo.avance.nivel }, (_, i) => ({
              jugadorId: f.jugadorId,
              temporada,
              nivel: i + 1,
            })),
          ),
        )
        .onConflictDoNothing()
        .returning({ jugadorId: insigniasNiveles.jugadorId, nivel: insigniasNiveles.nivel });

      // Las insignias sí siguen a los datos: si se corrige un partido y el
      // tercer gol no era suyo, el hat-trick se va.
      for (const f of conCalculo) {
        const vigentes = f.calculo.logros.map((l) => l.logro);
        await tx
          .delete(insigniasLogros)
          .where(
            and(
              eq(insigniasLogros.jugadorId, f.jugadorId),
              eq(insigniasLogros.temporada, temporada),
              vigentes.length > 0 ? sql`${insigniasLogros.logro} not in ${vigentes}` : undefined,
            ),
          );
      }

      const logros = conCalculo.flatMap((f) =>
        f.calculo.logros.map((l) => ({ jugadorId: f.jugadorId, temporada, ...l })),
      );
      if (logros.length > 0) {
        await tx
          .insert(insigniasLogros)
          .values(logros)
          .onConflictDoUpdate({
            target: [insigniasLogros.jugadorId, insigniasLogros.temporada, insigniasLogros.logro],
            set: { fecha: sql`excluded.fecha`, partidoId: sql`excluded.partido_id` },
          });
      }

      if (!yaCalculado) return [];

      const subieron = new Set(nuevos.filter((n) => n.nivel > 1).map((n) => n.jugadorId));

      return conCalculo
        .filter((f) => subieron.has(f.jugadorId))
        .map((f) => ({
          jugadorId: f.jugadorId,
          nombre: f.nombre,
          nivel: f.calculo.avance.nivel,
        }));
    });
  }

  /** Todo el equipo, del nivel más alto al más bajo; al final, quien aún no empieza. */
  private async calcularEquipo(
    equipoId: string,
    temporada: number,
    hoy: string,
  ): Promise<{ filas: FilaCalculada[]; yaCalculado: boolean }> {
    const fin = `${temporada}-12-31`;
    const academiaId = await this.academiaDe(equipoId);
    const [config, datos, asistencia, diasSemana, programados, deTorneo, guardados] =
      await Promise.all([
        this.configuracion(academiaId),
        this.ambitos.datosDe(equipoId, temporada, { tipo: 'temporada' }),
        this.entrenamientosSvc.asistenciaPorFecha(equipoId, temporada, hoy),
        this.entrenamientosSvc.diasRecurrentes(equipoId),
        this.db.db
          .select({ tiempos: partidos.cantidadTiempos, minutos: partidos.minutosPorTiempo })
          .from(partidos)
          .where(
            and(
              eq(partidos.equipoId, equipoId),
              ne(partidos.estado, 'cerrado'),
              gte(partidos.fecha, hoy),
              lte(partidos.fecha, fin),
            ),
          ),
        this.partidosDeTorneo(equipoId, temporada),
        this.db.db
          .select({ jugadorId: insigniasNiveles.jugadorId, nivel: max(insigniasNiveles.nivel) })
          .from(insigniasNiveles)
          .innerJoin(jugadores, eq(jugadores.id, insigniasNiveles.jugadorId))
          .where(and(eq(jugadores.equipoId, equipoId), eq(insigniasNiveles.temporada, temporada)))
          .groupBy(insigniasNiveles.jugadorId),
      ]);

    const ganado = new Map(guardados.map((g) => [g.jugadorId, g.nivel ?? 1]));
    const copas = await this.copasGanadas(equipoId, temporada);
    const activos = datos.plantilla.filter((j) => j.activo);
    const personaDe = await this.personasDe(activos.map((j) => j.id));
    const jugadosPor = partidosPorJugador(datos, deTorneo);
    const duracion = new Map(datos.porPartido.map((p) => [p.partidoId, p.minutoFinal]));
    const cerrados = datos.partidos.map((p) => ({
      fecha: p.fecha,
      minutos: duracion.get(p.id) ?? 0,
    }));

    const faltantes = entrenamientosQueFaltan({
      hoy,
      fin,
      diasSemana,
      fechasHechas: asistencia.map((a) => a.fecha),
    });
    // Un equipo que carga sin reloj nunca suma minutos: tampoco se le exigen.
    const usaReloj =
      cerrados.length === 0 || cerrados.filter((p) => p.minutos > 0).length * 2 >= cerrados.length;
    const minutosFuturos = programados.map((p) => (usaReloj ? p.tiempos * p.minutos : 0));

    const filas = activos.map((jugador): FilaCalculada => {
      const base = {
        jugadorId: jugador.id,
        personaId: personaDe.get(jugador.id) ?? null,
        nombre: jugador.nombre,
        dorsal: jugador.dorsal ?? null,
      };
      const jugados = jugadosPor.get(jugador.id) ?? [];
      const primera = [
        ...asistencia.filter((a) => a.presentes.has(jugador.id)).map((a) => a.fecha),
        ...jugados.map((p) => p.fecha),
      ].sort()[0];

      if (!primera) return { ...base, calculo: null };

      // Se mide desde que llegó: entrar en julio no obliga a sumar desde enero.
      const suyos: EntrenamientoJugador[] = asistencia
        .filter((a) => a.fecha >= primera)
        .map((a) => ({ fecha: a.fecha, presente: a.presentes.has(jugador.id) }));
      const mesEnCurso = hoy.slice(0, 7);
      const puntos = calcularPuntos(suyos, jugados, mesEnCurso);
      const posibles = puntosPosibles(
        [...suyos.map((e) => e.fecha), ...faltantes],
        [...cerrados.filter((p) => p.fecha >= primera).map((p) => p.minutos), ...minutosFuturos],
      );
      const torneosJugados = new Set(
        jugados.flatMap((p) => deTorneo.get(p.partidoId)?.categoriaId ?? []),
      );

      return {
        ...base,
        calculo: {
          puntos,
          avance: calcularNivel(puntos.total, posibles, config.umbrales, ganado.get(jugador.id)),
          logros: calcularLogros({
            entrenamientos: suyos,
            partidos: jugados,
            mesEnCurso,
            campeonEl:
              copas
                .filter((c) => torneosJugados.has(c.categoriaId))
                .map((c) => c.fecha)
                .sort()[0] ?? null,
          }),
        },
      };
    });

    return { filas: filas.sort(compararFilas), yaCalculado: guardados.length > 0 };
  }

  private async academiaDe(equipoId: string): Promise<string> {
    const [equipo] = await this.db.db
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, equipoId))
      .limit(1);

    if (!equipo) throw new NotFoundException('Equipo no encontrado');

    return equipo.academiaId;
  }

  private async personasDe(jugadorIds: readonly string[]): Promise<Map<string, string>> {
    if (jugadorIds.length === 0) return new Map();

    const filas = await this.db.db
      .select({ jugadorId: jugadores.id, personaId: personas.id })
      .from(jugadores)
      .innerJoin(personas, eq(personas.id, jugadores.personaId))
      .where(inArray(jugadores.id, [...jugadorIds]));

    return new Map(filas.map((f) => [f.jugadorId, f.personaId]));
  }

  /** Los partidos cerrados del equipo que son de un campeonato de Yako. */
  private async partidosDeTorneo(
    equipoId: string,
    temporada: number,
  ): Promise<Map<string, { categoriaId: string }>> {
    const filas = await this.db.db
      .select({ partidoId: partidos.id, categoriaId: torneoFases.categoriaId })
      .from(partidos)
      .innerJoin(torneoPartidos, eq(torneoPartidos.id, partidos.torneoPartidoId))
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .where(
        and(
          eq(partidos.equipoId, equipoId),
          gte(partidos.fecha, `${temporada}-01-01`),
          lte(partidos.fecha, `${temporada}-12-31`),
        ),
      );

    return new Map(filas.map((f) => [f.partidoId, { categoriaId: f.categoriaId }]));
  }

  /** Las copas (fases de llaves) cuya final ganó el equipo en la temporada. */
  private async copasGanadas(
    equipoId: string,
    temporada: number,
  ): Promise<{ categoriaId: string; fecha: string }[]> {
    const suyas = await this.db.db
      .select({ id: torneoInscripciones.id, categoriaId: torneoCategorias.id })
      .from(torneoInscripciones)
      .innerJoin(torneoCategorias, eq(torneoCategorias.id, torneoInscripciones.categoriaId))
      .where(eq(torneoInscripciones.equipoId, equipoId));

    if (suyas.length === 0) return [];

    const inscripciones = new Set(suyas.map((s) => s.id));
    // La final es la última ronda sin contar el partido por el tercer puesto.
    const finales = await this.db.db
      .select({
        partido: torneoPartidos,
        categoriaId: torneoFases.categoriaId,
        config: torneoFases.config,
      })
      .from(torneoPartidos)
      .innerJoin(torneoFases, eq(torneoFases.id, torneoPartidos.faseId))
      .where(
        and(
          inArray(
            torneoFases.categoriaId,
            suyas.map((s) => s.categoriaId),
          ),
          eq(torneoFases.tipo, 'llaves'),
          isNotNull(torneoPartidos.fecha),
          sql`${torneoPartidos.etiquetaLocal} is distinct from 'Perdedor semi 1'`,
          sql`${torneoPartidos.ronda} = (select max(u.ronda) from ${torneoPartidos} u where u.fase_id = ${torneoPartidos.faseId})`,
        ),
      );

    const porFase = new Map<string, typeof finales>();
    for (const f of finales) {
      porFase.set(f.partido.faseId, [...(porFase.get(f.partido.faseId) ?? []), f]);
    }

    return [...porFase.values()].flatMap((cruce) => {
      const formato = formatoSchema.safeParse(cruce[0].config);
      const resultado = resolverLlave(
        cruce.map((c) => c.partido),
        formato.success ? formato.data.empateLlaves : undefined,
      );
      const fecha = cruce
        .flatMap((c) => c.partido.fecha ?? [])
        .sort()
        .at(-1);

      return resultado.estado === 'definida' &&
        inscripciones.has(resultado.ganadorId) &&
        fecha?.startsWith(String(temporada))
        ? [{ categoriaId: cruce[0].categoriaId, fecha }]
        : [];
    });
  }
}

/** "Subieron de nivel: Tomás Herrera (Diamante), Sara Ruiz (Oro)". */
export function describirSubidas(subidas: readonly SubidaNivel[]): string | null {
  if (subidas.length === 0) return null;

  const lista = subidas.map((s) => `${s.nombre} (${nombreNivel(s.nivel)})`).join(', ');

  return `🏅 ${subidas.length === 1 ? 'Subió' : 'Subieron'} de nivel: ${lista}`;
}

function vistaNivel(avance: AvanceNivel): NivelVista {
  return { nivel: claveNivel(avance.nivel), numero: avance.nivel, avance: avance.avance };
}

/**
 * Por nivel y avance, no por puntos sueltos: quien llegó en julio compite en
 * igualdad con quien está desde enero.
 */
function compararFilas(a: FilaCalculada, b: FilaCalculada): number {
  if (!a.calculo || !b.calculo) {
    return Number(!a.calculo) - Number(!b.calculo) || a.nombre.localeCompare(b.nombre, 'es');
  }

  return (
    b.calculo.avance.nivel - a.calculo.avance.nivel ||
    b.calculo.avance.avance - a.calculo.avance.avance ||
    b.calculo.puntos.total - a.calculo.puntos.total ||
    a.nombre.localeCompare(b.nombre, 'es')
  );
}

function partidosPorJugador(
  datos: DatosAmbito,
  deTorneo: ReadonlyMap<string, unknown>,
): Map<string, PartidoJugado[]> {
  const partidoDe = new Map(datos.partidos.map((p) => [p.id, p]));
  const porJugador = new Map<string, PartidoJugado[]>();

  for (const rendimiento of datos.porPartido) {
    const partido = partidoDe.get(rendimiento.partidoId);
    if (!partido) continue;

    const figura = esDestacable(rendimiento.notas[0]) ? rendimiento.notas[0].jugadorId : null;

    for (const nota of rendimiento.notas) {
      const minutos = rendimiento.minutos.get(nota.jugadorId) ?? 0;
      // Con reloj, nota 0 es alguien convocado que no entró ni tuvo eventos.
      if (rendimiento.minutoFinal > 0 && minutos === 0 && nota.nota === 0) continue;

      const lista = porJugador.get(nota.jugadorId) ?? [];
      lista.push({
        partidoId: partido.id,
        fecha: partido.fecha,
        minutos,
        nota: nota.nota,
        goles: nota.goles,
        asistencias: nota.asistencias,
        atajadas: nota.atajadas,
        penalesAtajados: nota.penalesAtajados,
        amarillas: nota.amarillas,
        rojas: nota.rojas,
        vallaInvicta: rendimiento.golesRecibidos.get(nota.jugadorId) === 0,
        figura: nota.jugadorId === figura,
        deTorneo: partido.competenciaId !== null || deTorneo.has(partido.id),
      });
      porJugador.set(nota.jugadorId, lista);
    }
  }

  return porJugador;
}
