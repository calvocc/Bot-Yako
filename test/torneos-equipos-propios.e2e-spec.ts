import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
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
import { partidos, torneoInvitaciones, usuarios } from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { OrganizacionModule } from '../src/organizacion.module';

/**
 * La academia que organiza el torneo inscribe sus propios equipos de Yako:
 * entran vinculados y confirmados, sin invitación que responder. Y una
 * inscripción propia que quedó solo con el nombre (sin equipo) se vincula
 * después, aunque el calendario ya esté publicado, y el equipo recibe sus
 * partidos.
 */
interface Inscripcion {
  id: string;
  nombreEquipo: string;
  academiaId: string | null;
  equipoId: string | null;
  estado: string;
  invitacion: { id: string; estado: string } | null;
}

describe('Campeonatos: equipos de la academia organizadora (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const usuariosCreados: string[] = [];

  let academiaId: string;
  let halconesId: string;
  let equipoA: string;
  let equipoB: string;
  let equipoHalcones: string;
  let tokenAdmin: string;
  let tokenHalcones: string;
  let torneoId: string;
  let sub11: string;

  const servidor = (): App => app.getHttpServer() as App;
  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
  const enviar = (
    metodo: 'post' | 'put' | 'patch',
    ruta: string,
    token: string,
    cuerpo: object = {},
  ) =>
    request(servidor())
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);
  const cuerpo = <T>(r: { body: unknown }): T => r.body as T;
  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };
  const filasDe = (equipoId: string) =>
    db.db
      .select()
      .from(partidos)
      .where(and(eq(partidos.equipoId, equipoId), isNotNull(partidos.torneoPartidoId)));
  const inscripciones = async () =>
    (await get(`/torneos/${torneoId}/inscripciones`, tokenAdmin).expect(200)).body as Inscripcion[];
  const porNombre = async (nombre: string) =>
    (await inscripciones()).find((i) => i.nombreEquipo === nombre) as Inscripcion;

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
    const admin = await nuevoUsuario('PROP Marta');
    const halcones = await nuevoUsuario('PROP Pedro');

    academiaId = (await academias.crear('PROP Tricolor')).id;
    halconesId = (await academias.crear('PROP Halcones')).id;
    equipoA = (await equipos.crear(academiaId, 'Tricolor 2015 Azul', formato, admin)).id;
    equipoB = (await equipos.crear(academiaId, 'Tricolor 2015 Blanco', formato, admin)).id;
    equipoHalcones = (await equipos.crear(halconesId, 'Halcones 2015', formato, halcones)).id;
    tokenAdmin = (await sesiones.crear(admin, 'academia')).token;
    tokenHalcones = (await sesiones.crear(halcones, 'academia')).token;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'PROP %'`);
    await db.db.execute(sql`delete from academias where nombre like 'PROP %'`);
    for (const id of usuariosCreados)
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    await app.close();
  });

  it('un equipo propio entra vinculado y confirmado, sin invitación que responder', async () => {
    torneoId = cuerpo<{ id: string }>(
      await enviar('post', '/torneos', tokenAdmin, {
        academiaId,
        nombre: 'PROP Copa Test',
        fechaInicio: '2027-02-13',
        fechaFin: '2027-04-03',
      }).expect(201),
    ).id;
    await enviar('post', `/torneos/${torneoId}/sedes-canchas`, tokenAdmin, {
      sede: 'Sede Norte',
      canchas: ['Cancha 1'],
    }).expect(201);
    sub11 = cuerpo<{ id: string }>(
      await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
        nombre: 'Sub-11',
      }).expect(201),
    ).id;

    // Un equipo de otra academia no entra como propio.
    await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenAdmin, {
      equipos: [{ nombreEquipo: 'X', equipoId: equipoHalcones, categoriaIds: [sub11] }],
    }).expect(404);

    await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenAdmin, {
      equipos: [
        { nombreEquipo: 'Tricolor 2015 Azul', equipoId: equipoA, categoriaIds: [sub11] },
        // Como se hacía antes: solo el nombre y la academia, sin equipo.
        { nombreEquipo: 'Tricolor Blanco', academiaId, categoriaIds: [sub11] },
        { nombreEquipo: 'Halcones', academiaId: halconesId, categoriaIds: [sub11] },
        { nombreEquipo: 'Pumas', categoriaIds: [sub11] },
      ],
    }).expect(201);

    const azul = await porNombre('Tricolor 2015 Azul');
    expect(azul).toMatchObject({ academiaId, equipoId: equipoA, estado: 'confirmada' });
    expect(azul.invitacion?.estado).toBe('aceptada');
    const blanco = await porNombre('Tricolor Blanco');
    expect(blanco).toMatchObject({ academiaId, equipoId: null, estado: 'pendiente' });

    // El mismo equipo dos veces en la categoría: 409.
    await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenAdmin, {
      equipos: [{ nombreEquipo: 'Otra vez', equipoId: equipoA, categoriaIds: [sub11] }],
    }).expect(409);
    expect((await inscripciones()).filter((i) => i.nombreEquipo === 'Otra vez')).toHaveLength(0);

    for (const i of await inscripciones()) {
      if (i.estado !== 'confirmada') {
        await enviar('patch', `/torneos/${torneoId}/inscripciones/${i.id}`, tokenAdmin, {
          estado: 'confirmada',
        }).expect(200);
      }
    }
  });

  it('al publicar, solo el equipo vinculado recibe sus partidos', async () => {
    await enviar('put', `/torneos/${torneoId}/categorias/${sub11}/fases`, tokenAdmin, {
      formato: { inicio: 'grupos', grupos: 1, pasan: 2 },
    }).expect(200);
    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
      disponibilidad: [{ dia: 'sabado', desde: '08:00', hasta: '12:00' }],
    }).expect(200);
    const r = await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin).expect(
      200,
    );
    // 4 equipos, liga a una vuelta: cada uno juega 3. Solo Azul está vinculado.
    expect(cuerpo<{ filasDeEquipos: number }>(r).filasDeEquipos).toBe(3);
    expect(await filasDe(equipoA)).toHaveLength(3);
    expect(await filasDe(equipoB)).toHaveLength(0);
  });

  it('vincular después un equipo propio le lleva los partidos ya publicados', async () => {
    const blanco = await porNombre('Tricolor Blanco');
    const halcones = await porNombre('Halcones');
    const ruta = (id: string) => `/torneos/${torneoId}/inscripciones/${id}/equipo`;

    // Otra academia no puede, ni con su sesión ni con un equipo ajeno.
    await enviar('put', ruta(blanco.id), tokenHalcones, { equipoId: equipoHalcones }).expect(404);
    await enviar('put', ruta(blanco.id), tokenAdmin, { equipoId: equipoHalcones }).expect(404);
    // La inscripción de otra academia no se toma.
    await enviar('put', ruta(halcones.id), tokenAdmin, { equipoId: equipoB }).expect(404);
    // Un equipo que ya juega en la categoría: 409.
    await enviar('put', ruta(blanco.id), tokenAdmin, { equipoId: equipoA }).expect(409);

    const v = await enviar('put', ruta(blanco.id), tokenAdmin, { equipoId: equipoB }).expect(200);
    expect(v.body).toMatchObject({ equipoId: equipoB, partidosCreados: 3 });
    const filas = await filasDe(equipoB);
    expect(filas).toHaveLength(3);
    expect(filas.every((f) => f.estado === 'pendiente' && f.competenciaId)).toBe(true);
    expect(filas.map((f) => f.rival).sort()).toEqual(['Halcones', 'Pumas', 'Tricolor 2015 Azul']);
    // El rival de Azul también queda enlazado al equipo de Yako.
    const deAzul = await filasDe(equipoA);
    expect(deAzul.find((f) => f.rival === 'Tricolor Blanco')?.equipoRivalId).toBe(equipoB);

    const despues = await porNombre('Tricolor Blanco');
    expect(despues).toMatchObject({ equipoId: equipoB, estado: 'confirmada' });
    const [inv] = await db.db
      .select()
      .from(torneoInvitaciones)
      .where(eq(torneoInvitaciones.id, despues.invitacion?.id as string));
    expect(inv.estado).toBe('aceptada');

    // Repetir no duplica nada; cambiarlo por otro equipo, sí es un error.
    const otra = await enviar('put', ruta(blanco.id), tokenAdmin, { equipoId: equipoB }).expect(
      200,
    );
    expect(cuerpo<{ partidosCreados: number }>(otra).partidosCreados).toBe(0);
    expect(await filasDe(equipoB)).toHaveLength(3);
    await enviar('put', ruta(blanco.id), tokenAdmin, { equipoId: equipoA }).expect(409);
  });
});
