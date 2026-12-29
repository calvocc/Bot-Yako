import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Test, type TestingModule } from '@nestjs/testing';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { CobrosModule } from '../src/cobros.module';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { ConfigModule } from '../src/config/config.module';
import type { TypedConfigService } from '../src/config/config.service';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EstadisticasModule } from '../src/estadisticas.module';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { AlertaCambiosService } from '../src/facturacion/alerta-cambios.service';
import { FacturacionService } from '../src/facturacion/facturacion.service';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { NinosService } from '../src/ninos/ninos.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { CorridaDiariaService } from '../src/tareas/corrida-diaria.service';
import { TareasController } from '../src/tareas/tareas.controller';
import { TareasDiarias } from '../src/tareas/tareas-diarias';
import { hoyLocal, sumarDias } from '../src/partidos/fechas';
import { textos as textosEquipos } from '../src/textos/equipos';
import { textos } from '../src/textos/facturacion';
import { textos as textosJugadores } from '../src/textos/jugadores';

/**
 * Facturación de Yako a la academia (sección 6 de
 * `docs/yako-saas-producto.md`): gracia, factura mes vencido por niño activo
 * ≥1 día, vencimiento, solo lectura y pago manual. Las fechas se inyectan.
 */
describe('Facturación de Yako (e2e)', () => {
  let app: TestingModule;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let db: DbService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let jugadores: JugadoresService;
  let identidad: IdentidadService;
  let ninos: NinosService;
  let facturacion: FacturacionService;
  let alertasCambios: AlertaCambiosService;

  let siguiente = 1;
  const nuevoCanalId = () => String(980000 + siguiente++);

  const MARZO = { anio: 2027, mes: 3 };

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        FacturacionModule,
        EstadisticasModule,
        CobrosModule,
        ApiModule,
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
    ninos = app.get(NinosService);
    facturacion = app.get(FacturacionService);
    alertasCambios = app.get(AlertaCambiosService);

    // Restos de una corrida que se cortó antes del afterAll.
    await limpiar();
  });

  // Las facturas se borran antes que la academia: su detalle apunta a los
  // niños, que no se borran en cascada por diseño (el historial de cobro manda).
  const limpiar = async () => {
    const deFact = sql`(select f.id from facturas f join academias a on a.id = f.academia_id where a.nombre like 'FACT %')`;
    await db.db.execute(sql`delete from pagos_yako where factura_id in ${deFact}`);
    await db.db.execute(sql`delete from facturas where id in ${deFact}`);
    await db.db.execute(
      sql`delete from cuentas_cobro where academia_id in (select id from academias where nombre like 'FACT %')`,
    );
    await db.db.execute(sql`delete from academias where nombre like 'FACT %'`);
  };

  afterAll(async () => {
    await limpiar();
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

  const textosA = (chatId: string) =>
    adaptador.enviados.filter((e) => e.destino.chatId === chatId).map((e) => e.respuesta.texto);

  /** Academia creada el 10 de enero de 2027: gracia hasta el 8 de febrero, se cobra desde marzo. */
  const escenario = async (nombre: string) => {
    const admin = await usuario();
    const academia = await academias.crear(`FACT ${nombre}`, '2027-01-10');
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
    const sub11 = await equipos.crear(academia.id, 'Sub-11', formato, admin.usuarioId);
    const sub13 = await equipos.crear(academia.id, 'Sub-13', formato, admin.usuarioId);
    const juan = await jugadores.crear(sub11.id, 'Juan', 7);
    const lucas = await jugadores.crear(sub11.id, 'Lucas', 9);
    // Lucas también juega en Sub-13: es el mismo niño, se cobra una vez.
    await jugadores.crear(sub13.id, 'Lucas', 9, await personaDe(lucas.id));

    // Fechas fijas para los dos: activos desde el 3 de marzo.
    await db.db.execute(
      sql`update personas_periodos_activos set desde = '2027-03-03'
          where persona_id in (select id from personas where academia_id = ${academia.id})`,
    );

    return { admin, academia, juan, lucas, sub11 };
  };

  const personaDe = async (jugadorId: string): Promise<string> => {
    const filas = await db.db.execute(
      sql`select persona_id from jugadores where id = ${jugadorId}`,
    );
    return filas[0].persona_id as string;
  };

  const avisosDe = (usuarioId: string) =>
    db.db.execute<{ tipo: string; referencia: string }>(
      sql`select tipo, referencia from avisos_staff where usuario_id = ${usuarioId}`,
    );

  const recordatorioDe = async (facturaId: string) => {
    const [f] = await db.db.execute<{ dia: string }>(
      sql`select ultimo_recordatorio_en::text as dia from facturas where id = ${facturaId}`,
    );
    return f.dia;
  };

  const facturasDe = async (academiaId: string) =>
    db.db.execute(
      sql`select id, anio, mes, cantidad_ninos, precio_unitario, total, vence_en::text, estado
          from facturas where academia_id = ${academiaId} order by anio, mes`,
    );

  it('una academia nueva arranca en gracia', async () => {
    const { academia } = await escenario('Gracia');

    expect(await facturacion.estadoDe(academia.id)).toEqual({
      estado: 'gracia',
      graciaHasta: '2027-02-08',
    });
  });

  it('el cierre factura el mes vencido: niño ≥1 día, una sola vez, sin duplicar', async () => {
    const { admin, academia, juan } = await escenario('Cierre');

    // Febrero todavía cae en la gracia: no se factura.
    expect(await facturacion.cerrarPeriodo({ anio: 2027, mes: 2 }, '2027-03-01', academia.id)).toBe(
      0,
    );

    // Juan se inactiva el 25 de marzo: queda programado al 31 y marzo se cobra.
    await ninos.programarInactivacion(
      academia.id,
      await personaDe(juan.id),
      admin.usuarioId,
      '2027-03-25',
    );

    expect(await facturacion.cerrarPeriodo(MARZO, '2027-04-01', academia.id)).toBe(1);
    expect(await facturacion.cerrarPeriodo(MARZO, '2027-04-02', academia.id)).toBe(0);

    const lista = await facturasDe(academia.id);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      anio: 2027,
      mes: 3,
      cantidad_ninos: 2,
      precio_unitario: 5000,
      total: 10000,
      vence_en: '2027-04-05',
      estado: 'pendiente',
    });

    const detalle = await facturacion.factura(academia.id, lista[0].id as string);
    expect(detalle?.detalle).toEqual([
      { nombre: 'Juan', diasActivos: 29 },
      { nombre: 'Lucas', diasActivos: 29 },
    ]);

    // Juan quedó inactivo al aplicarse el cierre.
    const [juanAhora] = await db.db.execute(
      sql`select estado from personas where id = ${await personaDe(juan.id)}`,
    );
    expect(juanAhora.estado).toBe('inactivo');

    // Y el admin recibió el aviso de la factura.
    expect(await avisosDe(admin.usuarioId)).toEqual([
      { tipo: 'factura', referencia: `${lista[0].id as string}:nueva` },
    ]);
  });

  it('sin pagar: vencida el día 6, solo lectura el 10; el pago la reactiva al instante', async () => {
    const { admin, academia } = await escenario('Mora');
    await facturacion.cerrarPeriodo(MARZO, '2027-04-01', academia.id);
    const [factura] = await facturasDe(academia.id);

    await facturacion.actualizarEstados('2027-04-02', academia.id);
    expect((await facturacion.estadoDe(academia.id)).estado).toBe('al_dia');

    adaptador.limpiar();
    await facturacion.actualizarEstados('2027-04-05', academia.id);
    expect(await recordatorioDe(factura.id as string)).toBe('2027-04-05');

    await facturacion.actualizarEstados('2027-04-06', academia.id);
    expect((await facturacion.estadoDe(academia.id)).estado).toBe('vencida');

    adaptador.limpiar();
    await facturacion.actualizarEstados('2027-04-10', academia.id);
    expect((await facturacion.estadoDe(academia.id)).estado).toBe('solo_lectura');
    expect((await avisosDe(admin.usuarioId)).map((a) => a.tipo)).toContain('solo_lectura');

    // En solo lectura: crear no, consultar sí, y /facturacion siempre.
    adaptador.limpiar();
    await procesador.procesar(textoDePrueba('/nuevoequipo', admin));
    // El aviso al personal sale en segundo plano y puede llegar de último.
    expect(adaptador.enviados.map((e) => e.respuesta.texto)).toContain(textos.bloqueado());

    await procesador.procesar(textoDePrueba('/equipos', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Sub-11');

    await procesador.procesar(textoDePrueba('/facturacion', admin));
    const resumen = adaptador.ultimo.respuesta.texto ?? '';
    expect(resumen).toContain('solo lectura');
    expect(resumen).toContain('marzo de 2027');
    expect(resumen).toContain('Para pagar');

    // Pagos que no cuentan.
    const id = factura.id as string;
    expect(
      await facturacion.registrarPago({ facturaId: id, monto: 9000, referencia: 'FACT-1' }),
    ).toMatchObject({ tipo: 'monto_insuficiente', total: 10000 });

    // El pago bueno la saca de solo lectura.
    expect(
      await facturacion.registrarPago({
        facturaId: id,
        monto: 10000,
        referencia: 'FACT-2',
        hoy: '2027-04-11',
      }),
    ).toMatchObject({ tipo: 'registrado', estado: 'al_dia' });
    expect((await facturacion.estadoDe(academia.id)).estado).toBe('al_dia');

    expect(
      await facturacion.registrarPago({ facturaId: id, monto: 10000, referencia: 'FACT-3' }),
    ).toEqual({ tipo: 'ya_pagada' });

    adaptador.limpiar();
    await procesador.procesar(textoDePrueba('/nuevoequipo', admin));
    expect(adaptador.ultimo.respuesta.texto).not.toBe(textos.bloqueado());
  });

  const bloquear = (academiaId: string) =>
    db.db.execute(
      sql`update cuentas_academia set estado = 'solo_lectura' where academia_id = ${academiaId}`,
    );

  it('en solo lectura /alertas sigue andando y /plantilla se ve sin botones de edición', async () => {
    const { admin, academia, sub11 } = await escenario('Consulta');
    await bloquear(academia.id);

    await procesador.procesar(textoDePrueba('/alertas', admin));
    expect(adaptador.ultimo.respuesta.texto).not.toBe(textos.bloqueado());
    expect(adaptador.ultimo.respuesta.botones?.map((b) => b.texto)).toEqual(
      expect.arrayContaining([expect.stringContaining('Sub-11')]),
    );
    await procesador.procesar(textoDePrueba('/cancelar', admin));

    adaptador.limpiar();
    await procesador.procesar(textoDePrueba('/plantilla', admin));
    await procesador.procesar(seleccionDePrueba(`eq:${sub11.id}`, admin));
    const vista = adaptador.ultimo.respuesta;
    expect(vista.texto).toContain('Juan');
    expect(vista.texto).toContain(textos.bloqueado());
    const botones = (vista.botones ?? []).map((b) => b.texto);
    expect(botones).not.toContain(textosJugadores.ver.botonAgregar);
    expect(botones).not.toContain(textosJugadores.ver.botonBaja);
    await procesador.procesar(textoDePrueba('/cancelar', admin));
  });

  it('admin de dos academias, una bloqueada: /nuevoequipo sigue en la que está al día', async () => {
    const { admin, academia } = await escenario('Bloqueada');
    const otra = await academias.crear('FACT Libre', '2027-01-10');
    await equipos.crear(
      otra.id,
      'Sub-9',
      { cantidadTiempos: 2, minutosPorTiempo: 20 },
      admin.usuarioId,
    );
    await bloquear(academia.id);

    await procesador.procesar(textoDePrueba('/nuevoequipo', admin));
    // Solo queda una academia donde escribir: no pregunta cuál, va al nombre.
    expect(adaptador.ultimo.respuesta.texto).toBe(textosEquipos.preguntaNombre());
    await procesador.procesar(textoDePrueba('/cancelar', admin));
  });

  it('el recordatorio sale una vez por día aunque la tarea se repita', async () => {
    const { admin, academia } = await escenario('Recordatorio');
    await facturacion.cerrarPeriodo(MARZO, '2027-04-01', academia.id);
    // El aviso solo sale el mismo día: aquí hoy es "3 días antes".
    const hoy = hoyLocal();
    await db.db.execute(sql`update facturas set vence_en = ${sumarDias(hoy, 3)}::date
      where academia_id = ${academia.id}`);

    await facturacion.actualizarEstados(hoy, academia.id);
    await facturacion.actualizarEstados(hoy, academia.id);
    expect(
      (await avisosDe(admin.usuarioId)).filter((a) => a.referencia.includes(':recordatorio:')),
    ).toHaveLength(1);
  });

  it('no factura un mes que no terminó ni acepta pagos con datos inválidos', async () => {
    const { academia } = await escenario('Validaciones');

    expect(await facturacion.cerrarPeriodo({ anio: 2027, mes: 4 }, '2027-04-30', academia.id)).toBe(
      0,
    );
    // Sin período: factura el mes anterior a hoy.
    expect(await facturacion.cerrarPeriodo(undefined, '2027-04-01', academia.id)).toBe(1);
    const [factura] = await facturasDe(academia.id);
    const id = factura.id as string;

    for (const [monto, referencia] of [
      [0, 'FACT-V1'],
      [-5, 'FACT-V2'],
      [10000.5, 'FACT-V3'],
      [10000, '   '],
    ] as const) {
      expect(await facturacion.registrarPago({ facturaId: id, monto, referencia })).toEqual({
        tipo: 'datos_invalidos',
      });
    }
    expect(
      await facturacion.registrarPago({
        facturaId: 'no-es-un-uuid',
        monto: 10000,
        referencia: 'X',
      }),
    ).toEqual({ tipo: 'no_existe' });
  });

  it('la misma referencia no se registra dos veces', async () => {
    const { academia } = await escenario('Referencia');
    await facturacion.cerrarPeriodo(MARZO, '2027-04-01', academia.id);
    await facturacion.cerrarPeriodo({ anio: 2027, mes: 4 }, '2027-05-01', academia.id);
    const [marzo, abril] = await facturasDe(academia.id);

    await facturacion.registrarPago({
      facturaId: marzo.id as string,
      monto: 10000,
      referencia: 'FACT-REF',
    });

    expect(
      await facturacion.registrarPago({
        facturaId: abril.id as string,
        monto: 10000,
        referencia: 'FACT-REF',
      }),
    ).toEqual({ tipo: 'referencia_repetida' });
  });

  it('una cuenta exenta nunca se factura ni se bloquea', async () => {
    const { academia } = await escenario('Exenta');
    await db.db.execute(
      sql`update cuentas_academia set estado = 'exenta', gracia_hasta = null where academia_id = ${academia.id}`,
    );

    expect(await facturacion.cerrarPeriodo(MARZO, '2027-04-01', academia.id)).toBe(0);
    await facturacion.actualizarEstados('2027-06-20', academia.id);
    expect((await facturacion.estadoDe(academia.id)).estado).toBe('exenta');
  });

  it('el estimado del mes muestra lo que lleva y si se va a cobrar', async () => {
    const { academia } = await escenario('Estimado');

    expect(await facturacion.estimado(academia.id, '2027-03-20')).toMatchObject({
      periodo: MARZO,
      cantidad: 2,
      total: 10000,
      cobrable: true,
    });
    expect((await facturacion.estimado(academia.id, '2027-01-20')).cobrable).toBe(false);
  });

  it('reparto 60/40: liquida según cuentas_cobro.valor_yako del período y cobra becados por tramos', async () => {
    const antes = process.env.YAKO_PRECIO_POR_NINO;
    process.env.YAKO_PRECIO_POR_NINO = '2500';
    try {
      const { academia, juan } = await escenario('Reparto real');
      const juanPersonaId = await personaDe(juan.id);

      // Solo 1 de los 2 niños recibió cobro de $5.000 por Yako (el otro es becado / sin valor_yako).
      await db.db.execute(sql`
        insert into cuentas_cobro (
          academia_id, persona_id, concepto, anio, mes,
          valor_base, descuento_nino, valor_yako, valor, vence_en
        )
        values (
          ${academia.id}, ${juanPersonaId}, 'mensualidad', 2027, 3,
          80000, 0, 5000, 85000, '2027-03-10'
        )
      `);

      // Aunque sumarValorYako esté apagado al cierre, la factura usa lo realmente cobrado:
      // 1 niño en reparto (60% de $5.000 = $3.000) + 1 niño sin cobro por tramos ($2.500) = $5.500.
      expect(await facturacion.estimado(academia.id, '2027-03-20')).toMatchObject({
        cantidad: 2,
        total: 5500,
        modalidad: 'reparto',
        ninosEnReparto: 1,
        totalReparto: 3000,
      });

      expect(await facturacion.cerrarPeriodo(MARZO, '2027-04-01', academia.id)).toBe(1);
      const [factura] = await facturacion.facturasDe(academia.id);
      expect(factura).toMatchObject({ cantidadNinos: 2, total: 5500 });
    } finally {
      if (antes === undefined) delete process.env.YAKO_PRECIO_POR_NINO;
      else process.env.YAKO_PRECIO_POR_NINO = antes;
    }
  });

  describe('POST /tareas/diarias', () => {
    const controlador = (secreto?: string) =>
      new TareasController(
        { get: () => secreto } as unknown as TypedConfigService,
        app.get(CorridaDiariaService),
        app.get(TareasDiarias),
      );

    it('sin secreto configurado no existe', async () => {
      await expect(controlador().diarias('lo-que-sea')).rejects.toBeInstanceOf(NotFoundException);
      await expect(controlador().cadaHora('x')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('con un secreto incorrecto o ausente, 401', async () => {
      const tareas = controlador('0123456789abcdef-secreto');

      await expect(tareas.diarias()).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(tareas.cadaHora()).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(tareas.diarias('otro-secreto-cualquiera')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('con el secreto correcto corre, y la segunda vez no factura nada nuevo', async () => {
      const tareas = controlador('0123456789abcdef-secreto');

      const primera = await tareas.diarias('0123456789abcdef-secreto');
      await tareas.cadaHora('0123456789abcdef-secreto');
      const segunda = await tareas.diarias('0123456789abcdef-secreto');

      expect(primera.hoy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(segunda.facturasCreadas).toBe(0);
    });
  });

  describe('Alerta interna por cambios de estado repetidos', () => {
    const CHAT_YAKO = '999888777';

    it('detecta niños con ≥3 cambios en 90 días, avisa al equipo de Yako y respeta el enfriamiento', async () => {
      const { admin, academia, juan } = await escenario('Alertas cambios');
      const personaId = await personaDe(juan.id);

      // Limpiamos los cambios del escenario para simular fechas controladas.
      await db.db.execute(sql`delete from personas_cambios_estado where persona_id = ${personaId}`);

      // Ciclo normal (alta + programar baja + 1 regreso) → NO alerta.
      await db.db.execute(sql`
        insert into personas_cambios_estado (persona_id, accion, efectivo_en, usuario_id, creado_en)
        values
          (${personaId}, 'activar', '2027-01-03', ${admin.usuarioId}, '2027-01-03T15:00:00Z'),
          (${personaId}, 'programar_inactivacion', '2027-01-31', ${admin.usuarioId}, '2027-01-25T15:00:00Z'),
          (${personaId}, 'inactivar', '2027-01-31', null, '2027-02-01T06:00:00Z'),
          (${personaId}, 'activar', '2027-02-02', ${admin.usuarioId}, '2027-02-02T15:00:00Z')
      `);

      expect(
        await alertasCambios.revisarCambiosRepetidos('2027-03-01', {
          academiaId: academia.id,
          chatIdOverride: CHAT_YAKO,
        }),
      ).toBe(0);
      expect(textosA(CHAT_YAKO)).toHaveLength(0);

      // Tercer cambio manual en la ventana (vuelve a programar baja) → SÍ alerta.
      await db.db.execute(sql`
        insert into personas_cambios_estado (persona_id, accion, efectivo_en, usuario_id, creado_en)
        values (${personaId}, 'programar_inactivacion', '2027-02-28', ${admin.usuarioId}, '2027-02-26T15:00:00Z')
      `);

      expect(
        await alertasCambios.revisarCambiosRepetidos('2027-03-01', {
          academiaId: academia.id,
          chatIdOverride: CHAT_YAKO,
        }),
      ).toBe(1);

      const avisos = textosA(CHAT_YAKO);
      expect(avisos).toHaveLength(1);
      expect(avisos[0]).toContain('FACT Alertas cambios');
      expect(avisos[0]).toContain('Juan: 3 cambios');

      const guardadas = await db.db.execute(
        sql`select cantidad_ninos, total_cambios, notificada from alertas_cambios_estado where academia_id = ${academia.id}`,
      );
      expect(guardadas).toHaveLength(1);
      expect(guardadas[0]).toEqual({ cantidad_ninos: 1, total_cambios: 3, notificada: true });

      // Correr de nuevo dentro de 30 días sin cambios nuevos NO repite el aviso.
      expect(
        await alertasCambios.revisarCambiosRepetidos('2027-03-10', {
          academiaId: academia.id,
          chatIdOverride: CHAT_YAKO,
        }),
      ).toBe(0);
      expect(textosA(CHAT_YAKO)).toHaveLength(1);

      // Si agrega un nuevo cambio dentro del enfriamiento, vuelve a alertar.
      await db.db.execute(sql`
        insert into personas_cambios_estado (persona_id, accion, efectivo_en, usuario_id, creado_en)
        values (${personaId}, 'cancelar_inactivacion', '2027-03-11', ${admin.usuarioId}, '2027-03-11T15:00:00Z')
      `);
      expect(
        await alertasCambios.revisarCambiosRepetidos('2027-03-12', {
          academiaId: academia.id,
          chatIdOverride: CHAT_YAKO,
        }),
      ).toBe(1);
      expect(textosA(CHAT_YAKO)).toHaveLength(2);

      // Dos corridas concurrentes el mismo día (con otro cambio adicional) solo
      // crean una fila y envían un único aviso gracias a la clave única.
      await db.db.execute(sql`
        insert into personas_cambios_estado (persona_id, accion, efectivo_en, usuario_id, creado_en)
        values (${personaId}, 'programar_inactivacion', '2027-03-31', ${admin.usuarioId}, '2027-03-13T15:00:00Z')
      `);
      const [r1, r2] = await Promise.all([
        alertasCambios.revisarCambiosRepetidos('2027-03-14', {
          academiaId: academia.id,
          chatIdOverride: CHAT_YAKO,
        }),
        alertasCambios.revisarCambiosRepetidos('2027-03-14', {
          academiaId: academia.id,
          chatIdOverride: CHAT_YAKO,
        }),
      ]);
      expect(r1 + r2).toBe(1);
      expect(textosA(CHAT_YAKO)).toHaveLength(3);
    });
  });
});
