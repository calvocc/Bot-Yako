import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import type { EnlaceAcudiente } from '../src/api/acudientes.service';
import { ApiModule } from '../src/api/api.module';
import type { AcudientePanel } from '../src/api/panel.service';
import { SesionesService } from '../src/api/sesiones.service';
import { HEADER_AUTH_SECRETO } from '../src/auth/codigo-ingreso';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { TypedConfigService } from '../src/config/config.service';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { OrganizacionModule } from '../src/organizacion.module';

const chat = (id: string, nombre: string) => ({ canalUserId: id, chatId: id, nombre });
const ADMIN = chat('987001', 'Marta');
const DIANA = chat('987002', 'Diana');
const CARLOS = chat('987003', 'Carlos');
const OTRO = chat('987004', 'Otro');
const IDS = [ADMIN, DIANA, CARLOS, OTRO].map((c) => c.canalUserId);

interface Respuesta {
  acudientes: AcudientePanel[];
  invitacion: EnlaceAcudiente;
}

describe('invitación a un acudiente (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let membresias: MembresiasService;
  let tokenAdmin: string;
  let tokenEntrenador: string;
  let usuario: (c: typeof ADMIN) => Promise<string>;
  let academiaId: string;
  let equipoId: string;
  let tomas: string;
  let tomasFicha: string;
  let sara: string;

  const servidor = (): App => app.getHttpServer() as App;
  const api = (metodo: 'get' | 'post' | 'patch' | 'delete', ruta: string, token?: string) => {
    const r = request(servidor())[metodo](`/api/v1${ruta}`);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  const rutaDe = (nino: string) => `/academias/${academiaId}/ninos/${nino}/acudientes`;
  const tokenDe = (inv: EnlaceAcudiente) => inv.enlace.split('/').at(-1)!;
  const decir = (texto: string, c: typeof ADMIN) => procesador.procesar(textoDePrueba(texto, c));
  /** Lo último en ese chat: el aviso a la directora puede salir en cualquier momento. */
  const ultimoEn = (c: typeof ADMIN) => {
    const envio = adaptador.enviados.filter((e) => e.destino.chatId === c.chatId).at(-1);
    if (!envio) throw new Error(`${c.nombre} no tiene mensajes`);
    return envio.respuesta;
  };
  const tocar = (texto: string, c: typeof ADMIN) => {
    const boton = (ultimoEn(c).botones ?? []).find((b) => b.texto.includes(texto));
    if (!boton) throw new Error(`No hay botón «${texto}»`);
    return procesador.procesar(seleccionDePrueba(boton.id, c));
  };
  const agregar = async (nino: string, nombre: string, celular: string, parentesco?: string) =>
    (await api('post', rutaDe(nino), tokenAdmin).send({ nombre, celular, parentesco }).expect(201))
      .body as Respuesta;
  const ingreso = async (inv: EnlaceAcudiente) => {
    const r = await api('post', `/acudiente-invitaciones/${tokenDe(inv)}/ingreso`)
      .set('User-Agent', 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0.0.0 Mobile Safari/537.36')
      .expect(201);
    return r.body as { intentoId: string; secreto: string; enlace: string };
  };
  const abrir = (enlace: string, c: typeof ADMIN) =>
    decir(`/start ${new URL(enlace).searchParams.get('start')}`, c);
  /** Una tesorera que aceptó su invitación en Telegram, o que ya entraba por otro lado. */
  const invitarPersonal = async (nombre: string) => {
    const r = await api('post', `/academias/${academiaId}/personal`, tokenAdmin)
      .send({
        nombre,
        cargo: 'Tesorera',
        rolBase: 'viewer',
        todosLosEquipos: true,
        permisos: ['cobros_cartera'],
      })
      .expect(201);
    return (r.body as { miembro: { invitacion: { token: string } } }).miembro.invitacion.token;
  };
  const limpiar = async () => {
    await db.db.execute(
      sql`delete from acudientes_contacto where persona_id in (${tomas}, ${sara})`,
    );
    await db.db.execute(sql`
      delete from usuarios_jugadores where jugador_id in (
        select id from jugadores where persona_id in (${tomas}, ${sara}))`);
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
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

    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    const config = app.get(TypedConfigService);
    const leer = config.get.bind(config);
    const fijos: Record<string, string> = {
      PANEL_ORIGEN: 'https://panel.prueba',
      TELEGRAM_BOT_USERNAME: 'YakoPruebaBot',
    };
    jest
      .spyOn(config, 'get')
      .mockImplementation(((clave: 'PANEL_ORIGEN') => fijos[clave] ?? leer(clave)) as never);

    adaptador = new FakeChannelAdapter('telegram');
    app.get(ChannelRegistry).registrar(adaptador);
    procesador = app.get(ProcesadorMensajes);
    db = app.get(DbService);
    membresias = app.get(MembresiasService);

    const identidad = app.get(IdentidadService);
    usuario = (c) => identidad.resolverUsuario(textoDePrueba('', c));
    const adminId = await usuario(ADMIN);
    const entrenadorId = await usuario(OTRO);
    academiaId = (await app.get(AcademiasService).crear('ACU Semillas')).id;
    const equipos = app.get(EquiposService);
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
    equipoId = (await equipos.crear(academiaId, 'Sub-11', formato, adminId)).id;
    await membresias.asignarRol(entrenadorId, equipoId, 'editor');

    const fichas = await Promise.all(
      ['Tomás Herrera', 'Sara Herrera'].map((n, i) =>
        app.get(JugadoresService).crear(equipoId, n, i + 1),
      ),
    );
    tomasFicha = fichas[0].id;
    [tomas, sara] = await Promise.all(
      fichas.map(async (f) => {
        const [fila] = await db.db.execute(
          sql`select persona_id from jugadores where id = ${f.id}`,
        );
        return fila.persona_id as string;
      }),
    );

    const sesiones = app.get(SesionesService);
    tokenAdmin = (await sesiones.crear(adminId, 'academia')).token;
    tokenEntrenador = (await sesiones.crear(entrenadorId, 'academia')).token;
  });

  beforeEach(() => adaptador.limpiar());
  afterEach(limpiar);

  afterAll(async () => {
    await db.db.execute(sql`delete from academias where nombre = 'ACU Semillas'`);
    await db.db.execute(sql`
      delete from usuarios where id in (
        select usuario_id from identidades_usuario
        where canal_user_id in (${sql.join(
          IDS.map((i) => sql`${i}`),
          sql`, `,
        )}))`);
    await app.close();
  });

  it('la academia anota, manda el enlace, y el acudiente entra a ver solo a su hijo', async () => {
    const { acudientes, invitacion } = await agregar(
      tomas,
      'Diana Herrera',
      '310 234 2281',
      'Mamá',
    );
    expect(acudientes).toEqual([
      expect.objectContaining({
        nombre: 'Diana Herrera',
        vinculado: false,
        invitacion: expect.objectContaining({ estado: 'vigente' }) as object,
      }),
    ]);
    expect(invitacion.enlace).toMatch(/^https:\/\/panel\.prueba\/acudiente\/[\w-]{32}$/);
    expect(invitacion.whatsapp).toMatch(/^https:\/\/wa\.me\/573102342281\?text=Hola%2C%20Diana/);
    expect(invitacion.telegram).toContain('https://t.me/share/url?url=');
    const dias = (new Date(invitacion.expiraEn).getTime() - Date.now()) / 86_400_000;
    expect(Math.round(dias)).toBe(7);

    const vista = await api('get', `/acudiente-invitaciones/${tokenDe(invitacion)}`).expect(200);
    expect(vista.body).toEqual({
      estado: 'vigente',
      academia: 'ACU Semillas',
      acudiente: { nombre: 'Diana', parentesco: 'Mamá' },
      nino: { nombre: 'Tomás' },
      codigo: invitacion.codigo,
      expiraEn: invitacion.expiraEn,
    });

    const { intentoId, secreto, enlace } = await ingreso(invitacion);
    expect(enlace).toMatch(/^https:\/\/t\.me\/YakoPruebaBot\?start=acu_[A-Z0-9]{6}_[A-Z0-9]{8}$/);
    await abrir(enlace, DIANA);
    expect(ultimoEn(DIANA).texto).toContain('¿Eres Diana Herrera?');
    expect(ultimoEn(DIANA).texto).toContain('Chrome en Android');

    // Abrir el enlace no conecta nada.
    const antes = await api('get', `/auth/intento/${intentoId}`).set(HEADER_AUTH_SECRETO, secreto);
    expect(antes.body).toMatchObject({ estado: 'pendiente' });

    await tocar('Sí, soy Diana', DIANA);
    expect(ultimoEn(DIANA).texto).toContain('Ya puedes seguir a Tomás');
    expect(ultimoEn(DIANA).botones?.[0]?.url).toBe('https://panel.prueba/familia');

    const canje = await api('post', `/auth/intento/${intentoId}/canjear`)
      .send({ secreto })
      .expect(200);
    const { token, cara } = canje.body as { token: string; cara: string };
    expect(cara).toBe('familia');
    const hijos = await api('get', '/familia/hijos', token).expect(200);
    expect(JSON.stringify(hijos.body)).toContain('Tomás');
    expect(JSON.stringify(hijos.body)).not.toContain('Sara');
    expect(await membresias.hijosDe(await usuario(DIANA))).toHaveLength(1);

    // De un solo uso, y ya no dice de quién era.
    const usado = await api('get', `/acudiente-invitaciones/${tokenDe(invitacion)}`);
    expect(usado.body).toEqual({ estado: 'usada', academia: 'ACU Semillas' });
    await decir(`/unirme ${invitacion.codigo}`, CARLOS);
    expect(await membresias.hijosDe(await usuario(CARLOS))).toHaveLength(0);
    const { id } = acudientes[0];
    await api('post', `${rutaDe(tomas)}/${id}/invitacion`, tokenAdmin)
      .send({})
      .expect(409);

    // Cambia el celular: sigue con su cuenta.
    const editado = await api('patch', `${rutaDe(tomas)}/${id}`, tokenAdmin)
      .send({ nombre: 'Diana H.', celular: '3000000000' })
      .expect(200);
    expect((editado.body as Respuesta).acudientes[0]).toMatchObject({
      nombre: 'Diana H.',
      vinculado: true,
      invitacion: null,
    });

    // Aunque la ficha del equipo no la tenga vinculada, entra por estar anotada.
    await db.db.execute(sql`delete from usuarios_jugadores where jugador_id = ${tomasFicha}`);
    const yo = await api('get', '/yo', token).expect(200);
    expect(yo.body).toMatchObject({ cara: 'familia' });
    await membresias.vincularAJugador(await usuario(DIANA), tomasFicha);

    // Quitarla corta el panel y el bot; la cuenta queda.
    await api('delete', `${rutaDe(tomas)}/${id}`, tokenAdmin).expect(204);
    const sin = await api('get', '/familia/hijos', token);
    expect(JSON.stringify(sin.body)).not.toContain('Tomás');
    expect(await membresias.hijosDe(await usuario(DIANA))).toHaveLength(0);
  });

  it('quien ya tiene sesión suma a otro hijo, y no usa el enlace del otro acudiente', async () => {
    const dianaId = await usuario(DIANA);
    const { token } = await app.get(SesionesService).crear(dianaId, 'familia');
    const deTomas = await agregar(tomas, 'Diana Herrera', '3102342281');
    const deCarlos = await agregar(tomas, 'Carlos Herrera', '3158804412');
    const deSara = await agregar(sara, 'Diana Herrera', '3102342281');

    await api('post', `/acudiente-invitaciones/${tokenDe(deTomas.invitacion)}/aceptar`).expect(401);
    for (const [inv, persona] of [
      [deTomas.invitacion, tomas],
      [deSara.invitacion, sara],
    ] as const) {
      const r = await api('post', `/acudiente-invitaciones/${tokenDe(inv)}/aceptar`, token);
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ personaId: persona });
    }

    // El enlace de Carlos en el teléfono de Diana: no se gasta.
    await decir(`/unirme ${deCarlos.invitacion.codigo}`, DIANA);
    expect(ultimoEn(DIANA).texto).toContain('Ya sigues a Tomás');
    await decir(`/unirme ${deCarlos.invitacion.codigo}`, CARLOS);
    expect(ultimoEn(CARLOS).texto).toContain('Ya puedes seguir a Tomás');

    // Quitar a uno no toca al otro ni a su otro hijo.
    await api('delete', `${rutaDe(tomas)}/${deTomas.acudientes[0].id}`, tokenAdmin).expect(204);
    expect((await membresias.hijosDe(dianaId)).map((h) => h.jugadorNombre)).toEqual([
      'Sara Herrera',
    ]);
    expect(await membresias.hijosDe(await usuario(CARLOS))).toHaveLength(1);
  });

  it('«No soy yo» anula el enlace, cierra la página que espera y la academia lo ve', async () => {
    const { invitacion, acudientes } = await agregar(tomas, 'Diana Herrera', '3102342281');
    const { intentoId, secreto, enlace } = await ingreso(invitacion);
    await abrir(enlace, OTRO);
    await tocar('No soy yo', OTRO);
    expect(ultimoEn(OTRO).texto).toContain('no quedaste con acceso');

    const estado = await api('get', `/auth/intento/${intentoId}`).set(HEADER_AUTH_SECRETO, secreto);
    expect(estado.body).toMatchObject({ estado: 'rechazado' });
    await api('post', `/acudiente-invitaciones/${tokenDe(invitacion)}/ingreso`).expect(409);
    await abrir(enlace, DIANA);
    expect(ultimoEn(DIANA).texto).toContain('ya no sirve');

    const ficha = await api('get', `/academias/${academiaId}/ninos/${tomas}`, tokenAdmin);
    expect(
      (ficha.body as { nino: { acudientes: AcudientePanel[] } }).nino.acudientes[0].invitacion
        ?.estado,
    ).toBe('rechazada');

    const otra = await api(
      'post',
      `${rutaDe(tomas)}/${acudientes[0].id}/invitacion`,
      tokenAdmin,
    ).send({});
    expect((otra.body as Respuesta).invitacion.codigo).not.toBe(invitacion.codigo);
  });

  it('un enlace por vez: se repite el vigente, y uno nuevo o cambiar el celular lo anula', async () => {
    const { invitacion, acudientes } = await agregar(tomas, 'Diana Herrera', '3102342281');
    const ruta = `${rutaDe(tomas)}/${acudientes[0].id}`;
    const pedir = async (cuerpo: object) =>
      (await api('post', `${ruta}/invitacion`, tokenAdmin).send(cuerpo).expect(200))
        .body as Respuesta;
    const estado = async (inv: EnlaceAcudiente) =>
      (
        (await api('get', `/acudiente-invitaciones/${tokenDe(inv)}`).expect(200)).body as {
          estado: string;
        }
      ).estado;

    expect((await pedir({})).invitacion.enlace).toBe(invitacion.enlace);
    const nueva = (await pedir({ nuevo: true })).invitacion;
    expect(await estado(invitacion)).toBe('anulada');
    expect(await estado(nueva)).toBe('vigente');

    // Corregir solo el nombre no lo anula; cambiar el celular sí.
    await api('patch', ruta, tokenAdmin).send({ nombre: 'Diana', celular: '3102342281' });
    expect(await estado(nueva)).toBe('vigente');
    await api('patch', ruta, tokenAdmin).send({ nombre: 'Diana', celular: '3102342299' });
    expect(await estado(nueva)).toBe('anulada');

    const vencida = (await pedir({})).invitacion;
    await db.db.execute(
      sql`update acudientes_invitaciones set expira_en = now() - interval '1 minute' where codigo = ${vencida.codigo}`,
    );
    expect(await estado(vencida)).toBe('vencida');
    await decir(`/unirme ${vencida.codigo}`, DIANA);
    expect(await membresias.hijosDe(await usuario(DIANA))).toHaveLength(0);
    expect(await estado((await pedir({})).invitacion)).toBe('vigente');
  });

  it('máximo 2, sin celulares repetidos, y dos canjes a la vez dejan una sola cuenta', async () => {
    const { invitacion } = await agregar(tomas, 'Diana Herrera', '3102342281');
    const cuerpo = (celular: string) => ({ nombre: 'Alguien', celular });
    await api('post', rutaDe(tomas), tokenAdmin).send(cuerpo('310 234 2281')).expect(409);
    await api('post', rutaDe(tomas), tokenAdmin).send(cuerpo('123')).expect(400);

    const [a, b] = await Promise.all(
      ['3158804412', '3158804413'].map((c) =>
        api('post', rutaDe(tomas), tokenAdmin).send(cuerpo(c)),
      ),
    );
    expect([a.status, b.status].sort()).toEqual([201, 409]);

    const sesiones = app.get(SesionesService);
    const [t1, t2] = await Promise.all(
      [DIANA, CARLOS].map(async (c) => (await sesiones.crear(await usuario(c), 'familia')).token),
    );
    const canjes = await Promise.all(
      [t1, t2].map((t) => api('post', `/acudiente-invitaciones/${tokenDe(invitacion)}/aceptar`, t)),
    );
    expect(canjes.map((c) => c.status).sort()).toEqual([200, 409]);
  });

  it('hay un solo principal: el primero, o el que se escoja', async () => {
    const principal = (lista: AcudientePanel[]) =>
      lista.flatMap((a) => (a.principal ? [a.nombre] : []));
    const uno = await agregar(tomas, 'Diana Herrera', '3102342281');
    expect(principal(uno.acudientes)).toEqual(['Diana Herrera']);
    const dos = await agregar(tomas, 'Carlos Pérez', '3158804412');
    expect(principal(dos.acudientes)).toEqual(['Diana Herrera']);

    const [diana, carlos] = dos.acudientes;
    const hacer = async (id: string) =>
      (
        (await api('post', `${rutaDe(tomas)}/${id}/principal`, tokenAdmin).expect(200))
          .body as Respuesta
      ).acudientes;
    expect(principal(await hacer(carlos.id))).toEqual(['Carlos Pérez']);
    // Editarlo no se lo quita.
    const editado = await api('patch', `${rutaDe(tomas)}/${carlos.id}`, tokenAdmin)
      .send({ nombre: 'Carlos P.', celular: '3158804412' })
      .expect(200);
    expect(principal((editado.body as Respuesta).acudientes)).toEqual(['Carlos P.']);
    await Promise.all([hacer(diana.id), hacer(carlos.id)]);

    // Al quitarlo vuelve a ser el que queda, y uno nuevo puede entrar como principal.
    await hacer(carlos.id);
    await api('delete', `${rutaDe(tomas)}/${carlos.id}`, tokenAdmin).expect(204);
    await hacer(diana.id);
    const nuevo = await api('post', rutaDe(tomas), tokenAdmin)
      .send({ nombre: 'Rosa', celular: '3158804413', principal: true })
      .expect(201);
    expect(principal((nuevo.body as Respuesta).acudientes)).toEqual(['Rosa']);

    await api('post', `${rutaDe(tomas)}/${diana.id}/principal`, tokenEntrenador).expect(403);
    await api('post', `${rutaDe(sara)}/${diana.id}/principal`, tokenAdmin).expect(404);
  });

  it('solo quien administra la academia los maneja, y nunca los de otro niño', async () => {
    const { acudientes } = await agregar(tomas, 'Diana Herrera', '3102342281');
    const { id } = acudientes[0];
    const datos = { nombre: 'X', celular: '3158804412' };

    await api('post', rutaDe(tomas), tokenEntrenador).send(datos).expect(403);
    await api('post', `${rutaDe(tomas)}/${id}/invitacion`, tokenEntrenador)
      .send({})
      .expect(403);
    await api('delete', `${rutaDe(tomas)}/${id}`, tokenEntrenador).expect(403);
    await api('patch', `${rutaDe(sara)}/${id}`, tokenAdmin)
      .send(datos)
      .expect(404);
    await api('delete', `${rutaDe(sara)}/${id}`, tokenAdmin).expect(404);
    await api('get', `/acudiente-invitaciones/${'x'.repeat(32)}`).expect(404);
  });

  describe('personal de la academia', () => {
    const PAULA = { canalUserId: '977061', chatId: '977061', nombre: 'Pau' };
    const NUEVO = { canalUserId: '977062', chatId: '977062', nombre: 'Otro' };

    afterEach(async () => {
      await db.db.execute(sql`delete from academia_personal where academia_id = ${academiaId}`);
      await db.db.execute(sql`
        delete from usuarios where id in (
          select usuario_id from identidades_usuario where canal_user_id in ('977061', '977062', 'CO.acu1'))
          or nombre = 'ACU Paula'`);
    });

    it('quien ya es del equipo entra igual con otra invitación', async () => {
      const abrirIngreso = async () => {
        const token = await invitarPersonal('Paula Gómez');
        const r = await api('post', `/personal-invitaciones/${token}/ingreso`).expect(201);
        const intento = r.body as { intentoId: string; secreto: string; enlace: string };
        await abrir(intento.enlace, PAULA);
        await tocar('Sí, soy Paula', PAULA);
        return intento;
      };

      await abrirIngreso();
      const { intentoId, secreto } = await abrirIngreso();
      expect(ultimoEn(PAULA).texto).toContain('Ya haces parte');
      await api('post', `/auth/intento/${intentoId}/canjear`).send({ secreto }).expect(200);
    });

    it('acepta su invitación en Telegram y entra de una', async () => {
      const token = await invitarPersonal('Paula Gómez');
      const r = await api('post', `/personal-invitaciones/${token}/ingreso`).expect(201);
      const { intentoId, secreto, enlace } = r.body as {
        intentoId: string;
        secreto: string;
        enlace: string;
      };

      await abrir(enlace, PAULA);
      expect(ultimoEn(PAULA).texto).toContain('te sumó como tesorera');
      await tocar('Sí, soy Paula', PAULA);
      expect(ultimoEn(PAULA).texto).toContain('Quedaste activo');

      const canje = await api('post', `/auth/intento/${intentoId}/canjear`)
        .send({ secreto })
        .expect(200);
      expect((canje.body as { cara: string }).cara).toBe('academia');
    });

    it('quien solo usa WhatsApp suma su Telegram, pero no el de otra cuenta', async () => {
      const usuarioId = await app
        .get(IdentidadService)
        .enlazar(
          { canal: 'whatsapp', canalUserId: 'CO.acu1', chatId: '573001112233' },
          { nombre: 'ACU Paula' },
        );
      await membresias.asignarRol(usuarioId, equipoId, 'viewer');
      const { token } = await app.get(SesionesService).crear(usuarioId, 'academia');
      const conexion = (
        await api('post', '/auth/chats/conexion', token).send({ canal: 'telegram' }).expect(201)
      ).body as { conexionId: string; enlace: string };

      await abrir(conexion.enlace, ADMIN);
      expect(ultimoEn(ADMIN).texto).toContain('ya entra con otra cuenta');

      // Al escribirle al bot por primera vez ya se le creó una cuenta vacía.
      await abrir(conexion.enlace, NUEVO);
      expect(ultimoEn(NUEVO).texto).toContain('¿Conectar este Telegram a tu cuenta?');
      expect(await usuario(NUEVO)).not.toBe(usuarioId);
      await tocar('Sí, conectar', NUEVO);
      expect(ultimoEn(NUEVO).texto).toContain('Listo');
      expect(await usuario(NUEVO)).toBe(usuarioId);
    });
  });
});
