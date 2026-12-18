import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { AcademiasService } from '../src/academias/academias.service';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import { cuentasAcademia, torneoReferidos, torneos, usuarios } from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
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

  let usuarioOrg: string;
  let usuarioInvCodigo: string;
  let usuarioInvEnlace: string;
  let tokenOrg: string;
  let tokenInvCodigo: string;
  let tokenInvEnlace: string;

  let academiaOrg: string;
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

    await db.db.execute(sql`delete from torneos where nombre like 'INV4C %'`);
    await db.db.execute(sql`delete from academias where nombre like 'INV4C %'`);

    usuarioOrg = await crearUsuario('Organizador INV4C');
    usuarioInvCodigo = await crearUsuario('Profe Invitado Código');
    usuarioInvEnlace = await crearUsuario('Profe Invitado Enlace');

    academiaOrg = (await academias.crear('INV4C Organizadora')).id;
    await equipos.crear(
      academiaOrg,
      'INV4C Base',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      usuarioOrg,
    );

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
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from torneos where nombre like 'INV4C %'`);
    await db.db.execute(sql`delete from academias where nombre like 'INV4C %'`);
    for (const id of usuariosCreados) {
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    }
    await app.close();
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
