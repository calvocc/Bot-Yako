import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, ne } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import { academiaPersonal, equipos } from '../db/schema';
import { MembresiasService } from '../identidad/membresias.service';
import { permisosDeFicha, rolParaEquipoAsignado } from '../personal/permisos';
import { textos } from '../textos/equipos';
import { textos as textosFacturacion } from '../textos/facturacion';

export interface FormatoPartido {
  cantidadTiempos: number;
  minutosPorTiempo: number;
}

export interface Equipo {
  id: string;
  nombre: string;
  academiaId: string;
  cantidadTiemposDefault: number;
  minutosPorTiempoDefault: number;
}

/** Presets que cubren la mayoría del fútbol base; el resto va por "Personalizado". */
export const FORMATOS_SUGERIDOS: readonly (FormatoPartido & { etiqueta: string })[] = [
  { etiqueta: '2 tiempos x 25 min', cantidadTiempos: 2, minutosPorTiempo: 25 },
  { etiqueta: '2 tiempos x 30 min', cantidadTiempos: 2, minutosPorTiempo: 30 },
  { etiqueta: '4 tiempos x 12 min', cantidadTiempos: 4, minutosPorTiempo: 12 },
];

export const LIMITES_FORMATO = {
  tiemposMin: 1,
  tiemposMax: 6,
  minutosMin: 1,
  minutosMax: 60,
} as const;

export class NombreDeEquipoRepetidoError extends Error {
  constructor(nombre: string) {
    super(`Ya existe un equipo llamado "${nombre}" en esta academia`);
  }
}

@Injectable()
export class EquiposService {
  constructor(
    private readonly db: DbService,
    private readonly membresias: MembresiasService,
  ) {}

  /**
   * Crea el equipo y deja como admin a quien lo crea.
   *
   * Van juntos a propósito: un equipo sin admin no se puede administrar, así
   * que crearlo sin asignar el rol dejaría un equipo inservible si algo fallara
   * en medio.
   */
  async crear(
    academiaId: string,
    nombre: string,
    formato: FormatoPartido,
    creadorId: string,
  ): Promise<Equipo> {
    const yaExiste = await this.buscarPorNombre(academiaId, nombre);

    if (yaExiste) throw new NombreDeEquipoRepetidoError(nombre);

    const equipo = await this.db.db.transaction(async (tx) => {
      const [fila] = await tx
        .insert(equipos)
        .values({
          academiaId,
          nombre,
          cantidadTiemposDefault: formato.cantidadTiempos,
          minutosPorTiempoDefault: formato.minutosPorTiempo,
        })
        .returning();

      // Dentro de la transacción: si esto falla, el equipo tampoco existe.
      // Fuera, quedaría un equipo sin admin y con el nombre ya ocupado, así
      // que ni siquiera se podría rehacer con el mismo nombre.
      await this.membresias.asignarRol(creadorId, fila.id, 'admin', tx);
      // El bot mira el rol en cada equipo: sin esto, el personal con todos los
      // equipos vería en el panel uno que en el chat no puede abrir.
      const personal = await tx
        .select()
        .from(academiaPersonal)
        .where(
          and(
            eq(academiaPersonal.academiaId, academiaId),
            eq(academiaPersonal.estado, 'activo'),
            eq(academiaPersonal.todosLosEquipos, true),
            isNotNull(academiaPersonal.usuarioId),
            ne(academiaPersonal.usuarioId, creadorId),
          ),
        );
      for (const p of personal) {
        const rol = rolParaEquipoAsignado(p.rolBase, permisosDeFicha(p), null);
        await this.membresias.asignarRol(p.usuarioId!, fila.id, rol, tx);
      }

      return fila;
    });

    return this.mapear(equipo);
  }

  /**
   * Por qué esa persona no puede crear un equipo ahí, o `null` si puede. Se mira
   * justo antes de crearlo: entre una respuesta y otra pueden pasar minutos.
   */
  async impedimentoParaCrear(usuarioId: string, academiaId: string): Promise<string | null> {
    if (!(await this.membresias.esAdminDeAcademia(usuarioId, academiaId))) {
      return textos.yaNoEsAdmin();
    }
    const bloqueo = await this.membresias.bloqueoInvitada(academiaId, 'general');
    if (bloqueo) return bloqueo.mensaje;

    return (await this.membresias.academiaEnSoloLectura(academiaId))
      ? textosFacturacion.bloqueado()
      : null;
  }

  async obtener(equipoId: string): Promise<Equipo | null> {
    const [fila] = await this.db.db.select().from(equipos).where(eq(equipos.id, equipoId)).limit(1);

    return fila ? this.mapear(fila) : null;
  }

  async deAcademia(academiaId: string): Promise<Equipo[]> {
    const filas = await this.db.db
      .select()
      .from(equipos)
      .where(eq(equipos.academiaId, academiaId))
      .orderBy(asc(equipos.nombre));

    return filas.map((f) => this.mapear(f));
  }

  private async buscarPorNombre(academiaId: string, nombre: string): Promise<boolean> {
    const existentes = await this.deAcademia(academiaId);
    const normalizado = nombre.trim().toLowerCase();

    return existentes.some((e) => e.nombre.trim().toLowerCase() === normalizado);
  }

  private mapear(fila: typeof equipos.$inferSelect): Equipo {
    return {
      id: fila.id,
      nombre: fila.nombre,
      academiaId: fila.academiaId,
      cantidadTiemposDefault: fila.cantidadTiemposDefault,
      minutosPorTiempoDefault: fila.minutosPorTiempoDefault,
    };
  }
}

/** Interpreta "2x25", "2 x 25", "4 tiempos de 12" y variantes. */
export function parsearFormato(texto: string): FormatoPartido | null {
  const numeros = texto.match(/\d+/g);

  if (!numeros || numeros.length < 2) return null;

  const cantidadTiempos = Number(numeros[0]);
  const minutosPorTiempo = Number(numeros[1]);
  const { tiemposMin, tiemposMax, minutosMin, minutosMax } = LIMITES_FORMATO;

  if (cantidadTiempos < tiemposMin || cantidadTiempos > tiemposMax) return null;
  if (minutosPorTiempo < minutosMin || minutosPorTiempo > minutosMax) return null;

  return { cantidadTiempos, minutosPorTiempo };
}

export function describirFormato(formato: FormatoPartido): string {
  return `${formato.cantidadTiempos} tiempos x ${formato.minutosPorTiempo} min`;
}
