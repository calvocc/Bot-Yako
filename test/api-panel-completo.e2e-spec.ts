import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { COOKIE_SESION } from '../src/api/sesion';
import { SesionesService } from '../src/api/sesiones.service';
import { CobrosModule } from '../src/cobros.module';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import {
  acudientesContacto,
  cuentasCobro,
  entrenamientoPresentes,
  entrenamientos,
  eventos,
  facturas,
  facturasDetalle,
  pagosCobro,
  pagosYako,
  partidos,
  personas,
  usuarios,
} from '../src/db/schema';
import { EntrenamientosModule } from '../src/entrenamientos.module';
import { EquiposService } from '../src/equipos/equipos.service';
import { EstadisticasModule } from '../src/estadisticas.module';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { hoyLocal } from '../src/partidos/fechas';
import { PartidosModule } from '../src/partidos.module';

/**
 * API del panel (`/api/v1`, Fase 2 completa): acciones y fusión de niños,
 * detalle deportivo de equipos, entrenamientos con objetivo/ejercicios,
 * facturación Yako, cobros a familias (incluyendo PDFs), entrenadores,
 * comunicados, enlaces temporales de invitados, portal familia y OpenAPI 3.1.
 */
describe('API del panel completa (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;

  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  const usuariosCreados: string[] = [];
  const academiasCreadas: string[] = [];

  let academiaId: string;
  let sub11: string;
  let sub13: string;
  let adminId: string;
  let entrenadorId: string;
  let padreId: string;
  let otroPadreId: string;
  let juanPersona: string;
  let juanDuplicadoPersona: string;
  let juanJugador: string;
  let entrenamientoId: string;

  let tokenAdmin: string;
  let tokenEntrenador: string;
  let tokenPadre: string;
  let tokenOtroPadre: string;

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  const personaDe = async (jugadorId: string): Promise<string> => {
    const filas = await db.db.execute(
      sql`select persona_id from jugadores where id = ${jugadorId}`,
    );
    return filas[0].persona_id as string;
  };

  const servidor = (): App => app.getHttpServer() as App;

  const get = (ruta: string, token: string) =>
    request(servidor()).get(`/api/v1${ruta}`).set('Authorization', `Bearer ${token}`);

  const enviar = (
    metodo: 'post' | 'put' | 'patch' | 'delete',
    ruta: string,
    token: string,
    cuerpo?: object,
  ) => {
    const req = request(servidor())
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`);
    return cuerpo ? req.send(cuerpo) : req;
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        PartidosModule,
        EntrenamientosModule,
        EstadisticasModule,
        FacturacionModule,
        CobrosModule,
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
    sesiones = app.get(SesionesService);

    adminId = await nuevoUsuario('API2 Admin');
    entrenadorId = await nuevoUsuario('API2 Profe Marta');
    padreId = await nuevoUsuario('API2 Papá Juan');
    otroPadreId = await nuevoUsuario('API2 Papá Ajeno');

    const academiasSvc = app.get(AcademiasService);
    const equiposSvc = app.get(EquiposService);
    const jugadoresSvc = app.get(JugadoresService);
    const membresias = app.get(MembresiasService);

    academiaId = (await academiasSvc.crear('Academia API Completa')).id;
    academiasCreadas.push(academiaId);

    sub11 = (await equiposSvc.crear(academiaId, 'Sub-11', formato, adminId)).id;
    sub13 = (await equiposSvc.crear(academiaId, 'Sub-13', formato, adminId)).id;
    await membresias.asignarRol(entrenadorId, sub11, 'editor');

    const fichaJuan = await jugadoresSvc.crear(sub11, 'Juan Morales', 10);
    juanJugador = fichaJuan.id;
    juanPersona = await personaDe(fichaJuan.id);

    // Duplicado en otro equipo con mismo nombre y fecha de nacimiento.
    const fichaDup = await jugadoresSvc.crear(sub13, 'Juan Morales', 10);
    juanDuplicadoPersona = await personaDe(fichaDup.id);

    await db.db
      .update(personas)
      .set({ fechaNacimiento: '2015-05-12' })
      .where(inArray(personas.id, [juanPersona, juanDuplicadoPersona]));

    // Vincular a padreId mediante acudientes_contacto.usuario_id.
    await db.db.insert(acudientesContacto).values({
      personaId: juanPersona,
      nombre: 'Papá Juan',
      celular: '+573109998877',
      parentesco: 'Papá',
      usuarioId: padreId,
      anotadoPor: adminId,
    });

    // Un entrenamiento con asistencia de Juan.
    const [ent] = await db.db
      .insert(entrenamientos)
      .values({ equipoId: sub11, fecha: '2026-02-10', creadoPor: adminId })
      .returning({ id: entrenamientos.id });
    entrenamientoId = ent.id;
    await db.db.insert(entrenamientoPresentes).values({
      entrenamientoId,
      jugadorId: juanJugador,
      creadoPor: adminId,
    });

    tokenAdmin = (await sesiones.crear(adminId, 'academia', 'test')).token;
    tokenEntrenador = (await sesiones.crear(entrenadorId, 'academia', 'test')).token;
    tokenPadre = (await sesiones.crear(padreId, 'familia', 'test')).token;
    tokenOtroPadre = (await sesiones.crear(otroPadreId, 'familia', 'test')).token;
  });

  afterAll(async () => {
    if (db && academiasCreadas.length > 0) {
      // Tablas sin ON DELETE CASCADE hacia academias se limpian primero.
      const cuentas = await db.db
        .select({ id: cuentasCobro.id })
        .from(cuentasCobro)
        .where(inArray(cuentasCobro.academiaId, academiasCreadas));
      if (cuentas.length > 0) {
        await db.db.delete(pagosCobro).where(
          inArray(
            pagosCobro.cuentaId,
            cuentas.map((c) => c.id),
          ),
        );
      }
      await db.db.delete(cuentasCobro).where(inArray(cuentasCobro.academiaId, academiasCreadas));

      const facts = await db.db
        .select({ id: facturas.id })
        .from(facturas)
        .where(inArray(facturas.academiaId, academiasCreadas));
      if (facts.length > 0) {
        await db.db.delete(pagosYako).where(
          inArray(
            pagosYako.facturaId,
            facts.map((f) => f.id),
          ),
        );
      }
      await db.db.delete(facturas).where(inArray(facturas.academiaId, academiasCreadas));

      for (const id of academiasCreadas) {
        await db.db.execute(sql`delete from academias where id = ${id}`);
      }
    }

    if (db && usuariosCreados.length > 0) {
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }

    await app?.close();
  });

  describe('OpenAPI 3.1', () => {
    it('expone /api/v1/openapi.json sin requerir autenticación', async () => {
      const r = await request(servidor()).get('/api/v1/openapi.json').expect(200);
      const doc = r.body as { openapi: string; paths: Record<string, unknown> };
      expect(doc.openapi).toBe('3.1.0');
      expect(doc.paths).toHaveProperty('/familia/hijos');
      expect(doc.paths).toHaveProperty('/academias/{academiaId}/cobros/configuracion');
    });
  });

  describe('niños: acciones, historial, duplicados, fusión y asistencia', () => {
    it('incluye porcentaje de asistencia en el directorio y permite inactivar, cancelar y ver historial', async () => {
      const dir = await get(`/academias/${academiaId}/ninos`, tokenAdmin).expect(200);
      const items = (
        dir.body as {
          items: Array<{
            personaId: string;
            asistencia: { presentes: number; total: number; porcentaje: number | null };
          }>;
        }
      ).items;
      const filaJuan = items.find((i) => i.personaId === juanPersona);
      expect(filaJuan?.asistencia).toEqual({ presentes: 1, total: 1, porcentaje: 100 });

      const inact = await enviar(
        'post',
        `/academias/${academiaId}/ninos/${juanPersona}/inactivar`,
        tokenAdmin,
      ).expect(201);
      expect((inact.body as { resultado: { tipo: string } }).resultado.tipo).toBe(
        'inactivacion_programada',
      );

      const canc = await enviar(
        'post',
        `/academias/${academiaId}/ninos/${juanPersona}/cancelar-inactivacion`,
        tokenAdmin,
      ).expect(201);
      expect((canc.body as { resultado: { tipo: string } }).resultado.tipo).toBe(
        'inactivacion_cancelada',
      );

      const act = await enviar(
        'post',
        `/academias/${academiaId}/ninos/${juanPersona}/activar`,
        tokenAdmin,
      ).expect(201);
      expect((act.body as { resultado: { tipo: string } }).resultado.tipo).toBe('sin_cambios');

      const hist = await get(
        `/academias/${academiaId}/ninos/${juanPersona}/historial`,
        tokenAdmin,
      ).expect(200);
      const eventosHist = (hist.body as { historial: Array<{ accion: string }> }).historial;
      expect(eventosHist.map((h) => h.accion)).toEqual(
        expect.arrayContaining(['programar_inactivacion', 'cancelar_inactivacion']),
      );
    });

    it('detecta duplicados y fusiona dos fichas sin perder historial', async () => {
      const dups = await get(`/academias/${academiaId}/ninos/duplicados`, tokenAdmin).expect(200);
      const pares = (dups.body as { duplicados: Array<{ coincidencia: string }> }).duplicados;
      expect(pares.length).toBeGreaterThanOrEqual(1);
      expect(pares[0].coincidencia).toBe('nombre_y_fecha');

      const fusion = await enviar('post', `/academias/${academiaId}/ninos/fusionar`, tokenAdmin, {
        principalId: juanPersona,
        duplicadoId: juanDuplicadoPersona,
      }).expect(201);
      expect((fusion.body as { fusion: { tipo: string } }).fusion.tipo).toBe('fusionado');

      // Ya no debe aparecer el duplicado.
      const dupsDespues = await get(`/academias/${academiaId}/ninos/duplicados`, tokenAdmin).expect(
        200,
      );
      expect((dupsDespues.body as { duplicados: unknown[] }).duplicados).toHaveLength(0);
    });
  });

  describe('equipos: jugadores, estadísticas, alertas y entrenamientos', () => {
    it('expone carrusel de jugadores, estadísticas, alertas y permite editar objetivo y ejercicios', async () => {
      const jug = await get(`/equipos/${sub11}/jugadores`, tokenEntrenador).expect(200);
      const lista = (jug.body as { jugadores: Array<{ jugadorId: string; nombre: string }> })
        .jugadores;
      expect(lista.some((j) => j.jugadorId === juanJugador)).toBe(true);

      const est = await get(`/equipos/${sub11}/estadisticas`, tokenEntrenador).expect(200);
      expect((est.body as { resumen: { partidos: number } }).resumen.partidos).toBe(0);

      const al = await get(`/equipos/${sub11}/alertas`, tokenEntrenador).expect(200);
      expect(Array.isArray((al.body as { alertas: unknown[] }).alertas)).toBe(true);

      const edit = await enviar(
        'patch',
        `/equipos/${sub11}/entrenamientos/${entrenamientoId}`,
        tokenEntrenador,
        {
          objetivo: 'Presión alta y transiciones',
          ejercicios: 'Rondos 4v2, reducido 5v5',
        },
      ).expect(200);
      expect(
        (
          edit.body as {
            entrenamiento: { objetivo: string; ejercicios: string; presentes: number };
          }
        ).entrenamiento,
      ).toMatchObject({
        objetivo: 'Presión alta y transiciones',
        ejercicios: 'Rondos 4v2, reducido 5v5',
        presentes: 1,
      });

      const ents = await get(`/equipos/${sub11}/entrenamientos`, tokenEntrenador).expect(200);
      expect(
        (ents.body as { entrenamientos: Array<{ id: string; objetivo: string }> })
          .entrenamientos[0],
      ).toMatchObject({ id: entrenamientoId, objetivo: 'Presión alta y transiciones' });
    });
  });

  describe('facturación Yako', () => {
    it('el admin consulta resumen y detalle de factura incluso en solo_lectura; el editor recibe 403', async () => {
      await get(`/academias/${academiaId}/facturacion`, tokenEntrenador).expect(403);

      const [factura] = await db.db
        .insert(facturas)
        .values({
          academiaId,
          anio: 2026,
          mes: 3,
          cantidadNinos: 1,
          precioUnitario: 3500,
          total: 3500,
          venceEn: '2026-04-10',
        })
        .returning({ id: facturas.id });
      await db.db.insert(facturasDetalle).values({
        facturaId: factura.id,
        personaId: juanPersona,
        nombre: 'Juan Morales',
        diasActivos: 31,
      });

      await db.db.execute(
        sql`update cuentas_academia set estado = 'solo_lectura' where academia_id = ${academiaId}`,
      );

      try {
        const res = await get(`/academias/${academiaId}/facturacion`, tokenAdmin).expect(200);
        const body = res.body as { cuenta: { estado: string }; facturas: Array<{ id: string }> };
        expect(body.cuenta.estado).toBe('solo_lectura');
        expect(body.facturas.some((f) => f.id === factura.id)).toBe(true);

        const det = await get(
          `/academias/${academiaId}/facturacion/facturas/${factura.id}`,
          tokenAdmin,
        ).expect(200);
        expect((det.body as { factura: { id: string } }).factura.id).toBe(factura.id);
        expect((det.body as { detalle: Array<{ nombre: string }> }).detalle).toHaveLength(1);
      } finally {
        await db.db.execute(
          sql`update cuentas_academia set estado = 'gracia' where academia_id = ${academiaId}`,
        );
      }
    });
  });

  describe('cobros a familias y PDFs', () => {
    let cuentaPuntualId: string;
    let pagoId: string;

    it('configura cobros, define valor de equipo y descuento, emite puntual, cobra y genera PDFs', async () => {
      await enviar('put', `/academias/${academiaId}/cobros/configuracion`, tokenAdmin, {
        valorMensualidad: 120000,
        diaVencimiento: 10,
        prontoPago: { porcentaje: 10, hastaDia: 5 },
        instruccionesPago: 'Nequi 3100000000',
      }).expect(200);

      const cfg = await get(`/academias/${academiaId}/cobros/configuracion`, tokenAdmin).expect(
        200,
      );
      expect(
        (cfg.body as { configuracion: { valorMensualidad: number } }).configuracion
          .valorMensualidad,
      ).toBe(120000);

      await enviar('post', `/academias/${academiaId}/cobros/activar`, tokenAdmin).expect(201);
      await enviar('put', `/academias/${academiaId}/cobros/equipos/${sub11}`, tokenAdmin, {
        valor: 130000,
      }).expect(200);
      await enviar(
        'put',
        `/academias/${academiaId}/cobros/ninos/${juanPersona}/descuento`,
        tokenAdmin,
        { tipo: 'porcentaje', valor: 15 },
      ).expect(200);

      // Emitir cobro puntual con fecha vigente y simular vencimiento para probar 409 en paz y salvo.
      const futuro = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const puntual = await enviar(
        'post',
        `/academias/${academiaId}/cobros/puntuales`,
        tokenAdmin,
        {
          concepto: 'uniforme',
          descripcion: 'Kit 2026',
          valor: 90000,
          venceEn: futuro,
          alcance: 'nino',
          personaId: juanPersona,
        },
      ).expect(201);
      expect((puntual.body as { tipo: string; cantidad: number }).cantidad).toBe(1);

      // Buscar la cuenta recién emitida y marcarla vencida en BD para probar el 409 de paz y salvo.
      const [cuenta] = await db.db
        .select({ id: cuentasCobro.id })
        .from(cuentasCobro)
        .where(eq(cuentasCobro.personaId, juanPersona))
        .limit(1);
      cuentaPuntualId = cuenta.id;
      await db.db
        .update(cuentasCobro)
        .set({ venceEn: '2020-01-15' })
        .where(eq(cuentasCobro.id, cuentaPuntualId));

      // Con deuda vencida, paz y salvo responde 409.
      await get(
        `/academias/${academiaId}/cobros/ninos/${juanPersona}/paz-y-salvo`,
        tokenAdmin,
      ).expect(409);

      // Registrar pago total.
      const pago = await enviar(
        'post',
        `/academias/${academiaId}/cobros/cuentas/${cuentaPuntualId}/pagos`,
        tokenAdmin,
        {
          monto: 90000,
          medio: 'transferencia',
          referencia: 'NEQ-123',
        },
      ).expect(201);
      pagoId = (pago.body as { pagoId: string }).pagoId;
      expect(pagoId).toBeDefined();

      // Comprobante PDF del admin.
      const comp = await get(
        `/academias/${academiaId}/cobros/pagos/${pagoId}/comprobante`,
        tokenAdmin,
      ).expect(200);
      expect(comp.headers['content-type']).toContain('application/pdf');
      expect(Buffer.isBuffer(comp.body) ? comp.body.subarray(0, 4).toString() : '').toBe('%PDF');

      // Ahora sí, paz y salvo PDF del admin.
      const pys = await get(
        `/academias/${academiaId}/cobros/ninos/${juanPersona}/paz-y-salvo`,
        tokenAdmin,
      ).expect(200);
      expect(pys.headers['content-type']).toContain('application/pdf');
      expect(Buffer.isBuffer(pys.body) ? pys.body.subarray(0, 4).toString() : '').toBe('%PDF');

      // También probar anulación de otro cobro puntual.
      await enviar('post', `/academias/${academiaId}/cobros/puntuales`, tokenAdmin, {
        concepto: 'torneo',
        valor: 50000,
        venceEn: futuro,
        alcance: 'nino',
        personaId: juanPersona,
      }).expect(201);
      const cuentasTodas = await db.db
        .select({ id: cuentasCobro.id, estado: cuentasCobro.estado })
        .from(cuentasCobro)
        .where(eq(cuentasCobro.personaId, juanPersona));
      const pendiente = cuentasTodas.find((c) => c.estado === 'pendiente');
      expect(pendiente).toBeDefined();

      await enviar(
        'post',
        `/academias/${academiaId}/cobros/cuentas/${pendiente!.id}/anular`,
        tokenAdmin,
        { motivo: 'no_cobrar' },
      ).expect(201);

      await enviar('post', `/academias/${academiaId}/cobros/pausar`, tokenAdmin).expect(201);

      // Comprobante y paz y salvo también funcionan desde /familia/*.
      const compFam = await get(`/familia/pagos/${pagoId}/comprobante`, tokenPadre).expect(200);
      expect(compFam.headers['content-type']).toContain('application/pdf');
      await get(`/familia/pagos/${pagoId}/comprobante`, tokenOtroPadre).expect(404);

      const pysFam = await get(`/familia/hijos/${juanPersona}/paz-y-salvo`, tokenPadre).expect(200);
      expect(pysFam.headers['content-type']).toContain('application/pdf');
    });
  });

  describe('entrenadores, comunicados y portal familia', () => {
    it('lista entrenadores, publica comunicado y el padre lo ve junto con sus hijos, ficha, foto y pagos', async () => {
      const ent = await get(`/academias/${academiaId}/entrenadores`, tokenEntrenador).expect(200);
      const listaEnt = (ent.body as { entrenadores: Array<{ usuarioId: string }> }).entrenadores;
      expect(listaEnt.some((e) => e.usuarioId === entrenadorId)).toBe(true);

      await enviar('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
        tipo: 'entrega',
        datos: { entrega: 'carné', fecha: hoyLocal(), hora: '08:00', lugar: 'Sede Norte' },
        alcance: 'equipo',
        equipoId: sub11,
      }).expect(201);

      const comsAcad = await get(`/academias/${academiaId}/comunicados`, tokenEntrenador).expect(
        200,
      );
      expect(
        (comsAcad.body as { comunicados: Array<{ titulo: string }> }).comunicados[0].titulo,
      ).toBe('Entrega de carné');

      // Portal familia bloqueado para sesión de academia.
      await get('/familia/hijos', tokenAdmin).expect(403);

      const hijos = await get('/familia/hijos', tokenPadre).expect(200);
      expect(
        (hijos.body as { hijos: Array<{ personaId: string }> }).hijos.map((h) => h.personaId),
      ).toContain(juanPersona);

      const ficha = await get(`/familia/hijos/${juanPersona}`, tokenPadre).expect(200);
      expect((ficha.body as { hijo: { nombre: string } }).hijo.nombre).toBe('Juan Morales');
      await get(`/familia/hijos/${juanPersona}`, tokenOtroPadre).expect(404);

      // Foto exige autorización del padre cuando se sube una URL.
      await enviar('put', `/familia/hijos/${juanPersona}/foto`, tokenPadre, {
        fotoUrl: 'https://cdn.yako.app/fotos/juan.jpg',
        autorizado: false,
      }).expect(400);

      const fotoOk = await enviar('put', `/familia/hijos/${juanPersona}/foto`, tokenPadre, {
        fotoUrl: 'https://cdn.yako.app/fotos/juan.jpg',
        autorizado: true,
      }).expect(200);
      expect((fotoOk.body as { fotoUrl: string }).fotoUrl).toBe(
        'https://cdn.yako.app/fotos/juan.jpg',
      );

      const pagosFam = await get('/familia/pagos', tokenPadre).expect(200);
      const hijosPagos = (
        pagosFam.body as {
          hijos: Array<{ personaId: string; ultimosPagos: Array<{ monto: number }> }>;
        }
      ).hijos;
      expect(
        hijosPagos.find((h) => h.personaId === juanPersona)?.ultimosPagos.length,
      ).toBeGreaterThanOrEqual(1);

      const comsFam = await get('/familia/comunicados', tokenPadre).expect(200);
      expect(
        (comsFam.body as { comunicados: Array<{ titulo: string }> }).comunicados.map(
          (c) => c.titulo,
        ),
      ).toContain('Entrega de carné');
    });
  });

  describe('acceso de invitados temporales', () => {
    it('crea enlace temporal, canjea por sesión de solo lectura para un único equipo y revoca al instante', async () => {
      const creado = await enviar('post', `/academias/${academiaId}/invitados`, tokenAdmin, {
        equipoId: sub11,
        nombre: 'Papá visor torneo',
        dias: 3,
      }).expect(201);

      const { token: tokenEnlace, invitado } = creado.body as {
        token: string;
        invitado: { id: string; activo: boolean };
      };
      expect(invitado.activo).toBe(true);

      const canje = await request(servidor())
        .post('/api/v1/auth/invitado')
        .send({ token: tokenEnlace })
        .expect(200);

      expect(canje.headers['set-cookie']?.[0]).toContain(`${COOKIE_SESION}=`);
      const tokenInvitado = (canje.body as { token: string; equipo: { id: string } }).token;

      // En /yo se ve la identidad del invitado (no del admin) y sin academias de staff.
      const yoInv = await get('/yo', tokenInvitado).expect(200);
      expect(yoInv.body).toMatchObject({
        usuario: { id: invitado.id, nombre: 'Papá visor torneo' },
        academias: [],
        equipoInvitadoId: sub11,
      });

      // Puede leer su equipo (asistencia y estadísticas).
      await get(`/equipos/${sub11}/asistencia`, tokenInvitado).expect(200);
      await get(`/equipos/${sub11}/estadisticas`, tokenInvitado).expect(200);

      // No puede leer otro equipo, ni rutas de academia, ni editar.
      await get(`/equipos/${sub13}/asistencia`, tokenInvitado).expect(404);
      await get(`/academias/${academiaId}/ninos`, tokenInvitado).expect(403);
      await enviar('patch', `/equipos/${sub11}/entrenamientos/${entrenamientoId}`, tokenInvitado, {
        objetivo: 'No debería',
      }).expect(403);

      // Al revocar, la sesión abierta del invitado cae inmediatamente (401).
      await enviar(
        'delete',
        `/academias/${academiaId}/invitados/${invitado.id}`,
        tokenAdmin,
      ).expect(204);
      await get(`/equipos/${sub11}/asistencia`, tokenInvitado).expect(401);
    });

    it('solo entra a las partes del equipo que eligió la academia, y sin «cifras» no recibe notas', async () => {
      const [cerrado] = await db.db
        .insert(partidos)
        .values({
          equipoId: sub11,
          rival: 'Deportivo Norte',
          fecha: hoyLocal(),
          estado: 'cerrado',
          marcadorPropio: 1,
          cantidadTiempos: 2,
          minutosPorTiempo: 25,
          creadoPor: adminId,
        })
        .returning({ id: partidos.id });
      await db.db.insert(eventos).values({
        partidoId: cerrado.id,
        tipo: 'gol',
        equipoOrigen: 'propio',
        jugadorId: juanJugador,
        tiempo: 1,
        minutoCalculado: 8,
        origen: 'post_partido',
        reportadoPor: adminId,
      });

      const abrir = async (secciones?: string[]) => {
        const creado = await enviar('post', `/academias/${academiaId}/invitados`, tokenAdmin, {
          equipoId: sub11,
          nombre: 'Carlos\u200b Mejía',
          dias: 3,
          ...(secciones ? { secciones } : {}),
        }).expect(201);
        const { token, invitado } = creado.body as {
          token: string;
          invitado: { id: string; nombre: string; secciones: string[] };
        };
        const canje = await request(servidor())
          .post('/api/v1/auth/invitado')
          .send({ token })
          .expect(200);
        return { invitado, token: (canje.body as { token: string }).token };
      };
      const jugadoresDe = async (token: string) =>
        (
          (await get(`/equipos/${sub11}/jugadores`, token).expect(200)).body as {
            jugadores: { nombre: string; goles: number; promedio: number | null }[];
          }
        ).jugadores;
      const fichaDe = async (token: string) =>
        (
          (await get(`/equipos/${sub11}/partidos/${cerrado.id}`, token).expect(200)).body as {
            ficha: { goles: { texto: string }[]; figura: unknown; plantel: unknown[] };
          }
        ).ficha;

      const parcial = await abrir(['partidos', 'plantilla']);
      expect(parcial.invitado).toMatchObject({
        nombre: 'Carlos Mejía',
        secciones: ['plantilla', 'partidos'],
      });
      expect((await get('/yo', parcial.token).expect(200)).body).toMatchObject({
        invitado: {
          equipoNombre: 'Sub-11',
          academiaNombre: 'Academia API Completa',
          secciones: ['plantilla', 'partidos'],
        },
      });
      expect(await jugadoresDe(parcial.token)).toEqual([
        expect.objectContaining({ nombre: 'Juan Morales', goles: 0, promedio: null }),
      ]);
      const recortada = await fichaDe(parcial.token);
      expect(recortada.goles).toHaveLength(1);
      expect(recortada).toMatchObject({ figura: null, plantel: [] });
      for (const ruta of [
        'estadisticas',
        'alertas',
        'asistencia',
        'entrenamientos',
        'niveles',
        `partidos/${cerrado.id}/pdf`,
      ]) {
        await get(`/equipos/${sub11}/${ruta}`, parcial.token).expect(403);
      }

      // Sin «plantilla» no hay lista de niños ni sus fotos.
      const soloPartidos = await abrir(['partidos']);
      await get(`/equipos/${sub11}/partidos`, soloPartidos.token).expect(200);
      await get(`/equipos/${sub11}/jugadores`, soloPartidos.token).expect(403);

      // El PDF es la ficha con notas: con «cifras» pero sin «partidos» tampoco sale.
      const soloCifras = await abrir(['cifras']);
      await get(`/equipos/${sub11}/estadisticas`, soloCifras.token).expect(200);
      await get(`/equipos/${sub11}/partidos/${cerrado.id}/pdf`, soloCifras.token).expect(403);
      const conPdf = await abrir(['partidos', 'cifras']);
      await get(`/equipos/${sub11}/partidos/${cerrado.id}/pdf`, conPdf.token).expect(200);

      // Sin elegir nada (el bot y los enlaces de antes) se ve todo, como siempre.
      const completo = await abrir();
      expect(completo.invitado.secciones).toHaveLength(5);
      expect((await jugadoresDe(completo.token))[0].promedio).not.toBeNull();
      expect((await fichaDe(completo.token)).plantel.length).toBeGreaterThan(0);

      await enviar('post', `/academias/${academiaId}/invitados`, tokenAdmin, {
        equipoId: sub11,
        nombre: 'Nadie',
        dias: 3,
        secciones: [],
      }).expect(400);
      await enviar('post', `/academias/${academiaId}/invitados`, tokenAdmin, {
        equipoId: sub11,
        nombre: 'Nadie',
        dias: 3,
        secciones: ['cobros'],
      }).expect(400);

      await db.db.delete(partidos).where(eq(partidos.id, cerrado.id));
    });

    it('quien tiene equipos asignados solo ve y quita los enlaces de esos equipos', async () => {
      const ruta = `/academias/${academiaId}/invitados`;
      const crear = async (equipoId: string, token: string) =>
        (
          (await enviar('post', ruta, token, { equipoId, nombre: 'Veedor', dias: 1 }).expect(201))
            .body as { invitado: { id: string } }
        ).invitado.id;
      const listar = async (token: string) =>
        (
          (await get(ruta, token).expect(200)).body as {
            invitados: { id: string; equipoId: string }[];
          }
        ).invitados;

      // El entrenador solo tiene la Sub-11.
      const ajeno = await crear(sub13, tokenAdmin);
      const propio = await crear(sub11, tokenEntrenador);
      await enviar('post', ruta, tokenEntrenador, {
        equipoId: sub13,
        nombre: 'Veedor',
        dias: 1,
      }).expect(403);

      const suyos = await listar(tokenEntrenador);
      expect(suyos.map((i) => i.id)).toContain(propio);
      expect(suyos.every((i) => i.equipoId === sub11)).toBe(true);
      expect((await listar(tokenAdmin)).map((i) => i.id)).toEqual(
        expect.arrayContaining([ajeno, propio]),
      );

      await enviar('delete', `${ruta}/${ajeno}`, tokenEntrenador).expect(404);
      await enviar('delete', `${ruta}/${propio}`, tokenEntrenador).expect(204);
      await enviar('delete', `${ruta}/${ajeno}`, tokenAdmin).expect(204);
    });
  });

  describe('regresiones de seguridad, atomicidad e integridad', () => {
    it('aísla PDFs por cara y academia: un admin con cara familia no ve niños ajenos ni PDFs de otra academia', async () => {
      const tokenAdminComoFamilia = (await sesiones.crear(adminId, 'familia', 'test')).token;
      const [pagoJuan] = await db.db.select({ id: pagosCobro.id }).from(pagosCobro).limit(1);

      // Admin con cara familia NO puede pedir paz y salvo ni comprobante de un niño que no es su hijo.
      await get(`/familia/hijos/${juanPersona}/paz-y-salvo`, tokenAdminComoFamilia).expect(404);
      if (pagoJuan) {
        await get(`/familia/pagos/${pagoJuan.id}/comprobante`, tokenAdminComoFamilia).expect(404);
      }

      // Admin en otra academia NO puede pedir PDFs de la academia original usando la ruta de la otra academia.
      const otraAcadId = (await app.get(AcademiasService).crear('Academia API Otra')).id;
      academiasCreadas.push(otraAcadId);
      await app.get(EquiposService).crear(otraAcadId, 'Sub-9', formato, adminId);

      await get(
        `/academias/${otraAcadId}/cobros/ninos/${juanPersona}/paz-y-salvo`,
        tokenAdmin,
      ).expect(404);
      if (pagoJuan) {
        await get(
          `/academias/${otraAcadId}/cobros/pagos/${pagoJuan.id}/comprobante`,
          tokenAdmin,
        ).expect(404);
      }
    });

    it('actualiza configuración de cobros de forma atómica sin dejar mutaciones parciales', async () => {
      // Intento con prontoPago inválido no debe mutar valorMensualidad.
      await enviar('put', `/academias/${academiaId}/cobros/configuracion`, tokenAdmin, {
        valorMensualidad: 999999,
        diaVencimiento: 8,
        prontoPago: { porcentaje: 10, hastaDia: 12 },
      }).expect(400);

      const cfgDespuesError = await get(
        `/academias/${academiaId}/cobros/configuracion`,
        tokenAdmin,
      ).expect(200);
      expect(
        (cfgDespuesError.body as { configuracion: { valorMensualidad: number } }).configuracion
          .valorMensualidad,
      ).toBe(120000);

      // Bajar diaVencimiento y prontoPago.hastaDia en el mismo PUT debe funcionar atómicamente.
      await enviar('put', `/academias/${academiaId}/cobros/configuracion`, tokenAdmin, {
        diaVencimiento: 4,
        prontoPago: { porcentaje: 10, hastaDia: 3 },
      }).expect(200);
    });

    it('rechaza con 400 campos nulables omitidos (undefined) en DTOs sin provocar 500', async () => {
      await enviar('put', `/familia/hijos/${juanPersona}/foto`, tokenPadre, {
        autorizado: true,
      }).expect(400);
      await enviar(
        'put',
        `/academias/${academiaId}/cobros/equipos/${sub11}`,
        tokenAdmin,
        {},
      ).expect(400);
      await enviar(
        'put',
        `/academias/${academiaId}/cobros/ninos/${juanPersona}/descuento`,
        tokenAdmin,
        {},
      ).expect(400);
    });

    it('filtra comunicados para entrenadores por sus equipos, rechaza alcances ambiguos y borra equipo en cascada', async () => {
      // Destino ambiguo en comunicado → 400.
      await enviar('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
        tipo: 'cancelado',
        datos: { fecha: hoyLocal(), motivo: 'por lluvia' },
        alcance: 'academia',
        equipoId: sub11,
      }).expect(400);

      // Comunicado exclusivo de sub13 NO lo ve el entrenador que solo tiene rol en sub11.
      await enviar('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
        tipo: 'cancelado',
        datos: { fecha: hoyLocal(), motivo: 'por lluvia' },
        alcance: 'equipo',
        equipoId: sub13,
      }).expect(201);

      const comsEntrenador = await get(
        `/academias/${academiaId}/comunicados`,
        tokenEntrenador,
      ).expect(200);
      expect(
        (comsEntrenador.body as { comunicados: Array<{ titulo: string }> }).comunicados.map(
          (c) => c.titulo,
        ),
      ).not.toContain('Entrenamiento cancelado');

      // Crear un equipo temporal con comunicado dirigido a él y borrarlo sin violar CHECK.
      const eqTemp = (await app.get(EquiposService).crear(academiaId, 'Sub-Temp', formato, adminId))
        .id;
      await enviar('post', `/academias/${academiaId}/comunicados`, tokenAdmin, {
        tipo: 'cancelado',
        datos: { fecha: hoyLocal(), motivo: 'por lluvia' },
        alcance: 'equipo',
        equipoId: eqTemp,
      }).expect(201);
      await db.db.execute(sql`delete from equipos where id = ${eqTemp}`);
    });

    it('mantiene historial de pagos en /familia/pagos cuando el hijo pasa a inactivo', async () => {
      await db.db.update(personas).set({ estado: 'inactivo' }).where(eq(personas.id, juanPersona));
      try {
        const pagosFam = await get('/familia/pagos', tokenPadre).expect(200);
        const hijos = (pagosFam.body as { hijos: Array<{ personaId: string }> }).hijos;
        expect(hijos.some((h) => h.personaId === juanPersona)).toBe(true);
      } finally {
        await db.db.update(personas).set({ estado: 'activo' }).where(eq(personas.id, juanPersona));
      }
    });
  });
});
