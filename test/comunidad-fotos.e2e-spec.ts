import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { type ObjetoR2, R2Service } from '../src/almacenamiento';
import { AccesosJugadorService } from '../src/api/accesos-jugador.service';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academiaPersonal,
  academiaPersonalEquipos,
  academias,
  acudientesContacto,
  comunidadBloqueosGraves,
  denunciasFoto,
  equipos,
  fotoPersonas,
  fotos,
  jugadores,
  partidos,
  personas,
  usuarios,
} from '../src/db/schema';
import { NotificadorService } from '../src/facturacion/notificador.service';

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

/** Construye un JPEG válido con metadatos EXIF/GPS/dispositivo embebidos para verificar borrado. */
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

describe('Comunidad — Entrega 2: Fotos, autorización y denuncias (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let sesiones: SesionesService;
  let accesosJugador: AccesosJugadorService;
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
  let entrenadorId: string;
  let padreUnoId: string;
  let padreDosHijosId: string;
  let padreAjenoId: string;

  let personaUnoId: string;
  let jugadorUnoId: string;
  let jugadorDosId: string;
  let jugadorTresId: string;

  let tokenDirector: string;
  let tokenEntrenador: string;
  let tokenPadreUno: string;
  let tokenPadreDosHijos: string;
  let tokenPadreAjeno: string;
  let tokenJugadorUno: string;

  const usuariosCreados: string[] = [];

  const http = () => app.getHttpServer() as Server;

  const limpiar = async () => {
    await db.db.execute(sql`delete from academias where nombre like 'COMUNIDAD_FOTOS_E2E %'`);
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
    entrenadorId = await crearUsuario('Profe Carlos');
    padreUnoId = await crearUsuario('Mamá Sofía');
    padreDosHijosId = await crearUsuario('Papá Andrés');
    padreAjenoId = await crearUsuario('Papá Ajeno');

    // Director (todosLosEquipos: true, sin asignación explícita de entrenador al equipo)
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

    // Entrenador asignado al equipo (con equipos_editar pero SIN ninos_editar)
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

    // 3 niños en 2015 Azul: personaUno (de padreUno), personaDos y personaTres (ambos de padreDosHijos)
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

    const n1 = await crearNino('Juan', 10, padreUnoId);
    personaUnoId = n1.personaId;
    jugadorUnoId = n1.jugadorId;

    const n2 = await crearNino('Mateo', 7, padreDosHijosId);
    jugadorDosId = n2.jugadorId;

    const n3 = await crearNino('Lucas', 9, padreDosHijosId);
    jugadorTresId = n3.jugadorId;

    // 2 partidos: uno pendiente (no permite fotos) y uno cerrado (sí permite)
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
    tokenEntrenador = (await sesiones.crear(entrenadorId, 'academia', 'test')).token;
    tokenPadreUno = (await sesiones.crear(padreUnoId, 'familia', 'test')).token;
    tokenPadreDosHijos = (await sesiones.crear(padreDosHijosId, 'familia', 'test')).token;
    tokenPadreAjeno = (await sesiones.crear(padreAjenoId, 'familia', 'test')).token;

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

  it('impide subir fotos en partido pendiente, por director de academia o por familia ajena', async () => {
    const img = construirJpegConExif('GPS=4.7110,-74.0721');

    // Partido pendiente -> 400
    await request(http())
      .post(`/api/v1/partidos/${partidoPendienteId}/fotos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(400);

    // Director (Academia sin asignación de entrenador al equipo) -> 403
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(403);

    // Familia ajena al equipo -> 403
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenPadreAjeno}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(403);
  });

  it('exige autorización foto_comunidad al subir, borra EXIF/GPS en servidor y oculta al revocar', async () => {
    const imgConExif = construirJpegConExif('GPS=4.7110,-74.0721');

    // Sin foto_comunidad para personaUno -> 400
    const sinAut = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?personasIds=${personaUnoId}`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .set('Content-Type', 'image/jpeg')
      .send(imgConExif)
      .expect(400);
    expect(String((sinAut.body as { message: string }).message)).toContain('Juan');

    // Padre otorga foto_comunidad
    const autRes = await request(http())
      .put('/api/v1/familia/autorizaciones/foto-comunidad')
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ personaId: personaUnoId, autorizado: true })
      .expect(200);
    expect((autRes.body as { hijos: { autorizado: boolean }[] }).hijos[0].autorizado).toBe(true);

    // Ahora sí puede subir (enlaza automáticamente a su único hijo en el equipo)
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
          subidaPorRol: string;
        };
      }
    ).foto;
    expect(fotoCreada.jugadorId).toBe(jugadorUnoId);
    expect(fotoCreada.subidaPorNombre).toBe('Mamá Sofía');
    expect(fotoCreada.subidaPorRol).toBe('familia');

    // Verificar en binario devuelto y en R2 que se eliminaron EXIF/GPS/dispositivo
    const binAdulto = await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(200);
    const bytesTexto = (binAdulto.body as Buffer).toString('latin1');
    expect(bytesTexto).not.toContain('Exif');
    expect(bytesTexto).not.toContain('iPhone');
    expect(bytesTexto).not.toContain('4.7110');

    // Niño ve la foto y puede descargarla desde /api/v1/jugador
    const listaJugador = await request(http())
      .get(`/api/v1/jugador/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .expect(200);
    expect((listaJugador.body as { fotos: { id: string }[] }).fotos.map((f) => f.id)).toContain(
      fotoCreada.id,
    );
    await request(http())
      .get(`/api/v1/jugador/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .expect(200);

    // Revocar foto_comunidad -> oculta de inmediato en todos los lugares
    await request(http())
      .put('/api/v1/familia/autorizaciones/foto-comunidad')
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ personaId: personaUnoId, autorizado: false })
      .expect(200);

    const trasRevocar = await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(200);
    expect((trasRevocar.body as { fotos: { id: string }[] }).fotos.map((f) => f.id)).not.toContain(
      fotoCreada.id,
    );
    await request(http())
      .get(`/api/v1/comunidad/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(404);
    await request(http())
      .get(`/api/v1/jugador/fotos/${fotoCreada.id}`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .expect(404);

    // Volver a autorizar para continuar las pruebas
    await request(http())
      .put('/api/v1/familia/autorizaciones/foto-comunidad')
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ personaId: personaUnoId, autorizado: true })
      .expect(200);
  });

  it('exige elegir hijo si el papá tiene dos en el equipo, y deja jugadorId nulo para el entrenador', async () => {
    const img = construirJpegConExif('GPS=1,2');

    // Padre con 2 hijos en el equipo sin indicar jugadorId -> 400
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(400);

    // Con jugadorId válido de uno de sus hijos -> 201
    const okPadre = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?jugadorId=${jugadorDosId}`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    expect((okPadre.body as { foto: { jugadorId: string } }).foto.jugadorId).toBe(jugadorDosId);

    // Entrenador sube sin jugadorId -> jugadorId === null
    const okEntrenador = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fEnt = (
      okEntrenador.body as { foto: { id: string; jugadorId: string | null; subidaPorRol: string } }
    ).foto;
    expect(fEnt.jugadorId).toBeNull();
    expect(fEnt.subidaPorRol).toBe('entrenador');

    // Reacciones sobre fotos: adulto (entrenador) y niño (/jugador), cambiar y quitar
    const r1 = await request(http())
      .put(`/api/v1/comunidad/fotos/${fEnt.id}/reaccion`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .send({ tipo: 'aplauso' })
      .expect(200);
    expect(r1.body).toEqual({ miReaccion: 'aplauso' });

    const r2 = await request(http())
      .put(`/api/v1/comunidad/fotos/${fEnt.id}/reaccion`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .send({ tipo: 'corazon' })
      .expect(200);
    expect(r2.body).toEqual({ miReaccion: 'corazon' });

    const rNino = await request(http())
      .put(`/api/v1/jugador/fotos/${fEnt.id}/reaccion`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .send({ tipo: 'balon' })
      .expect(200);
    expect(rNino.body).toEqual({ miReaccion: 'balon' });

    // Integración con el muro de Entrega 1: la publicación del partido trae las fotos visibles y miReaccion
    const muroStaff = await request(http())
      .get(`/api/v1/equipos/${equipoId}/muro`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(200);
    const pubPartido = (
      muroStaff.body as {
        publicaciones: { tipo: string; fotos: { id: string; miReaccion: string | null }[] }[];
      }
    ).publicaciones.find((p) => p.tipo === 'partido');
    expect(pubPartido).toBeDefined();
    const fotoEnMuro = pubPartido?.fotos.find((f) => f.id === fEnt.id);
    expect(fotoEnMuro?.miReaccion).toBe('corazon');

    // Quitar reacción del niño -> miReaccion vuelve a null
    await request(http())
      .put(`/api/v1/jugador/fotos/${fEnt.id}/reaccion`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .send({ tipo: null })
      .expect(200);
    const listaNinoTrasQuitar = await request(http())
      .get(`/api/v1/jugador/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .expect(200);
    const fotoNino = (
      listaNinoTrasQuitar.body as { fotos: { id: string; miReaccion: string | null }[] }
    ).fotos.find((f) => f.id === fEnt.id);
    expect(fotoNino?.miReaccion).toBeNull();
  });

  it('denuncia oculta al instante, solo la academia modera, aplica reincidencia (1ª, 2ª = 30d) y conserva evidencia', async () => {
    const img = construirJpegConExif('GPS=3,4');
    const subirFotoPadreDos = async () => {
      const res = await request(http())
        .post(`/api/v1/partidos/${partidoCerradoId}/fotos?jugadorId=${jugadorTresId}`)
        .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
        .set('Content-Type', 'image/jpeg')
        .send(img)
        .expect(201);
      return (res.body as { foto: { id: string } }).foto.id;
    };

    const foto1 = await subirFotoPadreDos();
    avisosUsuarios.length = 0;

    // El niño denuncia la foto desde /api/v1/jugador -> se oculta de inmediato
    const den1 = await request(http())
      .post(`/api/v1/jugador/fotos/${foto1}/denunciar`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .send({ motivo: 'inadecuada', detalle: 'Foto borrosa e incómoda' })
      .expect(201);
    const denuncia1Id = (den1.body as { denunciaId: string }).denunciaId;

    // Desaparece de inmediato para todos
    await request(http())
      .get(`/api/v1/comunidad/fotos/${foto1}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(404);
    await request(http())
      .get(`/api/v1/jugador/fotos/${foto1}`)
      .set('Authorization', `Bearer ${tokenJugadorUno}`)
      .expect(404);

    // Entrenador y familia NO pueden entrar a la bandeja de denuncias -> 403
    await request(http())
      .get(`/api/v1/academias/${academiaId}/comunidad/denuncias`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(403);
    await request(http())
      .get(`/api/v1/academias/${academiaId}/comunidad/denuncias`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .expect(403);

    // Academia sí ve la denuncia (incluyendo quién denunció) y puede ver el binario en revisión
    const bandeja = await request(http())
      .get(`/api/v1/academias/${academiaId}/comunidad/denuncias?estado=pendiente`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .expect(200);
    const listaDen = (
      bandeja.body as {
        denuncias: { id: string; denunciadaPorNombre: string; denunciadaPorTipo: string }[];
      }
    ).denuncias;
    const encontrada = listaDen.find((d) => d.id === denuncia1Id);
    expect(encontrada?.denunciadaPorTipo).toBe('jugador');
    expect(encontrada?.denunciadaPorNombre).toBe('Juan');

    await request(http())
      .get(`/api/v1/academias/${academiaId}/comunidad/denuncias/${denuncia1Id}/foto`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .expect(200);

    // Academia decide RESTAURAR -> vuelve a ser visible
    await request(http())
      .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${denuncia1Id}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'restaurar', nota: 'No infringe normas' })
      .expect(200);
    await request(http())
      .get(`/api/v1/comunidad/fotos/${foto1}`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(200);

    // 1.ª RETIRADA: llamado de atención (sigue pudiendo subir; nunca revela denunciante)
    const den2 = await request(http())
      .post(`/api/v1/comunidad/fotos/${foto1}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'ofensiva' })
      .expect(201);
    const resRet1 = await request(http())
      .patch(
        `/api/v1/academias/${academiaId}/comunidad/denuncias/${(den2.body as { denunciaId: string }).denunciaId}`,
      )
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'retirar', nota: 'Contenido impropio' })
      .expect(200);

    expect(
      (resRet1.body as { reincidenciaAutor: { nivel: number }; evidenciaHasta: string | null })
        .reincidenciaAutor.nivel,
    ).toBe(1);
    expect((resRet1.body as { evidenciaHasta: string | null }).evidenciaHasta).not.toBeNull();
    // El aviso al autor no incluye nunca quién denunció ("Mamá Sofía")
    const ultimoAviso = avisosUsuarios[avisosUsuarios.length - 1];
    expect(ultimoAviso.usuarioIds).toEqual([padreDosHijosId]);
    expect(ultimoAviso.texto).not.toContain('Mamá Sofía');
    // La evidencia sigue guardada en R2
    const [filaFoto1] = await db.db
      .select({ claveR2: fotos.claveR2, estado: fotos.estado })
      .from(fotos)
      .where(eq(fotos.id, foto1));
    expect(filaFoto1.estado).toBe('retirada');
    expect(r2Mock.objetos.has(filaFoto1.claveR2)).toBe(true);

    // 2.ª RETIRADA -> 30 días suspendido para subir fotos
    const foto2 = await subirFotoPadreDos();
    const den3 = await request(http())
      .post(`/api/v1/comunidad/fotos/${foto2}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'inadecuada' })
      .expect(201);
    const resRet2 = await request(http())
      .patch(
        `/api/v1/academias/${academiaId}/comunidad/denuncias/${(den3.body as { denunciaId: string }).denunciaId}`,
      )
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'retirar' })
      .expect(200);
    expect((resRet2.body as { reincidenciaAutor: { nivel: number } }).reincidenciaAutor.nivel).toBe(
      2,
    );

    // Ahora padreDosHijos ya NO puede subir fotos (403)
    await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos?jugadorId=${jugadorTresId}`)
      .set('Authorization', `Bearer ${tokenPadreDosHijos}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(403);
  });

  it('caso grave bloquea cuenta y sesiones al instante, impide restaurar y avisa a Yako', async () => {
    const img = construirJpegConExif('GPS=9,9');
    const sub = await request(http())
      .post(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .set('Content-Type', 'image/jpeg')
      .send(img)
      .expect(201);
    const fotoGraveId = (sub.body as { foto: { id: string } }).foto.id;
    avisosYako.length = 0;

    const denGrave = await request(http())
      .post(`/api/v1/comunidad/fotos/${fotoGraveId}/denunciar`)
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .send({ motivo: 'caso_grave', detalle: 'Contenido riesgoso para menores' })
      .expect(201);

    const cuerpoGrave = denGrave.body as {
      denunciaId: string;
      fotoEstado: string;
      esCasoGrave: boolean;
    };
    expect(cuerpoGrave.esCasoGrave).toBe(true);
    expect(cuerpoGrave.fotoEstado).toBe('retirada');
    expect(avisosYako.length).toBeGreaterThanOrEqual(1);

    // La sesión del autor fue revocada al instante -> 401
    await request(http())
      .get(`/api/v1/partidos/${partidoCerradoId}/fotos`)
      .set('Authorization', `Bearer ${tokenEntrenador}`)
      .expect(401);

    // No puede crear nueva sesión mientras tenga bloqueo grave activo
    await expect(sesiones.crear(entrenadorId, 'academia', 'otro')).rejects.toThrow(/bloqueada/i);

    // La academia NO puede restaurar un caso grave -> 403
    await request(http())
      .patch(`/api/v1/academias/${academiaId}/comunidad/denuncias/${cuerpoGrave.denunciaId}`)
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ accion: 'restaurar' })
      .expect(403);

    const bloqueos = await db.db
      .select()
      .from(comunidadBloqueosGraves)
      .where(eq(comunidadBloqueosGraves.usuarioId, entrenadorId));
    expect(bloqueos.length).toBeGreaterThanOrEqual(1);
  });

  it('exportación Ley 1581 incluye fotos y denuncias; anonimización limpia marcas y fotos individuales', async () => {
    const exp = await request(http())
      .get('/api/v1/familia/datos/exportar')
      .set('Authorization', `Bearer ${tokenPadreUno}`)
      .expect(200);

    const cuerpoExp = exp.body as {
      hijos: { personaId: string; fotosComunidad: unknown[]; denunciasFoto: unknown[] }[];
      fotosComunidadSubidas: unknown[];
      denunciasFotoRealizadas: unknown[];
    };
    const hijoUno = cuerpoExp.hijos.find((h) => h.personaId === personaUnoId);
    expect(hijoUno?.fotosComunidad.length).toBeGreaterThanOrEqual(1);
    expect(hijoUno?.denunciasFoto.length).toBeGreaterThanOrEqual(1);
    expect(cuerpoExp.fotosComunidadSubidas.length).toBeGreaterThanOrEqual(1);
    expect(cuerpoExp.denunciasFotoRealizadas.length).toBeGreaterThanOrEqual(1);

    // Radicar solicitud de supresión y anonimizar a personaUno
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
        respuesta: 'Datos del menor anonimizados y fotos individuales eliminadas.',
        anonimizarMenor: true,
      })
      .expect(200);

    const marcasRestantes = await db.db
      .select()
      .from(fotoPersonas)
      .where(eq(fotoPersonas.personaId, personaUnoId));
    expect(marcasRestantes).toEqual([]);

    const denunciasConPersona = await db.db
      .select()
      .from(denunciasFoto)
      .where(eq(denunciasFoto.personaId, personaUnoId));
    expect(denunciasConPersona).toEqual([]);
  });
});
