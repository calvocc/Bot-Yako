import { Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DbService, type EjecutorDb } from '../db/db.service';
import { academiaPersonal, altasAcademia, terminosAceptados, usuarios } from '../db/schema';
import { leerParametros } from '../facturacion/cuentas.repo';
import { MembresiasService } from '../identidad/membresias.service';
import { PERFILES_PERSONAL } from '../personal/permisos';
import { AcademiasService } from './academias.service';

const DIRECCION = PERFILES_PERSONAL.find((p) => p.id === 'director')!;

export interface AcademiaBreve {
  id: string;
  nombre: string;
}

/** Lo mismo se pide en la página, en el perfil y en el bot. */
export interface DatosAcademia {
  academia: string;
  /** Código DANE del municipio. */
  ciudad: string;
  /** Quién la dirige. */
  nombre: string;
  /** `573005550188`. Es el contacto, no la prueba de quién es. */
  celular: string;
  /** La versión de los términos que aceptó. */
  terminos: string;
}

/** Lo que esa cuenta tiene hoy: decide si puede crear una academia. */
export type Situacion =
  | { estado: 'libre' }
  | { estado: 'ya_dirige'; academia: AcademiaBreve }
  | { estado: 'prueba_usada' };

/**
 * La única puerta por la que alguien crea su propia academia, venga de la página,
 * del perfil o del bot: nace con su cuenta en prueba, el cargo de dirección y los
 * términos aceptados, todo junto.
 *
 * Los días sin pagar son una vez por persona: quien ya dirige una sigue con esa, y
 * para otra pide ayuda.
 */
@Injectable()
export class FundarAcademiaService {
  private readonly logger = new Logger(FundarAcademiaService.name);
  private aviso?: (academia: AcademiaBreve) => Promise<unknown>;

  constructor(
    private readonly db: DbService,
    private readonly academias: AcademiasService,
    private readonly membresias: MembresiasService,
  ) {}

  /** A quién contarle que nació una (el equipo de Yako). Lo pone la API. */
  alFundar(aviso: (academia: AcademiaBreve) => Promise<unknown>): void {
    this.aviso = aviso;
  }

  async situacionDe(usuarioId: string): Promise<Situacion> {
    const [suya] = await this.membresias.academiasQueAdministra(usuarioId);

    if (suya) {
      return { estado: 'ya_dirige', academia: { id: suya.academiaId, nombre: suya.nombre } };
    }

    return { estado: (await this.usoSuPrueba(usuarioId, this.db.db)) ? 'prueba_usada' : 'libre' };
  }

  async diasDePrueba(): Promise<number> {
    return (await leerParametros(this.db.db)).diasGracia;
  }

  /** `null` si esa persona ya había creado una. */
  async fundar(usuarioId: string, datos: DatosAcademia): Promise<AcademiaBreve | null> {
    const academia = await this.db.db.transaction((tx) => this.fundarEn(tx, usuarioId, datos));
    if (academia) this.avisar(academia);

    return academia;
  }

  /**
   * Dentro de la transacción de quien llama, que después avisa con `avisar`. Con
   * `altaId` completa el formulario que se había guardado en la página.
   */
  async fundarEn(
    tx: EjecutorDb,
    usuarioId: string,
    d: DatosAcademia,
    altaId?: string,
  ): Promise<AcademiaBreve | null> {
    // Dos formularios a la vez de la misma persona: el segundo espera a este.
    await tx
      .select({ id: usuarios.id })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId))
      .for('update');
    if (await this.usoSuPrueba(usuarioId, tx)) return null;

    const academia = await this.academias.crearEn(tx, { nombre: d.academia, ciudad: d.ciudad });

    await tx.insert(academiaPersonal).values({
      academiaId: academia.id,
      usuarioId,
      nombre: d.nombre,
      cargo: 'Dirección',
      celular: celularLegible(d.celular),
      estado: 'activo',
      rolBase: DIRECCION.rolBase,
      todosLosEquipos: DIRECCION.todosLosEquipos,
      permisos: [...DIRECCION.permisos],
      creadoPor: usuarioId,
      activadoEn: new Date(),
    });
    await tx
      .insert(terminosAceptados)
      .values({ academiaId: academia.id, usuarioId, version: d.terminos });

    // Sin nombre ni celular: ya están en su ficha.
    const hecha = {
      resultado: 'creada' as const,
      usuarioId,
      academiaId: academia.id,
      nombre: null,
      celular: null,
    };
    if (altaId) {
      await tx.update(altasAcademia).set(hecha).where(eq(altasAcademia.id, altaId));
    } else {
      await tx.insert(altasAcademia).values({
        ...hecha,
        academia: d.academia,
        ciudad: d.ciudad,
        versionTerminos: d.terminos,
      });
    }

    return academia;
  }

  /** Quien la crea no espera al aviso, y si no sale no pasa nada. */
  avisar(academia: AcademiaBreve): void {
    void this.aviso?.(academia).catch((error: unknown) =>
      this.logger.error(`No salió el aviso de una academia nueva: ${String(error)}`),
    );
  }

  private async usoSuPrueba(usuarioId: string, tx: EjecutorDb): Promise<boolean> {
    const [creada] = await tx
      .select({ id: altasAcademia.id })
      .from(altasAcademia)
      .where(and(eq(altasAcademia.usuarioId, usuarioId), eq(altasAcademia.resultado, 'creada')))
      .limit(1);

    return Boolean(creada);
  }
}

/** `573005550188` → `300 555 0188`, como se escribe en la ficha del personal. */
export function celularLegible(celular: string): string {
  return celular.replace(/^57(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3');
}
