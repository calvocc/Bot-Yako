import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { and, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import type { Cara } from '../api/sesion';
import type { SesionActiva } from '../api/sesiones.service';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import { passkeys, retosPasskey, usuarios } from '../db/schema';
import { AuthService, resolverCaraElegida, type SesionEmitida } from './auth.service';
import {
  type ConfigWebAuthn,
  resolverConfigWebAuthn,
  resumirDispositivo,
  TTL_RETO_PASSKEY_MS,
} from './codigo-ingreso';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PasskeyResumen {
  id: string;
  dispositivo: string | null;
  tipoDispositivo: string;
  respaldada: boolean;
  ultimoUsoEn: string | null;
  creadoEn: string;
}

/**
 * Registro, gestión e ingreso con passkeys (WebAuthn: huella / Face ID / llave).
 *
 * Completamente independiente del canal (Telegram o WhatsApp): una vez que el
 * usuario entra una vez y registra su dispositivo, desde el segundo ingreso
 * entra directo con biometría sin abrir ningún chat.
 */
@Injectable()
export class PasskeysService {
  constructor(
    private readonly db: DbService,
    private readonly auth: AuthService,
    private readonly config: TypedConfigService,
  ) {}

  /** Genera las opciones WebAuthn para registrar una nueva passkey en la sesión actual. */
  async opcionesRegistro(
    sesion: SesionActiva,
    ahora: Date = new Date(),
  ): Promise<{ retoId: string; opciones: PublicKeyCredentialCreationOptionsJSON }> {
    this.exigirNoInvitado(sesion);

    const [usuario] = await this.db.db
      .select({ id: usuarios.id, nombre: usuarios.nombre })
      .from(usuarios)
      .where(eq(usuarios.id, sesion.usuarioId))
      .limit(1);

    if (!usuario) throw new UnauthorizedException('El usuario ya no existe');

    const existentes = await this.db.db
      .select({ credencialId: passkeys.credencialId, transports: passkeys.transports })
      .from(passkeys)
      .where(eq(passkeys.usuarioId, usuario.id));

    const cfg = this.configWebAuthn();
    const opciones = await generateRegistrationOptions({
      rpName: cfg.rpName,
      rpID: cfg.rpID,
      userName: usuario.nombre,
      userDisplayName: usuario.nombre,
      userID: new Uint8Array(Buffer.from(usuario.id, 'utf8')),
      attestationType: 'none',
      excludeCredentials: existentes.map((e) => ({
        id: e.credencialId,
        transports: e.transports,
      })),
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'preferred',
      },
    });

    const venceEn = new Date(ahora.getTime() + TTL_RETO_PASSKEY_MS);
    const [reto] = await this.db.db
      .insert(retosPasskey)
      .values({
        proposito: 'registro',
        usuarioId: usuario.id,
        challenge: opciones.challenge,
        venceEn,
      })
      .returning({ id: retosPasskey.id });

    return { retoId: reto.id, opciones };
  }

  /** Verifica la attestation del autenticador y guarda la nueva passkey del usuario. */
  async verificarRegistro(
    sesion: SesionActiva,
    entrada: {
      retoId: string;
      respuesta: RegistrationResponseJSON;
      dispositivo?: string | null;
    },
    ahora: Date = new Date(),
  ): Promise<PasskeyResumen> {
    this.exigirNoInvitado(sesion);

    if (!UUID.test(entrada.retoId) || !esRespuestaWebAuthnValida(entrada.respuesta)) {
      throw new BadRequestException('Reto o respuesta de registro inválidos');
    }

    const [reto] = await this.db.db
      .update(retosPasskey)
      .set({ usadoEn: ahora })
      .where(
        and(
          eq(retosPasskey.id, entrada.retoId),
          eq(retosPasskey.proposito, 'registro'),
          eq(retosPasskey.usuarioId, sesion.usuarioId),
          isNull(retosPasskey.usadoEn),
          gt(retosPasskey.venceEn, ahora),
        ),
      )
      .returning({ challenge: retosPasskey.challenge });

    if (!reto) {
      throw new BadRequestException('El reto de registro venció o ya fue usado; intenta de nuevo');
    }

    const cfg = this.configWebAuthn();

    let verificacion: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
    try {
      verificacion = await verifyRegistrationResponse({
        response: entrada.respuesta,
        expectedChallenge: reto.challenge,
        expectedOrigin: cfg.expectedOrigins,
        expectedRPID: cfg.rpID,
        requireUserVerification: false,
      });
    } catch {
      throw new BadRequestException('No se pudo validar la huella o credencial del dispositivo');
    }

    if (!verificacion.verified || !verificacion.registrationInfo) {
      throw new BadRequestException('La verificación de la passkey falló');
    }

    const { credential, credentialDeviceType, credentialBackedUp } = verificacion.registrationInfo;
    const clavePublica = Buffer.from(credential.publicKey).toString('base64url');
    const dispositivo = resumirDispositivo(entrada.dispositivo);

    try {
      const [creada] = await this.db.db
        .insert(passkeys)
        .values({
          usuarioId: sesion.usuarioId,
          credencialId: credential.id,
          clavePublica,
          contador: credential.counter,
          transports: credential.transports ?? [],
          tipoDispositivo: credentialDeviceType,
          respaldada: credentialBackedUp,
          dispositivo,
        })
        .returning({
          id: passkeys.id,
          dispositivo: passkeys.dispositivo,
          tipoDispositivo: passkeys.tipoDispositivo,
          respaldada: passkeys.respaldada,
          ultimoUsoEn: passkeys.ultimoUsoEn,
          creadoEn: passkeys.creadoEn,
        });

      return aResumen(creada);
    } catch (error) {
      if (esDuplicado(error)) {
        throw new ConflictException('Este dispositivo ya tiene una passkey registrada');
      }
      throw error;
    }
  }

  /** Genera opciones WebAuthn discoverable (sin pedir usuario previo) para entrar con huella. */
  async opcionesIngreso(
    ahora: Date = new Date(),
  ): Promise<{ retoId: string; opciones: PublicKeyCredentialRequestOptionsJSON }> {
    const cfg = this.configWebAuthn();
    const opciones = await generateAuthenticationOptions({
      rpID: cfg.rpID,
      userVerification: 'preferred',
    });

    const venceEn = new Date(ahora.getTime() + TTL_RETO_PASSKEY_MS);
    const [reto] = await this.db.db
      .insert(retosPasskey)
      .values({
        proposito: 'ingreso',
        usuarioId: null,
        challenge: opciones.challenge,
        venceEn,
      })
      .returning({ id: retosPasskey.id });

    return { retoId: reto.id, opciones };
  }

  /** Verifica la firma biométrica de la passkey y abre una sesión larga. */
  async verificarIngreso(
    entrada: {
      retoId: string;
      respuesta: AuthenticationResponseJSON;
      cara?: Cara;
      dispositivo?: string | null;
    },
    ahora: Date = new Date(),
  ): Promise<SesionEmitida> {
    if (!UUID.test(entrada.retoId) || !esRespuestaWebAuthnValida(entrada.respuesta)) {
      throw new UnauthorizedException('Reto o respuesta de ingreso inválidos');
    }

    const [reto] = await this.db.db
      .update(retosPasskey)
      .set({ usadoEn: ahora })
      .where(
        and(
          eq(retosPasskey.id, entrada.retoId),
          eq(retosPasskey.proposito, 'ingreso'),
          isNull(retosPasskey.usadoEn),
          gt(retosPasskey.venceEn, ahora),
        ),
      )
      .returning({ challenge: retosPasskey.challenge });

    if (!reto) {
      throw new UnauthorizedException('El reto de ingreso venció o ya fue usado; intenta de nuevo');
    }

    const [credencial] = await this.db.db
      .select()
      .from(passkeys)
      .where(eq(passkeys.credencialId, entrada.respuesta.id))
      .limit(1);

    if (!credencial) {
      throw new UnauthorizedException('No reconocemos esa passkey en Yako');
    }

    const cfg = this.configWebAuthn();
    const publicKey = new Uint8Array(Buffer.from(credencial.clavePublica, 'base64url'));

    let verificacion: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
    try {
      verificacion = await verifyAuthenticationResponse({
        response: entrada.respuesta,
        expectedChallenge: reto.challenge,
        expectedOrigin: cfg.expectedOrigins,
        expectedRPID: cfg.rpID,
        credential: {
          id: credencial.credencialId,
          publicKey,
          counter: credencial.contador,
          transports: credencial.transports,
        },
        requireUserVerification: false,
      });
    } catch {
      throw new UnauthorizedException('No se pudo validar la firma del dispositivo');
    }

    if (!verificacion.verified) {
      throw new UnauthorizedException('La verificación de la passkey falló');
    }

    const nuevoContador = verificacion.authenticationInfo.newCounter;
    // Si el autenticador reporta contador monotónico (> 0), exigimos que avance
    // atómicamente para impedir replay paralelo o retroceso del contador.
    // Los passkeys multi-dispositivo sincronizados mantienen 0 -> 0 por estándar.
    const condicionContador =
      nuevoContador > 0
        ? and(eq(passkeys.id, credencial.id), lt(passkeys.contador, nuevoContador))
        : eq(passkeys.id, credencial.id);

    const [actualizada] = await this.db.db
      .update(passkeys)
      .set({
        contador: nuevoContador,
        ultimoUsoEn: ahora,
      })
      .where(condicionContador)
      .returning({ id: passkeys.id });

    if (!actualizada) {
      throw new UnauthorizedException('La firma de la passkey ya fue usada o está desactualizada');
    }

    const carasDisponibles = await this.auth.carasDisponiblesDe(credencial.usuarioId);
    const cara = resolverCaraElegida(carasDisponibles, entrada.cara, false);

    return this.auth.emitirSesion(
      credencial.usuarioId,
      cara,
      carasDisponibles,
      resumirDispositivo(entrada.dispositivo) ?? credencial.dispositivo,
      ahora,
      true,
    );
  }

  /** Lista las passkeys registradas del usuario actual (sin claves públicas). */
  async listar(sesion: SesionActiva): Promise<PasskeyResumen[]> {
    this.exigirNoInvitado(sesion);

    const filas = await this.db.db
      .select({
        id: passkeys.id,
        dispositivo: passkeys.dispositivo,
        tipoDispositivo: passkeys.tipoDispositivo,
        respaldada: passkeys.respaldada,
        ultimoUsoEn: passkeys.ultimoUsoEn,
        creadoEn: passkeys.creadoEn,
      })
      .from(passkeys)
      .where(eq(passkeys.usuarioId, sesion.usuarioId))
      .orderBy(desc(passkeys.creadoEn));

    return filas.map(aResumen);
  }

  /** Elimina una passkey propia del usuario. */
  async eliminar(sesion: SesionActiva, passkeyId: string): Promise<void> {
    this.exigirNoInvitado(sesion);

    if (!UUID.test(passkeyId)) {
      throw new NotFoundException('Passkey no encontrada');
    }

    const [borrada] = await this.db.db
      .delete(passkeys)
      .where(and(eq(passkeys.id, passkeyId), eq(passkeys.usuarioId, sesion.usuarioId)))
      .returning({ id: passkeys.id });

    if (!borrada) {
      throw new NotFoundException('Passkey no encontrada');
    }
  }

  private exigirNoInvitado(sesion: SesionActiva): void {
    if (sesion.invitadoId || sesion.equipoInvitadoId) {
      throw new ForbiddenException('Un acceso de invitado no puede gestionar passkeys');
    }
  }

  private configWebAuthn(): ConfigWebAuthn {
    try {
      return resolverConfigWebAuthn(this.config);
    } catch (error) {
      throw new ServiceUnavailableException(
        error instanceof Error ? error.message : 'WebAuthn no está configurado',
      );
    }
  }
}

function aResumen(fila: {
  id: string;
  dispositivo: string | null;
  tipoDispositivo: string;
  respaldada: boolean;
  ultimoUsoEn: Date | null;
  creadoEn: Date;
}): PasskeyResumen {
  return {
    id: fila.id,
    dispositivo: fila.dispositivo,
    tipoDispositivo: fila.tipoDispositivo,
    respaldada: fila.respaldada,
    ultimoUsoEn: fila.ultimoUsoEn ? fila.ultimoUsoEn.toISOString() : null,
    creadoEn: fila.creadoEn.toISOString(),
  };
}

function esRespuestaWebAuthnValida(valor: unknown): boolean {
  if (typeof valor !== 'object' || valor === null) return false;
  const v = valor as { id?: unknown; response?: unknown };
  return (
    typeof v.id === 'string' &&
    v.id.length > 0 &&
    typeof v.response === 'object' &&
    v.response !== null
  );
}

function esDuplicado(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return e.code === '23505' || e.cause?.code === '23505';
}
