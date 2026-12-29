import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { type ObjetoR2, R2Service } from '../src/almacenamiento';
import { AccesosJugadorService } from '../src/api/accesos-jugador.service';
import { hashToken } from '../src/api/sesion';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  accesosJugador,
  acudientesContacto,
  autorizacionesAcudiente,
  entrenamientoPresentes,
  entrenamientos,
  jugadores,
  personas,
  usuarios,
} from '../src/db/schema';
import { EntrenamientosService } from '../src/entrenamientos/entrenamientos.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { EventosService } from '../src/eventos/eventos.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import { TiemposService } from '../src/partidos/tiempos.service';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
const UN_ID = '11111111-1111-4111-8111-111111111111';
const MINUTO_MS = 60_000;
const DIA_MS = 24 * 60 * MINUTO_MS;

interface Ruta {
  metodo: string;
  ruta: string;
}
interface Capa {
  route?: { path: string; methods: Record<string, boolean> };
}

/** Las rutas que la API sirve de verdad, no las que dice la documentación. */
function rutasDeLaApi(app: INestApplication): Ruta[] {
  const express = app.getHttpAdapter().getInstance() as {
    router?: { stack: Capa[] };
    _router?: { stack: Capa[] };
  };

  return ((express.router ?? express._router)?.stack ?? []).flatMap(({ route }) =>
    route && route.path.startsWith('/api/v1')
      ? Object.keys(route.methods).map((metodo) => ({
          metodo,
          ruta: route.path.replace(/:\w+/g, UN_ID),
        }))
      : [],
  );
}

/**
 * La vista del jugador: cómo entra el niño, qué ve y, sobre todo, qué no.
 */
describe('Vista del jugador (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let accesos: AccesosJugadorService;

  const fotos = new Map<string, ObjetoR2>();
  const usuariosCreados: string[] = [];
  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  const hoy = hoyLocal();
  let academiaId: string;
  let adminId: string;
  let padreId: string;
  let equipoId: string;
  let tomas: string;
  let mateo: string;
  let personaTomas: string;
  let personaMateo: string;
  let jugado: string;
  let sinTomas: string;
  let ajeno: string;
  let proximo: string;
  let tokenAdmin: string;
  let tokenPadre: string;
  let tokenOtroPadre: string;

  const servidor = (): App => app.getHttpServer() as App;
  const pedir = (metodo: string, ruta: string, token?: string, cuerpo?: object) => {
    const p = request(servidor())[metodo as 'get'](ruta);
    if (token) void p.set('Authorization', `Bearer ${token}`);
    return cuerpo ? p.send(cuerpo) : p;
  };
  const get = (ruta: string, token: string) => pedir('get', `/api/v1${ruta}`, token);
  const post = (ruta: string, cuerpo?: object, token?: string) =>
    pedir('post', `/api/v1${ruta}`, token, cuerpo);
  const borrar = (ruta: string, token: string) => pedir('delete', `/api/v1${ruta}`, token);
  const rutaAcceso = (persona = personaTomas) => `/familia/hijos/${persona}/acceso-jugador`;

  const darEnlace = async (): Promise<string> => {
    const r = await post(rutaAcceso(), { autorizado: true }, tokenPadre).expect(201);
    return (r.body as { token: string }).token;
  };
  const entrar = async (): Promise<string> => {
    const r = await post('/auth/jugador', { token: await darEnlace() })
      .set('User-Agent', IPHONE)
      .expect(200);
    return (r.body as { token: string }).token;
  };
  const aparatos = async () =>
    (
      (await get(rutaAcceso(), tokenPadre).expect(200)).body as {
        autorizado: boolean;
        aparatos: { id: string; dispositivo: string }[];
      }
    ).aparatos;

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  const vincular = async () => {
    await db.db.insert(acudientesContacto).values({
      personaId: personaTomas,
      nombre: 'Mamá Tomás',
      celular: '+573105550101',
      usuarioId: padreId,
      anotadoPor: adminId,
    });
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(R2Service)
      .useValue({
        activo: true,
        obtener: (clave: string) => Promise.resolve(fotos.get(clave) ?? null),
        eliminar: (clave: string) => Promise.resolve(void fotos.delete(clave)),
      })
      .compile();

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
    accesos = app.get(AccesosJugadorService);
    const sesiones = app.get(SesionesService);
    const equiposSvc = app.get(EquiposService);
    const jugadoresSvc = app.get(JugadoresService);
    const partidosSvc = app.get(PartidosService);
    const tiempos = app.get(TiemposService);
    const eventos = app.get(EventosService);

    adminId = await nuevoUsuario('JUG Admin');
    padreId = await nuevoUsuario('JUG Mamá Tomás');
    const otroPadre = await nuevoUsuario('JUG Papá Mateo');
    academiaId = (await app.get(AcademiasService).crear('Academia Vista Jugador')).id;
    equipoId = (await equiposSvc.crear(academiaId, 'Sub-11', formato, adminId)).id;
    const otroEquipo = (await equiposSvc.crear(academiaId, 'Sub-13', formato, adminId)).id;
    tomas = (await jugadoresSvc.crear(equipoId, 'Tomás Herrera', 7)).id;
    mateo = (await jugadoresSvc.crear(equipoId, 'Mateo Suárez', 9)).id;
    await db.db.update(jugadores).set({ posicion: 'mediocampista' }).where(eq(jugadores.id, tomas));
    const filas = await db.db
      .select({ id: jugadores.id, personaId: jugadores.personaId })
      .from(jugadores)
      .where(inArray(jugadores.id, [tomas, mateo]));
    personaTomas = filas.find((f) => f.id === tomas)?.personaId ?? '';
    personaMateo = filas.find((f) => f.id === mateo)?.personaId ?? '';
    await vincular();
    await db.db.insert(acudientesContacto).values({
      personaId: personaMateo,
      nombre: 'Papá Mateo',
      celular: '+573105550202',
      usuarioId: otroPadre,
      anotadoPor: adminId,
    });

    const nuevoPartido = async (rival: string, dias: number, equipo = equipoId) =>
      (
        await partidosSvc.crear({
          equipoId: equipo,
          rival,
          fecha: sumarDias(hoy, dias),
          formato,
          creadoPor: adminId,
        })
      ).id;
    const jugar = async (
      partidoId: string,
      titulares: string[],
      hechos: readonly (readonly [string, string | null, 'propio' | 'rival'])[],
      marcador: { propio: number; rival: number },
    ) => {
      await tiempos.iniciarEnVivo(partidoId, adminId, titulares);
      for (const [tipo, jugadorId, equipoOrigen] of hechos) {
        await eventos.registrar({
          partidoId,
          tipo: tipo as 'gol',
          equipoOrigen,
          jugadorId: jugadorId ?? undefined,
          reportadoPor: adminId,
          forzar: true,
        });
      }
      await partidosSvc.cerrar(partidoId, adminId, marcador);
    };

    // En enero los partidos de "hace unos días" caerían en la temporada pasada.
    const atras = Math.min(3, Number(hoy.slice(8)) - 1 + (hoy.slice(5, 7) === '01' ? 0 : 3));
    jugado = await nuevoPartido('Club Andino', -atras);
    await jugar(
      jugado,
      [tomas, mateo],
      [
        ['gol', tomas, 'propio'],
        ['recuperacion', tomas, 'propio'],
        ['recuperacion', tomas, 'propio'],
        ['gol', mateo, 'propio'],
        ['gol', null, 'rival'],
      ],
      { propio: 2, rival: 1 },
    );
    sinTomas = await nuevoPartido('Real Bosa', -atras);
    await jugar(sinTomas, [mateo], [['gol', mateo, 'propio']], { propio: 1, rival: 0 });
    ajeno = await nuevoPartido('Halcones', -atras, otroEquipo);
    await jugar(ajeno, [], [], { propio: 0, rival: 0 });
    proximo = await nuevoPartido('Tigres', 5);
    // Quedó sin cerrar: no es un próximo partido.
    await nuevoPartido('Olvidado', -atras - 1);

    // Entrena dos días por semana, más una sesión puntual en un día distinto.
    const dia = (n: number) => new Date(`${sumarDias(hoy, n)}T00:00:00Z`).getUTCDay();
    const entrenos = app.get(EntrenamientosService);
    await entrenos.crearRecurrente(equipoId, [dia(1), dia(3)], adminId, hoy);
    await entrenos.crearPuntual(equipoId, sumarDias(hoy, 2), adminId);
    const [hecho] = await db.db
      .insert(entrenamientos)
      .values({ equipoId, fecha: hoy, creadoPor: adminId })
      .onConflictDoNothing()
      .returning({ id: entrenamientos.id });
    await db.db.insert(entrenamientoPresentes).values(
      [tomas, mateo].map((jugadorId) => ({
        entrenamientoId: hecho.id,
        jugadorId,
        creadoPor: adminId,
      })),
    );

    tokenAdmin = (await sesiones.crear(adminId, 'academia', 'test')).token;
    tokenPadre = (await sesiones.crear(padreId, 'familia', 'test')).token;
    tokenOtroPadre = (await sesiones.crear(otroPadre, 'familia', 'test')).token;
  });

  afterAll(async () => {
    if (db && academiaId) await db.db.execute(sql`delete from academias where id = ${academiaId}`);
    if (db && usuariosCreados.length > 0) {
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }
    await app?.close();
  });

  describe('cómo entra', () => {
    it('sin la autorización expresa no hay enlace, y nadie da acceso a un niño ajeno', async () => {
      await post(rutaAcceso(), { autorizado: false }, tokenPadre).expect(400);
      await post(rutaAcceso(), {}, tokenPadre).expect(400);
      await post(rutaAcceso(), { autorizado: true }, tokenOtroPadre).expect(404);
      await post(rutaAcceso(personaMateo), { autorizado: true }, tokenPadre).expect(404);
      await post(rutaAcceso(), { autorizado: true }, tokenAdmin).expect(403);
      await get(rutaAcceso(), tokenOtroPadre).expect(404);

      const filas = await db.db
        .select()
        .from(accesosJugador)
        .where(eq(accesosJugador.academiaId, academiaId));
      expect(filas).toEqual([]);
    });

    it('la vista previa no gasta el enlace; entrar sí, una sola vez', async () => {
      const token = await darEnlace();

      for (let i = 0; i < 2; i++) {
        const previa = await post('/auth/jugador/vista', { token }).expect(200);
        expect(previa.body).toEqual({
          nombre: 'Tomás',
          academiaNombre: 'Academia Vista Jugador',
          equipoNombre: 'Sub-11',
          nivel: { nivel: expect.any(String) as string, numero: expect.any(Number) as number },
        });
      }

      // Dos aparatos a la vez: entra uno.
      const intentos = await Promise.all([
        post('/auth/jugador', { token }),
        post('/auth/jugador', { token }),
      ]);
      expect(intentos.map((r) => r.status).sort()).toEqual([200, 404]);
      const sesion = (intentos.find((r) => r.status === 200)?.body as { token: string }).token;
      await get('/jugador/yo', sesion).expect(200);
      await post('/auth/jugador/vista', { token }).expect(404);

      // En la base solo quedan los hashes.
      const [fila] = await db.db
        .select()
        .from(accesosJugador)
        .where(eq(accesosJugador.enlaceHash, hashToken(token)));
      expect(fila.sesionHash).toBe(hashToken(sesion));
      expect(JSON.stringify(fila)).not.toContain(token);
      expect(JSON.stringify(fila)).not.toContain(sesion);
    });

    it('vence a los 15 minutos, y uno nuevo apaga el anterior sin usar', async () => {
      const viejo = await darEnlace();
      await expect(
        accesos.canjear(viejo, IPHONE, new Date(Date.now() + 16 * MINUTO_MS)),
      ).rejects.toThrow('Este enlace ya no sirve');

      const nuevo = await darEnlace();
      await post('/auth/jugador', { token: viejo }).expect(404);
      await post('/auth/jugador', { token: nuevo }).expect(200);
    });

    it('la sesión dura 90 días y se renueva al usarla', async () => {
      const sesion = await entrar();
      const enDias = (n: number) => new Date(Date.now() + n * DIA_MS);

      expect(await accesos.validar(sesion, enDias(91))).toBeNull();
      const renovada = await accesos.validar(sesion, enDias(80));
      expect(renovada?.venceEn.getTime()).toBeGreaterThan(enDias(169).getTime());
      expect(await accesos.validar(sesion, enDias(160))).not.toBeNull();
    });
  });

  describe('qué no puede hacer', () => {
    it('su token no sirve en ninguna ruta de adultos, ni el de un adulto en las suyas', async () => {
      const sesion = await entrar();
      const rutas = rutasDeLaApi(app);
      const suyas = rutas.filter((r) => r.ruta.startsWith('/api/v1/jugador/'));
      const conSesion: Ruta[] = [];

      for (const r of rutas.filter((x) => !suyas.includes(x))) {
        if ((await pedir(r.metodo, r.ruta)).status === 401) conSesion.push(r);
      }
      // Si esto baja, la prueba dejó de mirar las rutas.
      expect(conSesion.length).toBeGreaterThan(120);
      expect(suyas.length).toBe(24);

      const abiertas: string[] = [];
      for (const r of conSesion) {
        const porHeader = await pedir(r.metodo, r.ruta, sesion);
        const porCookie = await pedir(r.metodo, r.ruta)
          .set('Cookie', `yako_sesion=${sesion}`)
          .set('x-yako-panel', '1');
        if (porHeader.status !== 401 || porCookie.status !== 401) {
          abiertas.push(`${r.metodo} ${r.ruta}`);
        }
      }
      for (const r of suyas) {
        for (const token of [tokenPadre, tokenAdmin]) {
          const res = await pedir(r.metodo, r.ruta, token).set('Cookie', `yako_sesion=${token}`);
          if (res.status !== 401) abiertas.push(`${r.metodo} ${r.ruta} (adulto)`);
        }
      }
      expect(abiertas).toEqual([]);
    }, 60_000);

    it('ninguna respuesta trae pagos, celulares, datos de los papás ni otros niños', async () => {
      const sesion = await entrar();
      const respuestas = await Promise.all(
        [
          '/jugador/yo',
          '/jugador/inicio',
          '/jugador/partidos',
          `/jugador/partidos/${jugado}`,
          `/jugador/partidos/${sinTomas}`,
          '/jugador/entrenos',
          '/jugador/insignias',
        ].map(async (r) => (await get(r, sesion).expect(200)).body as unknown),
      );
      const texto = JSON.stringify(respuestas);

      for (const prohibido of [
        'Mateo',
        'Suárez',
        mateo,
        personaMateo,
        'Mamá',
        '+57310',
        padreId,
        adminId,
        personaTomas,
        tomas,
      ]) {
        expect(texto).not.toContain(prohibido);
      }
      expect(texto).not.toMatch(/pago|saldo|celular|acudiente|cobro/i);

      await get(`/jugador/partidos/${ajeno}`, sesion).expect(404);
    });
  });

  describe('qué ve', () => {
    it('su ficha con promedios, lo que viene y su último partido', async () => {
      const r = await get('/jugador/inicio', await entrar()).expect(200);

      expect(r.body).toEqual(
        expect.objectContaining({
          equipos: [
            expect.objectContaining({
              equipoNombre: 'Sub-11',
              dorsal: 7,
              posicion: 'MED',
              partidos: 1,
              promedio: expect.any(Number) as number,
              asistencia: { presentes: 1, total: 1, porcentaje: 100 },
              destacadas: [
                { campo: 'goles', nombre: 'Gol', porPartido: 1, total: 1 },
                { campo: 'recuperaciones', nombre: 'Recuperaciones', porPartido: 2, total: 2 },
              ],
            }),
          ],
          proximoPartido: expect.objectContaining({ id: proximo }) as object,
          ultimoPartido: expect.objectContaining({ id: jugado }) as object,
        }),
      );
    });

    it('sus partidos con su nota, y los que no jugó marcados', async () => {
      const sesion = await entrar();
      const body = (await get('/jugador/partidos', sesion).expect(200)).body as {
        resumen: { partidos: number; goles: number };
        proximos: { id: string }[];
        jugados: { id: string; yo: { jugo: boolean; nota: number | null } }[];
      };

      expect(body.resumen).toEqual(expect.objectContaining({ partidos: 1, goles: 1 }));
      expect(body.proximos.map((p) => p.id)).toEqual([proximo]);
      expect(body.jugados).toHaveLength(2);
      expect(body.jugados.find((p) => p.id === jugado)?.yo.nota).toEqual(expect.any(Number));
      expect(body.jugados.find((p) => p.id === sinTomas)?.yo).toEqual(
        expect.objectContaining({ jugo: false, nota: null }),
      );

      const ficha = (await get(`/jugador/partidos/${jugado}`, sesion).expect(200)).body as {
        ficha: { goles: { texto: string }[]; yo: { jugadas: { campo: string }[] } };
      };
      expect(ficha.ficha.goles.map((g) => g.texto).sort()).toEqual([
        'Gol del equipo',
        'Gol del rival',
        'Gol tuyo',
      ]);
      expect(ficha.ficha.yo.jugadas.map((j) => j.campo)).toEqual(['goles', 'recuperaciones']);
    });

    it('sus entrenos de 14 días, con el puntual, y su asistencia', async () => {
      const body = (await get('/jugador/entrenos', await entrar()).expect(200)).body as {
        proximos: { fecha: string }[];
        racha: number;
        porMes: { mes: string; presentes: number; total: number }[];
      };

      expect(body.proximos.map((p) => p.fecha)).toEqual(
        [0, 1, 2, 3, 8, 10].map((n) => sumarDias(hoy, n)),
      );
      expect(body.racha).toBe(1);
      expect(body.porMes).toEqual([
        { mes: hoy.slice(0, 7), presentes: 1, total: 1, porcentaje: 100 },
      ]);
    });

    it('su foto, sin su id en la ruta; si no tiene, 404', async () => {
      const sesion = await entrar();
      await get('/jugador/foto', sesion).expect(404);

      const clave = `fotos-menores/${academiaId}/${personaTomas}/abc123.png`;
      fotos.set(clave, { buffer: Buffer.from('imagen'), contentType: 'image/png' });
      await db.db
        .update(personas)
        .set({ fotoUrl: `r2://${clave}` })
        .where(eq(personas.id, personaTomas));

      const yo = await get('/jugador/yo', sesion).expect(200);
      expect((yo.body as { fotoUrl: string }).fotoUrl).toBe('/api/jugador/foto?v=abc123');
      // La misma en otra sesión: el panel reconoce al niño sin su identificador.
      const { huella } = yo.body as { huella: string };
      expect(huella).toMatch(/^[0-9a-f]{16}$/);
      expect((await get('/jugador/yo', await entrar()).expect(200)).body).toMatchObject({ huella });
      const foto = await get('/jugador/foto', sesion).expect(200);
      expect(foto.headers['content-type']).toMatch(/^image\/png/);
      expect(foto.headers['cache-control']).toContain('private');
    });
  });

  describe('cuándo se corta', () => {
    it('el acudiente ve los aparatos y quita uno; el otro sigue', async () => {
      await borrar(rutaAcceso(), tokenPadre).expect(204);
      const [uno, dos] = [await entrar(), await entrar()];
      const lista = await aparatos();
      expect(lista.map((a) => a.dispositivo)).toEqual(['iPhone', 'iPhone']);

      await borrar(`${rutaAcceso(personaMateo)}/${lista[0].id}`, tokenOtroPadre).expect(404);
      await borrar(`${rutaAcceso()}/${lista[0].id}`, tokenPadre).expect(204);
      await get('/jugador/yo', dos).expect(401);
      await get('/jugador/yo', uno).expect(200);
      expect(await aparatos()).toHaveLength(1);
    });

    it('quitar todo revoca el permiso, y volver a darlo no revive lo de antes', async () => {
      const sesion = await entrar();
      const pendiente = await darEnlace();
      await borrar(rutaAcceso(), tokenPadre).expect(204);
      await get('/jugador/yo', sesion).expect(401);
      await post('/auth/jugador', { token: pendiente }).expect(404);
      const vigentes = await db.db
        .select()
        .from(autorizacionesAcudiente)
        .where(
          and(
            eq(autorizacionesAcudiente.personaId, personaTomas),
            eq(autorizacionesAcudiente.tipo, 'acceso_jugador'),
            isNull(autorizacionesAcudiente.revocadaEn),
          ),
        );
      expect(vigentes).toEqual([]);

      await entrar();
      await get('/jugador/yo', sesion).expect(401);
    });

    it('el niño sale solo de su aparato', async () => {
      const [uno, dos] = [await entrar(), await entrar()];
      await post('/jugador/salir', undefined, uno).expect(204);
      await get('/jugador/yo', uno).expect(401);
      await get('/jugador/yo', dos).expect(200);
    });

    it('si quien lo autorizó deja de ser su acudiente, se corta', async () => {
      const sesion = await entrar();
      const enlace = await darEnlace();
      await db.db.delete(acudientesContacto).where(eq(acudientesContacto.personaId, personaTomas));

      await get('/jugador/yo', sesion).expect(401);
      await post('/auth/jugador/vista', { token: enlace }).expect(404);
      await post('/auth/jugador', { token: enlace }).expect(404);
      await vincular();
    });

    it('si el niño se retira de la academia, se corta', async () => {
      const sesion = await entrar();
      const estado = (e: 'activo' | 'inactivo') =>
        db.db.update(personas).set({ estado: e }).where(eq(personas.id, personaTomas));

      await estado('inactivo');
      await get('/jugador/yo', sesion).expect(401);
      await estado('activo');
    });

    it('la exportación los menciona y anonimizar al niño los borra', async () => {
      const sesion = await entrar();
      const datos = (await get('/familia/datos/exportar', tokenPadre).expect(200)).body as {
        hijos: { accesosJugador: { dispositivo: string; revocadoEn: string | null }[] }[];
      };
      expect(datos.hijos[0].accesosJugador[0]).toEqual(
        expect.objectContaining({ dispositivo: 'iPhone', revocadoEn: null }),
      );

      const creada = await post(
        '/familia/privacidad/solicitudes',
        {
          personaId: personaTomas,
          tipo: 'supresion',
          motivo: 'Pedimos borrar los datos de Tomás de la academia.',
        },
        tokenPadre,
      ).expect(201);
      const { id } = (creada.body as { solicitud: { id: string } }).solicitud;
      await pedir(
        'patch',
        `/api/v1/academias/${academiaId}/privacidad/solicitudes/${id}`,
        tokenAdmin,
        {
          estado: 'atendida',
          respuesta: 'Se borraron los datos personales del menor.',
          anonimizarMenor: true,
        },
      ).expect(200);

      await get('/jugador/yo', sesion).expect(401);
      const quedan = await db.db
        .select()
        .from(accesosJugador)
        .where(eq(accesosJugador.personaId, personaTomas));
      expect(quedan).toEqual([]);
    });
  });
});
