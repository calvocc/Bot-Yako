import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import type { AvisoStaffVista } from '../src/api/avisos-staff.service';
import { SesionesService } from '../src/api/sesiones.service';
import { CobrosModule } from '../src/cobros.module';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { competencias, partidos, usuarios } from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosHandler } from '../src/partidos/partidos.handler';
import { PartidosService } from '../src/partidos/partidos.service';

/**
 * Campeonatos, paso 4 (entrega 4A-2): la academia invitada elige con qué
 * equipos juega, se arma el formato, se genera el calendario, se mueve un
 * partido, se publica y cada equipo de Yako recibe sus partidos.
 */
interface Lado {
  id: string | null;
  nombre: string;
}
interface PartidoR {
  id: string;
  etapa: string;
  fecha: string | null;
  hora: string | null;
  cancha: { id: string } | null;
  local: Lado;
  visitante: Lado;
  estado: string;
  publicado: boolean;
}
interface CalendarioR {
  partidos: PartidoR[];
  sinProgramar: PartidoR[];
  choques: { tipo: string; partidos: string[] }[];
  canchas: { id: string }[];
  dias: string[];
}
interface Cuerpo {
  id: string;
  enlace: string;
  nombreEquipo: string;
  equipos: { id: string; nombre: string }[];
  categorias: { id: string; inscripciones: { id: string; nombre: string; equipoId: string }[] }[];
  partido: PartidoR;
  choques: { tipo: string }[];
  filasDeEquipos: number;
}

describe('Campeonatos: calendario (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const usuariosCreados: string[] = [];

  let academiaId: string;
  let halconesId: string;
  let equipoSemillas: string;
  let equipoA: string;
  let equipoB: string;
  let tokenAdmin: string;
  let usuarioHalcones: string;
  let tokenHalcones: string;
  let tokenExtrano: string;
  let torneoId: string;
  let sub11: string;
  let tokenInvHalcones: string;
  let tokenInvSemillas: string;

  const servidor = (): App => app.getHttpServer() as App;
  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
  const enviar = (
    metodo: 'post' | 'put' | 'patch' | 'delete',
    ruta: string,
    token: string,
    cuerpo: object = {},
  ) =>
    request(servidor())
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);
  const b = (r: { body: unknown }): Cuerpo => r.body as Cuerpo;
  const avisosDe = async (deAcademia: string, token: string) =>
    (
      (await get(`/academias/${deAcademia}/avisos`, token).expect(200)).body as {
        avisos: AvisoStaffVista[];
      }
    ).avisos;
  const cal = (r: { body: unknown }): CalendarioR => r.body as CalendarioR;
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
  const SABADOS = [{ dia: 'sabado', desde: '08:00', hasta: '12:00' }];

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
    const admin = await nuevoUsuario('CAL Marta');
    const halcones = await nuevoUsuario('CAL Pedro');
    usuarioHalcones = halcones;
    const extrano = await nuevoUsuario('CAL Extraño');

    academiaId = (await academias.crear('CAL Semillas')).id;
    halconesId = (await academias.crear('CAL Halcones')).id;
    equipoSemillas = (await equipos.crear(academiaId, 'Semillas 2015', formato, admin)).id;
    equipoA = (await equipos.crear(halconesId, 'Halcones 2015', formato, halcones)).id;
    equipoB = (await equipos.crear(halconesId, 'Halcones 2015 B', formato, halcones)).id;
    tokenAdmin = (await sesiones.crear(admin, 'academia')).token;
    tokenHalcones = (await sesiones.crear(halcones, 'academia')).token;
    tokenExtrano = (await sesiones.crear(extrano, 'academia')).token;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'CAL %'`);
    await db.db.execute(sql`delete from academias where nombre like 'CAL %'`);
    for (const id of usuariosCreados)
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    await app.close();
  });

  it('arma el torneo, invita y la academia elige con qué equipos juega', async () => {
    torneoId = b(
      await enviar('post', '/torneos', tokenAdmin, {
        academiaId,
        nombre: 'CAL Copa Sabatina',
        fechaInicio: '2027-02-13',
        fechaFin: '2027-04-03',
      }).expect(201),
    ).id;
    await enviar('post', `/torneos/${torneoId}/sedes-canchas`, tokenAdmin, {
      sede: 'Unidad Norte',
      canchas: ['Cancha 1', 'Cancha 2'],
    }).expect(201);
    sub11 = b(
      await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
        nombre: 'Sub-11',
      }).expect(201),
    ).id;
    const inv = await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenAdmin, {
      equipos: [
        { nombreEquipo: 'Halcones', academiaId: halconesId, categoriaIds: [sub11] },
        { nombreEquipo: 'Semillas', academiaId, categoriaIds: [sub11] },
        { nombreEquipo: 'Pumas', categoriaIds: [sub11] },
        { nombreEquipo: 'Tigres', categoriaIds: [sub11] },
      ],
    }).expect(201);
    const lista = inv.body as Cuerpo[];
    tokenInvHalcones = lista[0].enlace.split('/').pop() as string;
    tokenInvSemillas = lista[1].enlace.split('/').pop() as string;

    // Sin sesión, con otra academia o sin academia: no.
    await request(servidor())
      .get(`/api/v1/torneo-invitaciones/${tokenInvHalcones}/equipos`)
      .expect(401);
    await get(`/torneo-invitaciones/${tokenInvHalcones}/equipos`, tokenExtrano).expect(403);
    await get(`/torneo-invitaciones/${tokenInvHalcones}/equipos`, tokenAdmin).expect(403);

    const ver = await get(`/torneo-invitaciones/${tokenInvHalcones}/equipos`, tokenHalcones).expect(
      200,
    );
    expect(
      b(ver)
        .equipos.map((e) => e.nombre)
        .sort(),
    ).toEqual(['Halcones 2015', 'Halcones 2015 B']);

    // Un equipo de otra academia no se puede elegir.
    await enviar('post', `/torneo-invitaciones/${tokenInvHalcones}/equipos`, tokenHalcones, {
      categorias: [{ categoriaId: sub11, equipos: [{ equipoId: equipoSemillas, nombre: 'X' }] }],
    }).expect(404);

    const r = await enviar(
      'post',
      `/torneo-invitaciones/${tokenInvHalcones}/equipos`,
      tokenHalcones,
      {
        categorias: [
          {
            categoriaId: sub11,
            equipos: [
              { equipoId: equipoA, nombre: 'Halcones 2015-A' },
              { equipoId: equipoB, nombre: 'Halcones 2015-B' },
            ],
          },
        ],
      },
    ).expect(200);
    expect(b(r).categorias[0].inscripciones.map((i) => [i.nombre, i.equipoId])).toEqual([
      ['Halcones 2015-A', equipoA],
      ['Halcones 2015-B', equipoB],
    ]);
    // Reordenar los equipos ya vinculados no dispara 409 por el índice único.
    await enviar('post', `/torneo-invitaciones/${tokenInvHalcones}/equipos`, tokenHalcones, {
      categorias: [
        {
          categoriaId: sub11,
          equipos: [
            { equipoId: equipoB, nombre: 'Halcones 2015-B' },
            { equipoId: equipoA, nombre: 'Halcones 2015-A' },
          ],
        },
      ],
    }).expect(200);
    // El mismo equipo dos veces en la categoría: 409.
    await enviar('post', `/torneo-invitaciones/${tokenInvHalcones}/equipos`, tokenHalcones, {
      categorias: [
        {
          categoriaId: sub11,
          equipos: [
            { equipoId: equipoA, nombre: 'Dup 1' },
            { equipoId: equipoA, nombre: 'Dup 2' },
          ],
        },
      ],
    }).expect(409);
    await enviar('post', `/torneo-invitaciones/${tokenInvSemillas}/equipos`, tokenAdmin, {
      categorias: [
        { categoriaId: sub11, equipos: [{ equipoId: equipoSemillas, nombre: 'Semillas' }] },
      ],
    }).expect(200);

    const inscritas = (await get(`/torneos/${torneoId}/inscripciones`, tokenAdmin).expect(200))
      .body as Cuerpo[];
    expect(inscritas.map((i) => i.nombreEquipo).sort()).toEqual([
      'Halcones 2015-A',
      'Halcones 2015-B',
      'Pumas',
      'Semillas',
      'Tigres',
    ]);
    for (const i of inscritas) {
      await enviar('patch', `/torneos/${torneoId}/inscripciones/${i.id}`, tokenAdmin, {
        estado: 'confirmada',
      }).expect(200);
    }
  });

  it('genera el calendario: sin disponibilidad todo queda sin programar', async () => {
    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin).expect(400); // sin formato
    await enviar('put', `/torneos/${torneoId}/categorias/${sub11}/fases`, tokenAdmin, {
      formato: { inicio: 'grupos', grupos: 1, pasan: 2 },
    }).expect(200);

    const r = cal(
      await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin).expect(200),
    );
    // 5 equipos: 10 de liga y la final.
    expect(r.partidos).toHaveLength(0);
    expect(r.sinProgramar).toHaveLength(11);
  });

  it('con disponibilidad, reparte una fecha por sábado y la final con etiquetas', async () => {
    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
      disponibilidad: [{ dia: 'feriado', desde: '08:00', hasta: '12:00' }],
    }).expect(400);
    const r = cal(
      await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
        disponibilidad: SABADOS,
      }).expect(200),
    );
    expect(r.sinProgramar).toHaveLength(0);
    expect(r.partidos).toHaveLength(11);
    expect(r.dias).toEqual([
      '2027-02-13',
      '2027-02-20',
      '2027-02-27',
      '2027-03-06',
      '2027-03-13',
      '2027-03-20',
    ]);
    expect(r.choques).toEqual([]);
    const final = r.partidos.find((p) => p.etapa === 'Final') as PartidoR;
    expect(final.local).toEqual({ id: null, nombre: '1.º de la tabla' });
    expect(final.fecha).toBe('2027-03-20');
    expect(r.partidos.every((p) => !p.publicado)).toBe(true);
  });

  it('mover un partido encima de otro muestra los choques', async () => {
    const r = cal(
      await get(`/torneos/${torneoId}/calendario?fecha=2027-02-13`, tokenAdmin).expect(200),
    );
    const [a, otro] = r.partidos;
    const m = await enviar('patch', `/torneos/${torneoId}/partidos/${otro.id}`, tokenAdmin, {
      fecha: a.fecha,
      hora: a.hora,
      canchaId: a.cancha?.id,
    }).expect(200);
    expect(b(m).choques.map((c) => c.tipo)).toContain('cancha');
    await enviar('patch', `/torneos/${torneoId}/partidos/${otro.id}`, tokenAdmin, {
      fecha: '2027-02-13',
      hora: '09:00',
    }).expect(400);
    await enviar('patch', `/torneos/${torneoId}/partidos/${otro.id}`, tokenAdmin, {
      fecha: '2028-01-01',
      hora: '09:00',
      canchaId: a.cancha?.id,
    }).expect(400);
    // Lo devuelve a su lugar.
    await enviar('patch', `/torneos/${torneoId}/partidos/${otro.id}`, tokenAdmin, {
      fecha: otro.fecha,
      hora: otro.hora,
      canchaId: otro.cancha?.id,
    }).expect(200);
    await get(`/torneos/${torneoId}/calendario`, tokenExtrano).expect(404);
  });

  it('publicar crea las filas de cada equipo de Yako', async () => {
    expect(await filasDe(equipoA)).toHaveLength(0);
    // Categoría ajena al torneo: 404.
    await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin, {
      categoriaIds: ['00000000-0000-4000-8000-000000000001'],
    }).expect(404);
    const r = await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin).expect(
      200,
    );
    // El torneo pasa a en_curso al publicar el calendario.
    const det = (await get(`/torneos/${torneoId}`, tokenAdmin).expect(200)).body as {
      torneo: { estado: string };
    };
    expect(det.torneo.estado).toBe('en_curso');
    // Cada equipo de Yako juega 4 partidos de liga: 3 equipos × 4 filas.
    expect(b(r).filasDeEquipos).toBe(12);

    const filasA = await filasDe(equipoA);
    expect(filasA).toHaveLength(4);
    const contraB = filasA.find((f) => f.rival === 'Halcones 2015-B');
    expect(contraB?.equipoRivalId).toBe(equipoB);
    expect(filasA.find((f) => f.rival === 'Pumas')?.equipoRivalId).toBeNull();
    expect(filasA.every((f) => f.cantidadTiempos === 2 && f.minutosPorTiempo === 20)).toBe(true);
    const [comp] = await db.db
      .select()
      .from(competencias)
      .where(eq(competencias.id, filasA[0].competenciaId as string));
    expect(comp).toMatchObject({ academiaId: halconesId, nombre: 'CAL Copa Sabatina' });

    const c = cal(await get(`/torneos/${torneoId}/calendario`, tokenAdmin).expect(200));
    expect(c.partidos.every((p) => p.publicado)).toBe(true);
    expect(c.partidos.filter((p) => p.estado === 'programado')).toHaveLength(10);

    // Los de torneo futuros no aparecen en /cargar.
    const abiertos = await app.get(PartidosService).abiertosDe(equipoA);
    expect(abiertos).toHaveLength(0);

    // /torneo en el bot: los próximos, con hora, cancha y etapa.
    const bot = await app.get(PartidosHandler, { strict: false }).torneo(usuarioHalcones);
    expect(bot.texto).toContain('🏆 CAL Copa Sabatina');
    expect(bot.texto).toContain('Próximos');
    expect(bot.texto).toContain('Tabla · Fecha');
    expect(bot.texto).toContain('Unidad Norte, Cancha');

    // El personal de cada equipo lo ve en sus avisos; quien publicó, no.
    const salio = (await avisosDe(halconesId, tokenHalcones)).filter(
      (a) => a.tipo === 'torneo_calendario',
    );
    expect(salio).toHaveLength(2);
    expect(salio[0].titulo).toBe('Salió el calendario de CAL Copa Sabatina');
    expect(salio.map((a) => a.texto)).toContainEqual(
      expect.stringMatching(
        /^Halcones 2015: 4 partidos\. El primero es contra .+, el sábado .+\.$/,
      ),
    );
    expect(await avisosDe(academiaId, tokenAdmin)).toEqual([]);

    // Regenerar después de publicar: 409.
    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin).expect(409);
  });

  it('mover un partido publicado actualiza la fila del equipo', async () => {
    const [fila] = await filasDe(equipoA);
    const c = cal(await get(`/torneos/${torneoId}/calendario`, tokenAdmin).expect(200));
    const tp = c.partidos.find((p) => p.id === fila.torneoPartidoId) as PartidoR;
    await enviar('patch', `/torneos/${torneoId}/partidos/${tp.id}`, tokenAdmin, {
      fecha: '2027-04-03',
      hora: '11:00',
      canchaId: tp.cancha?.id,
    }).expect(200);
    const [movida] = await db.db.select().from(partidos).where(eq(partidos.id, fila.id));
    expect(movida.fecha).toBe('2027-04-03');
    const cambios = async () =>
      (await avisosDe(halconesId, tokenHalcones)).filter((a) => a.tipo === 'torneo_cambio');
    expect(await cambios()).toContainEqual(
      expect.objectContaining({
        nuevo: true,
        texto: expect.stringMatching(
          /: ahora es el sábado 3 de abril a las 11:00 a\. m\., en Unidad Norte, Cancha/,
        ) as string,
        destino: expect.objectContaining({ equipoId: equipoA, partidoId: fila.id }) as object,
      }),
    );
    const cuantos = (await cambios()).length;

    // Sin programar: la fila pendiente se borra.
    await enviar('patch', `/torneos/${torneoId}/partidos/${tp.id}`, tokenAdmin, {
      fecha: null,
      hora: null,
      canchaId: null,
    }).expect(200);
    expect(await db.db.select().from(partidos).where(eq(partidos.id, fila.id))).toHaveLength(0);
    // El equipo se entera de que quedó sin fecha.
    expect(await cambios()).toContainEqual(
      expect.objectContaining({
        nuevo: true,
        texto: expect.stringContaining('ahora no tiene fecha todavía') as string,
        destino: expect.objectContaining({ equipoId: equipoA, partidoId: null }) as object,
      }),
    );
    // Y vuelve al reprogramarlo.
    await enviar('patch', `/torneos/${torneoId}/partidos/${tp.id}`, tokenAdmin, {
      fecha: '2027-04-03',
      hora: '11:00',
      canchaId: tp.cancha?.id,
    }).expect(200);
    expect(await filasDe(equipoA)).toHaveLength(4);
    // Moverlo otra vez no acumula avisos del mismo partido.
    expect(await cambios()).toHaveLength(cuantos);

    // Si la fila de un equipo ya pasó a en_progreso, no deja mover el partido (409).
    const [recreada] = await db.db
      .select()
      .from(partidos)
      .where(and(eq(partidos.equipoId, equipoA), eq(partidos.torneoPartidoId, tp.id)));
    await db.db.update(partidos).set({ estado: 'en_progreso' }).where(eq(partidos.id, recreada.id));
    await enviar('patch', `/torneos/${torneoId}/partidos/${tp.id}`, tokenAdmin, {
      fecha: '2027-04-03',
      hora: '10:00',
      canchaId: tp.cancha?.id,
    }).expect(409);
    await db.db.update(partidos).set({ estado: 'pendiente' }).where(eq(partidos.id, recreada.id));
  });
});
