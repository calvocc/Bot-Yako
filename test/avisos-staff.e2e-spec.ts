import { randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, sql, ne } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { AvisosStaffService, type AvisoStaffVista } from '../src/api/avisos-staff.service';
import { generarToken } from '../src/api/sesion';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { FakeChannelAdapter } from '../src/channels/testing/fake.adapter';
import { ComunidadFotosService } from '../src/comunidad/comunidad-fotos.service';
import { TypedConfigService } from '../src/config/config.service';
import { DbService } from '../src/db/db.service';
import {
  academiaPersonal,
  academiaPersonalInvitaciones,
  academias,
  acudientesContacto,
  acudientesInvitaciones,
  avisosStaff,
  comunidadBloqueosGraves,
  cuentasAcademia,
  cuentasCobro,
  denunciasFoto,
  facturas,
  fotos,
  identidadesUsuario,
  jugadores,
  pagosCobro,
  partidos,
  personalLiquidaciones,
  personalPagos,
  seguimientosFamilia,
  semaforoFamilia,
  solicitudesPrivacidad,
  torneoCategorias,
  torneoInscripciones,
  torneoInvitaciones,
  torneos,
  usuarios,
  usuariosEquipos,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { EventosService } from '../src/eventos/eventos.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import type { PermisoModulo } from '../src/personal/permisos';
import { AutorizacionesService } from '../src/retencion/autorizaciones.service';

interface Lista {
  porResolver: AvisoStaffVista[];
  avisos: AvisoStaffVista[];
  siguiente: string | null;
  leidoEn: string;
  grupos: string[];
}

/** Los avisos del personal: a quién le llegan, cuándo, por dónde y hasta cuándo. */
const INVITA =
  '\n\nEl resumen ya está en el muro del equipo. ¿Tomaste fotos? Súbelas y comparte los mejores momentos con todos.';

describe('Avisos del personal (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let svc: AvisosStaffService;
  let partidosSvc: PartidosService;
  const telegram = new FakeChannelAdapter('telegram');
  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  // Ayer, para que las horas ya hayan pasado sin importar cuándo corra.
  const dia = sumarDias(hoyLocal(), -1);
  const alas = (hora: string, fecha = dia) => new Date(`${fecha}T${hora}:00-05:00`);
  let reloj = alas('12:00');
  const usuariosCreados: string[] = [];
  let academiaId: string;
  let otraAcademiaId: string | undefined;
  let sub11: string;
  let sub13: string;
  let partidoId: string;
  let tomas: { jugadorId: string; personaId: string };

  const persona = (n: number) => ({ id: '', token: '', chat: `st-${Date.now()}-${n}` });
  // Marta dirige; Andrés y Camila llevan la Sub-11, Luis la Sub-13; Rosa, las cuentas.
  const [marta, andres, camila, luis, rosa] = [1, 2, 3, 4, 5].map(persona);

  const pedir = (metodo: 'get' | 'put' | 'post', ruta: string, token: string, cuerpo?: object) => {
    const p = request(app.getHttpServer() as App)
      [metodo](`/api/v1/academias/${academiaId}/avisos${ruta}`)
      .set('Authorization', `Bearer ${token}`);
    return cuerpo ? p.send(cuerpo) : p;
  };
  const listar = async ({ token }: typeof marta, query = '') =>
    (await pedir('get', query, token).expect(200)).body as Lista;
  const sinVer = async ({ token }: typeof marta) =>
    ((await pedir('get', '/sin-ver', token).expect(200)).body as { sinVer: number }).sinVer;
  const mensajes = ({ chat }: typeof marta) =>
    telegram.enviados.filter((e) => e.destino.chatId === chat);
  const textos = (p: typeof marta) =>
    mensajes(p).map((e) => (e.respuesta.texto ?? '').replaceAll('\u00a0', ' '));
  const titulos = (lista: AvisoStaffVista[]) => lista.map((a) => a.titulo);
  const filasDe = (tipo: 'partido' | 'denuncia' | 'factura' | 'pago' | 'dia') =>
    db.db
      .select()
      .from(avisosStaff)
      .where(and(eq(avisosStaff.academiaId, academiaId), eq(avisosStaff.tipo, tipo)));

  /** Como el reloj de cada hora, pero a la hora que se le diga. */
  const correr = async (cuando: Date) => {
    telegram.limpiar();
    reloj = cuando;
    await svc.buscarNovedades(cuando, academiaId);
    await svc.enviarPendientes(cuando);
  };
  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };
  const conectar = async (p: typeof marta, nombre: string) => {
    p.id = await nuevoUsuario(nombre);
    p.token = (await app.get(SesionesService).crear(p.id, 'academia', 'test')).token;
    await db.db
      .insert(identidadesUsuario)
      .values({ usuarioId: p.id, canal: 'telegram', canalUserId: p.chat });
  };
  const fichar = async (usuarioId: string, cargo: string, permisos: PermisoModulo[]) => {
    const [f] = await db.db
      .insert(academiaPersonal)
      .values({ academiaId, usuarioId, nombre: cargo, cargo, estado: 'activo', permisos })
      .returning({ id: academiaPersonal.id });
    return f.id;
  };
  const nuevoPartido = async (rival: string, fecha = dia) =>
    (await partidosSvc.crear({ equipoId: sub11, rival, fecha, formato, creadoPor: andres.id })).id;
  const subirFoto = async (subidaPor: string, creadoEn: Date) => {
    const [foto] = await db.db
      .insert(fotos)
      .values({
        academiaId,
        equipoId: sub11,
        partidoId,
        subidaPor,
        claveR2: `prueba/${generarToken()}`,
        mimeType: 'image/jpeg',
        creadoEn,
      })
      .returning({ id: fotos.id });
    return foto.id;
  };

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
    svc = app.get(AvisosStaffService);
    partidosSvc = app.get(PartidosService);
    const alCerrar = svc.alCerrarPartido.bind(svc);
    jest.spyOn(svc, 'alCerrarPartido').mockImplementation((p, e) => alCerrar(p, e, reloj));

    await conectar(marta, 'Marta Ruiz');
    await conectar(andres, 'Andrés Polo');
    await conectar(camila, 'Camila Ortiz');
    await conectar(luis, 'Luis Gómez');
    await conectar(rosa, 'Rosa Díaz');
    academiaId = (await app.get(AcademiasService).crear('Semillas')).id;
    sub11 = (await app.get(EquiposService).crear(academiaId, 'Sub-11', formato, marta.id)).id;
    sub13 = (await app.get(EquiposService).crear(academiaId, 'Sub-13', formato, marta.id)).id;
    await db.db.insert(usuariosEquipos).values([
      { usuarioId: andres.id, equipoId: sub11, rol: 'editor' },
      { usuarioId: camila.id, equipoId: sub11, rol: 'editor' },
      { usuarioId: luis.id, equipoId: sub13, rol: 'editor' },
    ]);
    await fichar(rosa.id, 'Tesorera', ['cobros_cartera', 'facturacion_yako']);
    const { id } = await app.get(JugadoresService).crear(sub11, 'Tomás Herrera', 7);
    const [j] = await db.db
      .select({ personaId: jugadores.personaId })
      .from(jugadores)
      .where(eq(jugadores.id, id));
    tomas = { jugadorId: id, personaId: j.personaId ?? '' };
    // La cuenta de prueba no debe depender de lo que diga el cierre de facturación.
    await db.db
      .update(cuentasAcademia)
      .set({ actualizadoEn: alas('08:00', sumarDias(dia, -30)) })
      .where(eq(cuentasAcademia.academiaId, academiaId));
    partidoId = await nuevoPartido('Deportivo Norte');
  });

  afterAll(async () => {
    await svc?.terminarEnvios();
    if (db && academiaId) {
      await db.db.delete(personalPagos).where(eq(personalPagos.academiaId, academiaId));
      await db.db
        .delete(personalLiquidaciones)
        .where(eq(personalLiquidaciones.academiaId, academiaId));
      const cobros = db.db
        .select({ id: cuentasCobro.id })
        .from(cuentasCobro)
        .where(eq(cuentasCobro.academiaId, academiaId));
      await db.db.delete(pagosCobro).where(inArray(pagosCobro.cuentaId, cobros));
      await db.db.delete(cuentasCobro).where(eq(cuentasCobro.academiaId, academiaId));
      await db.db.delete(facturas).where(eq(facturas.academiaId, academiaId));
      await db.db.delete(academias).where(eq(academias.id, academiaId));
    }
    if (db && usuariosCreados.length > 0) {
      await db.db.delete(torneos).where(inArray(torneos.creadoPor, usuariosCreados));
      if (otraAcademiaId) await db.db.delete(academias).where(eq(academias.id, otraAcademiaId));
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }
    await app?.close();
  });

  it('al cerrar un partido avisa ya a los de ese equipo, menos a quien lo cerró', async () => {
    await app.get(EventosService).registrar({
      partidoId,
      tipo: 'gol',
      equipoOrigen: 'propio',
      jugadorId: tomas.jugadorId,
      reportadoPor: andres.id,
      forzar: true,
    });
    telegram.limpiar();
    const cierre = await partidosSvc.cerrar(partidoId, andres.id, { propio: 1, rival: 0 });
    await svc.terminarEnvios();

    expect(textos(camila)).toEqual([
      `⚽ Sub-11 1–0 Deportivo Norte\nGol de Tomás Herrera.${INVITA}`,
    ]);
    const url = `https://panel.prueba/a/${academiaId}/equipos/${sub11}/partidos/${partidoId}`;
    const subir = { id: 'subir', texto: 'Subir fotos', url: `${url}?tab=fotos&subir=1` };
    expect(mensajes(camila)[0].respuesta.botones).toEqual([
      subir,
      { id: 'aviso', texto: 'Ver el partido', url },
    ]);
    // Quien lo cerró no recibe el aviso: la invitación le llega ahí mismo, en el chat.
    expect(cierre).toMatchObject({
      alFinal: [{ texto: expect.stringMatching(/^📸 ¿Tomaste fotos/) as string, botones: [subir] }],
    });
    // Marta lo ve en Yako; por Telegram le llega con el resumen del día.
    expect([andres, marta, luis, rosa].flatMap(textos)).toEqual([]);
    const { avisos, porResolver, grupos } = await listar(marta);
    expect(porResolver).toEqual([]);
    expect(grupos).toEqual(['deportivo']);
    expect(avisos).toMatchObject([
      {
        tipo: 'partido',
        nuevo: true,
        titulo: 'Sub-11 le ganó a Deportivo Norte',
        texto: 'Gol de Tomás Herrera.',
        marcador: { propio: 1, rival: 0 },
        destino: { equipoId: sub11, partidoId },
      },
    ]);
    expect((await listar(andres)).avisos).toEqual([]);
    expect((await listar(luis)).avisos).toEqual([]);
  });

  it('una corrección cambia el mismo mensaje y no cuenta como nuevo', async () => {
    await pedir('post', '/vistos', camila.token, { hasta: new Date().toISOString() }).expect(204);
    await partidosSvc.reabrir(partidoId);
    expect((await listar(camila)).avisos[0]).toMatchObject({ texto: 'Lo están corrigiendo.' });
    telegram.limpiar();
    // Al corregir no se vuelve a ofrecer.
    expect(await partidosSvc.cerrar(partidoId, andres.id, { propio: 2, rival: 0 })).toMatchObject({
      alFinal: [],
    });
    await svc.terminarEnvios();
    expect(mensajes(camila)).toHaveLength(1);
    expect(mensajes(camila)[0]).toMatchObject({ fueEdicion: true });
    expect(textos(camila)[0]).toContain('2–0');
    expect(await sinVer(camila)).toBe(0);
    expect(await filasDe('partido')).toHaveLength(2);
    // Lo demás de esta prueba lo trata como un cierre normal.
    await db.db
      .update(partidos)
      .set({ reabiertoEn: null, cerradoEn: alas('12:30') })
      .where(eq(partidos.id, partidoId));
  });

  it('a las 7 p. m. manda un solo resumen, con los partidos para quien tiene todo', async () => {
    await subirFoto(andres.id, alas('15:00'));
    await correr(alas('18:59'));
    expect(telegram.enviados).toEqual([]);
    await correr(alas('19:00'));
    expect(textos(marta)).toEqual([
      'Lo de hoy en Semillas\n⚽ Sub-11 2–0 Deportivo Norte\n📷 1 foto nueva.',
    ]);
    expect(textos(camila)).toEqual(['Lo de hoy en Sub-11\n📷 1 foto nueva.']);
    // Andrés subió la única foto.
    expect(textos(andres)).toEqual([]);
    expect(textos(luis)).toEqual([]);
    await correr(alas('20:00'));
    expect(telegram.enviados).toEqual([]);
    expect(titulos((await listar(marta)).avisos)).toEqual([
      '1 foto nueva',
      'Sub-11 le ganó a Deportivo Norte',
    ]);
  });

  it('un partido sin cerrar queda por resolver desde las 8 a. m., aunque ya lo haya visto', async () => {
    const abierto = await nuevoPartido('Real Suba', sumarDias(dia, -1));
    await correr(alas('07:00'));
    expect((await listar(andres)).porResolver).toEqual([]);
    await correr(alas('08:00'));
    expect(textos(andres)[0]).toMatch(/^⏱️ El partido contra Real Suba sigue abierto\nSub-11, /);
    expect(mensajes(andres)[0].respuesta.botones?.[0].texto).toBe('Cerrar el partido');
    expect(textos(luis)).toEqual([]);
    const { leidoEn } = await listar(andres);
    await pedir('post', '/vistos', andres.token, { hasta: leidoEn }).expect(204);
    expect(await sinVer(andres)).toBe(0);
    expect((await listar(andres)).porResolver).toMatchObject([
      { tipo: 'partido_abierto', nuevo: false, destino: { partidoId: abierto } },
    ]);
    reloj = alas('12:00');
    await partidosSvc.cerrar(abierto, camila.id, { propio: 0, rival: 0 });
    await svc.terminarEnvios();
    expect((await listar(andres)).porResolver).toEqual([]);
  });

  it('una foto denunciada espera la mañana; un caso grave sale a cualquier hora', async () => {
    const [normal, grave] = [
      await subirFoto(camila.id, alas('09:00')),
      await subirFoto(camila.id, alas('09:05')),
    ];
    await db.db.insert(denunciasFoto).values([
      { academiaId, fotoId: normal, usuarioId: andres.id, motivo: 'ofensiva' },
      {
        academiaId,
        fotoId: grave,
        usuarioId: andres.id,
        motivo: 'caso_grave',
        esCasoGrave: true,
      },
    ]);
    await correr(alas('23:00'));
    expect(textos(marta)).toEqual([
      '🚩 Reportaron un caso grave en una foto de Sub-11\nYa está oculta para todos y el equipo de Yako también lo sabe.',
    ]);
    // Los entrenadores no manejan las denuncias.
    expect(textos(camila)).toEqual([]);
    await correr(alas('08:00', hoyLocal()));
    expect(textos(marta).filter((t) => t?.startsWith('🚩'))).toEqual([
      '🚩 Denunciaron una foto de Sub-11\nYa está oculta para todos. Falta que alguien la revise.',
    ]);
    expect((await listar(marta)).porResolver.map((a) => a.tipo)).toEqual(['denuncia', 'denuncia']);
    await db.db
      .update(denunciasFoto)
      .set({ estado: 'restaurada', resueltaEn: new Date() })
      .where(eq(denunciasFoto.academiaId, academiaId));
    expect((await listar(marta)).porResolver).toEqual([]);

    // La restauraron y la vuelven a denunciar: es otro aviso.
    const manana = alas('09:00', hoyLocal());
    const denunciar = async (usuarioId: string, fotoId = normal, grave = false) => {
      const [d] = await db.db
        .insert(denunciasFoto)
        .values({
          academiaId,
          fotoId,
          usuarioId,
          motivo: grave ? 'caso_grave' : 'ofensiva',
          esCasoGrave: grave,
        })
        .returning({ id: denunciasFoto.id });
      return d.id;
    };
    const primera = await denunciar(luis.id);
    await correr(manana);
    expect(textos(marta).filter((t) => t.startsWith('🚩'))).toHaveLength(1);
    expect((await listar(marta)).porResolver).toMatchObject([{ tipo: 'denuncia', nuevo: true }]);
    // Otra denuncia mientras la revisan no lo repite, ni al resolver la primera.
    await denunciar(rosa.id);
    await correr(manana);
    await db.db
      .update(denunciasFoto)
      .set({ estado: 'restaurada', resueltaEn: new Date() })
      .where(eq(denunciasFoto.id, primera));
    await correr(manana);
    expect(textos(marta)).toEqual([]);
    expect((await listar(marta)).porResolver).toHaveLength(1);

    // Quien subió la foto no se entera de que la denunciaron.
    await denunciar(andres.id, await subirFoto(marta.id, alas('09:10')), true);
    await correr(manana);
    expect(textos(marta)).toEqual([]);
    expect((await listar(marta)).porResolver).toHaveLength(1);
    await db.db
      .update(denunciasFoto)
      .set({ estado: 'restaurada', resueltaEn: new Date() })
      .where(eq(denunciasFoto.academiaId, academiaId));
  });

  it('un partido corregido sale una vez en el resumen y no pierde su mensaje', async () => {
    const [antier, ayer] = [sumarDias(dia, -3), sumarDias(dia, -2)];
    const cerrarA = async (id: string, cuando: Date) => {
      reloj = cuando;
      telegram.limpiar();
      await partidosSvc.cerrar(id, andres.id, { propio: 1, rival: 1 });
      await svc.terminarEnvios();
      await db.db.update(partidos).set({ cerradoEn: cuando }).where(eq(partidos.id, id));
    };
    const reabrirA = async (id: string, cuando: Date) => {
      await partidosSvc.reabrir(id);
      await db.db.update(partidos).set({ reabiertoEn: cuando }).where(eq(partidos.id, id));
    };
    const [titanes, leones, atlas] = [
      await nuevoPartido('Titanes', antier),
      await nuevoPartido('Leones', antier),
      await nuevoPartido('Atlas', antier),
    ];
    await cerrarA(titanes, alas('15:00', antier));
    await reabrirA(titanes, alas('15:02', antier));
    await cerrarA(titanes, alas('15:05', antier));
    // Este sigue en corrección a la hora del resumen.
    await cerrarA(leones, alas('18:00', antier));
    await reabrirA(leones, alas('18:30', antier));
    await correr(alas('19:00', antier));
    expect(textos(marta)).toEqual(['Lo de hoy en Semillas\n⚽ Sub-11 1–1 Titanes']);
    await cerrarA(leones, alas('20:00', antier));

    // Lo cierran de noche y a las 8 a. m. lo están corrigiendo.
    await cerrarA(atlas, alas('21:30', antier));
    await reabrirA(atlas, alas('21:40', antier));
    await correr(alas('08:00', ayer));
    expect(textos(camila).filter((t) => t.includes('Atlas') && t.startsWith('⚽'))).toEqual([]);
    await cerrarA(atlas, alas('09:00', ayer));
    expect(textos(camila)).toEqual([`⚽ Sub-11 1–1 Atlas${INVITA}`]);
    expect(mensajes(camila)[0]).toMatchObject({ fueEdicion: false });
    expect(textos(marta)).toEqual([]);

    await correr(alas('19:00', ayer));
    expect(textos(marta)).toEqual([
      'Lo de hoy en Semillas\n⚽ Sub-11 1–1 Leones\n⚽ Sub-11 1–1 Atlas',
    ]);
  });

  it('las familias en rojo van sin nombres y se quitan al contactarlas', async () => {
    const [familia] = await db.db
      .insert(semaforoFamilia)
      .values({
        academiaId,
        claveFamilia: `per:${tomas.personaId}`,
        acudienteNombre: 'Luz Rey',
        personaIds: [tomas.personaId],
        equipoIds: [sub11],
        color: 'rojo',
        score: 80,
        ultimoAvisoEn: alas('07:00'),
      })
      .returning({ id: semaforoFamilia.id });
    await correr(alas('07:00'));
    expect(textos(marta)).toEqual([]);
    await correr(alas('08:00'));
    const texto = textos(marta).find((t) => t?.startsWith('⚠️'));
    expect(texto).toBe('⚠️ 1 familia pasó a rojo\nSub-11: 1.');
    expect((await listar(marta, '?grupo=familias')).porResolver).toHaveLength(1);
    // Otra familia pasa a rojo esa tarde: se avisa aparte y sin repetir la primera.
    const [otra] = await db.db
      .insert(semaforoFamilia)
      .values({
        academiaId,
        claveFamilia: 'per:otra',
        acudienteNombre: 'Ana Paz',
        personaIds: [],
        equipoIds: [sub13],
        color: 'rojo',
        score: 75,
        ultimoAvisoEn: alas('15:00'),
      })
      .returning({ id: semaforoFamilia.id });
    await correr(alas('15:00'));
    expect(textos(marta)).toEqual(['⚠️ 1 familia pasó a rojo\nSub-13: 1.']);
    expect((await listar(marta, '?grupo=familias')).porResolver).toHaveLength(2);
    await db.db.delete(semaforoFamilia).where(eq(semaforoFamilia.id, otra.id));
    await db.db.insert(seguimientosFamilia).values({
      academiaId,
      semaforoId: familia.id,
      usuarioId: marta.id,
      nota: 'Llamada',
      colorEnSeguimiento: 'rojo',
      scoreEnSeguimiento: 80,
    });
    expect((await listar(marta)).porResolver).toEqual([]);
  });

  it('una solicitud de datos es solo de dirección', async () => {
    const papa = await nuevoUsuario('Papá');
    await db.db.insert(solicitudesPrivacidad).values({
      radicado: `ST-${Date.now()}`,
      academiaId,
      usuarioId: papa,
      tipo: 'rectificacion',
      motivo: 'El apellido está mal',
      plazoLegalEn: alas('12:00', '2027-01-05'),
    });
    await correr(alas('12:00'));
    expect(textos(marta)).toContain(
      '🛡️ Una familia pidió corregir sus datos\nTienes hasta el 5 de enero para responder.',
    );
    expect([andres, rosa].flatMap(textos)).toEqual([]);
    // Muchos avisos ya resueltos no la tapan, ni en la lista ni en la campana.
    const { leidoEn } = await listar(marta);
    const resueltos = Array.from({ length: 120 }, () => ({
      academiaId,
      usuarioId: marta.id,
      tipo: 'partido_abierto' as const,
      referencia: randomUUID(),
      equipoId: sub11,
      fecha: dia,
      creadoEn: new Date(),
    }));
    await db.db
      .update(avisosStaff)
      .set({ vistoEn: new Date(leidoEn) })
      .where(and(eq(avisosStaff.usuarioId, marta.id), ne(avisosStaff.tipo, 'solicitud_datos')));
    await db.db.insert(avisosStaff).values(resueltos);
    expect((await listar(marta)).porResolver).toMatchObject([{ tipo: 'solicitud_datos' }]);
    expect(await sinVer(marta)).toBe(1);
    await db.db.delete(avisosStaff).where(
      inArray(
        avisosStaff.referencia,
        resueltos.map((r) => r.referencia),
      ),
    );
    await db.db
      .update(solicitudesPrivacidad)
      .set({ estado: 'atendida' })
      .where(eq(solicitudesPrivacidad.academiaId, academiaId));
    expect((await listar(marta)).porResolver).toEqual([]);
  });

  it('una invitación a un torneo queda por resolver hasta que la respondan', async () => {
    const organizador = await nuevoUsuario('Organizador');
    otraAcademiaId = (await app.get(AcademiasService).crear('Los del torneo')).id;
    const [torneo] = await db.db
      .insert(torneos)
      .values({
        nombre: 'Copa Norte',
        academiaOrganizadoraId: otraAcademiaId,
        slugPublico: generarToken().toLowerCase(),
        creadoPor: organizador,
        estado: 'inscripcion',
      })
      .returning({ id: torneos.id });
    const [categoria] = await db.db
      .insert(torneoCategorias)
      .values({ torneoId: torneo.id, nombre: 'Sub-11' })
      .returning({ id: torneoCategorias.id });
    const [inv] = await db.db
      .insert(torneoInvitaciones)
      .values({
        torneoId: torneo.id,
        nombreEquipo: 'Semillas',
        academiaId,
        token: generarToken(),
        creadoPor: organizador,
      })
      .returning({ id: torneoInvitaciones.id });
    await db.db.insert(torneoInscripciones).values({
      categoriaId: categoria.id,
      invitacionId: inv.id,
      nombreEquipo: 'Semillas',
      academiaId,
      origen: 'invitacion',
    });
    await correr(alas('12:00'));
    expect(textos(marta)).toContain('🏆 Te invitaron a Copa Norte\nPara Sub-11.');
    expect(textos(andres)).toEqual([]);
    expect((await listar(marta)).porResolver).toMatchObject([
      { tipo: 'invitacion', destino: { torneoId: torneo.id } },
    ]);
    await db.db
      .update(torneoInvitaciones)
      .set({ estado: 'rechazada' })
      .where(eq(torneoInvitaciones.id, inv.id));
    expect((await listar(marta)).porResolver).toEqual([]);
  });

  it('avisa cuando un acudiente o alguien del personal entra', async () => {
    const [luz, pedro] = [await nuevoUsuario('Luz'), await nuevoUsuario('Pedro')];
    const [acudiente] = await db.db
      .insert(acudientesContacto)
      .values({
        personaId: tomas.personaId,
        nombre: 'Luz Rey',
        celular: `+5731${Math.floor(Math.random() * 1e8)}`,
        usuarioId: luz,
      })
      .returning({ id: acudientesContacto.id });
    const invitacion = () => ({
      token: generarToken(),
      codigo: generarToken().slice(0, 12),
      expiraEn: alas('12:00', sumarDias(dia, 7)),
      canjeadaEn: alas('11:50'),
    });
    await db.db
      .insert(acudientesInvitaciones)
      .values({ acudienteId: acudiente.id, ...invitacion() });
    const personalId = await fichar(pedro, 'Auxiliar', []);
    await db.db.insert(academiaPersonalInvitaciones).values({ personalId, ...invitacion() });
    await correr(alas('12:00'));
    expect(textos(marta)).toEqual(
      expect.arrayContaining([
        '👋 Luz Rey ya entró a Yako\nAcompaña a Tomás Herrera, de Sub-11.',
        '👋 Auxiliar ya entró al panel\nAuxiliar.',
      ]),
    );
    expect([andres, rosa].flatMap(textos)).toEqual([]);
  });

  it('las cuentas van a quien las lleva, y un pago solo a quien lo recibe', async () => {
    const [factura] = await db.db
      .insert(facturas)
      .values({
        academiaId,
        anio: 2026,
        mes: 12,
        cantidadNinos: 62,
        precioUnitario: 5000,
        total: 310_000,
        venceEn: '2026-12-15',
        creadoEn: alas('11:00'),
      })
      .returning({ id: facturas.id });
    const fichaAndres = await fichar(andres.id, 'Entrenador', ['equipos_ver', 'equipos_editar']);
    await db.db
      .execute(sql`insert into academia_personal_equipos (personal_id, equipo_id, rol_equipo)
      values (${fichaAndres}, ${sub11}, 'editor')`);
    const [liquidacion] = await db.db
      .insert(personalLiquidaciones)
      .values({
        academiaId,
        personalId: fichaAndres,
        personalNombre: 'Andrés Polo',
        anio: 2026,
        mes: 11,
        fechaInicio: '2026-11-01',
        fechaFin: '2026-11-30',
        modalidad: 'por_actividad',
      } as never)
      .returning({ id: personalLiquidaciones.id });
    await db.db.insert(personalPagos).values({
      academiaId,
      liquidacionId: liquidacion.id,
      numero: 1,
      monto: 350_000,
      fecha: dia,
      medio: 'nequi',
      creadoPor: marta.id,
      creadoEn: alas('11:30'),
    });
    await correr(alas('12:00'));
    expect(textos(rosa)).toEqual([
      '🧾 Llegó la factura de Yako\nDiciembre de 2026: $ 310.000. Vence el 15 de diciembre.',
    ]);
    expect(textos(andres)).toEqual(['💵 Te registraron un pago\n$ 350.000 por noviembre de 2026.']);
    expect(await filasDe('pago')).toHaveLength(1);

    await db.db
      .update(facturas)
      .set({ estado: 'pagada', pagadaEn: alas('13:00') })
      .where(eq(facturas.id, factura.id));
    await correr(alas('13:00'));
    expect(textos(rosa)[0]).toMatch(/^🧾 Recibimos el pago de Yako\n/);
  });

  it('los lunes a las 8 a. m. llega la cartera, sin nombres', async () => {
    const lunes = [0, 1, 2, 3, 4, 5, 6]
      .map((n) => sumarDias(dia, -n))
      .find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 1) as string;
    const cuentas = await db.db
      .insert(cuentasCobro)
      .values(
        [1, 2].map((mes) => ({
          academiaId,
          personaId: tomas.personaId,
          concepto: 'uniforme' as const,
          anio: 2026,
          mes,
          valorBase: 100_000,
          valor: 100_000,
          venceEn: sumarDias(lunes, -10),
        })),
      )
      .returning({ id: cuentasCobro.id });
    await db.db.insert(pagosCobro).values([
      { cuentaId: cuentas[0].id, monto: 40_000, fecha: sumarDias(lunes, -1), medio: 'efectivo' },
      { cuentaId: cuentas[0].id, monto: 20_000, fecha: sumarDias(lunes, -8), medio: 'efectivo' },
    ]);
    const deRosa = async (cuando: Date) => {
      telegram.limpiar();
      await svc.buscarNovedades(cuando);
      await svc.enviarPendientes(cuando);
      return textos(rosa).filter((t) => t.includes('cartera'));
    };
    expect(await deRosa(alas('07:00', lunes))).toEqual([]);
    expect(await deRosa(alas('08:00', lunes))).toEqual([
      '💵 Tu cartera de la semana\nEntraron $ 40.000. Hay 1 niño con pagos atrasados.',
    ]);
    expect(await deRosa(alas('09:00', lunes))).toEqual([]);
  });

  it('solo se ofrece subir fotos a quien puede, y una sola vez', async () => {
    const cerrar = async (rival: string, quien: string, fecha = dia) => {
      const id = await nuevoPartido(rival, fecha);
      telegram.limpiar();
      reloj = alas('12:20');
      const cierre = await partidosSvc.cerrar(id, quien, { propio: 1, rival: 0 });
      await svc.terminarEnvios();
      return cierre.tipo === 'cerrado' ? (cierre.alFinal ?? []) : [];
    };
    // Luis es entrenador, pero de la Sub-13.
    expect(await cerrar('Ajeno FC', luis.id)).toEqual([]);
    expect(await cerrar('Historia FC', andres.id, sumarDias(dia, -30))).toEqual([]);

    const rolDeCamila = (rol: 'viewer' | 'editor') =>
      db.db.update(usuariosEquipos).set({ rol }).where(eq(usuariosEquipos.usuarioId, camila.id));
    await rolDeCamila('viewer');
    expect(await cerrar('Auxiliar FC', andres.id)).toHaveLength(1);
    expect(textos(camila)).toEqual([
      '⚽ Sub-11 1–0 Auxiliar FC\n\nEl resumen ya está en el muro del equipo.',
    ]);
    expect(mensajes(camila)[0].respuesta.botones).toHaveLength(1);
    await rolDeCamila('editor');

    const fotosSvc = app.get(ComunidadFotosService);
    const impedir = jest.spyOn(fotosSvc, 'impedimentoParaSubir').mockResolvedValue('Solo lectura');
    expect(await cerrar('Solo Lectura FC', andres.id)).toEqual([]);
    expect(mensajes(camila)[0].respuesta.botones).toHaveLength(1);
    impedir.mockRestore();

    // Si además es papá del equipo y su mensaje de familia ya lo invita, sobra el del chat.
    await db.db.insert(acudientesContacto).values({
      personaId: tomas.personaId,
      nombre: 'Andrés Polo',
      celular: `+5731${Math.floor(Math.random() * 1e8)}`,
      usuarioId: andres.id,
      anotadoPor: marta.id,
    });
    expect(await cerrar('Sin Muro FC', andres.id)).toHaveLength(1);
    await app.get(AutorizacionesService).actualizarParaUsuario({
      usuarioId: andres.id,
      personaId: tomas.personaId,
      autorizado: true,
      canal: 'panel',
      tipo: 'muro_equipo',
    });
    expect(await cerrar('Con Muro FC', andres.id)).toEqual([]);
    await db.db.delete(acudientesContacto).where(eq(acudientesContacto.usuarioId, andres.id));
  });

  it('apagar un aviso solo calla Telegram, y nadie ajusta lo que siempre llega', async () => {
    const body = (await pedir('get', '/ajustes', camila.token).expect(200)).body as object;
    expect(body).toMatchObject({
      telegram: { conectado: true },
      siempre: ['pago'],
      ajustes: [
        { id: 'partido', activo: true },
        { id: 'dia', activo: true },
        { id: 'torneos', activo: true },
        { id: 'abiertos', activo: true },
      ],
    });
    await pedir('put', '/ajustes', camila.token, { id: 'denuncia', activo: false }).expect(400);
    await Promise.all([
      pedir('put', '/ajustes', camila.token, { id: 'partido', activo: false }).expect(200),
      pedir('put', '/ajustes', camila.token, { id: 'dia', activo: false }).expect(200),
    ]);
    const r = await pedir('put', '/ajustes', camila.token, { id: 'dia', activo: true }).expect(200);
    expect(r.body).toMatchObject({
      ajustes: [
        { id: 'partido', activo: false },
        { id: 'dia', activo: true },
        { id: 'torneos', activo: true },
        { id: 'abiertos', activo: true },
      ],
    });
    const otro = await nuevoPartido('Academia Sur');
    telegram.limpiar();
    reloj = alas('14:00');
    await partidosSvc.cerrar(otro, andres.id, { propio: 1, rival: 1 });
    await svc.terminarEnvios();
    expect(textos(camila)).toEqual([]);
    expect(titulos((await listar(camila)).avisos)).toContain('Sub-11 empató con Academia Sur');
  });

  it('solo entra el personal de esa academia, y al perder el acceso se acaba', async () => {
    const familia = await app.get(SesionesService).crear(camila.id, 'familia', 'test');
    await pedir('get', '', familia.token).expect(403);
    const ajeno = await nuevoUsuario('Ajeno');
    const { token } = await app.get(SesionesService).crear(ajeno, 'academia', 'test');
    await pedir('get', '', token).expect(404);
    await pedir('put', '/ajustes', token, { id: 'dia', activo: false }).expect(404);
    await pedir('get', '?grupo=otro', marta.token).expect(400);

    // Sin la Sub-11, Camila deja de ver lo de la Sub-11.
    await db.db.delete(usuariosEquipos).where(eq(usuariosEquipos.usuarioId, camila.id));
    await db.db
      .insert(usuariosEquipos)
      .values({ usuarioId: camila.id, equipoId: sub13, rol: 'editor' });
    expect((await listar(camila)).avisos.filter((a) => a.tipo !== 'dia')).toEqual([]);

    // Con un bloqueo grave no recibe nada.
    await db.db
      .insert(comunidadBloqueosGraves)
      .values({ usuarioId: marta.id, academiaId, motivo: 'prueba' });
    await nuevoPartido('Fénix', sumarDias(dia, -1));
    await correr(alas('09:00'));
    expect(textos(marta)).toEqual([]);
    expect(textos(andres)).toHaveLength(1);
  });

  it('a los 90 días se borran', async () => {
    await svc.borrarVencidos(alas('07:00', sumarDias(dia, 95)));
    const quedan = await db.db
      .select({ id: avisosStaff.id })
      .from(avisosStaff)
      .where(eq(avisosStaff.academiaId, academiaId));
    expect(quedan).toEqual([]);
  });
});
