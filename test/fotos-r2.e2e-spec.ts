import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { type ObjetoR2, R2Service } from '../src/almacenamiento';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academias,
  acudientesContacto,
  equipos,
  jugadores,
  personas,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../src/db/schema';

class R2MemoriaMock {
  readonly objetos = new Map<string, ObjetoR2>();

  get activo(): boolean {
    return true;
  }

  subir(clave: string, contenido: Buffer, contentType: string): Promise<void> {
    this.objetos.set(clave, { buffer: Buffer.from(contenido), contentType });
    return Promise.resolve();
  }

  obtener(clave: string): Promise<ObjetoR2 | null> {
    return Promise.resolve(this.objetos.get(clave) ?? null);
  }

  eliminar(clave: string): Promise<void> {
    this.objetos.delete(clave);
    return Promise.resolve();
  }
}

const PNG_VALIDO = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 0x11),
]);

const WEBP_VALIDO = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.alloc(48, 0x22),
]);

describe('Fotos privadas en Cloudflare R2 (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;
  const r2Mock = new R2MemoriaMock();

  let academiaId: string;
  let equipoId: string;
  let personaId: string;
  let jugadorId: string;
  let adminId: string;
  let padreId: string;
  let ajenoId: string;
  let tokenAdmin: string;
  let tokenPadre: string;
  let tokenAjeno: string;
  const usuariosCreados: string[] = [];

  const limpiar = async () => {
    await db.db.execute(sql`delete from academias where nombre like 'FOTOS_R2_E2E %'`);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(R2Service)
      .useValue(r2Mock)
      .compile();

    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.init();

    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);

    await limpiar();

    const [acad] = await db.db
      .insert(academias)
      .values({ nombre: 'FOTOS_R2_E2E Club' })
      .returning({ id: academias.id });
    academiaId = acad.id;

    const [eqRow] = await db.db
      .insert(equipos)
      .values({ academiaId, nombre: 'Sub-12 R2' })
      .returning({ id: equipos.id });
    equipoId = eqRow.id;

    const [uAdmin] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Director R2' })
      .returning({ id: usuarios.id });
    const [uPadre] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Padre R2' })
      .returning({ id: usuarios.id });
    const [uAjeno] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Externo R2' })
      .returning({ id: usuarios.id });

    adminId = uAdmin.id;
    padreId = uPadre.id;
    ajenoId = uAjeno.id;
    usuariosCreados.push(adminId, padreId, ajenoId);

    await db.db.insert(usuariosEquipos).values({
      usuarioId: adminId,
      equipoId,
      rol: 'admin',
    });

    const [per] = await db.db
      .insert(personas)
      .values({
        academiaId,
        nombre: 'Mateo R2',
        fechaNacimiento: '2014-03-20',
        estado: 'activo',
      })
      .returning({ id: personas.id });
    personaId = per.id;

    const [jug] = await db.db
      .insert(jugadores)
      .values({ equipoId, personaId, nombre: 'Mateo R2', dorsal: 9, activo: true })
      .returning({ id: jugadores.id });
    jugadorId = jug.id;

    await db.db.insert(usuariosJugadores).values({
      usuarioId: padreId,
      jugadorId,
    });

    await db.db.insert(acudientesContacto).values({
      personaId,
      usuarioId: padreId,
      nombre: 'Padre R2',
      parentesco: 'Padre',
      celular: '3001234567',
    });

    tokenAdmin = (await sesiones.crear(adminId, 'academia')).token;
    tokenPadre = (await sesiones.crear(padreId, 'familia')).token;
    tokenAjeno = (await sesiones.crear(ajenoId, 'familia')).token;
  });

  afterAll(async () => {
    await limpiar();
    for (const id of usuariosCreados) {
      await db.db.delete(usuarios).where(eq(usuarios.id, id));
    }
    await app.close();
  });

  it('rechaza subida sin autorización Ley 1581 o con formato no permitido (SVG)', async () => {
    const sinAuth = await request(app.getHttpServer() as Server)
      .post(`/api/v1/familia/hijos/${personaId}/foto/archivo`)
      .set('Authorization', `Bearer ${tokenPadre}`)
      .set('Content-Type', 'image/png')
      .send(PNG_VALIDO);
    expect(sinAuth.status).toBe(400);

    const svg = await request(app.getHttpServer() as Server)
      .post(`/api/v1/familia/hijos/${personaId}/foto/archivo?autorizado=true`)
      .set('Authorization', `Bearer ${tokenPadre}`)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
    expect(svg.status).toBe(400);
    expect(r2Mock.objetos.size).toBe(0);
  });

  it('sube imagen PNG al bucket privado, la sirve solo a autorizados y borra el objeto anterior al reemplazar o quitar', async () => {
    const subida1 = await request(app.getHttpServer() as Server)
      .post(`/api/v1/familia/hijos/${personaId}/foto/archivo?autorizado=true`)
      .set('Authorization', `Bearer ${tokenPadre}`)
      .set('Content-Type', 'image/png')
      .send(PNG_VALIDO);

    expect(subida1.status).toBe(201);
    const cuerpoSubida1 = subida1.body as {
      personaId: string;
      fotoUrl: string;
      fotoAutorizadaEn: string;
    };
    expect(cuerpoSubida1.fotoUrl).toMatch(new RegExp(`^/api/fotos/${personaId}\\?v=`));
    expect(cuerpoSubida1.fotoAutorizadaEn).toBeTruthy();
    expect(r2Mock.objetos.size).toBe(1);

    const clave1 = [...r2Mock.objetos.keys()][0];
    expect(clave1).toMatch(new RegExp(`^fotos-menores/${academiaId}/${personaId}/.+\\.png$`));

    // Ficha del hijo refleja subidaDirectaFoto = true y ruta BFF segura
    const ficha = await request(app.getHttpServer() as Server)
      .get(`/api/v1/familia/hijos/${personaId}`)
      .set('Authorization', `Bearer ${tokenPadre}`);
    expect(ficha.status).toBe(200);
    const cuerpoFicha = ficha.body as {
      hijo: { subidaDirectaFoto: boolean; fotoUrl: string | null };
    };
    expect(cuerpoFicha.hijo.subidaDirectaFoto).toBe(true);
    expect(cuerpoFicha.hijo.fotoUrl).toBe(cuerpoSubida1.fotoUrl);

    // El padre puede descargar los bytes
    const resPadre = await request(app.getHttpServer() as Server)
      .get(`/api/v1/personas/${personaId}/foto`)
      .set('Authorization', `Bearer ${tokenPadre}`);
    expect(resPadre.status).toBe(200);
    expect(resPadre.headers['content-type']).toMatch(/^image\/png/);
    expect(resPadre.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(resPadre.body as Buffer, PNG_VALIDO)).toBe(0);

    // El director de la academia también puede ver la foto
    const resAdmin = await request(app.getHttpServer() as Server)
      .get(`/api/v1/personas/${personaId}/foto`)
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(resAdmin.status).toBe(200);
    expect(Buffer.compare(resAdmin.body as Buffer, PNG_VALIDO)).toBe(0);

    // Un usuario ajeno recibe 403
    const resAjeno = await request(app.getHttpServer() as Server)
      .get(`/api/v1/personas/${personaId}/foto`)
      .set('Authorization', `Bearer ${tokenAjeno}`);
    expect(resAjeno.status).toBe(403);

    // Reemplazar con WebP elimina el objeto anterior del bucket
    const subida2 = await request(app.getHttpServer() as Server)
      .post(`/api/v1/familia/hijos/${personaId}/foto/archivo?autorizado=true`)
      .set('Authorization', `Bearer ${tokenPadre}`)
      .set('Content-Type', 'image/webp')
      .send(WEBP_VALIDO);
    expect(subida2.status).toBe(201);
    expect(r2Mock.objetos.size).toBe(1);
    expect(r2Mock.objetos.has(clave1)).toBe(false);

    // Quitar foto elimina el objeto en R2 y devuelve 404 al intentar leerla
    const quitar = await request(app.getHttpServer() as Server)
      .put(`/api/v1/familia/hijos/${personaId}/foto`)
      .set('Authorization', `Bearer ${tokenPadre}`)
      .send({ fotoUrl: null, autorizado: false });
    expect(quitar.status).toBe(200);
    expect(r2Mock.objetos.size).toBe(0);

    const trasBorrar = await request(app.getHttpServer() as Server)
      .get(`/api/v1/personas/${personaId}/foto`)
      .set('Authorization', `Bearer ${tokenPadre}`);
    expect(trasBorrar.status).toBe(404);
  });
});
