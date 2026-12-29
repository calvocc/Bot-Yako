import { randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import type { ListaEquipo, MarcaRecibida } from '../src/api/lista.service';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { EventosDominio } from '../src/core/eventos-dominio/eventos-dominio.service';
import { DbService } from '../src/db/db.service';
import {
  academias,
  entrenamientoMarcas,
  entrenamientoPresentes,
  entrenamientos,
  jugadores,
  usuarios,
  usuariosEquipos,
} from '../src/db/schema';
import { diaSemanaDe, EntrenamientosService } from '../src/entrenamientos/entrenamientos.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { NinosService } from '../src/ninos/ninos.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';

/** Pasar lista desde el panel, con dos personas y con marcas que llegan tarde. */
describe('Pasar lista de entrenamiento (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let entrenos: EntrenamientosService;
  const hoy = hoyLocal();
  const creados: string[] = [];
  const profe = { id: '', token: '' };
  const laura = { id: '', token: '' };
  const mira = { id: '', token: '' };
  let academiaId: string;
  let equipoId: string;
  let ninos: string[];

  const pedir = (
    quien: typeof profe,
    metodo: 'get' | 'put' | 'post',
    ruta: string,
    cuerpo?: object,
  ) =>
    request(app.getHttpServer() as App)
      [metodo](`/api/v1/equipos/${equipoId}${ruta}`)
      .set('Authorization', `Bearer ${quien.token}`)
      .send(cuerpo);
  const ver = async (quien = profe) =>
    (await pedir(quien, 'get', '/lista').expect(200)).body as ListaEquipo;
  const pasar = async (
    quien: typeof profe,
    marcas: [number, boolean, number?][],
    fecha = hoy,
  ): Promise<ListaEquipo['entrenos'][number]> => {
    const cuerpo: MarcaRecibida[] = marcas.map(([i, presente, haceSegundos]) => ({
      jugadorId: ninos[i],
      presente,
      haceSegundos,
    }));
    const r = await pedir(quien, 'put', `/lista/${fecha}`, { marcas: cuerpo }).expect(200);

    return (r.body as ListaEquipo).entrenos.find((e) => e.fecha === fecha)!;
  };
  const llegaron = (e: { presentes: string[] }) =>
    e.presentes.map((id) => ninos.indexOf(id)).sort();

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = app.get(DbService);
    entrenos = app.get(EntrenamientosService);
    for (const [quien, nombre] of [
      [profe, 'Diego Mora'],
      [laura, 'Laura Gil'],
      [mira, 'Marta Solo Mira'],
    ] as const) {
      const [u] = await db.db.insert(usuarios).values({ nombre }).returning();
      quien.id = u.id;
      quien.token = (await app.get(SesionesService).crear(u.id, 'academia', 'test')).token;
      creados.push(u.id);
    }
    academiaId = (await app.get(AcademiasService).crear(`Lista ${randomUUID()}`)).id;
  });

  beforeEach(async () => {
    equipoId = (
      await app
        .get(EquiposService)
        .crear(
          academiaId,
          `Cóndores ${randomUUID()}`,
          { cantidadTiempos: 2, minutosPorTiempo: 25 },
          profe.id,
        )
    ).id;
    await db.db.insert(usuariosEquipos).values([
      { usuarioId: laura.id, equipoId, rol: 'editor' },
      { usuarioId: mira.id, equipoId, rol: 'viewer' },
    ]);
    ninos = [];
    for (const [i, nombre] of [
      'Emilio Castro',
      'Andrés Medina',
      'Samuel Ortiz',
      'Simón Peña',
    ].entries()) {
      ninos.push((await app.get(JugadoresService).crear(equipoId, nombre, i + 1)).id);
    }
  });

  afterAll(async () => {
    await db.db.delete(academias).where(eq(academias.id, academiaId));
    await db.db.delete(usuarios).where(inArray(usuarios.id, creados));
    await app.close();
  });

  it('entrena todas las semanas: la lista de hoy crea el entrenamiento y queda completa', async () => {
    const r = await pedir(profe, 'post', '/entrenamientos', {
      desde: hoy,
      dias: [diaSemanaDe(hoy)],
      objetivo: 'Salida desde el arquero',
    }).expect(200);
    expect(r.body).toMatchObject({
      reglas: [{ dia: diaSemanaDe(hoy), desde: hoy }],
      entrenos: [
        { fecha: hoy, objetivo: 'Salida desde el arquero', tomada: false, faltaron: null },
      ],
    });

    const lista = await pasar(profe, [
      [0, true, 5],
      [1, true, 4],
      [2, false],
      [3, false],
    ]);
    expect(lista).toMatchObject({
      tomada: true,
      pasaron: [{ nombre: 'Diego Mora', soyYo: true }],
    });
    expect(llegaron(lista)).toEqual([0, 1]);
    expect(lista.faltaron?.toSorted()).toEqual([ninos[2], ninos[3]].toSorted());
    // Lo mismo que lee todo lo demás (bot, familias, insignias).
    const detalle = await entrenos.detalleDeSesion(equipoId, hoy);
    expect(detalle?.jugadores.map((j) => j.presente)).toEqual([true, true, false, false]);
  });

  it('dos personas a la vez: gana la última marca de cada niño, no la que llega de última', async () => {
    await entrenos.crearPuntual(equipoId, hoy, profe.id);
    // Laura marca hace un minuto; el profe marcó hace una hora y su celular apenas envía.
    await pasar(laura, [
      [0, false, 60],
      [1, true, 60],
      [2, false],
      [3, false],
    ]);
    const lista = await pasar(profe, [
      [0, true, 3600],
      [1, false, 3600],
      [2, true, 3600],
      [3, false],
    ]);

    // El 2 lo tocó solo el profe: que Laura no lo tocara no lo borra.
    expect(llegaron(lista)).toEqual([1, 2]);
    expect(lista.pasaron).toHaveLength(2);
    expect((await ver(laura)).entrenos[0].pasaron).toContainEqual({
      nombre: 'Diego Mora',
      soyYo: false,
    });
  });

  it('volver a mandar la misma lista no la cambia, y a la vez tampoco se pierde nada', async () => {
    await entrenos.crearRecurrente(equipoId, [diaSemanaDe(hoy)], profe.id);
    const listas = await Promise.all([
      pasar(profe, [
        [0, true, 1],
        [1, false],
        [2, false],
        [3, false],
      ]),
      pasar(laura, [
        [0, false],
        [1, true, 1],
        [2, false],
        [3, false],
      ]),
      pasar(profe, [
        [0, true, 1],
        [1, false],
        [2, false],
        [3, false],
      ]),
    ]);
    expect(listas).toHaveLength(3);
    expect(llegaron((await ver()).entrenos[0])).toEqual([0, 1]);
    const filas = await db.db
      .select()
      .from(entrenamientos)
      .where(eq(entrenamientos.equipoId, equipoId));
    expect(filas).toHaveLength(1);
  });

  it('una lista de antes se conserva: tocar a uno no quita a los demás', async () => {
    const { id } = await entrenos.crearPuntual(equipoId, hoy, laura.id);
    await db.db
      .insert(entrenamientoPresentes)
      .values(
        [0, 1].map((i) => ({ entrenamientoId: id, jugadorId: ninos[i], creadoPor: laura.id })),
      );
    expect((await ver()).entrenos[0]).toMatchObject({ tomada: true, faltaron: null });

    const lista = await pasar(profe, [
      [0, true],
      [1, false, 1],
      [2, true, 1],
      [3, false],
    ]);
    expect(llegaron(lista)).toEqual([0, 2]);
    expect(lista.faltaron?.toSorted()).toEqual([ninos[1], ninos[3]].toSorted());
    expect(lista.pasaron).toHaveLength(2);
  });

  it('el bot y el panel ven lo mismo, y «no vino nadie» ya no queda pendiente', async () => {
    const { id } = await entrenos.crearPuntual(equipoId, hoy, profe.id);
    await pasar(profe, [
      [0, false],
      [1, false],
      [2, false],
      [3, false],
    ]);
    const [lista] = (await ver()).entrenos;
    expect(lista).toMatchObject({ tomada: true, presentes: [] });
    expect(lista.faltaron).toHaveLength(4);
    expect(await entrenos.pendientesDeAsistencia(equipoId)).toEqual([]);

    // Lo del bot es de ahora: una marca vieja que llega después no lo cambia.
    await entrenos.guardarPresentes(id, laura.id, [ninos[3]]);
    expect(
      llegaron(
        await pasar(profe, [
          [3, false, 600],
          [0, true, 600],
        ]),
      ),
    ).toEqual([3]);
    expect(llegaron(await pasar(profe, [[0, true, 0]]))).toEqual([0, 3]);
  });

  it('pregunta «¿cómo te fue?» solo por los que entran y solo de hoy o ayer', async () => {
    const avisa = jest.spyOn(app.get(EventosDominio), 'emitirAsistenciaGuardada');
    const vieja = sumarDias(hoy, -5);
    await entrenos.crearPuntual(equipoId, hoy, profe.id);
    await entrenos.crearPuntual(equipoId, vieja, profe.id);
    await pasar(profe, [[0, true, 1]]);
    await pasar(profe, [
      [0, true, 0],
      [1, true, 0],
    ]);
    await pasar(profe, [[2, true, 1]], vieja);
    expect(avisa.mock.calls.map(([e]) => e.jugadorIds)).toEqual([[ninos[0]], [ninos[1]]]);
    avisa.mockRestore();
  });

  it('solo días de entrenamiento que ya llegaron, y quien salió del equipo no frena la lista', async () => {
    await pedir(profe, 'put', `/lista/${hoy}`, {
      marcas: [{ jugadorId: ninos[0], presente: true }],
    }).expect(404);
    await pedir(profe, 'post', '/entrenamientos', { desde: sumarDias(hoy, 3) }).expect(200);
    await pedir(profe, 'put', `/lista/${sumarDias(hoy, 3)}`, {
      marcas: [{ jugadorId: ninos[0], presente: true }],
    }).expect(400);

    await entrenos.crearPuntual(equipoId, hoy, profe.id);
    await db.db.update(jugadores).set({ activo: false }).where(eq(jugadores.id, ninos[3]));
    expect(
      llegaron(
        await pasar(profe, [
          [0, true, 1],
          [3, true, 1],
        ]),
      ),
    ).toEqual([0]);
  });

  it('una regla desde una fecha futura no vale antes, y no se repiten días', async () => {
    const enUnaSemana = sumarDias(hoy, 7);
    const dias = [diaSemanaDe(hoy)];
    await pedir(profe, 'post', '/entrenamientos', { desde: enUnaSemana, dias }).expect(200);
    expect(await entrenos.asegurarSesionDeHoy(equipoId, profe.id)).toBeNull();
    expect(await entrenos.proximaFechaRecurrente(equipoId)).toBe(enUnaSemana);
    expect(await entrenos.proximasFechas(equipoId, 7)).toEqual([]);
    await pedir(profe, 'post', '/entrenamientos', { desde: enUnaSemana, dias }).expect(409);

    // Sin objetivo no se crea nada por adelantado, salvo el de esa misma fecha.
    await pedir(profe, 'post', '/entrenamientos', { desde: sumarDias(hoy, -1), dias }).expect(400);
    await pedir(profe, 'post', '/entrenamientos', { desde: '2026-02-30' }).expect(400);
    await pedir(profe, 'post', '/entrenamientos', { desde: hoy, dias: [7] }).expect(400);
  });

  it('la primera de cada semana queda con su regla y su objetivo, sin pisar el que ya había', async () => {
    const lunes = sumarDias(hoy, 3);
    const martes = sumarDias(hoy, 4);
    const agregar = (cuerpo: object) => pedir(profe, 'post', '/entrenamientos', cuerpo).expect(200);
    await agregar({ desde: martes, objetivo: 'Pases' });
    await agregar({ desde: hoy, dias: [diaSemanaDe(lunes)], objetivo: 'Remates' });
    await agregar({ desde: martes, dias: [diaSemanaDe(martes)], objetivo: 'Centros' });
    await agregar({ desde: martes, objetivo: 'Otro' });

    const filas = await db.db
      .select()
      .from(entrenamientos)
      .where(eq(entrenamientos.equipoId, equipoId))
      .orderBy(entrenamientos.fecha);
    expect(filas).toMatchObject([
      { fecha: lunes, objetivo: 'Remates', recurrenteId: expect.any(String) as string },
      { fecha: martes, objetivo: 'Pases', recurrenteId: null },
    ]);
  });

  it('acepta equipos de más de 100 niños y avisa si el entrenamiento ya no existe', async () => {
    await entrenos.crearPuntual(equipoId, hoy, profe.id);
    const marcas = (cuantos: number) => [
      { jugadorId: ninos[0], presente: true, haceSegundos: 1 },
      ...Array.from({ length: cuantos - 1 }, () => ({ jugadorId: randomUUID(), presente: false })),
    ];
    await pedir(profe, 'put', `/lista/${hoy}`, { marcas: marcas(500) }).expect(200);
    await pedir(profe, 'put', `/lista/${hoy}`, { marcas: marcas(501) }).expect(400);
    await expect(entrenos.guardarPresentes(randomUUID(), profe.id, [])).rejects.toThrow(
      'ya no existe',
    );
  });

  it('una lista de un día de la semana que nadie abrió se puede completar después', async () => {
    const ayer = sumarDias(hoy, -1);
    await entrenos.crearRecurrente(equipoId, [diaSemanaDe(ayer)], profe.id, sumarDias(hoy, -10));
    const lista = await pasar(profe, [[1, true, 90_000]], ayer);
    expect(llegaron(lista)).toEqual([1]);
    const [fila] = await db.db
      .select()
      .from(entrenamientos)
      .where(and(eq(entrenamientos.equipoId, equipoId), eq(entrenamientos.fecha, ayer)));
    expect(fila.recurrenteId).not.toBeNull();
    // Antes de que empezara la regla no había entrenamiento.
    await pedir(profe, 'put', `/lista/${sumarDias(ayer, -14)}`, {
      marcas: [{ jugadorId: ninos[0], presente: true }],
    }).expect(404);
  });

  it('solo quien edita el equipo: ni quien solo mira, ni un acudiente, ni otra academia', async () => {
    const mama = await app.get(SesionesService).crear(laura.id, 'familia', 'test');
    const [ajeno] = await db.db.insert(usuarios).values({ nombre: 'Ajeno' }).returning();
    creados.push(ajeno.id);
    const otro = await app.get(SesionesService).crear(ajeno.id, 'academia', 'test');
    const marcas = [{ jugadorId: ninos[0], presente: true }];
    for (const [token, estado] of [
      [mira.token, 403],
      [mama.token, 403],
      [otro.token, 404],
    ] as const) {
      const quien = { id: '', token };
      await pedir(quien, 'get', '/lista').expect(estado);
      await pedir(quien, 'put', `/lista/${hoy}`, { marcas }).expect(estado);
      await pedir(quien, 'post', '/entrenamientos', { desde: hoy }).expect(estado);
    }
  });

  it('unir dos fichas del mismo niño conserva su lista', async () => {
    const { id } = await entrenos.crearPuntual(equipoId, hoy, profe.id);
    await entrenos.crearPuntual(equipoId, sumarDias(hoy, -1), profe.id);
    await pasar(profe, [
      [0, false, 1],
      [1, true, 1],
    ]);
    await pasar(profe, [[1, true, 1]], sumarDias(hoy, -1));
    const fichas = await db.db.select().from(jugadores).where(inArray(jugadores.id, ninos));
    const persona = (i: number) => fichas.find((f) => f.id === ninos[i])!.personaId!;
    await app.get(NinosService).fusionar(academiaId, persona(0), persona(1), profe.id);

    const marcas = await db.db
      .select()
      .from(entrenamientoMarcas)
      .where(inArray(entrenamientoMarcas.jugadorId, [ninos[0], ninos[1]]));
    expect(marcas.map((m) => m.jugadorId)).toEqual([ninos[0], ninos[0]]);
    expect(marcas.find((m) => m.entrenamientoId === id)?.presente).toBe(true);
  });

  it('al unir fichas queda la hora más nueva: una lista vieja que llega tarde no la cambia', async () => {
    await entrenos.crearPuntual(equipoId, hoy, profe.id);
    await pasar(profe, [
      [0, false],
      [1, true, 60],
    ]);
    const fichas = await db.db.select().from(jugadores).where(inArray(jugadores.id, ninos));
    const persona = (i: number) => fichas.find((f) => f.id === ninos[i])!.personaId!;
    await app.get(NinosService).fusionar(academiaId, persona(0), persona(1), profe.id);

    expect(llegaron(await pasar(laura, [[0, false, 3600]]))).toEqual([0]);
    expect(llegaron(await pasar(laura, [[0, false, 5]]))).toEqual([]);
  });
});
