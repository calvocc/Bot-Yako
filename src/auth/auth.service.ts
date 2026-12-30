import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { AccesoService, type AccesoAcademia } from '../api/acceso.service';
import { enlaceAcudienteTelegram, enlaceAcudienteWhatsApp } from '../api/acudiente-invitacion';
import { type Cara, generarToken, hashToken } from '../api/sesion';
import { type SesionActiva, SesionesService } from '../api/sesiones.service';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import {
  acudientesContacto,
  altasFamilia,
  equiposFamilia,
  familiasEquipo,
  intentosIngreso,
  organizadores,
  personas,
  usuarios,
  usuariosOrganizadores,
} from '../db/schema';
import { MembresiasService } from '../identidad/membresias.service';
import {
  deepLinkIngresoTelegram,
  enlaceIngresoWhatsApp,
  generarCodigoIngreso,
  normalizarCodigoIngreso,
  resumirDispositivo,
  TTL_INTENTO_MS,
} from './codigo-ingreso';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Con dueño desde el comienzo es una conexión de chat (`ChatsService`), que no abre sesión. */
const ES_INGRESO = isNull(intentosIngreso.usuarioId);

export type CanalIngreso = 'telegram' | 'whatsapp';

export interface IntentoCreado {
  intentoId: string;
  secreto: string;
  codigo: string;
  canal: CanalIngreso;
  enlace: string | null;
  venceEn: string;
}

export interface IntentoPendienteResumen {
  id: string;
  codigo: string;
  canal: CanalIngreso;
  dispositivo: string | null;
  venceEn: Date;
}

export type EstadoConsultaIntento =
  | { estado: 'pendiente'; venceEn: string }
  | { estado: 'vencido' }
  | { estado: 'rechazado' }
  | { estado: 'consumido' }
  | {
      estado: 'aprobado';
      usuario: { id: string; nombre: string };
      carasDisponibles: Cara[];
      venceEn: string;
    };

export interface SesionEmitida {
  token: string;
  cara: Cara;
  venceEn: string;
  usuario: { id: string; nombre: string };
  carasDisponibles: Cara[];
  academias: { id: string; nombre: string; rol: AccesoAcademia['rol'] }[];
}

export interface ResultadoAprobacion {
  ok: true;
  intentoId: string;
  carasDisponibles: Cara[];
}

/**
 * Autenticación sin contraseña para el panel web.
 *
 * Por Telegram (`/start login_<codigo>`) o por WhatsApp (`YAKO <codigo>`), con
 * las mismas tablas y estados. En los dos se confirma con un botón.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoService,
    private readonly membresias: MembresiasService,
    private readonly sesiones: SesionesService,
    private readonly config: TypedConfigService,
  ) {}

  /** Qué caras del panel puede usar este usuario (staff/organizador, familia o ambas). */
  async carasDisponiblesDe(usuarioId: string): Promise<Cara[]> {
    const [academias, organizadoresUsuario, hijos, enFamilias] = await Promise.all([
      this.acceso.academiasDe(usuarioId),
      this.organizadoresDe(usuarioId),
      this.hijosDe(usuarioId),
      this.entroComoFamilia(usuarioId),
    ]);

    const caras: Cara[] = [];

    if (academias.length > 0 || organizadoresUsuario.length > 0) caras.push('academia');
    if (hijos.length > 0 || enFamilias) caras.push('familia');

    return caras;
  }

  /** Resumen legible de las caras del usuario para el mensaje de confirmación en Telegram. */
  async describirAccesoDe(usuarioId: string): Promise<{ caras: Cara[]; resumen: string } | null> {
    const [academias, organizadoresUsuario, hijos, enFamilias] = await Promise.all([
      this.acceso.academiasDe(usuarioId),
      this.organizadoresDe(usuarioId),
      this.hijosDe(usuarioId),
      this.entroComoFamilia(usuarioId),
    ]);

    const caras: Cara[] = [];
    const partes: string[] = [];

    if (academias.length > 0 || organizadoresUsuario.length > 0) {
      caras.push('academia');
      if (academias.length > 0) {
        partes.push(
          academias.length === 1
            ? `Academia (${academias[0].academiaNombre})`
            : `Academia (${academias.length} academias)`,
        );
      }
      if (organizadoresUsuario.length > 0) {
        partes.push(
          organizadoresUsuario.length === 1
            ? `Organizador (${organizadoresUsuario[0].nombre})`
            : `Organizador (${organizadoresUsuario.length} cuentas)`,
        );
      }
    }

    if (hijos.length > 0) {
      caras.push('familia');
      partes.push(hijos.length === 1 ? `Familia (${hijos[0]})` : `Familia (${hijos.length} hijos)`);
    }

    if (hijos.length === 0 && enFamilias) {
      caras.push('familia');
      partes.push('Familia');
    }

    if (caras.length === 0) return null;

    return { caras, resumen: partes.join(' · ') };
  }

  /** Tiene un equipo de familias, está en uno, o se registró para entrar con un código. */
  private async entroComoFamilia(usuarioId: string): Promise<boolean> {
    const filas = await Promise.all([
      this.db.db
        .select({ id: altasFamilia.id })
        .from(altasFamilia)
        .where(eq(altasFamilia.usuarioId, usuarioId))
        .limit(1),
      this.db.db
        .select({ id: equiposFamilia.equipoId })
        .from(equiposFamilia)
        .where(eq(equiposFamilia.duenoId, usuarioId))
        .limit(1),
      this.db.db
        .select({ id: familiasEquipo.id })
        .from(familiasEquipo)
        .where(eq(familiasEquipo.usuarioId, usuarioId))
        .limit(1),
    ]);

    return filas.some((f) => f.length > 0);
  }

  /**
   * Nombres de sus hijos: por la ficha del equipo (bot) o por estar anotado como
   * acudiente. Con solo lo primero, un niño que cambia de equipo dejaba a su
   * acudiente sin poder entrar.
   */
  private async hijosDe(usuarioId: string): Promise<string[]> {
    const [porFicha, porContacto] = await Promise.all([
      this.membresias.hijosDe(usuarioId),
      this.db.db
        .selectDistinct({ nombre: personas.nombre })
        .from(acudientesContacto)
        .innerJoin(personas, eq(personas.id, acudientesContacto.personaId))
        .where(and(eq(acudientesContacto.usuarioId, usuarioId), eq(personas.estado, 'activo'))),
    ]);

    return [
      ...new Set([...porFicha.map((h) => h.jugadorNombre), ...porContacto.map((h) => h.nombre)]),
    ];
  }

  private async organizadoresDe(usuarioId: string): Promise<{ id: string; nombre: string }[]> {
    return this.db.db
      .select({ id: organizadores.id, nombre: organizadores.nombre })
      .from(usuariosOrganizadores)
      .innerJoin(organizadores, eq(organizadores.id, usuariosOrganizadores.organizadorId))
      .where(eq(usuariosOrganizadores.usuarioId, usuarioId))
      .orderBy(asc(organizadores.nombre));
  }

  /** Por dónde se puede entrar hoy; el panel muestra solo esos botones. */
  canales(): { telegram: boolean; whatsapp: boolean; usuarioTelegram: string | null } {
    const usuarioTelegram = this.config.get('TELEGRAM_BOT_USERNAME') ?? null;

    return {
      telegram: usuarioTelegram !== null,
      whatsapp: this.config.get('WHATSAPP_ENABLED'),
      // El panel abre este chat con el comando escrito («Tomar asistencia», «Cerrar»).
      usuarioTelegram,
    };
  }

  /** Crea un intento temporal (5 min) de ingreso sin contraseña. */
  async crearIntento(entrada: {
    canal?: CanalIngreso;
    dispositivo?: string | null;
    ahora?: Date;
  }): Promise<IntentoCreado> {
    const canal: CanalIngreso = entrada.canal ?? 'telegram';

    if (canal === 'whatsapp' && !this.config.get('WHATSAPP_ENABLED')) {
      throw new BadRequestException(
        'El ingreso por WhatsApp todavía no está habilitado; usa Telegram',
      );
    }

    const ahora = entrada.ahora ?? new Date();
    const venceEn = new Date(ahora.getTime() + TTL_INTENTO_MS);
    const secreto = generarToken();
    const secretoHash = hashToken(secreto);
    const dispositivo = resumirDispositivo(entrada.dispositivo);

    const fila = await this.insertarIntento({ canal, secretoHash, dispositivo, venceEn });
    const botUsername = this.config.get('TELEGRAM_BOT_USERNAME');
    const numero = this.config.get('WHATSAPP_NUMERO');
    const enlace =
      canal === 'whatsapp'
        ? numero
          ? enlaceIngresoWhatsApp(fila.codigo, numero)
          : null
        : botUsername
          ? deepLinkIngresoTelegram(fila.codigo, botUsername)
          : null;

    return {
      intentoId: fila.id,
      secreto,
      codigo: fila.codigo,
      canal,
      enlace,
      venceEn: venceEn.toISOString(),
    };
  }

  /** El ingreso de la página de una invitación: su chat confirma las dos cosas de un toque. */
  async crearIntentoConInvitacion(
    invitacion: string,
    dispositivo: string | null,
    canal: CanalIngreso = 'telegram',
  ): Promise<IntentoCreado> {
    const intento = await this.crearIntento({ canal, dispositivo });
    const [destino, armar] =
      canal === 'whatsapp'
        ? [this.config.get('WHATSAPP_NUMERO'), enlaceAcudienteWhatsApp]
        : [this.config.get('TELEGRAM_BOT_USERNAME'), enlaceAcudienteTelegram];

    return { ...intento, enlace: destino ? armar(invitacion, intento.codigo, destino) : null };
  }

  /** Guarda un intento pendiente con un código libre. */
  async insertarIntento(
    valores: Omit<typeof intentosIngreso.$inferInsert, 'codigo' | 'estado'>,
  ): Promise<typeof intentosIngreso.$inferSelect> {
    for (let intento = 0; intento < 3; intento++) {
      try {
        const [fila] = await this.db.db
          .insert(intentosIngreso)
          .values({ ...valores, codigo: generarCodigoIngreso(), estado: 'pendiente' })
          .returning();

        return fila;
      } catch (error) {
        if (!esCodigoDuplicado(error) || intento === 2) throw error;
      }
    }

    throw new ConflictException('No pude generar un código de ingreso único');
  }

  /** Busca un intento pendiente y vigente por su código y canal (para confirmación en el chat). */
  async buscarPendientePorCodigo(
    codigoCrudo: string,
    canal: CanalIngreso = 'telegram',
    ahora: Date = new Date(),
  ): Promise<IntentoPendienteResumen | null> {
    const codigo = normalizarCodigoIngreso(codigoCrudo);

    if (!codigo) return null;

    const [fila] = await this.db.db
      .select({
        id: intentosIngreso.id,
        codigo: intentosIngreso.codigo,
        canal: intentosIngreso.canal,
        dispositivo: intentosIngreso.dispositivo,
        venceEn: intentosIngreso.venceEn,
      })
      .from(intentosIngreso)
      .where(
        and(
          eq(intentosIngreso.codigo, codigo),
          eq(intentosIngreso.canal, canal),
          eq(intentosIngreso.estado, 'pendiente'),
          ES_INGRESO,
          gt(intentosIngreso.venceEn, ahora),
        ),
      )
      .limit(1);

    return fila ?? null;
  }

  /** Aprueba un intento pendiente después de que el usuario tocó "✅ Sí, soy yo". */
  async aprobarIntento(
    intentoId: string,
    usuarioId: string,
    canal: CanalIngreso,
    identificadorOrigen: string | null,
    ahora: Date = new Date(),
  ): Promise<ResultadoAprobacion | null> {
    if (!UUID.test(intentoId)) return null;

    const carasDisponibles = await this.carasDisponiblesDe(usuarioId);

    if (carasDisponibles.length === 0) return null;

    const [actualizado] = await this.db.db
      .update(intentosIngreso)
      .set({
        estado: 'aprobado',
        usuarioId,
        identificadorOrigen,
        resueltoEn: ahora,
      })
      .where(
        and(
          eq(intentosIngreso.id, intentoId),
          eq(intentosIngreso.canal, canal),
          eq(intentosIngreso.estado, 'pendiente'),
          ES_INGRESO,
          gt(intentosIngreso.venceEn, ahora),
        ),
      )
      .returning({ id: intentosIngreso.id });

    if (!actualizado) return null;

    return { ok: true, intentoId: actualizado.id, carasDisponibles };
  }

  /**
   * Aprueba por código, cuando el usuario ya confirmó en el chat viendo en qué
   * aparato entra (invitación de un acudiente o primer ingreso por WhatsApp).
   */
  async aprobarPorCodigo(
    codigoCrudo: string,
    usuarioId: string,
    canal: CanalIngreso,
    identificadorOrigen: string,
    ahora: Date = new Date(),
  ): Promise<ResultadoAprobacion | null> {
    const codigo = normalizarCodigoIngreso(codigoCrudo);

    if (!codigo) return null;

    const carasDisponibles = await this.carasDisponiblesDe(usuarioId);

    if (carasDisponibles.length === 0) return null;

    const [actualizado] = await this.db.db
      .update(intentosIngreso)
      .set({
        estado: 'aprobado',
        usuarioId,
        identificadorOrigen,
        resueltoEn: ahora,
      })
      .where(
        and(
          eq(intentosIngreso.codigo, codigo),
          eq(intentosIngreso.canal, canal),
          eq(intentosIngreso.estado, 'pendiente'),
          ES_INGRESO,
          gt(intentosIngreso.venceEn, ahora),
        ),
      )
      .returning({ id: intentosIngreso.id });

    if (!actualizado) return null;

    return { ok: true, intentoId: actualizado.id, carasDisponibles };
  }

  /** Rechaza un intento pendiente cuando el usuario tocó "❌ No fui yo". */
  async rechazarIntento(
    intentoId: string,
    /** `null`: quien lo rechazó todavía no tiene cuenta (WhatsApp). */
    usuarioId: string | null,
    canal: CanalIngreso,
    identificadorOrigen: string | null,
    ahora: Date = new Date(),
  ): Promise<boolean> {
    if (!UUID.test(intentoId)) return false;

    const [actualizado] = await this.db.db
      .update(intentosIngreso)
      .set({
        estado: 'rechazado',
        usuarioId,
        identificadorOrigen,
        resueltoEn: ahora,
      })
      .where(
        and(
          eq(intentosIngreso.id, intentoId),
          eq(intentosIngreso.canal, canal),
          eq(intentosIngreso.estado, 'pendiente'),
          ES_INGRESO,
          gt(intentosIngreso.venceEn, ahora),
        ),
      )
      .returning({ id: intentosIngreso.id });

    return Boolean(actualizado);
  }

  /** Consulta el estado de un intento (polling desde la web). Exige el secreto del creador. */
  async consultarIntento(
    intentoId: string,
    secreto: string,
    ahora: Date = new Date(),
  ): Promise<EstadoConsultaIntento> {
    const fila = await this.obtenerIntentoConSecreto(intentoId, secreto);

    if (fila.estado === 'rechazado') return { estado: 'rechazado' };
    if (fila.estado === 'consumido') return { estado: 'consumido' };

    if (fila.venceEn <= ahora) return { estado: 'vencido' };

    if (fila.estado === 'pendiente') {
      return { estado: 'pendiente', venceEn: fila.venceEn.toISOString() };
    }

    if (!fila.usuarioId) return { estado: 'vencido' };

    const [usuario] = await this.db.db
      .select({ id: usuarios.id, nombre: usuarios.nombre })
      .from(usuarios)
      .where(eq(usuarios.id, fila.usuarioId))
      .limit(1);

    if (!usuario) return { estado: 'vencido' };

    const carasDisponibles = await this.carasDisponiblesDe(usuario.id);

    return {
      estado: 'aprobado',
      usuario,
      carasDisponibles,
      venceEn: fila.venceEn.toISOString(),
    };
  }

  /** Canjea un intento ya aprobado por una sesión larga (30 días academia / 90 días familia). */
  async canjearIntento(
    intentoId: string,
    secreto: string,
    caraSolicitada?: Cara,
    dispositivo?: string | null,
    ahora: Date = new Date(),
  ): Promise<SesionEmitida> {
    const fila = await this.obtenerIntentoConSecreto(intentoId, secreto);

    if (fila.estado === 'consumido') {
      throw new ConflictException('Este intento de ingreso ya fue canjeado');
    }

    if (fila.estado === 'rechazado') {
      throw new ForbiddenException('El ingreso fue rechazado desde tu dispositivo');
    }

    if (fila.venceEn <= ahora) {
      throw new UnauthorizedException('El intento de ingreso venció; pide uno nuevo');
    }

    if (fila.estado !== 'aprobado' || !fila.usuarioId) {
      throw new ConflictException('Todavía falta confirmar el ingreso en el chat');
    }

    const carasDisponibles = await this.carasDisponiblesDe(fila.usuarioId);
    const cara = resolverCaraElegida(carasDisponibles, caraSolicitada, true);

    // Consumo atómico: evita que dos pedidos simultáneos canjeen el mismo intento.
    const [consumido] = await this.db.db
      .update(intentosIngreso)
      .set({ estado: 'consumido', consumidoEn: ahora })
      .where(
        and(
          eq(intentosIngreso.id, fila.id),
          eq(intentosIngreso.secretoHash, hashToken(secreto)),
          eq(intentosIngreso.estado, 'aprobado'),
          gt(intentosIngreso.venceEn, ahora),
        ),
      )
      .returning({ id: intentosIngreso.id });

    if (!consumido) {
      throw new ConflictException('Este intento de ingreso ya fue canjeado o venció');
    }

    return this.emitirSesion(
      fila.usuarioId,
      cara,
      carasDisponibles,
      resumirDispositivo(dispositivo) ?? fila.dispositivo,
      ahora,
    );
  }

  /** Cambia la cara activa de una sesión existente (academia ↔ familia) rotando el token. */
  async cambiarCara(
    sesion: SesionActiva,
    caraNueva: Cara,
    dispositivo?: string | null,
    ahora: Date = new Date(),
  ): Promise<SesionEmitida> {
    if (sesion.invitadoId || sesion.equipoInvitadoId) {
      throw new ForbiddenException('Un acceso de invitado no puede cambiar de cara');
    }

    const carasDisponibles = await this.carasDisponiblesDe(sesion.usuarioId);

    if (!carasDisponibles.includes(caraNueva)) {
      throw new ForbiddenException(`No tienes acceso con la cara "${caraNueva}"`);
    }

    const emitida = await this.emitirSesion(
      sesion.usuarioId,
      caraNueva,
      carasDisponibles,
      resumirDispositivo(dispositivo),
      ahora,
      Boolean(sesion.conPasskey),
    );

    await this.sesiones.revocar(sesion.id, ahora);

    return emitida;
  }

  /** Crea la sesión y arma la respuesta estándar con usuario, caras y academias. */
  async emitirSesion(
    usuarioId: string,
    cara: Cara,
    carasDisponibles: Cara[],
    dispositivo: string | null,
    ahora: Date = new Date(),
    conPasskey = false,
  ): Promise<SesionEmitida> {
    const [usuario] = await this.db.db
      .select({ id: usuarios.id, nombre: usuarios.nombre })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .limit(1);

    if (!usuario) {
      throw new UnauthorizedException('El usuario ya no existe');
    }

    const academias = cara === 'academia' ? await this.acceso.academiasDe(usuarioId) : [];
    const { token, sesion } = await this.sesiones.crear(
      usuarioId,
      cara,
      dispositivo,
      ahora,
      undefined,
      conPasskey,
    );

    return {
      token,
      cara: sesion.cara,
      venceEn: sesion.venceEn.toISOString(),
      usuario,
      carasDisponibles,
      academias: academias.map(({ academiaId, academiaNombre, rol }) => ({
        id: academiaId,
        nombre: academiaNombre,
        rol,
      })),
    };
  }

  private async obtenerIntentoConSecreto(intentoId: string, secreto: string) {
    if (!UUID.test(intentoId) || !secreto) {
      throw new NotFoundException('Intento de ingreso no encontrado');
    }

    const [fila] = await this.db.db
      .select()
      .from(intentosIngreso)
      .where(
        and(eq(intentosIngreso.id, intentoId), eq(intentosIngreso.secretoHash, hashToken(secreto))),
      )
      .limit(1);

    if (!fila) {
      throw new NotFoundException('Intento de ingreso no encontrado');
    }

    return fila;
  }
}

/**
 * Resuelve la cara a usar al abrir sesión.
 *
 * - Si el usuario no tiene ninguna cara → `403`.
 * - Si pidió una cara específica y no la tiene → `403`.
 * - Si pidió una cara válida → la usa.
 * - Si no pidió cara y tiene solo una → elige esa automáticamente.
 * - Si no pidió cara y tiene ambas:
 *   - `exigirEleccionSiAmbas = true` (canje de intento) → `400` para que elija.
 *   - `exigirEleccionSiAmbas = false` (passkey) → entra con `'academia'` y puede cambiar desde el menú.
 */
export function resolverCaraElegida(
  carasDisponibles: readonly Cara[],
  caraSolicitada: Cara | undefined,
  exigirEleccionSiAmbas: boolean,
): Cara {
  if (carasDisponibles.length === 0) {
    throw new ForbiddenException(
      'Tu cuenta todavía no está vinculada a ninguna academia ni a ningún jugador',
    );
  }

  if (caraSolicitada) {
    if (!carasDisponibles.includes(caraSolicitada)) {
      throw new ForbiddenException(`No tienes acceso con la cara "${caraSolicitada}"`);
    }
    return caraSolicitada;
  }

  if (carasDisponibles.length === 1) {
    return carasDisponibles[0];
  }

  if (exigirEleccionSiAmbas) {
    throw new BadRequestException(
      'Tu cuenta tiene acceso de academia y de familia; indica la cara con la que quieres entrar',
    );
  }

  return carasDisponibles.includes('academia') ? 'academia' : carasDisponibles[0];
}

function esCodigoDuplicado(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return e.code === '23505' || e.cause?.code === '23505';
}
