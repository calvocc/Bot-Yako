import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { type ObjetoR2, R2Service } from '../src/almacenamiento';
import { AccesosJugadorService } from '../src/api/accesos-jugador.service';
import { InvitadosService } from '../src/api/invitados.service';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { ComunidadFotosService } from '../src/comunidad/comunidad-fotos.service';
import { DbService } from '../src/db/db.service';
import {
  academiaPersonal,
  academiaPersonalEquipos,
  academias,
  acudientesContacto,
  comunidadBloqueosGraves,
  cuentasAcademia,
  denunciasFoto,
  equipos,
  fotoPersonas,
  fotos,
  invitadosAcceso,
  jugadores,
  partidos,
  personas,
  usuarios,
  usuariosEquipos,
} from '../src/db/schema';
import { NotificadorService } from '../src/facturacion/notificador.service';
import { IdentidadService } from '../src/identidad/identidad.service';
import { NinosService } from '../src/ninos/ninos.service';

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

/** JPEG válido con EXIF/GPS/dispositivo embebidos para verificar borrado en servidor. */
function construirJpegConExif(gpsTexto: string): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const exifPayload = Buffer.from(`Exif\0\0iPhone 15 Pro ${gpsTexto}`, 'utf8');
  const app1Head = Buffer.alloc(4);
  app1Head[0] = 0xff;
  app1Head[1] = 0xe1;
  app1Head.writeUInt16BE(exifPayload.length + 2, 2);
  const app1 = Buffer.concat([app1Head, exifPayload]);
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x05, 0x00, 0x10, 0x10]);
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
  ]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xab, 0xcd]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app1, dqt, sof0, sos, eoi]);
}

describe('Comunidad — Entrega 2: Fotos, autorización, denuncias y seguridad (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;
  let accesosJugador: AccesosJugadorService;
  let invitadosSvc: InvitadosService;
  let identidadSvc: IdentidadService;
  let comunidadFotosSvc: ComunidadFotosService;
  let ninosSvc: NinosService;
  const r2Mock = new R2MemoriaMock();

  const avisosYako: string[] = [];
  const avisosAdmins: { academiaId: string; texto: string }[] = [];
  const avisosUsuarios: { usuarioIds: readonly string[]; texto: string }[] = [];

  const notificadorMock = {
    avisarEquipoYako: (texto: string) => {
      avisosYako.push(texto);
      return Promise.resolve(true);
    },
    avisarAdmins: (academiaId: string, texto: string) => {
      avisosAdmins.push({ academiaId, texto });
      return Promise.resolve(1);
    },
    avisarUsuarios: (usuarioIds: readonly string[], texto: string) => {
      avisosUsuarios.push({ usuarioIds, texto });
      return Promise.resolve(usuarioIds.length);
    },
  };

  let academiaId: string;
  let equipoId: string;
  let partidoPendienteId: string;
  let partidoCerradoId: string;

  let directorId: string;
  let adminEntrenadorId: string;
  let entrenadorId: string;
  let padreUnoId: string;
  let padreDosHijosId: string;
  let padreSinMuroId: string;
  let padreAjenoId: string;

  let personaUnoId: string;
  let jugadorUnoId: string;
  let personaDosId: string;
  let jugadorDosId: string;
  let personaTresId: string;
  let jugadorTresId: string;
  let personaSinMuroId: string;

  let tokenDirector: string;
  let tokenAdminEntrenador: string;
  let tokenEntrenador: string;
  let tokenPadreUno: string;
  let tokenPadreDosHijos: string;
  let tokenPadreSinMuro: string;
  let tokenPadreAjeno: string;
  let tokenJugadorUno: string;
  let tokenInvitadoTemp: string;

  const usuariosCreados: string[] = [];

  const http = () => app.getHttpServer() as Server;

  const limpiar = async () => {
    await db.db.execute(sql`delete from academias where nombre like 'COMUNIDAD_FOTOS_E2E %'`);
  };

  const autorizarMuro = async (tokenPadre: string, personaId: string, autorizado: boolean) => {
    await request(http())
      .put(`/api/v1/familia/hijos/${personaId}/muro/autorizacion`)
      .set('Authorization', `Bearer ${tokenPadre}`)
      .send({ autorizado })
      .expect(200);
  };

  const autorizarFotoComunidad = async (
    tokenPadre: string,
    personaId: string,
    autorizado: boolean,
  ) => {
    await request(http())
      .put('/api/v1/familia/autorizaciones/foto-comunidad')
      .set('Authorization', `Bearer ${tokenPadre}`)
      .send({ personaId, autorizado })
      .expect(200);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(R2Service)
      .useValue(r2Mock)
      .overrideProvider(NotificadorService)
      .useValue(notificadorMock)
      .compile();

    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.init();

    db = mod.get(DbService);
    sesiones = mod.get(SesionesService);
    accesosJugador = mod.get(AccesosJugadorService);
    invitadosSvc = mod.get(InvitadosService);
    identidadSvc = mod.get(IdentidadService);
    comunidadFotosSvc = mod.get(ComunidadFotosService);
    ninosSvc = mod.get(NinosService);

    await limpiar();

    const [acad] = await db.db
      .insert(academias)
      .values({ nombre: 'COMUNIDAD_FOTOS_E2E Academia' })
      .returning({ id: academias.id });
    academiaId = acad.id;

    const [eqRow] = await db.db
      .insert(equipos)
      .values({ academiaId, nombre: '2015 Azul' })
      .returning({ id: equipos.id });
    equipoId = eqRow.id;

    const crearUsuario = async (nombre: string) => {
      const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
      usuariosCreados.push(u.id);
      return u.id;
    };

    directorId = await crearUsuario('Director Academia');
    adminEntrenadorId = await crearUsuario('Admin Profe');
    entrenadorId = await crearUsuario('Profe Carlos');
    padreUnoId = await crearUsuario('Mamá Sofía');
    padreDosHijosId = await crearUsuario('Papá Andrés');
    padreSinMuroId = await crearUsuario('Papá Reservado');
    padreAjenoId = await crearUsuario('Papá Ajeno');

    // Director (todosLosEquipos: true, sin asignación explícita de entrenador -> Academia no sube fotos)
    await db.db.insert(academiaPersonal).values({
      academiaId,
      usuarioId: directorId,
      nombre: 'Director Academia',
      cargo: 'Director',
      estado: 'activo',
      rolBase: 'admin',
      todosLosEquipos: true,
      permisos: [
        'equipos_ver',
        'equipos_editar',
        'ninos_ver',
        'ninos_editar',
        'personal_gestionar',
      ],
    });

    // Admin que TAMBIÉN es entrenador asignado al equipo (caso academia pequeña: puede subir, no puede auto-resolverse)
    const [fichaAdminEnt] = await db.db
      .insert(academiaPersonal)
      .values({
        academiaId,
        usuarioId: adminEntrenadorId,
        nombre: 'Admin Profe',
        cargo: 'Director y Entrenador',
        estado: 'activo',
        rolBase: 'admin',
        todosLosEquipos: true,
        permisos: ['equipos_ver', 'equipos_editar', 'ninos_ver', 'ninos_editar'],
      })
      .returning({ id: academiaPersonal.id });
    await db.db.insert(academiaPersonalEquipos).values({
      personalId: fichaAdminEnt.id,
      equipoId,
      rolEquipo: 'admin',
    });

    // Entrenador asignado al equipo (SIN ninos_editar)
    const [fichaEntrenador] = await db.db
      .insert(academiaPersonal)
      .values({
        academiaId,
        usuarioId: entrenadorId,
        nombre: 'Profe Carlos',
        cargo: 'Entrenador',
        estado: 'activo',
        rolBase: 'editor',
        todosLosEquipos: false,
        permisos: ['equipos_ver', 'equipos_editar'],
      })
      .returning({ id: academiaPersonal.id });
    await db.db.insert(academiaPersonalEquipos).values({
      personalId: fichaEntrenador.id,
      equipoId,
      rolEquipo: 'editor',
    });
    await db.db.insert(usuariosEquipos).values({
      usuarioId: entrenadorId,
      equipoId,
      rol: 'editor',
    });

    const crearNino = async (nombre: string, dorsal: number, acudienteId: string) => {
      const [p] = await db.db
        .insert(personas)
        .values({ academiaId, nombre, estado: 'activo' })
        .returning({ id: personas.id });
      const [j] = await db.db
        .insert(jugadores)
        .values({ equipoId, personaId: p.id, nombre, dorsal, activo: true })
        .returning({ id: jugadores.id });
      await db.db.insert(acudientesContacto).values({
        personaId: p.id,
        usuarioId: acudienteId,
        nombre: 'Acudiente',
        celular: `30000000${dorsal}`,
      });
      return { personaId: p.id, jugadorId: j.id };
    };

    const n1 = await crearNino('Juan Pérez', 10, padreUnoId);
    personaUnoId = n1.personaId;
    jugadorUnoId = n1.jugadorId;

    const n2 = await crearNino('Mateo Gómez', 7, padreDosHijosId);
    personaDosId = n2.personaId;
    jugadorDosId = n2.jugadorId;

    const n3 = await crearNino('Lucas Gómez', 9, padreDosHijosId);
    personaTresId = n3.personaId;
    jugadorTresId = n3.jugadorId;

    const n4 = await crearNino('Pedro Silencio', 11, padreSinMuroId);
    personaSinMuroId = n4.personaId;

    const [pPend] = await db.db
      .insert(partidos)
      .values({
        equipoId,
        rival: 'Deportivo Futuro',
        fecha: '2026-12-25',
        estado: 'pendiente',
        cantidadTiempos: 2,
        minutosPorTiempo: 25,
        creadoPor: entrenadorId,
      })
      .returning({ id: partidos.id });
    partidoPendienteId = pPend.id;

    const [pCerr] = await db.db
      .insert(partidos)
      .values({
        equipoId,
        rival: 'Deportivo Norte',
        fecha: '2026-12-20',
        estado: 'cerrado',
        cantidadTiempos: 2,
        minutosPorTiempo: 25,
        creadoPor: entrenadorId,
      })
      .returning({ id: partidos.id });
    partidoCerradoId = pCerr.id;

    tokenDirector = (await sesiones.crear(directorId, 'academia', 'test')).token;
    tokenAdminEntrenador = (await sesiones.crear(adminEntrenadorId, 'academia', 'test')).token;
    tokenEntrenador = (await sesiones.crear(entrenadorId, 'academia', 'test')).token;
    tokenPadreUno = (await sesiones.crear(padreUnoId, 'familia', 'test')).token;
    tokenPadreDosHijos = (await sesiones.crear(padreDosHijosId, 'familia', 'test')).token;
    tokenPadreSinMuro = (await sesiones.crear(padreSinMuroId, 'familia', 'test')).token;
    tokenPadreAjeno = (await sesiones.crear(padreAjenoId, 'familia', 'test')).token;

    // Invitado temporal creado por el director (tiene cara = 'academia' + usuarioId = directorId)
    const inv = await invitadosSvc.crear(
      academiaId,
      {
        equipoId,
        nombre: 'Visor Temporal',
        dias: 2,
      },
      directorId,
    );
    tokenInvitadoTemp = (await invitadosSvc.canjear(inv.token, 'test')).token;

    // Autorizar muro_equipo para padreUno y padreDosHijos (padreSinMuro queda SIN autorización)
    await autorizarMuro(tokenPadreUno, personaUnoId, true);
    await autorizarMuro(tokenPadreDosHijos, personaDosId, true);
    await autorizarMuro(tokenPadreDosHijos, personaTresId, true);

    // Acceso de jugador para personaUno
    const enlace = await accesosJugador.crear(padreUnoId, personaUnoId, true);
    const canje = await accesosJugador.canjear(enlace.token, 'iPhone');
    tokenJugadorUno = canje.token;
  });

  afterAll(async () => {
    if (db) {
      await limpiar();
      if (usuariosCreados.length > 0) {
        await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
      }
    }
    await app?.close();
  });

  it('rechaza invitado temporal en fotos y bandeja de denuncias (#1), partido pendiente, director y familia ajena', async () => {
    const img = construirJpegConExif('GPS=4.7110,-74.0721');

    // Invitado temporal (hereda usuarioId del director) -> 403 en fotos y denuncias
    await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenInvitadoTemp}`)
      .expect(403);
    await request(http())
      .get(`/api/v1/academias/${academiaId}/comunidad/denuncias`)
      .set('Authorization', `Bearer ${tokenInvitadoTemp}`)
      .expect(403);

    // Partido pendiente -> 400
    await request(http())
      .post(`/api/v1/partidos/${partidoPendienteId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(400);

    // Director sin asignación de entrenador al equipo -> 403
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(403);

    // Familia ajena al equipo -> 403
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenPadreAjeno}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(403);
  });

  it('exige marcas o sinNinos=true, revisa jugadorId (#3), aplica muro_equipo y nombres cortos (#4), borra EXIF y oculta al revocar', async () => {
    const imgConExif = construirJpegConExif('GPS=4.7110,-74.0721');

    // Sin personasIds ni sinNinos=true -> 400
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(imgConExif)
      .expect(400);

    // Incluso con sinNinos=true, si el hijo de jugadorId NO tiene foto_comunidad -> 400
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(imgConExif)
      .expect(400);

    // Sin foto_comunidad para personaUno -> 400
    const sinAut = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(imgConExif)
      .expect(400);
    expect(String((sinAut.body as { message: string }).message)).toContain('Juan');

    // Padre otorga foto_comunidad
    await autorizarFotoComunidad(tokenPadreUno, personaUnoId, true);

    // Sube marcando a personaUno
    const subida = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(imgConExif)
      .expect(201);

    const fotoCreada = (
      subida.body as {
        foto: {
          id: string;
          jugadorId: string | null;
          personasMarcadas: { nombre: string }[];
        };
      }
    ).foto;
    expect(fotoCreada.jugadorId).toBe(jugadorUnoId);
    // Ante familias se devuelve nombre corto ("Juan P."), nunca apellido completo ("Juan Pérez")
    expect(fotoCreada.personasMarcadas[0].nombre).toBe('Juan P.');

    // Familia SIN muro_equipo NO ve fotos ajenas ni ninosElegibles del equipo (#4)
    const vistaSinMuro = await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenPadreSinMuro}`)
      .expect(200);
    const cuerpoSinMuro = vistaSinMuro.body as {
      abierto: boolean;
      fotos: unknown[];
      ninosElegibles: unknown[];
      puedeSubir: boolean;
    };
    expect(cuerpoSinMuro.abierto).toBe(false);
    expect(cuerpoSinMuro.fotos).toEqual([]);
    expect(cuerpoSinMuro.ninosElegibles).toEqual([]);
    expect(cuerpoSinMuro.puedeSubir).toBe(false);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenPadreSinMuro}`)
      .expect(404);
    await request(http())
      .put(`/api/v1/comunidad/fotos/${fotoCreada.id}/reaccion`)
      .set('Authorization', `Bearer ${tokenPadreSinMuro}`)
      .send({ tipo: 'aplauso' })
      .expect(404);

    // Familia CON muro_equipo ve nombres cortos en ninosElegibles y nunca al niño sin muro
    const vistaConMuro = await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .expect(200);
    const elegibles = (
      vistaConMuro.body as { ninosElegibles: { personaId: string; nombre: string }[] }
    ).ninosElegibles;
    expect(elegibles.some((n) => n.personaId === personaSinMuroId)).toBe(false);
    expect(elegibles.find((n) => n.personaId === personaUnoId)?.nombre).toBe('Juan P.');

    // Binario limpio de EXIF/GPS
    const binAdulto = await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(200);
    const bytesTexto = (binAdulto.body as Buffer).toString('latin1');
    expect(bytesTexto).not.toContain('iPhone');
    expect(bytesTexto).not.toContain('4.7110');

    // Revocar foto_comunidad -> 404 inmediato en todas las lecturas
    await autorizarFotoComunidad(tokenPadreUno, personaUnoId, false);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(404);
    await request(http())
      .get(`/api/v1/jugador/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .expect(404);

    await autorizarFotoComunidad(tokenPadreUno, personaUnoId, true);
  });

  it('exige elegir hijo con 2 hijos, soporta reacciones en fotos, integración con muro y solo lectura (#18)', async () => {
    const img = construirJpegConExif('GPS=1,2');
    await autorizarFotoComunidad(tokenPadreDosHijos, personaDosId, true);
    await autorizarFotoComunidad(tokenPadreDosHijos, personaTresId, true);

    // 2 hijos sin elegir jugadorId -> 400
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaDosId}`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(400);

    // Con jugadorId válido -> 201
    const okPadre = await request(http())
      .post(
        `/api/v1/partidos/${partidoCerradoId}/fotos?jugadorId=${jugadorDosId}&personasIds=${personaDosId}`,
      )
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    expect((okPadre.body as { foto: { jugadorId: string } }).foto.jugadorId).toBe(jugadorDosId);

    // Entrenador con sinNinos=true -> jugadorId === null
    const okEntrenador = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fEnt = (okEntrenador.body as { foto: { id: string; jugadorId: string | null } }).foto;
    expect(fEnt.jugadorId).toBeNull();

    // Reacciones en fotos (adulto y niño) + muro de Entrega 1
    await request(http())
      .put(`/api/v1/comunidad/fotos/${fEnt.id}/reaccion`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .send({ tipo: 'corazon' })
      .expect(200);
    await request(http())
      .put(`/api/v1/jugador/fotos/${fEnt.id}/reaccion`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .send({ tipo: 'balon' })
      .expect(200);

    const muroStaff = await request(http())
      .get(`/api/v1/equipos/${equipoId}/muro`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(200);
    const pubPartido = (
      muroStaff.body as {
        publicaciones: { tipo: string; fotos: { id: string; miReaccion: string | null }[] }[];
      }
    ).publicaciones.find((p) => p.tipo === 'partido');
    expect(pubPartido?.fotos.find((f) => f.id === fEnt.id)?.miReaccion).toBe('corazon');

    // Academia en solo_lectura (#18): bloquea subida (403) pero deja abiertas las denuncias
    await db.db
      .insert(cuentasAcademia)
      .values({ academiaId, estado: 'solo_lectura' })
      .onConflictDoUpdate({
        target: cuentasAcademia.academiaId,
        set: { estado: 'solo_lectura' },
      });

    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(403);
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(403);

    // Restaurar cuenta al día para el resto de pruebas
    await db.db
      .update(cuentasAcademia)
      .set({ estado: 'al_dia' })
      .where(eq(cuentasAcademia.academiaId, academiaId));
  });

  it('denuncias: 1 por persona (#17), dos restauraciones concurrentes (#14), autor-admin no se absuelve (#7), retiro no pisa caso grave (#11) y purga R2 (#9)', async () => {
    const img = construirJpegConExif('GPS=3,4');

    // Admin-entrenador sube una foto
    const subAdmin = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenAdminEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoAdminId = (subAdmin.body as { foto: { id: string } }).foto.id;

    // Dos personas distintas la denuncian
    const denA = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoAdminId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'inadecuada' })
      .expect(201);
    const denB = await request(http())
      .post(`/api/v1/jugador/fotos/${fotoAdminId}/denunciar`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .send({ motivo: 'ofensiva' })
      .expect(201);
    const denAId = (denA.body as { denunciaId: string }).denunciaId;
    const denBId = (denB.body as { denunciaId: string }).denunciaId;

    // #17 Misma persona intenta volver a denunciar la misma foto -> 409
    await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoAdminId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'otro' })
      .expect(409);

    // #7 Admin-entrenador ve su propia denuncia como confidencial y NO puede resolverla (403)
    const bandejaAutor = await request(http())
      .get(`/api/v1/academias/${academiaId}/comunidad/denuncias?estado=pendiente`)
      .set('Authorization', `Bearer ${tokenAdminEntrenador}`)
      .expect(200);
    const propia = (
      bandejaAutor.body as {
        denuncias: { id: string; denunciadaPorNombre: string; puedeResolver: boolean }[];
      }
    ).denuncias.find((d) => d.id === denAId);
    expect(propia?.denunciadaPorNombre).toBe('Confidencial');
    expect(propia?.puedeResolver).toBe(false);

    await request(http())
      .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${denAId}`)
      .set('Authorization', `Bearer ${tokenAdminEntrenador}`)
      .send({ accion: 'restaurar' })
      .expect(403);

    // #14 Dos restauraciones concurrentes por otro admin (Director) -> foto vuelve a visible (nunca atascada)
    const [resA, resB] = await Promise.all([
      request(http())
        .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${denAId}`)
        .set('Authorization', `Bearer ${tokenDirector}`)
        .send({ accion: 'restaurar' }),
      request(http())
        .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${denBId}`)
        .set('Authorization', `Bearer ${tokenDirector}`)
        .send({ accion: 'restaurar' }),
    ]);
    expect([resA.status, resB.status]).toEqual([200, 200]);
    const [fotoTrasRest] = await db.db
      .select({ estado: fotos.estado })
      .from(fotos)
      .where(eq(fotos.id, fotoAdminId));
    expect(fotoTrasRest.estado).toBe('visible');

    // #17 Incluso tras restaurar, padreUno no puede volver a denunciar la misma foto
    await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoAdminId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'otro' })
      .expect(409);

    // #11 Retirar una denuncia normal NO cierra ni borra la marca de una denuncia grave paralela
    const subMix = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoMixId = (subMix.body as { foto: { id: string } }).foto.id;

    const dNormal = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoMixId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'otro' })
      .expect(201);
    const dGrave = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoMixId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .send({ motivo: 'caso_grave', detalle: 'Reporte serio' })
      .expect(201);

    // Reporte grave NO bloqueó automáticamente al entrenador (#5)
    expect(await identidadSvc.estaBloqueadoGrave(entrenadorId)).toBe(false);

    // Director retira la denuncia normal -> la denuncia grave SIGUE pendiente y con es_caso_grave = true
    await request(http())
      .patch(
        `/api/v1/academias/${academiaId}/comunidad/denuncias/${(dNormal.body as { denunciaId: string }).denunciaId}`,
      )
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'retirar' })
      .expect(200);

    const [graveActual] = await db.db
      .select({ estado: denunciasFoto.estado, esCasoGrave: denunciasFoto.esCasoGrave })
      .from(denunciasFoto)
      .where(eq(denunciasFoto.id, (dGrave.body as { denunciaId: string }).denunciaId));
    expect(graveActual).toEqual({ estado: 'pendiente', esCasoGrave: true });

    // #6 Intentar denunciar una foto ya retirada -> 409
    await request(http())
      .post(`/api/v1/jugador/fotos/${fotoMixId}/denunciar`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .send({ motivo: 'inadecuada' })
      .expect(409);

    // #9 Purga diaria de evidencia vencida borra objeto de R2 pero conserva fila y reincidencia
    const [filaMix] = await db.db
      .select({ claveR2: fotos.claveR2 })
      .from(fotos)
      .where(eq(fotos.id, fotoMixId));
    expect(r2Mock.objetos.has(filaMix.claveR2)).toBe(true);

    await db.db
      .update(fotos)
      .set({ evidenciaHasta: new Date('2020-01-01T00:00:00Z') })
      .where(eq(fotos.id, fotoMixId));
    const purgadas = await comunidadFotosSvc.purgarEvidenciasVencidas();
    expect(purgadas).toBeGreaterThanOrEqual(1);
    expect(r2Mock.objetos.has(filaMix.claveR2)).toBe(false);
    // La reincidencia del entrenador sigue contando esa retirada
    const reinc = await comunidadFotosSvc.reincidenciaDeUsuario(academiaId, entrenadorId);
    expect(reinc.retiradasCount).toBeGreaterThanOrEqual(1);
    // La evidencia purgada ya devuelve 404 en el endpoint de revisión
    await request(http())
      .get(
        `/api/v1/academias/${academiaId}/comunidad/denuncias/${(dNormal.body as { denunciaId: string }).denunciaId}/foto`,
      )
      .set('Authorization', `Bearer ${tokenDirector}`)
      .expect(404);
  });

  it('caso grave confirmado bloquea sesiones, enlaces de invitado y bot (#5, #12), y levantarBloqueo restaura acceso', async () => {
    const img = construirJpegConExif('GPS=9,9');
    // Entrenador crea un enlace de invitado antes de ser bloqueado
    const invEntrenador = await invitadosSvc.crear(
      academiaId,
      {
        equipoId,
        nombre: 'Enlace del profe',
        dias: 2,
      },
      entrenadorId,
    );
    const sesInvEntrenador = (await invitadosSvc.canjear(invEntrenador.token, 'test')).token;

    const sub = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoGraveId = (sub.body as { foto: { id: string } }).foto.id;
    avisosYako.length = 0;

    // 1. Reporte inicial: oculta foto y avisa a Yako, pero NO bloquea aún
    const rep = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoGraveId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'caso_grave', detalle: 'Contenido riesgoso' })
      .expect(201);
    const denunciaGraveId = (rep.body as { denunciaId: string }).denunciaId;
    expect(avisosYako.length).toBeGreaterThanOrEqual(1);
    expect(await identidadSvc.estaBloqueadoGrave(entrenadorId)).toBe(false);

    // Academia NO puede restaurar una denuncia grave -> 403
    await request(http())
      .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${denunciaGraveId}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'restaurar' })
      .expect(403);

    // 2. Academia confirma `escalar_caso_grave` -> bloquea sesiones, invitados, usuarios_equipos y bot
    const esc = await request(http())
      .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${denunciaGraveId}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'escalar_caso_grave', nota: 'Confirmado para autoridades' })
      .expect(200);
    const bloqueoId = (esc.body as { bloqueoId: string }).bloqueoId;
    expect(bloqueoId).toBeTruthy();

    // Sesión normal revocada (401) + sesión de invitado revocada (401) + enlace revocado + usuarios_equipos limpio + bot bloqueado
    await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(401);
    expect(await sesiones.validar(sesInvEntrenador)).toBeNull();
    const [invRow] = await db.db
      .select({ revocadoEn: invitadosAcceso.revocadoEn })
      .from(invitadosAcceso)
      .where(eq(invitadosAcceso.id, invEntrenador.invitado.id));
    expect(invRow.revocadoEn).not.toBeNull();
    await expect(invitadosSvc.canjear(invEntrenador.token, 'reintento')).rejects.toThrow();
    const eqRows = await db.db
      .select()
      .from(usuariosEquipos)
      .where(eq(usuariosEquipos.usuarioId, entrenadorId));
    expect(eqRows).toEqual([]);
    expect(await identidadSvc.estaBloqueadoGrave(entrenadorId)).toBe(true);
    await expect(sesiones.crear(entrenadorId, 'academia', 'otro')).rejects.toThrow(/bloqueada/i);

    // 3. Levantar bloqueo grave restaura ficha a 'activo', restaura usuarios_equipos y permite volver a entrar
    await request(http())
      .post(`/api/v1/academias/${academiaId}/comunidad/denuncias/bloqueos/${bloqueoId}/levantar`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .expect(200);

    expect(await identidadSvc.estaBloqueadoGrave(entrenadorId)).toBe(false);
    const [fichaRestaurada] = await db.db
      .select({ estado: academiaPersonal.estado })
      .from(academiaPersonal)
      .where(eq(academiaPersonal.usuarioId, entrenadorId));
    expect(fichaRestaurada.estado).toBe('activo');
    const eqRestaurados = await db.db
      .select()
      .from(usuariosEquipos)
      .where(eq(usuariosEquipos.usuarioId, entrenadorId));
    expect(eqRestaurados.length).toBeGreaterThanOrEqual(1);

    const nuevaSes = await sesiones.crear(entrenadorId, 'academia', 'reactivado');
    expect(nuevaSes.token).toBeTruthy();
    tokenEntrenador = nuevaSes.token;
    const bloqueosActivos = await db.db
      .select()
      .from(comunidadBloqueosGraves)
      .where(eq(comunidadBloqueosGraves.id, bloqueoId));
    expect(bloqueosActivos[0].levantadoEn).not.toBeNull();
  });

  it('fusión de duplicados transfiere marcas foto_personas (#10) para que revocar permiso oculte fotos previas', async () => {
    const img = construirJpegConExif('GPS=5,5');
    // Crear ficha duplicada del niño 2 y marcarla en una foto
    const [dupPersona] = await db.db
      .insert(personas)
      .values({ academiaId, nombre: 'Mateo Gómez', estado: 'activo' })
      .returning({ id: personas.id });
    await db.db.insert(jugadores).values({
      equipoId,
      personaId: dupPersona.id,
      nombre: 'Mateo Gómez',
      dorsal: 77,
      activo: true,
    });
    await db.db.insert(acudientesContacto).values({
      personaId: dupPersona.id,
      usuarioId: padreDosHijosId,
      nombre: 'Acudiente',
      celular: '3000000077',
    });
    await autorizarFotoComunidad(tokenPadreDosHijos, dupPersona.id, true);

    const sub = await request(http())
      .post(
        `/api/v1/partidos/${partidoCerradoId}/fotos?jugadorId=${jugadorDosId}&personasIds=${dupPersona.id}`,
      )
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoDupId = (sub.body as { foto: { id: string } }).foto.id;

    // Fusionar dupPersona -> personaDosId
    const fus = await ninosSvc.fusionar(academiaId, personaDosId, dupPersona.id, directorId);
    expect(fus.tipo).toBe('fusionado');

    // Al revocar foto_comunidad en la ficha principal (personaDosId), la foto se oculta al instante
    await autorizarFotoComunidad(tokenPadreDosHijos, personaDosId, false);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoDupId}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(404);

    await autorizarFotoComunidad(tokenPadreDosHijos, personaDosId, true);
  });

  it('anonimización con dos niños marcados oculta para siempre (#2) y preserva denuncias y faltas del autor (#13)', async () => {
    const img = construirJpegConExif('GPS=7,7');
    await autorizarFotoComunidad(tokenPadreUno, personaUnoId, true);
    await autorizarFotoComunidad(tokenPadreDosHijos, personaDosId, true);

    // 1. Foto grupal con personaUno + personaDos (sin denuncias)
    const subGrupal = await request(http())
      .post(
        `/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId},${personaDosId}`,
      )
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoGrupalId = (subGrupal.body as { foto: { id: string } }).foto.id;

    // 2. Foto subida por padreDosHijos marcando a personaUno que fue denunciada y retirada (1 falta para padreDosHijos)
    const subConFalta = await request(http())
      .post(
        `/api/v1/partidos/${partidoCerradoId}/fotos?jugadorId=${jugadorTresId}&personasIds=${personaUnoId}`,
      )
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoFaltaId = (subConFalta.body as { foto: { id: string } }).foto.id;
    const denFalta = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoFaltaId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'mi_hijo_no_deberia_aparecer' })
      .expect(201);
    await request(http())
      .patch(
        `/api/v1/academias/${academiaId}/comunidad/denuncias/${(denFalta.body as { denunciaId: string }).denunciaId}`,
      )
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'retirar' })
      .expect(200);

    const faltasAntes = (await comunidadFotosSvc.reincidenciaDeUsuario(academiaId, padreDosHijosId))
      .retiradasCount;
    expect(faltasAntes).toBeGreaterThanOrEqual(1);

    // Anonimizar a personaUno
    const sol = await request(http())
      .post('/api/v1/familia/privacidad/solicitudes')
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({
        personaId: personaUnoId,
        tipo: 'supresion',
        motivo: 'Solicitamos supresión y anonimización completa del menor.',
      })
      .expect(201);
    const solId = (sol.body as { solicitud: { id: string } }).solicitud.id;

    await request(http())
      .patch(`/api/v1/academias/${academiaId}/privacidad/solicitudes/${solId}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({
        estado: 'atendida',
        respuesta: 'Datos del menor anonimizados y fotos retiradas.',
        anonimizarMenor: true,
      })
      .expect(200);

    // #2 La foto grupal (aunque tenía a personaDos marcado) queda retirada para siempre -> 404 para otra familia
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoGrupalId}`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .expect(404);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoGrupalId}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(404);

    // #13 Las denuncias y el conteo de faltas del autor (padreDosHijos) NO se perdieron tras anonimizar
    const faltasDespues = (
      await comunidadFotosSvc.reincidenciaDeUsuario(academiaId, padreDosHijosId)
    ).retiradasCount;
    expect(faltasDespues).toBe(faltasAntes);

    const denunciasRestantes = await db.db
      .select()
      .from(denunciasFoto)
      .where(eq(denunciasFoto.fotoId, fotoFaltaId));
    expect(denunciasRestantes.length).toBe(1);

    const marcasRestantes = await db.db
      .select()
      .from(fotoPersonas)
      .where(eq(fotoPersonas.personaId, personaUnoId));
    expect(marcasRestantes).toEqual([]);
  });
});
