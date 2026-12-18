import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { CobrosModule } from '../src/cobros.module';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { EventosDominioModule } from '../src/core/eventos-dominio/eventos-dominio.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { partidos, usuarios } from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';

interface LlavesResp {
  categorias: {
    id: string;
    gruposEstado: string;
    partidosGruposTotal: number;
    partidosGruposAprobados: number;
    copas: {
      faseId: string;
      copaNombre: string;
      estado: string;
      editable: boolean;
      idaVuelta: boolean;
      rondas: {
        ronda: number;
        nombre: string;
        cruces: {
          llave: number | null;
          tercerPuesto: boolean;
          local: { id: string | null; nombre: string };
          visitante: { id: string | null; nombre: string };
          ganadorId: string | null;
          definidoPor: string | null;
          partidos: {
            id: string;
            vuelta: boolean;
            estado: string;
            localId: string | null;
            visitanteId: string | null;
            golesLocal: number | null;
            golesVisitante: number | null;
            penalesLocal: number | null;
            penalesVisitante: number | null;
          }[];
        }[];
      }[];
    }[];
  }[];
}

/**
 * Entrega 4B (e2e): cierre de grupos, fases editables después de publicar,
 * penales, ida y vuelta (gol de visitante + penales en global empatado),
 * avance automático a final y tercer puesto, y protección de reclamos.
 */
describe('Campeonatos: llaves, copas y avance automático (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  const usuariosCreados: string[] = [];

  let academiaOrg: string;
  let academiaInv: string;
  let equipoOrg: string;
  let equipoInv: string;
  let usuarioAdmin: string;
  let usuarioInv: string;
  let tokenAdmin: string;
  let tokenInv: string;
  let torneoId: string;
  let catGruposId: string;
  let catIdaVueltaId: string;

  const servidor = (): App => app.getHttpServer() as App;
  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);
  const enviar = (
    metodo: 'post' | 'put' | 'patch' | 'delete',
    ruta: string,
    token: string,
    cuerpo: object = {},
  ) =>
    request(servidor())
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        EventosDominioModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        FacturacionModule,
        CobrosModule,
        PartidosModule,
        ApiModule,
      ],
    }).compile();

    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();
    db = app.get(DbService);

    const academias = app.get(AcademiasService);
    const equipos = app.get(EquiposService);
    const sesiones = app.get(SesionesService);
    const fmt = { cantidadTiempos: 2, minutosPorTiempo: 20 };

    usuarioAdmin = await nuevoUsuario('LLV Marta');
    usuarioInv = await nuevoUsuario('LLV Pedro');

    academiaOrg = (await academias.crear('LLV Semillas')).id;
    academiaInv = (await academias.crear('LLV Halcones')).id;
    equipoOrg = (await equipos.crear(academiaOrg, 'Semillas 2015', fmt, usuarioAdmin)).id;
    equipoInv = (await equipos.crear(academiaInv, 'Halcones 2015', fmt, usuarioInv)).id;

    tokenAdmin = (await sesiones.crear(usuarioAdmin, 'academia')).token;
    tokenInv = (await sesiones.crear(usuarioInv, 'academia')).token;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'LLV %'`);
    await db.db.execute(sql`delete from academias where nombre like 'LLV %'`);
    for (const id of usuariosCreados) {
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    }
    await app.close();
  });

  it('arma 2 grupos -> edita llaves tras publicar -> cierra grupos -> avanza con penales a final y 3.º puesto', async () => {
    torneoId = (
      (
        await enviar('post', '/torneos', tokenAdmin, {
          academiaId: academiaOrg,
          nombre: 'LLV Copa Llaves',
          fechaInicio: '2027-04-03',
          fechaFin: '2027-06-26',
        }).expect(201)
      ).body as { id: string }
    ).id;

    await enviar('post', `/torneos/${torneoId}/sedes-canchas`, tokenAdmin, {
      sede: 'Sede Sur',
      canchas: ['Cancha 1', 'Cancha 2'],
    }).expect(201);

    catGruposId = (
      (
        await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
          nombre: 'Sub-11',
        }).expect(201)
      ).body as { id: string }
    ).id;

    const invs = (
      await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenAdmin, {
        equipos: [
          { nombreEquipo: 'Semillas', academiaId: academiaOrg, categoriaIds: [catGruposId] },
          { nombreEquipo: 'Halcones', academiaId: academiaInv, categoriaIds: [catGruposId] },
          { nombreEquipo: 'Pumas', categoriaIds: [catGruposId] },
          { nombreEquipo: 'Tigres', categoriaIds: [catGruposId] },
          { nombreEquipo: 'Leones', categoriaIds: [catGruposId] },
          { nombreEquipo: 'Águilas', categoriaIds: [catGruposId] },
        ],
      }).expect(201)
    ).body as { enlace: string }[];

    const tkOrg = invs[0].enlace.split('/').pop() as string;
    const tkInv = invs[1].enlace.split('/').pop() as string;
    await enviar('post', `/torneo-invitaciones/${tkOrg}/equipos`, tokenAdmin, {
      categorias: [
        { categoriaId: catGruposId, equipos: [{ equipoId: equipoOrg, nombre: 'Semillas' }] },
      ],
    }).expect(200);
    await enviar('post', `/torneo-invitaciones/${tkInv}/equipos`, tokenInv, {
      categorias: [
        { categoriaId: catGruposId, equipos: [{ equipoId: equipoInv, nombre: 'Halcones' }] },
      ],
    }).expect(200);

    const inscs = (await get(`/torneos/${torneoId}/inscripciones`, tokenAdmin).expect(200))
      .body as { id: string }[];
    for (const i of inscs) {
      await enviar('patch', `/torneos/${torneoId}/inscripciones/${i.id}`, tokenAdmin, {
        estado: 'confirmada',
      }).expect(200);
    }

    // 2 grupos de 3, pasan 2 por grupo -> semifinales + final (sin tercer puesto inicialmente).
    await enviar('put', `/torneos/${torneoId}/categorias/${catGruposId}/fases`, tokenAdmin, {
      formato: { inicio: 'grupos', grupos: 2, pasan: 2, tercerPuesto: false },
    }).expect(200);

    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
      disponibilidad: [{ dia: 'sabado', desde: '08:00', hasta: '16:00' }],
    }).expect(200);
    await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin).expect(200);

    // No se pueden cerrar grupos mientras falten partidos por aprobar (409).
    await enviar(
      'post',
      `/torneos/${torneoId}/categorias/${catGruposId}/cerrar-grupos`,
      tokenAdmin,
    ).expect(409);

    const cal1 = (await get(`/torneos/${torneoId}/calendario`, tokenAdmin).expect(200)).body as {
      partidos: {
        id: string;
        etapa: string;
        local: { nombre: string };
        visitante: { nombre: string };
      }[];
    };
    const partidosGrupos = cal1.partidos.filter((p) => p.etapa.startsWith('Grupo '));
    expect(partidosGrupos).toHaveLength(6);

    const marcadorParaSemillas = (p: {
      local: { nombre: string };
      visitante: { nombre: string };
    }) =>
      p.local.nombre === 'Semillas'
        ? { golesLocal: 3, golesVisitante: 0 }
        : p.visitante.nombre === 'Semillas'
          ? { golesLocal: 0, golesVisitante: 3 }
          : { golesLocal: 2, golesVisitante: 1 };

    // Aprobar el primer partido de grupos -> la fase de grupos ya comenzó.
    await enviar(
      'post',
      `/torneo-partidos/${partidosGrupos[0].id}/aprobar`,
      tokenAdmin,
      marcadorParaSemillas(partidosGrupos[0]),
    ).expect(200);

    // Fases editables después de publicar: no deja cambiar grupos/puntos de la fase ya empezada (409).
    await enviar('put', `/torneos/${torneoId}/categorias/${catGruposId}/fases`, tokenAdmin, {
      formato: { inicio: 'grupos', grupos: 1, pasan: 2, tercerPuesto: true },
    }).expect(409);

    // Pero SÍ deja editar las llaves futuras no empezadas (activar tercer puesto y renombrar Copa Oro).
    await enviar('put', `/torneos/${torneoId}/categorias/${catGruposId}/fases`, tokenAdmin, {
      formato: {
        inicio: 'grupos',
        grupos: 2,
        pasan: 2,
        tercerPuesto: true,
        nombresCopas: { C1: 'Copa Oro' },
      },
    }).expect(200);

    // Visibilidad: mientras las llaves estén en borrador, un participante sin rol en el torneo no las ve.
    const llavesBorradorInv = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catGruposId}`, tokenInv).expect(200)
    ).body as LlavesResp;
    expect(llavesBorradorInv.categorias[0].copas).toHaveLength(0);
    const llavesBorradorAdmin = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catGruposId}`, tokenAdmin).expect(200)
    ).body as LlavesResp;
    expect(llavesBorradorAdmin.categorias[0].copas).toHaveLength(1);

    // Regenerar agenda solo para las llaves en borrador y publicarlas (los grupos quedan intactos).
    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
      categoriaIds: [catGruposId],
    }).expect(200);
    await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin, {
      categoriaIds: [catGruposId],
    }).expect(200);

    // Aprobar los 5 partidos restantes de grupos (Semillas gana todos -> clasifica garantizado).
    for (let i = 1; i < partidosGrupos.length; i++) {
      await enviar(
        'post',
        `/torneo-partidos/${partidosGrupos[i].id}/aprobar`,
        tokenAdmin,
        marcadorParaSemillas(partidosGrupos[i]),
      ).expect(200);
    }

    const llavesAntes = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catGruposId}`, tokenInv).expect(200)
    ).body as LlavesResp;
    expect(llavesAntes.categorias[0].gruposEstado).toBe('listo_para_cerrar');
    expect(llavesAntes.categorias[0].copas[0].copaNombre).toBe('Copa Oro');

    // Cerrar grupos -> llena semifinales reales y crea filas en `partidos` para los equipos de Yako clasificados.
    const cierre = (
      await enviar(
        'post',
        `/torneos/${torneoId}/categorias/${catGruposId}/cerrar-grupos`,
        tokenAdmin,
      ).expect(200)
    ).body as { clasificados: { inscripcionId: string }[]; partidosActualizados: number };
    expect(cierre.clasificados).toHaveLength(4);
    expect(cierre.partidosActualizados).toBe(2);

    const llavesTrasCierre = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catGruposId}`, tokenAdmin).expect(200)
    ).body as LlavesResp;
    expect(llavesTrasCierre.categorias[0].gruposEstado).toBe('cerrados');
    const semiIdsAntes = llavesTrasCierre.categorias[0].copas[0].rondas[0].cruces.map(
      (c) => c.partidos[0].id,
    );

    // Cambio no estructural (solo renombrar copa / empateLlaves) NO borra llaves ya publicadas ni sus equipos.
    await enviar('put', `/torneos/${torneoId}/categorias/${catGruposId}/fases`, tokenAdmin, {
      formato: {
        inicio: 'grupos',
        grupos: 2,
        pasan: 2,
        tercerPuesto: true,
        empateLlaves: 'gol_visitante',
        nombresCopas: { C1: 'Copa Campeones' },
      },
    }).expect(200);
    const llavesTrasRenombre = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catGruposId}`, tokenAdmin).expect(200)
    ).body as LlavesResp;
    expect(llavesTrasRenombre.categorias[0].copas[0].copaNombre).toBe('Copa Campeones');
    expect(
      llavesTrasRenombre.categorias[0].copas[0].rondas[0].cruces.map((c) => c.partidos[0].id),
    ).toEqual(semiIdsAntes);

    // Reclamo en grupos ya cerrados (antes de empezar llaves) -> al re-aprobar recalcula los clasificados.
    const partidoSemillas = partidosGrupos.find(
      (p) => p.local.nombre === 'Semillas' || p.visitante.nombre === 'Semillas',
    )!;
    await enviar('post', `/torneo-partidos/${partidoSemillas.id}/reclamos`, tokenAdmin, {
      motivo: 'Corrección de marcador en grupos',
    }).expect(200);
    const reaprobado = (
      await enviar(
        'post',
        `/torneo-partidos/${partidoSemillas.id}/aprobar`,
        tokenAdmin,
        marcadorParaSemillas(partidoSemillas),
      ).expect(200)
    ).body as { avance: { estado: string; clasificados: unknown[] } };
    expect(reaprobado.avance.estado).toBe('grupos_recalculados');
    expect(reaprobado.avance.clasificados).toHaveLength(4);

    // Volver a llamar cerrar-grupos antes de empezar llaves sigue siendo idempotente (200).
    await enviar(
      'post',
      `/torneos/${torneoId}/categorias/${catGruposId}/cerrar-grupos`,
      tokenAdmin,
    ).expect(200);

    const copa = llavesTrasRenombre.categorias[0].copas[0];
    const semis = copa.rondas[0].cruces;
    expect(semis).toHaveLength(2);
    expect(semis[0].partidos[0].estado).toBe('programado');
    expect(semis[1].partidos[0].estado).toBe('programado');

    const semi1 = semis[0].partidos[0];
    const semi2 = semis[1].partidos[0];
    const cruceConSemillas = semis.find(
      (c) => c.local.nombre === 'Semillas' || c.visitante.nombre === 'Semillas',
    );
    expect(cruceConSemillas).toBeDefined();

    // Semillas (equipo de Yako clasificado) recibió su fila en `partidos` al cerrarse grupos.
    const filasSemi = await db.db
      .select()
      .from(partidos)
      .where(eq(partidos.torneoPartidoId, cruceConSemillas!.partidos[0].id));
    expect(filasSemi.some((f) => f.equipoId === equipoOrg)).toBe(true);

    // Semifinal 1 empatada sin penales -> 400.
    await enviar('post', `/torneo-partidos/${semi1.id}/aprobar`, tokenAdmin, {
      golesLocal: 1,
      golesVisitante: 1,
    }).expect(400);

    // Semifinal 1 empatada 1-1 con penales 5-4 -> avanza local a Final y visitante al 3.º puesto.
    const resSemi1 = (
      await enviar('post', `/torneo-partidos/${semi1.id}/aprobar`, tokenAdmin, {
        golesLocal: 1,
        golesVisitante: 1,
        penalesLocal: 5,
        penalesVisitante: 4,
      }).expect(200)
    ).body as { avance: { ganadorId: string; perdedorId: string; por: string } };
    expect(resSemi1.avance).toMatchObject({
      ganadorId: semi1.localId,
      perdedorId: semi1.visitanteId,
      por: 'penales',
    });

    // Semifinal 2: gana visitante 0-2 -> completa Final y Tercer puesto.
    await enviar('post', `/torneo-partidos/${semi2.id}/aprobar`, tokenAdmin, {
      golesLocal: 0,
      golesVisitante: 2,
    }).expect(200);

    const llavesFinales = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catGruposId}`, tokenAdmin).expect(200)
    ).body as LlavesResp;
    const rondaFinal = llavesFinales.categorias[0].copas[0].rondas[1];
    const cruceFinal = rondaFinal.cruces.find((c) => !c.tercerPuesto)!;
    const cruceTercero = rondaFinal.cruces.find((c) => c.tercerPuesto)!;

    expect(cruceFinal.local.id).toBe(semi1.localId);
    expect(cruceFinal.visitante.id).toBe(semi2.visitanteId);
    expect(cruceFinal.partidos[0].estado).toBe('programado');

    expect(cruceTercero.local.id).toBe(semi1.visitanteId);
    expect(cruceTercero.visitante.id).toBe(semi2.localId);
    expect(cruceTercero.partidos[0].estado).toBe('programado');

    // Aprobar Final y Tercer puesto -> la fase de llaves queda finalizada.
    await enviar('post', `/torneo-partidos/${cruceFinal.partidos[0].id}/aprobar`, tokenAdmin, {
      golesLocal: 3,
      golesVisitante: 1,
    }).expect(200);
    await enviar('post', `/torneo-partidos/${cruceTercero.partidos[0].id}/aprobar`, tokenAdmin, {
      golesLocal: 2,
      golesVisitante: 1,
    }).expect(200);

    const llavesFin = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catGruposId}`, tokenAdmin).expect(200)
    ).body as LlavesResp;
    expect(llavesFin.categorias[0].copas[0].estado).toBe('cerrada');

    // Reclamar la semifinal de Semillas después de jugada la Final -> 409.
    await enviar(
      'post',
      `/torneo-partidos/${cruceConSemillas!.partidos[0].id}/reclamos`,
      tokenAdmin,
      { motivo: 'Reclamo tardío de semi' },
    ).expect(409);
  });

  it('ida y vuelta en llaves: gol de visitante y penales en empate global', async () => {
    catIdaVueltaId = (
      (
        await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
          nombre: 'Sub-13',
        }).expect(201)
      ).body as { id: string }
    ).id;

    await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenAdmin, {
      equipos: [
        { nombreEquipo: 'Norte', categoriaIds: [catIdaVueltaId] },
        { nombreEquipo: 'Sur', categoriaIds: [catIdaVueltaId] },
        { nombreEquipo: 'Este', categoriaIds: [catIdaVueltaId] },
        { nombreEquipo: 'Oeste', categoriaIds: [catIdaVueltaId] },
      ],
    }).expect(201);

    const inscs = (
      await get(
        `/torneos/${torneoId}/inscripciones?categoriaId=${catIdaVueltaId}`,
        tokenAdmin,
      ).expect(200)
    ).body as { id: string }[];
    for (const i of inscs) {
      await enviar('patch', `/torneos/${torneoId}/inscripciones/${i.id}`, tokenAdmin, {
        estado: 'confirmada',
      }).expect(200);
    }

    await enviar('put', `/torneos/${torneoId}/categorias/${catIdaVueltaId}/fases`, tokenAdmin, {
      formato: {
        inicio: 'directo',
        cruce: 'ida_vuelta',
        empateLlaves: 'gol_visitante',
        tercerPuesto: false,
      },
    }).expect(200);

    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
      categoriaIds: [catIdaVueltaId],
    }).expect(200);
    await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin, {
      categoriaIds: [catIdaVueltaId],
    }).expect(200);

    const llaves = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catIdaVueltaId}`, tokenAdmin).expect(200)
    ).body as LlavesResp;
    const semis = llaves.categorias[0].copas[0].rondas[0].cruces;
    expect(semis).toHaveLength(2);
    expect(semis[0].partidos).toHaveLength(2); // ida + vuelta

    // Semi 1: ida no acepta penales aunque empate (400).
    const [s1Ida, s1Vuelta] = semis[0].partidos;
    await enviar('post', `/torneo-partidos/${s1Ida.id}/aprobar`, tokenAdmin, {
      golesLocal: 1,
      golesVisitante: 1,
      penalesLocal: 4,
      penalesVisitante: 3,
    }).expect(400);

    // Semi 1: ida 2-1 (visitante hace 1 gol de visita), vuelta 1-0 -> global 2-2, pasa visitante de ida por gol de visitante.
    const rIda1 = (
      await enviar('post', `/torneo-partidos/${s1Ida.id}/aprobar`, tokenAdmin, {
        golesLocal: 2,
        golesVisitante: 1,
      }).expect(200)
    ).body as { avance: { estado: string } };
    expect(rIda1.avance.estado).toBe('pendiente');

    // Con gol de visitante ya decidiendo el cruce (1 vs 0), rechaza penales en la vuelta (400).
    await enviar('post', `/torneo-partidos/${s1Vuelta.id}/aprobar`, tokenAdmin, {
      golesLocal: 1,
      golesVisitante: 0,
      penalesLocal: 4,
      penalesVisitante: 3,
    }).expect(400);

    const rVuelta1 = (
      await enviar('post', `/torneo-partidos/${s1Vuelta.id}/aprobar`, tokenAdmin, {
        golesLocal: 1,
        golesVisitante: 0,
      }).expect(200)
    ).body as { avance: { estado: string; ganadorId: string; por: string } };
    expect(rVuelta1.avance).toMatchObject({
      estado: 'definida',
      ganadorId: s1Vuelta.localId,
      por: 'gol_visitante',
    });

    // Semi 2: ida 1-0, vuelta 1-0 -> global 1-1 y 0-0 en goles de visitante -> exige penales en la vuelta aunque la vuelta sea 1-0!
    const [s2Ida, s2Vuelta] = semis[1].partidos;
    await enviar('post', `/torneo-partidos/${s2Ida.id}/aprobar`, tokenAdmin, {
      golesLocal: 1,
      golesVisitante: 0,
    }).expect(200);

    // Sin penales -> 400
    await enviar('post', `/torneo-partidos/${s2Vuelta.id}/aprobar`, tokenAdmin, {
      golesLocal: 1,
      golesVisitante: 0,
    }).expect(400);

    // Con penales 4-3 en la vuelta -> 200 y avanza a la final!
    const rVuelta2 = (
      await enviar('post', `/torneo-partidos/${s2Vuelta.id}/aprobar`, tokenAdmin, {
        golesLocal: 1,
        golesVisitante: 0,
        penalesLocal: 4,
        penalesVisitante: 3,
      }).expect(200)
    ).body as { avance: { estado: string; ganadorId: string; por: string } };
    expect(rVuelta2.avance).toMatchObject({
      estado: 'definida',
      ganadorId: s2Vuelta.localId,
      por: 'penales',
    });

    const llavesFinal = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catIdaVueltaId}`, tokenAdmin).expect(200)
    ).body as LlavesResp;
    const final = llavesFinal.categorias[0].copas[0].rondas[1].cruces[0];
    expect(final.local.id).toBe(s1Vuelta.localId);
    expect(final.visitante.id).toBe(s2Vuelta.localId);
    expect(final.partidos[0].estado).toBe('programado');
  });

  it('reparto manual + edición sin enviar reparto + regeneración usando grupos guardados + walkover en vuelta empatando global', async () => {
    const catManualId = (
      (
        await enviar('post', `/torneos/${torneoId}/categorias`, tokenAdmin, {
          nombre: 'Sub-15 Manual',
        }).expect(201)
      ).body as { id: string }
    ).id;

    await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenAdmin, {
      equipos: [
        { nombreEquipo: 'M1', categoriaIds: [catManualId] },
        { nombreEquipo: 'M2', categoriaIds: [catManualId] },
        { nombreEquipo: 'M3', categoriaIds: [catManualId] },
        { nombreEquipo: 'M4', categoriaIds: [catManualId] },
      ],
    }).expect(201);

    const inscs = (
      await get(`/torneos/${torneoId}/inscripciones?categoriaId=${catManualId}`, tokenAdmin).expect(
        200,
      )
    ).body as { id: string; nombreEquipo: string }[];
    for (const i of inscs) {
      await enviar('patch', `/torneos/${torneoId}/inscripciones/${i.id}`, tokenAdmin, {
        estado: 'confirmada',
      }).expect(200);
    }

    // Guardar formato con reparto manual de 2 grupos de 2 equipos.
    await enviar('put', `/torneos/${torneoId}/categorias/${catManualId}/fases`, tokenAdmin, {
      formato: {
        inicio: 'grupos',
        grupos: 2,
        pasan: 2,
        cruce: 'ida_vuelta',
        tercerPuesto: false,
        reparto: [
          [inscs[0].id, inscs[1].id],
          [inscs[2].id, inscs[3].id],
        ],
      },
    }).expect(200);

    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
      categoriaIds: [catManualId],
    }).expect(200);
    await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin, {
      categoriaIds: [catManualId],
    }).expect(200);

    const cal = (await get(`/torneos/${torneoId}/calendario`, tokenAdmin).expect(200)).body as {
      partidos: { id: string; etapa: string; categoria: { id: string } }[];
    };
    const pGrupos = cal.partidos.filter(
      (p) => p.categoria.id === catManualId && p.etapa.startsWith('Grupo '),
    );
    expect(pGrupos).toHaveLength(2);

    // Empezar los grupos y retirar un equipo después de publicar (cambia confirmados de hoy).
    await enviar('post', `/torneo-partidos/${pGrupos[0].id}/aprobar`, tokenAdmin, {
      golesLocal: 2,
      golesVisitante: 0,
    }).expect(200);
    await enviar('patch', `/torneos/${torneoId}/inscripciones/${inscs[3].id}`, tokenAdmin, {
      estado: 'retirada',
    }).expect(200);

    // Editar llaves SIN enviar `reparto` (como hace el panel) -> 200 (no 409!).
    await enviar('put', `/torneos/${torneoId}/categorias/${catManualId}/fases`, tokenAdmin, {
      formato: {
        inicio: 'grupos',
        grupos: 2,
        pasan: 2,
        cruce: 'ida_vuelta',
        tercerPuesto: true,
      },
    }).expect(200);

    // Regenerar solo llaves usando los grupos guardados en BD (ignora el retiro posterior).
    await enviar('post', `/torneos/${torneoId}/calendario/generar`, tokenAdmin, {
      categoriaIds: [catManualId],
    }).expect(200);
    await enviar('post', `/torneos/${torneoId}/calendario/publicar`, tokenAdmin, {
      categoriaIds: [catManualId],
    }).expect(200);

    // Cerrar grupos tras aprobar el segundo partido de grupos.
    await enviar('post', `/torneo-partidos/${pGrupos[1].id}/aprobar`, tokenAdmin, {
      golesLocal: 1,
      golesVisitante: 0,
    }).expect(200);
    await enviar(
      'post',
      `/torneos/${torneoId}/categorias/${catManualId}/cerrar-grupos`,
      tokenAdmin,
    ).expect(200);

    const llaves = (
      await get(`/torneos/${torneoId}/llaves?categoriaId=${catManualId}`, tokenAdmin).expect(200)
    ).body as LlavesResp;
    const [semiIda, semiVuelta] = llaves.categorias[0].copas[0].rondas[0].cruces[0].partidos;

    // Walkover en la vuelta empatando el global: ida A 0-3 B (confirmado), vuelta B 0-3 A (walkover) -> 200 y avanza A!
    await enviar('post', `/torneo-partidos/${semiIda.id}/aprobar`, tokenAdmin, {
      golesLocal: 0,
      golesVisitante: 3,
    }).expect(200);
    const woVuelta = (
      await enviar('post', `/torneo-partidos/${semiVuelta.id}/walkover`, tokenAdmin, {
        ganador: 'visitante',
      }).expect(200)
    ).body as { avance: { estado: string; ganadorId: string; por: string } };
    expect(woVuelta.avance).toMatchObject({
      estado: 'definida',
      ganadorId: semiVuelta.visitanteId,
      por: 'walkover',
    });
  });
});
