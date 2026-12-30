import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { textoDePrueba } from '../src/channels/testing/fake.adapter';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { NinosService } from '../src/ninos/ninos.service';
import { OrganizacionModule } from '../src/organizacion.module';

interface Guardado {
  jugadorId: string;
  personaId: string;
  nombre: string;
  dorsal: number | null;
  acudientes: { nombre: string }[];
  invitacion: { enlace: string } | null;
  acudienteOmitido: boolean;
}

const PERSONAS = { admin: '981001', coordina: '981002', entrena: '981003', otro: '981004' };

describe('equipos y jugadores desde el panel (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let membresias: MembresiasService;
  let equipos: EquiposService;
  let academiaId: string;
  let ajenaId: string;
  let condores: string;
  let delfines: string;
  let coordinaFicha: string;
  let entrenaFicha: string;
  const ids = {} as Record<keyof typeof PERSONAS, string>;
  const tokens = {} as Record<keyof typeof PERSONAS, string>;

  const api = (
    metodo: 'get' | 'post' | 'patch' | 'delete',
    ruta: string,
    quien: keyof typeof PERSONAS = 'admin',
  ) =>
    request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${tokens[quien]}`);
  const uno = async <T extends Record<string, unknown>>(consulta: ReturnType<typeof sql>) =>
    (await db.db.execute<T>(consulta))[0];
  const deEquipo = (id: string, resto = '') => `/academias/${academiaId}/equipos/${id}${resto}`;
  const agregar = async (equipo: string, datos: Record<string, unknown>) =>
    (await api('post', `/equipos/${equipo}/jugadores`).send(datos).expect(201)).body as Guardado;
  const crearEquipo = async (nombre: string) =>
    (
      (
        await api('post', `/academias/${academiaId}/equipos`)
          .send({ nombre, tiempos: 2, minutos: 25 })
          .expect(201)
      ).body as { id: string }
    ).id;
  const plantilla = (equipo: string) =>
    db.db.execute<{ nombre: string; dorsal: number | null; activo: boolean }>(sql`
      select nombre, dorsal, activo from jugadores where equipo_id = ${equipo} order by nombre`);

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        ApiModule,
      ],
    }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = app.get(DbService);
    membresias = app.get(MembresiasService);
    equipos = app.get(EquiposService);

    for (const [quien, canalUserId] of Object.entries(PERSONAS)) {
      const id = await app
        .get(IdentidadService)
        .resolverUsuario(textoDePrueba('', { canalUserId, chatId: canalUserId, nombre: quien }));
      ids[quien as keyof typeof PERSONAS] = id;
      tokens[quien as keyof typeof PERSONAS] = (
        await app.get(SesionesService).crear(id, 'academia')
      ).token;
    }
    academiaId = (await app.get(AcademiasService).crear('PLA Semillas')).id;
    ajenaId = (await app.get(AcademiasService).crear('PLA Ajena')).id;
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
    condores = (await equipos.crear(academiaId, 'Cóndores', formato, ids.admin)).id;
    delfines = (await equipos.crear(academiaId, 'Delfines', formato, ids.admin)).id;
    await equipos.crear(ajenaId, 'Halcones', formato, ids.otro);

    const personal = async (
      quien: keyof typeof PERSONAS,
      todos: boolean,
      permisos: string[],
      equipo?: string,
    ) => {
      const fila = await uno<{ id: string }>(sql`
        insert into academia_personal
          (academia_id, usuario_id, nombre, estado, rol_base, todos_los_equipos, permisos)
        values (${academiaId}, ${ids[quien]}, ${quien}, 'activo', 'editor', ${todos},
          ${JSON.stringify(permisos)}::jsonb) returning id`);
      if (equipo) {
        await db.db.execute(sql`insert into academia_personal_equipos
          (personal_id, equipo_id, rol_equipo) values (${fila.id}, ${equipo}, 'editor')`);
        await membresias.asignarRol(ids[quien], equipo, 'editor');
      }
      return fila.id;
    };
    coordinaFicha = await personal('coordina', true, [
      'equipos_ver',
      'equipos_editar',
      'ninos_ver',
      'ninos_editar',
    ]);
    entrenaFicha = await personal('entrena', false, ['equipos_ver', 'equipos_editar'], condores);
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre = 'Copa PLA'`);
    await db.db.execute(sql`delete from academias where id in (${academiaId}, ${ajenaId})`);
    await db.db.execute(
      sql`delete from usuarios where id in (${sql.join(
        Object.values(ids).map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
    await app.close();
  });

  describe('equipos', () => {
    it('quien coordina crea uno con entrenador, y no se vuelve director por eso', async () => {
      const opciones = await api('get', `/academias/${academiaId}/opciones-equipo`, 'coordina');
      expect(opciones.status).toBe(200);
      expect((opciones.body as { entrenadores: { id: string }[] }).entrenadores).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: entrenaFicha })]),
      );

      const { body } = (await api('post', `/academias/${academiaId}/equipos`, 'coordina')
        .send({ nombre: ' Jaguares  ', tiempos: 4, minutos: 12, entrenadorIds: [entrenaFicha] })
        .expect(201)) as { body: unknown };
      const jaguares = body as { id: string; nombre: string; entrenadorIds: string[] };
      expect(jaguares).toMatchObject({
        nombre: 'Jaguares',
        tiempos: 4,
        minutos: 12,
        entrenadorIds: [entrenaFicha],
      });
      const roles = await db.db.execute<{ usuario_id: string; rol: string }>(
        sql`select usuario_id, rol from usuarios_equipos where equipo_id = ${jaguares.id}`,
      );
      expect(Object.fromEntries(roles.map((r) => [r.usuario_id, r.rol]))).toEqual({
        [ids.admin]: 'admin',
        [ids.coordina]: 'editor',
        [ids.entrena]: 'editor',
      });
      // Cambiar de entrenador no deja por fuera a quien coordina.
      await api('patch', deEquipo(jaguares.id, '/configuracion'), 'coordina')
        .send({ entrenadorIds: [] })
        .expect(200);
      expect(await membresias.rolEn(ids.coordina, jaguares.id)).toBe('editor');
      expect(await membresias.rolEn(ids.entrena, jaguares.id)).toBeNull();
      expect(coordinaFicha).toBeDefined();
    });

    it('un entrenador de un equipo no crea, edita ni archiva equipos', async () => {
      const datos = { nombre: 'Pumas', tiempos: 2, minutos: 25 };
      await api('post', `/academias/${academiaId}/equipos`, 'entrena').send(datos).expect(403);
      await api('patch', deEquipo(condores, '/configuracion'), 'entrena')
        .send({ nombre: 'Pumas' })
        .expect(403);
      await api('post', deEquipo(condores, '/archivar'), 'entrena')
        .send({ ninos: 'sin_equipo' })
        .expect(403);
      await api('post', `/academias/${academiaId}/equipos`, 'otro').send(datos).expect(404);
      for (const falta of [{}, { nombre: 'Pumas' }, { nombre: 'Pumas', tiempos: 2 }]) {
        await api('post', `/academias/${academiaId}/equipos`).send(falta).expect(400);
      }
    });

    it('edita lo que viene y no repite nombres', async () => {
      const id = await crearEquipo('Tucanes');
      const { body } = (await api('patch', deEquipo(id, '/configuracion'))
        .send({ minutos: 30 })
        .expect(200)) as { body: unknown };
      expect(body).toMatchObject({ nombre: 'Tucanes', tiempos: 2, minutos: 30 });

      const choca = await api('patch', deEquipo(id, '/configuracion')).send({ nombre: 'delfines' });
      expect(choca.status).toBe(409);
      expect(choca.body).toMatchObject({ codigo: 'nombre_repetido', archivado: false });
      await api('patch', deEquipo(id, '/configuracion')).send({ nombre: null }).expect(400);
      await api('patch', deEquipo(id, '/configuracion')).send({ nombre: 'TUCANES' }).expect(200);
      // De otra academia no se puede nada.
      const [ajeno] = await equipos.deAcademia(ajenaId);
      await api('patch', deEquipo(ajeno.id, '/configuracion')).send({ minutos: 5 }).expect(404);
    });
  });

  describe('entrenadores', () => {
    const guardar = (equipo: string, entrenadorIds: string[]) =>
      api('patch', deEquipo(equipo, '/configuracion')).send({ entrenadorIds }).expect(200);

    it('quien dirige puede entrenar un equipo sin dejar de ser su admin', async () => {
      const id = await crearEquipo('Panteras');
      const { body } = (await api('get', `/academias/${academiaId}/opciones-equipo`).expect(
        200,
      )) as { body: { entrenadores: { id: string; nombre: string }[] } };
      const director = body.entrenadores.find((e) => e.nombre === 'admin')!;
      const res = (await guardar(id, [director.id])) as { body: { entrenadorIds: string[] } };
      expect(res.body.entrenadorIds).toHaveLength(1);
      expect(await membresias.rolEn(ids.admin, id)).toBe('admin');
    });

    it('quien entró con un código sale del bot, y un suspendido conserva su equipo', async () => {
      const id = await crearEquipo('Búhos');
      // Tiene ficha, pero a este equipo entró por el bot.
      await membresias.asignarRol(ids.entrena, id, 'editor');
      await guardar(id, [coordinaFicha]);
      expect(await membresias.rolEn(ids.entrena, id)).toBeNull();

      await guardar(id, [coordinaFicha, entrenaFicha]);
      await db.db.execute(
        sql`update academia_personal set estado = 'suspendido' where id = ${entrenaFicha}`,
      );
      await guardar(id, [coordinaFicha]);
      await db.db.execute(
        sql`update academia_personal set estado = 'activo' where id = ${entrenaFicha}`,
      );
      const vuelta = await api('get', deEquipo(id, '/configuracion')).expect(200);
      expect((vuelta.body as { entrenadorIds: string[] }).entrenadorIds).toContain(entrenaFicha);
      await guardar(id, []);
    });
  });

  describe('jugadores', () => {
    it('guarda al niño con su acudiente y deja la invitación lista', async () => {
      const g = await agregar(condores, {
        nombre: 'Jacob  Rojas',
        dorsal: 10,
        posicion: 'delantero',
        fechaNacimiento: '2016-04-12',
        acudiente: { nombre: 'Diana Rojas', celular: '300 555 0142', parentesco: 'Mamá' },
      });
      expect(g).toMatchObject({ nombre: 'Jacob Rojas', dorsal: 10, acudienteOmitido: false });
      expect(g.acudientes).toHaveLength(1);
      expect(g.invitacion?.enlace).toContain('/acudiente/');

      const ocupado = await api('post', `/equipos/${condores}/jugadores`).send({
        nombre: 'Mateo Ruiz',
        dorsal: 10,
      });
      expect(ocupado.status).toBe(409);
      expect(ocupado.body).toMatchObject({ codigo: 'dorsal_ocupado', ocupadoPor: 'Jacob Rojas' });
      const sueltos = await uno<{ n: number }>(
        sql`select count(*)::int as n from personas where academia_id = ${academiaId} and nombre = 'Mateo Ruiz'`,
      );
      expect(sueltos.n).toBe(0);
    });

    it('si se llama igual pregunta, y el mismo queda en los dos equipos sin duplicarse', async () => {
      const pregunta = await api('post', `/equipos/${delfines}/jugadores`).send({
        nombre: 'jacob rojas',
      });
      expect(pregunta.status).toBe(409);
      const { candidatos } = pregunta.body as {
        candidatos: { personaId: string; equipos: { nombre: string }[] }[];
      };
      expect(candidatos).toHaveLength(1);
      expect(candidatos[0].equipos[0].nombre).toBe('Cóndores');

      const mismo = await agregar(delfines, {
        nombre: 'jacob rojas',
        personaId: candidatos[0].personaId,
        acudiente: { nombre: 'Diana', celular: '3005550142' },
      });
      expect(mismo).toMatchObject({
        personaId: candidatos[0].personaId,
        nombre: 'Jacob Rojas',
        acudienteOmitido: true,
        invitacion: null,
      });
      expect(mismo.acudientes).toHaveLength(1);

      const otro = await agregar(delfines, { nombre: 'Jacob Rojas', esOtro: true });
      expect(otro.personaId).not.toBe(candidatos[0].personaId);
      await api('post', `/equipos/${delfines}/jugadores`)
        .send({ nombre: 'Jacob Rojas', personaId: ids.admin })
        .expect(404);
    });

    it('el entrenador agrega en el suyo, sin acudientes, y no en otro equipo', async () => {
      const ruta = `/equipos/${condores}/jugadores`;
      await api('post', ruta, 'entrena').send({ nombre: 'Emilio Castro' }).expect(201);
      await api('post', ruta, 'entrena')
        .send({ nombre: 'Leo Paz', acudiente: { nombre: 'Rosa', celular: '3005550199' } })
        .expect(403);
      await api('post', `/equipos/${delfines}/jugadores`, 'entrena')
        .send({ nombre: 'Leo Paz' })
        .expect(404);
      await api('post', ruta, 'otro').send({ nombre: 'Leo Paz' }).expect(404);

      // De un niño de otro equipo solo sabe que existe, y no se lo lleva.
      const ajeno = await agregar(delfines, {
        nombre: 'Noah Cruz',
        dorsal: 77,
        fechaNacimiento: '2016-01-05',
      });
      const pregunta = await api('post', ruta, 'entrena').send({ nombre: 'Noah Cruz' });
      expect(pregunta.body).toMatchObject({
        codigo: 'posible_mismo',
        candidatos: [{ fechaNacimiento: null, equipos: [], vinculable: false }],
      });
      const lista = await api('post', `${ruta}/revisar`, 'entrena').send({ texto: 'Noah Cruz' });
      expect(JSON.stringify(lista.body)).not.toMatch(/2016-01-05|Delfines/);
      await api('post', ruta, 'entrena')
        .send({ nombre: 'Noah Cruz', personaId: ajeno.personaId })
        .expect(403);
      await api('post', ruta).send({ nombre: '12' }).expect(400);
      await api('post', ruta)
        .send({ nombre: 'Leo Paz', fechaNacimiento: '2016-02-31' })
        .expect(400);
    });

    it('revisa una lista pegada sin guardar, y el lote guarda los que puede', async () => {
      const { body } = (await api('post', `/equipos/${condores}/jugadores/revisar`)
        .send({
          texto:
            'Nombre\tDorsal\n1. Samuel Ortiz, 4, Laura Ortiz, 3005550111\nMartín Gil, 10\n' +
            'Jacob Rojas, 7\nTomás Vega, 4\nSamuel Ortiz\nNico Díaz, 9, Ana Díaz, 123',
        })
        .expect(200)) as { body: unknown };
      const { jugadores } = body as {
        jugadores: {
          nombre: string;
          listo: boolean;
          dorsalOcupadoPor: string | null;
          posiblesMismos: unknown[];
          repetidoEnLista: boolean;
          acudienteIncompleto: unknown;
        }[];
      };
      expect(jugadores.map((j) => [j.nombre, j.listo])).toEqual([
        ['Samuel Ortiz', true],
        ['Martín Gil', false],
        ['Jacob Rojas', false],
        ['Tomás Vega', false],
        ['Samuel Ortiz', false],
        ['Nico Díaz', false],
      ]);
      expect(jugadores[1].dorsalOcupadoPor).toBe('Jacob Rojas');
      expect(jugadores[2].posiblesMismos).toHaveLength(2);
      expect(jugadores[3].dorsalOcupadoPor).toBe('Samuel Ortiz');
      expect(jugadores[4].repetidoEnLista).toBe(true);
      expect(jugadores[5].acudienteIncompleto).toEqual({ nombre: 'Ana Díaz', celular: '123' });
      expect(await plantilla(condores)).toHaveLength(2);

      const lote = await api('post', `/equipos/${condores}/jugadores/lote`)
        .send({
          jugadores: [
            {
              nombre: 'Samuel Ortiz',
              dorsal: 4,
              acudiente: { nombre: 'Laura Ortiz', celular: '3005550111' },
            },
            { nombre: 'Martín Gil', dorsal: 10 },
            { nombre: 'Tomás Vega', dorsal: 5 },
          ],
        })
        .expect(200);
      expect(lote.body).toMatchObject({
        guardados: [
          { indice: 0, nombre: 'Samuel Ortiz' },
          { indice: 2, nombre: 'Tomás Vega' },
        ],
        pendientes: [{ indice: 1, error: { codigo: 'dorsal_ocupado', ocupadoPor: 'Jacob Rojas' } }],
      });
      await api('post', `/equipos/${condores}/jugadores/revisar`)
        .send({ texto: '1\n2\n' })
        .expect(400);
    });

    it('trae de otro equipo con su acudiente vinculado, y lo saca sin retirarlo', async () => {
      const tigres = await crearEquipo('Tigres');
      const samuel = await uno<{ id: string; persona_id: string }>(
        sql`select id, persona_id from jugadores where equipo_id = ${condores} and nombre = 'Samuel Ortiz'`,
      );
      await db.db.execute(sql`update acudientes_contacto set usuario_id = ${ids.otro}
        where persona_id = ${samuel.persona_id}`);

      const { body } = (await api('get', `/equipos/${tigres}/jugadores/disponibles`).expect(
        200,
      )) as { body: unknown };
      expect((body as { ninos: { nombre: string }[] }).ninos.map((n) => n.nombre)).toContain(
        'Samuel Ortiz',
      );
      const traido = await api('post', `/equipos/${tigres}/jugadores/traer`)
        .send({ personaIds: [samuel.persona_id] })
        .expect(200);
      const [enTigres] = (traido.body as { jugadores: Guardado[] }).jugadores;
      expect(enTigres).toMatchObject({ nombre: 'Samuel Ortiz', dorsal: 4 });
      const vinculo = await uno<{ n: number }>(sql`select count(*)::int as n from usuarios_jugadores
        where usuario_id = ${ids.otro} and jugador_id = ${enTigres.jugadorId}`);
      expect(vinculo.n).toBe(1);
      expect((await plantilla(condores)).find((j) => j.nombre === 'Samuel Ortiz')?.activo).toBe(
        true,
      );

      await api('delete', `/equipos/${condores}/jugadores/${samuel.id}`).expect(204);
      const persona = await uno<{ estado: string }>(
        sql`select estado from personas where id = ${samuel.persona_id}`,
      );
      expect(persona.estado).toBe('activo');
      // El dorsal quedó libre: si alguien lo toma, vuelve sin número.
      await agregar(condores, { nombre: 'Bruno Lara', dorsal: 4 });
      const fuera = await api('get', `/equipos/${condores}/jugadores/salieron`).expect(200);
      expect(fuera.body).toMatchObject({
        jugadores: [{ nombre: 'Samuel Ortiz', retirado: false }],
      });
      const vuelta = await api(
        'post',
        `/equipos/${condores}/jugadores/${samuel.id}/devolver`,
      ).expect(200);
      expect(vuelta.body).toMatchObject({ jugadorId: samuel.id, dorsal: null });
    });

    it('un retirado se reconoce, y agregarlo lo reactiva solo si puede hacerlo', async () => {
      const g = await agregar(condores, { nombre: 'Iker Mora' });
      await db.db.execute(sql`update personas set estado = 'inactivo' where id = ${g.personaId}`);
      await db.db.execute(sql`update personas_periodos_activos set hasta = current_date
        where persona_id = ${g.personaId}`);
      const ruta = `/equipos/${condores}/jugadores`;
      const pregunta = await api('post', ruta).send({ nombre: 'Iker Mora' }).expect(409);
      expect(pregunta.body).toMatchObject({ candidatos: [{ retirado: true }] });

      const si = {
        nombre: 'Iker Mora',
        personaId: g.personaId,
        dorsal: 33,
        posicion: 'arquero',
        fechaNacimiento: '2016-06-01',
      };
      await api('post', ruta, 'entrena').send(si).expect(403);
      await api('post', ruta)
        .send({ ...si, dorsal: 10 })
        .expect(409);
      const vuelto = await api('post', ruta).send(si).expect(201);
      expect(vuelto.body).toMatchObject({ jugadorId: g.jugadorId, dorsal: 33 });
      const ficha = await uno(sql`select posicion, fecha_nacimiento::text as nace
        from jugadores where id = ${g.jugadorId}`);
      expect(ficha).toEqual({ posicion: 'arquero', nace: '2016-06-01' });
      const persona = await uno<{ estado: string; abiertos: number }>(sql`
        select estado, (select count(*)::int from personas_periodos_activos
          where persona_id = ${g.personaId} and hasta is null) as abiertos
        from personas where id = ${g.personaId}`);
      expect(persona).toEqual({ estado: 'activo', abiertos: 1 });
    });

    it('edita al niño en todos sus equipos, con un dorsal en cada uno', async () => {
      const jacob = await uno<{ persona_id: string }>(
        sql`select persona_id from jugadores where equipo_id = ${condores} and nombre = 'Jacob Rojas'`,
      );
      const ruta = `/academias/${academiaId}/ninos/${jacob.persona_id}`;
      const { body } = (await api('patch', ruta)
        .send({
          nombre: 'Jacob Rojas Paz',
          posicion: 'defensa',
          dorsales: [{ equipoId: delfines, dorsal: 8 }],
        })
        .expect(200)) as { body: unknown };
      expect(body).toMatchObject({
        nombre: 'Jacob Rojas Paz',
        posicion: 'defensa',
        fechaNacimiento: '2016-04-12',
        equipos: [
          { nombre: 'Cóndores', dorsal: 10 },
          { nombre: 'Delfines', dorsal: 8 },
        ],
      });
      const choca = await api('patch', ruta).send({
        nombre: 'No queda',
        dorsales: [{ equipoId: condores, dorsal: 4 }],
      });
      expect(choca.body).toMatchObject({ codigo: 'dorsal_ocupado', ocupadoPor: 'Bruno Lara' });
      const sigue = await api('get', `${ruta}/edicion`, 'entrena').expect(200);
      expect(sigue.body).toMatchObject({
        nombre: 'Jacob Rojas Paz',
        equipos: [{ editable: true }, { editable: false }],
        puedeAcudientes: false,
      });
      // El entrenador no le cambia el dorsal en un equipo ajeno.
      await api('patch', ruta, 'entrena')
        .send({ dorsales: [{ equipoId: delfines, dorsal: 3 }] })
        .expect(404);
      await api('patch', ruta, 'otro').send({ nombre: 'X' }).expect(404);
    });
  });

  describe('fichas viejas y fusionadas', () => {
    it('la fecha que solo está en la ficha del equipo se puede reenviar y borrar', async () => {
      const g = await agregar(condores, { nombre: 'Luca Reyes' });
      await db.db.execute(
        sql`update jugadores set fecha_nacimiento = '1990-04-12' where id = ${g.jugadorId}`,
      );
      const ruta = `/academias/${academiaId}/ninos/${g.personaId}`;
      const igual = await api('patch', ruta)
        .send({ nombre: 'Luca Reyes', fechaNacimiento: '1990-04-12' })
        .expect(200);
      expect(igual.body).toMatchObject({ fechaNacimiento: '1990-04-12' });
      const borrada = await api('patch', ruta).send({ fechaNacimiento: null }).expect(200);
      expect(borrada.body).toMatchObject({ fechaNacimiento: null });
    });

    it('tras una fusión sale una sola vez, y vuelve la ficha con su historia', async () => {
      const a = await agregar(condores, { nombre: 'Teo Marín' });
      const b = await agregar(condores, { nombre: 'Teo Marin', esOtro: true });
      await db.db.execute(sql`
        with e as (insert into entrenamientos (equipo_id, fecha, creado_por)
          values (${condores}, '2026-02-03', ${ids.admin}) returning id)
        insert into entrenamiento_presentes (entrenamiento_id, jugador_id, creado_por)
        select id, ${a.jugadorId}, ${ids.admin} from e`);
      await app.get(NinosService).fusionar(academiaId, a.personaId, b.personaId, ids.admin);
      const salieron = async () =>
        (
          (await api('get', `/equipos/${condores}/jugadores/salieron`).expect(200)).body as {
            jugadores: { jugadorId: string; nombre: string }[];
          }
        ).jugadores.filter((j) => j.nombre.startsWith('Teo'));
      expect(await salieron()).toEqual([]);

      await api('delete', `/equipos/${condores}/jugadores/${a.jugadorId}`).expect(204);
      expect((await salieron()).map((j) => j.jugadorId)).toEqual([a.jugadorId]);
      const vuelta = await api('post', `/equipos/${condores}/jugadores/${a.jugadorId}/devolver`);
      expect(vuelta.body).toMatchObject({ jugadorId: a.jugadorId });
    });

    it('recuperar no duplica a los fusionados ni se lleva a quien volvió por el bot', async () => {
      const id = await crearEquipo('Lobos');
      const a = await agregar(id, { nombre: 'Axel Bravo', dorsal: 5 });
      const b = await agregar(id, { nombre: 'Axel Bravos', dorsal: 6 });
      const c = await agregar(delfines, { nombre: 'Ian Solano' });
      await api('post', `/equipos/${id}/jugadores/traer`)
        .send({ personaIds: [c.personaId] })
        .expect(200);
      await api('delete', `/equipos/${delfines}/jugadores/${c.jugadorId}`).expect(204);
      await api('post', deEquipo(id, '/archivar')).send({ ninos: 'sin_equipo' }).expect(200);

      await app.get(NinosService).fusionar(academiaId, a.personaId, b.personaId, ids.admin);
      // Como lo hace /plantilla en el bot.
      await app.get(JugadoresService).reactivar(delfines, c.jugadorId);
      const vuelve = await api('post', deEquipo(id, '/recuperar')).expect(200);
      expect(vuelve.body).toMatchObject({ vuelven: 1 });
      expect((await plantilla(id)).filter((j) => j.activo)).toEqual([
        { nombre: 'Axel Bravo', dorsal: 5, activo: true },
      ]);
    });
  });

  describe('archivar', () => {
    it('no se archiva con un partido en juego ni con un torneo sin terminar', async () => {
      const id = await crearEquipo('Osos');
      const partido = await uno<{ id: string }>(sql`
        insert into partidos (equipo_id, rival, fecha, modo_carga, estado, creado_por,
          cantidad_tiempos, minutos_por_tiempo)
        values (${id}, 'Halcones', current_date, 'en_vivo', 'en_progreso', ${ids.admin}, 2, 25)
        returning id`);
      const torneo = await uno<{ id: string }>(sql`
        insert into torneos (nombre, academia_organizadora_id, slug_publico, creado_por, estado)
        values ('Copa PLA', ${academiaId}, ${`copa-pla-${Date.now()}`}, ${ids.admin}, 'en_curso')
        returning id`);
      const categoria = await uno<{ id: string }>(sql`
        insert into torneo_categorias (torneo_id, nombre) values (${torneo.id}, 'Única')
        returning id`);
      await db.db.execute(sql`insert into torneo_inscripciones
        (categoria_id, nombre_equipo, equipo_id, origen, estado)
        values (${categoria.id}, 'Osos', ${id}, 'invitacion', 'confirmada')`);

      const ver = await api('get', deEquipo(id, '/archivar')).expect(200);
      expect(ver.body).toMatchObject({
        puede: false,
        partidosEnJuego: [{ rival: 'Halcones' }],
        torneos: [{ nombre: 'Copa PLA', partidosPendientes: 0 }],
      });
      const no = await api('post', deEquipo(id, '/archivar')).send({ ninos: 'sin_equipo' });
      expect(no.status).toBe(409);
      expect(no.body).toMatchObject({ codigo: 'no_se_puede_archivar' });

      await db.db.execute(sql`update partidos set estado = 'cerrado' where id = ${partido.id}`);
      await db.db.execute(sql`update torneos set estado = 'finalizado' where id = ${torneo.id}`);
      await api('post', deEquipo(id, '/archivar')).send({ ninos: 'sin_equipo' }).expect(200);
      const lista = await api('get', `/academias/${academiaId}/equipos/archivados`).expect(200);
      expect(lista.body).toMatchObject({ equipos: [{ nombre: 'Osos', partidos: 1 }] });
    });

    it('sale de las listas, conserva todo, y vuelve con los que quedaron sin equipo', async () => {
      const id = await crearEquipo('Linces');
      const a = await agregar(id, { nombre: 'Gael Soto', dorsal: 1 });
      const b = await agregar(id, { nombre: 'Hugo Nieto', dorsal: 2 });
      const activos = async () =>
        (
          await uno<{ n: number }>(
            sql`select count(*)::int as n from personas where academia_id = ${academiaId} and estado = 'activo'`,
          )
        ).n;
      const antes = await activos();
      await db.db.execute(
        sql`insert into mensualidades_equipo (equipo_id, valor) values (${id}, 90000)`,
      );
      const ver = await api('get', deEquipo(id, '/archivar')).expect(200);
      expect(ver.body).toMatchObject({ puede: true, ninos: 2, mensualidadPropia: 90000 });
      // Con permiso en la caché: archivar tiene que olvidarlo.
      expect(await membresias.puedeEscribir(ids.admin, id, 'editor')).toBe(true);
      await api('patch', deEquipo(id, '/configuracion'))
        .send({ entrenadorIds: [entrenaFicha] })
        .expect(200);

      await api('post', deEquipo(id, '/archivar')).send({ ninos: 'sin_equipo' }).expect(200);
      expect(await activos()).toBe(antes);
      const lista = await api('get', `/academias/${academiaId}/equipos`).expect(200);
      expect(JSON.stringify(lista.body)).not.toContain('Linces');
      expect((await equipos.deAcademia(academiaId)).map((e) => e.nombre)).not.toContain('Linces');
      expect((await membresias.equiposDe(ids.admin)).map((e) => e.equipoId)).not.toContain(id);
      expect(await membresias.puedeEscribir(ids.admin, id, 'editor')).toBe(false);
      // Se mira su historia, pero no se le escribe.
      await api('get', `/equipos/${id}/partidos`).expect(200);
      const escribir = await api('post', `/equipos/${id}/jugadores`).send({ nombre: 'Leo Paz' });
      expect(escribir.body).toMatchObject({ codigo: 'equipo_archivado' });
      // El nombre sigue siendo suyo.
      const repetido = await api('post', `/academias/${academiaId}/equipos`).send({
        nombre: 'Linces',
        tiempos: 2,
        minutos: 25,
      });
      expect(repetido.body).toMatchObject({ codigo: 'nombre_repetido', archivado: true });
      // Guardar la ficha del entrenador no le borra el equipo archivado.
      await api('patch', `/academias/${academiaId}/personal/${entrenaFicha}`)
        .send({ equipos: [{ equipoId: condores, rolEquipo: 'editor' }] })
        .expect(200);

      // A uno lo ponen en otro equipo mientras tanto.
      await api('post', `/equipos/${delfines}/jugadores/traer`)
        .send({ personaIds: [b.personaId] })
        .expect(200);
      const vuelve = await api('post', deEquipo(id, '/recuperar')).expect(200);
      expect(vuelve.body).toMatchObject({
        nombre: 'Linces',
        vuelven: 1,
        entrenadorIds: [entrenaFicha],
      });
      expect(await plantilla(id)).toEqual([
        { nombre: 'Gael Soto', dorsal: 1, activo: true },
        { nombre: 'Hugo Nieto', dorsal: 2, activo: false },
      ]);
      expect(a.jugadorId).toBeDefined();
      expect(await membresias.puedeEscribir(ids.admin, id, 'editor')).toBe(true);
    });

    it('los pasa a otro equipo, y al recuperar siguen allá', async () => {
      const id = await crearEquipo('Zorros');
      await agregar(id, { nombre: 'Dante Ríos', dorsal: 10 });
      await agregar(id, { nombre: 'Saúl Peña', dorsal: 21 });
      const ruta = deEquipo(id, '/archivar');
      await api('post', ruta).send({ ninos: 'otro_equipo' }).expect(400);
      await api('post', ruta).send({ ninos: 'otro_equipo', destinoId: id }).expect(400);
      const [ajeno] = await equipos.deAcademia(ajenaId);
      await api('post', ruta).send({ ninos: 'otro_equipo', destinoId: ajeno.id }).expect(404);

      const { body } = (await api('post', ruta)
        .send({ ninos: 'otro_equipo', destinoId: condores })
        .expect(200)) as { body: unknown };
      expect(body).toEqual({ archivado: true, movidos: 2 });
      const alla = await plantilla(condores);
      // El 10 es de Jacob: Dante llega sin dorsal.
      expect(alla.find((j) => j.nombre === 'Dante Ríos')).toMatchObject({ dorsal: null });
      expect(alla.find((j) => j.nombre === 'Saúl Peña')).toMatchObject({ dorsal: 21 });

      const vuelve = await api('post', deEquipo(id, '/recuperar')).expect(200);
      expect(vuelve.body).toMatchObject({ vuelven: 0 });
      expect((await plantilla(id)).every((j) => !j.activo)).toBe(true);
    });

    it('archivar el único equipo no deja a la academia sin director', async () => {
      const [halcones] = await equipos.deAcademia(ajenaId);
      const ruta = `/academias/${ajenaId}/equipos/${halcones.id}`;
      await api('post', `${ruta}/archivar`, 'otro').send({ ninos: 'sin_equipo' }).expect(200);
      expect((await membresias.academiasQueAdministra(ids.otro)).map((a) => a.academiaId)).toEqual([
        ajenaId,
      ]);
      await api('get', `/academias/${ajenaId}/equipos/archivados`, 'otro').expect(200);
      const personal = await api('get', `/academias/${ajenaId}/personal`, 'otro').expect(200);
      expect(personal.body).toMatchObject({
        personal: [{ usuarioId: ids.otro, rolBase: 'admin', equipos: [] }],
      });
      await api('post', `${ruta}/recuperar`, 'otro').expect(200);
    });
  });
});
