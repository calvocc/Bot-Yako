import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { AltaAcademiaService, MAXIMO_POR_CELULAR_Y_HORA } from '../src/auth/alta-academia.service';
import { HEADER_AUTH_SECRETO } from '../src/auth/codigo-ingreso';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { altasAcademia } from '../src/db/schema';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { OrganizacionModule } from '../src/organizacion.module';

interface Intento {
  intentoId: string;
  secreto: string;
  codigo: string;
}

describe('Crear la academia desde la página (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let siguiente = 1;

  const http = () => request(app.getHttpServer() as Server);
  const nuevo = () => {
    const id = String(977000 + siguiente++);
    return { canalUserId: id, chatId: id, nombre: 'Caro' };
  };
  type Quien = ReturnType<typeof nuevo>;
  const decir = (q: Quien, texto: string) => procesador.procesar(textoDePrueba(texto, q));
  const tocar = (q: Quien, id: string) => procesador.procesar(seleccionDePrueba(id, q));
  const boton = (texto: string) => {
    const b = adaptador.ultimosBotones.find((x) => x.texto === texto);
    if (!b) throw new Error(`No hay botón «${texto}» en: ${adaptador.ultimoTexto}`);
    return b.id;
  };
  const datos = {
    academia: 'ALTA Bosque',
    ciudad: '05615',
    nombre: 'Carolina Díaz',
    celular: '300 555 0188',
    terminos: 'v2',
    canal: 'telegram',
  };
  const pedir = async (extra: object = {}) =>
    (
      await http()
        .post('/api/v1/sitio/academias')
        .send({ ...datos, ...extra })
        .expect(201)
    ).body as Intento;
  const resultado = async (i: Intento) =>
    (
      await http()
        .get(`/api/v1/sitio/academias/${i.intentoId}`)
        .set(HEADER_AUTH_SECRETO, i.secreto)
        .expect(200)
    ).body as { resultado: string | null; academia: { id: string; nombre: string } | null };
  const canjear = async (i: Intento) =>
    (
      await http()
        .post(`/api/v1/auth/intento/${i.intentoId}/canjear`)
        .send({ secreto: i.secreto, cara: 'academia' })
        .expect(200)
    ).body as { token: string; academias: { id: string; nombre: string; rol: string }[] };
  const cuantas = async (nombre: string) => {
    const [fila] = await db.db.execute(
      sql`select count(*)::int n from academias where nombre = ${nombre}`,
    );
    return fila.n as number;
  };
  const usuarioDe = (q: Quien) => app.get(IdentidadService).resolverUsuario(textoDePrueba('', q));
  const tokenDe = async (q: Quien, cara: 'academia' | 'familia' = 'academia') =>
    (await app.get(SesionesService).crear(await usuarioDe(q), cara)).token;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        ApiModule,
      ],
      providers: [ChannelRegistry, ProcesadorMensajes],
    }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = mod.get(DbService);
    procesador = mod.get(ProcesadorMensajes);
    adaptador = new FakeChannelAdapter('telegram');
    mod.get(ChannelRegistry).registrar(adaptador);
  });

  const limpiar = async () => {
    await db.db.execute(sql`delete from altas_academia where academia like 'ALTA %'`);
    await db.db.execute(sql`delete from academias where nombre like 'ALTA %'`);
  };
  beforeEach(async () => {
    await limpiar();
    adaptador.limpiar();
  });
  afterAll(async () => {
    await limpiar();
    await db.db.execute(sql`
      delete from usuarios where id in (
        select usuario_id from identidades_usuario where canal_user_id like '977___')`);
    await app.close();
  });

  it('nada nace hasta confirmar; después entra, dirige y ve sus primeros pasos', async () => {
    const q = nuevo();
    const intento = await pedir();
    expect(await resultado(intento)).toEqual({ resultado: null, academia: null });
    expect(await cuantas('ALTA Bosque')).toBe(0);

    await decir(q, `/start aca_${intento.codigo}`);
    expect(adaptador.ultimoTexto).toContain(
      'Hola, Carolina. ¿Creamos *ALTA Bosque* en Rionegro, Antioquia?',
    );
    const si = boton('Sí, crearla');
    // Dos toques seguidos crean una sola.
    await Promise.all([tocar(q, si), tocar(q, si)]);
    expect(await cuantas('ALTA Bosque')).toBe(1);

    const { resultado: que, academia } = await resultado(intento);
    expect(que).toBe('creada');
    const { token, academias } = await canjear(intento);
    expect(academias).toEqual([{ id: academia!.id, nombre: 'ALTA Bosque', rol: 'admin' }]);

    const con = (ruta: string) =>
      http().get(`/api/v1/${ruta}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect((await con('yo')).body).toMatchObject({
      academias: [{ cargo: 'Dirección', estadoCuenta: 'gracia', terminosPorAceptar: null }],
    });
    const pasos = (await con(`academias/${academia!.id}/primeros-pasos`)).body as object;
    expect(pasos).toMatchObject({ equipo: null, jugadores: false, personal: false });
    expect(pasos).toHaveProperty('pruebaHasta', expect.stringMatching(/^\d{4}-\d\d-\d\d$/));

    // El formulario queda sin los datos de la persona: ya están en su ficha.
    const [alta] = await db.db.select().from(altasAcademia);
    expect(alta).toMatchObject({ nombre: null, celular: null, resultado: 'creada' });
  });

  it('quien ya dirige una entra a esa y no crea otra', async () => {
    const q = nuevo();
    const uno = await pedir();
    await decir(q, `/start aca_${uno.codigo}`);
    await tocar(q, boton('Sí, crearla'));

    const dos = await pedir({ academia: 'ALTA Otra' });
    await decir(q, `/start aca_${dos.codigo}`);
    expect(adaptador.ultimoTexto).toContain('Ya diriges *ALTA Bosque*');
    await tocar(q, boton('Sí, entrar'));

    expect(await resultado(dos)).toMatchObject({
      resultado: 'ya_dirige',
      academia: { nombre: 'ALTA Bosque' },
    });
    expect((await canjear(dos)).academias).toHaveLength(1);
    expect(await cuantas('ALTA Otra')).toBe(0);

    // Desde el perfil tampoco.
    const r = await http()
      .post('/api/v1/academias')
      .set('Authorization', `Bearer ${await tokenDe(q)}`)
      .send({ academia: 'ALTA Otra', ciudad: '05615', celular: '3005550188', terminos: 'v2' })
      .expect(409);
    expect((r.body as { message: string }).message).toContain('Ya diriges ALTA Bosque');
  });

  it('«No fui yo» no crea nada ni deja entrar, y otro no puede mirar el resultado', async () => {
    const q = nuevo();
    const intento = await pedir();
    await http()
      .get(`/api/v1/sitio/academias/${intento.intentoId}`)
      .set(HEADER_AUTH_SECRETO, 'otro')
      .expect(404);

    await decir(q, `/start aca_${intento.codigo}`);
    const si = boton('Sí, crearla');
    await tocar(q, boton('No fui yo'));
    await tocar(q, si);
    expect(await cuantas('ALTA Bosque')).toBe(0);
    await http()
      .post(`/api/v1/auth/intento/${intento.intentoId}/canjear`)
      .send({ secreto: intento.secreto })
      .expect(403);
  });

  it('al corregir los datos, la anterior ya no se puede confirmar', async () => {
    const q = nuevo();
    const anular = (i: Intento, secreto = i.secreto) =>
      http().delete(`/api/v1/sitio/academias/${i.intentoId}`).set(HEADER_AUTH_SECRETO, secreto);
    const mala = await pedir({ academia: 'ALTA Bosqe' });
    await decir(q, `/start aca_${mala.codigo}`);
    const si = boton('Sí, crearla');

    await anular(mala, 'otro').expect(404);
    expect((await anular(mala).expect(200)).body).toEqual({ estado: 'rechazado' });
    await tocar(q, si);
    expect(await cuantas('ALTA Bosqe')).toBe(0);

    // La corregida sí, y anularla después de confirmar no la borra.
    const buena = await pedir();
    await decir(q, `/start aca_${buena.codigo}`);
    await tocar(q, boton('Sí, crearla'));
    expect((await anular(buena).expect(200)).body).toEqual({ estado: 'aprobado' });
    expect(await cuantas('ALTA Bosque')).toBe(1);
  });

  it('quien ya usa Yako la crea con su misma cuenta, una sola aunque toque dos veces', async () => {
    const q = nuevo();
    const token = await tokenDe(q, 'familia');
    const crear = () =>
      http()
        .post('/api/v1/academias')
        .set('Authorization', `Bearer ${token}`)
        .send({ academia: 'ALTA Perfil', ciudad: '11001', celular: '3005550188', terminos: 'v2' });

    const estados = (await Promise.all([crear(), crear()])).map((r) => r.status).sort();
    expect(estados).toEqual([201, 409]);
    expect(await cuantas('ALTA Perfil')).toBe(1);
    await http().post('/api/v1/academias').send({}).expect(401);
  });

  it('valida los datos y frena una avalancha', async () => {
    const mandar = (extra: object) =>
      http()
        .post('/api/v1/sitio/academias')
        .send({ ...datos, ...extra });
    await mandar({ ciudad: '99999' }).expect(400);
    await mandar({ celular: '604 555 0188' }).expect(400);
    await mandar({ nombre: ' ' }).expect(400);
    await mandar({ terminos: 'v1' }).expect(409);

    const lista = (await http().get('/api/v1/sitio/municipios').expect(200)).body as {
      municipios: object[];
    };
    expect(lista.municipios).toHaveLength(1122);

    await mandar({ web: 'https://robot.example' }).expect(400);

    const fila = {
      academia: 'ALTA Robot',
      ciudad: '05615',
      versionTerminos: 'v2',
      celular: '573005550188',
    };
    await db.db
      .insert(altasAcademia)
      .values(Array(MAXIMO_POR_CELULAR_Y_HORA).fill(fila) as (typeof fila)[]);
    await mandar({}).expect(429);
    // El robot no le quita el turno a nadie más.
    await mandar({ celular: '301 555 0188' }).expect(201);
  });

  it('la página sabe al momento que ya usó su prueba', async () => {
    const q = nuevo();
    const uno = await pedir();
    await decir(q, `/start aca_${uno.codigo}`);
    await tocar(q, boton('Sí, crearla'));
    await db.db.execute(sql`delete from academias where nombre = 'ALTA Bosque'`);

    const dos = await pedir();
    await decir(q, `/start aca_${dos.codigo}`);
    expect(adaptador.ultimoTexto).toContain('una vez por persona');
    expect(await resultado(dos)).toEqual({ resultado: 'prueba_usada', academia: null });
    const estado = await http()
      .get(`/api/v1/auth/intento/${dos.intentoId}`)
      .set(HEADER_AUTH_SECRETO, dos.secreto)
      .expect(200);
    expect(estado.body).toMatchObject({ estado: 'rechazado' });
  });

  it('lo que nadie confirma se borra al día siguiente', async () => {
    await pedir();
    const altas = app.get(AltaAcademiaService);
    expect(await altas.borrarSinConfirmar()).toBe(0);
    expect(await altas.borrarSinConfirmar(new Date(Date.now() + 25 * 3_600_000))).toBe(1);
  });
});
