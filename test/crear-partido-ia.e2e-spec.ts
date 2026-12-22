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
import { ProveedorIaFalso } from '../src/ia/adaptadores/falso.adaptador';
import { IaModule } from '../src/ia/ia.module';
import { ProveedorIa } from '../src/ia/proveedor-ia';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';

/** Crear partidos escribiéndolos, con la IA guionada y la base real. */
describe('Crear partidos con IA (e2e)', () => {
  let app: TestingModule;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let db: DbService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let identidad: IdentidadService;
  let membresias: MembresiasService;
  let competencias: CompetenciasService;
  const guion: ConstructorParameters<typeof ProveedorIaFalso>[0] = [];
  const proveedor = new ProveedorIaFalso(guion);
  const FORMATO = { cantidadTiempos: 2, minutosPorTiempo: 30 };
  const MANANA = sumarDias(hoyLocal(), 1);

  let siguiente = 700_000_000 + (Date.now() % 1_000_000) * 100;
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
    identidad = app.get(IdentidadService);
    membresias = app.get(MembresiasService);
    competencias = app.get(CompetenciasService);
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from academias where nombre like 'PIA %'`);
    await app.close();
  });

  beforeEach(() => {
    adaptador.limpiar();
    guion.length = 0;
    proveedor.pedidos.length = 0;
  });

  const escenario = async (nombre: string, nombres = ['Sub-11']) => {
    const canal = nuevoCanal();
    const usuarioId = await identidad.resolverUsuario(textoDePrueba('', canal));
    const academia = await academias.crear(`PIA ${nombre}`);
    const creados = [];

    for (const n of nombres) {
      creados.push(await equipos.crear(academia.id, n, FORMATO, usuarioId));
    }

    const partidos = async () => [
      ...(await db.db.execute<Record<string, unknown>>(
        sql`select e.nombre equipo, p.rival, p.fecha::text fecha, c.nombre competencia,
              p.cantidad_tiempos tiempos, p.minutos_por_tiempo minutos
            from partidos p join equipos e on e.id = p.equipo_id
            left join competencias c on c.id = p.competencia_id
            where e.academia_id = ${academia.id}`,
      )),
    ];

    return {
      usuarioId,
      academia,
      equipos: creados,
      partidos,
      decir: (texto: string) => procesador.procesar(textoDePrueba(texto, canal)),
      tocar: (id: string) => procesador.procesar(seleccionDePrueba(id, canal)),
    };
  };

  const texto = () => adaptador.ultimo.respuesta.texto;
  const ids = () => (adaptador.ultimo.respuesta.botones ?? []).map((b) => b.id);
  const lee = (datos: Record<string, unknown>) => guion.push({ texto: JSON.stringify(datos) });

  it('con todo escrito, muestra lo que entendió y crea al confirmar', async () => {
    const e = await escenario('Completo');

    await competencias.obtenerOCrear(e.academia.id, 'Torneo DBS', e.usuarioId);
    lee({ rival: 'Halcones', fecha: 'mañana', competencia: 'DBS', tiempos: 3, minutos: 20 });
    await e.decir('partido mañana contra Halcones por el DBS, 3 tiempos de 20');

    expect(texto()).toContain('Sub-11 vs Halcones');
    expect(texto()).toContain('mañana, ');
    expect(texto()).toContain('Torneo DBS');
    expect(texto()).not.toContain('nueva');
    expect(texto()).toContain('3 tiempos x 20 min');
    expect(await e.partidos()).toEqual([]);

    await e.tocar('cf:crear');

    expect(texto()).toContain('Partido creado ✅');
    expect(await e.partidos()).toEqual([
      {
        equipo: 'Sub-11',
        rival: 'Halcones',
        fecha: MANANA,
        competencia: 'Torneo DBS',
        tiempos: 3,
        minutos: 20,
      },
    ]);
  });

  it('pregunta solo lo que falta, y el formato que no dijeron es el del equipo', async () => {
    const e = await escenario('Faltan');

    lee({ rival: 'Halcones', fecha: null, competencia: null, tiempos: null, minutos: 20 });
    await e.decir('/nuevopartido contra Halcones, tiempos de 20');

    expect(texto()).toContain('📝 Anoté: vs Halcones · 2 tiempos x 20 min.');
    expect(texto()).toContain('¿Qué día se juega?');

    await e.decir('mañana');
    expect(texto()).toContain('¿En qué competencia?');
    expect(texto()).not.toContain('Anoté');

    await e.decir('Copa Nueva');
    expect(texto()).toContain('Copa Nueva (nueva)');
    // La competencia no existe hasta que se confirma.
    expect(await competencias.deLaAcademia(e.academia.id)).toEqual([]);

    await e.decir('sí');
    expect(await e.partidos()).toEqual([
      expect.objectContaining({ competencia: 'Copa Nueva', tiempos: 2, minutos: 20 }),
    ]);
  });

  it('se corrige un dato sin perder los demás, y se puede no crear', async () => {
    const e = await escenario('Corrige');

    lee({ rival: 'Halcones', fecha: 'mañana', competencia: 'amistoso' });
    await e.decir('crea un amistoso mañana contra Halcones');
    expect(texto()).toContain('Sin competencia');
    expect(texto()).toContain('2 tiempos x 30 min (el de siempre)');
    expect(ids()).not.toContain('cf:cambiar:equipo');

    await e.tocar('cf:cambiar:rival');
    await e.decir('Tigres');
    expect(texto()).toContain('Sub-11 vs Tigres');
    expect(texto()).toContain('mañana, ');

    await e.tocar('cf:cambiar:formato');
    await e.decir('2x15');
    expect(texto()).toContain('2 tiempos x 15 min');

    await e.tocar('cf:cambiar:formato');
    await e.tocar('fmt:habitual');
    expect(texto()).toContain('2 tiempos x 30 min (el de siempre)');

    await e.tocar('cf:no');
    expect(texto()).toContain('no creé nada');
    expect(await e.partidos()).toEqual([]);
  });

  it('con varios equipos usa el que nombraron, o pregunta cuál antes de leer', async () => {
    const e = await escenario('Varios', ['Sub-11', 'Sub-13']);

    lee({ rival: 'Halcones', fecha: 'mañana', competencia: 'amistoso' });
    await e.decir('partido amistoso de la sub 13 mañana contra Halcones');
    expect(texto()).toContain('Sub-13 vs Halcones');

    await e.tocar('cf:cambiar:equipo');
    await e.decir('Sub-11');
    expect(texto()).toContain('Sub-11 vs Halcones');
    expect(proveedor.pedidos).toHaveLength(1);

    await e.decir('partido mañana contra Tigres');
    await e.tocar('cf:no');

    lee({ rival: 'Tigres', fecha: 'mañana', competencia: 'amistoso' });
    await e.decir('partido mañana contra Tigres, amistoso');
    expect(texto()).toContain('¿De qué equipo es el partido?');
    expect(proveedor.pedidos).toHaveLength(1);

    await e.decir('Sub-11');
    expect(texto()).toContain('Sub-11 vs Tigres');
    await e.tocar('cf:crear');
    expect(await e.partidos()).toEqual([expect.objectContaining({ equipo: 'Sub-11' })]);
  });

  it('si la IA falla o no entiende, quedan las preguntas de siempre', async () => {
    const e = await escenario('Falla');

    guion.push(new Error('timeout'));
    await e.decir('partido mañana contra Halcones');
    expect(texto()).toContain('No pude leer tu mensaje');
    expect(texto()).toContain('¿Contra quién juegan?');

    lee({ rival: 'Inventado', fecha: null });
    await e.decir('/nuevopartido porfa');
    expect(texto()).toContain('No alcancé a leer los datos');

    await e.decir('Halcones');
    await e.decir('hoy');
    await e.tocar('co:ninguna');
    await e.tocar('fmt:habitual');
    expect(texto()).toContain('Partido creado ✅');
  });

  it('/nuevopartido a secas sigue igual y no gasta IA', async () => {
    const e = await escenario('Seco');

    await e.decir('/nuevopartido');
    expect(texto()).toBe('🆚 Vamos a crear un partido. ¿Contra quién juegan?');
    expect(proveedor.pedidos).toHaveLength(0);
  });

  it('se puede pedir en medio de una conversación de preguntas a la IA', async () => {
    const e = await escenario('EnMedio');

    guion.push({ texto: 'Van bien.' });
    await e.decir('¿Cómo vamos?');
    lee({ rival: 'Halcones', fecha: 'mañana' });
    await e.decir('crea un partido mañana contra Halcones');

    expect(texto()).toContain('¿En qué competencia?');
  });

  it('quien solo consulta no puede crear, ni con texto ni con el comando', async () => {
    const e = await escenario('Viewer');
    const canal = nuevoCanal();
    const viewer = await identidad.resolverUsuario(textoDePrueba('', canal));

    await membresias.asignarRol(viewer, e.equipos[0].id, 'viewer');

    for (const t of ['partido mañana contra Halcones', '/nuevopartido mañana contra Halcones']) {
      await procesador.procesar(textoDePrueba(t, canal));
    }

    expect(proveedor.pedidos).toHaveLength(0);
    expect(await e.partidos()).toEqual([]);
  });

  it('si le quitan el permiso antes de confirmar, no se crea nada', async () => {
    const e = await escenario('Revocado');

    lee({ rival: 'Halcones', fecha: 'mañana', competencia: 'Copa Fantasma' });
    await e.decir('partido mañana contra Halcones, Copa Fantasma');
    await membresias.asignarRol(e.usuarioId, e.equipos[0].id, 'viewer');
    await e.tocar('cf:crear');

    expect(texto()).toContain('no creé nada');
    expect(await e.partidos()).toEqual([]);
    expect(await competencias.deLaAcademia(e.academia.id)).toEqual([]);
  });
});
