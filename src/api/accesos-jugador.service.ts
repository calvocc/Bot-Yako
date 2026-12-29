import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, exists, gt, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  accesosJugador,
  acudientesContacto,
  autorizacionesAcudiente,
  jugadores,
  personas,
  usuariosJugadores,
} from '../db/schema';
import { InsigniasService } from '../insignias/insignias.service';
import { AutorizacionesService } from '../retencion/autorizaciones.service';
import { FamiliaService } from './familia.service';
import { debeRenovar, generarToken, hashToken, vencimiento } from './sesion';

const MINUTO_MS = 60_000;

/** Lo que dura el enlace (y su QR) que el acudiente le pasa al niño. */
export const MINUTOS_ENLACE_JUGADOR = 15;

const ENLACE_NO_SIRVE = 'Este enlace ya no sirve';

/** La sesión del niño, ya validada. */
export interface JugadorActivo {
  accesoId: string;
  personaId: string;
  venceEn: Date;
}

export interface EstadoAccesoJugador {
  autorizado: boolean;
  /** Los aparatos conectados hoy, el que entró de último primero. */
  aparatos: {
    id: string;
    dispositivo: string;
    conectadoEn: string;
    ultimoUsoEn: string | null;
  }[];
}

/** Un nombre que el acudiente reconozca, sin guardar el `User-Agent` del niño. */
export function nombreDeAparato(userAgent: string | undefined): string {
  const ua = userAgent ?? '';

  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Celular Android' : 'Tablet Android';
  if (/CrOS/.test(ua)) return 'Chromebook';
  if (/Windows/.test(ua)) return 'Computador Windows';
  if (/Macintosh/.test(ua)) return 'Mac o iPad';
  if (/Linux/.test(ua)) return 'Computador';

  return 'Aparato sin nombre';
}

/**
 * El acceso del niño a su propia vista. Lo da y lo quita su acudiente: sale un
 * enlace de un solo uso y el aparato que lo abre queda conectado 90 días, que
 * se renuevan al usarlo. En cada pedido se vuelve a comprobar que el niño siga
 * activo, que el permiso siga vigente y que quien lo dio siga siendo su
 * acudiente; si algo de eso cambia, el acceso se corta al instante.
 */
@Injectable()
export class AccesosJugadorService {
  constructor(
    private readonly db: DbService,
    private readonly familia: FamiliaService,
    private readonly autorizaciones: AutorizacionesService,
    private readonly insignias: InsigniasService,
  ) {}

  // ------------------------------------------------------------ Acudiente

  async estado(
    usuarioId: string,
    personaId: string,
    ahora: Date = new Date(),
  ): Promise<EstadoAccesoJugador> {
    const { academiaId } = await this.familia.equiposDeHijo(usuarioId, personaId);
    const [autorizado, filas] = await Promise.all([
      this.autorizaciones.tieneAutorizacionVigente(academiaId, personaId, 'acceso_jugador'),
      this.db.db
        .select({
          id: accesosJugador.id,
          dispositivo: accesosJugador.dispositivo,
          canjeadoEn: accesosJugador.canjeadoEn,
          ultimoUsoEn: accesosJugador.ultimoUsoEn,
        })
        .from(accesosJugador)
        .innerJoin(personas, eq(personas.id, accesosJugador.personaId))
        .where(
          and(
            eq(accesosJugador.personaId, personaId),
            isNotNull(accesosJugador.canjeadoEn),
            gt(accesosJugador.sesionVenceEn, ahora),
            this.sigueVigente(),
          ),
        )
        .orderBy(desc(accesosJugador.canjeadoEn)),
    ]);

    return {
      autorizado,
      aparatos: filas.map((f) => ({
        id: f.id,
        dispositivo: f.dispositivo ?? nombreDeAparato(undefined),
        conectadoEn: (f.canjeadoEn ?? ahora).toISOString(),
        ultimoUsoEn: f.ultimoUsoEn?.toISOString() ?? null,
      })),
    };
  }

  /** Registra el permiso y saca un enlace nuevo; el anterior sin usar deja de servir. */
  async crear(
    usuarioId: string,
    personaId: string,
    autorizado: boolean,
    ahora: Date = new Date(),
  ): Promise<{ token: string; venceEn: string }> {
    if (!autorizado) {
      throw new BadRequestException('Se requiere tu autorización para darle acceso a tu hijo');
    }

    const { academiaId } = await this.familia.equiposDeHijo(usuarioId, personaId);
    await this.autorizaciones.actualizarParaUsuario({
      usuarioId,
      personaId,
      autorizado: true,
      canal: 'panel',
      tipo: 'acceso_jugador',
    });

    const token = generarToken();
    const enlaceVenceEn = new Date(ahora.getTime() + MINUTOS_ENLACE_JUGADOR * MINUTO_MS);

    await this.db.db.transaction(async (tx) => {
      await tx
        .delete(accesosJugador)
        .where(and(eq(accesosJugador.personaId, personaId), isNull(accesosJugador.canjeadoEn)));
      await tx.insert(accesosJugador).values({
        academiaId,
        personaId,
        autorizadoPor: usuarioId,
        enlaceHash: hashToken(token),
        enlaceVenceEn,
      });
    });

    return { token, venceEn: enlaceVenceEn.toISOString() };
  }

  /** Desconecta un aparato; los demás siguen. */
  async quitarAparato(
    usuarioId: string,
    personaId: string,
    accesoId: string,
    ahora: Date = new Date(),
  ): Promise<void> {
    await this.familia.equiposDeHijo(usuarioId, personaId);
    const [fila] = await this.db.db
      .update(accesosJugador)
      .set({ revocadoEn: ahora })
      .where(
        and(
          eq(accesosJugador.id, accesoId),
          eq(accesosJugador.personaId, personaId),
          isNull(accesosJugador.revocadoEn),
        ),
      )
      .returning({ id: accesosJugador.id });

    if (!fila) throw new NotFoundException('Aparato no encontrado');
  }

  /** Quita todo: revoca el permiso y, con él, todos los aparatos y enlaces. */
  async quitarTodo(usuarioId: string, personaId: string): Promise<void> {
    await this.familia.equiposDeHijo(usuarioId, personaId);
    await this.autorizaciones.actualizarParaUsuario({
      usuarioId,
      personaId,
      autorizado: false,
      canal: 'panel',
      tipo: 'acceso_jugador',
    });
  }

  // ----------------------------------------------------------------- Niño

  /** Lo que se ve antes de tocar ENTRAR. No gasta el enlace. */
  async vistaPrevia(token: string, ahora: Date = new Date()) {
    const [enlace] = await this.db.db
      .select({ personaId: accesosJugador.personaId, academiaId: accesosJugador.academiaId })
      .from(accesosJugador)
      .innerJoin(personas, eq(personas.id, accesosJugador.personaId))
      .where(and(this.enlaceSinUsar(token, ahora), this.sigueVigente()))
      .limit(1);
    const nino = enlace && (await this.familia.ninoActivo(enlace.personaId));

    if (!enlace || !nino) throw new NotFoundException(ENLACE_NO_SIRVE);

    const { equipos } = await this.insignias.deNino(enlace.academiaId, enlace.personaId);
    const mejor = equipos[0];

    return {
      nombre: nino.nombre.trim().split(/\s+/)[0],
      academiaNombre: nino.academiaNombre,
      equipoNombre: mejor?.equipoNombre ?? nino.equipos[0]?.nombre ?? null,
      nivel: mejor ? { nivel: mejor.nivel, numero: mejor.numero } : null,
    };
  }

  /** Cambia el enlace por la sesión de ese aparato. Sirve una sola vez. */
  async canjear(
    token: string,
    userAgent: string | undefined,
    ahora: Date = new Date(),
  ): Promise<{ token: string; venceEn: string }> {
    const sesion = generarToken();
    const venceEn = vencimiento('familia', ahora);
    // Todo en un solo UPDATE: si dos aparatos lo abren a la vez, entra uno.
    const [fila] = await this.db.db
      .update(accesosJugador)
      .set({
        canjeadoEn: ahora,
        sesionHash: hashToken(sesion),
        sesionVenceEn: venceEn,
        ultimoUsoEn: ahora,
        dispositivo: nombreDeAparato(userAgent),
      })
      .from(personas)
      .where(
        and(
          eq(personas.id, accesosJugador.personaId),
          this.enlaceSinUsar(token, ahora),
          this.sigueVigente(),
        ),
      )
      .returning({ id: accesosJugador.id });

    if (!fila) throw new NotFoundException(ENLACE_NO_SIRVE);

    return { token: sesion, venceEn: venceEn.toISOString() };
  }

  /** El niño de esa sesión, si todavía tiene acceso. */
  async validar(token: string, ahora: Date = new Date()): Promise<JugadorActivo | null> {
    const [fila] = await this.db.db
      .select({
        accesoId: accesosJugador.id,
        personaId: accesosJugador.personaId,
        venceEn: accesosJugador.sesionVenceEn,
        ultimoUsoEn: accesosJugador.ultimoUsoEn,
      })
      .from(accesosJugador)
      .innerJoin(personas, eq(personas.id, accesosJugador.personaId))
      .where(
        and(
          eq(accesosJugador.sesionHash, hashToken(token)),
          gt(accesosJugador.sesionVenceEn, ahora),
          this.sigueVigente(),
        ),
      )
      .limit(1);

    if (!fila?.venceEn) return null;

    const { accesoId, personaId } = fila;
    if (fila.ultimoUsoEn && !debeRenovar(fila.ultimoUsoEn, ahora)) {
      return { accesoId, personaId, venceEn: fila.venceEn };
    }

    const venceEn = vencimiento('familia', ahora);
    await this.db.db
      .update(accesosJugador)
      .set({ ultimoUsoEn: ahora, sesionVenceEn: venceEn })
      .where(and(eq(accesosJugador.id, accesoId), isNull(accesosJugador.revocadoEn)));

    return { accesoId, personaId, venceEn };
  }

  /** Si el niño todavía puede entrar desde algún aparato: el permiso pudo quitarse sin cerrar. */
  async tieneVigente(personaId: string, ahora: Date = new Date()): Promise<boolean> {
    const [fila] = await this.db.db
      .select({ id: accesosJugador.id })
      .from(accesosJugador)
      .innerJoin(personas, eq(personas.id, accesosJugador.personaId))
      .where(
        and(
          eq(accesosJugador.personaId, personaId),
          gt(accesosJugador.sesionVenceEn, ahora),
          this.sigueVigente(),
        ),
      )
      .limit(1);

    return fila !== undefined;
  }

  async salir(accesoId: string, ahora: Date = new Date()): Promise<void> {
    await this.db.db
      .update(accesosJugador)
      .set({ revocadoEn: ahora })
      .where(and(eq(accesosJugador.id, accesoId), isNull(accesosJugador.revocadoEn)));
  }

  private enlaceSinUsar(token: string, ahora: Date): SQL | undefined {
    return and(
      eq(accesosJugador.enlaceHash, hashToken(token)),
      isNull(accesosJugador.canjeadoEn),
      gt(accesosJugador.enlaceVenceEn, ahora),
    );
  }

  /**
   * No lo quitaron, el niño sigue activo en esa academia, el permiso sigue
   * vigente y quien lo dio sigue siendo su acudiente. Pide `personas` unida.
   */
  private sigueVigente(): SQL | undefined {
    const permiso = this.db.db
      .select({ uno: sql`1` })
      .from(autorizacionesAcudiente)
      .where(
        and(
          eq(autorizacionesAcudiente.academiaId, accesosJugador.academiaId),
          eq(autorizacionesAcudiente.personaId, accesosJugador.personaId),
          eq(autorizacionesAcudiente.tipo, 'acceso_jugador'),
          eq(autorizacionesAcudiente.otorgada, true),
          isNull(autorizacionesAcudiente.revocadaEn),
        ),
      );
    const porContacto = this.db.db
      .select({ uno: sql`1` })
      .from(acudientesContacto)
      .where(
        and(
          eq(acudientesContacto.personaId, accesosJugador.personaId),
          eq(acudientesContacto.usuarioId, accesosJugador.autorizadoPor),
        ),
      );
    const porFicha = this.db.db
      .select({ uno: sql`1` })
      .from(usuariosJugadores)
      .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
      .where(
        and(
          eq(jugadores.personaId, accesosJugador.personaId),
          eq(usuariosJugadores.usuarioId, accesosJugador.autorizadoPor),
        ),
      );

    return and(
      isNull(accesosJugador.revocadoEn),
      eq(personas.estado, 'activo'),
      eq(personas.academiaId, accesosJugador.academiaId),
      exists(permiso),
      or(exists(porContacto), exists(porFicha)),
    );
  }
}
