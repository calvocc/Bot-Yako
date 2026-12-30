import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, eq, gt, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { AcademiasService } from '../academias/academias.service';
import { type AcademiaBreve, FundarAcademiaService } from '../academias/fundar-academia.service';
import { describirMunicipio } from '../academias/municipios';
import { AcudientesService } from '../api/acudientes.service';
import type { SesionActiva } from '../api/sesiones.service';
import type { MensajeEntrante, ReferenciaCanal } from '../channels/channel.types';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import { academiaPersonal, altasAcademia, intentosIngreso, usuarios } from '../db/schema';
import { IdentidadService } from '../identidad/identidad.service';
import { VERSION_TERMINOS_USO } from '../privacidad/reglas-privacidad';
import type { AltaAcademiaDto, CrearAcademiaDto } from './alta-academia.dto';
import { AuthService, type IntentoCreado } from './auth.service';
import { enlaceAltaTelegram, enlaceAltaWhatsApp, normalizarCodigoIngreso } from './codigo-ingreso';

const HORA = 3_600_000;
/**
 * Por celular y no en total: con un tope general, un robot dejaría sin crear su
 * academia a todos los demás. Lo que no se confirma en un chat no crea nada.
 */
export const MAXIMO_POR_CELULAR_Y_HORA = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Quién confirma. En WhatsApp puede traer su celular. */
type Chat = ReferenciaCanal & Pick<MensajeEntrante, 'chatId'> & { celular?: string | null };

type MotivoSinCrear = 'prueba_usada' | 'usa_telegram';

export type PreguntaAlta =
  | {
      estado: 'pregunta';
      intentoId: string;
      nombre: string;
      academia: string;
      ciudad: string;
      diasPrueba: number;
      dispositivo: string | null;
      /** Nadie en Yako usa ese chat: al confirmar se le abre una cuenta. */
      esNuevo: boolean;
    }
  | { estado: 'ya_dirige'; intentoId: string; academia: string; dispositivo: string | null }
  /** WhatsApp no entregó su celular, y sin él no se sabe si ya tiene cuenta. */
  | { estado: 'falta_celular' }
  | { estado: MotivoSinCrear | 'no_existe' };

export type ResultadoAlta =
  | { estado: 'creada' | 'ya_dirige'; academia: AcademiaBreve }
  | { estado: MotivoSinCrear | 'no_existe' };

/**
 * Crear una academia desde la página principal o desde el perfil. Desde la página
 * se confirma en el chat, y la academia, la cuenta y el cargo de dirección nacen
 * juntos en ese momento: un formulario a medias no deja nada.
 *
 * Los días sin pagar son una vez por persona, así que quien ya dirige una entra a
 * esa y para otra pide ayuda.
 */
@Injectable()
export class AltaAcademiaService {
  constructor(
    private readonly db: DbService,
    private readonly auth: AuthService,
    private readonly academias: AcademiasService,
    private readonly fundacion: FundarAcademiaService,
    private readonly acudientes: AcudientesService,
    private readonly identidad: IdentidadService,
    private readonly config: TypedConfigService,
  ) {}

  // ---- Desde la página principal ----

  async iniciar(
    datos: AltaAcademiaDto,
    dispositivo: string | null,
    ahora = new Date(),
  ): Promise<IntentoCreado> {
    exigirTerminosVigentes(datos.terminos);

    const canal = datos.canal ?? 'whatsapp';
    const [{ total }] = await this.db.db
      .select({ total: count() })
      .from(altasAcademia)
      .where(
        and(
          eq(altasAcademia.celular, datos.celular),
          gt(altasAcademia.creadaEn, new Date(ahora.getTime() - HORA)),
        ),
      );

    if (total >= MAXIMO_POR_CELULAR_Y_HORA) {
      throw new HttpException(
        `Ya lo intentaste varias veces con ese celular. Espera una hora o escríbenos a ${this.config.get('SOLICITUDES_CORREO')}`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const intento = await this.auth.crearIntento({ canal, dispositivo, ahora });

    await this.db.db.insert(altasAcademia).values({
      intentoId: intento.intentoId,
      academia: datos.academia,
      ciudad: datos.ciudad,
      nombre: datos.nombre,
      celular: datos.celular,
      versionTerminos: datos.terminos,
      creadaEn: ahora,
    });

    const [destino, armar] =
      canal === 'whatsapp'
        ? [this.config.get('WHATSAPP_NUMERO'), enlaceAltaWhatsApp]
        : [this.config.get('TELEGRAM_BOT_USERNAME'), enlaceAltaTelegram];

    return { ...intento, enlace: destino ? armar(intento.codigo, destino) : null };
  }

  /** Lo que pasó al confirmar, para la página que esperaba. Exige su secreto. */
  async resultado(
    intentoId: string,
    secreto: string,
  ): Promise<{
    resultado: 'creada' | 'ya_dirige' | MotivoSinCrear | null;
    academia: AcademiaBreve | null;
  }> {
    await this.auth.consultarIntento(intentoId, secreto);

    const [alta] = await this.db.db
      .select()
      .from(altasAcademia)
      .where(eq(altasAcademia.intentoId, intentoId));

    return {
      resultado: alta?.resultado ?? null,
      academia: alta?.academiaId ? await this.academias.obtener(alta.academiaId) : null,
    };
  }

  /**
   * Corrigió los datos o cambió de chat: lo que ya mandó no se puede confirmar. Dice en
   * qué quedó, porque pudo confirmar justo antes. El celular sigue contando para el tope.
   */
  async anular(intentoId: string, secreto: string): Promise<{ estado: string }> {
    const antes = await this.auth.consultarIntento(intentoId, secreto);
    const [alta] = await this.db.db
      .select({ canal: intentosIngreso.canal })
      .from(altasAcademia)
      .innerJoin(intentosIngreso, eq(intentosIngreso.id, altasAcademia.intentoId))
      .where(eq(altasAcademia.intentoId, intentoId));

    if (!alta) throw new NotFoundException('No se encontró');
    if (antes.estado !== 'pendiente') return { estado: antes.estado };
    await this.auth.rechazarIntento(intentoId, null, alta.canal, null);

    return { estado: (await this.auth.consultarIntento(intentoId, secreto)).estado };
  }

  // ---- En el chat ----

  /** Lo que se le pregunta a quien mandó el código. `null`: ese código no es de una academia. */
  async preguntar(codigoCrudo: string, chat: Chat): Promise<PreguntaAlta | null> {
    const codigo = normalizarCodigoIngreso(codigoCrudo);
    const intento = codigo ? await this.auth.buscarPendientePorCodigo(codigo, chat.canal) : null;

    if (!intento) return null;

    const [alta] = await this.db.db
      .select()
      .from(altasAcademia)
      .where(eq(altasAcademia.intentoId, intento.id));

    if (!alta) return null;

    const { dispositivo } = intento;
    const cuenta = await this.cuentaDe(chat);

    if (cuenta === 'usa_telegram') return this.cerrarSinCrear(intento.id, cuenta, chat);
    if (cuenta === 'falta_celular') return { estado: cuenta };

    const situacion = cuenta.usuarioId
      ? await this.fundacion.situacionDe(cuenta.usuarioId)
      : ({ estado: 'libre' } as const);

    if (situacion.estado === 'prueba_usada') {
      return this.cerrarSinCrear(intento.id, 'prueba_usada', chat);
    }
    if (situacion.estado === 'ya_dirige') {
      return {
        estado: 'ya_dirige',
        intentoId: intento.id,
        academia: situacion.academia.nombre,
        dispositivo,
      };
    }

    return {
      estado: 'pregunta',
      intentoId: intento.id,
      nombre: alta.nombre ?? '',
      academia: alta.academia,
      ciudad: describirMunicipio(alta.ciudad),
      diasPrueba: await this.fundacion.diasDePrueba(),
      dispositivo,
      esNuevo: !cuenta.usuarioId,
    };
  }

  /**
   * No se puede crear: la página que espera lo sabe al momento, y el formulario
   * queda sin los datos de la persona.
   */
  async cerrarSinCrear(
    intentoId: string,
    motivo: MotivoSinCrear,
    chat: Chat,
  ): Promise<{ estado: MotivoSinCrear | 'no_existe' }> {
    if (!(await this.auth.rechazarIntento(intentoId, null, chat.canal, chat.canalUserId))) {
      return { estado: 'no_existe' };
    }
    await this.db.db
      .update(altasAcademia)
      .set({ resultado: motivo, nombre: null, celular: null })
      .where(and(eq(altasAcademia.intentoId, intentoId), isNull(altasAcademia.resultado)));

    return { estado: motivo };
  }

  /** Dijo que sí en el chat: todo nace junto, y la página que espera entra. */
  async confirmar(intentoId: string, chat: Chat): Promise<ResultadoAlta> {
    if (!UUID.test(intentoId)) return { estado: 'no_existe' };

    const cuenta = await this.cuentaDe(chat);

    if (cuenta === 'usa_telegram') return this.cerrarSinCrear(intentoId, cuenta, chat);
    if (cuenta === 'falta_celular') return { estado: 'no_existe' };
    if (cuenta.usuarioId && (await this.identidad.estaBloqueadoGrave(cuenta.usuarioId)))
      return { estado: 'no_existe' };

    const situacion = cuenta.usuarioId
      ? await this.fundacion.situacionDe(cuenta.usuarioId)
      : ({ estado: 'libre' } as const);

    if (situacion.estado === 'prueba_usada') {
      return this.cerrarSinCrear(intentoId, 'prueba_usada', chat);
    }

    const res = await this.db.db.transaction(async (tx): Promise<ResultadoAlta> => {
      const ahora = new Date();
      // Dos toques seguidos: el segundo espera aquí y ya no la encuentra pendiente.
      const [intento] = await tx
        .select({ id: intentosIngreso.id })
        .from(intentosIngreso)
        .where(
          and(
            eq(intentosIngreso.id, intentoId),
            eq(intentosIngreso.canal, chat.canal),
            eq(intentosIngreso.estado, 'pendiente'),
            isNull(intentosIngreso.usuarioId),
            gt(intentosIngreso.venceEn, ahora),
          ),
        )
        .for('update');
      const [alta] = intento
        ? await tx.select().from(altasAcademia).where(eq(altasAcademia.intentoId, intentoId))
        : [];

      if (!alta) return { estado: 'no_existe' };

      const nombre = alta.nombre ?? '';
      const delChat = await this.identidad.usuarioDe(chat, tx);
      const usuarioId =
        delChat ??
        (await this.identidad.enlazar(
          chat,
          cuenta.usuarioId ? { usuarioId: cuenta.usuarioId } : { nombre },
          tx,
        ));

      let resultado: ResultadoAlta;
      if (situacion.estado === 'ya_dirige') {
        resultado = situacion;
        await tx
          .update(altasAcademia)
          .set({
            resultado: 'ya_dirige',
            academiaId: situacion.academia.id,
            usuarioId,
            nombre: null,
            celular: null,
          })
          .where(eq(altasAcademia.id, alta.id));
      } else {
        const academia = await this.fundacion.fundarEn(
          tx,
          usuarioId,
          {
            academia: alta.academia,
            ciudad: alta.ciudad,
            celular: alta.celular ?? '',
            terminos: alta.versionTerminos,
            nombre,
          },
          alta.id,
        );
        if (!academia) return { estado: 'prueba_usada' };
        resultado = { estado: 'creada', academia };
      }

      await tx
        .update(intentosIngreso)
        .set({
          estado: 'aprobado',
          usuarioId,
          identificadorOrigen: chat.canalUserId,
          resueltoEn: ahora,
        })
        .where(eq(intentosIngreso.id, intentoId));

      return resultado;
    });

    if (res.estado === 'prueba_usada') return this.cerrarSinCrear(intentoId, res.estado, chat);
    await this.identidad.olvidar(chat);
    if (res.estado === 'creada') this.fundacion.avisar(res.academia);

    return res;
  }

  // ---- Con sesión, desde el perfil ----

  async crearConSesion(sesion: SesionActiva, datos: CrearAcademiaDto): Promise<AcademiaBreve> {
    if (sesion.invitadoId || sesion.equipoInvitadoId) {
      throw new ForbiddenException('Un acceso de invitado no puede crear una academia');
    }
    exigirTerminosVigentes(datos.terminos);

    const { usuarioId } = sesion;
    if (await this.identidad.estaBloqueadoGrave(usuarioId)) {
      throw new ForbiddenException('Tu cuenta está bloqueada mientras Yako revisa un reporte');
    }

    const usada = `Los días sin pagar son una vez por persona. Escríbenos a ${this.config.get('SOLICITUDES_CORREO')} y te ayudamos a crear otra academia.`;
    const situacion = await this.fundacion.situacionDe(usuarioId);

    if (situacion.estado === 'ya_dirige') {
      throw new ConflictException(`Ya diriges ${situacion.academia.nombre}. ${usada}`);
    }
    if (situacion.estado === 'prueba_usada') throw new ConflictException(usada);

    const [{ nombre }] = await this.db.db
      .select({ nombre: usuarios.nombre })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId));
    const academia = await this.fundacion.fundar(usuarioId, { ...datos, nombre });

    if (!academia) throw new ConflictException(usada);

    return academia;
  }

  // ---- Comunes ----

  /** Los formularios que nadie confirmó traen nombre y celular: no se guardan más de un día. */
  async borrarSinConfirmar(ahora = new Date()): Promise<number> {
    const borradas = await this.db.db
      .delete(altasAcademia)
      .where(
        and(
          isNull(altasAcademia.resultado),
          lt(altasAcademia.creadaEn, new Date(ahora.getTime() - 24 * HORA)),
        ),
      )
      .returning({ id: altasAcademia.id });

    return borradas.length;
  }

  /**
   * De quién es ese chat; sin `usuarioId` si es alguien nuevo. A quien ya está en Yako con
   * ese celular pero entra por otro lado no se le abre una segunda cuenta.
   */
  private async cuentaDe(
    chat: Chat,
  ): Promise<{ usuarioId: string | null } | 'usa_telegram' | 'falta_celular'> {
    const usuarioId = await this.identidad.usuarioDe(chat);

    if (usuarioId || chat.canal !== 'whatsapp') return { usuarioId };
    if (!chat.celular) return 'falta_celular';

    const [cuenta, [delPersonal]] = await Promise.all([
      this.acudientes.cuentaDe(chat.celular),
      // En la ficha se escribe a mano: con o sin indicativo, espacios o guiones.
      this.db.db
        .select({ id: academiaPersonal.id })
        .from(academiaPersonal)
        .where(
          and(
            isNotNull(academiaPersonal.usuarioId),
            sql`right(regexp_replace(${academiaPersonal.celular}, '\\D', '', 'g'), 10) = ${chat.celular.slice(-10)}`,
          ),
        )
        .limit(1),
    ]);

    if (cuenta.tipo === 'otra' || delPersonal) return 'usa_telegram';
    return { usuarioId: cuenta.tipo === 'suya' ? cuenta.usuarioId : null };
  }
}

function exigirTerminosVigentes(version: string): void {
  if (version !== VERSION_TERMINOS_USO) {
    throw new ConflictException('Los términos cambiaron. Léelos otra vez.');
  }
}
