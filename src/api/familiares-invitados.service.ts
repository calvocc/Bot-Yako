import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, exists, gt, isNotNull, isNull, not, or, type SQL, sql } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  acudientesContacto,
  comunidadBloqueosGraves,
  familiaresInvitados,
  jugadores,
  personas,
  usuarios,
  usuariosJugadores,
} from '../db/schema';
import { nombreCortoEnEquipo } from '../insignias/nombres';
import { FamiliaService } from './familia.service';
import { debeRenovar, generarToken, hashToken, vencimiento } from './sesion';

const DIA_MS = 24 * 60 * 60 * 1000;

/** Cupos por niño, compartidos entre sus acudientes. */
export const MAX_FAMILIARES = 6;
export const DIAS_ENLACE_FAMILIAR = 3;
/** Lo que la familia sigue viendo a quien la academia le quitó el acceso, con el motivo. */
export const DIAS_AVISO_RETIRO = 30;
/** La autorización del acudiente y el compromiso del familiar con las fotos. */
export const VERSION_TEXTO_INVITADO = 'v1';

export const PARENTESCOS_FAMILIAR = [
  'Abuela',
  'Abuelo',
  'Tía',
  'Tío',
  'Hermana',
  'Hermano',
  'Madrina',
  'Padrino',
  'Otro',
] as const;
export type ParentescoFamiliar = (typeof PARENTESCOS_FAMILIAR)[number];

const ENLACE_NO_SIRVE = 'Este enlace ya no sirve';

/** La sesión del familiar invitado, ya validada. */
export interface FamiliarActivo {
  invitadoId: string;
  personaId: string;
}

/**
 * - `sin_abrir`: tiene un enlace que todavía sirve.
 * - `vencido`: no lo abrió a tiempo.
 * - `desconectado`: entró, pero ya no tiene sesión (salió, pasaron 90 días o quien
 *   lo invitó dejó de ser acudiente). Vuelve con un enlace nuevo.
 * - `retirado_academia`: ya no ocupa cupo; se ve unos días con el motivo.
 */
export type EstadoFamiliar =
  'activo' | 'sin_abrir' | 'vencido' | 'desconectado' | 'retirado_academia';

export interface FamiliarDeNino {
  id: string;
  nombre: string;
  parentesco: string;
  estado: EstadoFamiliar;
  /** Primer nombre del acudiente que lo invitó. */
  invitadoPor: string;
  invitadoEn: string;
  enlaceVenceEn: string | null;
  ultimaEntradaEn: string | null;
  retirado: { en: string; motivo: string } | null;
}

export interface FamiliarDeEquipo {
  id: string;
  personaId: string;
  nombre: string;
  parentesco: string;
  /** "Tomás H." */
  nino: string;
  /** "Diana H." */
  invitadoPor: string;
  estado: EstadoFamiliar;
  ultimaEntradaEn: string | null;
}

interface FilaEstado {
  canjeadoEn: Date | null;
  enlaceVenceEn: Date;
  sesionVenceEn: Date | null;
  revocadoEn: Date | null;
  responde: boolean;
}

export function estadoDeFamiliar(f: FilaEstado, ahora: Date): EstadoFamiliar {
  if (f.revocadoEn) return 'retirado_academia';
  if (!f.canjeadoEn) return f.responde && f.enlaceVenceEn > ahora ? 'sin_abrir' : 'vencido';
  return f.responde && f.sesionVenceEn && f.sesionVenceEn > ahora ? 'activo' : 'desconectado';
}

const primerNombre = (nombre: string): string => nombre.trim().split(/\s+/)[0];

/**
 * Los familiares que siguen a un niño (docs/yako-comunidad.md §6). Los invita su
 * acudiente con un enlace de un solo uso; entran con sesión propia y ven solo a
 * ese niño, el marcador y las fotos de su equipo. En cada pedido se comprueba
 * que nadie les haya quitado el acceso, que el niño siga activo y que quien los
 * invitó siga siendo su acudiente y no esté bloqueado.
 */
@Injectable()
export class FamiliaresInvitadosService {
  constructor(
    private readonly db: DbService,
    private readonly familia: FamiliaService,
  ) {}

  // -------------------------------------------------------------- Familia

  async listar(usuarioId: string, personaId: string, ahora: Date = new Date()) {
    await this.familia.equiposDeHijo(usuarioId, personaId);
    const desde = new Date(ahora.getTime() - DIAS_AVISO_RETIRO * DIA_MS);
    const filas = await this.db.db
      .select({
        id: familiaresInvitados.id,
        nombre: familiaresInvitados.nombre,
        parentesco: familiaresInvitados.parentesco,
        creadoEn: familiaresInvitados.creadoEn,
        ultimoUsoEn: familiaresInvitados.ultimoUsoEn,
        motivoAcademia: familiaresInvitados.motivoAcademia,
        invitadoPor: this.nombreDeQuienInvito(),
        ...this.camposDeEstado(),
      })
      .from(familiaresInvitados)
      .innerJoin(usuarios, eq(usuarios.id, familiaresInvitados.invitadoPor))
      .where(
        and(
          eq(familiaresInvitados.personaId, personaId),
          or(
            isNull(familiaresInvitados.revocadoEn),
            and(
              isNotNull(familiaresInvitados.motivoAcademia),
              gt(familiaresInvitados.revocadoEn, desde),
            ),
          ),
        ),
      )
      .orderBy(asc(familiaresInvitados.creadoEn));

    return {
      maximo: MAX_FAMILIARES,
      cupos: Math.max(0, MAX_FAMILIARES - filas.filter((f) => !f.revocadoEn).length),
      familiares: filas.map((f): FamiliarDeNino => {
        const estado = estadoDeFamiliar(f, ahora);

        return {
          id: f.id,
          nombre: f.nombre,
          parentesco: f.parentesco,
          estado,
          invitadoPor: primerNombre(f.invitadoPor),
          invitadoEn: f.creadoEn.toISOString(),
          enlaceVenceEn:
            estado === 'sin_abrir' || estado === 'vencido' ? f.enlaceVenceEn.toISOString() : null,
          ultimaEntradaEn: f.ultimoUsoEn?.toISOString() ?? null,
          retirado:
            f.revocadoEn && f.motivoAcademia
              ? { en: f.revocadoEn.toISOString(), motivo: f.motivoAcademia }
              : null,
        };
      }),
    };
  }

  /** Lo invita y devuelve su enlace, que no se vuelve a mostrar. */
  async invitar(
    usuarioId: string,
    personaId: string,
    datos: { nombre: string; parentesco: ParentescoFamiliar },
    ahora: Date = new Date(),
  ): Promise<{ id: string; token: string; venceEn: string }> {
    await this.familia.equiposDeHijo(usuarioId, personaId);
    const enlace = nuevoEnlace(ahora);

    const id = await this.db.db.transaction(async (tx) => {
      // Los dos acudientes comparten los cupos: se cuentan de a uno.
      await tx
        .select({ id: personas.id })
        .from(personas)
        .where(eq(personas.id, personaId))
        .for('no key update');
      const ocupados = await tx.$count(
        familiaresInvitados,
        and(eq(familiaresInvitados.personaId, personaId), isNull(familiaresInvitados.revocadoEn)),
      );
      if (ocupados >= MAX_FAMILIARES) {
        throw new ConflictException(
          `Ya son ${MAX_FAMILIARES}, el máximo por niño. Para invitar a alguien más, quita a uno`,
        );
      }

      const [fila] = await tx
        .insert(familiaresInvitados)
        .values({
          personaId,
          invitadoPor: usuarioId,
          nombre: datos.nombre,
          parentesco: datos.parentesco,
          versionTexto: VERSION_TEXTO_INVITADO,
          ...enlace.columnas,
        })
        .returning({ id: familiaresInvitados.id });

      return fila.id;
    });

    return { id, token: enlace.token, venceEn: enlace.venceEn };
  }

  /** Otro enlace para la misma persona: el anterior y el celular conectado dejan de servir ya. */
  async renovarEnlace(
    usuarioId: string,
    personaId: string,
    invitadoId: string,
    ahora: Date = new Date(),
  ): Promise<{ id: string; token: string; venceEn: string }> {
    await this.familia.equiposDeHijo(usuarioId, personaId);
    const enlace = nuevoEnlace(ahora);
    const [fila] = await this.db.db
      .update(familiaresInvitados)
      .set({
        ...enlace.columnas,
        canjeadoEn: null,
        sesionHash: null,
        sesionVenceEn: null,
        // Si quien lo invitó ya no puede responder por él, responde quien saca el enlace.
        invitadoPor: sql`case when ${this.responde()} then ${familiaresInvitados.invitadoPor} else ${usuarioId}::uuid end`,
      })
      .where(
        and(
          eq(familiaresInvitados.id, invitadoId),
          eq(familiaresInvitados.personaId, personaId),
          isNull(familiaresInvitados.revocadoEn),
        ),
      )
      .returning({ id: familiaresInvitados.id });

    if (!fila) throw new NotFoundException('Familiar no encontrado');

    return { id: fila.id, token: enlace.token, venceEn: enlace.venceEn };
  }

  async quitar(
    usuarioId: string,
    personaId: string,
    invitadoId: string,
    ahora: Date = new Date(),
  ): Promise<void> {
    await this.familia.equiposDeHijo(usuarioId, personaId);
    await this.revocar(personaId, invitadoId, { revocadoEn: ahora, revocadoPor: usuarioId });
  }

  // -------------------------------------------------------------- Academia

  /** Los invitados de los niños activos del equipo. Quien llama ya comprobó el acceso. */
  async deEquipo(equipoId: string, ahora: Date = new Date()): Promise<FamiliarDeEquipo[]> {
    const filas = await this.db.db
      .selectDistinct({
        id: familiaresInvitados.id,
        personaId: familiaresInvitados.personaId,
        nombre: familiaresInvitados.nombre,
        parentesco: familiaresInvitados.parentesco,
        ultimoUsoEn: familiaresInvitados.ultimoUsoEn,
        nino: personas.nombre,
        invitadoPor: this.nombreDeQuienInvito(),
        ...this.camposDeEstado(),
      })
      .from(familiaresInvitados)
      .innerJoin(personas, eq(personas.id, familiaresInvitados.personaId))
      .innerJoin(jugadores, eq(jugadores.personaId, personas.id))
      .innerJoin(usuarios, eq(usuarios.id, familiaresInvitados.invitadoPor))
      .where(
        and(
          eq(jugadores.equipoId, equipoId),
          eq(jugadores.activo, true),
          eq(personas.estado, 'activo'),
          isNull(familiaresInvitados.revocadoEn),
        ),
      )
      .orderBy(asc(personas.nombre), asc(familiaresInvitados.nombre));

    return filas.map((f) => ({
      id: f.id,
      personaId: f.personaId,
      nombre: f.nombre,
      parentesco: f.parentesco,
      nino: nombreCortoEnEquipo(f.nino),
      invitadoPor: nombreCortoEnEquipo(f.invitadoPor),
      estado: estadoDeFamiliar(f, ahora),
      ultimaEntradaEn: f.ultimoUsoEn?.toISOString() ?? null,
    }));
  }

  /** La academia lo quita y dice por qué: el motivo lo ve la familia, no el familiar. */
  async quitarPorAcademia(
    entrada: {
      academiaId: string;
      personaId: string;
      invitadoId: string;
      usuarioId: string;
      motivo: string;
    },
    ahora: Date = new Date(),
  ): Promise<void> {
    const [nino] = await this.db.db
      .select({ id: personas.id })
      .from(personas)
      .where(and(eq(personas.id, entrada.personaId), eq(personas.academiaId, entrada.academiaId)))
      .limit(1);
    if (!nino) throw new NotFoundException('Niño no encontrado');

    await this.revocar(entrada.personaId, entrada.invitadoId, {
      revocadoEn: ahora,
      revocadoPor: entrada.usuarioId,
      motivoAcademia: entrada.motivo,
    });
  }

  // -------------------------------------------------------------- Familiar

  /** Lo que se ve antes de tocar ENTRAR. No gasta el enlace. */
  async vistaPrevia(token: string, ahora: Date = new Date()) {
    const [enlace] = await this.db.db
      .select({
        nombre: familiaresInvitados.nombre,
        personaId: familiaresInvitados.personaId,
        ...this.quienInvito(),
      })
      .from(familiaresInvitados)
      .innerJoin(personas, eq(personas.id, familiaresInvitados.personaId))
      .innerJoin(usuarios, eq(usuarios.id, familiaresInvitados.invitadoPor))
      .where(and(this.enlaceSinUsar(token, ahora), this.sigueVigente()))
      .limit(1);
    const nino = enlace && (await this.familia.ninoActivo(enlace.personaId));

    if (!enlace || !nino) throw new NotFoundException(ENLACE_NO_SIRVE);

    return {
      nombre: primerNombre(enlace.nombre),
      invitadoPor: {
        nombre: primerNombre(enlace.invitadoPor),
        parentesco: enlace.invitadoPorParentesco,
      },
      nino: { nombre: primerNombre(nino.nombre), dorsal: nino.fichas[0]?.dorsal ?? null },
      academiaNombre: nino.academiaNombre,
      equipoNombre: nino.equipos[0]?.nombre ?? null,
    };
  }

  /** Cambia el enlace por la sesión de ese celular. Sirve una sola vez. */
  async canjear(
    token: string,
    ahora: Date = new Date(),
  ): Promise<{ token: string; venceEn: string }> {
    const sesion = generarToken();
    const venceEn = vencimiento('familia', ahora);
    // Todo en un solo UPDATE: si dos celulares lo abren a la vez, entra uno.
    const [fila] = await this.db.db
      .update(familiaresInvitados)
      .set({
        canjeadoEn: ahora,
        compromisoEn: ahora,
        sesionHash: hashToken(sesion),
        sesionVenceEn: venceEn,
        ultimoUsoEn: ahora,
      })
      .from(personas)
      .where(
        and(
          eq(personas.id, familiaresInvitados.personaId),
          this.enlaceSinUsar(token, ahora),
          this.sigueVigente(),
        ),
      )
      .returning({ id: familiaresInvitados.id });

    if (!fila) throw new NotFoundException(ENLACE_NO_SIRVE);

    return { token: sesion, venceEn: venceEn.toISOString() };
  }

  /** El familiar de esa sesión, si todavía tiene acceso. */
  async validar(token: string, ahora: Date = new Date()): Promise<FamiliarActivo | null> {
    const [fila] = await this.db.db
      .select({
        invitadoId: familiaresInvitados.id,
        personaId: familiaresInvitados.personaId,
        ultimoUsoEn: familiaresInvitados.ultimoUsoEn,
      })
      .from(familiaresInvitados)
      .innerJoin(personas, eq(personas.id, familiaresInvitados.personaId))
      .where(
        and(
          eq(familiaresInvitados.sesionHash, hashToken(token)),
          gt(familiaresInvitados.sesionVenceEn, ahora),
          this.sigueVigente(),
        ),
      )
      .limit(1);

    if (!fila) return null;

    if (!fila.ultimoUsoEn || debeRenovar(fila.ultimoUsoEn, ahora)) {
      // Por el hash: si mientras tanto sacaron otro enlace, esta sesión ya no se renueva.
      await this.db.db
        .update(familiaresInvitados)
        .set({ ultimoUsoEn: ahora, sesionVenceEn: vencimiento('familia', ahora) })
        .where(eq(familiaresInvitados.sesionHash, hashToken(token)));
    }

    return { invitadoId: fila.invitadoId, personaId: fila.personaId };
  }

  /** Por qué una sesión no entra: se lo quitaron, o venció o la cambiaron por otra. */
  async porQueNoEntra(token: string, ahora: Date = new Date()): Promise<'retirado' | 'vencido'> {
    const [fila] = await this.db.db
      .select({
        revocadoEn: familiaresInvitados.revocadoEn,
        sesionVenceEn: familiaresInvitados.sesionVenceEn,
      })
      .from(familiaresInvitados)
      .where(eq(familiaresInvitados.sesionHash, hashToken(token)))
      .limit(1);
    const cortado = fila && (fila.revocadoEn || (fila.sesionVenceEn && fila.sesionVenceEn > ahora));

    return cortado ? 'retirado' : 'vencido';
  }

  async yo({ invitadoId, personaId }: FamiliarActivo) {
    const [[fila], nino] = await Promise.all([
      this.db.db
        .select({
          nombre: familiaresInvitados.nombre,
          parentesco: familiaresInvitados.parentesco,
          ...this.quienInvito(),
        })
        .from(familiaresInvitados)
        .innerJoin(usuarios, eq(usuarios.id, familiaresInvitados.invitadoPor))
        .where(eq(familiaresInvitados.id, invitadoId))
        .limit(1),
      this.familia.ninoActivo(personaId),
    ]);
    if (!fila || !nino) throw new NotFoundException('Niño no encontrado');

    return {
      nombre: fila.nombre,
      parentesco: fila.parentesco,
      invitadoPor: {
        nombre: primerNombre(fila.invitadoPor),
        parentesco: fila.invitadoPorParentesco,
      },
      nino: { nombre: nombreCortoEnEquipo(nino.nombre) },
      academiaNombre: nino.academiaNombre,
      /** Vacío si hoy no está en ningún equipo. */
      equipos: nino.equipos.map((e) => ({
        id: e.id,
        nombre: e.nombre,
        dorsal: nino.fichas.find((f) => f.equipoId === e.id)?.dorsal ?? null,
      })),
    };
  }

  /** ¿El niño juega hoy en ese equipo? Si cambió de equipo, el anterior ya no se ve. */
  async exigirEquipo(personaId: string, equipoId: string): Promise<void> {
    const nino = await this.familia.ninoActivo(personaId);
    if (!nino?.equipos.some((e) => e.id === equipoId)) {
      throw new NotFoundException('Equipo no encontrado');
    }
  }

  /** Cierra la sesión sin soltar el cupo: para volver necesita otro enlace. */
  async salir(invitadoId: string): Promise<void> {
    await this.db.db
      .update(familiaresInvitados)
      .set({ sesionHash: null, sesionVenceEn: null })
      .where(eq(familiaresInvitados.id, invitadoId));
  }

  // -------------------------------------------------------------- Consultas

  private async revocar(
    personaId: string,
    invitadoId: string,
    cambio: { revocadoEn: Date; revocadoPor: string; motivoAcademia?: string },
  ): Promise<void> {
    const [fila] = await this.db.db
      .update(familiaresInvitados)
      .set(cambio)
      .where(
        and(
          eq(familiaresInvitados.id, invitadoId),
          eq(familiaresInvitados.personaId, personaId),
          isNull(familiaresInvitados.revocadoEn),
        ),
      )
      .returning({ id: familiaresInvitados.id });

    if (!fila) throw new NotFoundException('Familiar no encontrado');
  }

  private enlaceSinUsar(token: string, ahora: Date): SQL | undefined {
    return and(
      eq(familiaresInvitados.enlaceHash, hashToken(token)),
      isNull(familiaresInvitados.canjeadoEn),
      gt(familiaresInvitados.enlaceVenceEn, ahora),
    );
  }

  /** Pide `personas` unida. */
  private sigueVigente(): SQL | undefined {
    return and(
      isNull(familiaresInvitados.revocadoEn),
      eq(personas.estado, 'activo'),
      this.responde(),
    );
  }

  /** Quien lo invitó sigue siendo su acudiente y no tiene la cuenta bloqueada por un caso grave. */
  private responde(): SQL {
    const porContacto = this.db.db
      .select({ uno: sql`1` })
      .from(acudientesContacto)
      .where(
        and(
          eq(acudientesContacto.personaId, familiaresInvitados.personaId),
          eq(acudientesContacto.usuarioId, familiaresInvitados.invitadoPor),
        ),
      );
    const porFicha = this.db.db
      .select({ uno: sql`1` })
      .from(usuariosJugadores)
      .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
      .where(
        and(
          eq(jugadores.personaId, familiaresInvitados.personaId),
          eq(usuariosJugadores.usuarioId, familiaresInvitados.invitadoPor),
        ),
      );
    const bloqueado = this.db.db
      .select({ uno: sql`1` })
      .from(comunidadBloqueosGraves)
      .where(
        and(
          eq(comunidadBloqueosGraves.usuarioId, familiaresInvitados.invitadoPor),
          isNull(comunidadBloqueosGraves.levantadoEn),
        ),
      );

    return sql`((${exists(porContacto)} or ${exists(porFicha)}) and ${not(exists(bloqueado))})`;
  }

  private camposDeEstado() {
    return {
      canjeadoEn: familiaresInvitados.canjeadoEn,
      enlaceVenceEn: familiaresInvitados.enlaceVenceEn,
      sesionVenceEn: familiaresInvitados.sesionVenceEn,
      revocadoEn: familiaresInvitados.revocadoEn,
      responde: this.responde().mapWith(Boolean),
    };
  }

  /** Como lo conoce la academia; si no tiene contacto, el nombre de su cuenta. Pide `usuarios` unida. */
  private nombreDeQuienInvito(): SQL<string> {
    return sql<string>`coalesce(${this.contactoDeQuienInvito('nombre')}, ${usuarios.nombre})`;
  }

  private quienInvito() {
    return {
      invitadoPor: this.nombreDeQuienInvito(),
      invitadoPorParentesco: sql<string | null>`${this.contactoDeQuienInvito('parentesco')}`,
    };
  }

  private contactoDeQuienInvito(columna: 'nombre' | 'parentesco'): SQL {
    return sql`(
      select ac.${sql.identifier(columna)} from acudientes_contacto ac
      where ac.persona_id = ${familiaresInvitados.personaId}
        and ac.usuario_id = ${familiaresInvitados.invitadoPor}
      order by ac.creado_en limit 1)`;
  }
}

function nuevoEnlace(ahora: Date) {
  const token = generarToken();
  const enlaceVenceEn = new Date(ahora.getTime() + DIAS_ENLACE_FAMILIAR * DIA_MS);

  return {
    token,
    venceEn: enlaceVenceEn.toISOString(),
    columnas: { enlaceHash: hashToken(token), enlaceVenceEn },
  };
}
