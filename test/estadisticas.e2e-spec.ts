import type { RespuestaBot } from '../src/channels/channel.types';
import { sql } from 'drizzle-orm';
import { Test, type TestingModule } from '@nestjs/testing';
import { AcademiasService } from '../src/academias/academias.service';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { CompetenciasService } from '../src/competencias/competencias.service';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { EstadisticasModule } from '../src/estadisticas.module';
import { EstadisticasHandler } from '../src/estadisticas/estadisticas.handler';
import { EstadisticasService } from '../src/estadisticas/estadisticas.service';
import { EventosService } from '../src/eventos/eventos.service';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { AlineacionService } from '../src/partidos/alineacion.service';
import { PartidosModule } from '../src/partidos.module';
import { PartidosService } from '../src/partidos/partidos.service';
import { TiemposService } from '../src/partidos/tiempos.service';
import { EntrenamientosService } from '../src/entrenamientos/entrenamientos.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';

/**
 * `/stats` y `/tabla` (RF-6) contra las vistas reales de Postgres
 * (`estadisticas_jugador`, `estadisticas_equipo`): lo que se prueba acá es
 * justamente el SQL, que no se puede fingir en memoria.
 */
const TEMPORADA = new Date().getFullYear();

describe('Estadísticas (e2e)', () => {
  let app: TestingModule;
  let db: DbService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let jugadores: JugadoresService;
  let identidad: IdentidadService;
  let membresias: MembresiasService;
  let partidos: PartidosService;
  let competencias: CompetenciasService;
  let tiempos: TiemposService;
  let eventos: EventosService;
  let estadisticas: EstadisticasService;
  let alineacion: AlineacionService;
  let handler: EstadisticasHandler;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;

  let siguiente = 1;
  const nuevoCanalId = () => String(960000 + siguiente++);

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        PartidosModule,
        EstadisticasModule,
      ],
      providers: [ChannelRegistry, ProcesadorMensajes],
    }).compile();

    await app.init();

    adaptador = new FakeChannelAdapter('telegram');
    app.get(ChannelRegistry).registrar(adaptador);
    procesador = app.get(ProcesadorMensajes);

    db = app.get(DbService);
    academias = app.get(AcademiasService);
    equipos = app.get(EquiposService);
    jugadores = app.get(JugadoresService);
    identidad = app.get(IdentidadService);
    membresias = app.get(MembresiasService);
    partidos = app.get(PartidosService);
    competencias = app.get(CompetenciasService);
    tiempos = app.get(TiemposService);
    eventos = app.get(EventosService);
    estadisticas = app.get(EstadisticasService);
    alineacion = app.get(AlineacionService);
    handler = app.get(EstadisticasHandler);
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from academias where nombre like 'STATS %'`);
    await app.close();
  });

  beforeEach(() => adaptador.limpiar());

  const usuario = async (): Promise<string> => {
    const canalUserId = nuevoCanalId();

    return identidad.resolverUsuario(textoDePrueba('', { canalUserId, chatId: canalUserId }));
  };

  /** Un canal nuevo, listo para mandarle mensajes a `procesador.procesar`. */
  const nuevoCanal = () => {
    const id = nuevoCanalId();

    return { canalUserId: id, chatId: id };
  };

  const escenario = async (nombre: string) => {
    const admin = await usuario();
    const academia = await academias.crear(`STATS ${nombre}`);
    const equipo = await equipos.crear(
      academia.id,
      'Sub-11',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin,
    );

    return { admin, academia, equipo };
  };

  /** Un partido cerrado con `fecha` (para la temporada) y N goles del jugador dado. */
  const partidoConGoles = async (
    equipoId: string,
    admin: string,
    fecha: string,
    jugadorId: string,
    cantidad: number,
    confirmado?: { propio: number; rival: number },
    competenciaId?: string,
  ) => {
    const partido = await partidos.crear({
      equipoId,
      rival: 'Rival',
      fecha,
      competenciaId,
      formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
      creadoPor: admin,
    });

    await tiempos.iniciarEnVivo(partido.id, admin, [jugadorId]);

    for (let i = 0; i < cantidad; i++) {
      // `forzar` salta el chequeo de duplicados (B3): son varios goles
      // legítimos del mismo jugador, no una carga repetida por error.
      await eventos.registrar({
        partidoId: partido.id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId,
        reportadoPor: admin,
        forzar: true,
      });
    }

    const marcador = confirmado ?? { propio: cantidad, rival: 0 };

    await partidos.cerrar(partido.id, admin, marcador);

    return partido;
  };

  describe('EstadisticasService', () => {
    it('solo trae la temporada actual, no partidos de años anteriores', async () => {
      const { equipo, admin } = await escenario('Temporada');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      await partidoConGoles(equipo.id, admin, '2019-03-01', jacob.id, 5);
      await partidoConGoles(equipo.id, admin, '2026-03-01', jacob.id, 2);

      const stats = await estadisticas.deJugador(equipo.id, 'Jacob', 2026);

      expect(stats).toHaveLength(1);
      expect(stats[0]).toMatchObject({ nombre: 'Jacob', temporada: 2026, goles: 2 });
    });

    it('partidosJugados cuenta a quien jugó sin ningún evento propio, no solo a quien anotó', async () => {
      const { equipo, admin } = await escenario('Partidos jugados sin evento');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);
      const andres = await jugadores.crear(equipo.id, 'Andrés', 7);

      const partido = await partidos.crear({
        equipoId: equipo.id,
        rival: 'Rival',
        fecha: '2026-03-01',
        formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
        creadoPor: admin,
      });

      // Los dos titulares, pero Andrés no tiene ningún evento individual.
      await tiempos.iniciarEnVivo(partido.id, admin, [jacob.id, andres.id]);
      await eventos.registrar({
        partidoId: partido.id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: jacob.id,
        reportadoPor: admin,
      });
      await partidos.cerrar(partido.id, admin, { propio: 1, rival: 0 });

      const [statsJacob] = await estadisticas.deJugador(equipo.id, 'Jacob', 2026);
      const [statsAndres] = await estadisticas.deJugador(equipo.id, 'Andrés', 2026);

      expect(statsJacob).toMatchObject({ partidosJugados: 1, goles: 1 });
      // Antes de este cambio, Andrés no aparecía en la vista: sin ningún
      // evento propio, la vieja `partidos_con_evento` no lo contaba y la
      // fila para él ni se generaba.
      expect(statsAndres).toMatchObject({ partidosJugados: 1, goles: 0 });
    });

    it('partidosJugados cuenta a un participante marcado en post partido, sin ningún evento', async () => {
      const { equipo, admin } = await escenario('Partidos jugados post partido');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);
      const andres = await jugadores.crear(equipo.id, 'Andrés', 7);

      const partido = await partidos.crear({
        equipoId: equipo.id,
        rival: 'Rival',
        fecha: '2026-03-08',
        formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
        creadoPor: admin,
      });

      await tiempos.iniciarPostPartido(partido.id, admin);
      // Lo que hace `pasoParticipantesPost` (cargar.flujo.ts) al confirmar:
      // guarda a quiénes jugaron en `partido_titulares`, sin arrancar reloj.
      await alineacion.guardarTitulares(partido.id, admin, [jacob.id, andres.id]);

      await eventos.registrar({
        partidoId: partido.id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: jacob.id,
        reportadoPor: admin,
      });
      await partidos.cerrar(partido.id, admin, { propio: 1, rival: 0 });

      const [statsAndres] = await estadisticas.deJugador(equipo.id, 'Andrés', 2026);

      expect(statsAndres).toMatchObject({ partidosJugados: 1, goles: 0 });
    });

    it('busca por un pedazo del nombre, sin distinguir mayúsculas', async () => {
      const { equipo, admin } = await escenario('Nombre parcial');
      const jacob = await jugadores.crear(equipo.id, 'Jacob Restrepo', 10);

      await partidoConGoles(equipo.id, admin, '2026-04-01', jacob.id, 1);

      const stats = await estadisticas.deJugador(equipo.id, 'jacob', 2026);

      expect(stats).toHaveLength(1);
      expect(stats[0].nombre).toBe('Jacob Restrepo');
    });
  });

  describe('EstadisticasHandler', () => {
    it('/stats sin nombre con un solo equipo va directo al menú', async () => {
      const { equipo } = await escenario('Sin nombre');
      const canal = nuevoCanal();
      const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));

      await membresias.asignarRol(usuarioId, equipo.id, 'viewer');

      await procesador.procesar(textoDePrueba('/stats', canal));

      expect(adaptador.ultimoTexto).toContain('📊 Estadísticas — Sub-11 · Temporada');
      expect(adaptador.ultimosBotones.map((b) => b.id)).toEqual([
        'st:o:equipo',
        'st:o:jugadores',
        'st:o:campeonatos',
        'st:o:jugada',
        'st:o:rivales',
        'st:o:minutos',
        'st:o:entrenamientos',
      ]);
    });

    it('/stats con varios equipos: equipo → jugadores → temporada → ficha', async () => {
      const { equipo, admin, academia } = await escenario('Varios equipos botones');
      await jugadores.crear(equipo.id, 'Jacob', 10);

      const sub13 = await app
        .get(EquiposService)
        .crear(academia.id, 'Sub-13', { cantidadTiempos: 2, minutosPorTiempo: 25 }, admin);
      const jacobSub13 = await jugadores.crear(sub13.id, 'Jacob Restrepo', 9);

      await partidoConGoles(sub13.id, admin, `${TEMPORADA}-09-10`, jacobSub13.id, 2);

      const canal = nuevoCanal();
      const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));

      await membresias.asignarRol(usuarioId, equipo.id, 'viewer');
      await membresias.asignarRol(usuarioId, sub13.id, 'viewer');

      const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, canal));

      await procesador.procesar(textoDePrueba('/stats', canal));
      expect(adaptador.ultimoTexto).toContain('¿De qué equipo quieres ver estadísticas?');

      await tocar(`eq:${sub13.id}`);
      expect(adaptador.ultimoTexto).toContain('📊 Estadísticas — Sub-13');

      await tocar('st:o:jugadores');
      await tocar('st:a:temporada');
      expect(adaptador.ultimoTexto).toContain('📈 Rendimiento — Sub-13 · Temporada');
      expect(adaptador.ultimosBotones.map((b) => b.id)).toEqual([
        `st:j:${jacobSub13.id}`,
        expect.stringMatching(/^cmd:pdf:/),
        'st:menu',
      ]);

      await tocar(`st:j:${jacobSub13.id}`);
      expect(adaptador.ultimoTexto).toContain('📊 Jacob Restrepo #9 — Sub-13 · Temporada');
      expect(adaptador.ultimoTexto).toContain('⚽ 2 goles');

      // "↩️ Menú" vuelve al menú del mismo equipo.
      await tocar('st:menu');
      expect(adaptador.ultimoTexto).toContain('📊 Estadísticas — Sub-13');
    });

    it('/stats sin nombre delega al centro de estadísticas', async () => {
      const { admin } = await escenario('Sin nombre sin plantilla');

      const r = await handler.stats(undefined, admin);

      expect(r).toEqual({ tipo: 'delegar', flujoId: 'stats' });
    });

    it('/stats de alguien sin estadísticas lo dice', async () => {
      const { admin } = await escenario('Sin stats');

      const respuesta = (await handler.stats('Nadie', admin)) as RespuestaBot;

      expect(respuesta.texto).toContain('No encontré a nadie llamado "Nadie"');
    });

    /** `/stats` de un admin del equipo, tocando botones en orden; devuelve el último texto. */
    const recorrer = async (admin: string, botones: string[]): Promise<string> => {
      const canal = nuevoCanal();
      const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));
      const equipoId = (await membresias.equiposDe(admin))[0].equipoId;

      await membresias.asignarRol(usuarioId, equipoId, 'viewer');
      await procesador.procesar(textoDePrueba('/stats', canal));

      for (const id of botones) {
        await procesador.procesar(seleccionDePrueba(id, canal));
      }

      return adaptador.ultimoTexto;
    };

    it('Equipo en la temporada: ficha con resultados, goles y aportes', async () => {
      const { equipo, admin } = await escenario('Equipo temporada');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      await partidoConGoles(equipo.id, admin, `${TEMPORADA}-07-01`, jacob.id, 4);

      const texto = await recorrer(admin, ['st:o:equipo', 'st:a:temporada']);

      expect(texto).toContain(`📋 Sub-11 — Temporada ${TEMPORADA}`);
      expect(texto).toContain('1 partido · 🟢 1 ganado · 🟡 0 empates · 🔴 0 perdidos');
      expect(texto).toContain('4 goles a favor · 0 en contra · 📊 Diferencia: +4');
      expect(texto).toContain('📈 Promedio: 4.0 goles por partido');
      expect(texto).toContain('⚽ 4 goles · 🅰️ 0 asistencias');
      expect(texto).toContain('🟨 0 amarillas · 🟥 0 rojas · 🙃 0 autogoles');
      expect(texto).not.toContain('🧤 PORTERÍA');
    });

    it('Jugadores en la temporada: el rendimiento de todo el plantel', async () => {
      const { equipo, admin } = await escenario('Jugadores temporada');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      await partidoConGoles(equipo.id, admin, `${TEMPORADA}-07-01`, jacob.id, 4);

      const texto = await recorrer(admin, ['st:o:jugadores', 'st:a:temporada']);

      expect(texto).toContain(`📈 Rendimiento — Sub-11 · Temporada ${TEMPORADA}`);
      expect(texto).toContain('🥇 Goleador: #10 Jacob (4 goles)');
      // 4 goles sin posición cargada = 12 puntos: la nota queda en el tope.
      expect(texto).toContain('📈 Mejor promedio: #10 Jacob — 10.0 en 1 partido');
      expect(texto).toContain('🧤 PORTERÍA — 0 goles recibidos');
      expect(texto).toContain('🥇 #10 Jacob · ⭐ 10.0');
    });

    it('📄 PDF manda el archivo y los botones de debajo siguen andando', async () => {
      const { equipo, admin } = await escenario('PDF rendimiento');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      await partidoConGoles(equipo.id, admin, `${TEMPORADA}-07-01`, jacob.id, 2);

      const canal = nuevoCanal();
      const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, canal));

      const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));

      await membresias.asignarRol(usuarioId, equipo.id, 'viewer');
      await procesador.procesar(textoDePrueba('/stats', canal));
      await tocar('st:o:jugadores');
      await tocar('st:a:temporada');

      const pdf = adaptador.ultimosBotones.find((b) => b.texto === '📄 PDF');
      expect(pdf?.id).toMatch(/^cmd:pdf:/);

      await tocar(pdf?.id ?? '');

      const archivo = adaptador.ultimo.respuesta;
      expect(archivo.texto).toBe(`📄 📈 Rendimiento — Sub-11 · Temporada ${TEMPORADA}`);
      expect(archivo.documento?.nombre).toBe(
        `Yako - Rendimiento - Sub-11 - Temporada ${TEMPORADA}.pdf`,
      );
      expect(archivo.documento?.contenido.subarray(0, 4).toString()).toBe('%PDF');
      expect(archivo.botones?.map((b) => b.id)).toEqual([`st:j:${jacob.id}`, 'st:menu']);

      // El flujo sigue vivo: la ficha y "↩️ Menú" responden desde el archivo.
      await tocar(`st:j:${jacob.id}`);
      expect(adaptador.ultimoTexto).toContain(`📊 Jacob #10 — Sub-11 · Temporada ${TEMPORADA}`);

      await tocar('st:menu');
      expect(adaptador.ultimoTexto).toContain('📊 Estadísticas — Sub-11');
    });

    it('Equipo con 2+ campeonatos: un bloque por campeonato, con goleador y MVP propios', async () => {
      const { academia, equipo, admin } = await escenario('Equipo desglose');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);
      const andres = await jugadores.crear(equipo.id, 'Andrés', 7);
      const liga = await competencias.obtenerOCrear(academia.id, 'Liga', admin);

      await partidoConGoles(
        equipo.id,
        admin,
        `${TEMPORADA}-07-01`,
        jacob.id,
        3,
        undefined,
        liga.id,
      );
      await partidoConGoles(equipo.id, admin, `${TEMPORADA}-07-08`, andres.id, 5);

      const texto = await recorrer(admin, ['st:o:equipo', 'st:a:temporada']);

      expect(texto).toContain('🏆 POR CAMPEONATO');
      expect(texto).toContain('🏆 Liga');
      expect(texto).toContain('🥇 Goleador: Jacob (3 goles)');
      // 3 goles (perfil MED: 3×1.4) + valla invicta (0.2) + victoria (0.3) = 4.7 pts.
      expect(texto).toContain('⭐ MVP: Jacob (4.7 pts)');
      expect(texto).toContain('🏆 Sin competencia');
      expect(texto).toContain('🥇 Goleador: Andrés (5 goles)');
      // 5 goles (perfil MED: 5×1.4) + valla invicta (0.2) + victoria (0.3) = 7.5 pts.
      expect(texto).toContain('⭐ MVP: Andrés (7.5 pts)');
    });

    it('Rivales junta al mismo rival escrito distinto y abre sus partidos', async () => {
      const { equipo, admin } = await escenario('Rivales');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      for (const [fecha, rival, goles] of [
        [`${TEMPORADA}-05-01`, 'Tigres', 2],
        [`${TEMPORADA}-05-08`, 'tigres ', 1],
        [`${TEMPORADA}-05-15`, 'Leones', 3],
      ] as const) {
        const partido = await partidoConGoles(equipo.id, admin, fecha, jacob.id, goles);

        await db.db.execute(sql`update partidos set rival = ${rival} where id = ${partido.id}`);
      }

      const lista = await recorrer(admin, ['st:o:rivales', 'st:a:temporada']);

      expect(lista).toContain(`🆚 Rivales — Sub-11 · Temporada ${TEMPORADA}`);
      // El nombre que se muestra es el del partido más reciente contra ese rival.
      expect(lista).toContain('tigres · 2 partidos · 🟢2 🟡0 🔴0 · 3-0');
      expect(lista).toContain('Leones · 1 partido · 🟢1 🟡0 🔴0 · 3-0');

      const detalle = await recorrer(admin, ['st:o:rivales', 'st:a:temporada', 'st:r:0']);

      expect(detalle).toContain('🆚 Sub-11 vs tigres');
      expect(detalle).toContain(`🟢 08/05/${TEMPORADA} · 1-0`);
      expect(detalle).toContain(`🟢 01/05/${TEMPORADA} · 2-0`);
    });

    it('Minutos usa el reloj real del partido', async () => {
      const { equipo, admin } = await escenario('Minutos');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);
      const andres = await jugadores.crear(equipo.id, 'Andrés', 7);
      const partido = await partidos.crear({
        equipoId: equipo.id,
        rival: 'Rival',
        fecha: `${TEMPORADA}-06-01`,
        formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
        creadoPor: admin,
      });

      await tiempos.iniciarEnVivo(partido.id, admin, [jacob.id, andres.id]);
      // Un primer tiempo de 20 minutos.
      await db.db.execute(
        sql`update partido_tiempos set iniciado_en = now() - interval '20 minutes'
            where partido_id = ${partido.id} and numero = 1`,
      );
      await tiempos.finalizarTiempo(partido.id, admin);
      await partidos.cerrar(partido.id, admin, { propio: 0, rival: 0 });

      const texto = await recorrer(admin, ['st:o:minutos', 'st:a:temporada']);

      expect(texto).toContain(`⏱️ Minutos — Sub-11 · Temporada ${TEMPORADA}`);
      expect(texto).toContain('1 partido con reloj · 20 min posibles');
      expect(texto).toContain('🥇 #7 Andrés · 20 min · 100%');
      expect(texto).toContain('🥈 #10 Jacob · 20 min · 100%');
    });

    it('Entrenamientos cuenta solo las sesiones hasta hoy', async () => {
      const { equipo, admin } = await escenario('Entrenamientos');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);
      const andres = await jugadores.crear(equipo.id, 'Andrés', 7);
      const entrenamientos = app.get(EntrenamientosService);
      const hoy = hoyLocal();

      const uno = await entrenamientos.crearPuntual(equipo.id, `${TEMPORADA}-01-01`, admin);
      const dos = await entrenamientos.crearPuntual(equipo.id, hoy, admin);
      // Una sesión futura ya creada no cuenta todavía.
      await entrenamientos.crearPuntual(equipo.id, sumarDias(hoy, 3), admin);

      await entrenamientos.guardarPresentes(uno.id, admin, [jacob.id, andres.id]);
      await entrenamientos.guardarPresentes(dos.id, admin, [jacob.id]);

      const texto = await recorrer(admin, ['st:o:entrenamientos']);

      expect(texto).toContain(`📅 Entrenamientos — Sub-11 · Temporada ${TEMPORADA}`);
      expect(texto).toContain('2 sesiones · asistencia promedio 75%');
      expect(texto).toContain('🥇 #10 Jacob · 2/2 · 100%\n🥈 #7 Andrés · 1/2 · 50%');
    });

    it('Campeonatos, Por jugada y un partido puntual filtran sus partidos', async () => {
      const { academia, equipo, admin } = await escenario('Ambitos');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);
      const andres = await jugadores.crear(equipo.id, 'Andrés', 7);
      const liga = await competencias.obtenerOCrear(academia.id, 'Liga', admin);

      const enLiga = await partidoConGoles(
        equipo.id,
        admin,
        `${TEMPORADA}-07-01`,
        jacob.id,
        3,
        undefined,
        liga.id,
      );
      await partidoConGoles(equipo.id, admin, `${TEMPORADA}-07-08`, andres.id, 5);

      // Campeonatos → Liga: solo el partido de la Liga.
      const campeonato = await recorrer(admin, ['st:o:campeonatos', `st:c:${liga.id}`]);

      expect(campeonato).toContain(`📋 Sub-11 — Liga · ${TEMPORADA}`);
      expect(campeonato).toContain('3 goles a favor');
      expect(campeonato).not.toContain('Andrés');

      // Por jugada → Temporada → Goles: ranking de toda la temporada.
      const goles = await recorrer(admin, ['st:o:jugada', 'st:a:temporada', 'st:g:goles']);

      expect(goles).toContain(`⚽ Goles — Sub-11 · Temporada ${TEMPORADA}`);
      // Sin reloj, el ranking es por partido, ajustado por partidos jugados.
      expect(goles).toContain('Por partido, ajustado por partidos jugados');
      expect(goles).toContain('🥇 #7 Andrés · 4.3 (5 en 1 PJ)\n🥈 #10 Jacob · 3.7 (3 en 1 PJ)');

      // Por jugada → un partido: solo ese partido.
      const delPartido = await recorrer(admin, [
        'st:o:jugada',
        'st:a:partido',
        `st:p:${enLiga.id}`,
        'st:g:goles',
      ]);

      expect(delPartido).toContain('⚽ Goles — Sub-11 · vs Rival');
      expect(delPartido).toContain('🥇 #10 Jacob · 3.0 (3 en 1 PJ)');
      expect(delPartido).not.toContain('Andrés');
    });

    it('🗓️ Otra temporada muestra los partidos de un año anterior', async () => {
      const { equipo, admin } = await escenario('Temporadas');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);
      const andres = await jugadores.crear(equipo.id, 'Andrés', 7);
      const anterior = TEMPORADA - 1;

      await partidoConGoles(equipo.id, admin, `${TEMPORADA}-07-01`, jacob.id, 2);
      await partidoConGoles(equipo.id, admin, `${anterior}-09-10`, andres.id, 4);

      expect(await partidos.temporadasConPartidos(equipo.id)).toEqual([TEMPORADA, anterior]);

      const menu = await recorrer(admin, ['st:temporada', `st:t:${anterior}`]);

      expect(menu).toContain(`Temporada ${anterior}`);
      expect(menu).toContain('Estás viendo una temporada anterior');

      const goles = await recorrer(admin, [
        'st:temporada',
        `st:t:${anterior}`,
        'st:o:jugada',
        'st:a:temporada',
        'st:g:goles',
      ]);

      expect(goles).toContain(`⚽ Goles — Sub-11 · Temporada ${anterior}`);
      expect(goles).toContain('#7 Andrés');
      expect(goles).not.toContain('Jacob');
    });

    it('/stats de una persona vinculada a dos equipos suma un bloque "Total"', async () => {
      const { equipo, admin, academia } = await escenario('Total persona');
      const jacobSub11 = await jugadores.crear(equipo.id, 'Jacob Restrepo', 10);

      const equiposSvc = app.get(EquiposService);
      const sub13 = await equiposSvc.crear(
        academia.id,
        'Sub-13',
        { cantidadTiempos: 2, minutosPorTiempo: 25 },
        admin,
      );
      const jacobSub13 = await jugadores.vincularNuevoEquipo(
        sub13.id,
        { nombre: 'Jacob Restrepo', dorsal: 9 },
        jacobSub11.id,
      );

      await partidoConGoles(equipo.id, admin, '2026-09-01', jacobSub11.id, 2);
      await partidoConGoles(sub13.id, admin, '2026-09-02', jacobSub13.id, 1);

      const respuesta = (await handler.stats('Jacob Restrepo', admin)) as RespuestaBot;

      // Un bloque por equipo, sin sumar nada entre ellos...
      expect(respuesta.texto).toContain('Sub-11');
      expect(respuesta.texto).toContain('Sub-13');
      // ...más el bloque de total, que sí suma entre los dos.
      expect(respuesta.texto).toContain('🧮 Total en la academia');
      expect(respuesta.texto).toContain('(2 equipos)');
      expect(respuesta.texto).toContain('⚽ 3 goles');
    });

    it('la migración 0020 llega al servicio y tiro_afuera suma en los tiros de /stats', async () => {
      const { equipo, admin } = await escenario('Eventos sin agregar');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      const partido = await partidos.crear({
        equipoId: equipo.id,
        rival: 'Rival',
        fecha: '2026-10-01',
        formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
        creadoPor: admin,
      });

      await tiempos.iniciarEnVivo(partido.id, admin, [jacob.id]);

      for (const tipo of ['tiro_afuera', 'tiro_afuera', 'pase', 'falta_cometida'] as const) {
        await eventos.registrar({
          partidoId: partido.id,
          tipo,
          equipoOrigen: 'propio',
          jugadorId: jacob.id,
          reportadoPor: admin,
          // Dos tiros iguales seguidos los tomaría por carga duplicada (mismo
          // `forzar` que usa `partidoConGoles` para varios goles legítimos).
          forzar: true,
        });
      }
      await partidos.cerrar(partido.id, admin, { propio: 0, rival: 1 });

      // La ficha ya no muestra pases ni faltas cometidas, así que la
      // migración se verifica en la fila del servicio; en la ficha los
      // tiros de afuera suman dentro del total de tiros.
      const [fila] = await estadisticas.deJugador(equipo.id, 'Jacob');

      expect(fila.tirosAfuera).toBe(2);
      expect(fila.pases).toBe(1);
      expect(fila.faltasCometidas).toBe(1);

      const respuesta = (await handler.stats('Jacob', admin)) as RespuestaBot;

      expect(respuesta.texto).toContain('🎯 2 tiros');
      expect(respuesta.texto).not.toContain('Pases');
      expect(respuesta.texto).not.toContain('cometidas');
    });

    it('/stats de un jugador sin ficha en otro equipo no muestra bloque "Total"', async () => {
      const { equipo, admin } = await escenario('Sin total');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      await partidoConGoles(equipo.id, admin, '2026-09-03', jacob.id, 1);

      const respuesta = (await handler.stats('Jacob', admin)) as RespuestaBot;

      expect(respuesta.texto).not.toContain('Total en la academia');
    });
  });

  /**
   * Criterios de aceptación #4 y #6: un Viewer consulta estadísticas sin
   * permiso de carga, probado como conversación completa (a través del
   * router, no llamando el handler directo) sin depender de la API de
   * Telegram.
   */
  describe('conversación completa (criterios de aceptación #4 y #6)', () => {
    it('un Viewer sin permiso de carga consulta /stats, y /tabla abre el mismo menú', async () => {
      const { equipo, admin } = await escenario('Viewer conversación');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      await partidoConGoles(equipo.id, admin, '2026-08-01', jacob.id, 3);

      const canalViewer = nuevoCanal();
      const viewerId = await identidad.resolverUsuario(textoDePrueba('', canalViewer));

      await membresias.asignarRol(viewerId, equipo.id, 'viewer');
      expect(await membresias.puede(viewerId, equipo.id, 'editor')).toBe(false);

      await procesador.procesar(textoDePrueba('/stats Jacob', canalViewer));
      expect(adaptador.ultimoTexto).toContain('📊 Jacob #10');
      expect(adaptador.ultimoTexto).toContain('⚽ 3 goles');

      adaptador.limpiar();
      await procesador.procesar(textoDePrueba('/tabla', canalViewer));
      expect(adaptador.ultimoTexto).toContain('📊 Estadísticas — Sub-11');

      await procesador.procesar(seleccionDePrueba('st:o:equipo', canalViewer));
      await procesador.procesar(seleccionDePrueba('st:a:temporada', canalViewer));
      expect(adaptador.ultimoTexto).toContain('🥇 Goleador: Jacob (3 goles)');
      expect(adaptador.ultimoTexto).toContain('⭐ MVP: Jacob (4.7 pts)');

      // Ninguna consulta escribió nada: un Viewer no tiene permiso de carga y
      // estas consultas no deberían necesitarlo tampoco.
      expect(await eventos.delPartido((await partidos.recientesDe(equipo.id))[0].id)).toHaveLength(
        3,
      );
    });

    it('📅 Partidos lleva de la ficha a la lista y al detalle por botones', async () => {
      const { equipo, admin } = await escenario('Partidos botones');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      await partidoConGoles(equipo.id, admin, '2026-07-01', jacob.id, 2);

      const canal = nuevoCanal();
      const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));

      await membresias.asignarRol(usuarioId, equipo.id, 'viewer');

      // Un botón de ficha de un mensaje anterior sigue abriendo la ficha, que
      // trae el botón 📅 Partidos.
      await procesador.procesar(seleccionDePrueba(`cmd:stats:jugador:${jacob.id}`, canal));

      expect(adaptador.ultimoTexto).toContain('📊 Jacob #10 — Sub-11');

      const botonPartidos = adaptador.ultimosBotones.find((b) =>
        b.id.startsWith('cmd:statspartidos:'),
      );

      expect(botonPartidos).toBeDefined();

      // La lista trae un botón por partido jugado.
      await procesador.procesar(seleccionDePrueba(botonPartidos!.id, canal));

      expect(adaptador.ultimoTexto).toContain('📅 Partidos de Jacob #10 — Sub-11');
      // Sin lista en el texto: el partido vive en el botón, con fecha y rival.
      expect(adaptador.ultimoTexto).not.toContain('vs Rival');

      const botonPartido = adaptador.ultimosBotones.find((b) => b.id.startsWith('pp:'));

      expect(botonPartido).toBeDefined();
      expect(botonPartido!.texto).toContain('01/07');
      expect(botonPartido!.texto).toContain('Rival');

      // El detalle muestra el desglose del partido con volver.
      await procesador.procesar(seleccionDePrueba(botonPartido!.id, canal));

      expect(adaptador.ultimoTexto).toContain('⚽ Jacob #10 — 01/07/2026 · vs Rival');
      expect(adaptador.ultimoTexto).toContain('⚽ 2 goles');
      expect(adaptador.ultimosBotones.map((b) => b.id)).toEqual([
        'pp:volver',
        'pp:ficha',
        expect.stringMatching(/^cmd:pdf:/),
      ]);

      // Volver a la ficha cierra el flujo con el resumen.
      const volver = adaptador.ultimosBotones.find((b) => b.id === 'pp:ficha');

      await procesador.procesar(seleccionDePrueba(volver!.id, canal));

      expect(adaptador.ultimoTexto).toContain('📊 Jacob #10 — Sub-11');
    });

    it('un usuario sin ningún equipo lo dice, sin romper la conversación', async () => {
      const canal = nuevoCanal();
      await identidad.resolverUsuario(textoDePrueba('', canal));

      await procesador.procesar(textoDePrueba('/stats Jacob', canal));
      expect(adaptador.ultimoTexto).toContain('Todavía no perteneces a ningún equipo');

      // /stats SIN nombre reordenó el chequeo de equipos antes que el de
      // argumento (antes, sin argumento, ni se llegaba a mirar los equipos):
      // este caso quedaba sin cubrir por los otros dos.
      adaptador.limpiar();
      await procesador.procesar(textoDePrueba('/stats', canal));
      expect(adaptador.ultimoTexto).toContain('Todavía no perteneces a ningún equipo');
    });
  });

  describe('/alertas', () => {
    it('al staff le avisa quién no jugó y qué jugadas no se anotan', async () => {
      const { equipo, admin } = await escenario('Alertas');
      const jacob = await jugadores.crear(equipo.id, 'Jacob', 10);

      await jugadores.crear(equipo.id, 'Andrés', 7);

      for (const dia of ['01', '08', '15']) {
        await partidoConGoles(equipo.id, admin, `${TEMPORADA}-03-${dia}`, jacob.id, 1);
      }

      const canal = nuevoCanal();
      const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));

      await membresias.asignarRol(usuarioId, equipo.id, 'editor');
      await procesador.procesar(textoDePrueba('/alertas', canal));

      expect(adaptador.ultimoTexto).toContain(`🔔 Alertas de Sub-11 (temporada ${TEMPORADA})`);
      expect(adaptador.ultimoTexto).toContain('Sin jugar en 3 partidos: #7 Andrés');
      expect(adaptador.ultimoTexto).toContain('No se están anotando bien');
    });

    it('un viewer no las ve: nombran a chicos con pocos minutos', async () => {
      const { equipo } = await escenario('Alertas viewer');
      const canal = nuevoCanal();
      const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));

      await membresias.asignarRol(usuarioId, equipo.id, 'viewer');
      await procesador.procesar(textoDePrueba('/alertas', canal));

      expect(adaptador.ultimoTexto).toContain('Las alertas son para el staff');
    });
  });
});
