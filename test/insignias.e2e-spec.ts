import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import {
  acudientesContacto,
  configuracionInsignias,
  entrenamientoPresentes,
  entrenamientos,
  insigniasLogros,
  insigniasNiveles,
  jugadores,
  usuarios,
} from '../src/db/schema';
import { EntrenamientosService } from '../src/entrenamientos/entrenamientos.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { EventosService } from '../src/eventos/eventos.service';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { MembresiasService } from '../src/identidad/membresias.service';
import { InsigniasService } from '../src/insignias/insignias.service';
import { VALORES_YAKO } from '../src/insignias/valores';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import { TiemposService } from '../src/partidos/tiempos.service';
import { PrivacidadService } from '../src/privacidad/privacidad.service';

/** Temporada ya cerrada: el resultado no depende del día en que corra la prueba. */
const PASADA = 2025;
const FIN_PASADA = '2025-12-31';

interface FilaFamilia {
  puesto: number;
  nombre: string;
  esHijo: boolean;
  nivel: string;
}

/**
 * Niveles e insignias: cálculo sobre asistencias y partidos reales, subidas
 * una sola vez y qué ve cada quien (la familia, nunca puntos de otros niños).
 */
describe('Niveles e insignias (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let insignias: InsigniasService;

  const usuariosCreados: string[] = [];
  let academiaId: string;
  let adminId: string;
  let equipoId: string;
  let otroEquipo: string;
  let constante: string;
  let goleador: string;
  let nuevo: string;
  let personaConstante: string;
  let personaGoleador: string;
  let tokenAdmin: string;
  let tokenProfe: string;
  let tokenPadre: string;

  const servidor = (): App => app.getHttpServer() as App;
  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
  const enviar = (metodo: 'put' | 'patch', ruta: string, token: string, cuerpo: object) =>
    request(servidor())
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  /** Sesiones cada 3 días desde esa fecha; `quienes` dice quién fue a cada una. */
  const entrenar = async (
    desde: string,
    cuantas: number,
    quienes: (i: number) => string[],
    equipo = equipoId,
  ) => {
    const filas = await db.db
      .insert(entrenamientos)
      .values(
        Array.from({ length: cuantas }, (_, i) => ({
          equipoId: equipo,
          fecha: sumarDias(desde, i * 3),
          creadoPor: adminId,
        })),
      )
      .returning({ id: entrenamientos.id });
    await db.db.insert(entrenamientoPresentes).values(
      filas.flatMap((f, i) =>
        quienes(i).map((jugadorId) => ({
          entrenamientoId: f.id,
          jugadorId,
          creadoPor: adminId,
        })),
      ),
    );
  };

  const nivelesDe = async (jugadorId: string) =>
    (
      await db.db
        .select({ nivel: insigniasNiveles.nivel })
        .from(insigniasNiveles)
        .where(eq(insigniasNiveles.jugadorId, jugadorId))
        .orderBy(insigniasNiveles.nivel)
    ).map((f) => f.nivel);

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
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
    insignias = app.get(InsigniasService);
    const equiposSvc = app.get(EquiposService);
    const jugadoresSvc = app.get(JugadoresService);
    const sesiones = app.get(SesionesService);
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };

    adminId = await nuevoUsuario('INS Admin');
    const profeId = await nuevoUsuario('INS Profe');
    const padreId = await nuevoUsuario('INS Mamá');
    academiaId = (await app.get(AcademiasService).crear('Academia Insignias')).id;
    equipoId = (await equiposSvc.crear(academiaId, 'Sub-11', formato, adminId)).id;
    otroEquipo = (await equiposSvc.crear(academiaId, 'Sub-13', formato, adminId)).id;
    await app.get(MembresiasService).asignarRol(profeId, equipoId, 'editor');

    constante = (await jugadoresSvc.crear(equipoId, 'Tomás Herrera Díaz', 7)).id;
    goleador = (await jugadoresSvc.crear(equipoId, 'Mateo Suárez', 9)).id;
    nuevo = (await jugadoresSvc.crear(equipoId, 'Simón López', 11)).id;
    const personas = await db.db
      .select({ id: jugadores.id, personaId: jugadores.personaId })
      .from(jugadores)
      .where(inArray(jugadores.id, [constante, goleador]));
    personaConstante = personas.find((p) => p.id === constante)?.personaId ?? '';
    personaGoleador = personas.find((p) => p.id === goleador)?.personaId ?? '';
    await db.db.insert(acudientesContacto).values({
      personaId: personaConstante,
      nombre: 'Mamá Tomás',
      celular: '+573101112244',
      usuarioId: padreId,
      anotadoPor: adminId,
    });

    tokenAdmin = (await sesiones.crear(adminId, 'academia', 'test')).token;
    tokenProfe = (await sesiones.crear(profeId, 'academia', 'test')).token;
    tokenPadre = (await sesiones.crear(padreId, 'familia', 'test')).token;
  });

  afterAll(async () => {
    if (db && academiaId) {
      await db.db.execute(sql`delete from torneos where academia_organizadora_id = ${academiaId}`);
      await db.db.execute(sql`delete from academias where id = ${academiaId}`);
    }
    if (db && usuariosCreados.length > 0) {
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }
    await app?.close();
  });

  it('con 90 % de asistencia y sin goles llega a Leyenda; recalcular no duplica', async () => {
    // Todo 2025: Tomás falta 1 de cada 10; Mateo solo va al último tercio del año.
    await entrenar('2025-01-04', 100, (i) => [
      ...(i % 10 === 9 ? [] : [constante]),
      ...(i % 4 === 0 ? [goleador] : []),
    ]);

    // El primer cálculo del equipo no anuncia subidas: sería todo el historial.
    expect(await insignias.recalcularEquipo(equipoId, PASADA)).toEqual([]);
    expect(await nivelesDe(constante)).toEqual([1, 2, 3, 4, 5]);
    expect(await nivelesDe(nuevo)).toEqual([]);

    const antes = await nivelesDe(goleador);
    expect(await insignias.recalcularEquipo(equipoId, PASADA)).toEqual([]);
    expect(await nivelesDe(goleador)).toEqual(antes);
    expect(Math.max(...antes)).toBeLessThanOrEqual(2);
  });

  it('cerrar un partido guarda insignias y avisa quién subió, una sola vez', async () => {
    // Asistencias que aún nadie recalculó: suben a Mateo al cerrar el partido.
    await db.db.execute(sql`
      insert into entrenamiento_presentes (entrenamiento_id, jugador_id, creado_por)
      select id, ${goleador}, ${adminId} from entrenamientos
      where equipo_id = ${equipoId} and fecha > '2025-05-01'
      on conflict do nothing`);

    const partidosSvc = app.get(PartidosService);
    const partido = await partidosSvc.crear({
      equipoId,
      rival: 'Club Andino',
      fecha: '2025-11-08',
      formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
      creadoPor: adminId,
    });
    await app.get(TiemposService).iniciarEnVivo(partido.id, adminId, [goleador, constante]);
    for (let i = 0; i < 3; i += 1) {
      await app.get(EventosService).registrar({
        partidoId: partido.id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: goleador,
        reportadoPor: adminId,
        forzar: true,
      });
    }

    const cierre = await partidosSvc.cerrar(partido.id, adminId, { propio: 3, rival: 0 });
    expect(cierre).toMatchObject({ tipo: 'cerrado' });
    expect(cierre.tipo === 'cerrado' && cierre.avisos).toEqual([
      expect.stringMatching(/^🏅 Subió de nivel: Mateo Suárez \((Crack|Estrella)\)$/),
    ]);
    expect(await insignias.recalcularEquipo(equipoId, PASADA)).toEqual([]);

    const logros = await db.db
      .select({ logro: insigniasLogros.logro, partidoId: insigniasLogros.partidoId })
      .from(insigniasLogros)
      .where(eq(insigniasLogros.jugadorId, goleador));
    expect(logros).toEqual(
      expect.arrayContaining([
        { logro: 'primer_gol', partidoId: partido.id },
        { logro: 'hat_trick', partidoId: partido.id },
        { logro: 'figura', partidoId: partido.id },
      ]),
    );
  });

  it('ganar la final da Campeón de copa a quien jugó; el tercer puesto no', async () => {
    const [torneo] = await db.db.execute<{ id: string }>(sql`
      insert into torneos (nombre, academia_organizadora_id, slug_publico, creado_por, estado)
      values ('Copa INS', ${academiaId}, ${`copa-ins-${Date.now()}`}, ${adminId}, 'en_curso')
      returning id`);
    const [categoria] = await db.db.execute<{ id: string }>(sql`
      insert into torneo_categorias (torneo_id, nombre) values (${torneo.id}, 'Sub-11')
      returning id`);
    const inscribir = async (nombre: string, equipo: string | null) => {
      const [i] = await db.db.execute<{ id: string }>(sql`
        insert into torneo_inscripciones (categoria_id, nombre_equipo, equipo_id, origen, estado)
        values (${categoria.id}, ${nombre}, ${equipo}, 'invitacion', 'confirmada') returning id`);
      return i.id;
    };
    const nuestro = await inscribir('Sub-11', equipoId);
    const rival = await inscribir('Tigres', null);
    const [fase] = await db.db.execute<{ id: string }>(sql`
      insert into torneo_fases (categoria_id, orden, tipo, config)
      values (${categoria.id}, 1, 'llaves', '{}'::jsonb) returning id`);
    const final = async (numero: number, etiqueta: string, golesLocal: number) => {
      const [p] = await db.db.execute<{ id: string }>(sql`
        insert into torneo_partidos (fase_id, ronda, numero, llave, fecha, local_id, visitante_id,
          etiqueta_local, estado, goles_local, goles_visitante, aprobado_por)
        values (${fase.id}, 2, ${numero}, ${numero}, '2025-11-08', ${nuestro}, ${rival},
          ${etiqueta}, 'confirmado', ${golesLocal}, 1, ${adminId})
        returning id`);
      return p.id;
    };
    const campeones = async () => {
      await insignias.recalcularEquipo(equipoId, PASADA);
      const filas = await db.db
        .select({ jugadorId: insigniasLogros.jugadorId })
        .from(insigniasLogros)
        .where(eq(insigniasLogros.logro, 'campeon_copa'));
      return filas
        .map((f) => f.jugadorId)
        .filter((id) => [constante, goleador, nuevo].includes(id))
        .sort();
    };

    await final(2, 'Perdedor semi 1', 3);
    const idFinal = await final(1, 'Ganador P1', 0);
    await db.db.execute(sql`
      update partidos set torneo_partido_id = ${idFinal}
      where equipo_id = ${equipoId} and fecha = '2025-11-08'`);
    expect(await campeones()).toEqual([]);

    await db.db.execute(sql`update torneo_partidos set goles_local = 3 where id = ${idFinal}`);
    expect(await campeones()).toEqual([constante, goleador].sort());
  });

  it('subir los umbrales no baja a nadie de lo ganado', async () => {
    const umbrales = { plata: 40, oro: 60, platino: 97, diamante: 100 };
    await enviar('patch', `/academias/${academiaId}/insignias/config`, tokenAdmin, {
      umbrales,
    }).expect(200);
    await insignias.recalcularEquipo(equipoId, PASADA);

    const { equipos } = await insignias.deNino(academiaId, personaConstante, FIN_PASADA);
    expect(equipos[0]).toMatchObject({ nivel: 'diamante', numero: 5, faltan: null });
    expect(equipos[0].puntos.total).toBeLessThan(equipos[0].metas[4]);
  });

  it('los ajustes: solo el director, y cada nivel pide más que el anterior', async () => {
    const ruta = `/academias/${academiaId}/insignias/config`;
    await get(ruta, tokenProfe).expect(200);
    await get(ruta, tokenPadre).expect(403);
    await enviar('patch', ruta, tokenProfe, { rankingActivo: false }).expect(403);
    await enviar('patch', ruta, tokenAdmin, {
      umbrales: { plata: 50, oro: 35, platino: 55, diamante: 75 },
    }).expect(400);
    await enviar('patch', ruta, tokenAdmin, { umbrales: { plata: 10 } }).expect(400);

    const r = await enviar('patch', ruta, tokenAdmin, {
      umbrales: { plata: 15, oro: 35, platino: 55, diamante: 75 },
    }).expect(200);
    expect(r.body).toEqual({
      configuracion: {
        rankingActivo: true,
        umbrales: { plata: 15, oro: 35, platino: 55, diamante: 75 },
        puntos: VALORES_YAKO,
      },
    });
  });

  it('los puntos: solo el director los cambia y los prueba, y probar no guarda', async () => {
    const ruta = `/academias/${academiaId}/insignias/config`;
    const simular = (token: string, cuerpo: object) =>
      request(servidor())
        .post(`/api/v1${ruta}/simular`)
        .set('Authorization', `Bearer ${token}`)
        .send(cuerpo);
    const guardado = async () =>
      (
        await db.db
          .select({ puntos: configuracionInsignias.puntos })
          .from(configuracionInsignias)
          .where(eq(configuracionInsignias.academiaId, academiaId))
      )[0].puntos;
    const puntos = { ...VALORES_YAKO, rechazo: 9, nota: 5 };

    await enviar('patch', ruta, tokenProfe, { puntos }).expect(403);
    await simular(tokenProfe, { puntos }).expect(403);
    await simular(tokenPadre, { puntos }).expect(403);
    await enviar('patch', ruta, tokenAdmin, { puntos: { rechazo: 9 } }).expect(400);
    await enviar('patch', ruta, tokenAdmin, { puntos: { ...puntos, gol: 500 } }).expect(400);
    await simular(tokenAdmin, { puntos: { ...puntos, inventado: 1 } }).expect(400);

    await simular(tokenAdmin, { puntos }).expect(200);
    expect(await guardado()).toBeNull();

    const r = await enviar('patch', ruta, tokenAdmin, { puntos }).expect(200);
    expect(r.body).toMatchObject({ configuracion: { puntos } });
    expect(await guardado()).toEqual(puntos);
    // Cambiar otra cosa no toca los puntos, y otra academia sigue con los suyos.
    await enviar('patch', ruta, tokenAdmin, { rankingActivo: true }).expect(200);
    expect((await insignias.configuracion(academiaId)).puntos).toEqual(puntos);
    const otra = await app.get(AcademiasService).crear('Academia Vecina INS');
    expect((await insignias.configuracion(otra.id)).puntos).toEqual(VALORES_YAKO);
    await db.db.execute(sql`delete from academias where id = ${otra.id}`);

    // Volver a los de Yako no deja una copia guardada.
    await enviar('patch', ruta, tokenAdmin, { puntos: VALORES_YAKO }).expect(200);
    expect(await guardado()).toBeNull();
  });

  it('las acciones de defensa suman, y simular dice cuántos suben sin bajar a nadie', async () => {
    const jugadoresSvc = app.get(JugadoresService);
    const partidosSvc = app.get(PartidosService);
    const defensas = await app
      .get(EquiposService)
      .crear(academiaId, 'Sub-9', { cantidadTiempos: 2, minutosPorTiempo: 25 }, adminId);
    const defensa = await jugadoresSvc.crear(defensas.id, 'Emilio Gómez', 4);
    const partido = await partidosSvc.crear({
      equipoId: defensas.id,
      rival: 'Pumas',
      fecha: '2025-12-14',
      formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
      creadoPor: adminId,
    });
    await app.get(TiemposService).iniciarEnVivo(partido.id, adminId, [defensa.id]);
    for (const tipo of ['recuperacion', 'rechazo', 'rechazo'] as const) {
      await app.get(EventosService).registrar({
        partidoId: partido.id,
        tipo,
        equipoOrigen: 'propio',
        jugadorId: defensa.id,
        reportadoPor: adminId,
        forzar: true,
      });
    }
    await partidosSvc.cerrar(partido.id, adminId, { propio: 0, rival: 4 });
    const suyos = async () => {
      const r = await insignias.nivelesParaStaff(defensas.id, FIN_PASADA);
      return r.filas[0].progreso;
    };

    expect((await suyos())?.puntos.acciones).toMatchObject({ recuperacion: 1, rechazo: 2 });
    expect((await suyos())?.puntos.rendimiento).toBeGreaterThan(0);

    const generoso = { ...VALORES_YAKO, rechazo: 100, topeAcciones: 60 };
    const igual = await insignias.simular(academiaId, {}, FIN_PASADA);
    expect(igual.suben).toBe(0);
    expect(igual.niveles.map((n) => n.nuevo)).toEqual(igual.niveles.map((n) => n.hoy));
    expect(igual.niveles.reduce((t, n) => t + n.hoy, 0)).toBe(igual.ninos);

    const antes = await suyos();
    const nadie = await insignias.simular(
      academiaId,
      { umbrales: { plata: 97, oro: 98, platino: 99, diamante: 100 } },
      FIN_PASADA,
    );
    expect(nadie.niveles).toEqual(igual.niveles);
    const sim = await insignias.simular(
      academiaId,
      { puntos: generoso, umbrales: { plata: 1, oro: 2, platino: 3, diamante: 4 } },
      FIN_PASADA,
    );
    expect(sim.suben).toBeGreaterThan(0);
    expect(await suyos()).toEqual(antes);
  });

  it('cambiar los puntos guarda primero lo ganado: nadie baja', async () => {
    const hoy = hoyLocal();
    const temporada = Number(hoy.slice(0, 4));
    const equipo = await app
      .get(EquiposService)
      .crear(academiaId, 'Sub-7', { cantidadTiempos: 2, minutosPorTiempo: 20 }, adminId);
    const nino = await app.get(JugadoresService).crear(equipo.id, 'Luis Peña', 3);
    await entrenar(`${temporada}-01-01`, 1, () => [nino.id], equipo.id);
    await db.db.insert(insigniasNiveles).values({ jugadorId: nino.id, temporada, nivel: 1 });
    const ruta = `/academias/${academiaId}/insignias/config`;
    // Umbrales al mínimo: con un entrenamiento ya tiene un nivel sin guardar.
    await enviar('patch', ruta, tokenAdmin, {
      umbrales: { plata: 1, oro: 98, platino: 99, diamante: 100 },
    }).expect(200);
    const nivel = async () =>
      (await insignias.nivelesParaStaff(equipo.id)).filas[0].progreso?.numero ?? 0;
    const antes = await nivel();

    await enviar('patch', ruta, tokenAdmin, {
      puntos: { ...VALORES_YAKO, entrenamiento: 0, racha: 0, mesPerfecto: 0, jugar: 100 },
    }).expect(200);
    expect(await nivel()).toBe(antes);
    expect(Math.max(...(await nivelesDe(nino.id)))).toBe(antes);

    await enviar('patch', ruta, tokenAdmin, {
      puntos: VALORES_YAKO,
      umbrales: { plata: 15, oro: 35, platino: 55, diamante: 75 },
    }).expect(200);
  });

  it('en enero cuenta el mes perfecto de diciembre, y cambiar de equipo no baja', async () => {
    const jugadoresSvc = app.get(JugadoresService);
    const viejo = await jugadoresSvc.crear(otroEquipo, 'Sara Ruiz', 5);
    await entrenar('2025-12-02', 5, () => [viejo.id], otroEquipo);
    const logros = async () =>
      (
        await db.db
          .select({ logro: insigniasLogros.logro, temporada: insigniasLogros.temporada })
          .from(insigniasLogros)
          .where(eq(insigniasLogros.jugadorId, viejo.id))
      ).map((l) => `${l.logro} ${l.temporada}`);

    await insignias.recalcularTodos(FIN_PASADA);
    expect(await logros()).toEqual([]);
    await insignias.recalcularTodos('2026-01-01');
    expect(await logros()).toEqual([`mes_perfecto ${PASADA}`]);
    expect(await nivelesDe(viejo.id)).toEqual([1, 2]);

    // Pasa a otro equipo: ficha nueva, la anterior inactiva.
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
    const destino = await app.get(EquiposService).crear(academiaId, 'Sub-15', formato, adminId);
    const ficha = await jugadoresSvc.crear(destino.id, 'Sara Ruiz', 5);
    await db.db.execute(sql`
      update jugadores set persona_id = (select persona_id from jugadores where id = ${viejo.id})
      where id = ${ficha.id}`);
    await db.db.update(jugadores).set({ activo: false }).where(eq(jugadores.id, viejo.id));
    await entrenar('2025-12-20', 1, () => [ficha.id], destino.id);

    const { filas } = await insignias.nivelesParaStaff(destino.id, FIN_PASADA);
    expect(filas[0].progreso).toMatchObject({ nivel: 'plata', puntos: { total: 10 } });
    await insignias.recalcularEquipo(destino.id, PASADA);
    expect(await nivelesDe(ficha.id)).toEqual([1, 2]);
  });

  it('un reloj olvidado no regala minutos, ni una tarjeta en el banco el partido', async () => {
    const jugadoresSvc = app.get(JugadoresService);
    const titular = await jugadoresSvc.crear(otroEquipo, 'Lucas Rey', 1);
    const suplente = await jugadoresSvc.crear(otroEquipo, 'Iker Paz', 2);
    const partidosSvc = app.get(PartidosService);
    const partido = await partidosSvc.crear({
      equipoId: otroEquipo,
      rival: 'Halcones',
      fecha: '2025-12-13',
      formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
      creadoPor: adminId,
    });
    await app.get(TiemposService).iniciarEnVivo(partido.id, adminId, [titular.id]);
    await db.db.execute(sql`
      update partido_tiempos set iniciado_en = iniciado_en - interval '10 hours'
      where partido_id = ${partido.id}`);
    await app.get(EventosService).registrar({
      partidoId: partido.id,
      tipo: 'tarjeta_amarilla',
      equipoOrigen: 'propio',
      jugadorId: suplente.id,
      reportadoPor: adminId,
      forzar: true,
    });
    await partidosSvc.cerrar(partido.id, adminId, { propio: 0, rival: 0 });

    const { filas } = await insignias.nivelesParaStaff(otroEquipo, FIN_PASADA);
    expect(filas.find((f) => f.jugadorId === titular.id)?.progreso?.puntos.partidos).toEqual({
      jugados: 1,
      minutos: 50,
      sinTarjetas: 1,
    });
    expect(filas.find((f) => f.jugadorId === suplente.id)?.progreso).toBeNull();
  });

  it('guardar la asistencia de hoy arranca la temporada en Promesa, con historial', async () => {
    const svc = app.get(EntrenamientosService);
    const hoy = await svc.crearPuntual(equipoId, hoyLocal(), adminId);
    await svc.guardarPresentes(hoy.id, adminId, [constante, goleador]);

    const r = await get(`/familia/hijos/${personaConstante}/insignias`, tokenPadre).expect(200);
    expect(r.body).toMatchObject({
      equipos: [
        {
          equipoId,
          equipoNombre: 'Sub-11',
          nivel: 'bronce',
          numero: 1,
          puntos: { total: 10, compromiso: 10 },
        },
      ],
      historial: [{ temporada: PASADA, nivel: 'diamante', numero: 5 }],
    });

    const rutaStaff = `/academias/${academiaId}/ninos/${personaConstante}/insignias`;
    expect((await get(rutaStaff, tokenAdmin).expect(200)).body).toEqual(r.body);
    // Un profe sin `ninos_ver` se queda con la lista de su equipo.
    await get(rutaStaff, tokenProfe).expect(403);
  });

  it('la familia ve la lista del equipo sin puntos ni ids; iniciales sin permiso', async () => {
    const ruta = `/familia/hijos/${personaConstante}/equipos/${equipoId}/niveles`;
    const r = await get(ruta, tokenPadre).expect(200);
    const cuerpo = r.body as { activo: boolean; nombreVisible: boolean; filas: FilaFamilia[] };

    expect(cuerpo).toMatchObject({ activo: true, nombreVisible: false });
    expect(cuerpo.filas.map((f) => f.nombre).sort()).toEqual(['M. S.', 'Tomás H.']);
    expect(cuerpo.filas.find((f) => f.esHijo)?.nombre).toBe('Tomás H.');
    for (const fila of cuerpo.filas) {
      expect(Object.keys(fila).sort()).toEqual([
        'avance',
        'esHijo',
        'nivel',
        'nombre',
        'numero',
        'puesto',
      ]);
    }
    const texto = JSON.stringify(cuerpo);
    for (const secreto of [goleador, personaGoleador, 'Suárez', 'puntos', 'total']) {
      expect(texto).not.toContain(secreto);
    }
  });

  it('el acudiente decide si se ve el nombre de su hijo, y solo el de su hijo', async () => {
    const ruta = `/familia/hijos/${personaConstante}/nombre-en-equipo`;
    await enviar('put', ruta, tokenPadre, { visible: true }).expect(200);

    const lista = await insignias.nivelesParaFamilia(equipoId, personaGoleador);
    expect(lista.filas.map((f) => f.nombre).sort()).toEqual(['Mateo S.', 'Tomás H.']);

    await enviar('put', ruta, tokenPadre, { visible: false }).expect(200);
    const sinPermiso = await insignias.nivelesParaFamilia(equipoId, personaGoleador);
    expect(sinPermiso.filas.map((f) => f.nombre).sort()).toEqual(['Mateo S.', 'T. H.']);

    await enviar('put', `/familia/hijos/${personaGoleador}/nombre-en-equipo`, tokenPadre, {
      visible: true,
    }).expect(404);
  });

  it('nadie entra a lo que no es suyo', async () => {
    await get(`/familia/hijos/${personaGoleador}/insignias`, tokenPadre).expect(404);
    await get(
      `/familia/hijos/${personaConstante}/equipos/${otroEquipo}/niveles`,
      tokenPadre,
    ).expect(404);
    await get(`/equipos/${equipoId}/niveles`, tokenPadre).expect(403);
    await get(`/academias/${academiaId}/ninos/${personaConstante}/insignias`, tokenPadre).expect(
      403,
    );
    await get(`/equipos/${otroEquipo}/niveles`, tokenProfe).expect(404);
    await get(`/familia/hijos/${personaConstante}/insignias`, tokenAdmin).expect(403);
  });

  it('el staff ve los puntos y, al final, a quien aún no empieza', async () => {
    const r = await get(`/equipos/${equipoId}/niveles`, tokenProfe).expect(200);
    const filas = (r.body as { filas: { nombre: string; progreso: unknown }[] }).filas;

    expect(filas).toHaveLength(3);
    expect(filas[0].progreso).toMatchObject({ nivel: 'bronce', puntos: { total: 10 }, logros: [] });
    expect(filas[2]).toMatchObject({ nombre: 'Simón López', progreso: null });
  });

  it('con la lista apagada la familia no recibe filas', async () => {
    await enviar('patch', `/academias/${academiaId}/insignias/config`, tokenAdmin, {
      rankingActivo: false,
    }).expect(200);

    const r = await get(
      `/familia/hijos/${personaConstante}/equipos/${equipoId}/niveles`,
      tokenPadre,
    ).expect(200);
    expect(r.body).toMatchObject({ activo: false, filas: [] });
  });

  it('anonimizar a un menor borra sus niveles e insignias', async () => {
    const [solicitud] = await db.db.execute<{ id: string }>(sql`
      insert into solicitudes_privacidad
        (radicado, academia_id, usuario_id, persona_id, tipo, motivo, plazo_legal_en)
      values (${`INS-${Date.now()}`}, ${academiaId}, ${adminId}, ${personaGoleador}, 'supresion',
        'Retiro', now() + interval '15 days')
      returning id`);
    await app.get(PrivacidadService).resolverSolicitudAcademia({
      academiaId,
      solicitudId: solicitud.id,
      actorId: adminId,
      estado: 'atendida',
      respuesta: 'Datos retirados',
      anonimizarMenor: true,
    });

    expect(await nivelesDe(goleador)).toEqual([]);
    expect(await nivelesDe(constante)).not.toEqual([]);
  });
});
