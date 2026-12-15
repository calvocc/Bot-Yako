import { sql } from 'drizzle-orm';
import { Test, type TestingModule } from '@nestjs/testing';
import { AcademiasService } from '../src/academias/academias.service';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { ninosFacturables, type Periodo } from '../src/facturacion/periodos';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { DorsalOcupadoError, JugadoresService } from '../src/jugadores/jugadores.service';
import { NinosService } from '../src/ninos/ninos.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';

/**
 * Niños activos e inactivos en la academia (sección 6.3 y 6.4 de
 * `docs/yako-saas-producto.md`): inactivar se programa para el cierre del
 * mes, el niño se sigue viendo hasta ese día, y el mes en curso se cobra.
 */
describe('Niños de la academia (e2e)', () => {
  let app: TestingModule;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let db: DbService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let jugadores: JugadoresService;
  let identidad: IdentidadService;
  let membresias: MembresiasService;
  let ninos: NinosService;

  let siguiente = 1;
  const nuevoCanalId = () => String(970000 + siguiente++);

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
      ],
      providers: [ChannelRegistry, ProcesadorMensajes],
    }).compile();

    await app.init();

    adaptador = new FakeChannelAdapter('telegram');
    app.get(ChannelRegistry).registrar(adaptador);
    procesador = app.get(ProcesadorMensajes);
    db = app.get(DbService);
    academias = app.get(AcademiasService);
    equipos = app.get(EquiposService);
    jugadores = app.get(JugadoresService);
    identidad = app.get(IdentidadService);
    membresias = app.get(MembresiasService);
    ninos = app.get(NinosService);
  });

  afterAll(async () => {
    await db.db.execute(
      sql`delete from cuentas_cobro where academia_id in (select id from academias where nombre like 'NINOS %')`,
    );
    await db.db.execute(sql`delete from academias where nombre like 'NINOS %'`);
    await app.close();
  });

  beforeEach(() => adaptador.limpiar());

  const usuario = async () => {
    const id = nuevoCanalId();
    const usuarioId = await identidad.resolverUsuario(
      textoDePrueba('', { canalUserId: id, chatId: id }),
    );

    return { canalUserId: id, chatId: id, usuarioId };
  };

  const escenario = async (nombre: string) => {
    const admin = await usuario();
    const academia = await academias.crear(`NINOS ${nombre}`);
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
    const sub11 = await equipos.crear(academia.id, 'Sub-11', formato, admin.usuarioId);
    const juan = await jugadores.crear(sub11.id, 'Juan', 7);
    const lucas = await jugadores.crear(sub11.id, 'Lucas', 9);

    return { admin, academia, sub11, juan, lucas };
  };

  const personaDe = async (jugadorId: string): Promise<string> => {
    const filas = await db.db.execute(
      sql`select persona_id from jugadores where id = ${jugadorId}`,
    );
    return filas[0].persona_id as string;
  };

  const rangosDe = async (personaId: string) => {
    const filas = await db.db.execute(
      sql`select desde::text, hasta::text from personas_periodos_activos where persona_id = ${personaId}`,
    );
    return filas.map((f) => ({ desde: f.desde as string, hasta: (f.hasta as string) ?? null }));
  };

  it('toda ficha nueva crea al niño en la academia, activo desde hoy', async () => {
    const { academia, juan } = await escenario('Alta');
    const personaId = await personaDe(juan.id);

    const filas = await db.db.execute(
      sql`select academia_id, estado from personas where id = ${personaId}`,
    );
    expect(filas[0]).toEqual({ academia_id: academia.id, estado: 'activo' });
    expect(await rangosDe(personaId)).toEqual([{ desde: hoyLocal(), hasta: null }]);
  });

  it('el ciclo de Juan: inactivar se programa al cierre y el mes se cobra igual', async () => {
    const { admin, academia, sub11, juan } = await escenario('Ciclo');
    const personaId = await personaDe(juan.id);
    const marzo: Periodo = { anio: 2027, mes: 3 };

    // Activo desde el 3 de marzo (se reescribe el período para fijar fechas).
    await db.db.execute(
      sql`update personas_periodos_activos set desde = '2027-03-03' where persona_id = ${personaId}`,
    );

    // 25 de marzo: el admin lo inactiva. Queda programado para el 31.
    const programada = await ninos.programarInactivacion(
      academia.id,
      personaId,
      admin.usuarioId,
      '2027-03-25',
    );
    expect(programada).toEqual({ tipo: 'inactivacion_programada', hasta: '2027-03-31' });

    // Hasta el cierre sigue apareciendo en el equipo y en la lista de /ninos.
    const lista = await ninos.listar(academia.id, '2027-03-30');
    expect(lista.find((n) => n.personaId === personaId)).toMatchObject({
      estado: 'activo',
      inactivacionProgramadaPara: '2027-03-31',
    });

    // 2 de abril: el cierre ya se aplicó, con el período cerrado el 31.
    await ninos.listar(academia.id, '2027-04-02');
    expect(await rangosDe(personaId)).toEqual([{ desde: '2027-03-03', hasta: '2027-03-31' }]);

    // Ya no se ve en el equipo (hoy real es posterior a marzo 2027 en el
    // supuesto, así que se mira el estado: inactivo).
    expect((await jugadores.listar(sub11.id)).map((j) => j.id)).not.toContain(juan.id);
    expect((await jugadores.listar(sub11.id, true)).find((j) => j.id === juan.id)).toMatchObject({
      activo: false,
      inactivoEnAcademia: true,
    });

    // Marzo se cobra; reactivarlo el 2 de abril hace que abril también cuente.
    expect(
      ninosFacturables([{ personaId, rangos: await rangosDe(personaId) }], marzo, '2027-12-31'),
    ).toEqual([{ personaId, diasActivos: 29 }]);

    expect(await ninos.activar(academia.id, personaId, admin.usuarioId, '2027-04-02')).toEqual({
      tipo: 'activado',
    });
    expect(
      ninosFacturables(
        [{ personaId, rangos: await rangosDe(personaId) }],
        { anio: 2027, mes: 4 },
        '2027-12-31',
      ),
    ).toHaveLength(1);

    // Todo quedó en la auditoría, en orden.
    const cambios = await db.db.execute(
      sql`select accion, efectivo_en::text from personas_cambios_estado
          where persona_id = ${personaId} order by creado_en, id`,
    );
    expect(cambios.map((c) => c.accion)).toEqual([
      'activar',
      'programar_inactivacion',
      'inactivar',
      'activar',
    ]);
  });

  it('cancelar antes del cierre lo deja activo, sin cortar su período', async () => {
    const { admin, academia, juan } = await escenario('Cancelar');
    const personaId = await personaDe(juan.id);
    const hoy = hoyLocal();

    await ninos.programarInactivacion(academia.id, personaId, admin.usuarioId, hoy);
    expect(await ninos.cancelarInactivacion(academia.id, personaId, admin.usuarioId, hoy)).toEqual({
      tipo: 'inactivacion_cancelada',
    });
    expect(await rangosDe(personaId)).toEqual([{ desde: hoy, hasta: null }]);
  });

  it('un niño inactivo deja de darle acceso al papá vinculado', async () => {
    const { admin, academia, sub11, juan } = await escenario('Papá');
    const personaId = await personaDe(juan.id);
    const papa = await usuario();

    await db.db.execute(
      sql`insert into usuarios_jugadores (usuario_id, jugador_id) values (${papa.usuarioId}, ${juan.id})`,
    );
    expect(await membresias.rolEn(papa.usuarioId, sub11.id)).toBe('viewer');

    // Programado para ayer (en Colombia, no en la zona de la base): ya pasó
    // la fecha, así que ya no se ve.
    await ninos.programarInactivacion(academia.id, personaId, admin.usuarioId);
    await db.db.execute(
      sql`update personas set inactivacion_programada_para = ${sumarDias(hoyLocal(), -1)} where id = ${personaId}`,
    );

    expect(await membresias.rolEn(papa.usuarioId, sub11.id)).toBeNull();
  });

  it('/ninos: el admin ve la lista y programa la inactivación desde el chat', async () => {
    const { admin, juan } = await escenario('Chat');

    await procesador.procesar(textoDePrueba('/ninos', admin));
    expect(adaptador.ultimoTexto).toContain('✅ Activos: 2');

    const boton = adaptador.ultimosBotones.find((b) => b.texto.includes('Juan'));
    await procesador.procesar(seleccionDePrueba(boton!.id, admin));
    expect(adaptador.ultimoTexto).toContain('👤 Juan');

    await procesador.procesar(seleccionDePrueba('nn:inactivar', admin));
    expect(adaptador.ultimoTexto).toContain('sigue activo hasta');

    await procesador.procesar(seleccionDePrueba('nn:lista', admin));
    expect(adaptador.ultimoTexto).toContain('De esos, se inactivan al cierre del mes: 1');
    expect(adaptador.ultimosBotones.some((b) => b.texto === '⏳ Juan')).toBe(true);

    // Todavía es el mismo mes: sigue en el equipo.
    const personaId = await personaDe(juan.id);
    const filas = await db.db.execute(sql`select estado from personas where id = ${personaId}`);
    expect(filas[0].estado).toBe('activo');
  });

  it('/ninos es solo para admins', async () => {
    const { sub11 } = await escenario('Permisos');
    const editor = await usuario();

    await membresias.asignarRol(editor.usuarioId, sub11.id, 'editor');
    await procesador.procesar(textoDePrueba('/ninos', editor));

    expect(adaptador.ultimoTexto).toContain('Solo un administrador');
  });

  it('volver a cargar en /plantilla a un niño inactivo en la academia no lo reactiva', async () => {
    const { admin, academia, sub11, lucas } = await escenario('Plantilla');
    const personaId = await personaDe(lucas.id);

    await db.db.execute(
      sql`update personas set estado = 'inactivo' where id = ${personaId} and academia_id = ${academia.id}`,
    );

    await procesador.procesar(textoDePrueba('/plantilla', admin));
    await procesador.procesar(seleccionDePrueba('pl:agregar', admin));
    await procesador.procesar(seleccionDePrueba('pl:m:lista', admin));
    await procesador.procesar(textoDePrueba('Lucas, 9', admin));

    expect(adaptador.enviados.map((e) => e.respuesta.texto).join('\n')).toContain(
      'inactivo en la academia',
    );
    expect((await jugadores.listar(sub11.id)).map((j) => j.nombre)).not.toContain('Lucas');
  });
  it('de baja en el equipo e inactivo en la academia: tampoco se reactiva desde /plantilla', async () => {
    const { admin, sub11, lucas } = await escenario('Doble baja');
    const personaId = await personaDe(lucas.id);

    // El estado en que la migración 0024 dejó a los que ya estaban de baja.
    await jugadores.desactivar(sub11.id, lucas.id);
    await db.db.execute(sql`update personas set estado = 'inactivo' where id = ${personaId}`);

    await procesador.procesar(textoDePrueba('/plantilla', admin));
    await procesador.procesar(seleccionDePrueba('pl:agregar', admin));
    await procesador.procesar(seleccionDePrueba('pl:m:lista', admin));
    await procesador.procesar(textoDePrueba('Lucas, 9', admin));

    expect(adaptador.enviados.map((e) => e.respuesta.texto).join('\n')).toContain(
      'inactivo en la academia',
    );
    const [ficha] = await db.db.execute(sql`select activo from jugadores where id = ${lucas.id}`);
    expect(ficha.activo).toBe(false);
  });

  it('el dorsal de un niño inactivo en la academia sigue reservado, sin dejar personas sueltas', async () => {
    const { academia, sub11, juan } = await escenario('Dorsal');
    await db.db.execute(
      sql`update personas set estado = 'inactivo' where id = ${await personaDe(juan.id)}`,
    );
    const contar = async () =>
      (
        await db.db.execute(
          sql`select count(*)::int as n from personas where academia_id = ${academia.id}`,
        )
      )[0].n as number;
    const antes = await contar();

    await expect(jugadores.crear(sub11.id, 'Tomás', 7)).rejects.toBeInstanceOf(DorsalOcupadoError);
    await expect(
      jugadores.actualizarDorsal(sub11.id, (await jugadores.crear(sub11.id, 'Tomás')).id, 7),
    ).rejects.toBeInstanceOf(DorsalOcupadoError);

    // El alta fallida no dejó un niño activo sin ficha (solo el Tomás sin dorsal).
    expect(await contar()).toBe(antes + 1);

    // Dándolo de baja en el equipo se libera el dorsal.
    expect((await jugadores.listarEnEquipo(sub11.id)).map((j) => j.nombre)).toContain('Juan');
    await jugadores.desactivar(sub11.id, juan.id);
    expect((await jugadores.crear(sub11.id, 'Martín', 7)).dorsal).toBe(7);
  });

  it('al cargar un evento, un niño inactivo en la academia se reconoce como tal', async () => {
    const { sub11, juan } = await escenario('Evento');
    await db.db.execute(
      sql`update personas set estado = 'inactivo' where id = ${await personaDe(juan.id)}`,
    );

    const { jugador, creado } = await jugadores.resolverOCrear(sub11.id, { nombre: 'Juan' });

    expect(creado).toBe(false);
    expect(jugador.inactivoEnAcademia).toBe(true);
  });

  it('renombrar en /editarjugador también corrige el nombre del niño en la academia', async () => {
    const { sub11, juan } = await escenario('Nombre');

    await jugadores.actualizarNombre(sub11.id, juan.id, 'Juan Pablo');

    const [persona] = await db.db.execute(
      sql`select nombre from personas where id = ${await personaDe(juan.id)}`,
    );
    expect(persona.nombre).toBe('Juan Pablo');
  });

  it('/ninos pagina las academias grandes y distingue a los que se llaman igual', async () => {
    const { admin, academia, sub11 } = await escenario('Grande');
    const sub13 = await equipos.crear(
      academia.id,
      'Sub-13',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin.usuarioId,
    );
    for (let i = 1; i <= 45; i++)
      await jugadores.crear(sub11.id, `Niño ${String(i).padStart(2, '0')}`);
    await jugadores.crear(sub13.id, 'Juan');

    await procesador.procesar(textoDePrueba('/ninos', admin));
    expect(adaptador.ultimoTexto).toContain('Página 1 de 2');
    expect(adaptador.ultimosBotones.length).toBeLessThanOrEqual(100);
    expect(adaptador.ultimosBotones.some((b) => b.texto === '✅ Juan (Sub-11)')).toBe(true);
    expect(adaptador.ultimosBotones.some((b) => b.texto === '✅ Juan (Sub-13)')).toBe(true);

    const siguiente = adaptador.ultimosBotones.find((b) => b.texto.includes('Siguientes'));
    await procesador.procesar(seleccionDePrueba(siguiente!.id, admin));
    expect(adaptador.ultimoTexto).toContain('Página 2 de 2');
  });

  it('detecta duplicados por nombre y fecha de nacimiento, descartando fechas distintas', async () => {
    const { admin, academia, sub11 } = await escenario('Duplicados fecha');
    const sub13 = await equipos.crear(
      academia.id,
      'Sub-13',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin.usuarioId,
    );

    const mateoA = await jugadores.crear(
      sub11.id,
      'Mateo Silva',
      10,
      undefined,
      undefined,
      '2015-05-12',
    );
    const mateoB = await jugadores.crear(
      sub13.id,
      'Mateo Silva',
      8,
      undefined,
      undefined,
      '2015-05-12',
    );
    const mateoDistinto = await jugadores.crear(
      sub13.id,
      'Mateo Silva',
      14,
      undefined,
      undefined,
      '2017-01-20',
    );

    const pares = await ninos.listarDuplicados(academia.id);
    expect(pares).toHaveLength(1);
    expect(pares[0].coincidencia).toBe('nombre_y_fecha');
    expect([pares[0].primero.personaId, pares[0].segundo.personaId].sort()).toEqual(
      [await personaDe(mateoA.id), await personaDe(mateoB.id)].sort(),
    );

    // El Mateo con otra fecha de nacimiento NO entra como duplicado.
    const personaDistinta = await personaDe(mateoDistinto.id);
    expect(pares[0].primero.personaId).not.toBe(personaDistinta);
    expect(pares[0].segundo.personaId).not.toBe(personaDistinta);
  });

  it('fusiona dos fichas en equipos distintos: unifica períodos activos y archiva la duplicada', async () => {
    const { admin, academia, sub11 } = await escenario('Fusion equipos');
    const sub13 = await equipos.crear(
      academia.id,
      'Sub-13',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin.usuarioId,
    );

    const f1 = await jugadores.crear(
      sub11.id,
      'Sofía Pérez',
      5,
      undefined,
      undefined,
      '2015-04-10',
    );
    const f2 = await jugadores.crear(
      sub13.id,
      'Sofia Perez',
      9,
      undefined,
      undefined,
      '2015-04-10',
    );
    const p1 = await personaDe(f1.id);
    const p2 = await personaDe(f2.id);

    const resultado = await ninos.fusionar(academia.id, p1, p2, admin.usuarioId);
    expect(resultado).toMatchObject({ tipo: 'fusionado', principal: { personaId: p1 } });

    // Ambas fichas ahora apuntan a la misma persona.
    expect(await personaDe(f1.id)).toBe(p1);
    expect(await personaDe(f2.id)).toBe(p1);

    // La duplicada queda archivada apuntando `fusionada_en = p1` y sin rangos activos.
    const [dup] = await db.db.execute(
      sql`select estado, fusionada_en from personas where id = ${p2}`,
    );
    expect(dup).toEqual({ estado: 'archivado', fusionada_en: p1 });
    expect(await rangosDe(p2)).toEqual([]);
    expect(await rangosDe(p1)).toHaveLength(1);

    // Ya no figura en la lista de duplicados ni en /ninos.
    expect(await ninos.listarDuplicados(academia.id)).toHaveLength(0);
    const activos = await ninos.listar(academia.id);
    expect(activos.find((n) => n.personaId === p1)?.equipos).toEqual(['Sub-11', 'Sub-13']);
    expect(activos.find((n) => n.personaId === p2)).toBeUndefined();
  });

  it('fusiona dos fichas en el mismo equipo conservando papás vinculados y desactivando la duplicada', async () => {
    const { admin, academia, sub11 } = await escenario('Fusion mismo equipo');
    const f1 = await jugadores.crear(sub11.id, 'Diego Ruiz', 11);
    const f2 = await jugadores.crear(
      sub11.id,
      'Diego Ruiz',
      12,
      undefined,
      undefined,
      '2015-07-07',
    );
    const p1 = await personaDe(f1.id);
    const p2 = await personaDe(f2.id);
    const papa = await usuario();

    await db.db.execute(
      sql`insert into usuarios_jugadores (usuario_id, jugador_id) values (${papa.usuarioId}, ${f2.id})`,
    );

    const res = await ninos.fusionar(academia.id, p1, p2, admin.usuarioId);
    expect(res.tipo).toBe('fusionado');

    // El papá ahora está vinculado a la ficha principal y la ficha principal heredó la fecha.
    const tutores = await db.db.execute(
      sql`select jugador_id from usuarios_jugadores where usuario_id = ${papa.usuarioId}`,
    );
    expect(tutores.map((t) => t.jugador_id)).toEqual([f1.id]);

    const [fichaPrin] = await db.db.execute(
      sql`select activo, fecha_nacimiento::text from jugadores where id = ${f1.id}`,
    );
    expect(fichaPrin).toEqual({ activo: true, fecha_nacimiento: '2015-07-07' });

    const [fichaDup] = await db.db.execute(sql`select activo from jugadores where id = ${f2.id}`);
    expect(fichaDup.activo).toBe(false);
  });

  it('/ninos permite revisar duplicados y fusionarlos desde el chat', async () => {
    const { admin, academia, sub11 } = await escenario('Chat fusion');
    const sub13 = await equipos.crear(
      academia.id,
      'Sub-13',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin.usuarioId,
    );
    await jugadores.crear(sub11.id, 'Tomás Mora', 4, undefined, undefined, '2015-08-15');
    await jugadores.crear(sub13.id, 'Tomás Mora', 6, undefined, undefined, '2015-08-15');

    await procesador.procesar(textoDePrueba('/ninos', admin));
    expect(adaptador.ultimoTexto).toContain('Posibles duplicados: 1');
    const botonDups = adaptador.ultimosBotones.find((b) => b.id === 'nn:dups');
    expect(botonDups).toBeDefined();

    await procesador.procesar(seleccionDePrueba('nn:dups', admin));
    expect(adaptador.ultimoTexto).toContain('🎯 Tomás Mora');

    await procesador.procesar(seleccionDePrueba('nn:dp:0', admin));
    expect(adaptador.ultimoTexto).toContain('Coinciden en nombre y fecha de nacimiento');

    await procesador.procesar(seleccionDePrueba('nn:f:1', admin));
    expect(adaptador.ultimoTexto).toContain('fusioné las dos fichas');
    expect(await ninos.listarDuplicados(academia.id)).toHaveLength(0);
  });

  it('/plantilla detecta duplicado por nombre + fecha y ofrece fusionar al admin', async () => {
    const { admin, academia, sub11 } = await escenario('Plantilla fusion');
    const sub13 = await equipos.crear(
      academia.id,
      'Sub-13',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin.usuarioId,
    );
    const original = await jugadores.crear(
      sub11.id,
      'Samuel Ortiz',
      10,
      undefined,
      undefined,
      '2015-05-12',
    );

    await procesador.procesar(textoDePrueba('/plantilla', admin));
    await procesador.procesar(seleccionDePrueba(`eq:${sub13.id}`, admin));
    await procesador.procesar(seleccionDePrueba('pl:agregar', admin));
    await procesador.procesar(seleccionDePrueba('pl:m:lista', admin));

    await procesador.procesar(textoDePrueba('Samuel Ortiz, 8, 12/05/2015', admin));
    expect(adaptador.ultimoTexto).toContain('misma fecha de nacimiento');
    const botonFusion = adaptador.ultimosBotones.find((b) => b.id === 'pl:fd:0');
    expect(botonFusion?.texto).toContain('Fusionar');

    await procesador.procesar(seleccionDePrueba('pl:fd:0', admin));
    expect(adaptador.ultimoTexto).toContain('¿Fusionar a Samuel Ortiz?');

    await procesador.procesar(seleccionDePrueba('pl:fus:ok', admin));
    expect(adaptador.ultimoTexto).toContain('fusioné las dos fichas de Samuel Ortiz');

    const enSub13 = (await jugadores.listar(sub13.id)).find((j) => j.nombre === 'Samuel Ortiz');
    expect(enSub13).toBeDefined();
    expect(await personaDe(enSub13!.id)).toBe(await personaDe(original.id));
  });

  it('fusión mismo equipo reactiva principal dada de baja (resolviendo colisión de dorsal) y no duplica alta inicial en auditoría', async () => {
    const { admin, academia, sub11 } = await escenario('Fusion baja activa');
    const prin = await jugadores.crear(sub11.id, 'Carlos Díaz', 15);
    await jugadores.desactivar(sub11.id, prin.id);
    // Otro jugador toma el dorsal 15 mientras Carlos estaba de baja.
    await jugadores.crear(sub11.id, 'Otro Niño', 15);
    const dup = await jugadores.crear(sub11.id, 'Carlos Diaz', 22);

    const pPrin = await personaDe(prin.id);
    const pDup = await personaDe(dup.id);

    const res = await ninos.fusionar(academia.id, pPrin, pDup, admin.usuarioId);
    expect(res.tipo).toBe('fusionado');

    // Principal queda activa con dorsal 22 (sin chocar con el 15) y duplicada inactiva.
    const [fPrin] = await db.db.execute(
      sql`select activo, dorsal from jugadores where id = ${prin.id}`,
    );
    expect(fPrin).toEqual({ activo: true, dorsal: 22 });

    // El alta inicial ('activar') de `pDup` no se movió a `pPrin` (no infla alertas de cambios).
    const activacionesPrin = await db.db.execute(
      sql`select id from personas_cambios_estado where persona_id = ${pPrin} and accion = 'activar'`,
    );
    expect(activacionesPrin).toHaveLength(1);
  });

  it('fusión conserva cuenta pagada de la duplicada aunque la principal tuviera ese mes anulado', async () => {
    const { admin, academia, sub11 } = await escenario('Fusion cobro anulado');
    const sub13 = await equipos.crear(
      academia.id,
      'Sub-13',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin.usuarioId,
    );
    const f1 = await jugadores.crear(sub11.id, 'Emilio Vega', 4);
    const f2 = await jugadores.crear(sub13.id, 'Emilio Vega', 8);
    const p1 = await personaDe(f1.id);
    const p2 = await personaDe(f2.id);

    // En p1 la mensualidad de abril fue anulada (`no_cobrar`); en p2 fue pagada.
    await db.db.execute(sql`
      insert into cuentas_cobro (academia_id, persona_id, concepto, anio, mes, valor_base, valor, vence_en, estado, motivo_anulacion)
      values (${academia.id}, ${p1}, 'mensualidad', 2027, 4, 80000, 80000, '2027-04-10', 'anulada', 'no_cobrar')
    `);
    const [pagadaDup] = await db.db.execute(sql`
      insert into cuentas_cobro (academia_id, persona_id, concepto, anio, mes, valor_base, valor, vence_en, estado, pagado, pagada_en, modalidad)
      values (${academia.id}, ${p2}, 'mensualidad', 2027, 4, 80000, 80000, '2027-04-10', 'pagada', 80000, '2027-04-04', 'en_fecha')
      returning id
    `);

    const res = await ninos.fusionar(academia.id, p1, p2, admin.usuarioId);
    expect(res.tipo).toBe('fusionado');

    const [movida] = await db.db.execute(
      sql`select persona_id, estado, pagado from cuentas_cobro where id = ${pagadaDup.id}`,
    );
    expect(movida).toEqual({ persona_id: p1, estado: 'pagada', pagado: 80000 });
  });

  it('/plantilla detecta duplicados incluso contra niños inactivos en la academia y mantiene índices estables entre lotes', async () => {
    const { admin, academia, sub11 } = await escenario('Plantilla inactivo lotes');
    const sub13 = await equipos.crear(
      academia.id,
      'Sub-13',
      { cantidadTiempos: 2, minutosPorTiempo: 25 },
      admin.usuarioId,
    );
    const inactivo = await jugadores.crear(
      sub11.id,
      'Nicolás Gil',
      3,
      undefined,
      undefined,
      '2015-03-10',
    );
    const otro = await jugadores.crear(
      sub11.id,
      'Martín Paz',
      6,
      undefined,
      undefined,
      '2015-09-20',
    );
    await db.db.execute(
      sql`update personas set estado = 'inactivo' where id = ${await personaDe(inactivo.id)}`,
    );

    await procesador.procesar(textoDePrueba('/plantilla', admin));
    await procesador.procesar(seleccionDePrueba(`eq:${sub13.id}`, admin));
    await procesador.procesar(seleccionDePrueba('pl:agregar', admin));
    await procesador.procesar(seleccionDePrueba('pl:m:lista', admin));

    // Lote 1: niño inactivo en la academia → igual se detecta y recibe `pl:fd:0`.
    await procesador.procesar(textoDePrueba('Nicolas Gil, 13, 10/03/2015', admin));
    expect(adaptador.ultimoTexto).toContain('misma fecha de nacimiento');
    expect(adaptador.ultimosBotones.map((b) => b.id)).toEqual(['pl:fd:0']);

    // Lote 2: otro duplicado → recibe `pl:fd:1` sin pisar `pl:fd:0`.
    await procesador.procesar(textoDePrueba('Martín Paz, 16, 20/09/2015', admin));
    expect(adaptador.ultimosBotones.map((b) => b.id)).toEqual(['pl:fd:1']);

    // Tocar el botón del primer mensaje (`pl:fd:0`) abre a Nicolás Gil, no a Martín Paz.
    await procesador.procesar(seleccionDePrueba('pl:fd:0', admin));
    expect(adaptador.ultimoTexto).toContain('¿Fusionar a Nicolas Gil?');
    expect(adaptador.ultimoTexto).not.toContain(otro.nombre);
  });
});
