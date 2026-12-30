import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { AuthService, type CanalIngreso, type IntentoCreado } from '../auth/auth.service';
import type { ReferenciaCanal } from '../channels/channel.types';
import { TypedConfigService } from '../config/config.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { DbService, type EjecutorDb } from '../db/db.service';
import {
  academias,
  acudientesContacto,
  acudientesInvitaciones,
  identidadesUsuario,
  jugadores,
  personas,
  usuariosJugadores,
  whatsappPermisos,
} from '../db/schema';
import { IdentidadService } from '../identidad/identidad.service';
import { MembresiasService } from '../identidad/membresias.service';
import { generarCodigo } from '../invitaciones/invitaciones.service';
import {
  estadoInvitacion,
  type EstadoInvitacion,
  mensajeInvitacion,
  nombreDePila,
  VIGENCIA_ACUDIENTE_DIAS,
} from './acudiente-invitacion';
import { normalizarCelular } from './panel';
import {
  type AcudienteEntrada,
  type AcudientePanel,
  MAX_ACUDIENTES,
  nombreLimpio,
  PanelService,
} from './panel.service';

interface Nino {
  academiaId: string;
  personaId: string;
}

interface Referencia extends Nino {
  acudienteId: string;
}

export interface EnlaceAcudiente {
  acudienteId: string;
  enlace: string;
  codigo: string;
  expiraEn: string;
  mensaje: string;
  whatsapp: string;
  telegram: string;
}

export type ResultadoCanjeAcudiente =
  | { estado: 'ok_acudiente'; personaId: string; ninoNombre: string; academiaNombre: string }
  | { estado: 'ya_vinculado_acudiente'; personaId: string; ninoNombre: string }
  | { estado: 'no_existe' | 'expirada' | 'agotada' | 'revocada' };

/** Un niño activo que tiene anotado este celular. */
export interface ContactoDeCelular {
  id: string;
  personaId: string;
  academiaId: string;
  academia: string;
  nombre: string;
  nino: string;
  usuarioId: string | null;
}

/** De quién es la cuenta que ya usa un celular, y si otro canal se le puede sumar. */
export type CuentaDeCelular =
  { tipo: 'ninguna' } | { tipo: 'suya'; usuarioId: string } | { tipo: 'otra' };

type Llave = { token: string } | { codigo: string };

/**
 * Acudientes de un niño, de a uno, y el enlace con el que cada uno conecta su
 * cuenta. Aceptar deja dos vínculos: el de la ficha (`acudientes_contacto`),
 * que es el que manda en el panel, y el de los equipos (`usuarios_jugadores`),
 * que es el que usa el bot.
 */
@Injectable()
export class AcudientesService {
  constructor(
    private readonly db: DbService,
    private readonly panel: PanelService,
    private readonly membresias: MembresiasService,
    private readonly auth: AuthService,
    private readonly config: TypedConfigService,
    private readonly identidad: IdentidadService,
    @Optional() private readonly eventosDominio?: EventosDominio,
  ) {}

  async agregar(
    nino: Nino,
    entrada: AcudienteEntrada & { principal?: boolean },
    usuarioId: string,
  ): Promise<{ acudientes: AcudientePanel[]; invitacion: EnlaceAcudiente | null }> {
    const datos = this.limpiar(entrada);
    const { id, activo } = await this.db.db.transaction(async (tx) => {
      const persona = await this.bloquearNino(tx, nino);
      const anotados = await tx
        .select({ celular: acudientesContacto.celular })
        .from(acudientesContacto)
        .where(eq(acudientesContacto.personaId, nino.personaId));

      if (anotados.some((a) => a.celular === datos.celular)) {
        throw new ConflictException('Ese celular ya está anotado para este niño');
      }
      if (anotados.length >= MAX_ACUDIENTES) {
        throw new ConflictException(`Máximo ${MAX_ACUDIENTES} acudientes por niño`);
      }

      const principal = entrada.principal === true;
      if (principal) await this.sinPrincipal(tx, nino.personaId);
      const [fila] = await tx
        .insert(acudientesContacto)
        .values({ personaId: nino.personaId, ...datos, principal, anotadoPor: usuarioId })
        .returning({ id: acudientesContacto.id });

      return { id: fila.id, activo: persona.estado === 'activo' };
    });
    const invitacion = activo ? await this.invitar({ ...nino, acudienteId: id }, usuarioId) : null;

    return { acudientes: await this.lista(nino.personaId), invitacion };
  }

  /**
   * El que viene al agregar un jugador, en esa misma transacción. `null`: el
   * niño ya lo tenía, o ya tiene los que caben, y no se anota otro.
   */
  async anotar(
    tx: EjecutorDb,
    nino: Nino,
    entrada: AcudienteEntrada,
    usuarioId: string,
  ): Promise<string | null> {
    const datos = this.limpiar(entrada);
    await this.bloquearNino(tx, nino);
    const anotados = await tx
      .select({ celular: acudientesContacto.celular })
      .from(acudientesContacto)
      .where(eq(acudientesContacto.personaId, nino.personaId));

    if (anotados.length >= MAX_ACUDIENTES || anotados.some((a) => a.celular === datos.celular)) {
      return null;
    }
    const [fila] = await tx
      .insert(acudientesContacto)
      .values({ personaId: nino.personaId, ...datos, anotadoPor: usuarioId })
      .returning({ id: acudientesContacto.id });

    return fila.id;
  }

  /**
   * La familia que llega con su equipo ya tiene cuenta: queda conectada sin invitación.
   * A un niño que ya era de la academia solo si ese celular, comprobado, ya estaba
   * anotado: que se llamen igual no alcanza para abrirle lo suyo. `false`: hay que invitarla.
   */
  async conectarFamilia(
    tx: EjecutorDb,
    nino: Nino & { esNuevo: boolean },
    familia: {
      usuarioId: string;
      nombre: string;
      celular: string | null;
      celularVerificado: boolean;
    },
    anotadoPor: string,
  ): Promise<boolean> {
    await this.bloquearNino(tx, nino);
    const anotados = await tx
      .select()
      .from(acudientesContacto)
      .where(eq(acudientesContacto.personaId, nino.personaId));
    if (anotados.some((a) => a.usuarioId === familia.usuarioId)) return true;
    const celular = familia.celular && normalizarCelular(familia.celular);
    if (!celular) return false;
    const suyo = anotados.find((a) => a.celular === celular);

    if (suyo) {
      if (suyo.usuarioId || !familia.celularVerificado) return false;
      await tx
        .update(acudientesContacto)
        .set({ usuarioId: familia.usuarioId })
        .where(eq(acudientesContacto.id, suyo.id));
    } else {
      if (!nino.esNuevo || anotados.length >= MAX_ACUDIENTES) return false;
      await tx.insert(acudientesContacto).values({
        personaId: nino.personaId,
        celular,
        nombre: familia.nombre,
        usuarioId: familia.usuarioId,
        anotadoPor,
      });
    }
    await this.conectarFichas(tx, familia.usuarioId, [nino.personaId]);

    return true;
  }

  /**
   * Quien ya entró conserva su cuenta aunque cambie el celular. Si todavía no
   * ha entrado y cambia el número, el enlace pudo ir a otra persona: se anula.
   */
  async editar(ref: Referencia, entrada: AcudienteEntrada): Promise<AcudientePanel[]> {
    const datos = this.limpiar(entrada);

    await this.db.db.transaction(async (tx) => {
      const actual = await this.bloquear(tx, ref);
      const [repetido] = await tx
        .select({ id: acudientesContacto.id })
        .from(acudientesContacto)
        .where(
          and(
            eq(acudientesContacto.personaId, ref.personaId),
            eq(acudientesContacto.celular, datos.celular),
            ne(acudientesContacto.id, ref.acudienteId),
          ),
        )
        .limit(1);

      if (repetido) throw new ConflictException('Ese celular ya está anotado para este niño');

      await tx
        .update(acudientesContacto)
        .set(datos)
        .where(eq(acudientesContacto.id, ref.acudienteId));

      if (!actual.usuarioId && actual.celular !== datos.celular) {
        await this.anular(tx, ref.acudienteId);
      }
    });

    return this.lista(ref.personaId);
  }

  /** Uno solo por niño: el que estaba deja de serlo. */
  async hacerPrincipal(ref: Referencia): Promise<AcudientePanel[]> {
    await this.db.db.transaction(async (tx) => {
      await this.bloquear(tx, ref);
      await this.sinPrincipal(tx, ref.personaId);
      await tx
        .update(acudientesContacto)
        .set({ principal: true })
        .where(eq(acudientesContacto.id, ref.acudienteId));
    });

    return this.lista(ref.personaId);
  }

  /** Deja de ver al niño de inmediato, en el panel y en el bot. Su cuenta no se toca. */
  async quitar(ref: Referencia): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      const actual = await this.bloquear(tx, ref);

      await tx.delete(acudientesContacto).where(eq(acudientesContacto.id, ref.acudienteId));

      if (actual.usuarioId) {
        await this.membresias.desvincularDeNino(actual.usuarioId, ref.personaId, tx);
      }
    });
  }

  async invitar(ref: Referencia, usuarioId: string, nuevo = false): Promise<EnlaceAcudiente> {
    const { acudiente, inv } = await this.db.db.transaction(async (tx) => {
      const fila = await this.bloquear(tx, ref);

      if (fila.usuarioId) throw new ConflictException('Este acudiente ya entró a Yako');
      if (fila.estadoNino !== 'activo') {
        throw new ConflictException('El niño no está activo: reactívalo antes de invitar');
      }

      const [abierta] = await tx
        .select()
        .from(acudientesInvitaciones)
        .where(this.abiertaDe(ref.acudienteId))
        .limit(1);

      if (abierta && !nuevo && abierta.expiraEn > new Date()) {
        return { acudiente: fila, inv: abierta };
      }

      await this.anular(tx, ref.acudienteId);
      const [creada] = await tx
        .insert(acudientesInvitaciones)
        .values({
          acudienteId: ref.acudienteId,
          token: randomBytes(24).toString('base64url'),
          codigo: await this.codigoLibre(tx),
          expiraEn: new Date(Date.now() + VIGENCIA_ACUDIENTE_DIAS * 24 * 60 * 60 * 1000),
          creadoPor: usuarioId,
        })
        .returning();

      return { acudiente: fila, inv: creada };
    });
    const origen = this.config.get('PANEL_ORIGEN')?.trim().replace(/\/+$/, '') ?? '';
    const enlace = `${origen}/acudiente/${inv.token}`;
    const saludo = mensajeInvitacion({
      acudiente: acudiente.nombre,
      academia: acudiente.academia,
      nino: acudiente.nino,
    });
    const mensaje = `${saludo} ${enlace}`;

    return {
      acudienteId: ref.acudienteId,
      enlace,
      codigo: inv.codigo,
      expiraEn: inv.expiraEn.toISOString(),
      mensaje,
      whatsapp: `https://wa.me/${acudiente.celular.replace(/\D/g, '')}?text=${encodeURIComponent(mensaje)}`,
      telegram: `https://t.me/share/url?url=${encodeURIComponent(enlace)}&text=${encodeURIComponent(saludo)}`,
    };
  }

  /** Lo que ve quien abre el enlace, sin sesión: solo nombres de pila. */
  async ver(token: string) {
    const fila = await this.buscar({ token });

    if (!fila) throw new NotFoundException('Invitación no encontrada');

    const estado = this.estadoDe(fila);
    // Un enlace que ya no sirve no dice de quién era.
    if (estado !== 'vigente') return { estado, academia: fila.academia };

    return {
      estado,
      academia: fila.academia,
      acudiente: { nombre: nombreDePila(fila.nombre), parentesco: fila.parentesco },
      nino: { nombre: nombreDePila(fila.nino) },
      codigo: fila.inv.codigo,
      expiraEn: fila.inv.expiraEn.toISOString(),
    };
  }

  /** Abre el ingreso de la página que espera; el chat confirma las dos cosas de un toque. */
  async abrirIngreso(
    token: string,
    dispositivo: string | null,
    canal: CanalIngreso = 'telegram',
  ): Promise<IntentoCreado> {
    const fila = await this.buscar({ token });

    if (!fila) throw new NotFoundException('Invitación no encontrada');
    if (this.estadoDe(fila) !== 'vigente') throw new ConflictException('Este enlace ya no sirve');

    return this.auth.crearIntentoConInvitacion(fila.inv.codigo, dispositivo, canal);
  }

  /** Para preguntar en el bot; `null` si el enlace ya no sirve. */
  async porConfirmar(codigo: string) {
    const fila = await this.buscar({ codigo });

    if (!fila || this.estadoDe(fila) !== 'vigente') return null;

    return {
      academia: fila.academia,
      nino: nombreDePila(fila.nino),
      nombre: fila.nombre,
      parentesco: fila.parentesco,
    };
  }

  async aceptar(token: string, usuarioId: string): Promise<{ personaId: string }> {
    const res = await this.canjear({ token }, usuarioId);

    switch (res.estado) {
      case 'ok_acudiente':
      case 'ya_vinculado_acudiente':
        return { personaId: res.personaId };
      case 'no_existe':
        throw new NotFoundException('Invitación no encontrada');
      case 'agotada':
        throw new ConflictException('Este enlace ya se usó');
      default:
        throw new ConflictException('Este enlace ya no sirve');
    }
  }

  async canjear(llave: Llave, usuarioId: string): Promise<ResultadoCanjeAcudiente> {
    const previa = await this.buscar(llave);

    if (!previa) return { estado: 'no_existe' };

    const canje = await this.db.db.transaction(async (tx): Promise<ResultadoCanjeAcudiente> => {
      // Primero el niño, como en editar y quitar: así no se cruzan los bloqueos.
      await tx
        .select({ id: personas.id })
        .from(personas)
        .where(eq(personas.id, previa.personaId))
        .for('update');
      const fila = await this.buscar(llave, tx);

      if (!fila) return { estado: 'no_existe' };

      const { personaId, academia } = fila;
      const ninoNombre = nombreDePila(fila.nino);
      const [suyo] = await tx
        .select({ id: acudientesContacto.id })
        .from(acudientesContacto)
        .where(
          and(
            eq(acudientesContacto.personaId, personaId),
            eq(acudientesContacto.usuarioId, usuarioId),
          ),
        )
        .limit(1);

      // El enlace del otro acudiente sigue sirviendo.
      if (suyo) return { estado: 'ya_vinculado_acudiente', personaId, ninoNombre };

      const estado = this.estadoDe(fila);
      if (estado === 'usada') return { estado: 'agotada' };
      if (estado === 'vencida') return { estado: 'expirada' };
      if (estado !== 'vigente') return { estado: 'revocada' };

      await tx
        .update(acudientesInvitaciones)
        .set({ canjeadaEn: new Date() })
        .where(eq(acudientesInvitaciones.id, fila.inv.id));
      await tx
        .update(acudientesContacto)
        .set({ usuarioId })
        .where(eq(acudientesContacto.id, fila.inv.acudienteId));

      await this.conectarFichas(tx, usuarioId, [personaId]);

      return { estado: 'ok_acudiente', personaId, ninoNombre, academiaNombre: academia };
    });
    if (canje.estado === 'ok_acudiente' && previa.academiaId) {
      await this.eventosDominio?.emitirNovedadStaff({ academiaId: previa.academiaId });
    }

    return canje;
  }

  async contactosDe(celular: string, tx?: EjecutorDb): Promise<ContactoDeCelular[]> {
    const filas = await (tx ?? this.db.db)
      .select({
        id: acudientesContacto.id,
        personaId: personas.id,
        academiaId: academias.id,
        academia: academias.nombre,
        nombre: acudientesContacto.nombre,
        nino: personas.nombre,
        usuarioId: acudientesContacto.usuarioId,
      })
      .from(acudientesContacto)
      .innerJoin(personas, eq(personas.id, acudientesContacto.personaId))
      .innerJoin(academias, eq(academias.id, personas.academiaId))
      .where(and(eq(acudientesContacto.celular, celular), eq(personas.estado, 'activo')))
      .orderBy(asc(personas.nombre), asc(acudientesContacto.id));

    return filas.map((f) => ({ ...f, nino: nombreDePila(f.nino) }));
  }

  /**
   * Un celular mal anotado no puede abrir la cuenta de otra persona: solo se suma
   * a una cuenta que sea únicamente de familia y en la que todos sus niños tengan
   * anotado ese mismo celular. Tampoco si su dueño desconectó WhatsApp o usa otro
   * número: puede haber perdido ese teléfono, y solo lo suma desde Seguridad.
   */
  async cuentaDe(celular: string): Promise<CuentaDeCelular> {
    const duenos = new Set(
      (await this.contactosDe(celular)).flatMap((c) => (c.usuarioId ? [c.usuarioId] : [])),
    );

    if (duenos.size === 0) return { tipo: 'ninguna' };
    if (duenos.size > 1) return { tipo: 'otra' };

    const [usuarioId] = duenos;
    const [caras, bloqueada, dejado] = await Promise.all([
      this.auth.carasDisponiblesDe(usuarioId),
      this.identidad.estaBloqueadoGrave(usuarioId),
      this.dejoEseWhatsapp(usuarioId, celular),
    ]);

    if (bloqueada || dejado || caras.length !== 1 || caras[0] !== 'familia')
      return { tipo: 'otra' };

    const conEseCelular = this.db.db
      .select({ id: acudientesContacto.personaId })
      .from(acudientesContacto)
      .where(
        and(eq(acudientesContacto.usuarioId, usuarioId), eq(acudientesContacto.celular, celular)),
      );
    const [[otroContacto], [otraFicha]] = await Promise.all([
      this.db.db
        .select({ id: acudientesContacto.id })
        .from(acudientesContacto)
        .where(
          and(eq(acudientesContacto.usuarioId, usuarioId), ne(acudientesContacto.celular, celular)),
        )
        .limit(1),
      this.db.db
        .select({ id: jugadores.id })
        .from(usuariosJugadores)
        .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
        .where(
          and(
            eq(usuariosJugadores.usuarioId, usuarioId),
            or(isNull(jugadores.personaId), notInArray(jugadores.personaId, conEseCelular)),
          ),
        )
        .limit(1),
    ]);

    return otroContacto || otraFicha ? { tipo: 'otra' } : { tipo: 'suya', usuarioId };
  }

  private async dejoEseWhatsapp(usuarioId: string, celular: string): Promise<boolean> {
    const [[quitado], chats] = await Promise.all([
      this.db.db
        .select({ usuarioId: whatsappPermisos.usuarioId })
        .from(whatsappPermisos)
        .where(
          and(
            eq(whatsappPermisos.usuarioId, usuarioId),
            isNull(whatsappPermisos.acepta),
            isNotNull(whatsappPermisos.respondidoEn),
          ),
        ),
      this.db.db
        .select({ chatId: identidadesUsuario.chatId })
        .from(identidadesUsuario)
        .where(
          and(
            eq(identidadesUsuario.usuarioId, usuarioId),
            eq(identidadesUsuario.canal, 'whatsapp'),
          ),
        ),
    ]);
    const numeros = chats.flatMap((c) => (/^\d{8,15}$/.test(c.chatId ?? '') ? [c.chatId] : []));

    return Boolean(quitado) || (numeros.length > 0 && !numeros.includes(celular.replace('+', '')));
  }

  /**
   * Quien escribió por WhatsApp confirmó que es la persona anotada con ese celular
   * (que WhatsApp ya verificó): conecta los niños que se le mostraron. `null` si ya
   * no hay nada que conectar o si el celular es de una cuenta a la que no se suma.
   */
  async vincularPorCelular(entrada: {
    celular: string;
    contactoIds: readonly string[];
    canal: ReferenciaCanal & { chatId: string };
  }): Promise<{ usuarioId: string; ninos: string[] } | null> {
    const { celular, contactoIds, canal } = entrada;
    const cuenta = await this.cuentaDe(celular);

    if (cuenta.tipo === 'otra' || contactoIds.length === 0) return null;

    const dueno = cuenta.tipo === 'suya' ? cuenta.usuarioId : null;
    const res = await this.db.db.transaction(async (tx) => {
      // Primero los niños, como en canjear, editar y quitar, y siempre en el mismo orden.
      await tx
        .select({ id: personas.id })
        .from(personas)
        .where(
          inArray(
            personas.id,
            tx
              .select({ id: acudientesContacto.personaId })
              .from(acudientesContacto)
              .where(inArray(acudientesContacto.id, [...contactoIds])),
          ),
        )
        .orderBy(asc(personas.id))
        .for('update');

      const todos = await this.contactosDe(celular, tx);
      const suyos = todos.filter((c) => contactoIds.includes(c.id));
      const actual = await this.identidad.usuarioDe(canal, tx);

      // Alguien más lo tomó mientras confirmaba, o este WhatsApp ya es de otra cuenta.
      if (
        suyos.length === 0 ||
        todos.some((c) => c.usuarioId && c.usuarioId !== (dueno ?? actual)) ||
        (dueno && actual && dueno !== actual)
      ) {
        return null;
      }

      const usuarioId =
        actual ??
        (await this.identidad.enlazar(
          canal,
          dueno ? { usuarioId: dueno } : { nombre: suyos[0].nombre },
          tx,
        ));
      const nuevos = suyos.filter((c) => !c.usuarioId);

      if (nuevos.length > 0) {
        await tx
          .update(acudientesContacto)
          .set({ usuarioId })
          .where(
            inArray(
              acudientesContacto.id,
              nuevos.map((c) => c.id),
            ),
          );
        await this.conectarFichas(
          tx,
          usuarioId,
          nuevos.map((c) => c.personaId),
        );
      }

      return { usuarioId, suyos, nuevos };
    });

    if (!res) return null;

    for (const academiaId of new Set(res.nuevos.map((c) => c.academiaId))) {
      await this.eventosDominio?.emitirNovedadStaff({ academiaId });
    }

    return { usuarioId: res.usuarioId, ninos: res.suyos.map((c) => c.nino) };
  }

  /** El vínculo con las fichas de los equipos, que es el que usa el bot. */
  private async conectarFichas(
    tx: EjecutorDb,
    usuarioId: string,
    personaIds: string[],
  ): Promise<void> {
    const fichas = await tx
      .select({ id: jugadores.id })
      .from(jugadores)
      .where(and(inArray(jugadores.personaId, personaIds), eq(jugadores.activo, true)));

    for (const { id } of fichas) await this.membresias.vincularAJugador(usuarioId, id, tx);
  }

  /** Quien lo abrió dijo que no es esa persona: el enlace deja de servir. */
  async rechazar(codigo: string): Promise<void> {
    const ahora = new Date();

    await this.db.db
      .update(acudientesInvitaciones)
      .set({ revocadaEn: ahora, rechazadaEn: ahora })
      .where(
        and(
          eq(acudientesInvitaciones.codigo, codigo),
          isNull(acudientesInvitaciones.canjeadaEn),
          isNull(acudientesInvitaciones.revocadaEn),
        ),
      );
  }

  private async sinPrincipal(tx: EjecutorDb, personaId: string): Promise<void> {
    await tx
      .update(acudientesContacto)
      .set({ principal: false })
      .where(and(eq(acudientesContacto.personaId, personaId), acudientesContacto.principal));
  }

  private limpiar(entrada: AcudienteEntrada) {
    const celular = normalizarCelular(entrada.celular);

    if (!celular) throw new BadRequestException(`Celular no válido: ${entrada.celular}`);

    return {
      nombre: nombreLimpio(entrada.nombre),
      celular,
      parentesco: entrada.parentesco?.trim() || null,
    };
  }

  async lista(personaId: string): Promise<AcudientePanel[]> {
    return (await this.panel.acudientesDe([personaId])).get(personaId) ?? [];
  }

  private async bloquearNino(tx: EjecutorDb, { academiaId, personaId }: Nino) {
    const [persona] = await tx
      .select({ estado: personas.estado, nombre: personas.nombre })
      .from(personas)
      .where(
        and(
          eq(personas.id, personaId),
          eq(personas.academiaId, academiaId),
          ne(personas.estado, 'archivado'),
        ),
      )
      .for('update')
      .limit(1);

    if (!persona) throw new NotFoundException('Niño no encontrado');

    return persona;
  }

  private async bloquear(tx: EjecutorDb, ref: Referencia) {
    const persona = await this.bloquearNino(tx, ref);
    const [fila] = await tx
      .select({
        nombre: acudientesContacto.nombre,
        celular: acudientesContacto.celular,
        usuarioId: acudientesContacto.usuarioId,
        academia: academias.nombre,
      })
      .from(acudientesContacto)
      .innerJoin(academias, eq(academias.id, ref.academiaId))
      .where(
        and(
          eq(acudientesContacto.id, ref.acudienteId),
          eq(acudientesContacto.personaId, ref.personaId),
        ),
      )
      .limit(1);

    if (!fila) throw new NotFoundException('Acudiente no encontrado');

    return { ...fila, nino: persona.nombre, estadoNino: persona.estado };
  }

  private abiertaDe(acudienteId: string) {
    return and(
      eq(acudientesInvitaciones.acudienteId, acudienteId),
      isNull(acudientesInvitaciones.canjeadaEn),
      isNull(acudientesInvitaciones.revocadaEn),
    );
  }

  private async anular(tx: EjecutorDb, acudienteId: string): Promise<void> {
    await tx
      .update(acudientesInvitaciones)
      .set({ revocadaEn: new Date() })
      .where(this.abiertaDe(acudienteId));
  }

  private async buscar(llave: Llave, tx?: EjecutorDb) {
    const [fila] = await (tx ?? this.db.db)
      .select({
        inv: acudientesInvitaciones,
        nombre: acudientesContacto.nombre,
        parentesco: acudientesContacto.parentesco,
        vinculado: sql<boolean>`${acudientesContacto.usuarioId} is not null`,
        personaId: personas.id,
        nino: personas.nombre,
        estadoNino: personas.estado,
        academia: academias.nombre,
        academiaId: personas.academiaId,
      })
      .from(acudientesInvitaciones)
      .innerJoin(acudientesContacto, eq(acudientesContacto.id, acudientesInvitaciones.acudienteId))
      .innerJoin(personas, eq(personas.id, acudientesContacto.personaId))
      .innerJoin(academias, eq(academias.id, personas.academiaId))
      .where(
        'token' in llave
          ? eq(acudientesInvitaciones.token, llave.token)
          : eq(acudientesInvitaciones.codigo, llave.codigo),
      )
      .limit(1);

    return fila ?? null;
  }

  private estadoDe(fila: NonNullable<Awaited<ReturnType<typeof this.buscar>>>): EstadoInvitacion {
    const estado = estadoInvitacion(fila.inv);

    if (estado !== 'vigente') return estado;
    if (fila.vinculado) return 'usada';

    return fila.estadoNino === 'activo' ? 'vigente' : 'anulada';
  }

  /** `/unirme` busca el código en todas las invitaciones: no puede repetirse en ninguna. */
  private async codigoLibre(tx: EjecutorDb): Promise<string> {
    for (let intento = 0; intento < 10; intento++) {
      const codigo = generarCodigo();
      const [{ ocupado }] = (await tx.execute(sql`
        select exists (
          select 1 from invitaciones where codigo = ${codigo}
          union all select 1 from invitaciones_jugador where codigo = ${codigo}
          union all select 1 from academia_personal_invitaciones where codigo = ${codigo}
          union all select 1 from acudientes_invitaciones where codigo = ${codigo}
        ) as ocupado`)) as unknown as { ocupado: boolean }[];

      if (!ocupado) return codigo;
    }

    throw new Error('No se pudo generar un código de invitación libre');
  }
}
