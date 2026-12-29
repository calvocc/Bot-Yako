import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { AvisosService } from '../src/api/avisos.service';
import { AvisosStaffService } from '../src/api/avisos-staff.service';
import { generarToken, hashToken } from '../src/api/sesion';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { FakeChannelAdapter } from '../src/channels/testing/fake.adapter';
import { CobrosService } from '../src/cobros/cobros.service';
import { DbService } from '../src/db/db.service';
import {
  accesosJugador,
  acudientesContacto,
  identidadesUsuario,
  jugadores,
  pushDispositivos,
  pushEnvios,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { NotificadorService } from '../src/facturacion/notificador.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import { type DestinoPush, EnviadorPush, type ResultadoPush } from '../src/push/enviador-push';
import { type MensajePush, PushService } from '../src/push/push.service';
import { AutorizacionesService } from '../src/retencion/autorizaciones.service';

interface Notificaciones {
  clave: string | null;
  yako: boolean;
  telegram: boolean | null;
  whatsapp: object | null;
  dispositivos: { id: string; nombre: string; instalada: boolean; este: boolean }[];
}

const CHROME =
  'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

/** Los avisos en el navegador: dónde suenan, qué dicen y cuándo dejan de llegar. */
describe('Avisos en el navegador (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let push: PushService;
  let partidosSvc: PartidosService;
  let encendido = true;
  let resultado: ResultadoPush = 'enviado';
  let salieron: { a: string; urgente: boolean; mensaje: MensajePush }[] = [];
  const enviador = {
    get clave() {
      return encendido ? 'llave-publica' : null;
    },
    enviar: ({ endpoint }: DestinoPush, contenido: string, urgente = false) => {
      const a = endpoint.split('/').at(-1) ?? '';
      salieron.push({ a, urgente, mensaje: JSON.parse(contenido) as MensajePush });
      return Promise.resolve(resultado);
    },
  };
  const telegram = new FakeChannelAdapter('telegram');

  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  // Ayer, para que las horas ya hayan pasado sin importar cuándo corra.
  const dia = sumarDias(hoyLocal(), -1);
  const alas = (hora: string, fecha = dia) => new Date(`${fecha}T${hora}:00-05:00`);
  let reloj = alas('12:00');
  const usuariosCreados: string[] = [];
  const persona = () => ({ id: '', token: '', chat: `pu-${generarToken().slice(0, 12)}` });
  const [mama, profe, ajena] = [persona(), persona(), persona()];
  let academiaId: string;
  let equipoId: string;
  let personaId: string;
  let tokenNino: string;

  const pedir = (
    metodo: 'get' | 'put' | 'post' | 'delete',
    ruta: string,
    token: string,
    cuerpo?: object,
  ) => {
    const p = request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`);
    return cuerpo ? p.send(cuerpo) : p;
  };
  const navegador = (nombre: string, mas: object = {}) => ({
    endpoint: `https://fcm.googleapis.com/fcm/send/${process.pid}-${nombre}`,
    p256dh: 'B'.repeat(87),
    auth: 'a'.repeat(22),
    instalada: false,
    dispositivo: CHROME,
    ...mas,
  });
  const a = (nombre: string) => `${process.pid}-${nombre}`;
  const prender = (token: string, nombre: string, base = '/notificaciones') =>
    pedir('post', `${base}/dispositivos`, token, navegador(nombre)).expect(201);
  const ver = async (token: string) =>
    (await pedir('get', '/notificaciones', token).expect(200)).body as Notificaciones;
  const mandar = async (ahora: Date) => {
    salieron = [];
    await push.enviarPendientes(ahora);
    return salieron;
  };
  const para = (nombre: string) => salieron.filter((s) => s.a === a(nombre)).map((s) => s.mensaje);
  const nuevoUsuario = async (nombre: string) => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };
  const jugar = async (rival: string, propio: number, contra: number, cuando: Date) => {
    const { id } = await partidosSvc.crear({
      equipoId,
      rival,
      fecha: dia,
      formato,
      creadoPor: usuariosCreados[0],
    });
    await cerrar(id, propio, contra, cuando);
    return id;
  };
  const cerrar = async (id: string, propio: number, rival: number, cuando: Date) => {
    reloj = cuando;
    await partidosSvc.cerrar(id, usuariosCreados[0], { propio, rival });
    await app.get(AvisosService).terminarEnvios();
    await app.get(AvisosStaffService).terminarEnvios();
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EnviadorPush)
      .useValue(enviador)
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    app.get(ChannelRegistry).registrar(telegram);
    db = app.get(DbService);
    push = app.get(PushService);
    partidosSvc = app.get(PartidosService);
    // Los envíos los pide cada prueba, a la hora que necesita.
    jest.spyOn(push, 'programar').mockImplementation(() => undefined);
    const familias = app.get(AvisosService);
    const alCerrar = familias.alCerrarPartido.bind(familias);
    jest.spyOn(familias, 'alCerrarPartido').mockImplementation((id) => alCerrar(id, reloj));
    const staff = app.get(AvisosStaffService);
    const alCerrarStaff = staff.alCerrarPartido.bind(staff);
    jest
      .spyOn(staff, 'alCerrarPartido')
      .mockImplementation((id, equipo) => alCerrarStaff(id, equipo, reloj));

    const admin = await nuevoUsuario('Dirección');
    academiaId = (await app.get(AcademiasService).crear('Semillas')).id;
    equipoId = (await app.get(EquiposService).crear(academiaId, 'Cóndores', formato, admin)).id;
    const { id: jugadorId } = await app.get(JugadoresService).crear(equipoId, 'Jacob Ríos', 7);
    const [ficha] = await db.db
      .select({ personaId: jugadores.personaId })
      .from(jugadores)
      .where(eq(jugadores.id, jugadorId));
    personaId = ficha.personaId ?? '';

    const sesionesSvc = app.get(SesionesService);
    for (const [p, nombre, cara] of [
      [mama, 'Mamá de Jacob', 'familia'],
      [profe, 'Profe', 'academia'],
      [ajena, 'Otra familia', 'familia'],
    ] as const) {
      p.id = await nuevoUsuario(nombre);
      p.token = (await sesionesSvc.crear(p.id, cara, 'test')).token;
    }
    await db.db
      .insert(identidadesUsuario)
      .values({ usuarioId: mama.id, canal: 'telegram', canalUserId: mama.chat });
    await db.db.insert(usuariosEquipos).values({ usuarioId: profe.id, equipoId, rol: 'editor' });
    await db.db.insert(acudientesContacto).values({
      personaId,
      nombre: 'Mamá',
      celular: '+573100000001',
      usuarioId: mama.id,
      anotadoPor: admin,
    });
    await db.db.insert(usuariosJugadores).values({ usuarioId: mama.id, jugadorId });
    for (const tipo of ['muro_equipo', 'acceso_jugador'] as const) {
      await app.get(AutorizacionesService).actualizarParaUsuario({
        usuarioId: mama.id,
        personaId,
        autorizado: true,
        canal: 'panel',
        tipo,
      });
    }
    tokenNino = generarToken();
    await db.db.insert(accesosJugador).values({
      academiaId,
      personaId,
      autorizadoPor: mama.id,
      enlaceHash: hashToken(generarToken()),
      enlaceVenceEn: new Date(),
      canjeadoEn: new Date(),
      sesionHash: hashToken(tokenNino),
      sesionVenceEn: new Date(Date.now() + 86_400_000),
      ultimoUsoEn: new Date(),
    });
  });

  beforeEach(() => {
    resultado = 'enviado';
    encendido = true;
    salieron = [];
    telegram.limpiar();
  });

  afterAll(async () => {
    await app?.get(AvisosService).terminarEnvios();
    await app?.get(AvisosStaffService).terminarEnvios();
    if (db && academiaId) {
      await db.db.execute(sql`delete from cuentas_cobro where academia_id = ${academiaId}`);
      await db.db.execute(sql`delete from academias where id = ${academiaId}`);
    }
    if (db && usuariosCreados.length > 0) {
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }
    await app?.close();
  });

  it('se prende en cada navegador, y cada quien ve y quita solo los suyos', async () => {
    expect(await ver(mama.token)).toEqual({
      clave: 'llave-publica',
      yako: false,
      telegram: true,
      whatsapp: null,
      dispositivos: [],
    });
    const malo = navegador('x', { endpoint: 'https://10.0.0.1/interno' });
    await pedir('post', '/notificaciones/dispositivos', mama.token, malo).expect(400);
    await pedir('post', '/notificaciones/dispositivos', tokenNino, navegador('x')).expect(401);

    // El mismo navegador con otra dirección reemplaza a la vieja.
    await prender(mama.token, 'mama-antes');
    await prender(mama.token, 'mama');
    // Dos veces en el mismo no lo repite.
    const body = (await prender(mama.token, 'mama')).body as Notificaciones;
    const [suyo] = body.dispositivos;
    expect(body).toMatchObject({
      yako: true,
      dispositivos: [{ nombre: 'Chrome en Android', instalada: false, este: true }],
    });
    expect(body.dispositivos).toHaveLength(1);

    const otra = await app.get(SesionesService).crear(mama.id, 'familia', 'test');
    expect((await ver(otra.token)).dispositivos).toMatchObject([{ este: false }]);
    await pedir('delete', `/notificaciones/dispositivos/${suyo.id}`, ajena.token).expect(404);
    expect((await ver(ajena.token)).dispositivos).toEqual([]);

    await pedir('post', '/notificaciones/prueba', mama.token).expect(200, { llegaron: 1 });
    expect(para('mama')).toMatchObject([{ titulo: 'Yako ya te puede avisar', ruta: '/ir/avisos' }]);
    await pedir('post', '/notificaciones/prueba', mama.token).expect(429);
  });

  it('un invitado con enlace no recibe avisos', async () => {
    const [invitacion] = await db.db.execute<{ id: string }>(sql`
      insert into invitados_acceso (academia_id, equipo_id, nombre, token_hash, expira_en, creado_por)
      values (${academiaId}, ${equipoId}, 'Visita', ${generarToken()}, now() + interval '1 day', ${usuariosCreados[0]})
      returning id`);
    const { token } = await app
      .get(SesionesService)
      .crear(ajena.id, 'academia', 'test', undefined, {
        equipoId,
        invitadoId: invitacion.id,
        venceEn: new Date(Date.now() + 86_400_000),
      });
    const r = await pedir('post', '/notificaciones/dispositivos', token, navegador('visita'));
    expect([401, 403]).toContain(r.status);
  });

  it('al abrir Yako pone al día la dirección, y no revive uno que se quitó', async () => {
    const alDia = async (token: string, nombre: string, anterior?: string) =>
      (
        (
          await pedir('put', '/notificaciones/dispositivos', token, {
            ...navegador(nombre),
            ...(anterior ? { anterior: navegador(anterior).endpoint } : {}),
          }).expect(200)
        ).body as { activo: boolean }
      ).activo;
    expect(await alDia(mama.token, 'nueva')).toBe(false);
    expect(await alDia(mama.token, 'nueva', 'mama')).toBe(true);
    // La dirección de otra persona no se le pega a esta.
    expect(await alDia(ajena.token, 'nueva')).toBe(false);
    expect((await ver(mama.token)).dispositivos).toHaveLength(1);
    expect(await alDia(mama.token, 'mama', 'nueva')).toBe(true);

    // El service worker no sabe si está instalado: queda lo que ya se sabía.
    const sinSaber = navegador('mama', { instalada: undefined });
    for (const cuerpo of [{ ...sinSaber, instalada: true }, sinSaber]) {
      await pedir('put', '/notificaciones/dispositivos', mama.token, cuerpo).expect(200);
      expect((await ver(mama.token)).dispositivos).toMatchObject([{ instalada: true }]);
    }
  });

  let partidoId: string;
  it('al terminar el partido suena para la familia, el niño y el profe', async () => {
    await prender(profe.token, 'profe');
    await prender(tokenNino, 'nino', '/jugador/notificaciones');
    partidoId = await jugar('Halcones', 3, 1, alas('12:00'));
    await mandar(alas('12:01'));

    expect(para('mama')[0]).toEqual({
      titulo: 'Terminó el partido',
      texto: 'Semillas 3 – 1 Halcones. Mira cómo le fue a Jacob.',
      ruta: `/familia/muro/${personaId}/${equipoId}/partidos/${partidoId}`,
      etiqueta: expect.stringMatching(/^aviso:/) as string,
    });
    expect(para('nino')[0]).toMatchObject({
      texto: 'Semillas 3 – 1 Halcones. Mira cómo te fue.',
      ruta: `/jugador/muro/${equipoId}/partidos/${partidoId}`,
    });
    expect(para('profe')).toMatchObject([
      {
        titulo: 'Cóndores le ganó a Halcones',
        ruta: `/a/${academiaId}/equipos/${equipoId}/partidos/${partidoId}`,
      },
    ]);
    // Telegram sigue llegando igual.
    expect(telegram.enviados.map((e) => e.destino.chatId)).toEqual([mama.chat]);
    expect(await mandar(alas('13:00'))).toEqual([]);
  });

  it('una corrección reemplaza el aviso, y si no cambió nada no suena', async () => {
    await partidosSvc.reabrir(partidoId);
    await cerrar(partidoId, 3, 1, alas('14:00'));
    expect(await mandar(alas('14:01'))).toEqual([]);

    await partidosSvc.reabrir(partidoId);
    await cerrar(partidoId, 3, 2, alas('14:10'));
    await mandar(alas('14:11'));
    expect(para('mama')).toMatchObject([
      {
        titulo: 'Corrigieron el partido',
        texto: 'Semillas 3 – 2 Halcones. Mira cómo le fue a Jacob.',
      },
    ]);
    expect(para('profe')).toMatchObject([{ titulo: 'Corregido: Cóndores le ganó a Halcones' }]);
  });

  it('de noche espera a las 8, y pasado día y medio ya no sale', async () => {
    await jugar('Zorros', 1, 0, alas('21:30'));
    expect(await mandar(alas('22:00'))).toEqual([]);
    const manana = alas('08:00', sumarDias(dia, 1));
    await Promise.all([mandar(manana), push.enviarPendientes(manana)]);
    expect(para('mama').filter((m) => m.titulo === 'Terminó el partido')).toHaveLength(1);

    await jugar('Osos', 1, 0, alas('12:00'));
    expect(await mandar(alas('12:00', sumarDias(dia, 3)))).toEqual([]);
    expect(await mandar(alas('12:01'))).toEqual([]);
  });

  it('un caso urgente suena también de noche', async () => {
    const texto = 'Copa: aviso';
    const novedad = { quien: { usuarioId: mama.id }, referencia: 'urgente', texto };
    await push.encolar('torneo', [{ ...novedad, urgente: true }], { ahora: alas('23:00') });
    await push.encolar('torneo', [{ ...novedad, referencia: 'normal' }], { ahora: alas('23:00') });
    expect(await mandar(alas('23:01'))).toMatchObject([{ urgente: true }]);
    expect(await mandar(alas('08:00', sumarDias(dia, 1)))).toMatchObject([{ urgente: false }]);
  });

  it('un cobro no dice cuánto ni de quién, y si ya no está no suena', async () => {
    const cobrar = () =>
      app.get(CobrosService).crearCobroPuntual({
        academiaId,
        destino: { tipo: 'nino', personaId },
        usuarioId: usuariosCreados[0],
        concepto: 'uniforme',
        descripcion: 'Uniforme',
        valor: 90_000,
        venceEn: sumarDias(hoyLocal(), 5),
      });
    // Se guardan con la hora de verdad, que puede ser de noche.
    const luego = new Date(`${sumarDias(hoyLocal(), 1)}T09:00:00-05:00`);
    await cobrar();
    await mandar(luego);
    expect(para('mama')).toEqual([
      {
        titulo: 'Tienes un cobro por pagar',
        texto: 'Ábrelo para ver el detalle.',
        ruta: '/familia/pagos',
        etiqueta: 'cobro_nuevo',
      },
    ]);
    await cobrar();
    await db.db.execute(sql`delete from cuentas_cobro where academia_id = ${academiaId}`);
    expect(await mandar(luego)).toEqual([]);

    await cobrar();
    await pedir('put', '/familia/avisos/ajustes', mama.token, {
      partido: true,
      dia: true,
      cobros: false,
    }).expect(200);
    // Lo apagó mientras el aviso esperaba la mañana.
    expect(await mandar(luego)).toEqual([]);
    telegram.limpiar();
    await cobrar();
    expect(await mandar(luego)).toEqual([]);
    expect(telegram.enviados).toEqual([]);
  });

  it('un aviso de torneo va sin enlaces, y en dos canales cuenta una vez', async () => {
    const enviados = await app
      .get(NotificadorService)
      .avisarTutores(personaId, '🏆 Copa: jueguen\nhttps://x.co');
    expect(enviados).toBe(1);
    expect(telegram.enviados).toHaveLength(1);
    await mandar(new Date(`${sumarDias(hoyLocal(), 1)}T09:00:00-05:00`));
    expect(para('mama')).toMatchObject([{ titulo: 'Copa', texto: 'Jueguen.' }]);
  });

  it('cada quien escoge: sin Yako no suena, sin Telegram no llega allá', async () => {
    await db.db
      .insert(identidadesUsuario)
      .values({ usuarioId: profe.id, canal: 'telegram', canalUserId: profe.chat });
    const apagado = await pedir('put', '/notificaciones', mama.token, {
      yako: false,
      telegram: false,
    }).expect(200);
    expect(apagado.body).toMatchObject({ yako: false, telegram: false });
    await jugar('Lobos', 2, 0, alas('15:00'));
    await mandar(alas('15:01'));
    expect(para('mama')).toEqual([]);
    expect(telegram.enviados.map((e) => e.destino.chatId)).toEqual([profe.chat]);

    // Quien es familia y personal escoge aparte: apagar uno no apaga el otro.
    const comoStaff = await app.get(SesionesService).crear(mama.id, 'academia', 'test');
    expect((await ver(comoStaff.token)).telegram).toBe(true);
    await pedir('put', '/notificaciones', comoStaff.token, { telegram: false }).expect(200);
    await pedir('put', '/notificaciones', mama.token, { telegram: true }).expect(200);
    expect((await ver(comoStaff.token)).telegram).toBe(false);
    await pedir('put', '/notificaciones', mama.token, { telegram: false }).expect(200);

    await pedir('put', '/notificaciones', profe.token, { telegram: false }).expect(200);
    telegram.limpiar();
    await pedir('put', '/notificaciones', mama.token, { yako: true }).expect(200);
    await jugar('Tigres', 2, 0, alas('15:10'));
    await mandar(alas('15:11'));
    expect(para('mama')).toHaveLength(1);
    expect(telegram.enviados).toEqual([]);
  });

  it('si el servicio falla insiste tres veces; si el navegador ya no está, lo quita', async () => {
    await jugar('Pumas', 2, 0, alas('16:00'));
    resultado = 'reintentar';
    for (const hora of ['16:01', '16:20', '16:40', '17:00']) {
      expect((await mandar(alas(hora))).length).toBe(hora === '17:00' ? 0 : 3);
    }
    resultado = 'caducado';
    await jugar('Leones', 2, 0, alas('17:10'));
    await mandar(alas('17:11'));
    expect((await ver(mama.token)).dispositivos).toEqual([]);
    expect(await mandar(alas('17:30'))).toEqual([]);
  });

  it('al salir de Yako, o si le quitan el acceso al niño, deja de sonar', async () => {
    await prender(mama.token, 'mama');
    await prender(tokenNino, 'nino', '/jugador/notificaciones');
    await app.get(AutorizacionesService).actualizarParaUsuario({
      usuarioId: mama.id,
      personaId,
      autorizado: false,
      canal: 'panel',
      tipo: 'acceso_jugador',
    });
    await app.get(SesionesService).revocarTodasDeUsuario(mama.id);
    await jugar('Panteras', 2, 0, alas('18:00'));
    expect(await mandar(alas('18:01'))).toEqual([]);

    // Al volver a entrar en ese navegador, sigue donde estaba.
    mama.token = (await app.get(SesionesService).crear(mama.id, 'familia', 'test')).token;
    await pedir('put', '/notificaciones/dispositivos', mama.token, navegador('mama')).expect(200, {
      activo: true,
    });
    expect((await ver(mama.token)).dispositivos).toHaveLength(1);
  });

  it('sin las llaves está apagado', async () => {
    encendido = false;
    expect((await ver(mama.token)).clave).toBeNull();
    await pedir('post', '/notificaciones/dispositivos', mama.token, navegador('mama')).expect(404);
    // No es lo mismo que «ya no es tuyo».
    await pedir('put', '/notificaciones/dispositivos', mama.token, navegador('mama')).expect(404);
    await pedir('post', '/notificaciones/prueba', mama.token).expect(404);
    const antes = await db.db.$count(pushEnvios);
    await jugar('Linces', 2, 0, alas('18:30'));
    expect(await db.db.$count(pushEnvios)).toBe(antes);
  });

  it('a los 90 días borra los envíos y los navegadores de sesiones cerradas', async () => {
    const enTresMeses = new Date(Date.now() + 91 * 86_400_000);
    await app.get(SesionesService).revocarTodasDeUsuario(mama.id);
    await push.borrarVencidos(enTresMeses);
    expect(await db.db.$count(pushEnvios, inArray(pushEnvios.usuarioId, usuariosCreados))).toBe(0);
    expect(await db.db.$count(pushDispositivos, eq(pushDispositivos.usuarioId, mama.id))).toBe(0);
  });
});
