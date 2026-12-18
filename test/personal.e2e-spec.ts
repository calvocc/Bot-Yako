import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academias,
  equipos,
  jugadores,
  personas,
  usuarios,
  usuariosEquipos,
} from '../src/db/schema';
import { InvitacionesService } from '../src/invitaciones/invitaciones.service';
import type {
  InvitacionPersonalPublicaVista,
  PersonalAcademiaVista,
  ResumenPersonalAcademiaVista,
} from '../src/personal/personal.service';

describe('Gestión de entrenadores y personal del staff (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;
  let invitaciones: InvitacionesService;

  let academiaId: string;
  let eq1Id: string;
  let eq2Id: string;
  let ninoEq1Id: string;
  let ninoEq2Id: string;

  let adminId: string;
  let staffId: string;
  let profeBotId: string;
  let tokenAdmin: string;
  let tokenStaff: string;
  const usuariosCreados: string[] = [];

  const getPublico = (ruta: string) => request(app.getHttpServer() as Server).get(`/api/v1${ruta}`);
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

  const limpiar = async () => {
    await db.db.execute(sql`delete from academias where nombre like 'STAFF_E2E %'`);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.init();

    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);
    invitaciones = mod.get(InvitacionesService);

    await limpiar();

    const [ac] = await db.db
      .insert(academias)
      .values({ nombre: 'STAFF_E2E Academia Elite' })
      .returning({ id: academias.id });
    academiaId = ac.id;

    const [e1] = await db.db
      .insert(equipos)
      .values({ academiaId, nombre: 'STAFF_E2E Sub-11' })
      .returning({ id: equipos.id });
    const [e2] = await db.db
      .insert(equipos)
      .values({ academiaId, nombre: 'STAFF_E2E Sub-13' })
      .returning({ id: equipos.id });
    eq1Id = e1.id;
    eq2Id = e2.id;

    const [p1] = await db.db
      .insert(personas)
      .values({ academiaId, nombre: 'Mateo Uno', estado: 'activo' })
      .returning({ id: personas.id });
    const [p2] = await db.db
      .insert(personas)
      .values({ academiaId, nombre: 'Lucas Dos', estado: 'activo' })
      .returning({ id: personas.id });
    ninoEq1Id = p1.id;
    ninoEq2Id = p2.id;

    await db.db.insert(jugadores).values([
      { equipoId: eq1Id, personaId: ninoEq1Id, nombre: 'Mateo Uno', dorsal: 10 },
      { equipoId: eq2Id, personaId: ninoEq2Id, nombre: 'Lucas Dos', dorsal: 9 },
    ]);

    const [uAdmin, uStaff, uProfeBot] = await db.db
      .insert(usuarios)
      .values([
        { nombre: 'Directora Ana' },
        { nombre: 'Profe Carlos' },
        { nombre: 'Profe Telegram' },
      ])
      .returning({ id: usuarios.id });

    adminId = uAdmin.id;
    staffId = uStaff.id;
    profeBotId = uProfeBot.id;
    usuariosCreados.push(adminId, staffId, profeBotId);

    // Admin heredado solo en `usuarios_equipos` (retrocompatibilidad regla §0)
    await db.db.insert(usuariosEquipos).values({
      usuarioId: adminId,
      equipoId: eq1Id,
      rol: 'admin',
    });

    tokenAdmin = (await sesiones.crear(adminId, 'academia', 'test')).token;
    tokenStaff = (await sesiones.crear(staffId, 'academia', 'test')).token;
  });

  afterAll(async () => {
    await limpiar();
    for (const id of usuariosCreados) {
      await db.db.delete(usuarios).where(eq(usuarios.id, id));
    }
    await app.close();
  });

  it('cubre ciclo completo: retrocompatibilidad, alta con matriz personalizada, activación, enforcement, asignación rápida, protección último admin y /unirme', async () => {
    // 1. Admin heredado aparece en GET /yo con todos los permisos y en GET /personal
    const yoAdmin = await get('/yo', tokenAdmin).expect(200);
    const yoBody = yoAdmin.body as {
      academias: { id: string; todosLosEquipos: boolean; permisos: string[] }[];
    };
    const acYo = yoBody.academias.find((a) => a.id === academiaId);
    expect(acYo).toBeDefined();
    expect(acYo?.todosLosEquipos).toBe(true);
    expect(acYo?.permisos).toContain('personal_gestionar');

    const listaInicialRes = await get(`/academias/${academiaId}/personal`, tokenAdmin).expect(200);
    const listaInicial = listaInicialRes.body as ResumenPersonalAcademiaVista;
    expect(listaInicial.resumen.activos).toBe(1);
    expect(listaInicial.personal[0].heredado).toBe(true);
    expect(listaInicial.personal[0].usuarioId).toBe(adminId);

    // 2. Protección último administrador (no deja suspender ni quitar personal_gestionar)
    await enviar('patch', `/academias/${academiaId}/personal/${adminId}/estado`, tokenAdmin, {
      estado: 'suspendido',
    }).expect(409);

    await enviar('patch', `/academias/${academiaId}/personal/${adminId}`, tokenAdmin, {
      permisos: ['equipos_ver'],
    }).expect(409);

    // 3. Crear miembro con permisos personalizados (cobros_cartera + ninos_ver + equipos_editar) solo para eq1
    const creadoRes = await enviar('post', `/academias/${academiaId}/personal`, tokenAdmin, {
      nombre: 'Profe Carlos',
      cargo: 'Entrenador y Cartera Sub-11',
      celular: '3001112233',
      rolBase: 'editor',
      todosLosEquipos: false,
      permisos: ['equipos_editar', 'ninos_ver', 'cobros_cartera'],
      equipos: [{ equipoId: eq1Id, rolEquipo: 'editor' }],
    }).expect(201);

    const { miembro } = creadoRes.body as { miembro: PersonalAcademiaVista };
    expect(miembro.estado).toBe('pendiente');
    expect(miembro.permisos).toContain('equipos_ver');
    expect(miembro.invitacion).toBeTruthy();
    const invToken = miembro.invitacion?.token ?? '';
    expect(miembro.invitacion?.codigo).toMatch(/^YAKO-/);

    // El equipo eq1 ya muestra al entrenador preasignado como pendiente
    const eqsAdminRes = await get(`/academias/${academiaId}/equipos`, tokenAdmin).expect(200);
    const eqsAdmin = eqsAdminRes.body as { equipos: { id: string; entrenadores: string[] }[] };
    const eq1Vista = eqsAdmin.equipos.find((e) => e.id === eq1Id);
    expect(eq1Vista?.entrenadores).toContain('Profe Carlos (pendiente)');

    // 4. Consulta pública de invitación sin login
    const invPublicaRes = await getPublico(`/personal-invitaciones/${invToken}`).expect(200);
    const invPublica = invPublicaRes.body as InvitacionPersonalPublicaVista;
    expect(invPublica.estado).toBe('vigente');
    expect(invPublica.miembro.equipos).toHaveLength(1);
    expect(invPublica.miembro.equipos[0].id).toBe(eq1Id);

    // 5. Aceptar invitación desde la cuenta real del staff
    const aceptadaRes = await enviar(
      'post',
      `/personal-invitaciones/${invToken}/aceptar`,
      tokenStaff,
    ).expect(200);
    const aceptada = aceptadaRes.body as { academiaId: string; yaVinculado: boolean };
    expect(aceptada.academiaId).toBe(academiaId);
    expect(aceptada.yaVinculado).toBe(false);

    // Verificar sincronización en `usuarios_equipos`
    const filasUe = await db.db
      .select()
      .from(usuariosEquipos)
      .where(and(eq(usuariosEquipos.usuarioId, staffId), eq(usuariosEquipos.equipoId, eq1Id)));
    expect(filasUe).toHaveLength(1);
    expect(filasUe[0].rol).toBe('editor');

    // 6. Verificar enforcement real de permisos y alcance de equipos
    const eqsStaffRes = await get(`/academias/${academiaId}/equipos`, tokenStaff).expect(200);
    const eqsStaff = eqsStaffRes.body as { equipos: { id: string }[] };
    expect(eqsStaff.equipos.map((e) => e.id)).toEqual([eq1Id]);

    await get(`/equipos/${eq1Id}/jugadores`, tokenStaff).expect(200);
    await get(`/equipos/${eq2Id}/jugadores`, tokenStaff).expect(404);

    const ninosStaffRes = await get(`/academias/${academiaId}/ninos`, tokenStaff).expect(200);
    const ninosStaff = ninosStaffRes.body as { items: { personaId: string }[] };
    expect(ninosStaff.items.map((n) => n.personaId)).toEqual([ninoEq1Id]);
    await get(`/academias/${academiaId}/ninos/${ninoEq2Id}`, tokenStaff).expect(404);

    // Tiene permiso cobros_cartera -> 200
    await get(`/academias/${academiaId}/cartera`, tokenStaff).expect(200);
    // No tiene retencion, facturacion_yako ni personal_gestionar -> 403
    await get(`/academias/${academiaId}/retencion/resumen`, tokenStaff).expect(403);
    await get(`/academias/${academiaId}/facturacion`, tokenStaff).expect(403);
    await get(`/academias/${academiaId}/personal`, tokenStaff).expect(403);

    // 7. Asignación rápida desde Sedes/Equipos: asignar a eq2 también
    await enviar('put', `/academias/${academiaId}/equipos/${eq2Id}/personal`, tokenAdmin, {
      personalIds: [miembro.id],
    }).expect(200);

    const eqsStaff2Res = await get(`/academias/${academiaId}/equipos`, tokenStaff).expect(200);
    const eqsStaff2 = eqsStaff2Res.body as { equipos: { id: string }[] };
    expect(eqsStaff2.equipos).toHaveLength(2);
    await get(`/equipos/${eq2Id}/jugadores`, tokenStaff).expect(200);

    // 8. Suspender revoca acceso inmediatamente y limpia `usuarios_equipos`
    await enviar('patch', `/academias/${academiaId}/personal/${miembro.id}/estado`, tokenAdmin, {
      estado: 'suspendido',
    }).expect(200);

    await get(`/academias/${academiaId}/equipos`, tokenStaff).expect(404);
    const ueSuspendido = await db.db
      .select()
      .from(usuariosEquipos)
      .where(eq(usuariosEquipos.usuarioId, staffId));
    expect(ueSuspendido).toHaveLength(0);

    // Reactivar devuelve acceso y sincroniza de nuevo
    await enviar('patch', `/academias/${academiaId}/personal/${miembro.id}/estado`, tokenAdmin, {
      estado: 'activo',
    }).expect(200);
    await get(`/academias/${academiaId}/equipos`, tokenStaff).expect(200);

    // 9. Canje vía código `YAKO-XXXXXX` (flujo `/unirme` de Telegram)
    const creadoBotRes = await enviar('post', `/academias/${academiaId}/personal`, tokenAdmin, {
      nombre: 'Profe Telegram',
      cargo: 'Auxiliar Sub-13',
      rolBase: 'viewer',
      todosLosEquipos: false,
      permisos: ['equipos_ver'],
      equipos: [{ equipoId: eq2Id, rolEquipo: 'viewer' }],
    }).expect(201);
    const { miembro: miembroBot } = creadoBotRes.body as { miembro: PersonalAcademiaVista };
    const codigoBot = miembroBot.invitacion?.codigo ?? '';

    const canjeBot = await invitaciones.canjear(codigoBot, profeBotId);
    expect(canjeBot.estado).toBe('ok_personal');
    if (canjeBot.estado === 'ok_personal') {
      expect(canjeBot.academiaId).toBe(academiaId);
      expect(canjeBot.equiposCount).toBe(1);
    }

    // Eliminar miembro recién creado
    await enviar('delete', `/academias/${academiaId}/personal/${miembroBot.id}`, tokenAdmin).expect(
      204,
    );
  });
});
