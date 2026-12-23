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
import { EventosDominioModule } from '../src/core/eventos-dominio/eventos-dominio.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import {
  equipos,
  eventos,
  jugadores,
  partidos,
  torneoPartidos,
  torneoPlanillas,
  usuarios,
  usuariosTorneos,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';
import { PartidosService } from '../src/partidos/partidos.service';

/**
 * Entrega 4A-3 (e2e): cierre de partido -> planillas -> cola de aprobación ->
 * aprobación concurrente (FOR UPDATE) -> reclamo (48h) -> walkover -> tabla,
 * goleadores, valla y figura.
 */
describe('Campeonatos: planillas, aprobación y tabla (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const usuariosCreados: string[] = [];

  let academiaOrg: string;
  let academiaInv: string;
  let equipoOrg: string;
  let equipoInv: string;
  let jugadorGoleador: string;
  let usuarioAdmin: string;
  let usuarioInv: string;
  let tokenAdmin: string;
  let tokenInv: string;
  let tokenExtrano: string;
  let tokenPlanillero: string;
  let cancha1Id: string;
  let cancha2Id: string;
  let partido2CanchaId: string | null;
  let torneoId: string;
  let sub11: string;
  let partido1Id: string;
  let partido2Id: string;
  let partido3Id: string;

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
        EventosDominioModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        FacturacionModule,
        CobrosModule,
        PartidosModule,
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
    const fmt = { cantidadTiempos: 2, minutosPorTiempo: 20 };

    usuarioAdmin = await nuevoUsuario('RES Marta');
    usuarioInv = await nuevoUsuario('RES Pedro');
    const extrano = await nuevoUsuario('RES Extraño');
    const planillero = await nuevoUsuario('RES Planillero');

    academiaOrg = (await academias.crear('RES Semillas')).id;
    academiaInv = (await academias.crear('RES Halcones')).id;
    equipoOrg = (await equipos.crear(academiaOrg, 'Semillas 2015', fmt, usuarioAdmin)).id;
    equipoInv = (await equipos.crear(academiaInv, 'Halcones 2015', fmt, usuarioInv)).id;

    const [jug] = await db.db
      .insert(jugadores)
      .values({ equipoId: equipoOrg, nombre: 'Samuel Rodríguez', posicion: 'delantero' })
      .returning({ id: jugadores.id });
    jugadorGoleador = jug.id;
    await db.db
      .insert(jugadores)
      .values({ equipoId: equipoOrg, nombre: 'Tomás Vargas', posicion: 'arquero' });

    tokenAdmin = (await sesiones.crear(usuarioAdmin, 'academia')).token;
    tokenInv = (await sesiones.crear(usuarioInv, 'academia')).token;
    tokenExtrano = (await sesiones.crear(extrano, 'academia')).token;
    tokenPlanillero = (await sesiones.crear(planillero, 'academia')).token;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'RES %'`);
    await db.db.execute(sql`delete from academias where nombre like 'RES %'`);
    for (const id of usuariosCreados) {
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    }
    await app.close();
  });

  it('arma el torneo, vincula equipos, genera y publica el calendario', async () => {
    torneoId = (
      (
        await enviar('post', '/torneos', tokenAdmin, {
          academiaId: academiaOrg,
          nombre: 'RES Copa Resultados',
          fechaInicio: '2027-03-06',
          fechaFin: '2027-04-10',
        }).expect(201)
      ).body as { id: string }
    ).id;

    const canchasCreadas = (
      await enviar('post', `/torneos/${torneoId}/sedes-canchas`, tokenAdmin, {
        sede: 'Sede Norte',
        canchas: ['Cancha 1', 'Cancha 2'],
      }).expect(201)
    ).body as { id: string }[];
    cancha1Id = canchasCreadas[0].id;
    cancha2Id = canchasCreadas[1].id;

    sub11 = (
      (
        await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
          nombre: 'Sub-11',
        }).expect(201)
      ).body as { id: string }
    ).id;

    const invs = (
      await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenAdmin, {
        equipos: [
          { nombreEquipo: 'Semillas', academiaId: academiaOrg, categoriaIds: [sub11] },
          { nombreEquipo: 'Halcones', academiaId: academiaInv, categoriaIds: [sub11] },
          { nombreEquipo: 'Pumas', categoriaIds: [sub11] },
          { nombreEquipo: 'Tigres', categoriaIds: [sub11] },
        ],
      }).expect(201)
    ).body as { enlace: string }[];

    const tkOrg = invs[0].enlace.split('/').pop() as string;
    const tkInv = invs[1].enlace.split('/').pop() as string;

    await enviar('post', `/torneo-invitaciones/${tkOrg}/equipos`, tokenAdmin, {
      categorias: [{ categoriaId: sub11, equipos: [{ equipoId: equipoOrg, nombre: 'Semillas' }] }],
    }).expect(200);
    await enviar('post', `/torneo-invitaciones/${tkInv}/equipos`, tokenInv, {
      categorias: [{ categoriaId: sub11, equipos: [{ equipoId: equipoInv, nombre: 'Halcones' }] }],
    }).expect(200);

    const inscs = (await get(`/torneos/${torneoId}/inscripciones`, tokenAdmin).expect(200))
      .body as { id: string }[];
    for (const i of inscs) {
      await enviar('patch', `/torneos/${torneoId}/inscripciones/${i.id}`, tokenAdmin, {
        estado: 'confirmada',
      }).expect(200);
    }

    await enviar('put', `/torneos/${torneoId}/categorias/${sub11}/fases`, tokenAdmin, {
      formato: { inicio: 'grupos', grupos: 1, pasan: 2 },
    }).expect(200);

    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
      disponibilidad: [{ dia: 'sabado', desde: '08:00', hasta: '12:00' }],
    }).expect(200);

    await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin).expect(200);

    const cal = (await get(`/torneos/${torneoId}/calendario`, tokenAdmin).expect(200)).body as {
      partidos: {
        id: string;
        cancha: { id: string } | null;
        local: { nombre: string };
        visitante: { nombre: string };
      }[];
    };
    const semillasVsHalcones = cal.partidos.find(
      (p) =>
        (p.local.nombre === 'Semillas' && p.visitante.nombre === 'Halcones') ||
        (p.local.nombre === 'Halcones' && p.visitante.nombre === 'Semillas'),
    );
    expect(semillasVsHalcones).toBeDefined();
    partido1Id = semillasVsHalcones!.id;
    const otros = cal.partidos.filter((p) => p.id !== partido1Id);
    partido2Id = otros[0].id;
    partido2CanchaId = otros[0].cancha?.id ?? null;
    partido3Id = otros[1].id;
  });

  it('al cerrar planillas de ambos equipos queda por aprobar y la tabla no cambia hasta aprobar', async () => {
    const partidosService = app.get(PartidosService);
    const filasP1 = await db.db
      .select()
      .from(partidos)
      .where(and(eq(partidos.torneoPartidoId, partido1Id), isNotNull(partidos.torneoPartidoId)));
    expect(filasP1).toHaveLength(2);

    const filaOrg = filasP1.find((f) => f.equipoId === equipoOrg)!;
    const filaInv = filasP1.find((f) => f.equipoId === equipoInv)!;

    // Registrar 2 goles de Samuel Rodríguez en el partido de Semillas.
    await db.db.insert(eventos).values([
      {
        partidoId: filaOrg.id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: jugadorGoleador,
        origen: 'post_partido',
        reportadoPor: usuarioAdmin,
      },
      {
        partidoId: filaOrg.id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: jugadorGoleador,
        origen: 'post_partido',
        reportadoPor: usuarioAdmin,
      },
    ]);

    // Ambos equipos cierran con marcador coincidente (Semillas 2-1 Halcones).
    await partidosService.cerrar(filaOrg.id, usuarioAdmin, { propio: 2, rival: 1 });
    await partidosService.cerrar(filaInv.id, usuarioInv, { propio: 1, rival: 2 });

    // Aunque coincidan, sigue por_aprobar y la tabla sigue en 0 PJ.
    const cola = (await get(`/torneos/${torneoId}/por-aprobar`, tokenAdmin).expect(200)).body as {
      porAprobar: number;
      partidos: {
        id: string;
        estado: string;
        planillas: { fuente: string }[];
        comparacion: { estado: string };
      }[];
    };
    expect(cola.porAprobar).toBe(1);
    const item = cola.partidos.find((p) => p.id === partido1Id)!;
    expect(item.planillas).toHaveLength(2);
    expect(item.comparacion.estado).toBe('coinciden');

    const tablaAntes = (await get(`/torneos/${torneoId}/tabla`, tokenAdmin).expect(200)).body as {
      categorias: { grupos: { filas: { pj: number }[] }[] }[];
    };
    expect(tablaAntes.categorias[0].grupos[0].filas.every((f) => f.pj === 0)).toBe(true);

    // Dos aprobaciones al mismo tiempo: exactamente una pasa (200) y la otra recibe 409.
    const fuenteOrg = item.planillas[0].fuente;
    const [r1, r2] = await Promise.all([
      enviar('post', `/torneo-partidos/${partido1Id}/aprobar`, tokenAdmin, { fuente: fuenteOrg }),
      enviar('post', `/torneo-partidos/${partido1Id}/aprobar`, tokenAdmin, { fuente: fuenteOrg }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);

    // El equipo que jugó recibe el resultado oficial, una sola vez.
    const [{ academiaId: academiaInv }] = await db.db
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, equipoInv));
    const avisos = async () =>
      (
        (await get(`/academias/${academiaInv}/avisos`, tokenInv).expect(200)).body as {
          avisos: { tipo: string; texto: string }[];
        }
      ).avisos.filter((a) => a.tipo === 'torneo_resultado');
    expect(await avisos()).toMatchObject([
      { texto: 'Resultado oficial.', marcador: { propio: 1, rival: 2 } },
    ]);

    // Ahora sí cuenta en tabla, goleadores y valla (accesible para participante, 404 para extraño).
    await get(`/torneos/${torneoId}/tabla`, tokenExtrano).expect(404);
    const tablaDespues = (await get(`/torneos/${torneoId}/tabla`, tokenInv).expect(200)).body as {
      categorias: { grupos: { filas: { nombre: string; pj: number; pts: number }[] }[] }[];
    };
    const filaSemillas = tablaDespues.categorias[0].grupos[0].filas.find(
      (f) => f.nombre === 'Semillas',
    );
    expect(filaSemillas).toMatchObject({ pj: 1, pts: 3 });

    const gols = (await get(`/torneos/${torneoId}/goleadores`, tokenInv).expect(200)).body as {
      categorias: { goleadores: { nombre: string; goles: number }[] }[];
    };
    expect(gols.categorias[0].goleadores[0]).toMatchObject({ nombre: 'Samuel R.', goles: 2 });

    const valla = (await get(`/torneos/${torneoId}/valla`, tokenInv).expect(200)).body as {
      categorias: {
        valla: { equipo: string; golesRecibidos: number; arquero: string | null }[];
        figuraFecha: { nombre: string } | null;
      }[];
    };
    expect(valla.categorias[0].valla[0]).toMatchObject({
      equipo: 'Semillas',
      golesRecibidos: 1,
      arquero: 'Tomás V.',
    });
    expect(valla.categorias[0].figuraFecha?.nombre).toBe('Samuel R.');
  });

  it('reclamo vuelve a la cola y walkover suma a tabla pero no a goleadores ni valla', async () => {
    // Extraño no puede reclamar (403).
    await enviar('post', `/torneo-partidos/${partido1Id}/reclamos`, tokenExtrano, {
      motivo: 'No participo',
    }).expect(403);

    // Academia participante reclama dentro de 48h -> vuelve a en_reclamo.
    await enviar('post', `/torneo-partidos/${partido1Id}/reclamos`, tokenInv, {
      motivo: 'El segundo gol fue fuera de lugar',
    }).expect(200);

    const cola = (await get(`/torneos/${torneoId}/por-aprobar`, tokenAdmin).expect(200)).body as {
      enReclamo: number;
    };
    expect(cola.enReclamo).toBe(1);

    // Validación de combinaciones ambiguas y penales inválidos en aprobar (400).
    await enviar('post', `/torneo-partidos/${partido1Id}/aprobar`, tokenAdmin, {
      fuente: 'local',
      golesLocal: 2,
      golesVisitante: 1,
    }).expect(400);
    await enviar('post', `/torneo-partidos/${partido1Id}/aprobar`, tokenAdmin, {
      golesLocal: 2,
      golesVisitante: 1,
      penalesLocal: 4,
      penalesVisitante: 3,
    }).expect(400);

    // Staff reaprueba tras revisar el reclamo.
    await enviar('post', `/torneo-partidos/${partido1Id}/aprobar`, tokenAdmin, {
      golesLocal: 2,
      golesVisitante: 1,
    }).expect(200);

    // Reabrir y cerrar un partido ya confirmado NO altera las planillas históricas.
    const [filaOrg] = await db.db
      .select()
      .from(partidos)
      .where(and(eq(partidos.torneoPartidoId, partido1Id), eq(partidos.equipoId, equipoOrg)));
    const planillasAntes = await db.db
      .select()
      .from(torneoPlanillas)
      .where(eq(torneoPlanillas.torneoPartidoId, partido1Id));
    const partidosService = app.get(PartidosService);
    await partidosService.reabrir(filaOrg.id);
    await partidosService.cerrar(filaOrg.id, usuarioAdmin, { propio: 9, rival: 0 });
    const planillasDespues = await db.db
      .select()
      .from(torneoPlanillas)
      .where(eq(torneoPlanillas.torneoPartidoId, partido1Id));
    expect(planillasDespues.map((p) => [p.fuente, p.golesLocal, p.golesVisitante])).toEqual(
      planillasAntes.map((p) => [p.fuente, p.golesLocal, p.golesVisitante]),
    );

    // Reclamo vencido (>48h desde la aprobación) recibe 409.
    await db.db
      .update(torneoPartidos)
      .set({ aprobadoEn: new Date(Date.now() - 49 * 3_600_000) })
      .where(eq(torneoPartidos.id, partido1Id));
    await enviar('post', `/torneo-partidos/${partido1Id}/reclamos`, tokenInv, {
      motivo: 'Reclamo tardío',
    }).expect(409);

    // Planillero asignado a otra cancha recibe 403 al intentar cargar planilla fuera de sus canchas.
    const otraCancha = partido2CanchaId === cancha1Id ? cancha2Id : cancha1Id;
    const cod = (
      await enviar('post', `/torneos/${torneoId}/codigos`, tokenAdmin, {
        proposito: 'planillero',
      }).expect(201)
    ).body as { codigo: string };
    await enviar('post', '/torneos/canjear', tokenPlanillero, { codigo: cod.codigo }).expect(200);
    await db.db
      .update(usuariosTorneos)
      .set({ canchaIds: [otraCancha] })
      .where(and(eq(usuariosTorneos.torneoId, torneoId), eq(usuariosTorneos.rol, 'planillero')));
    await enviar('post', `/torneo-partidos/${partido2Id}/planilla`, tokenPlanillero, {
      golesLocal: 1,
      golesVisitante: 1,
    }).expect(403);

    // Staff carga planilla para partido2 y aprueba con una sola planilla.
    await enviar('post', `/torneo-partidos/${partido2Id}/planilla`, tokenAdmin, {
      golesLocal: 1,
      golesVisitante: 1,
    }).expect(200);
    await enviar('post', `/torneo-partidos/${partido2Id}/aprobar`, tokenAdmin, {
      fuente: 'planillero',
    }).expect(200);

    // Walkover en partido3 (3-0 por defecto).
    const wo = (
      await enviar('post', `/torneo-partidos/${partido3Id}/walkover`, tokenAdmin, {
        ganador: 'local',
      }).expect(200)
    ).body as { estado: string; golesLocal: number; golesVisitante: number };
    expect(wo).toMatchObject({ estado: 'walkover', golesLocal: 3, golesVisitante: 0 });
  });
});
