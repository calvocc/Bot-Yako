import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { type ObjetoR2, R2Service } from '../src/almacenamiento';
import {
  FamiliaresInvitadosService,
  type FamiliarDeEquipo,
  type FamiliarDeNino,
} from '../src/api/familiares-invitados.service';
import { hashToken } from '../src/api/sesion';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academiaPersonal,
  acudientesContacto,
  comunidadBloqueosGraves,
  denunciasFoto,
  familiaresInvitados,
  fotoPersonas,
  fotos,
  jugadores,
  personas,
  reacciones,
  usuarios,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { EventosService } from '../src/eventos/eventos.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { NinosService } from '../src/ninos/ninos.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import { TiemposService } from '../src/partidos/tiempos.service';
import { AutorizacionesService } from '../src/retencion/autorizaciones.service';

const UN_ID = '11111111-1111-4111-8111-111111111111';
const DIA_MS = 24 * 60 * 60_000;

interface Enlace {
  id: string;
  token: string;
  venceEn: string;
}
interface Lista {
  maximo: number;
  cupos: number;
  familiares: FamiliarDeNino[];
}
interface Muro {
  abierto: boolean;
  publicaciones: {
    id: string;
    tipo: string;
    partido: { id: string; marcadorPropio: number | null } | null;
    goles: unknown[];
    propio: string[] | null;
    jugador: { nombre: string } | null;
    resumen: string[];
    miReaccion: string | null;
    conteo: Record<string, number>;
    reaccionaron: { nombre: string; tipo: string }[] | null;
    fotos: { id: string }[];
  }[];
}
interface Capa {
  route?: { path: string; methods: Record<string, boolean> };
}

/** Familiares invitados (Comunidad, entrega 3): cómo entran, qué ven y, sobre todo, qué no. */
describe('Familiares invitados (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let familiares: FamiliaresInvitadosService;
  let autorizaciones: AutorizacionesService;

  const objetos = new Map<string, ObjetoR2>();
  const usuariosCreados: string[] = [];
  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  const hoy = hoyLocal();

  let academiaId: string;
  let adminId: string;
  let entrenadorId: string;
  let mamaId: string;
  let papaId: string;
  let otraMamaId: string;
  let equipoId: string;
  let otroEquipoId: string;
  let terceroId: string;
  let tomas: string;
  let mateo: string;
  let personaTomas: string;
  let personaMateo: string;
  let personaSara: string;
  let jugado: string;
  let ajeno: string;
  let fotoTomas: string;
  let fotoMateo: string;
  let fotoProfe: string;
  let tokenAdmin: string;
  let tokenEntrenador: string;
  let tokenMama: string;
  let tokenPapa: string;
  let tokenOtraMama: string;

  const servidor = (): App => app.getHttpServer() as App;
  const pedir = (metodo: string, ruta: string, token?: string, cuerpo?: object) => {
    const p = request(servidor())[metodo as 'get'](`/api/v1${ruta}`);
    if (token) void p.set('Authorization', `Bearer ${token}`);
    return cuerpo ? p.send(cuerpo) : p;
  };
  const get = (ruta: string, token: string) => pedir('get', ruta, token);
  const post = (ruta: string, cuerpo?: object, token?: string) =>
    pedir('post', ruta, token, cuerpo);
  const put = (ruta: string, token: string, cuerpo: object) => pedir('put', ruta, token, cuerpo);
  const borrar = (ruta: string, token: string) => pedir('delete', ruta, token);

  const lasDe = (persona = personaTomas) => `/familia/hijos/${persona}/familiares`;
  const abuela = { nombre: 'Rosa Herrera', parentesco: 'Abuela', autorizado: true };
  const invitar = async (token = tokenMama, persona = personaTomas, datos = abuela) =>
    (await post(lasDe(persona), datos, token).expect(201)).body as Enlace;
  const canjear = async (enlace: Enlace) =>
    (
      (await post('/auth/familiar', { token: enlace.token, compromiso: true }).expect(200))
        .body as { token: string }
    ).token;
  const entrar = async (token?: string, persona?: string) => {
    const enlace = await invitar(token, persona);
    return { id: enlace.id, sesion: await canjear(enlace) };
  };
  const lista = async (token = tokenMama, persona = personaTomas) =>
    (await get(lasDe(persona), token).expect(200)).body as Lista;
  const muroDe = async (sesion: string, equipo = equipoId) =>
    (await get(`/familiar/equipos/${equipo}/muro`, sesion).expect(200)).body as Muro;
  const autorizar = (usuarioId: string, personaId: string, autorizado: boolean) =>
    autorizaciones.actualizarParaUsuario({
      usuarioId,
      personaId,
      autorizado,
      canal: 'panel',
      tipo: 'muro_equipo',
    });

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(R2Service)
      .useValue({
        activo: true,
        obtener: (clave: string) => Promise.resolve(objetos.get(clave) ?? null),
        eliminar: (clave: string) => Promise.resolve(objetos.delete(clave)),
      })
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = app.get(DbService);
    familiares = app.get(FamiliaresInvitadosService);
    autorizaciones = app.get(AutorizacionesService);
    const sesiones = app.get(SesionesService);
    const equiposSvc = app.get(EquiposService);
    const jugadoresSvc = app.get(JugadoresService);
    const partidosSvc = app.get(PartidosService);
    const tiempos = app.get(TiemposService);
    const eventos = app.get(EventosService);

    const usuario = async (nombre: string) => {
      const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
      usuariosCreados.push(u.id);
      return u.id;
    };
    adminId = await usuario('FAM Admin');
    entrenadorId = await usuario('Andrés Polo');
    mamaId = await usuario('dianita_88');
    papaId = await usuario('FAM Papá Tomás');
    otraMamaId = await usuario('Paola Secreta');

    academiaId = (await app.get(AcademiasService).crear('Academia Familiares')).id;
    equipoId = (await equiposSvc.crear(academiaId, 'Sub-11', formato, adminId)).id;
    otroEquipoId = (await equiposSvc.crear(academiaId, 'Sub-9', formato, adminId)).id;
    terceroId = (await equiposSvc.crear(academiaId, 'Sub-7', formato, adminId)).id;
    await db.db.insert(academiaPersonal).values({
      academiaId,
      usuarioId: entrenadorId,
      nombre: 'Andrés Polo',
      cargo: 'Entrenador',
      estado: 'activo',
      rolBase: 'editor',
      todosLosEquipos: true,
      permisos: ['equipos_ver', 'equipos_editar'],
    });
    tomas = (await jugadoresSvc.crear(equipoId, 'Tomás Herrera', 10)).id;
    mateo = (await jugadoresSvc.crear(equipoId, 'Mateo Suárez', 9)).id;
    const sara = (await jugadoresSvc.crear(otroEquipoId, 'Sara Herrera', 7)).id;
    const fichas = await db.db
      .select({ id: jugadores.id, personaId: jugadores.personaId })
      .from(jugadores)
      .where(inArray(jugadores.id, [tomas, mateo, sara]));
    const personaDe = (id: string) => fichas.find((f) => f.id === id)?.personaId ?? '';
    [personaTomas, personaMateo, personaSara] = [tomas, mateo, sara].map(personaDe);

    const acudiente = (personaId: string, usuarioId: string, nombre: string, parentesco: string) =>
      db.db.insert(acudientesContacto).values({
        personaId,
        usuarioId,
        nombre,
        parentesco,
        celular: `+5731055${String(Math.floor(Math.random() * 90_000) + 10_000)}`,
        anotadoPor: adminId,
      });
    await acudiente(personaTomas, mamaId, 'Diana Herrera', 'Mamá');
    await acudiente(personaSara, mamaId, 'Diana Herrera', 'Mamá');
    await acudiente(personaTomas, papaId, 'Carlos Herrera', 'Papá');
    await acudiente(personaMateo, otraMamaId, 'Paola Suárez', 'Mamá');

    const jugar = async (equipo: string, rival: string, titulares: string[], goles: string[]) => {
      const { id } = await partidosSvc.crear({
        equipoId: equipo,
        rival,
        fecha: sumarDias(hoy, hoy.slice(5) === '01-01' ? 0 : -1),
        formato,
        creadoPor: adminId,
      });
      await tiempos.iniciarEnVivo(id, adminId, titulares);
      for (const jugadorId of goles) {
        await eventos.registrar({
          partidoId: id,
          tipo: 'gol',
          equipoOrigen: 'propio',
          jugadorId,
          reportadoPor: adminId,
          forzar: true,
        });
      }
      await partidosSvc.cerrar(id, adminId, { propio: goles.length, rival: 1 });
      return id;
    };
    jugado = await jugar(equipoId, 'Club Andino', [tomas, mateo], [tomas, mateo, mateo]);
    ajeno = await jugar(otroEquipoId, 'Halcones', [sara], [sara]);

    for (const [u, p] of [
      [mamaId, personaTomas],
      [otraMamaId, personaMateo],
    ]) {
      await autorizar(u, p, true);
      await autorizaciones.actualizarParaUsuario({
        usuarioId: u,
        personaId: p,
        autorizado: true,
        canal: 'panel',
        tipo: 'foto_comunidad',
      });
    }

    const subir = async (subidaPor: string, jugadorId: string | null, marcados: string[]) => {
      const claveR2 = `prueba/${Math.random()}`;
      objetos.set(claveR2, { buffer: Buffer.from('foto'), contentType: 'image/jpeg' });
      const [f] = await db.db
        .insert(fotos)
        .values({
          academiaId,
          equipoId,
          partidoId: jugado,
          jugadorId,
          subidaPor,
          claveR2,
          mimeType: 'image/jpeg',
        })
        .returning({ id: fotos.id });
      await db.db
        .insert(fotoPersonas)
        .values(marcados.map((personaId) => ({ fotoId: f.id, personaId })));
      return f.id;
    };
    fotoTomas = await subir(mamaId, tomas, [personaTomas]);
    fotoMateo = await subir(otraMamaId, mateo, [personaMateo, personaTomas]);
    fotoProfe = await subir(entrenadorId, null, [personaMateo]);

    tokenAdmin = (await sesiones.crear(adminId, 'academia', 'test')).token;
    tokenEntrenador = (await sesiones.crear(entrenadorId, 'academia', 'test')).token;
    tokenMama = (await sesiones.crear(mamaId, 'familia', 'test')).token;
    tokenPapa = (await sesiones.crear(papaId, 'familia', 'test')).token;
    tokenOtraMama = (await sesiones.crear(otraMamaId, 'familia', 'test')).token;
  });

  afterEach(async () => {
    await db.db
      .delete(familiaresInvitados)
      .where(inArray(familiaresInvitados.personaId, [personaTomas, personaMateo, personaSara]));
    await db.db.delete(denunciasFoto).where(eq(denunciasFoto.academiaId, academiaId));
    await db.db.update(fotos).set({ estado: 'visible' }).where(eq(fotos.academiaId, academiaId));
  });

  afterAll(async () => {
    if (db && academiaId) await db.db.execute(sql`delete from academias where id = ${academiaId}`);
    if (db && usuariosCreados.length > 0) {
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }
    await app?.close();
  });

  describe('cómo entra', () => {
    it('solo lo invita un acudiente del niño, con autorización y parentesco', async () => {
      await post(lasDe(), { ...abuela, autorizado: false }, tokenMama).expect(400);
      await post(lasDe(), { ...abuela, nombre: ' ' }, tokenMama).expect(400);
      await post(lasDe(), { ...abuela, parentesco: 'Vecino' }, tokenMama).expect(400);
      await post(lasDe(), abuela, tokenOtraMama).expect(404);
      await post(lasDe(), abuela, tokenAdmin).expect(403);
      await get(lasDe(), tokenOtraMama).expect(404);
      expect((await lista()).familiares).toEqual([]);
    });

    it('la vista previa no gasta el enlace; se entra una sola vez y con el compromiso', async () => {
      const enlace = await invitar();
      const { token } = enlace;
      const dias = (new Date(enlace.venceEn).getTime() - Date.now()) / DIA_MS;
      expect(dias).toBeGreaterThan(2.99);
      expect(dias).toBeLessThanOrEqual(3);

      expect((await post('/auth/familiar/vista', { token }).expect(200)).body).toEqual({
        nombre: 'Rosa',
        invitadoPor: { nombre: 'Diana', parentesco: 'Mamá' },
        nino: { nombre: 'Tomás', dorsal: 10 },
        academiaNombre: 'Academia Familiares',
        equipoNombre: 'Sub-11',
      });
      await post('/auth/familiar', { token }).expect(400);
      await post('/auth/familiar', { token, compromiso: false }).expect(400);

      // Dos celulares a la vez: entra uno.
      const intentos = await Promise.all(
        [1, 2].map(() => post('/auth/familiar', { token, compromiso: true })),
      );
      expect(intentos.map((r) => r.status).sort()).toEqual([200, 404]);
      await post('/auth/familiar/vista', { token }).expect(404);

      const sesion = (intentos.find((r) => r.status === 200)?.body as { token: string }).token;
      expect((await get('/familiar/yo', sesion).expect(200)).body).toEqual({
        nombre: 'Rosa Herrera',
        parentesco: 'Abuela',
        invitadoPor: { nombre: 'Diana', parentesco: 'Mamá' },
        nino: { nombre: 'Tomás H.' },
        academiaNombre: 'Academia Familiares',
        equipos: [{ id: equipoId, nombre: 'Sub-11', dorsal: 10 }],
      });

      const [fila] = await db.db
        .select()
        .from(familiaresInvitados)
        .where(eq(familiaresInvitados.id, enlace.id));
      expect(fila.sesionHash).toBe(hashToken(sesion));
      expect(fila.compromisoEn).not.toBeNull();
      expect(fila.plan).toBe('basico');
      expect(JSON.stringify(fila)).not.toContain(token);
      expect(JSON.stringify(fila)).not.toContain(sesion);
    });

    it('el enlace vence a los 3 días y la sesión se renueva al usarla', async () => {
      const enlace = await invitar();
      const en = (dias: number) => new Date(Date.now() + dias * DIA_MS);
      await expect(familiares.canjear(enlace.token, en(3.01))).rejects.toThrow('ya no sirve');
      const { token } = await familiares.canjear(enlace.token);

      expect(await familiares.validar(token, en(80))).not.toBeNull();
      expect(await familiares.validar(token, en(160))).not.toBeNull();
      expect(await familiares.validar(token, en(251))).toBeNull();
      expect(await familiares.porQueNoEntra(token, en(251))).toBe('vencido');
    });

    it('si cambia de celular, el enlace nuevo desconecta el anterior al instante', async () => {
      const { id, sesion } = await entrar();
      const nuevo = (await post(`${lasDe()}/${id}/enlace`, undefined, tokenPapa).expect(201))
        .body as Enlace;

      expect((await get('/familiar/yo', sesion).expect(401)).body).toMatchObject({
        causa: 'vencido',
      });
      const [familiar] = (await lista()).familiares;
      // Lo sigue teniendo invitado Diana, aunque el enlace lo sacó el papá.
      expect(familiar).toMatchObject({ id, estado: 'sin_abrir', invitadoPor: 'Diana' });
      await get('/familiar/yo', await canjear(nuevo)).expect(200);
      expect((await lista()).cupos).toBe(5);
    });

    it('son 6 por niño entre los dos acudientes, aunque inviten a la vez', async () => {
      const intentos = await Promise.all(
        Array.from({ length: 9 }, (_, i) => post(lasDe(), abuela, i % 2 ? tokenMama : tokenPapa)),
      );
      expect(intentos.filter((r) => r.status === 201)).toHaveLength(6);
      expect(intentos.filter((r) => r.status === 409)).toHaveLength(3);

      const antes = await lista(tokenPapa);
      expect(antes).toMatchObject({ maximo: 6, cupos: 0 });
      await borrar(`${lasDe()}/${antes.familiares[0].id}`, tokenPapa).expect(204);
      expect((await lista()).familiares).toHaveLength(5);
      await invitar();
    });

    it('una abuela con dos nietos usa un acceso por nieto', async () => {
      const conTomas = await entrar();
      const conSara = await entrar(tokenMama, personaSara);

      await get(`/familiar/equipos/${otroEquipoId}/muro`, conTomas.sesion).expect(404);
      await get(`/familiar/equipos/${equipoId}/muro`, conSara.sesion).expect(404);
      await get(`/familiar/partidos/${jugado}/fotos`, conSara.sesion).expect(404);
      await muroDe(conSara.sesion, otroEquipoId);
    });

    it('al salir suelta la sesión pero no el cupo', async () => {
      const { sesion } = await entrar();
      await post('/familiar/salir', undefined, sesion).expect(204);
      await get('/familiar/yo', sesion).expect(401);
      const l = await lista();
      expect(l.cupos).toBe(5);
      expect(l.familiares[0].estado).toBe('desconectado');
      expect(l.familiares[0].ultimaEntradaEn).not.toBeNull();
    });
  });

  describe('qué ve', () => {
    it('su niño, el marcador y las fotos, sin nada de los demás niños ni sus familias', async () => {
      const { sesion } = await entrar();
      const muro = await muroDe(sesion);
      const partido = muro.publicaciones.find((p) => p.tipo === 'partido');
      expect(muro.abierto).toBe(true);
      expect(partido).toMatchObject({
        partido: { id: jugado, marcadorPropio: 3 },
        goles: [],
        propio: ['1 gol'],
      });
      expect(partido?.fotos).toHaveLength(3);
      // La familia de Tomás sí ve los goles de Mateo: eso no cambió.
      const deFamilia = await get(
        `/familia/hijos/${personaTomas}/equipos/${equipoId}/muro`,
        tokenMama,
      );
      expect(JSON.stringify(deFamilia.body)).toContain('Mateo');

      const ficha = await get(`/familiar/equipos/${equipoId}/muro/partidos/${jugado}`, sesion);
      const { resumenes } = ficha.body as { resumenes: { jugador: { nombre: string } }[] };
      expect(resumenes.map((r) => r.jugador.nombre)).toEqual(['Tomás H.']);

      const fotosPartido = await get(`/familiar/partidos/${jugado}/fotos`, sesion).expect(200);
      const vistas = (fotosPartido.body as { fotos: Record<string, unknown>[] }).fotos;
      const foto = (id: string) => vistas.find((f) => f.id === id);
      expect(foto(fotoTomas)).toMatchObject({
        subidaPorNombre: 'Familia de Tomás H.',
        jugadorId: tomas,
        subidaPorId: null,
      });
      expect(foto(fotoMateo)).toMatchObject({
        subidaPorNombre: 'Una familia del equipo',
        jugadorId: null,
        subidaPorId: null,
        personasMarcadas: [{ personaId: personaTomas, nombre: 'Tomás H.' }],
        url: `/api/v1/familiar/fotos/${fotoMateo}`,
      });
      expect(foto(fotoProfe)).toMatchObject({
        subidaPorNombre: 'Andrés Polo',
        personasMarcadas: [],
      });
      await get(`/familiar/fotos/${fotoMateo}`, sesion).expect(200);

      const texto = JSON.stringify([muro, ficha.body, fotosPartido.body]);
      for (const prohibido of [
        'Mateo',
        'Suárez',
        'Paola',
        mateo,
        personaMateo,
        otraMamaId,
        'minutos',
        'nota',
        'puntos',
        'celular',
      ]) {
        expect(texto).not.toContain(prohibido);
      }
    });

    it('con el muro de la familia apagado ve solo lo del niño, sin marcadores ni fotos ajenas', async () => {
      const { sesion } = await entrar();
      await autorizar(mamaId, personaTomas, false);
      try {
        const muro = await muroDe(sesion);
        expect(muro.abierto).toBe(false);
        expect(muro.publicaciones.map((p) => p.tipo)).not.toContain('partido');
        const suyo = muro.publicaciones.find((p) => p.tipo === 'jugador_partido');
        expect(suyo).toMatchObject({
          partido: { marcadorPropio: null, marcadorRival: null, resultado: null },
          resumen: ['1 gol'],
        });
        expect(suyo?.fotos.map((f) => f.id)).toEqual([fotoTomas]);

        await get(`/familiar/equipos/${equipoId}/muro/partidos/${jugado}`, sesion).expect(404);
        await get(`/familiar/fotos/${fotoTomas}`, sesion).expect(200);
        for (const id of [fotoMateo, fotoProfe]) {
          await get(`/familiar/fotos/${id}`, sesion).expect(404);
          await put(`/familiar/fotos/${id}/reaccion`, sesion, { tipo: 'balon' }).expect(404);
          await post(`/familiar/fotos/${id}/denunciar`, { motivo: 'otro' }, sesion).expect(404);
        }
      } finally {
        await autorizar(mamaId, personaTomas, true);
      }
    });

    it('con el muro apagado y vacío no se cuela el marcador del partido en juego', async () => {
      const { sesion } = await entrar(tokenMama, personaSara);
      const { id } = await app.get(PartidosService).crear({
        equipoId: terceroId,
        rival: 'Tigres',
        fecha: hoy,
        formato,
        creadoPor: adminId,
      });
      const [ficha] = await db.db
        .insert(jugadores)
        .values({ equipoId: terceroId, personaId: personaSara, nombre: 'Sara Herrera' })
        .returning({ id: jugadores.id });
      await app.get(TiemposService).iniciarEnVivo(id, adminId, [ficha.id]);
      const proximo = async () =>
        ((await muroDe(sesion, terceroId)) as unknown as { proximoPartido: { id: string } | null })
          .proximoPartido;
      try {
        expect(await proximo()).toBeNull();
        await autorizar(mamaId, personaSara, true);
        expect(await proximo()).toMatchObject({ id });
      } finally {
        await autorizar(mamaId, personaSara, false);
        await db.db.update(jugadores).set({ activo: false }).where(eq(jugadores.id, ficha.id));
      }
    });

    it('si el niño cambia de equipo, lo sigue al nuevo y deja de ver el anterior', async () => {
      const { sesion } = await entrar();
      await db.db.update(jugadores).set({ activo: false }).where(eq(jugadores.id, tomas));
      const [nueva] = await db.db
        .insert(jugadores)
        .values({ equipoId: otroEquipoId, personaId: personaTomas, nombre: 'Tomás Herrera' })
        .returning({ id: jugadores.id });
      try {
        await get(`/familiar/equipos/${equipoId}/muro`, sesion).expect(404);
        await get(`/familiar/partidos/${jugado}/fotos`, sesion).expect(404);
        await get(`/familiar/fotos/${fotoTomas}`, sesion).expect(404);
        await muroDe(sesion, otroEquipoId);
        const yo = (await get('/familiar/yo', sesion).expect(200)).body as {
          equipos: { nombre: string }[];
        };
        expect(yo.equipos.map((e) => e.nombre)).toEqual(['Sub-9']);
      } finally {
        await db.db.delete(jugadores).where(eq(jugadores.id, nueva.id));
        await db.db.update(jugadores).set({ activo: true }).where(eq(jugadores.id, tomas));
      }
    });
  });

  describe('qué puede hacer', () => {
    it('reacciona, y solo la familia de su niño ve quién fue', async () => {
      const { id, sesion } = await entrar();
      const ficha = (await get(`/familiar/equipos/${equipoId}/muro/partidos/${jugado}`, sesion))
        .body as { publicacion: { id: string }; resumenes: { id: string }[] };
      const reaccion = (publicacion: string) =>
        `/familiar/equipos/${equipoId}/muro/publicaciones/${publicacion}/reaccion`;
      const suya = ficha.resumenes[0].id;

      await put(reaccion(suya), sesion, { tipo: 'aplauso' }).expect(200);
      await put(reaccion(suya), sesion, { tipo: 'corazon' }).expect(200);
      await put(reaccion(ficha.publicacion.id), sesion, { tipo: 'balon' }).expect(200);
      expect((await muroDe(sesion)).publicaciones.find((p) => p.tipo === 'partido')).toMatchObject({
        miReaccion: 'balon',
        conteo: { balon: 1 },
        reaccionaron: null,
      });

      const paraFamilia = async () => {
        const r = await get(
          `/familia/hijos/${personaTomas}/equipos/${equipoId}/muro/partidos/${jugado}`,
          tokenMama,
        ).expect(200);
        return (r.body as { resumenes: Muro['publicaciones'] }).resumenes.find(
          (p) => p.id === suya,
        );
      };
      const deFamilia = async () => (await paraFamilia())?.reaccionaron;
      expect(await deFamilia()).toEqual([{ nombre: 'Rosa Herrera', tipo: 'corazon' }]);
      const deOtra = await get(
        `/familia/hijos/${personaMateo}/equipos/${equipoId}/muro/partidos/${jugado}`,
        tokenOtraMama,
      );
      expect(JSON.stringify(deOtra.body)).not.toContain('Rosa');

      // A lo de otro niño no puede, ni con el enlace directo.
      const deMateo = (deOtra.body as { resumenes: Muro['publicaciones'] }).resumenes.find((p) =>
        p.jugador?.nombre.startsWith('Mateo'),
      );
      await put(reaccion(deMateo?.id ?? ''), sesion, { tipo: 'balon' }).expect(404);

      await put(reaccion(suya), sesion, { tipo: null }).expect(200);
      expect(await deFamilia()).toEqual([]);
      await put(reaccion(suya), sesion, { tipo: 'fuerza' }).expect(200);
      expect((await paraFamilia())?.conteo).toEqual({ fuerza: 1 });
      await borrar(`${lasDe()}/${id}`, tokenMama).expect(204);
      // Sin acceso, sale de la lista y también del número.
      expect(await paraFamilia()).toMatchObject({ conteo: {}, reaccionaron: [] });
      expect((await paraFamilia())?.conteo).toEqual({});
    });

    it('reacciona a una foto y la denuncia una sola vez; se oculta y la academia sabe quién fue', async () => {
      const { id, sesion } = await entrar();
      await put(`/familiar/fotos/${fotoMateo}/reaccion`, sesion, { tipo: 'balon' }).expect(200);
      await put(`/familiar/fotos/${fotoMateo}/reaccion`, sesion, { tipo: 'fuerza' }).expect(200);
      const filas = await db.db.select().from(reacciones).where(eq(reacciones.invitadoId, id));
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({ tipo: 'fuerza', usuarioId: null, personaId: null });

      const denunciar = () =>
        post(`/familiar/fotos/${fotoMateo}/denunciar`, { motivo: 'inadecuada' }, sesion);
      await denunciar().expect(201);
      await get(`/familiar/fotos/${fotoMateo}`, sesion).expect(404);
      await denunciar().expect(409);

      const bandeja = () => get(`/academias/${academiaId}/comunidad/denuncias`, tokenAdmin);
      expect((await bandeja().expect(200)).body).toMatchObject({
        denuncias: [{ denunciadaPorTipo: 'invitado', denunciadaPorNombre: 'Rosa Herrera' }],
      });
      // Sin el familiar, la denuncia sigue en pie.
      await db.db.delete(familiaresInvitados).where(eq(familiaresInvitados.id, id));
      expect((await bandeja().expect(200)).body).toMatchObject({
        denuncias: [{ denunciadaPorTipo: 'anonimizado' }],
      });
    });
  });

  it('una foto ya revisada no se vuelve a ocultar quitando e invitando a otro familiar', async () => {
    const denunciar = (sesion: string) =>
      post(`/familiar/fotos/${fotoMateo}/denunciar`, { motivo: 'otro' }, sesion);
    const primera = await entrar();
    await denunciar(primera.sesion).expect(201);
    const [denuncia] = await db.db
      .select({ id: denunciasFoto.id })
      .from(denunciasFoto)
      .where(eq(denunciasFoto.fotoId, fotoMateo));
    await pedir(
      'patch',
      `/academias/${academiaId}/comunidad/denuncias/${denuncia.id}`,
      tokenAdmin,
      { accion: 'restaurar' },
    ).expect(200);
    await borrar(`${lasDe()}/${primera.id}`, tokenMama).expect(204);

    const otraVez = await entrar();
    await denunciar(otraVez.sesion).expect(409);
    await get(`/familiar/fotos/${fotoMateo}`, otraVez.sesion).expect(200);
    // El límite es de los familiares de ese niño: los de otro sí pueden.
    const deMateo = await entrar(tokenOtraMama, personaMateo);
    await denunciar(deMateo.sesion).expect(201);
  });

  describe('cómo se le quita', () => {
    it('la familia lo quita y se corta en el siguiente pedido, sin decir por qué', async () => {
      const { id, sesion } = await entrar();
      await borrar(`${lasDe()}/${id}`, tokenOtraMama).expect(404);
      await borrar(`${lasDe(personaMateo)}/${id}`, tokenOtraMama).expect(404);
      await get('/familiar/yo', sesion).expect(200);

      await borrar(`${lasDe()}/${id}`, tokenPapa).expect(204);
      expect((await get('/familiar/yo', sesion).expect(401)).body).toEqual({
        statusCode: 401,
        message: 'Ya no tienes acceso',
        causa: 'retirado',
      });
      await get(`/familiar/fotos/${fotoTomas}`, sesion).expect(401);
      expect((await lista()).familiares).toEqual([]);
      await post(`${lasDe()}/${id}/enlace`, undefined, tokenMama).expect(404);
    });

    it('la academia ve la lista y lo quita con motivo: lo ve la familia, no el familiar', async () => {
      const { id, sesion } = await entrar();
      const pendiente = await invitar(tokenPapa, personaTomas, { ...abuela, nombre: 'Julián Gil' });
      const deEquipo = async (token: string) =>
        (await get(`/equipos/${equipoId}/muro/familiares`, token).expect(200)).body as {
          familiares: FamiliarDeEquipo[];
        };
      expect((await deEquipo(tokenEntrenador)).familiares).toEqual([
        expect.objectContaining({
          id: pendiente.id,
          nombre: 'Julián Gil',
          nino: 'Tomás H.',
          invitadoPor: 'Carlos H.',
          estado: 'sin_abrir',
          ultimaEntradaEn: null,
        }),
        expect.objectContaining({ id, invitadoPor: 'Diana H.', estado: 'activo' }),
      ]);
      await get(`/equipos/${equipoId}/muro/familiares`, tokenMama).expect(403);

      const quitar = (persona = personaTomas) =>
        `/academias/${academiaId}/ninos/${persona}/familiares/${id}/quitar`;
      const motivo = 'Publicó fotos del equipo en redes';
      await post(quitar(), {}, tokenAdmin).expect(400);
      await post(quitar(), { motivo }, tokenMama).expect(403);
      // El entrenador sin permiso sobre los niños mira, pero no quita.
      await post(quitar(), { motivo }, tokenEntrenador).expect(403);
      await post(quitar(personaMateo), { motivo }, tokenAdmin).expect(404);
      await post(quitar(), { motivo }, tokenAdmin).expect(204);

      const cortado = await get('/familiar/yo', sesion).expect(401);
      expect(JSON.stringify(cortado.body)).not.toContain('redes');
      const l = await lista();
      expect(l.cupos).toBe(5);
      expect(l.familiares.find((f) => f.id === id)).toMatchObject({
        estado: 'retirado_academia',
        retirado: { motivo },
      });
      expect((await deEquipo(tokenAdmin)).familiares.map((f) => f.id)).toEqual([pendiente.id]);
      // A los 30 días ya no sale.
      const luego = await familiares.listar(
        mamaId,
        personaTomas,
        new Date(Date.now() + 31 * DIA_MS),
      );
      expect(luego.familiares.map((f) => f.id)).toEqual([pendiente.id]);
    });

    it('se corta si quien lo invitó deja de ser acudiente o queda bloqueado; el otro lo recupera', async () => {
      const { id, sesion } = await entrar(tokenPapa);
      const [bloqueo] = await db.db
        .insert(comunidadBloqueosGraves)
        .values({ usuarioId: papaId, academiaId, motivo: 'prueba' })
        .returning({ id: comunidadBloqueosGraves.id });
      await get('/familiar/yo', sesion).expect(401);
      await db.db
        .update(comunidadBloqueosGraves)
        .set({ levantadoEn: new Date() })
        .where(eq(comunidadBloqueosGraves.id, bloqueo.id));
      await get('/familiar/yo', sesion).expect(200);

      const [contacto] = await db.db
        .delete(acudientesContacto)
        .where(eq(acudientesContacto.usuarioId, papaId))
        .returning();
      try {
        await get('/familiar/yo', sesion).expect(401);
        expect((await lista()).familiares[0].estado).toBe('desconectado');
        const nuevo = (await post(`${lasDe()}/${id}/enlace`, undefined, tokenMama).expect(201))
          .body as Enlace;
        await get('/familiar/yo', await canjear(nuevo)).expect(200);
        expect((await lista()).familiares[0].invitadoPor).toBe('Diana');
      } finally {
        await db.db.insert(acudientesContacto).values(contacto);
      }
    });

    it('se corta si el niño deja de estar activo', async () => {
      const { sesion } = await entrar();
      const estado = (e: 'activo' | 'inactivo') =>
        db.db.update(personas).set({ estado: e }).where(eq(personas.id, personaTomas));
      await estado('inactivo');
      try {
        await get('/familiar/yo', sesion).expect(401);
      } finally {
        await estado('activo');
      }
    });
  });

  it('su token no sirve en ninguna otra ruta, ni el de un adulto en las suyas', async () => {
    const { sesion } = await entrar();
    const express = app.getHttpAdapter().getInstance() as { router?: { stack: Capa[] } };
    const rutas = (express.router?.stack ?? []).flatMap(({ route }) =>
      route?.path.startsWith('/api/v1/')
        ? Object.keys(route.methods).map((metodo) => ({
            metodo,
            ruta: route.path.replace('/api/v1', '').replace(/:\w+/g, UN_ID),
          }))
        : [],
    );
    const suyas = rutas.filter((r) => r.ruta.startsWith('/familiar/'));
    expect(suyas).toHaveLength(9);

    const abiertas: string[] = [];
    let conSesion = 0;
    for (const r of rutas.filter((x) => !suyas.includes(x))) {
      if ((await pedir(r.metodo, r.ruta)).status !== 401) continue;
      conSesion += 1;
      const res = await pedir(r.metodo, r.ruta, sesion);
      if (res.status !== 401) abiertas.push(`${r.metodo} ${r.ruta}`);
    }
    for (const r of suyas) {
      for (const token of [tokenMama, tokenAdmin]) {
        const res = await pedir(r.metodo, r.ruta, token).set('Cookie', `yako_sesion=${token}`);
        if (res.status !== 401) abiertas.push(`${r.metodo} ${r.ruta} (adulto)`);
      }
    }
    // Si esto baja, la prueba dejó de mirar las rutas.
    expect(conSesion).toBeGreaterThan(120);
    expect(abiertas).toEqual([]);
  }, 60_000);

  it('no se puede ver un partido de otro equipo ni con el enlace directo', async () => {
    const { sesion } = await entrar();
    await get(`/familiar/equipos/${equipoId}/muro/partidos/${ajeno}`, sesion).expect(404);
    await get(`/familiar/partidos/${ajeno}/fotos`, sesion).expect(404);
  });

  it('al fusionar un niño duplicado, sus acudientes y familiares pasan a la ficha que queda', async () => {
    const [dup] = await db.db
      .insert(personas)
      .values({ academiaId, nombre: 'Sara Herrera', estado: 'activo' })
      .returning({ id: personas.id });
    const contacto = (personaId: string, usuarioId: string | null, celular: string) => ({
      personaId,
      usuarioId,
      nombre: 'Carlos Herrera',
      celular,
    });
    // El papá solo está en la duplicada; la otra mamá está en las dos, sin cuenta en la que queda.
    await db.db
      .insert(acudientesContacto)
      .values([
        { ...contacto(dup.id, papaId, '+573105559999'), principal: true },
        contacto(dup.id, otraMamaId, '+573105558888'),
        { ...contacto(personaSara, null, '+573105558888'), principal: true },
      ]);
    const { sesion } = await entrar(tokenPapa, dup.id);
    const deOtraMama = await entrar(tokenOtraMama, dup.id);

    const r = await app.get(NinosService).fusionar(academiaId, personaSara, dup.id, adminId);
    expect(r.tipo).toBe('fusionado');
    await muroDe(sesion, otroEquipoId);
    await muroDe(deOtraMama.sesion, otroEquipoId);
    expect((await lista(tokenPapa, personaSara)).cupos).toBe(4);
    const contactos = await db.db
      .select({ celular: acudientesContacto.celular, principal: acudientesContacto.principal })
      .from(acudientesContacto)
      .where(eq(acudientesContacto.personaId, personaSara));
    // Diana, Carlos y la otra mamá: el celular repetido no se duplica.
    expect(contactos).toHaveLength(3);
    // El principal es el de la ficha que queda.
    expect(contactos.filter((c) => c.principal).map((c) => c.celular)).toEqual(['+573105558888']);
  });

  it('salen en la exportación de datos y desaparecen al anonimizar al niño', async () => {
    const { id, sesion } = await entrar(tokenMama, personaSara);
    const exportado = await get('/familia/datos/exportar', tokenMama).expect(200);
    const hijo = (
      exportado.body as { hijos: { personaId: string; familiaresInvitados: unknown[] }[] }
    ).hijos.find((h) => h.personaId === personaSara);
    expect(hijo?.familiaresInvitados).toEqual([
      expect.objectContaining({ nombre: 'Rosa Herrera', parentesco: 'Abuela', retiradoEn: null }),
    ]);

    const solicitud = await post(
      '/familia/privacidad/solicitudes',
      { personaId: personaSara, tipo: 'supresion', motivo: 'Retiramos a la niña de la academia' },
      tokenMama,
    ).expect(201);
    const solicitudId = (solicitud.body as { solicitud: { id: string } }).solicitud.id;
    await pedir(
      'patch',
      `/academias/${academiaId}/privacidad/solicitudes/${solicitudId}`,
      tokenAdmin,
      { estado: 'atendida', respuesta: 'Datos anonimizados', anonimizarMenor: true },
    ).expect(200);

    await get('/familiar/yo', sesion).expect(401);
    const quedan = await db.db
      .select()
      .from(familiaresInvitados)
      .where(eq(familiaresInvitados.id, id));
    expect(quedan).toEqual([]);
  });
});
