import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import type { EnlaceAcudiente } from '../src/api/acudientes.service';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { HEADER_AUTH_SECRETO } from '../src/auth/codigo-ingreso';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { textoDePrueba } from '../src/channels/testing/fake.adapter';
import { WhatsappModule } from '../src/channels/whatsapp/whatsapp.module';
import {
  MAX_RESPUESTAS_POR_HORA,
  WhatsappService,
} from '../src/channels/whatsapp/whatsapp.service';
import { ConfigModule } from '../src/config/config.module';
import { TypedConfigService } from '../src/config/config.service';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { ProveedorIaFalso } from '../src/ia/adaptadores/falso.adaptador';
import { ProveedorIa } from '../src/ia/proveedor-ia';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';

const SECRETO = 'secreto-de-la-app';
const ANA = '573105550001';
const LUIS = '573105550002';
const NADIE = '573105550003';

interface Quien {
  id: string;
  celular?: string;
}
interface Enviado {
  to?: string;
  recipient?: string;
  text?: { body: string };
  interactive?: {
    type: string;
    body: { text: string };
    action: {
      buttons?: { reply: { id: string; title: string } }[];
      parameters?: { url: string };
    };
  };
}
interface Intento {
  intentoId: string;
  secreto: string;
  codigo: string;
  enlace: string;
}

describe('WhatsApp para las familias (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let meta: Server;
  let whatsapp: WhatsappService;
  let encendido = true;
  let enviados: Enviado[] = [];
  let tokenAdmin: string;
  let adminId: string;
  let academiaId: string;
  let equipoId: string;
  let liam: string;
  let sara: string;
  const guion: ConstructorParameters<typeof ProveedorIaFalso>[0] = [];
  const ia = new ProveedorIaFalso(guion);
  let secuencia = 0;
  let personas = 0;

  const servidor = (): App => app.getHttpServer() as App;
  /** Una persona nueva en cada prueba: así el tope por hora y la ayuda no se cruzan. */
  const persona = (celular?: string): Quien => ({
    id: `CO.wae2e${process.pid}x${++personas}`,
    celular,
  });

  const cuerpoDe = (q: Quien, mensaje: object, extra: { id?: string; hace?: number } = {}) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '55' },
              contacts: [{ profile: { name: 'Perfil' }, user_id: q.id, wa_id: q.celular }],
              messages: [
                {
                  id: extra.id ?? `wamid.${process.pid}.${Date.now()}.${++secuencia}`,
                  timestamp: String(Math.floor(Date.now() / 1000) - (extra.hace ?? 0)),
                  from: q.celular,
                  from_user_id: q.id,
                  ...mensaje,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const firmar = (texto: string, secreto = SECRETO) =>
    `sha256=${createHmac('sha256', secreto).update(texto).digest('hex')}`;
  /** Entra por el webhook firmado y espera a que se conteste. */
  const recibir = async (cuerpo: object) => {
    const texto = JSON.stringify(cuerpo);
    const espia = jest.spyOn(whatsapp, 'procesar');
    await request(servidor())
      .post('/webhook/whatsapp')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', firmar(texto))
      .send(texto)
      .expect(200);
    await espia.mock.results[0].value;
    espia.mockRestore();
  };
  const escribir = (q: Quien, texto: string, extra?: { id?: string; hace?: number }) =>
    recibir(cuerpoDe(q, { type: 'text', text: { body: texto } }, extra));
  const compartir = (q: Quien, celular: string, origin: string) =>
    recibir(
      cuerpoDe(q, {
        type: 'contacts',
        contacts: [{ origin, phones: [{ phone: `+${celular}`, wa_id: celular }] }],
      }),
    );
  const ultimo = () => {
    const e = enviados.at(-1);
    if (!e) throw new Error('No se contestó nada');
    return e;
  };
  const dicho = () => ultimo().text?.body ?? ultimo().interactive?.body.text ?? '';
  const tocar = (q: Quien, titulo: string) => {
    const boton = ultimo().interactive?.action.buttons?.find((b) => b.reply.title === titulo);
    if (!boton) throw new Error(`No hay botón «${titulo}» en: ${dicho()}`);
    return recibir(
      cuerpoDe(q, { type: 'interactive', interactive: { button_reply: { id: boton.reply.id } } }),
    );
  };

  const pedirEntrar = async (canal = 'whatsapp') =>
    (
      await request(servidor())
        .post('/api/v1/auth/intento')
        .send({ canal, dispositivo: 'WaTest' })
        .expect(201)
    ).body as Intento;
  const mensajeDe = (i: Intento) => new URL(i.enlace).searchParams.get('text')!;
  const estadoDe = async (i: Intento) =>
    (
      await request(servidor())
        .get(`/api/v1/auth/intento/${i.intentoId}`)
        .set(HEADER_AUTH_SECRETO, i.secreto)
        .expect(200)
    ).body as { estado: string };
  const hijosAlEntrar = async (i: Intento) => {
    const canje = await request(servidor())
      .post(`/api/v1/auth/intento/${i.intentoId}/canjear`)
      .send({ secreto: i.secreto })
      .expect(200);
    const { token, cara } = canje.body as { token: string; cara: string };
    expect(cara).toBe('familia');
    const r = await request(servidor())
      .get('/api/v1/familia/hijos')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return (r.body as { hijos: { personaId: string }[] }).hijos.map((h) => h.personaId).sort();
  };
  const anotar = async (nino: string, nombre: string, celular: string) => {
    const r = await request(servidor())
      .post(`/api/v1/academias/${academiaId}/ninos/${nino}/acudientes`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ nombre, celular: `+${celular}` })
      .expect(201);
    return (r.body as { invitacion: EnlaceAcudiente }).invitacion;
  };
  const cuentaDe = (q: Quien) =>
    app.get(IdentidadService).usuarioDe({ canal: 'whatsapp', canalUserId: q.id });
  /** Una cuenta de Telegram ya conectada como acudiente de estos niños. */
  const conTelegram = async (id: string, celular: string, ninos: string[]) => {
    const usuarioId = await app
      .get(IdentidadService)
      .resolverUsuario(textoDePrueba('', { canalUserId: id, chatId: id, nombre: 'Ana' }));
    for (const nino of ninos) {
      await anotar(nino, 'Ana Ríos', celular);
      await db.db.execute(sql`
        update acudientes_contacto set usuario_id = ${usuarioId}
        where persona_id = ${nino} and celular = ${`+${celular}`}`);
    }
    return usuarioId;
  };

  beforeAll(async () => {
    meta = createServer((req, res) => {
      let texto = '';
      req.on('data', (t: Buffer) => (texto += t.toString()));
      req.on('end', () => {
        enviados.push(JSON.parse(texto) as Enviado);
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ messages: [{ id: `wamid.r${enviados.length}` }] }));
      });
    });
    await new Promise<void>((listo) => meta.listen(0, '127.0.0.1', listo));

    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        ApiModule,
        WhatsappModule,
      ],
      providers: [ChannelRegistry],
    })
      .overrideProvider(ProveedorIa)
      .useValue(ia)
      .compile();

    app = modulo.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    const config = app.get(TypedConfigService);
    const leer = config.get.bind(config);
    const fijos: Record<string, unknown> = {
      PANEL_ORIGEN: 'https://panel.prueba',
      WHATSAPP_PHONE_NUMBER_ID: '55',
      WHATSAPP_ACCESS_TOKEN: 'clave',
      WHATSAPP_VERIFY_TOKEN: 'palabra-de-meta',
      WHATSAPP_APP_SECRET: SECRETO,
      WHATSAPP_NUMERO: '573000000000',
      WHATSAPP_API_URL: `http://127.0.0.1:${(meta.address() as AddressInfo).port}`,
    };
    jest
      .spyOn(config, 'get')
      .mockImplementation(((clave: 'PANEL_ORIGEN') =>
        (clave as string) === 'WHATSAPP_ENABLED'
          ? encendido
          : (fijos[clave] ?? leer(clave))) as never);

    db = app.get(DbService);
    whatsapp = app.get(WhatsappService);
    adminId = await app
      .get(IdentidadService)
      .resolverUsuario(
        textoDePrueba('', { canalUserId: '988001', chatId: '988001', nombre: 'Marta' }),
      );
    academiaId = (await app.get(AcademiasService).crear('WA Semillas')).id;
    equipoId = (
      await app
        .get(EquiposService)
        .crear(academiaId, 'Sub-11', { cantidadTiempos: 2, minutosPorTiempo: 25 }, adminId)
    ).id;
    [liam, sara] = await Promise.all(
      ['Liam Ríos', 'Sara Ríos'].map(async (n, i) => {
        const ficha = await app.get(JugadoresService).crear(equipoId, n, i + 1);
        const [fila] = await db.db.execute(
          sql`select persona_id from jugadores where id = ${ficha.id}`,
        );
        return fila.persona_id as string;
      }),
    );
    tokenAdmin = (await app.get(SesionesService).crear(adminId, 'academia')).token;
  });

  beforeEach(() => {
    encendido = true;
    enviados = [];
  });

  const limpiarUsuarios = () =>
    db.db.execute(sql`
      delete from usuarios where id in (
        select usuario_id from identidades_usuario
        where canal_user_id like 'CO.wae2e%' or canal_user_id like '98802%')`);

  afterEach(async () => {
    await db.db.execute(
      sql`delete from acudientes_contacto where persona_id in (${liam}, ${sara})`,
    );
    await limpiarUsuarios();
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from academias where nombre = 'WA Semillas'`);
    await db.db.execute(sql`delete from usuarios where id = ${adminId}`);
    await db.db.execute(sql`delete from intentos_ingreso where dispositivo = 'WaTest'`);
    await db.db.execute(
      sql`delete from sesiones_conversacion where canal_user_id like 'CO.wae2e%'`,
    );
    await app.close();
    await new Promise((listo) => meta.close(listo));
  });

  describe('webhook', () => {
    const reto = (token: string) =>
      request(servidor()).get('/webhook/whatsapp').query({
        'hub.mode': 'subscribe',
        'hub.verify_token': token,
        'hub.challenge': '1234',
      });

    it('le devuelve el reto a Meta solo con la palabra correcta', async () => {
      expect((await reto('palabra-de-meta').expect(200)).text).toBe('1234');
      await reto('otra').expect(403);
      await request(servidor()).get('/webhook/whatsapp').expect(403);
    });

    it('rechaza firmas malas o ausentes', async () => {
      const texto = JSON.stringify(
        cuerpoDe(persona(ANA), { type: 'text', text: { body: 'Hola' } }),
      );
      const mandar = () =>
        request(servidor()).post('/webhook/whatsapp').set('Content-Type', 'application/json');

      await mandar().send(texto).expect(401);
      await mandar().set('X-Hub-Signature-256', firmar(texto, 'otro')).send(texto).expect(401);
      await mandar()
        .set('X-Hub-Signature-256', firmar(texto))
        .send(texto.replace('Hola', 'Chao'))
        .expect(401);
      expect(enviados).toEqual([]);
    });

    it('apagado no existe, y el panel lo sabe', async () => {
      const canales = async () =>
        (await request(servidor()).get('/api/v1/auth/canales').expect(200)).body as object;

      expect(await canales()).toMatchObject({ whatsapp: true });
      encendido = false;
      expect(await canales()).toMatchObject({ whatsapp: false });
      await reto('palabra-de-meta').expect(404);
      await request(servidor()).post('/webhook/whatsapp').send({}).expect(404);
      await request(servidor())
        .post('/api/v1/auth/intento')
        .send({ canal: 'whatsapp' })
        .expect(400);
    });

    it('no repite un mensaje que Meta reenvía, ni contesta uno viejo', async () => {
      const q = persona(NADIE);
      const { codigo } = await pedirEntrar();
      const id = `wamid.rep.${process.pid}.${Date.now()}`;

      await escribir(q, `YAKO ${codigo}`, { id });
      await escribir(q, `YAKO ${codigo}`, { id });
      expect(enviados).toHaveLength(1);

      await escribir(q, `YAKO ${codigo}`, { hace: 11 * 60 });
      expect(enviados).toHaveLength(1);
    });

    it('deja de contestar a quien insiste demasiado', async () => {
      const q = persona(NADIE);
      for (let i = 0; i < MAX_RESPUESTAS_POR_HORA + 3; i++) await escribir(q, 'YAKO AAAAAAAA');
      // El último avisa que descansa; después, silencio.
      expect(enviados).toHaveLength(MAX_RESPUESTAS_POR_HORA + 1);
      expect(dicho()).toContain('Hemos hablado mucho');
    });
  });

  describe('primera vez, por el celular que anotó la academia', () => {
    it('conecta a sus dos niños, entra, y la próxima vez solo confirma', async () => {
      await anotar(liam, 'Ana Ríos', ANA);
      await anotar(sara, 'Ana Ríos', ANA);
      const q = persona(ANA);
      const primera = await pedirEntrar();
      expect(primera.enlace).toMatch(/^https:\/\/wa\.me\/573000000000\?text=/);

      await escribir(q, mensajeDe(primera));
      expect(dicho()).toContain('Ana, acudiente de *Liam* en WA Semillas');
      expect(dicho()).toContain('Ana, acudiente de *Sara* en WA Semillas');
      expect(dicho()).toContain('WaTest');
      // Preguntar no conecta nada ni crea cuentas.
      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(primera)).estado).toBe('pendiente');

      await tocar(q, 'Sí, soy yo');
      expect(dicho()).toContain('Ya puedes seguir a Liam y Sara');
      expect(await hijosAlEntrar(primera)).toEqual([liam, sara].sort());

      const segunda = await pedirEntrar();
      await escribir(q, mensajeDe(segunda));
      expect(dicho()).toContain('¿Quieres entrar a Yako?');
      expect((await estadoDe(segunda)).estado).toBe('pendiente');
      await tocar(q, 'Sí, soy yo');
      expect((await estadoDe(segunda)).estado).toBe('aprobado');
    });

    it('«No soy yo» no conecta nada y cierra el ingreso', async () => {
      await anotar(liam, 'Ana Ríos', ANA);
      const q = persona(ANA);
      const intento = await pedirEntrar();

      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('¿Eres Ana, acudiente de *Liam* en WA Semillas?');
      await tocar(q, 'No soy yo');

      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(intento)).estado).toBe('rechazado');
    });

    it('con el celular oculto lo pide, y no acepta el contacto de otra persona', async () => {
      await anotar(liam, 'Ana Ríos', ANA);
      const q = persona();
      const intento = await pedirEntrar();

      await escribir(q, mensajeDe(intento));
      expect(ultimo()).toMatchObject({
        recipient: q.id,
        interactive: { type: 'request_contact_info' },
      });

      await compartir(q, ANA, 'other');
      expect(dicho()).toContain('tu propio número');
      expect(await cuentaDe(q)).toBeNull();

      await compartir(q, ANA, 'contact_request');
      expect(dicho()).toContain('¿Eres Ana');
      await tocar(q, 'Sí, soy yo');
      expect(await hijosAlEntrar(intento)).toEqual([liam]);
    });

    it('un contacto que nadie pidió no abre nada', async () => {
      await anotar(liam, 'Ana Ríos', ANA);
      await compartir(persona(), ANA, 'contact_request');
      expect(dicho()).toContain('Soy Yako');
    });

    it('a un celular que nadie anotó no le crea cuenta', async () => {
      const q = persona(NADIE);
      const intento = await pedirEntrar();

      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('Ninguna academia tiene anotado este celular');
      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(intento)).estado).toBe('pendiente');
    });
  });

  describe('códigos', () => {
    it('no acepta uno vencido, usado ni pedido para Telegram', async () => {
      await anotar(liam, 'Ana Ríos', ANA);
      const q = persona(ANA);
      const vencido = await pedirEntrar();
      await db.db.execute(
        sql`update intentos_ingreso set vence_en = now() - interval '1 minute' where id = ${vencido.intentoId}`,
      );
      await escribir(q, mensajeDe(vencido));
      expect(dicho()).toContain('ya venció');

      const deTelegram = await pedirEntrar('telegram');
      await escribir(q, `YAKO ${deTelegram.codigo}`);
      expect(dicho()).toContain('ya venció');

      const usado = await pedirEntrar();
      await escribir(q, mensajeDe(usado));
      await tocar(q, 'Sí, soy yo');
      await hijosAlEntrar(usado);
      await escribir(q, mensajeDe(usado));
      expect(dicho()).toContain('ya venció');
    });

    it('si vence antes de confirmar, queda conectado pero la página no entra', async () => {
      await anotar(liam, 'Ana Ríos', ANA);
      const q = persona(ANA);
      const intento = await pedirEntrar();
      await escribir(q, mensajeDe(intento));
      await db.db.execute(
        sql`update intentos_ingreso set vence_en = now() - interval '1 minute' where id = ${intento.intentoId}`,
      );
      await tocar(q, 'Sí, soy yo');

      expect(dicho()).toContain('pide entrar otra vez');
      expect(ultimo().interactive?.action.parameters?.url).toBe('https://panel.prueba/ingresar');
      expect((await estadoDe(intento)).estado).toBe('vencido');
    });

    it('«No fui yo» rechaza el ingreso', async () => {
      await anotar(liam, 'Ana Ríos', ANA);
      const q = persona(ANA);
      await escribir(q, mensajeDe(await pedirEntrar()));
      await tocar(q, 'Sí, soy yo');

      const ajeno = await pedirEntrar();
      await escribir(q, mensajeDe(ajeno));
      await tocar(q, 'No fui yo');
      expect((await estadoDe(ajeno)).estado).toBe('rechazado');
    });
  });

  describe('quien ya tenía cuenta en Telegram', () => {
    it('se suma a esa cuenta si es de familia y con el mismo celular', async () => {
      const usuarioId = await conTelegram('988021', ANA, [liam]);
      await anotar(sara, 'Ana Ríos', ANA);
      const q = persona(ANA);
      const intento = await pedirEntrar();

      await escribir(q, mensajeDe(intento));
      await tocar(q, 'Sí, soy yo');

      expect(await cuentaDe(q)).toBe(usuarioId);
      expect(await hijosAlEntrar(intento)).toEqual([liam, sara].sort());
    });

    it('no abre la cuenta de alguien del equipo de trabajo', async () => {
      const usuarioId = await conTelegram('988022', ANA, [liam]);
      await app.get(MembresiasService).asignarRol(usuarioId, equipoId, 'editor');
      const q = persona(ANA);
      const intento = await pedirEntrar();

      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('Entra con Telegram');
      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(intento)).estado).toBe('pendiente');
    });

    it('ni la de quien sigue a otro niño con otro celular (número mal anotado)', async () => {
      const usuarioId = await conTelegram('988023', LUIS, [liam]);
      await anotar(sara, 'Ana Ríos', ANA);
      await db.db.execute(sql`
        update acudientes_contacto set usuario_id = ${usuarioId} where persona_id = ${sara}`);
      const q = persona(ANA);

      await escribir(q, mensajeDe(await pedirEntrar()));
      expect(dicho()).toContain('Entra con Telegram');
      expect(await cuentaDe(q)).toBeNull();
    });

    it('ni si la cuenta cambia mientras confirma', async () => {
      const usuarioId = await conTelegram('988024', ANA, [liam]);
      const q = persona(ANA);
      const intento = await pedirEntrar();
      await escribir(q, mensajeDe(intento));
      await app.get(MembresiasService).asignarRol(usuarioId, equipoId, 'admin');
      await tocar(q, 'Sí, soy yo');

      expect(dicho()).toContain('Entra con Telegram');
      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(intento)).estado).toBe('pendiente');
    });
  });

  describe('enlace de invitación', () => {
    const abrir = async (inv: EnlaceAcudiente) =>
      (
        await request(servidor())
          .post(`/api/v1/acudiente-invitaciones/${inv.enlace.split('/').at(-1)}/ingreso`)
          .send({ canal: 'whatsapp' })
          .expect(201)
      ).body as Intento;

    it('conecta aunque escriba desde otro celular, y sirve una vez', async () => {
      const inv = await anotar(liam, 'Ana Ríos', ANA);
      const q = persona(NADIE);
      const intento = await abrir(inv);

      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('¿Eres Ana Ríos?');
      expect(await cuentaDe(q)).toBeNull();
      await tocar(q, 'Sí, soy Ana');
      expect(await hijosAlEntrar(intento)).toEqual([liam]);

      await escribir(persona(LUIS), `Invitación: ${inv.codigo}`);
      expect(dicho()).toContain('ya no sirve');
    });

    it('«No soy yo» anula el enlace sin crear cuenta', async () => {
      const inv = await anotar(liam, 'Ana Ríos', ANA);
      const q = persona(NADIE);
      const intento = await abrir(inv);

      await escribir(q, mensajeDe(intento));
      await tocar(q, 'No soy yo');
      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(intento)).estado).toBe('rechazado');
      await escribir(q, `Invitación: ${inv.codigo}`);
      expect(dicho()).toContain('ya no sirve');
    });
  });

  describe('consultas de una familia conectada', () => {
    const manana = sumarDias(hoyLocal(), 1);
    let samuelFicha: string;

    const partido = (rival: string, fecha: string, estado: string, propio = 0, contra = 0) =>
      db.db.execute(sql`
        insert into partidos (equipo_id, rival, fecha, estado, cantidad_tiempos, minutos_por_tiempo,
          marcador_propio, marcador_rival, creado_por)
        values (${equipoId}, ${rival}, ${fecha}, ${estado}, 2, 25, ${propio}, ${contra}, ${adminId})`);
    const cobrar = (nino: string, valor: number) =>
      db.db.execute(sql`
        insert into cuentas_cobro (academia_id, persona_id, concepto, descripcion, anio, mes, valor_base, valor, vence_en)
        values (${academiaId}, ${nino}, 'uniforme', 'Uniforme', 2026, 12, ${valor}, ${valor}, ${manana})`);
    /** Ana ya conectada con estos niños. */
    const conectada = async (...ninos: string[]) => {
      for (const nino of ninos) await anotar(nino, 'Ana Ríos', ANA);
      const q = persona(ANA);
      await escribir(q, mensajeDe(await pedirEntrar()));
      await tocar(q, 'Sí, soy yo');
      enviados = [];
      return q;
    };
    const rotulos = () => ultimo().interactive?.action.buttons?.map((b) => b.reply.title) ?? [];

    beforeAll(async () => {
      samuelFicha = (await app.get(JugadoresService).crear(equipoId, 'Samuel Mora', 10)).id;
    });
    beforeEach(() => {
      ia.pedidos.length = 0;
      guion.length = 0;
    });
    afterEach(async () => {
      await db.db.execute(sql`delete from partidos where equipo_id = ${equipoId}`);
      await db.db.execute(sql`delete from cuentas_cobro where academia_id = ${academiaId}`);
      await db.db.execute(sql`delete from consultas_ia where equipo_id = ${equipoId}`);
    });

    it('un saludo trae el menú, sin «Mis pagos» si la academia no cobra con Yako', async () => {
      const q = await conectada(liam);
      await escribir(q, 'Hola');

      expect(enviados).toHaveLength(1);
      expect(dicho()).toContain('*Liam* · WA Semillas');
      expect(dicho()).toContain('https://panel.prueba/ingresar');
      expect(rotulos()).toEqual(['Próximo partido', 'Último resultado']);

      await cobrar(liam, 90_000);
      await escribir(q, 'menú');
      expect(rotulos()).toEqual(['Próximo partido', 'Último resultado', 'Mis pagos']);

      await escribir(q, 'Gracias 🙏');
      expect(enviados).toHaveLength(2);
    });

    it('próximo partido y último resultado, saltando uno viejo que quedó abierto', async () => {
      await partido('Viejo FC', sumarDias(hoyLocal(), -9), 'en_progreso');
      await partido('Halcones', manana, 'pendiente');
      await partido('Tigres', sumarDias(hoyLocal(), -2), 'cerrado', 3, 1);
      const q = await conectada(liam);

      await escribir(q, '¿Cuándo juega Liam?');
      expect(dicho()).toContain('Sub-11 vs Halcones');
      expect(dicho()).toContain('Mañana');
      expect(ia.pedidos).toHaveLength(0);

      await tocar(q, 'Último resultado');
      expect(dicho()).toContain('Sub-11 *3 – 1* Tigres');
      expect(dicho()).not.toContain('Samuel');
    });

    it('los pagos son solo los de su hijo', async () => {
      await cobrar(liam, 90_000);
      await cobrar(sara, 70_000);
      const q = await conectada(liam);

      await escribir(q, 'Mis pagos');
      expect(dicho()).toContain('Uniforme');
      expect(dicho()).toContain('90.000');
      expect(dicho()).not.toContain('70.000');
      expect(dicho()).not.toContain('Sara');
    });

    it('con dos hijos pregunta de quién, y al nombrarlo no', async () => {
      await cobrar(sara, 70_000);
      const q = await conectada(liam, sara);

      await escribir(q, 'mis pagos');
      expect(dicho()).toContain('¿De quién?');
      expect(rotulos()).toEqual(['Liam', 'Sara']);
      await tocar(q, 'Sara');
      expect(dicho()).toContain('70.000');
      expect(rotulos()).toEqual(['Próximo partido', 'Último resultado', 'Ver opciones']);

      await escribir(q, '¿Cuánto debo de Liam?');
      expect(dicho()).toContain('No hay cobros pendientes');
    });

    it('un botón con otro niño, o de uno que ya no sigue, no muestra nada suyo', async () => {
      await cobrar(sara, 70_000);
      const q = await conectada(liam);
      const boton = (id: string) =>
        recibir(cuerpoDe(q, { type: 'interactive', interactive: { button_reply: { id } } }));

      await boton(`wa:con:pagos:${sara}`);
      expect(dicho()).toContain('¿Qué quieres ver?');
      expect(dicho()).not.toContain('Sara');

      guion.push({ texto: 'No debería salir.' });
      await boton(`wa:ia:${samuelFicha}`);
      expect(ia.pedidos).toHaveLength(0);

      const usuarioId = await cuentaDe(q);
      await db.db.execute(sql`delete from acudientes_contacto where usuario_id = ${usuarioId}`);
      await db.db.execute(sql`delete from usuarios_jugadores where usuario_id = ${usuarioId}`);
      await boton(`wa:con:pagos:${liam}`);
      expect(dicho()).toContain('Soy Yako');
    });

    it('el ranking de la IA trae los nombres del equipo, pero a la IA no le llega ninguno', async () => {
      const q = await conectada(liam);
      guion.push({ texto: '⚽ Goleadores\n🥇 J10 · 12 goles\n🥈 J1 · 9 goles' });

      await escribir(q, '¿Quién es el goleador, Liam o Samuel?');

      expect(enviados).toHaveLength(1);
      expect(dicho()).toContain('Samuel Mora · 12 goles');
      expect(dicho()).toContain('Liam Ríos · 9 goles');
      expect(JSON.stringify(ia.pedidos)).not.toMatch(/Liam|Samuel/);
      expect(ia.pedidos[0].sistema).toContain('Te pregunta la familia de J1.');
    });

    it('la ficha de otro niño no se la da ni aunque la IA la pida', async () => {
      await partido('Tigres', hoyLocal(), 'cerrado', 3, 1);
      const q = await conectada(liam);
      guion.push(
        {
          llamadas: [
            {
              id: 'c1',
              nombre: 'ficha_jugador',
              argumentos: { jugador: 'J10', ambito: 'temporada' },
            },
          ],
        },
        { texto: 'El detalle solo te lo puedo dar de J1.' },
      );

      await escribir(q, '¿Cómo le va a Samuel?');

      expect(ia.pedidos[1].mensajes.at(-1)).toMatchObject({
        resultado: expect.stringContaining('Solo puedes consultar a J1') as unknown,
      });
      expect(dicho()).toContain('solo te lo puedo dar de Liam Ríos');
    });

    it('con dos hijos pregunta por quién, recuerda la pregunta y sigue con el mismo', async () => {
      const q = await conectada(liam, sara);

      await escribir(q, '¿Cuántos goles lleva?');
      expect(dicho()).toContain('¿Sobre quién');
      expect(ia.pedidos).toHaveLength(0);

      guion.push({ texto: 'J2 lleva 4.' }, { texto: 'En casa, 1.' }, { texto: 'J1 va bien.' });
      await tocar(q, 'Sara');
      expect(dicho()).toContain('Sara Ríos lleva 4');
      expect(ia.pedidos[0].mensajes.at(-1)).toMatchObject({ texto: '¿Cuántos goles lleva?' });

      await escribir(q, '¿Y de visitante?');
      expect(ia.pedidos[1].mensajes).toHaveLength(3);

      await escribir(q, '¿Y cómo va Liam?');
      expect(ia.pedidos[2].sistema).toContain('la familia de J1.');
      expect(ia.pedidos[2].mensajes).toHaveLength(1);
    });

    it('respeta el tope del día, y si la IA falla lo dice', async () => {
      const q = await conectada(liam);
      guion.push(new Error('caída'));
      await escribir(q, '¿Cómo va?');
      expect(dicho()).toContain('No pude responder');

      const usuarioId = await cuentaDe(q);
      await db.db.execute(sql`
        insert into consultas_ia (equipo_id, usuario_id, audiencia, proveedor, modelo, pregunta_anonima, respuesta_anonima, herramientas_usadas, tokens_entrada, tokens_salida, latencia_ms)
        select ${equipoId}, ${usuarioId}, 'familia', 'falso', 'guion', 'p', 'r', '[]', 1, 1, 1 from generate_series(1, 5)`);
      ia.pedidos.length = 0;
      await escribir(q, '¿Cómo va?');
      expect(dicho()).toContain('Ya hiciste las 5 preguntas de hoy');
      expect(ia.pedidos).toHaveLength(0);
    });

    it('con la IA apagada contesta el menú', async () => {
      const q = await conectada(liam);
      const apagada = jest.replaceProperty(ia, 'activo', false);
      await escribir(q, '¿Cuántos goles lleva?');
      apagada.restore();

      expect(dicho()).toContain('¿Qué quieres ver?');
      expect(dicho()).not.toContain('escribirme una pregunta');
    });
  });

  it('una cuenta bloqueada no entra', async () => {
    await anotar(liam, 'Ana Ríos', ANA);
    const q = persona(ANA);
    await escribir(q, mensajeDe(await pedirEntrar()));
    await tocar(q, 'Sí, soy yo');
    jest.spyOn(app.get(IdentidadService), 'estaBloqueadoGrave').mockResolvedValueOnce(true);

    await escribir(q, mensajeDe(await pedirEntrar()));
    expect(dicho()).toContain('bloqueada');
  });

  it('los comandos del bot no existen por aquí', async () => {
    await escribir(persona(NADIE), '/crearequipo');
    expect(dicho()).toContain('Soy Yako');
    expect(ultimo().interactive?.type).toBe('cta_url');
  });
});
