import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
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
import { torneoPlantillas, usuarios } from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { OrganizacionModule } from '../src/organizacion.module';

/**
 * Torneo desde una plantilla (paso 1): el torneo recuerda la plantilla para
 * que el paso 3 arranque con ella. Crearlo no escribe fases ni cuenta un uso.
 */
interface Torneo {
  id: string;
  plantillaId: string | null;
}

describe('Campeonatos: torneo desde una plantilla (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const usuariosCreados: string[] = [];

  let tricolorId: string;
  let tokenTricolor: string;
  let plantillaPropia: string;
  let plantillaAjena: string;

  const servidor = (): App => app.getHttpServer() as App;
  const enviar = (metodo: 'get' | 'post' | 'patch' | 'delete', ruta: string, cuerpo?: object) =>
    request(servidor())
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${tokenTricolor}`)
      .send(cuerpo);
  const torneo = (r: { body: unknown }): Torneo => r.body as Torneo;
  const detalle = async (id: string): Promise<Torneo> =>
    (
      (await enviar('get', `/torneos/${id}`).expect(200)).body as {
        torneo: Torneo;
      }
    ).torneo;
  const vecesUsada = async (id: string): Promise<number> => {
    const [p] = await db.db
      .select({ n: torneoPlantillas.vecesUsada })
      .from(torneoPlantillas)
      .where(eq(torneoPlantillas.id, id));
    return p.n;
  };
  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };
  const reglas = { inicio: 'grupos', tamGrupo: 4, pasan: 1, tercerPuesto: false };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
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

    const academias = app.get(AcademiasService);
    const equipos = app.get(EquiposService);
    const sesiones = app.get(SesionesService);
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
    const marta = await nuevoUsuario('PLINI Marta');
    const pedro = await nuevoUsuario('PLINI Pedro');
    tricolorId = (await academias.crear('PLINI Tricolor')).id;
    const halconesId = (await academias.crear('PLINI Halcones')).id;
    await equipos.crear(tricolorId, 'Tricolor Sub-11', formato, marta);
    await equipos.crear(halconesId, 'Halcones Sub-11', formato, pedro);
    tokenTricolor = (await sesiones.crear(marta, 'academia')).token;
    const tokenHalcones = (await sesiones.crear(pedro, 'academia')).token;

    plantillaPropia = (
      (
        await enviar('post', '/torneo-plantillas', {
          academiaId: tricolorId,
          nombre: 'Relámpago',
          config: reglas,
        }).expect(201)
      ).body as { id: string }
    ).id;
    plantillaAjena = (
      (
        await request(servidor())
          .post('/api/v1/torneo-plantillas')
          .set('Authorization', `Bearer ${tokenHalcones}`)
          .send({ academiaId: halconesId, nombre: 'Ajena', config: reglas })
          .expect(201)
      ).body as { id: string }
    ).id;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'PLINI %'`);
    await db.db.execute(sql`delete from academias where nombre like 'PLINI %'`);
    for (const id of usuariosCreados)
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    await app.close();
  });

  it('crea el torneo con la plantilla, sin contar un uso', async () => {
    const t = torneo(
      await enviar('post', '/torneos', {
        academiaId: tricolorId,
        nombre: 'PLINI Copa Uno',
        desdePlantillaId: plantillaPropia,
      }).expect(201),
    );
    expect(t.plantillaId).toBe(plantillaPropia);
    expect((await detalle(t.id)).plantillaId).toBe(plantillaPropia);
    expect(await vecesUsada(plantillaPropia)).toBe(0);
  });

  it('sin plantilla, el torneo queda sin ella', async () => {
    const t = torneo(
      await enviar('post', '/torneos', { academiaId: tricolorId, nombre: 'PLINI Copa Sin' }).expect(
        201,
      ),
    );
    expect(t.plantillaId).toBeNull();
  });

  it('rechaza la plantilla de otro dueño y los dos orígenes a la vez', async () => {
    await enviar('post', '/torneos', {
      academiaId: tricolorId,
      nombre: 'PLINI Copa Ajena',
      desdePlantillaId: plantillaAjena,
    }).expect(404);
    const previo = torneo(
      await enviar('post', '/torneos', {
        academiaId: tricolorId,
        nombre: 'PLINI Copa Base',
      }).expect(201),
    );
    await enviar('post', '/torneos', {
      academiaId: tricolorId,
      nombre: 'PLINI Copa Doble',
      desdeTorneoId: previo.id,
      desdePlantillaId: plantillaPropia,
    }).expect(400);
    await enviar('post', '/torneos', {
      academiaId: tricolorId,
      nombre: 'PLINI Copa Mala',
      desdePlantillaId: 'no-es-uuid',
    }).expect(400);
  });

  it('el PATCH cambia y quita la plantilla, nunca a una ajena', async () => {
    const t = torneo(
      await enviar('post', '/torneos', {
        academiaId: tricolorId,
        nombre: 'PLINI Copa Edita',
      }).expect(201),
    );
    const puesta = torneo(
      await enviar('patch', `/torneos/${t.id}`, { plantillaId: plantillaPropia }).expect(200),
    );
    expect(puesta.plantillaId).toBe(plantillaPropia);
    await enviar('patch', `/torneos/${t.id}`, { plantillaId: plantillaAjena }).expect(404);
    expect((await detalle(t.id)).plantillaId).toBe(plantillaPropia);
    // Otro cambio sin plantillaId no la toca.
    await enviar('patch', `/torneos/${t.id}`, { reglamento: 'Fair play' }).expect(200);
    expect((await detalle(t.id)).plantillaId).toBe(plantillaPropia);
    const quitada = torneo(
      await enviar('patch', `/torneos/${t.id}`, { plantillaId: null }).expect(200),
    );
    expect(quitada.plantillaId).toBeNull();
  });

  it('copiar un torneo con plantilla la hereda; borrarla deja los torneos sin ella', async () => {
    const otra = (
      (
        await enviar('post', '/torneo-plantillas', {
          academiaId: tricolorId,
          nombre: 'Para borrar',
          config: reglas,
        }).expect(201)
      ).body as { id: string }
    ).id;
    const origen = torneo(
      await enviar('post', '/torneos', {
        academiaId: tricolorId,
        nombre: 'PLINI Copa Origen',
        desdePlantillaId: otra,
      }).expect(201),
    );
    const copia = torneo(
      await enviar('post', '/torneos', {
        academiaId: tricolorId,
        nombre: 'PLINI Copa Copia',
        desdeTorneoId: origen.id,
      }).expect(201),
    );
    expect(copia.plantillaId).toBe(otra);

    await enviar('delete', `/torneo-plantillas/${otra}`).expect((r) => {
      expect([200, 204]).toContain(r.status);
    });
    expect((await detalle(origen.id)).plantillaId).toBeNull();
    expect((await detalle(copia.id)).plantillaId).toBeNull();
  });
});
