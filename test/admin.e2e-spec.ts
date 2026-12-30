import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academiaPersonal,
  academias,
  adminCambios,
  cuentasAcademia,
  equipos,
  facturas,
  insigniasCatalogo,
  pagosYako,
  personas,
  retosCatalogo,
  retosSemana,
  superadmins,
  usuarios,
} from '../src/db/schema';

describe('Administración interna de Yako (/api/v1/admin) (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;

  const creados = {
    usuarios: [] as string[],
    academias: [] as string[],
    retos: [] as string[],
    semanas: [] as string[],
    insignias: [] as string[],
  };

  const http = () => request(app.getHttpServer() as Server);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);
  });

  afterAll(async () => {
    try {
      if (creados.academias.length > 0) {
        const facturasCreadas = await db.db
          .select({ id: facturas.id })
          .from(facturas)
          .where(inArray(facturas.academiaId, creados.academias));
        const facturaIds = facturasCreadas.map((f) => f.id);
        if (facturaIds.length > 0) {
          await db.db.delete(pagosYako).where(inArray(pagosYako.facturaId, facturaIds));
        }
        await db.db.delete(facturas).where(inArray(facturas.academiaId, creados.academias));
        await db.db.delete(academias).where(inArray(academias.id, creados.academias));
      }
      if (creados.semanas.length > 0) {
        await db.db.delete(retosSemana).where(inArray(retosSemana.semana, creados.semanas));
      }
      if (creados.retos.length > 0) {
        await db.db.delete(retosCatalogo).where(inArray(retosCatalogo.id, creados.retos));
      }
      if (creados.insignias.length > 0) {
        await db.db
          .delete(insigniasCatalogo)
          .where(inArray(insigniasCatalogo.clave, creados.insignias));
      }
      if (creados.usuarios.length > 0) {
        await db.db.delete(adminCambios).where(inArray(adminCambios.usuarioId, creados.usuarios));
        await db.db.delete(superadmins).where(inArray(superadmins.usuarioId, creados.usuarios));
        await db.db.delete(usuarios).where(inArray(usuarios.id, creados.usuarios));
      }
    } finally {
      await app.close();
    }
  });

  it('bloquea a un usuario normal (404), bloquea sin passkey (403), permite con passkey y nunca expone datos de niños', async () => {
    const [uSuper] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Superadmin Prueba' })
      .returning();
    const [uNormal] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Director Normal' })
      .returning();
    const [uNuevoAdmin] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Compañera Yako' })
      .returning();
    creados.usuarios.push(uSuper.id, uNormal.id, uNuevoAdmin.id);

    await db.db.insert(superadmins).values({ usuarioId: uSuper.id });

    const [academia] = await db.db
      .insert(academias)
      .values({ nombre: 'ADMIN_TEST Academia Sur', ciudad: '05001' })
      .returning();
    creados.academias.push(academia.id);

    await db.db.insert(cuentasAcademia).values({
      academiaId: academia.id,
      estado: 'vencida',
      graciaHasta: null,
      precioPorNino: null,
    });

    const [equipo] = await db.db
      .insert(equipos)
      .values({ academiaId: academia.id, nombre: 'Sub-11' })
      .returning();

    const NOMBRE_NINO_SECRETO = 'Maximiliano Secreto Privado';
    await db.db.insert(personas).values({
      academiaId: academia.id,
      nombre: NOMBRE_NINO_SECRETO,
      estado: 'activo',
    });

    await db.db.insert(academiaPersonal).values({
      academiaId: academia.id,
      usuarioId: uNormal.id,
      nombre: 'Director Normal',
      celular: '+573001112233',
      rolBase: 'admin',
      estado: 'activo',
    });

    const [factura] = await db.db
      .insert(facturas)
      .values({
        academiaId: academia.id,
        anio: 2026,
        mes: 11,
        cantidadNinos: 1,
        precioUnitario: 2500,
        total: 2500,
        venceEn: '2026-12-05',
        estado: 'pendiente',
      })
      .returning();

    const { token: tokenNormal } = await sesiones.crear(
      uNormal.id,
      'academia',
      null,
      new Date(),
      undefined,
      true,
    );
    const { token: tokenSinPasskey } = await sesiones.crear(
      uSuper.id,
      'academia',
      null,
      new Date(),
      undefined,
      false,
    );
    const { token: tokenSuper } = await sesiones.crear(
      uSuper.id,
      'academia',
      null,
      new Date(),
      undefined,
      true,
    );

    // 1. Usuario normal -> 404
    await http()
      .get('/api/v1/admin/inicio')
      .set('Authorization', `Bearer ${tokenNormal}`)
      .expect(404);

    // 2. Superadmin sin passkey -> 403
    await http()
      .get('/api/v1/admin/inicio')
      .set('Authorization', `Bearer ${tokenSinPasskey}`)
      .expect(403);

    // 3. Superadmin con passkey -> 200 en inicio, academias y detalle
    const resInicio = await http()
      .get('/api/v1/admin/inicio')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .expect(200);
    const bodyInicio = resInicio.body as { resumen: { academias: number } };
    expect(bodyInicio.resumen.academias).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(resInicio.body)).not.toContain(NOMBRE_NINO_SECRETO);

    const resAcademias = await http()
      .get('/api/v1/admin/academias')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .expect(200);
    expect(JSON.stringify(resAcademias.body)).not.toContain(NOMBRE_NINO_SECRETO);

    // Un equipo de familias no es una academia.
    const [familias] = await db.db
      .insert(academias)
      .values({ nombre: 'ADMIN_TEST Tucanes', tipo: 'familia' })
      .returning();
    creados.academias.push(familias.id);
    for (const ruta of ['inicio', 'academias']) {
      const res = await http()
        .get(`/api/v1/admin/${ruta}`)
        .set('Authorization', `Bearer ${tokenSuper}`)
        .expect(200);
      expect(JSON.stringify(res.body)).toContain('ADMIN_TEST Academia Sur');
      expect(JSON.stringify(res.body)).not.toContain('ADMIN_TEST Tucanes');
    }
    await http()
      .get(`/api/v1/admin/academias/${familias.id}`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .expect(404);

    const resDetalle = await http()
      .get(`/api/v1/admin/academias/${academia.id}`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .expect(200);
    const bodyDetalle = resDetalle.body as {
      resumen: { ninosActivos: number; equipos: number };
      dirige: { nombre: string } | null;
    };
    expect(bodyDetalle.resumen.ninosActivos).toBe(1);
    expect(bodyDetalle.resumen.equipos).toBe(1);
    expect(bodyDetalle.dirige?.nombre).toBe('Director Normal');
    expect(JSON.stringify(resDetalle.body)).not.toContain(NOMBRE_NINO_SECRETO);
    expect(equipo.id).toBeTruthy();

    // 4. Registrar pago manual
    await http()
      .post(`/api/v1/admin/academias/${academia.id}/pagos`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({
        facturaId: factura.id,
        monto: 2500,
        referencia: `ADMIN-E2E-${Date.now()}`,
      })
      .expect(201);

    const [pagoGuardado] = await db.db
      .select()
      .from(pagosYako)
      .where(eq(pagosYako.facturaId, factura.id));
    expect(pagoGuardado?.monto).toBe(2500);

    // 5. Dar más días
    const resDias = await http()
      .post(`/api/v1/admin/academias/${academia.id}/dias`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({ dias: 10, motivo: 'Acompañamiento inicial' })
      .expect(201);
    const bodyDias = resDias.body as { ok: boolean };
    expect(bodyDias.ok).toBe(true);

    // 6. Cambiar precio
    const resPrecio = await http()
      .put(`/api/v1/admin/academias/${academia.id}/precio`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({ precioPorNino: 2000 })
      .expect(200);
    const bodyPrecio = resPrecio.body as { precioPorNino: number | null };
    expect(bodyPrecio.precioPorNino).toBe(2000);

    // 7. Agregar y revocar otro superadmin + revisar auditoría
    await http()
      .post('/api/v1/admin/acceso')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({ usuarioId: uNuevoAdmin.id })
      .expect(201);

    await http()
      .delete(`/api/v1/admin/acceso/${uNuevoAdmin.id}`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .expect(200);

    const resAcceso = await http()
      .get('/api/v1/admin/acceso')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .expect(200);
    const bodyAcceso = resAcceso.body as { cambios: unknown[] };
    expect(bodyAcceso.cambios.length).toBeGreaterThanOrEqual(5);

    // 8. Entrega B: Crear reto, programar semana futura, rechazar semana en curso
    const resReto = await http()
      .post('/api/v1/admin/retos')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({
        nombre: '50 toques E2E',
        comoSeHace: 'Controla el balón con ambos pies sin dejarlo caer',
        posiciones: [],
        edad: 'todas',
        meta: 50,
        unidad: 'repeticiones',
        puntos: 20,
        esDestacado: true,
      })
      .expect(201);
    const bodyReto = resReto.body as { id: string };
    creados.retos.push(bodyReto.id);

    const resSemanas = await http()
      .get('/api/v1/admin/retos/semanas')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .expect(200);
    const bodySemanas = resSemanas.body as { semanas: { semana: string; bloqueada: boolean }[] };
    expect(bodySemanas.semanas).toHaveLength(4);
    const semanaActual = bodySemanas.semanas[0].semana;
    const semanaProxima = bodySemanas.semanas[1].semana;
    creados.semanas.push(semanaProxima);

    // Semana en curso bloqueada (409)
    await http()
      .put(`/api/v1/admin/retos/semanas/${semanaActual}`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({ retoSemanaId: bodyReto.id })
      .expect(409);

    // Semana próxima sí se puede programar
    await http()
      .put(`/api/v1/admin/retos/semanas/${semanaProxima}`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({ retoSemanaId: bodyReto.id })
      .expect(200);

    // 9. Entrega B: Catálogo de insignias (12 sembradas), simular, crear y editar
    const resInsignias = await http()
      .get('/api/v1/admin/insignias')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .expect(200);
    const bodyInsignias = resInsignias.body as { insignias: { clave: string }[] };
    expect(bodyInsignias.insignias.some((i) => i.clave === 'muro')).toBe(true);

    await http()
      .post('/api/v1/admin/insignias/simular')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({ metrica: 'bloqueos', cantidad: 3, ventana: 'partido', posiciones: ['defensa'] })
      .expect(201);

    const resInsigniaNueva = await http()
      .post('/api/v1/admin/insignias')
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({
        nombre: 'Cerrojo E2E',
        icono: 'escudo',
        posiciones: ['defensa'],
        metrica: 'bloqueos',
        cantidad: 3,
        ventana: 'partido',
        puntos: 30,
        sorpresa: false,
      })
      .expect(201);
    const bodyInsigniaNueva = resInsigniaNueva.body as { clave: string };
    creados.insignias.push(bodyInsigniaNueva.clave);

    await http()
      .patch(`/api/v1/admin/insignias/${bodyInsigniaNueva.clave}`)
      .set('Authorization', `Bearer ${tokenSuper}`)
      .send({ cantidad: 4 })
      .expect(200);
  });
});
