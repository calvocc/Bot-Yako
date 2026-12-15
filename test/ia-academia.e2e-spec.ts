import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { SesionesService } from '../src/api/sesiones.service';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { CobrosModule } from '../src/cobros.module';
import { CobrosService } from '../src/cobros/cobros.service';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { consultasIaAcademia, cuentasCobro, pagosCobro, usuarios } from '../src/db/schema';
import { EntrenamientosModule } from '../src/entrenamientos.module';
import { EquiposService } from '../src/equipos/equipos.service';
import { EstadisticasModule } from '../src/estadisticas.module';
import { FacturacionModule } from '../src/facturacion.module';
import { ProveedorIaFalso } from '../src/ia/adaptadores/falso.adaptador';
import { IaModule } from '../src/ia/ia.module';
import { ProveedorIa } from '../src/ia/proveedor-ia';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';

/**
 * IA a nivel academia (API `/api/v1/academias/:id/ia/*` y Telegram `/academia`
 * + selector "Toda la academia") contra Postgres real y `ProveedorIaFalso`.
 */
describe('IA a nivel academia (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let sesiones: SesionesService;

  const guion: ConstructorParameters<typeof ProveedorIaFalso>[0] = [];
  const proveedor = new ProveedorIaFalso(guion);

  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  const canalAdmin = { canalUserId: '986101', chatId: '986101' };
  const canalEditor = { canalUserId: '986102', chatId: '986102' };

  let academiaId: string;
  let adminId: string;
  let editorId: string;
  let tokenAdmin: string;
  let tokenEditor: string;
  let tokenFamilia: string;
  let ninoPersonaId: string;

  const servidor = (): App => app.getHttpServer() as App;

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
        IaModule,
        ApiModule,
      ],
      providers: [ChannelRegistry, ProcesadorMensajes],
    })
      .overrideProvider(ProveedorIa)
      .useValue(proveedor)
      .compile();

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
    procesador = app.get(ProcesadorMensajes);
    sesiones = app.get(SesionesService);
    adaptador = new FakeChannelAdapter('telegram');
    app.get(ChannelRegistry).registrar(adaptador);

    const identidad = app.get(IdentidadService);
    adminId = await identidad.resolverUsuario(textoDePrueba('', canalAdmin));
    editorId = await identidad.resolverUsuario(textoDePrueba('', canalEditor));

    academiaId = (await app.get(AcademiasService).crear('IA ACADEMIA Test')).id;
    const eq1 = (await app.get(EquiposService).crear(academiaId, 'Sub-11', formato, adminId)).id;
    await app.get(EquiposService).crear(academiaId, 'Sub-13', formato, adminId);
    await app.get(MembresiasService).asignarRol(editorId, eq1, 'editor');

    const ficha = await app.get(JugadoresService).crear(eq1, 'Lucas Morales', 9);
    const filas = await db.db.execute(sql`select persona_id from jugadores where id = ${ficha.id}`);
    ninoPersonaId = filas[0].persona_id as string;

    // Configurar cobros y emitir un cobro puntual para que cartera tenga datos reales.
    const cobros = app.get(CobrosService);
    await cobros.configurarVarios(
      academiaId,
      [
        { campo: 'valor', valor: 100000 },
        { campo: 'vencimiento', dia: 10 },
      ],
      adminId,
    );
    const futuro = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await cobros.crearCobroPuntual({
      academiaId,
      concepto: 'uniforme',
      descripcion: 'Kit',
      valor: 80000,
      venceEn: futuro,
      destino: { tipo: 'nino', personaId: ninoPersonaId },
      usuarioId: adminId,
    });

    tokenAdmin = (await sesiones.crear(adminId, 'academia', 'test')).token;
    tokenEditor = (await sesiones.crear(editorId, 'academia', 'test')).token;
    tokenFamilia = (await sesiones.crear(adminId, 'familia', 'test')).token;
  });

  afterAll(async () => {
    if (db && academiaId) {
      const cuentas = await db.db
        .select({ id: cuentasCobro.id })
        .from(cuentasCobro)
        .where(eq(cuentasCobro.academiaId, academiaId));
      if (cuentas.length > 0) {
        await db.db.delete(pagosCobro).where(
          inArray(
            pagosCobro.cuentaId,
            cuentas.map((c) => c.id),
          ),
        );
      }
      await db.db.delete(cuentasCobro).where(eq(cuentasCobro.academiaId, academiaId));
      await db.db.execute(sql`delete from academias where id = ${academiaId}`);
      await db.db.delete(usuarios).where(inArray(usuarios.id, [adminId, editorId]));
    }
    await app?.close();
  });

  beforeEach(() => {
    adaptador.limpiar();
    proveedor.pedidos.length = 0;
    guion.length = 0;
  });

  describe('API /api/v1/academias/:academiaId/ia', () => {
    it('responde con herramientas de cartera/entrenadores sin enviar nombres de menores y permite calificar (incluso en solo_lectura)', async () => {
      // Permisos: editor y familia reciben 403.
      await request(servidor())
        .post(`/api/v1/academias/${academiaId}/ia/preguntar`)
        .set('Authorization', `Bearer ${tokenEditor}`)
        .send({ pregunta: '¿Cómo va la cartera?' })
        .expect(403);
      await request(servidor())
        .post(`/api/v1/academias/${academiaId}/ia/preguntar`)
        .set('Authorization', `Bearer ${tokenFamilia}`)
        .send({ pregunta: '¿Cómo va la cartera?' })
        .expect(403);

      // Poner la academia en solo_lectura: la IA es solo lectura y debe seguir funcionando.
      await db.db.execute(
        sql`update cuentas_academia set estado = 'solo_lectura' where academia_id = ${academiaId}`,
      );

      try {
        guion.push(
          {
            llamadas: [
              { id: 'c1', nombre: 'resumen_cartera_academia', argumentos: {} },
              { id: 'c2', nombre: 'actividad_entrenadores', argumentos: {} },
            ],
          },
          {
            texto:
              '💵 CARTERA\nS1 tiene $80.000 pendientes.\n💡 Activar pronto pago para incentivar pago antes del día 5.',
          },
        );

        const res = await request(servidor())
          .post(`/api/v1/academias/${academiaId}/ia/preguntar`)
          .set('Authorization', `Bearer ${tokenAdmin}`)
          .send({
            pregunta:
              '¿Cómo va Lucas Morales (cel 310 234 2281) en cartera y cómo trabajan los entrenadores?',
            anteriores: [
              {
                pregunta: '¿Qué pasó con Lucas Morales?',
                respuesta: 'Lucas Morales tenía una cuenta abierta (tel +573109998877).',
              },
            ],
          })
          .expect(200);

        const body = res.body as { consultaId: string; respuesta: string };
        // Ni nombres reales ni teléfonos viajan al proveedor de IA (tampoco en `anteriores`).
        const enviado = JSON.stringify(proveedor.pedidos);
        expect(enviado).not.toContain('Lucas');
        expect(enviado).not.toContain('Morales');
        expect(enviado).not.toContain('310 234 2281');
        expect(enviado).not.toContain('3109998877');
        expect(enviado).toContain('[TEL]');
        // Pero al director sí le llega revertido.
        expect(body.respuesta).toContain('Lucas Morales');
        expect(body.respuesta).toContain('$80.000');

        // Calificar la consulta y verificar persistencia en consultas_ia_academia.
        await request(servidor())
          .post(`/api/v1/academias/${academiaId}/ia/consultas/${body.consultaId}/calificar`)
          .set('Authorization', `Bearer ${tokenAdmin}`)
          .send({ calificacion: 1 })
          .expect(204);

        const [fila] = await db.db
          .select({ calificacion: consultasIaAcademia.calificacion })
          .from(consultasIaAcademia)
          .where(eq(consultasIaAcademia.id, body.consultaId));
        expect(fila?.calificacion).toBe(1);
      } finally {
        await db.db.execute(
          sql`update cuentas_academia set estado = 'gracia' where academia_id = ${academiaId}`,
        );
      }
    });
  });

  describe('Telegram (/academia y selector "Toda la academia")', () => {
    it('el comando /academia funciona para el admin (y rechaza al editor)', async () => {
      await procesador.procesar(textoDePrueba('/academia cómo va la cartera', canalEditor));
      expect(adaptador.ultimoTexto).toContain('administradores');

      guion.push(
        { llamadas: [{ id: 't1', nombre: 'resumen_academia', argumentos: {} }] },
        {
          texto: '📊 RESUMEN\n1 niño activo · $80.000 por cobrar.\n💡 Enviar recordatorio amable.',
        },
      );

      await procesador.procesar(textoDePrueba('/academia cómo va la academia', canalAdmin));
      expect(adaptador.ultimoTexto).toContain('$80.000 por cobrar');

      // Cerrar flujo con Listo.
      const botonListo = adaptador.ultimosBotones.find((b) => b.texto.includes('Listo'));
      expect(botonListo).toBeDefined();
      await procesador.procesar(seleccionDePrueba(botonListo!.id, canalAdmin));
    });

    it('al preguntar por texto libre con 2+ equipos ofrece "Toda la academia" al admin', async () => {
      await procesador.procesar(textoDePrueba('¿Cómo van mis entrenadores?', canalAdmin));

      const botonAcademia = adaptador.ultimosBotones.find((b) =>
        b.texto.includes('Toda la academia'),
      );
      expect(botonAcademia).toBeDefined();

      guion.push(
        { llamadas: [{ id: 't2', nombre: 'actividad_entrenadores', argumentos: {} }] },
        { texto: '👨‍🏫 ENTRENADORES\n1 entrenador activo en Sub-11.' },
      );

      await procesador.procesar(seleccionDePrueba(botonAcademia!.id, canalAdmin));
      expect(adaptador.ultimoTexto).toContain('1 entrenador activo en Sub-11');
    });
  });
});
