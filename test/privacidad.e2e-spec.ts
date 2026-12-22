import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, isNull, sql } from 'drizzle-orm';
import request from 'supertest';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academias,
  acudientesContacto,
  autorizacionesAcudiente,
  equipos,
  jugadores,
  personas,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
} from '../src/db/schema';
import type {
  ExportacionDatosFamilia,
  ResumenSolicitudesAcademia,
  SolicitudPrivacidadVista,
} from '../src/privacidad/privacidad.service';

describe('Privacidad y Ley 1581 completa (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;

  let academiaId: string;
  let equipoId: string;
  let personaId: string;
  let jugadorId: string;
  let adminId: string;
  let padreId: string;
  let viewerId: string;
  let tokenAdmin: string;
  let tokenPadre: string;
  let tokenViewer: string;
  const usuariosCreados: string[] = [];

  const get = (ruta: string, token: string) =>
    request(app.getHttpServer() as Server)
      .get(`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`);

  const enviar = (metodo: 'post' | 'patch' | 'put', ruta: string, token: string, cuerpo?: object) =>
    request(app.getHttpServer() as Server)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);

  const limpiar = async () => {
    await db.db.execute(sql`delete from academias where nombre like 'PRIV1581_E2E %'`);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.init();

    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);

    await limpiar();

    const [acad] = await db.db
      .insert(academias)
      .values({ nombre: 'PRIV1581_E2E Club' })
      .returning({ id: academias.id });
    academiaId = acad.id;

    const [eqRow] = await db.db
      .insert(equipos)
      .values({ academiaId, nombre: 'Sub-10 Priv' })
      .returning({ id: equipos.id });
    equipoId = eqRow.id;

    const [uAdmin] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Director Privacidad' })
      .returning({ id: usuarios.id });
    const [uPadre] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Mamá Sofía' })
      .returning({ id: usuarios.id });
    const [uViewer] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Auxiliar Sin Permiso' })
      .returning({ id: usuarios.id });

    adminId = uAdmin.id;
    padreId = uPadre.id;
    viewerId = uViewer.id;
    usuariosCreados.push(adminId, padreId, viewerId);

    await db.db.insert(usuariosEquipos).values([
      { usuarioId: adminId, equipoId, rol: 'admin' },
      { usuarioId: viewerId, equipoId, rol: 'viewer' },
    ]);

    const [per] = await db.db
      .insert(personas)
      .values({
        academiaId,
        nombre: 'Sofía Martínez',
        fechaNacimiento: '2016-05-14',
        estado: 'activo',
        fotoUrl: 'https://ejemplo.yako.co/sofia.jpg',
        fotoAutorizadaEn: new Date(),
      })
      .returning({ id: personas.id });
    personaId = per.id;

    const [jug] = await db.db
      .insert(jugadores)
      .values({
        equipoId,
        personaId,
        nombre: 'Sofía Martínez',
        dorsal: 10,
        activo: true,
      })
      .returning({ id: jugadores.id });
    jugadorId = jug.id;

    await db.db.insert(usuariosJugadores).values({ usuarioId: padreId, jugadorId });
    await db.db.insert(acudientesContacto).values({
      personaId,
      usuarioId: padreId,
      nombre: 'Mamá Sofía',
      parentesco: 'Madre',
      celular: '+573001112233',
    });

    tokenAdmin = (await sesiones.crear(adminId, 'academia')).token;
    tokenPadre = (await sesiones.crear(padreId, 'familia')).token;
    tokenViewer = (await sesiones.crear(viewerId, 'academia')).token;
  });

  afterAll(async () => {
    await limpiar();
    for (const id of usuariosCreados) {
      await db.db.delete(usuarios).where(eq(usuarios.id, id));
    }
    await app.close();
  });

  it('exporta todos los datos personales del acudiente y sus hijos en JSON', async () => {
    await enviar('put', '/familia/autorizacion', tokenPadre, {
      personaId,
      autorizado: true,
    }).expect(200);

    const res = await get('/familia/datos/exportar', tokenPadre).expect(200);
    const cuerpo = res.body as ExportacionDatosFamilia;

    expect(cuerpo.normativa).toContain('Ley 1581');
    expect(cuerpo.titular.nombre).toBe('Mamá Sofía');
    expect(cuerpo.hijos).toHaveLength(1);
    expect(cuerpo.hijos[0].nombre).toBe('Sofía Martínez');
    expect(cuerpo.hijos[0].fotoUrl).toBe('https://ejemplo.yako.co/sofia.jpg');
    expect(cuerpo.hijos[0].autorizaciones.some((a) => a.otorgada && a.revocadaEn === null)).toBe(
      true,
    );
  });

  it('radica revocatoria revocando autorizaciones y foto al instante y bloquea duplicados activos', async () => {
    await enviar('put', `/familia/hijos/${personaId}/nombre-en-equipo`, tokenPadre, {
      visible: true,
    }).expect(200);

    const creada = await enviar('post', '/familia/privacidad/solicitudes', tokenPadre, {
      personaId,
      tipo: 'revocatoria',
      motivo: 'Deseo revocar la autorización de encuestas y foto de mi hija.',
    }).expect(201);

    const sol = (creada.body as { solicitud: SolicitudPrivacidadVista }).solicitud;
    expect(sol.radicado).toMatch(/^YKP-/);
    expect(sol.estado).toBe('pendiente');

    // Al revocar, la foto se limpia inmediatamente
    const [perRow] = await db.db
      .select({ fotoUrl: personas.fotoUrl })
      .from(personas)
      .where(eq(personas.id, personaId));
    expect(perRow.fotoUrl).toBeNull();

    // No queda vigente ninguna autorización, tampoco la del nombre en el equipo
    const vigentes = await db.db
      .select({ tipo: autorizacionesAcudiente.tipo })
      .from(autorizacionesAcudiente)
      .where(
        and(
          eq(autorizacionesAcudiente.personaId, personaId),
          isNull(autorizacionesAcudiente.revocadaEn),
        ),
      );
    expect(vigentes).toEqual([]);

    // Duplicado activo del mismo tipo y menor -> 409
    await enviar('post', '/familia/privacidad/solicitudes', tokenPadre, {
      personaId,
      tipo: 'revocatoria',
      motivo: 'Segundo intento duplicado mientras sigue abierta la primera.',
    }).expect(409);
  });

  it('permite al director ver y atender una solicitud de supresión anonimizando al menor', async () => {
    // Un miembro sin `personal_gestionar` no puede ver ni gestionar solicitudes
    await get(`/academias/${academiaId}/privacidad/solicitudes`, tokenViewer).expect(403);

    const creada = await enviar('post', '/familia/privacidad/solicitudes', tokenPadre, {
      personaId,
      tipo: 'supresion',
      motivo: 'Retiramos a Sofía de la academia y solicitamos supresión de datos personales.',
    }).expect(201);
    const solSup = (creada.body as { solicitud: SolicitudPrivacidadVista }).solicitud;

    const lista = await get(`/academias/${academiaId}/privacidad/solicitudes`, tokenAdmin).expect(
      200,
    );
    const resumen = lista.body as ResumenSolicitudesAcademia;
    expect(resumen.resumen.pendientes).toBeGreaterThanOrEqual(2);
    expect(resumen.solicitudes.some((s) => s.id === solSup.id)).toBe(true);

    // Director resuelve con anonimización segura del menor
    const resuelta = await enviar(
      'patch',
      `/academias/${academiaId}/privacidad/solicitudes/${solSup.id}`,
      tokenAdmin,
      {
        estado: 'atendida',
        respuesta: 'Se anonimizaron todos los datos personales de la menor conforme a la Ley 1581.',
        anonimizarMenor: true,
      },
    ).expect(200);

    const solFinal = (resuelta.body as { solicitud: SolicitudPrivacidadVista }).solicitud;
    expect(solFinal.estado).toBe('atendida');
    expect(solFinal.anonimizado).toBe(true);

    // Verificar anonimización sin eliminar fila (Regla §0)
    const [perRow] = await db.db.select().from(personas).where(eq(personas.id, personaId));
    expect(perRow.nombre).toBe('Menor retirado');
    expect(perRow.fechaNacimiento).toBeNull();
    expect(perRow.fotoUrl).toBeNull();
    expect(perRow.estado).toBe('archivado');

    const [jugRow] = await db.db.select().from(jugadores).where(eq(jugadores.id, jugadorId));
    expect(jugRow.nombre).toBe('Jugador retirado');
    expect(jugRow.activo).toBe(false);

    const contactos = await db.db
      .select()
      .from(acudientesContacto)
      .where(eq(acudientesContacto.personaId, personaId));
    expect(contactos).toHaveLength(0);

    // Solicitud ya cerrada no se puede volver a resolver
    await enviar(
      'patch',
      `/academias/${academiaId}/privacidad/solicitudes/${solSup.id}`,
      tokenAdmin,
      {
        estado: 'rechazada',
        respuesta: 'Intento tardío sobre solicitud cerrada.',
      },
    ).expect(409);
  });
});
