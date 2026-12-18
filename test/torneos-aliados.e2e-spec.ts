import type { Server } from 'node:http';
import { ConflictException, type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { DbService } from '../src/db/db.service';
import {
  organizadorCobrosTorneo,
  organizadores,
  torneoInscripciones,
  torneos,
  usuarios,
} from '../src/db/schema';
import { TypedConfigService } from '../src/config/config.service';
import { AliadosService } from '../src/torneos/aliados.service';

/**
 * Entrega 4D (`docs/plan-torneos-saas.md` §4.1, §11 y §13):
 * - cuenta de organizador aliado (`POST /organizadores`) reflejada en `GET /yo`;
 * - cobro por torneo, panel aliado (`GET /organizadores/:id/aliado`), acreditación
 *   automática de créditos al activar referidas en ventana y promoción a `gratis`;
 * - canje de créditos (`POST /organizadores/:id/torneos/:torneoId/canjear-creditos`);
 * - comprobante PDF de pago de inscripción (`GET /torneos/:id/inscripciones/:iid/pagos/:pagoId/comprobante`).
 */
describe('Campeonatos: organizadores aliados, créditos, cobro por torneo y PDF inscripción (e2e 4D)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;
  let authService: AuthService;
  let aliadosService: AliadosService;

  let usuarioOrg: string;
  let usuarioInv1: string;
  let usuarioInv2: string;
  let usuarioAjeno: string;
  let tokenOrg: string;
  let tokenInv1: string;
  let tokenInv2: string;
  let tokenAjeno: string;

  const usuariosCreados: string[] = [];
  /** Academia que activó Yako en la primera prueba (ya es cliente). */
  let academiaCliente: string;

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

  const limpiar = async () => {
    await db.db.execute(
      sql`delete from organizador_creditos_movimientos where organizador_id in (select id from organizadores where nombre like 'ALI4D %')`,
    );
    await db.db.execute(
      sql`delete from organizador_cobros_torneo where organizador_id in (select id from organizadores where nombre like 'ALI4D %')`,
    );
    await db.db.execute(sql`delete from torneos where nombre like 'ALI4D %'`);
    await db.db.execute(sql`delete from organizadores where nombre like 'ALI4D %'`);
    await db.db.execute(sql`delete from academias where nombre like 'ALI4D %'`);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.init();

    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);
    authService = mod.get(AuthService);
    aliadosService = mod.get(AliadosService);

    await limpiar();

    usuarioOrg = await crearUsuario('Organizador ALI4D');
    usuarioInv1 = await crearUsuario('Invitada 1 ALI4D');
    usuarioInv2 = await crearUsuario('Invitada 2 ALI4D');
    usuarioAjeno = await crearUsuario('Ajeno ALI4D');

    tokenOrg = (await sesiones.crear(usuarioOrg, 'academia')).token;
    tokenInv1 = (await sesiones.crear(usuarioInv1, 'academia')).token;
    tokenInv2 = (await sesiones.crear(usuarioInv2, 'academia')).token;
    tokenAjeno = (await sesiones.crear(usuarioAjeno, 'academia')).token;
  });

  afterAll(async () => {
    await limpiar();
    for (const id of usuariosCreados) {
      await db.db.execute(sql`delete from usuarios where id = ${id}`);
    }
    await app.close();
  });

  it('recorre el flujo completo de aliado: crear cuenta -> torneos -> referidas/créditos -> gratis -> canje -> comprobante PDF', async () => {
    // 1. Crear cuenta de organizador aliado.
    const org = (
      await enviar('post', '/organizadores', tokenOrg, {
        nombre: 'ALI4D Liga del Norte',
        celular: '3001234567',
        correo: 'liga@ejemplo.co',
      }).expect(201)
    ).body as { id: string; nombre: string; estado: string; creditos: number };

    expect(org).toMatchObject({
      nombre: 'ALI4D Liga del Norte',
      estado: 'activo',
      creditos: 0,
    });

    // `/yo` expone la cuenta de organizador y AuthService habilita ingreso sin academia.
    const yo = (await get('/yo', tokenOrg).expect(200)).body as {
      organizadores: { id: string; nombre: string; creditos: number }[];
    };
    expect(yo.organizadores.some((o) => o.id === org.id)).toBe(true);
    expect(await authService.carasDisponiblesDe(usuarioOrg)).toEqual(['academia']);
    expect(await authService.describirAccesoDe(usuarioOrg)).toEqual({
      caras: ['academia'],
      resumen: 'Organizador (ALI4D Liga del Norte)',
    });

    // Usuario ajeno recibe 404 al consultar el panel de otro organizador.
    await get(`/organizadores/${org.id}/aliado`, tokenAjeno).expect(404);

    // 2. Crear 3 torneos del organizador (T1 para referidas/gratis, T2 para canje de créditos, T3 para cancelar).
    const t1 = (
      await enviar('post', '/torneos', tokenOrg, {
        organizadorId: org.id,
        nombre: 'ALI4D Copa Apertura',
        fechaInicio: '2027-06-01',
        fechaFin: '2027-06-30',
      }).expect(201)
    ).body as { id: string };

    const t2 = (
      await enviar('post', '/torneos', tokenOrg, {
        organizadorId: org.id,
        nombre: 'ALI4D Copa Clausura',
        fechaInicio: '2027-08-01',
        fechaFin: '2027-08-30',
      }).expect(201)
    ).body as { id: string };

    const t3 = (
      await enviar('post', '/torneos', tokenOrg, {
        organizadorId: org.id,
        nombre: 'ALI4D Copa Cancelada',
        fechaInicio: '2027-09-01',
        fechaFin: '2027-09-30',
      }).expect(201)
    ).body as { id: string };

    // Cancelar T3 anula su cobro pendiente.
    await enviar('patch', `/torneos/${t3.id}`, tokenOrg, { estado: 'cancelado' }).expect(200);

    // Categoría y código de inscripción en T1.
    const cat1 = (
      await enviar('post', `/torneos/${t1.id}/categorias`, tokenOrg, {
        nombre: 'Sub-10',
        valorInscripcion: 200000,
      }).expect(201)
    ).body as { id: string };

    const cod1 = (
      await enviar('post', `/torneos/${t1.id}/codigos`, tokenOrg, {
        proposito: 'equipo',
        categoriaId: cat1.id,
        usosMaximos: 10,
      }).expect(201)
    ).body as { codigo: string };

    await db.db.update(torneos).set({ estado: 'inscripcion' }).where(eq(torneos.id, t1.id));

    // 3. Dos academias invitadas se unen por código de T1.
    const inv1 = (
      await enviar('post', '/torneos/canjear', tokenInv1, {
        codigo: cod1.codigo,
        nuevaAcademia: { nombreAcademia: 'ALI4D Halcones', nombreEquipo: 'Halcones 2017' },
      }).expect(200)
    ).body as { academia: { id: string }; inscripciones: { id: string }[] };

    const inv2 = (
      await enviar('post', '/torneos/canjear', tokenInv2, {
        codigo: cod1.codigo,
        nuevaAcademia: { nombreAcademia: 'ALI4D Tigres', nombreEquipo: 'Tigres 2017' },
      }).expect(200)
    ).body as { academia: { id: string }; inscripciones: { id: string }[] };

    // 4. Pago parcial de inscripción + descarga de comprobante PDF.
    const inscripcion1Id = inv1.inscripciones[0].id;
    const pago1 = (
      await enviar('post', `/torneos/${t1.id}/inscripciones/${inscripcion1Id}/pagos`, tokenOrg, {
        valor: 120000,
        medio: 'transferencia',
        pagadoEn: '2027-05-15',
        nota: 'TRF-ALI4D-001',
      }).expect(201)
    ).body as { id: string };

    const pdfOrg = await get(
      `/torneos/${t1.id}/inscripciones/${inscripcion1Id}/pagos/${pago1.id}/comprobante`,
      tokenOrg,
    ).expect(200);
    expect(pdfOrg.headers['content-type']).toContain('application/pdf');
    expect((pdfOrg.body as Buffer).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // La academia participante también puede descargar su comprobante PDF.
    await get(
      `/torneos/${t1.id}/inscripciones/${inscripcion1Id}/pagos/${pago1.id}/comprobante`,
      tokenInv1,
    ).expect(200);

    // Un tercero ajeno no puede descargar el comprobante.
    await get(
      `/torneos/${t1.id}/inscripciones/${inscripcion1Id}/pagos/${pago1.id}/comprobante`,
      tokenAjeno,
    ).expect(404);

    // 5. Activar Yako en la 1.ª invitada -> acredita +1 crédito; aún no alcanza 2 créditos para T2.
    const act1 = (
      await enviar('post', `/academias/${inv1.academia.id}/activar-yako`, tokenInv1).expect(200)
    ).body as { creditosAcreditados: number };
    expect(act1.creditosAcreditados).toBe(1);
    academiaCliente = inv1.academia.id;

    await enviar(
      'post',
      `/organizadores/${org.id}/torneos/${t2.id}/canjear-creditos`,
      tokenOrg,
    ).expect(409);

    // 6. Activar Yako en la 2.ª invitada -> acredita otro +1 (total 2) y promueve T1 a `gratis`.
    const act2 = (
      await enviar('post', `/academias/${inv2.academia.id}/activar-yako`, tokenInv2).expect(200)
    ).body as { creditosAcreditados: number };
    expect(act2.creditosAcreditados).toBe(1);

    // T1 ya es gratis: intentar canjear créditos sobre T1 responde 409.
    await enviar(
      'post',
      `/organizadores/${org.id}/torneos/${t1.id}/canjear-creditos`,
      tokenOrg,
    ).expect(409);

    // Si el cobro de T1 sigue pendiente (aún no se promovió), el canje responde 409 sin
    // gastar créditos y deja T1 como `gratis` (el cambio no se deshace con el error).
    await db.db
      .update(organizadorCobrosTorneo)
      .set({ estado: 'pendiente', motivoGratis: null })
      .where(eq(organizadorCobrosTorneo.torneoId, t1.id));
    await enviar(
      'post',
      `/organizadores/${org.id}/torneos/${t1.id}/canjear-creditos`,
      tokenOrg,
    ).expect(409);
    const [cobroT1] = await db.db
      .select({
        estado: organizadorCobrosTorneo.estado,
        motivo: organizadorCobrosTorneo.motivoGratis,
      })
      .from(organizadorCobrosTorneo)
      .where(eq(organizadorCobrosTorneo.torneoId, t1.id));
    expect(cobroT1).toEqual({ estado: 'gratis', motivo: 'referidas_activadas' });

    // 7. Canjear los 2 créditos en T2 -> estado `pagado_creditos` y saldo 0 créditos.
    const canjeT2 = (
      await enviar(
        'post',
        `/organizadores/${org.id}/torneos/${t2.id}/canjear-creditos`,
        tokenOrg,
      ).expect(200)
    ).body as {
      torneoId: string;
      estado: string;
      creditosUsados: number;
      creditosRestantes: number;
    };
    expect(canjeT2).toMatchObject({
      torneoId: t2.id,
      estado: 'pagado_creditos',
      creditosUsados: 2,
      creditosRestantes: 0,
    });

    // 8. Verificar estado final en `GET /organizadores/:id/aliado`.
    const panel = (await get(`/organizadores/${org.id}/aliado`, tokenOrg).expect(200)).body as {
      organizador: { creditos: number };
      resumen: {
        torneosTotal: number;
        torneosGratis: number;
        torneosPendientes: number;
        referidasTotal: number;
        referidasActivadas: number;
      };
      torneos: { id: string; cobro: { estado: string; motivoGratis: string | null } }[];
      referidos: { creditosOtorgados: number; dentroDeVentana: boolean }[];
      movimientos: { delta: number; motivo: string }[];
    };

    expect(panel.organizador.creditos).toBe(0);
    expect(panel.resumen).toMatchObject({
      torneosTotal: 3,
      torneosGratis: 1,
      torneosPendientes: 0,
      referidasTotal: 2,
      referidasActivadas: 2,
    });
    expect(panel.torneos.find((t) => t.id === t1.id)?.cobro).toMatchObject({
      estado: 'gratis',
      motivoGratis: 'referidas_activadas',
    });
    expect(panel.torneos.find((t) => t.id === t2.id)?.cobro.estado).toBe('pagado_creditos');
    expect(panel.torneos.find((t) => t.id === t3.id)?.cobro.estado).toBe('anulado');
    expect(panel.referidos.every((r) => r.dentroDeVentana && r.creditosOtorgados === 1)).toBe(true);
    expect(panel.movimientos.map((m) => m.motivo)).toEqual(
      expect.arrayContaining(['referido_activado', 'canje_torneo']),
    );

    // 9. Registro de pago manual interno sobre un torneo pendiente y rechazo de referencia duplicada.
    const t4 = (
      await enviar('post', '/torneos', tokenOrg, {
        organizadorId: org.id,
        nombre: 'ALI4D Copa Manual',
      }).expect(201)
    ).body as { id: string };
    const t5 = (
      await enviar('post', '/torneos', tokenOrg, {
        organizadorId: org.id,
        nombre: 'ALI4D Copa Manual 2',
      }).expect(201)
    ).body as { id: string };
    const manual = await aliadosService.registrarPagoManualTorneo(t4.id, 'TRF-YAKO-4D-99');
    expect(manual).toMatchObject({
      torneoId: t4.id,
      estado: 'pagado_manual',
      referenciaPago: 'TRF-YAKO-4D-99',
    });
    await expect(aliadosService.registrarPagoManualTorneo(t5.id, 'TRF-YAKO-4D-99')).rejects.toThrow(
      ConflictException,
    );

    // 10. La nota del pago solo la ve el organizador: el comprobante de la academia no la trae.
    const filasPago = async (usuarioId: string) => {
      const doc = await aliadosService.comprobantePagoInscripcion(
        usuarioId,
        t1.id,
        inscripcion1Id,
        pago1.id,
      );
      const bloque = doc?.bloques[0] as { filas: string[][] } | undefined;
      return bloque?.filas.map((f) => f[0]) ?? [];
    };
    expect(await filasPago(usuarioOrg)).toContain('Referencia');
    expect(await filasPago(usuarioInv1)).not.toContain('Referencia');

    // 11. Cancelar T2 (pagado con 2 créditos) devuelve los créditos y anula el cobro.
    await enviar('patch', `/torneos/${t2.id}`, tokenOrg, { estado: 'cancelado' }).expect(200);
    const tras = (await get(`/organizadores/${org.id}/aliado`, tokenOrg).expect(200)).body as {
      organizador: { creditos: number };
      torneos: { id: string; cobro: { estado: string } }[];
      movimientos: { delta: number; motivo: string; torneoId: string | null }[];
    };
    expect(tras.organizador.creditos).toBe(2);
    expect(tras.torneos.find((t) => t.id === t2.id)?.cobro.estado).toBe('anulado');
    expect(tras.movimientos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ delta: 2, motivo: 'ajuste_manual', torneoId: t2.id }),
      ]),
    );
    // Un torneo cancelado no se vuelve a cancelar: los créditos no se devuelven dos veces.
    await enviar('patch', `/torneos/${t2.id}`, tokenOrg, { estado: 'cancelado' }).expect(409);
    const [{ creditos }] = await db.db
      .select({ creditos: organizadores.creditos })
      .from(organizadores)
      .where(eq(organizadores.id, org.id));
    expect(creditos).toBe(2);
  });

  it('el torneo pasa solo a gratis al confirmar equipos, y el pago manual no cobra si ya califica', async () => {
    const config = app.get(TypedConfigService);
    const original = config.get.bind(config);
    const minClientes = (n: number) =>
      jest
        .spyOn(config, 'get')
        .mockImplementation((clave: string) =>
          clave === 'TORNEO_GRATIS_MIN_CLIENTES' ? n : original(clave as never),
        );

    const org = (
      await enviar('post', '/organizadores', tokenOrg, { nombre: 'ALI4D Liga Sur' }).expect(201)
    ).body as { id: string };
    const nuevoTorneo = async (nombre: string) => {
      const t = (
        await enviar('post', '/torneos', tokenOrg, { organizadorId: org.id, nombre }).expect(201)
      ).body as { id: string };
      const cat = (
        await enviar('post', `/torneos/${t.id}/categorias`, tokenOrg, { nombre: 'Sub-12' }).expect(
          201,
        )
      ).body as { id: string };
      const [ins] = await db.db
        .insert(torneoInscripciones)
        .values({
          categoriaId: cat.id,
          academiaId: academiaCliente,
          nombreEquipo: 'Halcones',
          origen: 'enlace_abierto',
        })
        .returning({ id: torneoInscripciones.id });
      return { id: t.id, inscripcionId: ins.id };
    };
    const estadoCobro = async (torneoId: string) =>
      (
        await db.db
          .select({
            estado: organizadorCobrosTorneo.estado,
            motivo: organizadorCobrosTorneo.motivoGratis,
          })
          .from(organizadorCobrosTorneo)
          .where(eq(organizadorCobrosTorneo.torneoId, torneoId))
      )[0];

    try {
      // Con mínimo 1 academia cliente, confirmar el equipo lo vuelve gratis al instante.
      minClientes(1);
      const t7 = await nuevoTorneo('ALI4D Copa Automática');
      expect(await estadoCobro(t7.id)).toEqual({ estado: 'pendiente', motivo: null });
      await enviar('patch', `/torneos/${t7.id}/inscripciones/${t7.inscripcionId}`, tokenOrg, {
        estado: 'confirmada',
      }).expect(200);
      expect(await estadoCobro(t7.id)).toEqual({ estado: 'gratis', motivo: 'academias_cliente' });

      // Confirmado con el mínimo en 5 sigue pendiente; si después califica, el pago manual
      // no se registra: avisa y lo deja gratis.
      minClientes(5);
      const t8 = await nuevoTorneo('ALI4D Copa Sin Cobro');
      await enviar('patch', `/torneos/${t8.id}/inscripciones/${t8.inscripcionId}`, tokenOrg, {
        estado: 'confirmada',
      }).expect(200);
      expect((await estadoCobro(t8.id)).estado).toBe('pendiente');
      minClientes(1);
      await expect(
        aliadosService.registrarPagoManualTorneo(t8.id, 'TRF-ALI4D-GRATIS'),
      ).rejects.toThrow(/No se cobra: este torneo ya califica gratis/);
      expect(await estadoCobro(t8.id)).toEqual({ estado: 'gratis', motivo: 'academias_cliente' });
    } finally {
      jest.restoreAllMocks();
    }
  });
});
