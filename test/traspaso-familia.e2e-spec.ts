import { randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academias,
  academiaPersonal,
  cuentasAcademia,
  equipos,
  eventos,
  identidadesUsuario,
  insigniasLogros,
  jugadores,
  partidos,
  partidosTraidos,
  personas,
  planesNino,
  traspasosNinos,
  usuarios,
} from '../src/db/schema';
import { planVigenteDePersonas } from '../src/familias/plan-vigente';
import { InsigniasService } from '../src/insignias/insignias.service';
import { hoyLocal } from '../src/partidos/fechas';
import { VERSION_TERMINOS_USO } from '../src/privacidad/reglas-privacidad';

type Metodo = 'get' | 'post' | 'put' | 'patch' | 'delete';

describe('Traspaso de equipo de familias a academia (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const hoy = hoyLocal();

  const persona = () => ({ id: '', token: '', chat: `tf-${randomUUID()}` });
  const papa = persona(); // dueño de Tucanes, papá de Jacob
  const diana = persona(); // mamá de Tomás
  const raul = persona(); // papá de Samuel
  const director = persona(); // director de la academia destino
  let academiaDestinoId = '';

  type Quien = typeof papa;

  const pedir = (quien: Quien, metodo: Metodo, ruta: string, cuerpo?: object) =>
    request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${quien.token}`)
      .send(cuerpo);

  const cuerpoDe = async <T>(p: request.Test, estado = 200) => (await p.expect(estado)).body as T;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = app.get(DbService);

    const conectar = async (p: Quien, nombre: string, cara: 'familia' | 'academia' = 'familia') => {
      const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
      p.id = u.id;
      p.token = (await app.get(SesionesService).crear(u.id, cara, 'test')).token;
      await db.db
        .insert(identidadesUsuario)
        .values({ usuarioId: u.id, canal: 'telegram', canalUserId: p.chat });
    };

    await conectar(papa, 'Carlos Mora');
    await conectar(diana, 'Diana Rojas');
    await conectar(raul, 'Raúl Díaz');
    await conectar(director, 'Profe Andrés', 'academia');

    const [acad] = await db.db
      .insert(academias)
      .values({ nombre: 'Academia Norte FC', tipo: 'academia' })
      .returning({ id: academias.id });
    academiaDestinoId = acad.id;

    await db.db.insert(cuentasAcademia).values({
      academiaId: academiaDestinoId,
      estado: 'al_dia',
    });
    await db.db.insert(academiaPersonal).values({
      academiaId: academiaDestinoId,
      usuarioId: director.id,
      nombre: 'Profe Andrés',
      estado: 'activo',
      rolBase: 'admin',
      todosLosEquipos: true,
      permisos: ['equipos_editar', 'ninos_editar'],
    });
  });

  afterEach(async () => {
    await db.db.delete(academias).where(eq(academias.tipo, 'familia'));
    await db.db.delete(equipos).where(eq(equipos.academiaId, academiaDestinoId));
    await db.db.delete(personas).where(eq(personas.academiaId, academiaDestinoId));
  });

  afterAll(async () => {
    await db.db.delete(academias).where(eq(academias.id, academiaDestinoId));
    await db.db
      .delete(usuarios)
      .where(inArray(usuarios.id, [papa.id, diana.id, raul.id, director.id]));
    await app.close();
  });

  const armarEquipoFamilia = async () => {
    const { id: equipoId } = await cuerpoDe<{ id: string }>(
      pedir(papa, 'post', '/familias/equipos', {
        equipo: 'Tucanes Barrio',
        tiempos: 2,
        minutos: 25,
        nino: 'Jacob Mora',
        dorsal: 10,
        terminos: VERSION_TERMINOS_USO,
      }),
      201,
    );
    const { codigo } = await cuerpoDe<{ codigo: string }>(
      pedir(papa, 'get', `/familias/equipos/${equipoId}/codigo`),
    );
    const equipo = { id: equipoId, codigo };
    const tomas = (
      await cuerpoDe<{ id: string }>(
        pedir(papa, 'post', `/familias/equipos/${equipo.id}/ninos`, { nombre: 'Tomás', dorsal: 7 }),
        201,
      )
    ).id;
    const samuel = (
      await cuerpoDe<{ id: string }>(
        pedir(papa, 'post', `/familias/equipos/${equipo.id}/ninos`, {
          nombre: 'Samuel',
          dorsal: 4,
        }),
        201,
      )
    ).id;

    const unir = async (quien: Quien, jugadorId: string, nino: string, dorsal: number) => {
      const sol = await cuerpoDe<{ id: string }>(
        pedir(quien, 'post', '/familias/solicitudes', {
          codigo: equipo.codigo,
          jugadorId,
          nino,
          dorsal,
          plan: 'equipo',
          autorizaDatos: true,
          mostrarAlEquipo: true,
          terminos: VERSION_TERMINOS_USO,
        }),
        201,
      );
      await pedir(
        papa,
        'post',
        `/familias/equipos/${equipo.id}/solicitudes/${sol.id}/confirmar`,
      ).expect(204);
    };

    await unir(diana, tomas, 'Tomás Herrera', 7);
    await unir(raul, samuel, 'Samuel Díaz', 4);

    const lista = await cuerpoDe<{ ninos: { id: string; nombre: string }[] }>(
      pedir(papa, 'get', `/familias/equipos/${equipo.id}`),
    );
    const jacob = lista.ninos.find((n) => n.nombre === 'Jacob Mora')!.id;

    // Activar plan Equipo vigente para Jacob y Samuel para poder anotar todos los eventos del partido.
    const fichas = await db.db
      .select({ id: jugadores.id, personaId: jugadores.personaId })
      .from(jugadores)
      .where(inArray(jugadores.id, [jacob, samuel]));
    const pids = fichas.map((f) => f.personaId).filter((id): id is string => id !== null);
    await db.db
      .update(planesNino)
      .set({ plan: 'equipo', vigenteHasta: '2099-12-31' })
      .where(inArray(planesNino.personaId, pids));

    // Crear 1 partido cerrado con gol de Jacob, gol + tarjeta de Samuel, y gol rival.
    const cerradoId = (
      await cuerpoDe<{ id: string }>(
        pedir(papa, 'post', `/familias/equipos/${equipo.id}/partidos`, {
          rival: 'Halcones',
          fecha: hoy,
        }),
        201,
      )
    ).id;
    await pedir(papa, 'post', `/partidos/${cerradoId}/vivo/iniciar`).expect(200);
    await pedir(papa, 'post', `/partidos/${cerradoId}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'gol',
      equipoOrigen: 'propio',
      jugadorId: jacob,
    }).expect(200);
    await pedir(papa, 'post', `/partidos/${cerradoId}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'gol',
      equipoOrigen: 'propio',
      jugadorId: samuel,
    }).expect(200);
    await pedir(papa, 'post', `/partidos/${cerradoId}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'tarjeta_amarilla',
      equipoOrigen: 'propio',
      jugadorId: samuel,
    }).expect(200);
    await pedir(papa, 'post', `/partidos/${cerradoId}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'gol',
      equipoOrigen: 'rival',
    }).expect(200);
    await pedir(papa, 'post', `/partidos/${cerradoId}/vivo/cerrar`, {
      propio: 2,
      rival: 1,
    }).expect(200);

    // Crear 1 partido abierto (no debe copiarse).
    await cuerpoDe<{ id: string }>(
      pedir(papa, 'post', `/familias/equipos/${equipo.id}/partidos`, {
        rival: 'Abierto FC',
        fecha: hoy,
      }),
      201,
    );

    const jacobPersonaId = fichas.find((f) => f.id === jacob)!.personaId!;
    return { equipo, jacob, jacobPersonaId, tomas, samuel, cerradoId };
  };

  it('flujo completo: invitar, pedir sin datos de niños, permisos, recibir idempotente, plan en las dos fichas y sin ranking', async () => {
    const { equipo, jacob, jacobPersonaId, tomas, samuel, cerradoId } = await armarEquipoFamilia();

    // Ya existe Tomás Herrera en la academia destino para probar emparejamiento.
    const [tomasExistente] = await db.db
      .insert(personas)
      .values({ academiaId: academiaDestinoId, nombre: 'Tomás Herrera', estado: 'activo' })
      .returning({ id: personas.id });

    // Solo el dueño puede generar el enlace.
    await pedir(diana, 'post', `/familias/equipos/${equipo.id}/traspaso`).expect(403);
    const inv1 = await cuerpoDe<{ token: string; estado: string; familias: number }>(
      pedir(papa, 'post', `/familias/equipos/${equipo.id}/traspaso`),
    );
    expect(inv1.estado).toBe('abierto');
    expect(inv1.familias).toBe(3);
    expect(inv1.token).toBeTruthy();

    // Llamarlo de nuevo devuelve el mismo token.
    const inv2 = await cuerpoDe<{ token: string }>(
      pedir(papa, 'post', `/familias/equipos/${equipo.id}/traspaso`),
    );
    expect(inv2.token).toBe(inv1.token);

    // La dirección ve solo cantidades antes de pedir (ningún nombre de niño).
    const vistaAntes = await cuerpoDe<{
      estado: string;
      total: number;
      partidos: number;
      familias: number;
      ninos: unknown[];
    }>(pedir(director, 'get', `/academias/${academiaDestinoId}/traspasos/${inv1.token}`));
    expect(vistaAntes).toMatchObject({
      estado: 'abierto',
      total: 3,
      partidos: 1,
      familias: 3,
      ninos: [],
    });
    expect(JSON.stringify(vistaAntes)).not.toMatch(/Jacob|Tomás|Samuel/);

    // Pedir el equipo y luego soltarlo vuelve a dejarlo abierto.
    await pedir(
      director,
      'post',
      `/academias/${academiaDestinoId}/traspasos/${inv1.token}/pedir`,
    ).expect(200);
    await pedir(
      director,
      'delete',
      `/academias/${academiaDestinoId}/traspasos/${inv1.token}`,
    ).expect(204);

    // Pedir de nuevo para recibir permisos.
    const pedido = await cuerpoDe<{ estado: string; ninos: unknown[] }>(
      pedir(director, 'post', `/academias/${academiaDestinoId}/traspasos/${inv1.token}/pedir`),
    );
    expect(pedido.estado).toBe('pedido');
    expect(pedido.ninos).toEqual([]);

    // Sin permisos todavía, recibir responde 409.
    await pedir(
      director,
      'post',
      `/academias/${academiaDestinoId}/traspasos/${inv1.token}/recibir`,
      {
        ninos: [],
      },
    ).expect(409);

    // Diana no puede responder por Jacob (404).
    await pedir(diana, 'put', `/familias/equipos/${equipo.id}/traspaso/ninos/${jacob}`, {
      permitido: true,
    }).expect(404);

    // Papá da permiso por Jacob; Diana por Tomás; Raúl dice NO por Samuel.
    await pedir(papa, 'put', `/familias/equipos/${equipo.id}/traspaso/ninos/${jacob}`, {
      permitido: true,
    }).expect(204);
    await pedir(diana, 'put', `/familias/equipos/${equipo.id}/traspaso/ninos/${tomas}`, {
      permitido: true,
    }).expect(204);
    await pedir(raul, 'put', `/familias/equipos/${equipo.id}/traspaso/ninos/${samuel}`, {
      permitido: false,
    }).expect(204);

    // La dirección ve solo a Jacob y Tomás (con posible coincidencia para Tomás), nunca a Samuel.
    const conPermisos = await cuerpoDe<{
      ninos: {
        jugadorId: string;
        nombre: string;
        posibles: { personaId: string; nombre: string }[];
      }[];
    }>(pedir(director, 'get', `/academias/${academiaDestinoId}/traspasos/${inv1.token}`));
    expect(conPermisos.ninos.map((n) => n.jugadorId).sort()).toEqual([jacob, tomas].sort());
    expect(JSON.stringify(conPermisos)).not.toContain('Samuel');
    const filaTomas = conPermisos.ninos.find((n) => n.jugadorId === tomas)!;
    expect(filaTomas.posibles.some((p) => p.personaId === tomasExistente.id)).toBe(true);

    // Traer el equipo emparejando a Tomás con su ficha existente y creando a Jacob.
    const recibido = await cuerpoDe<{ equipoId: string; ninos: number; partidos: number }>(
      pedir(director, 'post', `/academias/${academiaDestinoId}/traspasos/${inv1.token}/recibir`, {
        ninos: [
          { jugadorId: jacob, personaId: null },
          { jugadorId: tomas, personaId: tomasExistente.id },
        ],
      }),
    );
    expect(recibido.ninos).toBe(2);
    expect(recibido.partidos).toBe(1);

    // Verificar copias en el equipo destino: 1 partido cerrado, goles con Samuel como "Gol del equipo" (null) y sin su tarjeta.
    const partidosDestino = await db.db
      .select()
      .from(partidos)
      .where(eq(partidos.equipoId, recibido.equipoId));
    expect(partidosDestino).toHaveLength(1);
    const partidoCopia = partidosDestino[0];
    expect(partidoCopia.marcadorPropio).toBe(2);
    expect(partidoCopia.marcadorRival).toBe(1);

    const marcadosTraidos = await db.db
      .select()
      .from(partidosTraidos)
      .where(eq(partidosTraidos.partidoId, partidoCopia.id));
    expect(marcadosTraidos).toHaveLength(1);

    const eventosCopia = await db.db
      .select()
      .from(eventos)
      .where(and(eq(eventos.partidoId, partidoCopia.id), isNull(eventos.eliminadoEn)));
    // Deben pasar: gol Jacob (con jugadorId), gol Samuel (jugadorId null), gol rival (jugadorId null). NO la tarjeta de Samuel.
    expect(eventosCopia).toHaveLength(3);
    expect(eventosCopia.filter((e) => e.tipo === 'tarjeta_amarilla')).toHaveLength(0);
    expect(
      eventosCopia.filter((e) => e.equipoOrigen === 'propio' && e.jugadorId === null),
    ).toHaveLength(1);

    // Lo de la familia quedó intacto.
    const eventosFamilia = await db.db
      .select()
      .from(eventos)
      .where(and(eq(eventos.partidoId, cerradoId), isNull(eventos.eliminadoEn)));
    expect(eventosFamilia).toHaveLength(4);

    // Repetir recibir es idempotente (no duplica niños ni partidos ni eventos).
    const repetido = await cuerpoDe<{ equipoId: string; ninos: number; partidos: number }>(
      pedir(director, 'post', `/academias/${academiaDestinoId}/traspasos/${inv1.token}/recibir`, {
        ninos: [
          { jugadorId: jacob, personaId: null },
          { jugadorId: tomas, personaId: tomasExistente.id },
        ],
      }),
    );
    expect(repetido.equipoId).toBe(recibido.equipoId);
    const eventosTrasRepetir = await db.db
      .select()
      .from(eventos)
      .where(and(eq(eventos.partidoId, partidoCopia.id), isNull(eventos.eliminadoEn)));
    expect(eventosTrasRepetir).toHaveLength(3);

    // El plan pagado de Jacob vale también en su ficha nueva de la academia.
    const [traspasoJacob] = await db.db
      .select({ jugadorDestinoId: traspasosNinos.jugadorDestinoId })
      .from(traspasosNinos)
      .where(eq(traspasosNinos.jugadorId, jacob));
    const [jacobEnAcademia] = await db.db
      .select({ personaId: jugadores.personaId })
      .from(jugadores)
      .where(eq(jugadores.id, traspasoJacob.jugadorDestinoId!));
    expect(jacobEnAcademia.personaId).not.toBe(jacobPersonaId);
    const vigentes = await planVigenteDePersonas(db.db, [jacobEnAcademia.personaId!], hoy);
    expect(vigentes.get(jacobEnAcademia.personaId!)?.planActivo).toBe('equipo');

    // Los partidos traídos no otorgan insignias/puntos en la academia.
    await app.get(InsigniasService).recalcularTodos(hoy);
    const logrosJacobAcad = await db.db
      .select()
      .from(insigniasLogros)
      .where(eq(insigniasLogros.jugadorId, traspasoJacob.jugadorDestinoId!));
    expect(logrosJacobAcad).toHaveLength(0);

    // Si Raúl cambia de opinión y da permiso después, volver a recibir trae a Samuel sin duplicar.
    await pedir(raul, 'put', `/familias/equipos/${equipo.id}/traspaso/ninos/${samuel}`, {
      permitido: true,
    }).expect(204);
    const segundoPaso = await cuerpoDe<{ equipoId: string; ninos: number }>(
      pedir(director, 'post', `/academias/${academiaDestinoId}/traspasos/${inv1.token}/recibir`, {
        ninos: [{ jugadorId: samuel, personaId: null }],
      }),
    );
    expect(segundoPaso.equipoId).toBe(recibido.equipoId);
    const jugadoresDestino = await db.db
      .select()
      .from(jugadores)
      .where(eq(jugadores.equipoId, recibido.equipoId));
    expect(jugadoresDestino).toHaveLength(3);

    // Cancelar el enlace lo desactiva (404), pero el equipo ya recibido sigue en la academia.
    await pedir(papa, 'delete', `/familias/equipos/${equipo.id}/traspaso`).expect(204);
    await pedir(director, 'get', `/academias/${academiaDestinoId}/traspasos/${inv1.token}`).expect(
      404,
    );
    const equiposAunAhi = await db.db
      .select()
      .from(equipos)
      .where(eq(equipos.id, recibido.equipoId));
    expect(equiposAunAhi).toHaveLength(1);
  });
});
