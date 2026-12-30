import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, sql } from 'drizzle-orm';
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
import {
  academias,
  torneoCategorias,
  torneoInscripciones,
  torneoInvitaciones,
  torneos,
  usuarios,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { OrganizacionModule } from '../src/organizacion.module';

/**
 * El aviso de invitaciones del panel: la academia invitada ve las
 * invitaciones de otros organizadores que aún debe responder y las que aceptó
 * sin elegir el equipo de Yako en alguna categoría. Nada más.
 */
interface Invitacion {
  id: string;
  estado: string;
  motivo: 'responder' | 'elegir_equipos';
  nombreEquipo: string;
  enlace: string;
  torneo: { id: string; nombre: string; organizador: string | null; fechaInicio: string | null };
  categorias: { nombre: string; equipo: string | null }[];
}

describe('Campeonatos: aviso de invitaciones de la academia (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const usuariosCreados: string[] = [];

  let tricolorId: string;
  let halconesId: string;
  let equipoA: string;
  let tokenTricolor: string;
  let tokenHalcones: string;

  const servidor = (): App => app.getHttpServer() as App;
  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
  const post = (ruta: string, token: string, cuerpo: object = {}) =>
    request(servidor()).post(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`).send(cuerpo);
  const cuerpo = <T>(r: { body: unknown }): T => r.body as T;
  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  /** Un torneo con Sub-11 y Sub-9 en el que el organizador invita a «Tricolor». */
  const torneoConInvitacion = async (
    token: string,
    organizadora: string,
    nombre: string,
    fechaInicio: string,
  ) => {
    const torneoId = cuerpo<{ id: string }>(
      await post('/torneos', token, { academiaId: organizadora, nombre, fechaInicio }).expect(201),
    ).id;
    const categoriaIds: string[] = [];
    for (const cat of ['Sub-11', 'Sub-9']) {
      categoriaIds.push(
        cuerpo<{ id: string }>(
          await post(`/torneos/${torneoId}/categorias`, token, { nombre: cat }).expect(201),
        ).id,
      );
    }
    await post(`/torneos/${torneoId}/invitaciones`, token, {
      equipos: [{ nombreEquipo: 'Tricolor', academiaId: tricolorId, categoriaIds }],
    }).expect(201);
    const [inv] = await db.db
      .select()
      .from(torneoInvitaciones)
      .where(eq(torneoInvitaciones.torneoId, torneoId));
    return { torneoId, invitacionId: inv.id, token: inv.token };
  };
  const vincular = async (invitacionId: string, categoria: string, equipoId: string) => {
    const [cat] = await db.db
      .select({ id: torneoCategorias.id })
      .from(torneoCategorias)
      .innerJoin(torneoInscripciones, eq(torneoInscripciones.categoriaId, torneoCategorias.id))
      .where(
        and(
          eq(torneoInscripciones.invitacionId, invitacionId),
          eq(torneoCategorias.nombre, categoria),
        ),
      );
    await db.db
      .update(torneoInscripciones)
      .set({ equipoId, estado: 'confirmada' })
      .where(
        and(
          eq(torneoInscripciones.invitacionId, invitacionId),
          eq(torneoInscripciones.categoriaId, cat.id),
        ),
      );
  };
  const aceptar = (invitacionId: string) =>
    db.db
      .update(torneoInvitaciones)
      .set({ estado: 'aceptada', respondidaEn: new Date() })
      .where(eq(torneoInvitaciones.id, invitacionId));
  const lista = async (token = tokenTricolor) =>
    cuerpo<{ invitaciones: Invitacion[] }>(
      await get(`/academias/${tricolorId}/torneos/invitaciones`, token).expect(200),
    ).invitaciones;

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
    const marta = await nuevoUsuario('INVAC Marta');
    const pedro = await nuevoUsuario('INVAC Pedro');

    tricolorId = (await academias.crear('INVAC Tricolor')).id;
    halconesId = (await academias.crear('INVAC Halcones')).id;
    equipoA = (await equipos.crear(tricolorId, 'Tricolor Sub-11', formato, marta)).id;
    await equipos.crear(halconesId, 'Halcones Sub-11', formato, pedro);
    tokenTricolor = (await sesiones.crear(marta, 'academia')).token;
    tokenHalcones = (await sesiones.crear(pedro, 'academia')).token;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'INVAC %'`);
    await db.db.execute(sql`delete from academias where nombre like 'INVAC %'`);
    for (const id of usuariosCreados)
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    await app.close();
  });

  it('sin invitaciones, la lista sale vacía', async () => {
    expect(await lista()).toEqual([]);
  });

  it('muestra solo lo que aún le pide algo a la academia, por fecha de inicio', async () => {
    // 1. Enviada: hay que responder.
    const uno = await torneoConInvitacion(
      tokenHalcones,
      halconesId,
      'INVAC Copa Uno',
      '2027-03-06',
    );
    // 2. Aceptada, con Sub-11 vinculada y Sub-9 sin equipo: falta elegir.
    const dos = await torneoConInvitacion(
      tokenHalcones,
      halconesId,
      'INVAC Copa Dos',
      '2027-02-06',
    );
    await aceptar(dos.invitacionId);
    await vincular(dos.invitacionId, 'Sub-11', equipoA);
    // 3. Aceptada con todo vinculado: no sale.
    const tres = await torneoConInvitacion(
      tokenHalcones,
      halconesId,
      'INVAC Copa Tres',
      '2027-01-09',
    );
    await aceptar(tres.invitacionId);
    await vincular(tres.invitacionId, 'Sub-11', equipoA);
    await db.db
      .update(torneoInscripciones)
      .set({ estado: 'no_participa' })
      .where(
        and(
          eq(torneoInscripciones.invitacionId, tres.invitacionId),
          sql`${torneoInscripciones.equipoId} is null`,
        ),
      );
    // 4. Rechazada: no sale.
    const cuatro = await torneoConInvitacion(
      tokenHalcones,
      halconesId,
      'INVAC Copa Cuatro',
      '2027-01-16',
    );
    await db.db
      .update(torneoInvitaciones)
      .set({ estado: 'rechazada' })
      .where(eq(torneoInvitaciones.id, cuatro.invitacionId));
    // 5. Torneo cancelado: no sale.
    const cinco = await torneoConInvitacion(
      tokenHalcones,
      halconesId,
      'INVAC Copa Cinco',
      '2027-01-23',
    );
    await db.db.update(torneos).set({ estado: 'cancelado' }).where(eq(torneos.id, cinco.torneoId));
    // 6. Torneo propio con su equipo solo como nombre: se maneja en el paso 2, no sale.
    await torneoConInvitacion(tokenTricolor, tricolorId, 'INVAC Copa Propia', '2027-01-02');

    const invitaciones = await lista();
    expect(invitaciones.map((i) => i.torneo.nombre)).toEqual(['INVAC Copa Dos', 'INVAC Copa Uno']);

    const [elegir, responder] = invitaciones;
    expect(elegir).toMatchObject({
      id: dos.invitacionId,
      estado: 'aceptada',
      motivo: 'elegir_equipos',
      nombreEquipo: 'Tricolor',
      torneo: { organizador: 'INVAC Halcones', fechaInicio: '2027-02-06' },
      categorias: [
        { nombre: 'Sub-11', equipo: 'Tricolor Sub-11' },
        { nombre: 'Sub-9', equipo: null },
      ],
    });
    expect(elegir.enlace.endsWith(`/torneos/invitacion/${dos.token}`)).toBe(true);
    expect(responder).toMatchObject({
      id: uno.invitacionId,
      estado: 'enviada',
      motivo: 'responder',
      categorias: [
        { nombre: 'Sub-11', equipo: null },
        { nombre: 'Sub-9', equipo: null },
      ],
    });

    // Leer el aviso no marca la invitación como vista: eso lo hace abrir el enlace.
    const [inv] = await db.db
      .select({ estado: torneoInvitaciones.estado })
      .from(torneoInvitaciones)
      .where(eq(torneoInvitaciones.id, uno.invitacionId));
    expect(inv.estado).toBe('enviada');
  });

  it('al elegir el equipo que faltaba, la invitación deja de salir', async () => {
    const [dos] = (await lista()).filter((i) => i.motivo === 'elegir_equipos');
    await vincular(dos.id, 'Sub-9', equipoA);
    expect((await lista()).map((i) => i.torneo.nombre)).toEqual(['INVAC Copa Uno']);
  });

  it('otra academia no ve las invitaciones ajenas', async () => {
    await get(`/academias/${tricolorId}/torneos/invitaciones`, tokenHalcones).expect(403);
    expect(
      cuerpo<{ invitaciones: Invitacion[] }>(
        await get(`/academias/${halconesId}/torneos/invitaciones`, tokenHalcones).expect(200),
      ).invitaciones,
    ).toEqual([]);
  });

  it('un equipo de familias no se puede invitar', async () => {
    const familia = await app.get(AcademiasService).crear('INVAC Tucanes');
    await db.db.update(academias).set({ tipo: 'familia' }).where(eq(academias.id, familia.id));
    const torneoId = cuerpo<{ id: string }>(
      await post('/torneos', tokenHalcones, {
        academiaId: halconesId,
        nombre: 'INVAC Copa Cuatro',
      }).expect(201),
    ).id;
    const { id: categoriaId } = cuerpo<{ id: string }>(
      await post(`/torneos/${torneoId}/categorias`, tokenHalcones, { nombre: 'Sub-9' }).expect(201),
    );
    await post(`/torneos/${torneoId}/invitaciones`, tokenHalcones, {
      equipos: [{ nombreEquipo: 'Tucanes', academiaId: familia.id, categoriaIds: [categoriaId] }],
    }).expect(404);
  });
});
