import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { type ObjetoR2, R2Service } from '../src/almacenamiento';
import { AccesoService } from '../src/api/acceso.service';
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
  identidadesUsuario,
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
  fallarEliminar = false;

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

  eliminar(clave: string): Promise<boolean> {
    if (this.fallarEliminar) return Promise.resolve(false);
    this.objetos.delete(clave);
    return Promise.resolve(true);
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
  let accesoSvc: AccesoService;
  let comunidadFotosSvc: ComunidadFotosService;
  let ninosSvc: NinosService;
  const r2Mock = new R2MemoriaMock();

  const avisosYako: string[] = [];
  const avisosUsuarios: { usuarioIds: readonly string[]; texto: string }[] = [];

  const notificadorMock = {
    avisarEquipoYako: (texto: string) => {
      avisosYako.push(texto);
      return Promise.resolve(true);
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

  const SECRETO_YAKO_TEST = 'secreto-yako-admin-test-32-chars!!';
  let secretoYakoPrevio: string | undefined;

  beforeAll(async () => {
    secretoYakoPrevio = process.env.YAKO_ADMIN_SECRETO;
    process.env.YAKO_ADMIN_SECRETO = SECRETO_YAKO_TEST;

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
    accesoSvc = mod.get(AccesoService);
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
    if (secretoYakoPrevio === undefined) delete process.env.YAKO_ADMIN_SECRETO;
    else process.env.YAKO_ADMIN_SECRETO = secretoYakoPrevio;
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

    // Sin foto_comunidad para personaUno -> 400 (ante familia usa nombre corto, nunca apellido completo)
    const sinAut = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(imgConExif)
      .expect(400);
    const msgSinAut = String((sinAut.body as { message: string }).message);
    expect(msgSinAut).toContain('Juan P.');
    expect(msgSinAut).not.toContain('Pérez');

    // Padre otorga foto_comunidad
    await autorizarFotoComunidad(tokenPadreUno, personaUnoId, true);

    // Familia intenta marcar a un niño SIN muro_equipo -> 400 sin filtrar su nombre completo
    const sinMuroMarcado = await request(http())
      .post(
        `/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId},${personaSinMuroId}`,
      )
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(imgConExif)
      .expect(400);
    const msgSinMuro = String((sinMuroMarcado.body as { message: string }).message);
    expect(msgSinMuro).not.toContain('Sofía');
    expect(msgSinMuro).not.toContain('Ruiz');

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
          subidaPorNombre: string;
          personasMarcadas: { nombre: string }[];
        };
      }
    ).foto;
    expect(fotoCreada.jugadorId).toBe(jugadorUnoId);
    // Ante familias se devuelve nombre corto ("Juan P.") y nunca el nombre personal del adulto
    expect(fotoCreada.personasMarcadas[0].nombre).toBe('Juan P.');
    expect(fotoCreada.subidaPorNombre).toBe('Familia de Juan P.');

    // Vista jugador devuelve URL válida `/api/v1/jugador/fotos/:id` y oculta nombre del adulto
    const vistaJugador = await request(http())
      .get(`/api/v1/jugador/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .expect(200);
    const fotoEnJugador = (
      vistaJugador.body as {
        fotos: { id: string; url: string; subidaPorNombre: string }[];
      }
    ).fotos.find((f) => f.id === fotoCreada.id);
    expect(fotoEnJugador?.url).toBe(`/api/v1/jugador/fotos/${fotoCreada.id}`);
    expect(fotoEnJugador?.subidaPorNombre).toBe('Familia de Juan P.');
    await request(http())
      .get(fotoEnJugador!.url)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .expect(200);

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

    // Apagar muro_equipo también oculta de inmediato la foto del menor aunque foto_comunidad siga activa
    await autorizarMuro(tokenPadreUno, personaUnoId, false);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .expect(404);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(404);
    const listaSinMuroHijo = await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .expect(200);
    expect(
      (listaSinMuroHijo.body as { fotos: { id: string }[] }).fotos.some(
        (f) => f.id === fotoCreada.id,
      ),
    ).toBe(false);

    // La excepción es lo suyo: con el muro apagado, su familia y él siguen viendo su foto
    for (const [ruta, token] of [
      ['', tokenPadreUno],
      ['/jugador', tokenJugadorUno],
    ]) {
      const base = ruta === '' ? '/api/v1/comunidad/fotos' : '/api/v1/jugador/fotos';
      const propia = await request(http())
        .get(`/api/v1${ruta}/partidos/${partidoCerradoId}/fotos`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect((propia.body as { fotos: { id: string }[] }).fotos.map((f) => f.id)).toEqual([
        fotoCreada.id,
      ]);
      await request(http())
        .get(`${base}/${fotoCreada.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(http())
        .put(`${base}/${fotoCreada.id}/reaccion`)
        .set('Authorization', `Bearer ${token}`)
        .send({ tipo: 'corazon' })
        .expect(200);
    }
    // Pero no pueden subir, y sin permiso de fotos tampoco la ve su familia
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(imgConExif)
      .expect(403);
    await autorizarFotoComunidad(tokenPadreUno, personaUnoId, false);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .expect(404);
    await autorizarFotoComunidad(tokenPadreUno, personaUnoId, true);

    // Si en la foto sale otro niño que apagó el muro, la excepción no aplica
    await db.db.insert(fotoPersonas).values({ fotoId: fotoCreada.id, personaId: personaSinMuroId });
    await autorizarFotoComunidad(tokenPadreSinMuro, personaSinMuroId, true);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .expect(404);
    await autorizarFotoComunidad(tokenPadreSinMuro, personaSinMuroId, false);
    await db.db
      .delete(fotoPersonas)
      .where(
        and(eq(fotoPersonas.fotoId, fotoCreada.id), eq(fotoPersonas.personaId, personaSinMuroId)),
      );

    // Volver a activar muro_equipo restaura la visibilidad
    await autorizarMuro(tokenPadreUno, personaUnoId, true);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .expect(200);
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
        publicaciones: { tipo: string; fotos: { id: string }[] }[];
      }
    ).publicaciones.find((p) => p.tipo === 'partido');
    expect(pubPartido?.fotos.find((f) => f.id === fEnt.id)).toMatchObject({
      miReaccion: 'corazon',
      conteo: { corazon: 1, balon: 1 },
    });

    // Academia en solo_lectura (#18): GET reporta puedeSubir=false y POST devuelve 403
    await db.db
      .insert(cuentasAcademia)
      .values({ academiaId, estado: 'solo_lectura' })
      .onConflictDoUpdate({
        target: cuentasAcademia.academiaId,
        set: { estado: 'solo_lectura' },
      });

    const getSoloLecturaEnt = await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(200);
    expect((getSoloLecturaEnt.body as { puedeSubir: boolean }).puedeSubir).toBe(false);
    expect(
      String((getSoloLecturaEnt.body as { motivoNoPuedeSubir: string }).motivoNoPuedeSubir),
    ).toMatch(/solo lectura/i);

    const getSoloLecturaFam = await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .expect(200);
    expect((getSoloLecturaFam.body as { puedeSubir: boolean }).puedeSubir).toBe(false);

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

  it('las listas de partidos cuentan las mismas fotos que cada quien ve en la galería', async () => {
    const [otro] = await db.db
      .insert(partidos)
      .values({
        equipoId,
        rival: 'Sin Fotos FC',
        fecha: '2026-12-19',
        estado: 'cerrado',
        cantidadTiempos: 2,
        minutosPorTiempo: 25,
        creadoPor: entrenadorId,
      })
      .returning({ id: partidos.id });
    const enGaleria = async (token: string, ruta: string) => {
      const res = await request(http())
        .get(`/api/v1${ruta}/${partidoCerradoId}/fotos`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return (res.body as { fotos: unknown[] }).fotos.length;
    };
    const enLista = async (token: string, ruta: string) => {
      const res = await request(http())
        .get(`/api/v1${ruta}?temporada=2026`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const { jugados } = res.body as { jugados: { id: string; fotos?: number }[] };
      const de = (id: string) => jugados.find((p) => p.id === id);
      expect(de(otro.id)).toBeDefined();
      return { con: de(partidoCerradoId)?.fotos, sin: de(otro.id)?.fotos };
    };
    const caras = [
      ['staff', tokenEntrenador, `/equipos/${equipoId}/partidos`, '/partidos'],
      ['director', tokenDirector, `/equipos/${equipoId}/partidos`, '/partidos'],
      ['uno', tokenPadreUno, `/familia/hijos/${personaUnoId}/partidos`, '/partidos'],
      ['dos', tokenPadreDosHijos, `/familia/hijos/${personaDosId}/partidos`, '/partidos'],
      ['sinMuro', tokenPadreSinMuro, `/familia/hijos/${personaSinMuroId}/partidos`, '/partidos'],
      ['nino', tokenJugadorUno, '/jugador/partidos', '/jugador/partidos'],
    ] as const;
    const contar = async () => {
      const conteo: Record<string, number> = {};
      for (const [quien, token, lista, galeria] of caras) {
        const n = await enGaleria(token, galeria);
        expect({ quien, ...(await enLista(token, lista)) }).toEqual({ quien, con: n, sin: 0 });
        conteo[quien] = n;
      }
      return conteo;
    };

    await autorizarFotoComunidad(tokenPadreUno, personaUnoId, true);
    const base = await contar();
    expect(base.staff).toBeGreaterThan(1);
    expect(base.sinMuro).toBe(0);
    // Un enlace temporal ve los partidos, pero no entra a las fotos.
    expect(await enLista(tokenInvitadoTemp, `/equipos/${equipoId}/partidos`)).toEqual({
      con: undefined,
      sin: undefined,
    });

    const nueva = async (jugadorId: string | null, subidaPor: string, personaId: string) => {
      const [foto] = await db.db
        .insert(fotos)
        .values({
          academiaId,
          equipoId,
          partidoId: partidoCerradoId,
          jugadorId,
          subidaPor,
          claveR2: `prueba/${Math.random()}`,
          mimeType: 'image/jpeg',
        })
        .returning({ id: fotos.id });
      await db.db.insert(fotoPersonas).values({ fotoId: foto.id, personaId });
      return foto.id;
    };
    const deUno = await nueva(jugadorUnoId, padreUnoId, personaUnoId);
    await nueva(null, entrenadorId, personaDosId);
    expect(await contar()).toMatchObject({ staff: base.staff + 2, uno: base.uno + 2 });

    // Con el muro apagado, los demás dejan de verla y su familia y el niño ven solo la suya.
    await autorizarMuro(tokenPadreUno, personaUnoId, false);
    const apagado = await contar();
    expect(apagado.staff).toBeLessThan(base.staff + 2);
    expect(apagado.uno).toBeGreaterThan(0);
    expect(apagado.uno).toBe(apagado.nino);
    await autorizarMuro(tokenPadreUno, personaUnoId, true);

    // Con dos hijos basta uno autorizado, como en la galería.
    await autorizarMuro(tokenPadreDosHijos, personaDosId, false);
    await contar();
    await autorizarMuro(tokenPadreDosHijos, personaDosId, true);

    // Sin permiso de fotos, o denunciada, no la cuenta nadie.
    await autorizarFotoComunidad(tokenPadreDosHijos, personaDosId, false);
    expect((await contar()).staff).toBeLessThan(base.staff + 2);
    await autorizarFotoComunidad(tokenPadreDosHijos, personaDosId, true);
    await db.db.update(fotos).set({ estado: 'en_revision' }).where(eq(fotos.id, deUno));
    expect((await contar()).staff).toBe(base.staff + 1);
    await db.db.delete(partidos).where(eq(partidos.id, otro.id));
    await db.db.delete(fotos).where(eq(fotos.id, deUno));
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

    // #9 Purga diaria: si R2 falla al eliminar, NO marca evidencia_purgada_en y reintenta luego
    const [filaMix] = await db.db
      .select({ claveR2: fotos.claveR2 })
      .from(fotos)
      .where(eq(fotos.id, fotoMixId));
    expect(r2Mock.objetos.has(filaMix.claveR2)).toBe(true);

    await db.db
      .update(fotos)
      .set({ evidenciaHasta: new Date('2020-01-01T00:00:00Z') })
      .where(eq(fotos.id, fotoMixId));

    r2Mock.fallarEliminar = true;
    const purgadasFallo = await comunidadFotosSvc.purgarEvidenciasVencidas();
    expect(purgadasFallo).toBe(0);
    expect(r2Mock.objetos.has(filaMix.claveR2)).toBe(true);
    r2Mock.fallarEliminar = false;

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

  it('caso grave confirmado bloquea sesiones, enlaces, bot y acceso sin tocar fichas ajenas/revocadas, y retirar grave no bloquea cuenta', async () => {
    const img = construirJpegConExif('GPS=9,9');

    // Crear dos academias ajenas donde el entrenador tenía fichas `pendiente` y `suspendido`
    // (ni bloquear ni levantar en academiaId debe alterarlas ni reactivarlas)
    const [acadB] = await db.db
      .insert(academias)
      .values({ nombre: 'COMUNIDAD_FOTOS_E2E Academia B' })
      .returning({ id: academias.id });
    const [acadC] = await db.db
      .insert(academias)
      .values({ nombre: 'COMUNIDAD_FOTOS_E2E Academia C' })
      .returning({ id: academias.id });
    const [fichaPendienteB] = await db.db
      .insert(academiaPersonal)
      .values({
        academiaId: acadB.id,
        usuarioId: entrenadorId,
        nombre: 'Entrenador Equipo',
        rolBase: 'editor',
        estado: 'pendiente',
        todosLosEquipos: false,
        permisos: ['equipos_editar'],
      })
      .returning({ id: academiaPersonal.id });
    const [fichaSuspendidaC] = await db.db
      .insert(academiaPersonal)
      .values({
        academiaId: acadC.id,
        usuarioId: entrenadorId,
        nombre: 'Entrenador Equipo',
        rolBase: 'editor',
        estado: 'suspendido',
        todosLosEquipos: false,
        permisos: ['equipos_editar'],
      })
      .returning({ id: academiaPersonal.id });

    // Caso A: reporte `caso_grave` resuelto con `retirar` (sin escalar) -> retira con 365d sin bloquear cuenta
    // (lo sube padreUno para no consumir la 2.ª falta de reincidencia de entrenadorId)
    const subRetGrave = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoRetGraveId = (subRetGrave.body as { foto: { id: string } }).foto.id;
    const repRetGrave = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoRetGraveId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .send({ motivo: 'caso_grave', detalle: 'Falsa alarma grave pero foto inapropiada' })
      .expect(201);
    const resRetGrave = await request(http())
      .patch(
        `/api/v1/academias/${academiaId}/comunidad/denuncias/${(repRetGrave.body as { denunciaId: string }).denunciaId}`,
      )
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'retirar', nota: 'Se retira sin bloqueo de cuenta' })
      .expect(200);
    expect((resRetGrave.body as { bloqueoId: string | null }).bloqueoId).toBeNull();
    expect((resRetGrave.body as { esCasoGrave: boolean }).esCasoGrave).toBe(true);
    expect(await identidadSvc.estaBloqueadoGrave(padreUnoId)).toBe(false);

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

    // 2. Academia confirma `escalar_caso_grave` -> bloquea sesiones, invitados, acceso global y bot
    const esc = await request(http())
      .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${denunciaGraveId}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'escalar_caso_grave', nota: 'Confirmado para autoridades' })
      .expect(200);
    const bloqueoId = (esc.body as { bloqueoId: string }).bloqueoId;
    expect(bloqueoId).toBeTruthy();

    // Sesión normal revocada (401) + sesión de invitado revocada + enlace revocado + AccesoService vacío + bot bloqueado
    await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(401);
    expect(await sesiones.validar(sesInvEntrenador)).toBeNull();
    expect(await accesoSvc.academiasDe(entrenadorId)).toEqual([]);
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

    // La ficha pendiente en Academia B NO fue alterada a 'suspendido'
    const [fichaBDurante] = await db.db
      .select({ estado: academiaPersonal.estado })
      .from(academiaPersonal)
      .where(eq(academiaPersonal.id, fichaPendienteB.id));
    expect(fichaBDurante.estado).toBe('pendiente');

    // La bandeja de la academia y la vista de Yako exponen el `bloqueoId`
    const bandejaConBloqueo = await request(http())
      .get(`/api/v1/academias/${academiaId}/comunidad/denuncias`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .expect(200);
    const denConBloqueo = (
      bandejaConBloqueo.body as { denuncias: { id: string; bloqueoId: string | null }[] }
    ).denuncias.find((d) => d.id === denunciaGraveId);
    expect(denConBloqueo?.bloqueoId).toBe(bloqueoId);

    const casosYako = await request(http())
      .get('/api/v1/yako/comunidad/casos-graves')
      .set('x-yako-admin-secreto', SECRETO_YAKO_TEST)
      .expect(200);
    expect(
      (casosYako.body as { bloqueosActivos: { bloqueoId: string }[] }).bloqueosActivos.some(
        (b) => b.bloqueoId === bloqueoId,
      ),
    ).toBe(true);

    // Un admin de academia NO puede levantar bloqueos graves (sin secreto Yako -> 401; ruta antigua -> 404)
    await request(http())
      .post(`/api/v1/yako/comunidad/bloqueos/${bloqueoId}/levantar`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .expect(401);

    // 3. Solo Yako levanta el bloqueo: restaura únicamente la ficha propia y NUNCA toca las ajenas (`pendiente` / `suspendido`)
    await request(http())
      .post(`/api/v1/yako/comunidad/bloqueos/${bloqueoId}/levantar`)
      .set('x-yako-admin-secreto', SECRETO_YAKO_TEST)
      .expect(200);

    expect(await identidadSvc.estaBloqueadoGrave(entrenadorId)).toBe(false);
    const [fichaRestaurada] = await db.db
      .select({ estado: academiaPersonal.estado })
      .from(academiaPersonal)
      .where(
        and(
          eq(academiaPersonal.academiaId, academiaId),
          eq(academiaPersonal.usuarioId, entrenadorId),
        ),
      );
    expect(fichaRestaurada.estado).toBe('activo');
    const [fichaBDespues] = await db.db
      .select({ estado: academiaPersonal.estado })
      .from(academiaPersonal)
      .where(eq(academiaPersonal.id, fichaPendienteB.id));
    expect(fichaBDespues.estado).toBe('pendiente');
    const [fichaCDespues] = await db.db
      .select({ estado: academiaPersonal.estado })
      .from(academiaPersonal)
      .where(eq(academiaPersonal.id, fichaSuspendidaC.id));
    expect(fichaCDespues.estado).toBe('suspendido');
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

    // 4. Yako puede descartar un reporte `caso_grave` erróneo y restaurar la foto a visible
    const subFalsoGrave = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoFalsoGraveId = (subFalsoGrave.body as { foto: { id: string } }).foto.id;
    const repFalso = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoFalsoGraveId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .send({ motivo: 'caso_grave', detalle: 'Tocado por equivocación' })
      .expect(201);
    const denFalsoId = (repFalso.body as { denunciaId: string }).denunciaId;

    const descarte = await request(http())
      .post(`/api/v1/yako/comunidad/denuncias/${denFalsoId}/descartar-grave`)
      .set('x-yako-admin-secreto', SECRETO_YAKO_TEST)
      .send({ nota: 'Falsa alarma verificada por Yako' })
      .expect(200);
    expect(descarte.body).toEqual({
      denunciaId: denFalsoId,
      estado: 'restaurada',
      fotoEstado: 'visible',
    });
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoFalsoGraveId}`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .expect(200);

    // 5. Confirmar caso grave DESPUÉS de retirar una denuncia normal no falla con 500 (`evidencia_hasta` texto)
    //    y un entrenador legacy sin ficha en `academia_personal` conserva `usuarios_equipos` al levantar el bloqueo
    const [legacyUser] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Entrenador Legacy Sin Ficha' })
      .returning({ id: usuarios.id });
    usuariosCreados.push(legacyUser.id);
    await db.db.insert(usuariosEquipos).values({
      usuarioId: legacyUser.id,
      equipoId,
      rol: 'editor',
    });
    const tokenLegacy = (await sesiones.crear(legacyUser.id, 'academia', 'test')).token;

    const subLegacy = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?sinNinos=true`)
      .set('Authorization', `Bearer ${tokenLegacy}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoLegacyId = (subLegacy.body as { foto: { id: string } }).foto.id;

    const denLegacyNormal = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoLegacyId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'inadecuada' })
      .expect(201);
    const denLegacyGrave = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoLegacyId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .send({ motivo: 'caso_grave' })
      .expect(201);

    // Primero retirar la normal (escribe `evidencia_hasta` en BD)
    await request(http())
      .patch(
        `/api/v1/academias/${academiaId}/comunidad/denuncias/${(denLegacyNormal.body as { denunciaId: string }).denunciaId}`,
      )
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'retirar' })
      .expect(200);

    // Luego confirmar la grave paralela: antes daba 500 por `evidencia_hasta.getTime()`
    const escLegacy = await request(http())
      .patch(
        `/api/v1/academias/${academiaId}/comunidad/denuncias/${(denLegacyGrave.body as { denunciaId: string }).denunciaId}`,
      )
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'escalar_caso_grave', nota: 'Confirmado tras retiro normal' })
      .expect(200);
    const bloqueoLegacyId = (escLegacy.body as { bloqueoId: string }).bloqueoId;
    expect(bloqueoLegacyId).toBeTruthy();
    expect(await accesoSvc.academiasDe(legacyUser.id)).toEqual([]);
    expect(await identidadSvc.estaBloqueadoGrave(legacyUser.id)).toBe(true);

    // Yako levanta el bloqueo del entrenador legacy -> recupera su acceso y conserva `usuarios_equipos`
    await request(http())
      .post(`/api/v1/yako/comunidad/bloqueos/${bloqueoLegacyId}/levantar`)
      .set('x-yako-admin-secreto', SECRETO_YAKO_TEST)
      .expect(200);
    const academiasLegacyDespues = await accesoSvc.academiasDe(legacyUser.id);
    expect(academiasLegacyDespues.some((a) => a.academiaId === academiaId)).toBe(true);
  });

  it('con bloqueos en dos academias, cada uno devuelve su ficha al levantarse y el bloqueado no recibe avisos', async () => {
    const [profe] = await db.db
      .insert(usuarios)
      .values({ nombre: 'Profe Dos Academias' })
      .returning({ id: usuarios.id });
    usuariosCreados.push(profe.id);
    const canalUserId = `fotos-e2e-${profe.id}`;
    await db.db
      .insert(identidadesUsuario)
      .values({ usuarioId: profe.id, canal: 'telegram', canalUserId, chatId: canalUserId });
    const [otra] = await db.db
      .insert(academias)
      .values({ nombre: 'COMUNIDAD_FOTOS_E2E Academia D' })
      .returning({ id: academias.id });
    const [otroEquipo] = await db.db
      .insert(equipos)
      .values({ academiaId: otra.id, nombre: 'Otro' })
      .returning({ id: equipos.id });

    const bloqueos: { bloqueoId: string; fichaId: string; equipo: string }[] = [];
    for (const [ac, eqId] of [
      [academiaId, equipoId],
      [otra.id, otroEquipo.id],
    ]) {
      // Como lo deja un bloqueo: ficha suspendida, su asignación guardada y sin `usuarios_equipos`
      const [ficha] = await db.db
        .insert(academiaPersonal)
        .values({
          academiaId: ac,
          usuarioId: profe.id,
          nombre: 'Profe Dos Academias',
          estado: 'suspendido',
          rolBase: 'editor',
          permisos: ['equipos_ver', 'equipos_editar'],
        })
        .returning({ id: academiaPersonal.id });
      await db.db
        .insert(academiaPersonalEquipos)
        .values({ personalId: ficha.id, equipoId: eqId, rolEquipo: 'editor' });
      const [b] = await db.db
        .insert(comunidadBloqueosGraves)
        .values({
          usuarioId: profe.id,
          academiaId: ac,
          motivo: 'prueba',
          personalSuspendidoId: ficha.id,
        })
        .returning({ id: comunidadBloqueosGraves.id });
      bloqueos.push({ bloqueoId: b.id, fichaId: ficha.id, equipo: eqId });
    }

    for (const [i, b] of bloqueos.entries()) {
      await request(http())
        .post(`/api/v1/yako/comunidad/bloqueos/${b.bloqueoId}/levantar`)
        .set('x-yako-admin-secreto', SECRETO_YAKO_TEST)
        .expect(200);
      const [ficha] = await db.db
        .select({ estado: academiaPersonal.estado })
        .from(academiaPersonal)
        .where(eq(academiaPersonal.id, b.fichaId));
      expect(ficha.estado).toBe('activo');
      const roles = await db.db
        .select()
        .from(usuariosEquipos)
        .where(
          and(eq(usuariosEquipos.usuarioId, profe.id), eq(usuariosEquipos.equipoId, b.equipo)),
        );
      expect(roles).toHaveLength(1);

      // Tras levantar el primero queda el segundo: sin acceso (ni avisos) hasta que caiga
      const libre = i === bloqueos.length - 1;
      expect(await accesoSvc.academiasDe(profe.id)).toHaveLength(libre ? 2 : 0);
    }
  });

  it('fusión de duplicados transfiere marcas foto_personas y fotos.jugador_id (#10) para no perder fotos ni permisos', async () => {
    const img = construirJpegConExif('GPS=5,5');
    // Crear ficha duplicada del niño 2 en el mismo equipo y subir foto ligada a `dupJugador.id`
    const [dupPersona] = await db.db
      .insert(personas)
      .values({ academiaId, nombre: 'Mateo Gómez', estado: 'activo' })
      .returning({ id: personas.id });
    const [dupJugador] = await db.db
      .insert(jugadores)
      .values({
        equipoId,
        personaId: dupPersona.id,
        nombre: 'Mateo Gómez',
        dorsal: 77,
        activo: true,
      })
      .returning({ id: jugadores.id });
    await db.db.insert(acudientesContacto).values({
      personaId: dupPersona.id,
      usuarioId: padreDosHijosId,
      nombre: 'Acudiente',
      celular: '3000000077',
    });
    await autorizarMuro(tokenPadreDosHijos, dupPersona.id, true);
    await autorizarFotoComunidad(tokenPadreDosHijos, dupPersona.id, true);

    const sub = await request(http())
      .post(
        `/api/v1/partidos/${partidoCerradoId}/fotos?jugadorId=${dupJugador.id}&personasIds=${dupPersona.id}`,
      )
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoDupId = (sub.body as { foto: { id: string } }).foto.id;

    // Fusionar dupPersona -> personaDosId
    const fus = await ninosSvc.fusionar(academiaId, personaDosId, dupPersona.id, directorId);
    expect(fus.tipo).toBe('fusionado');

    // `fotos.jugador_id` migró de `dupJugador.id` a `jugadorDosId`
    const [fotoMigrada] = await db.db
      .select({ jugadorId: fotos.jugadorId })
      .from(fotos)
      .where(eq(fotos.id, fotoDupId));
    expect(fotoMigrada.jugadorId).toBe(jugadorDosId);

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

    // 3. Dos fotos con un reporte grave pendiente al anonimizar: se conservan como evidencia
    const reportar = async (motivos: [string, string][]) => {
      const sub = await request(http())
        .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
        .set('Authorization', `Bearer ${tokenPadreUno}`)
        .set('Content-Type', 'image/jpeg')
        .send(img)
        .expect(201);
      const id = (sub.body as { foto: { id: string } }).foto.id;
      const denuncias: string[] = [];
      for (const [token, motivo] of motivos) {
        const den = await request(http())
          .post(`/api/v1/comunidad/fotos/${id}/denunciar`)
          .set('Authorization', `Bearer ${token}`)
          .send({ motivo })
          .expect(201);
        denuncias.push((den.body as { denunciaId: string }).denunciaId);
      }
      const [{ claveR2 }] = await db.db
        .select({ claveR2: fotos.claveR2 })
        .from(fotos)
        .where(eq(fotos.id, id));
      return { claveR2, denuncias };
    };
    const soloGrave = await reportar([[tokenPadreDosHijos, 'caso_grave']]);
    const graveYNormal = await reportar([
      [tokenPadreDosHijos, 'caso_grave'],
      [tokenAdminEntrenador, 'otro'],
    ]);

    const faltasAntes = (await comunidadFotosSvc.reincidenciaDeUsuario(academiaId, padreDosHijosId))
      .retiradasCount;
    expect(faltasAntes).toBeGreaterThanOrEqual(1);

    // Anonimizar a personaUno simulando R2 caído: debe ocultar de inmediato sin perder `claveR2`
    const [filaGrupalAntes] = await db.db
      .select({ claveR2: fotos.claveR2 })
      .from(fotos)
      .where(eq(fotos.id, fotoGrupalId));
    expect(r2Mock.objetos.has(filaGrupalAntes.claveR2)).toBe(true);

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

    r2Mock.fallarEliminar = true;
    await request(http())
      .patch(`/api/v1/academias/${academiaId}/privacidad/solicitudes/${solId}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({
        estado: 'atendida',
        respuesta: 'Datos del menor anonimizados y fotos retiradas.',
        anonimizarMenor: true,
      })
      .expect(200);
    r2Mock.fallarEliminar = false;

    // #2 La foto grupal (aunque tenía a personaDos marcado) queda retirada para siempre -> 404 para otra familia
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoGrupalId}`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .expect(404);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoGrupalId}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(404);

    // Como R2 falló durante la anonimización, la fila conservó `claveR2` y la purga diaria completa el borrado
    const [filaGrupalPendiente] = await db.db
      .select({ claveR2: fotos.claveR2, evidenciaPurgadaEn: fotos.evidenciaPurgadaEn })
      .from(fotos)
      .where(eq(fotos.id, fotoGrupalId));
    expect(filaGrupalPendiente.claveR2).toBe(filaGrupalAntes.claveR2);
    expect(filaGrupalPendiente.evidenciaPurgadaEn).toBeNull();

    const purgadasPostAnon = await comunidadFotosSvc.purgarEvidenciasVencidas();
    expect(purgadasPostAnon).toBeGreaterThanOrEqual(1);
    expect(r2Mock.objetos.has(filaGrupalAntes.claveR2)).toBe(false);

    // Descartado el caso grave, la foto del niño anonimizado ya no es evidencia y también se borra
    const descartar = (id: string) =>
      request(http())
        .post(`/api/v1/yako/comunidad/denuncias/${id}/descartar-grave`)
        .set('x-yako-admin-secreto', SECRETO_YAKO_TEST)
        .send({})
        .expect(200);
    await descartar(soloGrave.denuncias[0]);
    await descartar(graveYNormal.denuncias[0]);
    await comunidadFotosSvc.purgarEvidenciasVencidas();
    expect(r2Mock.objetos.has(soloGrave.claveR2)).toBe(false);
    // Esta espera a que la academia cierre la otra denuncia
    expect(r2Mock.objetos.has(graveYNormal.claveR2)).toBe(true);
    await request(http())
      .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${graveYNormal.denuncias[1]}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'restaurar' })
      .expect(200);
    await comunidadFotosSvc.purgarEvidenciasVencidas();
    expect(r2Mock.objetos.has(graveYNormal.claveR2)).toBe(false);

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
