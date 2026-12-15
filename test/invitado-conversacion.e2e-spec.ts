import { Test, type TestingModule } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { InvitadosService } from '../src/api/invitados.service';
import { SesionesService } from '../src/api/sesiones.service';
import { ChannelRegistry } from '../src/channels/channel.registry';
import { ProcesadorMensajes } from '../src/channels/procesador-mensajes.service';
import {
  FakeChannelAdapter,
  seleccionDePrueba,
  textoDePrueba,
} from '../src/channels/testing/fake.adapter';
import { CobrosModule } from '../src/cobros.module';
import { ConfigModule } from '../src/config/config.module';
import { ConversacionModule } from '../src/conversacion/conversacion.module';
import { RedisModule } from '../src/core/redis/redis.module';
import { DbModule } from '../src/db/db.module';
import { DbService } from '../src/db/db.service';
import { EntrenamientosModule } from '../src/entrenamientos.module';
import { EquiposService } from '../src/equipos/equipos.service';
import { EstadisticasModule } from '../src/estadisticas.module';
import { FacturacionModule } from '../src/facturacion.module';
import { IdentidadModule } from '../src/identidad/identidad.module';
import { IdentidadService } from '../src/identidad/identidad.service';
import { MembresiasService } from '../src/identidad/membresias.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';

/**
 * `/invitado` en Telegram: crear y revocar enlaces temporales de solo lectura
 * desde el bot, verificando permisos por rol, bloqueo en `solo_lectura` e
 * invalidación inmediata de la sesión del invitado al revocar.
 */
describe('Comando /invitado (e2e)', () => {
  let app: TestingModule;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let db: DbService;
  let invitados: InvitadosService;
  let sesiones: SesionesService;

  const admin = { canalUserId: '985001', chatId: '985001' };
  const editor = { canalUserId: '985002', chatId: '985002' };
  let academiaId: string;
  let equipoId: string;

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule,
        DbModule,
        RedisModule,
        ConversacionModule,
        IdentidadModule,
        OrganizacionModule,
        PartidosModule,
        EntrenamientosModule,
        EstadisticasModule,
        FacturacionModule,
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
    invitados = app.get(InvitadosService);
    sesiones = app.get(SesionesService);

    const identidad = app.get(IdentidadService);
    const adminId = await identidad.resolverUsuario(textoDePrueba('', admin));
    const editorId = await identidad.resolverUsuario(textoDePrueba('', editor));

    academiaId = (await app.get(AcademiasService).crear('INVITADO BOT Test')).id;
    equipoId = (
      await app
        .get(EquiposService)
        .crear(academiaId, 'Sub-11', { cantidadTiempos: 2, minutosPorTiempo: 25 }, adminId)
    ).id;
    await app.get(MembresiasService).asignarRol(editorId, equipoId, 'editor');
  });

  afterAll(async () => {
    if (db) {
      await db.db.execute(sql`delete from academias where nombre = 'INVITADO BOT Test'`);
      await db.db.execute(
        sql`delete from usuarios where id in (
          select usuario_id from identidades_usuario where canal_user_id in ('985001', '985002')
        )`,
      );
    }
    await app?.close();
  });

  beforeEach(() => adaptador.limpiar());

  it('un editor no puede usar /invitado', async () => {
    await procesador.procesar(textoDePrueba('/invitado', editor));

    expect(adaptador.ultimoTexto).toContain('admin');
  });

  it('el admin crea un enlace temporal, el invitado lo canjea y al revocarlo cae la sesión', async () => {
    // 1. Abrir /invitado (solo tiene un equipo, entra directo al menú).
    await procesador.procesar(textoDePrueba('/invitado', admin));
    expect(adaptador.ultimoTexto).toContain('Sub-11');
    expect(adaptador.ultimoTexto).toContain('No hay enlaces activos');

    // 2. Tocar "Crear enlace temporal".
    const botonCrear = adaptador.ultimosBotones.find((b) => b.texto.includes('Crear'));
    expect(botonCrear).toBeDefined();
    await procesador.procesar(seleccionDePrueba(botonCrear!.id, admin));
    expect(adaptador.ultimoTexto).toContain('identificar este enlace');

    // 3. Escribir nombre y elegir 3 días.
    await procesador.procesar(textoDePrueba('Scout torneo', admin));
    const boton3Dias = adaptador.ultimosBotones.find((b) => b.texto === '3 días');
    expect(boton3Dias).toBeDefined();
    await procesador.procesar(seleccionDePrueba(boton3Dias!.id, admin));

    const respuestaCreado = adaptador.ultimoTexto ?? '';
    expect(respuestaCreado).toContain('Enlace temporal creado');
    expect(respuestaCreado).toContain('Scout torneo');
    expect(respuestaCreado).toContain('3 días');

    // Extraer el token de 43 chars generado en el mensaje.
    const matchToken = /[A-Za-z0-9_-]{43}/.exec(respuestaCreado);
    expect(matchToken).not.toBeNull();
    const { token: tokenSesion } = await invitados.canjear(matchToken![0], 'test-bot');
    expect(await sesiones.validar(tokenSesion)).not.toBeNull();

    // 4. Volver a abrir /invitado y revocar el enlace activo.
    adaptador.limpiar();
    await procesador.procesar(textoDePrueba('/invitado', admin));
    expect(adaptador.ultimoTexto).toContain('1 enlace activo');

    const botonRevocarMenu = adaptador.ultimosBotones.find((b) => b.texto.includes('Revocar'));
    expect(botonRevocarMenu).toBeDefined();
    await procesador.procesar(seleccionDePrueba(botonRevocarMenu!.id, admin));

    const botonInvitado = adaptador.ultimosBotones.find((b) => b.texto.includes('Scout torneo'));
    expect(botonInvitado).toBeDefined();
    await procesador.procesar(seleccionDePrueba(botonInvitado!.id, admin));
    expect(adaptador.ultimoTexto).toContain('Enlace revocado');

    // 5. La sesión del invitado quedó invalidada al instante.
    expect(await sesiones.validar(tokenSesion)).toBeNull();
  });

  it('se bloquea cuando la academia está en solo_lectura', async () => {
    await db.db.execute(
      sql`update cuentas_academia set estado = 'solo_lectura' where academia_id = ${academiaId}`,
    );

    try {
      await procesador.procesar(textoDePrueba('/invitado', admin));
      expect(adaptador.ultimoTexto).toContain('/facturacion');
    } finally {
      await db.db.execute(
        sql`update cuentas_academia set estado = 'gracia' where academia_id = ${academiaId}`,
      );
    }
  });
});
