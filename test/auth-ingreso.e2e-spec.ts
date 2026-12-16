import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AcademiasService } from '../src/academias/academias.service';
import { ApiModule } from '../src/api/api.module';
import { InvitadosService } from '../src/api/invitados.service';
import { COOKIE_SESION } from '../src/api/sesion';
import { AuthService } from '../src/auth/auth.service';
import { HEADER_AUTH_SECRETO } from '../src/auth/codigo-ingreso';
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
import { JugadoresService } from '../src/jugadores/jugadores.service';
import { OrganizacionModule } from '../src/organizacion.module';
import { PartidosModule } from '../src/partidos.module';

/**
 * Autenticador WebAuthn software (P-256 / ES256) para probar `@simplewebauthn/server`
 * con criptografía real en los tests E2E sin mockear la verificación.
 */
function crearAutenticadorWebAuthnPrueba(rpId: string, origin: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x as string, 'base64url');
  const y = Buffer.from(jwk.y as string, 'base64url');
  const credentialId = randomBytes(32);
  let counter = 0;

  // COSE_Key ES256 (map de 5 entradas):
  // { 1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y }
  const cosePublicKey = Buffer.concat([
    Buffer.from([0xa5]),
    Buffer.from([0x01, 0x02]),
    Buffer.from([0x03, 0x26]), // -7
    Buffer.from([0x20, 0x01]), // -1: 1
    Buffer.from([0x21, 0x58, 0x20]),
    x, // -2: bstr(32)
    Buffer.from([0x22, 0x58, 0x20]),
    y, // -3: bstr(32)
  ]);

  const rpIdHash = createHash('sha256').update(rpId, 'utf8').digest();

  const construirRegistro = (challenge: string): RegistrationResponseJSON => {
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }),
      'utf8',
    );
    const flags = Buffer.from([0x45]); // UP | UV | AT
    const signCount = Buffer.alloc(4);
    signCount.writeUInt32BE(counter, 0);
    const aaguid = Buffer.alloc(16, 0);
    const credIdLen = Buffer.alloc(2);
    credIdLen.writeUInt16BE(credentialId.length, 0);
    const authData = Buffer.concat([
      rpIdHash,
      flags,
      signCount,
      aaguid,
      credIdLen,
      credentialId,
      cosePublicKey,
    ]);

    // AttestationObject CBOR: { "fmt": "none", "attStmt": {}, "authData": bstr(authData) }
    const cborTexto = (s: string) => {
      const b = Buffer.from(s, 'utf8');
      return Buffer.concat([Buffer.from([0x60 + b.length]), b]);
    };
    const cborBytes = (b: Buffer) => {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(b.length, 0);
      return Buffer.concat([Buffer.from([0x59]), len, b]);
    };
    const attestationObject = Buffer.concat([
      Buffer.from([0xa3]),
      cborTexto('fmt'),
      cborTexto('none'),
      cborTexto('attStmt'),
      Buffer.from([0xa0]),
      cborTexto('authData'),
      cborBytes(authData),
    ]);

    const idB64 = credentialId.toString('base64url');
    return {
      id: idB64,
      rawId: idB64,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        attestationObject: attestationObject.toString('base64url'),
        transports: ['internal'],
      },
    };
  };

  const construirIngreso = (challenge: string): AuthenticationResponseJSON => {
    counter += 1;
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }),
      'utf8',
    );
    const flags = Buffer.from([0x05]); // UP | UV
    const signCount = Buffer.alloc(4);
    signCount.writeUInt32BE(counter, 0);
    const authenticatorData = Buffer.concat([rpIdHash, flags, signCount]);

    const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
    const signer = createSign('SHA256');
    signer.update(Buffer.concat([authenticatorData, clientDataHash]));
    const signature = signer.sign(privateKey);

    const idB64 = credentialId.toString('base64url');
    return {
      id: idB64,
      rawId: idB64,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'),
      },
    };
  };

  return { construirRegistro, construirIngreso };
}

describe('Auth sin contraseña (Telegram + Passkeys WebAuthn) (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let procesador: ProcesadorMensajes;
  let adaptador: FakeChannelAdapter;
  let authService: AuthService;
  let invitadosService: InvitadosService;

  const adminChat = { canalUserId: '986001', chatId: '986001', nombre: 'Carlos Admin' };
  const dualChat = { canalUserId: '986002', chatId: '986002', nombre: 'Laura Dual' };
  const nuevoChat = { canalUserId: '986003', chatId: '986003', nombre: 'Sin Vinculo' };

  let academiaId: string;
  let equipoId: string;
  let adminId: string;
  let dualId: string;

  const servidor = (): App => app.getHttpServer() as App;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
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

    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();

    adaptador = new FakeChannelAdapter('telegram');
    app.get(ChannelRegistry).registrar(adaptador);
    procesador = app.get(ProcesadorMensajes);
    db = app.get(DbService);
    authService = app.get(AuthService);
    invitadosService = app.get(InvitadosService);

    const identidad = app.get(IdentidadService);
    adminId = await identidad.resolverUsuario(textoDePrueba('', adminChat));
    dualId = await identidad.resolverUsuario(textoDePrueba('', dualChat));
    await identidad.resolverUsuario(textoDePrueba('', nuevoChat));

    academiaId = (await app.get(AcademiasService).crear('AUTH PANEL Test')).id;
    equipoId = (
      await app
        .get(EquiposService)
        .crear(academiaId, 'Sub-12', { cantidadTiempos: 2, minutosPorTiempo: 25 }, adminId)
    ).id;
    await app.get(MembresiasService).asignarRol(dualId, equipoId, 'editor');

    const jugador = await app.get(JugadoresService).crear(equipoId, 'Mateo', 9);
    await app.get(MembresiasService).vincularAJugador(dualId, jugador.id);
  });

  afterAll(async () => {
    if (db) {
      await db.db.execute(sql`delete from academias where nombre = 'AUTH PANEL Test'`);
      await db.db.execute(
        sql`delete from usuarios where id in (
          select usuario_id from identidades_usuario where canal_user_id in ('986001', '986002', '986003')
        )`,
      );
      await db.db.execute(sql`delete from intentos_ingreso where dispositivo like '%AuthTest%'`);
      await db.db.execute(sql`delete from retos_passkey where usuario_id is null`);
    }
    await app?.close();
  });

  beforeEach(() => adaptador.limpiar());

  it('rechaza iniciar intento por WhatsApp si el canal no está habilitado', async () => {
    await request(servidor())
      .post('/api/v1/auth/intento')
      .send({ canal: 'whatsapp', dispositivo: 'AuthTest' })
      .expect(400);
  });

  it('flujo completo por Telegram con botón de confirmación, cookie y consumo único', async () => {
    // 1. La web inicia el intento.
    const creado = await request(servidor())
      .post('/api/v1/auth/intento')
      .set(
        'User-Agent',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/126.0.0.0 Safari/537.36',
      )
      .send({ canal: 'telegram' })
      .expect(201);

    const { intentoId, secreto, codigo } = creado.body as {
      intentoId: string;
      secreto: string;
      codigo: string;
    };
    expect(codigo).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(secreto).toHaveLength(43);
    expect(creado.headers['cache-control']).toBe('no-store');

    // 2. Sin secreto o con secreto inválido: 404.
    await request(servidor()).get(`/api/v1/auth/intento/${intentoId}`).expect(404);
    await request(servidor())
      .get(`/api/v1/auth/intento/${intentoId}`)
      .set(HEADER_AUTH_SECRETO, 'a'.repeat(43))
      .expect(404);

    // 3. Con secreto: pendiente.
    const pendiente = await request(servidor())
      .get(`/api/v1/auth/intento/${intentoId}`)
      .set(HEADER_AUTH_SECRETO, secreto)
      .expect(200);
    expect(pendiente.body).toMatchObject({ estado: 'pendiente' });

    // 4. Canjear antes de aprobar: 409.
    await request(servidor())
      .post(`/api/v1/auth/intento/${intentoId}/canjear`)
      .send({ secreto })
      .expect(409);

    // 5. En Telegram el admin abre el deep link `/start login_<codigo>`: pide confirmación con botón.
    await procesador.procesar(textoDePrueba(`/start login_${codigo}`, adminChat));
    expect(adaptador.ultimoTexto).toContain('Chrome en Mac');
    expect(adaptador.ultimoTexto).toContain('AUTH PANEL Test');
    expect(adaptador.ultimosBotones).toHaveLength(2);

    // Sigue pendiente hasta que pulse el botón.
    const aunPendiente = await request(servidor())
      .get(`/api/v1/auth/intento/${intentoId}`)
      .set(HEADER_AUTH_SECRETO, secreto)
      .expect(200);
    expect(aunPendiente.body).toMatchObject({ estado: 'pendiente' });

    // 6. Pulsa "✅ Sí, soy yo".
    const botonSi = adaptador.ultimosBotones.find((b) => b.texto.includes('Sí'));
    expect(botonSi).toBeDefined();
    await procesador.procesar(seleccionDePrueba(botonSi!.id, adminChat));
    expect(adaptador.ultimoTexto).toContain('Acceso autorizado');

    // 7. Polling devuelve aprobado con carasDisponibles.
    const aprobado = await request(servidor())
      .get(`/api/v1/auth/intento/${intentoId}`)
      .set(HEADER_AUTH_SECRETO, secreto)
      .expect(200);
    expect(aprobado.body).toMatchObject({
      estado: 'aprobado',
      usuario: { id: adminId, nombre: 'Carlos Admin' },
      carasDisponibles: ['academia'],
    });

    // 8. Canje emite token, cookie httpOnly y sesión operativa en `/yo`.
    const canje = await request(servidor())
      .post(`/api/v1/auth/intento/${intentoId}/canjear`)
      .send({ secreto })
      .expect(200);

    const { token, cara } = canje.body as { token: string; cara: string };
    expect(cara).toBe('academia');
    expect(token).toHaveLength(43);
    const setCookie = canje.headers['set-cookie'] as unknown as string[] | undefined;
    expect(setCookie?.[0]).toContain(`${COOKIE_SESION}=${token}`);

    const yo = await request(servidor())
      .get('/api/v1/yo')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(yo.body).toMatchObject({
      cara: 'academia',
      carasDisponibles: ['academia'],
      usuario: { id: adminId },
    });

    // 9. Segundo canje del mismo intento falla con 409.
    await request(servidor())
      .post(`/api/v1/auth/intento/${intentoId}/canjear`)
      .send({ secreto })
      .expect(409);
  });

  it('el botón "❌ No fui yo" rechaza el intento e impide canjearlo', async () => {
    const creado = await request(servidor())
      .post('/api/v1/auth/intento')
      .send({ dispositivo: 'AuthTest navegador' })
      .expect(201);
    const { intentoId, secreto, codigo } = creado.body as {
      intentoId: string;
      secreto: string;
      codigo: string;
    };

    await procesador.procesar(textoDePrueba(`/start login_${codigo}`, adminChat));
    const botonNo = adaptador.ultimosBotones.find((b) => b.texto.includes('No'));
    await procesador.procesar(seleccionDePrueba(botonNo!.id, adminChat));
    expect(adaptador.ultimoTexto).toContain('Acceso rechazado');

    const estado = await request(servidor())
      .get(`/api/v1/auth/intento/${intentoId}`)
      .set(HEADER_AUTH_SECRETO, secreto)
      .expect(200);
    expect(estado.body).toEqual({ estado: 'rechazado' });

    await request(servidor())
      .post(`/api/v1/auth/intento/${intentoId}/canjear`)
      .send({ secreto })
      .expect(403);
  });

  it('avisa cuando un usuario sin academias ni hijos intenta entrar', async () => {
    const creado = await request(servidor())
      .post('/api/v1/auth/intento')
      .send({ dispositivo: 'AuthTest sin vinculo' })
      .expect(201);
    const { codigo } = creado.body as { codigo: string };

    await procesador.procesar(textoDePrueba(`/start login_${codigo}`, nuevoChat));
    expect(adaptador.ultimoTexto).toContain('Todavía no estás vinculado');
  });

  it('usuario con ambas caras elige cara al canjear y puede cambiar de cara rotando la sesión', async () => {
    const creado = await request(servidor())
      .post('/api/v1/auth/intento')
      .send({ dispositivo: 'AuthTest dual' })
      .expect(201);
    const { intentoId, secreto, codigo } = creado.body as {
      intentoId: string;
      secreto: string;
      codigo: string;
    };

    await procesador.procesar(textoDePrueba(`/start login_${codigo}`, dualChat));
    const botonSi = adaptador.ultimosBotones.find((b) => b.texto.includes('Sí'));
    await procesador.procesar(seleccionDePrueba(botonSi!.id, dualChat));

    const estado = await request(servidor())
      .get(`/api/v1/auth/intento/${intentoId}`)
      .set(HEADER_AUTH_SECRETO, secreto)
      .expect(200);
    expect(estado.body).toMatchObject({
      estado: 'aprobado',
      carasDisponibles: ['academia', 'familia'],
    });

    // Sin indicar cara: 400 (no consume el intento, puede reintentar eligiendo cara).
    await request(servidor())
      .post(`/api/v1/auth/intento/${intentoId}/canjear`)
      .send({ secreto })
      .expect(400);

    // Entra como familia.
    const familia = await request(servidor())
      .post(`/api/v1/auth/intento/${intentoId}/canjear`)
      .send({ secreto, cara: 'familia' })
      .expect(200);
    const tokenFamilia = (familia.body as { token: string }).token;
    expect(familia.body).toMatchObject({
      cara: 'familia',
      carasDisponibles: ['academia', 'familia'],
      academias: [],
    });

    // Cambia a academia desde el menú: emite token nuevo y revoca el anterior.
    const cambio = await request(servidor())
      .post('/api/v1/auth/cambiar-cara')
      .set('Authorization', `Bearer ${tokenFamilia}`)
      .send({ cara: 'academia' })
      .expect(200);
    const tokenAcademia = (cambio.body as { token: string }).token;
    expect(cambio.body).toMatchObject({ cara: 'academia' });
    expect(tokenAcademia).not.toBe(tokenFamilia);

    // El token anterior fue revocado.
    await request(servidor())
      .get('/api/v1/yo')
      .set('Authorization', `Bearer ${tokenFamilia}`)
      .expect(401);

    // El nuevo funciona en cara academia.
    const yo = await request(servidor())
      .get('/api/v1/yo')
      .set('Authorization', `Bearer ${tokenAcademia}`)
      .expect(200);
    expect(yo.body).toMatchObject({
      cara: 'academia',
      carasDisponibles: ['academia', 'familia'],
    });
  });

  it('soporta aprobación directa por código (preparado para futuro webhook de WhatsApp)', async () => {
    const intento = await authService.crearIntento({
      canal: 'telegram',
      dispositivo: 'AuthTest directo',
    });

    // Un intento de Telegram no se puede buscar ni aprobar desde el canal WhatsApp.
    expect(await authService.buscarPendientePorCodigo(intento.codigo, 'whatsapp')).toBeNull();
    expect(
      await authService.aprobarIntento(intento.intentoId, adminId, 'whatsapp', '+573001112233'),
    ).toBeNull();

    const res = await authService.aprobarPorCodigo(
      intento.codigo,
      adminId,
      'telegram',
      adminChat.canalUserId,
    );
    expect(res?.ok).toBe(true);

    const estado = await authService.consultarIntento(intento.intentoId, intento.secreto);
    expect(estado).toMatchObject({ estado: 'aprobado', carasDisponibles: ['academia'] });
  });

  it('passkeys WebAuthn: registro real ES256, ingreso discoverable, anti-replay, listado y borrado', async () => {
    // 1. Obtener una sesión inicial del admin.
    const intento = await authService.crearIntento({ dispositivo: 'AuthTest passkey' });
    await authService.aprobarIntento(intento.intentoId, adminId, 'telegram', adminChat.canalUserId);
    const sesionInicial = await authService.canjearIntento(intento.intentoId, intento.secreto);

    // Payload malformado en verificación de passkey: 400 / 401 (nunca 500).
    await request(servidor())
      .post('/api/v1/auth/passkey/ingreso/verificar')
      .send({ retoId: '00000000-0000-4000-8000-000000000000', respuesta: {} })
      .expect(401);
    await request(servidor())
      .post('/api/v1/auth/passkey/registro/verificar')
      .set('Authorization', `Bearer ${sesionInicial.token}`)
      .send({ retoId: '00000000-0000-4000-8000-000000000000', respuesta: {} })
      .expect(400);

    // 2. Pedir opciones de registro WebAuthn.
    const optReg = await request(servidor())
      .post('/api/v1/auth/passkey/registro/opciones')
      .set('Authorization', `Bearer ${sesionInicial.token}`)
      .expect(200);

    const { retoId: retoRegId, opciones: opcionesReg } = optReg.body as {
      retoId: string;
      opciones: { challenge: string; rp: { id: string } };
    };
    expect(opcionesReg.challenge).toBeTruthy();

    // 3. Simular autenticador real (P-256) y verificar registro.
    const autenticador = crearAutenticadorWebAuthnPrueba(
      opcionesReg.rp.id,
      'http://localhost:3000',
    );
    const respuestaReg = autenticador.construirRegistro(opcionesReg.challenge);

    const registrada = await request(servidor())
      .post('/api/v1/auth/passkey/registro/verificar')
      .set('Authorization', `Bearer ${sesionInicial.token}`)
      .send({ retoId: retoRegId, respuesta: respuestaReg, dispositivo: 'MacBook de Carlos' })
      .expect(201);

    const passkeyId = (registrada.body as { id: string }).id;
    expect(registrada.body).toMatchObject({
      dispositivo: 'MacBook de Carlos',
      tipoDispositivo: 'singleDevice',
    });

    // Reutilizar el mismo reto de registro falla con 400.
    await request(servidor())
      .post('/api/v1/auth/passkey/registro/verificar')
      .set('Authorization', `Bearer ${sesionInicial.token}`)
      .send({ retoId: retoRegId, respuesta: respuestaReg })
      .expect(400);

    // 4. Listar passkeys propias (sin clave pública).
    const lista = await request(servidor())
      .get('/api/v1/auth/passkeys')
      .set('Authorization', `Bearer ${sesionInicial.token}`)
      .expect(200);
    const passkeysLista = lista.body as Record<string, unknown>[];
    expect(passkeysLista).toHaveLength(1);
    expect(passkeysLista[0]).not.toHaveProperty('clavePublica');

    // 5. Ingreso discoverable con passkey (sin sesión previa).
    const optIng = await request(servidor())
      .post('/api/v1/auth/passkey/ingreso/opciones')
      .expect(200);
    const { retoId: retoIngId, opciones: opcionesIng } = optIng.body as {
      retoId: string;
      opciones: { challenge: string };
    };

    const respuestaIng = autenticador.construirIngreso(opcionesIng.challenge);
    const ingreso = await request(servidor())
      .post('/api/v1/auth/passkey/ingreso/verificar')
      .send({ retoId: retoIngId, respuesta: respuestaIng })
      .expect(200);

    const { token: tokenPasskey } = ingreso.body as { token: string };
    expect(tokenPasskey).toHaveLength(43);
    expect(ingreso.body).toMatchObject({
      cara: 'academia',
      usuario: { id: adminId },
      carasDisponibles: ['academia'],
    });

    // Reutilizar el reto de ingreso falla con 401.
    await request(servidor())
      .post('/api/v1/auth/passkey/ingreso/verificar')
      .send({ retoId: retoIngId, respuesta: respuestaIng })
      .expect(401);

    // 6. Firma alterada en un reto nuevo falla con 401.
    const optMalo = await request(servidor())
      .post('/api/v1/auth/passkey/ingreso/opciones')
      .expect(200);
    const { retoId: retoMaloId, opciones: opcionesMalo } = optMalo.body as {
      retoId: string;
      opciones: { challenge: string };
    };
    const respuestaAlterada = autenticador.construirIngreso(opcionesMalo.challenge);
    respuestaAlterada.response.signature = randomBytes(64).toString('base64url');
    await request(servidor())
      .post('/api/v1/auth/passkey/ingreso/verificar')
      .send({ retoId: retoMaloId, respuesta: respuestaAlterada })
      .expect(401);

    // 7. Invitado temporal NO puede registrar passkeys ni cambiar cara (403).
    const inv = await invitadosService.crear(
      academiaId,
      { equipoId, nombre: 'Scout', dias: 2 },
      adminId,
    );
    const invCanje = await invitadosService.canjear(inv.token, 'AuthTest invitado');

    await request(servidor())
      .post('/api/v1/auth/passkey/registro/opciones')
      .set('Authorization', `Bearer ${invCanje.token}`)
      .expect(403);
    await request(servidor())
      .post('/api/v1/auth/cambiar-cara')
      .set('Authorization', `Bearer ${invCanje.token}`)
      .send({ cara: 'familia' })
      .expect(403);

    // 8. Eliminar passkey propia y confirmar que ya no aparece.
    await request(servidor())
      .delete(`/api/v1/auth/passkeys/${passkeyId}`)
      .set('Authorization', `Bearer ${tokenPasskey}`)
      .expect(204);

    const listaVacia = await request(servidor())
      .get('/api/v1/auth/passkeys')
      .set('Authorization', `Bearer ${tokenPasskey}`)
      .expect(200);
    expect(listaVacia.body).toEqual([]);
  });
});
