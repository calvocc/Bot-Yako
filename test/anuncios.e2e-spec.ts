import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { crc32, deflateSync } from 'node:zlib';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { type ObjetoR2, R2Service } from '../src/almacenamiento';
import { AnunciosService, type ResumenAnuncios } from '../src/api/anuncios.service';
import { AvisosStaffService } from '../src/api/avisos-staff.service';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { AvisosWhatsappService } from '../src/channels/whatsapp/avisos-whatsapp.service';
import { BolsaWhatsappService } from '../src/channels/whatsapp/bolsa-whatsapp.service';
import { WhatsappModule } from '../src/channels/whatsapp/whatsapp.module';
import { WhatsappAdapter } from '../src/channels/whatsapp/whatsapp.adapter';
import { WhatsappService } from '../src/channels/whatsapp/whatsapp.service';
import { ConfigModule } from '../src/config/config.module';
import { TypedConfigService } from '../src/config/config.service';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';

const CHAT_YAKO = '-100777';
/** Un PNG completo de 1×1; cada color da un archivo distinto. */
const imagenPng = (gris: number) => {
  const parte = (tipo: string, datos: Buffer) => {
    const cuerpo = Buffer.concat([Buffer.from(tipo, 'ascii'), datos]);
    const largo = Buffer.alloc(4);
    largo.writeUInt32BE(datos.length);
    const suma = Buffer.alloc(4);
    suma.writeUInt32BE(crc32(cuerpo));
    return Buffer.concat([largo, cuerpo, suma]);
  };

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    parte('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])),
    parte('IDAT', deflateSync(Buffer.from([0, gris]))),
    parte('IEND', Buffer.alloc(0)),
  ]);
};

interface Componente {
  type: string;
  index?: string;
  parameters?: { text?: string; payload?: string; image?: { id: string } }[];
  cards?: { card_index: number; components: Componente[] }[];
}
interface Enviado {
  to: string;
  text?: { body: string };
  interactive?: {
    body: { text: string };
    action: { buttons: { reply: { id: string; title: string } }[] };
  };
  template?: { name: string; components: Componente[] };
}

describe('Anuncios por WhatsApp (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let meta: Server;
  let anuncios: AnunciosService;
  let avisos: AvisosWhatsappService;
  let bolsa: BolsaWhatsappService;
  let telegram: FakeChannelAdapter;
  let adminId: string;
  let tokenAdmin: string;
  let entrenadorId: string;
  let academiaId: string;
  let equipoId: string;
  let otroEquipoId: string;
  let equipoAjenoId: string;
  let ninos: string[];
  let prendidos = true;
  let porNino = 1;
  let rechazos: number[] = [];
  let enviados: Enviado[] = [];
  let subidas = 0;
  let secuencia = 0;
  const objetos = new Map<string, ObjetoR2>();
  const r2 = {
    activo: true,
    subir: (clave: string, buffer: Buffer, contentType: string) => {
      objetos.set(clave, { buffer, contentType });
      return Promise.resolve();
    },
    obtener: (clave: string) => Promise.resolve(objetos.get(clave) ?? null),
    eliminar: (clave: string) => Promise.resolve(objetos.delete(clave)),
  };
  /** Mañana a mediodía: nunca es de noche. */
  const mediodia = new Date(`${sumarDias(hoyLocal(), 1)}T12:00:00-05:00`);

  const servidor = (): App => app.getHttpServer() as App;
  const api = (metodo: 'get' | 'post' | 'put' | 'delete', ruta: string, token = tokenAdmin) =>
    request(servidor())[metodo](`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
  const base = () => `/academias/${academiaId}/anuncios`;
  const usuario = async (nombre: string) => {
    const id = `9771${process.pid}${++secuencia}`;
    return {
      canalUserId: id,
      chatId: id,
      id: await app
        .get(IdentidadService)
        .resolverUsuario(textoDePrueba('', { canalUserId: id, chatId: id, nombre })),
    };
  };
  const sesion = async (id: string, cara: 'academia' | 'familia') =>
    (await app.get(SesionesService).crear(id, cara)).token;

  /** Un acudiente con WhatsApp conectado que aceptó los avisos. */
  const familia = async (nino: string, quiereAnuncios: boolean | null = true) => {
    const { id } = await usuario('Ana');
    const celular = `57310${String(process.pid).padStart(6, '0').slice(-6)}${10 + ++secuencia}`;
    await db.db.execute(sql`
      insert into identidades_usuario (usuario_id, canal, canal_user_id, chat_id)
      values (${id}, 'whatsapp', ${celular}, ${celular})`);
    await db.db.execute(sql`
      insert into acudientes_contacto (persona_id, nombre, celular, usuario_id)
      values (${nino}, 'Ana Ríos', ${`+${celular}`}, ${id})`);
    await db.db.execute(sql`
      insert into usuarios_jugadores (usuario_id, jugador_id)
      select ${id}, id from jugadores where persona_id = ${nino} on conflict do nothing`);
    await avisos.responder(id, true);
    if (quiereAnuncios !== null) await avisos.responderAnuncios(id, quiereAnuncios);
    const escribir = (extra: { texto?: string; seleccionId?: string }) =>
      app.get(WhatsappService).procesar([
        {
          canal: 'whatsapp',
          canalUserId: celular,
          chatId: celular,
          celular,
          nombre: 'Ana',
          mensajeId: `wamid.${process.pid}.${++secuencia}`,
          recibidoEn: new Date(),
          ...extra,
        },
      ]);

    return { id, celular, escribir, token: await sesion(id, 'familia') };
  };
  const subir = async (relleno = 0x11, token = tokenAdmin) =>
    (
      (
        await api('post', `${base()}/imagenes`, token)
          .set('Content-Type', 'image/png')
          .send(imagenPng(relleno))
          .expect(201)
      ).body as { id: string }
    ).id;
  const cuerpo = (imagenes: { id: string; texto?: string }[], extra: object = {}) => ({
    titulo: 'Campamento de enero',
    texto: 'Del 10 al 14, de 8 a 12.\nCupos limitados',
    alcance: 'academia',
    derechos: true,
    imagenes,
    ...extra,
  });
  const publicar = async (extra: object = {}) =>
    (await api('post', base()).send(cuerpo([{ id: await subir() }], extra))) as {
      status: number;
      body: { id: string; destinatarios: number; message: string };
    };
  const saldo = () => bolsa.saldoAnuncios(academiaId);
  const resumen = async (token = tokenAdmin) =>
    (await api('get', base(), token).expect(200)).body as ResumenAnuncios;
  const enMinutos = (n: number) => new Date(mediodia.getTime() + n * 60_000);
  const mandar = () => avisos.enviarPendientes(mediodia);
  const plantillas = () => enviados.flatMap((e) => e.template ?? []);
  const dicho = () => enviados.at(-1)?.text?.body ?? enviados.at(-1)?.interactive?.body.text ?? '';
  const mensajeIds = async () =>
    (
      await db.db.execute<{ mensaje_id: string }>(
        sql`select mensaje_id from whatsapp_envios where academia_id = ${academiaId} and mensaje_id is not null`,
      )
    ).map((f) => f.mensaje_id);
  const fallar = (mensajeId: string) =>
    avisos.alCambiarEstado([{ mensajeId, estado: 'fallido', cobrado: false, codigo: 131049 }]);
  /** Un paquete ya activo, con todo sin gastar. */
  const paquete = async (mensajes: number) => {
    const [fila] = await db.db.execute<{ id: string }>(sql`
      insert into paquetes_anuncios (academia_id, codigo, nombre, mensajes, precio, estado, activado_en)
      values (${academiaId}, ${`PAQ-T${process.pid}${++secuencia}`}, 'Prueba', ${mensajes}, 1000, 'activo', now())
      returning id`);
    return fila.id;
  };
  const gastadosDe = async (id: string) => {
    const [fila] = await db.db.execute<{ gastados: number }>(
      sql`select gastados from paquetes_anuncios where id = ${id}`,
    );
    return fila.gastados;
  };

  beforeAll(async () => {
    meta = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on('data', (t: Buffer) => partes.push(t));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        const fallo = rechazos.shift();
        if (fallo) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: { code: fallo, message: 'No' } }));
          return;
        }
        const texto = Buffer.concat(partes);
        if (req.url?.endsWith('/media')) {
          subidas += texto.includes('messaging_product') && texto.includes('image/png') ? 1 : 0;
          res.end(JSON.stringify({ id: `media.${subidas}` }));
          return;
        }
        enviados.push(JSON.parse(texto.toString()) as Enviado);
        res.end(JSON.stringify({ messages: [{ id: `wamid.a${process.pid}.${++secuencia}` }] }));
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
        FacturacionModule,
        ApiModule,
        WhatsappModule,
      ],
      providers: [ChannelRegistry, ProcesadorMensajes],
    })
      .overrideProvider(R2Service)
      .useValue(r2)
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
      WHATSAPP_ENABLED: true,
      WHATSAPP_AVISOS_ENABLED: true,
      WHATSAPP_PHONE_NUMBER_ID: '55',
      WHATSAPP_ACCESS_TOKEN: 'clave',
      WHATSAPP_NUMERO: '573000000000',
      WHATSAPP_API_URL: `http://127.0.0.1:${(meta.address() as AddressInfo).port}`,
      WHATSAPP_PAQUETES_ANUNCIOS: [
        { nombre: 'Promesa', mensajes: 200, precio: 18_900 },
        { nombre: 'Talento', mensajes: 500, precio: 39_900 },
      ],
      YAKO_ALERTAS_CHAT_ID: CHAT_YAKO,
    };
    jest
      .spyOn(config, 'get')
      .mockImplementation(
        ((clave: 'PANEL_ORIGEN') =>
          ({ WHATSAPP_ANUNCIOS_ENABLED: prendidos, WHATSAPP_ANUNCIOS_POR_NINO: porNino })[
            clave as string
          ] ??
          fijos[clave] ??
          leer(clave)) as never,
      );

    db = app.get(DbService);
    anuncios = app.get(AnunciosService);
    avisos = app.get(AvisosWhatsappService);
    bolsa = app.get(BolsaWhatsappService);
    telegram = new FakeChannelAdapter('telegram');
    app.get(ChannelRegistry).registrar(telegram);
    // Los envíos los pide cada prueba, a la hora que necesita.
    jest.spyOn(avisos, 'programar').mockImplementation(() => undefined);

    await limpiar();
    adminId = (await usuario('Marta')).id;
    entrenadorId = (await usuario('Pedro')).id;
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
    const equipos = app.get(EquiposService);
    academiaId = (await app.get(AcademiasService).crear('ANU Semillas')).id;
    equipoId = (await equipos.crear(academiaId, 'Sub-11', formato, adminId)).id;
    otroEquipoId = (await equipos.crear(academiaId, 'Sub-9', formato, adminId)).id;
    const ajena = await app.get(AcademiasService).crear('ANU Ajena');
    equipoAjenoId = (await equipos.crear(ajena.id, 'Sub-7', formato, entrenadorId)).id;
    ninos = [];
    for (const [equipo, nombre] of [
      [equipoId, 'Liam Ríos'],
      [otroEquipoId, 'Sara Ríos'],
      [equipoAjenoId, 'Leo Paz'],
    ]) {
      const ficha = await app.get(JugadoresService).crear(equipo, nombre, 7);
      const [fila] = await db.db.execute<{ persona_id: string }>(
        sql`select persona_id from jugadores where id = ${ficha.id}`,
      );
      ninos.push(fila.persona_id);
    }
    tokenAdmin = await sesion(adminId, 'academia');
  });

  beforeEach(() => {
    prendidos = true;
    porNino = 1;
    rechazos = [];
    enviados = [];
    subidas = 0;
    telegram.limpiar();
  });

  const limpiar = async () => {
    const suyas = sql`(select id from academias where nombre like 'ANU %')`;
    await db.db.execute(sql`delete from whatsapp_envios where academia_id in ${suyas}`);
    await db.db.execute(sql`delete from paquetes_anuncios where academia_id in ${suyas}`);
    await db.db.execute(sql`delete from anuncios where academia_id in ${suyas}`);
    await db.db.execute(sql`delete from anuncios_imagenes where academia_id in ${suyas}`);
    await db.db.execute(sql`delete from avisos_staff where academia_id in ${suyas}`);
    await db.db.execute(sql`
      delete from acudientes_contacto where persona_id in (
        select id from personas where academia_id in ${suyas})`);
  };
  afterEach(async () => {
    await limpiar();
    await db.db.execute(sql`
      delete from usuarios where id not in (${adminId}, ${entrenadorId}) and id in (
        select usuario_id from identidades_usuario where canal_user_id like ${`9771${process.pid}%`})`);
  });

  afterAll(async () => {
    await limpiar();
    await db.db.execute(sql`delete from academias where nombre like 'ANU %'`);
    await db.db.execute(sql`delete from usuarios where id in (${adminId}, ${entrenadorId})`);
    await app.close();
    await new Promise((listo) => meta.close(listo));
  });

  it('solo le llega a quien lo aceptó, con la imagen y el botón para no recibir más', async () => {
    const si = await familia(ninos[0]);
    await familia(ninos[0], false);
    await familia(ninos[1], null);
    const alcance = await api('get', `${base()}/alcance?alcance=academia`).expect(200);
    expect(alcance.body).toMatchObject({ personas: 3, aceptan: 1, saldo: { total: 2, quedan: 2 } });

    const r = await publicar();
    expect(r).toMatchObject({ status: 201, body: { destinatarios: 1 } });
    // Se gasta al enviarlo, no al salir.
    expect(await saldo()).toMatchObject({ usados: 1, quedan: 1 });
    await mandar();

    expect(enviados.map((e) => e.to)).toEqual([si.celular]);
    expect(plantillas()[0]).toMatchObject({
      name: 'anuncio_imagen',
      components: [
        { type: 'header', parameters: [{ type: 'image', image: { id: 'media.1' } }] },
        {
          type: 'body',
          parameters: [
            { text: 'ANU Semillas' },
            { text: 'Campamento de enero' },
            { text: 'Del 10 al 14, de 8 a 12. Cupos limitados.' },
          ],
        },
        { type: 'button', sub_type: 'quick_reply', index: '1' },
      ],
    });
    // Nunca por Telegram.
    expect(telegram.enviados).toHaveLength(0);
    expect((await resumen()).enviados[0]).toMatchObject({
      titulo: 'Campamento de enero',
      alcance: 'academia',
      gastados: 1,
      creadoPor: 'Marta',
    });
    // No le quita a la bolsa de los avisos.
    expect(await bolsa.saldo(academiaId)).toMatchObject({ usados: 0 });
  });

  it('solo al principal: uno por niño, y si no ha entrado le llega al otro', async () => {
    porNino = 10;
    const mama = await familia(ninos[0]);
    const papa = await familia(ninos[0]);
    const alcance = async (solo: string) =>
      (await api('get', `${base()}/alcance?alcance=academia&soloPrincipal=${solo}`).expect(200))
        .body as object;
    const llega = async () => {
      enviados = [];
      const r = await publicar({ soloPrincipal: true });
      expect(r).toMatchObject({ status: 201, body: { destinatarios: 1 } });
      await mandar();
      return enviados.map((e) => e.to);
    };
    expect(await alcance('false')).toMatchObject({ personas: 2, aceptan: 2 });
    expect(await alcance('true')).toMatchObject({ personas: 1, aceptan: 1 });
    await api('get', `${base()}/alcance?alcance=academia&soloPrincipal=quizas`).expect(400);

    // Nadie lo ha escogido: es el primero anotado.
    expect(await llega()).toEqual([mama.celular]);
    await db.db.execute(sql`
      update acudientes_contacto set principal = true
      where persona_id = ${ninos[0]} and usuario_id = ${papa.id}`);
    expect(await llega()).toEqual([papa.celular]);
    expect(await saldo()).toMatchObject({ usados: 2 });

    // El otro lo lee en Yako aunque no le llegó.
    const suyos = await anuncios.listarParaFamilia(mama.id);
    expect(suyos).toHaveLength(2);

    await db.db.execute(sql`
      update acudientes_contacto set usuario_id = null
      where persona_id = ${ninos[0]} and usuario_id = ${papa.id}`);
    expect(await llega()).toEqual([mama.celular]);
  });

  it('aunque haya escrito hace poco sale con plantilla y gasta', async () => {
    const q = await familia(ninos[0]);
    await db.db.execute(sql`
      update whatsapp_permisos set ultimo_mensaje_en = ${mediodia.toISOString()}
      where usuario_id = ${q.id}`);
    await publicar();
    await mandar();
    expect(plantillas()).toHaveLength(1);
    const [id] = await mensajeIds();
    await avisos.alCambiarEstado([
      { mensajeId: id, estado: 'entregado', cobrado: false, codigo: null },
    ]);
    expect(await saldo()).toMatchObject({ usados: 1 });
  });

  it('el carrusel lleva una tarjeta por imagen, en orden, con su texto', async () => {
    await familia(ninos[0]);
    const ids = [await subir(1), await subir(2), await subir(3)];
    await api('post', base())
      .send(cuerpo(ids.map((id) => ({ id }))))
      .expect(400);
    const textos = ['La cancha', 'Los uniformes.', 'El equipo'];
    await api('post', base())
      .send(cuerpo(ids.map((id, i) => ({ id, texto: textos[i] }))))
      .expect(201);
    await mandar();

    const [{ name, components }] = plantillas();
    expect(name).toBe('anuncio_carrusel_3');
    expect(components.map((c) => c.type)).toEqual(['body', 'carousel']);
    const tarjetas = components[1].cards!;
    expect(tarjetas.map((t) => t.card_index)).toEqual([0, 1, 2]);
    expect(new Set(tarjetas.map((t) => t.components[0].parameters?.[0].image?.id)).size).toBe(3);
    expect(tarjetas.map((t) => t.components[1].parameters?.[0].text)).toEqual([
      'La cancha',
      'Los uniformes',
      'El equipo',
    ]);
    expect(tarjetas.every((t) => t.components[2].index === '1')).toBe(true);
    expect((await resumen()).enviados[0].imagenes.map((i) => i.texto)).toEqual(textos);
  });

  it('primero gasta lo del plan y después los paquetes, y sin saldo no sale ninguno', async () => {
    await familia(ninos[0]);
    await familia(ninos[1]);
    const primero = await paquete(1);
    const segundo = await paquete(3);
    await publicar();
    expect([await gastadosDe(primero), await gastadosDe(segundo)]).toEqual([0, 0]);
    expect(await saldo()).toMatchObject({ total: 2, usados: 2, comprados: 4, quedan: 4 });

    await publicar();
    expect([await gastadosDe(primero), await gastadosDe(segundo)]).toEqual([1, 1]);
    await publicar();
    expect(await saldo()).toMatchObject({ comprados: 0, quedan: 0 });

    const sinSaldo = await publicar();
    expect(sinSaldo).toMatchObject({ status: 409 });
    expect(sinSaldo.body.message).toContain('compra un paquete');
    expect((await resumen()).enviados).toHaveLength(3);
  });

  it('dos a la vez no pasan del saldo, y repetir el envío no manda otro', async () => {
    await familia(ninos[0]);
    await familia(ninos[1]);
    const rs = await Promise.all([publicar(), publicar()]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await saldo()).toMatchObject({ usados: 2, quedan: 0 });

    porNino = 10;
    const id = await subir();
    const dobles = await Promise.all([1, 2].map(() => api('post', base()).send(cuerpo([{ id }]))));
    expect(dobles.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await saldo()).toMatchObject({ usados: 4 });
  });

  it('lo que no se entrega vuelve a donde salió, una sola vez, y no se insiste', async () => {
    porNino = 0;
    const p = await paquete(5);
    await familia(ninos[0]);
    await familia(ninos[1]);
    await publicar();
    rechazos = [131049];
    await mandar();
    expect(await gastadosDe(p)).toBe(1);
    const [id] = await mensajeIds();
    jest.replaceProperty(avisos, 'esperaEstado' as never, 0 as never);
    await fallar(id);
    await fallar(id);
    expect(await gastadosDe(p)).toBe(0);
    expect((await resumen()).enviados[0].gastados).toBe(0);
    enviados = [];
    await avisos.enviarPendientes(new Date(mediodia.getTime() + 3_600_000));
    expect(enviados).toHaveLength(0);
    expect(telegram.enviados).toHaveLength(0);
  });

  it('lo que nunca se confirma vuelve a los 3 días, y se cuenta si al final llega', async () => {
    porNino = 0;
    const p = await paquete(2);
    const q = await familia(ninos[0]);
    await publicar();
    await mandar();
    const [id] = await mensajeIds();
    const dias = (n: number) => new Date(mediodia.getTime() + n * 86_400_000);
    await avisos.liberarSinConfirmar(dias(2));
    expect(await gastadosDe(p)).toBe(1);
    await avisos.liberarSinConfirmar(dias(4));
    await avisos.liberarSinConfirmar(dias(4));
    expect(await gastadosDe(p)).toBe(0);
    expect((await resumen()).enviados[0].gastados).toBe(0);

    const llego = { mensajeId: id, cobrado: true, codigo: null };
    await avisos.alCambiarEstado([
      { ...llego, estado: 'entregado' },
      { ...llego, estado: 'entregado' },
      { ...llego, estado: 'leido' },
    ]);
    expect(await gastadosDe(p)).toBe(1);
    expect((await resumen()).enviados[0].gastados).toBe(1);
    // Confirmado, ya no vuelve.
    await avisos.liberarSinConfirmar(dias(9));
    expect(await gastadosDe(p)).toBe(1);

    // Lo mismo con los avisos, que salen de la otra bolsa.
    await avisos.encolar([{ usuarioId: q.id, academiaId, tipo: 'comunicado', referencia: 'x' }]);
    await db.db.execute(sql`
      update whatsapp_envios set estado = 'enviado', forma = 'plantilla', mensaje_id = ${`${id}b`},
        enviado_en = ${mediodia.toISOString()}, gastado_en = now(), enviar_desde = null
      where usuario_id = ${q.id} and tipo = 'comunicado'`);
    expect(await bolsa.saldo(academiaId)).toMatchObject({ usados: 1 });
    await avisos.liberarSinConfirmar(dias(4));
    expect(await bolsa.saldo(academiaId)).toMatchObject({ usados: 0 });
    await avisos.alCambiarEstado([{ ...llego, mensajeId: `${id}b`, estado: 'entregado' }]);
    expect(await bolsa.saldo(academiaId)).toMatchObject({ usados: 1 });
  });

  it('si Meta no contesta no se repite ni se cobra', async () => {
    porNino = 0;
    const p = await paquete(2);
    await familia(ninos[0]);
    await publicar();
    const espia = jest
      .spyOn(app.get(WhatsappAdapter), 'enviarPlantilla')
      .mockRejectedValue(new DOMException('Se demoró', 'TimeoutError'));
    await mandar();
    await avisos.enviarPendientes(enMinutos(11));
    expect(espia).toHaveBeenCalledTimes(1);
    espia.mockRestore();
    expect(await gastadosDe(p)).toBe(0);
    expect((await resumen()).enviados[0].gastados).toBe(0);
  });

  it('la entrega que se confirma antes de guardar el mensaje también cuenta', async () => {
    porNino = 0;
    const p = await paquete(2);
    await familia(ninos[0]);
    await publicar();
    jest.replaceProperty(avisos, 'esperaEstado' as never, 300 as never);
    const adaptador = app.get(WhatsappAdapter);
    const real = adaptador.enviarPlantilla.bind(adaptador);
    let confirmada: Promise<void> | undefined;
    const espia = jest.spyOn(adaptador, 'enviarPlantilla').mockImplementation(async (...a) => {
      const mensajeId = await real(...a);
      confirmada = avisos.alCambiarEstado([
        { mensajeId, estado: 'entregado', cobrado: true, codigo: null },
      ]);
      await new Promise((listo) => setTimeout(listo, 100));
      return mensajeId;
    });
    await mandar();
    await confirmada;
    espia.mockRestore();
    await avisos.liberarSinConfirmar(enMinutos(4 * 24 * 60));
    expect(await gastadosDe(p)).toBe(1);
  });

  it('un envío largo va por tandas, y otra corrida no manda los mismos', async () => {
    porNino = 100;
    // Más familias de las que caben en una tanda.
    for (let i = 0; i < 55; i += 1) await familia(ninos[0]);
    await publicar();
    const adaptador = app.get(WhatsappAdapter);
    const real = adaptador.enviarPlantilla.bind(adaptador);
    let soltar = (): void => undefined;
    const puerta = new Promise<void>((listo) => (soltar = listo));
    let empezo = (): void => undefined;
    const empezada = new Promise<void>((listo) => (empezo = listo));
    let llamadas = 0;
    const espia = jest.spyOn(adaptador, 'enviarPlantilla').mockImplementation(async (...a) => {
      llamadas += 1;
      if (llamadas === 1) empezo();
      if (llamadas <= 10) await puerta;
      return real(...a);
    });
    const primera = mandar();
    await empezada;
    // Mientras la primera sigue en su tanda, la otra solo toma las que nadie reservó.
    expect(await mandar()).toBe(5);
    soltar();
    expect(await primera).toBe(50);
    espia.mockRestore();
    expect(new Set(enviados.map((e) => e.to)).size).toBe(55);
    expect(enviados).toHaveLength(55);
  });

  it('con los avisos apagados, lo que caduca sin salir vuelve al paquete', async () => {
    porNino = 0;
    const p = await paquete(2);
    await familia(ninos[0]);
    await publicar();
    await avisos.liberarSinConfirmar(enMinutos(0));
    expect(await gastadosDe(p)).toBe(1);
    await avisos.liberarSinConfirmar(enMinutos(2 * 24 * 60));
    expect(await gastadosDe(p)).toBe(0);
    await mandar();
    expect(enviados).toHaveLength(0);
  });

  it('si se arrepiente antes de que salga, o los apagan, no sale y se devuelve', async () => {
    const q = await familia(ninos[0]);
    await publicar();
    await avisos.responderAnuncios(q.id, false);
    await mandar();
    expect(await saldo()).toMatchObject({ usados: 0 });

    await avisos.responderAnuncios(q.id, true);
    await publicar();
    prendidos = false;
    await mandar();
    expect(enviados).toHaveLength(0);
    prendidos = true;
    expect(await saldo()).toMatchObject({ usados: 0 });
  });

  it('si WhatsApp no recibe la imagen no se gasta nada', async () => {
    await familia(ninos[0]);
    const id = await subir();
    rechazos = [131053];
    await api('post', base())
      .send(cuerpo([{ id }]))
      .expect(502);
    expect(await saldo()).toMatchObject({ usados: 0 });
    // Con la misma imagen se puede volver a intentar.
    await api('post', base())
      .send(cuerpo([{ id }]))
      .expect(201);
  });

  it('exige confirmar los derechos, y no deja usar imágenes de otra persona', async () => {
    await familia(ninos[0]);
    const id = await subir();
    await api('post', base())
      .send(cuerpo([{ id }], { derechos: false }))
      .expect(400);
    await api('post', `${base()}/imagenes`)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('esto no es una imagen, solo texto largo'))
      .expect(400);
    const token = await comoStaff(['anuncios_enviar'], true);
    await api('post', base(), token)
      .send(cuerpo([{ id }]))
      .expect(400);
    await api('get', `${base()}/imagenes/${id}`, token).expect(404);
    await api('get', `${base()}/imagenes/${id}`).expect(200);
  });

  /** El entrenador, con una ficha con esos permisos y solo el Sub-11 si no son todos. */
  const comoStaff = async (permisos: string[], todosLosEquipos: boolean) => {
    await db.db.execute(sql`
      delete from academia_personal where academia_id = ${academiaId} and usuario_id = ${entrenadorId}`);
    const [ficha] = await db.db.execute<{ id: string }>(sql`
      insert into academia_personal
        (academia_id, usuario_id, nombre, cargo, estado, rol_base, permisos, todos_los_equipos)
      values (${academiaId}, ${entrenadorId}, 'Pedro', 'Entrenador', 'activo', 'editor',
        ${JSON.stringify(permisos)}::jsonb, ${todosLosEquipos})
      returning id`);
    if (!todosLosEquipos) {
      await db.db.execute(sql`
        insert into academia_personal_equipos (personal_id, equipo_id, rol_equipo)
        values (${ficha.id}, ${equipoId}, 'editor')`);
    }
    return sesion(entrenadorId, 'academia');
  };

  it('solo con el permiso, y quien tiene algunos equipos solo a los suyos', async () => {
    const sin = await comoStaff(['equipos_ver', 'comunicados_enviar'], true);
    await api('get', base(), sin).expect(403);
    await familia(ninos[0]);
    await publicar();

    const con = await comoStaff(['equipos_ver', 'anuncios_enviar'], false);
    const imagen = { id: await subir(0x22, con) };
    await api('post', base(), con)
      .send(cuerpo([imagen]))
      .expect(403);
    await api('post', base(), con)
      .send(cuerpo([imagen], { alcance: 'equipo', equipoId: otroEquipoId }))
      .expect(403);
    await api('post', base(), con)
      .send(cuerpo([imagen], { alcance: 'equipo', equipoId }))
      .expect(201);
    // El de toda la academia lo mandó otra persona: no es de sus equipos.
    expect((await resumen(con)).enviados).toHaveLength(1);
    expect((await resumen()).enviados).toHaveLength(2);
  });

  it('la familia ve los de su hijo si los prende, y si no solo los que ya recibió', async () => {
    const liam = await familia(ninos[0]);
    const sara = await familia(ninos[1]);
    const ajena = await familia(ninos[2]);
    porNino = 5;
    await publicar({ alcance: 'equipo', equipoId });
    await mandar();
    const ver = async (token: string) =>
      (
        (await api('get', '/familia/comunicados', token).expect(200)).body as {
          anuncios: { id: string; imagenes: { id: string }[] }[];
        }
      ).anuncios;
    const [suyo] = await ver(liam.token);
    expect(suyo.imagenes).toHaveLength(1);
    const imagen = `/familia/anuncios/imagenes/${suyo.imagenes[0].id}`;
    await api('get', imagen, liam.token).expect(200).expect('Content-Type', 'image/png');
    for (const otra of [sara, ajena]) {
      expect(await ver(otra.token)).toHaveLength(0);
      await api('get', imagen, otra.token).expect(404);
    }

    await avisos.responderAnuncios(liam.id, false);
    await publicar({ alcance: 'academia' });
    expect((await ver(liam.token)).map((a) => a.id)).toEqual([suyo.id]);
  });

  it('se prenden y se apagan en los ajustes sin tocar lo demás', async () => {
    const q = await familia(ninos[0], null);
    const ruta = '/familia/avisos/ajustes';
    const whatsapp = { activo: true, partido: true, cobros: false, comunicados: true };
    const poner = async (extra: object) =>
      (
        (
          await api('put', ruta, q.token)
            .send({ partido: true, dia: true, whatsapp: { ...whatsapp, ...extra } })
            .expect(200)
        ).body as { whatsapp: object }
      ).whatsapp;
    expect(await poner({})).toMatchObject({ anuncios: false, hayAnuncios: true });
    // Guardar otra cosa no contesta por él.
    await poner({ anuncios: false });
    expect(await avisos.quiereAnuncios(q.id)).toBeNull();
    expect(await poner({ anuncios: true })).toMatchObject({ anuncios: true, cobros: false });
    expect(await poner({ anuncios: false })).toMatchObject({ anuncios: false, partido: true });
    expect(await avisos.quiereAnuncios(q.id)).toBe(false);
  });

  it('en el chat pregunta una vez después de los avisos, y «no más anuncios» solo quita esos', async () => {
    const q = await familia(ninos[0], null);
    const botonDe = (titulo: string) =>
      enviados.at(-1)?.interactive?.action.buttons.find((b) => b.reply.title === titulo)?.reply.id;
    await q.escribir({ seleccionId: 'wa:avisos:si' });
    expect(dicho()).toContain('¿También quieres recibir anuncios de ANU Semillas');
    await q.escribir({ seleccionId: botonDe('Sí, recibir anuncios') });
    expect(await avisos.quiereAnuncios(q.id)).toBe(true);
    await q.escribir({ seleccionId: 'wa:avisos:si' });
    expect(dicho()).not.toContain('anuncios de ANU');

    await publicar();
    await mandar();
    const payload = plantillas()[0].components[2].parameters?.[0].payload;
    await q.escribir({ seleccionId: payload });
    expect(dicho()).toContain('ya no te llegan anuncios');
    expect(await avisos.quiereAnuncios(q.id)).toBe(false);
    expect(await avisos.acepta(q.id)).toBe(true);

    await avisos.responderAnuncios(q.id, true);
    await q.escribir({ texto: 'No más anuncios' });
    expect(await avisos.quiereAnuncios(q.id)).toBe(false);
    expect(await avisos.acepta(q.id)).toBe(true);

    await avisos.responderAnuncios(q.id, true);
    await q.escribir({ texto: 'parar' });
    expect(await avisos.quiereAnuncios(q.id)).toBe(false);
    expect(await avisos.acepta(q.id)).toBe(false);
  });

  it('pide un paquete, manda el comprobante y Yako lo activa desde su chat', async () => {
    porNino = 0;
    const pedir = (mensajes: number) => api('post', `${base()}/paquetes`).send({ mensajes });
    await pedir(300).expect(400);
    const pedido = (await pedir(500).expect(201)).body as { id: string; codigo: string };
    expect(pedido).toMatchObject({
      nombre: 'Talento',
      mensajes: 500,
      precio: 39_900,
      comprobanteEn: null,
    });
    expect(pedido.codigo).toMatch(/^PAQ-[A-Z2-9]{5}$/);
    await pedir(200).expect(409);
    expect((await resumen()).pedido).toMatchObject({ id: pedido.id });

    await api('post', `${base()}/paquetes/${pedido.id}/comprobante`)
      .set('Content-Type', 'image/png')
      .send(imagenPng(0x33))
      .expect(200);
    const aviso = telegram.enviados.at(-1)!;
    expect(aviso.destino.chatId).toBe(CHAT_YAKO);
    expect(aviso.respuesta.foto?.contenido.length).toBeGreaterThan(0);
    expect(aviso.respuesta.texto).toContain(pedido.codigo);
    expect(await saldo()).toMatchObject({ comprados: 0 });

    const procesador = app.get(ProcesadorMensajes);
    const yako = await usuario('Yako');
    const enYako = { canalUserId: yako.canalUserId, chatId: CHAT_YAKO };
    const responde = () => telegram.enviados.at(-1)!.respuesta;
    await procesador.procesar(textoDePrueba('/facturacion', enYako));
    const boton = responde().botones!.find((b) => b.texto.includes(pedido.codigo))!;
    await procesador.procesar(seleccionDePrueba(boton.id, enYako));
    expect(responde().texto).toContain('Ya envió el comprobante');
    await procesador.procesar(seleccionDePrueba('fa:activar', enYako));
    expect(telegram.enviados.some((e) => e.respuesta.texto.startsWith('✅'))).toBe(true);
    expect(await saldo()).toMatchObject({ comprados: 500, quedan: 500 });
    expect((await resumen()).pedido).toBeNull();
    // Activado no se cancela.
    await api('delete', `${base()}/paquetes/${pedido.id}`).expect(404);

    // La academia se entera en la campana.
    await app.get(AvisosStaffService).buscarNovedades(new Date(), academiaId);
    const lista = await api('get', `/academias/${academiaId}/avisos`).expect(200);
    expect(JSON.stringify(lista.body)).toContain('Ya puedes usar tu paquete de anuncios');
  });

  it('en cualquier otro chat /facturacion no muestra ni activa paquetes', async () => {
    const pedido = (await api('post', `${base()}/paquetes`).send({ mensajes: 200 }).expect(201))
      .body as { id: string };
    const ajeno = await usuario('Curioso');
    const procesador = app.get(ProcesadorMensajes);
    await procesador.procesar(textoDePrueba('/facturacion', ajeno));
    for (const id of [`fa:p:${pedido.id}`, 'fa:activar']) {
      await procesador.procesar(seleccionDePrueba(id, ajeno));
    }
    expect(
      JSON.stringify(telegram.enviados.filter((e) => e.destino.chatId === ajeno.chatId)),
    ).not.toContain('PAQ-');
    expect(await saldo()).toMatchObject({ comprados: 0 });
    await api('delete', `${base()}/paquetes/${pedido.id}`).expect(204);
    expect((await resumen()).pedido).toBeNull();
  });

  it('apagados en el servidor no se pueden enviar ni comprar', async () => {
    await familia(ninos[0]);
    const id = await subir();
    prendidos = false;
    expect(await resumen()).toMatchObject({ activo: false, paquetes: [] });
    await api('post', base())
      .send(cuerpo([{ id }]))
      .expect(403);
    await api('post', `${base()}/paquetes`).send({ mensajes: 200 }).expect(400);
  });

  it('borra al otro día las imágenes que no se usaron', async () => {
    await familia(ninos[0]);
    await publicar();
    const suelta = await subir(0x44);
    const antes = objetos.size;
    expect(await anuncios.borrarSueltas()).toBe(0);
    expect(await anuncios.borrarSueltas(new Date(Date.now() + 25 * 3_600_000))).toBe(1);
    expect(objetos.size).toBe(antes - 1);
    await api('get', `${base()}/imagenes/${suelta}`).expect(404);
    const [{ imagenes }] = (await resumen()).enviados;
    await api('get', `${base()}/imagenes/${imagenes[0].id}`).expect(200);
  });
});
