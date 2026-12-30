import { randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { EstadoPartidoPanel, EventoVivo, MatchVivo } from '../src/api/partido-vivo.service';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { HEADER_AUTH_SECRETO } from '../src/auth/codigo-ingreso';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { CobrosService } from '../src/cobros/cobros.service';
import { PublicacionesService } from '../src/comunidad/publicaciones.service';
import { TypedConfigService } from '../src/config/config.service';
import { RedisService } from '../src/core/redis/redis.service';
import { DbService } from '../src/db/db.service';
import {
  academias,
  altasFamilia,
  configuracionCobros,
  cuentasAcademia,
  equipos,
  eventos,
  eventosRepetidos,
  familiasEquipo,
  identidadesUsuario,
  jugadores,
  partidos,
  personas,
  planesNino,
  usuarios,
} from '../src/db/schema';
import { AlertaCambiosService } from '../src/facturacion/alerta-cambios.service';
import { FacturacionService } from '../src/facturacion/facturacion.service';
import { NotificadorService } from '../src/facturacion/notificador.service';
import { AltaFamiliaService } from '../src/familias/alta-familia.service';
import { AvisosFamiliasService } from '../src/familias/avisos-familias.service';
import { MAX_POR_PALABRA } from '../src/familias/intentos-codigo.service';
import { InsigniasService } from '../src/insignias/insignias.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { VERSION_TERMINOS_USO } from '../src/privacidad/reglas-privacidad';
import { EncuestasService } from '../src/retencion/encuestas.service';
import { RetencionService } from '../src/retencion/retencion.service';

type Metodo = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Un equipo sin academia: quién entra, qué ve cada plan, y que no se cuele en lo de academias. */
describe('Equipos de familias (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const telegram = new FakeChannelAdapter('telegram');
  const hoy = hoyLocal();
  const persona = () => ({ id: '', token: '', chat: `ef-${randomUUID()}` });
  const papa = persona(); // creó Tucanes, papá de Jacob
  const diana = persona(); // mamá de Tomás, plan Jugador
  const raul = persona(); // papá de Samuel, plan Equipo
  const ajena = persona(); // nadie la confirmó
  const lucia = persona(); // creó el mismo equipo por aparte
  type Quien = typeof papa;

  const pedir = (quien: Quien, metodo: Metodo, ruta: string, cuerpo?: object) =>
    request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${quien.token}`)
      .send(cuerpo);
  const sinCuenta = (metodo: Metodo, ruta: string, cuerpo?: object) =>
    request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .send(cuerpo);
  const cuerpoDe = async <T>(p: request.Test, estado = 200) => (await p.expect(estado)).body as T;
  const vivo = (quien: Quien, metodo: Metodo, partidoId: string, ruta = '', cuerpo?: object) =>
    cuerpoDe<EstadoPartidoPanel>(
      pedir(quien, metodo, `/partidos/${partidoId}/vivo${ruta}`, cuerpo),
    );
  const evento = (dato: object) => ({
    id: randomUUID(),
    tipo: 'gol',
    equipoOrigen: 'propio',
    ...dato,
  });
  const anotar = (quien: Quien, partidoId: string, dato: object, estado = 200) =>
    cuerpoDe<{ resultado: string; estado: EstadoPartidoPanel }>(
      pedir(quien, 'post', `/partidos/${partidoId}/vivo/eventos`, evento(dato)),
      estado,
    );
  const match = (quien: Quien, partidoId: string) =>
    cuerpoDe<MatchVivo>(pedir(quien, 'get', `/familias/partidos/${partidoId}/match`));

  const crearEquipo = async (quien: Quien, equipo: string, nino: string, dorsal: number) => {
    const { id } = await cuerpoDe<{ id: string }>(
      pedir(quien, 'post', '/familias/equipos', {
        equipo,
        tiempos: 2,
        minutos: 20,
        nino,
        dorsal,
        terminos: VERSION_TERMINOS_USO,
      }),
      201,
    );
    const { codigo } = await cuerpoDe<{ codigo: string }>(
      pedir(quien, 'get', `/familias/equipos/${id}/codigo`),
    );
    return { id, codigo };
  };
  const agregar = async (quien: Quien, equipoId: string, nombre: string, dorsal?: number) =>
    (
      await cuerpoDe<{ id: string }>(
        pedir(quien, 'post', `/familias/equipos/${equipoId}/ninos`, { nombre, dorsal }),
        201,
      )
    ).id;
  const solicitud = (codigo: string, extra: object) => ({
    codigo,
    plan: 'jugador',
    autorizaDatos: true,
    mostrarAlEquipo: true,
    terminos: VERSION_TERMINOS_USO,
    ...extra,
  });
  const entrar = async (quien: Quien, equipo: { id: string; codigo: string }, extra: object) => {
    const { id } = await cuerpoDe<{ id: string }>(
      pedir(quien, 'post', '/familias/solicitudes', solicitud(equipo.codigo, extra)),
      201,
    );
    await pedir(papa, 'post', `/familias/equipos/${equipo.id}/solicitudes/${id}/confirmar`).expect(
      204,
    );
    return id;
  };
  const crearPartido = async (quien: Quien, equipoId: string, rival: string, extra: object = {}) =>
    (
      await cuerpoDe<{ id: string }>(
        pedir(quien, 'post', `/familias/equipos/${equipoId}/partidos`, {
          rival,
          fecha: hoy,
          ...extra,
        }),
        201,
      )
    ).id;

  /** Tucanes con Jacob, Tomás y Samuel, cada uno con su familia. */
  const escenario = async () => {
    const equipo = await crearEquipo(papa, 'Tucanes', 'Jacob Mora', 10);
    const tomas = await agregar(papa, equipo.id, 'Tomás', 7);
    const samuel = await agregar(papa, equipo.id, 'Samuel', 4);
    await entrar(diana, equipo, { jugadorId: tomas, nino: 'Tomás Herrera', dorsal: 7 });
    await entrar(raul, equipo, { jugadorId: samuel, nino: 'Samuel Díaz', plan: 'equipo' });
    const lista = await cuerpoDe<{ ninos: { id: string; nombre: string }[] }>(
      pedir(papa, 'get', `/familias/equipos/${equipo.id}`),
    );
    const jacob = lista.ninos.find((n) => n.nombre === 'Jacob Mora')!.id;
    // Simula planes pagados vigentes en el escenario base: Equipo para Jacob/Samuel y Jugador para Tomás.
    const fichas = await db.db
      .select({ id: jugadores.id, personaId: jugadores.personaId })
      .from(jugadores)
      .where(inArray(jugadores.id, [jacob, tomas, samuel]));
    const pidsEquipo = fichas
      .filter((f) => f.id === jacob || f.id === samuel)
      .map((f) => f.personaId)
      .filter((id): id is string => id !== null);
    const pidsJugador = fichas
      .filter((f) => f.id === tomas)
      .map((f) => f.personaId)
      .filter((id): id is string => id !== null);
    if (pidsEquipo.length > 0) {
      await db.db
        .update(planesNino)
        .set({ plan: 'equipo', vigenteHasta: '2099-12-31' })
        .where(inArray(planesNino.personaId, pidsEquipo));
    }
    if (pidsJugador.length > 0) {
      await db.db
        .update(planesNino)
        .set({ plan: 'jugador', vigenteHasta: '2099-12-31' })
        .where(inArray(planesNino.personaId, pidsJugador));
    }
    return { ...equipo, jacob, tomas, samuel };
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    app.get(ChannelRegistry).registrar(telegram);
    db = app.get(DbService);
    const conectar = async (p: Quien, nombre: string) => {
      const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
      p.id = u.id;
      p.token = (await app.get(SesionesService).crear(u.id, 'familia', 'test')).token;
      await db.db
        .insert(identidadesUsuario)
        .values({ usuarioId: u.id, canal: 'telegram', canalUserId: p.chat });
    };
    await conectar(papa, 'Carlos Mora');
    await conectar(diana, 'Diana Rojas');
    await conectar(raul, 'Raúl Díaz');
    await conectar(ajena, 'Ajena Páez');
    await conectar(lucia, 'Lucía Vélez');
  });

  afterEach(async () => {
    await db.db.delete(academias).where(eq(academias.tipo, 'familia'));
    await app.get(RedisService).ejecutar(async (redis) => {
      const claves = await redis.keys('codigo-equipo:*');
      if (claves.length > 0) await redis.del(...claves);
    });
    telegram.limpiar();
  });

  afterAll(async () => {
    await db.db.delete(altasFamilia);
    await db.db
      .delete(usuarios)
      .where(inArray(usuarios.id, [papa.id, diana.id, raul.id, ajena.id, lucia.id]));
    await db.db.execute(sql`delete from usuarios where id in (
      select usuario_id from identidades_usuario where canal_user_id like '978___')`);
    await app.close();
  });

  describe('desde la página', () => {
    const secreto = { 'x-auth-secreto': '' };
    const chat = (id: string) => ({ canalUserId: id, chatId: id, nombre: 'Caro' });
    const boton = (texto: string) =>
      telegram.ultimosBotones.find((b) => b.texto.startsWith(texto))!.id;

    it('el equipo, la cuenta y el hijo nacen al confirmar en el chat, una sola vez', async () => {
      const datos = {
        equipo: 'Garzas',
        tiempos: 2,
        minutos: 20,
        nino: 'Jacob Mora',
        nombre: 'Carolina Díaz',
        celular: '300 555 0177',
        terminos: VERSION_TERMINOS_USO,
        canal: 'telegram',
      };
      await sinCuenta('post', '/sitio/familias', { ...datos, terminos: 'v0' }).expect(409);
      await sinCuenta('post', '/sitio/familias', { ...datos, celular: '123' }).expect(400);
      const intento = await cuerpoDe<{ intentoId: string; secreto: string; codigo: string }>(
        sinCuenta('post', '/sitio/familias', datos),
        201,
      );
      secreto[HEADER_AUTH_SECRETO as 'x-auth-secreto'] = intento.secreto;
      const garzas = () => db.db.select().from(equipos).where(eq(equipos.nombre, 'Garzas'));
      expect(await garzas()).toHaveLength(0);

      const q = chat('978001');
      const procesador = app.get(ProcesadorMensajes);
      await procesador.procesar(textoDePrueba(`/start fam_${intento.codigo}`, q));
      expect(telegram.ultimoTexto).toContain('Garzas');
      const si = boton('Sí');
      await Promise.all([
        procesador.procesar(seleccionDePrueba(si, q)),
        procesador.procesar(seleccionDePrueba(si, q)),
      ]);
      expect(await garzas()).toHaveLength(1);

      const res = await cuerpoDe<{ resultado: string; equipoId: string }>(
        sinCuenta('get', `/sitio/familias/${intento.intentoId}`).set(secreto),
      );
      expect(res.resultado).toBe('lista');
      await sinCuenta('get', `/sitio/familias/${intento.intentoId}`)
        .set({ 'x-auth-secreto': 'otro' })
        .expect(404);
      const { token } = await cuerpoDe<{ token: string }>(
        sinCuenta('post', `/auth/intento/${intento.intentoId}/canjear`, {
          secreto: intento.secreto,
          cara: 'familia',
        }),
      );
      const suyo = { ...persona(), token };
      const { equipos: mios } = await cuerpoDe<{ equipos: object[] }>(
        pedir(suyo, 'get', '/familias/equipos'),
      );
      expect(mios).toMatchObject([{ id: res.equipoId, nombre: 'Garzas', soyDueno: true }]);
    });

    it('con un código: entra a la cuenta, y nada de los niños antes de eso', async () => {
      const equipo = await crearEquipo(papa, 'Tucanes', 'Jacob Mora', 10);
      const inv = await sinCuenta('get', `/sitio/equipos/${equipo.codigo.toLowerCase()}`).expect(
        200,
      );
      expect(inv.body).toMatchObject({ equipo: 'Tucanes', invita: 'Carlos Mora' });
      expect(JSON.stringify(inv.body)).not.toContain('Jacob');
      await sinCuenta('get', '/sitio/equipos/TUCAN-22222').expect(404);

      const intento = await cuerpoDe<{ codigo: string; intentoId: string; secreto: string }>(
        sinCuenta('post', '/sitio/familias/codigo', {
          codigo: equipo.codigo,
          nombre: 'Elena Díaz',
          celular: '3005550166',
          terminos: VERSION_TERMINOS_USO,
          canal: 'telegram',
        }),
        201,
      );
      const q = chat('978002');
      const procesador = app.get(ProcesadorMensajes);
      await procesador.procesar(textoDePrueba(`/start fam_${intento.codigo}`, q));
      await procesador.procesar(seleccionDePrueba(boton('Sí'), q));
      const res = await sinCuenta('get', `/sitio/familias/${intento.intentoId}`)
        .set({ 'x-auth-secreto': intento.secreto })
        .expect(200);
      expect(res.body).toMatchObject({ resultado: 'lista', codigo: equipo.codigo, equipoId: null });
    });

    it('lo que nadie confirmó se borra al día siguiente', async () => {
      await sinCuenta('post', '/sitio/familias', {
        equipo: 'Pumas',
        tiempos: 2,
        minutos: 20,
        nino: 'Leo',
        nombre: 'Sin Confirmar',
        celular: '3005550155',
        terminos: VERSION_TERMINOS_USO,
        canal: 'telegram',
      }).expect(201);
      const altas = app.get(AltaFamiliaService);
      await altas.borrarSinConfirmar();
      const quedan = () =>
        db.db.select().from(altasFamilia).where(eq(altasFamilia.equipo, 'Pumas'));
      expect(await quedan()).toHaveLength(1);
      await altas.borrarSinConfirmar(new Date(Date.now() + 25 * 3_600_000));
      expect(await quedan()).toHaveLength(0);
    });
  });

  describe('quién entra', () => {
    it('sin que el dueño confirme no ve nada, y con el código solo nombres cortos', async () => {
      const equipo = await crearEquipo(papa, 'Tucanes', 'Jacob Mora', 10);
      const tomas = await agregar(papa, equipo.id, 'Tomás Herrera', 7);
      const partidoId = await crearPartido(papa, equipo.id, 'Halcones');
      const nada = async () => {
        for (const ruta of [
          `/familias/equipos/${equipo.id}`,
          `/familias/equipos/${equipo.id}/partidos`,
          `/familias/equipos/${equipo.id}/codigo`,
          `/familias/equipos/${equipo.id}/solicitudes`,
          `/familias/equipos/${equipo.id}/ninos/${tomas}/cifras`,
          `/familias/partidos/${partidoId}/match`,
          `/partidos/${partidoId}/vivo`,
          `/equipos/${equipo.id}/jugadores`,
          `/equipos/${equipo.id}/partidos/${partidoId}`,
        ]) {
          const { status } = await pedir(ajena, 'get', ruta);
          expect([403, 404]).toContain(status);
        }
      };
      await nada();
      const elegir = await cuerpoDe<{ ninos: { nombre: string }[] }>(
        pedir(ajena, 'get', `/familias/codigo/${equipo.codigo}`),
      );
      expect(elegir.ninos.map((n) => n.nombre).sort()).toEqual(['Jacob M.', 'Tomás H.']);

      await pedir(
        ajena,
        'post',
        '/familias/solicitudes',
        solicitud(equipo.codigo, { jugadorId: tomas, nino: 'Tomás', autorizaDatos: false }),
      ).expect(400);
      const { id } = await cuerpoDe<{ id: string }>(
        pedir(
          ajena,
          'post',
          '/familias/solicitudes',
          solicitud(equipo.codigo, {
            jugadorId: tomas,
            nino: 'Tomás Herrera',
            celular: '3005550123',
          }),
        ),
        201,
      );
      await nada();
      await pedir(
        ajena,
        'post',
        `/familias/equipos/${equipo.id}/solicitudes/${id}/confirmar`,
      ).expect(404);
      const [pide] = await cuerpoDe<object[]>(
        pedir(papa, 'get', `/familias/equipos/${equipo.id}/solicitudes`),
      );
      expect(pide).toMatchObject({
        nombre: 'Ajena Páez',
        celularTermina: '0123',
        celularVerificado: false,
      });
      await pedir(papa, 'post', `/familias/equipos/${equipo.id}/solicitudes/${id}/rechazar`).expect(
        204,
      );
      await nada();
      const { solicitudes } = await cuerpoDe<{ solicitudes: object[] }>(
        pedir(ajena, 'get', '/familias/equipos'),
      );
      expect(solicitudes).toMatchObject([{ estado: 'rechazada' }]);
    });

    it('avisa a cada uno una sola vez, sin nombres de niños', async () => {
      const equipo = await escenario();
      const avisos = app.get(AvisosFamiliasService);
      const manana = new Date(Date.now() + 24 * 3_600_000);
      await Promise.all([avisos.enviarPendientes(manana), avisos.enviarPendientes(manana)]);
      const pendientes = await db.db
        .select()
        .from(familiasEquipo)
        .where(
          and(
            eq(familiasEquipo.equipoId, equipo.id),
            sql`${familiasEquipo.avisarDesde} is not null`,
          ),
        );
      expect(pendientes).toHaveLength(0);
      expect(JSON.stringify(telegram)).not.toMatch(/Tomás|Samuel|Jacob/);
    });

    it('cambiar o apagar el código, y quitar a quien no era, valen en el acto', async () => {
      const e = await escenario();
      const nuevo = await cuerpoDe<{ codigo: string }>(
        pedir(papa, 'post', `/familias/equipos/${e.id}/codigo`),
        201,
      );
      expect(nuevo.codigo).not.toBe(e.codigo);
      await sinCuenta('get', `/sitio/equipos/${e.codigo}`).expect(404);
      await pedir(diana, 'put', `/familias/equipos/${e.id}/codigo`, { activo: false }).expect(403);
      await pedir(papa, 'put', `/familias/equipos/${e.id}/codigo`, { activo: false }).expect(200);
      await sinCuenta('get', `/sitio/equipos/${nuevo.codigo}`).expect(404);

      await pedir(diana, 'get', `/familias/equipos/${e.id}`).expect(200);
      // Tomás tiene dos acudientes: se va el que no era y el otro sigue.
      await pedir(papa, 'put', `/familias/equipos/${e.id}/codigo`, { activo: true }).expect(200);
      await entrar(ajena, { ...e, codigo: nuevo.codigo }, { jugadorId: e.tomas, nino: 'Tomás' });
      const { ninos } = await cuerpoDe<{
        ninos: { id: string; familias: { id: string; nombre: string }[] }[];
      }>(pedir(papa, 'get', `/familias/equipos/${e.id}`));
      const suyas = ninos.find((n) => n.id === e.tomas)!.familias;
      expect(suyas.map((f) => f.nombre).sort()).toEqual(['Ajena', 'Diana']);
      const dianas = suyas.find((f) => f.nombre === 'Diana')!.id;
      const quitar = `/familias/equipos/${e.id}/familias/${dianas}`;
      await pedir(raul, 'delete', quitar).expect(403);
      await pedir(papa, 'delete', quitar).expect(204);
      await pedir(diana, 'get', `/familias/equipos/${e.id}`).expect(404);
      await pedir(ajena, 'get', `/familias/equipos/${e.id}`).expect(200);
    });

    it('el dueño sabe si el celular es el de su WhatsApp o uno que escribió', async () => {
      const equipo = await crearEquipo(papa, 'Tucanes', 'Jacob', 10);
      const config = app.get(TypedConfigService);
      const leer = config.get.bind(config);
      const encendido = jest
        .spyOn(config, 'get')
        .mockImplementation(
          ((clave: 'WHATSAPP_ENABLED') => clave === 'WHATSAPP_ENABLED' || leer(clave)) as never,
        );
      const intento = await cuerpoDe<{ intentoId: string; codigo: string; secreto: string }>(
        sinCuenta('post', '/sitio/familias/codigo', {
          codigo: equipo.codigo,
          nombre: 'Elena Díaz',
          celular: '3005550199',
          terminos: VERSION_TERMINOS_USO,
          canal: 'whatsapp',
        }),
        201,
      );
      encendido.mockRestore();
      const chat = {
        canal: 'whatsapp' as const,
        canalUserId: '978003',
        chatId: '978003',
        celular: '573015550144',
      };
      const altas = app.get(AltaFamiliaService);
      await altas.preguntar(intento.codigo, chat);
      expect((await altas.confirmar(intento.intentoId, chat)).estado).toBe('entro');
      const { token } = await cuerpoDe<{ token: string }>(
        sinCuenta('post', `/auth/intento/${intento.intentoId}/canjear`, {
          secreto: intento.secreto,
          cara: 'familia',
        }),
      );
      const cuerpo = solicitud(equipo.codigo, { nino: 'Leo', celular: '3005550199' });
      await pedir({ ...persona(), token }, 'post', '/familias/solicitudes', cuerpo).expect(201);
      const lista = await cuerpoDe<object[]>(
        pedir(papa, 'get', `/familias/equipos/${equipo.id}/solicitudes`),
      );
      expect(lista).toMatchObject([{ celularTermina: '0144', celularVerificado: true }]);
    });

    it('la solicitud y la respuesta quedan en la campana, para quien no usa Telegram', async () => {
      const campana = async (quien: Quien) => ({
        ...(await cuerpoDe<{ sinVer: number }>(pedir(quien, 'get', '/familia/avisos/sin-ver'))),
        ...(await cuerpoDe<{ equipos: { tipo: string; nuevo: boolean }[]; leidoEn: string }>(
          pedir(quien, 'get', '/familia/avisos'),
        )),
      });
      const equipo = await crearEquipo(papa, 'Tucanes', 'Jacob Mora', 10);
      const { id } = await cuerpoDe<{ id: string }>(
        pedir(diana, 'post', '/familias/solicitudes', solicitud(equipo.codigo, { nino: 'Tomás' })),
        201,
      );
      const dePapa = await campana(papa);
      expect(dePapa).toMatchObject({ sinVer: 1, equipos: [{ tipo: 'solicitud', nuevo: true }] });
      expect(JSON.stringify(dePapa)).not.toContain('Tomás');
      expect(await campana(diana)).toMatchObject({ sinVer: 0, equipos: [] });

      await pedir(
        papa,
        'post',
        `/familias/equipos/${equipo.id}/solicitudes/${id}/confirmar`,
      ).expect(204);
      expect(await campana(papa)).toMatchObject({ sinVer: 0, equipos: [] });
      const deDiana = await campana(diana);
      expect(deDiana).toMatchObject({ sinVer: 1, equipos: [{ tipo: 'confirmada', nuevo: true }] });
      await pedir(diana, 'post', '/familia/avisos/vistos', { hasta: deDiana.leidoEn }).expect(204);
      expect(await campana(diana)).toMatchObject({ sinVer: 0, equipos: [{ nuevo: false }] });
    });

    it('un aviso que no pudo salir se intenta en la próxima tanda, hasta que deja de ser noticia', async () => {
      const avisos = app.get(AvisosFamiliasService);
      const horas = (n: number) => new Date(Date.now() + n * 3_600_000);
      const falla = jest
        .spyOn(app.get(NotificadorService), 'avisarUsuarios')
        .mockRejectedValue(new Error('sin red'));
      try {
        await escenario();
        await new Promise((listo) => setTimeout(listo, 500));
        expect(await avisos.enviarPendientes(horas(24))).toBe(2);
        expect(await avisos.enviarPendientes(horas(25))).toBe(2);
        falla.mockResolvedValue(undefined as never);
        expect(await avisos.enviarPendientes(horas(26))).toBe(2);
        expect(await avisos.enviarPendientes(horas(27))).toBe(0);

        await db.db.update(familiasEquipo).set({ avisarDesde: new Date() });
        falla.mockRejectedValue(new Error('sin red'));
        expect(await avisos.enviarPendientes(horas(40))).toBeGreaterThan(0);
        expect(await avisos.enviarPendientes(horas(41))).toBe(0);
      } finally {
        falla.mockRestore();
      }
    });

    it('la segunda familia ve el plan que ya tiene el niño, y queda con ese', async () => {
      const e = await escenario();
      const { ninos } = await cuerpoDe<{ ninos: { id: string; plan: string | null }[] }>(
        pedir(ajena, 'get', `/familias/codigo/${e.codigo}`),
      );
      expect(ninos.find((n) => n.id === e.tomas)!.plan).toBe('jugador');
      const id = await entrar(ajena, e, { jugadorId: e.tomas, nino: 'Tomás', plan: 'equipo' });
      const [fila] = await db.db.select().from(familiasEquipo).where(eq(familiasEquipo.id, id));
      expect(fila.plan).toBe('jugador');
    });

    it('frena a quien prueba códigos', async () => {
      const equipo = await crearEquipo(papa, 'Tucanes', 'Jacob', 10);
      for (let i = 0; i < 10; i++) {
        await pedir(ajena, 'get', '/familias/codigo/TUCAN-22222').expect(404);
      }
      await pedir(ajena, 'get', `/familias/codigo/${equipo.codigo}`).expect(429);
      await pedir(
        ajena,
        'post',
        '/familias/solicitudes',
        solicitud(equipo.codigo, { nino: 'Leo' }),
      ).expect(429);
      await pedir(diana, 'get', `/familias/codigo/${equipo.codigo}`).expect(200);
    });

    it('sin cuenta también: por palabra, y los que sí existen no cuentan', async () => {
      const equipo = await crearEquipo(papa, 'Zorros', 'Jacob', 10);
      const bueno = () => sinCuenta('get', `/sitio/equipos/${equipo.codigo}`);
      for (let i = 0; i < 5; i++) await bueno().expect(200);
      for (let i = 0; i < MAX_POR_PALABRA; i++) {
        await sinCuenta('get', '/sitio/equipos/ZORROS-22222').expect(404);
      }
      await bueno().expect(429);
      await sinCuenta('get', '/sitio/equipos/PUMAS-22222').expect(404);
      await pedir(diana, 'get', `/familias/codigo/${equipo.codigo}`).expect(200);
    });
  });

  describe('los dos planes', () => {
    it('con plan Jugador no ve ni toca lo de otro niño, tampoco pidiéndolo directo', async () => {
      const e = await escenario();
      const lista = await cuerpoDe<{ ninos: object[]; ninosEnTotal: number }>(
        pedir(diana, 'get', `/familias/equipos/${e.id}`),
      );
      expect(lista).toMatchObject({ ninosEnTotal: 3, ninos: [{ id: e.tomas, esMio: true }] });
      expect(JSON.stringify(lista)).not.toMatch(/Jacob|Samuel/);
      await pedir(diana, 'get', `/familias/equipos/${e.id}/ninos/${e.jacob}/cifras`).expect(404);
      await pedir(diana, 'patch', `/familias/equipos/${e.id}/ninos/${e.jacob}`, {
        nombre: 'X',
      }).expect(404);

      const id = await crearPartido(papa, e.id, 'Halcones');
      await vivo(papa, 'put', id, '/titulares', { jugadorIds: [e.jacob, e.samuel] });
      await vivo(diana, 'put', id, '/titulares', { jugadorIds: [e.tomas] });
      await pedir(diana, 'put', `/partidos/${id}/vivo/titulares`, {
        jugadorIds: [e.jacob],
      }).expect(403);
      const papaVe = await vivo(papa, 'post', id, '/iniciar');
      expect(papaVe.jugadores.filter((j) => j.jugo)).toHaveLength(3);

      await anotar(papa, id, { jugadorId: e.jacob });
      await anotar(papa, id, { tipo: 'tarjeta_amarilla', jugadorId: e.samuel });
      await anotar(diana, id, { jugadorId: e.jacob }, 403);
      await anotar(diana, id, { jugadorId: e.tomas });
      const ve = await vivo(diana, 'get', id);
      expect(ve.marcador).toEqual({ propio: 2, rival: 0 });
      expect(ve.jugadores.map((j) => j.id)).toEqual([e.tomas]);
      expect(ve.familia).toMatchObject({ plan: 'jugador', dueno: false });
      const json = JSON.stringify(ve);
      for (const oculto of [e.jacob, e.samuel, 'Jacob', 'Samuel', 'tarjeta_amarilla']) {
        expect(json).not.toContain(oculto);
      }
      const delPapa = (await vivo(papa, 'get', id)).eventos.find(
        (x: EventoVivo) => x.tipo === 'gol',
      )!;
      await pedir(diana, 'delete', `/partidos/${id}/vivo/eventos/${delPapa.id}`).expect(403);
      await pedir(diana, 'patch', `/partidos/${id}/vivo/eventos/${delPapa.id}`, {
        jugadorId: e.tomas,
      }).expect(403);
      expect(JSON.stringify(await match(diana, id))).not.toMatch(/Jacob|Samuel/);

      // Sin pago aprobado, cambiarPlan no entrega Equipo gratis.
      await pedir(diana, 'put', `/familias/equipos/${e.id}/plan`, {
        jugadorId: e.tomas,
        plan: 'equipo',
      }).expect(403);
      await pedir(diana, 'put', `/familias/equipos/${e.id}/plan`, {
        jugadorId: e.jacob,
        plan: 'equipo',
      }).expect(404);
    });

    it('los planes salen de la configuración (sin 30 días gratis)', async () => {
      const e = await escenario();
      const filas = await db.db
        .select({ hasta: planesNino.gratisHasta, plan: planesNino.plan })
        .from(planesNino)
        .innerJoin(jugadores, eq(jugadores.personaId, planesNino.personaId))
        .where(eq(jugadores.id, e.tomas));
      expect(filas).toEqual([{ hasta: hoy, plan: 'jugador' }]);
      const planes = await sinCuenta('get', '/sitio/familias/plan').expect(200);
      expect(planes.body).toEqual({
        partidosCompletosGratis: 1,
        jugador: { mes: 9900, anio: 79900 },
        equipo: { mes: 19900, anio: 159900 },
      });
    });

    it('la familia decide si se ve el nombre, y al sacarlo no queda ni el nombre', async () => {
      const e = await escenario();
      const id = await crearPartido(papa, e.id, 'Halcones');
      await vivo(papa, 'post', id, '/iniciar');
      await anotar(papa, id, { jugadorId: e.tomas });
      await pedir(papa, 'patch', `/familias/equipos/${e.id}/ninos/${e.tomas}`, {
        mostrarAlEquipo: false,
      }).expect(403);
      await pedir(diana, 'patch', `/familias/equipos/${e.id}/ninos/${e.tomas}`, {
        mostrarAlEquipo: false,
      }).expect(204);
      const ve = JSON.stringify(await vivo(raul, 'get', id));
      expect(ve).toContain('El 7');
      expect(ve).not.toContain('Tomás');
      expect(JSON.stringify(await vivo(diana, 'get', id))).toContain('Tomás Herrera');

      await pedir(papa, 'delete', `/familias/equipos/${e.id}/ninos/${e.tomas}`).expect(409);
      await pedir(diana, 'delete', `/familias/equipos/${e.id}/ninos/${e.tomas}`).expect(204);
      const despues = await vivo(raul, 'get', id);
      expect(despues.marcador.propio).toBe(1);
      expect(despues.eventos).toMatchObject([{ tipo: 'gol', jugador: null }]);
      const nombres = await db.db
        .select({ j: jugadores.nombre, p: personas.nombre })
        .from(jugadores)
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .where(eq(jugadores.id, e.tomas));
      expect(nombres).toEqual([{ j: 'Jugador retirado', p: 'Jugador retirado' }]);
      const [fila] = await db.db
        .select({ n: familiasEquipo.ninoNombre })
        .from(familiasEquipo)
        .where(eq(familiasEquipo.jugadorId, e.tomas));
      expect(fila.n).toBe('Jugador retirado');
    });
  });

  describe('lo que pidió la familia se respeta', () => {
    const editar = (quien: Quien, equipoId: string, jugadorId: string, cuerpo: object) =>
      pedir(quien, 'patch', `/familias/equipos/${equipoId}/ninos/${jugadorId}`, cuerpo);

    it('el nombre sigue oculto cuando la familia se va', async () => {
      const e = await escenario();
      await editar(diana, e.id, e.tomas, { mostrarAlEquipo: false }).expect(204);
      await pedir(diana, 'delete', `/familias/equipos/${e.id}/ninos/${e.tomas}/mi-familia`).expect(
        204,
      );
      const ve = JSON.stringify(
        await cuerpoDe<object>(pedir(raul, 'get', `/familias/equipos/${e.id}`)),
      );
      expect(ve).toContain('El 7');
      expect(ve).not.toContain('Tomás');
    });

    it('borrarlo limpia también lo rechazado y lo que pidió por fuera de la lista', async () => {
      const e = await escenario();
      for (const extra of [{ jugadorId: e.tomas }, {}]) {
        const { id } = await cuerpoDe<{ id: string }>(
          pedir(
            ajena,
            'post',
            '/familias/solicitudes',
            solicitud(e.codigo, { nino: 'Tomás Herrera', ...extra }),
          ),
          201,
        );
        await pedir(papa, 'post', `/familias/equipos/${e.id}/solicitudes/${id}/rechazar`).expect(
          204,
        );
      }
      await pedir(diana, 'delete', `/familias/equipos/${e.id}/ninos/${e.tomas}`).expect(204);
      const quedan = await db.db
        .select({ n: familiasEquipo.ninoNombre })
        .from(familiasEquipo)
        .where(eq(familiasEquipo.equipoId, e.id));
      expect(JSON.stringify(quedan)).not.toContain('Tomás');
    });
  });

  describe('dos que vieron lo mismo', () => {
    /** Raúl lo anotó sin señal: al llegar se une solo. */
    const tambienRaul = async (partidoId: string, jugadorId: string) => {
      const pasos = [
        { paso: 'evento', haceMs: 0, evento: { ...evento({ jugadorId }), vistos: [] } },
      ];
      const { resultados } = await cuerpoDe<{ resultados: { resultado: string }[] }>(
        pedir(raul, 'post', `/partidos/${partidoId}/vivo/sincronizar`, { pasos }),
      );
      expect(resultados.map((r) => r.resultado)).toEqual(['unido']);
    };

    it('si uno borra lo suyo, queda el del otro y el marcador no baja', async () => {
      const e = await escenario();
      const id = await crearPartido(papa, e.id, 'Halcones');
      await vivo(papa, 'put', id, '/titulares', { jugadorIds: [e.jacob, e.tomas, e.samuel] });
      await vivo(papa, 'post', id, '/iniciar');
      await anotar(papa, id, { jugadorId: e.jacob });
      await tambienRaul(id, e.jacob);
      const [gol] = (await vivo(papa, 'get', id)).eventos;
      const queda = await vivo(papa, 'delete', id, `/eventos/${gol.id}`);
      expect(queda.marcador.propio).toBe(1);
      expect(queda.eventos).toMatchObject([{ tipo: 'gol', jugador: { id: e.jacob } }]);
      expect(queda.eventos[0].id).not.toBe(gol.id);

      // Papá lo suma otra vez, y Raúl borra el suyo: queda el de papá.
      await cuerpoDe(
        pedir(papa, 'post', `/familias/partidos/${id}/match`, { eventoIds: [queda.eventos[0].id] }),
      );
      const otra = await vivo(raul, 'delete', id, `/eventos/${queda.eventos[0].id}`);
      expect(otra.marcador.propio).toBe(1);
      expect(otra.eventos).toHaveLength(1);
      const ultima = await vivo(papa, 'delete', id, `/eventos/${otra.eventos[0].id}`);
      expect(ultima).toMatchObject({ marcador: { propio: 0 }, eventos: [] });
    });

    it('si uno cambia el jugador, el gol del otro sigue y no se cuenta dos veces', async () => {
      const e = await escenario();
      const id = await crearPartido(papa, e.id, 'Halcones');
      await vivo(papa, 'put', id, '/titulares', { jugadorIds: [e.jacob, e.tomas, e.samuel] });
      await vivo(papa, 'post', id, '/iniciar');
      await anotar(papa, id, { jugadorId: e.jacob });
      await tambienRaul(id, e.jacob);
      const [gol] = (await vivo(papa, 'get', id)).eventos;
      const queda = await vivo(papa, 'patch', id, `/eventos/${gol.id}`, { jugadorId: e.samuel });
      expect(queda.marcador.propio).toBe(1);
      expect(queda.eventos).toMatchObject([{ tipo: 'gol', jugador: { id: e.jacob } }]);
      expect(await db.db.$count(eventosRepetidos, eq(eventosRepetidos.eventoId, gol.id))).toBe(1);
    });
  });

  it('registrado después y sin jugadas, el partido le cuenta a su hijo', async () => {
    const e = await escenario();
    const id = await crearPartido(papa, e.id, 'Halcones');
    await vivo(papa, 'post', id, '/despues');
    await vivo(diana, 'post', id, '/despues');
    await vivo(papa, 'post', id, '/cerrar', { propio: 0, rival: 0 });
    for (const [quien, nino] of [
      [papa, e.jacob],
      [diana, e.tomas],
    ] as const) {
      const cifras = await cuerpoDe<{ partidos: object[] }>(
        pedir(quien, 'get', `/familias/equipos/${e.id}/ninos/${nino}/cifras`),
      );
      expect(cifras.partidos).toHaveLength(1);
    }
  });

  describe('el match', () => {
    it('dos personas a la vez: lo igual se une, lo demás se suma con un toque', async () => {
      const e = await escenario();
      const [a, b] = await Promise.all([
        pedir(papa, 'post', `/familias/equipos/${e.id}/partidos`, {
          rival: 'Halcones',
          fecha: hoy,
        }),
        pedir(raul, 'post', `/familias/equipos/${e.id}/partidos`, {
          rival: 'halcones fc',
          fecha: hoy,
        }),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const choque = (a.status === 409 ? a : b).body as { codigo: string; partidoId: string };
      const id = ((a.status === 201 ? a : b).body as { id: string }).id;
      expect(choque).toMatchObject({ codigo: 'ya_existe', partidoId: id });

      await vivo(papa, 'put', id, '/titulares', { jugadorIds: [e.jacob, e.tomas, e.samuel] });
      await vivo(papa, 'post', id, '/iniciar');
      await anotar(papa, id, { jugadorId: e.jacob });
      const [golDelPapa] = (await vivo(papa, 'get', id)).eventos;
      // Raúl estaba sin señal: el mismo gol, otro del rival, y nadie llevó la banca.
      const pasos = [
        { paso: 'evento', haceMs: 0, evento: { ...evento({ jugadorId: e.jacob }), vistos: [] } },
        { paso: 'evento', haceMs: 0, evento: { ...evento({ equipoOrigen: 'rival' }), vistos: [] } },
      ];
      const enviar = () =>
        cuerpoDe<{ resultados: { resultado: string }[] }>(
          pedir(raul, 'post', `/partidos/${id}/vivo/sincronizar`, { pasos }),
        );
      expect((await enviar()).resultados.map((r) => r.resultado)).toEqual(['unido', 'listo']);
      await enviar();
      expect((await vivo(papa, 'get', id)).marcador).toEqual({ propio: 1, rival: 1 });
      await anotar(
        papa,
        id,
        {
          tipo: 'cambio',
          jugadorId: e.jacob,
          jugadorEntraId: e.samuel,
        },
        400,
      );

      const antes = await match(papa, id);
      expect(antes.coinciden.map((x) => x.id)).toEqual([golDelPapa.id]);
      expect(antes.soloTu).toEqual([]);
      expect(antes.faltan).toMatchObject([
        { de: ['Raúl Díaz'], evento: { equipoOrigen: 'rival' } },
      ]);
      const sumado = await cuerpoDe<MatchVivo>(
        pedir(papa, 'post', `/familias/partidos/${id}/match`, {
          eventoIds: [antes.faltan[0].evento.id, randomUUID()],
        }),
      );
      expect(sumado).toMatchObject({ soloTu: [], faltan: [] });
      expect(sumado.coinciden).toHaveLength(2);
      expect((await vivo(papa, 'get', id)).marcador).toEqual({ propio: 1, rival: 1 });
      expect((await match(raul, id)).coinciden).toHaveLength(2);

      await vivo(diana, 'post', id, '/cerrar', { propio: 1, rival: 1 });
      await pedir(papa, 'post', `/partidos/${id}/vivo/reabrir`).expect(200);
    });
  });

  describe('dos equipos que eran el mismo', () => {
    /** Lucía tenía «Tucanes FC» con los mismos niños y el mismo partido, y uno más. */
    const separados = async () => {
      const e = await escenario();
      const otro = await crearEquipo(lucia, 'Tucanes FC', 'Mateo Vélez', 7);
      const suJacob = await agregar(lucia, otro.id, 'Jacob', 10);
      const { ninos } = await cuerpoDe<{ ninos: { id: string; nombre: string }[] }>(
        pedir(lucia, 'get', `/familias/equipos/${otro.id}`),
      );
      const mateo = ninos.find((n) => n.nombre === 'Mateo Vélez')!.id;

      const nuestro = await crearPartido(papa, e.id, 'Halcones');
      await vivo(papa, 'put', nuestro, '/titulares', { jugadorIds: [e.jacob, e.tomas] });
      await vivo(papa, 'post', nuestro, '/iniciar');
      await anotar(papa, nuestro, { jugadorId: e.jacob });
      await vivo(papa, 'post', nuestro, '/cerrar', { propio: 1, rival: 0 });

      const suyo = await crearPartido(lucia, otro.id, 'Halcones FC');
      await vivo(lucia, 'put', suyo, '/titulares', { jugadorIds: [suJacob, mateo] });
      await vivo(lucia, 'post', suyo, '/iniciar');
      await anotar(lucia, suyo, { jugadorId: suJacob });
      await anotar(lucia, suyo, { equipoOrigen: 'rival' });
      await vivo(lucia, 'post', suyo, '/cerrar', { propio: 1, rival: 1 });
      const solo = await crearPartido(lucia, otro.id, 'Lobos', { fecha: sumarDias(hoy, -7) });
      await vivo(lucia, 'post', solo, '/despues');
      await anotar(lucia, solo, { jugadorId: mateo });
      await vivo(lucia, 'post', solo, '/cerrar', { propio: 1, rival: 0 });

      const solicitudId = await entrar(lucia, e, {
        nino: 'Mateo Vélez',
        plan: 'equipo',
        traeEquipoId: otro.id,
      });
      const fichasLucia = await db.db
        .select({ personaId: jugadores.personaId })
        .from(familiasEquipo)
        .innerJoin(jugadores, eq(jugadores.id, familiasEquipo.jugadorId))
        .where(eq(familiasEquipo.usuarioId, lucia.id));
      const pidsLucia = fichasLucia
        .map((f) => f.personaId)
        .filter((id): id is string => id !== null);
      if (pidsLucia.length > 0) {
        await db.db
          .update(planesNino)
          .set({ plan: 'equipo', vigenteHasta: '2099-12-31' })
          .where(inArray(planesNino.personaId, pidsLucia));
      }
      return { e, otro, mateo, suJacob, nuestro, suyo, solo, solicitudId };
    };
    const foto = async (equipoId: string) => ({
      jugadores: await db.db.select().from(jugadores).where(eq(jugadores.equipoId, equipoId)),
      partidos: await db.db.select().from(partidos).where(eq(partidos.equipoId, equipoId)),
      eventos: await db.db
        .select({ e: eventos })
        .from(eventos)
        .innerJoin(partidos, eq(partidos.id, eventos.partidoId))
        .where(eq(partidos.equipoId, equipoId)),
    });
    interface Propuesta {
      ninos: { suyo: { id: string }; nuestro: string | null }[];
      partidos: { suyo: { id: string }; nuestro: string | null }[];
    }

    it('empareja, copia lo que falta y no repite ni pierde goles', async () => {
      const s = await separados();
      const ruta = `/familias/equipos/${s.e.id}/juntar/${s.solicitudId}`;
      await pedir(lucia, 'get', ruta).expect(403);
      const p = await cuerpoDe<Propuesta>(pedir(papa, 'get', ruta));
      const pareja = (l: Propuesta['ninos'], id: string) =>
        l.find((x) => x.suyo.id === id)!.nuestro;
      expect(pareja(p.ninos, s.suJacob)).toBe(s.e.jacob);
      expect(pareja(p.ninos, s.mateo)).not.toBeNull();
      expect(pareja(p.partidos, s.suyo)).toBe(s.nuestro);
      expect(pareja(p.partidos, s.solo)).toBeNull();

      const parejas = (l: Propuesta['ninos']) =>
        l.map((x) => ({ suyo: x.suyo.id, nuestro: x.nuestro }));
      const cuerpo = { ninos: parejas(p.ninos), partidos: parejas(p.partidos) };
      await pedir(papa, 'post', ruta, {
        ...cuerpo,
        ninos: cuerpo.ninos.map((n) => ({ ...n, nuestro: s.e.jacob })),
      }).expect(400);
      const antes = await foto(s.otro.id);
      const [uno, dos] = await Promise.all([
        pedir(papa, 'post', ruta, cuerpo),
        pedir(papa, 'post', ruta, cuerpo),
      ]);
      expect([uno.status, dos.status].filter((x) => x === 204)).toHaveLength(1);
      expect(await foto(s.otro.id)).toEqual(antes);

      const lista = await cuerpoDe<{ rival: string; marcador: object }[]>(
        pedir(papa, 'get', `/familias/equipos/${s.e.id}/partidos`),
      );
      expect(lista).toMatchObject([
        { rival: 'Halcones', marcador: { propio: 1, rival: 1 } },
        { rival: 'Lobos', marcador: { propio: 1, rival: 0 } },
      ]);
      const m = await match(lucia, s.nuestro);
      expect(m.coinciden).toHaveLength(1);
      expect(m.soloTu).toHaveLength(1);
      expect(m.faltan).toHaveLength(0);
      const nuestraLista = await cuerpoDe<{ ninos: object[] }>(
        pedir(papa, 'get', `/familias/equipos/${s.e.id}`),
      );
      expect(nuestraLista.ninos).toHaveLength(4);

      // El otro queda para mirar, y su código ya no recibe a nadie.
      await vivo(lucia, 'get', s.suyo);
      await pedir(lucia, 'post', `/familias/equipos/${s.otro.id}/partidos`, {
        rival: 'X',
        fecha: hoy,
      }).expect(409);
      await pedir(lucia, 'post', `/partidos/${s.suyo}/vivo/reabrir`).expect(409);
      await sinCuenta('get', `/sitio/equipos/${s.otro.codigo}`).expect(404);

      // Su familia lo saca de los dos.
      await pedir(
        lucia,
        'delete',
        `/familias/equipos/${s.e.id}/ninos/${pareja(p.ninos, s.mateo)}`,
      ).expect(204);
      const quedan = await db.db
        .select({ id: jugadores.id })
        .from(jugadores)
        .where(eq(jugadores.nombre, 'Mateo Vélez'));
      expect(quedan).toEqual([]);
    });

    it('las otras familias no quedan sin equipo, ni pierden lo que pidieron', async () => {
      const s = await separados();
      // Diana ya está en el de Lucía con Jacob, sin dejar ver el nombre; Ajena espera.
      const enElOtro = (quien: Quien, extra: object) =>
        cuerpoDe<{ id: string }>(
          pedir(quien, 'post', '/familias/solicitudes', solicitud(s.otro.codigo, extra)),
          201,
        );
      const { id } = await enElOtro(diana, {
        jugadorId: s.suJacob,
        nino: 'Jacob Secreto',
        mostrarAlEquipo: false,
      });
      await pedir(
        lucia,
        'post',
        `/familias/equipos/${s.otro.id}/solicitudes/${id}/confirmar`,
      ).expect(204);
      await enElOtro(ajena, { nino: 'Nico Páez' });

      const ruta = `/familias/equipos/${s.e.id}/juntar/${s.solicitudId}`;
      const p = await cuerpoDe<Propuesta>(pedir(papa, 'get', ruta));
      const parejas = (l: Propuesta['ninos']) =>
        l.map((x) => ({ suyo: x.suyo.id, nuestro: x.nuestro }));
      await pedir(papa, 'post', ruta, {
        ninos: p.ninos.map((n) => ({
          suyo: n.suyo.id,
          nuestro: n.suyo.id === s.suJacob ? s.e.samuel : n.nuestro,
        })),
        partidos: parejas(p.partidos),
      }).expect(204);

      const piden = await cuerpoDe<{ id: string; nombre: string; nino: string | null }[]>(
        pedir(papa, 'get', `/familias/equipos/${s.e.id}/solicitudes`),
      );
      expect(piden.map((x) => [x.nombre, x.nino]).sort()).toEqual([
        ['Ajena Páez', 'Nico Páez'],
        ['Diana Rojas', null],
      ]);
      expect(JSON.stringify(piden)).not.toContain('Secreto');

      const mio = async (quien: Quien) =>
        (
          await cuerpoDe<{ equipos: { id: string; unidoA: object; sigueEn: object | null }[] }>(
            pedir(quien, 'get', '/familias/equipos'),
          )
        ).equipos.find((x) => x.id === s.otro.id)!;
      // Lucía ya entró al otro; quien solo estaba en el viejo lo sigue mirando.
      expect(await mio(lucia)).toMatchObject({ sigueEn: { id: s.e.id } });
      await db.db
        .update(familiasEquipo)
        .set({ estado: 'retirada', decididaEn: new Date() })
        .where(and(eq(familiasEquipo.equipoId, s.e.id), eq(familiasEquipo.usuarioId, lucia.id)));
      expect(await mio(lucia)).toMatchObject({ unidoA: { id: s.e.id }, sigueEn: null });
    });

    it('borrar al niño llega a los equipos juntados en cadena', async () => {
      const a = await crearEquipo(papa, 'Tucanes', 'Jacob Mora', 10);
      const b = await crearEquipo(lucia, 'Tucanes B', 'Ana Vélez', 3);
      const c = await crearEquipo(diana, 'Tucanes C', 'Mateo Rojas', 7);
      // C se junta con B, y después B con A.
      const juntar = async (
        dueno: Quien,
        equipo: { id: string; codigo: string },
        quien: Quien,
        traeEquipoId: string,
        nino: string,
      ) => {
        const { id } = await cuerpoDe<{ id: string }>(
          pedir(
            quien,
            'post',
            '/familias/solicitudes',
            solicitud(equipo.codigo, { nino, plan: 'equipo', traeEquipoId }),
          ),
          201,
        );
        await pedir(
          dueno,
          'post',
          `/familias/equipos/${equipo.id}/solicitudes/${id}/confirmar`,
        ).expect(204);
        const ruta = `/familias/equipos/${equipo.id}/juntar/${id}`;
        const p = await cuerpoDe<Propuesta>(pedir(dueno, 'get', ruta));
        const parejas = (l: Propuesta['ninos']) =>
          l.map((x) => ({ suyo: x.suyo.id, nuestro: x.nuestro }));
        await pedir(dueno, 'post', ruta, {
          ninos: parejas(p.ninos),
          partidos: parejas(p.partidos),
        }).expect(204);
      };
      await juntar(lucia, b, diana, c.id, 'Mateo Rojas');
      await juntar(papa, a, lucia, b.id, 'Ana Vélez');
      const pendiente = (
        await cuerpoDe<{ id: string; nombre: string }[]>(
          pedir(papa, 'get', `/familias/equipos/${a.id}/solicitudes`),
        )
      ).find((x) => x.nombre === 'Diana Rojas')!;
      await pedir(
        papa,
        'post',
        `/familias/equipos/${a.id}/solicitudes/${pendiente.id}/confirmar`,
      ).expect(204);
      const mateos = () =>
        db.db.select().from(jugadores).where(eq(jugadores.nombre, 'Mateo Rojas'));
      expect(await mateos()).toHaveLength(3);
      const enA = (await mateos()).find((j) => j.equipoId === a.id)!.id;
      await pedir(diana, 'delete', `/familias/equipos/${a.id}/ninos/${enA}`).expect(204);
      expect(await mateos()).toHaveLength(0);
    });

    it('«no son el mismo»: cada uno sigue por su lado', async () => {
      const s = await separados();
      const ruta = `/familias/equipos/${s.e.id}/juntar/${s.solicitudId}`;
      await pedir(papa, 'delete', ruta).expect(204);
      await pedir(papa, 'get', ruta).expect(404);
      await pedir(lucia, 'post', `/familias/equipos/${s.otro.id}/partidos`, {
        rival: 'Osos',
        fecha: hoy,
      }).expect(201);
    });
  });

  it('no aparece en nada de lo que es de academias', async () => {
    const e = await escenario();
    const id = await crearPartido(papa, e.id, 'Halcones', { fecha: hoy });
    await vivo(papa, 'post', id, '/iniciar');
    await anotar(papa, id, { jugadorId: e.jacob });
    await vivo(papa, 'post', id, '/cerrar', { propio: 1, rival: 0 });
    const [{ academiaId }] = await db.db
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, e.id));

    // Con cuenta y cobros prendidos por error tampoco: lo decide el tipo, no que falten datos.
    await db.db
      .insert(cuentasAcademia)
      .values({ academiaId, estado: 'al_dia', graciaHasta: sumarDias(hoy, -400) });
    await db.db.insert(configuracionCobros).values({
      academiaId,
      valorMensualidad: 50_000,
      cobrosDesde: `${sumarDias(hoy, -400).slice(0, 7)}-01`,
    });
    const enUnMes = sumarDias(hoy, 40);
    await app.get(RetencionService).recalcularTodasLasAcademias(enUnMes);
    await app.get(FacturacionService).cerrarPeriodo(undefined, enUnMes);
    await app.get(FacturacionService).actualizarEstados(enUnMes);
    await app.get(CobrosService).generarMensualidades(enUnMes);
    await app.get(InsigniasService).recalcularTodos(hoy);
    await app.get(PublicacionesService).sincronizar();
    await app.get(EncuestasService).correrPreguntasDiarias(hoy);
    await app.get(AlertaCambiosService).revisarCambiosRepetidos(hoy);

    // Cualquier tabla con academia, equipo o niño: solo las del equipo, sus partidos y su plan.
    const permitidas = new Set([
      'equipos',
      'personas',
      // Las llena la base con cualquier niño nuevo.
      'personas_periodos_activos',
      'personas_cambios_estado',
      'jugadores',
      'partidos',
      'equipos_familia',
      'familias_equipo',
      'partido_titulares',
      'eventos',
      'planes_nino',
      'altas_familia',
      'cuentas_academia',
      'configuracion_cobros',
    ]);
    const columnas = (await db.db.execute(sql`
      select c.table_name t, c.column_name c from information_schema.columns c
      join information_schema.tables x using (table_schema, table_name)
      where c.table_schema = 'public' and x.table_type = 'BASE TABLE'
        and c.column_name in ('academia_id', 'equipo_id', 'persona_id', 'jugador_id', 'partido_id')
    `)) as unknown as { t: string; c: string }[];
    const conFilas: string[] = [];
    for (const { t, c } of columnas) {
      if (permitidas.has(t) || t === 'partido_tiempos') continue;
      const de: Record<string, unknown> = {
        academia_id: sql`${academiaId}`,
        equipo_id: sql`${e.id}`,
        partido_id: sql`${id}`,
        jugador_id: sql`any(array(select id::text from jugadores where equipo_id = ${e.id}))`,
        persona_id: sql`any(array(select persona_id::text from jugadores where equipo_id = ${e.id}))`,
      };
      const [fila] = (await db.db.execute(
        sql`select count(*)::int n from ${sql.identifier(t)} where ${sql.identifier(c)}::text = ${de[c] as never}`,
      )) as unknown as { n: number }[];
      if (fila.n > 0) conFilas.push(`${t}.${c}`);
    }
    expect(conFilas).toEqual([]);

    // Y nadie de esas familias quedó como personal ni como acudiente de academia.
    const yo = await cuerpoDe<{ academias: object[] }>(pedir(papa, 'get', '/yo'));
    expect(yo.academias).toEqual([]);
    expect(
      await db.db
        .select()
        .from(eventos)
        .where(and(eq(eventos.partidoId, id), isNull(eventos.eliminadoEn))),
    ).toHaveLength(1);
  });

  it('sin plan pagado (Gratis): 1er partido completo abierto y desde el 2do anota gol de otro niño pero bloquea eventos pagos', async () => {
    const equipo = await crearEquipo(lucia, 'Linces Gratis', 'Mateo', 7);
    const samuel = await agregar(lucia, equipo.id, 'Samuel', 9);

    // 1er partido: completo abierto, puede escoger a Samuel y anotar incluso eventos pagos.
    const p1 = await crearPartido(lucia, equipo.id, 'Tigres');
    const vista1 = await vivo(lucia, 'get', p1);
    expect(vista1.familia?.primerPartidoAbierto).toBe(true);
    expect(vista1.jugadores.some((j) => j.id === samuel)).toBe(true);
    await vivo(lucia, 'post', p1, '/iniciar');
    await pedir(lucia, 'post', `/partidos/${p1}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'gol',
      equipoOrigen: 'propio',
      jugadorId: samuel,
    }).expect(200);
    await pedir(lucia, 'post', `/partidos/${p1}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'asistencia',
      equipoOrigen: 'propio',
      jugadorId: samuel,
    }).expect(200);
    await vivo(lucia, 'post', p1, '/cerrar', { propio: 1, rival: 0 });

    // 2do partido: ya en Gratis; puede anotar gol escogiendo a otro niño, pero asistencia da 403.
    const p2 = await crearPartido(lucia, equipo.id, 'Leones');
    const vista2 = await vivo(lucia, 'get', p2);
    expect(vista2.familia?.nivelEfectivo).toBe('gratis');
    expect(vista2.familia?.primerPartidoAbierto).toBe(false);
    expect(vista2.jugadores.some((j) => j.id === samuel)).toBe(true);
    await vivo(lucia, 'post', p2, '/iniciar');
    await pedir(lucia, 'post', `/partidos/${p2}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'gol',
      equipoOrigen: 'propio',
      jugadorId: samuel,
    }).expect(200);
    await pedir(lucia, 'post', `/partidos/${p2}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'asistencia',
      equipoOrigen: 'propio',
      jugadorId: samuel,
    }).expect(403);
  });

  it('el muro del equipo es para todos; el del hijo, las fotos y la ficha piden plan', async () => {
    interface Muro {
      abierto: boolean;
      muroDelHijo: boolean;
      publicaciones: { id: string; tipo: string }[];
    }
    const e = await escenario();
    const id = await crearPartido(papa, e.id, 'Halcones');
    await vivo(papa, 'post', id, '/iniciar');
    await anotar(papa, id, { jugadorId: e.jacob });
    await anotar(papa, id, { jugadorId: e.jacob });
    await anotar(papa, id, { tipo: 'recuperacion', jugadorId: e.tomas });
    await vivo(papa, 'post', id, '/cerrar', { propio: 2, rival: 0 });

    const fichas = await db.db
      .select({ id: jugadores.id, personaId: jugadores.personaId })
      .from(jugadores)
      .where(inArray(jugadores.id, [e.jacob, e.tomas]));
    const personaDe = (jugadorId: string) => fichas.find((f) => f.id === jugadorId)!.personaId!;
    const suyo = (jugadorId: string) => `/familia/hijos/${personaDe(jugadorId)}`;
    const ruta = (jugadorId: string) => `${suyo(jugadorId)}/equipos/${e.id}/muro`;
    const muro = (quien: Quien, jugadorId: string) =>
      cuerpoDe<Muro>(pedir(quien, 'get', ruta(jugadorId)));
    const plan = (jugadorId: string, valor: 'gratis' | 'jugador') =>
      db.db
        .update(planesNino)
        .set({ plan: valor, vigenteHasta: valor === 'gratis' ? null : '2099-12-31' })
        .where(eq(planesNino.personaId, personaDe(jugadorId)));
    const fotosDe = (quien: Quien) =>
      cuerpoDe<{ puedeSubir: boolean }>(pedir(quien, 'get', `/partidos/${id}/fotos`));

    // Gratis y sin responder el permiso: no se le abre lo de su hijo por ahí.
    await plan(e.tomas, 'gratis');
    expect(await muro(diana, e.tomas)).toMatchObject({ abierto: false, publicaciones: [] });

    for (const [quien, nino] of [
      [papa, e.jacob],
      [diana, e.tomas],
    ] as const) {
      await pedir(quien, 'put', `${suyo(nino)}/muro/autorizacion`, { autorizado: true }).expect(
        200,
      );
    }

    // Gratis: ve todo lo del equipo y reacciona.
    const gratis = await muro(diana, e.tomas);
    expect(gratis).toMatchObject({ abierto: true, muroDelHijo: false });
    const publicacion = gratis.publicaciones.find((p) => p.tipo === 'partido')!;
    await pedir(diana, 'put', `${ruta(e.tomas)}/publicaciones/${publicacion.id}/reaccion`, {
      tipo: 'balon',
    }).expect(200);
    const detalle = await cuerpoDe<object>(pedir(diana, 'get', `${ruta(e.tomas)}/partidos/${id}`));
    expect(detalle).toMatchObject({
      figura: { jugador: { jugadorId: e.jacob }, unica: false, conFicha: false },
    });
    // Pero no abre el de su hijo ni sube fotos.
    await pedir(diana, 'get', `${ruta(e.tomas)}/jugadores/${e.tomas}`).expect(403);
    expect((await fotosDe(diana)).puedeSubir).toBe(false);
    await pedir(diana, 'get', `${ruta(e.tomas)}/partidos/${id}/figura`).expect(404);

    // Con el plan Jugador, sí.
    await plan(e.tomas, 'jugador');
    expect((await muro(diana, e.tomas)).muroDelHijo).toBe(true);
    await pedir(diana, 'get', `${ruta(e.tomas)}/jugadores/${e.tomas}`).expect(200);
    expect((await fotosDe(diana)).puedeSubir).toBe(true);

    // La ficha, solo la familia de la figura y con plan.
    const png = await pedir(papa, 'get', `${ruta(e.jacob)}/partidos/${id}/figura`).expect(200);
    expect(png.headers['content-type']).toBe('image/png');
    await plan(e.jacob, 'gratis');
    await pedir(papa, 'get', `${ruta(e.jacob)}/partidos/${id}/figura`).expect(403);
  });
});
