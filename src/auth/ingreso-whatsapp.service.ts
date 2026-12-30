import { Injectable, Optional } from '@nestjs/common';
import {
  codigoAcudienteDesdeTexto,
  enlaceAcudienteTelegram,
  nombreDePila,
} from '../api/acudiente-invitacion';
import { AcudientesService, type ContactoDeCelular } from '../api/acudientes.service';
import type { RespuestaBot } from '../channels/channel.types';
import { ConsultasWhatsappService } from '../channels/whatsapp/consultas-whatsapp.service';
import type { MensajeWhatsAppEntrante } from '../channels/whatsapp/whatsapp.mapper';
import { TypedConfigService } from '../config/config.service';
import { leerTexto } from '../conversacion/flow.types';
import { SesionStore } from '../conversacion/sesion.store';
import { CacheRapidaService } from '../core/cache/cache-rapida.service';
import { reservarUnaVez } from '../core/cache/reservar-una-vez';
import { RedisService } from '../core/redis/redis.service';
import { respuestaPreguntaFamilia, textoAlConfirmar } from '../familias/alta-familia.flujo';
import { AltaFamiliaService } from '../familias/alta-familia.service';
import { IdentidadService } from '../identidad/identidad.service';
import { PersonalService } from '../personal/personal.service';
import { textos as alta } from '../textos/alta-academia';
import { textos as familia } from '../textos/alta-familia';
import { textos as chats } from '../textos/chats';
import { textos as invitaciones } from '../textos/invitaciones';
import { textos } from '../textos/whatsapp';
import { AltaAcademiaService } from './alta-academia.service';
import { AuthService } from './auth.service';
import { ChatsService } from './chats.service';
import { codigoIngresoDesdeTexto } from './codigo-ingreso';
import { respuestaAlta, respuestaPreguntaAlta } from './describir-alta';
import { describirConexion } from './describir-conexion';

const FLUJO = 'ingreso-whatsapp';
/** La ayuda general, a lo sumo una vez por hora a cada quien. */
const TTL_AYUDA_SEGUNDOS = 60 * 60;

const ID = {
  entrar: 'wa:si:',
  noFui: 'wa:no:',
  invitacionSi: 'wa:acu:si:',
  invitacionNo: 'wa:acu:no:',
  usaTelegram: 'wa:per:tg:',
  esNuevo: 'wa:per:nuevo:',
  crearSi: 'wa:aca:si:',
  crearNo: 'wa:aca:no:',
  crearTelegram: 'wa:aca:tg:',
  familiaSi: 'wa:fam:si:',
  familiaNo: 'wa:fam:no:',
  familiaTelegram: 'wa:fam:tg:',
  conectarSi: 'wa:con:si:',
  conectarNo: 'wa:con:no:',
  soyYo: 'wa:cel:si',
  noSoy: 'wa:cel:no',
} as const;

/**
 * Qué se le contesta a quien escribe por WhatsApp: entrar al panel, reconocer
 * al acudiente por su celular, aceptar una invitación (de acudiente o del equipo
 * de trabajo) y sumar este WhatsApp a una cuenta. Lo demás que escribe una
 * familia ya conectada lo contesta `ConsultasWhatsappService`.
 *
 * Nada se conecta ni se abre sin confirmar con un botón, porque el enlace se
 * puede reenviar. A quien no tiene vínculo no se le crea cuenta.
 */
@Injectable()
export class IngresoWhatsappService {
  constructor(
    private readonly auth: AuthService,
    private readonly chats: ChatsService,
    private readonly altas: AltaAcademiaService,
    private readonly familias: AltaFamiliaService,
    private readonly acudientes: AcudientesService,
    private readonly personal: PersonalService,
    private readonly identidad: IdentidadService,
    private readonly consultas: ConsultasWhatsappService,
    private readonly sesiones: SesionStore,
    private readonly config: TypedConfigService,
    private readonly redis: RedisService,
    @Optional() private readonly cache?: CacheRapidaService,
  ) {}

  async atender(m: MensajeWhatsAppEntrante): Promise<RespuestaBot | null> {
    const usuarioId = await this.identidad.usuarioDe(m);

    if (usuarioId && (await this.identidad.estaBloqueadoGrave(usuarioId))) {
      return { texto: textos.bloqueada() };
    }
    // Mantiene al día el chat de quien ya tiene cuenta.
    if (usuarioId) await this.identidad.resolverUsuario(m);

    if (m.seleccionId) return this.alTocar(m, m.seleccionId, usuarioId);

    const invitacion = codigoAcudienteDesdeTexto(m.texto ?? '');
    const codigo = codigoIngresoDesdeTexto(m.texto ?? '');

    if (invitacion) return this.preguntarInvitacion(invitacion, codigo);
    if (codigo) return this.preguntarIngreso(m, codigo, usuarioId);
    if (m.contacto) return this.alCompartirContacto(m, m.contacto.celular);

    return this.consultar(m, usuarioId);
  }

  private async alTocar(
    m: MensajeWhatsAppEntrante,
    id: string,
    usuarioId: string | null,
  ): Promise<RespuestaBot | null> {
    if (id.startsWith(ID.entrar)) {
      const aprobado =
        usuarioId &&
        (await this.auth.aprobarIntento(
          id.slice(ID.entrar.length),
          usuarioId,
          m.canal,
          m.canalUserId,
        ));
      return { texto: aprobado ? textos.entraste() : textos.vencido() };
    }
    if (id.startsWith(ID.noFui)) {
      const intentoId = id.slice(ID.noFui.length);
      const ok = await this.auth.rechazarIntento(intentoId, usuarioId, m.canal, m.canalUserId);
      return { texto: ok ? textos.rechazado() : textos.vencido() };
    }
    if (id.startsWith(ID.invitacionSi)) {
      const [invitacion, codigo] = id.slice(ID.invitacionSi.length).split(':');
      return this.aceptarInvitacion(m, invitacion, codigo, usuarioId);
    }
    if (id.startsWith(ID.invitacionNo)) {
      const [invitacion, codigo] = id.slice(ID.invitacionNo.length).split(':');
      await Promise.all([this.acudientes.rechazar(invitacion), this.personal.rechazar(invitacion)]);
      await this.rechazarCodigo(m, codigo, usuarioId);
      return { texto: invitaciones.acudiente.noEra() };
    }
    if (id.startsWith(ID.esNuevo)) {
      const [invitacion, codigo] = id.slice(ID.esNuevo.length).split(':');
      return this.aceptarInvitacion(m, invitacion, codigo, usuarioId, true);
    }
    if (id.startsWith(ID.usaTelegram)) {
      const [invitacion, codigo] = id.slice(ID.usaTelegram.length).split(':');
      return this.seguirEnTelegram(m, invitacion, codigo, usuarioId);
    }
    if (id.startsWith(ID.crearSi)) {
      const res = await this.altas.confirmar(id.slice(ID.crearSi.length), {
        ...m,
        celular: m.celular ?? (await this.celularCompartido(m)),
      });
      return { texto: respuestaAlta(res, this.config.get('SOLICITUDES_CORREO')) };
    }
    if (id.startsWith(ID.crearTelegram)) {
      const intentoId = id.slice(ID.crearTelegram.length);
      const { estado } = await this.altas.cerrarSinCrear(intentoId, 'usa_telegram', m);
      return { texto: estado === 'no_existe' ? alta.vencida() : alta.sigueEnTelegram() };
    }
    if (id.startsWith(ID.crearNo)) {
      const intentoId = id.slice(ID.crearNo.length);
      const ok = await this.auth.rechazarIntento(intentoId, usuarioId, m.canal, m.canalUserId);
      return { texto: ok ? alta.rechazada() : alta.vencida() };
    }
    if (id.startsWith(ID.familiaSi)) {
      const chat = { ...m, celular: m.celular ?? (await this.celularCompartido(m)) };
      return {
        texto: await textoAlConfirmar(this.familias.confirmar(id.slice(ID.familiaSi.length), chat)),
      };
    }
    if (id.startsWith(ID.familiaTelegram)) {
      const intentoId = id.slice(ID.familiaTelegram.length);
      const { estado } = await this.familias.cerrarSinCrear(intentoId, m);
      return { texto: estado === 'no_existe' ? familia.vencida() : familia.sigueEnTelegram() };
    }
    if (id.startsWith(ID.familiaNo)) {
      const intentoId = id.slice(ID.familiaNo.length);
      const ok = await this.auth.rechazarIntento(intentoId, usuarioId, m.canal, m.canalUserId);
      return { texto: ok ? familia.rechazada() : familia.vencida() };
    }
    if (id.startsWith(ID.conectarSi)) {
      return this.conectarChat(m, id.slice(ID.conectarSi.length));
    }
    if (id.startsWith(ID.conectarNo)) {
      const ok = await this.chats.rechazar(id.slice(ID.conectarNo.length), m);
      return { texto: ok ? chats.rechazado() : chats.vencido() };
    }
    if (id === ID.soyYo || id === ID.noSoy) {
      return this.alReconocer(m, id === ID.soyYo, usuarioId);
    }

    return this.consultar(m, usuarioId);
  }

  /** El menú y la IA son solo para quien ya tiene a su hijo; a los demás se les explica cómo entrar. */
  private async consultar(
    m: MensajeWhatsAppEntrante,
    usuarioId: string | null,
  ): Promise<RespuestaBot | null> {
    const respuesta = usuarioId ? await this.consultas.atender(m, usuarioId) : undefined;

    return respuesta === undefined ? this.ayuda(m, usuarioId) : respuesta;
  }

  // ---- Entrar con el código de la página ----

  private async preguntarIngreso(
    m: MensajeWhatsAppEntrante,
    codigo: string,
    usuarioId: string | null,
  ): Promise<RespuestaBot> {
    const intento = await this.auth.buscarPendientePorCodigo(codigo, m.canal);

    if (!intento) return this.preguntarConexion(m, codigo);

    const academia = await this.preguntarAlta(m, codigo, m.celular);

    if (academia) return academia;

    const acceso = usuarioId ? await this.auth.describirAccesoDe(usuarioId) : null;

    if (acceso) {
      return {
        texto: textos.confirmarIngreso({
          dispositivo: intento.dispositivo,
          acceso: acceso.resumen,
        }),
        botones: [
          { id: `${ID.entrar}${intento.id}`, texto: textos.botonSi },
          { id: `${ID.noFui}${intento.id}`, texto: textos.botonNoFui },
        ],
      };
    }

    return m.celular
      ? this.preguntarQuienEs(m, m.celular, codigo)
      : this.pedirCelular(m, codigo, textos.pedirCelular());
  }

  /** `null`: ese código no es de una academia nueva ni de una familia. */
  private async preguntarAlta(
    m: MensajeWhatsAppEntrante,
    codigo: string,
    celular: string | null,
  ): Promise<RespuestaBot | null> {
    const pregunta = await this.altas.preguntar(codigo, { ...m, celular });

    if (!pregunta) return this.preguntarFamilia(m, codigo, celular);
    if (pregunta.estado === 'falta_celular') {
      return this.pedirCelular(m, codigo, alta.pedirCelular());
    }

    return respuestaPreguntaAlta(
      pregunta,
      {
        si: ID.crearSi,
        no: ID.crearNo,
        ...(this.telegram() ? { telegram: ID.crearTelegram } : {}),
      },
      this.config.get('SOLICITUDES_CORREO'),
    );
  }

  private async preguntarFamilia(
    m: MensajeWhatsAppEntrante,
    codigo: string,
    celular: string | null,
  ): Promise<RespuestaBot | null> {
    const pregunta = await this.familias.preguntar(codigo, { ...m, celular });
    if (!pregunta) return null;
    if (pregunta.estado === 'falta_celular') {
      return this.pedirCelular(m, codigo, familia.pedirCelular());
    }

    return respuestaPreguntaFamilia(pregunta, {
      si: ID.familiaSi,
      no: ID.familiaNo,
      ...(this.telegram() ? { telegram: ID.familiaTelegram } : {}),
    });
  }

  /** El que compartió en esta conversación para crear su academia o su equipo. */
  private async celularCompartido(m: MensajeWhatsAppEntrante): Promise<string | null> {
    const sesion = await this.sesiones.leer(m);

    return sesion?.flujoId === FLUJO && sesion.pasoId === 'alta'
      ? leerTexto(sesion.datos, 'celular') || null
      : null;
  }

  // ---- Sumar este WhatsApp a una cuenta ----

  private async preguntarConexion(
    m: MensajeWhatsAppEntrante,
    codigo: string,
  ): Promise<RespuestaBot> {
    const res = await this.chats.preguntar(codigo, m);

    if (res.estado === 'no_existe') return { texto: textos.vencido() };

    return {
      texto: describirConexion(res, m.canal),
      ...(res.estado === 'pregunta'
        ? {
            botones: [
              { id: `${ID.conectarSi}${res.id}`, texto: chats.botonSi },
              { id: `${ID.conectarNo}${res.id}`, texto: chats.botonNo },
            ],
          }
        : {}),
    };
  }

  private async conectarChat(m: MensajeWhatsAppEntrante, id: string): Promise<RespuestaBot> {
    const res = await this.chats.confirmar(id, m);
    const texto = describirConexion(res, m.canal);
    const pregunta =
      res.estado === 'conectado' ? await this.consultas.preguntaAvisos(res.usuarioId) : null;

    return pregunta ? { ...pregunta, texto: `${texto}\n\n${pregunta.texto}` } : { texto };
  }

  // ---- Primera vez: reconocerlo por el celular que anotó la academia ----

  private async pedirCelular(
    m: MensajeWhatsAppEntrante,
    codigo: string,
    texto: string,
  ): Promise<RespuestaBot> {
    await this.sesiones.guardar(m, { flujoId: FLUJO, pasoId: 'celular', datos: { codigo } });

    return { texto, pedirCelular: true };
  }

  private async alCompartirContacto(
    m: MensajeWhatsAppEntrante,
    celular: string | null,
  ): Promise<RespuestaBot | null> {
    const sesion = await this.sesiones.leer(m);

    // Solo si se lo pedimos: un contacto suelto no significa nada.
    if (sesion?.flujoId !== FLUJO || sesion.pasoId !== 'celular') {
      return this.consultar(m, await this.identidad.usuarioDe(m));
    }

    const codigo = leerTexto(sesion.datos, 'codigo');

    if (!celular) return this.pedirCelular(m, codigo, textos.contactoAjeno());

    const academia = await this.preguntarAlta(m, codigo, celular);

    if (!academia) return this.preguntarQuienEs(m, celular, codigo);

    await this.sesiones.guardar(m, { flujoId: FLUJO, pasoId: 'alta', datos: { celular } });
    return academia;
  }

  private async preguntarQuienEs(
    m: MensajeWhatsAppEntrante,
    celular: string,
    codigo: string,
  ): Promise<RespuestaBot> {
    const [contactos, cuenta, intento] = await Promise.all([
      this.acudientes.contactosDe(celular),
      this.acudientes.cuentaDe(celular),
      this.auth.buscarPendientePorCodigo(codigo, m.canal),
    ]);

    if (contactos.length === 0 || cuenta.tipo === 'otra') {
      await this.sesiones.borrar(m);
      return { texto: contactos.length === 0 ? textos.noAnotado() : textos.usaTelegram() };
    }

    await this.sesiones.guardar(m, {
      flujoId: FLUJO,
      pasoId: 'reconocer',
      datos: {
        celular,
        contactos: contactos.map((c) => c.id),
        // Sin intento vigente no se mostró el aparato, así que tampoco se abre.
        codigo: intento ? codigo : '',
      },
    });

    return {
      texto: textos.confirmarPersona(contactos.map(anotado), intento?.dispositivo ?? null),
      botones: [
        { id: ID.soyYo, texto: textos.botonSi },
        { id: ID.noSoy, texto: textos.botonNoSoy },
      ],
    };
  }

  private async alReconocer(
    m: MensajeWhatsAppEntrante,
    esEl: boolean,
    usuarioId: string | null,
  ): Promise<RespuestaBot> {
    const sesion = await this.sesiones.leer(m);

    if (sesion?.flujoId !== FLUJO || sesion.pasoId !== 'reconocer') {
      return { texto: textos.vencido() };
    }

    const codigo = leerTexto(sesion.datos, 'codigo');
    await this.sesiones.borrar(m);

    if (!esEl) {
      await this.rechazarCodigo(m, codigo, usuarioId);
      return { texto: textos.noEra() };
    }

    const celular = leerTexto(sesion.datos, 'celular');
    const vinculo = await this.acudientes.vincularPorCelular({
      celular,
      contactoIds: sesion.datos.contactos as string[],
      canal: m,
    });

    if (!vinculo) {
      const sigueAnotado = (await this.acudientes.contactosDe(celular)).length > 0;
      return { texto: sigueAnotado ? textos.usaTelegram() : textos.noAnotado() };
    }

    return this.conectado(
      vinculo.usuarioId,
      vinculo.ninos,
      await this.entrar(m, codigo, vinculo.usuarioId),
    );
  }

  // ---- Enlace de invitación de la academia ----

  private async preguntarInvitacion(
    codigo: string,
    codigoIngreso: string | null,
  ): Promise<RespuestaBot> {
    const [invitacion, personal, intento] = await Promise.all([
      this.acudientes.porConfirmar(codigo),
      this.personal.porConfirmar(codigo),
      codigoIngreso ? this.auth.buscarPendientePorCodigo(codigoIngreso, 'whatsapp') : null,
    ]);

    const quien = invitacion ?? personal;

    if (!quien) return { texto: textos.invitacionYaNoSirve() };

    const dispositivo = intento?.dispositivo ?? null;
    const llave = `${codigo}:${intento?.codigo ?? ''}`;

    return {
      texto: invitacion
        ? invitaciones.acudiente.confirmar({ ...invitacion, dispositivo })
        : invitaciones.personal.confirmar({
            ...quien,
            cargo: personal?.cargo ?? null,
            dispositivo,
          }),
      botones: [
        {
          id: `${ID.invitacionSi}${llave}`,
          texto: invitaciones.acudiente.botonSi(nombreDePila(quien.nombre)),
        },
        { id: `${ID.invitacionNo}${llave}`, texto: textos.botonNoSoy },
      ],
    };
  }

  private async aceptarInvitacion(
    m: MensajeWhatsAppEntrante,
    codigo: string,
    codigoIngreso: string,
    usuarioActual: string | null,
    esNuevo = false,
  ): Promise<RespuestaBot> {
    const personal = await this.personal.porConfirmar(codigo);
    const invitacion = personal ?? (await this.acudientes.porConfirmar(codigo));

    if (!invitacion) return { texto: textos.invitacionYaNoSirve() };

    const cuenta =
      usuarioActual || !m.celular
        ? ({ tipo: 'ninguna' } as const)
        : await this.acudientes.cuentaDe(m.celular);

    if (cuenta.tipo === 'otra') return { texto: textos.usaTelegram() };
    // Con una cuenta nueva quedaría en dos, y ya no se pueden juntar.
    if (personal && !usuarioActual && cuenta.tipo === 'ninguna' && !esNuevo && this.telegram()) {
      const llave = `${codigo}:${codigoIngreso}`;

      return {
        texto: invitaciones.personal.preguntarTelegram(),
        botones: [
          { id: `${ID.usaTelegram}${llave}`, texto: invitaciones.personal.botonUsaTelegram },
          { id: `${ID.esNuevo}${llave}`, texto: invitaciones.personal.botonEsNuevo },
        ],
      };
    }

    const usuarioId =
      usuarioActual ??
      (cuenta.tipo === 'suya'
        ? await this.identidad.enlazar(m, { usuarioId: cuenta.usuarioId })
        : await this.identidad.resolverUsuario({ ...m, nombre: invitacion.nombre }));

    if (personal) {
      const canje = await this.personal.canjearPorCodigo(codigo, usuarioId);

      const yaEstaba = canje.estado === 'ya_vinculado_personal';

      if (!yaEstaba && canje.estado !== 'ok_personal') {
        return { texto: textos.invitacionYaNoSirve() };
      }

      const entro = await this.entrar(m, codigoIngreso, usuarioId);

      if (yaEstaba) {
        return this.yaEstaba(invitaciones.canje.yaVinculadoPersonal(canje.academiaNombre), entro);
      }

      return {
        texto: invitaciones.personal.listo(nombreDePila(personal.nombre), entro),
        ...(entro ? {} : this.botonAbrir()),
      };
    }

    const canje = await this.acudientes.canjear({ codigo }, usuarioId);

    if (canje.estado === 'ya_vinculado_acudiente') {
      return this.yaEstaba(
        invitaciones.acudiente.yaLoSigues(canje.ninoNombre),
        await this.entrar(m, codigoIngreso, usuarioId),
      );
    }
    if (canje.estado !== 'ok_acudiente') return { texto: textos.invitacionYaNoSirve() };

    return this.conectado(
      usuarioId,
      [canje.ninoNombre],
      await this.entrar(m, codigoIngreso, usuarioId),
    );
  }

  /** Ya tiene cuenta con Telegram: acepta allá, y la página deja de esperar este chat. */
  private async seguirEnTelegram(
    m: MensajeWhatsAppEntrante,
    codigo: string,
    codigoIngreso: string,
    usuarioId: string | null,
  ): Promise<RespuestaBot> {
    const bot = this.telegram();

    if (!bot || !(await this.personal.porConfirmar(codigo))) {
      return { texto: textos.invitacionYaNoSirve() };
    }

    await this.rechazarCodigo(m, codigoIngreso, usuarioId);

    return {
      texto: invitaciones.personal.seguirEnTelegram(),
      botones: [
        {
          id: 'wa:telegram',
          texto: invitaciones.personal.botonAbrirTelegram,
          url: enlaceAcudienteTelegram(codigo, null, bot),
        },
      ],
    };
  }

  // ---- Comunes ----

  private telegram(): string | undefined {
    return this.config.get('TELEGRAM_BOT_USERNAME');
  }

  /** La invitación no cambió nada, pero la página que espera sí abre. */
  private yaEstaba(texto: string, entro: boolean): RespuestaBot {
    return { texto: entro ? `${texto}\n\n${invitaciones.volver}` : texto };
  }

  private async entrar(
    m: MensajeWhatsAppEntrante,
    codigo: string,
    usuarioId: string,
  ): Promise<boolean> {
    if (!codigo) return false;

    return Boolean(await this.auth.aprobarPorCodigo(codigo, usuarioId, m.canal, m.canalUserId));
  }

  private async rechazarCodigo(
    m: MensajeWhatsAppEntrante,
    codigo: string,
    usuarioId: string | null,
  ): Promise<void> {
    const intento = codigo ? await this.auth.buscarPendientePorCodigo(codigo, m.canal) : null;

    if (intento) {
      await this.auth.rechazarIntento(intento.id, usuarioId, m.canal, m.canalUserId);
    }
  }

  /** En el mismo mensaje se le pregunta si quiere avisos: otro aparte gastaría de más. */
  private async conectado(
    usuarioId: string,
    ninos: string[],
    entro: boolean,
  ): Promise<RespuestaBot> {
    const pregunta = await this.consultas.preguntaAvisos(usuarioId);
    const botones = [
      ...(pregunta?.botones ?? []),
      ...(entro ? [] : (this.botonAbrir().botones ?? [])),
    ];

    return {
      texto: [textos.conectado(ninos, entro), ...(pregunta ? [pregunta.texto] : [])].join('\n\n'),
      ...(botones.length > 0 ? { botones } : {}),
    };
  }

  private async ayuda(
    m: MensajeWhatsAppEntrante,
    usuarioId: string | null,
  ): Promise<RespuestaBot | null> {
    const clave = `wa:ayuda:${m.canalUserId}`;

    if (!(await reservarUnaVez(this.redis, this.cache, clave, TTL_AYUDA_SEGUNDOS))) return null;

    const caras = usuarioId ? await this.auth.carasDisponiblesDe(usuarioId) : [];

    return {
      texto: caras.includes('academia') ? textos.ayudaPersonal() : textos.ayuda(),
      ...this.botonAbrir(),
    };
  }

  private botonAbrir(): Pick<RespuestaBot, 'botones'> {
    const origen = this.config.get('PANEL_ORIGEN')?.trim().replace(/\/+$/, '');

    return origen?.startsWith('https://')
      ? { botones: [{ id: 'wa:abrir', texto: textos.botonAbrir, url: `${origen}/ingresar` }] }
      : {};
  }
}

function anotado(c: ContactoDeCelular) {
  return { nombre: nombreDePila(c.nombre), nino: c.nino, academia: c.academia };
}
