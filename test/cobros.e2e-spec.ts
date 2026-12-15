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
 * manual. Las fechas del servicio se inyectan; los flujos del bot usan la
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

    await limpiar();
  });

  // Las cuentas apuntan a los niños sin cascada (el historial de cobro manda):
  // se borran antes que la academia.
  const limpiar = async () => {
    const deCob = sql`(select c.id from cuentas_cobro c join academias a on a.id = c.academia_id where a.nombre like 'COB %')`;
    await db.db.execute(sql`delete from pagos_cobro where cuenta_id in ${deCob}`);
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
      sql`select c.id, p.nombre, c.anio, c.mes, c.valor_base, c.descuento_nino, c.valor,
                 c.valor_pronto_pago, c.pronto_pago_hasta::text, c.vence_en::text, c.estado,
                 c.pagado, c.modalidad, c.descuento_aplicado
          from cuentas_cobro c join personas p on p.id = c.persona_id
          where c.academia_id = ${academiaId} order by c.anio, c.mes, p.nombre`,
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
    expect(await cuentasDe(academia.id)).toHaveLength(2);
  });
});
