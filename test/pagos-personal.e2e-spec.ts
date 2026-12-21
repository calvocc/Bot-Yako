import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academiaPersonal,
  academiaPersonalEquipos,
  academias,
  entrenamientos,
  equipos,
  partidos,
  usuarios,
  usuariosEquipos,
} from '../src/db/schema';
import type {
  DetalleLiquidacionPersonal,
  MisPagosPersonal,
  ResumenPagosPersonal,
} from '../src/personal/pagos-personal.service';

describe('Pagos a entrenadores y personal del staff (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;

  let academiaId: string;
  let equipoId: string;
  let directorId: string;
  let coordinadorId: string;
  let entrenadorId: string;
  let personalEntrenadorId: string;
  let tokenDirector: string;
  let tokenCoordinador: string;
  let tokenEntrenador: string;
  const usuariosCreados: string[] = [];

  const api = () => request(app.getHttpServer() as Server);

  const limpiar = async () => {
    await db.db.execute(
      sql`delete from personal_pagos where academia_id in (select id from academias where nombre like 'PAGOS_PER_E2E %')`,
    );
    await db.db.execute(
      sql`delete from personal_liquidaciones where academia_id in (select id from academias where nombre like 'PAGOS_PER_E2E %')`,
    );
    await db.db.execute(sql`delete from academias where nombre like 'PAGOS_PER_E2E %'`);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();

    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);

    await limpiar();

    const [acad] = await db.db
      .insert(academias)
      .values({ nombre: 'PAGOS_PER_E2E Club' })
      .returning({ id: academias.id });
    academiaId = acad.id;

    const [eqRow] = await db.db
      .insert(equipos)
      .values({ academiaId, nombre: 'Sub-13 Pagos' })
      .returning({ id: equipos.id });
    equipoId = eqRow.id;

    const [uDir] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Director Nómina' })
      .returning({ id: usuarios.id });
    const [uCoord] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Coordinador Sin Nómina' })
      .returning({ id: usuarios.id });
    const [uEnt] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Profe Camilo' })
      .returning({ id: usuarios.id });

    directorId = uDir.id;
    coordinadorId = uCoord.id;
    entrenadorId = uEnt.id;
    usuariosCreados.push(directorId, coordinadorId, entrenadorId);

    await db.db.insert(usuariosEquipos).values([
      { usuarioId: directorId, equipoId, rol: 'admin' },
      { usuarioId: coordinadorId, equipoId, rol: 'editor' },
      { usuarioId: entrenadorId, equipoId, rol: 'editor' },
    ]);

    await db.db.insert(academiaPersonal).values({
      academiaId,
      usuarioId: coordinadorId,
      nombre: 'Coordinador Sin Nómina',
      cargo: 'Coordinador deportivo',
      estado: 'activo',
      rolBase: 'editor',
      todosLosEquipos: true,
      permisos: ['equipos_ver', 'equipos_editar', 'personal_gestionar'],
    });

    const [perEnt] = await db.db
      .insert(academiaPersonal)
      .values({
        academiaId,
        usuarioId: entrenadorId,
        nombre: 'Profe Camilo',
        cargo: 'Entrenador Sub-13',
        estado: 'activo',
        rolBase: 'editor',
        todosLosEquipos: false,
        permisos: ['equipos_ver', 'equipos_editar'],
      })
      .returning({ id: academiaPersonal.id });
    personalEntrenadorId = perEnt.id;

    await db.db.insert(academiaPersonalEquipos).values({
      personalId: personalEntrenadorId,
      equipoId,
      rolEquipo: 'editor',
    });

    // Registramos 2 entrenamientos y 1 partido cerrado en 2026-11 para probar la pre-liquidación
    await db.db.insert(entrenamientos).values([
      { equipoId, fecha: '2026-11-04', objetivo: 'Control orientado', creadoPor: entrenadorId },
      { equipoId, fecha: '2026-11-11', objetivo: 'Definición', creadoPor: entrenadorId },
    ]);

    await db.db.insert(partidos).values({
      equipoId,
      rival: 'Atlético Norte',
      fecha: '2026-11-14',
      cantidadTiempos: 2,
      minutosPorTiempo: 25,
      estado: 'cerrado',
      marcadorPropio: 3,
      marcadorRival: 1,
      creadoPor: entrenadorId,
      cerradoPor: entrenadorId,
    });

    tokenDirector = (await sesiones.crear(directorId, 'academia')).token;
    tokenCoordinador = (await sesiones.crear(coordinadorId, 'academia')).token;
    tokenEntrenador = (await sesiones.crear(entrenadorId, 'academia')).token;
  });

  afterAll(async () => {
    await limpiar();
    for (const id of usuariosCreados) {
      await db.db.delete(usuarios).where(eq(usuarios.id, id));
    }
    await app.close();
  });

  it('bloquea el acceso a nómina para un coordinador sin permiso pagos_personal', async () => {
    const res = await api()
      .get(`/api/v1/academias/${academiaId}/pagos-personal?anio=2026&mes=11&periodo=0`)
      .set('Authorization', `Bearer ${tokenCoordinador}`);
    expect(res.status).toBe(403);
  });

  it('ejecuta el ciclo completo: acuerdo mixto, pre-liquidación automática, ajustes, abono parcial, PDF, Mis pagos y anulación', async () => {
    // 1. Configurar acuerdo mixto para el entrenador
    const esqRes = await api()
      .put(`/api/v1/academias/${academiaId}/pagos-personal/esquemas/${personalEntrenadorId}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({
        modalidad: 'mixto',
        periodicidad: 'mensual',
        valorFijo: 500_000,
        valorEntrenamiento: 30_000,
        valorPartido: 50_000,
        datosBancarios: 'Nequi 300 555 1234',
        activo: true,
      });
    expect(esqRes.status).toBe(200);

    // 2. Generar pre-liquidación automática para noviembre 2026
    const preRes = await api()
      .post(`/api/v1/academias/${academiaId}/pagos-personal/preliquidar`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ anio: 2026, mes: 11, periodo: 0 });
    expect(preRes.status).toBe(201);
    const bodyPre = preRes.body as { creadas: { id: string; totalNeto: number }[] };
    expect(bodyPre.creadas).toHaveLength(1);
    const liquidacionId = bodyPre.creadas[0].id;
    // 500.000 base + 2*30.000 entrenos + 1*50.000 partido = 610.000
    expect(bodyPre.creadas[0].totalNeto).toBe(610_000);

    // Mientras esté en borrador, el entrenador NO debe verla aún en Mis pagos
    const misAntes = await api()
      .get(`/api/v1/academias/${academiaId}/mis-pagos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`);
    expect(misAntes.status).toBe(200);
    expect((misAntes.body as MisPagosPersonal).liquidaciones).toHaveLength(0);

    // 3. Agregar bono (+40.000) y descuento (-10.000) -> 640.000
    const bonoRes = await api()
      .post(`/api/v1/academias/${academiaId}/pagos-personal/liquidaciones/${liquidacionId}/ajustes`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ tipo: 'bono', concepto: 'Bono clasificación', valor: 40_000 });
    expect(bonoRes.status).toBe(201);

    const descRes = await api()
      .post(`/api/v1/academias/${academiaId}/pagos-personal/liquidaciones/${liquidacionId}/ajustes`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ tipo: 'descuento', concepto: 'Adelanto transporte', valor: 10_000 });
    expect(descRes.status).toBe(201);
    expect(
      (descRes.body as { liquidacion: DetalleLiquidacionPersonal }).liquidacion.totalNeto,
    ).toBe(640_000);

    // 4. Aprobar liquidación
    const aprRes = await api()
      .post(`/api/v1/academias/${academiaId}/pagos-personal/liquidaciones/${liquidacionId}/aprobar`)
      .set('Authorization', `Bearer ${tokenDirector}`);
    expect(aprRes.status).toBe(201);
    expect((aprRes.body as { liquidacion: DetalleLiquidacionPersonal }).liquidacion.estado).toBe(
      'aprobada',
    );

    // 5. Registrar abono parcial (300.000) y luego saldo restante (340.000)
    const pago1Res = await api()
      .post(`/api/v1/academias/${academiaId}/pagos-personal/liquidaciones/${liquidacionId}/pagos`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({
        monto: 300_000,
        fecha: '2026-11-20',
        medio: 'nequi',
        referencia: 'NEQ-101',
      });
    expect(pago1Res.status).toBe(201);
    const bodyPago1 = pago1Res.body as {
      pago: { id: string; codigo: string };
      liquidacion: DetalleLiquidacionPersonal;
    };
    expect(bodyPago1.pago.codigo).toBe('EGR-0001');
    expect(bodyPago1.liquidacion.estado).toBe('parcial');
    expect(bodyPago1.liquidacion.saldo).toBe(340_000);

    const pago2Res = await api()
      .post(`/api/v1/academias/${academiaId}/pagos-personal/liquidaciones/${liquidacionId}/pagos`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({
        monto: 340_000,
        fecha: '2026-11-30',
        medio: 'transferencia',
        referencia: 'BAN-202',
      });
    expect(pago2Res.status).toBe(201);
    const bodyPago2 = pago2Res.body as {
      pago: { id: string; codigo: string };
      liquidacion: DetalleLiquidacionPersonal;
    };
    expect(bodyPago2.pago.codigo).toBe('EGR-0002');
    expect(bodyPago2.liquidacion.estado).toBe('pagada');
    expect(bodyPago2.liquidacion.saldo).toBe(0);

    // 6. El entrenador ve su liquidación en Mis pagos y puede descargar su comprobante PDF
    const misDespues = await api()
      .get(`/api/v1/academias/${academiaId}/mis-pagos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`);
    expect(misDespues.status).toBe(200);
    const misBody = misDespues.body as MisPagosPersonal;
    expect(misBody.liquidaciones).toHaveLength(1);
    expect(misBody.liquidaciones[0].pagos).toHaveLength(2);

    const pdfPropio = await api()
      .get(`/api/v1/academias/${academiaId}/pagos-personal/pagos/${bodyPago1.pago.id}/comprobante`)
      .set('Authorization', `Bearer ${tokenEntrenador}`);
    expect(pdfPropio.status).toBe(200);
    expect(pdfPropio.headers['content-type']).toMatch(/^application\/pdf/);
    expect((pdfPropio.body as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // El coordinador (sin pagos_personal ni beneficiario) recibe 403 al intentar bajar el PDF ajeno
    const pdfAjeno = await api()
      .get(`/api/v1/academias/${academiaId}/pagos-personal/pagos/${bodyPago1.pago.id}/comprobante`)
      .set('Authorization', `Bearer ${tokenCoordinador}`);
    expect(pdfAjeno.status).toBe(403);

    // 7. Resumen del periodo refleja KPIs exactos
    const resPeriodo = await api()
      .get(`/api/v1/academias/${academiaId}/pagos-personal?anio=2026&mes=11&periodo=0`)
      .set('Authorization', `Bearer ${tokenDirector}`);
    expect(resPeriodo.status).toBe(200);
    const resumen = resPeriodo.body as ResumenPagosPersonal;
    expect(resumen.kpis.totalNomina).toBe(640_000);
    expect(resumen.kpis.totalPagado).toBe(640_000);
    expect(resumen.kpis.totalPendiente).toBe(0);
    expect(resumen.kpis.pagadas).toBe(1);

    // 8. Anular el segundo pago reabre el saldo a `parcial`
    const anularRes = await api()
      .post(`/api/v1/academias/${academiaId}/pagos-personal/pagos/${bodyPago2.pago.id}/anular`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ motivo: 'Transferencia rechazada' });
    expect(anularRes.status).toBe(201);
    const liqTrasAnular = (anularRes.body as { liquidacion: DetalleLiquidacionPersonal })
      .liquidacion;
    expect(liqTrasAnular.estado).toBe('parcial');
    expect(liqTrasAnular.pagado).toBe(300_000);
    expect(liqTrasAnular.saldo).toBe(340_000);
  });
});
