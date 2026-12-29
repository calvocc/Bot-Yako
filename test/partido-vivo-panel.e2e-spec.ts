import { randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { AvisosStaffService } from '../src/api/avisos-staff.service';
import { AvisosService } from '../src/api/avisos.service';
import type { EstadoPartidoPanel, NuevoEventoVivo } from '../src/api/partido-vivo.service';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { FakeChannelAdapter } from '../src/channels/testing/fake.adapter';
import { TypedConfigService } from '../src/config/config.service';
import { DbService } from '../src/db/db.service';
import {
  academias,
  acudientesContacto,
  avisosStaff,
  comunidadBloqueosGraves,
  identidadesUsuario,
  insigniasLogros,
  jugadores,
  partidoColaboradores,
  partidos,
  partidoTiempos,
  usuarios,
  usuariosEquipos,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { ColaEventosEnVivoService } from '../src/eventos/cola-eventos-vivo.service';
import { EventosService } from '../src/eventos/eventos.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { AlineacionService } from '../src/partidos/alineacion.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import { RegistroInterprete } from '../src/partidos/pedido-partido';
import { TiemposService } from '../src/partidos/tiempos.service';
import { AutorizacionesService } from '../src/retencion/autorizaciones.service';

/** El partido en vivo desde el panel: el entrenador y los acudientes que escoge. */
describe('Partido en vivo desde el panel (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const telegram = new FakeChannelAdapter('telegram');
  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  const hoy = hoyLocal();
  const usuariosCreados: string[] = [];
  const persona = () => ({ id: '', token: '', chat: `pv-${randomUUID()}` });
  const directora = persona();
  const profe = persona();
  const diana = persona(); // mamá de Tomás
  const raul = persona(); // papá de Tomás
  const elena = persona(); // mamá de Samuel, no escogida
  const otra = persona(); // mamá en otro equipo
  let academiaId: string;
  let equipoId: string;
  let otroEquipoId: string;
  let tomas: { id: string; personaId: string };
  let samuel: { id: string; personaId: string };
  let ivan: { id: string; personaId: string };

  type Quien = typeof diana;
  const pedir = (
    quien: Quien,
    metodo: 'get' | 'post' | 'put' | 'patch' | 'delete',
    ruta: string,
    cuerpo?: object,
  ) =>
    request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${quien.token}`)
      .send(cuerpo);
  const vivo = async (
    quien: Quien,
    metodo: 'get' | 'post' | 'put' | 'patch' | 'delete',
    partidoId: string,
    ruta = '',
    cuerpo?: object,
  ) =>
    (await pedir(quien, metodo, `/partidos/${partidoId}/vivo${ruta}`, cuerpo).expect(200))
      .body as EstadoPartidoPanel;
  const evento = (dato: Partial<NuevoEventoVivo>): NuevoEventoVivo => ({
    id: randomUUID(),
    tipo: 'gol',
    equipoOrigen: 'propio',
    ...dato,
  });
  const anotar = async (quien: Quien, partidoId: string, dato: Partial<NuevoEventoVivo>) =>
    (await pedir(quien, 'post', `/partidos/${partidoId}/vivo/eventos`, evento(dato)).expect(200))
      .body as {
      resultado: string;
      reciente?: { id: string };
      estado: EstadoPartidoPanel;
    };
  const crear = async (rival: string, fecha = hoy) =>
    (
      (
        await pedir(profe, 'post', `/equipos/${equipoId}/partidos`, {
          rival,
          fecha,
          tiempos: 2,
          minutos: 25,
        }).expect(201)
      ).body as { id: string }
    ).id;
  const escoger = (quien: Quien, partidoId?: string) =>
    pedir(profe, 'post', `/equipos/${equipoId}/colaboradores`, {
      usuarioId: quien.id,
      partidoId,
    }).expect(204);
  const empezar = async (quien: Quien, partidoId: string) => {
    await vivo(quien, 'put', partidoId, '/titulares', { jugadorIds: [tomas.id, samuel.id] });
    return vivo(quien, 'post', partidoId, '/iniciar');
  };
  /** Como si el tiempo hubiera empezado hace tantos minutos. */
  const adelantar = (partidoId: string, minutos: number) =>
    db.db
      .update(partidoTiempos)
      .set({ iniciadoEn: new Date(Date.now() - minutos * 60_000) })
      .where(and(eq(partidoTiempos.partidoId, partidoId), isNull(partidoTiempos.finalizadoEn)));
  const insignias = async (jugadorId: string) =>
    (
      await db.db
        .select({ logro: insigniasLogros.logro })
        .from(insigniasLogros)
        .where(
          and(
            eq(insigniasLogros.jugadorId, jugadorId),
            like(insigniasLogros.logro, 'familia_colaboradora%'),
          ),
        )
    ).map((l) => l.logro);
  const quitarDeLaLista = () =>
    db.db.delete(partidoColaboradores).where(eq(partidoColaboradores.equipoId, equipoId));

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

    const conectar = async (p: Quien, nombre: string, cara: 'academia' | 'familia') => {
      const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
      usuariosCreados.push(u.id);
      p.id = u.id;
      p.token = (await app.get(SesionesService).crear(u.id, cara, 'test')).token;
      await db.db
        .insert(identidadesUsuario)
        .values({ usuarioId: u.id, canal: 'telegram', canalUserId: p.chat });
    };
    await conectar(directora, 'Marta Ruiz', 'academia');
    await conectar(profe, 'Andrés Polo', 'academia');
    await conectar(diana, 'Diana Rojas', 'familia');
    await conectar(raul, 'Raúl Herrera', 'familia');
    await conectar(elena, 'Elena Díaz', 'familia');
    await conectar(otra, 'Otra Mamá', 'familia');

    academiaId = (await app.get(AcademiasService).crear('Panel en vivo')).id;
    const equiposSvc = app.get(EquiposService);
    equipoId = (await equiposSvc.crear(academiaId, 'Cóndores', formato, directora.id)).id;
    otroEquipoId = (await equiposSvc.crear(academiaId, 'Pumas', formato, directora.id)).id;
    await db.db
      .insert(usuariosEquipos)
      .values({ usuarioId: profe.id, equipoId, rol: 'editor' })
      .onConflictDoNothing();

    const nuevoNino = async (equipo: string, nombre: string, dorsal: number) => {
      const { id } = await app.get(JugadoresService).crear(equipo, nombre, dorsal);
      const [j] = await db.db
        .select({ personaId: jugadores.personaId })
        .from(jugadores)
        .where(eq(jugadores.id, id));
      return { id, personaId: j.personaId as string };
    };
    tomas = await nuevoNino(equipoId, 'Tomás Herrera', 7);
    samuel = await nuevoNino(equipoId, 'Samuel Díaz', 10);
    ivan = await nuevoNino(equipoId, 'Iván Mora', 4);
    const ajeno = await nuevoNino(otroEquipoId, 'Leo Páez', 9);
    let celulares = 0;
    const contacto = (de: { personaId: string }, quien: Quien, nombre: string) => ({
      personaId: de.personaId,
      usuarioId: quien.id,
      nombre,
      celular: `300${String(++celulares).padStart(7, '0')}`,
      parentesco: 'otro',
    });
    await db.db
      .insert(acudientesContacto)
      .values([
        contacto(tomas, diana, 'Diana Rojas'),
        contacto(tomas, raul, 'Raúl Herrera'),
        contacto(samuel, elena, 'Elena Díaz'),
        contacto(ajeno, otra, 'Otra Mamá'),
      ]);
  });

  afterEach(async () => {
    await app.get(AvisosService).terminarEnvios();
    await app.get(AvisosStaffService).terminarEnvios();
    telegram.limpiar();
  });

  afterAll(async () => {
    await db.db.delete(academias).where(eq(academias.id, academiaId));
    await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    await app.close();
  });

  it('crea el partido con su competencia, y lee la frase sin guardar nada', async () => {
    const base = `/equipos/${equipoId}`;
    const creado = await pedir(profe, 'post', `${base}/partidos`, {
      rival: ' Halcones\u200b ',
      fecha: hoy,
      competenciaNueva: 'Copa Andina',
      tiempos: 2,
      minutos: 20,
    }).expect(201);
    const estado = await vivo(profe, 'get', (creado.body as { id: string }).id);
    expect(estado).toMatchObject({
      rival: 'Halcones',
      competencia: 'Copa Andina',
      formato: { tiempos: 2, minutos: 20 },
      estado: 'pendiente',
      modo: null,
      puede: { escoger: true, reabrir: false },
    });

    const leer = jest.spyOn(app.get(RegistroInterprete), 'interpretar').mockResolvedValue({
      tipo: 'leido',
      partido: { rival: 'Lobos', fecha: 'hoy', yaSeJugo: false, competencia: 'andina', tiempos: 3 },
    });
    const leido = await pedir(profe, 'post', `${base}/nuevo-partido/leer`, {
      texto: 'hoy contra Lobos, andina, 3 tiempos',
    }).expect(200);
    expect(leido.body).toMatchObject({
      rival: 'Lobos',
      fecha: hoy,
      competencia: 'Copa Andina',
      tiempos: 3,
      minutos: null,
    });
    leer.mockRestore();

    const formulario = await pedir(profe, 'get', `${base}/nuevo-partido`).expect(200);
    expect(formulario.body).toMatchObject({
      formato: { tiempos: 2, minutos: 25 },
      competencias: [{ nombre: 'Copa Andina' }],
    });
    for (const mal of [
      { rival: ' ', fecha: hoy, tiempos: 2, minutos: 25 },
      { rival: 'X', fecha: '2026-02-31', tiempos: 2, minutos: 25 },
      { rival: 'X', fecha: hoy, tiempos: 9, minutos: 25 },
      { rival: 'X', fecha: hoy, tiempos: 2, minutos: 25, competenciaId: randomUUID() },
    ]) {
      await pedir(profe, 'post', `${base}/partidos`, mal).expect(400);
    }
    await pedir(profe, 'post', `/equipos/${otroEquipoId}/partidos`, {
      rival: 'X',
      fecha: hoy,
      tiempos: 2,
      minutos: 25,
    }).expect(404);
  });

  it('un partido completo deja lo mismo que por el bot', async () => {
    const porPanel = await crear('Tigres');
    await pedir(profe, 'post', `/partidos/${porPanel}/vivo/iniciar`).expect(409);
    expect((await empezar(profe, porPanel)).tiempo).toEqual({ actual: 1, estado: 'en_curso' });
    await anotar(profe, porPanel, { jugadorId: tomas.id });
    await anotar(profe, porPanel, { tipo: 'asistencia', jugadorId: samuel.id });
    await anotar(profe, porPanel, { equipoOrigen: 'rival' });
    await anotar(profe, porPanel, {
      tipo: 'cambio',
      jugadorId: samuel.id,
      jugadorEntraId: ivan.id,
    });
    await vivo(profe, 'post', porPanel, '/tiempos/fin', { numero: 1 });
    // Otra persona lo toca a la vez: no salta otro tiempo.
    await vivo(profe, 'post', porPanel, '/tiempos/fin', { numero: 1 });
    await vivo(profe, 'post', porPanel, '/tiempos', { numero: 2 });
    const segundo = await vivo(profe, 'post', porPanel, '/tiempos', { numero: 2 });
    expect(segundo.tiempo).toEqual({ actual: 2, estado: 'en_curso' });
    await anotar(profe, porPanel, { tipo: 'autogol', equipoOrigen: 'rival' });
    const cerrado = await vivo(profe, 'post', porPanel, '/cerrar', { propio: 2, rival: 1 });
    expect(cerrado).toMatchObject({
      estado: 'cerrado',
      marcador: { propio: 2, rival: 1 },
      cierre: { nombre: 'Andrés Polo', soyYo: true },
      registraron: [{ nombre: 'Andrés Polo', eventos: 5 }],
    });

    const partidosSvc = app.get(PartidosService);
    const eventosSvc = app.get(EventosService);
    const tiemposSvc = app.get(TiemposService);
    const porBot = (
      await partidosSvc.crear({
        equipoId,
        rival: 'Tigres',
        fecha: hoy,
        formato,
        creadoPor: profe.id,
      })
    ).id;
    const reg = (tipo: NuevoEventoVivo['tipo'], extra: object = {}) =>
      eventosSvc.registrar({
        partidoId: porBot,
        tipo,
        equipoOrigen: 'propio',
        reportadoPor: profe.id,
        ...extra,
      });
    await tiemposSvc.iniciarEnVivo(porBot, profe.id, [tomas.id, samuel.id]);
    await reg('gol', { jugadorId: tomas.id });
    await reg('asistencia', { jugadorId: samuel.id });
    await reg('gol', { equipoOrigen: 'rival' });
    await reg('cambio', { jugadorId: samuel.id, jugadorEntraId: ivan.id });
    await tiemposSvc.finalizarTiempo(porBot, profe.id);
    await tiemposSvc.asegurarTiempoEnCurso(porBot, profe.id);
    await reg('autogol', { equipoOrigen: 'rival' });
    await partidosSvc.cerrar(porBot, profe.id, { propio: 2, rival: 1 });

    const huella = async (id: string) => ({
      eventos: (await eventosSvc.delPartido(id)).map((e) => [
        e.tipo,
        e.equipoOrigen,
        e.jugadorId,
        e.jugadorEntraId,
        e.tiempo,
        e.minutoCalculado,
      ]),
      jugaron: (await app.get(AlineacionService).participantesDe(id)).sort(),
      partido: await db.db
        .select({
          modo: partidos.modoCarga,
          estado: partidos.estado,
          tiempo: partidos.tiempoActual,
          propio: partidos.marcadorPropio,
          rival: partidos.marcadorRival,
          propioFinal: partidos.marcadorPropioConfirmado,
        })
        .from(partidos)
        .where(eq(partidos.id, id)),
    });
    expect(await huella(porPanel)).toEqual(await huella(porBot));
  });

  it('avisa al escogido una vez, y él entra solo a ese partido', async () => {
    const mio = await crear('Halcones');
    const ajeno = await crear('Zorros');
    await pedir(diana, 'get', `/partidos/${mio}/vivo`).expect(404);
    await escoger(diana, mio);
    await escoger(diana, mio);
    await app.get(AvisosService).terminarEnvios();
    // De noche espera: a mediodía de mañana ya salió, a la hora que corra esto.
    await app.get(AvisosService).enviarPendientes(new Date(`${sumarDias(hoy, 1)}T12:00:00-05:00`));
    const mensajes = telegram.enviados.filter(
      (m) => m.destino.chatId === diana.chat && JSON.stringify(m).includes('escogieron'),
    );
    expect(mensajes).toHaveLength(1);
    expect(JSON.stringify(mensajes[0])).toContain(
      'Te escogieron para registrar Cóndores – Halcones',
    );
    expect(JSON.stringify(mensajes[0])).toContain(`/familia/partidos/${mio}/vivo`);

    const campana = await pedir(diana, 'get', '/familia/avisos').expect(200);
    expect(JSON.stringify(campana.body)).toContain('Te escogieron para registrar');
    const porHacer = await pedir(diana, 'get', '/familia/registrar').expect(200);
    expect(porHacer.body).toMatchObject({
      partidos: [{ partidoId: mio, rival: 'Halcones', equipoNombre: 'Cóndores' }],
      temporadas: [],
    });

    // Ve dorsal y nombre corto; sin permiso de esa familia, iniciales. Su hijo, siempre.
    const nombres = async () =>
      (await vivo(diana, 'get', mio)).jugadores.map((j) => j.nombre).sort();
    expect(await nombres()).toEqual(['I. M.', 'S. D.', 'Tomás H.']);
    await app.get(AutorizacionesService).actualizarParaUsuario({
      usuarioId: elena.id,
      personaId: samuel.personaId,
      autorizado: true,
      canal: 'panel',
      tipo: 'nombre_en_equipo',
    });
    expect(await nombres()).toEqual(['I. M.', 'Samuel D.', 'Tomás H.']);

    // Escogerlo no lo vuelve personal ni le abre nada más.
    await pedir(diana, 'get', `/partidos/${ajeno}/vivo`).expect(404);
    await pedir(diana, 'post', `/equipos/${equipoId}/partidos`, {
      rival: 'X',
      fecha: hoy,
      tiempos: 2,
      minutos: 25,
    }).expect(403);
    await pedir(diana, 'get', `/equipos/${equipoId}/colaboradores`).expect(403);
    await pedir(diana, 'post', `/equipos/${equipoId}/colaboradores`, {
      usuarioId: elena.id,
    }).expect(403);
    await pedir(diana, 'get', `/equipos/${equipoId}/jugadores`).expect(403);
    await pedir(elena, 'get', `/partidos/${mio}/vivo`).expect(404);
    await pedir(profe, 'post', `/equipos/${equipoId}/colaboradores`, {
      usuarioId: otra.id,
      partidoId: mio,
    }).expect(400);

    const lista = await pedir(
      profe,
      'get',
      `/equipos/${equipoId}/colaboradores?partidoId=${mio}`,
    ).expect(200);
    const { escogidos, candidatos } = lista.body as {
      escogidos: { id: string; nombre: string }[];
      candidatos: { nombre: string; hijos: string[] }[];
    };
    expect(escogidos).toMatchObject([
      { nombre: 'Diana Rojas', alcance: 'partido', noPuede: false },
    ]);
    expect(candidatos.map((c) => c.nombre)).toEqual(['Diana Rojas', 'Elena Díaz', 'Raúl Herrera']);
    await pedir(profe, 'delete', `/equipos/${equipoId}/colaboradores/${escogidos[0].id}`).expect(
      204,
    );
    await pedir(diana, 'get', `/partidos/${mio}/vivo`).expect(404);
    const despues = await pedir(diana, 'get', '/familia/avisos').expect(200);
    expect(JSON.stringify(despues.body)).not.toContain('Te escogieron para registrar');
  });

  it('el de la temporada entra a todos, y «No puedo» le avisa al entrenador', async () => {
    const uno = await crear('Lobos');
    const dos = await crear('Búhos', sumarDias(hoy, 1));
    await escoger(raul);
    await vivo(raul, 'get', uno);
    await vivo(raul, 'get', dos);

    await pedir(raul, 'post', `/familia/registrar/partidos/${uno}/no-puedo`).expect(204);
    await pedir(raul, 'post', `/familia/registrar/partidos/${uno}/no-puedo`).expect(204);
    await pedir(raul, 'get', `/partidos/${uno}/vivo`).expect(404);
    await vivo(raul, 'get', dos);
    const avisos = await pedir(profe, 'get', `/academias/${academiaId}/avisos`).expect(200);
    expect(JSON.stringify(avisos.body)).toContain('Raúl Herrera no puede registrar');
    expect(
      await db.db
        .select()
        .from(avisosStaff)
        .where(
          and(
            eq(avisosStaff.academiaId, academiaId),
            eq(avisosStaff.usuarioId, profe.id),
            eq(avisosStaff.tipo, 'colaborador_no_puede'),
          ),
        ),
    ).toHaveLength(1);

    // Lo vuelven a escoger para ese partido.
    await escoger(raul, uno);
    await vivo(raul, 'get', uno);
    await pedir(raul, 'post', `/familia/registrar/equipos/${equipoId}/no-puedo`).expect(204);
    await pedir(raul, 'get', `/partidos/${dos}/vivo`).expect(404);
    await vivo(raul, 'get', uno);
    await pedir(elena, 'post', `/familia/registrar/partidos/${uno}/no-puedo`).expect(404);
  });

  it('dos a la vez: pregunta si es el mismo, y reenviar no repite', async () => {
    const id = await crear('Osos');
    await escoger(diana, id);
    await empezar(profe, id);
    const gol = evento({ jugadorId: tomas.id });
    const ruta = `/partidos/${id}/vivo/eventos`;
    await Promise.all([
      pedir(diana, 'post', ruta, gol).expect(200),
      pedir(diana, 'post', ruta, gol).expect(200),
    ]);
    const otroGol = evento({ jugadorId: tomas.id });
    const pregunta = await pedir(profe, 'post', ruta, otroGol).expect(200);
    expect(pregunta.body).toMatchObject({
      resultado: 'posible_duplicado',
      reciente: { id: gol.id, registro: { nombre: 'Diana Rojas', soyYo: false } },
      estado: { marcador: { propio: 1, rival: 0 } },
    });
    const forzado = await pedir(profe, 'post', ruta, { ...otroGol, forzar: true }).expect(200);
    expect(forzado.body).toMatchObject({ estado: { marcador: { propio: 2, rival: 0 } } });

    // El bot ve lo del panel, y el panel lo del bot.
    await app.get(EventosService).registrar({
      partidoId: id,
      tipo: 'pase',
      equipoOrigen: 'propio',
      jugadorId: samuel.id,
      reportadoPor: directora.id,
    });
    expect((await vivo(diana, 'get', id)).eventos.map((e) => e.tipo)).toEqual([
      'gol',
      'gol',
      'pase',
    ]);
    const sinUno = await vivo(diana, 'delete', id, `/eventos/${otroGol.id}`);
    expect(sinUno.marcador).toEqual({ propio: 1, rival: 0 });
    // Llega otra vez lo que ya borraron: no revive.
    const reenvio = await pedir(profe, 'post', ruta, otroGol).expect(200);
    expect(reenvio.body).toMatchObject({
      resultado: 'registrado',
      estado: { marcador: { propio: 1, rival: 0 } },
    });
    const corregido = await vivo(diana, 'patch', id, `/eventos/${gol.id}`, {
      jugadorId: samuel.id,
    });
    expect(corregido.eventos[0].jugador?.id).toBe(samuel.id);

    for (const mal of [
      { tipo: 'pase' as const },
      { tipo: 'pase' as const, equipoOrigen: 'rival' as const },
      { jugadorId: randomUUID() },
      { tipo: 'cambio' as const, jugadorId: tomas.id, jugadorEntraId: tomas.id },
    ]) {
      await pedir(diana, 'post', ruta, evento(mal)).expect(400);
    }
    await pedir(
      diana,
      'post',
      ruta,
      evento({ tipo: 'cambio', jugadorId: ivan.id, jugadorEntraId: samuel.id }),
    ).expect(409);
  });

  it('lo que se tocó sin señal queda con su minuto, hasta media hora atrás', async () => {
    const id = await crear('Linces');
    await empezar(profe, id);
    await adelantar(id, 20);
    const { estado } = await anotar(profe, id, { jugadorId: tomas.id, haceSegundos: 600 });
    expect(estado.eventos[0]).toMatchObject({ tiempo: 1, minuto: 10 });
    // Más atrás que el pitazo: queda al comienzo.
    const antes = await anotar(profe, id, { jugadorId: samuel.id, haceSegundos: 90_000 });
    expect(antes.estado.eventos.map((e) => e.minuto).sort()).toEqual([0, 10]);
    // Se compara con lo que pasó en ese momento, no con lo último que llegó.
    const repetido = await anotar(profe, id, { jugadorId: tomas.id, haceSegundos: 590 });
    expect(repetido.resultado).toBe('posible_duplicado');
    await adelantar(id, 50);
    const viejo = await anotar(profe, id, {
      tipo: 'pase',
      jugadorId: tomas.id,
      haceSegundos: 90_000,
    });
    expect(viejo.estado.eventos.find((e) => e.tipo === 'pase')?.minuto).toBe(20);
  });

  it('después de jugado: sin reloj, y quien anotó queda como que jugó', async () => {
    const id = await crear('Ciervos', sumarDias(hoy, -1));
    await escoger(diana, id);
    await pedir(diana, 'post', `/partidos/${id}/vivo/eventos`, evento({})).expect(409);
    await vivo(diana, 'post', id, '/despues');
    await vivo(diana, 'patch', id, '/participantes', { agregar: [samuel.id, ivan.id], quitar: [] });
    const { estado } = await anotar(diana, id, { jugadorId: tomas.id });
    expect(estado).toMatchObject({ modo: 'post_partido', marcador: { propio: 1, rival: 0 } });
    expect(estado.jugadores.every((j) => j.jugo)).toBe(true);
    expect(estado.eventos[0]).toMatchObject({ tiempo: null, minuto: null });
    const menos = await vivo(diana, 'patch', id, '/participantes', {
      agregar: [],
      quitar: [ivan.id],
    });
    expect(menos.jugadores.find((j) => j.id === ivan.id)?.jugo).toBe(false);
  });

  it('cierran dos a la vez una sola vez, y la insignia sigue lo que quedó registrado', async () => {
    await quitarDeLaLista();
    await db.db.delete(partidos).where(eq(partidos.equipoId, equipoId));
    const id = await crear('Halcones');
    await escoger(diana, id);
    await escoger(raul, id);
    await empezar(diana, id);
    await anotar(diana, id, { jugadorId: tomas.id });
    await anotar(raul, id, { tipo: 'pase', jugadorId: samuel.id });
    expect(await insignias(tomas.id)).toEqual([]);
    const [a, b] = await Promise.all([
      vivo(diana, 'post', id, '/cerrar', { propio: 1, rival: 0 }),
      vivo(raul, 'post', id, '/cerrar', { propio: 5, rival: 0 }),
    ]);
    expect(a.marcador).toEqual(b.marcador);
    expect(await insignias(tomas.id)).toEqual(['familia_colaboradora_1']);
    expect(await insignias(samuel.id)).toEqual([]);
    const suya = await pedir(diana, 'get', `/familia/hijos/${tomas.personaId}/insignias`);
    expect((suya.body as { equipos: object[] }).equipos).toEqual([
      expect.objectContaining({ equipoId, partidosFamilia: 1 }),
    ]);

    // La familia no reabre; el entrenador sí, porque lo cerró un acudiente.
    await pedir(diana, 'post', `/partidos/${id}/vivo/reabrir`).expect(403);
    await pedir(diana, 'post', `/partidos/${id}/vivo/eventos`, evento({})).expect(409);
    expect((await vivo(profe, 'get', id)).puede.reabrir).toBe(true);
    const abierto = await vivo(profe, 'post', id, '/reabrir');
    expect(abierto.estado).toBe('en_progreso');
    for (const e of abierto.eventos) await vivo(profe, 'delete', id, `/eventos/${e.id}`);
    await vivo(profe, 'post', id, '/cerrar', { propio: 0, rival: 0 });
    expect(await insignias(tomas.id)).toEqual([]);

    // Este lo cerró el entrenador: lo reabre solo el director.
    await pedir(profe, 'post', `/partidos/${id}/vivo/reabrir`).expect(403);
    expect((await vivo(directora, 'post', id, '/reabrir')).estado).toBe('en_progreso');

    // Lo que registró antes de que lo quitaran sigue contando.
    await anotar(diana, id, { jugadorId: tomas.id });
    await db.db
      .update(partidoColaboradores)
      .set({ retiradoEn: new Date() })
      .where(eq(partidoColaboradores.partidoId, id));
    await vivo(profe, 'post', id, '/cerrar', { propio: 1, rival: 0 });
    expect(await insignias(tomas.id)).toEqual(['familia_colaboradora_1']);
  });

  it('no anota a quien está en la banca, ni saca dos veces al mismo', async () => {
    const id = await crear('Pumas');
    await empezar(profe, id);
    await adelantar(id, 20);
    const ruta = `/partidos/${id}/vivo/eventos`;
    const { estado } = await anotar(profe, id, { tipo: 'pase', jugadorId: tomas.id });
    await pedir(profe, 'post', ruta, evento({ jugadorId: ivan.id })).expect(409);
    await pedir(profe, 'patch', `${ruta}/${estado.eventos[0].id}`, { jugadorId: ivan.id }).expect(
      409,
    );
    const cambio = { tipo: 'cambio' as const, jugadorId: samuel.id, jugadorEntraId: ivan.id };
    const estados = await Promise.all(
      [tomas.id, samuel.id].map(
        async (sale) =>
          (
            await pedir(
              profe,
              'post',
              ruta,
              evento({ ...cambio, jugadorId: sale, haceSegundos: 300, forzar: true }),
            )
          ).status,
      ),
    );
    // Los dos meten a Iván: entra uno solo.
    expect(estados.sort()).toEqual([200, 409]);
    await anotar(profe, id, { jugadorId: ivan.id });
    // Lo de antes de que entrara no puede ser suyo.
    await pedir(
      profe,
      'post',
      ruta,
      evento({ tipo: 'regate', jugadorId: ivan.id, haceSegundos: 900 }),
    ).expect(409);
  });

  it('con los titulares ya en juego, escogerlos otra vez no los cambia', async () => {
    const id = await crear('Cuervos');
    await Promise.all(
      [profe, directora].map((q) =>
        pedir(q, 'put', `/partidos/${id}/vivo/titulares`, {
          jugadorIds: [tomas.id, samuel.id],
        }).expect(200),
      ),
    );
    await vivo(profe, 'post', id, '/iniciar');
    await pedir(profe, 'put', `/partidos/${id}/vivo/titulares`, { jugadorIds: [ivan.id] }).expect(
      409,
    );
    const { jugadores: todos } = await vivo(profe, 'get', id);
    expect(todos.filter((j) => j.enCancha)).toHaveLength(2);
  });

  it('sin reloj pregunta por lo que otra persona ya anotó, y corregir limpia quién jugó', async () => {
    const id = await crear('Gansos', sumarDias(hoy, -1));
    await escoger(diana, id);
    await vivo(profe, 'post', id, '/despues');
    const mio = evento({ jugadorId: ivan.id });
    await pedir(profe, 'post', `/partidos/${id}/vivo/eventos`, mio).expect(200);
    const igual = evento({ jugadorId: ivan.id });
    const pregunta = await anotar(diana, id, igual);
    expect(pregunta).toMatchObject({ resultado: 'posible_duplicado', reciente: { id: mio.id } });
    expect(pregunta.estado.marcador.propio).toBe(1);
    // Él mismo sí puede repetir: fueron dos.
    const jugo = (e: EstadoPartidoPanel) =>
      e.jugadores
        .filter((j) => j.jugo)
        .map((j) => j.id)
        .sort();
    const otro = await anotar(profe, id, { jugadorId: ivan.id });
    expect(otro.resultado).toBe('registrado');
    await vivo(profe, 'delete', id, `/eventos/${mio.id}`);
    expect(jugo(await vivo(profe, 'get', id))).toEqual([ivan.id]);
    const segundo = otro.estado.eventos[1].id;
    const cambiado = await vivo(profe, 'patch', id, `/eventos/${segundo}`, {
      jugadorId: tomas.id,
    });
    expect(jugo(cambiado)).toEqual([tomas.id]);
    expect(jugo(await vivo(profe, 'delete', id, `/eventos/${segundo}`))).toEqual([]);
    // Al que marcaron a mano no se le quita.
    await vivo(profe, 'patch', id, '/participantes', { agregar: [samuel.id], quitar: [] });
    const gol = await anotar(profe, id, { jugadorId: samuel.id });
    expect(jugo(await vivo(profe, 'delete', id, `/eventos/${gol.estado.eventos[0].id}`))).toEqual([
      samuel.id,
    ]);
  });

  it('un tiempo que nadie terminó queda con lo que duraba', async () => {
    const id = await crear('Tucanes');
    await empezar(profe, id);
    await adelantar(id, 26 * 60);
    await db.db
      .update(partidos)
      .set({ tiempoIniciadoEn: new Date(Date.now() - 26 * 3_600_000) })
      .where(eq(partidos.id, id));
    const { estado } = await anotar(profe, id, { jugadorId: tomas.id });
    expect(estado.tiempo).toEqual({ actual: 1, estado: 'finalizado' });
    expect(estado.eventos[0]).toMatchObject({ tiempo: 1, minuto: 25 });
  });

  it('no cierra con un marcador que ya cambió', async () => {
    const id = await crear('Garzas');
    await empezar(profe, id);
    await anotar(directora, id, { jugadorId: tomas.id });
    const cuerpo = { propio: 0, rival: 0, vistoPropio: 0, vistoRival: 0 };
    await pedir(profe, 'post', `/partidos/${id}/vivo/cerrar`, cuerpo).expect(409);
    const bien = await vivo(profe, 'post', id, '/cerrar', {
      propio: 1,
      rival: 2,
      vistoPropio: 1,
      vistoRival: 0,
    });
    expect(bien.marcador).toEqual({ propio: 1, rival: 2 });
  });

  it('el bot pregunta por lo que se acaba de anotar en el panel', async () => {
    const id = await crear('Halcones');
    await empezar(profe, id);
    const gol = evento({ equipoOrigen: 'rival' });
    await pedir(profe, 'post', `/partidos/${id}/vivo/eventos`, gol).expect(200);
    const partido = await app.get(PartidosService).obtener(id);
    const bot = await app.get(ColaEventosEnVivoService).registrarOptimista({
      solicitud: {
        partidoId: id,
        tipo: 'gol',
        equipoOrigen: 'rival',
        reportadoPor: directora.id,
      },
      estado: { partido, tiempos: [] },
    } as unknown as Parameters<ColaEventosEnVivoService['registrarOptimista']>[0]);
    expect(bot).toMatchObject({ tipo: 'posible_duplicado', reciente: { id: gol.id } });
  });

  it('la temporada es la del partido, y el permiso de un partido sigue a su fecha', async () => {
    await quitarDeLaLista();
    const otroAnio = `${Number(hoy.slice(0, 4)) + 1}-01-15`;
    const base = `/equipos/${equipoId}/colaboradores`;
    const enero = await crear('Patos', otroAnio);
    await pedir(profe, 'post', base, {
      usuarioId: raul.id,
      partidoId: enero,
      todaLaTemporada: true,
    }).expect(204);
    await vivo(raul, 'get', enero);
    await pedir(raul, 'post', `/familia/registrar/equipos/${equipoId}/no-puedo`).expect(204);
    await pedir(raul, 'get', `/partidos/${enero}/vivo`).expect(404);

    const movido = await crear('Loros');
    await escoger(diana, movido);
    await db.db.update(partidos).set({ fecha: otroAnio }).where(eq(partidos.id, movido));
    await vivo(diana, 'get', movido);
    const lista = await pedir(profe, 'get', `${base}?partidoId=${movido}`).expect(200);
    expect((lista.body as { escogidos: object[] }).escogidos).toEqual(
      expect.arrayContaining([expect.objectContaining({ usuarioId: diana.id })]),
    );
  });

  it('quitar de un partido al fijo que avisó que falta no lo deja entrar', async () => {
    await quitarDeLaLista();
    const id = await crear('Zorros');
    await escoger(raul);
    await pedir(raul, 'post', `/familia/registrar/partidos/${id}/no-puedo`).expect(204);
    const base = `/equipos/${equipoId}/colaboradores`;
    const lista = await pedir(profe, 'get', `${base}?partidoId=${id}`).expect(200);
    const fila = (lista.body as { escogidos: { id: string; alcance: string }[] }).escogidos.find(
      (e) => e.alcance === 'partido',
    );
    await pedir(profe, 'delete', `${base}/${fila?.id}`).expect(204);
    await pedir(raul, 'get', `/partidos/${id}/vivo`).expect(404);
  });

  it('si quien lo escogió ya no lleva el equipo, el «No puedo» le llega a otra persona', async () => {
    await quitarDeLaLista();
    const id = await crear('Lobos');
    await escoger(diana, id);
    await db.db
      .update(partidoColaboradores)
      .set({ escogidoPor: elena.id })
      .where(eq(partidoColaboradores.partidoId, id));
    await pedir(diana, 'post', `/familia/registrar/partidos/${id}/no-puedo`).expect(204);
    const avisos = await db.db
      .select({ usuarioId: avisosStaff.usuarioId })
      .from(avisosStaff)
      .innerJoin(
        partidoColaboradores,
        sql`${avisosStaff.referencia} like ${partidoColaboradores.id} || ':%'`,
      )
      .where(eq(partidoColaboradores.partidoId, id));
    expect(avisos.map((a) => a.usuarioId)).toEqual(
      expect.arrayContaining([profe.id, directora.id]),
    );
  });

  it('lo que cerró el director no lo reabre el entrenador, aunque también sea acudiente', async () => {
    const id = await crear('Tigres');
    await empezar(profe, id);
    await db.db.insert(partidoColaboradores).values({
      equipoId,
      usuarioId: directora.id,
      partidoId: id,
      temporada: Number(hoy.slice(0, 4)),
    });
    await vivo(directora, 'post', id, '/cerrar', { propio: 0, rival: 0 });
    expect((await vivo(profe, 'get', id)).puede.reabrir).toBe(false);
    await pedir(profe, 'post', `/partidos/${id}/vivo/reabrir`).expect(403);
  });

  it('si el aviso falla, no queda escogido a medias', async () => {
    await quitarDeLaLista();
    const id = await crear('Osos');
    const falla = jest
      .spyOn(app.get(AvisosService), 'apuntarEscogido')
      .mockRejectedValueOnce(new Error('se cayó'));
    await pedir(profe, 'post', `/equipos/${equipoId}/colaboradores`, {
      usuarioId: diana.id,
      partidoId: id,
    }).expect(500);
    falla.mockRestore();
    await pedir(diana, 'get', `/partidos/${id}/vivo`).expect(404);
  });

  it('deja de entrar si su hijo sale del equipo o Yako bloqueó la cuenta', async () => {
    const id = await crear('Erizos');
    await escoger(diana, id);
    await vivo(diana, 'get', id);
    const activo = (si: boolean) =>
      db.db.update(jugadores).set({ activo: si }).where(eq(jugadores.id, tomas.id));
    await activo(false);
    await pedir(diana, 'get', `/partidos/${id}/vivo`).expect(404);
    await activo(true);
    await vivo(diana, 'get', id);
    await db.db
      .insert(comunidadBloqueosGraves)
      .values({ usuarioId: diana.id, academiaId, motivo: 'prueba' });
    const bloqueada = await pedir(diana, 'get', `/partidos/${id}/vivo`);
    expect([401, 403, 404]).toContain(bloqueada.status);
    await db.db
      .delete(comunidadBloqueosGraves)
      .where(eq(comunidadBloqueosGraves.usuarioId, diana.id));
  });
});
