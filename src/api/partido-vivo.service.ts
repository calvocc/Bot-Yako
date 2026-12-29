import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { type Competencia, CompetenciasService } from '../competencias/competencias.service';
import { limpiarNombre } from '../core/limpiar-nombre';
import { DbService, type EjecutorDb } from '../db/db.service';
import { equipos, eventos, jugadores, partidos } from '../db/schema';
import { EquiposService } from '../equipos/equipos.service';
import { ColaEventosEnVivoService } from '../eventos/cola-eventos-vivo.service';
import { type EquipoOrigen, EVENTOS, type TipoEvento } from '../eventos/evento.tipos';
import {
  type EventoCargado,
  type EventoRepetido,
  EventosService,
} from '../eventos/eventos.service';
import { confirmadoTras, ladoQueSuma } from '../eventos/repetidos';
import { iniciales, nombreCortoEnEquipo } from '../insignias/nombres';
import { type Jugador, JugadoresService } from '../jugadores/jugadores.service';
import { AlineacionService } from '../partidos/alineacion.service';
import { CachePartidoVivoService } from '../partidos/cache-partido-vivo.service';
import {
  type Candidato,
  ColaboradoresService,
  type PartidoPorRegistrar,
  temporadaDe,
} from '../partidos/colaboradores.service';
import { hoyLocal, parsearFechaHablada } from '../partidos/fechas';
import type { Partido } from '../partidos/partido.mapper';
import { PartidosService } from '../partidos/partidos.service';
import { competenciaParecida, palabrasDe, RegistroInterprete } from '../partidos/pedido-partido';
import { seOlvidoTerminar, TiemposService } from '../partidos/tiempos.service';
import { PrivacidadService } from '../privacidad/privacidad.service';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { AccesoService } from './acceso.service';
import { AvisosStaffService } from './avisos-staff.service';
import { AvisosService } from './avisos.service';
import type { SesionActiva } from './sesiones.service';
import {
  type PasoVivo,
  type ResultadoPaso,
  SincronizarVivoService,
} from './sincronizar-vivo.service';

/** Lo más atrás que se acepta un evento guardado sin señal. */
const MAX_ATRASO_MS = 30 * 60_000;
const GOLES_SIN_AUTOR: readonly TipoEvento[] = ['gol', 'gol_penal', 'gol_tiro_libre', 'autogol'];

export interface JugadorVivo {
  id: string;
  nombre: string;
  dorsal: number | null;
  enCancha: boolean;
  /** Fue titular o entró: en «después del partido», los que jugaron. */
  jugo: boolean;
}

type JugadorDeEvento = Pick<JugadorVivo, 'id' | 'nombre' | 'dorsal'>;

export interface EventoVivo {
  id: string;
  tipo: TipoEvento;
  equipoOrigen: EquipoOrigen;
  jugador: JugadorDeEvento | null;
  jugadorEntra: JugadorDeEvento | null;
  tiempo: number | null;
  minuto: number | null;
  registro: { nombre: string; soyYo: boolean };
  creadoEn: string;
}

export interface EstadoPartidoPanel {
  id: string;
  equipoId: string;
  equipoNombre: string;
  rival: string;
  fecha: string;
  competencia: string | null;
  formato: { tiempos: number; minutos: number };
  modo: 'en_vivo' | 'post_partido' | null;
  estado: 'pendiente' | 'en_progreso' | 'cerrado';
  tiempo: { actual: number; estado: 'no_iniciado' | 'en_curso' | 'finalizado' };
  tiempos: { numero: number; iniciadoEn: string; finalizadoEn: string | null }[];
  /** La hora del servidor: el reloj del celular puede estar corrido. */
  ahora: string;
  marcador: { propio: number; rival: number };
  jugadores: JugadorVivo[];
  eventos: EventoVivo[];
  registraron: { nombre: string; soyYo: boolean; eventos: number }[];
  cierre: { nombre: string; soyYo: boolean; en: string } | null;
  puede: { reabrir: boolean; escoger: boolean };
  /** Goles que pudieron ser el mismo. No cuentan hasta que alguien responda. */
  dudas: DudaVivo[];
  /** Lo que anotaron dos personas y contó una sola vez. */
  unidos: UnidoVivo[];
}

export interface DudaVivo {
  /** El que falta por contar: con este se responde. */
  id: string;
  evento: EventoVivo;
  otro: EventoVivo;
  siFueElMismo: { propio: number; rival: number };
  siFueronDos: { propio: number; rival: number };
}

export interface UnidoVivo {
  id: string;
  /** El que contó. */
  evento: EventoVivo;
  /** El otro, que no cuenta. */
  repetido: EventoVivo;
  /** Un cambio no: alguien entraría dos veces. */
  separable: boolean;
}

export interface NuevoEventoVivo {
  id: string;
  tipo: TipoEvento;
  equipoOrigen: EquipoOrigen;
  jugadorId?: string | null;
  jugadorEntraId?: string | null;
  /** Hace cuánto se tocó el botón, si el celular estaba sin señal. */
  haceSegundos?: number;
  forzar?: boolean;
}

export type ResultadoEventoVivo =
  | { resultado: 'registrado'; estado: EstadoPartidoPanel }
  | { resultado: 'posible_duplicado'; reciente: EventoVivo; estado: EstadoPartidoPanel };

interface Registrador {
  partido: Partido;
  academiaId: string;
}

/**
 * El partido en vivo desde el panel, igual para el entrenador y para el
 * acudiente que escogió. Las reglas son las del bot (sus mismos servicios):
 * aquí va quién entra y qué ve. Los dos pueden registrar a la vez.
 */
@Injectable()
export class PartidoVivoService {
  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoService,
    private readonly colaboradores: ColaboradoresService,
    private readonly partidos: PartidosService,
    private readonly tiempos: TiemposService,
    private readonly alineacion: AlineacionService,
    private readonly eventos: EventosService,
    private readonly cola: ColaEventosEnVivoService,
    private readonly cache: CachePartidoVivoService,
    private readonly competencias: CompetenciasService,
    private readonly equipos: EquiposService,
    private readonly jugadores: JugadoresService,
    private readonly interprete: RegistroInterprete,
    private readonly autorizaciones: AutorizacionesService,
    private readonly avisos: AvisosService,
    private readonly avisosStaff: AvisosStaffService,
    private readonly privacidad: PrivacidadService,
    private readonly sincronizador: SincronizarVivoService,
  ) {}

  // --- Quién entra ------------------------------------------------------

  /**
   * Se pregunta en cada petición: al que quitaron, o cuyo hijo salió del
   * equipo, deja de entrar en el siguiente toque.
   */
  private async exigirRegistrador(
    sesion: SesionActiva,
    partidoId: string,
    escritura = false,
    /** La hora de lo que se va a guardar: puede ser de hace rato. */
    en: Date = new Date(),
  ): Promise<Registrador> {
    let partido = await this.partidos.obtener(partidoId);
    if (!partido) throw new NotFoundException('Partido no encontrado');
    const suyo = await this.registradorDe(sesion, partido, escritura);
    if (escritura && seOlvidoTerminar(partido, en)) {
      await this.tiempos.terminarOlvidado(partidoId, en);
      partido = (await this.partidos.obtener(partidoId)) ?? partido;
    }

    return { ...suyo, partido };
  }

  private async registradorDe(
    sesion: SesionActiva,
    partido: Partido,
    escritura: boolean,
  ): Promise<Registrador> {
    if (sesion.cara === 'academia') {
      const { academiaId } = await this.acceso.exigirEquipoSesion(
        sesion,
        partido.equipoId,
        'editor',
        { escritura },
      );

      return { partido, academiaId };
    }

    const [suyo, [equipo]] = await Promise.all([
      this.colaboradores.puedeRegistrar(sesion.usuarioId, partido),
      this.db.db
        .select({ academiaId: equipos.academiaId })
        .from(equipos)
        .where(eq(equipos.id, partido.equipoId)),
    ]);
    if (sesion.cara !== 'familia' || !suyo) throw new NotFoundException('Partido no encontrado');
    if (escritura) {
      await this.acceso.validarEscrituraAcademia(equipo.academiaId, 'equipo', partido.equipoId);
    }

    return { partido, academiaId: equipo.academiaId };
  }

  private async exigirAbierto(sesion: SesionActiva, partidoId: string): Promise<Registrador> {
    // Lo que el bot ya aceptó y sigue guardando va primero.
    await this.cola.drenar(partidoId);
    const suyo = await this.exigirRegistrador(sesion, partidoId, true);
    if (suyo.partido.estado === 'cerrado') throw yaCerrado();

    return suyo;
  }

  private entrenador(
    sesion: SesionActiva,
    equipoId: string,
    escritura = false,
  ): Promise<{ academiaId: string }> {
    return this.acceso.exigirEquipoSesion(sesion, equipoId, 'editor', { escritura });
  }

  // --- Crear ------------------------------------------------------------

  async paraCrear(sesion: SesionActiva, equipoId: string) {
    const { academiaId } = await this.entrenador(sesion, equipoId);
    const [equipo, competencias] = await Promise.all([
      this.equipos.obtener(equipoId),
      this.competencias.deLaAcademia(academiaId),
    ]);
    if (!equipo) throw new NotFoundException('Equipo no encontrado');

    return {
      equipo: { id: equipo.id, nombre: equipo.nombre },
      formato: { tiempos: equipo.cantidadTiemposDefault, minutos: equipo.minutosPorTiempoDefault },
      competencias: competencias.map(({ id, nombre }) => ({ id, nombre })),
      conFrase: this.interprete.disponible,
    };
  }

  /** «El sábado contra Halcones, 2 tiempos de 25»: llena el formulario, no guarda nada. */
  async leerFrase(sesion: SesionActiva, equipoId: string, texto: string) {
    const { academiaId } = await this.entrenador(sesion, equipoId, true);
    const leido = await this.interprete.interpretar({
      equipoId,
      usuarioId: sesion.usuarioId,
      texto,
    });
    if (leido.tipo === 'cuota') {
      throw new ConflictException('Ya se usaron las consultas a la IA de hoy. Llena los datos.');
    }
    if (leido.tipo === 'error') {
      throw new ServiceUnavailableException('No pude leer la frase. Llena los datos.');
    }

    const { rival, fecha, yaSeJugo, competencia, tiempos, minutos } = leido.partido;
    const parecida = competencia
      ? competenciaParecida(await this.competencias.deLaAcademia(academiaId), competencia)
      : null;
    const amistoso = !parecida && palabrasDe(competencia ?? '').join(' ') === 'amistoso';

    return {
      rival: rival ?? null,
      fecha: fecha ? parsearFechaHablada(fecha, hoyLocal(), yaSeJugo) : null,
      competenciaId: parecida?.id ?? null,
      competencia: parecida?.nombre ?? (amistoso ? null : (competencia ?? null)),
      tiempos: tiempos ?? null,
      minutos: minutos ?? null,
    };
  }

  async crear(
    sesion: SesionActiva,
    equipoId: string,
    datos: {
      rival: string;
      fecha: string;
      competenciaId?: string | null;
      competenciaNueva?: string | null;
      tiempos: number;
      minutos: number;
    },
  ): Promise<{ id: string }> {
    const { academiaId } = await this.entrenador(sesion, equipoId, true);
    const rival = limpiarNombre(datos.rival);
    if (!rival) throw new BadRequestException('Escribe contra quién juegan');
    const competencia = await this.competenciaDe(sesion, academiaId, datos);
    const { id } = await this.partidos.crear({
      equipoId,
      rival,
      fecha: datos.fecha,
      competenciaId: competencia?.id ?? null,
      formato: { cantidadTiempos: datos.tiempos, minutosPorTiempo: datos.minutos },
      creadoPor: sesion.usuarioId,
    });

    return { id };
  }

  private async competenciaDe(
    sesion: SesionActiva,
    academiaId: string,
    datos: { competenciaId?: string | null; competenciaNueva?: string | null },
  ): Promise<Pick<Competencia, 'id'> | null> {
    if (datos.competenciaId) {
      const suya = (await this.competencias.deLaAcademia(academiaId)).find(
        (c) => c.id === datos.competenciaId,
      );
      if (!suya) throw new BadRequestException('Esa competencia no es de tu academia');

      return suya;
    }
    const nueva = limpiarNombre(datos.competenciaNueva ?? '');

    return nueva ? this.competencias.obtenerOCrear(academiaId, nueva, sesion.usuarioId) : null;
  }

  // --- Quién registra ---------------------------------------------------

  async quienRegistra(sesion: SesionActiva, equipoId: string, partidoId: string | null) {
    const { academiaId } = await this.entrenador(sesion, equipoId);
    const partido = partidoId ? await this.partidoDe(equipoId, partidoId) : null;
    const temporada = temporadaDe(partido?.fecha ?? hoyLocal());
    const [candidatos, escogidos, accesos] = await Promise.all([
      this.colaboradores.candidatos(equipoId),
      this.colaboradores.deEquipo(equipoId, temporada, partidoId),
      this.acceso.academiasDe(sesion.usuarioId),
    ]);
    const veCelular = accesos.some(
      (a) => a.academiaId === academiaId && a.permisos.includes('ninos_ver'),
    );

    return {
      temporada,
      escogidos: escogidos.map((c) => ({
        id: c.id,
        usuarioId: c.usuarioId,
        nombre: c.nombre,
        alcance: c.partidoId ? ('partido' as const) : ('temporada' as const),
        noPuede: c.noPuedeEn !== null,
      })),
      candidatos: candidatos.map((c: Candidato) => ({
        ...c,
        celular: veCelular ? c.celular : null,
      })),
    };
  }

  async escoger(
    sesion: SesionActiva,
    equipoId: string,
    {
      usuarioId,
      partidoId,
      todaLaTemporada = false,
    }: { usuarioId: string; partidoId?: string | null; todaLaTemporada?: boolean },
  ): Promise<void> {
    await this.entrenador(sesion, equipoId, true);
    const desde = partidoId ? await this.partidoDe(equipoId, partidoId) : null;
    if (desde?.estado === 'cerrado') throw yaCerrado();
    const partido = todaLaTemporada ? null : desde;
    // Quien ya lo puede registrar por la temporada no necesita otra fila ni otro aviso.
    if (partido && (await this.colaboradores.puedeRegistrar(usuarioId, partido))) return;
    const avisado = await this.db.db.transaction(async (tx) => {
      const escogido = await this.colaboradores.escoger(
        {
          equipoId,
          usuarioId,
          partido,
          temporada: temporadaDe(desde?.fecha ?? hoyLocal()),
          escogidoPor: sesion.usuarioId,
        },
        tx,
      );
      if (!escogido) {
        throw new BadRequestException('Solo puedes escoger acudientes del equipo que usan Yako');
      }
      if (!escogido.nuevo || usuarioId === sesion.usuarioId) return false;
      await this.avisos.apuntarEscogido(tx, {
        usuarioId,
        equipoId,
        partidoId: partido?.id ?? null,
      });

      return true;
    });
    if (avisado) this.avisos.enviarYa();
  }

  async quitar(sesion: SesionActiva, equipoId: string, colaboradorId: string): Promise<void> {
    await this.entrenador(sesion, equipoId, true);
    if (!(await this.colaboradores.quitar(equipoId, colaboradorId))) {
      throw new NotFoundException('Esa persona ya no está en la lista');
    }
  }

  private async partidoDe(equipoId: string, partidoId: string): Promise<Partido> {
    const partido = await this.partidos.obtener(partidoId);
    if (partido?.equipoId !== equipoId) throw new NotFoundException('Partido no encontrado');

    return partido;
  }

  // --- El acudiente -----------------------------------------------------

  async porRegistrar(usuarioId: string): Promise<{
    partidos: PartidoPorRegistrar[];
    temporadas: { equipoId: string; equipoNombre: string }[];
  }> {
    const [partidos, temporadas] = await Promise.all([
      this.colaboradores.porRegistrar(usuarioId),
      this.colaboradores.temporadasDe(usuarioId),
    ]);

    return { partidos, temporadas };
  }

  async noPuedoPartido(sesion: SesionActiva, partidoId: string): Promise<void> {
    const partido = await this.partidos.obtener(partidoId);
    if (!partido || !(await this.colaboradores.fueEscogido(sesion.usuarioId, partido))) {
      throw new NotFoundException('Partido no encontrado');
    }
    if (await this.colaboradores.noPuedePartido(sesion.usuarioId, partido)) {
      await this.contarleAlEntrenador(partido.equipoId);
    }
  }

  async noPuedoTemporada(sesion: SesionActiva, equipoId: string): Promise<void> {
    if (await this.colaboradores.noPuedeTemporada(sesion.usuarioId, equipoId)) {
      await this.contarleAlEntrenador(equipoId);
    }
  }

  private async contarleAlEntrenador(equipoId: string): Promise<void> {
    const equipo = await this.equipos.obtener(equipoId);
    if (equipo) await this.avisosStaff.alHaberNovedad({ academiaId: equipo.academiaId });
  }

  // --- El partido -------------------------------------------------------

  async estado(sesion: SesionActiva, partidoId: string): Promise<EstadoPartidoPanel> {
    return this.vista(sesion, await this.exigirRegistrador(sesion, partidoId));
  }

  async guardarTitulares(
    sesion: SesionActiva,
    partidoId: string,
    jugadorIds: readonly string[],
  ): Promise<EstadoPartidoPanel> {
    const { partido } = await this.exigirAbierto(sesion, partidoId);
    await this.exigirDelEquipo(partido.equipoId, jugadorIds);
    const como = await this.alineacion.guardarTitularesAntesDeEmpezar(partidoId, sesion.usuarioId, [
      ...new Set(jugadorIds),
    ]);
    if (como === 'partido_cerrado') throw yaCerrado();
    if (como === 'ya_empezo') {
      throw new ConflictException('El partido ya empezó. Usa «Cambio» para mover jugadores.');
    }

    return this.estado(sesion, partidoId);
  }

  async iniciar(sesion: SesionActiva, partidoId: string): Promise<EstadoPartidoPanel> {
    const { partido } = await this.exigirAbierto(sesion, partidoId);
    await this.exigirQueSeaElDia(partido);
    const { tipo } = await this.tiempos.iniciarEnVivo(partidoId, sesion.usuarioId);
    if (tipo === 'cerrado') throw yaCerrado();
    if (tipo === 'sin_titulares') throw new ConflictException('Primero escoge los titulares');

    return this.estado(sesion, partidoId);
  }

  /** Sin reloj, cuando ya se jugó. */
  async registrarDespues(sesion: SesionActiva, partidoId: string): Promise<EstadoPartidoPanel> {
    const { partido } = await this.exigirAbierto(sesion, partidoId);
    await this.exigirQueSeaElDia(partido);
    if (partido.modoCarga !== 'post_partido') {
      const { tipo } = await this.tiempos.iniciarPostPartido(partidoId, sesion.usuarioId);
      if (tipo === 'cerrado') throw yaCerrado();
    }

    return this.estado(sesion, partidoId);
  }

  /** Dos personas pueden tocarlo a la vez: el segundo toque no salta otro tiempo. */
  async empezarTiempo(
    sesion: SesionActiva,
    partidoId: string,
    numero: number,
  ): Promise<EstadoPartidoPanel> {
    const { partido } = await this.exigirAbierto(sesion, partidoId);
    this.exigirEnVivo(partido);
    if (partido.tiempoEstado === 'finalizado' && partido.tiempoActual === numero - 1) {
      const { tipo } = await this.tiempos.asegurarTiempoEnCurso(partidoId, sesion.usuarioId);
      if (tipo === 'cerrado') throw yaCerrado();
      if (tipo === 'sin_tiempos') throw new ConflictException('Ya se jugaron todos los tiempos');
    }

    return this.estado(sesion, partidoId);
  }

  async terminarTiempo(
    sesion: SesionActiva,
    partidoId: string,
    numero: number,
  ): Promise<EstadoPartidoPanel> {
    const { partido } = await this.exigirAbierto(sesion, partidoId);
    this.exigirEnVivo(partido);
    if (partido.tiempoEstado === 'en_curso' && partido.tiempoActual === numero) {
      const { tipo } = await this.tiempos.finalizarTiempo(partidoId, sesion.usuarioId);
      if (tipo === 'cerrado') throw yaCerrado();
    }

    return this.estado(sesion, partidoId);
  }

  async ajustarParticipantes(
    sesion: SesionActiva,
    partidoId: string,
    cambios: { agregar: readonly string[]; quitar: readonly string[] },
  ): Promise<EstadoPartidoPanel> {
    const { partido } = await this.exigirAbierto(sesion, partidoId);
    if (!partido.modoCarga) throw new ConflictException('El partido no ha empezado');
    await this.exigirDelEquipo(partido.equipoId, cambios.agregar);
    const como = await this.alineacion.ajustarParticipantes(partidoId, sesion.usuarioId, {
      agregar: [...new Set(cambios.agregar)],
      quitar: cambios.quitar,
    });
    if (como === 'partido_cerrado') throw yaCerrado();
    await this.cache.invalidarPartido(partidoId);

    return this.estado(sesion, partidoId);
  }

  // --- Eventos ----------------------------------------------------------

  /**
   * El `id` lo pone el celular: si reenvía uno que ya había llegado, responde
   * que quedó y no lo repite, aunque después lo borraran o cerraran el partido.
   */
  async registrarEvento(
    sesion: SesionActiva,
    partidoId: string,
    dato: NuevoEventoVivo,
    ahora: Date = new Date(),
  ): Promise<ResultadoEventoVivo> {
    await this.cola.drenar(partidoId);
    const suyo = await this.exigirRegistrador(sesion, partidoId, true);
    const { partido } = suyo;
    const [previo] = await this.db.db
      .select({ partidoId: eventos.partidoId })
      .from(eventos)
      .where(eq(eventos.id, dato.id));
    if (previo) {
      if (previo.partidoId !== partidoId) throw new ConflictException('Ese evento ya existe');
      // La primera vez pudo guardarse y caerse antes de avisarle al bot.
      await this.cache.invalidarPartido(partidoId);

      return { resultado: 'registrado', estado: await this.vista(sesion, suyo) };
    }
    if (partido.estado === 'cerrado') throw yaCerrado();
    if (!partido.modoCarga) throw new ConflictException('El partido no ha empezado');
    const enVivo = partido.modoCarga === 'en_vivo';
    const quienes = await this.jugadoresDelEvento(partido, dato, enVivo);

    const ocurridoEn = enVivo ? await this.momento(partidoId, dato.haceSegundos, ahora) : undefined;

    const resultado = await this.eventos.registrar({
      id: dato.id,
      partidoId,
      tipo: dato.tipo,
      equipoOrigen: dato.equipoOrigen,
      ...quienes,
      reportadoPor: sesion.usuarioId,
      forzar: dato.forzar,
      origen: partido.modoCarga,
      ocurridoEn,
      compararConOtros: true,
      revisar: async (tx, bloqueado) => {
        const { jugadorId, jugadorEntraId } = quienes;
        if (!jugadorId) return;
        if (!ocurridoEn) {
          // Sin reloj, quien anotó jugó aunque no lo hayan marcado.
          await this.alineacion.agregarSiHaceFalta(partidoId, jugadorId, sesion.usuarioId, tx);
        } else if (jugadorEntraId) {
          const enCancha = await this.alineacion.enCanchaDe(partidoId, tx);
          if (enCancha.size > 0 && (!enCancha.has(jugadorId) || enCancha.has(jugadorEntraId))) {
            throw new ConflictException(
              'Ese cambio ya no se puede: revisa quién está en la cancha',
            );
          }
        } else await this.exigirQueJugara(bloqueado, jugadorId, ocurridoEn, tx);
      },
    });
    if (resultado.tipo === 'no_existe') throw new NotFoundException('Partido no encontrado');
    if (resultado.tipo === 'partido_cerrado') throw yaCerrado();
    const repetido = resultado.tipo === 'posible_duplicado' && resultado.reciente.id !== dato.id;
    if (!repetido) {
      if (resultado.tipo === 'registrado' && enVivo) {
        this.cola.anotarReciente(partidoId, resultado.evento);
      }
      await this.cache.invalidarPartido(partidoId);
    }
    const estado = await this.estado(sesion, partidoId);
    if (!repetido) return { resultado: 'registrado', estado };

    return {
      resultado: 'posible_duplicado',
      reciente: await this.eventoVisible(sesion, suyo, resultado.reciente),
      estado,
    };
  }

  /**
   * Lo que se guardó en el celular sin señal, en orden y con hace cuánto se tocó.
   * También es como llega todo lo que se registra en vivo.
   */
  async sincronizar(
    sesion: SesionActiva,
    partidoId: string,
    pasos: readonly PasoVivo[],
    ahora: Date = new Date(),
  ): Promise<{ resultados: ResultadoPaso[]; estado: EstadoPartidoPanel }> {
    await this.cola.drenar(partidoId);
    const primero = new Date(ahora.getTime() - (pasos[0]?.haceMs ?? 0));
    const { partido } = await this.exigirRegistrador(sesion, partidoId, true, primero);
    const resultados = await this.sincronizador.aplicar(
      partidoId,
      sesion.usuarioId,
      pasos,
      {
        delEquipo: async (ids) => {
          const suyos = new Set((await this.jugadores.listar(partido.equipoId)).map((j) => j.id));

          return ids.filter((id) => suyos.has(id));
        },
        exigirQueSeaElDia: (p) => this.exigirQueSeaElDia(p),
        jugadores: (p, evento, enVivo) => this.jugadoresDelEvento(p, evento, enVivo),
      },
      ahora,
    );
    await this.cache.invalidarPartido(partidoId);

    return { resultados, estado: await this.estado(sesion, partidoId) };
  }

  /** «¿Fue el mismo gol?», y separar lo que Yako unió. También con el partido cerrado. */
  async decidirRepetido(
    sesion: SesionActiva,
    partidoId: string,
    eventoId: string,
    esElMismo: boolean,
  ): Promise<EstadoPartidoPanel> {
    await this.cola.drenar(partidoId);
    await this.exigirRegistrador(sesion, partidoId, true);
    const { cambioCerrado } = await this.eventos.decidirRepetido(
      partidoId,
      eventoId,
      sesion.usuarioId,
      esElMismo,
      sesion.cara === 'familia',
    );
    if (cambioCerrado) await this.partidos.recontarCerrado(partidoId);
    this.cola.limpiarRecientesDePartido(partidoId);
    await this.cache.invalidarPartido(partidoId);

    return this.estado(sesion, partidoId);
  }

  /** Cuándo pasó: ni antes del pitazo inicial ni hace más de media hora. */
  private async momento(partidoId: string, haceSegundos = 0, ahora: Date): Promise<Date> {
    const [primero] = await this.tiempos.tiemposDe(partidoId);
    const hace = Math.min(haceSegundos * 1000, MAX_ATRASO_MS);

    return new Date(Math.max(ahora.getTime() - hace, primero?.iniciadoEn.getTime() ?? 0));
  }

  private async jugadoresDelEvento(
    partido: Partido,
    { tipo, equipoOrigen, jugadorId, jugadorEntraId }: NuevoEventoVivo,
    enVivo: boolean,
  ): Promise<{ jugadorId: string | null; jugadorEntraId: string | null }> {
    if (equipoOrigen === 'rival') {
      if (!EVENTOS.find((e) => e.tipo === tipo)?.admiteRival) {
        throw new BadRequestException('Del rival solo se anotan los goles');
      }

      return { jugadorId: null, jugadorEntraId: null };
    }
    if (!jugadorId) {
      if (!GOLES_SIN_AUTOR.includes(tipo)) throw new BadRequestException('Escoge el jugador');

      return { jugadorId: null, jugadorEntraId: null };
    }
    if (tipo !== 'cambio') {
      await this.exigirDelEquipo(partido.equipoId, [jugadorId]);

      return { jugadorId, jugadorEntraId: null };
    }
    if (!enVivo) throw new BadRequestException('Los cambios solo se anotan en vivo');
    if (!jugadorEntraId || jugadorEntraId === jugadorId) {
      throw new BadRequestException('Escoge quién sale y quién entra');
    }
    await this.exigirDelEquipo(partido.equipoId, [jugadorId, jugadorEntraId]);

    return { jugadorId, jugadorEntraId };
  }

  /**
   * Como en el bot: quien está en la banca no puede anotar, o los minutos jugados
   * dejan de ser ciertos. Con el tiempo detenido se completa lo que faltó, así que
   * basta con que haya jugado.
   */
  private async exigirQueJugara(
    { id, tiempoEstado }: Partido,
    jugadorId: string,
    momento: Date,
    tx: EjecutorDb,
  ): Promise<void> {
    if (await this.alineacion.estabaEnCancha(id, jugadorId, momento, tx)) return;
    if (tiempoEstado !== 'en_curso') {
      if ((await this.alineacion.participantesDe(id, tx)).includes(jugadorId)) return;
      throw new ConflictException('Ese jugador no jugó este partido');
    }
    throw new ConflictException('Ese jugador está en la banca. Anota primero el cambio.');
  }

  async borrarEvento(
    sesion: SesionActiva,
    partidoId: string,
    eventoId: string,
  ): Promise<EstadoPartidoPanel> {
    const { partido } = await this.exigirAbierto(sesion, partidoId);
    const { tipo } = await this.eventos.borrar(
      partidoId,
      eventoId,
      sesion.usuarioId,
      async (tx, { jugadorId }) => {
        if (partido.modoCarga === 'post_partido' && jugadorId) {
          await this.alineacion.quitarSiSobra(partidoId, jugadorId, tx);
        }
      },
    );
    if (tipo === 'partido_cerrado') throw yaCerrado();
    this.cola.limpiarRecientesDePartido(partidoId);
    if (partido.modoCarga === 'post_partido') await this.cache.invalidarPartido(partidoId);

    return this.estado(sesion, partidoId);
  }

  async cambiarJugador(
    sesion: SesionActiva,
    partidoId: string,
    eventoId: string,
    jugadorId: string,
  ): Promise<EstadoPartidoPanel> {
    const { partido } = await this.exigirAbierto(sesion, partidoId);
    await this.exigirDelEquipo(partido.equipoId, [jugadorId]);
    const { tipo } = await this.eventos.reasignarJugador(
      partidoId,
      eventoId,
      jugadorId,
      async (tx, antes, bloqueado) => {
        if (partido.modoCarga === 'en_vivo') {
          await this.exigirQueJugara(bloqueado, jugadorId, antes.creadoEn, tx);
          return;
        }
        await this.alineacion.agregarSiHaceFalta(
          partidoId,
          jugadorId,
          sesion.usuarioId,
          tx,
          eventoId,
        );
        if (antes.jugadorId && antes.jugadorId !== jugadorId) {
          await this.alineacion.quitarSiSobra(partidoId, antes.jugadorId, tx);
        }
      },
    );
    if (tipo === 'partido_cerrado') throw yaCerrado();
    if (tipo !== 'reasignado') throw new NotFoundException('Ese evento ya no está');
    this.cola.limpiarRecientesDePartido(partidoId);
    if (partido.modoCarga === 'post_partido') await this.cache.invalidarPartido(partidoId);

    return this.estado(sesion, partidoId);
  }

  // --- Cerrar y reabrir -------------------------------------------------

  /** Si otra persona lo cerró antes, manda lo que quedó: no lo cierra dos veces. */
  async cerrar(
    sesion: SesionActiva,
    partidoId: string,
    datos: { propio: number; rival: number; vistoPropio?: number; vistoRival?: number },
  ): Promise<EstadoPartidoPanel> {
    const { vistoPropio, vistoRival, ...marcador } = datos;
    await this.cola.drenar(partidoId);
    const { partido } = await this.exigirRegistrador(sesion, partidoId, true);
    if (partido.estado !== 'cerrado') {
      if (!partido.modoCarga) throw new ConflictException('El partido no ha empezado');
      await this.partidos.cerrar(partidoId, sesion.usuarioId, (hoy) => {
        // Otra persona anotó un gol mientras lo revisaba: que lo vea antes de cerrar.
        if (
          (vistoPropio ?? hoy.marcadorPropio) !== hoy.marcadorPropio ||
          (vistoRival ?? hoy.marcadorRival) !== hoy.marcadorRival
        ) {
          throw new ConflictException('El marcador acaba de cambiar. Míralo otra vez y cierra.');
        }

        return marcador;
      });
    }

    return this.estado(sesion, partidoId);
  }

  /** El que cerró un acudiente lo reabre el entrenador; los demás, solo el director. */
  async reabrir(sesion: SesionActiva, partidoId: string): Promise<EstadoPartidoPanel> {
    const suyo = await this.exigirRegistrador(sesion, partidoId, true);
    if (suyo.partido.estado === 'cerrado') {
      if (!(await this.puedeReabrir(sesion, suyo))) {
        throw new ForbiddenException('Este partido lo reabre el director');
      }
      await this.partidos.reabrir(partidoId);
      this.cola.limpiarRecientesDePartido(partidoId);
    }

    return this.estado(sesion, partidoId);
  }

  private async puedeReabrir(
    sesion: SesionActiva,
    { partido, academiaId }: Registrador,
  ): Promise<boolean> {
    if (sesion.cara !== 'academia' || partido.estado !== 'cerrado') return false;
    if (
      partido.cerradoPor &&
      partido.cerradoPor !== sesion.usuarioId &&
      (await this.colaboradores.fueEscogido(partido.cerradoPor, partido)) &&
      !(await this.llevaElEquipo(partido.cerradoPor, academiaId, partido.equipoId))
    ) {
      return true;
    }

    return this.acceso.exigirEquipoSesion(sesion, partido.equipoId, 'admin').then(
      () => true,
      () => false,
    );
  }

  /** Un director o un entrenador también puede ser acudiente: lo que cierra vale como suyo. */
  private async llevaElEquipo(
    usuarioId: string,
    academiaId: string,
    equipoId: string,
  ): Promise<boolean> {
    const accesos = await this.acceso.academiasDe(usuarioId);

    return accesos.some(
      (a) =>
        a.academiaId === academiaId &&
        a.permisos.includes('equipos_editar') &&
        (a.todosLosEquipos || a.equipoIds.includes(equipoId)),
    );
  }

  // --- Reglas y vista ---------------------------------------------------

  private exigirEnVivo(partido: Partido): void {
    if (partido.modoCarga !== 'en_vivo') throw new ConflictException('El partido no está en vivo');
  }

  /** Los de campeonato se abren el día que tocan, como en el bot. */
  private async exigirQueSeaElDia({ id, fecha }: Partido): Promise<void> {
    if (fecha <= hoyLocal()) return;
    const [fila] = await this.db.db
      .select({ torneo: partidos.torneoPartidoId })
      .from(partidos)
      .where(eq(partidos.id, id));
    if (fila?.torneo) throw new ConflictException('Este partido se puede registrar ese día');
  }

  private async exigirDelEquipo(equipoId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const suyos = new Set((await this.jugadores.listar(equipoId)).map((j) => j.id));
    if (ids.some((id) => !suyos.has(id))) {
      throw new BadRequestException('Ese jugador no está en el equipo');
    }
  }

  private async vista(
    sesion: SesionActiva,
    { partido, academiaId }: Registrador,
  ): Promise<EstadoPartidoPanel> {
    const [
      equipo,
      plantilla,
      enCancha,
      participantes,
      tiempos,
      cargados,
      cerro,
      reabre,
      repetidos,
    ] = await Promise.all([
      this.equipos.obtener(partido.equipoId),
      this.jugadores.listar(partido.equipoId),
      this.alineacion.enCanchaDe(partido.id),
      this.alineacion.participantesDe(partido.id),
      this.tiempos.tiemposDe(partido.id),
      this.eventos.delPartido(partido.id),
      this.partidos.nombreDe(partido.cerradoPor),
      this.puedeReabrir(sesion, { partido, academiaId }),
      this.eventos.repetidosDe(partido.id),
    ]);
    const nombrar = await this.nombresPara(sesion, academiaId, partido.equipoId, plantilla, [
      ...cargados,
      ...repetidos.map((r) => r.evento),
    ]);
    const jugaron = new Set(participantes);
    const vistos = cargados.map((e) => eventoVivo(e, sesion.usuarioId, nombrar));
    const registraron = new Map<string, EstadoPartidoPanel['registraron'][number]>();
    // Quien anotó lo mismo que otra persona también ayudó.
    const sinContar = repetidos.filter((r) => r.estado !== 'distinto').map((r) => r.evento);
    for (const e of [...cargados, ...sinContar]) {
      const suyo = registraron.get(e.reportadoPor) ?? {
        nombre: e.reportanteNombre ?? 'Alguien',
        soyYo: e.reportadoPor === sesion.usuarioId,
        eventos: 0,
      };
      registraron.set(e.reportadoPor, { ...suyo, eventos: suyo.eventos + 1 });
    }

    return {
      id: partido.id,
      equipoId: partido.equipoId,
      equipoNombre: equipo?.nombre ?? '',
      rival: partido.rival,
      fecha: partido.fecha,
      competencia: partido.competenciaNombre,
      formato: { tiempos: partido.cantidadTiempos, minutos: partido.minutosPorTiempo },
      modo: partido.modoCarga,
      estado: partido.estado,
      tiempo: { actual: partido.tiempoActual, estado: partido.tiempoEstado },
      tiempos: tiempos.map((t) => ({
        numero: t.numero,
        iniciadoEn: t.iniciadoEn.toISOString(),
        finalizadoEn: t.finalizadoEn?.toISOString() ?? null,
      })),
      ahora: new Date().toISOString(),
      marcador: {
        propio: partido.marcadorPropioConfirmado ?? partido.marcadorPropio,
        rival: partido.marcadorRivalConfirmado ?? partido.marcadorRival,
      },
      jugadores: plantilla.map((j) => ({
        id: j.id,
        nombre: nombrar(j.id, j.nombre),
        dorsal: j.dorsal,
        enCancha: enCancha.has(j.id),
        jugo: jugaron.has(j.id),
      })),
      eventos: vistos,
      registraron: [...registraron.values()].sort((a, b) => b.eventos - a.eventos),
      cierre: partido.cerradoEn
        ? {
            nombre: cerro ?? 'Alguien',
            soyYo: partido.cerradoPor === sesion.usuarioId,
            en: partido.cerradoEn.toISOString(),
          }
        : null,
      puede: { reabrir: reabre, escoger: sesion.cara === 'academia' },
      ...this.repetidosVisibles(partido, vistos, repetidos, (e) =>
        eventoVivo(e, sesion.usuarioId, nombrar),
      ),
    };
  }

  private repetidosVisibles(
    partido: Partido,
    vistos: readonly EventoVivo[],
    repetidos: readonly EventoRepetido[],
    ver: (e: EventoCargado) => EventoVivo,
  ): Pick<EstadoPartidoPanel, 'dudas' | 'unidos'> {
    const porId = new Map(vistos.map((e) => [e.id, e]));
    const goles = { propio: partido.marcadorPropio, rival: partido.marcadorRival };
    const hoy = {
      propio: partido.marcadorPropioConfirmado ?? goles.propio,
      rival: partido.marcadorRivalConfirmado ?? goles.rival,
    };
    const dudas: DudaVivo[] = [];
    const unidos: UnidoVivo[] = [];
    for (const { estado, repetidoDe, evento } of repetidos) {
      const otro = porId.get(repetidoDe);
      // Si borraron el que contaba, ya no hay nada que separar.
      if (!otro) continue;
      if (estado === 'unido') {
        const separable = evento.tipo !== 'cambio';
        unidos.push({ id: evento.id, evento: otro, repetido: ver(evento), separable });
      }
      const lado = ladoQueSuma(evento.tipo, evento.equipoOrigen);
      if (estado !== 'duda' || !lado) continue;
      dudas.push({
        id: evento.id,
        evento: ver(evento),
        otro,
        siFueElMismo: hoy,
        siFueronDos: confirmadoTras(hoy, goles, { ...goles, [lado]: goles[lado] + 1 }),
      });
    }

    return { dudas, unidos };
  }

  private async eventoVisible(
    sesion: SesionActiva,
    { partido, academiaId }: Registrador,
    evento: EventoCargado,
  ): Promise<EventoVivo> {
    const plantilla = await this.jugadores.listar(partido.equipoId);

    return eventoVivo(
      evento,
      sesion.usuarioId,
      await this.nombresPara(sesion, academiaId, partido.equipoId, plantilla, [evento]),
    );
  }

  /**
   * El personal ve los nombres de siempre. El acudiente que registra también,
   * desde que la academia acepta los términos donde confirma que tiene la
   * autorización de los jugadores. Antes de eso ve «Tomás H.» si esa familia dejó
   * mostrar el nombre en el equipo, y si no, «T. H.». El de su hijo siempre.
   */
  private async nombresPara(
    sesion: SesionActiva,
    academiaId: string,
    equipoId: string,
    plantilla: readonly Jugador[],
    cargados: readonly EventoCargado[],
  ): Promise<(jugadorId: string, nombre: string) => string> {
    if (sesion.cara === 'academia' || (await this.privacidad.aceptoTerminos(academiaId))) {
      return (_, nombre) => nombre;
    }
    const personas = new Map(plantilla.map((j) => [j.id, j.personaId ?? null]));
    const faltan = cargados
      .flatMap((e) => [e.jugadorId, e.jugadorEntraId])
      .some((id) => id !== null && !personas.has(id));
    // Alguien que ya salió del equipo y tiene eventos de este partido.
    if (faltan) {
      const todos = await this.db.db
        .select({ id: jugadores.id, personaId: jugadores.personaId })
        .from(jugadores)
        .where(eq(jugadores.equipoId, equipoId));
      for (const j of todos) personas.set(j.id, j.personaId);
    }
    const ids = [...personas.values()].filter((id) => id !== null);
    const [autorizadas, hijos] = await Promise.all([
      this.autorizaciones.personasAutorizadas(academiaId, ids, 'nombre_en_equipo'),
      this.colaboradores.hijosDe(sesion.usuarioId, ids),
    ]);

    return (jugadorId, nombre) => {
      const persona = personas.get(jugadorId);

      return persona && (autorizadas.has(persona) || hijos.has(persona))
        ? nombreCortoEnEquipo(nombre)
        : iniciales(nombre);
    };
  }
}

const yaCerrado = () => new ConflictException('El partido ya se cerró');

function eventoVivo(
  e: EventoCargado,
  usuarioId: string,
  nombrar: (jugadorId: string, nombre: string) => string,
): EventoVivo {
  const jugador = (
    id: string | null,
    nombre: string | null,
    dorsal: number | null,
  ): JugadorDeEvento | null => (id ? { id, nombre: nombrar(id, nombre ?? ''), dorsal } : null);

  return {
    id: e.id,
    tipo: e.tipo,
    equipoOrigen: e.equipoOrigen,
    jugador: jugador(e.jugadorId, e.jugadorNombre, e.jugadorDorsal),
    jugadorEntra: jugador(e.jugadorEntraId, e.jugadorEntraNombre, e.jugadorEntraDorsal),
    tiempo: e.tiempo,
    minuto: e.minutoCalculado,
    registro: { nombre: e.reportanteNombre ?? 'Alguien', soyYo: e.reportadoPor === usuarioId },
    creadoEn: e.creadoEn.toISOString(),
  };
}
