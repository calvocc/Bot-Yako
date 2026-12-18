import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academias,
  equipos,
  jugadores,
  personas,
  torneoPartidos,
  torneoPlanillas,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../src/db/schema';
import { TorneoPublicoService } from '../src/torneos/publico.service';

/**
 * Entrega 4E (`docs/plan-torneos-saas.md` §10, §6.7 y §13):
 * - página pública sin login (`GET /torneos-publicos/:slug`) respetando estado, apagado y Ley 1581;
 * - ocultamiento de marcadores sin aprobar y modo solo-equipos (`mostrarJugadoresPublico: false`);
 * - campeonatos en el portal de familias (`GET /familia/torneos`);
 * - recordatorio diario de partidos pendientes de aprobar (>48 h).
 */
describe('Campeonatos: página pública (Ley 1581), portal familia y recordatorios (e2e 4E)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;
  let publicoService: TorneoPublicoService;

  let academiaId: string;
  let equipoLocalId: string;
  let equipoVisitanteId: string;
  let usuarioAdmin: string;
  let usuarioPadre: string;
  let tokenAdmin: string;
  let tokenPadre: string;

  const usuariosCreados: string[] = [];

  const getPublico = (ruta: string) => request(app.getHttpServer() as Server).get(`/api/v1${ruta}`);

  const get = (ruta: string, token: string) =>
    request(app.getHttpServer() as Server)
      .get(`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`);

  const enviar = (
    metodo: 'post' | 'patch' | 'put' | 'delete',
    ruta: string,
    token: string,
    cuerpo?: object,
  ) =>
    request(app.getHttpServer() as Server)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

  const limpiar = async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'PUB4E %'`);
    await db.db.execute(sql`delete from academias where nombre like 'PUB4E %'`);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.init();

    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);
    publicoService = mod.get(TorneoPublicoService);

    await limpiar();

    const [ac] = await db.db
      .insert(academias)
      .values({ nombre: 'PUB4E Academia Central' })
      .returning({ id: academias.id });
    academiaId = ac.id;

    const [eq1] = await db.db
      .insert(equipos)
      .values({ academiaId, nombre: 'PUB4E Halcones' })
      .returning({ id: equipos.id });
    const [eq2] = await db.db
      .insert(equipos)
      .values({ academiaId, nombre: 'PUB4E Tigres' })
      .returning({ id: equipos.id });
    equipoLocalId = eq1.id;
    equipoVisitanteId = eq2.id;

    const [uAdmin] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Admin PUB4E' })
      .returning({ id: usuarios.id });
    const [uPadre] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Padre PUB4E' })
      .returning({ id: usuarios.id });
    usuarioAdmin = uAdmin.id;
    usuarioPadre = uPadre.id;
    usuariosCreados.push(usuarioAdmin, usuarioPadre);

    await db.db.insert(usuariosEquipos).values([
      { usuarioId: usuarioAdmin, equipoId: equipoLocalId, rol: 'admin' },
      { usuarioId: usuarioAdmin, equipoId: equipoVisitanteId, rol: 'admin' },
    ]);

    const [personaHijo] = await db.db
      .insert(personas)
      .values({ academiaId, nombre: 'Mateo Gómez' })
      .returning({ id: personas.id });
    const [jug] = await db.db
      .insert(jugadores)
      .values({
        equipoId: equipoLocalId,
        personaId: personaHijo.id,
        nombre: 'Mateo Gómez',
        dorsal: 10,
      })
      .returning({ id: jugadores.id });
    await db.db.insert(usuariosJugadores).values({
      usuarioId: usuarioPadre,
      jugadorId: jug.id,
    });

    tokenAdmin = (await sesiones.crear(usuarioAdmin, 'academia')).token;
    tokenPadre = (await sesiones.crear(usuarioPadre, 'familia')).token;
  });

  afterAll(async () => {
    await limpiar();
    for (const id of usuariosCreados) {
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    }
    await app.close();
  });

  it('expone página pública con Ley 1581, modo solo-equipos, apagado y vista de familia', async () => {
    // 1. Crear torneo en borrador -> página pública responde 404.
    const torneo = (
      await enviar('post', '/torneos', tokenAdmin, {
        academiaId,
        nombre: 'PUB4E Copa Ciudad',
        fechaInicio: '2027-07-03',
        fechaFin: '2027-07-25',
        diasJuego: ['sabado', 'domingo'],
        reglamento: 'Reglamento oficial PUB4E',
      }).expect(201)
    ).body as { id: string; slugPublico: string; mostrarJugadoresPublico: boolean };
    expect(torneo.mostrarJugadoresPublico).toBe(true);

    await getPublico(`/torneos-publicos/${torneo.slugPublico}`).expect(404);

    // 2. Agregar cancha, categoría, 2 equipos confirmados, formato y publicar calendario.
    const [cancha] = (
      await enviar('post', `/torneos/${torneo.id}/sedes-canchas`, tokenAdmin, {
        sede: 'Parque Norte',
        canchas: ['Cancha 1'],
      }).expect(201)
    ).body as { id: string }[];

    await enviar('patch', `/torneos/${torneo.id}/sedes-canchas/${cancha.id}`, tokenAdmin, {
      disponibilidad: [{ dia: 'sabado', desde: '08:00', hasta: '14:00' }],
    }).expect(200);

    const cat = (
      await enviar('post', `/torneos/${torneo.id}/categorias`, tokenAdmin, {
        nombre: 'Sub-11',
      }).expect(201)
    ).body as { id: string };

    const invs = (
      await enviar('post', `/torneos/${torneo.id}/invitaciones`, tokenAdmin, {
        equipos: [
          { nombreEquipo: 'PUB4E Halcones', academiaId, categoriaIds: [cat.id] },
          { nombreEquipo: 'PUB4E Tigres', academiaId, categoriaIds: [cat.id] },
          { nombreEquipo: 'PUB4E Pumas', categoriaIds: [cat.id] },
          { nombreEquipo: 'PUB4E Leones', categoriaIds: [cat.id] },
        ],
      }).expect(201)
    ).body as { enlace: string }[];

    const tkLocal = invs[0].enlace.split('/').pop() as string;
    const tkVisit = invs[1].enlace.split('/').pop() as string;

    await enviar('post', `/torneo-invitaciones/${tkLocal}/equipos`, tokenAdmin, {
      categorias: [
        { categoriaId: cat.id, equipos: [{ equipoId: equipoLocalId, nombre: 'PUB4E Halcones' }] },
      ],
    }).expect(200);
    await enviar('post', `/torneo-invitaciones/${tkVisit}/equipos`, tokenAdmin, {
      categorias: [
        { categoriaId: cat.id, equipos: [{ equipoId: equipoVisitanteId, nombre: 'PUB4E Tigres' }] },
      ],
    }).expect(200);

    const inscs = (await get(`/torneos/${torneo.id}/inscripciones`, tokenAdmin).expect(200))
      .body as { id: string }[];
    for (const i of inscs) {
      await enviar('patch', `/torneos/${torneo.id}/inscripciones/${i.id}`, tokenAdmin, {
        estado: 'confirmada',
      }).expect(200);
    }

    await enviar('put', `/torneos/${torneo.id}/categorias/${cat.id}/fases`, tokenAdmin, {
      formato: { inicio: 'grupos', grupos: 1, pasan: 2 },
    }).expect(200);

    await enviar('post', `/torneos/${torneo.id}/calendario/generar`, tokenAdmin, {}).expect(200);
    await enviar('post', `/torneos/${torneo.id}/calendario/publicar`, tokenAdmin, {}).expect(200);

    // 3. Cargar planilla sin aprobar -> en la página pública el marcador NO se muestra todavía.
    const cal = (await get(`/torneos/${torneo.id}/calendario`, tokenAdmin).expect(200)).body as {
      partidos: { id: string; local: { nombre: string }; visitante: { nombre: string } }[];
    };
    const partidoNuestro = cal.partidos.find(
      (p) => p.local.nombre === 'PUB4E Halcones' || p.visitante.nombre === 'PUB4E Halcones',
    );
    expect(partidoNuestro).toBeDefined();
    const partidoId = partidoNuestro!.id;
    const ladoNuestro: 'local' | 'visitante' =
      partidoNuestro!.local.nombre === 'PUB4E Halcones' ? 'local' : 'visitante';

    await db.db.insert(torneoPlanillas).values({
      torneoPartidoId: partidoId,
      fuente: 'local',
      golesLocal: ladoNuestro === 'local' ? 2 : 0,
      golesVisitante: ladoNuestro === 'visitante' ? 2 : 0,
      eventos: [{ lado: ladoNuestro, tipo: 'gol', minuto: 12, jugadorNombre: 'Mateo Gómez' }],
      creadoPor: usuarioAdmin,
      creadoEn: new Date(Date.now() - 72 * 3_600_000),
    });
    await db.db
      .update(torneoPartidos)
      .set({ estado: 'por_aprobar' })
      .where(eq(torneoPartidos.id, partidoId));

    const pubAntes = (await getPublico(`/torneos-publicos/${torneo.slugPublico}`).expect(200))
      .body as {
      partidos: { id: string; estado: string; golesLocal: number | null }[];
      goleadores: { categorias: { goleadores: unknown[] }[] };
    };
    const pAntes = pubAntes.partidos.find((p) => p.id === partidoId);
    expect(pAntes).toMatchObject({ estado: 'programado', golesLocal: null });
    expect(pubAntes.goleadores.categorias[0].goleadores).toHaveLength(0);

    // Recordatorio diario detecta partidos por aprobar con >48h sin fallar (0 enviados en test sin bot activo).
    expect(await publicoService.recordarPartidosPorAprobar()).toBe(0);

    // 4. Aprobar el resultado con gol de "Mateo Gómez" -> la página pública lo muestra como "Mateo G." (Ley 1581).
    await enviar('post', `/torneo-partidos/${partidoId}/aprobar`, tokenAdmin, {
      fuente: 'local',
    }).expect(200);

    const pubDespues = (await getPublico(`/torneos-publicos/${torneo.slugPublico}`).expect(200))
      .body as {
      torneo: { organizador: string; mostrarJugadoresPublico: boolean };
      partidos: { id: string; estado: string; golesLocal: number; golesVisitante: number }[];
      goleadores: { categorias: { goleadores: { nombre: string; goles: number }[] }[] };
      valla: { categorias: { valla: unknown[]; figuraTorneo: { nombre: string } | null }[] };
    };
    const golesEsperadosLocal = ladoNuestro === 'local' ? 2 : 0;
    const golesEsperadosVisitante = ladoNuestro === 'visitante' ? 2 : 0;

    expect(pubDespues.torneo.organizador).toBe('PUB4E Academia Central');
    expect(pubDespues.partidos.find((p) => p.id === partidoId)).toMatchObject({
      estado: 'confirmado',
      golesLocal: golesEsperadosLocal,
      golesVisitante: golesEsperadosVisitante,
    });
    expect(pubDespues.goleadores.categorias[0].goleadores[0]).toMatchObject({
      nombre: 'Mateo G.',
      goles: 1,
    });
    expect(pubDespues.valla.categorias[0].figuraTorneo?.nombre).toBe('Mateo G.');

    // 5. Portal de familia (`GET /familia/torneos`) muestra el torneo del hijo con resultado oficial y slug público.
    const fam = (await get('/familia/torneos', tokenPadre).expect(200)).body as {
      torneos: {
        torneoId: string;
        slugPublico: string | null;
        equipos: { hijos: string[] }[];
        ultimoResultado: { golesLocal: number; golesVisitante: number } | null;
      }[];
    };
    const tFam = fam.torneos.find((t) => t.torneoId === torneo.id);
    expect(tFam).toBeDefined();
    expect(tFam?.slugPublico).toBe(torneo.slugPublico);
    expect(tFam?.equipos[0].hijos).toContain('Mateo Gómez');
    expect(tFam?.ultimoResultado).toMatchObject({
      golesLocal: golesEsperadosLocal,
      golesVisitante: golesEsperadosVisitante,
    });

    // 6. Modo solo-equipos (`mostrarJugadoresPublico: false`) oculta goleadores y figuras.
    await enviar('patch', `/torneos/${torneo.id}`, tokenAdmin, {
      mostrarJugadoresPublico: false,
    }).expect(200);

    const pubSoloEquipos = (await getPublico(`/torneos-publicos/${torneo.slugPublico}`).expect(200))
      .body as {
      torneo: { mostrarJugadoresPublico: boolean };
      goleadores: { categorias: { goleadores: unknown[] }[] };
      valla: { categorias: { valla: unknown[]; figuraFecha: unknown; figuraTorneo: unknown }[] };
    };
    expect(pubSoloEquipos.torneo.mostrarJugadoresPublico).toBe(false);
    expect(pubSoloEquipos.goleadores.categorias[0].goleadores).toEqual([]);
    expect(pubSoloEquipos.valla.categorias[0].figuraFecha).toBeNull();
    expect(pubSoloEquipos.valla.categorias[0].figuraTorneo).toBeNull();
    expect(pubSoloEquipos.valla.categorias[0].valla.length).toBeGreaterThan(0);

    // 7. Apagar la página pública (`paginaPublica: false`) responde 404.
    await enviar('patch', `/torneos/${torneo.id}`, tokenAdmin, {
      paginaPublica: false,
    }).expect(200);
    await getPublico(`/torneos-publicos/${torneo.slugPublico}`).expect(404);
  });
});
