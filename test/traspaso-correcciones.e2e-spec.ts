import { randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { type ObjetoR2, R2Service } from '../src/almacenamiento';
import { SesionesService } from '../src/api/sesiones.service';
import { AppModule } from '../src/app.module';
import { DbService } from '../src/db/db.service';
import {
  academiaPersonal,
  academias,
  acudientesContacto,
  adminCambios,
  equipos,
  eventos,
  familiasEquipo,
  fotos,
  jugadores,
  pagosFamilia,
  partidos,
  personas,
  planesNino,
  superadmins,
  traspasosNinos,
  usuarios,
} from '../src/db/schema';
import { AmbitoService, type DatosAmbito } from '../src/estadisticas/ambito';
import { hoyLocal } from '../src/partidos/fechas';
import { PERMISOS_MODULO } from '../src/personal/permisos';
import { VERSION_TERMINOS_USO } from '../src/privacidad/reglas-privacidad';
import { RetencionService } from '../src/retencion/retencion.service';

type Metodo = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** La academia recibe un equipo de familias, y Yako revisa las fotos que ahí se denuncian. */
describe('Paso de un equipo de familias a una academia (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let academiaId = '';
  const hoy = hoyLocal();
  const archivos = new Map<string, ObjetoR2>();
  const quien = () => ({ id: '', token: '' });
  const papa = quien(); // creó Tucanes, papá de Jacob
  const diana = quien(); // mamá de Tomás
  const otro = quien(); // papá de otro niño de la academia
  const directora = quien();
  const yako = quien();
  type Quien = typeof papa;

  const pedir = (p: Quien, metodo: Metodo, ruta: string, cuerpo?: object) =>
    request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${p.token}`)
      .send(cuerpo);
  const cuerpoDe = async <T>(p: request.Test, estado = 200) => (await p.expect(estado)).body as T;

  const escenario = async () => {
    const { id } = await cuerpoDe<{ id: string }>(
      pedir(papa, 'post', '/familias/equipos', {
        equipo: 'Tucanes',
        tiempos: 2,
        minutos: 20,
        nino: 'Jacob Mora',
        dorsal: 10,
        terminos: VERSION_TERMINOS_USO,
      }),
      201,
    );
    const { codigo } = await cuerpoDe<{ codigo: string }>(
      pedir(papa, 'get', `/familias/equipos/${id}/codigo`),
    );
    const { id: tomas } = await cuerpoDe<{ id: string }>(
      pedir(papa, 'post', `/familias/equipos/${id}/ninos`, { nombre: 'Tomás', dorsal: 7 }),
      201,
    );
    const { id: solicitud } = await cuerpoDe<{ id: string }>(
      pedir(diana, 'post', '/familias/solicitudes', {
        codigo,
        plan: 'jugador',
        jugadorId: tomas,
        nino: 'Tomás Herrera',
        dorsal: 7,
        autorizaDatos: true,
        mostrarAlEquipo: true,
        terminos: VERSION_TERMINOS_USO,
      }),
      201,
    );
    await pedir(papa, 'post', `/familias/equipos/${id}/solicitudes/${solicitud}/confirmar`).expect(
      204,
    );
    const fichas = await db.db.select().from(jugadores).where(eq(jugadores.equipoId, id));
    const jacob = fichas.find((f) => f.nombre === 'Jacob Mora')!;
    await db.db
      .update(planesNino)
      .set({ plan: 'jugador', vigenteHasta: '2099-12-31' })
      .where(eq(planesNino.personaId, jacob.personaId!));

    return { id, jacob: jacob.id, personaJacob: jacob.personaId!, tomas };
  };
  const golDe = (partidoId: string, jugadorId: string) =>
    pedir(papa, 'post', `/partidos/${partidoId}/vivo/eventos`, {
      id: randomUUID(),
      tipo: 'gol',
      equipoOrigen: 'propio',
      jugadorId,
    }).expect(200);
  const cerrar = (partidoId: string, propio: number) =>
    pedir(papa, 'post', `/partidos/${partidoId}/vivo/cerrar`, { propio, rival: 0 }).expect(200);
  const jugar = async (e: { id: string; jacob: string }, rival = 'Halcones') => {
    const { id } = await cuerpoDe<{ id: string }>(
      pedir(papa, 'post', `/familias/equipos/${e.id}/partidos`, { rival, fecha: hoy }),
      201,
    );
    await pedir(papa, 'post', `/partidos/${id}/vivo/iniciar`).expect(200);
    await golDe(id, e.jacob);
    await cerrar(id, 1);
    return id;
  };
  const enlace = async (equipoId: string) =>
    (
      await cuerpoDe<{ token: string }>(
        pedir(papa, 'post', `/familias/equipos/${equipoId}/traspaso`),
      )
    ).token;
  const academia = (metodo: Metodo, token: string, accion = '', cuerpo?: object) =>
    pedir(directora, metodo, `/academias/${academiaId}/traspasos/${token}${accion}`, cuerpo);
  const permiso = (p: Quien, equipoId: string, jugadorId: string, permitido: boolean) =>
    pedir(p, 'put', `/familias/equipos/${equipoId}/traspaso/ninos/${jugadorId}`, {
      permitido,
    }).expect(204);
  const recibir = (token: string, ninos: object[] = []) =>
    academia('post', token, '/recibir', { ninos });
  const ninoDeAcademia = async (nombre: string) =>
    (await db.db.insert(personas).values({ academiaId, nombre }).returning())[0].id;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(R2Service)
      .useValue({
        activo: true,
        obtener: (clave: string) => Promise.resolve(archivos.get(clave) ?? null),
        eliminar: (clave: string) => Promise.resolve(archivos.delete(clave)),
      })
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = app.get(DbService);
    const sesiones = app.get(SesionesService);
    const conectar = async (p: Quien, nombre: string, cara: 'familia' | 'academia') => {
      p.id = (await db.db.insert(usuarios).values({ nombre }).returning())[0].id;
      p.token = (
        await sesiones.crear(p.id, cara, 'test', new Date(), undefined, cara === 'academia')
      ).token;
    };
    await conectar(papa, 'Carlos Mora', 'familia');
    await conectar(diana, 'Diana Rojas', 'familia');
    await conectar(otro, 'Pedro Vélez', 'familia');
    await conectar(directora, 'Marta Ruiz', 'academia');
    await conectar(yako, 'Yako Admin', 'academia');
    await db.db.insert(superadmins).values({ usuarioId: yako.id });
  });

  beforeEach(async () => {
    academiaId = (
      await db.db
        .insert(academias)
        .values({ nombre: `Academia ${randomUUID()}` })
        .returning()
    )[0].id;
    await db.db.insert(academiaPersonal).values({
      academiaId,
      usuarioId: directora.id,
      nombre: 'Marta Ruiz',
      celular: '+573001112244',
      rolBase: 'admin',
      todosLosEquipos: true,
      permisos: [...PERMISOS_MODULO],
      estado: 'activo',
    });
  });

  afterEach(async () => {
    await db.db.delete(academias).where(eq(academias.id, academiaId));
    await db.db.delete(academias).where(eq(academias.tipo, 'familia'));
    archivos.clear();
  });

  afterAll(async () => {
    await db.db.delete(adminCambios).where(eq(adminCambios.usuarioId, yako.id));
    await db.db.delete(superadmins).where(eq(superadmins.usuarioId, yako.id));
    await db.db
      .delete(usuarios)
      .where(inArray(usuarios.id, [papa.id, diana.id, otro.id, directora.id, yako.id]));
    await app.close();
  });

  it('cancelar y volver a invitar a la misma academia no repite el equipo ni los partidos', async () => {
    const e = await escenario();
    await jugar(e);
    const uno = await enlace(e.id);
    await academia('post', uno, '/pedir').expect(200);
    await permiso(papa, e.id, e.jacob, true);
    const primera = await cuerpoDe<{ equipoId: string }>(recibir(uno));

    await pedir(papa, 'delete', `/familias/equipos/${e.id}/traspaso`).expect(204);
    await academia('get', uno).expect(404);
    const dos = await enlace(e.id);
    expect(dos).not.toBe(uno);
    await academia('post', dos, '/pedir').expect(200);
    await jugar(e, 'Búhos');
    const segunda = await cuerpoDe<{ equipoId: string }>(recibir(dos));

    expect(segunda.equipoId).toBe(primera.equipoId);
    const suyos = await db.db.select().from(equipos).where(eq(equipos.academiaId, academiaId));
    expect(suyos).toHaveLength(1);
    const [{ total }] = await db.db
      .select({ total: count() })
      .from(partidos)
      .where(eq(partidos.equipoId, primera.equipoId));
    expect(total).toBe(2);
    expect(
      await db.db.select().from(jugadores).where(eq(jugadores.equipoId, primera.equipoId)),
    ).toHaveLength(1);
  });

  it('un partido que ya llegó no queda con más goles que los del marcador', async () => {
    const e = await escenario();
    const partidoId = await jugar(e);
    const token = await enlace(e.id);
    await academia('post', token, '/pedir').expect(200);
    await permiso(papa, e.id, e.jacob, true);
    const { equipoId } = await cuerpoDe<{ equipoId: string }>(recibir(token));

    await pedir(papa, 'post', `/partidos/${partidoId}/vivo/reabrir`).expect(200);
    await golDe(partidoId, e.jacob);
    await cerrar(partidoId, 2);
    await recibir(token).expect(200);

    const [copia] = await db.db.select().from(partidos).where(eq(partidos.equipoId, equipoId));
    const goles = await db.db
      .select()
      .from(eventos)
      .where(and(eq(eventos.partidoId, copia.id), isNull(eventos.eliminadoEn)));
    expect(copia).toMatchObject({ marcadorPropio: 1, marcadorPropioConfirmado: 1 });
    expect(goles).toHaveLength(1);
  });

  it('la ficha de quien ya llegó no se le da a otro niño, aunque hoy no tenga permiso', async () => {
    const e = await escenario();
    await jugar(e);
    const token = await enlace(e.id);
    await academia('post', token, '/pedir').expect(200);
    await permiso(papa, e.id, e.jacob, true);
    await recibir(token).expect(200);
    const [lazo] = await db.db
      .select()
      .from(traspasosNinos)
      .where(eq(traspasosNinos.jugadorId, e.jacob));

    await permiso(papa, e.id, e.jacob, false);
    await permiso(diana, e.id, e.tomas, true);
    await recibir(token, [{ jugadorId: e.tomas, personaId: lazo.personaDestinoId }]).expect(400);
    await recibir(token).expect(200);
  });

  it('los partidos traídos no cuentan para el semáforo de minutos', async () => {
    const e = await escenario();
    await jugar(e);
    const token = await enlace(e.id);
    await academia('post', token, '/pedir').expect(200);
    await permiso(papa, e.id, e.jacob, true);
    const { equipoId } = await cuerpoDe<{ equipoId: string }>(recibir(token));

    const datosDe = jest.spyOn(app.get(AmbitoService), 'datosDe');
    try {
      await app.get(RetencionService).recalcularAcademia(academiaId);
      const i = datosDe.mock.calls.findIndex(([id]) => id === equipoId);
      expect(i).toBeGreaterThanOrEqual(0);
      const datos = (await datosDe.mock.results[i].value) as DatosAmbito;
      expect(datos.partidos).toHaveLength(0);
    } finally {
      datosDe.mockRestore();
    }
  });

  it('el otro acudiente ve el plan del niño, pero no lo que pagó la primera familia', async () => {
    const e = await escenario();
    await db.db.insert(pagosFamilia).values({
      personaId: e.personaJacob,
      usuarioId: papa.id,
      plan: 'jugador',
      periodo: 'mensual',
      monto: 9900,
      referencia: 'M-SECRETA',
    });
    const personaId = await ninoDeAcademia('Jacob Mora');
    await db.db
      .insert(acudientesContacto)
      .values({ personaId, celular: '+573005550144', nombre: 'Pedro', usuarioId: otro.id });
    const token = await enlace(e.id);
    await academia('post', token, '/pedir').expect(200);
    await permiso(papa, e.id, e.jacob, true);
    await recibir(token, [{ jugadorId: e.jacob, personaId }]).expect(200);

    interface Plan {
      pagos: { referencia: string }[];
    }
    const ajeno = await cuerpoDe<Plan>(pedir(otro, 'get', `/familias/ninos/${personaId}/plan`));
    expect(ajeno.pagos).toEqual([]);
    const suyo = await cuerpoDe<Plan>(pedir(papa, 'get', `/familias/ninos/${e.personaJacob}/plan`));
    expect(suyo.pagos).toMatchObject([{ referencia: 'M-SECRETA' }]);
  });

  it('una foto denunciada en un equipo de familias la revisa Yako', async () => {
    const e = await escenario();
    const partidoId = await jugar(e);
    const [{ academiaId: familiar }] = await db.db
      .select({ academiaId: equipos.academiaId })
      .from(equipos)
      .where(eq(equipos.id, e.id));
    const denunciar = async () => {
      const claveR2 = `prueba/${randomUUID()}`;
      archivos.set(claveR2, { buffer: Buffer.from('foto'), contentType: 'image/jpeg' });
      const [foto] = await db.db
        .insert(fotos)
        .values({
          academiaId: familiar,
          equipoId: e.id,
          partidoId,
          jugadorId: e.jacob,
          subidaPor: diana.id,
          claveR2,
          mimeType: 'image/jpeg',
        })
        .returning();
      const { denunciaId } = await cuerpoDe<{ denunciaId: string }>(
        pedir(papa, 'post', `/comunidad/fotos/${foto.id}/denunciar`, { motivo: 'inadecuada' }),
        201,
      );
      return { fotoId: foto.id, denunciaId };
    };
    const estadoDe = async (id: string) =>
      (await db.db.select().from(fotos).where(eq(fotos.id, id)))[0].estado;

    const una = await denunciar();
    await pedir(directora, 'get', '/admin/denuncias').expect(404);
    const lista = await cuerpoDe<{ denuncias: object[] }>(pedir(yako, 'get', '/admin/denuncias'));
    expect(lista.denuncias).toMatchObject([{ id: una.denunciaId, subidaPor: 'Diana Rojas' }]);
    expect(JSON.stringify(lista)).not.toContain('Carlos Mora');
    await pedir(yako, 'get', `/admin/denuncias/${una.denunciaId}/foto`).expect(200);
    const decidir = (id: string, accion: string) =>
      pedir(yako, 'patch', `/admin/denuncias/${id}`, { accion });
    await decidir(una.denunciaId, 'restaurar').expect(200);
    expect(await estadoDe(una.fotoId)).toBe('visible');
    await decidir(una.denunciaId, 'retirar').expect(409);
    const vueltas = await cuerpoDe<{ denuncias: { resueltaEn: string | null }[] }>(
      pedir(yako, 'get', '/admin/denuncias?estado=restaurada'),
    );
    expect(vueltas.denuncias[0].resueltaEn).toEqual(expect.any(String));

    const dos = await denunciar();
    await decidir(dos.denunciaId, 'retirar').expect(200);
    expect(await estadoDe(dos.fotoId)).toBe('retirada');
  });

  it('con dos hijos y un plan, dice cuál puede recibir la foto', async () => {
    const e = await escenario();
    const partidoId = await jugar(e);
    await db.db.insert(familiasEquipo).values({
      equipoId: e.id,
      usuarioId: papa.id,
      jugadorId: e.tomas,
      plan: 'jugador',
      ninoNombre: 'Tomás Herrera',
      versionTerminos: VERSION_TERMINOS_USO,
      estado: 'confirmada',
    });
    const { hijosEnEquipo } = await cuerpoDe<{
      hijosEnEquipo: { jugadorId: string; recibeFotos: boolean }[];
    }>(pedir(papa, 'get', `/partidos/${partidoId}/fotos`));
    const recibe = new Map(hijosEnEquipo.map((h) => [h.jugadorId, h.recibeFotos]));
    expect(recibe.get(e.jacob)).toBe(true);
    expect(recibe.get(e.tomas)).toBe(false);
  });
});
