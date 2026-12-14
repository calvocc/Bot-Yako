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
import { ProveedorIaFalso } from '../src/ia/adaptadores/falso.adaptador';
import { IaModule } from '../src/ia/ia.module';
import { ProveedorIa } from '../src/ia/proveedor-ia';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';

/**
 * Preguntas a la IA (texto libre, sin comando) de punta a punta con un proveedor de IA guionado: la IA pide
 * una herramienta, el bot la calcula con la base real y la respuesta llega
 * con los nombres de vuelta. Nada sale a la red.
 */
describe('Preguntas a la IA por texto libre (e2e)', () => {
  let app: TestingModule;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let db: DbService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let jugadores: JugadoresService;
  let identidad: IdentidadService;
  let membresias: MembresiasService;
  const guion: ConstructorParameters<typeof ProveedorIaFalso>[0] = [];
  const proveedor = new ProveedorIaFalso(guion);

  // Ids de chat distintos en cada corrida: sin Redis las sesiones quedan en
  // Postgres, y un chat repetido arrancaría en la conversación de la corrida
  // anterior (con un jugador que ya se borró).
  let siguiente = 900_000_000 + (Date.now() % 1_000_000) * 100;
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
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from academias where nombre like 'IA %'`);
    await app.close();
  });

  beforeEach(() => {
    adaptador.limpiar();
    proveedor.pedidos.length = 0;
  });

  const escenario = async (nombre: string) => {
    const canal = nuevoCanal();
    const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));
    const academia = await academias.crear(`IA ${nombre}`);
    const equipo = await equipos.crear(
      academia.id,
      'Sub-11',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      usuarioId,
    );

    const hernan = await jugadores.crear(equipo.id, 'Hernán Rosas', 19);
    const jacob = await jugadores.crear(equipo.id, 'Jacob Díaz', 10);

    const decir = (texto: string) => procesador.procesar(textoDePrueba(texto, canal));
    const tocar = (id: string) => procesador.procesar(seleccionDePrueba(id, canal));

    return { canal, usuarioId, equipo, hernan, jacob, decir, tocar };
  };

  it('responde con datos del bot, sin mandar nombres a la IA, y se puede calificar', async () => {
    const { equipo, decir, tocar } = await escenario('Responde');

    guion.push(
      {
        llamadas: [
          {
            id: 'c1',
            nombre: 'ficha_jugador',
            argumentos: { jugador: 'J19', ambito: 'temporada' },
          },
        ],
      },
      { texto: 'J19 todavía no tiene partidos cerrados esta temporada.' },
    );

    await decir('¿Cómo le va a Hernán?');

    const respuesta = adaptador.ultimo.respuesta;

    expect(respuesta.texto).toContain('Hernán Rosas todavía no tiene partidos cerrados');
    expect(JSON.stringify(proveedor.pedidos)).not.toContain('Hernán');
    // La herramienta corrió contra la base real: sin partidos cerrados, lo dice.
    expect(proveedor.pedidos[1].mensajes.at(-1)).toMatchObject({
      rol: 'herramienta',
      resultado: expect.stringContaining('No hay partidos cerrados') as unknown,
    });

    const util = respuesta.botones?.find((b) => b.texto === '👍');

    expect(util).toBeDefined();
    await tocar(util!.id);
    expect(adaptador.ultimo.respuesta.texto).toContain('Gracias');

    const filas = await db.db.execute<{ calificacion: number; pregunta_anonima: string }>(
      sql`select calificacion, pregunta_anonima from consultas_ia where equipo_id = ${equipo.id}`,
    );

    expect([...filas]).toEqual([{ calificacion: 1, pregunta_anonima: '¿Cómo le va a J19?' }]);

    // Sigue en la conversación: la próxima pregunta va directo, con memoria.
    guion.push({ texto: 'Cuando juegue, te cuento.' });
    await decir('¿Y en la Copa?');
    expect(adaptador.ultimo.respuesta.texto).toContain('Cuando juegue, te cuento.');
    expect(proveedor.pedidos.at(-1)?.mensajes.map((m) => m.rol)).toEqual([
      'usuario',
      'asistente',
      'usuario',
    ]);

    await tocar('pregunta:fin');
    expect(adaptador.ultimo.respuesta.texto).toContain('Listo');

    // Después de ✅ Listo, otro texto suelto es una conversación nueva.
    guion.push({ texto: 'Vamos bien.' });
    await decir('¿Cómo vamos?');
    expect(adaptador.ultimo.respuesta.texto).toContain('Vamos bien.');
    expect(proveedor.pedidos.at(-1)?.mensajes.map((m) => m.rol)).toEqual(['usuario']);
  });

  it('con otra conversación abierta, el texto es de esa conversación, no de la IA', async () => {
    const { decir } = await escenario('OtroFlujo');

    await decir('/unirme');
    await decir('ABC123');

    expect(adaptador.ultimo.respuesta.texto).not.toContain('No estoy seguro');
    expect(proveedor.pedidos).toHaveLength(0);
  });

  it('texto escrito en un menú de /stats es una pregunta: cierra el menú y va a la IA', async () => {
    const { decir, tocar } = await escenario('DesdeStats');

    await decir('/stats');

    const menu = adaptador.ultimo.respuesta;

    expect(menu.botones?.length).toBeGreaterThan(0);
    expect(proveedor.pedidos).toHaveLength(0);

    guion.push({ texto: 'J19 todavía no jugó.' });
    await decir('como le fue a hernan esta temporada');

    expect(adaptador.ultimo.respuesta.texto).toContain('Hernán Rosas todavía no jugó.');
    expect(proveedor.pedidos[0].mensajes.at(-1)).toMatchObject({
      texto: 'como le fue a J19 esta temporada',
    });

    // El menú de /stats quedó cerrado: al terminar la pregunta, sus botones ya no responden.
    await tocar('pregunta:fin');
    await tocar(menu.botones![0].id);
    expect(adaptador.ultimo.respuesta.texto).toContain('ya no está disponible');
  });

  it('/pregunta ya no existe: las preguntas van sin comando', async () => {
    const { decir } = await escenario('SinComando');

    await decir('/pregunta ¿Cómo vamos?');

    expect(adaptador.ultimo.respuesta.texto).toContain('No conozco el comando /pregunta');
    expect(proveedor.pedidos).toHaveLength(0);
  });

  it('a un viewer el texto suelto no le llega a la IA: es solo para el staff', async () => {
    const { equipo } = await escenario('Viewer');
    const canal = nuevoCanal();
    const viewer = await identidad.resolverUsuario(textoDePrueba('', canal));

    await membresias.asignarRol(viewer, equipo.id, 'viewer');
    await procesador.procesar(textoDePrueba('¿Cómo vamos?', canal));

    expect(adaptador.ultimo.respuesta.texto).toContain('No estoy seguro');
    expect(proveedor.pedidos).toHaveLength(0);
  });

  describe('una familia', () => {
    const papaDe = async (...jugadorIds: string[]) => {
      const canal = nuevoCanal();
      const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));

      for (const id of jugadorIds) await membresias.vincularAJugador(usuarioId, id);

      return {
        usuarioId,
        decir: (texto: string) => procesador.procesar(textoDePrueba(texto, canal)),
        tocar: (id: string) => procesador.procesar(seleccionDePrueba(id, canal)),
      };
    };

    it('pregunta sin comando y la IA solo ve a su hijo', async () => {
      const { equipo, hernan } = await escenario('Familia');
      const papa = await papaDe(hernan.id);

      guion.push({ texto: 'J19 todavía no jugó partidos cerrados.' });
      await papa.decir('¿Cómo le va a Hernán?');

      expect(adaptador.ultimo.respuesta.texto).toContain('Hernán Rosas todavía no jugó');

      const pedido = proveedor.pedidos[0];

      expect(pedido.sistema).toContain('Te pregunta la familia de J19');
      expect(pedido.sistema).not.toContain('J10');
      expect(pedido.herramientas.map((h) => h.nombre)).not.toContain('minutos_plantel');

      const filas = await db.db.execute<{ audiencia: string; usuario_id: string }>(
        sql`select audiencia, usuario_id from consultas_ia where equipo_id = ${equipo.id}`,
      );

      expect([...filas]).toEqual([{ audiencia: 'familia', usuario_id: papa.usuarioId }]);
    });

    it('con dos hijos, primero elige de quién es la pregunta', async () => {
      const { hernan, jacob } = await escenario('DosHijos');
      const papa = await papaDe(hernan.id, jacob.id);

      await papa.decir('¿Cómo le fue en la Copa?');

      const botones = adaptador.ultimo.respuesta.botones ?? [];

      expect(adaptador.ultimo.respuesta.texto).toContain('¿Sobre quién es la pregunta?');
      expect(botones.map((b) => b.texto)).toEqual(['Hernán · Sub-11', 'Jacob · Sub-11']);
      expect(proveedor.pedidos).toHaveLength(0);

      guion.push({ texto: 'J10 viene bien.' });
      await papa.tocar(botones[1].id);

      expect(adaptador.ultimo.respuesta.texto).toContain('Jacob Díaz viene bien.');
      expect(proveedor.pedidos[0].sistema).toContain('Te pregunta la familia de J10');
      expect(proveedor.pedidos[0].mensajes.at(-1)).toMatchObject({
        texto: '¿Cómo le fue en la Copa?',
      });
    });
  });
});
