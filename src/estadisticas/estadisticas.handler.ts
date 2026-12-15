import { Injectable } from '@nestjs/common';
import type { RespuestaBot } from '../channels/channel.types';
import { botonComando, respuestaSinEquipos } from '../conversacion/comandos';
import {
  CLAVE_EQUIPO_ID,
  CLAVE_EQUIPO_NOMBRE,
} from '../conversacion/pasos-comunes/selector-equipo';
import type { DelegarAFlujo } from '../conversacion/router.service';
import type { EquipoDelUsuario } from '../identidad/membresias.service';
import { MembresiasService } from '../identidad/membresias.service';
import { JugadoresService } from '../jugadores/jugadores.service';
import { AlineacionService } from '../partidos/alineacion.service';
import { PartidosService } from '../partidos/partidos.service';
import { TiemposService } from '../partidos/tiempos.service';
import { PdfService } from '../pdf/pdf.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/estadisticas';
import {
  EstadisticasService,
  temporadaActual,
  type EstadisticaJugador,
} from './estadisticas.service';
import type { CifraPdf, DocumentoPdf } from '../pdf/documento';
import { AmbitoService, torneosDeJugador, type TorneoJugador } from './ambito';
import { documentoFicha, documentoFichas, type CamposFichaPdf } from './pdf';
import { FLUJO_STATS, PASOS_STATS } from './stats.flujo';

/**
 * Selección interna que viaja en el argumento de los botones `cmd:stats:...`
 * de mensajes ya enviados (ver `botonComando` en `conversacion/comandos`):
 * `equipo:<equipoId>` abre el menú de `/stats` en ese equipo, y
 * `jugador:<jugadorId>` muestra la ficha de temporada (lo usa todavía
 * "◀ Ficha" de `📅 Partidos`). Llevan prefijo para no confundirlas con un
 * nombre escrito a mano —un nombre nunca empieza así—.
 */
const PREFIJO_EQUIPO = 'equipo:';
const PREFIJO_JUGADOR = 'jugador:';

/**
 * `/stats` (RF-6). Cualquier rol puede usarlo —Viewer incluido (RF-6.3)—.
 * Sin nombre abre el centro de estadísticas (`StatsFlujo`); con un nombre,
 * `/stats <nombre>` busca directo esa ficha en cada equipo del usuario.
 * `/tabla` ya no existe como opción aparte: lo que mostraba está en el
 * flujo ("🏷️ Equipo" y "👥 Jugadores"), y el comando, si alguien lo
 * escribe o toca un botón viejo, abre el mismo flujo.
 */
@Injectable()
export class EstadisticasHandler {
  constructor(
    private readonly membresias: MembresiasService,
    private readonly jugadores: JugadoresService,
    private readonly estadisticas: EstadisticasService,
    private readonly partidos: PartidosService,
    private readonly tiempos: TiemposService,
    private readonly alineacion: AlineacionService,
    private readonly pdf: PdfService,
    private readonly ambitos: AmbitoService,
  ) {}

  async stats(
    argumento: string | undefined,
    usuarioId?: string,
  ): Promise<RespuestaBot | DelegarAFlujo> {
    if (!usuarioId) return { texto: textosComunes.primeroUsaStart() };

    const equipos = await this.membresias.equiposDe(usuarioId);

    if (equipos.length === 0) return respuestaSinEquipos();

    const nombre = argumento?.trim();

    if (!nombre) return { tipo: 'delegar', flujoId: FLUJO_STATS };

    if (nombre.startsWith(PREFIJO_EQUIPO)) {
      const equipo = equipos.find((e) => e.equipoId === nombre.slice(PREFIJO_EQUIPO.length));

      // Un equipo que ya no es suyo cae al selector normal del flujo.
      return equipo
        ? {
            tipo: 'delegar',
            flujoId: FLUJO_STATS,
            pasoInicial: PASOS_STATS.menu,
            datos: {
              [CLAVE_EQUIPO_ID]: equipo.equipoId,
              [CLAVE_EQUIPO_NOMBRE]: equipo.equipoNombre,
            },
          }
        : { tipo: 'delegar', flujoId: FLUJO_STATS };
    }

    if (nombre.startsWith(PREFIJO_JUGADOR)) {
      return this.mostrarJugador(equipos, nombre.slice(PREFIJO_JUGADOR.length));
    }

    return this.buscarJugador(equipos, nombre);
  }

  /** La ficha de temporada de un jugador de los equipos del usuario: "◀ Ficha" de `📅 Partidos`. */
  async ficha(jugadorId: string, usuarioId?: string): Promise<RespuestaBot> {
    if (!usuarioId) return { texto: textosComunes.primeroUsaStart() };

    const equipos = await this.membresias.equiposDe(usuarioId);

    if (equipos.length === 0) return respuestaSinEquipos();

    return this.mostrarJugador(equipos, jugadorId);
  }

  /** `/tabla`, ya sin opción propia: abre `/stats`. */
  tabla(): DelegarAFlujo {
    return { tipo: 'delegar', flujoId: FLUJO_STATS };
  }

  /** `/stats <nombre>`: búsqueda directa de estadísticas, sin cambios de comportamiento. */
  private async buscarJugador(equipos: EquipoDelUsuario[], nombre: string): Promise<RespuestaBot> {
    // Las consultas de cada equipo son independientes entre sí: en paralelo
    // en vez de una por una, sin cambiar el orden de los bloques resultantes
    // (`Promise.all` conserva el orden de `equipos`).
    const porEquipo = await Promise.all(
      equipos.map(async (equipo) => ({
        equipo,
        stats: await this.estadisticas.deJugador(equipo.equipoId, nombre),
        plantilla: await this.jugadores.listar(equipo.equipoId, true),
      })),
    );

    const bloques: string[] = [];
    const fichas: DocumentoPdf[] = [];
    const encontrados: { stat: EstadisticaJugador; esArquero: boolean }[] = [];

    for (const { equipo, stats, plantilla } of porEquipo) {
      for (const stat of stats) {
        const esArquero = plantilla.find((j) => j.id === stat.jugadorId)?.posicion === 'arquero';
        const minutos = await this.minutosDeTemporada(
          equipo.equipoId,
          stat.jugadorId,
          stat.temporada,
        );

        bloques.push(this.lineaJugador(equipo.equipoNombre, stat, { ...minutos, esArquero }));
        fichas.push(
          fichaPdf(equipo.equipoNombre, stat, {
            ...minutos,
            ...(await this.temporadaDe(equipo.equipoId, stat.jugadorId, stat.temporada)),
            esArquero,
          }),
        );
        encontrados.push({ stat, esArquero });
      }
    }

    if (bloques.length === 0) {
      return {
        texto: textosComunes.noEncontre(`a nadie llamado "${nombre}" con estadísticas cargadas`),
      };
    }

    for (const total of this.totalesPorPersona(encontrados)) {
      bloques.push(total.texto);
      fichas.push(total.documento);
    }

    return this.pdf.conBoton({ texto: bloques.join('\n\n') }, documentoFichas(fichas));
  }

  /**
   * Un bloque "Total" por cada persona que apareció con ficha en ≥2 de los
   * equipos del usuario (mismo `personaId`, ver Frente A). Suma solo sobre
   * filas ya traídas con los permisos del propio usuario —nunca con una
   * consulta aparte por persona— para no poder terminar mostrando datos de
   * un equipo al que no tiene acceso, aunque comparta persona con uno de los
   * suyos.
   */
  private totalesPorPersona(
    encontrados: { stat: EstadisticaJugador; esArquero: boolean }[],
  ): { texto: string; documento: DocumentoPdf }[] {
    const porPersona = new Map<string, { stat: EstadisticaJugador; esArquero: boolean }[]>();

    for (const encontrado of encontrados) {
      if (!encontrado.stat.personaId) continue;
      const grupo = porPersona.get(encontrado.stat.personaId) ?? [];
      grupo.push(encontrado);
      porPersona.set(encontrado.stat.personaId, grupo);
    }

    const bloques: { texto: string; documento: DocumentoPdf }[] = [];
    const suma = (
      grupo: { stat: EstadisticaJugador; esArquero: boolean }[],
      campo: (s: EstadisticaJugador) => number,
    ): number => grupo.reduce((acc, e) => acc + campo(e.stat), 0);

    for (const grupo of porPersona.values()) {
      if (grupo.length < 2) continue;

      const campos: CamposFichaPdf = {
        goles: suma(grupo, (s) => s.goles),
        asistencias: suma(grupo, (s) => s.asistencias),
        tirosAlArco: suma(grupo, (s) => s.tirosAlArco),
        tirosAfuera: suma(grupo, (s) => s.tirosAfuera),
        regates: suma(grupo, (s) => s.regates),
        faltasRecibidas: suma(grupo, (s) => s.faltasRecibidas),
        pases: suma(grupo, (s) => s.pases),
        recuperaciones: suma(grupo, (s) => s.recuperaciones),
        rechazos: suma(grupo, (s) => s.rechazos),
        bloqueos: suma(grupo, (s) => s.bloqueos),
        salidasCentro: suma(grupo, (s) => s.salidasCentro),
        atajadas: suma(grupo, (s) => s.atajadas),
        penalesAtajados: suma(grupo, (s) => s.penalesAtajados),
        amarillas: suma(grupo, (s) => s.amarillas),
        rojas: suma(grupo, (s) => s.rojas),
        autogoles: suma(grupo, (s) => s.autogoles),
        faltasCometidas: suma(grupo, (s) => s.faltasCometidas),
        esArquero: grupo.some((e) => e.esArquero),
      };
      const { nombre, temporada } = grupo[0].stat;
      const partidosJugados = suma(grupo, (s) => s.partidosJugados);

      bloques.push({
        texto: textos.totalPersona({
          nombre,
          temporada,
          equipos: grupo.length,
          partidosJugados,
          ...campos,
        }),
        documento: documentoFicha({
          equipoNombre: `Total en ${grupo.length} equipos`,
          ambito: `Temporada ${temporada}`,
          nombre,
          dorsal: null,
          campos,
          cifras: [{ valor: String(partidosJugados), rotulo: 'Partidos' }],
        }),
      });
    }

    return bloques;
  }

  /**
   * Minutos del jugador en la temporada, sumando partido por partido solo
   * donde corrió un reloj (`datosDeParticipacion` devuelve vacío sin
   * `minutoFinal` o sin titulares, como un post partido). Se acota a los
   * últimos 60 cerrados: una temporada real no los supera y cada partido
   * cuesta dos consultas chicas.
   */
  private async minutosDeTemporada(
    equipoId: string,
    jugadorId: string,
    temporada: number,
  ): Promise<{ minutos: number; partidosConReloj: number }> {
    const cerrados = await this.partidos.cerradosDe(equipoId, 60);
    const deLaTemporada = cerrados.filter((p) => p.fecha.startsWith(String(temporada)));

    const porPartido = await Promise.all(
      deLaTemporada.map(async (partido) => {
        const contexto = await this.tiempos.contextoDeCarga(partido);
        const { minutos } = await this.alineacion.datosDeParticipacion(
          partido.id,
          contexto.minuto.minuto,
        );

        return minutos.size > 0 ? (minutos.get(jugadorId) ?? 0) : null;
      }),
    );

    const conocidos = porPartido.filter((m): m is number => m !== null);

    return {
      minutos: conocidos.reduce((acc, m) => acc + m, 0),
      partidosConReloj: conocidos.length,
    };
  }

  /**
   * Estadísticas de la ficha elegida con un botón. La ficha se busca solo en
   * los equipos del usuario —un `jugador:<id>` de otro equipo no resuelve— y
   * se muestra solo su bloque, sin el "Total" de `/stats <nombre>`: acá se
   * eligió una ficha puntual, no una persona.
   */
  private async mostrarJugador(
    equipos: EquipoDelUsuario[],
    jugadorId: string,
  ): Promise<RespuestaBot> {
    const porEquipo = await Promise.all(
      equipos.map(async (equipo) => ({
        equipo,
        plantilla: await this.jugadores.listar(equipo.equipoId),
      })),
    );

    for (const { equipo, plantilla } of porEquipo) {
      const jugador = plantilla.find((j) => j.id === jugadorId);

      if (!jugador) continue;

      const stats = await this.estadisticas.deJugador(equipo.equipoId, jugador.nombre);
      const fila = stats.find((s) => s.jugadorId === jugador.id);

      if (!fila) {
        return { texto: textos.sinEstadisticas(jugador.nombre, temporadaActual()) };
      }

      const minutos = await this.minutosDeTemporada(equipo.equipoId, jugador.id, fila.temporada);

      const texto = this.lineaJugador(equipo.equipoNombre, fila, {
        ...minutos,
        esArquero: jugador.posicion === 'arquero',
      });

      return this.pdf.conBoton(
        {
          texto,
          // `cmd:statspartidos:<jugadorId>` (56 bytes, límite 64): el flujo
          // resuelve el equipo escaneando los del usuario.
          botones: [botonComando('statspartidos', '📅 Partidos', jugador.id)],
        },
        fichaPdf(equipo.equipoNombre, fila, {
          ...minutos,
          ...(await this.temporadaDe(equipo.equipoId, jugador.id, fila.temporada)),
          esArquero: jugador.posicion === 'arquero',
        }),
      );
    }

    return { texto: textosComunes.noEncontre('a ese jugador entre tus equipos') };
  }

  /**
   * Para el PDF: cuántos partidos cerró el equipo en la temporada (el "de N"
   * de la ficha) y el desglose del jugador por campeonato, con el mismo
   * cálculo que `/stats` (`AmbitoService`).
   */
  private async temporadaDe(
    equipoId: string,
    jugadorId: string,
    temporada: number,
  ): Promise<{ cerrados: number; torneos: TorneoJugador[] }> {
    const datos = await this.ambitos.datosDe(equipoId, temporada, { tipo: 'temporada' });

    return { cerrados: datos.partidos.length, torneos: torneosDeJugador(datos, jugadorId) };
  }

  private lineaJugador(
    equipoNombre: string,
    stat: EstadisticaJugador,
    extras: { minutos: number; partidosConReloj: number; esArquero: boolean },
  ): string {
    return textos.lineaJugador({
      nombre: stat.nombre,
      dorsal: stat.dorsal,
      equipoNombre,
      temporada: stat.temporada,
      partidosJugados: stat.partidosJugados,
      minutos: extras.minutos,
      partidosConReloj: extras.partidosConReloj,
      goles: stat.goles,
      asistencias: stat.asistencias,
      tirosAlArco: stat.tirosAlArco,
      tirosAfuera: stat.tirosAfuera,
      regates: stat.regates,
      faltasRecibidas: stat.faltasRecibidas,
      pases: stat.pases,
      recuperaciones: stat.recuperaciones,
      rechazos: stat.rechazos,
      bloqueos: stat.bloqueos,
      salidasCentro: stat.salidasCentro,
      atajadas: stat.atajadas,
      penalesAtajados: stat.penalesAtajados,
      amarillas: stat.amarillas,
      rojas: stat.rojas,
      autogoles: stat.autogoles,
      faltasCometidas: stat.faltasCometidas,
      esArquero: extras.esArquero,
    });
  }
}

/** La ficha en PDF de una fila de la vista, con los minutos si hubo reloj. */
function fichaPdf(
  equipoNombre: string,
  stat: EstadisticaJugador,
  extras: {
    minutos: number;
    partidosConReloj: number;
    esArquero: boolean;
    cerrados: number;
    torneos: TorneoJugador[];
  },
): DocumentoPdf {
  const cifras: CifraPdf[] = [
    {
      valor: String(stat.partidosJugados),
      rotulo: 'Partidos',
      // La vista también cuenta partidos todavía abiertos: ahí el total no cuadra.
      detalle: stat.partidosJugados <= extras.cerrados ? `de ${extras.cerrados}` : undefined,
    },
  ];

  if (extras.partidosConReloj > 0)
    cifras.push({ valor: String(extras.minutos), rotulo: 'Minutos' });

  return documentoFicha({
    equipoNombre,
    ambito: `Temporada ${stat.temporada}`,
    nombre: stat.nombre,
    dorsal: stat.dorsal,
    campos: {
      goles: stat.goles,
      asistencias: stat.asistencias,
      tirosAlArco: stat.tirosAlArco,
      tirosAfuera: stat.tirosAfuera,
      regates: stat.regates,
      faltasRecibidas: stat.faltasRecibidas,
      pases: stat.pases,
      recuperaciones: stat.recuperaciones,
      rechazos: stat.rechazos,
      bloqueos: stat.bloqueos,
      salidasCentro: stat.salidasCentro,
      atajadas: stat.atajadas,
      penalesAtajados: stat.penalesAtajados,
      amarillas: stat.amarillas,
      rojas: stat.rojas,
      autogoles: stat.autogoles,
      faltasCometidas: stat.faltasCometidas,
      esArquero: extras.esArquero,
    },
    cifras,
    torneos: extras.torneos,
  });
}
