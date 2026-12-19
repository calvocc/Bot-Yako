import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { CobrosModule } from '../src/cobros.module';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { acudientesContacto, partidos as tablaPartidos, usuarios } from '../src/db/schema';
import { EntrenamientosModule } from '../src/entrenamientos.module';
import { EquiposService } from '../src/equipos/equipos.service';
import { EstadisticasModule } from '../src/estadisticas.module';
import { EventosService } from '../src/eventos/eventos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';
import { hoyLocal } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import { TiemposService } from '../src/partidos/tiempos.service';

interface PartidoBody {
  id: string;
  estado: string;
  rival: string;
  resultado: string | null;
  marcadorPropio: number;
  marcadorRival: number;
  competencia: { id: string; nombre: string } | null;
  torneo: { nombre: string; etapa: string; hora: string | null; sede: string | null } | null;
}

/** `yyyy-mm-dd` sumando días a hoy. */
function enDias(dias: number): string {
  const d = new Date(`${hoyLocal()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Partidos en el panel (`/api/v1`): la pestaña del equipo con próximo,
 * pendientes y jugados (también de torneo), la ficha completa y su PDF, los
 * bloques del Inicio y el portal de padres con la ficha recortada.
 */
describe('API de partidos del panel (e2e)', () => {
  let app: INestApplication;
  let db: DbService;

  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  const usuariosCreados: string[] = [];
  let academiaId: string;
  let torneoId: string | null = null;
  let sub11: string;
  let sub13: string;
  let juan: string;
  let pedro: string;
  let jugado: string;
  let pendiente: string;
  let deTorneo: string;
  let delSub13: string;

  let tokenAdmin: string;
  let tokenEntrenador13: string;
  let tokenPadre: string;
  let tokenOtroPadre: string;

  const servidor = (): App => app.getHttpServer() as App;
  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        PartidosModule,
        EntrenamientosModule,
        EstadisticasModule,
        FacturacionModule,
        CobrosModule,
        ApiModule,
      ],
    }).compile();

    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();
    db = app.get(DbService);

    const sesiones = app.get(SesionesService);
    const equiposSvc = app.get(EquiposService);
    const jugadoresSvc = app.get(JugadoresService);
    const partidosSvc = app.get(PartidosService);
    const tiempos = app.get(TiemposService);
    const eventos = app.get(EventosService);

    const adminId = await nuevoUsuario('PART Admin');
    const entrenador13 = await nuevoUsuario('PART Profe Sub-13');
    const padreId = await nuevoUsuario('PART Papá Juan');
    const otroPadre = await nuevoUsuario('PART Papá Ajeno');

    academiaId = (await app.get(AcademiasService).crear('Academia Partidos')).id;
    sub11 = (await equiposSvc.crear(academiaId, 'Sub-11', formato, adminId)).id;
    sub13 = (await equiposSvc.crear(academiaId, 'Sub-13', formato, adminId)).id;
    await app.get(MembresiasService).asignarRol(entrenador13, sub13, 'editor');

    juan = (await jugadoresSvc.crear(sub11, 'Juan Morales', 10)).id;
    pedro = (await jugadoresSvc.crear(sub11, 'Pedro Gómez', 9)).id;
    const [{ persona_id: juanPersona }] = await db.db.execute<{ persona_id: string }>(
      sql`select persona_id from jugadores where id = ${juan}`,
    );
    await db.db.insert(acudientesContacto).values({
      personaId: juanPersona,
      nombre: 'Papá Juan',
      celular: '+573101112233',
      usuarioId: padreId,
      anotadoPor: adminId,
    });

    // Amistoso jugado: Pedro hace dos goles y Juan uno, 3-1.
    const p1 = await partidosSvc.crear({
      equipoId: sub11,
      rival: 'Real Cedritos',
      fecha: enDias(-3),
      formato,
      creadoPor: adminId,
    });
    jugado = p1.id;
    await tiempos.iniciarEnVivo(p1.id, adminId, [juan, pedro]);
    for (const [tipo, jugadorId, origen] of [
      ['gol', pedro, 'propio'],
      ['gol', pedro, 'propio'],
      ['gol', juan, 'propio'],
      ['asistencia', juan, 'propio'],
      ['tarjeta_amarilla', pedro, 'propio'],
      ['gol', null, 'rival'],
    ] as const) {
      await eventos.registrar({
        partidoId: p1.id,
        tipo,
        equipoOrigen: origen,
        jugadorId: jugadorId ?? undefined,
        reportadoPor: adminId,
        forzar: true,
      });
    }
    await partidosSvc.cerrar(p1.id, adminId, { propio: 3, rival: 1 });

    pendiente = (
      await partidosSvc.crear({
        equipoId: sub11,
        rival: 'Club Andino',
        fecha: enDias(4),
        formato,
        creadoPor: adminId,
      })
    ).id;

    // Un partido de torneo publicado: sede, cancha, hora y grupo vienen del torneo.
    const [torneo] = await db.db.execute<{ id: string }>(sql`
      insert into torneos (nombre, academia_organizadora_id, slug_publico, creado_por, estado)
      values ('Copa Norte', ${academiaId}, ${`copa-norte-${Date.now()}`}, ${adminId}, 'en_curso')
      returning id`);
    torneoId = torneo.id;
    const [categoria] = await db.db.execute<{ id: string }>(sql`
      insert into torneo_categorias (torneo_id, nombre) values (${torneoId}, 'Sub-11')
      returning id`);
    const [fase] = await db.db.execute<{ id: string }>(sql`
      insert into torneo_fases (categoria_id, orden, tipo, config)
      values (${categoria.id}, 1, 'grupos', '{}'::jsonb) returning id`);
    const [grupo] = await db.db.execute<{ id: string }>(sql`
      insert into torneo_grupos (fase_id, nombre, orden) values (${fase.id}, 'Grupo A', 1)
      returning id`);
    const [cancha] = await db.db.execute<{ id: string }>(sql`
      insert into torneo_sedes_canchas (torneo_id, sede, cancha)
      values (${torneoId}, 'Sede Norte', 'Cancha 1') returning id`);
    const [tp] = await db.db.execute<{ id: string }>(sql`
      insert into torneo_partidos (fase_id, grupo_id, ronda, numero, fecha, hora, cancha_id)
      values (${fase.id}, ${grupo.id}, 2, 1, ${enDias(2)}, '09:00', ${cancha.id}) returning id`);
    deTorneo = (
      await partidosSvc.crear({
        equipoId: sub11,
        rival: 'Tigres',
        fecha: enDias(2),
        formato,
        creadoPor: adminId,
      })
    ).id;
    await db.db
      .update(tablaPartidos)
      .set({ torneoPartidoId: tp.id })
      .where(eq(tablaPartidos.id, deTorneo));

    delSub13 = (
      await partidosSvc.crear({
        equipoId: sub13,
        rival: 'Halcones',
        fecha: enDias(1),
        formato,
        creadoPor: adminId,
      })
    ).id;

    tokenAdmin = (await sesiones.crear(adminId, 'academia', 'test')).token;
    tokenEntrenador13 = (await sesiones.crear(entrenador13, 'academia', 'test')).token;
    tokenPadre = (await sesiones.crear(padreId, 'familia', 'test')).token;
    tokenOtroPadre = (await sesiones.crear(otroPadre, 'familia', 'test')).token;
  });

  afterAll(async () => {
    if (db && torneoId) await db.db.execute(sql`delete from torneos where id = ${torneoId}`);
    if (db && academiaId) await db.db.execute(sql`delete from academias where id = ${academiaId}`);
    if (db && usuariosCreados.length > 0) {
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }
    await app?.close();
  });

  it('la pestaña del equipo: próximo de torneo, pendientes con sede y jugados con resultado', async () => {
    const r = await get(`/equipos/${sub11}/partidos`, tokenAdmin).expect(200);
    const body = r.body as {
      proximo: PartidoBody;
      pendientes: PartidoBody[];
      jugados: PartidoBody[];
      balance: { ganados: number };
      competencias: { id: string | null; partidos: number }[];
    };

    expect(body.proximo.id).toBe(deTorneo);
    expect(body.proximo.torneo).toEqual(
      expect.objectContaining({
        nombre: 'Copa Norte',
        etapa: 'Grupo A · Fecha 2',
        hora: '09:00',
        sede: 'Sede Norte',
      }),
    );
    expect(body.pendientes.map((p) => p.id)).toEqual([deTorneo, pendiente]);
    expect(body.jugados).toEqual([
      expect.objectContaining({ id: jugado, resultado: 'G', marcadorPropio: 3, marcadorRival: 1 }),
    ]);
    expect(body.balance.ganados).toBe(1);
    expect(body.competencias).toEqual([{ id: null, nombre: 'Amistosos', partidos: 3 }]);

    const filtrado = await get(
      `/equipos/${sub11}/partidos?competenciaId=amistosos`,
      tokenAdmin,
    ).expect(200);
    expect((filtrado.body as { jugados: unknown[] }).jugados).toHaveLength(1);
    await get(`/equipos/${sub11}/partidos?competenciaId=otra`, tokenAdmin).expect(400);
  });

  it('la ficha completa trae figura, goles, tarjetas y plantel; el PDF sale igual que en el bot', async () => {
    const r = await get(`/equipos/${sub11}/partidos/${jugado}`, tokenAdmin).expect(200);
    const ficha = (
      r.body as {
        ficha: {
          figura: { jugadorId: string; destacadas: unknown[] } | null;
          goles: { propio: boolean }[];
          tarjetas: { tipo: string }[];
          plantel: { jugadorId: string }[];
        };
      }
    ).ficha;

    expect(ficha.figura?.jugadorId).toBe(pedro);
    expect(ficha.figura?.destacadas).toHaveLength(4);
    expect(ficha.goles.filter((g) => g.propio)).toHaveLength(3);
    expect(ficha.tarjetas).toEqual([expect.objectContaining({ tipo: 'amarilla' })]);
    expect(ficha.plantel.map((f) => f.jugadorId).sort()).toEqual([juan, pedro].sort());

    const pdf = await get(`/equipos/${sub11}/partidos/${jugado}/pdf`, tokenAdmin)
      .buffer(true)
      .expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('un pendiente no tiene ficha y un partido de otro equipo es 404', async () => {
    await get(`/equipos/${sub11}/partidos/${pendiente}`, tokenAdmin).expect(404);
    await get(`/equipos/${sub11}/partidos/${delSub13}`, tokenAdmin).expect(404);
    await get(`/equipos/${sub13}/partidos/${jugado}/pdf`, tokenAdmin).expect(404);
  });

  it('un entrenador solo ve sus equipos, también en el Inicio', async () => {
    await get(`/equipos/${sub11}/partidos`, tokenEntrenador13).expect(404);
    await get(`/equipos/${sub11}/partidos/${jugado}`, tokenEntrenador13).expect(404);

    const suyos = await get(`/academias/${academiaId}/partidos/proximos`, tokenEntrenador13).expect(
      200,
    );
    expect((suyos.body as { partidos: PartidoBody[] }).partidos.map((p) => p.id)).toEqual([
      delSub13,
    ]);
  });

  it('el Inicio de la academia: próximos de todos los equipos y últimos resultados', async () => {
    const prox = await get(`/academias/${academiaId}/partidos/proximos?dias=14`, tokenAdmin).expect(
      200,
    );
    expect((prox.body as { partidos: PartidoBody[] }).partidos.map((p) => p.id)).toEqual([
      delSub13,
      deTorneo,
      pendiente,
    ]);

    const cerca = await get(`/academias/${academiaId}/partidos/proximos?dias=1`, tokenAdmin).expect(
      200,
    );
    expect((cerca.body as { partidos: unknown[] }).partidos).toHaveLength(1);

    const rec = await get(`/academias/${academiaId}/partidos/recientes`, tokenAdmin).expect(200);
    expect((rec.body as { partidos: PartidoBody[] }).partidos.map((p) => p.id)).toEqual([jugado]);
    await get(`/academias/${academiaId}/partidos/proximos?dias=0`, tokenAdmin).expect(400);
  });

  it('el padre ve los partidos del equipo y una ficha sin nombres de otros niños', async () => {
    const [{ persona_id: juanPersona }] = await db.db.execute<{ persona_id: string }>(
      sql`select persona_id from jugadores where id = ${juan}`,
    );

    const lista = await get(`/familia/hijos/${juanPersona}/partidos`, tokenPadre).expect(200);
    const body = lista.body as { proximo: PartidoBody; jugados: PartidoBody[] };
    expect(body.proximo.id).toBe(deTorneo);
    expect(body.jugados.map((p) => p.id)).toEqual([jugado]);

    const r = await get(`/familia/hijos/${juanPersona}/partidos/${jugado}`, tokenPadre).expect(200);
    const ficha = (
      r.body as {
        ficha: { hijo: { goles: number; asistencias: number } | null; goles: { texto: string }[] };
      }
    ).ficha;
    expect(ficha.hijo).toEqual(expect.objectContaining({ goles: 1, asistencias: 1 }));
    expect(ficha.goles.filter((g) => g.texto === 'Gol del equipo')).toHaveLength(2);

    const texto = JSON.stringify(r.body);
    expect(texto).not.toContain('Pedro');
    expect(texto).not.toContain(pedro);

    await get(`/familia/hijos/${juanPersona}/partidos/${delSub13}`, tokenPadre).expect(404);
    await get(`/familia/hijos/${juanPersona}/partidos`, tokenOtroPadre).expect(404);
    await get(`/familia/hijos/${juanPersona}/partidos`, tokenAdmin).expect(403);
  });
});
