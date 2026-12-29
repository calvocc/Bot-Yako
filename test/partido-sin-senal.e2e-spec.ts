import { randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { AvisosStaffService } from '../src/api/avisos-staff.service';
import { AvisosService } from '../src/api/avisos.service';
import type { EstadoPartidoPanel } from '../src/api/partido-vivo.service';
import { SesionesService } from '../src/api/sesiones.service';
import type { EventoDePaso, PasoVivo, ResultadoPaso } from '../src/api/sincronizar-vivo.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academias,
  acudientesContacto,
  avisos,
  eventosRepetidos,
  jugadores,
  partidos,
  partidoTiempos,
  usuarios,
  usuariosEquipos,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { hoyLocal } from '../src/partidos/fechas';

const MIN = 60_000;

/** Un partido que se registró sin internet y llega completo después. */
describe('Partido sin señal (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const usuariosCreados: string[] = [];
  const persona = () => ({ id: '', token: '' });
  const directora = persona();
  const profe = persona();
  const diana = persona();
  const ajena = persona();
  let academiaId: string;
  let equipoId: string;
  let jacob: string;
  let mateo: string;
  let nico: string;
  let banca: string;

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
  const mandar = async (quien: Quien, id: string, pasos: PasoVivo[]) =>
    (await pedir(quien, 'post', `/partidos/${id}/vivo/sincronizar`, { pasos }).expect(200))
      .body as { resultados: ResultadoPaso[]; estado: EstadoPartidoPanel };
  const decidir = async (quien: Quien, id: string, eventoId: string, esElMismo: boolean) =>
    (
      await pedir(quien, 'put', `/partidos/${id}/vivo/repetidos/${eventoId}`, {
        esElMismo,
      }).expect(200)
    ).body as EstadoPartidoPanel;
  const ver = async (quien: Quien, id: string) =>
    (await pedir(quien, 'get', `/partidos/${id}/vivo`).expect(200)).body as EstadoPartidoPanel;

  /** El partido empezó hace dos horas: `en(38)` es lo que se tocó en ese minuto. */
  const hace = (minuto: number) => Math.round((120 - minuto) * MIN);
  const ev = (minuto: number, dato: Partial<EventoDePaso> = {}): PasoVivo => ({
    paso: 'evento',
    haceMs: hace(minuto),
    evento: { id: randomUUID(), tipo: 'gol', equipoOrigen: 'propio', jugadorId: jacob, ...dato },
  });
  const idDe = (p: PasoVivo) => (p.paso === 'evento' ? p.evento.id : '');
  const rival = (minuto: number) => ev(minuto, { equipoOrigen: 'rival', jugadorId: undefined });
  const inicio = (): PasoVivo[] => [
    { paso: 'titulares', haceMs: hace(-3), jugadorIds: [jacob, mateo, nico] },
    { paso: 'iniciar', haceMs: hace(0) },
  ];
  const segundo = (): PasoVivo[] => [
    { paso: 'fin_tiempo', haceMs: hace(25), numero: 1 },
    { paso: 'empezar_tiempo', haceMs: hace(35), numero: 2 },
  ];
  const cierre = (
    propio: number,
    delRival: number,
    visto: [number, number] = [propio, delRival],
  ): PasoVivo[] => [
    { paso: 'fin_tiempo', haceMs: hace(60), numero: 2 },
    {
      paso: 'cerrar',
      haceMs: hace(62),
      marcador: { propio, rival: delRival, vistoPropio: visto[0], vistoRival: visto[1] },
    },
  ];
  const crear = async () => {
    const r = await pedir(profe, 'post', `/equipos/${equipoId}/partidos`, {
      rival: 'Halcones',
      fecha: hoyLocal(),
      tiempos: 2,
      minutos: 25,
    }).expect(201);
    const { id } = r.body as { id: string };
    await pedir(profe, 'post', `/equipos/${equipoId}/colaboradores`, {
      usuarioId: diana.id,
      partidoId: id,
    }).expect(204);

    return id;
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = app.get(DbService);
    const conectar = async (p: Quien, nombre: string, cara: 'academia' | 'familia') => {
      const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
      usuariosCreados.push(u.id);
      p.id = u.id;
      p.token = (await app.get(SesionesService).crear(u.id, cara, 'test')).token;
    };
    await conectar(directora, 'Marta Ruiz', 'academia');
    await conectar(profe, 'Diego Mora', 'academia');
    await conectar(diana, 'Diana Rojas', 'familia');
    await conectar(ajena, 'Otra Mamá', 'familia');
    academiaId = (await app.get(AcademiasService).crear('Sin señal')).id;
    equipoId = (
      await app
        .get(EquiposService)
        .crear(academiaId, 'Cóndores', { cantidadTiempos: 2, minutosPorTiempo: 25 }, directora.id)
    ).id;
    await db.db
      .insert(usuariosEquipos)
      .values({ usuarioId: profe.id, equipoId, rol: 'editor' })
      .onConflictDoNothing();
    const nino = async (nombre: string, dorsal: number) =>
      (await app.get(JugadoresService).crear(equipoId, nombre, dorsal)).id;
    jacob = await nino('Jacob Rojas', 9);
    mateo = await nino('Mateo Cruz', 10);
    nico = await nino('Nicolás Vega', 4);
    banca = await nino('Samuel Díaz', 7);
    const [suyo] = await db.db
      .select({ personaId: jugadores.personaId })
      .from(jugadores)
      .where(eq(jugadores.id, jacob));
    await db.db.insert(acudientesContacto).values({
      personaId: suyo.personaId as string,
      usuarioId: diana.id,
      nombre: 'Diana Rojas',
      celular: '3000000001',
      parentesco: 'madre',
    });
  });

  afterEach(async () => {
    await app.get(AvisosService).terminarEnvios();
    await app.get(AvisosStaffService).terminarEnvios();
  });

  afterAll(async () => {
    await db.db.delete(academias).where(eq(academias.id, academiaId));
    await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    await app.close();
  });

  it('llega completo con sus minutos, y mandarlo otra vez no repite nada', async () => {
    const id = await crear();
    const pasos = [
      ...inicio(),
      ev(12),
      ...segundo(),
      ev(50, { tipo: 'cambio', jugadorId: nico, jugadorEntraId: banca }),
      ev(55, { tipo: 'asistencia', jugadorId: banca }),
      rival(58),
      ...cierre(1, 1),
    ];
    const { resultados, estado } = await mandar(profe, id, pasos);
    expect(resultados.every((r) => r.resultado === 'listo')).toBe(true);
    expect(estado).toMatchObject({ estado: 'cerrado', marcador: { propio: 1, rival: 1 } });
    expect(estado.eventos.map((e) => [e.tipo, e.tiempo, e.minuto])).toEqual(
      expect.arrayContaining([
        ['gol', 1, 12],
        ['cambio', 2, 40],
        ['asistencia', 2, 45],
      ]),
    );
    const tiempos = await db.db
      .select()
      .from(partidoTiempos)
      .where(eq(partidoTiempos.partidoId, id))
      .orderBy(partidoTiempos.numero);
    expect(
      tiempos.map((t) => Math.round((Number(t.finalizadoEn) - Number(t.iniciadoEn)) / MIN)),
    ).toEqual([25, 25]);

    const otra = await mandar(profe, id, pasos);
    expect(otra.resultados.every((r) => r.resultado === 'listo')).toBe(true);
    expect(otra.estado.eventos).toHaveLength(4);
    expect(otra.estado.marcador).toEqual({ propio: 1, rival: 1 });
  });

  it('dos celulares sin señal: une lo mismo, pregunta por el gol dudoso y corrige el resultado', async () => {
    const id = await crear();
    const golDiego = ev(12);
    const atajada = ev(20, { tipo: 'atajada', jugadorId: nico });
    await mandar(profe, id, [
      ...inicio(),
      golDiego,
      atajada,
      ...segundo(),
      ev(48),
      ...cierre(2, 0),
    ]);
    const golDuda = ev(50);
    const extra = ev(57, { jugadorId: mateo });
    const { resultados, estado } = await mandar(diana, id, [
      ...inicio(),
      // Con otro niño, pero a 40 segundos: es el mismo.
      ev(12.6, { jugadorId: mateo }),
      ev(20.5, { tipo: 'atajada', jugadorId: nico }),
      ...segundo(),
      golDuda,
      extra,
      ...cierre(4, 0),
    ]);
    expect(resultados.map((r) => r.resultado)).toEqual([
      'listo',
      'listo',
      'unido',
      'unido',
      'listo',
      'listo',
      'duda',
      'listo',
      'listo',
      'listo',
    ]);
    // El gol que solo vio ella sube el marcador; el dudoso espera.
    expect(estado.marcador).toEqual({ propio: 3, rival: 0 });
    expect(estado.unidos).toHaveLength(2);
    expect(estado.unidos[0]).toMatchObject({
      evento: { id: idDe(golDiego), registro: { nombre: 'Diego Mora' } },
      repetido: { registro: { soyYo: true } },
      separable: true,
    });
    expect(estado.dudas).toMatchObject([
      {
        id: idDe(golDuda),
        evento: { minuto: 40 },
        otro: { minuto: 38 },
        siFueElMismo: { propio: 3, rival: 0 },
        siFueronDos: { propio: 4, rival: 0 },
      },
    ]);
    expect(estado.registraron.find((r) => r.nombre === 'Diana Rojas')?.eventos).toBe(4);

    const dos = await decidir(profe, id, idDe(golDuda), false);
    expect(dos.dudas).toEqual([]);
    expect(dos.marcador).toEqual({ propio: 4, rival: 0 });
    // «Cambiar»: era el mismo.
    const uno = await decidir(diana, id, idDe(golDuda), true);
    expect(uno.marcador).toEqual({ propio: 3, rival: 0 });
    expect(uno.unidos).toHaveLength(3);
    // «Separar» una atajada no mueve el marcador.
    const separada = estado.unidos.find((u) => u.evento.id === idDe(atajada));
    const tras = await decidir(profe, id, separada?.id ?? '', false);
    expect(tras.marcador).toEqual({ propio: 3, rival: 0 });
    expect(tras.eventos.filter((e) => e.tipo === 'atajada')).toHaveLength(2);

    // A su familia se le corrige el mismo aviso, no le llega otro.
    await app.get(AvisosService).terminarEnvios();
    const suyos = await db.db
      .select({ id: avisos.id })
      .from(avisos)
      .where(eq(avisos.partidoId, id));
    expect(new Set(suyos.map((a) => a.id)).size).toBe(suyos.length);
    await pedir(ajena, 'post', `/partidos/${id}/vivo/sincronizar`, { pasos: inicio() }).expect(404);
    await pedir(ajena, 'put', `/partidos/${id}/vivo/repetidos/${idDe(golDuda)}`, {
      esElMismo: false,
    }).expect(404);
  });

  it('respeta el marcador puesto a mano y lo que ya veía en la pantalla', async () => {
    const id = await crear();
    const primero = ev(10);
    await mandar(profe, id, [...inicio(), primero]);
    // Ya veía ese gol: dos minutos después es otro, no pregunta.
    const { resultados, estado } = await mandar(diana, id, [
      ev(12, { vistos: [idDe(primero)] }),
      ...segundo(),
      ...cierre(5, 0, [2, 0]),
    ]);
    expect(resultados[0].resultado).toBe('listo');
    expect(estado.marcador).toEqual({ propio: 5, rival: 0 });
    const tarde = await mandar(profe, id, [ev(55, { jugadorId: mateo })]);
    expect(tarde.estado.marcador).toEqual({ propio: 5, rival: 0 });
  });

  it('un paso que no se puede no frena a los demás, y borrar suelta al que esperaba', async () => {
    const id = await crear();
    const gol = ev(10);
    await mandar(profe, id, [...inicio(), gol]);
    const duda = ev(12);
    const { resultados, estado } = await mandar(diana, id, [
      ev(11, { tipo: 'cambio', jugadorId: banca, jugadorEntraId: mateo }),
      ev(11, { tipo: 'pase', jugadorId: randomUUID() }),
      { paso: 'empezar_tiempo', haceMs: hace(11), numero: 5 },
      duda,
    ]);
    expect(resultados.map((r) => r.resultado)).toEqual([
      'rechazado',
      'rechazado',
      'rechazado',
      'duda',
    ]);
    expect(estado.marcador).toEqual({ propio: 1, rival: 0 });
    const { estado: sin } = await mandar(profe, id, [
      { paso: 'borrar', haceMs: hace(13), eventoId: idDe(gol) },
    ]);
    expect(sin.dudas).toEqual([]);
    expect(sin.eventos.map((e) => e.id)).toEqual([idDe(duda)]);
    expect(sin.marcador).toEqual({ propio: 1, rival: 0 });
  });

  it('el mismo cambio en dos celulares queda una sola vez', async () => {
    const id = await crear();
    const cambio = (m: number) => ev(m, { tipo: 'cambio', jugadorId: nico, jugadorEntraId: banca });
    const { resultados: suyos } = await mandar(profe, id, [...inicio(), cambio(15), cambio(17)]);
    // La misma persona desde dos celulares no se repite consigo misma.
    expect(suyos.at(-1)).toMatchObject({
      resultado: 'rechazado',
      error: 'Ese cambio ya lo habías anotado',
    });
    const { resultados, estado } = await mandar(diana, id, [cambio(18)]);
    expect(resultados[0].resultado).toBe('unido');
    expect(
      estado.jugadores
        .filter((j) => j.enCancha)
        .map((j) => j.id)
        .sort(),
    ).toEqual([jacob, mateo, banca].sort());
    expect(estado.unidos[0].separable).toBe(false);
    await pedir(diana, 'put', `/partidos/${id}/vivo/repetidos/${estado.unidos[0].id}`, {
      esElMismo: false,
    }).expect(409);
  });

  it('al borrar el que contaba se va también lo que se le había unido', async () => {
    const id = await crear();
    const gol = ev(10);
    const repetido = ev(10.5);
    await mandar(profe, id, [...inicio(), gol]);
    expect((await mandar(diana, id, [repetido])).estado.unidos).toHaveLength(1);
    const { estado } = await mandar(profe, id, [
      { paso: 'borrar', haceMs: hace(13), eventoId: idDe(gol) },
    ]);
    expect(estado).toMatchObject({ eventos: [], unidos: [], marcador: { propio: 0, rival: 0 } });
    const quedan = await db.db
      .select()
      .from(eventosRepetidos)
      .where(eq(eventosRepetidos.eventoId, idDe(repetido)));
    expect(quedan).toEqual([]);
  });

  it('días después del cierre, quien colabora ya no cambia el resultado', async () => {
    const id = await crear();
    await mandar(profe, id, [...inicio(), ev(12), ...segundo(), ...cierre(1, 0)]);
    const duda = ev(14);
    await mandar(diana, id, [duda]);
    await db.db
      .update(partidos)
      .set({ cerradoEn: sql`now() - interval '49 hours'` })
      .where(eq(partidos.id, id));
    const viejo = (p: PasoVivo): PasoVivo => ({ ...p, haceMs: p.haceMs + 72 * 60 * MIN });
    const { resultados, estado } = await mandar(diana, id, [
      viejo(ev(50, { jugadorId: mateo })),
      viejo(ev(51, { equipoOrigen: 'rival', jugadorId: undefined })),
    ]);
    expect(resultados.map((r) => r.resultado)).toEqual(['rechazado', 'rechazado']);
    expect(estado.marcador).toEqual({ propio: 1, rival: 0 });
    const ruta = `/partidos/${id}/vivo/repetidos/${idDe(duda)}`;
    await pedir(diana, 'put', ruta, { esElMismo: false }).expect(409);
    // El entrenador todavía puede responder la duda.
    expect((await decidir(profe, id, idDe(duda), false)).marcador).toEqual({ propio: 2, rival: 0 });
  });

  it('quien registra ve los nombres completos desde que la academia acepta los términos', async () => {
    const id = await crear();
    const nombres = async () => (await ver(diana, id)).jugadores.map((j) => j.nombre);
    expect(await nombres()).not.toContain('Mateo Cruz');
    const pendiente = async (quien: Quien) =>
      (
        (await pedir(quien, 'get', '/yo').expect(200)).body as {
          academias: { terminosPorAceptar: string | null }[];
        }
      ).academias[0].terminosPorAceptar;
    expect(await pendiente(directora)).toBe('v2');
    expect(await pendiente(profe)).toBeNull();
    const ruta = `/academias/${academiaId}/terminos`;
    const acepta = { version: 'v2', autorizaciones: true };
    await pedir(directora, 'post', ruta, { ...acepta, autorizaciones: false }).expect(400);
    await pedir(directora, 'post', ruta, { ...acepta, version: 'v1' }).expect(409);
    await pedir(profe, 'post', ruta, acepta).expect(403);
    await pedir(diana, 'post', ruta, acepta).expect(403);
    await pedir(directora, 'post', ruta, acepta).expect(204);
    await pedir(directora, 'post', ruta, acepta).expect(204);
    expect(await pendiente(directora)).toBeNull();
    expect(await nombres()).toContain('Mateo Cruz');
  });
});
