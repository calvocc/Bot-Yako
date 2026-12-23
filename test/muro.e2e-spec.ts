import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { SesionesService } from '../src/api/sesiones.service';
import type { PublicacionMuro } from '../src/api/muro.service';
import { AppModule } from '../src/app.module';
import { PublicacionesService } from '../src/comunidad/publicaciones.service';
import { DbService } from '../src/db/db.service';
import {
  acudientesContacto,
  autorizacionesAcudiente,
  eventos,
  insigniasLogros,
  insigniasNiveles,
  jugadores,
  partidos,
  personas,
  publicaciones,
  reacciones,
  usuarios,
  usuariosJugadores,
} from '../src/db/schema';
import { EquiposService } from '../src/equipos/equipos.service';
import { EventosService } from '../src/eventos/eventos.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { PartidosService } from '../src/partidos/partidos.service';
import { TiemposService } from '../src/partidos/tiempos.service';
import { PrivacidadService } from '../src/privacidad/privacidad.service';

interface Muro {
  abierto: boolean;
  propio: { nombre: string; aparece: boolean } | null;
  autorizacion: { estado: string; origen: string | null } | null;
  autorizaciones: Record<string, number> | null;
  publicaciones: PublicacionMuro[];
  siguiente: string | null;
  proximoPartido: { id: string } | null;
}
interface PartidoDelMuro {
  abierto: boolean;
  publicacion: PublicacionMuro;
  resumenes: PublicacionMuro[];
}

const NINOS = ['Tomás Herrera', 'Mateo Suárez', 'Nicolás Rojas'] as const;

/** El muro del equipo: qué se publica, quién ve a quién y qué pasa al corregir. */
describe('Muro del equipo (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let partidosSvc: PartidosService;
  let publicacionesSvc: PublicacionesService;

  const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
  const hoy = hoyLocal();
  const usuariosCreados: string[] = [];
  let academiaId: string;
  let adminId: string;
  let equipoId: string;
  let otroEquipoId: string;
  let partidoId: string;
  let tokenAdmin: string;
  /** Por niño: su ficha, su persona y la sesión de su papá o mamá. */
  const [tomas, mateo, nicolas] = NINOS.map((nombre) => ({
    nombre,
    jugadorId: '',
    personaId: '',
    papa: '',
    token: '',
  }));

  const pedir = (metodo: 'get' | 'put' | 'post', ruta: string, token: string, cuerpo?: object) => {
    const p = request(app.getHttpServer() as App)
      [metodo](`/api/v1${ruta}`)
      .set('Authorization', `Bearer ${token}`);
    return cuerpo ? p.send(cuerpo) : p;
  };
  const rutaDe = (n: typeof tomas, equipo = equipoId) =>
    `/familia/hijos/${n.personaId}/equipos/${equipo}/muro`;
  const muroDe = async (n: typeof tomas) =>
    (await pedir('get', rutaDe(n), n.token).expect(200)).body as Muro;
  const partidoDe = async (n: typeof tomas) =>
    (await pedir('get', `${rutaDe(n)}/partidos/${partidoId}`, n.token).expect(200))
      .body as PartidoDelMuro;
  const autorizar = (n: typeof tomas, autorizado: boolean) =>
    pedir('put', `/familia/hijos/${n.personaId}/muro/autorizacion`, n.token, { autorizado });
  const registrar = (n: typeof tomas, cuerpo: object = {}) =>
    pedir('post', `/academias/${academiaId}/ninos/${n.personaId}/muro/autorizacion`, tokenAdmin, {
      firmadaPor: 'Carlos Suárez',
      fechaFirma: hoy,
      confirmado: true,
      ...cuerpo,
    });
  const delEquipo = () =>
    db.db.select().from(publicaciones).where(eq(publicaciones.equipoId, equipoId));

  const registrarEvento = (tipo: string, jugadorId: string | null, origen = 'propio') =>
    app.get(EventosService).registrar({
      partidoId,
      tipo: tipo as 'gol',
      equipoOrigen: origen as 'propio',
      jugadorId: jugadorId ?? undefined,
      reportadoPor: adminId,
      forzar: true,
    });

  const nuevoUsuario = async (nombre: string): Promise<string> => {
    const [u] = await db.db.insert(usuarios).values({ nombre }).returning({ id: usuarios.id });
    usuariosCreados.push(u.id);
    return u.id;
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    db = app.get(DbService);
    partidosSvc = app.get(PartidosService);
    publicacionesSvc = app.get(PublicacionesService);
    const sesiones = app.get(SesionesService);
    const equiposSvc = app.get(EquiposService);
    const jugadoresSvc = app.get(JugadoresService);

    adminId = await nuevoUsuario('Andrés Polo');
    academiaId = (await app.get(AcademiasService).crear('Academia Muro')).id;
    equipoId = (await equiposSvc.crear(academiaId, 'Sub-11', formato, adminId)).id;
    otroEquipoId = (await equiposSvc.crear(academiaId, 'Sub-13', formato, adminId)).id;
    tokenAdmin = (await sesiones.crear(adminId, 'academia', 'test')).token;

    for (const [i, n] of [tomas, mateo, nicolas].entries()) {
      n.jugadorId = (await jugadoresSvc.crear(equipoId, n.nombre, 10 - i)).id;
      const [ficha] = await db.db
        .select({ personaId: jugadores.personaId })
        .from(jugadores)
        .where(eq(jugadores.id, n.jugadorId));
      n.personaId = ficha.personaId ?? '';
      n.papa = await nuevoUsuario(`Papá ${i}`);
      await db.db.insert(acudientesContacto).values({
        personaId: n.personaId,
        nombre: `Papá ${i}`,
        celular: `+57310555030${i}`,
        usuarioId: n.papa,
        anotadoPor: adminId,
      });
      n.token = (await sesiones.crear(n.papa, 'familia', 'test')).token;
    }

    partidoId = (
      await partidosSvc.crear({
        equipoId,
        rival: 'Deportivo Norte',
        fecha: hoy,
        formato,
        creadoPor: adminId,
      })
    ).id;
  });

  afterAll(async () => {
    if (db && academiaId) await db.db.execute(sql`delete from academias where id = ${academiaId}`);
    if (db && usuariosCreados.length > 0) {
      await db.db.delete(usuarios).where(inArray(usuarios.id, usuariosCreados));
    }
    await app?.close();
  });

  it('vacío, dice cuál es el próximo partido', async () => {
    await autorizar(tomas, true).expect(200);
    const muro = await muroDe(tomas);
    expect(muro.publicaciones).toEqual([]);
    expect(muro.proximoPartido?.id).toBe(partidoId);
    await db.db
      .delete(autorizacionesAcudiente)
      .where(eq(autorizacionesAcudiente.personaId, tomas.personaId));
  });

  it('al cerrar publica el partido, uno por niño y lo que ganaron ese día', async () => {
    await app
      .get(TiemposService)
      .iniciarEnVivo(partidoId, adminId, [tomas.jugadorId, mateo.jugadorId, nicolas.jugadorId]);
    await registrarEvento('tarjeta_amarilla', tomas.jugadorId);
    await registrarEvento('gol', tomas.jugadorId);
    await registrarEvento('gol', nicolas.jugadorId);
    await registrarEvento('gol', null, 'rival');
    await partidosSvc.cerrar(partidoId, adminId, { propio: 2, rival: 1 });

    const filas = await delEquipo();
    expect(filas.filter((f) => f.tipo === 'partido')).toHaveLength(1);
    // Mateo jugó, pero no hizo nada que se muestre.
    expect(
      filas
        .filter((f) => f.tipo === 'jugador_partido')
        .map((f) => f.jugadorId)
        .sort(),
    ).toEqual([tomas.jugadorId, nicolas.jugadorId].sort());
    // Las insignias ya estaban guardadas: Comunidad corre después.
    const logros = await db.db
      .select()
      .from(insigniasLogros)
      .where(eq(insigniasLogros.jugadorId, tomas.jugadorId));
    expect(logros.map((l) => l.logro)).toContain('primer_gol');
    expect(
      filas.filter((f) => f.tipo === 'jugador_logros' && f.jugadorId === tomas.jugadorId),
    ).toHaveLength(1);
  });

  describe('quién ve a quién', () => {
    it('sin autorización la familia ve solo lo suyo, ni con el enlace directo', async () => {
      const muro = await muroDe(tomas);
      expect(muro.abierto).toBe(false);
      expect(muro.autorizacion?.estado).toBe('falta');
      expect(muro.publicaciones.map((p) => p.jugador?.nombre)).toEqual(
        muro.publicaciones.map(() => 'Tomás H.'),
      );
      const suyo = muro.publicaciones.find((p) => p.tipo === 'jugador_partido');
      expect(suyo?.resumen).toEqual(['1 gol', '1 amarilla']);
      expect(suyo?.partido).toEqual(
        expect.objectContaining({ marcadorPropio: 2, marcadorRival: 1, enCorreccion: false }),
      );

      const { resumenes, publicacion } = await partidoDe(tomas);
      expect(resumenes.map((r) => r.jugador?.nombre)).toEqual(['Tomás H.']);
      expect(publicacion.goles.map((g) => g.texto)).toEqual(['Tomás H.', 'Gol del equipo']);
      await pedir('get', `${rutaDe(tomas)}/jugadores/${nicolas.jugadorId}`, tomas.token).expect(
        404,
      );
      // Tampoco reacciona a lo que no ve.
      const [deNicolas] = (await delEquipo()).filter((f) => f.jugadorId === nicolas.jugadorId);
      await pedir('put', `${rutaDe(tomas)}/publicaciones/${deNicolas.id}/reaccion`, tomas.token, {
        tipo: 'balon',
      }).expect(404);
    });

    it('si autoriza ve a quienes también autorizaron, y los demás siguen sin nombre', async () => {
      await autorizar(tomas, true).expect(200);
      let muro = await muroDe(tomas);
      expect(muro.abierto).toBe(true);
      const tarjeta = muro.publicaciones.find((p) => p.tipo === 'partido');
      expect(tarjeta?.goles.map((g) => g.texto)).toEqual(['Tomás H.', 'Gol del equipo']);
      expect(tarjeta?.propio).toEqual(['1 gol', '1 amarilla']);
      expect(JSON.stringify(muro)).not.toMatch(/Nicol|Rojas/);
      expect(JSON.stringify(muro)).not.toContain(nicolas.jugadorId);

      await autorizar(nicolas, true).expect(200);
      muro = await muroDe(tomas);
      expect(muro.publicaciones.some((p) => p.jugador?.nombre === 'Nicolás R.')).toBe(true);
      expect((await partidoDe(tomas)).resumenes.map((r) => r.jugador?.nombre)).toEqual([
        'Tomás H.',
        'Nicolás R.',
      ]);
      await pedir('get', `${rutaDe(tomas)}/jugadores/${nicolas.jugadorId}`, tomas.token).expect(
        200,
      );

      // Al quitarla desaparece de inmediato, y su familia deja de ver a los demás.
      await autorizar(nicolas, false).expect(200);
      expect(JSON.stringify(await muroDe(tomas))).not.toMatch(/Nicol|Rojas/);
      expect(JSON.stringify(await muroDe(nicolas))).not.toMatch(/Tom|Herrera/);
      await pedir('get', `${rutaDe(tomas)}/jugadores/${nicolas.jugadorId}`, tomas.token).expect(
        404,
      );
    });

    it('nunca lleva minutos, notas, puntos ni nombres completos', async () => {
      await autorizar(nicolas, true).expect(200);
      const texto = JSON.stringify([
        await muroDe(tomas),
        await partidoDe(tomas),
        (await pedir('get', `${rutaDe(tomas)}/jugadores/${nicolas.jugadorId}`, tomas.token)).body,
      ]);
      expect(texto).not.toMatch(/"(nota|puntos|minutos|personaId|promedio)"/);
      expect(texto).not.toMatch(/Rojas|Suárez|Papá/);
    });

    it('quien sale del equipo deja de aparecer ante las demás familias', async () => {
      await db.db
        .update(personas)
        .set({ estado: 'inactivo' })
        .where(eq(personas.id, nicolas.personaId));
      expect(JSON.stringify(await muroDe(tomas))).not.toContain('Nicol');
      await db.db
        .update(personas)
        .set({ estado: 'activo' })
        .where(eq(personas.id, nicolas.personaId));
    });

    it('el cuerpo técnico los ve a todos; otro equipo u otra familia, no', async () => {
      await autorizar(nicolas, false).expect(200);
      const muro = (await pedir('get', `/equipos/${equipoId}/muro`, tokenAdmin).expect(200))
        .body as Muro;
      expect(muro.autorizaciones).toEqual({ total: 3, aparecen: 1, faltan: 1, rechazadas: 1 });
      expect(muro.publicaciones.find((p) => p.jugador?.nombre === 'Nicolás R.')?.jugador).toEqual(
        expect.objectContaining({ aparece: false }),
      );

      await pedir('get', rutaDe(tomas, otroEquipoId), tomas.token).expect(404);
      await pedir('get', rutaDe(mateo), tomas.token).expect(404);
      await pedir('get', `/equipos/${equipoId}/muro`, tomas.token).expect(403);
      await pedir('get', rutaDe(tomas), tokenAdmin).expect(403);
      await pedir('get', `/equipos/${otroEquipoId}/muro/partidos/${partidoId}`, tokenAdmin).expect(
        404,
      );
    });
  });

  describe('la autorización que registra la academia', () => {
    it('abre el muro y dice quién la registró; la familia la puede quitar', async () => {
      await registrar(mateo, { confirmado: false }).expect(400);
      await registrar(mateo, { fechaFirma: sumarDias(hoy, 1) }).expect(400);
      await registrar(mateo, { fechaFirma: '2026-02-31' }).expect(400);
      await registrar(mateo).expect(200);
      expect((await muroDe(mateo)).autorizacion).toEqual(
        expect.objectContaining({ estado: 'autorizada', origen: 'academia' }),
      );
      const [fila] = await db.db
        .select()
        .from(autorizacionesAcudiente)
        .where(eq(autorizacionesAcudiente.personaId, mateo.personaId));
      expect(fila).toEqual(
        expect.objectContaining({ registradaPor: adminId, firmadaPor: 'Carlos Suárez' }),
      );
      // Repetirla no crea otra.
      await registrar(mateo).expect(200);

      await autorizar(mateo, false).expect(200);
      expect((await muroDe(mateo)).abierto).toBe(false);
    });

    it('no pasa por encima del no de la familia', async () => {
      await registrar(mateo).expect(409);
      await registrar(nicolas).expect(409);

      const lista = (
        await pedir('get', `/equipos/${equipoId}/muro/autorizaciones`, tokenAdmin).expect(200)
      ).body as { ninos: { nombre: string; estado: string; origen: string | null }[] };
      expect(lista.ninos.map((n) => [n.nombre, n.estado, n.origen])).toEqual([
        ['Mateo Suárez', 'rechazada', null],
        ['Nicolás Rojas', 'rechazada', null],
        ['Tomás Herrera', 'autorizada', 'familia'],
      ]);
    });
  });

  it('una reacción por persona: se cambia y se quita, y todos ven cuántas hay', async () => {
    await autorizar(mateo, true).expect(200);
    const [pub] = (await delEquipo()).filter(
      (f) => f.tipo === 'jugador_partido' && f.jugadorId === tomas.jugadorId,
    );
    const ruta = `/publicaciones/${pub.id}/reaccion`;
    await pedir('put', rutaDe(mateo) + ruta, mateo.token, { tipo: 'risa' }).expect(400);
    await pedir('put', rutaDe(mateo) + ruta, mateo.token, {}).expect(400);
    await pedir('put', rutaDe(mateo) + ruta, mateo.token, { tipo: 'balon' }).expect(200);
    await pedir('put', rutaDe(mateo) + ruta, mateo.token, { tipo: 'fuerza' }).expect(200);
    await pedir('put', `/equipos/${equipoId}/muro${ruta}`, tokenAdmin, { tipo: 'aplauso' }).expect(
      200,
    );

    const deTomas = `/jugadores/${tomas.jugadorId}`;
    const laDe = (m: Muro) => m.publicaciones.find((p) => p.id === pub.id);
    const suyo = (await pedir('get', rutaDe(tomas) + deTomas, tomas.token)).body as Muro;
    expect(laDe(suyo)).toEqual(
      expect.objectContaining({
        miReaccion: null,
        conteo: { fuerza: 1, aplauso: 1 },
        reaccionaron: [
          { nombre: 'Familia de Mateo S.', tipo: 'fuerza' },
          { nombre: 'Andrés Polo', tipo: 'aplauso' },
        ],
      }),
    );
    // Otra familia ve la suya y cuántas hay, pero no quiénes reaccionaron.
    const ajeno = (await pedir('get', rutaDe(mateo) + deTomas, mateo.token)).body as Muro;
    expect(laDe(ajeno)).toEqual(
      expect.objectContaining({
        miReaccion: 'fuerza',
        conteo: { fuerza: 1, aplauso: 1 },
        reaccionaron: null,
      }),
    );

    // Con dos hijos en el equipo, la familia sale con los dos.
    await db.db
      .insert(usuariosJugadores)
      .values({ usuarioId: mateo.papa, jugadorId: nicolas.jugadorId });
    await autorizar(nicolas, true).expect(200);
    const conDos = (await pedir('get', rutaDe(tomas) + deTomas, tomas.token)).body as Muro;
    expect(laDe(conDos)?.reaccionaron?.[0].nombre).toBe('Familia de Mateo S. y Nicolás R.');
    await autorizar(nicolas, false).expect(200);
    await db.db
      .delete(usuariosJugadores)
      .where(
        and(
          eq(usuariosJugadores.usuarioId, mateo.papa),
          eq(usuariosJugadores.jugadorId, nicolas.jugadorId),
        ),
      );

    // Si Mateo deja de aparecer, su familia también sale de la lista.
    await autorizar(mateo, false).expect(200);
    const despues = (await pedir('get', rutaDe(tomas) + deTomas, tomas.token)).body as Muro;
    expect(laDe(despues)?.reaccionaron).toEqual([{ nombre: 'Andrés Polo', tipo: 'aplauso' }]);

    await pedir('put', `/equipos/${equipoId}/muro${ruta}`, tokenAdmin, { tipo: null }).expect(200);
    const quedan = await db.db
      .select()
      .from(reacciones)
      .where(eq(reacciones.publicacionId, pub.id));
    expect(quedan).toHaveLength(1);
  });

  it('el niño entra con su sesión, ve lo mismo que su familia y puede reaccionar', async () => {
    const enlace = await pedir(
      'post',
      `/familia/hijos/${tomas.personaId}/acceso-jugador`,
      tomas.token,
      {
        autorizado: true,
      },
    ).expect(201);
    const entrada = await request(app.getHttpServer() as App)
      .post('/api/v1/auth/jugador')
      .send({ token: (enlace.body as { token: string }).token })
      .expect(200);
    const sesion = (entrada.body as { token: string }).token;
    const ruta = `/jugador/equipos/${equipoId}/muro`;

    const muro = (await pedir('get', ruta, sesion).expect(200)).body as Muro;
    expect(muro.abierto).toBe(true);
    expect(muro.propio?.nombre).toBe('Tomás H.');
    expect(muro.autorizacion).toBeNull();
    expect(JSON.stringify(muro)).not.toMatch(/Nicol|Mateo|"reaccionaron":\[/);

    const [partido] = muro.publicaciones.filter((p) => p.tipo === 'partido');
    await pedir('put', `${ruta}/publicaciones/${partido.id}/reaccion`, sesion, {
      tipo: 'corazon',
    }).expect(200);
    const [fila] = await db.db
      .select()
      .from(reacciones)
      .where(and(eq(reacciones.publicacionId, partido.id)));
    expect(fila).toEqual(
      expect.objectContaining({ personaId: tomas.personaId, usuarioId: null, tipo: 'corazon' }),
    );
    await pedir('get', `/jugador/equipos/${otroEquipoId}/muro`, sesion).expect(404);

    await autorizar(tomas, false).expect(200);
    expect(((await pedir('get', ruta, sesion).expect(200)).body as Muro).abierto).toBe(false);
    await autorizar(tomas, true).expect(200);
  });

  it('reabrir, corregir y cerrar actualiza lo mismo, sin duplicar ni perder reacciones', async () => {
    const antes = await delEquipo();
    const reaccionesAntes = await db.db.select().from(reacciones);
    await partidosSvc.reabrir(partidoId);

    const enCorreccion = await partidoDe(tomas);
    expect(enCorreccion.publicacion.partido).toEqual(
      expect.objectContaining({ enCorreccion: true, marcadorPropio: null, resultado: null }),
    );
    expect(enCorreccion.publicacion.goles).toEqual([]);
    expect(enCorreccion.resumenes).toEqual([]);
    // Mientras tanto nadie reacciona al partido ni a lo que hizo cada niño.
    for (const { id } of antes.filter((f) => f.partidoId === partidoId)) {
      await pedir('put', `/equipos/${equipoId}/muro/publicaciones/${id}/reaccion`, tokenAdmin, {
        tipo: 'balon',
      }).expect(409);
    }

    // El segundo gol no era de Nicolás: se le quita y se queda sin nada que mostrar.
    await db.db
      .update(eventos)
      .set({ eliminadoEn: new Date(), eliminadoPor: adminId })
      .where(and(eq(eventos.partidoId, partidoId), eq(eventos.jugadorId, nicolas.jugadorId)));
    await partidosSvc.cerrar(partidoId, adminId, { propio: 1, rival: 1 });

    let filas = await delEquipo();
    const deNicolas = () =>
      filas.find((f) => f.tipo === 'jugador_partido' && f.jugadorId === nicolas.jugadorId);
    expect(filas.filter((f) => f.tipo !== 'jugador_logros')).toHaveLength(3);
    expect(deNicolas()?.ocultaEn).not.toBeNull();

    await partidosSvc.reabrir(partidoId);
    await registrarEvento('recuperacion', nicolas.jugadorId);
    await partidosSvc.cerrar(partidoId, adminId, { propio: 1, rival: 1 });
    filas = await delEquipo();
    expect(deNicolas()?.ocultaEn).toBeNull();
    // Reaparece la misma, y las reacciones siguen ahí.
    expect(deNicolas()?.id).toBe(
      antes.find((f) => f.tipo === 'jugador_partido' && f.jugadorId === nicolas.jugadorId)?.id,
    );
    expect(await db.db.select().from(reacciones)).toEqual(reaccionesAntes);
  });

  it('la historia se crea una vez, no cambia lo que ya estaba y no publica Promesa', async () => {
    await db.db.delete(insigniasLogros).where(eq(insigniasLogros.jugadorId, mateo.jugadorId));
    await db.db.delete(insigniasNiveles).where(eq(insigniasNiveles.jugadorId, mateo.jugadorId));
    await db.db.insert(insigniasNiveles).values(
      [1, 2, 3].map((nivel) => ({
        jugadorId: mateo.jugadorId,
        temporada: 2026,
        nivel,
        alcanzadoEn: new Date('2026-03-10T02:00:00Z'),
      })),
    );
    await db.db.insert(insigniasNiveles).values({
      jugadorId: nicolas.jugadorId,
      temporada: 2027,
      nivel: 1,
      alcanzadoEn: new Date('2026-03-09T15:00:00Z'),
    });
    // Un enlace directo al partido también crea la historia si nadie ha abierto el muro.
    await db.db.delete(publicaciones).where(eq(publicaciones.equipoId, equipoId));
    expect((await partidoDe(tomas)).publicacion.partido?.id).toBe(partidoId);
    await db.db.delete(publicaciones).where(eq(publicaciones.equipoId, equipoId));
    const huella = () =>
      Promise.all([
        db.db.select().from(partidos).where(eq(partidos.equipoId, equipoId)),
        db.db.select().from(eventos).where(eq(eventos.partidoId, partidoId)),
        db.db.select().from(insigniasNiveles).orderBy(insigniasNiveles.id),
        db.db.select().from(insigniasLogros).orderBy(insigniasLogros.id),
      ]);
    const antes = await huella();

    // Varias familias abren el muro a la vez, y una sola crea la historia.
    const nuevas = await Promise.all(
      [1, 2, 3, 4].map(() => publicacionesSvc.sincronizar(equipoId)),
    );
    expect(nuevas.filter((n) => n > 0)).toHaveLength(1);
    expect(await publicacionesSvc.sincronizar()).toBeGreaterThanOrEqual(0);
    expect(await publicacionesSvc.sincronizar(equipoId)).toBe(0);
    expect(await huella()).toEqual(antes);

    const filas = await delEquipo();
    // Los tres niveles quedaron guardados el mismo día (en Colombia, el 9): sale solo el actual.
    expect(filas.filter((f) => f.fecha === '2026-03-09').map((f) => [f.tipo, f.jugadorId])).toEqual(
      [['jugador_logros', mateo.jugadorId]],
    );
    await autorizar(mateo, true).expect(200);
    const muro = (
      await pedir('get', `${rutaDe(mateo)}/jugadores/${mateo.jugadorId}`, mateo.token).expect(200)
    ).body as Muro;
    expect(muro.publicaciones.find((p) => p.fecha === '2026-03-09')).toEqual(
      expect.objectContaining({ nivel: { nivel: 'oro', numero: 3 }, logros: [] }),
    );
  });

  it('el nivel que ya traía de otro equipo no se publica como una subida', async () => {
    const [ficha] = await db.db
      .insert(jugadores)
      .values({ equipoId: otroEquipoId, personaId: mateo.personaId, nombre: mateo.nombre })
      .returning({ id: jugadores.id });
    await db.db.insert(insigniasNiveles).values(
      [1, 2, 3, 4].map((nivel) => ({
        jugadorId: ficha.id,
        temporada: 2026,
        nivel,
        alcanzadoEn: new Date(nivel === 4 ? '2026-05-01T15:00:00Z' : '2026-04-01T15:00:00Z'),
      })),
    );
    await publicacionesSvc.sincronizar(otroEquipoId);
    const filas = await db.db
      .select()
      .from(publicaciones)
      .where(eq(publicaciones.equipoId, otroEquipoId));
    expect(filas.map((f) => f.fecha)).toEqual(['2026-05-01']);
  });

  it('pagina de a diez sin repetir ni saltarse ninguna', async () => {
    await db.db.insert(partidos).values(
      Array.from({ length: 23 }, (_, i) => ({
        equipoId,
        rival: `Rival ${i}`,
        fecha: `2026-02-${String(1 + (i % 6)).padStart(2, '0')}`,
        cantidadTiempos: 2,
        minutosPorTiempo: 25,
        estado: 'cerrado' as const,
        creadoPor: adminId,
      })),
    );
    await publicacionesSvc.sincronizar(equipoId);

    const vistas: PublicacionMuro[] = [];
    let siguiente: string | null = null;
    do {
      const r = await pedir(
        'get',
        `/equipos/${equipoId}/muro${siguiente ? `?antesDe=${siguiente}` : ''}`,
        tokenAdmin,
      ).expect(200);
      const muro = r.body as Muro;
      vistas.push(...muro.publicaciones);
      siguiente = muro.siguiente;
    } while (siguiente);

    const esperadas = (await delEquipo()).filter(
      (f) => f.tipo !== 'jugador_partido' && !f.ocultaEn,
    );
    expect(vistas.map((v) => v.id).sort()).toEqual(esperadas.map((f) => f.id).sort());
    // El cursor de otro equipo no sirve: diría de qué fecha es algo ajeno.
    const [ajena] = await db.db
      .select({ id: publicaciones.id })
      .from(publicaciones)
      .where(eq(publicaciones.equipoId, otroEquipoId));
    const conAjeno = await pedir(
      'get',
      `/equipos/${equipoId}/muro?antesDe=${ajena.id}`,
      tokenAdmin,
    ).expect(200);
    expect((conAjeno.body as Muro).publicaciones).toEqual([]);
    expect(vistas.map((v) => v.fecha)).toEqual(
      vistas
        .map((v) => v.fecha)
        .sort()
        .reverse(),
    );
  });

  it('exportar trae lo del muro, y anonimizar lo borra y no vuelve', async () => {
    const privacidad = app.get(PrivacidadService);
    const datos = await privacidad.exportarDatosFamilia(tomas.papa);
    expect(datos.hijos[0].muro.publicaciones.length).toBeGreaterThan(0);

    const solicitud = await privacidad.crearSolicitudUsuario({
      usuarioId: tomas.papa,
      personaId: tomas.personaId,
      tipo: 'supresion',
      motivo: 'Nos vamos de la ciudad',
    });
    await privacidad.resolverSolicitudAcademia({
      academiaId,
      solicitudId: solicitud.id,
      actorId: adminId,
      estado: 'atendida',
      respuesta: 'Listo, sus datos quedaron borrados',
      anonimizarMenor: true,
    });
    await registrar(tomas).expect(404);
    await publicacionesSvc.sincronizar();
    expect((await delEquipo()).filter((f) => f.jugadorId === tomas.jugadorId)).toEqual([]);
    expect(
      await db.db.select().from(reacciones).where(eq(reacciones.personaId, tomas.personaId)),
    ).toEqual([]);
  });
});
