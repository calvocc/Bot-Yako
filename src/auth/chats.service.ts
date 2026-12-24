import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { generarToken, hashToken } from '../api/sesion';
import type { SesionActiva } from '../api/sesiones.service';
import type { ReferenciaCanal } from '../channels/channel.types';
import { TypedConfigService } from '../config/config.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academiaPersonal,
  academias,
  acudientesContacto,
  identidadesUsuario,
  intentosIngreso,
  passkeys,
  usuarios,
  usuariosEquipos,
  usuariosJugadores,
  usuariosOrganizadores,
  usuariosTorneos,
  whatsappPermisos,
} from '../db/schema';
import { IdentidadService } from '../identidad/identidad.service';
import { AuthService, type CanalIngreso } from './auth.service';
import {
  enlaceConectarTelegram,
  enlaceConectarWhatsApp,
  normalizarCodigoIngreso,
  resumirDispositivo,
  TTL_INTENTO_MS,
} from './codigo-ingreso';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ChatConectado {
  conectadoEn: string;
  /** Los últimos cuatro números del celular. Solo en WhatsApp, y si no lo oculta. */
  terminaEn: string | null;
}

export interface ChatsDeCuenta {
  telegram: { disponible: boolean; conectado: ChatConectado | null };
  whatsapp: { disponible: boolean; conectado: ChatConectado | null };
  /** Falso si WhatsApp es lo único con lo que puede entrar. */
  puedeQuitarWhatsapp: boolean;
}

export type EstadoConexion = 'pendiente' | 'conectado' | 'rechazado' | 'vencido';

export type ResultadoConexion =
  | { estado: 'pregunta'; id: string; cuenta: string; dispositivo: string | null }
  | { estado: 'conectado'; usuarioId: string }
  | { estado: 'ya_estaba' }
  | { estado: 'otra_cuenta' }
  | { estado: 'tiene_otro' }
  | { estado: 'no_existe' };

type Chat = ReferenciaCanal & { chatId: string };

/**
 * Con qué chats se entra a una cuenta: sumar WhatsApp a quien usa Telegram, o al
 * revés. La pide la cuenta con sesión y la confirma el chat con un botón.
 *
 * Vive en `intentos_ingreso` con `usuario_id` puesto desde el comienzo, que es
 * lo que la separa de un ingreso (ese nace sin dueño). Su secreto no se le da a
 * nadie y pasa de pendiente a consumida: nunca se puede canjear por una sesión.
 */
@Injectable()
export class ChatsService {
  constructor(
    private readonly db: DbService,
    private readonly auth: AuthService,
    private readonly identidad: IdentidadService,
    private readonly config: TypedConfigService,
  ) {}

  async listar(sesion: SesionActiva): Promise<ChatsDeCuenta> {
    this.exigirNoInvitado(sesion);
    const { usuarioId } = sesion;
    const canales = this.auth.canales();
    const [chats, conHuella] = await Promise.all([
      this.db.db
        .select({
          canal: identidadesUsuario.canal,
          chatId: identidadesUsuario.chatId,
          creadoEn: identidadesUsuario.creadoEn,
        })
        .from(identidadesUsuario)
        .where(eq(identidadesUsuario.usuarioId, usuarioId))
        .orderBy(asc(identidadesUsuario.creadoEn)),
      this.tieneHuella(usuarioId),
    ]);
    const conectado = (canal: CanalIngreso): ChatConectado | null => {
      const chat = chats.find((c) => c.canal === canal);
      if (!chat) return null;

      return {
        conectadoEn: chat.creadoEn.toISOString(),
        terminaEn:
          canal === 'whatsapp' && /^\d{8,15}$/.test(chat.chatId ?? '')
            ? chat.chatId!.slice(-4)
            : null,
      };
    };
    const telegram = conectado('telegram');

    return {
      telegram: { disponible: canales.telegram, conectado: telegram },
      whatsapp: { disponible: canales.whatsapp, conectado: conectado('whatsapp') },
      puedeQuitarWhatsapp: telegram !== null || conHuella,
    };
  }

  /** Empieza a conectar un chat. Una nueva anula la anterior que siga esperando. */
  async iniciar(sesion: SesionActiva, canal: CanalIngreso, dispositivo: string | null) {
    this.exigirNoInvitado(sesion);
    const { usuarioId } = sesion;

    if (!this.auth.canales()[canal]) {
      throw new ConflictException('Ese chat todavía no está disponible');
    }
    if (await this.tieneChat(usuarioId, canal)) {
      throw new ConflictException('Ya tienes ese chat conectado');
    }

    const ahora = new Date();
    await this.db.db
      .update(intentosIngreso)
      .set({ estado: 'rechazado', resueltoEn: ahora })
      .where(
        and(eq(intentosIngreso.usuarioId, usuarioId), eq(intentosIngreso.estado, 'pendiente')),
      );

    const fila = await this.auth.insertarIntento({
      canal,
      secretoHash: hashToken(generarToken()),
      usuarioId,
      dispositivo: resumirDispositivo(dispositivo),
      venceEn: new Date(ahora.getTime() + TTL_INTENTO_MS),
    });
    const destino =
      canal === 'whatsapp'
        ? this.config.get('WHATSAPP_NUMERO')
        : this.config.get('TELEGRAM_BOT_USERNAME');
    const armar = canal === 'whatsapp' ? enlaceConectarWhatsApp : enlaceConectarTelegram;

    return {
      conexionId: fila.id,
      codigo: fila.codigo,
      canal,
      enlace: destino ? armar(fila.codigo, destino) : null,
      numero: canal === 'whatsapp' ? (destino ?? null) : null,
      venceEn: fila.venceEn.toISOString(),
    };
  }

  async consultar(sesion: SesionActiva, id: string): Promise<{ estado: EstadoConexion }> {
    this.exigirNoInvitado(sesion);

    const [fila] = UUID.test(id)
      ? await this.db.db
          .select({ estado: intentosIngreso.estado, venceEn: intentosIngreso.venceEn })
          .from(intentosIngreso)
          .where(and(eq(intentosIngreso.id, id), eq(intentosIngreso.usuarioId, sesion.usuarioId)))
      : [];

    if (!fila) throw new NotFoundException('Conexión no encontrada');
    if (fila.estado === 'consumido') return { estado: 'conectado' };
    if (fila.estado !== 'pendiente') return { estado: 'rechazado' };

    return { estado: fila.venceEn <= new Date() ? 'vencido' : 'pendiente' };
  }

  /** Lo que se le pregunta a quien mandó el código por el chat. */
  async preguntar(codigoCrudo: string, chat: ReferenciaCanal): Promise<ResultadoConexion> {
    const codigo = normalizarCodigoIngreso(codigoCrudo);

    if (!codigo) return { estado: 'no_existe' };

    const [fila] = await this.db.db
      .select()
      .from(intentosIngreso)
      .where(and(eq(intentosIngreso.codigo, codigo), this.vigente(chat.canal)));

    if (!fila?.usuarioId) return { estado: 'no_existe' };

    const impedimento = await this.impedimento(fila.usuarioId, chat, this.db.db);

    return (
      impedimento ?? {
        estado: 'pregunta',
        id: fila.id,
        cuenta: await this.describirCuenta(fila.usuarioId),
        dispositivo: fila.dispositivo,
      }
    );
  }

  async confirmar(id: string, chat: Chat): Promise<ResultadoConexion> {
    if (!UUID.test(id)) return { estado: 'no_existe' };

    const res = await this.db.db.transaction(async (tx): Promise<ResultadoConexion> => {
      const [fila] = await tx
        .select({ usuarioId: intentosIngreso.usuarioId })
        .from(intentosIngreso)
        .where(and(eq(intentosIngreso.id, id), this.vigente(chat.canal)))
        .for('update');

      if (!fila?.usuarioId) return { estado: 'no_existe' };

      const { usuarioId } = fila;
      // Dos chats confirmando a la vez: el segundo espera y encuentra uno conectado.
      await tx
        .select({ id: usuarios.id })
        .from(usuarios)
        .where(eq(usuarios.id, usuarioId))
        .for('update');

      const impedimento = await this.impedimento(usuarioId, chat, tx);
      if (impedimento) return impedimento;

      await this.identidad.pasarA(chat, usuarioId, tx);
      const ahora = new Date();
      await tx
        .update(intentosIngreso)
        .set({
          estado: 'consumido',
          identificadorOrigen: chat.canalUserId,
          resueltoEn: ahora,
          consumidoEn: ahora,
        })
        .where(eq(intentosIngreso.id, id));

      return { estado: 'conectado', usuarioId };
    });

    if (res.estado === 'conectado') await this.identidad.olvidar(chat);

    return res;
  }

  /** «No fui yo». */
  async rechazar(id: string, chat: ReferenciaCanal): Promise<boolean> {
    if (!UUID.test(id)) return false;

    const filas = await this.db.db
      .update(intentosIngreso)
      .set({
        estado: 'rechazado',
        identificadorOrigen: chat.canalUserId,
        resueltoEn: new Date(),
      })
      .where(and(eq(intentosIngreso.id, id), this.vigente(chat.canal)))
      .returning({ id: intentosIngreso.id });

    return filas.length > 0;
  }

  /** Telegram no se quita: el bot volvería a crear una cuenta con el próximo mensaje. */
  async quitarWhatsapp(sesion: SesionActiva): Promise<void> {
    this.exigirNoInvitado(sesion);
    const { usuarioId } = sesion;

    if (!(await this.tieneChat(usuarioId, 'telegram')) && !(await this.tieneHuella(usuarioId))) {
      throw new ConflictException(
        'WhatsApp es lo único con lo que entras. Primero conecta Telegram o registra tu huella.',
      );
    }

    const quitados = await this.db.db.transaction(async (tx) => {
      const filas = await tx
        .delete(identidadesUsuario)
        .where(
          and(
            eq(identidadesUsuario.usuarioId, usuarioId),
            eq(identidadesUsuario.canal, 'whatsapp'),
          ),
        )
        .returning({ canalUserId: identidadesUsuario.canalUserId });

      if (filas.length === 0) return filas;

      // El permiso era para ese celular: si conecta otro, se le vuelve a preguntar.
      // Sin `acepta` pero con fecha queda anotado que lo quitó: ese celular ya no
      // vuelve a entrar solo por estar anotado (`AcudientesService.cuentaDe`).
      const quitado = { acepta: null, ultimoMensajeEn: null, respondidoEn: new Date() };
      await tx
        .insert(whatsappPermisos)
        .values({ usuarioId, ...quitado })
        .onConflictDoUpdate({ target: whatsappPermisos.usuarioId, set: quitado });

      return filas;
    });

    if (quitados.length === 0) throw new NotFoundException('No tienes WhatsApp conectado');

    await Promise.all(
      quitados.map(({ canalUserId }) => this.identidad.olvidar({ canal: 'whatsapp', canalUserId })),
    );
  }

  /**
   * Un chat solo cambia de cuenta si la suya está vacía: el bot de Telegram le
   * crea una así a cualquiera que le escriba por primera vez.
   */
  private async impedimento(
    usuarioId: string,
    chat: ReferenciaCanal,
    tx: EjecutorDb,
  ): Promise<ResultadoConexion | null> {
    const actual = await this.identidad.usuarioDe(chat, tx);

    if (actual === usuarioId) return { estado: 'ya_estaba' };
    if (await this.tieneChat(usuarioId, chat.canal, tx)) return { estado: 'tiene_otro' };
    if (!actual) return null;

    const [enUso, bloqueada, conHuella] = await Promise.all([
      this.enUso(actual, tx),
      this.identidad.estaBloqueadoGrave(actual),
      this.tieneHuella(actual),
    ]);

    return enUso || bloqueada || conHuella ? { estado: 'otra_cuenta' } : null;
  }

  /**
   * Si la cuenta es o fue de alguien, aunque hoy no abra nada: a quien suspendieron,
   * o tiene a su hijo inactivo, lo pueden volver a activar y necesita su chat.
   */
  private async enUso(usuarioId: string, tx: EjecutorDb): Promise<boolean> {
    const vinculos = [
      academiaPersonal,
      usuariosEquipos,
      usuariosJugadores,
      acudientesContacto,
      usuariosOrganizadores,
      usuariosTorneos,
    ];
    const encontrados = await Promise.all(
      vinculos.map((tabla) =>
        tx
          .select({ uno: sql`1` })
          .from(tabla)
          .where(eq(tabla.usuarioId, usuarioId))
          .limit(1),
      ),
    );

    return encontrados.some((filas) => filas.length > 0);
  }

  /** «Carolina Ruiz, tesorera de Semillas FC». */
  private async describirCuenta(usuarioId: string): Promise<string> {
    const [nombre, fichas, acceso] = await Promise.all([
      this.identidad.nombreDe(usuarioId),
      this.db.db
        .select({
          nombre: academiaPersonal.nombre,
          cargo: academiaPersonal.cargo,
          academia: academias.nombre,
        })
        .from(academiaPersonal)
        .innerJoin(academias, eq(academias.id, academiaPersonal.academiaId))
        .where(
          and(
            eq(academiaPersonal.usuarioId, usuarioId),
            eq(academiaPersonal.estado, 'activo'),
            isNotNull(academiaPersonal.cargo),
          ),
        )
        .orderBy(asc(academias.nombre))
        .limit(2),
      this.auth.describirAccesoDe(usuarioId),
    ]);
    const [ficha] = fichas;

    if (fichas.length === 1 && ficha.cargo) {
      return `${ficha.nombre}, ${ficha.cargo.toLocaleLowerCase('es')} de ${ficha.academia}`;
    }

    return acceso ? `${nombre} · ${acceso.resumen}` : nombre;
  }

  private vigente(canal: CanalIngreso) {
    return and(
      eq(intentosIngreso.canal, canal),
      eq(intentosIngreso.estado, 'pendiente'),
      isNotNull(intentosIngreso.usuarioId),
      gt(intentosIngreso.venceEn, new Date()),
    );
  }

  private async tieneChat(
    usuarioId: string,
    canal: CanalIngreso,
    tx: EjecutorDb = this.db.db,
  ): Promise<boolean> {
    const filas = await tx
      .select({ uno: sql`1` })
      .from(identidadesUsuario)
      .where(and(eq(identidadesUsuario.usuarioId, usuarioId), eq(identidadesUsuario.canal, canal)))
      .limit(1);

    return filas.length > 0;
  }

  private async tieneHuella(usuarioId: string): Promise<boolean> {
    const filas = await this.db.db
      .select({ id: passkeys.id })
      .from(passkeys)
      .where(eq(passkeys.usuarioId, usuarioId))
      .limit(1);

    return filas.length > 0;
  }

  private exigirNoInvitado(sesion: SesionActiva): void {
    if (sesion.invitadoId || sesion.equipoInvitadoId) {
      throw new ForbiddenException('Un acceso de invitado no puede conectar chats');
    }
  }
}
