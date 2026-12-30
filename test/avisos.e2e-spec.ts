import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { AvisosService, type AvisoVista } from '../src/api/avisos.service';
import { generarToken, hashToken } from '../src/api/sesion';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { FakeChannelAdapter } from '../src/channels/testing/fake.adapter';
import { ComunidadFotosService } from '../src/comunidad/comunidad-fotos.service';
import { TypedConfigService } from '../src/config/config.service';
import { DbService } from '../src/db/db.service';
import {
  accesosJugador,
  acudientesContacto,
  autorizacionesAcudiente,
  avisos,
  comunidadBloqueosGraves,
  fotoPersonas,
  fotos,
  identidadesUsuario,
  jugadores,
  partidos,
  publicaciones,
  reacciones,
  usuarios,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { EventosService } from '../src/eventos/eventos.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import { TiemposService } from '../src/partidos/tiempos.service';
import { AutorizacionesService } from '../src/retencion/autorizaciones.service';
import { TareasDiarias } from '../src/tareas/tareas-diarias';

interface Lista {
  avisos: AvisoVista[];
  siguiente: string | null;
  leidoEn: string;
  sinMuro: { nombre: string }[];
}

/** Los avisos de Comunidad: a quién le llegan, cuándo, por dónde y con qué permisos. */
const INVITA =
  '\n\nEl resumen ya está en el muro del equipo. ¿Tomaste fotos? Súbelas y comparte los mejores momentos con todos.';

describe('Avisos de Comunidad (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let svc: AvisosService;
  let partidosSvc: PartidosService;
  const telegram = new FakeChannelAdapter('telegram');

  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  // Ayer, para que las horas del partido ya hayan pasado sin importar cuándo corra.
  const dia = sumarDias(hoyLocal(), -1);
  const alas = (hora: string, fecha = dia) => new Date(`${fecha}T${hora}:00-05:00`);
  let reloj = alas('12:20');
  const usuariosCreados: string[] = [];
  let academiaId: string;
  let adminId: string;
  let equipoId: string;
  let tokenNino: string;
  const nuevo = (nombre: string) => ({ nombre, jugadorId: '', personaId: '' });
  const [tomas, sara, mateo] = ['Tomás Herrera', 'Sara Herrera', 'Mateo Suárez'].map(nuevo);
  const papa = { id: '', token: '', chat: `av-${Date.now()}-1` };
  const mamaDeMateo = { id: '', token: '', chat: `av-${Date.now()}-2` };

  const pedir = (metodo: 'get' | 'put' | 'post', ruta: string, token: string, cuerpo?: object) => {
    const p = request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`);
    return cuerpo ? p.send(cuerpo) : p;
  };
  const listar = async (token: string, cara = 'familia') =>
    (await pedir('get', `/${cara}/avisos`, token).expect(200)).body as Lista;
  const sinVer = async (token: string, cara = 'familia') =>
    ((await pedir('get', `/${cara}/avisos/sin-ver`, token).expect(200)).body as { sinVer: number })
      .sinVer;
  const para = (chat: string) => telegram.enviados.filter((e) => e.destino.chatId === chat);
  const textos = (chat: string) => para(chat).map((e) => e.respuesta.texto);
  const guardados = () => db.db.select().from(avisos).where(eq(avisos.equipoId, equipoId));

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };
  const nuevoPartido = async (rival: string, fecha = dia) =>
    (await partidosSvc.crear({ equipoId, rival, fecha, formato, creadoPor: adminId })).id;
  const evento = (partidoId: string, tipo: string, jugadorId: string) =>
    app.get(EventosService).registrar({
      partidoId,
      tipo: tipo as 'gol',
      equipoOrigen: 'propio',
      jugadorId,
      reportadoPor: adminId,
      forzar: true,
    });
  const cerrar = async (partidoId: string, propio: number, rival: number, cuando: Date) => {
    reloj = cuando;
    telegram.limpiar();
    await partidosSvc.cerrar(partidoId, adminId, { propio, rival });
    await svc.terminarEnvios();
  };
  const autorizar = (n: typeof tomas, usuarioId: string, autorizado: boolean) =>
    Promise.all(
      (['muro_equipo', 'foto_comunidad'] as const).map((tipo) =>
        app.get(AutorizacionesService).actualizarParaUsuario({
          usuarioId,
          personaId: n.personaId,
          autorizado,
          canal: 'panel',
          tipo,
        }),
      ),
    );
  const subirFoto = async (
    partidoId: string,
    subidaPor: string,
    creadoEn: Date,
    marcados: string[],
    jugadorId: string | null = null,
  ) => {
    const [foto] = await db.db
      .insert(fotos)
      .values({
        academiaId,
        equipoId,
        partidoId,
        jugadorId,
        subidaPor,
        claveR2: `prueba/${generarToken()}`,
        mimeType: 'image/jpeg',
        creadoEn,
      })
      .returning({ id: fotos.id });
    if (marcados.length > 0) {
      await db.db
        .insert(fotoPersonas)
        .values(marcados.map((personaId) => ({ fotoId: foto.id, personaId })));
    }
    return foto.id;
  };

  let primero: string;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    app.get(ChannelRegistry).registrar(telegram);
    const config = app.get(TypedConfigService);
    const leer = config.get.bind(config);
    jest
      .spyOn(config, 'get')
      .mockImplementation(((clave: 'PANEL_ORIGEN') =>
        clave === 'PANEL_ORIGEN' ? 'https://panel.prueba' : leer(clave)) as never);
    db = app.get(DbService);
    svc = app.get(AvisosService);
    partidosSvc = app.get(PartidosService);
    const alCerrar = svc.alCerrarPartido.bind(svc);
    jest.spyOn(svc, 'alCerrarPartido').mockImplementation((id) => alCerrar(id, reloj));

    adminId = await nuevoUsuario('Andrés Polo');
    academiaId = (await app.get(AcademiasService).crear('Semillas')).id;
    equipoId = (await app.get(EquiposService).crear(academiaId, 'Sub-11', formato, adminId)).id;
    for (const [i, n] of [tomas, sara, mateo].entries()) {
      n.jugadorId = (await app.get(JugadoresService).crear(equipoId, n.nombre, 7 + i)).id;
      const [ficha] = await db.db
        .select({ personaId: jugadores.personaId })
        .from(jugadores)
        .where(eq(jugadores.id, n.jugadorId));
      n.personaId = ficha.personaId ?? '';
    }
    for (const [adulto, nombre, hijos] of [
      [papa, 'Papá de Tomás', [tomas]],
      [mamaDeMateo, 'Mamá de Mateo', [mateo]],
    ] as const) {
      adulto.id = await nuevoUsuario(nombre);
      adulto.token = (await app.get(SesionesService).crear(adulto.id, 'familia', 'test')).token;
      await db.db
        .insert(identidadesUsuario)
        .values({ usuarioId: adulto.id, canal: 'telegram', canalUserId: adulto.chat });
      for (const n of hijos) await vincular(n, adulto.id);
    }
    await autorizar(tomas, papa.id, true);
    await autorizar(mateo, mamaDeMateo.id, true);

    await app.get(AutorizacionesService).actualizarParaUsuario({
      usuarioId: papa.id,
      personaId: tomas.personaId,
      autorizado: true,
      canal: 'panel',
      tipo: 'acceso_jugador',
    });
    tokenNino = generarToken();
    await db.db.insert(accesosJugador).values({
      academiaId,
      personaId: tomas.personaId,
      autorizadoPor: papa.id,
      enlaceHash: hashToken(generarToken()),
      enlaceVenceEn: new Date(),
      canjeadoEn: new Date(),
      sesionHash: hashToken(tokenNino),
      sesionVenceEn: new Date(Date.now() + 86_400_000),
      ultimoUsoEn: new Date(),
    });
    primero = await nuevoPartido('Deportivo Norte');
  });

  const vincular = (n: typeof tomas, usuarioId: string) =>
    db.db.insert(acudientesContacto).values({
      personaId: n.personaId,
      nombre: 'Acudiente',
      celular: `+5731${Math.floor(Math.random() * 1e8)}`,
      usuarioId,
      anotadoPor: adminId,
    });

  afterAll(async () => {
    await svc?.terminarEnvios();
    if (db && academiaId) await db.db.execute(sql`delete from academias where id = ${academiaId}`);
    if (db && usuariosCreados.length > 0) {
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }
    await app?.close();
  });

  it('un partido viejo que se carga hoy no avisa', async () => {
    const viejo = await nuevoPartido('Historia FC', sumarDias(dia, -30));
    await cerrar(viejo, 1, 0, alas('12:00'));
    // Tampoco al corregirlo.
    await db.db.update(partidos).set({ fecha: dia }).where(eq(partidos.id, viejo));
    await partidosSvc.reabrir(viejo);
    await cerrar(viejo, 2, 0, alas('12:05'));
    expect(await guardados()).toEqual([]);
    expect(telegram.enviados).toEqual([]);
  });

  it('al cerrar avisa a cada familia de lo suyo, y al niño solo en Yako', async () => {
    await app
      .get(TiemposService)
      .iniciarEnVivo(primero, adminId, [tomas.jugadorId, sara.jugadorId]);
    await evento(primero, 'gol', tomas.jugadorId);
    await evento(primero, 'tarjeta_amarilla', tomas.jugadorId);
    await evento(primero, 'gol', sara.jugadorId);
    await cerrar(primero, 3, 1, alas('12:20'));

    expect(textos(papa.chat)[0]).toMatch(
      /^⚽ Semillas 3–1 Deportivo Norte\nTomás: 1 gol y 1 amarilla\.\n(🏅 .+\n)*🏅 Ganó .*Primer gol/,
    );
    expect(textos(papa.chat)[0]).not.toContain('Sara');
    expect(textos(papa.chat)[0].endsWith(INVITA)).toBe(true);
    expect(para(papa.chat)[0].respuesta.botones).toEqual([
      {
        id: 'subir',
        texto: 'Subir fotos',
        url: `https://panel.prueba/familia/muro/${tomas.personaId}/${equipoId}/partidos/${primero}/subir`,
      },
      {
        id: 'aviso',
        texto: 'Ver el partido',
        url: `https://panel.prueba/familia/muro/${tomas.personaId}/${equipoId}/partidos/${primero}`,
      },
    ]);
    // Mateo no jugó.
    expect(textos(mamaDeMateo.chat)).toEqual([`⚽ Semillas 3–1 Deportivo Norte${INVITA}`]);

    const { avisos: suyos, sinMuro } = await listar(papa.token);
    expect(suyos).toHaveLength(1);
    expect(suyos[0]).toMatchObject({
      tipo: 'partido',
      nuevo: true,
      titulo: 'Semillas le ganó a Deportivo Norte',
      partido: { id: primero, marcadorPropio: 3, marcadorRival: 1, competencia: null },
      destino: { personaId: tomas.personaId, equipoId, partidoId: primero },
    });
    expect(suyos[0].texto).toMatch(/^Tomás: 1 gol y 1 amarilla\. /);
    expect(sinMuro).toEqual([]);
    const delNino = await listar(tokenNino, 'jugador');
    expect(delNino.avisos[0].titulo).toBe('Le ganaron a Deportivo Norte');
    expect(delNino.avisos[0].texto).toMatch(/^Hiciste 1 gol\. /);
  });

  it('la campana se limpia al abrirlos, y lo que llega después sigue nuevo', async () => {
    expect(await sinVer(papa.token)).toBe(1);
    const { leidoEn } = await listar(papa.token);
    await pedir('post', '/familia/avisos/vistos', papa.token, { hasta: 'ayer' }).expect(400);
    await pedir('post', '/familia/avisos/vistos', papa.token, {
      hasta: alas('12:00').toISOString(),
    }).expect(204);
    expect(await sinVer(papa.token)).toBe(1);
    await pedir('post', '/familia/avisos/vistos', papa.token, { hasta: leidoEn }).expect(204);
    expect(await sinVer(papa.token)).toBe(0);
    expect((await listar(papa.token)).avisos[0].nuevo).toBe(false);
    // Lo del niño y lo de la otra familia van aparte.
    expect(await sinVer(tokenNino, 'jugador')).toBe(1);
    expect(await sinVer(mamaDeMateo.token)).toBe(1);
  });

  it('una corrección cambia el mismo mensaje, y si no cambió nada no lo toca', async () => {
    const mensajeId = (await guardados()).find((a) => a.usuarioId === papa.id)?.mensajeId;
    expect(mensajeId).toBeTruthy();
    await partidosSvc.reabrir(primero);
    expect((await listar(papa.token)).avisos[0]).toMatchObject({
      titulo: 'Semillas contra Deportivo Norte',
      partido: { marcadorPropio: null, marcadorRival: null },
    });
    await cerrar(primero, 3, 1, alas('13:00'));
    expect(telegram.enviados).toEqual([]);

    await partidosSvc.reabrir(primero);
    // De noche también: editar no suena.
    await cerrar(primero, 3, 2, alas('22:00'));
    expect(para(papa.chat)).toHaveLength(1);
    expect(para(papa.chat)[0]).toMatchObject({ fueEdicion: true, mensajeId });
    expect(para(papa.chat)[0].respuesta.soloEditar).toBe(true);
    expect(textos(papa.chat)[0]).toMatch(
      /^⚽ Semillas 3–2 [\s\S]+\nEl entrenador corrigió este partido\.$/,
    );
    expect(await listar(papa.token)).toMatchObject({ avisos: [{ nuevo: false }] });
    expect(await guardados()).toHaveLength(3);
  });

  it('si termina de noche espera a las 8 a. m., y dos hermanos van en un mensaje', async () => {
    await vincular(sara, papa.id);
    const nocturno = await nuevoPartido('Real Suba');
    await app
      .get(TiemposService)
      .iniciarEnVivo(nocturno, adminId, [tomas.jugadorId, sara.jugadorId]);
    await evento(nocturno, 'recuperacion', tomas.jugadorId);
    await evento(nocturno, 'gol', sara.jugadorId);
    await cerrar(nocturno, 1, 0, alas('21:40'));
    expect(telegram.enviados).toEqual([]);
    expect(await svc.enviarPendientes(alas('23:00'))).toBe(0);
    expect(await sinVer(papa.token)).toBe(1);

    const manana = alas('08:00', sumarDias(dia, 1));
    // Dos corridas a la vez: sale uno solo.
    await Promise.all([svc.enviarPendientes(manana), svc.enviarPendientes(manana)]);
    expect(para(papa.chat)).toHaveLength(1);
    expect(textos(papa.chat)[0]).toMatch(
      /^⚽ Anoche: Semillas 1–0 Real Suba\nSara: 1 gol\.\nTomás: 1 recuperación\./,
    );
    expect(textos(mamaDeMateo.chat)).toEqual([`⚽ Anoche: Semillas 1–0 Real Suba${INVITA}`]);
  });

  describe('el resumen de las 7 p. m.', () => {
    const lasSiete = alas('19:00');

    beforeAll(async () => {
      // Para que quede un solo hijo, como la mayoría.
      await db.db
        .delete(acudientesContacto)
        .where(eq(acudientesContacto.personaId, sara.personaId));
      await subirFoto(primero, adminId, alas('14:00'), [tomas.personaId]);
      await subirFoto(primero, adminId, alas('14:01'), []);
      await subirFoto(primero, papa.id, alas('14:02'), [], tomas.jugadorId);
      // De otro día.
      await subirFoto(primero, adminId, alas('18:00', sumarDias(dia, -1)), []);
      const [deTomas] = await db.db
        .select({ id: publicaciones.id })
        .from(publicaciones)
        .where(
          sql`${publicaciones.partidoId} = ${primero} and ${publicaciones.jugadorId} = ${tomas.jugadorId}`,
        );
      await db.db.insert(reacciones).values(
        [
          { usuarioId: mamaDeMateo.id },
          { usuarioId: adminId },
          { usuarioId: papa.id },
          { personaId: tomas.personaId },
          { personaId: mateo.personaId },
        ].map((autor) => ({
          publicacionId: deTomas.id,
          tipo: 'aplauso' as const,
          creadoEn: alas('15:00'),
          ...autor,
        })),
      );
    });

    it('antes de las 7 no hay nada; a las 7 va todo en un mensaje', async () => {
      telegram.limpiar();
      expect(await svc.crearDelDia(alas('18:59'))).toBe(0);
      // Papá: fotos y reacciones. Tomás: igual. La mamá de Mateo: las fotos.
      expect(await svc.crearDelDia(lasSiete)).toBe(5);
      await svc.enviarPendientes(lasSiete);

      expect(textos(papa.chat)).toHaveLength(1);
      const [titulo, linea1, linea2] = textos(papa.chat)[0].split('\n');
      expect([titulo, linea1]).toEqual([
        'Lo de hoy en el muro',
        '📷 2 fotos nuevas contra Deportivo Norte. Tomás sale en 1.',
      ]);
      // Ni él ni Tomás cuentan.
      expect(linea2).toMatch(/^👏 3 personas reaccionaron a lo de Tomás: /);
      for (const nombre of ['Familia de Mateo S.', 'Andrés Polo', 'Mateo S.']) {
        expect(linea2).toContain(nombre);
      }
      expect(textos(mamaDeMateo.chat)).toEqual([
        'Lo de hoy en el muro\n📷 3 fotos nuevas contra Deportivo Norte.',
      ]);
      expect(para(papa.chat)[0].respuesta.botones?.[0]).toMatchObject({
        texto: 'Abrir el muro',
        url: `https://panel.prueba/familia/muro/${tomas.personaId}/${equipoId}`,
      });
    });

    it('repetirlo no crea ni manda nada, aunque haya algo nuevo de ese día', async () => {
      telegram.limpiar();
      await subirFoto(primero, adminId, alas('18:30'), []);
      expect(await svc.crearDelDia(alas('20:00'))).toBe(0);
      expect(await svc.enviarPendientes(alas('20:00'))).toBe(0);
    });

    it('al niño no le dice quién reaccionó', async () => {
      const { avisos: suyos } = await listar(tokenNino, 'jugador');
      const deReacciones = suyos.find((a) => a.tipo === 'reacciones');
      expect(deReacciones).toMatchObject({
        // Para él, su papá sí cuenta.
        titulo: '4 personas reaccionaron a lo tuyo',
        texto: 'Mira qué emoji pusieron.',
        destino: { jugadorId: tomas.jugadorId, partidoId: null },
      });
      expect(JSON.stringify(suyos)).not.toMatch(/Polo|Mateo/);
    });

    it('los permisos se aplican al leer: con el muro apagado, solo lo suyo y sin nombres', async () => {
      await autorizar(tomas, papa.id, false);
      const { avisos: suyos, sinMuro } = await listar(papa.token);
      expect(sinMuro).toEqual([{ personaId: tomas.personaId, nombre: 'Tomás' }]);
      // Ninguna foto del día es de su familia, salvo la que subió él mismo.
      expect(suyos.some((a) => a.tipo === 'fotos')).toBe(false);
      const deReacciones = suyos.find((a) => a.tipo === 'reacciones');
      expect(deReacciones?.titulo).toBe('3 personas reaccionaron a lo de Tomás');
      expect(deReacciones?.texto).toBe('');
      await autorizar(tomas, papa.id, true);
    });
  });

  describe('lo que cada quien quiere recibir', () => {
    it('apaga los de Telegram por separado y en Yako quedan igual', async () => {
      const ruta = '/familia/avisos/ajustes';
      expect((await pedir('get', ruta, papa.token).expect(200)).body).toEqual({
        telegram: { conectado: true },
        partido: true,
        dia: true,
        cobros: true,
        comunicados: true,
        whatsapp: {
          disponible: false,
          conectado: false,
          activo: false,
          partido: true,
          cobros: true,
          comunicados: true,
          anuncios: false,
          hayAnuncios: false,
        },
      });
      await pedir('put', ruta, papa.token, { partido: false }).expect(400);
      await pedir('put', ruta, papa.token, { partido: false, dia: true }).expect(200);
      const antes = (await listar(papa.token)).avisos.length;

      await cerrar(await nuevoPartido('Club Andes'), 0, 0, alas('16:00'));
      expect(textos(papa.chat)).toEqual([]);
      expect(textos(mamaDeMateo.chat)).toHaveLength(1);
      expect((await listar(papa.token)).avisos).toHaveLength(antes + 1);
      await pedir('put', ruta, papa.token, { partido: true, dia: true }).expect(200);
    });

    it('sin Telegram o con la cuenta bloqueada no se le escribe', async () => {
      await db.db.delete(identidadesUsuario).where(eq(identidadesUsuario.usuarioId, papa.id));
      await db.db
        .insert(comunidadBloqueosGraves)
        .values({ usuarioId: mamaDeMateo.id, academiaId, motivo: 'prueba' });
      await cerrar(await nuevoPartido('Halcones'), 1, 2, alas('17:00'));
      expect(telegram.enviados).toEqual([]);
      expect(
        (await pedir('get', '/familia/avisos/ajustes', papa.token).expect(200)).body,
      ).toMatchObject({ telegram: { conectado: false } });
      await db.db
        .delete(comunidadBloqueosGraves)
        .where(eq(comunidadBloqueosGraves.usuarioId, mamaDeMateo.id));
    });
  });

  it('si Telegram falla se reintenta tres veces y no más', async () => {
    const falla = jest.spyOn(telegram, 'enviar').mockRejectedValue(new Error('403'));
    await cerrar(await nuevoPartido('Tigres'), 1, 1, alas('10:00'));
    for (const hora of ['11:00', '12:00', '13:00', '14:00']) {
      await svc.enviarPendientes(alas(hora));
    }
    expect(falla).toHaveBeenCalledTimes(3);
    falla.mockRestore();
  });

  it('cada cara ve solo lo suyo, y la academia no entra', async () => {
    const admin = (await app.get(SesionesService).crear(adminId, 'academia', 'test')).token;
    await pedir('get', '/familia/avisos', admin).expect(403);
    await pedir('get', '/familia/avisos', tokenNino).expect(401);
    await pedir('get', '/jugador/avisos', papa.token).expect(401);
    // El aviso de otro no sirve de página.
    const ajeno = (await listar(mamaDeMateo.token)).avisos.at(-1);
    const { avisos: suyos } = (
      await pedir('get', `/familia/avisos?antesDe=${ajeno?.id}`, papa.token).expect(200)
    ).body as Lista;
    expect(suyos.every((a) => a.destino.personaId === tomas.personaId)).toBe(true);
  });

  it('cada familia recibe la invitación que le toca según el muro y si puede subir', async () => {
    const jugar = async (rival: string) => {
      const id = await nuevoPartido(rival);
      await cerrar(id, 1, 0, alas('12:30'));
      return id;
    };
    const botones = (chat: string) =>
      (para(chat)[0].respuesta.botones ?? []).map((b) => [b.texto, b.url?.split('/muro/')[1]]);

    await db.db
      .insert(identidadesUsuario)
      .values({ usuarioId: papa.id, canal: 'telegram', canalUserId: papa.chat });
    const contactoDeSara = and(
      eq(acudientesContacto.personaId, sara.personaId),
      eq(acudientesContacto.usuarioId, papa.id),
    );
    await db.db.delete(acudientesContacto).where(contactoDeSara);
    await vincular(sara, papa.id);

    // Con un hijo autorizado y otro no, entra por el que sí.
    await autorizar(tomas, papa.id, false);
    await autorizar(sara, papa.id, true);
    let id = await jugar('Mixto FC');
    expect(textos(papa.chat)[0].endsWith(INVITA)).toBe(true);
    expect(botones(papa.chat)).toEqual([
      ['Subir fotos', `${sara.personaId}/${equipoId}/partidos/${id}/subir`],
      ['Ver el partido', `${sara.personaId}/${equipoId}/partidos/${id}`],
    ]);

    // Si dijo que no, no se le insiste.
    await autorizar(sara, papa.id, false);
    await jugar('Rechazo FC');
    expect(textos(papa.chat)).toEqual(['⚽ Semillas 1–0 Rechazo FC']);
    expect(botones(papa.chat)).toHaveLength(1);

    // Si no ha respondido, se le invita a autorizarlo.
    const muroDe = (personaId: string) =>
      and(
        eq(autorizacionesAcudiente.personaId, personaId),
        eq(autorizacionesAcudiente.tipo, 'muro_equipo'),
      );
    await db.db.delete(autorizacionesAcudiente).where(muroDe(tomas.personaId));
    const falta = await jugar('Pendiente FC');
    expect(textos(papa.chat)).toEqual([
      '⚽ Semillas 1–0 Pendiente FC\n\nAutoriza el muro para ver el resumen del equipo y subir fotos.',
    ]);
    expect(botones(papa.chat)).toHaveLength(1);

    // Que solo cambie el permiso no toca el mensaje que ya tiene.
    await autorizar(tomas, papa.id, true);
    await partidosSvc.reabrir(falta);
    await cerrar(falta, 1, 0, alas('13:00'));
    expect(telegram.enviados).toEqual([]);
    // Si el marcador cambió, sale corregido y con lo que hoy puede hacer.
    await partidosSvc.reabrir(falta);
    await cerrar(falta, 2, 0, alas('13:10'));
    expect(para(papa.chat)[0].fueEdicion).toBe(true);
    expect(textos(papa.chat)[0]).toBe(
      `⚽ Semillas 2–0 Pendiente FC${INVITA}\nEl entrenador corrigió este partido.`,
    );
    expect(botones(papa.chat)).toHaveLength(2);

    // Suspendido o con la academia en solo lectura, sabe del muro pero no se le pide subir.
    const impedir = jest
      .spyOn(app.get(ComunidadFotosService), 'impedimentoParaSubir')
      .mockResolvedValue('Suspendido');
    id = await jugar('Suspendido FC');
    impedir.mockRestore();
    expect(textos(papa.chat)).toEqual([
      '⚽ Semillas 1–0 Suspendido FC\n\nEl resumen ya está en el muro del equipo.',
    ]);
    expect(botones(papa.chat)).toEqual([
      ['Ver el partido', `${tomas.personaId}/${equipoId}/partidos/${id}`],
    ]);
    await db.db.delete(acudientesContacto).where(contactoDeSara);
    await db.db.delete(identidadesUsuario).where(eq(identidadesUsuario.usuarioId, papa.id));
  });

  it('quien deja de ser acudiente deja de verlos', async () => {
    await db.db.delete(acudientesContacto).where(eq(acudientesContacto.personaId, mateo.personaId));
    expect((await listar(mamaDeMateo.token)).avisos).toEqual([]);
    expect(await sinVer(mamaDeMateo.token)).toBe(0);
  });

  it('la tarea de cada hora los corre', async () => {
    const { resultados, fallidas } = await app.get(TareasDiarias).correrCadaHora(new Date());
    expect(Object.keys(resultados)).toEqual([
      'solicitudes_sitio',
      'avisos_equipos_familia',
      'avisos_staff',
      'avisos_staff_por_telegram',
      'avisos_del_dia',
      'avisos_por_telegram',
      'avisos_por_whatsapp',
      'avisos_navegador',
    ]);
    expect(fallidas).toEqual([]);
  });

  it('a los 90 días se borran, y los partidos y las fotos siguen', async () => {
    const contar = async () =>
      (
        await db.db.execute<{ p: number; f: number }>(sql`
          select (select count(*)::int from partidos where equipo_id = ${equipoId}) p,
            (select count(*)::int from fotos where equipo_id = ${equipoId}) f`)
      )[0];
    const antes = await contar();
    await svc.borrarVencidos(new Date(Date.now() + 80 * 86_400_000));
    expect((await guardados()).length).toBeGreaterThan(0);
    await svc.borrarVencidos(new Date(Date.now() + 95 * 86_400_000));
    expect(await guardados()).toEqual([]);
    expect(await contar()).toEqual(antes);
  });
});
