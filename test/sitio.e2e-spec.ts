import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { MAXIMO_POR_HORA, SitioService } from '../src/api/sitio.service';
import { AppModule } from '../src/app.module';
import { type Correo, CorreoService } from '../src/correo/correo.service';
import { DbService } from '../src/db/db.service';
import { solicitudesSitio } from '../src/db/schema';

describe('Páginas públicas de Yako (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sitio: SitioService;
  const enviar = jest.fn<Promise<void>, [Correo]>();
  const correo = { activo: false, enviar };

  const http = () => request(app.getHttpServer() as Server);
  const pedir = (cuerpo: object) => http().post('/api/v1/sitio/solicitudes').send(cuerpo);
  const datos = {
    tipo: 'academia',
    organizacion: 'SITIO Semillas',
    nombre: 'Ana Ruiz',
    whatsapp: '300 123 45 67',
    cantidad: 80,
  };
  const guardadas = () => db.db.select().from(solicitudesSitio);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CorreoService)
      .useValue(correo)
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = mod.get(DbService);
    sitio = mod.get(SitioService);
  });

  beforeEach(async () => {
    await db.db.execute(sql`delete from solicitudes_sitio`);
    enviar.mockReset().mockResolvedValue(undefined);
    correo.activo = false;
  });

  afterAll(async () => {
    await db.db.execute(sql`delete from solicitudes_sitio`);
    await app.close();
  });

  it('muestra los valores con los que se factura, y el entorno manda sobre la tabla', async () => {
    const antes = { precio: process.env.YAKO_PRECIO_POR_NINO, dias: process.env.YAKO_DIAS_PRUEBA };
    try {
      delete process.env.YAKO_PRECIO_POR_NINO;
      delete process.env.YAKO_DIAS_PRUEBA;
      await http()
        .get('/api/v1/sitio/plan')
        .expect(200, {
          precioPorNino: 5000,
          diasPrueba: 30,
          diaPago: 5,
          diasPruebaInvitada: 30,
          terminos: 'v2',
          tarifa: {
            tramos: [
              { desde: 1, hasta: 100, precio: 5000 },
              { desde: 101, hasta: 250, precio: 4000 },
              { desde: 251, hasta: null, precio: 3000 },
            ],
            porcentajeYako: 60,
            minimoFamilia: 8400,
          },
        });

      process.env.YAKO_PRECIO_POR_NINO = '6500';
      process.env.YAKO_DIAS_PRUEBA = '15';
      expect(await sitio.plan()).toMatchObject({ precioPorNino: 6500, diasPrueba: 15 });
    } finally {
      for (const [clave, valor] of [
        ['YAKO_PRECIO_POR_NINO', antes.precio],
        ['YAKO_DIAS_PRUEBA', antes.dias],
      ] as const) {
        if (valor === undefined) delete process.env[clave];
        else process.env[clave] = valor;
      }
    }
  });

  it('guarda la solicitud sin repetirla y valida los datos', async () => {
    await pedir(datos).expect(202, { recibida: true });
    await pedir(datos).expect(202, { recibida: true });
    await pedir({ ...datos, whatsapp: '123' }).expect(400);
    await pedir({ ...datos, organizacion: ' ' }).expect(400);
    await pedir({ ...datos, tipo: 'otro' }).expect(400);

    const filas = await guardadas();
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ whatsapp: '573001234567', cantidad: 80, enviadaEn: null });
  });

  it('sin correo configurado espera; después sale una sola vez y un fallo se reintenta', async () => {
    await pedir(datos).expect(202);
    expect(await sitio.enviarPendientes()).toBe(0);
    expect((await guardadas())[0].intentos).toBe(0);

    correo.activo = true;
    enviar.mockRejectedValueOnce(new Error('Resend respondió 500'));
    const ahora = Date.now();
    expect(await sitio.enviarPendientes(new Date(ahora))).toBe(0);
    expect(await sitio.enviarPendientes(new Date(ahora))).toBe(0);
    expect(enviar).toHaveBeenCalledTimes(1);

    const despues = new Date(ahora + 3_600_000);
    const vueltas = await Promise.all([
      sitio.enviarPendientes(despues),
      sitio.enviarPendientes(despues),
    ]);
    expect(vueltas.sort()).toEqual([0, 1]);
    expect(await sitio.enviarPendientes(new Date(ahora + 7_200_000))).toBe(0);
    expect(enviar.mock.calls[1][0]).toMatchObject({
      para: 'hola@yako.futbol',
      asunto: 'Quiere probar Yako: SITIO Semillas',
    });
  });

  it('frena una avalancha', async () => {
    await db.db.insert(solicitudesSitio).values(
      Array.from({ length: MAXIMO_POR_HORA }, (_, i) => ({
        tipo: 'torneo' as const,
        organizacion: `SITIO ${i}`,
        nombre: 'Robot',
        whatsapp: '573001234567',
      })),
    );
    await pedir(datos).expect(429);
  });
});
