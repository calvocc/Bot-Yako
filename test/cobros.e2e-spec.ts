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
import { CobrosModule } from '../src/cobros.module';
import { CobrosService } from '../src/cobros/cobros.service';
import { ComprobantesService } from '../src/cobros/comprobantes.service';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EquiposService } from '../src/equipos/equipos.service';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { TareasDiarias } from '../src/tareas/tareas-diarias';
import { textos } from '../src/textos/cobros';
import { textos as textosFacturacion } from '../src/textos/facturacion';

/**
 * Cobros a las familias (Fase 1B): mensualidad por niño, mes anticipado, con
 * valor por equipo, becas y descuentos, pronto pago congelado, abonos y pago
 * manual con el día real del pago; cobros puntuales, anular o corregir una
 * mensualidad y recordatorios; el valor de Yako sumado, comprobante y paz y
 * salvo en PDF y el historial de pagos tardíos. Las fechas del servicio se inyectan; los flujos del bot usan la
 * fecha real, así que los períodos que tocan son del 2099.
 */
describe('Cobros a familias (e2e)', () => {
  let app: TestingModule;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let db: DbService;
  let academias: AcademiasService;
  let equipos: EquiposService;
  let jugadores: JugadoresService;
  let identidad: IdentidadService;
  let membresias: MembresiasService;
  let cobros: CobrosService;
  let comprobantes: ComprobantesService;

  let siguiente = 1;
  const nuevoCanalId = () => String(990000 + siguiente++);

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
        CobrosModule,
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
    cobros = app.get(CobrosService);
    comprobantes = app.get(ComprobantesService);

    await limpiar();
  });

  // Las cuentas apuntan a los niños sin cascada (el historial de cobro manda):
  // se borran antes que la academia.
  const limpiar = async () => {
    const deCob = sql`(select c.id from cuentas_cobro c join academias a on a.id = c.academia_id where a.nombre like 'COB %')`;
    await db.db.execute(sql`delete from pagos_cobro where cuenta_id in ${deCob}`);
    await db.db.execute(sql`delete from recordatorios_cobro where cuenta_id in ${deCob}`);
    await db.db.execute(sql`delete from cuentas_cobro where id in ${deCob}`);
    await db.db.execute(sql`delete from academias where nombre like 'COB %'`);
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

  const personaDe = async (jugadorId: string): Promise<string> => {
    const filas = await db.db.execute(
      sql`select persona_id from jugadores where id = ${jugadorId}`,
    );
    return filas[0].persona_id as string;
  };

  /** Juan en Sub-11; Lucas en Sub-11 y Sub-13 (el mismo niño). El papá de Juan está vinculado. */
  const escenario = async (nombre: string) => {
    const admin = await usuario();
    const papa = await usuario();
    const academia = await academias.crear(`COB ${nombre}`, '2026-01-10');
    const formato = { cantidadTiempos: 2, minutosPorTiempo: 25 };
    const sub11 = await equipos.crear(academia.id, 'Sub-11', formato, admin.usuarioId);
    const sub13 = await equipos.crear(academia.id, 'Sub-13', formato, admin.usuarioId);
    const juan = await jugadores.crear(sub11.id, 'Juan', 7);
    const lucas = await jugadores.crear(sub11.id, 'Lucas', 9);
    await jugadores.crear(sub13.id, 'Lucas', 9, await personaDe(lucas.id));
    await membresias.vincularAJugador(papa.usuarioId, juan.id);

    return {
      admin,
      papa,
      academia,
      sub11,
      sub13,
      juan: await personaDe(juan.id),
      lucas: await personaDe(lucas.id),
    };
  };

  /** Mensualidad de $80.000, Sub-13 a $100.000, vence el 10, 10% hasta el 5, activos desde enero de 2027. */
  const configurar = async (academiaId: string, sub13Id: string) => {
    await cobros.configurar(academiaId, { campo: 'valor', valor: 80000 }, null);
    await cobros.configurar(
      academiaId,
      { campo: 'pronto_pago', prontoPago: { porcentaje: 10, hastaDia: 5 } },
      null,
    );
    await cobros.guardarValorEquipo(academiaId, sub13Id, 100000);
    await cobros.activar(academiaId, null, '2026-12-15');
  };

  const cuentasDe = (academiaId: string) =>
    db.db.execute(
      sql`select c.id, p.nombre, c.concepto, c.descripcion, c.anio, c.mes, c.valor_base,
                 c.descuento_nino, c.valor, c.valor_pronto_pago, c.pronto_pago_hasta::text,
                 c.vence_en::text, c.estado, c.pagado, c.modalidad, c.descuento_aplicado,
                 c.motivo_anulacion, c.reemplaza_a, c.valor_yako
          from cuentas_cobro c join personas p on p.id = c.persona_id
          where c.academia_id = ${academiaId} order by c.anio, c.mes, p.nombre, c.creado_en`,
    );

  it('sin configurar o con los cobros apagados no sale ninguna mensualidad', async () => {
    const { academia } = await escenario('Apagada');

    expect(await cobros.generarMensualidades('2027-03-01', academia.id)).toBe(0);

    await cobros.configurar(academia.id, { campo: 'valor', valor: 80000 }, null);
    expect(await cobros.generarMensualidades('2027-03-01', academia.id)).toBe(0);

    // Activada a mitad de mes: empieza el mes siguiente.
    expect(await cobros.activar(academia.id, null, '2027-03-15')).toEqual({
      tipo: 'activado',
      desde: '2027-04-01',
      generadas: 0,
    });
    expect(await cobros.generarMensualidades('2027-03-16', academia.id)).toBe(0);
    expect(await cobros.generarMensualidades('2027-04-01', academia.id)).toBe(2);

    await cobros.pausar(academia.id, null);
    expect(await cobros.generarMensualidades('2027-05-01', academia.id)).toBe(0);
  });

  it('genera la mensualidad del mes con el valor del equipo, congela el pronto pago y avisa al papá', async () => {
    const { academia, sub13, papa } = await escenario('Generacion');
    await configurar(academia.id, sub13.id);

    adaptador.limpiar();
    expect(await cobros.generarMensualidades('2027-03-01', academia.id)).toBe(2);
    // Correrlo de nuevo no duplica.
    expect(await cobros.generarMensualidades('2027-03-02', academia.id)).toBe(0);

    const [juan, lucas] = await cuentasDe(academia.id);
    expect(juan).toMatchObject({
      nombre: 'Juan',
      valor_base: 80000,
      valor: 80000,
      valor_pronto_pago: 72000,
      pronto_pago_hasta: '2027-03-05',
      vence_en: '2027-03-10',
      estado: 'pendiente',
    });
    // Lucas juega también en Sub-13: paga la más alta, una sola vez.
    expect(lucas).toMatchObject({ nombre: 'Lucas', valor_base: 100000, valor_pronto_pago: 90000 });

    const aviso = textosA(papa.chatId).join('\n');
    expect(aviso).toContain('marzo de 2027 de Juan');
    expect(aviso).toContain('ahorras');

    // Cambiar la configuración no toca la cuenta que ya salió.
    await cobros.configurar(academia.id, { campo: 'pronto_pago', prontoPago: null }, null);
    const [despues] = await cuentasDe(academia.id);
    expect(despues.valor_pronto_pago).toBe(72000);
  });

  it('un equipo con tarifa propia menor no rebaja a quien también juega en uno con la general', async () => {
    const { academia, sub11 } = await escenario('Tarifas');
    await cobros.configurar(academia.id, { campo: 'valor', valor: 80000 }, null);
    // Sub-11 rebajado a 60.000; Sub-13 sin valor propio (usa la general).
    await cobros.guardarValorEquipo(academia.id, sub11.id, 60000);
    expect(await cobros.guardarValorEquipo(academia.id, sub11.id, 0)).toBe(false);
    await cobros.activar(academia.id, null, '2026-12-15');

    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [juan, lucas] = await cuentasDe(academia.id);

    expect(juan).toMatchObject({ nombre: 'Juan', valor_base: 60000 });
    expect(lucas).toMatchObject({ nombre: 'Lucas', valor_base: 80000 });
  });

  it('no cobra a un niño inactivo sin ficha en un equipo, ni en una academia en solo lectura', async () => {
    const { academia, sub13 } = await escenario('Inactivos');
    await configurar(academia.id, sub13.id);
    await db.db.execute(
      sql`insert into personas (nombre, academia_id, estado) values ('Sin ficha', ${academia.id}, 'inactivo'), ('Activo sin equipo', ${academia.id}, 'activo')`,
    );

    await db.db.execute(
      sql`update cuentas_academia set estado = 'solo_lectura' where academia_id = ${academia.id}`,
    );
    expect(await cobros.generarMensualidades('2027-03-01', academia.id)).toBe(0);

    await db.db.execute(
      sql`update cuentas_academia set estado = 'al_dia' where academia_id = ${academia.id}`,
    );
    expect(await cobros.generarMensualidades('2027-03-01', academia.id)).toBe(3);
    const nombres = (await cuentasDe(academia.id)).map((c) => c.nombre);
    expect(nombres).toEqual(['Activo sin equipo', 'Juan', 'Lucas']);
  });

  it('activar el día 1 genera la mensualidad de ese mes en el acto', async () => {
    const { academia } = await escenario('DiaUno');
    await cobros.configurar(academia.id, { campo: 'valor', valor: 80000 }, null);

    expect(await cobros.activar(academia.id, null, '2027-06-01')).toEqual({
      tipo: 'activado',
      desde: '2027-06-01',
      generadas: 2,
    });
  });

  it('la configuración rechaza valores fuera de rango sin tocar lo guardado', async () => {
    const { academia, juan } = await escenario('Rangos');
    await cobros.configurar(academia.id, { campo: 'vencimiento', dia: 5 }, null);

    expect(
      await cobros.configurar(
        academia.id,
        { campo: 'pronto_pago', prontoPago: { porcentaje: 10, hastaDia: 8 } },
        null,
      ),
    ).toEqual({ tipo: 'invalido', motivo: 'pronto_despues_de_vencer' });
    expect(await cobros.configurar(academia.id, { campo: 'valor', valor: 0 }, null)).toEqual({
      tipo: 'invalido',
      motivo: 'valor',
    });
    expect(
      await cobros.guardarDescuento(academia.id, juan, { tipo: 'porcentaje', valor: 120 }, null),
    ).toBe(false);
    expect((await cobros.configuracion(academia.id)).diaVencimiento).toBe(5);
  });

  it('becas y descuentos: se congelan en la cuenta; la beca completa no genera cobro', async () => {
    const { academia, sub13, juan, lucas } = await escenario('Becas');
    await configurar(academia.id, sub13.id);
    await cobros.guardarDescuento(academia.id, juan, { tipo: 'beca' }, null);
    await cobros.guardarDescuento(academia.id, lucas, { tipo: 'porcentaje', valor: 50 }, null);

    expect(await cobros.generarMensualidades('2027-03-01', academia.id)).toBe(1);
    const [cuenta] = await cuentasDe(academia.id);

    expect(cuenta).toMatchObject({
      nombre: 'Lucas',
      valor_base: 100000,
      descuento_nino: 50000,
      valor: 50000,
      valor_pronto_pago: 45000,
    });
  });

  it('abonos, pronto pago, en fecha y tardío quedan registrados en la cuenta', async () => {
    const { academia, sub13, papa } = await escenario('Pagos');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    await cobros.generarMensualidades('2027-04-01', academia.id);
    await cobros.generarMensualidades('2027-05-01', academia.id);
    const [juanMarzo, lucasMarzo, juanAbril, , juanMayo] = await cuentasDe(academia.id);
    const pagar = (cuentaId: unknown, monto: number, hoy: string) =>
      cobros.registrarPago({
        academiaId: academia.id,
        cuentaId: cuentaId as string,
        monto,
        medio: 'efectivo',
        hoy,
      });

    // Marzo de Juan: dos abonos dentro del plazo de pronto pago.
    adaptador.limpiar();
    expect(await pagar(juanMarzo.id, 40000, '2027-03-02')).toMatchObject({
      tipo: 'registrado',
      estado: { pagada: false, saldo: 32000 },
    });
    expect(textosA(papa.chatId).some((t) => t?.includes('abono'))).toBe(true);
    expect(await pagar(juanMarzo.id, 40000, '2027-03-04')).toEqual({
      tipo: 'excede',
      saldo: 32000,
    });
    expect(await pagar(juanMarzo.id, 32000, '2027-03-05')).toMatchObject({
      estado: { pagada: true, modalidad: 'pronto_pago', descuentoAplicado: 8000 },
    });
    expect(await pagar(juanMarzo.id, 1000, '2027-03-06')).toEqual({ tipo: 'no_pendiente' });

    // Marzo de Lucas: completo después del pronto pago, antes del vencimiento.
    expect(await pagar(lucasMarzo.id, 100000, '2027-03-08')).toMatchObject({
      estado: { pagada: true, modalidad: 'en_fecha', descuentoAplicado: 0 },
    });

    // Abril de Juan: tardío.
    expect(await pagar(juanAbril.id, 80000, '2027-04-20')).toMatchObject({
      estado: { pagada: true, modalidad: 'tardio' },
    });

    // Datos inválidos y anular.
    expect(await pagar(juanMayo.id, 0, '2027-05-02')).toEqual({ tipo: 'monto_invalido' });
    expect(await pagar('no-es-un-uuid', 100, '2027-05-02')).toEqual({ tipo: 'no_existe' });
    await pagar(juanMayo.id, 1000, '2027-05-02');
    expect(await cobros.anular(academia.id, juanMayo.id as string, null)).toEqual({
      tipo: 'tiene_pagos',
    });

    const cuentas = await cuentasDe(academia.id);
    expect(cuentas.map((c) => [c.nombre, c.mes, c.estado, c.modalidad])).toEqual([
      ['Juan', 3, 'pagada', 'pronto_pago'],
      ['Lucas', 3, 'pagada', 'en_fecha'],
      ['Juan', 4, 'pagada', 'tardio'],
      ['Lucas', 4, 'pendiente', null],
      ['Juan', 5, 'pendiente', null],
      ['Lucas', 5, 'pendiente', null],
    ]);

    const lucasMayo = cuentas[5];
    expect(await cobros.anular(academia.id, lucasMayo.id as string, null)).toEqual({
      tipo: 'anulada',
    });

    // Cartera al 12 de mayo: Lucas debe abril (vencido) y Juan el saldo de mayo.
    const cartera = await cobros.cartera(academia.id, '2027-05-12');
    expect(cartera.pendientes.map((p) => [p.nombre, p.saldo, p.diasAtraso])).toEqual([
      ['Lucas', 100000, 32],
      ['Juan', 79000, 2],
    ]);
    expect(cartera.totalVencido).toBe(179000);
    expect(cartera.mes).toMatchObject({ generadas: 1, pagadas: 0 });
  });

  it('por el bot: el admin configura, registra un abono y ve la cartera; el papá ve /mispagos', async () => {
    const { academia, admin, papa, sub13, juan } = await escenario('Bot');

    await procesador.procesar(textoDePrueba('/cobros', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Apagados');

    await procesador.procesar(seleccionDePrueba('cb:valor', admin));
    await procesador.procesar(textoDePrueba('0', admin));
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.invalido.valor);
    await procesador.procesar(textoDePrueba('80.000', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain(textos.guardado);

    await procesador.procesar(seleccionDePrueba('cb:pronto', admin));
    await procesador.procesar(textoDePrueba('20 15', admin));
    // El pronto pago no puede terminar después del vencimiento (día 10).
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.invalido.pronto_despues_de_vencer);
    await procesador.procesar(textoDePrueba('10% 5', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('10% pagando hasta el día 5');

    await procesador.procesar(seleccionDePrueba('cb:equipos', admin));
    await procesador.procesar(seleccionDePrueba(`cb:e:${sub13.id}`, admin));
    await procesador.procesar(textoDePrueba('100000', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain(textos.valorEquipoGuardado);
    await procesador.procesar(seleccionDePrueba('cb:volver', admin));

    await procesador.procesar(seleccionDePrueba('cb:desc', admin));
    await procesador.procesar(seleccionDePrueba(`cb:n:${juan}`, admin));
    await procesador.procesar(textoDePrueba('25%', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Juan: 25% de descuento');

    await procesador.procesar(seleccionDePrueba('cb:activar', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Cobros activos');
    await procesador.procesar(seleccionDePrueba('cb:listo', admin));

    // Período lejano: los flujos del bot registran con la fecha real.
    await cobros.generarMensualidades('2099-03-01', academia.id);

    adaptador.limpiar();
    await procesador.procesar(textoDePrueba('/cobros', admin));
    await procesador.procesar(seleccionDePrueba('cb:pago', admin));
    const botones = adaptador.ultimo.respuesta.botones?.map((b) => b.texto) ?? [];
    expect(botones).toEqual(expect.arrayContaining([expect.stringContaining('Juan')]));

    await procesador.procesar(seleccionDePrueba(`cb:n:${juan}`, admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('¿Qué día pagó?');
    await procesador.procesar(textoDePrueba('mañana', admin));
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.fechaInvalida);
    await procesador.procesar(seleccionDePrueba('cb:hoy', admin));
    // Juan: 80.000 − 25% = 60.000; con pronto pago, 54.000.
    expect(adaptador.ultimo.respuesta.texto).toMatch(/Saldo con pronto pago.*54\.000/);
    await procesador.procesar(textoDePrueba('20000', admin));
    await procesador.procesar(seleccionDePrueba('cb:m:transferencia', admin));
    expect(adaptador.ultimo.respuesta.texto).toMatch(
      /Abono de .*20\.000.*Saldo de Juan: .*34\.000/,
    );

    adaptador.limpiar();
    await procesador.procesar(seleccionDePrueba('cb:listo', admin));
    await procesador.procesar(textoDePrueba('/cartera', admin));
    const cartera = adaptador.ultimo.respuesta.texto ?? '';
    expect(cartera).toContain('Cartera de COB Bot');
    expect(cartera).toMatch(/Juan \(Sub-11\): .*34\.000/);

    adaptador.limpiar();
    await procesador.procesar(textoDePrueba('/mispagos', papa));
    const mios = adaptador.ultimo.respuesta.texto ?? '';
    expect(mios).toContain('Juan — COB Bot');
    // Debe 40.000 (60.000 − 20.000) si se pasa el plazo; 34.000 con pronto pago.
    expect(mios).toMatch(
      /marzo de 2099: debes [^.]*40\.000, vence el 10 mar 2099\. Si pagas hasta el 5 mar 2099 son [^.]*34\.000/,
    );
    expect(mios).not.toContain('Lucas');
  });

  it('/mispagos sin hijos vinculados lo explica', async () => {
    const alguien = await usuario();

    await procesador.procesar(textoDePrueba('/mispagos', alguien));
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.sinHijos);
  });

  it('en solo lectura /cartera sigue andando y /cobros no', async () => {
    const { academia, admin } = await escenario('Bloqueada');
    await db.db.execute(
      sql`update cuentas_academia set estado = 'solo_lectura' where academia_id = ${academia.id}`,
    );

    await procesador.procesar(textoDePrueba('/cobros', admin));
    expect(adaptador.ultimo.respuesta.texto).toBe(textosFacturacion.bloqueado());

    await procesador.procesar(textoDePrueba('/cartera', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Cartera de COB Bloqueada');
  });

  it('la tarea diaria genera las mensualidades', async () => {
    const { academia, sub13 } = await escenario('Tarea');
    await configurar(academia.id, sub13.id);

    const { resultados, fallidas } = await app.get(TareasDiarias).correr('2027-03-01');
    expect(fallidas).toEqual([]);
    expect(resultados.mensualidades).toBeGreaterThanOrEqual(2);
    expect(resultados).toHaveProperty('recordatorios_cobro');
    expect(await cuentasDe(academia.id)).toHaveLength(2);
  });

  it('el pago se registra con el día real: dentro del plazo vale el pronto pago aunque se anote después', async () => {
    const { academia, sub13 } = await escenario('FechaReal');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [juan, lucas] = await cuentasDe(academia.id);
    const pagar = (cuentaId: unknown, monto: number, fecha: string, hoy: string) =>
      cobros.registrarPago({
        academiaId: academia.id,
        cuentaId: cuentaId as string,
        monto,
        medio: 'transferencia',
        fecha,
        hoy,
      });

    // Pagó el 4 (con descuento: 72.000) y el admin lo anota el 8.
    expect(await pagar(juan.id, 72000, '2027-03-04', '2027-03-08')).toMatchObject({
      estado: { pagada: true, modalidad: 'pronto_pago', pagadaEn: '2027-03-04' },
    });

    // Una fecha futura o de hace más de 90 días no se acepta.
    expect(await pagar(lucas.id, 1000, '2027-03-09', '2027-03-08')).toEqual({
      tipo: 'fecha_invalida',
    });
    expect(await pagar(lucas.id, 1000, '2026-12-01', '2027-03-08')).toEqual({
      tipo: 'fecha_invalida',
    });

    // El saldo es el del día del pago: el 12 ya no hay descuento y fue tardío.
    expect(await pagar(lucas.id, 100000, '2027-03-12', '2027-03-15')).toMatchObject({
      estado: { pagada: true, modalidad: 'tardio', pagadaEn: '2027-03-12' },
    });
    const [pago] = await db.db.execute(
      sql`select fecha::text from pagos_cobro where cuenta_id = ${lucas.id as string}`,
    );
    expect(pago.fecha).toBe('2027-03-12');
  });

  it('anular para no cobrar no la vuelve a generar; corregir la genera con la configuración de hoy', async () => {
    const { academia, sub13, juan, papa } = await escenario('Reemitir');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [juanMarzo, lucasMarzo] = await cuentasDe(academia.id);

    // Lucas: no cobrar. La tarea del día siguiente no la regenera.
    await cobros.anular(academia.id, lucasMarzo.id as string, null);
    expect(await cobros.generarMensualidades('2027-03-02', academia.id)).toBe(0);

    // Juan salió sin su descuento: se lo ponen y la corrigen.
    await cobros.guardarDescuento(academia.id, juan, { tipo: 'porcentaje', valor: 50 }, null);
    adaptador.limpiar();
    expect(await cobros.reemitir(academia.id, juanMarzo.id as string, null, '2027-03-02')).toEqual({
      tipo: 'reemitida',
      valor: 40000,
      venceEn: '2027-03-10',
    });
    expect(textosA(papa.chatId).join('\n')).toMatch(
      /corrigió la mensualidad de marzo de 2027 de Juan/,
    );
    expect(await cobros.generarMensualidades('2027-03-03', academia.id)).toBe(0);

    const cuentas = await cuentasDe(academia.id);
    expect(
      cuentas.map((c) => [c.nombre, c.estado, c.motivo_anulacion, c.valor, c.valor_pronto_pago]),
    ).toEqual([
      ['Juan', 'anulada', 'reemitir', 80000, 72000],
      ['Juan', 'pendiente', null, 40000, 36000],
      ['Lucas', 'anulada', 'no_cobrar', 100000, 90000],
    ]);
    expect(cuentas[1].reemplaza_a).toBe(juanMarzo.id);

    // Con abonos no se corrige; con beca completa queda anulada sin reemplazo.
    const nueva = cuentas[1].id as string;
    await cobros.registrarPago({
      academiaId: academia.id,
      cuentaId: nueva,
      monto: 1000,
      medio: 'efectivo',
      hoy: '2027-03-03',
    });
    expect(await cobros.reemitir(academia.id, nueva, null, '2027-03-03')).toEqual({
      tipo: 'tiene_pagos',
    });

    await cobros.generarMensualidades('2027-04-01', academia.id);
    await cobros.guardarDescuento(academia.id, juan, { tipo: 'beca' }, null);
    const juanAbril = (await cuentasDe(academia.id)).find(
      (c) => c.nombre === 'Juan' && c.mes === 4,
    );
    expect(await cobros.reemitir(academia.id, juanAbril?.id as string, null, '2027-04-02')).toEqual(
      { tipo: 'sin_cobro' },
    );
    await cobros.guardarDescuento(academia.id, juan, null, null);
    expect(await cobros.generarMensualidades('2027-04-03', academia.id)).toBe(0);
  });

  it('cobro puntual a un equipo, a un niño o a toda la academia, con abonos y en /mispagos', async () => {
    const { academia, sub13, juan, papa } = await escenario('Puntual');
    const hoy = '2027-02-10';
    const crear = (
      destino: Parameters<CobrosService['crearCobroPuntual']>[0]['destino'],
      extra: Partial<Parameters<CobrosService['crearCobroPuntual']>[0]> = {},
    ) =>
      cobros.crearCobroPuntual({
        academiaId: academia.id,
        concepto: 'torneo',
        descripcion: 'Copa Navidad',
        valor: 50000,
        venceEn: '2027-02-28',
        destino,
        usuarioId: null,
        hoy,
        ...extra,
      });

    // Validaciones.
    expect(await crear({ tipo: 'academia' }, { valor: 0 })).toEqual({
      tipo: 'invalido',
      motivo: 'valor',
    });
    expect(await crear({ tipo: 'academia' }, { venceEn: '2027-02-09' })).toEqual({
      tipo: 'invalido',
      motivo: 'vencimiento',
    });
    expect(await crear({ tipo: 'academia' }, { concepto: 'otro', descripcion: ' ' })).toEqual({
      tipo: 'invalido',
      motivo: 'descripcion',
    });

    // Al equipo Sub-13: solo Lucas.
    expect(await crear({ tipo: 'equipo', equipoId: sub13.id })).toEqual({
      tipo: 'creado',
      cantidad: 1,
    });
    // A Juan, una matrícula sin detalle; le llega el aviso al papá.
    adaptador.limpiar();
    expect(
      await crear(
        { tipo: 'nino', personaId: juan },
        { concepto: 'matricula', descripcion: null, valor: 150000 },
      ),
    ).toEqual({ tipo: 'creado', cantidad: 1 });
    expect(textosA(papa.chatId).join('\n')).toMatch(/Matrícula, .*150\.000, vence el 28 feb 2027/);
    // A toda la academia: también al niño activo que todavía no tiene equipo.
    await db.db.execute(
      sql`insert into personas (nombre, academia_id, estado) values ('Activo sin equipo', ${academia.id}, 'activo')`,
    );
    expect(
      await crear({ tipo: 'academia' }, { concepto: 'uniforme', descripcion: 'Talla 10' }),
    ).toEqual({ tipo: 'creado', cantidad: 3 });

    const cuentas = await cuentasDe(academia.id);
    expect(cuentas.map((c) => [c.nombre, c.concepto, c.descripcion, c.valor])).toEqual([
      ['Activo sin equipo', 'uniforme', 'Talla 10', 50000],
      ['Juan', 'matricula', null, 150000],
      ['Juan', 'uniforme', 'Talla 10', 50000],
      ['Lucas', 'torneo', 'Copa Navidad', 50000],
      ['Lucas', 'uniforme', 'Talla 10', 50000],
    ]);

    // Abono a la matrícula: el aviso nombra el cobro.
    adaptador.limpiar();
    expect(
      await cobros.registrarPago({
        academiaId: academia.id,
        cuentaId: cuentas[1].id as string,
        monto: 50000,
        medio: 'efectivo',
        hoy: '2027-02-12',
      }),
    ).toMatchObject({ estado: { pagada: false, saldo: 100000 } });
    expect(textosA(papa.chatId).join('\n')).toContain('abono de $ 50.000 a «Matrícula» de Juan');

    // En la cartera cuentan como deuda, pero no en el resumen de mensualidades.
    const cartera = await cobros.cartera(academia.id, '2027-02-12');
    expect(cartera.pendientes.map((p) => [p.nombre, p.saldo, p.cuentas])).toEqual([
      ['Juan', 150000, 2],
      ['Lucas', 100000, 2],
      ['Activo sin equipo', 50000, 1],
    ]);
    expect(cartera.mes.generadas).toBe(0);

    const [hijo] = await cobros.cuentasDeUsuario(papa.usuarioId, '2027-02-12');
    expect(hijo.pendientes.map((c) => [c.concepto, c.descripcion])).toEqual([
      ['matricula', null],
      ['uniforme', 'Talla 10'],
    ]);
  });

  it('recordatorios: fin del pronto pago, vencimiento y atraso, una vez cada uno', async () => {
    const { academia, sub13, papa } = await escenario('Recordatorios');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [, lucas] = await cuentasDe(academia.id);
    const enviados = async () =>
      (
        await db.db.execute(
          sql`select p.nombre, r.tipo from recordatorios_cobro r
              join cuentas_cobro c on c.id = r.cuenta_id join personas p on p.id = c.persona_id
              where c.academia_id = ${academia.id} order by r.enviado_en, p.nombre`,
        )
      ).map((r) => `${r.nombre as string}:${r.tipo as string}`);

    await cobros.enviarRecordatorios('2027-03-02');
    expect(await enviados()).toEqual([]);

    adaptador.limpiar();
    await cobros.enviarRecordatorios('2027-03-03');
    await cobros.enviarRecordatorios('2027-03-03');
    // Lucas no tiene papás vinculados: no queda registrado, para que le
    // llegue si se vinculan antes del plazo.
    expect(await enviados()).toEqual(['Juan:pronto_pago']);
    const avisos = textosA(papa.chatId);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/hasta el 5 mar 2027 son .*72\.000 y ahorras .*8\.000/);

    // Lucas paga; Juan no.
    await cobros.registrarPago({
      academiaId: academia.id,
      cuentaId: lucas.id as string,
      monto: 90000,
      medio: 'efectivo',
      hoy: '2027-03-04',
    });
    await cobros.enviarRecordatorios('2027-03-09');
    await cobros.enviarRecordatorios('2027-03-13');
    await cobros.enviarRecordatorios('2027-03-20');

    // En solo lectura no sale nada.
    await db.db.execute(
      sql`update cuentas_academia set estado = 'solo_lectura' where academia_id = ${academia.id}`,
    );
    await cobros.enviarRecordatorios('2027-04-15');

    expect(await enviados()).toEqual([
      'Juan:pronto_pago',
      'Juan:vence',
      'Juan:atraso_3',
      'Juan:atraso_10',
    ]);
  });

  it('por el bot: cobro puntual a un equipo, pago con fecha y corrección de una mensualidad', async () => {
    const { academia, admin, papa, sub13, juan, lucas } = await escenario('BotPuntual');
    await cobros.configurar(academia.id, { campo: 'valor', valor: 80000 }, null);
    await cobros.activar(academia.id, null, '2026-12-15');

    await procesador.procesar(textoDePrueba('/cobros', admin));
    await procesador.procesar(seleccionDePrueba('cb:puntual', admin));
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.preguntaConcepto);
    await procesador.procesar(seleccionDePrueba('cb:k:uniforme', admin));
    await procesador.procesar(textoDePrueba('Talla 10', admin));
    await procesador.procesar(textoDePrueba('0', admin));
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.invalidoPuntual.valor);
    await procesador.procesar(textoDePrueba('50.000', admin));
    await procesador.procesar(textoDePrueba('ayer', admin));
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.invalidoPuntual.vencimiento);
    await procesador.procesar(textoDePrueba('mañana', admin));
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.preguntaDestino);
    await procesador.procesar(seleccionDePrueba('cb:de', admin));
    await procesador.procesar(seleccionDePrueba(`cb:e:${sub13.id}`, admin));
    expect(adaptador.ultimo.respuesta.texto).toMatch(
      /Uniforme: Talla 10: .*50\.000 por niño, vence mañana\.\nPara: Sub-13 \(1 niño activo, total .*50\.000\)/,
    );
    // Doble toque en Crear: el segundo no duplica.
    const crear = adaptador.ultimo.respuesta.botones?.find((b) => b.id.startsWith('cb:crear:'));
    await procesador.procesar(seleccionDePrueba(crear?.id ?? '', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain(textos.cobroCreado(1));
    expect(
      await cobros.crearCobroPuntual({
        academiaId: academia.id,
        concepto: 'uniforme',
        descripcion: 'Talla 10',
        valor: 50000,
        venceEn: '2099-01-01',
        destino: { tipo: 'equipo', equipoId: sub13.id },
        usuarioId: null,
        solicitud: crear?.id.slice('cb:crear:'.length),
        hoy: '2098-12-31',
      }),
    ).toEqual({ tipo: 'ya_creado' });
    expect((await cuentasDe(academia.id)).filter((c) => c.concepto === 'uniforme')).toHaveLength(1);

    // Lucas paga el uniforme: fecha de ayer, completo, en efectivo.
    await procesador.procesar(seleccionDePrueba('cb:pago', admin));
    await procesador.procesar(seleccionDePrueba(`cb:n:${lucas}`, admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Uniforme: Talla 10 de Lucas');
    await procesador.procesar(seleccionDePrueba('cb:ayer', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Pago ayer');
    await procesador.procesar(seleccionDePrueba('cb:completo', admin));
    await procesador.procesar(seleccionDePrueba('cb:m:efectivo', admin));
    expect(adaptador.ultimo.respuesta.texto).toMatch(/Lucas quedó al día \(en fecha\)/);

    // Mensualidad de Juan en un período lejano; la corrige después de darle beca parcial.
    await cobros.generarMensualidades('2099-03-01', academia.id);
    await cobros.guardarDescuento(academia.id, juan, { tipo: 'valor_fijo', valor: 60000 }, null);
    adaptador.limpiar();
    await procesador.procesar(seleccionDePrueba('cb:pago', admin));
    await procesador.procesar(seleccionDePrueba(`cb:n:${juan}`, admin));
    await procesador.procesar(seleccionDePrueba('cb:anular', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain(
      '¿Por qué anulas la mensualidad de marzo de 2099 de Juan?',
    );
    expect(adaptador.ultimo.respuesta.botones?.map((b) => b.id)).toEqual([
      'cb:nocobrar',
      'cb:reemitir',
      'cb:volver',
    ]);
    await procesador.procesar(seleccionDePrueba('cb:reemitir', admin));
    expect(adaptador.ultimo.respuesta.texto).toMatch(
      /Mensualidad corregida: ahora es de .*60\.000 y vence el 10 mar 2099/,
    );
    expect(textosA(papa.chatId).join('\n')).toContain('corrigió la mensualidad de marzo de 2099');
  });

  it('corregir la mensualidad de un mes pasado de un niño que ya está inactivo no le perdona la deuda', async () => {
    const { academia, sub13, juan } = await escenario('ReemitirInactivo');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [juanMarzo] = await cuentasDe(academia.id);
    await db.db.execute(sql`update personas set estado = 'inactivo' where id = ${juan}`);

    await cobros.guardarDescuento(academia.id, juan, { tipo: 'porcentaje', valor: 50 }, null);
    expect(await cobros.reemitir(academia.id, juanMarzo.id as string, null, '2027-04-02')).toEqual({
      tipo: 'reemitida',
      valor: 40000,
      venceEn: '2027-03-10',
    });
  });

  it('un abono olvidado con fecha dentro del plazo no deja saldo negativo', async () => {
    const { academia, sub13, juan: juanId } = await escenario('AbonoTarde');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [juan] = await cuentasDe(academia.id);
    const pagar = (monto: number, fecha: string) =>
      cobros.registrarPago({
        academiaId: academia.id,
        cuentaId: juan.id as string,
        monto,
        medio: 'efectivo',
        fecha,
        hoy: '2027-03-08',
      });

    // El 7 abonaron 75.000 de 80.000; faltan 5.000, que habían dado el 4.
    await pagar(75000, '2027-03-07');
    const [alDia4] = await cobros.pendientesDe(academia.id, juanId, '2027-03-04');
    expect(alDia4?.estado).toMatchObject({ pagada: false, saldo: 5000 });
    expect(await pagar(5000, '2027-03-04')).toMatchObject({
      estado: { pagada: true, modalidad: 'en_fecha' },
    });
  });

  // --- Entrega 2b ---

  const esPdf = (r: { documento?: { contenido: Buffer } }) =>
    r.documento?.contenido.subarray(0, 5).toString() === '%PDF-';

  it('valor de Yako: línea aparte sin pronto pago; ni a becados ni en academias exentas', async () => {
    const { academia, sub13, papa, juan: juanId } = await escenario('Yako');
    await configurar(academia.id, sub13.id);
    await cobros.guardarDescuento(
      academia.id,
      await personaLucas(academia.id),
      { tipo: 'beca' },
      null,
    );

    // Con tarifa base de tabla (5000), al encender «Sumar» sin valor previo guarda el mínimo (8400).
    expect((await cobros.configuracion(academia.id)).valorYako).toBe(5000);
    await cobros.configurar(academia.id, { campo: 'valor_yako', sumar: true }, null);
    expect((await cobros.configuracion(academia.id)).valorYakoFamilia).toBe(8400);

    // Rechaza valores por debajo del mínimo o por encima del tope máximo ($100.000).
    expect(
      await cobros.configurar(academia.id, { campo: 'valor_yako_familia', valor: 3000 }, null),
    ).toEqual({ tipo: 'invalido', motivo: 'valor_yako_minimo' });
    expect(
      await cobros.configurar(academia.id, { campo: 'valor_yako_familia', valor: 500_000 }, null),
    ).toEqual({ tipo: 'invalido', motivo: 'valor' });

    adaptador.limpiar();
    expect(await cobros.generarMensualidades('2027-03-01', academia.id)).toBe(1);

    const [juan] = await cuentasDe(academia.id);
    // 80.000 + 8.400; el 10% de pronto pago solo sobre los 80.000.
    expect(juan).toMatchObject({
      nombre: 'Juan',
      valor_base: 80000,
      valor_yako: 8400,
      valor: 88400,
      valor_pronto_pago: 80400,
    });
    expect(textosA(papa.chatId).join('\n')).toMatch(
      /88\.400 \(mensualidad .*80\.000 \+ plataforma Yako .*8\.400\)/,
    );

    const [pendiente] = await cobros.pendientesDe(academia.id, juanId, '2027-03-02');
    expect(pendiente.valorYako).toBe(8400);
    expect(
      await cobros.registrarPago({
        academiaId: academia.id,
        cuentaId: juan.id as string,
        monto: 80400,
        medio: 'efectivo',
        fecha: '2027-03-04',
        hoy: '2027-03-04',
      }),
    ).toMatchObject({
      estado: { pagada: true, modalidad: 'pronto_pago', descuentoAplicado: 8000 },
    });

    // Subir la tarifa base no bloquea cambiar otro campo (ej. vencimiento) ni apagar «Sumar».
    const antesPrecio = process.env.YAKO_PRECIO_POR_NINO;
    process.env.YAKO_PRECIO_POR_NINO = '7000';
    try {
      expect(await cobros.configurar(academia.id, { campo: 'vencimiento', dia: 12 }, null)).toEqual(
        { tipo: 'guardado' },
      );
      expect(
        await cobros.configurar(academia.id, { campo: 'valor_yako', sumar: false }, null),
      ).toEqual({ tipo: 'guardado' });
    } finally {
      if (antesPrecio === undefined) delete process.env.YAKO_PRECIO_POR_NINO;
      else process.env.YAKO_PRECIO_POR_NINO = antesPrecio;
    }

    // Exenta: Yako no le cobra a la academia, así que no se traslada nada.
    await db.db.execute(
      sql`update cuentas_academia set estado = 'exenta' where academia_id = ${academia.id}`,
    );
    expect((await cobros.configuracion(academia.id)).valorYako).toBe(0);
    await cobros.generarMensualidades('2027-04-01', academia.id);
    const abril = (await cuentasDe(academia.id)).find((c) => c.mes === 4);
    expect(abril).toMatchObject({ valor_yako: 0, valor: 80000 });
  });

  /** Beca completa a Lucas: así el escenario tiene un solo niño con cobro. */
  const personaLucas = async (academiaId: string) => {
    const [fila] = await db.db.execute(
      sql`select id from personas where academia_id = ${academiaId} and nombre = 'Lucas'`,
    );
    return fila.id as string;
  };

  it('comprobante: consecutivo por academia, en PDF para el admin y el papá, para nadie más', async () => {
    const { academia, sub13, admin, papa } = await escenario('Comprobante');
    const otra = await escenario('Comprobante Otra');
    await configurar(academia.id, sub13.id);
    await configurar(otra.academia.id, otra.sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    await cobros.generarMensualidades('2027-03-01', otra.academia.id);

    const [juan] = await cuentasDe(academia.id);
    const [juanOtra] = await cuentasDe(otra.academia.id);
    const pagar = (academiaId: string, cuentaId: string, monto: number) =>
      cobros.registrarPago({
        academiaId,
        cuentaId,
        monto,
        medio: 'transferencia',
        referencia: 'TR-1',
        fecha: '2027-03-04',
        hoy: '2027-03-04',
      });

    const primero = await pagar(academia.id, juan.id as string, 30000);
    const segundo = await pagar(academia.id, juan.id as string, 42000);
    const deOtra = await pagar(otra.academia.id, juanOtra.id as string, 10000);

    expect([primero, segundo, deOtra].map((r) => r.tipo === 'registrado' && r.numero)).toEqual([
      1, 2, 1,
    ]);
    if (primero.tipo !== 'registrado' || segundo.tipo !== 'registrado') throw new Error();

    const delPapa = await comprobantes.comprobante(primero.pagoId, papa.usuarioId);
    expect(delPapa.texto).toBe('📄 Comprobante Nº 0001 · Juan · Mensualidad de marzo de 2027');
    expect(esPdf(delPapa)).toBe(true);
    expect(delPapa.documento?.nombre).toMatch(/\.pdf$/);

    expect(esPdf(await comprobantes.comprobante(segundo.pagoId, admin.usuarioId))).toBe(true);

    // El admin de otra academia, un papá de otro niño o un id inventado: nada.
    for (const intento of [
      comprobantes.comprobante(primero.pagoId, otra.admin.usuarioId),
      comprobantes.comprobante(primero.pagoId, otra.papa.usuarioId),
      comprobantes.comprobante('00000000-0000-0000-0000-000000000000', admin.usuarioId),
      comprobantes.comprobante('no-es-uuid', admin.usuarioId),
    ]) {
      expect(await intento).toEqual({ texto: textos.noDisponible });
    }
  });

  it('paz y salvo: no con algo vencido, sí con algo por vencer; el admin elige de la lista', async () => {
    const { academia, sub13, admin, papa, juan: juanId, lucas } = await escenario('PazYSalvo');
    const otra = await escenario('PazYSalvo Otra');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [juan] = await cuentasDe(academia.id);

    // El 12 la de marzo ya venció (el 10).
    expect(await comprobantes.pazYSalvo(juanId, papa.usuarioId, '2027-03-12')).toEqual({
      texto: textos.sinPazYSalvo('Juan', 80000),
    });

    // Lista del admin: solo los que no tienen nada vencido.
    expect(
      (await comprobantes.pazYSalvo(`a.${academia.id}`, admin.usuarioId, '2027-03-12')).texto,
    ).toBe(textos.nadieEnPazYSalvo);

    await cobros.registrarPago({
      academiaId: academia.id,
      cuentaId: juan.id as string,
      monto: 80000,
      medio: 'efectivo',
      fecha: '2027-03-12',
      hoy: '2027-03-12',
    });

    const pdf = await comprobantes.pazYSalvo(juanId, papa.usuarioId, '2027-03-12');
    expect(pdf.texto).toBe('📄 Paz y salvo · Juan · 12 de marzo de 2027');
    expect(esPdf(pdf)).toBe(true);

    // Antes de vencer, con la de abril pendiente, también sale.
    await cobros.generarMensualidades('2027-04-01', academia.id);
    expect(esPdf(await comprobantes.pazYSalvo(juanId, papa.usuarioId, '2027-04-02'))).toBe(true);

    const lista = await comprobantes.pazYSalvo(`a.${academia.id}`, admin.usuarioId, '2027-03-12');
    expect(lista.texto).toBe(textos.elegirPazYSalvo(1));
    expect(lista.botones).toEqual([{ id: `cmd:pazysalvo:${juanId}`, texto: 'Juan' }]);

    // El papá no ve la lista ni el paz y salvo de un niño que no es suyo.
    for (const intento of [
      comprobantes.pazYSalvo(`a.${academia.id}`, papa.usuarioId, '2027-03-12'),
      comprobantes.pazYSalvo(lucas, papa.usuarioId, '2027-03-12'),
      comprobantes.pazYSalvo(juanId, otra.admin.usuarioId, '2027-03-12'),
    ]) {
      expect(await intento).toEqual({ texto: textos.noDisponible });
    }
  });

  it('la cartera marca a quien suele pagar tarde, deba hoy o no', async () => {
    const { academia, sub13 } = await escenario('Tarde');
    await configurar(academia.id, sub13.id);

    for (const [mes, dia] of [
      [1, '2027-01-20'],
      [2, '2027-02-25'],
    ] as const) {
      await cobros.generarMensualidades(`2027-0${mes}-01`, academia.id);
      const juan = (await cuentasDe(academia.id)).find((c) => c.nombre === 'Juan' && c.mes === mes);
      await cobros.registrarPago({
        academiaId: academia.id,
        cuentaId: juan?.id as string,
        monto: 80000,
        medio: 'efectivo',
        fecha: dia,
        hoy: dia,
      });
    }

    const historiales = await cobros.historialesDePago(academia.id);
    expect([...historiales.values()]).toEqual([{ pagadas: 2, tardias: 2, atrasoPromedio: 13 }]);

    const cartera = await cobros.cartera(academia.id, '2027-02-26');
    expect(cartera.sueleTarde.map((t) => t.nombre)).toEqual(['Juan']);
    // Juan ya no debe nada; Lucas debe, pero no tiene historial de atrasos.
    expect(cartera.pendientes.map((p) => [p.nombre, p.sueleTarde])).toEqual([['Lucas', false]]);
  });

  it('por el bot: comprobante al registrar el pago, botones en /mispagos y paz y salvo en /cartera', async () => {
    const { academia, sub13, admin, papa, juan } = await escenario('BotPdf');
    await configurar(academia.id, sub13.id);
    // Período lejano: los flujos del bot registran con la fecha real.
    await cobros.generarMensualidades('2099-03-01', academia.id);

    await procesador.procesar(textoDePrueba('/cobros', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Valor de Yako: no se suma');
    await procesador.procesar(seleccionDePrueba('cb:yako', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain(textos.yakoSumado(8400));
    expect(adaptador.ultimo.respuesta.texto).toMatch(/Valor de Yako: se suma .*8\.400/);
    expect(adaptador.ultimosBotones.map((b) => b.id)).toContain('cb:yako');

    await procesador.procesar(seleccionDePrueba('cb:pago', admin));
    await procesador.procesar(seleccionDePrueba(`cb:n:${juan}`, admin));
    await procesador.procesar(seleccionDePrueba('cb:hoy', admin));
    await procesador.procesar(textoDePrueba('20000', admin));
    await procesador.procesar(seleccionDePrueba('cb:m:efectivo', admin));

    const boton = adaptador.ultimosBotones.find((b) => b.id.startsWith('cmd:comprobante:'));
    expect(boton?.texto).toBe(textos.botonComprobanteRecien);

    adaptador.limpiar();
    await procesador.procesar(seleccionDePrueba(boton?.id ?? '', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain('Comprobante Nº 0001');
    expect(esPdf(adaptador.ultimo.respuesta)).toBe(true);
    // El flujo sigue: el menú responde.
    await procesador.procesar(seleccionDePrueba('cb:listo', admin));
    expect(adaptador.ultimo.respuesta.texto).toBe(textos.fin);

    adaptador.limpiar();
    await procesador.procesar(textoDePrueba('/mispagos', papa));
    const ids = adaptador.ultimosBotones.map((b) => b.id);
    expect(ids).toEqual([expect.stringMatching(/^cmd:comprobante:/), `cmd:pazysalvo:${juan}`]);
    expect(adaptador.ultimosBotones[0].texto).toMatch(/Nº 0001 · .*20\.000/);

    await procesador.procesar(seleccionDePrueba(`cmd:pazysalvo:${juan}`, papa));
    expect(esPdf(adaptador.ultimo.respuesta)).toBe(true);

    adaptador.limpiar();
    await procesador.procesar(textoDePrueba('/cartera', admin));
    expect(adaptador.ultimosBotones).toEqual([
      { id: `cmd:pazysalvo:a.${academia.id}`, texto: textos.botonPazYSalvo },
    ]);
    await procesador.procesar(seleccionDePrueba(`cmd:pazysalvo:a.${academia.id}`, admin));
    expect(adaptador.ultimosBotones.map((b) => b.texto)).toEqual(['Juan', 'Lucas']);
  });

  const filasDe = (doc: Awaited<ReturnType<ComprobantesService['documentoComprobante']>>) =>
    (doc?.bloques ?? [])
      .flatMap((b) => (b.tipo === 'tabla' ? b.filas : []))
      .map((f) => f.join(' | '))
      .join('\n');

  it('comprobante: el saldo pleno y el del pronto pago aparte; un abono con fecha atrasada no reabre el descuento', async () => {
    const { academia, sub13, admin } = await escenario('ComprobanteSaldo');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [juan] = await cuentasDe(academia.id);
    const pagar = (monto: number, fecha: string) =>
      cobros.registrarPago({
        academiaId: academia.id,
        cuentaId: juan.id as string,
        monto,
        medio: 'efectivo',
        fecha,
        hoy: '2027-03-08',
      });

    // Dentro del plazo: 80.000 (72.000 hasta el 5) − 30.000.
    const abono = await pagar(30000, '2027-03-04');
    if (abono.tipo !== 'registrado') throw new Error(abono.tipo);
    const dentro = filasDe(await comprobantes.documentoComprobante(abono.pagoId, admin.usuarioId));
    expect(dentro).toMatch(/Saldo \| .*50\.000/);
    expect(dentro).toMatch(/Saldo con pronto pago \(hasta el 5 de marzo de 2027\) \| .*42\.000/);

    // El 7 (ya sin descuento) pagan 45.000; después anotan 2.000 del día 4.
    await pagar(45000, '2027-03-07');
    const atrasado = await pagar(2000, '2027-03-04');
    if (atrasado.tipo !== 'registrado') throw new Error(atrasado.tipo);
    const despues = filasDe(
      await comprobantes.documentoComprobante(atrasado.pagoId, admin.usuarioId),
    );
    // 80.000 − 77.000: todavía deben 3.000, sin saldo con descuento.
    expect(despues).toMatch(/Saldo \| .*3\.000/);
    expect(despues).not.toContain('pronto pago');
  });

  it('una academia exenta no ve el botón de sumar el valor de Yako, ni lo puede encender', async () => {
    const { academia, admin } = await escenario('YakoExenta');
    await db.db.execute(
      sql`update cuentas_academia set estado = 'exenta' where academia_id = ${academia.id}`,
    );

    await procesador.procesar(textoDePrueba('/cobros', admin));
    expect(adaptador.ultimosBotones.map((b) => b.id)).not.toContain('cb:yako');

    // Un botón viejo, de cuando no era exenta.
    await procesador.procesar(seleccionDePrueba('cb:yako', admin));
    expect(adaptador.ultimo.respuesta.texto).toContain(textos.yakoExenta);
    expect((await cobros.configuracion(academia.id)).sumarValorYako).toBe(false);
  });

  it('paz y salvo del admin: también para un niño que ya se retiró al día, y cuenta solo a los que deben', async () => {
    const { academia, sub13, admin, juan, lucas } = await escenario('PazRetirado');
    await configurar(academia.id, sub13.id);
    await cobros.generarMensualidades('2027-03-01', academia.id);
    const [cuentaJuan] = await cuentasDe(academia.id);
    await cobros.registrarPago({
      academiaId: academia.id,
      cuentaId: cuentaJuan.id as string,
      // Con pronto pago: 80.000 − 10%.
      monto: 72000,
      medio: 'efectivo',
      fecha: '2027-03-04',
      hoy: '2027-03-04',
    });
    // Juan se retira al día; Lucas sigue y debe.
    await db.db.execute(sql`update personas set estado = 'inactivo' where id = ${juan}`);

    const lista = await comprobantes.pazYSalvo(`a.${academia.id}`, admin.usuarioId, '2027-03-12');
    expect(lista.texto).toBe(textos.elegirPazYSalvo(1));
    expect(lista.botones).toEqual([
      { id: `cmd:pazysalvo:${juan}`, texto: textos.ninoInactivo('Juan') },
    ]);
    expect(lista.botones?.map((b) => b.id)).not.toContain(`cmd:pazysalvo:${lucas}`);
  });
});
