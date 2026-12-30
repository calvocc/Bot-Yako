import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  and,
  between,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  lt,
  lte,
  max,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { equipoDeAcademia } from '../academias/tipo';
import { DbService } from '../db/db.service';
import {
  configuracionInsignias,
  entrenamientos,
  equipos,
  insigniasCatalogo,
  insigniasLogros,
  insigniasNiveles,
  jugadores,
  partidos,
  partidosTraidos,
  personas,
  retosCumplidos,
  torneoCategorias,
  torneoFases,
  torneoInscripciones,
  torneoPartidos,
} from '../db/schema';
import { EntrenamientosService } from '../entrenamientos/entrenamientos.service';
import { AmbitoService, type DatosAmbito } from '../estadisticas/ambito';
import { esDestacable, RATIO_MINIMO_VALLA_INVICTA, tuvoJugadas } from '../eventos/puntaje';
import { esAcudiente } from '../jugadores/visibilidad';
import { hoyLocal } from '../partidos/fechas';
import type { Partido } from '../partidos/partido.mapper';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { formatoSchema } from '../torneos/formato/config';
import { resolverLlave } from '../torneos/llaves';
import { calcularLogros, type LogroGanado } from './logros';
import {
  calcularNivel,
  claveNivel,
  entrenamientosQueFaltan,
  partidosQueFaltan,
  NIVELES,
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
import {
  leerValores,
  mismosValores,
  TOPE_MAXIMO,
  VALORES_YAKO,
  valoresSchema,
  type Valores,
} from './valores';

export interface ConfiguracionInsignias {
  /** Si las familias ven la lista de niveles del equipo. */
  rankingActivo: boolean;
  umbrales: Umbrales;
  /** Cuánto suma cada cosa. */
  puntos: Valores;
}

/** Lo que manda el panel; `puntos` llega sin validar. */
export interface CambiosInsignias {
  rankingActivo?: boolean;
  umbrales?: Umbrales;
  puntos?: unknown;
}

/** Cuántos niños hay en cada nivel hoy y cuántos habría con los cambios. */
export interface SimulacionInsignias {
  ninos: number;
  suben: number;
  niveles: { numero: number; hoy: number; nuevo: number }[];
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
  /** Partidos que registró su familia: el avance de «Familia colaboradora». */
  partidosFamilia: number;
}

export interface InsigniasJugador {
  temporada: number;
  /** Cuánto suma cada cosa en su academia. */
  valores: Valores;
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
  progreso:
    | (NivelVista & Pick<InsigniasEnEquipo, 'puntos' | 'faltan' | 'logros' | 'partidosFamilia'>)
    | null;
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

interface EquipoCalculado {
  filas: FilaCalculada[];
  /** Si el equipo ya tenía niveles guardados en la temporada. */
  yaCalculado: boolean;
  /** El nivel más alto que cada jugador ya había ganado en la temporada. */
  ganado: ReadonlyMap<string, number>;
}

/** Lo leído de un equipo, listo para calcular con cualquier configuración. */
type CalcularCon = (config: ConfiguracionInsignias) => EquipoCalculado;

interface FilaCalculada {
  jugadorId: string;
  personaId: string | null;
  nombre: string;
  dorsal: number | null;
  /** `null` hasta su primer entrenamiento o partido de la temporada. */
  calculo: {
    puntos: PuntosTemporada;
    avance: AvanceNivel;
    /** Puntos y avance excluyendo retos de posición (Plus nunca da ventaja en el ranking). */
    puntosRanking: number;
    avanceRanking: AvanceNivel;
    logros: LogroGanado[];
    partidosFamilia: number;
  } | null;
}

/**
 * Niveles e insignias de los jugadores (`docs/yako-saas-plan.md` §3l). Los
 * puntos se calculan al leer, con los mismos partidos y notas de `/stats`;
 * este servicio solo escribe en sus propias tablas.
 */
@Injectable()
export class InsigniasService {
  private readonly logger = new Logger(InsigniasService.name);
  /** Lecturas en curso, por equipo y día. */
  private readonly leyendo = new Map<string, Promise<EquipoCalculado>>();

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

    if (!fila) {
      return {
        rankingActivo: true,
        umbrales: { ...UMBRALES_POR_DEFECTO },
        puntos: { ...VALORES_YAKO },
      };
    }

    return {
      rankingActivo: fila.rankingActivo,
      umbrales: {
        plata: fila.pctPlata,
        oro: fila.pctOro,
        platino: fila.pctPlatino,
        diamante: fila.pctDiamante,
      },
      puntos: leerValores(fila.puntos),
    };
  }

  async actualizarConfiguracion(
    academiaId: string,
    entrada: CambiosInsignias,
    usuarioId: string,
  ): Promise<ConfiguracionInsignias> {
    const actual = await this.configuracion(academiaId);
    const siguiente = aplicarCambios(actual, entrada);

    // Antes de subir un umbral o cambiar los puntos se guarda lo ganado con los
    // de hoy: así no le quita a nadie un nivel que todavía no se había
    // registrado. Con los nuevos no hay que recalcular: el nivel sale al leer.
    const sube = (Object.keys(actual.umbrales) as (keyof Umbrales)[]).some(
      (nivel) => siguiente.umbrales[nivel] > actual.umbrales[nivel],
    );
    if (sube || !mismosValores(siguiente.puntos, actual.puntos)) {
      await this.guardarLoGanado(academiaId);
    }

    const valores = {
      rankingActivo: siguiente.rankingActivo,
      pctPlata: siguiente.umbrales.plata,
      pctOro: siguiente.umbrales.oro,
      pctPlatino: siguiente.umbrales.platino,
      pctDiamante: siguiente.umbrales.diamante,
      // Con los de Yako no se guarda nada: si mejoran, la academia los recibe.
      puntos: mismosValores(siguiente.puntos, VALORES_YAKO) ? null : siguiente.puntos,
      actualizadoPor: usuarioId,
      actualizadoEn: new Date(),
    };

    await this.db.db
      .insert(configuracionInsignias)
      .values({ academiaId, ...valores })
      .onConflictDoUpdate({ target: configuracionInsignias.academiaId, set: valores });

    return siguiente;
  }

  /**
   * Cómo quedarían los niños de la academia con esos cambios, sin guardar
   * nada. Quien juega en varios equipos cuenta una vez, con su mejor nivel.
   */
  async simular(
    academiaId: string,
    entrada: CambiosInsignias,
    hoy: string = hoyLocal(),
  ): Promise<SimulacionInsignias> {
    const actual = await this.configuracion(academiaId);
    const siguiente = aplicarCambios(actual, entrada);
    const temporada = Number(hoy.slice(0, 4));
    const mejores = new Map<string, { hoy: number; nuevo: number }>();

    for (const equipoId of await this.equiposConActividad(temporada, academiaId)) {
      const calcular = await this.prepararEquipo(equipoId, temporada, hoy);
      const nuevos = new Map(
        calcular(siguiente).filas.map((f) => [f.jugadorId, f.calculo?.avance.nivel ?? 0]),
      );

      for (const fila of calcular(actual).filas) {
        if (!fila.calculo) continue;
        const clave = fila.personaId ?? fila.jugadorId;
        const antes = mejores.get(clave) ?? { hoy: 0, nuevo: 0 };
        const nivel = fila.calculo.avance.nivel;
        mejores.set(clave, {
          hoy: Math.max(antes.hoy, nivel),
          // Al guardar nadie baja del nivel que tiene hoy.
          nuevo: Math.max(antes.nuevo, nivel, nuevos.get(fila.jugadorId) ?? 0),
        });
      }
    }

    const ninos = [...mejores.values()];

    return {
      ninos: ninos.length,
      suben: ninos.filter((n) => n.nuevo > n.hoy).length,
      niveles: NIVELES.map((_, i) => ({
        numero: i + 1,
        hoy: ninos.filter((n) => n.hoy === i + 1).length,
        nuevo: ninos.filter((n) => n.nuevo === i + 1).length,
      })),
    };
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

    const { puntos: valores } = await this.configuracion(academiaId);

    if (fichas.length === 0) return { temporada, valores, equipos: [], historial: [] };

    const porEquipo: InsigniasEnEquipo[] = [];

    for (const ficha of fichas.filter((f) => f.activo)) {
      const { filas } = await this.leerEquipo(ficha.equipoId, temporada, hoy);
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
        partidosFamilia: calculo.partidosFamilia,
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
      valores,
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
  ): Promise<{ temporada: number; valores: Valores; filas: FilaNivelesStaff[] }> {
    const temporada = Number(hoy.slice(0, 4));
    const [{ filas }, { puntos: valores }] = await Promise.all([
      this.leerEquipo(equipoId, temporada, hoy),
      this.academiaDe(equipoId).then((academiaId) => this.configuracion(academiaId)),
    ]);

    return {
      temporada,
      valores,
      filas: filas.map(({ calculo, ...fila }) => ({
        ...fila,
        progreso: calculo && {
          ...vistaNivel(calculo.avance),
          puntos: calculo.puntos,
          faltan: calculo.avance.faltan,
          logros: calculo.logros,
          partidosFamilia: calculo.partidosFamilia,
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

    const { filas } = await this.leerEquipo(equipoId, temporada, hoy);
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
            ...vistaNivel(fila.calculo.avanceRanking),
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

  /**
   * Tarea diaria: los equipos con actividad en la temporada. En enero repasa
   * también la anterior, para que cuenten el mes perfecto de diciembre y las
   * finales aprobadas tarde. Un equipo que falla no frena a los demás.
   */
  async recalcularTodos(hoy: string): Promise<number> {
    const actual = Number(hoy.slice(0, 4));
    const temporadas = hoy.slice(5, 7) === '01' ? [actual - 1, actual] : [actual];
    let subidas = 0;
    let fallidos = 0;

    for (const temporada of temporadas) {
      const r = await this.recalcularLista(
        await this.equiposConActividad(temporada),
        temporada,
        hoy,
      );
      subidas += r.subidas;
      fallidos += r.fallidos;
    }

    if (fallidos > 0) throw new Error(`Fallaron los niveles de ${fallidos} equipos`);

    return subidas;
  }

  private async guardarLoGanado(academiaId: string): Promise<void> {
    const hoy = hoyLocal();
    const temporada = Number(hoy.slice(0, 4));

    await this.recalcularLista(
      await this.equiposConActividad(temporada, academiaId),
      temporada,
      hoy,
    );
  }

  /** Equipos con algún entrenamiento o partido cerrado en la temporada. */
  private async equiposConActividad(temporada: number, academiaId?: string): Promise<string[]> {
    const desde = `${temporada}-01-01`;
    const hasta = `${temporada}-12-31`;
    const filas = await this.db.db
      .select({ id: equipos.id })
      .from(equipos)
      .where(
        and(
          academiaId ? eq(equipos.academiaId, academiaId) : equipoDeAcademia(sql`${equipos.id}`),
          or(
            exists(
              this.db.db
                .select({ id: entrenamientos.id })
                .from(entrenamientos)
                .where(
                  and(
                    eq(entrenamientos.equipoId, equipos.id),
                    between(entrenamientos.fecha, desde, hasta),
                  ),
                ),
            ),
            exists(
              this.db.db
                .select({ id: partidos.id })
                .from(partidos)
                .where(
                  and(
                    eq(partidos.equipoId, equipos.id),
                    eq(partidos.estado, 'cerrado'),
                    between(partidos.fecha, desde, hasta),
                  ),
                ),
            ),
          ),
        ),
      );

    return filas.map((f) => f.id);
  }

  private async recalcularLista(
    equipoIds: readonly string[],
    temporada: number,
    hoy: string,
  ): Promise<{ subidas: number; fallidos: number }> {
    let subidas = 0;
    let fallidos = 0;

    for (const equipoId of equipoIds) {
      try {
        subidas += (await this.recalcularEquipo(equipoId, temporada, hoy)).length;
      } catch (error) {
        fallidos += 1;
        this.logger.error(
          `No se pudieron calcular los niveles del equipo ${equipoId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return { subidas, fallidos };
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
    const { filas, yaCalculado, ganado } = await this.calcularEquipo(equipoId, temporada, hoy);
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
              soloPersonal: i + 1 > f.calculo.avanceRanking.nivel,
            })),
          ),
        )
        .onConflictDoNothing()
        .returning({ jugadorId: insigniasNiveles.jugadorId, nivel: insigniasNiveles.nivel });

      // Si un nivel guardado antes solo por retos de posición (Plus) ahora se alcanza
      // también sin ellos, se marca como válido para ranking (`soloPersonal = false`).
      for (const f of conCalculo) {
        if (f.calculo.avanceRanking.nivel > 0) {
          await tx
            .update(insigniasNiveles)
            .set({ soloPersonal: false })
            .where(
              and(
                eq(insigniasNiveles.jugadorId, f.jugadorId),
                eq(insigniasNiveles.temporada, temporada),
                lte(insigniasNiveles.nivel, f.calculo.avanceRanking.nivel),
                eq(insigniasNiveles.soloPersonal, true),
              ),
            );
        }
      }

      // Las insignias de partido y asistencia (incluida `racha_10`) siguen a los datos,
      // pero las insignias de racha deportiva del catálogo (`metrica = 'dias_racha'`) se preservan.
      const clavesRachaCatalogo = await tx
        .select({ clave: insigniasCatalogo.clave })
        .from(insigniasCatalogo)
        .where(eq(insigniasCatalogo.metrica, 'dias_racha'));
      const protegidas = clavesRachaCatalogo.map((c) => c.clave);

      for (const f of conCalculo) {
        const vigentes = [...new Set([...f.calculo.logros.map((l) => l.logro), ...protegidas])];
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

      // Lo que trae de otro equipo se guarda acá, pero no es una subida.
      const subieron = new Set(
        nuevos.filter((n) => n.nivel > (ganado.get(n.jugadorId) ?? 1)).map((n) => n.jugadorId),
      );

      return conCalculo
        .filter((f) => subieron.has(f.jugadorId))
        .map((f) => ({
          jugadorId: f.jugadorId,
          nombre: f.nombre,
          nivel: f.calculo.avance.nivel,
        }));
    });
  }

  /**
   * `calcularEquipo` para mostrar: varias familias que abren la lista a la vez
   * comparten el mismo cálculo. Lo que guarda siempre calcula de nuevo.
   */
  private leerEquipo(equipoId: string, temporada: number, hoy: string): Promise<EquipoCalculado> {
    const clave = `${equipoId}:${temporada}:${hoy}`;
    const enCurso = this.leyendo.get(clave);
    if (enCurso) return enCurso;

    const lectura = this.calcularEquipo(equipoId, temporada, hoy).finally(() =>
      this.leyendo.delete(clave),
    );
    this.leyendo.set(clave, lectura);

    return lectura;
  }

  /** Todo el equipo, del nivel más alto al más bajo; al final, quien aún no empieza. */
  private async calcularEquipo(
    equipoId: string,
    temporada: number,
    hoy: string,
  ): Promise<EquipoCalculado> {
    const [config, calcular] = await Promise.all([
      this.academiaDe(equipoId).then((academiaId) => this.configuracion(academiaId)),
      this.prepararEquipo(equipoId, temporada, hoy),
    ]);

    return calcular(config);
  }

  /** Lee el equipo una sola vez y devuelve cómo calcularlo con una configuración. */
  private async prepararEquipo(
    equipoId: string,
    temporada: number,
    hoy: string,
  ): Promise<CalcularCon> {
    const fin = `${temporada}-12-31`;
    const [todos, asistencia, diasSemana, programados, deTorneo, guardados, traidos] =
      await Promise.all([
        this.ambitos.datosDe(equipoId, temporada, { tipo: 'temporada' }),
        this.entrenamientosSvc.asistenciaPorFecha(equipoId, temporada, hoy),
        this.entrenamientosSvc.reglas(equipoId).then((reglas) => reglas.map((r) => r.dia)),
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
        this.nivelesGuardados(equipoId, temporada),
        this.partidosTraidosDe(equipoId),
      ]);
    // Los que anotaron las familias antes de llegar se ven, pero no dan puntos ni ranking.
    const datos: DatosAmbito = {
      ...todos,
      partidos: todos.partidos.filter((p) => !traidos.has(p.id)),
      porPartido: todos.porPartido.filter((p) => !traidos.has(p.partidoId)),
    };

    const ganado = new Map(guardados.map((g) => [g.jugadorId, g.nivel ?? 1]));
    const ganadoRanking = new Map(
      guardados
        .filter((g): g is typeof g & { nivelRanking: number } => g.nivelRanking !== null)
        .map((g) => [g.jugadorId, g.nivelRanking]),
    );
    const [copas, registrados] = await Promise.all([
      this.copasGanadas(equipoId, temporada),
      this.partidosDeLaFamilia(equipoId, temporada),
    ]);
    const activos = datos.plantilla.filter((j) => j.activo);
    const personaDe = await this.personasDe(activos.map((j) => j.id));
    const personaIds = [...new Set([...personaDe.values()])];
    const bonosRetos = await this.retosPorPersona(personaIds, temporada);
    const jugadosPor = partidosPorJugador(datos, deTorneo);
    const duracion = new Map(datos.porPartido.map((p) => [p.partidoId, p.minutoFinal]));
    const cerrados = datos.partidos.map((p) => ({
      fecha: p.fecha,
      minutos: Math.min(duracion.get(p.id) ?? 0, minutosReglamentarios(p)),
    }));

    const fechasEntrenamiento = asistencia.map((a) => a.fecha);
    const porJugar = partidosQueFaltan({
      hoy,
      fin,
      diasSemana,
      fechasEntrenamiento,
      fechasPartido: cerrados.map((p) => p.fecha),
      programados: programados.length,
    });
    // A un equipo que solo juega no se le suponen entrenamientos.
    const faltantes =
      porJugar === null
        ? entrenamientosQueFaltan({ hoy, fin, diasSemana, fechasHechas: fechasEntrenamiento })
        : [];
    // Un equipo que carga sin reloj nunca suma minutos: tampoco se le exigen.
    const usaReloj =
      cerrados.length === 0 || cerrados.filter((p) => p.minutos > 0).length * 2 >= cerrados.length;
    const ultimo = [...datos.partidos].sort((a, b) => a.fecha.localeCompare(b.fecha)).at(-1);
    const minutosFuturos = [
      ...programados.map((p) => p.tiempos * p.minutos),
      ...Array<number>(porJugar ?? 0).fill(ultimo ? minutosReglamentarios(ultimo) : 0),
    ].map((minutos) => (usaReloj ? minutos : 0));

    const calcularFila = (
      jugador: (typeof activos)[number],
      config: ConfiguracionInsignias,
    ): FilaCalculada => {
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
      const bonoReto = base.personaId ? bonosRetos.get(base.personaId) : undefined;
      const puntos = calcularPuntos(
        suyos,
        jugados,
        mesEnCurso,
        config.puntos,
        bonoReto?.total ?? 0,
      );
      const puntosParaRanking = calcularPuntos(
        suyos,
        jugados,
        mesEnCurso,
        config.puntos,
        bonoReto?.ranking ?? 0,
      );
      const posibles = puntosPosibles(
        [...suyos.map((e) => e.fecha), ...faltantes],
        [...cerrados.filter((p) => p.fecha >= primera).map((p) => p.minutos), ...minutosFuturos],
        config.puntos,
      );
      const torneosJugados = new Set(
        jugados.flatMap((p) => deTorneo.get(p.partidoId)?.categoriaId ?? []),
      );

      const suyosDeLaFamilia = registrados.get(jugador.id) ?? [];

      return {
        ...base,
        calculo: {
          puntos,
          avance: calcularNivel(puntos.total, posibles, config.umbrales, ganado.get(jugador.id)),
          puntosRanking: puntosParaRanking.total,
          avanceRanking: calcularNivel(
            puntosParaRanking.total,
            posibles,
            config.umbrales,
            ganadoRanking.get(jugador.id),
          ),
          logros: calcularLogros({
            entrenamientos: suyos,
            partidos: jugados,
            mesEnCurso,
            campeonEl:
              copas
                .filter((c) => torneosJugados.has(c.categoriaId))
                .map((c) => c.fecha)
                .sort()[0] ?? null,
            registrados: suyosDeLaFamilia,
          }),
          partidosFamilia: suyosDeLaFamilia.length,
        },
      };
    };

    return (config) => ({
      filas: activos.map((jugador) => calcularFila(jugador, config)).sort(compararFilas),
      yaCalculado: guardados.some((g) => g.propio),
      ganado,
    });
  }

  /**
   * Puntos de retos cumplidos en la temporada, separados en total (nivel personal)
   * y ranking (solo reto de la semana, nunca retos de posición de Plus).
   */
  private async retosPorPersona(
    personaIds: readonly string[],
    temporada: number,
  ): Promise<Map<string, { total: number; ranking: number }>> {
    if (personaIds.length === 0) return new Map();
    const desde = `${temporada}-01-01`;
    const hasta = `${temporada}-12-31`;
    const filas = await this.db.db
      .select({
        personaId: retosCumplidos.personaId,
        total: sql<number>`coalesce(sum(${retosCumplidos.puntosGanados}), 0)::int`,
        ranking: sql<number>`coalesce(sum(case when ${retosCumplidos.cuentaEnRanking} then ${retosCumplidos.puntosGanados} else 0 end), 0)::int`,
      })
      .from(retosCumplidos)
      .where(
        and(
          inArray(retosCumplidos.personaId, [...personaIds]),
          between(retosCumplidos.fecha, desde, hasta),
        ),
      )
      .groupBy(retosCumplidos.personaId);

    return new Map(filas.map((f) => [f.personaId, { total: f.total, ranking: f.ranking }]));
  }

  /**
   * El nivel más alto que cada jugador del equipo ya ganó en la temporada.
   * Cuenta también el de sus fichas inactivas (cambió de equipo o se unieron
   * dos fichas suyas): nadie baja por eso.
   */
  private nivelesGuardados(equipoId: string, temporada: number) {
    const ficha = alias(jugadores, 'ficha');

    return this.db.db
      .select({
        jugadorId: jugadores.id,
        nivel: max(insigniasNiveles.nivel),
        nivelRanking: sql<
          number | null
        >`max(${insigniasNiveles.nivel}) filter (where not ${insigniasNiveles.soloPersonal})`,
        propio: sql<boolean>`bool_or(${ficha.id} = ${jugadores.id})`,
      })
      .from(jugadores)
      .innerJoin(
        ficha,
        or(
          eq(ficha.id, jugadores.id),
          and(eq(ficha.personaId, jugadores.personaId), eq(ficha.activo, false)),
        ),
      )
      .innerJoin(insigniasNiveles, eq(insigniasNiveles.jugadorId, ficha.id))
      .where(and(eq(jugadores.equipoId, equipoId), eq(insigniasNiveles.temporada, temporada)))
      .groupBy(jugadores.id);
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

  private async partidosTraidosDe(equipoId: string): Promise<Set<string>> {
    const filas = await this.db.db
      .select({ id: partidosTraidos.partidoId })
      .from(partidosTraidos)
      .innerJoin(partidos, eq(partidos.id, partidosTraidos.partidoId))
      .where(eq(partidos.equipoId, equipoId));

    return new Set(filas.map((f) => f.id));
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

  /**
   * Los partidos cerrados que registró algún acudiente del niño, de los que el
   * entrenador le encargó. Dos acudientes en el mismo partido cuentan uno, y
   * quitarlo después no borra lo que ya ayudó. Vale aunque otra persona hubiera
   * anotado lo mismo.
   */
  private async partidosDeLaFamilia(equipoId: string, temporada: number) {
    const filas = await this.db.db.execute<{
      jugador_id: string;
      partido_id: string;
      fecha: string;
    }>(sql`
      select distinct j.id as jugador_id, p.id as partido_id, p.fecha::text as fecha
      from partido_colaboradores c
      join partidos p on p.equipo_id = c.equipo_id and p.estado = 'cerrado'
        and (p.id = c.partido_id or c.partido_id is null)
        and p.fecha between ${`${temporada}-01-01`}::date and ${`${temporada}-12-31`}::date
      join eventos e on e.partido_id = p.id and e.reportado_por = c.usuario_id
        and (e.eliminado_en is null or exists (select 1 from eventos_repetidos r
          where r.evento_id = e.id and r.estado <> 'distinto'))
        and e.creado_en >= c.creado_en
        and (c.retirado_en is null or e.creado_en <= c.retirado_en)
      join jugadores j on j.equipo_id = c.equipo_id
        and ${esAcudiente(sql`c.usuario_id`, sql`j.persona_id`)}
      where c.equipo_id = ${equipoId}
        and (c.partido_id is not null or c.temporada = ${temporada})
      order by fecha, partido_id`);
    const porJugador = new Map<string, { partidoId: string; fecha: string }[]>();
    for (const f of filas) {
      const suyos = porJugador.get(f.jugador_id) ?? [];
      suyos.push({ partidoId: f.partido_id, fecha: f.fecha });
      porJugador.set(f.jugador_id, suyos);
    }

    return porJugador;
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

/** Valida lo que llega y lo pone sobre lo que ya tiene la academia. */
function aplicarCambios(
  actual: ConfiguracionInsignias,
  entrada: CambiosInsignias,
): ConfiguracionInsignias {
  const umbrales = entrada.umbrales ?? actual.umbrales;

  if (!umbralesValidos(umbrales)) {
    throw new BadRequestException('Cada nivel debe pedir más que el anterior, entre 1 y 100 %');
  }

  const puntos = valoresSchema.safeParse(entrada.puntos ?? actual.puntos);

  if (!puntos.success) {
    throw new BadRequestException(
      `Cada valor va de 0 a 100 y el tope de las acciones de 0 a ${TOPE_MAXIMO} %. ` +
        'Entrenar o jugar un partido tiene que dar puntos',
    );
  }

  return {
    rankingActivo: entrada.rankingActivo ?? actual.rankingActivo,
    umbrales,
    puntos: puntos.data,
  };
}

/** "Subieron de nivel: Tomás Herrera (Leyenda), Sara Ruiz (Crack)". */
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
    b.calculo.avanceRanking.nivel - a.calculo.avanceRanking.nivel ||
    b.calculo.avanceRanking.avance - a.calculo.avanceRanking.avance ||
    b.calculo.puntosRanking - a.calculo.puntosRanking ||
    a.nombre.localeCompare(b.nombre, 'es')
  );
}

/** Tope de minutos que cuentan: un reloj olvidado corriendo no regala puntos. */
function minutosReglamentarios(partido: Partido): number {
  return partido.cantidadTiempos * partido.minutosPorTiempo;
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
      const minutos = Math.min(
        rendimiento.minutos.get(nota.jugadorId) ?? 0,
        minutosReglamentarios(partido),
      );
      // Con reloj, 0 minutos y ninguna jugada es un suplente que no entró,
      // aunque lo hayan amonestado en el banco.
      if (rendimiento.minutoFinal > 0 && minutos === 0 && !tuvoJugadas(nota)) continue;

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
        salidasCentro: nota.salidasCentro,
        recuperaciones: nota.recuperaciones,
        rechazos: nota.rechazos,
        bloqueos: nota.bloqueos,
        regates: nota.regates,
        pases: nota.pases,
        tirosAlArco: nota.tirosAlArco,
        amarillas: nota.amarillas,
        rojas: nota.rojas,
        vallaInvicta:
          rendimiento.golesRecibidos.get(nota.jugadorId) === 0 &&
          (rendimiento.minutos.get(nota.jugadorId) ?? 0) >=
            rendimiento.minutoFinal * RATIO_MINIMO_VALLA_INVICTA,
        figura: nota.jugadorId === figura,
        deTorneo: partido.competenciaId !== null || deTorneo.has(partido.id),
      });
      porJugador.set(nota.jugadorId, lista);
    }
  }

  return porJugador;
}
