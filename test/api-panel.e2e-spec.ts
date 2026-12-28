import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { COOKIE_SESION } from '../src/api/sesion';
import type {
  AcudientePanel,
  AsistenciaEquipo,
  DirectorioNinos,
  EquipoPanel,
  NinoPanel,
} from '../src/api/panel.service';
import { SesionesService } from '../src/api/sesiones.service';
import { CobrosModule } from '../src/cobros.module';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { usuarios } from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { NinosService } from '../src/ninos/ninos.service';
import { OrganizacionModule } from '../src/organizacion.module';

/**
 * API del panel (`/api/v1`, Fase 2, entrega 1): sesiones, permisos por rol
 * y los datos de Niños, Equipos, Asistencia y Cartera, contra la base real.
 */
/** Lo que pueden traer las respuestas de la API, para leerlas tipadas. */
interface Cuerpo extends DirectorioNinos, AsistenciaEquipo {
  usuario: { nombre: string };
  cara: string;
  venceEn: string;
  academias: { id: string; nombre: string; rol: string }[];
  equipos: EquipoPanel[];
  equipo: EquipoPanel & { sede: { nombre: string }; categoria: { nombre: string } };
  sede: { id: string };
  categoria: { id: string };
  sedes: { nombre: string }[];
  categorias: { id: string; nombre: string }[];
  nino: NinoPanel;
  acudientes: AcudientePanel[];
}

const cuerpo = (r: { body: unknown }): Cuerpo => r.body as Cuerpo;

describe('API del panel (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;

  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  const usuariosCreados: string[] = [];

  let academiaId: string;
  let otraAcademiaId: string;
  let sub11: string;
  let sub13: string;
  let juan: string;
  let lucas: string;
  let ana: string;
  let ajeno: string;
  let tokenAdmin: string;
  let tokenEntrenador: string;
  let tokenExtrano: string;
  let adminId: string;

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  const personaDe = async (jugadorId: string): Promise<string> => {
    const filas = await db.db.execute(
      sql`select persona_id from jugadores where id = ${jugadorId}`,
    );
    return filas[0].persona_id as string;
  };

  const servidor = (): App => app.getHttpServer() as App;

  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);

  const enviar = (metodo: 'post' | 'put' | 'patch', ruta: string, token: string, cuerpo: object) =>
    request(servidor())
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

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
    // Igual que `main.ts`.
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
    sesiones = app.get(SesionesService);

    const academias = app.get(AcademiasService);
    const equipos = app.get(EquiposService);
    const jugadores = app.get(JugadoresService);
    const membresias = app.get(MembresiasService);

    const admin = await nuevoUsuario('API Marta');
    adminId = admin;
    const entrenador = await nuevoUsuario('API Camilo');
    const extrano = await nuevoUsuario('API Extraño');

    academiaId = (await academias.crear('API Semillas')).id;
    otraAcademiaId = (await academias.crear('API Otra')).id;
    sub11 = (await equipos.crear(academiaId, 'Sub-11', formato, admin)).id;
    sub13 = (await equipos.crear(academiaId, 'Sub-13', formato, admin)).id;
    await equipos.crear(otraAcademiaId, 'Sub-9', formato, extrano);
    await membresias.asignarRol(entrenador, sub13, 'editor');

    const fichaJuan = await jugadores.crear(sub11, 'Juan Pérez', 7);
    const fichaLucas = await jugadores.crear(sub11, 'Lucas Gómez', 9);
    await jugadores.crear(sub13, 'Lucas Gómez', 9, await personaDe(fichaLucas.id));
    const fichaAna = await jugadores.crear(sub13, 'Ana Ríos', 4);
    juan = await personaDe(fichaJuan.id);
    lucas = await personaDe(fichaLucas.id);
    ana = await personaDe(fichaAna.id);

    const otroEquipo = await db.db.execute(
      sql`select id from equipos where academia_id = ${otraAcademiaId}`,
    );
    ajeno = await personaDe(
      (await jugadores.crear(otroEquipo[0].id as string, 'Niño Ajeno', 3)).id,
    );

    tokenAdmin = (await sesiones.crear(admin, 'academia')).token;
    tokenEntrenador = (await sesiones.crear(entrenador, 'academia')).token;
    tokenExtrano = (await sesiones.crear(extrano, 'academia')).token;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from academias where nombre like 'API %'`);
    for (const id of usuariosCreados)
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    await app.close();
  });

  describe('sesión', () => {
    it('sin sesión o con un token que no existe responde 401', async () => {
      await request(servidor()).get('/api/v1/yo').expect(401);
      await get('/yo', 'x'.repeat(43)).expect(401);
      await request(servidor()).get('/api/v1/yo').set('Authorization', 'Bearer corto').expect(401);
    });

    it('/yo trae al usuario y sus academias con el rol', async () => {
      const r = await get('/yo', tokenAdmin).expect(200);

      expect(cuerpo(r).usuario.nombre).toBe('API Marta');
      expect(cuerpo(r).cara).toBe('academia');
      expect(cuerpo(r).academias).toEqual([
        expect.objectContaining({
          id: academiaId,
          nombre: 'API Semillas',
          rol: 'admin',
          estadoCuenta: 'gracia',
          todosLosEquipos: true,
        }),
      ]);

      const e = await get('/yo', tokenEntrenador).expect(200);
      expect(cuerpo(e).academias).toEqual([
        expect.objectContaining({
          id: academiaId,
          nombre: 'API Semillas',
          rol: 'editor',
          estadoCuenta: 'gracia',
          todosLosEquipos: false,
        }),
      ]);
    });

    it('una sesión vencida no entra; una usada se renueva', async () => {
      const usuarioId = await nuevoUsuario('API Vencido');
      const hace40 = new Date(Date.now() - 40 * 24 * 3600 * 1000);
      const vencida = await sesiones.crear(usuarioId, 'academia', null, hace40);
      await get('/yo', vencida.token).expect(401);

      const hace2 = new Date(Date.now() - 2 * 24 * 3600 * 1000);
      const usada = await sesiones.crear(usuarioId, 'academia', null, hace2);
      const r = await get('/yo', usada.token).expect(200);
      expect(new Date(cuerpo(r).venceEn).getTime()).toBeGreaterThan(usada.sesion.venceEn.getTime());
    });

    it('salir revoca la sesión y borra la cookie', async () => {
      const usuarioId = await nuevoUsuario('API Sale');
      const { token } = await sesiones.crear(usuarioId, 'academia');

      const r = await enviar('post', '/auth/salir', token, {}).expect(204);
      expect(String(r.headers['set-cookie'])).toContain(`${COOKIE_SESION}=;`);
      await get('/yo', token).expect(401);
    });

    it('con cookie, escribir exige el encabezado del panel', async () => {
      const http = request(servidor());
      const cookie = `${COOKIE_SESION}=${tokenAdmin}`;

      await http.get('/api/v1/yo').set('Cookie', cookie).expect(200);
      await http
        .post(`/api/v1/academias/${academiaId}/sedes`)
        .set('Cookie', cookie)
        .send({ nombre: 'Sede Sin Encabezado' })
        .expect(403);
      await http
        .post(`/api/v1/academias/${academiaId}/sedes`)
        .set('Cookie', cookie)
        .set('X-Yako-Panel', '1')
        .send({ nombre: 'Sede Con Encabezado' })
        .expect(201);
    });

    it('una sesión de familia no entra al panel de la academia', async () => {
      const usuarioId = await nuevoUsuario('API Papá');
      const { token } = await sesiones.crear(usuarioId, 'familia');

      await get(`/academias/${academiaId}/equipos`, token).expect(403);
    });

    it('/yo con cara de familia no muestra las academias donde es staff', async () => {
      const { token } = await sesiones.crear(adminId, 'familia');
      const r = await get('/yo', token).expect(200);

      expect(cuerpo(r).cara).toBe('familia');
      expect(cuerpo(r).academias).toEqual([]);
    });

    it('al renovar una sesión de cookie reemite la cookie con el vencimiento nuevo', async () => {
      const usuarioId = await nuevoUsuario('API Cookie');
      const hace2 = new Date(Date.now() - 2 * 24 * 3600 * 1000);
      const usada = await sesiones.crear(usuarioId, 'academia', null, hace2);
      const http = request(servidor());

      const r = await http
        .get('/api/v1/yo')
        .set('Cookie', `${COOKIE_SESION}=${usada.token}`)
        .expect(200);
      const cookie = String(r.headers['set-cookie']);
      expect(cookie).toContain(`${COOKIE_SESION}=${usada.token};`);
      expect(cookie).toContain(`Expires=${new Date(cuerpo(r).venceEn).toUTCString()}`);

      // Recién renovada: el siguiente pedido no vuelve a mandarla.
      const otra = await http
        .get('/api/v1/yo')
        .set('Cookie', `${COOKIE_SESION}=${usada.token}`)
        .expect(200);
      expect(otra.headers['set-cookie']).toBeUndefined();

      // Por Bearer nunca se manda cookie.
      const bearer = await sesiones.crear(usuarioId, 'academia', null, hace2);
      const b = await get('/yo', bearer.token).expect(200);
      expect(b.headers['set-cookie']).toBeUndefined();
    });
  });

  describe('equipos', () => {
    it('el admin ve todos, con el número de niños', async () => {
      const r = await get(`/academias/${academiaId}/equipos`, tokenAdmin).expect(200);

      expect(
        cuerpo(r).equipos.map((e: { nombre: string; ninos: number }) => [e.nombre, e.ninos]),
      ).toEqual([
        ['Sub-11', 2],
        ['Sub-13', 2],
      ]);
      expect(cuerpo(r).equipos[1].entrenadores).toEqual(['API Camilo']);
    });

    it('el entrenador ve solo los suyos; alguien de otra academia, nada', async () => {
      const r = await get(`/academias/${academiaId}/equipos`, tokenEntrenador).expect(200);
      expect(cuerpo(r).equipos.map((e: { id: string }) => e.id)).toEqual([sub13]);

      await get(`/academias/${academiaId}/equipos`, tokenExtrano).expect(404);
    });

    it('busca por nombre o entrenador, sin tildes ni guiones', async () => {
      const porNombre = await get(`/academias/${academiaId}/equipos?q=sub 13`, tokenAdmin);
      expect(cuerpo(porNombre).equipos.map((e: { id: string }) => e.id)).toEqual([sub13]);

      const porProfe = await get(`/academias/${academiaId}/equipos?q=camilo`, tokenAdmin);
      expect(cuerpo(porProfe).equipos.map((e: { id: string }) => e.id)).toEqual([sub13]);
    });

    it('rechaza parámetros que no conoce o ids mal formados', async () => {
      await get(`/academias/${academiaId}/equipos?otro=1`, tokenAdmin).expect(400);
      await get('/academias/no-es-uuid/equipos', tokenAdmin).expect(400);
    });
  });

  describe('sedes y categorías', () => {
    it('el admin las crea y las asigna; el editor no puede', async () => {
      const sede = await enviar('post', `/academias/${academiaId}/sedes`, tokenAdmin, {
        nombre: 'Sede Norte',
      }).expect(201);
      const categoria = await enviar('post', `/academias/${academiaId}/categorias`, tokenAdmin, {
        nombre: 'Sub-13',
        orden: 13,
      }).expect(201);

      await enviar('post', `/academias/${academiaId}/sedes`, tokenEntrenador, {
        nombre: 'Sede Sur',
      }).expect(403);
      await enviar('post', `/academias/${academiaId}/sedes`, tokenAdmin, {
        nombre: '  Sede Norte ',
      }).expect(409);
      await enviar('post', `/academias/${academiaId}/categorias`, tokenAdmin, {
        nombre: 'Sub-13',
      }).expect(409);

      const r = await enviar('patch', `/academias/${academiaId}/equipos/${sub13}`, tokenAdmin, {
        sedeId: cuerpo(sede).sede.id,
        categoriaId: cuerpo(categoria).categoria.id,
      }).expect(200);

      expect(cuerpo(r).equipo.sede.nombre).toBe('Sede Norte');
      expect(cuerpo(r).equipo.categoria.nombre).toBe('Sub-13');

      const busqueda = await get(`/academias/${academiaId}/equipos?q=norte`, tokenAdmin);
      expect(cuerpo(busqueda).equipos.map((e: { id: string }) => e.id)).toEqual([sub13]);

      const sedes = await get(`/academias/${academiaId}/sedes`, tokenEntrenador).expect(200);
      expect(cuerpo(sedes).sedes.map((s: { nombre: string }) => s.nombre)).toContain('Sede Norte');
    });

    it('no asigna una sede de otra academia', async () => {
      const [{ id }] = (await db.db.execute(
        sql`insert into sedes (academia_id, nombre) values (${otraAcademiaId}, 'Ajena') returning id`,
      )) as unknown as { id: string }[];

      await enviar('patch', `/academias/${academiaId}/equipos/${sub11}`, tokenAdmin, {
        sedeId: id,
      }).expect(400);
    });

    it('rechaza nombres hechos solo de espacios', async () => {
      await enviar('post', `/academias/${academiaId}/sedes`, tokenAdmin, {
        nombre: '   ',
      }).expect(400);
      await enviar('post', `/academias/${academiaId}/categorias`, tokenAdmin, {
        nombre: '\t ',
      }).expect(400);
      await enviar('put', `/academias/${academiaId}/ninos/${juan}/acudientes`, tokenAdmin, {
        acudientes: [{ nombre: '  ', celular: '3101234567' }],
      }).expect(400);
    });

    it('un equipo que no existe o es de otra academia responde 404', async () => {
      const [{ id: ajeno }] = (await db.db.execute(
        sql`select id from equipos where academia_id = ${otraAcademiaId} limit 1`,
      )) as unknown as { id: string }[];

      await enviar('patch', `/academias/${academiaId}/equipos/${ajeno}`, tokenAdmin, {}).expect(
        404,
      );
      await enviar(
        'patch',
        `/academias/${academiaId}/equipos/00000000-0000-7000-8000-000000000000`,
        tokenAdmin,
        { sedeId: null },
      ).expect(404);
      await enviar('patch', `/academias/${academiaId}/equipos/${sub11}`, tokenAdmin, {}).expect(
        200,
      );
    });
  });

  describe('niños', () => {
    it('solo el admin ve el directorio', async () => {
      await get(`/academias/${academiaId}/ninos`, tokenEntrenador).expect(403);
      await get(`/academias/${academiaId}/ninos`, tokenExtrano).expect(404);
    });

    it('lista por pestaña, cuenta cada una y cada niño una vez', async () => {
      const r = await get(`/academias/${academiaId}/ninos`, tokenAdmin).expect(200);

      expect(cuerpo(r).conteos).toEqual({
        activos: 3,
        salida: 0,
        inactivos: 0,
        sinAcudiente: 3,
      });
      expect(cuerpo(r).items.map((n: { nombre: string }) => n.nombre)).toEqual([
        'Ana Ríos',
        'Juan Pérez',
        'Lucas Gómez',
      ]);
      const lucasFila = cuerpo(r).items.find((n) => n.personaId === lucas);
      expect(lucasFila?.equipos.map((e: { nombre: string }) => e.nombre)).toEqual([
        'Sub-11',
        'Sub-13',
      ]);
      expect(lucasFila?.pagos).toEqual({ estado: 'al_dia', saldo: 0, diasAtraso: 0 });
      expect(cuerpo(r)).toMatchObject({ pagina: 1, paginas: 1, total: 3, porPagina: 25 });
    });

    it('filtra por equipo y por categoría', async () => {
      const porEquipo = await get(`/academias/${academiaId}/ninos?equipo=${sub11}`, tokenAdmin);
      expect(
        cuerpo(porEquipo)
          .items.map((n: { personaId: string }) => n.personaId)
          .sort(),
      ).toEqual([juan, lucas].sort());

      const categorias = await get(`/academias/${academiaId}/categorias`, tokenAdmin);
      const sub13Cat = cuerpo(categorias).categorias.find(
        (c: { nombre: string }) => c.nombre === 'Sub-13',
      );
      const porCategoria = await get(
        `/academias/${academiaId}/ninos?categoria=${sub13Cat?.id}`,
        tokenAdmin,
      );
      expect(
        cuerpo(porCategoria)
          .items.map((n: { personaId: string }) => n.personaId)
          .sort(),
      ).toEqual([ana, lucas].sort());
    });

    it('rechaza filtros con valores que no existen', async () => {
      await get(`/academias/${academiaId}/ninos?pestana=todos`, tokenAdmin).expect(400);
      await get(`/academias/${academiaId}/ninos?pagina=0`, tokenAdmin).expect(400);
      await get(`/academias/${academiaId}/ninos?pagina=2`, tokenAdmin).expect(200);
    });

    it('la salida programada pasa a su pestaña', async () => {
      const usuarioId = usuariosCreados[0];
      await app.get(NinosService).programarInactivacion(academiaId, ana, usuarioId);

      const r = await get(`/academias/${academiaId}/ninos?pestana=salida`, tokenAdmin);
      expect(cuerpo(r).conteos).toEqual({
        activos: 2,
        salida: 1,
        inactivos: 0,
        sinAcudiente: 2,
      });
      expect(cuerpo(r).items.map((n: { personaId: string }) => n.personaId)).toEqual([ana]);

      await app.get(NinosService).cancelarInactivacion(academiaId, ana, usuarioId);
    });

    it('filtra niños sin acudiente con sinAcudiente=1', async () => {
      const r = await get(`/academias/${academiaId}/ninos?sinAcudiente=1`, tokenAdmin).expect(200);
      expect(
        cuerpo(r)
          .items.map((n: { personaId: string }) => n.personaId)
          .sort(),
      ).toEqual([ana, juan, lucas].sort());
    });

    it('no abre la ficha de un niño de otra academia', async () => {
      await get(`/academias/${academiaId}/ninos/${ajeno}`, tokenAdmin).expect(404);
      const r = await get(`/academias/${academiaId}/ninos/${juan}`, tokenAdmin).expect(200);
      expect(cuerpo(r).nino.nombre).toBe('Juan Pérez');
    });
  });

  describe('acudientes', () => {
    const ruta = () => `/academias/${academiaId}/ninos/${juan}/acudientes`;

    it('guarda los celulares en E.164 y se puede buscar por ellos', async () => {
      const r = await enviar('put', ruta(), tokenAdmin, {
        acudientes: [
          { nombre: 'Diana Herrera', celular: '310 234 2281', parentesco: 'Mamá' },
          { nombre: 'Jorge Herrera', celular: '+57 315-555-7790' },
        ],
      }).expect(200);

      expect(cuerpo(r).acudientes).toEqual([
        expect.objectContaining({
          nombre: 'Diana Herrera',
          celular: '+573102342281',
          vinculado: false,
        }),
        expect.objectContaining({
          nombre: 'Jorge Herrera',
          celular: '+573155557790',
          parentesco: null,
        }),
      ]);

      const busqueda = await get(`/academias/${academiaId}/ninos?q=2281`, tokenAdmin);
      expect(cuerpo(busqueda).items.map((n: { personaId: string }) => n.personaId)).toEqual([juan]);
    });

    it('al cambiar la lista, conserva el vínculo de quien sigue', async () => {
      const papaId = await nuevoUsuario('API Diana');
      await db.db.execute(
        sql`update acudientes_contacto set usuario_id = ${papaId} where celular = '+573102342281' and persona_id = ${juan}`,
      );

      const r = await enviar('put', ruta(), tokenAdmin, {
        acudientes: [{ nombre: 'Diana H.', celular: '3102342281' }],
      }).expect(200);

      expect(cuerpo(r).acudientes).toEqual([
        expect.objectContaining({ nombre: 'Diana H.', celular: '+573102342281', vinculado: true }),
      ]);
    });

    it('rechaza celulares no válidos, repetidos o de más', async () => {
      await enviar('put', ruta(), tokenAdmin, {
        acudientes: [{ nombre: 'Fijo', celular: '601 123 4567' }],
      }).expect(400);
      await enviar('put', ruta(), tokenAdmin, {
        acudientes: [
          { nombre: 'A', celular: '3101234567' },
          { nombre: 'B', celular: '+57 310 123 4567' },
        ],
      }).expect(400);
      await enviar('put', ruta(), tokenAdmin, {
        acudientes: Array.from({ length: 5 }, (_, i) => ({
          nombre: `A${i}`,
          celular: `310123456${i}`,
        })),
      }).expect(400);
    });

    it('quien ya tenía 3 los conserva, pero no suma otro', async () => {
      for (const n of [1, 2, 3]) {
        await db.db.execute(
          sql`insert into acudientes_contacto (persona_id, nombre, celular) values (${ana}, ${`A${n}`}, ${`+57310000000${n}`})`,
        );
      }
      const rutaAna = `/academias/${academiaId}/ninos/${ana}/acudientes`;
      const tres = [1, 2, 3].map((n) => ({ nombre: `B${n}`, celular: `310000000${n}` }));

      const r = await enviar('put', rutaAna, tokenAdmin, { acudientes: tres }).expect(200);
      expect(cuerpo(r).acudientes).toHaveLength(3);
      await enviar('put', rutaAna, tokenAdmin, {
        acudientes: [...tres.slice(0, 2), { nombre: 'Otro', celular: '3100000009' }],
      }).expect(400);
      await enviar('put', rutaAna, tokenAdmin, { acudientes: [] }).expect(200);
    });

    it('no edita los acudientes de un niño archivado', async () => {
      const [{ id }] = (await db.db.execute(
        sql`insert into personas (academia_id, nombre, estado) values (${academiaId}, 'API Archivado', 'archivado') returning id`,
      )) as unknown as { id: string }[];

      await enviar('put', `/academias/${academiaId}/ninos/${id}/acudientes`, tokenAdmin, {
        acudientes: [{ nombre: 'Alguien', celular: '3101234567' }],
      }).expect(404);
    });

    it('el editor no los cambia; nadie toca los de otra academia', async () => {
      await enviar('put', ruta(), tokenEntrenador, { acudientes: [] }).expect(403);
      await enviar('put', `/academias/${academiaId}/ninos/${ajeno}/acudientes`, tokenAdmin, {
        acudientes: [],
      }).expect(404);
    });
  });

  describe('asistencia y cartera', () => {
    it('el entrenador ve la asistencia de su equipo y no la de otro', async () => {
      const r = await get(`/equipos/${sub13}/asistencia`, tokenEntrenador).expect(200);
      expect(cuerpo(r)).toEqual({
        plantilla: 2,
        totalEntrenamientos: 0,
        promedio: null,
        sesiones: [],
      });

      await get(`/equipos/${sub11}/asistencia`, tokenEntrenador).expect(404);
      await get(`/equipos/${sub11}/asistencia`, tokenAdmin).expect(200);
    });

    it('el promedio cuenta solo a la plantilla de hoy y nunca pasa de 100', async () => {
      const equipoId = (await app.get(EquiposService).crear(academiaId, 'Sub-15', formato, adminId))
        .id;
      const jugadores = app.get(JugadoresService);
      const fichas = await Promise.all(
        ['Uno', 'Dos', 'Tres'].map((n, i) => jugadores.crear(equipoId, `API ${n}`, i + 1)),
      );
      const [{ id: entrenamientoId }] = (await db.db.execute(
        sql`insert into entrenamientos (equipo_id, fecha, creado_por) values (${equipoId}, '2026-01-10', ${adminId}) returning id`,
      )) as unknown as { id: string }[];

      for (const f of fichas) {
        await db.db.execute(
          sql`insert into entrenamiento_presentes (entrenamiento_id, jugador_id, creado_por) values (${entrenamientoId}, ${f.id}, ${adminId})`,
        );
      }
      // Uno se va del equipo: antes daba 3 presentes / (1 sesión × 2) = 150 %.
      await db.db.execute(sql`update jugadores set activo = false where id = ${fichas[2].id}`);

      const r = await get(`/equipos/${equipoId}/asistencia`, tokenAdmin).expect(200);
      expect(cuerpo(r)).toEqual({
        plantilla: 2,
        totalEntrenamientos: 1,
        promedio: 100,
        sesiones: [{ fecha: '2026-01-10', presentes: 3 }],
      });
    });

    it('la cartera es solo del admin', async () => {
      const r = await get(`/academias/${academiaId}/cartera`, tokenAdmin).expect(200);
      expect(cuerpo(r)).toMatchObject({ pendientes: [], totalPendiente: 0, totalVencido: 0 });

      await get(`/academias/${academiaId}/cartera`, tokenEntrenador).expect(403);
    });
  });

  describe('solo lectura', () => {
    it('con la factura de Yako sin pagar se puede leer pero no escribir', async () => {
      await db.db.execute(
        sql`update cuentas_academia set estado = 'solo_lectura' where academia_id = ${academiaId}`,
      );

      try {
        await get(`/academias/${academiaId}/ninos`, tokenAdmin).expect(200);
        await enviar('post', `/academias/${academiaId}/sedes`, tokenAdmin, {
          nombre: 'Sede Bloqueada',
        }).expect(403);
        await enviar('put', `/academias/${academiaId}/ninos/${juan}/acudientes`, tokenAdmin, {
          acudientes: [],
        }).expect(403);
      } finally {
        await db.db.execute(
          sql`update cuentas_academia set estado = 'gracia' where academia_id = ${academiaId}`,
        );
      }
    });
  });
});
