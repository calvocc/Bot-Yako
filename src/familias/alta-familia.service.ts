import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, eq, gt, isNull, lt } from 'drizzle-orm';
import { AltaAcademiaService, type Chat } from '../auth/alta-academia.service';
import { AuthService, type IntentoCreado } from '../auth/auth.service';
import {
  enlaceFamiliaTelegram,
  enlaceFamiliaWhatsApp,
  normalizarCodigoIngreso,
} from '../auth/codigo-ingreso';
import { TypedConfigService } from '../config/config.service';
import { DbService } from '../db/db.service';
import { altasFamilia, intentosIngreso } from '../db/schema';
import { IdentidadService } from '../identidad/identidad.service';
import { exigirTerminosVigentes, FamiliasService } from './familias.service';
import type { AltaConCodigoDto, AltaEquipoFamiliaDto, QuienPide } from './familias.dto';
import { leerParametrosPlanesFamilia } from './parametros-planes';

const HORA = 3_600_000;
export const MAXIMO_ALTAS_POR_CELULAR = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PreguntaFamilia =
  | {
      estado: 'pregunta';
      intentoId: string;
      tipo: 'equipo' | 'codigo';
      nombre: string;
      equipo: string;
      partidosCompletosGratis: number;
      dispositivo: string | null;
      esNuevo: boolean;
    }
  | { estado: 'falta_celular' | 'usa_telegram' | 'no_existe' };

export type ResultadoFamilia =
  { estado: 'creado'; equipo: string } | { estado: 'entro' | 'usa_telegram' | 'no_existe' };

/**
 * Entrar a Yako como familia desde la página: con su equipo nuevo, o con el código de
 * uno. Sigue los pasos de `AltaAcademiaService`: el equipo, la cuenta y el hijo nacen
 * juntos al confirmar en el chat.
 */
@Injectable()
export class AltaFamiliaService {
  constructor(
    private readonly db: DbService,
    private readonly auth: AuthService,
    private readonly academias: AltaAcademiaService,
    private readonly familias: FamiliasService,
    private readonly identidad: IdentidadService,
    private readonly config: TypedConfigService,
  ) {}

  crearEquipo(datos: AltaEquipoFamiliaDto, dispositivo: string | null): Promise<IntentoCreado> {
    return this.iniciar(datos, dispositivo, {
      tipo: 'equipo',
      equipo: datos.equipo,
      tiempos: datos.tiempos,
      minutos: datos.minutos,
      nino: datos.nino,
      dorsal: datos.dorsal ?? null,
    });
  }

  async entrarConCodigo(
    datos: AltaConCodigoDto,
    dispositivo: string | null,
  ): Promise<IntentoCreado> {
    const { codigo, equipo } = await this.familias.invitacion(datos.codigo);

    return this.iniciar(datos, dispositivo, { tipo: 'codigo', codigo, equipo });
  }

  private async iniciar(
    { nombre, celular, terminos, canal = 'whatsapp' }: QuienPide,
    dispositivo: string | null,
    pedido: Pick<typeof altasFamilia.$inferInsert, 'tipo'> &
      Partial<typeof altasFamilia.$inferInsert>,
  ): Promise<IntentoCreado> {
    exigirTerminosVigentes(terminos);
    const ahora = new Date();
    const [{ total }] = await this.db.db
      .select({ total: count() })
      .from(altasFamilia)
      .where(
        and(
          eq(altasFamilia.celular, celular),
          gt(altasFamilia.creadaEn, new Date(ahora.getTime() - HORA)),
        ),
      );
    if (total >= MAXIMO_ALTAS_POR_CELULAR) {
      throw new HttpException(
        `Ya lo intentaste varias veces con ese celular. Espera una hora o escríbenos a ${this.config.get('SOLICITUDES_CORREO')}`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const intento = await this.auth.crearIntento({ canal, dispositivo, ahora });
    await this.db.db.insert(altasFamilia).values({
      ...pedido,
      intentoId: intento.intentoId,
      nombre,
      celular,
      versionTerminos: terminos,
      creadaEn: ahora,
    });
    const [destino, armar] =
      canal === 'whatsapp'
        ? [this.config.get('WHATSAPP_NUMERO'), enlaceFamiliaWhatsApp]
        : [this.config.get('TELEGRAM_BOT_USERNAME'), enlaceFamiliaTelegram];

    return { ...intento, enlace: destino ? armar(intento.codigo, destino) : null };
  }

  /** Para la página que esperaba: a dónde llevarlo. Exige su secreto. */
  async resultado(intentoId: string, secreto: string) {
    await this.auth.consultarIntento(intentoId, secreto);
    const [alta] = await this.db.db
      .select()
      .from(altasFamilia)
      .where(eq(altasFamilia.intentoId, intentoId));
    if (!alta) throw new NotFoundException('No se encontró');

    return {
      resultado: alta.resultado,
      tipo: alta.tipo,
      equipoId: alta.equipoId,
      codigo: alta.codigo,
    };
  }

  async anular(intentoId: string, secreto: string): Promise<{ estado: string }> {
    const antes = await this.auth.consultarIntento(intentoId, secreto);
    const [alta] = await this.db.db
      .select({ canal: intentosIngreso.canal })
      .from(altasFamilia)
      .innerJoin(intentosIngreso, eq(intentosIngreso.id, altasFamilia.intentoId))
      .where(eq(altasFamilia.intentoId, intentoId));
    if (!alta) throw new NotFoundException('No se encontró');
    if (antes.estado !== 'pendiente') return { estado: antes.estado };
    await this.auth.rechazarIntento(intentoId, null, alta.canal, null);

    return { estado: (await this.auth.consultarIntento(intentoId, secreto)).estado };
  }

  // --- En el chat -------------------------------------------------------

  /** `null`: ese código no es de una familia. */
  async preguntar(codigoCrudo: string, chat: Chat): Promise<PreguntaFamilia | null> {
    const codigo = normalizarCodigoIngreso(codigoCrudo);
    const intento = codigo ? await this.auth.buscarPendientePorCodigo(codigo, chat.canal) : null;
    if (!intento) return null;
    const [alta] = await this.db.db
      .select()
      .from(altasFamilia)
      .where(eq(altasFamilia.intentoId, intento.id));
    if (!alta) return null;
    const cuenta = await this.academias.cuentaDe(chat);
    if (cuenta === 'usa_telegram') return this.cerrarSinCrear(intento.id, chat);
    if (cuenta === 'falta_celular') return { estado: cuenta };

    const params = await leerParametrosPlanesFamilia(this.db.db, this.config);
    return {
      estado: 'pregunta',
      intentoId: intento.id,
      tipo: alta.tipo,
      nombre: alta.nombre ?? '',
      equipo: alta.equipo ?? '',
      partidosCompletosGratis: params.partidosCompletosGratis,
      dispositivo: intento.dispositivo,
      esNuevo: !cuenta.usuarioId,
    };
  }

  /** Ya entra por Telegram: aquí le nacería una segunda cuenta. */
  async cerrarSinCrear(
    intentoId: string,
    chat: Chat,
  ): Promise<{ estado: 'usa_telegram' | 'no_existe' }> {
    if (!(await this.auth.rechazarIntento(intentoId, null, chat.canal, chat.canalUserId))) {
      return { estado: 'no_existe' };
    }
    await this.db.db
      .update(altasFamilia)
      .set({ resultado: 'usa_telegram', nombre: null, celular: null, nino: null })
      .where(and(eq(altasFamilia.intentoId, intentoId), isNull(altasFamilia.resultado)));

    return { estado: 'usa_telegram' };
  }

  async confirmar(intentoId: string, chat: Chat): Promise<ResultadoFamilia> {
    if (!UUID.test(intentoId)) return { estado: 'no_existe' };
    const cuenta = await this.academias.cuentaDe(chat);
    if (cuenta === 'usa_telegram') return this.cerrarSinCrear(intentoId, chat);
    if (cuenta === 'falta_celular') return { estado: 'no_existe' };
    if (cuenta.usuarioId && (await this.identidad.estaBloqueadoGrave(cuenta.usuarioId))) {
      return { estado: 'no_existe' };
    }
    const res = await this.db.db.transaction(async (tx): Promise<ResultadoFamilia> => {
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
        ? await tx.select().from(altasFamilia).where(eq(altasFamilia.intentoId, intentoId))
        : [];
      if (!alta) return { estado: 'no_existe' };
      const usuarioId =
        (await this.identidad.usuarioDe(chat, tx)) ??
        (await this.identidad.enlazar(
          chat,
          cuenta.usuarioId ? { usuarioId: cuenta.usuarioId } : { nombre: alta.nombre ?? '' },
          tx,
        ));
      // Con WhatsApp el celular es el del chat, no el que escribió.
      const celular =
        chat.canal === 'whatsapp' && chat.celular
          ? { celular: chat.celular.replace(/\D/g, ''), celularVerificado: true }
          : { celular: alta.celular, celularVerificado: false };
      const equipo =
        alta.tipo === 'equipo'
          ? await this.familias.crearEn(tx, usuarioId, {
              equipo: alta.equipo ?? '',
              tiempos: alta.tiempos ?? 2,
              minutos: alta.minutos ?? 20,
              nino: alta.nino ?? '',
              dorsal: alta.dorsal,
              ...celular,
              terminos: alta.versionTerminos,
            })
          : null;
      await tx
        .update(altasFamilia)
        .set({
          resultado: 'lista',
          usuarioId,
          equipoId: equipo?.id ?? null,
          nino: null,
          ...celular,
        })
        .where(eq(altasFamilia.id, alta.id));
      await tx
        .update(intentosIngreso)
        .set({
          estado: 'aprobado',
          usuarioId,
          identificadorOrigen: chat.canalUserId,
          resueltoEn: ahora,
        })
        .where(eq(intentosIngreso.id, intentoId));

      return equipo ? { estado: 'creado', equipo: equipo.nombre } : { estado: 'entro' };
    });
    await this.identidad.olvidar(chat);

    return res;
  }

  /** Lo que nadie confirmó trae nombre y celular: no se guarda más de un día. */
  async borrarSinConfirmar(ahora = new Date()): Promise<number> {
    const borradas = await this.db.db
      .delete(altasFamilia)
      .where(
        and(
          isNull(altasFamilia.resultado),
          lt(altasFamilia.creadaEn, new Date(ahora.getTime() - 24 * HORA)),
        ),
      )
      .returning({ id: altasFamilia.id });

    return borradas.length;
  }
}
