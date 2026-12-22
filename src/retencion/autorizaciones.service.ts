import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { extraerClaveR2, R2Service } from '../almacenamiento';
import { DbService } from '../db/db.service';
import {
  academias,
  accesosJugador,
  acudientesContacto,
  autorizacionesAcudiente,
  equipos,
  jugadores,
  personas,
  tipoAutorizacionAcudienteEnum,
  usuariosJugadores,
} from '../db/schema';
import type { CanalInteraccionFamilia } from './reglas-preguntas';

export const TIPOS_AUTORIZACION = tipoAutorizacionAcudienteEnum.enumValues;
export type TipoAutorizacion = (typeof TIPOS_AUTORIZACION)[number];

export const VERSION_TEXTO_LEY_1581 = 'v1';

export interface EstadoAutorizacionHijo {
  personaId: string;
  nombre: string;
  academiaId: string;
  academiaNombre: string;
  autorizado: boolean;
  otorgadaEn: string | null;
  canal: CanalInteraccionFamilia | null;
  versionTexto: string | null;
}

/**
 * Gestión de autorizaciones explícitas de los acudientes (Ley 1581 de 2012).
 * Sin autorización vigente de tipo `datos_y_encuestas`, Yako no programa ni
 * envía preguntas cortas, voz del niño ni encuesta de salida.
 */
@Injectable()
export class AutorizacionesService {
  constructor(
    private readonly db: DbService,
    @Optional() private readonly r2?: R2Service,
  ) {}

  /** Devuelve el conjunto de `personaId` que tienen autorización vigente. */
  async personasAutorizadas(
    academiaId: string,
    personaIds: readonly string[],
    tipo: TipoAutorizacion = 'datos_y_encuestas',
  ): Promise<Set<string>> {
    if (personaIds.length === 0) return new Set();

    const filas = await this.db.db
      .select({ personaId: autorizacionesAcudiente.personaId })
      .from(autorizacionesAcudiente)
      .where(
        and(
          eq(autorizacionesAcudiente.academiaId, academiaId),
          inArray(autorizacionesAcudiente.personaId, [...personaIds]),
          eq(autorizacionesAcudiente.tipo, tipo),
          eq(autorizacionesAcudiente.otorgada, true),
          isNull(autorizacionesAcudiente.revocadaEn),
        ),
      );

    return new Set(filas.map((f) => f.personaId));
  }

  async tieneAutorizacionVigente(
    academiaId: string,
    personaId: string,
    tipo: TipoAutorizacion = 'datos_y_encuestas',
  ): Promise<boolean> {
    const set = await this.personasAutorizadas(academiaId, [personaId], tipo);
    return set.has(personaId);
  }

  /** Lista todos los hijos vinculados al usuario y su estado de autorización Ley 1581. */
  async estadoParaUsuario(
    usuarioId: string,
    tipo: TipoAutorizacion = 'datos_y_encuestas',
  ): Promise<EstadoAutorizacionHijo[]> {
    const hijos = await this.hijosDelUsuario(usuarioId);
    if (hijos.length === 0) return [];

    const personaIds = hijos.map((h) => h.personaId);
    const auts = await this.db.db
      .select({
        personaId: autorizacionesAcudiente.personaId,
        otorgada: autorizacionesAcudiente.otorgada,
        otorgadaEn: autorizacionesAcudiente.otorgadaEn,
        revocadaEn: autorizacionesAcudiente.revocadaEn,
        canal: autorizacionesAcudiente.canal,
        versionTexto: autorizacionesAcudiente.versionTexto,
      })
      .from(autorizacionesAcudiente)
      .where(
        and(
          inArray(autorizacionesAcudiente.personaId, personaIds),
          eq(autorizacionesAcudiente.tipo, tipo),
        ),
      )
      .orderBy(desc(autorizacionesAcudiente.otorgadaEn));

    const vigentePorPersona = new Map<
      string,
      { otorgadaEn: Date; canal: CanalInteraccionFamilia; versionTexto: string }
    >();
    for (const a of auts) {
      if (a.otorgada && a.revocadaEn === null && !vigentePorPersona.has(a.personaId)) {
        vigentePorPersona.set(a.personaId, {
          otorgadaEn: a.otorgadaEn,
          canal: a.canal,
          versionTexto: a.versionTexto,
        });
      }
    }

    return hijos.map((h) => {
      const vig = vigentePorPersona.get(h.personaId) ?? null;
      return {
        personaId: h.personaId,
        nombre: h.nombre,
        academiaId: h.academiaId,
        academiaNombre: h.academiaNombre,
        autorizado: vig !== null,
        otorgadaEn: vig ? vig.otorgadaEn.toISOString() : null,
        canal: vig?.canal ?? null,
        versionTexto: vig?.versionTexto ?? null,
      };
    });
  }

  /**
   * Otorga o revoca autorización Ley 1581 para uno o todos los hijos vinculados
   * al acudiente autenticado. Nunca permite modificar hijos ajenos.
   */
  async actualizarParaUsuario(entrada: {
    usuarioId: string;
    personaId?: string;
    autorizado: boolean;
    canal: CanalInteraccionFamilia;
    tipo?: TipoAutorizacion;
  }): Promise<EstadoAutorizacionHijo[]> {
    const tipo = entrada.tipo ?? 'datos_y_encuestas';
    const hijos = await this.hijosDelUsuario(entrada.usuarioId);
    const objetivos = entrada.personaId
      ? hijos.filter((h) => h.personaId === entrada.personaId)
      : hijos;

    if (entrada.personaId && objetivos.length === 0) {
      throw new NotFoundException('Hijo no encontrado en tu cuenta');
    }

    const ahora = new Date();
    for (const h of objetivos) {
      if (entrada.autorizado) {
        const yaVigente = await this.tieneAutorizacionVigente(h.academiaId, h.personaId, tipo);
        if (!yaVigente) {
          await this.db.db.insert(autorizacionesAcudiente).values({
            academiaId: h.academiaId,
            personaId: h.personaId,
            usuarioId: entrada.usuarioId,
            tipo,
            otorgada: true,
            canal: entrada.canal,
            versionTexto: VERSION_TEXTO_LEY_1581,
            otorgadaEn: ahora,
          });
        }
      } else {
        await this.db.db
          .update(autorizacionesAcudiente)
          .set({ revocadaEn: ahora })
          .where(
            and(
              eq(autorizacionesAcudiente.academiaId, h.academiaId),
              eq(autorizacionesAcudiente.personaId, h.personaId),
              eq(autorizacionesAcudiente.tipo, tipo),
              isNull(autorizacionesAcudiente.revocadaEn),
            ),
          );
        if (tipo === 'acceso_jugador') {
          // Si luego vuelve a autorizar, los aparatos de antes no reviven.
          await this.db.db
            .update(accesosJugador)
            .set({ revocadoEn: ahora })
            .where(
              and(eq(accesosJugador.personaId, h.personaId), isNull(accesosJugador.revocadoEn)),
            );
        }
        if (tipo === 'foto_menor') {
          const [previa] = await this.db.db
            .select({ fotoUrl: personas.fotoUrl })
            .from(personas)
            .where(and(eq(personas.id, h.personaId), eq(personas.academiaId, h.academiaId)))
            .limit(1);

          await this.db.db
            .update(personas)
            .set({ fotoUrl: null, fotoAutorizadaEn: null })
            .where(and(eq(personas.id, h.personaId), eq(personas.academiaId, h.academiaId)));

          const claveR2 = extraerClaveR2(previa?.fotoUrl);
          if (claveR2) await this.r2?.eliminar(claveR2);
        }
      }
    }

    return this.estadoParaUsuario(entrada.usuarioId, tipo);
  }

  /** Resuelve los hijos vinculados a un usuario por `usuarios_jugadores` o `acudientes_contacto`. */
  async hijosDelUsuario(
    usuarioId: string,
  ): Promise<{ personaId: string; nombre: string; academiaId: string; academiaNombre: string }[]> {
    const [porJugador, porContacto] = await Promise.all([
      this.db.db
        .selectDistinct({
          personaId: personas.id,
          nombre: personas.nombre,
          academiaId: academias.id,
          academiaNombre: academias.nombre,
        })
        .from(usuariosJugadores)
        .innerJoin(jugadores, eq(jugadores.id, usuariosJugadores.jugadorId))
        .innerJoin(equipos, eq(equipos.id, jugadores.equipoId))
        .innerJoin(personas, eq(personas.id, jugadores.personaId))
        .innerJoin(academias, eq(academias.id, equipos.academiaId))
        .where(eq(usuariosJugadores.usuarioId, usuarioId)),
      this.db.db
        .selectDistinct({
          personaId: personas.id,
          nombre: personas.nombre,
          academiaId: academias.id,
          academiaNombre: academias.nombre,
        })
        .from(acudientesContacto)
        .innerJoin(personas, eq(personas.id, acudientesContacto.personaId))
        .innerJoin(academias, eq(academias.id, personas.academiaId))
        .where(eq(acudientesContacto.usuarioId, usuarioId)),
    ]);

    const mapa = new Map<
      string,
      { personaId: string; nombre: string; academiaId: string; academiaNombre: string }
    >();
    for (const f of [...porJugador, ...porContacto]) {
      if (!mapa.has(f.personaId)) mapa.set(f.personaId, f);
    }

    return [...mapa.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
}
