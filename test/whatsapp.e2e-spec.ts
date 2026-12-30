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
import { AvisosService } from '../src/api/avisos.service';
import { AvisosStaffService } from '../src/api/avisos-staff.service';
import { ApiModule } from '../src/api/api.module';
import { AuthService } from '../src/auth/auth.service';
import { diaEscrito } from '../src/api/comunicados-tipos';
import { ComunicadosService } from '../src/api/comunicados.service';
import { SesionesService } from '../src/api/sesiones.service';
import { HEADER_AUTH_SECRETO } from '../src/auth/codigo-ingreso';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { FakeChannelAdapter, textoDePrueba } from '../src/channels/testing/fake.adapter';
import { AvisosWhatsappService } from '../src/channels/whatsapp/avisos-whatsapp.service';
import { WhatsappAdapter } from '../src/channels/whatsapp/whatsapp.adapter';
import type { SaldoWhatsapp } from '../src/channels/whatsapp/bolsa-whatsapp.service';
import { WhatsappModule } from '../src/channels/whatsapp/whatsapp.module';
import {
  MAX_RESPUESTAS_POR_HORA,
  WhatsappService,
} from '../src/channels/whatsapp/whatsapp.service';
import { CobrosService } from '../src/cobros/cobros.service';
import { ConfigModule } from '../src/config/config.module';
import { TypedConfigService } from '../src/config/config.service';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { EventosService } from '../src/eventos/eventos.service';
import { ProveedorIaFalso } from '../src/ia/adaptadores/falso.adaptador';
import { ProveedorIa } from '../src/ia/proveedor-ia';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';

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
  type?: string;
  template?: {
    name: string;
    components: { type: string; parameters: { text?: string; payload?: string }[] }[];
  };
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
  let conAvisos = false;
  let porNino = 50;
  /** Los próximos envíos que Meta rechaza, con su código. */
  let rechazos: number[] = [];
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
        res.setHeader('Content-Type', 'application/json');
        const fallo = rechazos.shift();
        if (fallo) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: { code: fallo, message: 'No' } }));
          return;
        }
        enviados.push(JSON.parse(texto) as Enviado);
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
      TELEGRAM_BOT_USERNAME: 'YakoPruebaBot',
      WHATSAPP_API_URL: `http://127.0.0.1:${(meta.address() as AddressInfo).port}`,
    };
    jest.spyOn(config, 'get').mockImplementation(
      ((clave: 'PANEL_ORIGEN') =>
        ({
          WHATSAPP_ENABLED: encendido,
          WHATSAPP_AVISOS_ENABLED: conAvisos,
          WHATSAPP_MENSAJES_POR_NINO: porNino,
        })[clave as string] ??
        fijos[clave] ??
        leer(clave)) as never,
    );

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
    conAvisos = false;
    porNino = 50;
    rechazos = [];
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

      expect(await canales()).toMatchObject({
        whatsapp: true,
        usuarioTelegram: 'YakoPruebaBot',
      });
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

  describe('crear la academia', () => {
    const pedir = async () =>
      (
        await request(servidor())
          .post('/api/v1/sitio/academias')
          .send({
            academia: 'WA Bosque',
            ciudad: '05615',
            nombre: 'Carolina Díaz',
            celular: '300 555 0188',
            terminos: 'v2',
          })
          .expect(201)
      ).body as Intento;
    const resultado = async (i: Intento) =>
      (
        (
          await request(servidor())
            .get(`/api/v1/sitio/academias/${i.intentoId}`)
            .set(HEADER_AUTH_SECRETO, i.secreto)
            .expect(200)
        ).body as { resultado: string | null }
      ).resultado;

    afterEach(async () => {
      await db.db.execute(sql`delete from academias where nombre = 'WA Bosque'`);
      await db.db.execute(sql`delete from altas_academia where academia = 'WA Bosque'`);
      await db.db.execute(sql`delete from academia_personal where nombre = 'WA Andrés'`);
    });

    it('le abre la cuenta a alguien nuevo al confirmar, y entra', async () => {
      const q = persona(NADIE);
      const intento = await pedir();
      expect(mensajeDe(intento)).toContain('Quiero crear mi academia en Yako');

      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('¿Creamos *WA Bosque* en Rionegro, Antioquia?');
      expect(await cuentaDe(q)).toBeNull();
      await tocar(q, 'Sí, crearla');
      expect(dicho()).toContain('WA Bosque ya está en Yako');
      expect(await estadoDe(intento)).toMatchObject({ estado: 'aprobado' });
      expect(await cuentaDe(q)).not.toBeNull();
    });

    it('quien ya entra con Telegram no queda con dos cuentas', async () => {
      const q = persona(NADIE);
      const intento = await pedir();
      await escribir(q, mensajeDe(intento));
      await tocar(q, 'Ya uso Telegram');
      expect(dicho()).toContain('confirma con Telegram');
      expect(await resultado(intento)).toBe('usa_telegram');
      expect(await cuentaDe(q)).toBeNull();

      // Al personal lo reconoce por el celular de su ficha, como lo hayan escrito.
      await db.db.execute(sql`
        insert into academia_personal (academia_id, usuario_id, nombre, estado, celular)
        values (${academiaId}, ${adminId}, 'WA Andrés', 'activo', '310 555-0003')`);
      const otro = await pedir();
      await escribir(q, mensajeDe(otro));
      expect(dicho()).toContain('ya tiene una cuenta');
      expect(await resultado(otro)).toBe('usa_telegram');
      expect(await cuentaDe(q)).toBeNull();
    });

    it('con el celular oculto lo pide antes de crear', async () => {
      const q = persona();
      const intento = await pedir();
      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('Compártenos tu celular');
      await compartir(q, NADIE, 'other');
      expect(await resultado(intento)).toBeNull();

      await compartir(q, NADIE, 'contact_request');
      await tocar(q, 'Sí, crearla');
      expect(dicho()).toContain('WA Bosque ya está en Yako');
      expect(await resultado(intento)).toBe('creada');
    });
  });

  describe('crear un equipo de familias', () => {
    const pedir = async () =>
      (
        await request(servidor())
          .post('/api/v1/sitio/familias')
          .send({
            equipo: 'WA Tucanes',
            tiempos: 2,
            minutos: 20,
            nino: 'Jacob Mora',
            nombre: 'Carolina Díaz',
            celular: '300 555 0189',
            terminos: 'v2',
          })
          .expect(201)
      ).body as Intento;

    afterEach(async () => {
      await db.db.execute(sql`delete from academias where nombre = 'WA Tucanes'`);
      await db.db.execute(sql`delete from altas_familia where equipo = 'WA Tucanes'`);
    });

    it('nace al confirmar, con el celular oculto lo pide antes', async () => {
      const q = persona();
      const intento = await pedir();
      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('Compártenos tu celular');
      await compartir(q, NADIE, 'contact_request');
      expect(dicho()).toContain('¿Creamos el equipo *WA Tucanes*?');
      expect(await cuentaDe(q)).toBeNull();
      await tocar(q, 'Sí, crearlo');
      expect(dicho()).toContain('WA Tucanes ya está en Yako');
      expect(await estadoDe(intento)).toMatchObject({ estado: 'aprobado' });
      expect(await cuentaDe(q)).not.toBeNull();
    });

    it('quien ya usa Telegram, o no fue, no queda con otra cuenta', async () => {
      const q = persona(NADIE);
      await escribir(q, mensajeDe(await pedir()));
      await tocar(q, 'Ya uso Telegram');
      expect(dicho()).toContain('confirma con Telegram');
      const otro = await pedir();
      await escribir(q, mensajeDe(otro));
      await tocar(q, 'No fui yo');
      expect((await estadoDe(otro)).estado).toBe('rechazado');
      expect(await cuentaDe(q)).toBeNull();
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
      expect(dicho()).toContain('no podemos abrir por este WhatsApp');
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
      expect(dicho()).toContain('no podemos abrir por este WhatsApp');
      expect(await cuentaDe(q)).toBeNull();
    });

    it('ni si la cuenta cambia mientras confirma', async () => {
      const usuarioId = await conTelegram('988024', ANA, [liam]);
      const q = persona(ANA);
      const intento = await pedirEntrar();
      await escribir(q, mensajeDe(intento));
      await app.get(MembresiasService).asignarRol(usuarioId, equipoId, 'admin');
      await tocar(q, 'Sí, soy yo');

      expect(dicho()).toContain('no podemos abrir por este WhatsApp');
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

  describe('personal de la academia', () => {
    const conToken = (metodo: 'get' | 'post' | 'delete', ruta: string, token: string) =>
      request(servidor())[metodo](`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
    const sesionDe = async (usuarioId: string) =>
      (await app.get(SesionesService).crear(usuarioId, 'academia')).token;
    /** Una entrenadora que hoy solo entra por Telegram. */
    const entrenadora = async (id: string) => {
      const usuarioId = await app
        .get(IdentidadService)
        .resolverUsuario(textoDePrueba('', { canalUserId: id, chatId: id, nombre: 'Caro' }));
      await app.get(MembresiasService).asignarRol(usuarioId, equipoId, 'editor');
      return { usuarioId, token: await sesionDe(usuarioId) };
    };
    const conectar = async (token: string) =>
      (
        await conToken('post', '/auth/chats/conexion', token)
          .send({ canal: 'whatsapp' })
          .expect(201)
      ).body as { conexionId: string; codigo: string; enlace: string };
    const textoDe = (c: { enlace: string }) => new URL(c.enlace).searchParams.get('text')!;
    const estadoConexion = async (token: string, id: string) =>
      (
        (await conToken('get', `/auth/chats/conexion/${id}`, token).expect(200)).body as {
          estado: string;
        }
      ).estado;
    const entrar = async (i: Intento) =>
      (
        await request(servidor())
          .post(`/api/v1/auth/intento/${i.intentoId}/canjear`)
          .send({ secreto: i.secreto })
          .expect(200)
      ).body as { token: string; cara: string; usuario: { id: string } };
    const invitar = async (nombre: string) => {
      const r = await conToken('post', `/academias/${academiaId}/personal`, tokenAdmin)
        .send({
          nombre,
          cargo: 'Tesorera',
          rolBase: 'viewer',
          todosLosEquipos: true,
          permisos: ['cobros_cartera'],
        })
        .expect(201);
      return (r.body as { miembro: { id: string; invitacion: { token: string; codigo: string } } })
        .miembro;
    };
    const abrirInvitacion = async (token: string) =>
      (
        await request(servidor())
          .post(`/api/v1/personal-invitaciones/${token}/ingreso`)
          .set('User-Agent', 'WaTest')
          .send({ canal: 'whatsapp' })
          .expect(201)
      ).body as Intento;

    afterEach(() =>
      db.db.execute(sql`delete from academia_personal where academia_id = ${academiaId}`),
    );

    it('conecta su WhatsApp desde el panel, entra por ahí y lo desconecta', async () => {
      const { usuarioId, token } = await entrenadora('988031');
      const q = persona(ANA);
      const conexion = await conectar(token);

      await escribir(q, textoDe(conexion));
      expect(dicho()).toContain('¿Conectar este WhatsApp a tu cuenta?');
      expect(await cuentaDe(q)).toBeNull();
      expect(await estadoConexion(token, conexion.conexionId)).toBe('pendiente');

      await tocar(q, 'Sí, conectar');
      expect(dicho()).toContain('Desde ahora entras');
      expect(await estadoConexion(token, conexion.conexionId)).toBe('conectado');
      expect(await cuentaDe(q)).toBe(usuarioId);
      expect((await conToken('get', '/auth/chats', token).expect(200)).body).toMatchObject({
        telegram: { conectado: { terminaEn: null } },
        whatsapp: { disponible: true, conectado: { terminaEn: ANA.slice(-4) } },
        puedeQuitarWhatsapp: true,
      });

      const intento = await pedirEntrar();
      await escribir(q, mensajeDe(intento));
      await tocar(q, 'Sí, soy yo');
      expect(await entrar(intento)).toMatchObject({ cara: 'academia', usuario: { id: usuarioId } });

      await conToken('delete', '/auth/chats/whatsapp', token).expect(204);
      expect(await cuentaDe(q)).toBeNull();
      await conToken('delete', '/auth/chats/whatsapp', token).expect(404);
    });

    it('el código de conectar no abre una sesión ni sirve dos veces', async () => {
      const { token } = await entrenadora('988032');
      const q = persona(ANA);
      const conexion = await conectar(token);

      expect(Object.keys(conexion)).not.toContain('secreto');
      const auth = app.get(AuthService);
      expect(await auth.buscarPendientePorCodigo(conexion.codigo, 'whatsapp')).toBeNull();
      const { usuarioId } = await entrenadora('988033');
      expect(await auth.aprobarPorCodigo(conexion.codigo, usuarioId, 'whatsapp', q.id)).toBeNull();
      expect(
        await auth.aprobarIntento(conexion.conexionId, usuarioId, 'whatsapp', q.id),
      ).toBeNull();

      // Solo la ve quien la pidió.
      await conToken(
        'get',
        `/auth/chats/conexion/${conexion.conexionId}`,
        await sesionDe(usuarioId),
      ).expect(404);

      await escribir(q, textoDe(conexion));
      await tocar(q, 'Sí, conectar');
      await escribir(persona(LUIS), textoDe(conexion));
      expect(dicho()).toContain('venció');
    });

    it('«No fui yo» no conecta nada, y otra petición anula la anterior', async () => {
      const { token } = await entrenadora('988034');
      const q = persona(ANA);
      const vieja = await conectar(token);
      const nueva = await conectar(token);

      await escribir(q, textoDe(vieja));
      expect(dicho()).toContain('venció');
      await escribir(q, textoDe(nueva));
      await tocar(q, 'No fui yo');
      expect(await estadoConexion(token, nueva.conexionId)).toBe('rechazado');
      expect(await cuentaDe(q)).toBeNull();
    });

    it('no le quita el WhatsApp a otra cuenta ni conecta dos', async () => {
      const una = await entrenadora('988035');
      const otra = await entrenadora('988036');
      const q = persona(ANA);
      const deUna = await conectar(una.token);
      await escribir(q, textoDe(deUna));
      await tocar(q, 'Sí, conectar');

      await escribir(q, textoDe(await conectar(otra.token)));
      expect(dicho()).toContain('ya entra con otra cuenta');
      expect(await cuentaDe(q)).toBe(una.usuarioId);
      await conToken('post', '/auth/chats/conexion', una.token)
        .send({ canal: 'whatsapp' })
        .expect(409);
    });

    it('acepta su invitación por WhatsApp sin tener Telegram', async () => {
      const { invitacion } = await invitar('Carolina Ruiz');
      const q = persona(NADIE);
      const intento = await abrirInvitacion(invitacion.token);

      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('te sumó como tesorera');
      expect(dicho()).toContain('¿Eres Carolina Ruiz?');
      expect(await cuentaDe(q)).toBeNull();
      await tocar(q, 'Sí, soy Carolina');
      expect(dicho()).toContain('¿Ya entras a Yako con Telegram?');
      expect(await cuentaDe(q)).toBeNull();
      await tocar(q, 'No, soy nuevo aquí');
      expect(dicho()).toContain('Listo, Carolina');

      const sesion = await entrar(intento);
      expect(sesion.cara).toBe('academia');
      await conToken('get', `/academias/${academiaId}/cartera`, sesion.token).expect(200);
      await conToken('get', `/academias/${academiaId}/personal`, sesion.token).expect(403);

      await escribir(persona(LUIS), `Invitación: ${invitacion.codigo}`);
      expect(dicho()).toContain('ya no sirve');
      await request(servidor())
        .post(`/api/v1/personal-invitaciones/${invitacion.token}/ingreso`)
        .send({ canal: 'whatsapp' })
        .expect(409);

      await escribir(q, 'hola');
      expect(dicho()).toContain('Por aquí entras al panel');
      // Es lo único con lo que entra: no lo puede quitar.
      await conToken('delete', '/auth/chats/whatsapp', sesion.token).expect(409);
      expect(await cuentaDe(q)).toBe(sesion.usuario.id);
    });

    it('si ya entra con Telegram, acepta allá y no queda con dos cuentas', async () => {
      const { invitacion } = await invitar('Carolina Ruiz');
      const q = persona(NADIE);
      const intento = await abrirInvitacion(invitacion.token);

      await escribir(q, mensajeDe(intento));
      await tocar(q, 'Sí, soy Carolina');
      await tocar(q, 'Sí, con Telegram');
      expect(ultimo().interactive?.action.parameters?.url).toBe(
        `https://t.me/YakoPruebaBot?start=acu_${invitacion.codigo.replace('YAKO-', '')}`,
      );
      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(intento)).estado).toBe('rechazado');
      // El enlace sigue sirviendo para Telegram.
      await abrirInvitacion(invitacion.token);
    });

    it('quien ya es del equipo entra aunque la invitación no cambie nada', async () => {
      const q = persona(NADIE);
      const primera = await invitar('Carolina Ruiz');
      await escribir(q, mensajeDe(await abrirInvitacion(primera.invitacion.token)));
      await tocar(q, 'Sí, soy Carolina');
      await tocar(q, 'No, soy nuevo aquí');

      const segunda = await invitar('Carolina Ruiz');
      const intento = await abrirInvitacion(segunda.invitacion.token);
      await escribir(q, mensajeDe(intento));
      await tocar(q, 'Sí, soy Carolina');
      expect(dicho()).toContain('Ya haces parte');
      expect(dicho()).toContain('Vuelve a la página');
      expect((await entrar(intento)).usuario.id).toBe(await cuentaDe(q));
    });

    it('el chat de alguien suspendido no se pasa a otra cuenta', async () => {
      const q = persona(NADIE);
      const { invitacion, id } = await invitar('Carolina Ruiz');
      await escribir(q, mensajeDe(await abrirInvitacion(invitacion.token)));
      await tocar(q, 'Sí, soy Carolina');
      await tocar(q, 'No, soy nuevo aquí');
      const suya = await cuentaDe(q);
      await db.db.execute(sql`update academia_personal set estado = 'suspendido' where id = ${id}`);

      const { token } = await entrenadora('988037');
      await escribir(q, textoDe(await conectar(token)));
      expect(dicho()).toContain('ya entra con otra cuenta');
      expect(await cuentaDe(q)).toBe(suya);
    });

    it('un WhatsApp desconectado no vuelve a entrar por el celular anotado', async () => {
      const usuarioId = await conTelegram('988021', ANA, [liam]);
      const token = (await app.get(SesionesService).crear(usuarioId, 'familia')).token;
      const q = persona(ANA);
      await escribir(q, textoDe(await conectar(token)));
      await tocar(q, 'Sí, conectar');
      await conToken('delete', '/auth/chats/whatsapp', token).expect(204);

      const intento = await pedirEntrar();
      await escribir(q, mensajeDe(intento));
      expect(dicho()).toContain('no podemos abrir por este WhatsApp');
      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(intento)).estado).toBe('pendiente');

      // Con otro número conectado, aunque ya haya aceptado avisos, el viejo tampoco.
      const nuevo = persona(LUIS);
      await escribir(nuevo, textoDe(await conectar(token)));
      await tocar(nuevo, 'Sí, conectar');
      await app.get(AvisosWhatsappService).responder(usuarioId, true);
      await escribir(q, mensajeDe(await pedirEntrar()));
      expect(dicho()).toContain('no podemos abrir por este WhatsApp');
      expect(await cuentaDe(nuevo)).toBe(usuarioId);
      expect(await cuentaDe(q)).toBeNull();
    });

    it('«No soy yo» anula la invitación del personal', async () => {
      const { invitacion } = await invitar('Carolina Ruiz');
      const q = persona(NADIE);
      const intento = await abrirInvitacion(invitacion.token);

      await escribir(q, mensajeDe(intento));
      await tocar(q, 'No soy yo');
      expect(await cuentaDe(q)).toBeNull();
      expect((await estadoDe(intento)).estado).toBe('rechazado');
      await escribir(q, `Invitación: ${invitacion.codigo}`);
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

  describe('avisos', () => {
    const vence = sumarDias(hoyLocal(), 5);
    /** Mañana a mediodía: nunca es de noche, y es después de lo que se guarda hoy. */
    const mediodia = new Date(`${sumarDias(hoyLocal(), 1)}T12:00:00-05:00`);
    const haceHoras = (h: number) => new Date(mediodia.getTime() - h * 3_600_000);
    const telegram = new FakeChannelAdapter('telegram');
    let avisos: AvisosWhatsappService;
    let cobros: CobrosService;
    let sesiones = 0;

    const api = (metodo: 'get' | 'post' | 'put', ruta: string, token: string, cuerpo?: object) => {
      const p = request(servidor())
        [metodo](`/api/v1${ruta}`)
        .set('Authorization', `Bearer ${token}`);
      return cuerpo ? p.send(cuerpo) : p;
    };
    const escribioHace = (usuarioId: string, horas: number) =>
      db.db.execute(sql`
        insert into whatsapp_permisos (usuario_id, ultimo_mensaje_en)
        values (${usuarioId}, ${haceHoras(horas).toISOString()})
        on conflict (usuario_id) do update set ultimo_mensaje_en = excluded.ultimo_mensaje_en`);
    /** Ana conectada con estos niños; `acepta` como si hubiera tocado el botón. */
    const conectada = async (
      ninos: string[],
      { acepta = true, horas = 72, celular = ANA } = {},
    ): Promise<Quien & { usuarioId: string }> => {
      for (const nino of ninos) await anotar(nino, 'Ana Ríos', celular);
      const q = persona(celular);
      await escribir(q, mensajeDe(await pedirEntrar()));
      await tocar(q, 'Sí, soy yo');
      const usuarioId = (await cuentaDe(q))!;
      if (acepta) await avisos.responder(usuarioId, true);
      await escribioHace(usuarioId, horas);
      enviados = [];
      return { ...q, usuarioId };
    };
    const conectarTelegram = async (usuarioId: string) => {
      const chat = `98802${process.pid}${++sesiones}`;
      await db.db.execute(sql`
        insert into identidades_usuario (usuario_id, canal, canal_user_id)
        values (${usuarioId}, 'telegram', ${chat})`);
      return chat;
    };
    const cobrar = async (ninos: string[], valor = 90_000) =>
      cobros.crearCobroPuntual({
        academiaId,
        destino: ninos.length === 1 ? { tipo: 'nino', personaId: ninos[0] } : { tipo: 'academia' },
        usuarioId: adminId,
        concepto: 'uniforme',
        descripcion: 'Uniforme',
        valor,
        venceEn: vence,
      });
    const MANANA = sumarDias(hoyLocal(), 1);
    const CANCELADO = { tipo: 'cancelado', datos: { fecha: MANANA, motivo: 'por lluvia' } };
    const mandar = (ahora = mediodia) => avisos.enviarPendientes(ahora);
    const envios = async () =>
      (await db.db.execute(
        sql`select * from whatsapp_envios where academia_id = ${academiaId} order by creado_en`,
      )) as unknown as { estado: string; forma: string; gastado_en: string; mensaje_id: string }[];
    const plantillas = () => enviados.flatMap((e) => e.template ?? []);
    const datos = (n = 0) => plantillas()[n].components[0].parameters.map((p) => p.text as string);
    const boton = (n = 0) => plantillas()[n].components[1];
    const verMas = (q: Quien, n = 0) =>
      recibir(
        cuerpoDe(q, {
          type: 'button',
          button: { payload: plantillas()[n].components[1].parameters[0].payload, text: 'Ver' },
        }),
      );
    const estado = async (mensajeId: string, status: string, extra: object = {}) => {
      const espia = jest.spyOn(avisos, 'alCambiarEstado');
      await recibir({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: '55' },
                  statuses: [{ id: mensajeId, status, ...extra }],
                },
              },
            ],
          },
        ],
      });
      await espia.mock.results[0].value;
      espia.mockRestore();
    };
    const saldo = async (token = tokenAdmin) =>
      (await api('get', `/academias/${academiaId}/whatsapp/mensajes`, token).expect(200))
        .body as SaldoWhatsapp;

    beforeAll(() => {
      avisos = app.get(AvisosWhatsappService);
      cobros = app.get(CobrosService);
      app.get(ChannelRegistry).registrar(telegram);
      const encolar = avisos.encolar.bind(avisos);
      jest.spyOn(avisos, 'encolar').mockImplementation((n) => encolar(n, mediodia));
      // Los envíos los pide cada prueba, a la hora que necesita.
      jest.spyOn(avisos, 'programar').mockImplementation(() => undefined);
    });
    beforeEach(() => {
      conAvisos = true;
      telegram.limpiar();
    });
    afterEach(async () => {
      await db.db.execute(sql`delete from whatsapp_envios where academia_id = ${academiaId}`);
      await db.db.execute(sql`
        delete from pagos_cobro where cuenta_id in (
          select id from cuentas_cobro where academia_id = ${academiaId})`);
      await db.db.execute(sql`delete from cuentas_cobro where academia_id = ${academiaId}`);
      await db.db.execute(sql`delete from comunicados where academia_id = ${academiaId}`);
      await db.db.execute(sql`delete from partidos where equipo_id = ${equipoId}`);
      await db.db.execute(sql`delete from avisos_staff where academia_id = ${academiaId}`);
    });

    it('pregunta al conectar, y sin un «sí» no sale nada', async () => {
      await anotar(liam, 'Ana Ríos', ANA);
      const q = persona(ANA);
      await escribir(q, mensajeDe(await pedirEntrar()));
      await tocar(q, 'Sí, soy yo');
      expect(enviados).toHaveLength(2);
      expect(dicho()).toContain('los comunicados de WA Semillas?');

      await cobrar([liam]);
      expect(await envios()).toHaveLength(0);

      await tocar(q, 'Sí, avísame');
      expect(dicho()).toContain('Te avisaremos por aquí');
      const [fila] = await db.db.execute(
        sql`select * from whatsapp_permisos where usuario_id = ${(await cuentaDe(q))!}`,
      );
      expect(fila).toMatchObject({ acepta: true, version_texto: 1 });

      // Ya contestó: no se le vuelve a preguntar al entrar.
      await escribir(q, mensajeDe(await pedirEntrar()));
      await tocar(q, 'Sí, soy yo');
      expect(dicho()).not.toContain('¿Quieres que Yako te avise');
    });

    it('con los avisos apagados en el servidor no pregunta ni manda', async () => {
      conAvisos = false;
      const q = await conectada([liam]);
      const chat = await conectarTelegram(q.usuarioId);
      await cobrar([liam]);
      expect(telegram.enviados.map((e) => e.destino.chatId)).toEqual([chat]);
      expect(await envios()).toHaveLength(0);
      expect(await mandar()).toBe(0);
      await escribir(q, 'avisos');
      expect(dicho()).not.toContain('¿Quieres que Yako te avise');
      expect((await saldo()).activo).toBe(false);
    });

    it('«no más avisos» los apaga aunque el mensaje llegue tarde, y «avisos» vuelve a preguntar', async () => {
      const q = await conectada([liam]);
      await db.db.execute(
        sql`update whatsapp_permisos set respondido_en = now() - interval '1 day' where usuario_id = ${q.usuarioId}`,
      );
      await escribir(q, 'No más avisos', { hace: 3 * 3600 });
      expect(enviados).toHaveLength(0);
      expect(await avisos.acepta(q.usuarioId)).toBe(false);
      await cobrar([liam]);
      expect(await envios()).toHaveLength(0);

      await escribir(q, 'parar');
      expect(dicho()).toContain('No te enviaremos avisos');
      await escribir(q, 'avisos');
      await tocar(q, 'Sí, avísame');
      expect(await avisos.acepta(q.usuarioId)).toBe(true);
    });

    it('con los dos canales llega solo por WhatsApp, y a hermanos les va uno solo', async () => {
      const q = await conectada([liam, sara]);
      await conectarTelegram(q.usuarioId);
      await cobrar([liam, sara]);

      expect(await mandar()).toBe(1);
      expect(telegram.enviados).toHaveLength(0);
      expect(enviados).toHaveLength(1);
      expect(plantillas()[0].name).toBe('cobro_nuevo');
      expect(datos()[0]).toBe('WA Semillas');
      expect(datos()[1]).toMatch(/Liam y .*Sara|Sara y .*Liam/);
      expect(datos()[2]).toContain('180.000');
      expect(await saldo()).toMatchObject({ usados: 1, activo: true });
      // Repetir la tarea no repite el mensaje.
      expect(await mandar(new Date(mediodia.getTime() + 3_600_000))).toBe(0);
      expect(enviados).toHaveLength(1);

      await verMas(q);
      expect(dicho()).toContain('90.000');
    });

    it('si escribió hace poco sale el mensaje completo y no gasta', async () => {
      const q = await conectada([liam], { horas: 2 });
      await cobrar([liam]);
      await mandar();
      expect(plantillas()).toHaveLength(0);
      expect(dicho()).toContain('Uniforme');
      expect(dicho()).not.toContain('/mispagos');
      expect((await saldo()).usados).toBe(0);
      await tocar(q, 'Cómo pagar');
      expect(dicho()).toContain('90.000');
    });

    it('de noche espera a las 8, y si ya pagó o lo quitaron no sale', async () => {
      const q = await conectada([liam]);
      await cobrar([liam]);
      expect(await mandar(new Date(mediodia.getTime() + 10 * 3_600_000))).toBe(0);
      const [cuenta] = await db.db.execute(
        sql`select id from cuentas_cobro where academia_id = ${academiaId}`,
      );
      await cobros.registrarPago({
        cuentaId: cuenta.id as string,
        academiaId,
        monto: 90_000,
        medio: 'efectivo',
        usuarioId: adminId,
      });
      await mandar();
      expect(plantillas().map((p) => p.name)).toEqual(['pago_recibido']);

      await cobrar([liam], 50_000);
      await db.db.execute(sql`delete from usuarios_jugadores where usuario_id = ${q.usuarioId}`);
      await mandar();
      expect(enviados).toHaveLength(1);
    });

    it('si Meta dice que pasaron las 24 horas, sale con plantilla', async () => {
      await conectada([liam], { horas: 2 });
      await cobrar([liam]);
      rechazos = [131047];
      await mandar();
      expect(plantillas()).toHaveLength(1);

      // Y también si lo cuenta después.
      await db.db.execute(sql`delete from whatsapp_envios`);
      await cobrar([liam], 40_000);
      await mandar();
      expect(plantillas()).toHaveLength(1);
      const [envio] = await envios();
      await estado(envio.mensaje_id, 'failed', { errors: [{ code: 131047 }] });
      await mandar();
      expect(plantillas()).toHaveLength(2);
    });

    it('lo que no se entrega devuelve el mensaje y vuelve a Telegram una vez', async () => {
      const q = await conectada([liam]);
      const chat = await conectarTelegram(q.usuarioId);
      await cobrar([liam]);
      await mandar();
      const [envio] = await envios();
      await estado(envio.mensaje_id, 'delivered');
      await estado(envio.mensaje_id, 'failed', { errors: [{ code: 131026 }] });
      expect((await envios())[0].estado).toBe('entregado');

      await db.db.execute(sql`update whatsapp_envios set estado = 'enviado'`);
      await estado(envio.mensaje_id, 'failed', { errors: [{ code: 131026 }] });
      expect((await saldo()).usados).toBe(0);
      await mandar();
      await mandar(new Date(mediodia.getTime() + 3_600_000));
      expect(telegram.enviados.map((e) => e.destino.chatId)).toEqual([chat]);
      expect(telegram.enviados[0].respuesta.texto).toContain('/mispagos');
    });

    it('si Meta no contesta no lo repite; si no hubo conexión, sí', async () => {
      await conectada([liam]);
      await cobrar([liam]);
      const adaptador = app.get(WhatsappAdapter);
      const real = adaptador.enviarPlantilla.bind(adaptador);
      const espia = jest.spyOn(adaptador, 'enviarPlantilla');
      const enMinutos = (n: number) => mandar(new Date(mediodia.getTime() + n * 60_000));
      espia.mockRejectedValueOnce(
        new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }),
      );
      await enMinutos(0);
      expect(await saldo()).toMatchObject({ usados: 1 });
      espia.mockImplementation(async (...a) => {
        await real(...a);
        throw new DOMException('Se demoró', 'TimeoutError');
      });
      for (const n of [11, 22, 33]) await enMinutos(n);
      espia.mockRestore();
      expect(plantillas()).toHaveLength(1);
      expect((await envios())[0].estado).toBe('fallido');
      // Sin saber si llegó, no se le cobra a la academia.
      expect((await saldo()).usados).toBe(0);
    });

    it('el saldo descuenta lo que está por salir, sin contar los gratis', async () => {
      const q = await conectada([liam], { horas: 1 });
      const publicar = async () => {
        const r = await api('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
          ...CANCELADO,
          alcance: 'academia',
        }).expect(201);
        return (r.body as { whatsapp: { sinSaldo: number } }).whatsapp;
      };
      await publicar();
      expect((await saldo()).usados).toBe(0);
      await db.db.execute(sql`delete from whatsapp_envios where academia_id = ${academiaId}`);

      await escribioHace(q.usuarioId, 72);
      porNino = 1;
      const { total } = await saldo();
      await db.db.execute(sql`
        insert into whatsapp_envios (academia_id, usuario_id, tipo, referencia, estado, creado_en, gastado_en)
        select ${academiaId}, ${q.usuarioId}, 'cobro_nuevo', 'x' || n, 'enviado', now(), now()
        from generate_series(1, ${total - 1}) n`);
      expect(await publicar()).toMatchObject({ sinSaldo: 0 });
      expect(await saldo()).toMatchObject({ usados: total, quedan: 0 });
      expect(await publicar()).toMatchObject({ sinSaldo: 1 });
      await mandar();
      expect(plantillas()).toHaveLength(1);
      expect(await saldo()).toMatchObject({ usados: total, quedan: 0 });
    });

    it('reintenta tres veces un rechazo, y no gasta', async () => {
      await conectada([liam]);
      await cobrar([liam]);
      rechazos = [500, 500, 500];
      for (const minutos of [0, 11, 22, 33]) {
        expect(await mandar(new Date(mediodia.getTime() + minutos * 60_000))).toBe(0);
      }
      expect(rechazos).toHaveLength(0);
      expect(enviados).toHaveLength(0);
      expect((await envios())[0].estado).toBe('sin_enviar');
      expect((await saldo()).usados).toBe(0);
    });

    it('la bolsa es de toda la academia: agotada no sale ninguno cobrado, y los gratis sí', async () => {
      porNino = 1;
      const { total } = await saldo();
      const q = await conectada([liam]);
      const luis = await conectada([sara], { celular: LUIS });
      const chat = await conectarTelegram(luis.usuarioId);
      await db.db.execute(sql`
        insert into whatsapp_envios (academia_id, usuario_id, tipo, referencia, estado, creado_en, gastado_en)
        select ${academiaId}, ${q.usuarioId}, 'cobro_nuevo', 'x' || n, 'enviado', now(), now()
        from generate_series(1, ${total - 1}) n`);
      expect(await saldo()).toMatchObject({ quedan: 1, porNino: 1 });

      // Dos a la vez por el último: solo sale uno.
      const publicado = await api('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
        ...CANCELADO,
        alcance: 'academia',
      }).expect(201);
      expect(publicado.body).toMatchObject({
        notificados: 2,
        whatsapp: { personas: 2, cobrados: 2, sinSaldo: 1 },
      });
      await mandar();
      expect(plantillas()).toHaveLength(1);
      expect(datos()[0]).toMatch(/^(Liam|Sara) en WA Semillas$/);
      expect(datos().slice(1)).toEqual([diaEscrito(MANANA), 'por lluvia']);
      expect(await saldo()).toMatchObject({ usados: total, quedan: 0 });
      expect(telegram.enviados.every((e) => e.destino.chatId === chat)).toBe(true);

      await escribioHace(q.usuarioId, 1);
      enviados = [];
      await cobrar([liam]);
      await mandar();
      expect(enviados).toHaveLength(1);
      expect(plantillas()).toHaveLength(0);

      // El personal que los gasta se entera, y solo una vez.
      const staff = app.get(AvisosStaffService);
      await staff.buscarNovedades(new Date(), academiaId);
      await staff.buscarNovedades(new Date(), academiaId);
      const lista = await api('get', `/academias/${academiaId}/avisos`, tokenAdmin).expect(200);
      expect(
        JSON.stringify(lista.body).match(/Se acabaron los mensajes de WhatsApp/g),
      ).toHaveLength(1);
    });

    it('un comunicado le llega una vez a quien tiene dos hijos, y nombra a los suyos', async () => {
      const q = await conectada([liam, sara]);
      const antes = await api(
        'get',
        `/academias/${academiaId}/comunicados/alcance?alcance=academia`,
        tokenAdmin,
      ).expect(200);
      expect(antes.body).toMatchObject({ personas: 1, whatsapp: { cobrados: 1, sinSaldo: 0 } });
      const publicar = () =>
        api('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
          ...CANCELADO,
          alcance: 'academia',
        }).expect(201);
      await publicar();
      await mandar();
      expect(enviados).toHaveLength(1);
      expect(plantillas()[0].name).toBe('comunicado_cancelado');
      expect(datos()[0]).toBe('Liam y Sara en WA Semillas');
      // El botón siempre abre la misma página: Meta ya la tiene.
      expect(boton()).toBeUndefined();

      // Si escribió hace poco, lo mismo sin gastar y con su botón.
      await escribioHace(q.usuarioId, 1);
      enviados = [];
      await publicar();
      await mandar();
      expect(plantillas()).toHaveLength(0);
      expect(dicho()).toContain('El entrenamiento de Liam y Sara en WA Semillas del');
      expect(JSON.stringify(enviados)).toContain('https://yako.futbol/familia/mensajes');

      // Por Telegram, también una sola vez.
      const chat = await conectarTelegram(q.usuarioId);
      await avisos.responder(q.usuarioId, false);
      await publicar();
      expect(telegram.enviados.map((e) => e.destino.chatId)).toEqual([chat]);
      const lista = await api('get', `/academias/${academiaId}/comunicados`, tokenAdmin);
      expect((lista.body as { comunicados: object[] }).comunicados[0]).toMatchObject({
        tipo: 'cancelado',
        titulo: 'Entrenamiento cancelado',
        notificados: 1,
      });
    });

    it('un comunicado solo al principal no le escribe al otro, y el otro lo lee en Yako', async () => {
      const mama = await conectada([liam]);
      const papa = await conectada([liam], { celular: LUIS });
      await db.db.execute(sql`
        update acudientes_contacto set principal = true
        where persona_id = ${liam} and usuario_id = ${papa.usuarioId}`);
      const chat = await conectarTelegram(mama.usuarioId);
      await avisos.responder(mama.usuarioId, false);
      const ruta = `/academias/${academiaId}/comunicados`;
      const cuantos = async (extra: string) =>
        (await api('get', `${ruta}/alcance?alcance=academia${extra}`, tokenAdmin).expect(200))
          .body as { personas: number };
      expect(await cuantos('')).toMatchObject({ personas: 2, whatsapp: { cobrados: 1 } });
      expect(await cuantos('&soloPrincipal=true')).toMatchObject({
        personas: 1,
        whatsapp: { cobrados: 1 },
      });

      const publicado = await api('post', ruta, tokenAdmin, {
        ...CANCELADO,
        alcance: 'academia',
        soloPrincipal: true,
      }).expect(201);
      expect(publicado.body).toMatchObject({ notificados: 1 });
      await mandar();
      expect(enviados.map((e) => e.to)).toEqual([LUIS]);
      expect(telegram.enviados).toHaveLength(0);
      expect(await app.get(ComunicadosService).listarParaFamilia(mama.usuarioId)).toHaveLength(1);

      await api('post', ruta, tokenAdmin, { ...CANCELADO, alcance: 'academia' }).expect(201);
      expect(telegram.enviados.map((e) => e.destino.chatId)).toEqual([chat]);
    });

    it('una citación sale con los datos del partido, y solo del equipo que lo juega', async () => {
      await conectada([liam]);
      const partidos = app.get(PartidosService);
      const crear = (fecha: string, rival: string) =>
        partidos.crear({
          equipoId,
          rival,
          fecha,
          formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
          creadoPor: adminId,
        });
      const { id } = await crear(MANANA, 'Tigres');
      const jugado = await crear(hoyLocal(), 'Halcones');
      await partidos.cerrar(jugado.id, adminId, { propio: 1, rival: 0 });

      const opciones = await api(
        'get',
        `/academias/${academiaId}/comunicados/opciones`,
        tokenAdmin,
      ).expect(200);
      expect(opciones.body).toMatchObject({
        partidos: [{ id, equipoId, rival: 'Tigres', fecha: MANANA, hora: null, lugar: null }],
        torneos: [],
        listas: { uniformes: ['de local', 'de visitante', 'de entrenamiento'] },
      });

      const citar = (partidoId: string, destino: object) =>
        api('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
          tipo: 'citacion',
          datos: {
            partidoId,
            hora: '09:00',
            llegada: '08:15',
            lugar: 'Sede Norte',
            uniforme: 'de local',
          },
          ...destino,
        });
      await citar(jugado.id, { alcance: 'equipo', equipoId }).expect(400);
      await citar(id, { alcance: 'academia' }).expect(400);
      await citar(id, { alcance: 'equipo', equipoId }).expect(201);
      await api('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
        titulo: 'Matrículas abiertas',
        cuerpo: 'Con descuento',
        alcance: 'academia',
      }).expect(400);

      await mandar();
      const citacion = plantillas().find((p) => p.name === 'comunicado_citacion');
      expect(citacion?.components[0].parameters.map((p) => p.text)).toEqual([
        'Liam',
        `WA Semillas vs. Tigres, ${diaEscrito(MANANA)}, a las 9:00 a. m., en Sede Norte`,
        'a las 8:15 a. m.',
        'de local',
      ]);
    });

    it('el botón de un aviso no le sirve a otra persona', async () => {
      await conectada([liam]);
      const luis = await conectada([sara], { celular: LUIS });
      await cobrar([liam]);
      await mandar();
      await verMas(luis);
      expect(dicho()).toContain('ya no está disponible');
      expect(dicho()).not.toContain('Liam');
    });

    it('partido terminado: solo lo de su hijo, y una corrección por aparte', async () => {
      const q = await conectada([liam]);
      const chat = await conectarTelegram(q.usuarioId);
      const partidos = app.get(PartidosService);
      const svc = app.get(AvisosService);
      const alCerrar = svc.alCerrarPartido.bind(svc);
      const espia = jest
        .spyOn(svc, 'alCerrarPartido')
        .mockImplementation((id) => alCerrar(id, mediodia));
      const { id } = await partidos.crear({
        equipoId,
        rival: 'Tigres',
        fecha: hoyLocal(),
        formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
        creadoPor: adminId,
      });
      const cerrar = async (propio: number) => {
        await partidos.cerrar(id, adminId, { propio, rival: 1 });
        await svc.terminarEnvios();
        await svc.enviarPendientes(mediodia);
        await mandar();
      };
      await cerrar(3);
      // No jugó: solo el resultado.
      expect(plantillas().map((p) => p.name)).toEqual(['partido_resultado']);
      expect(datos()).toEqual(['Liam', 'WA Semillas 3–1 Tigres']);
      expect(boton()).toMatchObject({
        sub_type: 'url',
        parameters: [{ type: 'text', text: `${liam}/partidos/${id}` }],
      });

      // Reabrir y cerrar igual no avisa; con otro marcador, sí.
      await partidos.reabrir(id);
      await cerrar(3);
      expect(plantillas()).toHaveLength(1);
      await partidos.reabrir(id);
      const [ficha] = (await db.db.execute(sql`
        select id from jugadores where persona_id = ${liam} and equipo_id = ${equipoId}`)) as unknown as {
        id: string;
      }[];
      await app.get(EventosService).registrar({
        partidoId: id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: ficha.id,
        reportadoPor: adminId,
        forzar: true,
      });
      await cerrar(4);
      expect(plantillas().map((p) => p.name)).toEqual(['partido_resultado', 'partido_nota']);
      const [ninos, marcador, quien, nota, promedio] = datos(1);
      expect([ninos, marcador, quien]).toEqual([
        'Liam',
        'WA Semillas 4–1 Tigres (corregido)',
        'Liam',
      ]);
      expect(nota).toMatch(/^\d{1,2},\d$/);
      expect(promedio).toBe(nota);
      // Los entrenadores sí reciben el suyo por Telegram; la familia, no por los dos.
      expect(telegram.enviados.filter((e) => e.destino.chatId === chat)).toHaveLength(0);
      espia.mockRestore();
    });

    it('ajustes: apagar uno lo devuelve a Telegram, y sin mandar nada no cambian', async () => {
      const q = await conectada([liam]);
      const chat = await conectarTelegram(q.usuarioId);
      const { token } = await app.get(SesionesService).crear(q.usuarioId, 'familia');
      const ruta = '/familia/avisos/ajustes';
      const whatsapp = { activo: true, partido: true, cobros: false, comunicados: true };
      const r = await api('put', ruta, token, { partido: true, dia: true, whatsapp }).expect(200);
      expect((r.body as { whatsapp: object }).whatsapp).toEqual({
        ...whatsapp,
        anuncios: false,
        hayAnuncios: false,
        disponible: true,
        conectado: true,
      });
      await cobrar([liam]);
      expect(telegram.enviados.map((e) => e.destino.chatId)).toEqual([chat]);

      const igual = await api('put', ruta, token, { partido: true, dia: false }).expect(200);
      expect(igual.body).toMatchObject({ dia: false, whatsapp });

      // Cada uno mira lo suyo: apagado en Yako y Telegram, sigue por WhatsApp. Y sin
      // `activo` no se pisa lo que dijo en el chat.
      const tipos = { partido: true, cobros: true, comunicados: true };
      const solo = await api('put', ruta, token, {
        partido: true,
        dia: true,
        cobros: false,
        whatsapp: tipos,
      }).expect(200);
      expect(solo.body).toMatchObject({ cobros: false, whatsapp: { activo: true, cobros: true } });
      telegram.limpiar();
      enviados = [];
      await cobrar([liam]);
      expect(await mandar()).toBe(1);
      expect(enviados).toHaveLength(1);
      expect(telegram.enviados).toEqual([]);
    });

    it('escoger WhatsApp y Telegram manda a los dos, y apagar los dos a ninguno', async () => {
      const q = await conectada([liam]);
      const chat = await conectarTelegram(q.usuarioId);
      const { token } = await app.get(SesionesService).crear(q.usuarioId, 'familia');
      const escoger = async (canales: object) =>
        (await api('put', '/notificaciones', token, canales).expect(200)).body as object;
      const aTelegram = () => telegram.enviados.filter((e) => e.destino.chatId === chat);

      // Sin escoger, lo de siempre: por WhatsApp y no por Telegram.
      expect((await api('get', '/notificaciones', token).expect(200)).body).toMatchObject({
        telegram: false,
        whatsapp: { conectado: true, activo: true },
      });
      expect(await escoger({ telegram: true })).toMatchObject({ telegram: true });
      await cobrar([liam]);
      expect(await mandar()).toBe(1);
      expect(enviados).toHaveLength(1);
      expect(aTelegram()).toHaveLength(1);

      const partido = await app.get(PartidosService).crear({
        equipoId,
        rival: 'Zorros',
        fecha: hoyLocal(),
        formato: { cantidadTiempos: 2, minutosPorTiempo: 25 },
        creadoPor: adminId,
      });
      const familias = app.get(AvisosService);
      const cerrar = async (propio: number) => {
        enviados = [];
        telegram.limpiar();
        await app.get(PartidosService).cerrar(partido.id, adminId, { propio, rival: 0 });
        await familias.terminarEnvios();
        await familias.enviarPendientes(mediodia);
        await mandar();
      };
      await cerrar(2);
      expect(enviados).toHaveLength(1);
      expect(aTelegram()).toHaveLength(1);
      // La corrección edita el de Telegram y sale otro por WhatsApp.
      await app.get(PartidosService).reabrir(partido.id);
      await cerrar(1);
      expect(enviados).toHaveLength(1);
      expect(aTelegram()).toMatchObject([{ fueEdicion: true }]);

      expect(await escoger({ telegram: false, whatsapp: false })).toMatchObject({
        telegram: false,
        whatsapp: { activo: false },
      });
      enviados = [];
      telegram.limpiar();
      await cobrar([liam]);
      await mandar();
      expect(enviados).toEqual([]);
      expect(aTelegram()).toEqual([]);
    });

    it('ajustes: guardar otra cosa no contesta el permiso por él', async () => {
      const q = await conectada([liam], { acepta: false });
      const { token } = await app.get(SesionesService).crear(q.usuarioId, 'familia');
      const whatsapp = { activo: false, partido: true, cobros: true, comunicados: true };
      const guardar = (activo: boolean) =>
        api('put', '/familia/avisos/ajustes', token, {
          partido: true,
          dia: false,
          whatsapp: { ...whatsapp, activo },
        }).expect(200);
      await guardar(false);
      expect(await avisos.acepta(q.usuarioId)).toBeNull();
      await guardar(true);
      expect(await avisos.acepta(q.usuarioId)).toBe(true);
      await guardar(false);
      expect(await avisos.acepta(q.usuarioId)).toBe(false);
    });

    it('el saldo no lo ve otra academia ni quien no gasta mensajes', async () => {
      const ruta = `/academias/${academiaId}/whatsapp/mensajes`;
      const sesion = async (usuarioId: string) =>
        (await app.get(SesionesService).crear(usuarioId, 'academia')).token;
      const usuario = async (n: number) => {
        const id = `98802${process.pid}9${n}`;
        return app
          .get(IdentidadService)
          .resolverUsuario(textoDePrueba('', { canalUserId: id, chatId: id, nombre: 'Otro' }));
      };
      const ajeno = await usuario(1);
      const entrenador = await usuario(2);
      await db.db.execute(sql`
        insert into usuarios_equipos (usuario_id, equipo_id, rol)
        values (${entrenador}, ${equipoId}, 'viewer')`);
      const otra = await app.get(AcademiasService).crear('WA Ajena');
      await app
        .get(EquiposService)
        .crear(otra.id, 'Sub-9', { cantidadTiempos: 2, minutosPorTiempo: 25 }, ajeno);
      expect((await api('get', ruta, await sesion(ajeno))).status).toBeGreaterThanOrEqual(403);
      await api('get', ruta, await sesion(entrenador)).expect(403);
      await db.db.execute(sql`delete from academias where id = ${otra.id}`);
    });

    it('borra lo de hace más de 90 días', async () => {
      const q = await conectada([liam]);
      await db.db.execute(sql`
        insert into whatsapp_envios (academia_id, usuario_id, tipo, referencia, creado_en)
        values (${academiaId}, ${q.usuarioId}, 'pago', 'viejo', now() - interval '91 days'),
               (${academiaId}, ${q.usuarioId}, 'pago', 'nuevo', now() - interval '89 days')`);
      expect(await avisos.borrarVencidos()).toBe(1);
      expect(await envios()).toHaveLength(1);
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
