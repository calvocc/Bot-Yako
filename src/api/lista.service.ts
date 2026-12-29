import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import { DbService } from '../db/db.service';
import {
  entrenamientoMarcas,
  entrenamientoPresentes,
  entrenamientos,
  equipos,
  jugadores,
  usuarios,
} from '../db/schema';
import {
  EntrenamientosService,
  primeraFecha,
  reglaDe,
} from '../entrenamientos/entrenamientos.service';
import { JugadoresService } from '../jugadores/jugadores.service';
import { hoyLocal, sumarDias } from '../partidos/fechas';
import { AccesoService } from './acceso.service';
import type { SesionActiva } from './sesiones.service';

/** Los que se muestran, con los que vienen ya creados. */
const RECIENTES = 24;
const DIAS_ADELANTE = 30;
/** Hasta cuándo se acepta la lista de un día de la semana que nadie había abierto. */
const DIAS_PARA_PASARLA = 30;
/** Lo más atrás que se le cree a una marca guardada sin señal. */
const MAX_ATRASO_S = DIAS_PARA_PASARLA * 86_400;

export interface EntrenoLista {
  fecha: string;
  objetivo: string | null;
  /** `false`: falta pasar lista. Con «no vino nadie» es `true`. */
  tomada: boolean;
  presentes: string[];
  /** `null` en las de antes, que solo guardaban quién fue. */
  faltaron: string[] | null;
  pasaron: { nombre: string; soyYo: boolean }[];
  guardadaEn: string | null;
}

/** Todo lo que el celular necesita para pasar lista, también cuando se quede sin señal. */
export interface ListaEquipo {
  equipo: { id: string; nombre: string };
  /** 0 = domingo. */
  reglas: { dia: number; desde: string }[];
  jugadores: { id: string; nombre: string; dorsal: number | null; desde: string }[];
  /** Del más nuevo al más viejo; pueden venir los que ya se crearon para adelante. */
  entrenos: EntrenoLista[];
}

export interface MarcaRecibida {
  jugadorId: string;
  presente: boolean;
  /** Hace cuánto se tocó. Sin esto, nadie lo tocó: no le gana a otra marca. */
  haceSegundos?: number;
}

/** Pasar lista de entrenamiento desde el panel, con o sin señal. */
@Injectable()
export class ListaService {
  constructor(
    private readonly db: DbService,
    private readonly acceso: AccesoService,
    private readonly entrenamientos: EntrenamientosService,
    private readonly jugadores: JugadoresService,
  ) {}

  async ver(sesion: SesionActiva, equipoId: string): Promise<ListaEquipo> {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'editor');

    return this.estado(sesion.usuarioId, equipoId);
  }

  async guardar(
    sesion: SesionActiva,
    equipoId: string,
    fecha: string,
    marcas: readonly MarcaRecibida[],
  ): Promise<ListaEquipo> {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'editor', { escritura: true });
    const hoy = hoyLocal();
    if (fecha > hoy) throw new BadRequestException('Ese entrenamiento todavía no llega');

    const [[creado], reglas] = await Promise.all([
      this.db.db
        .select({ id: entrenamientos.id })
        .from(entrenamientos)
        .where(and(eq(entrenamientos.equipoId, equipoId), eq(entrenamientos.fecha, fecha))),
      this.entrenamientos.reglas(equipoId),
    ]);
    const regla = fecha >= sumarDias(hoy, -DIAS_PARA_PASARLA) ? reglaDe(reglas, fecha) : null;
    if (!creado && !regla) throw new NotFoundException('Ese día no hay entrenamiento');

    const ahora = Date.now();
    await this.entrenamientos.juntarMarcas(
      { equipoId, fecha, recurrenteId: regla?.recurrenteId ?? null },
      sesion.usuarioId,
      marcas.map(({ jugadorId, presente, haceSegundos }) => ({
        jugadorId,
        presente,
        marcadoEn:
          haceSegundos === undefined
            ? null
            : new Date(ahora - Math.min(haceSegundos, MAX_ATRASO_S) * 1000),
      })),
      hoy,
    );

    return this.estado(sesion.usuarioId, equipoId);
  }

  /** Un día suelto (`dias` vacío) o todas las semanas desde esa fecha. */
  async agregar(
    sesion: SesionActiva,
    equipoId: string,
    datos: { desde: string; dias?: number[]; objetivo?: string | null },
  ): Promise<ListaEquipo> {
    await this.acceso.exigirEquipoSesion(sesion, equipoId, 'editor', { escritura: true });
    const hoy = hoyLocal();
    const objetivo = datos.objetivo?.trim() || null;
    if (datos.desde < sumarDias(hoy, -366) || datos.desde > sumarDias(hoy, 366)) {
      throw new BadRequestException('Escoge una fecha de este último año o del próximo');
    }

    let primera = datos.desde;
    if (datos.dias?.length) {
      if (datos.desde < hoy) throw new BadRequestException('Escoge desde hoy en adelante');
      const reglas = await this.entrenamientos.reglas(equipoId);
      const nuevos = datos.dias.filter(
        (dia) => !reglas.some((r) => r.dia === dia && r.desde <= datos.desde),
      );
      if (nuevos.length === 0) throw new ConflictException('Ya entrenan esos días');
      const { recurrenteId } = await this.entrenamientos.crearRecurrente(
        equipoId,
        nuevos,
        sesion.usuarioId,
        datos.desde,
      );
      primera =
        primeraFecha(
          nuevos.map((dia) => ({ dia, desde: datos.desde, recurrenteId })),
          datos.desde,
        ) ?? datos.desde;
    }

    // Los de cada semana se crean al pasar lista; el primero ya, si trae objetivo.
    if (!datos.dias?.length || objetivo) {
      const { id } = await this.entrenamientos.crearPuntual(equipoId, primera, sesion.usuarioId);
      if (objetivo) {
        await this.db.db.update(entrenamientos).set({ objetivo }).where(eq(entrenamientos.id, id));
      }
    }

    return this.estado(sesion.usuarioId, equipoId);
  }

  private async estado(usuarioId: string, equipoId: string): Promise<ListaEquipo> {
    const [[equipo], reglas, plantilla, altas, sesiones] = await Promise.all([
      this.db.db
        .select({ id: equipos.id, nombre: equipos.nombre })
        .from(equipos)
        .where(eq(equipos.id, equipoId)),
      this.entrenamientos.reglas(equipoId),
      this.jugadores.listar(equipoId),
      this.db.db
        .select({ id: jugadores.id, creadoEn: jugadores.creadoEn })
        .from(jugadores)
        .where(eq(jugadores.equipoId, equipoId)),
      this.db.db
        .select({
          id: entrenamientos.id,
          fecha: entrenamientos.fecha,
          objetivo: entrenamientos.objetivo,
        })
        .from(entrenamientos)
        .where(
          and(
            eq(entrenamientos.equipoId, equipoId),
            lte(entrenamientos.fecha, sumarDias(hoyLocal(), DIAS_ADELANTE)),
          ),
        )
        .orderBy(desc(entrenamientos.fecha))
        .limit(RECIENTES),
    ]);
    if (!equipo) throw new NotFoundException('Equipo no encontrado');

    const ids = sesiones.map((s) => s.id);
    const [presentes, marcas] =
      ids.length === 0
        ? [[], []]
        : await Promise.all([
            this.db.db
              .select({
                id: entrenamientoPresentes.entrenamientoId,
                jugadorId: entrenamientoPresentes.jugadorId,
                usuarioId: entrenamientoPresentes.creadoPor,
                nombre: usuarios.nombre,
                en: entrenamientoPresentes.creadoEn,
              })
              .from(entrenamientoPresentes)
              .innerJoin(usuarios, eq(usuarios.id, entrenamientoPresentes.creadoPor))
              .where(inArray(entrenamientoPresentes.entrenamientoId, ids)),
            this.db.db
              .select({
                id: entrenamientoMarcas.entrenamientoId,
                jugadorId: entrenamientoMarcas.jugadorId,
                presente: entrenamientoMarcas.presente,
                usuarioId: entrenamientoMarcas.usuarioId,
                nombre: usuarios.nombre,
                tocado: entrenamientoMarcas.marcadoEn,
                en: entrenamientoMarcas.guardadoEn,
              })
              .from(entrenamientoMarcas)
              .leftJoin(usuarios, eq(usuarios.id, entrenamientoMarcas.usuarioId))
              .where(inArray(entrenamientoMarcas.entrenamientoId, ids)),
          ]);
    const altaDe = new Map(altas.map((a) => [a.id, hoyLocal(a.creadoEn)]));

    return {
      equipo,
      reglas: reglas.map(({ dia, desde }) => ({ dia, desde })),
      jugadores: plantilla.map(({ id, nombre, dorsal }) => ({
        id,
        nombre,
        dorsal,
        desde: altaDe.get(id) ?? '',
      })),
      entrenos: sesiones.map(({ id, fecha, objetivo }) => {
        const suyas = marcas.filter((m) => m.id === id);
        const fueron = presentes.filter((p) => p.id === id);
        const conMarca = new Set(suyas.map((m) => m.jugadorId));
        // Los de listas de antes, que solo guardaban quién fue.
        const sinMarca = fueron.filter((p) => !conMarca.has(p.jugadorId));
        const tocadas = suyas.filter((m) => m.tocado !== null);
        const personas = new Map<string, string>();
        for (const m of [...(tocadas.length > 0 ? tocadas : suyas), ...sinMarca]) {
          if (m.usuarioId && m.nombre) personas.set(m.usuarioId, m.nombre);
        }
        const horas = [...suyas, ...fueron].map((x) => x.en.getTime());

        return {
          fecha,
          objetivo,
          tomada: horas.length > 0,
          presentes: fueron.map((p) => p.jugadorId),
          faltaron:
            suyas.length > 0 ? suyas.filter((m) => !m.presente).map((m) => m.jugadorId) : null,
          pasaron: [...personas].map(([quien, nombre]) => ({ nombre, soyYo: quien === usuarioId })),
          guardadaEn: horas.length > 0 ? new Date(Math.max(...horas)).toISOString() : null,
        };
      }),
    };
  }
}
