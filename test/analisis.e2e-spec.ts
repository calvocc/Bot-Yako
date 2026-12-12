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
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { temporadaActual } from '../src/estadisticas/estadisticas.service';
import { EventosService } from '../src/eventos/eventos.service';
import { ProveedorIaFalso } from '../src/ia/adaptadores/falso.adaptador';
import { IaModule } from '../src/ia/ia.module';
import { ProveedorIa } from '../src/ia/proveedor-ia';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';
import { PartidosService } from '../src/partidos/partidos.service';
import { TiemposService } from '../src/partidos/tiempos.service';

const TEMPORADA = temporadaActual();

/**
 * El "🧠 Análisis" de la ficha de `/stats`, de punta a punta con un
 * proveedor de IA guionado: la familia lo pide cuando quiere, sin que el
 * entrenador lo apruebe, y llega como mensaje y como pág. 2 del PDF.
 */
describe('🧠 Análisis de la ficha (e2e)', () => {
  let app: TestingModule;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let db: DbService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let jugadores: JugadoresService;
  let identidad: IdentidadService;
  let membresias: MembresiasService;
  let partidos: PartidosService;
  let tiempos: TiemposService;
  let eventos: EventosService;
  const guion: ConstructorParameters<typeof ProveedorIaFalso>[0] = [];
  const proveedor = new ProveedorIaFalso(guion);

  // Ids de chat distintos en cada corrida (sin Redis las sesiones quedan en Postgres).
  let siguiente = 910_000_000 + (Date.now() % 1_000_000) * 100;
  const nuevoCanal = () => {
    const id = String(siguiente++);
    return { canalUserId: id, chatId: id };
  };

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
        IaModule,
      ],
      providers: [ChannelRegistry, ProcesadorMensajes],
    })
      .overrideProvider(ProveedorIa)
      .useValue(proveedor)
      .compile();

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
    tiempos = app.get(TiemposService);
    eventos = app.get(EventosService);
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from academias where nombre like 'ANALISIS %'`);
    await app.close();
  });

  beforeEach(() => {
    adaptador.limpiar();
    proveedor.pedidos.length = 0;
  });

  /** Un equipo con un partido cerrado donde Jacob hizo 2 goles, y un canal para hablar. */
  const escenario = async (nombre: string) => {
    const admin = await identidad.resolverUsuario(textoDePrueba('', nuevoCanal()));
    const academia = await academias.crear(`ANALISIS ${nombre}`);
    const equipo = await equipos.crear(
      academia.id,
      'Sub-11',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin,
    );
    const jacob = await jugadores.crear(equipo.id, 'Jacob Díaz', 10);
    const andres = await jugadores.crear(equipo.id, 'Andrés', 7);
    const partido = await partidos.crear({
      equipoId: equipo.id,
      rival: 'Rival',
      fecha: `${TEMPORADA}-07-01`,
      formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
      creadoPor: admin,
    });

    await tiempos.iniciarEnVivo(partido.id, admin, [jacob.id, andres.id]);

    for (let i = 0; i < 2; i++) {
      await eventos.registrar({
        partidoId: partido.id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: jacob.id,
        reportadoPor: admin,
        forzar: true,
      });
    }

    await partidos.cerrar(partido.id, admin, { propio: 2, rival: 0 });

    const canal = nuevoCanal();
    const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));
    const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, canal));
    const abrirFicha = async (jugadorId: string) => {
      await procesador.procesar(textoDePrueba('/stats', canal));
      await tocar('st:o:jugadores');
      await tocar('st:a:temporada');
      await tocar(`st:j:${jugadorId}`);
    };

    return { equipo, jacob, andres, usuarioId, tocar, abrirFicha };
  };

  it('la familia lo pide desde la ficha de su hijo y llega con su PDF de dos páginas', async () => {
    const { jacob, andres, usuarioId, tocar, abrirFicha } = await escenario('Familia');

    await membresias.vincularAJugador(usuarioId, jacob.id);

    // En la ficha de otro chico no está el botón.
    await abrirFicha(andres.id);
    expect(adaptador.ultimosBotones.map((b) => b.id)).not.toContain('st:analisis');

    await abrirFicha(jacob.id);
    expect(adaptador.ultimosBotones.map((b) => b.texto)).toContain('🧠 Análisis');

    guion.push({
      texto: JSON.stringify({
        resumen: 'J10 jugó el partido de la temporada y marcó 2 goles.',
        fortalezas: [
          { cifra: '2', unidad: 'GOLES', texto: 'J10 definió con calma.' },
          { cifra: '100%', unidad: 'PRECISIÓN', texto: 'Todos sus tiros fueron al arco.' },
          { cifra: '1', unidad: 'PARTIDO', texto: 'Estuvo en el único partido.' },
        ],
        mejorar: 'Seguir buscando a sus compañeros.',
        meta: 'Dar una asistencia en el próximo torneo.',
      }),
    });

    await tocar('st:analisis');

    const respuesta = adaptador.ultimo.respuesta;

    expect(respuesta.texto).toContain(`📊 Jacob Díaz #10 — Sub-11 · Temporada ${TEMPORADA}`);
    expect(respuesta.texto).toContain(`🧠 Análisis de Jacob Díaz — Temporada ${TEMPORADA}`);
    expect(respuesta.texto).toContain('Jacob jugó el partido de la temporada y marcó 2 goles.');
    expect(respuesta.texto).toContain('🎯 META: Dar una asistencia');
    // A la IA no le llegó ningún nombre, ni datos de Andrés.
    expect(JSON.stringify(proveedor.pedidos[0].mensajes)).not.toMatch(/Jacob|Díaz|Andrés|J7/);
    expect(proveedor.pedidos[0].formato).toBe('json');

    const pdf = respuesta.botones?.find((b) => b.texto === '📄 PDF');

    await tocar(pdf?.id ?? '');

    const archivo = adaptador.ultimo.respuesta.documento;

    expect(archivo?.nombre).toContain('Análisis de Jacob Díaz');
    expect((archivo?.contenido.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(2);

    // Queda registrado como consulta de la familia, sin nombres.
    const filas = await db.db.execute<{ audiencia: string; pregunta_anonima: string }>(
      sql`select audiencia, pregunta_anonima from consultas_ia where usuario_id = ${usuarioId}`,
    );
    const fila = filas[0];

    expect(fila).toEqual({
      audiencia: 'familia',
      pregunta_anonima: `[reporte] J10 · Temporada ${TEMPORADA}`,
    });
  });

  it('un viewer que no es familia no ve el botón; el staff sí, en cualquier ficha', async () => {
    const { equipo, andres, usuarioId, abrirFicha } = await escenario('Permisos');

    await membresias.asignarRol(usuarioId, equipo.id, 'viewer');
    await abrirFicha(andres.id);
    expect(adaptador.ultimosBotones.map((b) => b.id)).not.toContain('st:analisis');

    await membresias.asignarRol(usuarioId, equipo.id, 'editor');
    await abrirFicha(andres.id);
    expect(adaptador.ultimosBotones.map((b) => b.id)).toContain('st:analisis');
  });
});
