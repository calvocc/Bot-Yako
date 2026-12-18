import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { AcademiasService } from '../src/academias/academias.service';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { CobrosService } from '../src/cobros/cobros.service';
import { DbService } from '../src/db/db.service';
import {
  cuentasAcademia,
  jugadores,
  torneoCodigosCanjes,
  torneoReferidos,
  torneos,
  usuarios,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';

/**
 * Entrega 4C (`docs/plan-torneos-saas.md` §4.2, §7 y §13):
 * ciclo completo de academia invitada contra Postgres:
 * - ingreso por código `equipo` creando academia `invitada` + `torneo_referidos`;
 * - prueba completa 30 días (permite cobros/retención) -> plan invitado (bloquea
 *   cobros/retención/general con código `plan_invitado` y nunca factura) -> cierre -> historial;
 * - activar Yako -> pasa a período de gracia normal, activa `torneo_referidos` y desbloquea todo;
 * - ingreso por invitación personal (`/torneo-invitaciones/:token/unirse-invitada`).
 */
describe('Campeonatos: academia invitada y activación de Yako (e2e 4C)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let jugadoresService: JugadoresService;
  let cobrosService: CobrosService;
  let membresiasService: MembresiasService;

  let usuarioOrg: string;
  let usuarioInvCodigo: string;
  let usuarioInvEnlace: string;
  let tokenOrg: string;
  let tokenInvCodigo: string;
  let tokenInvEnlace: string;

  let academiaOrg: string;
  let equipoOrgId: string;
  let torneoId: string;
  let categoriaId: string;
  let codigoEquipo: string;
  let tokenInvitacionPersonal: string;

  const usuariosCreados: string[] = [];

  const get = (ruta: string, token: string) =>
    request(app.getHttpServer() as Server)
      .get(`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`);

  const enviar = (
    metodo: 'post' | 'patch' | 'put' | 'delete',
    ruta: string,
    token: string,
    cuerpo?: object,
  ) =>
    request(app.getHttpServer() as Server)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

  const crearUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.init();

    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);
    academias = mod.get(AcademiasService);
    equipos = mod.get(EquiposService);
    jugadoresService = mod.get(JugadoresService);
    cobrosService = mod.get(CobrosService);
    membresiasService = mod.get(MembresiasService);

    await db.db.execute(sql`delete from torneos where nombre like 'INV4C %'`);
    await db.db.execute(sql`delete from academias where nombre like 'INV4C %'`);

    usuarioOrg = await crearUsuario('Organizador INV4C');
    usuarioInvCodigo = await crearUsuario('Profe Invitado Código');
    usuarioInvEnlace = await crearUsuario('Profe Invitado Enlace');

    academiaOrg = (await academias.crear('INV4C Organizadora')).id;
    equipoOrgId = (
      await equipos.crear(
        academiaOrg,
        'INV4C Base',
        { cantidadTiempos: 2, minutosPorTiempo: 25 },
        usuarioOrg,
      )
    ).id;

    tokenOrg = (await sesiones.crear(usuarioOrg, 'academia')).token;
    tokenInvCodigo = (await sesiones.crear(usuarioInvCodigo, 'academia')).token;
    tokenInvEnlace = (await sesiones.crear(usuarioInvEnlace, 'academia')).token;

    torneoId = (
      (
        await enviar('post', '/torneos', tokenOrg, {
          academiaId: academiaOrg,
          nombre: 'INV4C Copa Invitados',
          fechaInicio: '2027-05-01',
          fechaFin: '2027-06-30',
        }).expect(201)
      ).body as { id: string }
    ).id;

    categoriaId = (
      (
        await enviar('post', `/torneos/${torneoId}/categorias`, tokenOrg, {
          nombre: 'Sub-10',
        }).expect(201)
      ).body as { id: string }
    ).id;

    codigoEquipo = (
      (
        await enviar('post', `/torneos/${torneoId}/codigos`, tokenOrg, {
          proposito: 'equipo',
          categoriaId,
        }).expect(201)
      ).body as { codigo: string }
    ).codigo;

    const invs = (
      await enviar('post', `/torneos/${torneoId}/invitaciones`, tokenOrg, {
        equipos: [{ nombreEquipo: 'Rayos 2016', categoriaIds: [categoriaId] }],
      }).expect(201)
    ).body as { enlace: string }[];
    tokenInvitacionPersonal = invs[0].enlace.split('/').pop() as string;

    // Poner el torneo en `inscripcion` (activo) para el ciclo de plan_invitado.
    await db.db.update(torneos).set({ estado: 'inscripcion' }).where(eq(torneos.id, torneoId));
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'INV4C %'`);
    await db.db.execute(sql`delete from academias where nombre like 'INV4C %'`);
    for (const id of usuariosCreados) {
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    }
    await app.close();
  });

  it('rechaza crear academia invitada si el usuario ya administra una academia o si mezcla equipoId y nuevaAcademia', async () => {
    await enviar('post', '/torneos/canjear', tokenOrg, {
      codigo: codigoEquipo,
      equipoId: equipoOrgId,
      nuevaAcademia: {
        nombreAcademia: 'INV4C Duplicada',
        nombreEquipo: 'Duplicada 2016',
      },
    }).expect(400);

    await enviar('post', '/torneos/canjear', tokenOrg, {
      codigo: codigoEquipo,
      nuevaAcademia: {
        nombreAcademia: 'INV4C Cliente Tramposa',
        nombreEquipo: 'Tramposa 2016',
      },
    }).expect(409);

    await enviar(
      'post',
      `/torneo-invitaciones/${tokenInvitacionPersonal}/unirse-invitada`,
      tokenOrg,
      { nombreAcademia: 'INV4C Cliente Invitacion' },
    ).expect(409);
  });

  it('recorre el ciclo completo: ingreso por código -> prueba 30d -> plan invitado -> cierre -> historial -> activar Yako', async () => {
    // 1. Ingreso por código creando nueva academia invitada.
    const canje = (
      await enviar('post', '/torneos/canjear', tokenInvCodigo, {
        codigo: codigoEquipo,
        nuevaAcademia: {
          nombreAcademia: 'INV4C Estrellas',
          nombreEquipo: 'Estrellas 2016',
        },
      }).expect(200)
    ).body as {
      torneoId: string;
      academia: { id: string; nombre: string };
      equipo: { id: string; nombre: string };
      inscripciones: { id: string; categoriaId: string }[];
    };

    expect(canje.torneoId).toBe(torneoId);
    expect(canje.academia.nombre).toBe('INV4C Estrellas');
    expect(canje.inscripciones).toHaveLength(1);
    const academiaInvId = canje.academia.id;
    const equipoInvId = canje.equipo.id;

    // El canje debe registrar `equipoId` para descontar correctamente `usosMaximos`.
    const [canjeFila] = await db.db
      .select({ equipoId: torneoCodigosCanjes.equipoId })
      .from(torneoCodigosCanjes)
      .where(eq(torneoCodigosCanjes.usuarioId, usuarioInvCodigo));
    expect(canjeFila?.equipoId).toBe(equipoInvId);

    // `/yo` expone estadoCuenta: 'invitada'.
    const yo = (await get('/yo', tokenInvCodigo).expect(200)).body as {
      academias: { id: string; estadoCuenta: string }[];
    };
    expect(yo.academias.find((a) => a.id === academiaInvId)?.estadoCuenta).toBe('invitada');

    // Estado inicial: prueba_completa (30 días), permite cobros y no es cobrable.
    const estadoPrueba = (
      await get(`/academias/${academiaInvId}/estado-invitada`, tokenInvCodigo).expect(200)
    ).body as {
      esInvitada: boolean;
      etapa: string;
      diasRestantes: number;
      puedeEscribirFull: boolean;
      muestraEjemploCobros: boolean;
      torneoOrigen: { id: string; nombre: string } | null;
    };
    expect(estadoPrueba).toMatchObject({
      esInvitada: true,
      etapa: 'prueba_completa',
      diasRestantes: 30,
      puedeEscribirFull: true,
      muestraEjemploCobros: false,
      torneoOrigen: { id: torneoId, nombre: 'INV4C Copa Invitados' },
    });

    await enviar('put', `/academias/${academiaInvId}/cobros/configuracion`, tokenInvCodigo, {
      valorMensualidad: 120000,
    }).expect(200);
    await enviar('post', `/academias/${academiaInvId}/cobros/activar`, tokenInvCodigo).expect(201);

    // Durante la prueba completa crea un segundo equipo (fuera del torneo) y niños en ambos.
    const equipoExtraId = (
      await equipos.crear(
        academiaInvId,
        'Estrellas Extra',
        { cantidadTiempos: 2, minutosPorTiempo: 25 },
        usuarioInvCodigo,
      )
    ).id;
    const fichaTorneo = await jugadoresService.crear(equipoInvId, 'Mateo Torneo', 10);
    const fichaExtra = await jugadoresService.crear(equipoExtraId, 'Lucas Extra', 8);
    const [[rowTorneo], [rowExtra]] = await Promise.all([
      db.db
        .select({ personaId: jugadores.personaId })
        .from(jugadores)
        .where(eq(jugadores.id, fichaTorneo.id)),
      db.db
        .select({ personaId: jugadores.personaId })
        .from(jugadores)
        .where(eq(jugadores.id, fichaExtra.id)),
    ]);
    const personaTorneoId = rowTorneo.personaId as string;
    const personaExtraId = rowExtra.personaId as string;

    // 2. Día 35 con torneo activo -> plan_invitado.
    const hoy = hoyLocal();
    await db.db
      .update(cuentasAcademia)
      .set({ invitadaDesde: sumarDias(hoy, -35) })
      .where(eq(cuentasAcademia.academiaId, academiaInvId));

    const estadoPlan = (
      await get(`/academias/${academiaInvId}/estado-invitada`, tokenInvCodigo).expect(200)
    ).body as {
      etapa: string;
      puedeEscribirFull: boolean;
      puedeEscribirTorneo: boolean;
      muestraEjemploCobros: boolean;
      muestraEjemploRetencion: boolean;
      topeIaSemanal: number;
      equiposPermitidosIds: string[];
    };
    expect(estadoPlan).toMatchObject({
      etapa: 'plan_invitado',
      puedeEscribirFull: false,
      puedeEscribirTorneo: true,
      muestraEjemploCobros: true,
      muestraEjemploRetencion: true,
      topeIaSemanal: 5,
      equiposPermitidosIds: [equipoInvId],
    });

    // Bloquea cobros, retención y sedes con `codigo: 'plan_invitado'`.
    const errCobros = await enviar(
      'put',
      `/academias/${academiaInvId}/cobros/configuracion`,
      tokenInvCodigo,
      { valorMensualidad: 150000 },
    ).expect(403);
    expect((errCobros.body as { codigo?: string }).codigo).toBe('plan_invitado');

    const errRetencion = await enviar(
      'put',
      `/academias/${academiaInvId}/retencion/configuracion`,
      tokenInvCodigo,
      { activo: true },
    ).expect(403);
    expect((errRetencion.body as { codigo?: string }).codigo).toBe('plan_invitado');

    const errSede = await enviar('post', `/academias/${academiaInvId}/sedes`, tokenInvCodigo, {
      nombre: 'Sede Extra',
    }).expect(403);
    expect((errSede.body as { codigo?: string }).codigo).toBe('plan_invitado');

    // En plan_invitado SÍ puede editar su equipo del torneo y sus niños, pero NO otro equipo ni crear torneos.
    await enviar('patch', `/academias/${academiaInvId}/equipos/${equipoInvId}`, tokenInvCodigo, {
      sedeId: null,
    }).expect(200);
    const errOtroEq = await enviar(
      'patch',
      `/academias/${academiaInvId}/equipos/${equipoExtraId}`,
      tokenInvCodigo,
      { sedeId: null },
    ).expect(403);
    expect((errOtroEq.body as { codigo?: string }).codigo).toBe('plan_invitado');

    await enviar(
      'put',
      `/academias/${academiaInvId}/ninos/${personaTorneoId}/acudientes`,
      tokenInvCodigo,
      { acudientes: [{ nombre: 'Mamá Torneo', parentesco: 'madre', celular: '3001112233' }] },
    ).expect(200);
    const errOtroNino = await enviar(
      'put',
      `/academias/${academiaInvId}/ninos/${personaExtraId}/acudientes`,
      tokenInvCodigo,
      { acudientes: [{ nombre: 'Mamá Extra', parentesco: 'madre', celular: '3002223344' }] },
    ).expect(403);
    expect((errOtroNino.body as { codigo?: string }).codigo).toBe('plan_invitado');

    const errTorneoPropio = await enviar('post', '/torneos', tokenInvCodigo, {
      academiaId: academiaInvId,
      nombre: 'INV4C Torneo Prohibido',
      fechaInicio: '2027-07-01',
      fechaFin: '2027-07-30',
    }).expect(403);
    expect((errTorneoPropio.body as { codigo?: string }).codigo).toBe('plan_invitado');

    // En plan_invitado no se generan mensualidades aunque cobros haya quedado encendido en la prueba.
    const generadasInv = await cobrosService.generarMensualidades(hoy, academiaInvId);
    expect(generadasInv).toBe(0);

    // En el bot (MembresiasService): solo puede escribir en el equipo del torneo, no en otros ni en cobros.
    expect(await membresiasService.puedeEscribir(usuarioInvCodigo, equipoInvId, 'editor')).toBe(
      true,
    );
    expect(await membresiasService.puedeEscribir(usuarioInvCodigo, equipoExtraId, 'editor')).toBe(
      false,
    );
    const academiasCobrosBot = await membresiasService.academiasParaEscribir(
      usuarioInvCodigo,
      'cobros',
    );
    expect(academiasCobrosBot.some((a) => a.academiaId === academiaInvId)).toBe(false);

    // En facturación nunca es cobrable mientras sea invitada.
    const fact = (await get(`/academias/${academiaInvId}/facturacion`, tokenInvCodigo).expect(200))
      .body as {
      cuenta: { estado: string };
      estimado: { cobrable: boolean };
      invitada: { etapa: string } | null;
    };
    expect(fact.cuenta.estado).toBe('invitada');
    expect(fact.estimado.cobrable).toBe(false);
    expect(fact.invitada?.etapa).toBe('plan_invitado');

    // 3. Fin del torneo -> 30 días de cierre en solo lectura -> luego historial.
    await db.db
      .update(torneos)
      .set({
        estado: 'finalizado',
        fechaInicio: sumarDias(hoy, -60),
        fechaFin: sumarDias(hoy, -5),
      })
      .where(eq(torneos.id, torneoId));

    const estadoCierre = (
      await get(`/academias/${academiaInvId}/estado-invitada`, tokenInvCodigo).expect(200)
    ).body as { etapa: string; puedeEscribirTorneo: boolean; topeIaSemanal: number };
    expect(estadoCierre).toMatchObject({
      etapa: 'cierre',
      puedeEscribirTorneo: false,
      topeIaSemanal: 0,
    });
    expect(await membresiasService.academiaEnSoloLectura(academiaInvId)).toBe(true);
    expect(await membresiasService.puedeEscribir(usuarioInvCodigo, equipoInvId, 'editor')).toBe(
      false,
    );

    await db.db
      .update(cuentasAcademia)
      .set({ invitadaDesde: sumarDias(hoy, -75) })
      .where(eq(cuentasAcademia.academiaId, academiaInvId));
    await db.db
      .update(torneos)
      .set({ fechaFin: sumarDias(hoy, -40) })
      .where(eq(torneos.id, torneoId));
    const estadoHistorial = (
      await get(`/academias/${academiaInvId}/estado-invitada`, tokenInvCodigo).expect(200)
    ).body as { etapa: string; diasRestantes: number };
    expect(estadoHistorial).toMatchObject({ etapa: 'historial', diasRestantes: 0 });

    // 4. Activar Yako -> pasa a período de gracia normal y activa `torneo_referidos`.
    const activacion = (
      await enviar('post', `/academias/${academiaInvId}/activar-yako`, tokenInvCodigo).expect(200)
    ).body as {
      academiaId: string;
      estado: string;
      graciaHasta: string;
      referidoActivado: boolean;
    };
    expect(activacion).toMatchObject({
      academiaId: academiaInvId,
      estado: 'gracia',
      referidoActivado: true,
    });

    const [ref] = await db.db
      .select({ estado: torneoReferidos.estado, activadaEn: torneoReferidos.activadaEn })
      .from(torneoReferidos)
      .where(eq(torneoReferidos.academiaId, academiaInvId));
    expect(ref.estado).toBe('activada');
    expect(ref.activadaEn).not.toBeNull();

    const estadoTrasActivar = (
      await get(`/academias/${academiaInvId}/estado-invitada`, tokenInvCodigo).expect(200)
    ).body as { esInvitada: boolean };
    expect(estadoTrasActivar).toEqual({ esInvitada: false });

    // Ya puede volver a escribir en cobros sin bloqueo.
    await enviar('put', `/academias/${academiaInvId}/cobros/configuracion`, tokenInvCodigo, {
      valorMensualidad: 140000,
    }).expect(200);

    // Reintentar activar Yako responde 409.
    await enviar('post', `/academias/${academiaInvId}/activar-yako`, tokenInvCodigo).expect(409);

    // Restaurar torneo a `inscripcion` para el segundo test de invitación personal.
    await db.db
      .update(torneos)
      .set({ estado: 'inscripcion', fechaInicio: '2027-05-01', fechaFin: '2027-06-30' })
      .where(eq(torneos.id, torneoId));
  });

  it('permite unirse como academia invitada desde una invitación personal', async () => {
    await db.db
      .update(torneos)
      .set({ estado: 'inscripcion', fechaInicio: '2027-05-01', fechaFin: '2027-06-30' })
      .where(eq(torneos.id, torneoId));

    const res = (
      await enviar(
        'post',
        `/torneo-invitaciones/${tokenInvitacionPersonal}/unirse-invitada`,
        tokenInvEnlace,
        { nombreAcademia: 'INV4C Rayos' },
      ).expect(201)
    ).body as {
      torneoId: string;
      academia: { id: string; nombre: string };
      equipo: { id: string; nombre: string };
      inscripciones: { id: string }[];
    };

    expect(res.torneoId).toBe(torneoId);
    expect(res.academia.nombre).toBe('INV4C Rayos');
    expect(res.equipo.nombre).toBe('Rayos 2016');
    expect(res.inscripciones).toHaveLength(1);

    const estado = (
      await get(`/academias/${res.academia.id}/estado-invitada`, tokenInvEnlace).expect(200)
    ).body as { esInvitada: boolean; etapa: string };
    expect(estado).toMatchObject({ esInvitada: true, etapa: 'prueba_completa' });
  });
});
