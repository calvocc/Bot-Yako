import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { limpiarTexto, normalizarWhatsapp } from '../api/sitio.dto';
import type { CanalIngreso } from '../auth/auth.service';
import { limpiarNombre } from '../core/limpiar-nombre';
import { LIMITES_FORMATO } from '../equipos/equipos.service';
import { POSICIONES, type Posicion } from '../jugadores/posicion';
import type { PlanFamilia } from './acceso-familias.service';

const PLANES: readonly PlanFamilia[] = ['jugador', 'equipo'];

const Nombre = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? limpiarNombre(value) : value,
  );
const Celular = () => Transform(({ value }) => normalizarWhatsapp(value));
const ES_CELULAR = /^573\d{9}$/;
const REVISA_CELULAR = { message: 'Revisa tu celular: son 10 números y empieza por 3' };

export class FormatoFamiliaDto {
  @Nombre()
  @IsString()
  @Length(2, 60, { message: 'El nombre del equipo va de 2 a 60 letras' })
  equipo!: string;

  @IsInt()
  @Min(LIMITES_FORMATO.tiemposMin)
  @Max(LIMITES_FORMATO.tiemposMax)
  tiempos!: number;

  @IsInt()
  @Min(LIMITES_FORMATO.minutosMin)
  @Max(LIMITES_FORMATO.minutosMax)
  minutos!: number;
}

export class CrearEquipoFamiliaDto extends FormatoFamiliaDto {
  @Nombre()
  @IsString()
  @Length(1, 60, { message: 'Escribe el nombre de tu hijo' })
  nino!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  dorsal?: number | null;

  /** La versión de los términos que tenía a la vista al aceptarlos. */
  @IsString()
  @Length(1, 20)
  terminos!: string;
}

/** Los datos de quien todavía no tiene cuenta. */
export interface QuienPide {
  nombre: string;
  celular: string;
  terminos: string;
  canal?: CanalIngreso;
}

export class AltaEquipoFamiliaDto extends CrearEquipoFamiliaDto implements QuienPide {
  @Transform(({ value }) => limpiarTexto(value))
  @IsString()
  @Length(2, 80, { message: 'Tu nombre va de 2 a 80 letras' })
  nombre!: string;

  @Celular()
  @Matches(ES_CELULAR, REVISA_CELULAR)
  celular!: string;

  /** Campo trampa: las personas no lo ven, y un robot lo llena. */
  @IsOptional()
  @IsString()
  @Length(0, 0, { message: 'No pudimos recibir el formulario' })
  web?: string;

  @IsOptional()
  @IsIn(['telegram', 'whatsapp'])
  canal?: CanalIngreso;
}

export class AltaConCodigoDto implements QuienPide {
  @IsString()
  @Length(4, 80)
  codigo!: string;

  @Transform(({ value }) => limpiarTexto(value))
  @IsString()
  @Length(2, 80, { message: 'Tu nombre va de 2 a 80 letras' })
  nombre!: string;

  @Celular()
  @Matches(ES_CELULAR, REVISA_CELULAR)
  celular!: string;

  @IsString()
  @Length(1, 20)
  terminos!: string;

  @IsOptional()
  @IsString()
  @Length(0, 0, { message: 'No pudimos recibir el formulario' })
  web?: string;

  @IsOptional()
  @IsIn(['telegram', 'whatsapp'])
  canal?: CanalIngreso;
}

export class NinoFamiliaDto {
  @Nombre()
  @IsString()
  @Length(1, 60, { message: 'Escribe el nombre o como le dicen' })
  nombre!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  dorsal?: number | null;
}

export class EditarNinoFamiliaDto {
  @IsOptional()
  @Nombre()
  @IsString()
  @Length(1, 60, { message: 'Escribe el nombre o como le dicen' })
  nombre?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  dorsal?: number | null;

  @IsOptional()
  @IsIn(POSICIONES)
  posicion?: Posicion | null;

  /** Solo su familia. */
  @IsOptional()
  @IsBoolean()
  mostrarAlEquipo?: boolean;
}

export class CodigoActivoDto {
  @IsBoolean()
  activo!: boolean;
}

export class SolicitudFamiliaDto {
  @IsString()
  @Length(4, 80)
  codigo!: string;

  /** Vacío: «No está en la lista». */
  @IsOptional()
  @IsUUID()
  jugadorId?: string | null;

  @Nombre()
  @IsString()
  @Length(2, 60, { message: 'Escribe el nombre y el apellido de tu hijo' })
  nino!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  dorsal?: number | null;

  @IsOptional()
  @IsIn(POSICIONES)
  posicion?: Posicion | null;

  @IsIn(PLANES)
  plan!: PlanFamilia;

  @Equals(true, { message: 'Sin tu autorización no podemos guardar los datos de tu hijo' })
  autorizaDatos!: boolean;

  @IsBoolean()
  mostrarAlEquipo!: boolean;

  @IsOptional()
  @Celular()
  @Matches(ES_CELULAR, REVISA_CELULAR)
  celular?: string;

  @IsString()
  @Length(1, 20)
  terminos!: string;

  /** Ya había creado este mismo equipo por aparte y ofrece juntarlos. */
  @IsOptional()
  @IsUUID()
  traeEquipoId?: string | null;
}

export class PlanFamiliaDto {
  @IsUUID()
  jugadorId!: string;

  @IsIn(PLANES)
  plan!: PlanFamilia;
}

export class PartidoFamiliaDto {
  @Nombre()
  @IsString()
  @Length(1, 60, { message: 'Escribe contra quién juegan' })
  rival!: string;

  @Matches(/^20\d{2}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  fecha!: string;

  /** Sin formato, el del equipo. */
  @IsOptional()
  @IsInt()
  @Min(LIMITES_FORMATO.tiemposMin)
  @Max(LIMITES_FORMATO.tiemposMax)
  tiempos?: number;

  @IsOptional()
  @IsInt()
  @Min(LIMITES_FORMATO.minutosMin)
  @Max(LIMITES_FORMATO.minutosMax)
  minutos?: number;

  /** Ya vio que hay uno igual ese día, y es otro. */
  @IsOptional()
  @IsBoolean()
  esOtro?: boolean;
}

export class SumarDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  eventoIds!: string[];
}

class ParejaDto {
  @IsUUID()
  suyo!: string;

  /** Vacío: no está en este equipo, se copia. */
  @IsOptional()
  @IsUUID()
  nuestro?: string | null;
}

export class JuntarEquiposDto {
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => ParejaDto)
  ninos!: ParejaDto[];

  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => ParejaDto)
  partidos!: ParejaDto[];
}

export class PermisoTraspasoDto {
  @IsBoolean()
  permitido!: boolean;
}

class NinoPorRecibirDto {
  @IsUUID()
  jugadorId!: string;

  /** Quién es en la academia. Vacío: es otro niño, entra como nuevo. */
  @IsOptional()
  @IsUUID()
  personaId?: string | null;
}

export class RecibirEquipoDto {
  /** Solo si ya hay un equipo con el mismo nombre. */
  @IsOptional()
  @Nombre()
  nombre?: string;

  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => NinoPorRecibirDto)
  ninos!: NinoPorRecibirDto[];
}
